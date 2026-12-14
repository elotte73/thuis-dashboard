// Nep-Homey voor ontwikkelen en testen zonder echte Homey (HOMEY_MOCK=1).
const { EventEmitter } = require('events');
const { httpError, WRITABLE } = require('./homey');

function d(id, name, cls, zone, caps, extra = {}) {
  const meta = {};
  for (const k of Object.keys(caps)) meta[k] = { title: k, setable: WRITABLE.has(k), min: k === 'target_temperature' ? 5 : undefined, max: k === 'target_temperature' ? 30 : undefined };
  return { id, name, class: cls, virtualClass: extra.virtualClass || null, zone, available: extra.available !== false, caps, meta };
}

class MockHomey extends EventEmitter {
  constructor() {
    super();
    this.status = 'connecting';
    this.lastError = null;
    this.zones = {
      home: { id: 'home', name: 'Thuis', parent: null },
      bg: { id: 'bg', name: 'Begane grond', parent: 'home' },
      wk: { id: 'wk', name: 'Woonkamer', parent: 'bg' },
      kk: { id: 'kk', name: 'Keuken', parent: 'bg' },
      gang: { id: 'gang', name: 'Gang', parent: 'bg' },
      mk: { id: 'mk', name: 'Meterkast', parent: 'bg' },
      buiten: { id: 'buiten', name: 'Om het huis', parent: 'home' },
      kelder: { id: 'kelder', name: 'Voorraadkast', parent: 'home' },
      zolder: { id: 'zolder', name: 'Opslag ruimte zolder', parent: 'home' },
    };
    const devs = [
      d('p1', 'P1 Meter', 'sensor', 'mk', { measure_power: 443, 'meter_power.daily': 6.195, meter_gas: 13518.026, 'meter_gas.daily': 1.986, 'meter_power.consumed': 58251.011, 'meter_power.returned': 16844.74, net_load_phase1_pct: 5, tariff: '2' }),
      d('sol', 'Lotte - 31725 — Omvormer', 'solarpanel', 'zolder', { measure_power: 80, 'meter_power.day': 0.024, 'meter_power.month': 13.887, 'meter_power.year': 5293.639, inverter_status: 'production' }),
      d('bat', 'Anker Max AC Battery', 'battery', 'kelder', { measure_battery: 20, measure_power: 0, 'measure_power.load': 570, anker_battery_status: 'standby', target_power_mode: 'dynamic_pricing', anker_backup_reserve_soc: 20, anker_discharge_limit_soc: 5, anker_charging_limit_soc: 100, 'meter_power.charged': 73.7, 'meter_power.discharged': 69.2, anker_rated_energy: 7 }),
      d('th', 'Thermostaat', 'thermostat', 'wk', { target_temperature: 19, measure_temperature: 19.8 }),
      d('l1', 'Lamp Dressoir', 'light', 'wk', { onoff: true, dim: 0.34 }),
      d('l2', 'Lampen Rail L1', 'light', 'wk', { onoff: true, dim: 0.18 }),
      d('l3', 'Eetkamer lamp', 'socket', 'wk', { onoff: false, dim: 0.37 }, { virtualClass: 'light' }),
      d('l4', 'Hal lamp 1', 'light', 'gang', { onoff: true, dim: 0.68 }),
      d('l5', 'Lampen Keuken', 'light', 'kk', { onoff: false, dim: 0.53 }),
      d('l6', 'Buitenlamp huis tuin', 'socket', 'buiten', { onoff: true }, { virtualClass: 'light' }),
      d('c1', 'Screen Erker 1', 'sunshade', 'wk', { windowcoverings_state: 'idle' }),
      d('c2', 'Screen Erker 2', 'sunshade', 'wk', { windowcoverings_state: 'idle' }),
      d('c3', 'Screen Keuken', 'sunshade', 'kk', { windowcoverings_state: 'up' }),
      d('s1', 'Sonos ARC Woonkamer', 'speaker', 'wk', { speaker_playing: true, speaker_track: 'Slow Dancing in a Burning Room', speaker_artist: 'John Mayer', speaker_album: 'Continuum', speaker_duration: 241, speaker_position: 35, speaker_shuffle: false, speaker_repeat: 'none', volume_set: 0.2, volume_mute: false, sonos_group: 'Woonkamer + Keuken', speaker_next: false, speaker_prev: false }),
      d('s2', 'Sonos Keuken', 'speaker', 'kk', { speaker_playing: true, speaker_track: 'Slow Dancing in a Burning Room', speaker_artist: 'John Mayer', speaker_album: 'Continuum', speaker_duration: 241, speaker_position: 35, speaker_shuffle: false, speaker_repeat: 'none', volume_set: 0.11, volume_mute: false, sonos_group: 'Woonkamer + Keuken', speaker_next: false, speaker_prev: false }),
      d('s3', 'Sonos Hobby kamer', 'speaker', 'zolder', { speaker_playing: false, speaker_track: 'Lavender', speaker_artist: null, speaker_album: null, speaker_duration: 154, speaker_position: 0, speaker_shuffle: false, speaker_repeat: 'none', volume_set: 0.28, volume_mute: false, sonos_group: 'Hobbyruimte', speaker_next: false, speaker_prev: false }),
      d('s4', 'Sonos Draagbaar', 'speaker', 'kelder', { speaker_playing: false, speaker_track: null, speaker_artist: null, speaker_album: null, speaker_duration: null, speaker_position: 0, speaker_shuffle: false, speaker_repeat: 'none', volume_set: 0.1, volume_mute: false, sonos_group: 'Draagbaar', speaker_next: false, speaker_prev: false }),
      d('was1', 'Wasmachine', 'washer', 'kelder', { onoff: false, display_status: 'Off', display_program: null, numeric_time_elapsed: 0, numeric_time_remaining: 0, meter_energy_consumption: 0.3 }),
    ];
    devs[2].meta.anker_battery_status.values = [{ id: 'standby', title: 'Inactief' }, { id: 'charging', title: 'Opladen' }];
    devs[2].meta.target_power_mode.values = [{ id: 'dynamic_pricing', title: 'Dynamic Tariff' }, { id: 'homey', title: 'Homey Control' }];
    devs[1].meta.inverter_status.values = [{ id: 'production', title: 'Produceert' }];
    this.devices = Object.fromEntries(devs.map((x) => [x.id, x]));
  }

  async start() {
    this.status = 'online';
    this.emit('status', 'online');
    this.emit('reload');
    setInterval(() => {
      const p = this.devices.p1;
      p.caps.measure_power = Math.round(400 + Math.random() * 300);
      this.emit('capability', { id: 'p1', cap: 'measure_power', value: p.caps.measure_power });
    }, 2000);
  }

  snapshot() { return { status: this.status, error: null, zones: this.zones, devices: this.devices }; }

  isLight(dv) { return dv.class === 'light' || dv.virtualClass === 'light'; }
  isCover(dv) { return 'windowcoverings_state' in dv.caps; }

  zoneChain(zid) { const c = []; let z = this.zones[zid]; while (z) { c.push(z.id); z = z.parent ? this.zones[z.parent] : null; } return c; }

  async setCapability(id, capId, value) {
    if (!WRITABLE.has(capId)) throw httpError(403, `Capability ${capId} mag niet worden bediend`);
    const dv = this.devices[id];
    if (!dv) throw httpError(404, 'Onbekend apparaat');
    if (!(capId in dv.caps)) throw httpError(400, `Apparaat heeft geen ${capId}`);
    dv.caps[capId] = value;
    setTimeout(() => this.emit('capability', { id, cap: capId, value }), 100);
  }

  async setLights({ zoneId = null, on }) {
    const t = Object.values(this.devices).filter((dv) => this.isLight(dv) && (zoneId === null || this.zoneChain(dv.zone).includes(zoneId)));
    await Promise.all(t.map((dv) => this.setCapability(dv.id, 'onoff', on)));
    return { count: t.length, failed: 0 };
  }

  async setCovers({ zoneId = null, state }) {
    const t = Object.values(this.devices).filter((dv) => this.isCover(dv) && (zoneId === null || this.zoneChain(dv.zone).includes(zoneId)));
    await Promise.all(t.map((dv) => this.setCapability(dv.id, 'windowcoverings_state', state)));
    return { count: t.length, failed: 0 };
  }

  isSpeaker(dv) { return !!dv && dv.class === 'speaker'; }

  async musicSources() {
    const fav = ['Radio 538', 'NPO Radio 2', 'Discover Weekly', 'Chill Mix', 'Kinderliedjes', 'Qmusic'];
    const pl = ['Zondagochtend', 'Feestje', 'Klussen'];
    return {
      favorites: fav.map((name, i) => ({ id: `f${i}`, name, description: i < 2 || i === 5 ? 'Radio' : 'Spotify', image: null })),
      playlists: pl.map((name, i) => ({ id: `p${i}`, name, description: 'Sonos-afspeellijst', image: null })),
    };
  }

  async playSource(speakerId, kind, itemId) {
    const sp = this.devices[speakerId];
    if (!this.isSpeaker(sp)) throw httpError(404, 'Onbekende speaker');
    const src = await this.musicSources();
    const item = [...src.favorites, ...src.playlists].find((x) => x.id === itemId);
    if (!item) throw httpError(404, 'Onbekend');
    for (const dv of Object.values(this.devices).filter((x) => this.isSpeaker(x) && x.caps.sonos_group === sp.caps.sonos_group)) {
      Object.assign(dv.caps, { speaker_playing: true, speaker_track: item.name, speaker_artist: item.description, speaker_album: null, speaker_position: 0 });
      this.emit('device', dv);
    }
    this.emit('reload');
  }

  async groupSpeakers(leaderId) {
    const leader = this.devices[leaderId];
    const all = Object.values(this.devices).filter((x) => this.isSpeaker(x));
    all.forEach((x) => { x.caps.sonos_group = `${leader.name.replace('Sonos ', '')} + ${all.length - 1}`; });
    this.emit('reload');
    return { count: all.length - 1, failed: 0 };
  }

  async ungroupSpeakers() {
    Object.values(this.devices).filter((x) => this.isSpeaker(x)).forEach((x) => { x.caps.sonos_group = x.name.replace('Sonos ', ''); });
    this.emit('reload');
    return { count: 4, failed: 0 };
  }

  async albumArt() { throw httpError(404, 'Geen albumhoes'); }

  async meterSeries(id, cap, resolution) {
    const now = Date.now(); const step = resolution === 'today' ? 3600000 : 6 * 3600000; const span = resolution === 'today' ? (now % 86400000) + 3600000 : 31 * 86400000;
    const out = []; let v = 13518.026 - (resolution === 'today' ? 1.9 : 37);
    for (let t = now - span; t <= now; t += step) { const h = new Date(t).getUTCHours(); v += (h >= 5 && h <= 8) || (h >= 16 && h <= 20) ? 0.5 * step / 3600000 : 0.05 * step / 3600000; out.push({ t, v }); }
    const curV = Number((((this.devices || {})[id] || {}).caps || {})[cap]);
    const shift = (Number.isFinite(curV) ? curV : 13518.026) - out[out.length - 1].v; // laatste punt = huidige meterstand
    return out.map((x) => ({ t: x.t, v: x.v + shift }));
  }

  async hourlyToday(id) {
    const h = new Date().getHours();
    return Array.from({ length: 24 }, (_, i) => {
      if (i > h) return null;
      if (id === 'sol') return i >= 9 && i <= 15 ? Math.round(300 * Math.sin(((i - 8) / 8) * Math.PI)) : 0;
      return Math.round(300 + 200 * Math.random() + (i >= 17 && i <= 20 ? 600 : 0));
    });
  }
}

// Nep-Sonos: volgt de nep-Homey en speelt nep-Spotify af.
class MockSonos extends EventEmitter {
  constructor(homey) { super(); this.homey = homey; this.status = 'searching'; }
  start() {
    this.status = 'online';
    this.emit('change', this.snapshot());
    this.homey.on('reload', () => this.emit('change', this.snapshot()));
    this.homey.on('device', () => this.emit('change', this.snapshot()));
  }
  snapshot() {
    const sp = Object.values(this.homey.devices).filter((d) => d.class === 'speaker');
    const rooms = {};
    for (const d of sp) {
      const group = sp.filter((x) => x.caps.sonos_group === d.caps.sonos_group);
      const c = group[0];
      rooms[d.id] = {
        room: d.name.replace('Sonos ', ''), coordinator: c.id, group: group.map((x) => x.id),
        playing: !!c.caps.speaker_playing, title: c.caps.speaker_track, artist: c.caps.speaker_artist, album: c.caps.speaker_album,
        duration: c.caps.speaker_duration, position: c.caps.speaker_position, at: Date.now(), art: null, posKey: c.caps.speaker_track,
      };
    }
    return { status: this.status, error: null, spotify: true, rooms };
  }
  async albumArt(id) {
    // Testhoes: een kleurvlak per speaker
    const hue = { s1: 20, s2: 20, s3: 200, s4: 300 }[id] ?? 120;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},80%,55%)"/><stop offset="1" stop-color="hsl(${hue + 60},70%,35%)"/></linearGradient></defs><rect width="300" height="300" fill="url(#g)"/><circle cx="150" cy="150" r="70" fill="rgba(255,255,255,.25)"/></svg>`;
    return { type: 'image/svg+xml', body: Buffer.from(svg) };
  }
  async favorites() {
    return [
      { title: 'Radio 538', spotify: null }, { title: 'NPO Radio 2', spotify: null },
      { title: 'Discover Weekly', spotify: { kind: 'playlist', id: 'p9eeeeeeeeee' } },
      { title: 'Chill Mix', spotify: { kind: 'playlist', id: 'p8eeeeeeeeee' } },
      { title: 'Kinderliedjes', spotify: { kind: 'album', id: 'a7eeeeeeeeee' } }, { title: 'Qmusic', spotify: null },
    ];
  }
  async joinGroup(memberId, targetId) {
    const t = this.homey.devices[targetId]; const mb = this.homey.devices[memberId];
    mb.caps.sonos_group = t.caps.sonos_group;
    Object.assign(mb.caps, { speaker_playing: t.caps.speaker_playing, speaker_track: t.caps.speaker_track, speaker_artist: t.caps.speaker_artist });
    this.homey.emit('reload');
  }
  async leaveGroup(id) {
    const d = this.homey.devices[id]; d.caps.sonos_group = d.name.replace('Sonos ', ''); d.caps.speaker_playing = false;
    this.homey.emit('reload');
  }
  async playSpotify(id, uri) {
    const sp = this.homey.devices[id];
    if (!sp) throw httpError(404, 'Onbekende speaker');
    for (const d of Object.values(this.homey.devices).filter((x) => x.class === 'speaker' && x.caps.sonos_group === sp.caps.sonos_group)) {
      Object.assign(d.caps, { speaker_playing: true, speaker_track: `Spotify ${uri.split(':')[1]}`, speaker_artist: 'Testartiest', speaker_album: 'Testalbum', speaker_position: 0, speaker_duration: 200 });
    }
    this.homey.emit('reload');
    this.emit('change', this.snapshot());
  }
}

// Nep-Spotify (SPOTIFY_MOCK=1)
class MockSpotify {
  constructor() { this.connected = false; }
  status() { return { configured: true, connected: this.connected, user: this.connected ? 'Erik' : null, redirectUri: 'http://127.0.0.1:8090/callback' }; }
  startAuth() { return 'https://accounts.spotify.com/authorize?client_id=test&state=abc'; }
  async finishAuth(u) { if (!/code=/.test(u || '')) throw httpError(400, 'Plak het volledige adres uit de adresbalk (begint met http://127.0.0.1)'); this.connected = true; return this.status(); }
  disconnect() { this.connected = false; }
  async search(q) {
    const t = (i) => ({ kind: 'track', id: `t${i}aaaaaaaaaa`, uri: `spotify:track:t${i}aaaaaaaaaa`, name: `${q} nummer ${i + 1}`, sub: 'Testartiest', album: 'Testalbum', duration: 200 + i, image: null, url: 'https://open.spotify.com' });
    const it = (kind, i) => ({ kind, id: `${kind[0]}${i}aaaaaaaaaa`, uri: `spotify:${kind}:${kind[0]}${i}aaaaaaaaaa`, name: `${q} ${kind} ${i + 1}`, sub: kind === 'artist' ? 'Artiest' : 'Testartiest · 2024', image: null, url: 'https://open.spotify.com' });
    return { tracks: [0, 1, 2, 3, 4].map(t), albums: [0, 1, 2, 3].map((i) => it('album', i)), artists: [0, 1, 2].map((i) => it('artist', i)), playlists: [0, 1, 2, 3].map((i) => it('playlist', i)) };
  }
  async searchType(q, type, offset = 0) {
    const off = Number(offset) || 0; const total = 120;
    const kind = { tracks: 'track', albums: 'album', artists: 'artist', playlists: 'playlist' }[type];
    const items = Array.from({ length: Math.min(50, total - off) }, (_, k) => { const i = off + k; return { kind, id: `${kind[0]}${i}xxxxxxxxxx`, uri: `spotify:${kind}:${kind[0]}${i}xxxxxxxxxx`, name: `${q} ${kind} ${i + 1}`, sub: kind === 'track' ? 'Testartiest' : 'Testartiest · 2024', album: 'Testalbum', duration: 200, image: null }; });
    return { items, total, next: off + items.length < total ? off + items.length : null };
  }
  async myPlaylists() {
    return { playlists: ['Zondagochtend', 'Feestje', 'Klussen', 'Kinderliedjes', 'Rustig'].map((n, i) => ({ kind: 'playlist', id: `p${i}bbbbbbbbbb`, uri: `spotify:playlist:p${i}bbbbbbbbbb`, name: n, sub: 'Van Erik', image: null, url: 'https://open.spotify.com' })) };
  }
  async detail(kind, id) {
    const item = { kind, id, uri: `spotify:${kind}:${id}`, name: kind === 'liked' ? 'Opgeslagen nummers' : `Test ${kind}`, sub: 'Testartiest', image: null, url: 'https://open.spotify.com' };
    if (kind === 'artist') return { item, albums: [0, 1, 2].map((i) => ({ kind: 'album', id: `a${i}cccccccccc`, uri: `spotify:album:a${i}cccccccccc`, name: `Album ${i + 1}`, sub: '2020', image: null })) };
    return { item, tracks: [0, 1, 2, 3, 4, 5].map((i) => ({ kind: 'track', id: `t${i}dddddddddd`, uri: `spotify:track:t${i}dddddddddd`, name: `Nummer ${i + 1}`, sub: 'Testartiest', duration: 180 + i * 7, image: null })) };
  }
}

// Nep-agenda's (CAL_MOCK=1)
class MockCalendars {
  constructor(family) { this.family = family; this.extra = []; this.cache = new Map(); }
  keyUploaded() { return true; }
  loadIcs(url, force) { return require('./calendars').Calendars.prototype.loadIcs.call(this, url, force); }
  extraInfo() { return require('./calendars').Calendars.prototype.extraInfo.call(this); }
  serviceEmail() { return 'dashboard@thuis-dashboard-123.iam.gserviceaccount.com'; }
  saveKey() { return this.serviceEmail(); }
  async events(from, to) {
    const { addDays } = require('./family');
    const ev = [];
    const add = (offset, time, title, who, dur = 60) => {
      const d = addDays(from, offset);
      if (d > to) return;
      if (!time) { ev.push({ id: `${who}-${d}-${title}`, cal: who, who, title, allDay: true, start: d, end: d, editable: who !== 'afval' }); return; }
      const [h, m] = time.split(':').map(Number);
      const end = `${String(h + Math.floor((m + dur) / 60)).padStart(2, '0')}:${String((m + dur) % 60).padStart(2, '0')}`;
      ev.push({ id: `${who}-${d}-${time}`, cal: who, who, title, allDay: false, start: `${d}T${time}:00+01:00`, end: `${d}T${end}:00+01:00`, editable: true });
    };
    add(0, '08:30', 'School', 'joost', 390); add(0, '19:30', 'Yoga', 'pauline'); add(0, '20:00', 'Overleg aannemer', 'erik', 30);
    add(1, null, 'GFT-afval', 'afval'); add(1, '10:00', 'Tandarts', 'erik'); add(1, '15:15', 'Zwemles', 'joost', 45); add(1, '19:00', 'Etentje met vrienden', 'samen', 150);
    add(2, '09:00', 'Voetbal', 'joost', 90); add(2, '14:00', 'Verjaardag oma', 'samen', 180);
    add(3, null, 'Papier', 'afval'); add(4, '18:30', 'Sportschool', 'erik', 90); add(5, '10:00', 'Kapper', 'pauline', 45);
    ev.push(...this.extra.filter((e) => e.start.slice(0, 10) >= from && e.start.slice(0, 10) <= to));
    // Extra iCal-agenda's gaan ook in de testversie echt via de link
    const errors = [];
    ev.push(...await require('./calendars').Calendars.prototype.extraEvents.call(this, from, to, errors));
    const key = (e) => (e.allDay ? `${e.start}T00:00:00.000Z` : new Date(e.start).toISOString());
    return { events: ev.sort((a, b) => key(a).localeCompare(key(b))), errors };
  }
  async createEvent(b) {
    const start = b.from ? `${b.date}T${b.from}:00+01:00` : b.date;
    this.extra.push({ id: `x${Date.now()}`, cal: b.who, who: b.who, title: b.title, allDay: !b.from, start, end: start, editable: true });
    return { id: 'x' };
  }
  async deleteEvent(who, id) { this.extra = this.extra.filter((e) => e.id !== id); }
  async check() { return { erik: { ok: true, message: 'Gekoppeld' }, pauline: { ok: true, message: 'Gekoppeld' }, samen: { ok: true, message: 'Gekoppeld' }, joost: { ok: true, message: 'Gekoppeld' }, afval: { ok: false, message: 'Niet ingevuld' }, ...Object.fromEntries((this.family.data.extraCals || []).map((x) => [`extra:${x.id}`, { ok: true, message: '2 afspraken gevonden' }])) }; }
}

module.exports = { MockHomey, MockSonos, MockSpotify, MockCalendars };
