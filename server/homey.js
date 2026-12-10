// Verbinding met de Homey Pro via de lokale Web API.
// Houdt een vereenvoudigde kopie van apparaten en zones bij en meldt elke wijziging.

const { EventEmitter } = require('events');
const { HomeyAPI } = require('homey-api');

// Capabilities die het dashboard mag bedienen. Al het andere is alleen-lezen.
const WRITABLE = new Set([
  'onoff',
  'dim',
  'target_temperature',
  'windowcoverings_state',
  'windowcoverings_set',
  'speaker_playing',
  'speaker_next',
  'speaker_prev',
  'speaker_shuffle',
  'speaker_repeat',
  'volume_set',
  'volume_mute',
]);

// Sonos-acties die Homey als Flow-kaartje aanbiedt (Sonos-app van Homey).
const SONOS_CARDS = {
  favorite: { card: 'cloud_play_sonos_favorite', arg: 'favorite' },
  playlist: { card: 'cloud_play_sonos_playlist', arg: 'playlist' },
  join: { card: 'cloud_join_household_player', arg: 'player' },
  leave: { card: 'cloud_leave_current_group' },
};

class HomeyConnection extends EventEmitter {
  constructor({ address, token, log = console }) {
    super();
    this.address = address;
    this.token = token;
    this.log = log;
    this.api = null;
    this.devices = {}; // id -> vereenvoudigd apparaat
    this.zones = {}; // id -> { id, name, parent }
    this.instances = []; // actieve capability-luisteraars
    this.status = 'connecting';
    this.lastError = null;
    this.retryDelay = 5000;
  }

  async start() {
    try {
      this.api = await HomeyAPI.createLocalAPI({ address: this.address, token: this.token });
      await this.loadAll();
      await this.api.devices.connect();
      this.api.devices.on('device.create', () => this.scheduleReload());
      this.api.devices.on('device.delete', () => this.scheduleReload());
      this.api.devices.on('device.update', (d) => this.onDeviceUpdate(d));
      this.api.zones.on && this.api.zones.on('zone.update', () => this.scheduleReload());
      this.setStatus('online');
      this.retryDelay = 5000;
    } catch (err) {
      this.lastError = err.message || String(err);
      this.setStatus('offline');
      this.log.error(`[homey] verbinding mislukt: ${this.lastError}. Nieuwe poging over ${this.retryDelay / 1000}s`);
      setTimeout(() => this.start(), this.retryDelay);
      this.retryDelay = Math.min(this.retryDelay * 2, 60000);
    }
  }

  setStatus(status) {
    this.status = status;
    this.emit('status', status);
  }

  scheduleReload() {
    clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => {
      this.loadAll().catch((err) => this.log.error('[homey] herladen mislukt:', err.message));
    }, 1500);
  }

  async loadAll() {
    const [zones, devices] = await Promise.all([this.api.zones.getZones(), this.api.devices.getDevices()]);

    this.zones = {};
    for (const z of Object.values(zones)) {
      this.zones[z.id] = { id: z.id, name: z.name, parent: z.parent || null };
    }

    for (const inst of this.instances) {
      try { inst.destroy(); } catch (e) { /* negeren */ }
    }
    this.instances = [];
    this.devices = {};

    for (const d of Object.values(devices)) {
      this.devices[d.id] = this.simplify(d);
      for (const capId of Object.keys(d.capabilitiesObj || {})) {
        const cap = d.capabilitiesObj[capId];
        if (!cap || cap.getable === false) continue;
        const inst = d.makeCapabilityInstance(capId, (value) => {
          const dev = this.devices[d.id];
          if (!dev) return;
          dev.caps[capId] = value;
          this.emit('capability', { id: d.id, cap: capId, value });
        });
        this.instances.push(inst);
      }
    }
    this.emit('reload');
  }

  onDeviceUpdate(d) {
    const dev = this.devices[d.id];
    if (!dev) return this.scheduleReload();
    const fresh = this.simplify(d);
    const changed = fresh.name !== dev.name || fresh.zone !== dev.zone || fresh.available !== dev.available ||
      fresh.virtualClass !== dev.virtualClass || fresh.art !== dev.art;
    if (changed) {
      Object.assign(dev, { name: fresh.name, zone: fresh.zone, available: fresh.available, virtualClass: fresh.virtualClass, art: fresh.art });
      this.emit('device', dev);
    }
  }

  simplify(d) {
    const caps = {};
    const meta = {};
    for (const [id, c] of Object.entries(d.capabilitiesObj || {})) {
      caps[id] = c.value;
      meta[id] = {
        title: c.title,
        units: c.units || null,
        setable: !!c.setable,
        min: c.min, max: c.max, step: c.step,
        values: c.values ? c.values.map((v) => ({ id: v.id, title: v.title })) : undefined,
      };
    }
    return {
      id: d.id,
      name: (d.name || '').trim(),
      class: d.class,
      virtualClass: d.virtualClass || null,
      zone: d.zone,
      available: d.available !== false,
      art: artOf(d),
      caps,
      meta,
    };
  }

  snapshot() {
    return { status: this.status, error: this.status === 'online' ? null : this.lastError, zones: this.zones, devices: this.devices };
  }

  async setCapability(deviceId, capabilityId, value) {
    if (!WRITABLE.has(capabilityId)) throw httpError(403, `Capability ${capabilityId} mag niet worden bediend`);
    const dev = this.devices[deviceId];
    if (!dev) throw httpError(404, 'Onbekend apparaat');
    if (!(capabilityId in dev.caps)) throw httpError(400, `Apparaat heeft geen ${capabilityId}`);
    await this.api.devices.setCapabilityValue({ deviceId, capabilityId, value });
  }

  isLight(dev) {
    return dev.class === 'light' || dev.virtualClass === 'light';
  }

  isCover(dev) {
    return 'windowcoverings_state' in dev.caps || 'windowcoverings_set' in dev.caps;
  }

  async setLights({ zoneId = null, on }) {
    const targets = Object.values(this.devices).filter((d) => this.isLight(d) && 'onoff' in d.caps &&
      (zoneId === null || this.zoneChain(d.zone).includes(zoneId)));
    const results = await Promise.allSettled(targets.map((d) => this.setCapability(d.id, 'onoff', on)));
    return { count: targets.length, failed: results.filter((r) => r.status === 'rejected').length };
  }

  async setCovers({ zoneId = null, state }) {
    const targets = Object.values(this.devices).filter((d) => this.isCover(d) &&
      (zoneId === null || this.zoneChain(d.zone).includes(zoneId)));
    const results = await Promise.allSettled(targets.map((d) => (
      'windowcoverings_state' in d.caps
        ? this.setCapability(d.id, 'windowcoverings_state', state)
        : this.setCapability(d.id, 'windowcoverings_set', state === 'up' ? 1 : 0)
    )));
    return { count: targets.length, failed: results.filter((r) => r.status === 'rejected').length };
  }

  zoneChain(zoneId) {
    const chain = [];
    let z = this.zones[zoneId];
    let guard = 0;
    while (z && guard++ < 20) {
      chain.push(z.id);
      z = z.parent ? this.zones[z.parent] : null;
    }
    return chain;
  }

  // ---------- Sonos via Homey ----------
  isSpeaker(dev) {
    return !!dev && dev.class === 'speaker' && 'speaker_playing' in dev.caps;
  }

  speaker(id) {
    const dev = this.devices[id];
    if (!this.isSpeaker(dev)) throw httpError(404, 'Onbekende speaker');
    return dev;
  }

  // Rechtstreeks een pad van de Homey Web API aanroepen (voor Flow-kaartjes).
  async raw(method, pathname, body) {
    let res;
    try {
      res = await fetch(this.address + pathname, {
        method,
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20000),
      });
    } catch (err) {
      throw httpError(502, `Homey reageert niet (${err.message})`);
    }
    const text = await res.text();
    let data;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    if (!res.ok) {
      const msg = (data && (data.error || data.message)) || res.statusText;
      if (res.status === 401 || res.status === 403) {
        throw httpError(403, `Homey weigert dit (${msg}). Geef de API-sleutel van het dashboard het recht "Flows starten".`);
      }
      throw httpError(502, `Homey: ${msg}`);
    }
    return data;
  }

  cardPath(deviceId, card) {
    const uri = `homey:device:${deviceId}`;
    return `/api/manager/flow/flowcardaction/${uri}/${uri}:${card}`;
  }

  async autocomplete(deviceId, kind, query = '') {
    const { card, arg } = SONOS_CARDS[kind];
    const items = await this.raw('GET', `${this.cardPath(deviceId, card)}/autocomplete?name=${arg}&query=${encodeURIComponent(query)}`);
    return Array.isArray(items) ? items : [];
  }

  async runCard(deviceId, kind, argValue) {
    const { card, arg } = SONOS_CARDS[kind];
    const args = arg ? { [arg]: argValue } : {};
    return this.raw('POST', `${this.cardPath(deviceId, card)}/run`, { args });
  }

  // Favorieten en afspeellijsten zijn voor het hele Sonos-huishouden gelijk.
  async musicSources(speakerId) {
    this.speaker(speakerId);
    const [favorites, playlists] = await Promise.all([
      this.autocomplete(speakerId, 'favorite'),
      this.autocomplete(speakerId, 'playlist'),
    ]);
    this.sourceCache = { favorite: favorites, playlist: playlists };
    const slim = (it, i) => ({
      id: String(it.id ?? i),
      name: it.name || 'Zonder naam',
      description: it.description || '',
      image: typeof it.image === 'string' && /^https?:\/\//.test(it.image) ? it.image : null,
    });
    return { favorites: favorites.map(slim), playlists: playlists.map(slim) };
  }

  async playSource(speakerId, kind, itemId) {
    if (!['favorite', 'playlist'].includes(kind)) throw httpError(400, 'kind moet favorite of playlist zijn');
    this.speaker(speakerId);
    const find = () => ((this.sourceCache && this.sourceCache[kind]) || []).find((it, i) => String(it.id ?? i) === String(itemId));
    let item = find();
    if (!item) { await this.musicSources(speakerId); item = find(); }
    if (!item) throw httpError(404, 'Deze favoriet of afspeellijst bestaat niet meer');
    await this.runCard(speakerId, kind, item);
  }

  // Alle (of de gekozen) speakers laten aansluiten bij de groep van de leider.
  async groupSpeakers(leaderId, memberIds) {
    const leader = this.speaker(leaderId);
    const members = (memberIds || Object.values(this.devices).filter((d) => this.isSpeaker(d)).map((d) => d.id))
      .filter((id) => id !== leaderId);
    const results = await Promise.allSettled(members.map((id) => {
      this.speaker(id);
      return this.runCard(id, 'join', { id: leader.id, name: leader.name });
    }));
    return { count: members.length, failed: results.filter((r) => r.status === 'rejected').length };
  }

  async ungroupSpeakers(ids) {
    const targets = ids || Object.values(this.devices).filter((d) => this.isSpeaker(d)).map((d) => d.id);
    const results = await Promise.allSettled(targets.map((id) => { this.speaker(id); return this.runCard(id, 'leave'); }));
    return { count: targets.length, failed: results.filter((r) => r.status === 'rejected').length };
  }

  // Albumhoes van een speaker ophalen bij Homey (de browser heeft geen toegang tot Homey zelf).
  // De Sonos-app maakt na een herstart nieuwe afbeeldingen aan en ververst ze per nummer,
  // dus we vragen elke keer het actuele apparaat op in plaats van een bewaard adres te gebruiken.
  async albumArt(deviceId) {
    const dev = this.speaker(deviceId);
    let art = null;
    try {
      art = artOf(await this.api.devices.getDevice({ id: deviceId }));
    } catch (err) {
      art = dev.art;
    }
    if (art) dev.art = art;
    if (!art) throw httpError(404, 'Geen albumhoes');
    const url = /^https?:\/\//.test(art) ? art : this.address + art;
    if (!url.startsWith(this.address)) throw httpError(404, 'Geen albumhoes');
    let res;
    try {
      res = await fetch(url, { headers: { Authorization: `Bearer ${this.token}` }, signal: AbortSignal.timeout(8000) });
    } catch (err) {
      throw httpError(404, 'Albumhoes niet beschikbaar');
    }
    if (!res.ok) throw httpError(404, 'Geen albumhoes');
    const type = res.headers.get('content-type') || 'image/jpeg';
    if (!type.startsWith('image/')) throw httpError(404, 'Geen albumhoes');
    return { type, body: Buffer.from(await res.arrayBuffer()) };
  }

  // Meterstanden uit de Homey-logboeken (bijvoorbeeld meter_gas), alleen punten met een waarde
  async meterSeries(deviceId, capabilityId, resolution) {
    const logs = await this.api.insights.getLogEntries({ id: `homey:device:${deviceId}:${capabilityId}`, resolution });
    return (logs.values || []).filter((v) => typeof v.v === 'number').map((v) => ({ t: new Date(v.t).getTime(), v: v.v }));
  }

  // Uurgemiddelden van vandaag voor het vermogen van een apparaat (bijvoorbeeld de P1).
  // Homey bewaart het vermogen in de logboeken als "energy_power"; oudere apparaten als "measure_power".
  async hourlyToday(deviceId) {
    let logs = null;
    for (const capabilityId of ['energy_power', 'measure_power']) {
      try {
        logs = await this.api.insights.getLogEntries({
          id: `homey:device:${deviceId}:${capabilityId}`,
          resolution: 'today',
        });
        break;
      } catch (err) {
        logs = null;
      }
    }
    if (!logs) return null;
    const hourOf = new Intl.DateTimeFormat('nl-NL', {
      hour: 'numeric', hourCycle: 'h23', timeZone: process.env.TZ || 'Europe/Amsterdam',
    });
    const hours = new Array(24).fill(null).map(() => ({ sum: 0, n: 0 }));
    for (const v of logs.values || []) {
      if (typeof v.v !== 'number') continue;
      const h = Number(hourOf.format(new Date(v.t))) % 24;
      hours[h].sum += v.v;
      hours[h].n += 1;
    }
    return hours.map((h) => (h.n ? Math.round(h.sum / h.n) : null));
  }
}

function artOf(d) {
  const images = Array.isArray(d.images) ? d.images : [];
  for (const img of images) {
    const o = img && img.imageObj;
    if (o && o.url) return o.lastUpdated ? `${o.url}${o.url.includes('?') ? '&' : '?'}v=${encodeURIComponent(o.lastUpdated)}` : o.url;
  }
  return null;
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

module.exports = { HomeyConnection, httpError, WRITABLE };
