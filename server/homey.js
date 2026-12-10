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
  'volume_set',
]);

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
      fresh.virtualClass !== dev.virtualClass;
    if (changed) {
      Object.assign(dev, { name: fresh.name, zone: fresh.zone, available: fresh.available, virtualClass: fresh.virtualClass });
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

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

module.exports = { HomeyConnection, httpError, WRITABLE };
