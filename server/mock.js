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

  async hourlyToday(id) {
    const h = new Date().getHours();
    return Array.from({ length: 24 }, (_, i) => {
      if (i > h) return null;
      if (id === 'sol') return i >= 9 && i <= 15 ? Math.round(300 * Math.sin(((i - 8) / 8) * Math.PI)) : 0;
      return Math.round(300 + 200 * Math.random() + (i >= 17 && i <= 20 ? 600 : 0));
    });
  }
}

module.exports = { MockHomey };
