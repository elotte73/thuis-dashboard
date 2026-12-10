// Rechtstreekse verbinding met de Sonos-speakers over het eigen netwerk (UPnP op poort 1400).
// Levert wat er nu speelt (met albumhoes) en kan Spotify-muziek op een speaker afspelen.
// Bediening als volume en pauze loopt via Homey; dit deel vult aan waar Homey tekortschiet.

const { EventEmitter } = require('events');
const crypto = require('crypto');
const { httpError } = require('./homey');

const SERVICES = {
  AVTransport: { path: '/MediaRenderer/AVTransport/Control', urn: 'urn:schemas-upnp-org:service:AVTransport:1' },
  ZoneGroupTopology: { path: '/ZoneGroupTopology/Control', urn: 'urn:schemas-upnp-org:service:ZoneGroupTopology:1' },
  ContentDirectory: { path: '/MediaServer/ContentDirectory/Control', urn: 'urn:schemas-upnp-org:service:ContentDirectory:1' },
};

const DEFAULT_SPOTIFY_DESC = 'SA_RINCON2311_X_#Svc2311-0-Token'; // Spotify, regio Europa

// ---------- kleine XML-hulpjes (Sonos-antwoorden zijn voorspelbaar, een parser is niet nodig) ----------
function decode(s) {
  return String(s || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');
}
function escXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function tag(xml, name) {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml || '');
  return m ? m[1] : null;
}
function attrs(s) {
  const out = {};
  const re = /([\w:]+)="([^"]*)"/g;
  let m;
  while ((m = re.exec(s))) out[m[1]] = decode(m[2]);
  return out;
}
function seconds(t) {
  if (!t || !/^\d+:\d{1,2}:\d{1,2}$/.test(t)) return null;
  const [h, m, s] = t.split(':').map(Number);
  return h * 3600 + m * 60 + s;
}
const norm = (s) => String(s || '').toLowerCase().replace(/^sonos\s+/, '').replace(/[^a-z0-9]/g, '');

// Uit een Sonos-adres als x-rincon-cpcontainer:1006206cspotify%3aplaylist%3aABC de Spotify-bron halen.
function spotifyRef(text) {
  let t = String(text || '');
  for (let i = 0; i < 3; i++) { try { t = decodeURIComponent(t); } catch (e) { break; } }
  if (/spotify:user:[^:\s]+:collection/i.test(t) || /spotify:collection/i.test(t)) return { kind: 'liked', id: 'liked' };
  const m = /spotify:(playlist|album|artistTopTracks|artist|track):([A-Za-z0-9]{10,40})/.exec(t);
  if (!m) return null;
  return { kind: m[1] === 'artistTopTracks' ? 'artist' : m[1], id: m[2] };
}

function expandSubnet(cidr) {
  const m = /^(\d+)\.(\d+)\.(\d+)\.\d+\/24$/.exec(String(cidr).trim());
  if (!m) return [];
  return Array.from({ length: 254 }, (_, i) => `${m[1]}.${m[2]}.${m[3]}.${i + 1}`);
}

class SonosLocal extends EventEmitter {
  constructor({ homey, hosts = [], subnets = [], spotifySn = null, log = console }) {
    super();
    this.homey = homey;
    this.hosts = hosts;
    this.subnets = subnets;
    this.log = log;
    this.status = 'searching';
    this.error = null;
    this.rooms = {}; // uuid -> { uuid, name, host, coordinator }
    this.play = {}; // coordinator uuid -> wat er speelt
    this.map = {}; // homeyId -> uuid
    this.spotifySn = spotifySn;
    this.spotifyDesc = null;
    this.lastJson = '';
  }

  async start() {
    try {
      await this.discover();
      this.status = 'online';
      this.error = null;
      this.emitChange(true);
      clearInterval(this.pollTimer);
      clearInterval(this.topoTimer);
      this.pollTimer = setInterval(() => this.poll().catch(() => {}), 3000);
      this.topoTimer = setInterval(() => this.refreshTopology().catch(() => {}), 60000);
      this.poll().catch(() => {});
      this.detectSpotifyAccount().catch((e) => this.log.warn(`[sonos] Spotify-account niet gevonden in favorieten: ${e.message}`));
    } catch (err) {
      this.status = 'offline';
      this.error = err.message;
      this.emitChange(true);
      this.log.warn(`[sonos] ${err.message}. Nieuwe poging over 60s`);
      setTimeout(() => this.start(), 60000);
    }
  }

  async soap(host, service, action, args = {}) {
    const S = SERVICES[service];
    const inner = Object.entries(args).map(([k, v]) => `<${k}>${escXml(v)}</${k}>`).join('');
    const body = '<?xml version="1.0" encoding="utf-8"?>' +
      '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
      `<s:Body><u:${action} xmlns:u="${S.urn}">${inner}</u:${action}></s:Body></s:Envelope>`;
    const res = await fetch(`http://${host}:1400${S.path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"${S.urn}#${action}"` },
      body,
      signal: AbortSignal.timeout(6000),
    });
    const text = await res.text();
    if (!res.ok) {
      const code = tag(text, 'errorCode');
      throw new Error(`Sonos ${action} mislukt (${res.status}${code ? `, code ${code}` : ''})`);
    }
    return text;
  }

  async probe(ip) {
    try {
      const res = await fetch(`http://${ip}:1400/xml/device_description.xml`, { signal: AbortSignal.timeout(1200) });
      if (!res.ok) return false;
      return /sonos/i.test(await res.text());
    } catch (e) {
      return false;
    }
  }

  // Eén speaker vinden is genoeg: die kent de rest van het huis.
  async discover() {
    const known = Object.values(this.rooms).map((r) => r.host);
    const candidates = [...new Set([...known, ...this.hosts])];
    for (const ip of candidates) {
      if (await this.probe(ip) && await this.loadTopology(ip).then(() => true, () => false)) return;
    }
    for (const subnet of this.subnets) {
      const ips = expandSubnet(subnet);
      for (let i = 0; i < ips.length; i += 48) {
        const batch = ips.slice(i, i + 48);
        const hits = (await Promise.all(batch.map(async (ip) => ((await this.probe(ip)) ? ip : null)))).filter(Boolean);
        for (const ip of hits) {
          if (await this.loadTopology(ip).then(() => true, () => false)) {
            this.log.log(`[sonos] gevonden via ${ip}: ${Object.values(this.rooms).map((r) => r.name).join(', ')}`);
            return;
          }
        }
      }
    }
    throw new Error(`Geen Sonos-speakers gevonden (gezocht in ${[...this.hosts, ...this.subnets].join(', ') || 'niets'})`);
  }

  async loadTopology(host) {
    const xml = await this.soap(host, 'ZoneGroupTopology', 'GetZoneGroupState');
    const state = decode(tag(xml, 'ZoneGroupState'));
    const rooms = {};
    const groupRe = /<ZoneGroup\b([^>]*)>([\s\S]*?)<\/ZoneGroup>/g;
    let g;
    while ((g = groupRe.exec(state))) {
      const coordinator = attrs(g[1]).Coordinator;
      const memberRe = /<ZoneGroupMember\b([^>]*?)\/?>/g;
      let m;
      while ((m = memberRe.exec(g[2]))) {
        const a = attrs(m[1]);
        if (a.Invisible === '1' || !a.UUID || !a.Location) continue;
        const hostMatch = /^https?:\/\/([^:/]+)/.exec(a.Location);
        if (!hostMatch) continue;
        rooms[a.UUID] = { uuid: a.UUID, name: a.ZoneName, host: hostMatch[1], coordinator };
      }
    }
    if (!Object.keys(rooms).length) throw new Error('Sonos gaf geen kamers terug');
    this.rooms = rooms;
    this.matchHomey();
  }

  async refreshTopology() {
    const hosts = [...new Set(Object.values(this.rooms).map((r) => r.host))];
    for (const h of hosts) {
      try { await this.loadTopology(h); this.emitChange(); return; } catch (e) { /* volgende proberen */ }
    }
    try { await this.discover(); this.emitChange(); } catch (e) {
      this.status = 'offline'; this.error = e.message; this.emitChange(true);
    }
  }

  // Homey-speakers ("Sonos ARC Woonkamer") koppelen aan Sonos-kamers ("Woonkamer").
  matchHomey() {
    const speakers = Object.values(this.homey.devices || {}).filter((d) => d.class === 'speaker' && 'speaker_playing' in d.caps);
    const rooms = Object.values(this.rooms);
    const prefix = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
    for (const d of speakers) {
      if (this.map[d.id] && this.rooms[this.map[d.id]]) continue;
      const hn = norm(d.name);
      const grp = norm(d.caps.sonos_group);
      const hit = rooms.find((r) => norm(r.name) === hn) ||
        rooms.find((r) => norm(r.name) === grp) ||
        rooms.find((r) => hn.includes(norm(r.name)) || norm(r.name).includes(hn)) ||
        rooms.find((r) => prefix(hn, norm(r.name)) >= 5);
      if (hit) this.map[d.id] = hit.uuid;
    }
  }

  async poll() {
    if (this.status !== 'online') return;
    this.matchHomey();
    const coords = [...new Set(Object.values(this.rooms).map((r) => r.coordinator))].filter((u) => this.rooms[u]);
    await Promise.all(coords.map(async (uuid) => {
      const host = this.rooms[uuid].host;
      try {
        const [ti, pi] = await Promise.all([
          this.soap(host, 'AVTransport', 'GetTransportInfo', { InstanceID: 0 }),
          this.soap(host, 'AVTransport', 'GetPositionInfo', { InstanceID: 0 }),
        ]);
        const transport = tag(ti, 'CurrentTransportState') || 'STOPPED';
        const meta = decode(tag(pi, 'TrackMetaData'));
        const trackUri = decode(tag(pi, 'TrackURI'));
        const sn = /[?&]sid=9&.*?sn=(\d+)/.exec(trackUri);
        if (sn && !this.spotifySn) this.spotifySn = sn[1];
        const stream = decode(tag(meta, 'r:streamContent'));
        let title = decode(tag(meta, 'dc:title'));
        let artist = decode(tag(meta, 'dc:creator'));
        let album = decode(tag(meta, 'upnp:album'));
        if (stream) {
          // Radio: de zender staat bij de media-info, het nummer in streamContent.
          const parts = stream.split(' - ');
          if (parts.length >= 2) { artist = parts.shift(); title = parts.join(' - '); } else { title = stream; artist = ''; }
          try {
            const mi = await this.soap(host, 'AVTransport', 'GetMediaInfo', { InstanceID: 0 });
            album = decode(tag(decode(tag(mi, 'CurrentURIMetaData')), 'dc:title')) || album;
          } catch (e) { /* geen zendernaam */ }
        }
        if (/^x-sonos-(?:htastream|vli)/.test(trackUri)) { title = 'TV'; artist = ''; album = ''; }
        let art = decode(tag(meta, 'upnp:albumArtURI'));
        if (art && art.startsWith('/')) art = `http://${host}:1400${art}`;
        const prev = this.play[uuid];
        const position = seconds(tag(pi, 'RelTime'));
        this.play[uuid] = {
          transport,
          playing: transport === 'PLAYING' || transport === 'TRANSITIONING',
          title: title || null,
          artist: artist || null,
          album: album || null,
          duration: seconds(tag(pi, 'TrackDuration')),
          position,
          at: Date.now(),
          art: art || null,
          // positie telt vanzelf door; alleen een sprong of een ander nummer is nieuws
          posKey: prev && prev.title === title && Math.abs((prev.position || 0) + (Date.now() - prev.at) / 1000 - (position || 0)) < 4 ? prev.posKey : Date.now(),
        };
      } catch (e) {
        delete this.play[uuid];
      }
    }));
    this.emitChange();
  }

  snapshot() {
    const rooms = {};
    const homeyOf = Object.fromEntries(Object.entries(this.map).map(([hid, uuid]) => [uuid, hid]));
    for (const [hid, uuid] of Object.entries(this.map)) {
      const r = this.rooms[uuid];
      if (!r) continue;
      const p = this.play[r.coordinator] || {};
      const group = Object.values(this.rooms).filter((x) => x.coordinator === r.coordinator).map((x) => homeyOf[x.uuid]).filter(Boolean);
      rooms[hid] = {
        room: r.name,
        coordinator: homeyOf[r.coordinator] || null,
        group,
        playing: !!p.playing,
        title: p.title || null,
        artist: p.artist || null,
        album: p.album || null,
        duration: p.duration ?? null,
        position: p.position ?? null,
        at: p.at || null,
        art: p.art ? crypto.createHash('sha1').update(p.art).digest('hex').slice(0, 12) : null,
        posKey: p.posKey || null,
      };
    }
    return { status: this.status, error: this.error, spotify: !!(this.spotifySn || this.spotifyDesc), rooms };
  }

  // Voor diagnose: wat het dashboard van het Sonos-systeem ziet (zonder geheimen).
  debug() {
    const speakers = Object.values(this.homey.devices || {}).filter((d) => d.class === 'speaker');
    return {
      status: this.status,
      error: this.error,
      rooms: Object.values(this.rooms).map((r) => ({ uuid: r.uuid, name: r.name, host: r.host, coordinator: r.coordinator })),
      homey: speakers.map((d) => ({ id: d.id, name: d.name, group: d.caps.sonos_group, hasPlaying: 'speaker_playing' in d.caps, matched: this.map[d.id] || null })),
      playing: Object.fromEntries(Object.entries(this.play).map(([k, v]) => [k, { transport: v.transport, title: v.title, artist: v.artist, art: !!v.art }])),
      spotifySn: this.spotifySn,
      spotifyDesc: !!this.spotifyDesc,
    };
  }

  emitChange(force = false) {
    const snap = this.snapshot();
    // De lopende positie veroorzaakt geen update; die rekent de browser zelf door.
    const json = JSON.stringify({ ...snap, rooms: Object.fromEntries(Object.entries(snap.rooms).map(([k, v]) => [k, { ...v, position: null, at: null }])) });
    if (!force && json === this.lastJson) return;
    this.lastJson = json;
    this.emit('change', snap);
  }

  roomFor(homeyId) {
    if (this.status !== 'online') throw httpError(503, 'Het dashboard kan de Sonos-speakers niet rechtstreeks bereiken');
    this.matchHomey();
    const uuid = this.map[homeyId];
    const room = uuid && this.rooms[uuid];
    if (!room) throw httpError(404, 'Deze speaker is niet gevonden op het netwerk');
    const coord = this.rooms[room.coordinator] || room;
    return { room, coord };
  }

  async albumArt(homeyId) {
    const { coord } = this.roomFor(homeyId);
    const p = this.play[coord.uuid];
    if (!p || !p.art) throw httpError(404, 'Geen albumhoes');
    const sonosHosts = new Set(Object.values(this.rooms).map((r) => `http://${r.host}:1400/`));
    const allowed = p.art.startsWith('https://') || [...sonosHosts].some((h) => p.art.startsWith(h));
    if (!allowed) throw httpError(404, 'Geen albumhoes');
    let res;
    try {
      res = await fetch(p.art, { signal: AbortSignal.timeout(8000), redirect: 'follow' });
    } catch (e) {
      throw httpError(404, 'Albumhoes niet beschikbaar');
    }
    const type = res.headers.get('content-type') || '';
    if (!res.ok || !type.startsWith('image/')) throw httpError(404, 'Geen albumhoes');
    return { type, body: Buffer.from(await res.arrayBuffer()) };
  }

  // Het Spotify-account zoals Sonos dat kent, uit de Sonos-favorieten halen.
  async detectSpotifyAccount() {
    const host = Object.values(this.rooms)[0].host;
    const xml = await this.soap(host, 'ContentDirectory', 'Browse', {
      ObjectID: 'FV:2', BrowseFlag: 'BrowseDirectChildren', Filter: '*', StartingIndex: 0, RequestedCount: 100, SortCriteria: '',
    });
    const didl = decode(tag(xml, 'Result'));
    const resRe = /<res\b[^>]*>([^<]*)<\/res>/g;
    let m;
    while ((m = resRe.exec(didl))) {
      const uri = decode(m[1]);
      const sn = /[?&]sid=9&.*?sn=(\d+)/.exec(uri);
      if (sn) { this.spotifySn = sn[1]; break; }
    }
    const resMdRe = /<r:resMD>([\s\S]*?)<\/r:resMD>/g;
    while ((m = resMdRe.exec(didl))) {
      const md = decode(m[1]);
      const desc = /<desc\b[^>]*>(SA_RINCON\d+_[^<]*)<\/desc>/.exec(md);
      if (desc && /2311|3079|Svc/.test(desc[1])) { this.spotifyDesc = desc[1]; break; }
    }
    this.log.log(`[sonos] Spotify-account: sn=${this.spotifySn || '?'}, ${this.spotifyDesc || 'standaard regio'}`);
    this.emitChange(true);
  }

  // Sonos-favorieten met de Spotify-bron erachter, zodat het dashboard de nummers kan tonen.
  async favorites() {
    if (this.status !== 'online') throw httpError(503, 'Het dashboard kan de Sonos-speakers niet rechtstreeks bereiken');
    const host = Object.values(this.rooms)[0].host;
    const xml = await this.soap(host, 'ContentDirectory', 'Browse', {
      ObjectID: 'FV:2', BrowseFlag: 'BrowseDirectChildren', Filter: '*', StartingIndex: 0, RequestedCount: 200, SortCriteria: '',
    });
    const didl = decode(tag(xml, 'Result'));
    const out = [];
    const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/g;
    let m;
    while ((m = itemRe.exec(didl))) {
      const body = m[1];
      const title = decode(tag(body, 'dc:title'));
      const res = decode((/<res\b[^>]*>([^<]*)<\/res>/.exec(body) || [])[1] || '');
      const md = decode(tag(body, 'r:resMD') || '');
      out.push({ title, spotify: spotifyRef(`${res} ${md}`) });
    }
    return out;
  }

  // Eén speaker laten meespelen met de groep van een andere speaker (rechtstreeks, zonder cloud).
  async joinGroup(memberId, targetId) {
    const { room } = this.roomFor(memberId);
    const { coord } = this.roomFor(targetId);
    if (room.coordinator === coord.uuid) return;
    await this.soap(room.host, 'AVTransport', 'SetAVTransportURI', { InstanceID: 0, CurrentURI: `x-rincon:${coord.uuid}`, CurrentURIMetaData: '' });
    room.coordinator = coord.uuid;
    this.afterGroupChange();
  }

  async leaveGroup(memberId) {
    const { room } = this.roomFor(memberId);
    await this.soap(room.host, 'AVTransport', 'BecomeCoordinatorOfStandaloneGroup', { InstanceID: 0 });
    this.afterGroupChange();
  }

  afterGroupChange() {
    this.emitChange(true);
    setTimeout(() => this.refreshTopology().then(() => this.poll()).catch(() => {}), 700);
  }

  // spotify:track:ID, spotify:album:ID, spotify:playlist:ID of spotify:artist:ID (populairste nummers)
  async playSpotify(homeyId, spotifyUri) {
    const m = /^spotify:(track|album|playlist|artist):([A-Za-z0-9]{10,40})$/.exec(String(spotifyUri || ''));
    if (!m) throw httpError(400, 'Ongeldige Spotify-link');
    const [, type, id] = m;
    const { coord } = this.roomFor(homeyId);
    const sn = this.spotifySn || '2';
    const enc = (s) => encodeURIComponent(s).replace(/%3A/g, '%3a');
    let uri; let itemId; let cls;
    if (type === 'track') {
      itemId = `00032020${enc(spotifyUri)}`;
      uri = `x-sonos-spotify:${enc(spotifyUri)}?sid=9&flags=8224&sn=${sn}`;
      cls = 'object.item.audioItem.musicTrack';
    } else {
      const prefix = { album: '1004206c', playlist: '1006206c', artist: '100e206c' }[type];
      const target = type === 'artist' ? `spotify:artistTopTracks:${id}` : spotifyUri;
      itemId = `${prefix}${enc(target)}`;
      uri = `x-rincon-cpcontainer:${itemId}?sid=9&flags=8300&sn=${sn}`;
      cls = type === 'album' ? 'object.container.album.musicAlbum' : 'object.container.playlistContainer';
    }
    const didl = '<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" ' +
      'xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">' +
      `<item id="${itemId}" parentID="-1" restricted="true"><dc:title></dc:title><upnp:class>${cls}</upnp:class>` +
      `<desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">${this.spotifyDesc || DEFAULT_SPOTIFY_DESC}</desc></item></DIDL-Lite>`;
    const h = coord.host;
    try {
      await this.soap(h, 'AVTransport', 'RemoveAllTracksFromQueue', { InstanceID: 0 });
      await this.soap(h, 'AVTransport', 'AddURIToQueue', {
        InstanceID: 0, EnqueuedURI: uri, EnqueuedURIMetaData: didl, DesiredFirstTrackNumberEnqueued: 0, EnqueueAsNext: 1,
      });
      await this.soap(h, 'AVTransport', 'SetAVTransportURI', { InstanceID: 0, CurrentURI: `x-rincon-queue:${coord.uuid}#0`, CurrentURIMetaData: '' });
      await this.soap(h, 'AVTransport', 'Seek', { InstanceID: 0, Unit: 'TRACK_NR', Target: 1 }).catch(() => {});
      await this.soap(h, 'AVTransport', 'Play', { InstanceID: 0, Speed: 1 });
    } catch (err) {
      throw httpError(502, `${err.message}. Is Spotify gekoppeld in de Sonos-app?`);
    }
    setTimeout(() => this.poll().catch(() => {}), 1200);
  }
}

module.exports = { SonosLocal, expandSubnet, spotifyRef };
