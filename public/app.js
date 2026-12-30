/* Thuis Dashboard – webapp (versie 2: met muziek)
 * Haalt de toestand op van de server, luistert live mee via WebSocket en tekent de tabbladen.
 */
(function () {
  'use strict';

  const S = { status: 'connecting', error: null, zones: {}, devices: {}, roles: {}, settings: { theme: 'light' }, history: null };
  const ui = { pendingJoin: {}, tab: 'overzicht', expanded: {}, srcTab: 'favorite', speaker: null, sliding: false, posAt: {}, sonosRx: Date.now(), optimistic: {}, q: '', cb: '', detail: null };
  const M = { loading: false, error: null, favorites: null, playlists: null };
  const SP = { results: null, searching: false, error: null, mine: null, detail: null, detailLoading: false, authUrl: null, busy: false };
  try { ui.speaker = localStorage.getItem('td-speaker'); } catch (e) { /* geen opslag */ }

  // ---------- hulpjes ----------
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nl = (n, d = 0) => (n == null || Number.isNaN(n) ? '–' : Number(n).toLocaleString('nl-NL', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const fmtW = (w) => {
    if (w == null) return '–';
    return Math.abs(w) >= 1000 ? `${nl(w / 1000, 2)} kW` : `${nl(w)} W`;
  };
  const fmtKwh = (v, d = 1) => (v == null ? '–' : `${nl(v, d)} kWh`);
  const dev = (id) => (id ? S.devices[id] : null);
  const cap = (id, c) => { const d = dev(id); return d ? d.caps[c] : null; };
  const capTitle = (id, c, value) => {
    const d = dev(id);
    const m = d && d.meta[c];
    const v = m && m.values && m.values.find((x) => x.id === value);
    return v ? v.title : value;
  };
  const zoneName = (zid) => (S.zones[zid] ? S.zones[zid].name : 'Overig');
  const isLight = (d) => d.class === 'light' || d.virtualClass === 'light';
  const isCover = (d) => 'windowcoverings_state' in d.caps || 'windowcoverings_set' in d.caps;

  window.tdToast = (m) => toast(m);
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  async function api(method, url, body) {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Fout ${res.status}`);
    return data;
  }

  // ---------- live verbinding ----------
  let ws;
  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'state') { checkVersion(msg.state.version); Object.assign(S, msg.state); ui.sonosRx = Date.now(); }
      else if (msg.type === 'cap') {
        const d = S.devices[msg.id];
        if (d) d.caps[msg.cap] = msg.value;
        if (msg.cap === 'speaker_position' || msg.cap === 'speaker_playing' || msg.cap === 'speaker_track') markPos(msg.id);
        if (msg.cap === 'speaker_position' && ui.tab !== 'overzicht') return; // alleen de voortgangsbalk, die loopt zelf
      }
      else if (msg.type === 'device') { if (S.devices[msg.device.id]) Object.assign(S.devices[msg.device.id], msg.device); }
      else if (msg.type === 'status') { S.status = msg.status; S.error = msg.error; }
      else if (msg.type === 'settings') S.settings = msg.settings;
      else if (msg.type === 'family' || msg.type === 'agenda' || msg.type === 'school') { if (msg.type === 'family') loadScoresSoon(); if (window.Gezin) window.Gezin.onMessage(msg); return; }
      else if (msg.type === 'sonos') { S.sonos = msg.sonos; ui.sonosRx = Date.now(); }
      else if (msg.type === 'spotify') { S.spotify = msg.spotify; if (!msg.spotify.connected) { SP.mine = null; SP.results = null; } }
      schedule();
    };
    ws.onclose = () => {
      S.status = 'offline';
      S.error = 'Geen verbinding met het dashboard op de NAS';
      schedule();
      setTimeout(connect, 3000);
    };
  }

  // ---------- tekenen ----------
  let pending = false;
  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; render(); });
  }

  function render() {
    applyTheme();
    renderStatus();
    renderVersion();
    if (ui.tab === 'overzicht' && !ui.houseDrag) { const h = overzicht(); if (h !== ui.lastOvHtml) { $('#tab-overzicht').innerHTML = h; ui.lastOvHtml = h; } attachHouse(); }
    if (ui.tab === 'energie') {
      // Niet opnieuw tekenen terwijl iemand de gasprijs aan het typen is
      const act = document.activeElement;
      const typing = act && act.closest && (act.closest('.cost-form') || act.closest('.zp-login') || act.closest('.cmp-form') || act.closest('.cmp-house'));
      if (!typing) { const h = energie(); if (h !== ui.lastEnHtml) { $('#tab-energie').innerHTML = h; ui.lastEnHtml = h; } }
    }
    if (ui.tab === 'muziek' && !ui.sliding) {
      const act = document.activeElement;
      const keep = act && (act.id === 'sp-q' || act.id === 'sp-cb') ? { id: act.id, s: act.selectionStart, e: act.selectionEnd } : null;
      const html = muziek();
      if (html !== ui.lastMusicHtml) { $('#tab-muziek').innerHTML = html; ui.lastMusicHtml = html; }
      if (keep) {
        const el = document.getElementById(keep.id);
        if (el) { el.focus(); try { el.setSelectionRange(keep.s, keep.e); } catch (e) { /* type=url */ } }
      }
    }
    updateProgress();
  }

  // Versie onderaan tonen; na een update op de NAS herlaadt de pagina zichzelf (handig voor de tablet).
  let pageVersion = null;
  function checkVersion(v) {
    if (!v) return;
    const key = `${v.version}|${v.sha || ''}`;
    if (pageVersion && pageVersion !== key) { location.reload(); return; }
    pageVersion = key;
  }

  function renderVersion() {
    const v = S.version;
    const el = $('#version');
    if (!v || !el) return;
    const built = v.builtAt ? new Date(v.builtAt).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null;
    el.textContent = ['Thuis Dashboard ' + v.version, v.build ? `build ${v.build}` : 'lokale versie', built ? `gebouwd ${built}` : null, v.shortSha].filter(Boolean).join(' · ');
    el.href = v.url;
    el.title = 'Bekijk deze versie op GitHub';
  }

  function applyTheme() {
    let theme = S.settings.theme || 'light';
    if (theme === 'auto') {
      const h = new Date().getHours();
      theme = h >= 7 && h < 19 ? 'light' : 'dark';
    }
    document.body.className = theme === 'dark' ? 'th-dark' : 'th-light';
    $('#themeBtn').textContent = theme === 'dark' ? 'Licht' : 'Donker';
    document.querySelector('meta[name="theme-color"]').setAttribute('content', theme === 'dark' ? '#0F1115' : '#F4F6F8');
  }

  function renderStatus() {
    const el = $('#status');
    el.className = `status ${S.status}`;
    el.querySelector('.status-text').textContent = S.status === 'online' ? 'Homey online' : S.status === 'connecting' ? 'Verbinden…' : 'Homey offline';
  }

  function offlineBanner() {
    if (S.status === 'online') return '';
    return `<div class="offline-banner">Geen verbinding met Homey${S.error ? `: ${esc(S.error)}` : ''}. De waarden hieronder kunnen verouderd zijn.</div>`;
  }

  // ----- Energie-gegevens samenvatten -----
  function energy() {
    const r = S.roles || {};
    const grid = cap(r.p1, 'measure_power');
    const solar = cap(r.solar, 'measure_power');
    const batt = r.battery;
    let house = cap(batt, 'measure_power.load');
    if (house == null && grid != null) house = grid + (solar || 0);
    return {
      grid, solar, house,
      soc: cap(batt, 'measure_battery'),
      battPower: cap(batt, 'measure_power'),
      battStatus: batt ? capTitle(batt, 'anker_battery_status', cap(batt, 'anker_battery_status')) : null,
      today: cap(r.p1, 'meter_power.daily'),
      gasToday: cap(r.p1, 'meter_gas.daily'),
      phasePct: cap(r.p1, 'net_load_phase1_pct'),
      tariff: cap(r.p1, 'tariff'),
    };
  }

  function gridLabel(w) {
    if (w == null) return 'Net';
    return w < 0 ? 'Teruglevering' : 'Van het net';
  }

  // ----- Tabblad Overzicht -----
  // ===================== Woning: 3D-miniatuur en plattegronden =====================
  const HOUSE_FLOORS = ['kelder', 'begane-grond', 'eerste', 'zolder', 'garage', 'buiten'];
  const devKind = (d) => {
    const c = d.virtualClass || d.class;
    if (c === 'light') return 'light';
    if (c === 'socket') return 'socket';
    if (c === 'thermostat') return 'thermo';
    if (c === 'speaker') return 'speaker';
    if (c === 'tv' || c === 'amplifier' || c === 'tvbox') return 'tv';
    if (c === 'windowcoverings' || c === 'blinds' || c === 'curtain' || c === 'sunshade' || 'windowcoverings_state' in d.caps || 'windowcoverings_set' in d.caps) return 'cover';
    if (/^(washer|dryer|dishwasher|oven|oven_and_microwave|coffeemachine)$/.test(c)) return 'appliance';
    if (c === 'sensor' || c === 'homealarm' || c === 'doorbell' || c === 'camera') return 'sensor';
    if ('onoff' in d.caps) return 'socket';
    return 'other';
  };
  const DEV_ICON = { light: '💡', socket: '🔌', thermo: '🌡', speaker: '🔊', tv: '📺', cover: '▤', appliance: '⚙', sensor: '◉', other: '•' };
  const devOn = (d) => (d.caps.speaker_playing === true) || (d.caps.onoff === true);
  const polyCentroid = (poly) => poly.reduce((a, p) => [a[0] + p[0] / poly.length, a[1] + p[1] / poly.length], [0, 0]);

  // Welke kamer hoort bij een Homey-zone? Zoek op naam, anders bij de bovenliggende zone.
  function roomForZone(zid) {
    const H = window.HOUSE; if (!H) return null;
    const byName = {};
    for (const f of H.floors) for (const r of f.rooms) for (const zn of r.zones || []) byName[zn.toLowerCase()] = { floor: f.id, room: r };
    const floorZone = { 'begane grond': ['begane-grond', 'hal'], 'eerste verdieping': ['eerste', 'overloop'], zolder: ['zolder', 'zolder-4'], thuis: ['buiten', 'tuin'] };
    let id = zid; let guard = 0;
    while (id && S.zones[id] && guard++ < 6) {
      const n = S.zones[id].name.toLowerCase();
      if (byName[n]) return byName[n];
      if (floorZone[n]) { const f = H.floors.find((x) => x.id === floorZone[n][0]); return { floor: f.id, room: f.rooms.find((r) => r.id === floorZone[n][1]) }; }
      id = S.zones[id].parent;
    }
    return null;
  }

  // Plek van elk apparaat: zelf versleept (instellingen) of automatisch verdeeld in de kamer
  function devicePlaces() {
    const H = window.HOUSE; if (!H) return { list: [], loose: [] };
    const saved = (S.settings && S.settings.housePlaces) || {};
    const perRoom = new Map(); const list = []; const loose = [];
    const devs = Object.values(S.devices).filter((d) => !/^(button|remote)$/.test(d.class)).sort((a, b) => a.name.localeCompare(b.name, 'nl'));
    for (const d of devs) {
      if (saved[d.id]) { list.push({ d, floor: saved[d.id].floor, x: saved[d.id].x, z: saved[d.id].z, saved: true }); continue; }
      const hit = roomForZone(d.zone);
      if (!hit || !hit.room) { loose.push(d); continue; }
      const key = `${hit.floor}/${hit.room.id}`;
      if (!perRoom.has(key)) perRoom.set(key, { hit, devs: [] });
      perRoom.get(key).devs.push(d);
    }
    for (const { hit, devs: ds } of perRoom.values()) {
      const r = hit.room;
      const c = r.at || (r.poly ? polyCentroid(r.poly) : [4, 6]);
      const cols = Math.ceil(Math.sqrt(ds.length)); const gap = 0.75;
      ds.forEach((d, i) => {
        const cx = (i % cols) - (cols - 1) / 2; const cz = Math.floor(i / cols) - (Math.ceil(ds.length / cols) - 1) / 2;
        list.push({ d, floor: hit.floor, x: +(c[0] + cx * gap).toFixed(2), z: +(c[1] + 0.45 + cz * gap).toFixed(2), saved: false });
      });
    }
    return { list, loose };
  }

  // ---------- Startbeeld van het huis (foto dag/nacht met live-lagen) ----------
  // Coördinaten in pixels van de afbeelding (1344 x 756). Ramen: welke Homey-zones erachter zitten.
  const HERO = {
    w: 1344, h: 756,
    windows: [
      { zones: ['Gang'], poly: [[340, 407], [360, 410], [360, 452], [340, 449]], ground: { dx: -10 } },
      { zones: ['Woonkamer'], poly: [[408, 446], [475, 452], [520, 452], [520, 525], [475, 512], [410, 500]], ground: {} },
      { zones: ['Woonkamer'], poly: [[604, 437], [659, 420], [659, 482], [604, 500]], ground: { ang: -25 } },
      { zones: ['Woonkamer', 'Keuken'], poly: [[704, 402], [750, 381], [750, 460], [704, 470]], ground: { ang: -25 } },
      { zones: ['Keuken'], poly: [[790, 362], [832, 349], [832, 412], [790, 425]], ground: { ang: -25 } },
      { zones: ['Slaapkamer Erik en Pauline'], poly: [[414, 297], [514, 311], [514, 385], [414, 370]] },
      { zones: ['Slaapkamer Erik en Pauline'], poly: [[298, 276], [357, 285], [357, 303], [298, 293]] },
      { zones: ['Eerste verdieping'], poly: [[704, 284], [742, 274], [742, 285], [704, 295]] },
      { zones: ['Hobby kamer'], poly: [[790, 252], [832, 242], [832, 297], [790, 310]] },
      { zones: ['Hobby Kamer'], poly: [[455, 212], [467, 212], [467, 240], [455, 240]] },
      { zones: ['Garage'], poly: [[984, 334], [1036, 340], [1036, 382], [984, 377]], ground: { ang: 8 } },
    ],
    // tikzones -> plattegrond van die verdieping
    zones: [
      { floor: 'zolder', label: 'Zolder', poly: [[236, 256], [520, 88], [633, 66], [893, 212], [576, 330], [357, 272], [330, 278]] },
      { floor: 'eerste', label: '1e verdieping', poly: [[277, 272], [357, 272], [576, 330], [860, 214], [860, 335], [577, 445], [277, 390]] },
      { floor: 'begane-grond', label: 'Begane grond', poly: [[277, 390], [577, 445], [860, 335], [860, 455], [577, 566], [277, 502]] },
      { floor: 'garage', label: 'Garage', poly: [[925, 312], [965, 250], [1150, 248], [1230, 318], [1215, 330], [1215, 422], [1170, 442], [938, 410], [938, 322]] },
      { floor: 'buiten', label: 'Tuin', poly: [[600, 566], [860, 455], [880, 420], [1240, 395], [1110, 480], [800, 690], [610, 650]] },
    ],
    solarAt: [690, 165],
    // buitenlampen aan de gevel: Homey-lamp herkend aan de naam
    lamps: [
      { id: 'zijgevel', at: [681, 425], match: /zijgevel|zijkant|zijmuur|buitenlamp huis/i },
      { id: 'garage', at: [1064, 365], match: /garage.*buiten|buiten.*garage/i },
    ],
  };
  // Zonnestand (graden boven de horizon) voor de wissel tussen dag- en nachtbeeld; midden van Nederland is nauwkeurig genoeg.
  function sunAltitude(date = new Date(), lat = 52.4, lon = 5.0) {
    const rad = Math.PI / 180; const d = date.getTime() / 864e5 + 2440587.5 - 2451545.0;
    const g = (357.529 + 0.98560028 * d) * rad; const q = 280.459 + 0.98564736 * d;
    const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad; const e = (23.439 - 0.00000036 * d) * rad;
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)); const dec = Math.asin(Math.sin(e) * Math.sin(L));
    const gmst = (18.697374558 + 24.06570982441908 * d) % 24; const ha = ((gmst * 15 + lon) * rad) - ra;
    return Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha)) / rad;
  }
  const nightness = () => { const a = sunAltitude(); return Math.max(0, Math.min(1, (2 - a) / 8)); };
  const heroMode = () => { try { return localStorage.getItem('td-house-view') || 'foto'; } catch (e) { return 'foto'; } };
  // lampen per zone (ook in onderliggende zones), voor het oplichten van de ramen
  const FLOOR_ZONES = new Set(['begane grond', 'eerste verdieping', 'zolder', 'thuis']);
  function zoneLight(names) {
    const want = new Set(names.map((n) => n.toLowerCase()));
    let best = 0;
    for (const d of Object.values(S.devices)) {
      if (devKind(d) !== 'light' || !d.caps.onoff) continue;
      let z = d.zone; let hit = false; let guard = 0;
      while (z && S.zones[z] && guard < 6) {
        const nm = S.zones[z].name.toLowerCase();
        // een verdiepingszone (zoals "Eerste verdieping") telt alleen voor lampen die er direct in hangen
        if (want.has(nm) && (guard === 0 || !FLOOR_ZONES.has(nm))) { hit = true; break; }
        z = S.zones[z].parent; guard++;
      }
      if (hit) best = Math.max(best, d.caps.dim == null ? 1 : Math.max(0.35, Number(d.caps.dim)));
    }
    return best;
  }
  let heroEl = null; let heroSig = '';
  function heroBuild() {
    heroEl = document.createElement('div'); heroEl.className = 'hero';
    heroEl.innerHTML = `<img class="hero-img day" src="/img/huis-dag.jpg" alt="Ons huis overdag" draggable="false">
      <img class="hero-img night" src="/img/huis-nacht.jpg" alt="" draggable="false">
      <svg class="hero-svg" viewBox="0 0 ${HERO.w} ${HERO.h}" preserveAspectRatio="xMidYMid meet" aria-hidden="false">
        <defs><filter id="hsoft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="9"/></filter>${heroMasks()}</defs>
        <g class="hero-glow"></g><g class="hero-hit"></g></svg>
      <div class="hero-badges"></div>`;
  }
  // per raam een zacht masker: het glas, een gloed eromheen en (begane grond) een lichtplek op de grond
  function heroMasks() {
    const pts = (p) => p.map((q) => q.join(',')).join(' ');
    return HERO.windows.map((w, i) => {
      const xs = w.poly.map((p) => p[0]); const ys = w.poly.map((p) => p[1]);
      const g = w.ground ? `<ellipse cx="${(xs.reduce((a, b) => a + b, 0) / xs.length + (w.ground.dx || 0)).toFixed(0)}" cy="${Math.max(...ys) + 18}" rx="${((Math.max(...xs) - Math.min(...xs)) * 0.9).toFixed(0)}" ry="16" transform="rotate(${w.ground.ang || -12} ${(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(0)} ${Math.max(...ys) + 18})" fill="#fff"/>` : '';
      return `<mask id="hwm${i}" maskUnits="userSpaceOnUse" x="0" y="0" width="${HERO.w}" height="${HERO.h}"><g filter="url(#hsoft)"><polygon points="${pts(w.poly)}" fill="#fff" stroke="#fff" stroke-width="22" stroke-linejoin="round"/>${g}</g><polygon points="${pts(w.poly)}" fill="#fff"/></mask>`;
    }).join('') + HERO.lamps.map((l) => `<mask id="hlm-${l.id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${HERO.w}" height="${HERO.h}"><ellipse cx="${l.at[0]}" cy="${l.at[1] + 32}" rx="44" ry="56" fill="#fff" filter="url(#hsoft)"/></mask>`).join('');
  }
  function lampOn(l) {
    let best = 0;
    for (const d of Object.values(S.devices)) if (devKind(d) === 'light' && d.caps.onoff && l.match.test(d.name)) best = Math.max(best, d.caps.dim == null ? 1 : Math.max(0.35, Number(d.caps.dim)));
    return best;
  }
  function updateHero() {
    if (!heroEl) return;
    const n = nightness(); const e = energy();
    const lights = HERO.windows.map((w) => zoneLight(w.zones));
    const lamps = HERO.lamps.map(lampOn);
    const t = S.roles.thermostat ? cap(S.roles.thermostat, 'measure_temperature') : null;
    const sig = JSON.stringify([n.toFixed(2), lights, lamps, e.solar, e.soc, e.battPower, e.grid, e.house, t]);
    if (sig === heroSig) return; heroSig = sig;
    heroEl.style.setProperty('--night', n.toFixed(3));
    const pts = (p) => p.map((q) => q.join(',')).join(' ');
    // binnenlicht: het verlichte nachtbeeld per raam laten doorschemeren, alleen als het donker is
    heroEl.querySelector('.hero-glow').innerHTML = n < 0.05 ? '' : HERO.windows.map((w, i) => lights[i]
      ? `<image href="/img/huis-nacht-licht.jpg" x="0" y="0" width="${HERO.w}" height="${HERO.h}" mask="url(#hwm${i})" style="opacity:${(n * (0.45 + 0.55 * lights[i])).toFixed(2)}"/>` : '').join('')
      + HERO.lamps.map((l, i) => lamps[i] ? `<image href="/img/huis-nacht-lamp.jpg" x="0" y="0" width="${HERO.w}" height="${HERO.h}" mask="url(#hlm-${l.id})" style="opacity:${(n * (0.5 + 0.5 * lamps[i])).toFixed(2)}"/>` : '').join('');
    heroEl.querySelector('.hero-hit').innerHTML = HERO.zones.map((z) => `<polygon class="hh-zone" points="${pts(z.poly)}" data-house="open" data-floor="${z.floor}"><title>${esc(z.label)}</title></polygon>`).join('');
    const sun = e.solar || 0; const bp = e.battPower;
    const battTxt = e.soc == null ? '' : `${nl(e.soc)}%${bp != null && Math.abs(bp) > 30 ? ` · ${bp > 0 ? 'laadt' : 'levert'} ${fmtW(Math.abs(bp))}` : ''}`;
    const [sx, sy] = HERO.solarAt;
    heroEl.querySelector('.hero-badges').innerHTML = `
      <button type="button" class="hb hb-sun${sun > 50 ? ' live' : ''}" data-tab="energie" style="left:${(sx / HERO.w * 100).toFixed(2)}%;top:${(sy / HERO.h * 100).toFixed(2)}%">☀ ${sun > 5 ? fmtW(sun) : 'geen zon'}</button>
      <div class="hb-strip">
        ${e.house != null ? `<span class="hb">🏠 ${fmtW(e.house)}</span>` : ''}
        ${battTxt ? `<span class="hb">🔋 ${battTxt}</span>` : ''}
        ${e.grid != null ? `<span class="hb">${e.grid < 0 ? '↗ terug' : '⚡ net'} ${fmtW(Math.abs(e.grid))}</span>` : ''}
        ${t != null ? `<span class="hb">🌡 ${nl(t, 1)}° binnen</span>` : ''}
      </div>`;
  }

  // ---------- 3D-kaart op Overzicht ----------
  let house3d = null; let houseEl = null; let houseLoading = false; let houseSig = '';
  function houseCard() {
    if (!window.HOUSE) return '';
    const foto = heroMode() === 'foto' || ui.houseFailed;
    return `<section class="card s12 house-card">
      <div class="card-head"><h2>Ons huis</h2><span class="muted gz-small">${foto ? 'tik op een verdieping, de garage of de tuin' : 'sleep om te draaien · tik op een verdieping'} · <button type="button" class="linkbtn" data-house="mode">${foto ? '3D-model' : 'Foto'}</button></span></div>
      <div id="house-slot" class="house-slot${foto ? ' is-foto' : ''}"></div>
      <div class="house-floors">${HOUSE_FLOORS.map((f) => `<button type="button" class="chip" data-house="open" data-floor="${f}">${esc(window.HOUSE.floors.find((x) => x.id === f).name)}</button>`).join('')}</div>
    </section>`;
  }
  function attachHouse() {
    const slot = document.getElementById('house-slot');
    if (!slot) return;
    if (slot.classList.contains('is-foto')) {
      if (!heroEl) heroBuild();
      if (heroEl.parentNode !== slot) slot.appendChild(heroEl);
      updateHero(); return;
    }
    if (!houseEl) { houseEl = document.createElement('div'); houseEl.className = 'house-3d'; }
    if (houseEl.parentNode !== slot) slot.appendChild(houseEl);
    if (!house3d && !houseLoading) {
      houseLoading = true;
      import('/house3d.js').then((m) => {
        house3d = m.mountHouse(houseEl, { openRoof: true, dark: document.documentElement.classList.contains('th-dark'), onPick: (f) => { ui.house = { floor: f || 'begane-grond' }; ui.lastOvHtml = ''; schedule(); } });
        houseSig = ''; updateHouse3d();
      }).catch((e) => { console.warn('3D-woning niet beschikbaar', e); ui.houseFailed = true; ui.lastOvHtml = ''; schedule(); });
    } else updateHouse3d();
  }
  function updateHouse3d() {
    if (!house3d) return;
    const { list } = devicePlaces();
    const items = list.filter((p) => ['light', 'socket', 'appliance'].includes(devKind(p.d)) || devOn(p.d)).map((p) => ({ id: p.d.id, floor: p.floor, x: p.x, z: p.z, kind: devKind(p.d), on: devOn(p.d) }));
    const sig = JSON.stringify(items);
    if (sig === houseSig) return;
    houseSig = sig; house3d.setDevices(items);
  }

  // ---------- plattegrond per verdieping ----------
  // Fotorealistische bovenaanzichten (gemaakt op een ondergrond uit het 3D-model): positie en maat in meters
  const PLAN_IMG = {
    eerste: { src: '/img/plan-eerste.webp', x: -0.4605, z: -0.0456, w: 9.737, h: 14.472 },
    'begane-grond': { src: '/img/plan-begane-grond.jpg', x: -1.028, z: -0.357, w: 11.22, h: 15.17, bleed: true },
  };
  function planView() {
    const H = window.HOUSE; const fid = ui.house.floor || 'begane-grond';
    const fl = H.floors.find((f) => f.id === fid) || H.floors[1];
    const { list, loose } = devicePlaces();
    const here = list.filter((p) => p.floor === fl.id);
    const pts = [...fl.outline, ...fl.rooms.flatMap((r) => r.poly || [])];
    const xs = pts.map((p) => p[0]); const zs = pts.map((p) => p[1]);
    const pad = 0.9; const vb = [Math.min(...xs) - pad, Math.min(...zs) - pad, Math.max(...xs) - Math.min(...xs) + 2 * pad, Math.max(...zs) - Math.min(...zs) + 2 * pad];
    const path = (poly) => `M${poly.map((p) => `${p[0]},${p[1]}`).join('L')}Z`;
    const rooms = fl.rooms.filter((r) => r.poly).map((r) => `<path class="hp-room t-${r.type}${r.outside ? ' out' : ''}" d="${path(r.poly)}"/>`).join('');
    const area = (poly) => Math.abs(poly.reduce((a, p, i) => { const q = poly[(i + 1) % poly.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
    const labels = fl.rooms.filter((r) => r.name && (!r.poly || area(r.poly) >= 1)).map((r) => { const c = r.at || polyCentroid(r.poly); return `<text class="hp-label" x="${c[0].toFixed(2)}" y="${(c[1] - 0.25).toFixed(2)}">${esc(r.name)}</text>`; }).join('');
    const img = PLAN_IMG[fl.id];
    const walls = fl.outdoor || img ? '' : `<path class="hp-wall" d="${path(fl.outline)}"/>`;
    // foto als ondergrond; 's avonds worden kamers zonder licht donker en kamers met licht warm
    let photo = '';
    if (img) {
      const n = nightness();
      const litRooms = fl.rooms.filter((r) => r.zones && (r.light || (r.poly && r.type !== 'label'))).map((r) => ({ r, p: r.light || r.poly, lit: zoneLight(r.zones) })).filter((x) => x.lit);
      const cut = litRooms.map((x) => `<path d="${path(x.p)}" fill="#000" style="opacity:${(0.6 + 0.4 * x.lit).toFixed(2)}"/>`).join('');
      const warm = litRooms.map((x) => `<path class="hp-lit" d="${path(x.p)}" style="opacity:${(0.15 + 0.3 * n * x.lit).toFixed(2)}"/>`).join('');
      const shade = n > 0.05 ? `<mask id="pm-${fl.id}" maskUnits="userSpaceOnUse" x="${img.x}" y="${img.z}" width="${img.w}" height="${img.h}">${img.bleed ? `<rect x="${img.x}" y="${img.z}" width="${img.w}" height="${img.h}" fill="#fff"/>` : `<path d="${path(fl.outline)}" fill="#fff" stroke="#fff" stroke-width="0.45" stroke-linejoin="round"/>`}<g filter="url(#pm-soft)">${cut}</g></mask>
        <filter id="pm-soft"><feGaussianBlur stdDeviation="0.12"/></filter>
        <rect class="hp-dark" x="${img.x}" y="${img.z}" width="${img.w}" height="${img.h}" mask="url(#pm-${fl.id})" style="opacity:${(0.62 * n).toFixed(2)}"/>${warm}` : warm;
      photo = `<image href="${img.src}" x="${img.x}" y="${img.z}" width="${img.w}" height="${img.h}" preserveAspectRatio="none"/>${shade}`;
    }
    const sel = ui.houseSel && S.devices[ui.houseSel] ? S.devices[ui.houseSel] : null;
    const marks = here.map((p) => {
      const k = devKind(p.d); const on = devOn(p.d);
      const val = k === 'thermo' && p.d.caps.measure_temperature != null ? `${nl(p.d.caps.measure_temperature, 1)}°` : k === 'sensor' && p.d.caps.measure_temperature != null ? `${nl(p.d.caps.measure_temperature, 1)}°` : '';
      return `<g class="hp-dev k-${k}${on ? ' on' : ''}${sel && sel.id === p.d.id ? ' sel' : ''}${p.d.available === false ? ' off' : ''}" data-house="dev" data-id="${esc(p.d.id)}" transform="translate(${p.x} ${p.z})">
        <circle r="0.32"/><text class="hp-ico" y="0.11">${DEV_ICON[k]}</text>${val ? `<text class="hp-val" y="0.72">${esc(val)}</text>` : ''}<title>${esc(p.d.name)}</title></g>`;
    }).join('');
    const tabs = HOUSE_FLOORS.map((f) => { const n = list.filter((p) => p.floor === f).length; return `<button type="button" class="chip ${f === fl.id ? 'on' : ''}" data-house="floor" data-floor="${f}">${esc(H.floors.find((x) => x.id === f).name)}${n ? ` <small>${n}</small>` : ''}</button>`; }).join('');
    return `<div class="grid"><section class="card s12 plan-card">
      <div class="card-head"><h2><button type="button" class="linkbtn" data-house="close">‹ Huis</button> ${esc(fl.name)}</h2>
        <div class="plan-acts">${ui.houseEdit ? '<span class="muted gz-small">Sleep een apparaat naar de juiste plek</span><button type="button" class="btn" data-house="edit">Klaar</button>' : '<button type="button" class="btn" data-house="edit">Plek aanpassen</button>'}</div></div>
      <div class="plan-tabs">${tabs}</div>
      <div class="plan-wrap"><svg class="plan-svg${ui.houseEdit ? ' editing' : ''}" viewBox="${vb.map((v) => v.toFixed(2)).join(' ')}" preserveAspectRatio="xMidYMid meet" data-floor="${fl.id}">${img ? photo : `${rooms}${walls}${labels}`}${marks}</svg></div>
      ${sel ? houseDevPanel(sel) : '<p class="muted gz-small" style="margin:0">Tik op een lamp of stekker om hem aan of uit te zetten; tik op andere apparaten voor details.</p>'}
      ${loose.length && fl.id === 'buiten' ? `<div class="plan-loose"><span class="muted gz-small">Zonder kamer in Homey:</span> ${loose.map((d) => `<button type="button" class="chip" data-house="dev" data-id="${esc(d.id)}">${DEV_ICON[devKind(d)]} ${esc(d.name)}</button>`).join('')}</div>` : ''}
    </section></div>`;
  }
  function houseDevPanel(d) {
    const k = devKind(d); const c = d.caps; const zone = S.zones[d.zone] ? S.zones[d.zone].name : '';
    const rows = [];
    if ('onoff' in c) rows.push(`<button type="button" class="btn ${c.onoff ? 'primary' : ''}" data-house="toggle" data-id="${esc(d.id)}">${c.onoff ? 'Aan' : 'Uit'}</button>`);
    if ('dim' in c) rows.push(`<label class="hd-dim">Helderheid <input type="range" min="1" max="100" value="${Math.round((c.dim || 0) * 100)}" data-house-dim="${esc(d.id)}"></label>`);
    if (k === 'cover') {
      rows.push(`<span class="hd-cover"><button type="button" class="btn" data-house="cover" data-id="${esc(d.id)}" data-state="up">▲ Open</button><button type="button" class="btn" data-house="cover" data-id="${esc(d.id)}" data-state="idle">■ Stop</button><button type="button" class="btn" data-house="cover" data-id="${esc(d.id)}" data-state="down">▼ Dicht</button></span>`);
      if ('windowcoverings_set' in c) rows.push(`<label class="hd-dim">Stand <input type="range" min="0" max="100" value="${Math.round((Number(c.windowcoverings_set) || 0) * 100)}" data-house-set="${esc(d.id)}"></label>`);
    }
    if (k === 'speaker' || k === 'tv') {
      if ('speaker_playing' in c) rows.push(`<button type="button" class="btn" data-house="play" data-id="${esc(d.id)}">${c.speaker_playing ? '⏸ Pauze' : '▶ Afspelen'}</button>`);
      if ('volume_set' in c) rows.push(`<label class="hd-dim">Volume <input type="range" min="0" max="100" value="${Math.round((Number(c.volume_set) || 0) * 100)}" data-house-vol="${esc(d.id)}"></label>`);
      if ('volume_mute' in c) rows.push(`<button type="button" class="btn ${c.volume_mute ? 'primary' : ''}" data-house="mute" data-id="${esc(d.id)}">${c.volume_mute ? '🔇 Gedempt' : '🔈 Dempen'}</button>`);
      if ('channel_up' in c) rows.push(`<span class="hd-cover"><button type="button" class="btn" data-house="btn" data-cap="channel_down" data-id="${esc(d.id)}">Zender −</button><button type="button" class="btn" data-house="btn" data-cap="channel_up" data-id="${esc(d.id)}">Zender +</button></span>`);
      if (k === 'speaker') rows.push(`<button type="button" class="btn primary" data-house="music" data-id="${esc(d.id)}" data-tab="muziek">♫ Muziek kiezen</button>`);
    }
    if ('target_temperature' in c) rows.push(`<span class="hd-temp"><button type="button" class="btn" data-house="temp" data-id="${esc(d.id)}" data-delta="-0.5">−</button><strong>${nl(c.target_temperature, 1)}°</strong><button type="button" class="btn" data-house="temp" data-id="${esc(d.id)}" data-delta="0.5">+</button></span>`);
    const facts = [];
    if (c.measure_temperature != null) facts.push(`${nl(c.measure_temperature, 1)} °C`);
    if (c.measure_humidity != null) facts.push(`${nl(c.measure_humidity)}% vocht`);
    if (c.measure_power != null) facts.push(`${fmtW(c.measure_power)}`);
    if (c.measure_battery != null) facts.push(`batterij ${nl(c.measure_battery)}%`);
    if (c.display_status) facts.push(String(c.display_status));
    if (c.alarm_motion != null) facts.push(c.alarm_motion ? 'beweging' : 'geen beweging');
    if (c.alarm_contact != null) facts.push(c.alarm_contact ? 'open' : 'dicht');
    if (k === 'cover' && c.windowcoverings_set != null) facts.push(`${Math.round(Number(c.windowcoverings_set) * 100)}% open`);
    else if (k === 'cover' && c.windowcoverings_state) facts.push(({ up: 'gaat open', down: 'gaat dicht', idle: 'staat stil' })[c.windowcoverings_state] || c.windowcoverings_state);
    if (k === 'speaker' && c.speaker_track) facts.push(`${c.speaker_playing ? '▶' : '⏸'} ${c.speaker_track}`);
    return `<div class="hd-panel"><div><b>${DEV_ICON[k]} ${esc(d.name)}</b><br><small class="muted">${esc(zone)}${d.available === false ? ' · niet bereikbaar' : ''}${facts.length ? ` · ${esc(facts.join(' · '))}` : ''}</small></div>
      <div class="hd-ctrl">${rows.join('')}${ui.houseEdit && S.settings.housePlaces && S.settings.housePlaces[d.id] ? `<button type="button" class="linkbtn" data-house="reset" data-id="${esc(d.id)}">Automatische plek</button>` : ''}<button type="button" class="linkbtn" data-house="unsel">Sluiten</button></div></div>`;
  }

  // klikken en slepen op de plattegrond
  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-house]');
    if (!b) return;
    const k = b.dataset.house; const id = b.dataset.id;
    const toast = (m) => window.tdToast && window.tdToast(m);
    if (k === 'open' || k === 'floor') { ui.house = { floor: b.dataset.floor }; ui.houseSel = null; }
    else if (k === 'close') { ui.house = null; ui.houseSel = null; ui.houseEdit = false; }
    else if (k === 'edit') ui.houseEdit = !ui.houseEdit;
    else if (k === 'mode') { try { localStorage.setItem('td-house-view', heroMode() === 'foto' ? '3d' : 'foto'); } catch (e) { /* geen opslag */ } }
    else if (k === 'unsel') ui.houseSel = null;
    else if (k === 'dev') {
      if (ui.houseMoved) { ui.houseMoved = false; return; }
      const d = S.devices[id]; if (!d) return;
      const kind = devKind(d);
      if (!ui.houseEdit && (kind === 'light' || kind === 'socket') && 'onoff' in d.caps && ui.houseSel !== id) {
        try { await setCap(id, 'onoff', !d.caps.onoff); d.caps.onoff = !d.caps.onoff; } catch (e) { toast(e.message); }
      }
      ui.houseSel = id;
    } else if (k === 'toggle') { const d = S.devices[id]; try { await setCap(id, 'onoff', !d.caps.onoff); d.caps.onoff = !d.caps.onoff; } catch (e) { toast(e.message); } }
    else if (k === 'temp') { const d = S.devices[id]; const t = Math.round(((Number(d.caps.target_temperature) || 19) + Number(b.dataset.delta)) * 2) / 2; try { await setCap(id, 'target_temperature', t); d.caps.target_temperature = t; } catch (e) { toast(e.message); } }
    else if (k === 'cover') { try { await setCap(id, 'windowcoverings_state', b.dataset.state); toast(({ up: 'Screen gaat open', down: 'Screen gaat dicht', idle: 'Screen gestopt' })[b.dataset.state]); } catch (e) { toast(e.message); } }
    else if (k === 'play') { const d = S.devices[id]; try { await setCap(id, 'speaker_playing', !d.caps.speaker_playing); d.caps.speaker_playing = !d.caps.speaker_playing; } catch (e) { toast(e.message); } }
    else if (k === 'mute') { const d = S.devices[id]; try { await setCap(id, 'volume_mute', !d.caps.volume_mute); d.caps.volume_mute = !d.caps.volume_mute; } catch (e) { toast(e.message); } }
    else if (k === 'btn') { try { await setCap(id, b.dataset.cap, true); } catch (e) { toast(e.message); } }
    else if (k === 'music') { ui.speaker = id; ui.speakerAt = Date.now(); try { localStorage.setItem('td-speaker', id); } catch (e) { /* geen opslag */ } ui.house = null; ui.houseSel = null; }
    else if (k === 'reset') { try { S.settings = await api('PUT', '/api/settings', { housePlaces: { [id]: null } }); } catch (e) { toast(e.message); } }
    ui.lastOvHtml = ''; schedule();
  });
  document.addEventListener('change', async (ev) => {
    const ds = ev.target.dataset || {};
    const map = [['houseDim', 'dim'], ['houseSet', 'windowcoverings_set'], ['houseVol', 'volume_set']].find(([k]) => ds[k]);
    if (!map) return;
    try { await setCap(ds[map[0]], map[1], Number(ev.target.value) / 100); } catch (e) { if (window.tdToast) window.tdToast(e.message); }
  });
  // slepen in de bewerkmodus
  document.addEventListener('pointerdown', (ev) => {
    if (!ui.houseEdit) return;
    const g = ev.target.closest && ev.target.closest('.hp-dev'); const svg = g && g.ownerSVGElement;
    if (!g || !svg) return;
    ev.preventDefault();
    const id = g.dataset.id; const floor = svg.dataset.floor; ui.houseDrag = true; let moved = false;
    const toLocal = (e) => { const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; return pt.matrixTransform(svg.getScreenCTM().inverse()); };
    const move = (e) => { const p = toLocal(e); moved = true; g.setAttribute('transform', `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)})`); };
    const upH = async (e) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', upH);
      ui.houseDrag = false;
      if (moved) {
        ui.houseMoved = true; setTimeout(() => { ui.houseMoved = false; }, 300);
        const p = toLocal(e);
        try { S.settings = await api('PUT', '/api/settings', { housePlaces: { [id]: { floor, x: p.x, z: p.y } } }); } catch (err) { if (window.tdToast) window.tdToast(err.message); }
      }
      ui.lastOvHtml = ''; schedule();
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', upH);
  });

  function overzicht() {
    if (ui.house) return `${offlineBanner()}${planView()}`;
    const e = energy();
    return `${offlineBanner()}
    <div class="grid">
      ${houseCard()}
      <section class="card s6">
        <div class="card-head"><h2>Energie nu</h2><span>P1-meter</span></div>
        <div><div class="big">${fmtW(e.grid == null ? null : Math.abs(e.grid))}</div><div class="muted" style="font-size:13px">${gridLabel(e.grid)}${e.phasePct != null ? ` · ${nl(e.phasePct)}% van je aansluiting` : ''}</div></div>
        <div class="flow">
          <div class="chipbox c-sun"><span class="label">Zon</span><span class="val">${fmtW(e.solar)}</span></div>
          <div class="chipbox c-plain"><span class="label">Batterij</span><span class="val">${e.soc == null ? '–' : `${nl(e.soc)}%`}</span><span class="sub">${esc(e.battStatus || '')}</span></div>
          <div class="chipbox c-ok"><span class="label">Huis</span><span class="val">${fmtW(e.house)}</span></div>
          <div class="chipbox c-net"><span class="label">Vandaag</span><span class="val">${fmtKwh(e.today)}</span></div>
        </div>
      </section>
      ${klimaatCard('s3')}
      <section class="card s3">
        <div class="card-head"><h2>Snel</h2></div>
        <div class="rows">
          <button type="button" class="btn primary" data-act="lights-all" data-on="false">Alle lampen uit</button>
          <button type="button" class="btn" data-act="lights-all" data-on="true">Alle lampen aan</button>
          <div class="actions2">
            <button type="button" class="btn" data-act="covers-all" data-state="down">Screens dicht</button>
            <button type="button" class="btn" data-act="covers-all" data-state="up">Screens open</button>
          </div>
        </div>
      </section>
      ${lampenCard('s7')}
      ${screensCard('s5')}
      ${(() => { const pc = puntenCard('s4'); return muziekStrip(pc ? 's8' : 's12') + pc; })()}
    </div>`;
  }

  // ---------- punten (klein staafdiagram, gegevens van het Gezin-tabblad) ----------
  async function loadScores() {
    try {
      const d = new Date();
      const t = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const r = await fetch(`/api/family?date=${t}`);
      if (!r.ok) return;
      ui.scores = await r.json();
      schedule();
    } catch (e) { /* geen punten tonen */ }
  }
  let scoreTimer;
  function loadScoresSoon() { clearTimeout(scoreTimer); scoreTimer = setTimeout(loadScores, 400); }

  function puntenCard(span) {
    const f = ui.scores;
    if (!f || !f.profiles || !f.profiles.length) return '';
    const pts = f.points || {};
    const wk = f.weekPoints || {};
    const people = [...f.profiles].sort((a, b) => (pts[b.id] || 0) - (pts[a.id] || 0));
    const max = Math.max(1, ...people.map((p) => pts[p.id] || 0));
    const lead = (wk[people.slice().sort((a, b) => (wk[b.id] || 0) - (wk[a.id] || 0))[0].id] || 0) > 0
      ? people.slice().sort((a, b) => (wk[b.id] || 0) - (wk[a.id] || 0))[0].id : null;
    const rows = people.map((p) => {
      const v = pts[p.id] || 0;
      const w = wk[p.id] || 0;
      return `<div class="pt-row" style="--c:${esc(p.color || '#6B7280')}">
        <span class="pt-name">${esc(p.name)}${lead === p.id ? ' <span class="pt-crown" title="Meeste punten deze week">★</span>' : ''}</span>
        <span class="pt-bar"><i style="width:${Math.max(v ? 4 : 0, Math.round((v / max) * 100))}%"></i></span>
        <span class="pt-val"><b>${v}</b>${w ? `<small>+${w}</small>` : ''}</span>
      </div>`;
    }).join('');
    return `<section class="card ${span}">
      <div class="card-head"><h2>Punten</h2><button type="button" class="linkbtn" data-tab="gezin">Naar Gezin</button></div>
      <div class="pt-list">${rows}</div>
    </section>`;
  }

  function klimaatCard(span) {
    const id = S.roles.thermostat;
    const d = dev(id);
    if (!d) return `<section class="card ${span}"><div class="card-head"><h2>Klimaat</h2></div><p class="muted">Geen thermostaat gevonden.</p></section>`;
    const target = d.caps.target_temperature;
    const now = d.caps.measure_temperature;
    const mode = d.caps.thermostat_mode;
    return `<section class="card ${span}">
      <div class="card-head"><h2>Klimaat</h2><span>${esc(d.name)}</span></div>
      <div class="thermo">
        <div class="thermo-dial"><strong>${target == null ? '–' : `${nl(target, target % 1 ? 1 : 0)}°`}</strong><span>${now == null ? '' : `nu ${nl(now, 1)}°`}</span></div>
        <div class="rows" style="gap:10px">
          <button type="button" class="round" data-act="temp" data-delta="0.5" aria-label="Temperatuur omhoog" ${d.available ? '' : 'disabled'}>+</button>
          <button type="button" class="round" data-act="temp" data-delta="-0.5" aria-label="Temperatuur omlaag" ${d.available ? '' : 'disabled'}>−</button>
        </div>
      </div>
      ${mode ? `<span class="muted" style="font-size:13px">Modus: ${esc(capTitle(id, 'thermostat_mode', mode))}</span>` : ''}
      ${d.available ? '' : '<span class="muted" style="font-size:13px">Thermostaat is onbeschikbaar</span>'}
    </section>`;
  }

  function groupByZone(filter) {
    const groups = {};
    for (const d of Object.values(S.devices)) {
      if (!filter(d)) continue;
      (groups[d.zone] = groups[d.zone] || []).push(d);
    }
    return Object.entries(groups)
      .map(([zid, list]) => ({ zid, name: zoneName(zid), list: list.sort((a, b) => a.name.localeCompare(b.name, 'nl')) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'nl'));
  }

  function lampenCard(span) {
    const groups = groupByZone((d) => isLight(d) && 'onoff' in d.caps);
    const total = Object.values(S.devices).filter((d) => isLight(d) && d.caps.onoff === true).length;
    const rows = groups.map((g) => {
      const on = g.list.filter((d) => d.caps.onoff === true).length;
      const open = !!ui.expanded[g.zid];
      return `<div>
        <div class="row">
          <button type="button" class="name" data-act="expand" data-zone="${esc(g.zid)}" aria-expanded="${open}">
            <strong>${esc(g.name)}</strong><span>${on} van ${g.list.length} aan</span>
          </button>
          <button type="button" class="switch" role="switch" aria-checked="${on > 0}" aria-label="Lampen ${esc(g.name)}" data-act="lights-zone" data-zone="${esc(g.zid)}" data-on="${on === 0}"></button>
        </div>
        ${open ? `<div class="sub-rows">${g.list.map((d) => `
          <div class="sub-row"><span>${esc(d.name)}${d.caps.dim != null && d.caps.onoff ? ` <span class="muted">· ${nl(d.caps.dim * 100)}%</span>` : ''}</span>
          <button type="button" class="switch" role="switch" aria-checked="${d.caps.onoff === true}" aria-label="${esc(d.name)}" data-act="toggle" data-id="${esc(d.id)}" ${d.available ? '' : 'disabled'}></button></div>`).join('')}</div>` : ''}
      </div>`;
    }).join('');
    return `<section class="card ${span}">
      <div class="card-head"><h2>Lampen</h2><span>${total} aan</span></div>
      <div class="rows">${rows || '<p class="muted">Geen lampen gevonden.</p>'}</div>
    </section>`;
  }

  const ICON_UP = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>';
  const ICON_DOWN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  const ICON_STOP = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';

  function screensCard(span) {
    const groups = groupByZone(isCover);
    const rows = groups.map((g) => `
      <div class="row">
        <div class="name"><strong>${esc(g.name)}</strong><span>${g.list.length === 1 ? esc(g.list[0].name) : `${g.list.length} screens`}</span></div>
        <div class="cover-btns">
          <button type="button" class="tile-btn" data-act="covers-zone" data-zone="${esc(g.zid)}" data-state="up" aria-label="${esc(g.name)} open">${ICON_UP}</button>
          <button type="button" class="tile-btn" data-act="covers-zone" data-zone="${esc(g.zid)}" data-state="idle" aria-label="${esc(g.name)} stop">${ICON_STOP}</button>
          <button type="button" class="tile-btn" data-act="covers-zone" data-zone="${esc(g.zid)}" data-state="down" aria-label="${esc(g.name)} dicht">${ICON_DOWN}</button>
        </div>
      </div>`).join('');
    return `<section class="card ${span}">
      <div class="card-head"><h2>Screens</h2><span>per ruimte</span></div>
      <div class="rows">${rows || '<p class="muted">Geen screens gevonden.</p>'}</div>
    </section>`;
  }

  // ----- Tabblad Energie -----
  function energie() {
    const e = energy();
    const r = S.roles || {};
    const b = r.battery;
    const rated = cap(b, 'anker_rated_energy');
    const soc = e.soc;
    const stored = rated != null && soc != null ? (rated * soc) / 100 : null;
    const kpi = (cls, label, val, sub) => `<div class="chipbox ${cls} s2"><span class="label">${label}</span><span class="val">${val}</span><span class="sub">${sub}</span></div>`;
    const tariff = e.tariff == null ? '' : String(e.tariff).includes('1') ? 'Tarief laag' : 'Tarief normaal';
    return `${offlineBanner()}
    <div class="grid">
      ${kpi('c-net', gridLabel(e.grid), fmtW(e.grid == null ? null : Math.abs(e.grid)), e.phasePct != null ? `${nl(e.phasePct)}% van je fase` : '')}
      ${kpi('c-sun', 'Zon', fmtW(e.solar), esc(capTitle(r.solar, 'inverter_status', cap(r.solar, 'inverter_status')) || ''))}
      ${kpi('c-ok', 'Huis', fmtW(e.house), 'Totaal verbruik nu')}
      ${kpi('c-plain', 'Batterij', soc == null ? '–' : `${nl(soc)}%`, esc(e.battStatus || ''))}
      ${kpi('c-plain', 'Van het net vandaag', fmtKwh(e.today), tariff || 'ingekocht')}
      ${kpi('c-plain', 'Gas vandaag', e.gasToday == null ? '–' : `${nl(e.gasToday, 1)} m³`, '')}

      <section class="card s8">
        <div class="card-head"><h2>Verbruik en zon per uur <small class="muted" style="font-weight:500;font-size:12px">kWh</small></h2>
          ${S.flows && S.flows.available && S.flows.hourly ? '<span class="muted gz-small">links verbruik huis · rechts zon opgewekt</span>' : '<div class="legend"><span><i style="background:var(--accent)"></i>Huis</span><span><i style="background:var(--ring)"></i>Zon</span></div>'}</div>
        ${chart()}
        ${S.flows && S.flows.available && S.flows.hourly ? '' : '<div class="axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>'}
      </section>

      <section class="card s4" style="grid-row: span 2">
        <div class="card-head"><h2>Thuisbatterij</h2><span>${b ? esc(dev(b).name) : ''}${rated ? ` · ${nl(rated)} kWh` : ''}</span></div>
        ${b ? `
        <div class="thermo">
          <div class="ring" style="background: conic-gradient(var(--ok-t) 0 ${soc || 0}%, var(--chip) ${soc || 0}% 100%)">
            <div class="ring-inner"><strong>${soc == null ? '–' : `${nl(soc)}%`}</strong><span>${stored == null ? '' : `${nl(stored, 1)} kWh`}</span></div>
          </div>
          <div class="rows" style="gap:6px;font-size:13px">
            <strong>${esc(e.battStatus || '–')}</strong>
            <span class="muted">${e.battPower ? `${fmtW(Math.abs(e.battPower))}` : 'Geen vermogen'}</span>
            <span class="pill">Modus: ${esc(capTitle(b, 'target_power_mode', cap(b, 'target_power_mode')) || '–')}</span>
          </div>
        </div>
        <div class="kvlist sep">
          <div class="kv"><span>Noodstroomreserve</span><strong>${nl(cap(b, 'anker_backup_reserve_soc'))}%</strong></div>
          <div class="kv"><span>Ontladen tot</span><strong>${nl(cap(b, 'anker_discharge_limit_soc'))}%</strong></div>
          <div class="kv"><span>Laden tot</span><strong>${nl(cap(b, 'anker_charging_limit_soc'))}%</strong></div>
          <div class="kv"><span>Totaal geladen</span><strong>${fmtKwh(cap(b, 'meter_power.charged'))}</strong></div>
          <div class="kv"><span>Totaal ontladen</span><strong>${fmtKwh(cap(b, 'meter_power.discharged'))}</strong></div>
        </div>` : '<p class="muted">Geen thuisbatterij gevonden.</p>'}
        ${b && !dev(b).available ? '<p class="muted">Batterij is onbeschikbaar in Homey.</p>' : ''}
      </section>

      ${flowsCard()}

      ${gasCard()}

      ${costCard()}

      ${priceCard()}
      ${smartCard()}

      ${compareCard()}

      ${heatingCard()}

      ${logCard()}

      <section class="card s4">
        <div class="card-head"><h2>Zonnepanelen</h2><span>${r.solar ? esc(dev(r.solar).name) : ''}</span></div>
        <div class="kvlist">
          <div class="kv"><span>Nu</span><strong>${fmtW(e.solar)}</strong></div>
          <div class="kv"><span>Vandaag</span><strong>${fmtKwh(cap(r.solar, 'meter_power.day'), 2)}</strong></div>
          <div class="kv"><span>Deze maand</span><strong>${fmtKwh(cap(r.solar, 'meter_power.month'))}</strong></div>
          <div class="kv"><span>Dit jaar</span><strong>${fmtKwh(cap(r.solar, 'meter_power.year'), 0)}</strong></div>
        </div>
      </section>

      <section class="card s4">
        <div class="card-head"><h2>Meterstanden</h2><span>P1</span></div>
        <div class="kvlist">
          <div class="kv"><span>Stroom verbruikt</span><strong>${fmtKwh(cap(r.p1, 'meter_power.consumed'), 0)}</strong></div>
          <div class="kv"><span>Stroom teruggeleverd</span><strong>${fmtKwh(cap(r.p1, 'meter_power.returned'), 0)}</strong></div>
          <div class="kv"><span>Gas</span><strong>${cap(r.p1, 'meter_gas') == null ? '–' : `${nl(cap(r.p1, 'meter_gas'), 0)} m³`}</strong></div>
        </div>
      </section>
    </div>`;
  }

  // Uurgrafiek uit de datalogger: verbruik huis opgebouwd uit zon / accu / net, met daarnaast de zonne-opwek
  function flowChart(hr) {
    const max = Math.max(1, ...hr.map((x) => Math.max(x.sun + x.batt + x.grid, x.prod)));
    const kwh = (wh) => (wh < 50 ? '' : nl(wh / 1000, wh >= 10000 ? 0 : 1));
    const pct = (wh) => `${(wh / max) * 100}%`;
    let cols = '';
    for (let i = 0; i < 24; i++) {
      const x = hr[i]; const use = x.sun + x.batt + x.grid;
      const hh = String(i).padStart(2, '0');
      cols += `<div class="col hcol2" title="${hh}:00 – huis ${kwh(use) || 0} kWh (zon ${nl(x.sun / 1000, 2)}, accu ${nl(x.batt / 1000, 2)}, net ${nl(x.grid / 1000, 2)}) · zon opgewekt ${nl(x.prod / 1000, 2)} kWh${x.exp >= 50 ? ` · teruggeleverd ${nl(x.exp / 1000, 2)} kWh` : ''}">
        <div class="bwrap">${use >= 1 ? `<div class="b-stack" style="height:${pct(use)}"><span>${kwh(use)}</span>${x.grid ? `<i class="f-grid" style="flex:${x.grid}"></i>` : ''}${x.batt ? `<i class="f-bat" style="flex:${x.batt}"></i>` : ''}${x.sun ? `<i class="f-sun" style="flex:${x.sun}"></i>` : ''}</div>` : ''}</div>
        <div class="bwrap">${x.prod >= 1 ? `<div class="b-sun b-prod" style="height:${pct(x.prod)}"><span>${kwh(x.prod)}</span></div>` : ''}</div>
      </div>`;
    }
    const t = (k) => hr.reduce((a, x) => a + x[k], 0) / 1000;
    return `<div class="chart hchart2">${cols}</div>
      <div class="axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
      <div class="fl-leg" style="margin-top:6px"><span><b class="f-sun"></b>Zon direct <strong>${nl(t('sun'), 1)} kWh</strong></span><span><b class="f-bat"></b>Accu <strong>${nl(t('batt'), 1)} kWh</strong></span><span><b class="f-grid"></b>Net <strong>${nl(t('grid'), 1)} kWh</strong></span><span><b class="b-prod"></b>Zon opgewekt <strong>${nl(t('prod'), 1)} kWh</strong></span></div>`;
  }

  function chart() {
    if (S.flows && S.flows.available && Array.isArray(S.flows.hourly)) return flowChart(S.flows.hourly);
    const h = S.history;
    if (!h || (!h.consumption && !h.solar)) return '<div class="chart" style="align-items:center;justify-content:center"><span class="muted">Nog geen gegevens voor vandaag</span></div>';
    // Huisverbruik (net + zon ± batterij); valt terug op netafname als er geen huiswaarde is
    const use = h.house || h.consumption || [];
    const sun = h.solar || [];
    const grid = h.consumption || [];
    const max = Math.max(1, ...use.filter((v) => v != null).map(Math.abs), ...sun.filter((v) => v != null));
    const kwh = (w) => (w == null || w < 50 ? '' : nl(w / 1000, w >= 10000 ? 0 : 1));
    let cols = '';
    for (let i = 0; i < 24; i++) {
      const u = use[i] == null ? 0 : Math.max(0, use[i]);
      const s = sun[i] == null ? 0 : Math.max(0, sun[i]);
      const g = grid[i];
      cols += `<div class="col hcol2" title="${String(i).padStart(2, '0')}:00 – huis ${fmtW(use[i])} (${kwh(use[i]) || 0} kWh), zon ${fmtW(sun[i])}${g != null ? `, net ${fmtW(g)}` : ''}">
        <div class="bwrap">${u ? `<div class="b-use" style="height:${(u / max) * 100}%"><span>${kwh(u)}</span></div>` : ''}</div>
        <div class="bwrap">${s ? `<div class="b-sun" style="height:${(s / max) * 100}%"><span>${kwh(s)}</span></div>` : ''}</div>
      </div>`;
    }
    const tot = (arr) => arr.reduce((t, v) => t + (v > 0 ? v : 0), 0) / 1000;
    return `<div class="chart hchart2">${cols}</div>
      <div class="chart-tot muted">Vandaag tot nu: huis <b>${nl(tot(use), 1)} kWh</b> · zon <b>${nl(tot(sun), 1)} kWh</b>${h.house ? ` · van het net <b>${nl(tot(grid), 1)} kWh</b>` : ''}</div>`;
  }

  async function loadHistory() {
    try { S.history = await api('GET', '/api/history/today'); schedule(); } catch (e) { /* stil */ }
    try { S.gas = await api('GET', '/api/history/gas'); schedule(); } catch (e) { /* stil */ }
    try { S.zp = await api('GET', '/api/zonneplan'); schedule(); } catch (e) { /* stil */ }
    try { S.log = await api('GET', '/api/log/status'); schedule(); } catch (e) { /* stil */ }
    try { S.cmp = await api('GET', '/api/history/compare'); schedule(); } catch (e) { /* stil */ }
    try { S.heat = await api('GET', '/api/history/heating'); schedule(); } catch (e) { /* stil */ }
    try { S.costs = await api('GET', '/api/history/costs'); schedule(); } catch (e) { /* stil */ }
    try { S.flows = await api('GET', '/api/flows/today'); schedule(); } catch (e) { /* stil */ }
    try { S.smart = await api('GET', '/api/smart'); schedule(); } catch (e) { /* stil */ }
  }

  // ----- Stroom vandaag: herkomst van het huisverbruik, accu en net -----
  // Wat zon en accu vandaag opleveren, gerekend met de stroomprijs van het moment zelf
  function valueRow(f) {
    const v = f.value;
    const eur = (x) => `€ ${nl(x, 2)}`;
    const per = (p) => (p != null ? ` <small class="muted">(gem. ${eur(p)}/kWh)</small>` : '');
    const sign = (x) => (x >= 0 ? eur(x) : `− ${eur(-x)}`);
    return `<div class="fl-row">
      <div class="fl-h"><span>Opbrengst zon en accu</span><strong class="${v.total >= 0 ? 'fl-pos' : 'fl-neg'}">${sign(v.total)}</strong></div>
      <div class="fl-val">
        <div><span><b class="f-sun"></b>Zon direct in huis</span><strong>${eur(v.sunHouse)}</strong>${per(v.sunHousePrice)}</div>
        <div><span><b class="f-ret"></b>Zon teruggeleverd</span><strong>${eur(v.sunExport)}</strong></div>
        <div><span><b class="f-bat"></b>Accu aan huis</span><strong>${eur(v.battHouse)}</strong>${per(v.battHousePrice)}</div>
        ${v.battExport >= 0.01 ? `<div><span><b class="f-bat"></b>Accu teruggeleverd</span><strong>${eur(v.battExport)}</strong></div>` : ''}
        <div><span><b class="f-grid"></b>Accu laden van net</span><strong>− ${eur(v.gridBatt)}</strong></div>
        <div><span><b class="f-sun"></b>Zon in accu i.p.v. terugleveren</span><strong>− ${eur(v.sunBattMissed)}</strong></div>
      </div>
      <div class="fl-note muted">Accu netto ${sign(v.accuNet)} · elke kWh tegen de prijs van dat kwartier (incl. belasting; teruglevering met saldering, inkoopvergoeding en zonnebonus uit je contract)${v.coverage < 95 ? ` · prijzen voor ${v.coverage}% van de dag bekend` : ''}</div>
    </div>`;
  }
  function flowsCard() {
    const f = S.flows;
    if (!f || !f.available) return '';
    const k = (v) => (v == null ? '–' : `${nl(v, v >= 10 ? 1 : 2)} kWh`);
    const bar = (parts, total) => {
      const t = Math.max(0.001, total || parts.reduce((a, p) => a + (p.v || 0), 0));
      return `<div class="fl-bar">${parts.filter((p) => p.v > 0.005).map((p) => `<i class="${p.c}" style="width:${(p.v / t) * 100}%" title="${esc(p.l)}: ${k(p.v)}"></i>`).join('')}</div>
        <div class="fl-leg">${parts.map((p) => `<span><b class="${p.c}"></b>${esc(p.l)} <strong>${k(p.v)}</strong></span>`).join('')}</div>`;
    };
    const h = f.house; const b = f.battery; const g = f.grid;
    const sunPct = h.total ? Math.round(((h.sun + h.battery) / h.total) * 100) : null;
    const eur = (v) => (v == null ? '–' : `€ ${nl(v, 2)}`);
    return `<section class="card s8">
      <div class="card-head"><h2>Stroom vandaag</h2><span>tot nu · per minuut berekend</span></div>
      <div class="fl-row">
        <div class="fl-h"><span>Verbruik huis${h.ev > 0.2 ? ' + auto' : ''}</span><strong>${k(h.total)}</strong></div>
        ${bar([{ l: 'Zon direct', v: h.sun, c: 'f-sun' }, { l: 'Accu', v: h.battery, c: 'f-bat' }, { l: 'Net', v: h.grid, c: 'f-grid' }], h.total)}
        <div class="fl-note muted">${sunPct != null ? `${sunPct}% uit eigen zon of accu` : ''}${h.ev > 0.2 ? ` · waarvan auto ± ${nl(h.ev, 1)} kWh` : ''}</div>
      </div>
      <div class="fl-row">
        <div class="fl-h"><span>Accu geladen</span><strong>${k(b.charged)}</strong></div>
        ${bar([{ l: 'Uit zon', v: b.fromSun, c: 'f-sun' }, { l: 'Van net', v: b.fromGrid, c: 'f-grid' }], b.charged)}
        <div class="fl-note muted">Ontladen ${k(b.discharged)}${b.toGrid > 0.05 ? ` (waarvan ${k(b.toGrid)} naar het net)` : ''}${b.gridAvgPrice != null ? ` · van het net geladen voor gem. ${eur(b.gridAvgPrice)}/kWh` : ''}</div>
      </div>
      <div class="fl-row">
        <div class="fl-h"><span>Net (wat Zonneplan ziet)</span><strong>${k(g.net)} netto</strong></div>
        ${bar([{ l: 'Ingekocht', v: g.imported, c: 'f-grid' }, { l: 'Teruggeleverd', v: g.exported, c: 'f-ret' }])}
        <div class="fl-note muted">Ingekocht min teruggeleverd (saldering t/m 2026)</div>
      </div>
      ${f.value ? valueRow(f) : ''}
    </section>`;
  }

  // ----- Gas: per uur vandaag en per dag -----
  const m3 = (v, d = 2) => (v == null ? '–' : `${nl(v, d)} m³`);
  function gasCard() {
    const g = S.gas;
    if (!g || !g.available) return '';
    const view = ui.gasView || 'dagen';
    const bars = (vals, labels, titles, dec) => {
      const max = Math.max(0.05, ...vals.filter((v) => v != null));
      return `<div class="chart gas ${vals.length > 16 ? 'many' : ''}">${vals.map((v, i) => `<div class="col" title="${esc(titles[i])}: ${m3(v, 2)}">${v ? `<span class="gv">${nl(v, v >= 10 ? 0 : dec)}</span><div class="b-gas" style="height:${(v / max) * 82}%"></div>` : ''}</div>`).join('')}</div>
        <div class="axis">${labels.map((l) => `<span>${esc(l)}</span>`).join('')}</div>`;
    };
    let chartHtml;
    if (view === 'uren') {
      chartHtml = bars(g.hours, ['00', '06', '12', '18', '24'], g.hours.map((_, i) => `${String(i).padStart(2, '0')}:00`), 2);
    } else {
      const day = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
      chartHtml = bars(g.days.map((x) => x.m3), [day(g.days[0].date), day(g.days[7].date), 'vandaag'], g.days.map((x) => day(x.date)), 1);
    }
    return `<section class="card s8">
        <div class="card-head"><h2>Gas <small class="muted" style="font-weight:500;font-size:12px">in m³</small></h2>
          <div class="seg">${[['uren', 'Vandaag per uur'], ['dagen', 'Per dag']].map(([k, l]) => `<button type="button" class="${view === k ? 'on' : ''}" data-gasview="${k}">${l}</button>`).join('')}</div></div>
        <div class="gas-kpis">
          <div><span class="label">Vandaag</span><strong>${m3(g.today)}</strong></div>
          <div><span class="label">Gisteren</span><strong>${m3(g.yesterday)}</strong></div>
          <div><span class="label">Deze week</span><strong>${m3(g.week, 1)}</strong></div>
          <div><span class="label">Deze maand</span><strong>${m3(g.month, 1)}</strong>${g.monthPartial ? '<small class="muted">sinds ' + esc(g.since) + '</small>' : ''}</div>
        </div>
        ${chartHtml}
      </section>`;
  }

  const eur = (v) => (v == null ? '–' : `€ ${v.toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  const numStr = (v) => (v == null ? '' : String(v).replace('.', ','));
  // ----- Energiekosten: met Zonneplan-koppeling de echte prijzen, anders de zelf ingevulde -----
  function costCard() {
    const c = S.costs;
    if (ui.zpSetup) return zpLoginCard();
    const z = c && c.zonneplan;
    if (z && !z.error && !ui.costEdit) return zpCostCard(c, z);
    return manualCostCard();
  }

  const zpConnected = () => Boolean(S.zp && S.zp.status && S.zp.status.connected);
  const hhmm = (t) => (t ? new Date(t).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Amsterdam' }) : '–');
  const dshort = (d) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '–');

  function zpLoginCard() {
    const step = ui.zpStep || 'email';
    return `<section class="card s12">
        <div class="card-head"><h2>Zonneplan koppelen</h2><button type="button" class="linkbtn" data-zp="close">Annuleren</button></div>
        <div class="zp-login">
          ${step === 'email' ? `
          <p>Vul het e-mailadres van je Zonneplan-account in. Zonneplan mailt je dan een eenmalige code. Een wachtwoord is niet nodig.</p>
          <div class="zp-row"><input id="zp-email" class="field" type="email" autocomplete="email" placeholder="naam@voorbeeld.nl" value="${esc(ui.zpEmail || '')}"><button type="button" class="btn primary" data-zp="code">Code sturen</button></div>` : `
          <p>Zonneplan heeft een code gemaild naar <b>${esc(ui.zpEmail || '')}</b>. Vul die hieronder in.</p>
          <div class="zp-row"><input id="zp-code" class="field" inputmode="numeric" autocomplete="one-time-code" placeholder="Code uit de e-mail"><button type="button" class="btn primary" data-zp="verify">Koppelen</button></div>
          <button type="button" class="linkbtn" data-zp="again">Andere e-mail of nieuwe code</button>`}
          ${ui.zpError ? `<p class="zp-err">${esc(ui.zpError)}</p>` : ''}
          <small class="muted">De koppeling gebruikt dezelfde verbinding als de Zonneplan-app (en Home Assistant). De login blijft alleen op je NAS bewaard.</small>
        </div>
      </section>`;
  }

  function zpCostCard(c, z) {
    const st = S.settings || {};
    const month = new Date().toLocaleDateString('nl-NL', { month: 'long', timeZone: 'Europe/Amsterdam' });
    const pFixed = st.powerFixed || 0; const gFixed = st.gasFixed || 0;
    const add = (v, f) => (v == null ? null : v + f);
    const block = (cls, title, fc, soFar, lines) => `<div class="cost-block ${cls}">
        <span class="cost-title">${title}</span>
        <div class="cost-row"><span>Tot nu</span><strong>${eur(soFar)}</strong></div>
        <div class="cost-row small"><span>Verwachting hele ${esc(month)}</span><span><b>${eur(fc)}</b></span></div>
        ${lines.map((l) => `<div class="cost-row small muted"><span>${l[0]}</span><span>${l[1]}</span></div>`).join('')}
      </div>`;
    const kwh = (v) => (v == null ? '–' : `${nl(v, 1)} kWh`);
    const s = z.settled || {};
    const warn = !z.reliable ? `<div class="zp-warn">Let op: de Zonneplan-prijzen zijn ${z.stale ? 'verouderd' : 'niet beschikbaar voor dit moment'}${z.fetchedAt ? ` (laatst opgehaald ${hhmm(z.fetchedAt)})` : ''}. De bedragen kunnen afwijken.</div>` : '';
    return `<section class="card s12">
        <div class="card-head"><h2>Energiekosten ${esc(month)}</h2>
          <span class="zp-src"><i class="zp-dot ${z.reliable ? 'ok' : 'bad'}"></i>Zonneplan${z.fetchedAt ? ` · ${hhmm(z.fetchedAt)}` : ''} · <button type="button" class="linkbtn" data-cost="edit">Vaste kosten</button> · <button type="button" class="linkbtn" data-zp="manage">Koppeling</button></span></div>
        ${warn}
        <div class="cost-grid">
          ${block('c-power', 'Stroom', add(z.forecast.power, pFixed), add(z.month.power, pFixed * ((c.consumed && c.consumed.dayOfMonth) || 1) / ((c.consumed && c.consumed.daysInMonth) || 30)), [['Verbruik deze maand', `${kwh(c.consumed && c.consumed.month)}${c.returned && c.returned.month ? ` · ${kwh(c.returned.month)} terug` : ''}`], ['Gem. prijs (Zonneplan)', z.avgPrice && z.avgPrice.power != null ? `${eur(z.avgPrice.power)} /kWh` : '–'], ['Vandaag', `${eur(z.today.power)} · ${kwh(z.today.kwhIn)}`], ['Afgerekend t/m ' + dshort(s.powerThrough), eur(s.power)]])}
          ${block('c-gas', 'Gas', add(z.forecast.gas, gFixed), add(z.month.gas, gFixed * ((c.gas && c.gas.dayOfMonth) || 1) / ((c.gas && c.gas.daysInMonth) || 30)), [['Verbruik deze maand', m3(c.gas && c.gas.month, 1)], ['Gem. prijs (Zonneplan)', z.avgPrice && z.avgPrice.gas != null ? `${eur(z.avgPrice.gas)} /m³` : '–'], ['Vandaag', `${eur(z.today.gas)} · ${m3(z.today.m3, 1)}`], ['Afgerekend t/m ' + dshort(s.gasThrough), eur(s.gas)]])}
          ${block('c-total', 'Totaal', add(z.forecast.total, pFixed + gFixed), add(z.month.total, (pFixed + gFixed) * ((c.consumed && c.consumed.dayOfMonth) || 1) / ((c.consumed && c.consumed.daysInMonth) || 30)), [['Nu', z.nowPerHour == null ? '–' : `${eur(Math.abs(z.nowPerHour))} per uur ${z.nowPerHour < 0 ? 'opbrengst' : ''}`], ['Vaste kosten', `${eur(pFixed + gFixed)} /mnd (stroom ${eur(pFixed)}, gas ${eur(gFixed)})`]])}
        </div>
        <small class="muted">Afgerekende dagen komen rechtstreeks van Zonneplan (die cijfers lopen meestal een dag achter). De dagen daarna rekent het dashboard uit met je P1-meter en de Zonneplan-prijs per uur${(S.settings || {}).ebPower != null ? `; teruglevering volgens je contract: marktprijs + inkoopvergoeding${z.saldering ? ' + energiebelasting (salderen, tot 1 januari 2027)' : ''} + zonnebonus` : (z.saldering ? '; teruglevering tegen dezelfde prijs (salderen, tot 1 januari 2027)' : '; teruglevering tegen de marktprijs')}. Alle prijzen zijn inclusief energiebelasting en btw; “Tot nu” bevat ook de vaste kosten naar rato. Verwachting hele maand = tot nu + hetzelfde dagtempo voor de rest van de maand + de volledige vaste kosten.${z.live.unpricedKwh ? ` ${nl(z.live.unpricedKwh, 1)} kWh kon niet geprijsd worden.` : ''}${z.live.rejectedHours ? ` ${z.live.rejectedHours} uur met een onmogelijke meterwaarde is overgeslagen.` : ''}</small>
      </section>`;
  }

  // Prijskaart: stroomprijs per uur (vandaag en morgen) en de gasprijs van vandaag
  function priceCard() {
    const zp = S.zp;
    if (!zp || !zp.status || !zp.status.connected) return '';
    const p = zp.prices || {};
    const now = Date.now();
    const hours = (p.hours || []).filter((h) => h.end > now - 2 * 3600000);
    const max = Math.max(0.01, ...hours.map((h) => h.incl));
    const min = Math.min(0, ...hours.map((h) => h.incl));
    const range = max - min || 1;
    const groupNl = { low: 'Goedkoop', normal: 'Normaal', high: 'Duur' };
    const cur = p.now;
    const ct = (v) => (v == null ? '–' : `${(v * 100).toLocaleString('nl-NL', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} ct`);
    const bars = hours.map((h) => {
      const isNow = h.start <= now && now < h.end;
      const hgt = ((h.incl - min) / range) * 100;
      const label = new Date(h.start).toLocaleTimeString('nl-NL', { hour: '2-digit', timeZone: 'Europe/Amsterdam' });
      return `<div class="pcol ${isNow ? 'now' : ''} g-${h.group || 'normal'}" title="${esc(label)}:00 · ${ct(h.incl)}/kWh"><div class="pbar" style="height:${Math.max(2, hgt)}%"></div><span>${label.slice(0, 2)}</span></div>`;
    }).join('');
    const until = p.pricesUntil ? new Date(p.pricesUntil - 1).toLocaleString('nl-NL', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Amsterdam' }) : '–';
    return `<section class="card s12">
        <div class="card-head"><h2>Zonneplan-prijzen</h2><span class="zp-src"><i class="zp-dot ${p.reliable ? 'ok' : 'bad'}"></i>${p.reliable ? `bijgewerkt ${hhmm(p.fetchedAt)}` : (p.stale ? 'verouderd' : 'geen prijs voor nu')} · bekend t/m ${esc(until)}</span></div>
        ${!p.reliable ? `<div class="zp-warn">${esc(p.error || 'Geen actuele prijs. Niet op sturen tot dit weer groen is.')}</div>` : ''}
        <div class="price-top">
          <div class="pnow g-${(cur && cur.group) || 'normal'}"><span class="label">Stroom nu${cur && cur.quarter ? ' (dit kwartier)' : ''}</span><strong>${ct(cur && cur.incl)}</strong><small>per kWh incl. belasting · ${esc(groupNl[cur && cur.group] || '–')}</small></div>
          <div><span class="label">Volgend uur</span><strong>${ct(p.next && p.next.incl)}</strong><small>${esc(groupNl[p.next && p.next.group] || '')}</small></div>
          <div><span class="label">${p.gas ? 'Gas vandaag' : 'Gas (gem. deze maand)'}</span><strong>${p.gas ? eur(p.gas.incl) : (S.costs && S.costs.zonneplan && S.costs.zonneplan.avgPrice && S.costs.zonneplan.avgPrice.gas != null ? eur(S.costs.zonneplan.avgPrice.gas) : '–')}</strong><small>per m³ incl. belasting${p.gas ? '' : ' · dagprijs nog niet beschikbaar bij Zonneplan'}</small></div>
        </div>
        <div class="pchart">${bars}</div>
        <div class="legend"><span><i class="g-low"></i>Goedkoop</span><span><i class="g-normal"></i>Normaal</span><span><i class="g-high"></i>Duur</span><span class="muted">Prijzen inclusief belastingen</span></div>
      </section>`;
  }

  // ----- Slim stroom gebruiken: goedkoopste momenten vooruit en terugblik op dure momenten -----
  function smartCard() {
    const sm = S.smart;
    if (!sm) return '';
    const a = sm.ahead || {}; const rv = sm.review || {};
    const ct = (v) => (v == null ? '–' : `${(v * 100).toLocaleString('nl-NL', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} ct`);
    const tm = (t) => new Date(t).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Amsterdam' });
    const dayName = (t) => {
      const d = new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
      const td = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
      const tmw = new Date(Date.now() + 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
      return d === td ? 'vandaag' : d === tmw ? 'morgen' : new Date(t).toLocaleDateString('nl-NL', { weekday: 'short', timeZone: 'Europe/Amsterdam' });
    };
    const label = { 1: 'Droger / korte was (1 uur)', 2: 'Vaatwasser / wasmachine (2 uur)', 3: 'Lang programma (3 uur)' };
    const kwhRun = { 1: 2.5, 2: 1.2, 3: 1.5 }; // ruwe schatting per keer
    const wins = (a.windows || []).map((w) => {
      const startsNow = w.start <= Date.now() + 5 * 60000;
      const save = w.vsNow > 0.005 ? `scheelt ± € ${nl(w.vsNow * kwhRun[w.hours], 2)} t.o.v. nu` : 'nu is al het goedkoopst';
      return `<div class="sm-win"><span class="label">${esc(label[w.hours])}</span>
        <strong>${startsNow ? 'Nu starten' : `${dayName(w.start)} ${tm(w.start)}`}</strong>
        <small>${ct(w.avg)} gemiddeld · ${esc(save)}</small></div>`;
    }).join('');
    const nowCls = a.now == null ? 'normal' : a.now <= a.cheap ? 'low' : a.now >= a.dear ? 'high' : 'normal';
    const nowTxt = { low: 'Goedkoop: goed moment om iets aan te zetten', normal: 'Gemiddeld', high: 'Duur: wacht met grote verbruikers' }[nowCls];
    const t = rv.totals || {};
    const kindNl = { was: 'Wasmachine / vaatwasser', vaat: 'Vaatwasser', droger: 'Droger', koken: 'Koken', auto: 'Auto' };
    const runs = (rv.runs || []).slice(0, 8).map((u) => `<div class="sm-ev">
        <span><b>${esc(u.name)}</b>${u.prog ? ` <small class="muted">${esc(u.prog)}</small>` : ''}<br><small class="muted">${esc(dayName(u.start))} ${tm(u.start)}–${tm(u.end)} · ${u.minutes} min</small></span>
        <span>+${nl(u.kwh, u.kwh < 1 ? 2 : 1)} kWh${u.meterKwh ? ` <small class="muted">(apparaat: ${nl(u.meterKwh, 1)})</small>` : ''}${u.gridKwh < u.kwh - 0.05 ? `<br><small class="muted">net ${nl(u.gridKwh, 2)}</small>` : ''}</span>
        <span>${u.avgPrice != null && u.gridKwh > 0.05 ? `€ ${nl(u.cost, 2)} · ${ct(u.avgPrice)}` : 'uit zon/accu'}</span>
        <span class="${u.saving >= 0.05 ? 'sm-bad' : 'muted'}">${u.kind === 'koken' ? 'niet te verschuiven' : u.saving >= 0.01 ? `€ ${nl(u.saving, 2)} goedkoper om ${tm(u.bestAt)}` : 'goed moment'}</span>
      </div>`).join('');
    const evs = (rv.events || []).filter((e) => !e.device).slice(0, 6).map((e) => `<div class="sm-ev">
        <span><b>${esc(kindNl[e.kind] || 'Groot verbruik')}</b><br><small class="muted">${esc(dayName(e.start))} ${tm(e.start)} · ${e.minutes} min</small></span>
        <span>+${nl(e.kwh, e.kwh < 1 ? 2 : 1)} kWh${e.gridKwh < e.kwh - 0.05 ? ` <small class="muted">(net ${nl(e.gridKwh, 1)})</small>` : ''}</span>
        <span>${e.avgPrice != null && e.gridKwh > 0.05 ? `€ ${nl(e.cost, 2)} · ${ct(e.avgPrice)}` : 'uit zon/accu'}</span>
        <span class="${e.saving >= 0.05 ? 'sm-bad' : 'muted'}">${e.kind === 'koken' ? 'niet te verschuiven' : e.saving >= 0.01 ? `€ ${nl(e.saving, 2)} goedkoper om ${tm(e.bestAt)}` : 'goed moment'}</span>
      </div>`).join('');
    const car = (rv.ev || []).slice(0, 3).map((e) => `<div class="sm-ev"><span>${esc(dayName(e.start))} ${tm(e.start)} · ${Math.round(e.minutes / 60 * 10) / 10} uur</span><span>${nl(e.gridKwh, 1)} kWh</span><span>${ct(e.avgPrice)}</span><span class="${e.saving >= 0.5 ? 'sm-bad' : 'muted'}">${e.saving >= 0.05 ? `goedkoopste blok: ${ct(e.bestPrice)} (± € ${nl(e.saving, 2)})` : 'goed moment'}</span></div>`).join('');
    return `<section class="card s12">
      <div class="card-head"><h2>Slim stroom gebruiken</h2><span class="muted gz-small">${a.until ? `prijzen bekend t/m ${esc(dayName(a.until - 1))} ${tm(a.until)}` : ''}</span></div>
      ${a.reliable === false ? '<div class="zp-warn">Prijzen niet actueel, advies onder voorbehoud.</div>' : ''}
      <div class="sm-now g-${nowCls}"><strong>Nu ${ct(a.now)}</strong><span>${esc(nowTxt)}</span></div>
      <div class="sm-wins">${wins || '<p class="muted">Geen prijzen bekend.</p>'}</div>
      <p class="muted gz-small" style="margin:0">Tip: gebruik de uitgestelde start van de vaatwasser of wasmachine. Zolang de accu nog vol genoeg is, vangt die de avondpiek op; is hij leeg, dan betaal je de piekprijs. Bedragen per keer zijn een schatting.</p>
      ${rv.days && rv.days.length ? `<div class="sm-sec"><h3>Afgelopen ${rv.days.length === 1 ? 'dag' : `${rv.days.length} dagen`}</h3>
        <div class="sm-stats">
          <div><span class="label">Van het net</span><strong>${nl(t.kwh, 1)} kWh</strong><small>€ ${nl(t.cost, 2)}</small></div>
          <div><span class="label">Gem. betaald</span><strong>${ct(t.avgPaid)}</strong><small>per kWh</small></div>
          <div><span class="label">Op dure momenten</span><strong>${nl(t.dearKwh, 1)} kWh</strong><small>duurste kwart van de dag</small></div>
          <div><span class="label">Had kunnen schelen</span><strong>€ ${nl(t.avoidable, 2)}</strong><small>als dat in een goedkoop kwartier was</small></div>
        </div></div>` : ''}
      ${(rv.appliances || []).length ? `<div class="sm-sec"><h3>Apparaten in Homey <small class="muted" style="font-weight:500">(${esc(rv.appliances.join(', '))})</small></h3>
        ${runs || '<p class="muted gz-small" style="margin:0">Nog geen programma\'s gezien.</p>'}
        <p class="muted gz-small" style="margin:6px 0 0">Wanneer een programma liep volgens Homey, en hoeveel extra stroom het huis toen gebruikte boven het sluipverbruik.</p></div>` : ''}
      ${rv.base != null ? `<div class="sm-sec"><h3>Overige grote verbruikers <small class="muted" style="font-weight:500">(sluipverbruik ± ${rv.base} W)</small></h3>
        ${evs || '<p class="muted gz-small" style="margin:0">Geen grote verbruikers gevonden.</p>'}
        <p class="muted gz-small" style="margin:6px 0 0">Alles wat meer dan 1,2 kW boven het sluipverbruik uitkomt, minstens 5 minuten. Pauzes tot 20 minuten horen bij dezelfde beurt (een vaatwasser warmt bijvoorbeeld twee keer op). Het soort apparaat is een schatting op basis van het patroon; de kWh is alleen het extra verbruik.</p></div>` : ''}
      ${car ? `<div class="sm-sec"><h3>Auto laden</h3>${car}</div>` : ''}
    </section>`;
  }

  // ----- Vergelijken: dit jaar, een ander jaar en het gemiddelde voor jouw woning -----
  const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
  function compareCard() {
    const c = S.cmp;
    if (!c || !c.data) return '';
    if (ui.cmpEdit) return compareForm(c);
    const kind = ui.cmpKind || 'gas';
    const key = kind === 'gas' ? 'gas' : 'powerIn';
    const unit = kind === 'gas' ? 'm³' : 'kWh';
    const years = Object.keys(c.data[key] || {}).filter((y) => (c.data[key][y] || []).some((x) => x)).sort().reverse();
    const yA = String(ui.cmpYear || c.thisYear);
    const yB = String(ui.cmpYearB || (Number(yA) - 1));
    const A = c.data[key][yA] || []; const B = c.data[key][yB] || [];
    const ref = c.ref[key] || [];
    const val = (x) => (x ? x.v : null);
    // Stroom: splitsen in huis en auto (de referentie geldt voor het huis)
    const isP = kind === 'power';
    const EA = isP ? ((c.data.powerEv || {})[yA] || []) : []; const EB = isP ? ((c.data.powerEv || {})[yB] || []) : [];
    const ev = (E, i) => (E[i] ? E[i].v : 0);
    const house = (X, E, i) => (X[i] ? Math.max(0, X[i].v - ev(E, i)) : null);
    const max = Math.max(1, ...A.map(val).filter((v) => v != null), ...B.map(val).filter((v) => v != null), ...ref);
    // samenvatting over de maanden die in beide jaren bekend zijn
    const both = A.map((x, i) => (x && B[i] ? i : -1)).filter((i) => i >= 0);
    // De lopende maand is nog niet compleet: tel van het andere jaar (en het gemiddelde) alleen het deel tot vandaag mee
    const nowD = new Date();
    const curIdx = c.month - 1;
    const frac = (nowD.getDate() - 1 + nowD.getHours() / 24) / new Date(nowD.getFullYear(), c.month, 0).getDate();
    const part = (year, i) => (Number(year) === c.thisYear && i === curIdx ? 1 : null);
    const sum = (arr, idx, scaleFor) => idx.reduce((s, i) => s + (val(arr[i]) || 0) * (scaleFor && part(scaleFor, i) ? frac : 1), 0);
    // Is jaar A het lopende jaar, dan wordt B in de lopende maand naar rato meegeteld, en omgekeerd
    const H = (X, E) => X.map((x, i) => (x ? { v: house(X, E, i) } : null));
    const cmpA = isP ? H(A, EA) : A; const cmpB = isP ? H(B, EB) : B;
    const sumA = sum(cmpA, both, yB); const sumB = sum(cmpB, both, yA);
    const knownA = A.map((x, i) => (x ? i : -1)).filter((i) => i >= 0);
    const refKnown = knownA.reduce((s, i) => s + (ref[i] || 0) * (part(yA, i) ? frac : 1), 0);
    const evA = isP ? both.reduce((s, i) => s + ev(EA, i) * (part(yB, i) ? frac : 1), 0) : 0;
    const evB = isP ? both.reduce((s, i) => s + ev(EB, i) * (part(yA, i) ? frac : 1), 0) : 0;
    const pct = (a2, b2) => (b2 ? Math.round(((a2 - b2) / b2) * 100) : null);
    const pctTxt = (p) => (p == null ? '' : `<b class="${p > 0 ? 'up' : 'down'}">${p > 0 ? '+' : ''}${p}%</b>`);
    const fmt = (v) => (v == null ? '–' : `${nl(v, 0)} ${unit}`);
    const cols = MONTHS.map((m, i) => {
      const a2 = val(A[i]); const b2 = val(B[i]); const r = ref[i];
      const tip = isP
        ? `${m} ${yA}: huis ${fmt(house(A, EA, i))} + auto ${fmt(ev(EA, i))} · ${yB}: huis ${fmt(house(B, EB, i))} + auto ${fmt(ev(EB, i))} · gemiddeld huishouden ${fmt(r)}`
        : `${m}: ${yA} ${fmt(a2)} · ${yB} ${fmt(b2)} · gemiddeld ${fmt(r)}${A[i] && A[i].src === 'ingevuld' ? ' (ingevuld)' : ''}`;
      return `<div class="ccol" title="${esc(tip)}">
          <div class="cbars">
            ${r ? `<i class="cref" style="bottom:${(r / max) * 100}%"></i>` : ''}
            <div class="cb b" style="height:${b2 ? (b2 / max) * 100 : 0}%">${isP && ev(EB, i) ? `<i class="cev" style="height:${(ev(EB, i) / b2) * 100}%"></i>` : ''}</div>
            <div class="cb a ${A[i] && A[i].src === 'gemeten' ? 'meas' : ''}" style="height:${a2 ? (a2 / max) * 100 : 0}%">${isP && ev(EA, i) && a2 ? `<i class="cev" style="height:${Math.min(100, (ev(EA, i) / a2) * 100)}%"></i>` : ''}${a2 ? `<span>${nl(isP ? house(A, EA, i) : a2, 0)}</span>` : ''}</div>
          </div>
          <span class="cm">${m}</span>
        </div>`;
    }).join('');
    const yearOpts = (sel, name) => `<select class="field csel" data-cmpyear="${name}">${[...new Set([...years, String(c.thisYear), String(c.thisYear - 1)])].sort().reverse().map((y) => `<option ${y === sel ? 'selected' : ''}>${y}</option>`).join('')}</select>`;
    const typeNl = { flat: 'flat', tussenwoning: 'tussenwoning', hoekwoning: 'hoekwoning', '2-onder-1-kap': '2-onder-1-kap', vrijstaand: 'vrijstaande woning' };
    return `<section class="card s12">
        <div class="card-head"><h2>Vergelijken</h2>
          <span class="cmp-ctl"><span class="seg">${[['gas', 'Gas'], ['power', 'Stroom']].map(([k, l]) => `<button type="button" class="${kind === k ? 'on' : ''}" data-cmpkind="${k}">${l}</button>`).join('')}</span>
          ${yearOpts(yA, 'a')}<span class="muted">tegen</span>${yearOpts(yB, 'b')}
          <button type="button" class="linkbtn" data-cmp="edit">Gegevens invullen</button></span></div>
        <div class="cmp-sum">
          <div><span class="label">${yA}${isP ? ' huis' : ''}${both.length ? ` · ${MONTHS[both[0]]}${both.length > 1 ? `–${MONTHS[both[both.length - 1]]}` : ''}${both.includes(curIdx) && (Number(yA) === c.thisYear || Number(yB) === c.thisYear) ? ' t/m vandaag' : ''}` : ''}</span><strong>${fmt(both.length ? sumA : null)}</strong><small>${both.length ? `${pctTxt(pct(sumA, sumB))} t.o.v. ${yB}` : ''}</small></div>
          <div><span class="label">${yB}, zelfde periode${isP ? ' (huis)' : ''}</span><strong>${fmt(both.length ? sumB : null)}</strong>${isP ? `<small>Auto: ${yA} ${fmt(both.length ? evA : null)} (≈ ${nl(Math.round(evA / 0.18 / 100) * 100, 0)} km) · ${yB} ${fmt(both.length ? evB : null)}</small>` : ''}</div>
          <div><span class="label">Gemiddeld ${esc(typeNl[c.house.type] || '')}${kind === 'power' ? `, ${c.house.persons} pers.` : ''}</span><strong>${fmt(knownA.length ? refKnown : null)}</strong><small>${knownA.length ? `${pctTxt(pct(sum(cmpA, knownA), refKnown))} ${isP ? 'huis ' : ''}t.o.v. gemiddeld` : ''} · jaar ${fmt(kind === 'gas' ? c.ref.gasYear : c.ref.powerYear)}</small></div>
        </div>
        ${both.length ? '' : `<div class="zp-warn">Voor ${yB} zijn nog geen cijfers. Vul ze in via "Gegevens invullen".</div>`}
        <div class="cchart">${cols}</div>
        <div class="legend"><span><i style="background:var(--accent)"></i>${yA}</span><span><i style="background:var(--muted);opacity:.45"></i>${yB}</span><span><i class="lref"></i>Gemiddelde</span>${isP ? '<span><i class="lev"></i>Auto (bovenste deel)</span><span class="muted">Getal = huis zonder auto</span>' : ''}</div>
        <small class="muted">Gemiddelden: ${esc(c.ref.source)}. ${isP ? 'Stroom = afname van het net. Het laden van de auto is herkend aan langdurig meer dan 4,5 kW (de auto laadt met ~7 kW) en apart getoond; het gemiddelde geldt voor een huishouden zonder auto en wordt met het huis-deel vergeleken. Eigen zonnestroom die je direct verbruikt telt hier niet mee. Km-schatting bij 18 kWh/100 km.' : 'Een koudere maand mag meer verbruiken; weercorrectie volgt.'} Gemeten waarden komen van de P1-meter via Homey (sinds half november), de rest is ingevuld.</small>
      </section>`;
  }

  function compareForm(c) {
    const y = String(ui.cmpEditYear || (c.thisYear - 1));
    const row = (kind, label, unit) => {
      const given = ((S.settings.history || {})[kind] || {})[y] || [];
      const meas = (c.measured[kind] || {})[y] || [];
      return `<tr><th>${label}<small>${unit}</small></th>${MONTHS.map((m, i) => `<td><input class="field cin" data-kind="${kind}" data-m="${i}" inputmode="decimal" value="${given[i] == null ? '' : String(given[i]).replace('.', ',')}" placeholder="${meas[i] == null ? '' : String(meas[i]).replace('.', ',')}"></td>`).join('')}</tr>`;
    };
    const h = c.house;
    return `<section class="card s12">
        <div class="card-head"><h2>Verbruik invullen</h2>
          <span class="cmp-ctl">Jaar <select class="field csel" data-cmpedityear="1">${Array.from({ length: 6 }, (_, i) => String(c.thisYear - i)).map((yy) => `<option ${yy === y ? 'selected' : ''}>${yy}</option>`).join('')}</select></span></div>
        <div class="cmp-form-wrap"><table class="cmp-form"><thead><tr><th></th>${MONTHS.map((m) => `<th>${m}</th>`).join('')}</tr></thead><tbody>
          ${row('gas', 'Gas', 'm³')}${row('powerIn', 'Stroom afname', 'kWh')}${row('powerOut', 'Stroom teruglevering', 'kWh')}
        </tbody></table></div>
        <div class="cmp-house">
          <label>Woningtype <select id="cmp-type" class="field">${['flat', 'tussenwoning', 'hoekwoning', '2-onder-1-kap', 'vrijstaand'].map((t) => `<option ${t === h.type ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
          <label>Personen <input id="cmp-pers" class="field" inputmode="numeric" value="${h.persons}"></label>
        </div>
        <small class="muted">Lege vakjes laten de gemeten waarde staan (lichtgrijs). Getallen met een komma mogen.</small>
        <div class="gz-foot" style="justify-content:flex-end"><button type="button" class="btn" data-cmp="cancel">Annuleren</button><button type="button" class="btn primary" data-cmp="save">Opslaan</button></div>
      </section>`;
  }

  // ----- Stookgedrag: aandeel gas dat 's nachts wordt gestookt -----
  function heatingCard() {
    const h = S.heat;
    if (!h || (!h.months.length && !h.days.length)) return '';
    const cls = (p) => (p == null ? 'hn-x' : p <= 5 ? 'hn-ok' : p <= 15 ? 'hn-mid' : 'hn-bad');
    const months = h.months.filter((m) => m.total > 0).slice(-24);
    const max = Math.max(1, ...months.map((m) => m.total));
    const mlabel = (ym) => { const [y, m] = ym.split('-'); return `${MONTHS[Number(m) - 1]}${m === '01' ? ` '${y.slice(2)}` : ''}`; };
    const bars = months.map((m) => `<div class="hcol" title="${esc(mlabel(m.ym))} ${m.ym.slice(0, 4)}: ${nl(m.total, 0)} m³ · ${m.nightPct == null ? '–' : m.nightPct + '%'} 's nachts${m.partial ? ` (lopende maand, ${m.fromDays} dagen)` : ''}">
        <div class="hbar ${m.total < 40 && !m.partial ? 'hn-x' : cls(m.nightPct)} ${m.partial ? 'part' : ''}" style="height:${(m.total / max) * 100}%"><span>${m.nightPct == null || (m.total < 40 && !m.partial) ? '' : m.nightPct + '%'}</span></div>
        <span class="hm">${esc(mlabel(m.ym))}</span></div>`).join('');
    const st = h.status;
    const stTxt = !st ? 'Nog te weinig gegevens van de laatste dagen.'
      : st.mode === 'schema' ? `Schema actief: de afgelopen dagen ging maar ${st.nightPct}% van het gas 's nachts op.`
        : st.mode === 'gemengd' ? `Let op: de afgelopen dagen ging ${st.nightPct}% van het gas 's nachts op. Staat de nachttemperatuur hoger dan bedoeld?`
          : `De verwarming stookt 's nachts flink door (${st.nightPct}% van het gas). Dat kostte vorige winter ruim 300 m³ extra.`;
    const prof = h.profile || [];
    const pmax = Math.max(0.05, ...prof.filter((v) => v != null));
    const pbars = prof.map((v, i) => `<div class="pcol2 ${i < 5 ? 'nightzone' : ''}" title="${String(i).padStart(2, '0')}:00 · ${v == null ? '–' : nl(v, 2) + ' m³ per uur'}"><div style="height:${v ? (v / pmax) * 100 : 0}%"></div></div>`).join('');
    const days = (h.days || []).map((d) => `<div class="hday ${cls(d.nightPct)}" title="${esc(d.date)}: ${nl(d.total, 1)} m³"><b>${d.nightPct == null ? '–' : d.nightPct + '%'}</b><span>${new Date(`${d.date}T12:00:00Z`).toLocaleDateString('nl-NL', { weekday: 'short', timeZone: 'UTC' })}</span></div>`).join('');
    return `<section class="card s12">
        <div class="card-head"><h2>Stookgedrag</h2><span class="zp-src"><i class="zp-dot ${st && st.mode === 'schema' ? 'ok' : 'bad'}"></i>${esc(stTxt)}</span></div>
        <div class="hchart">${bars}</div>
        <div class="legend"><span><i class="hn-ok"></i>Schema (≤5% 's nachts)</span><span><i class="hn-mid"></i>Gemengd</span><span><i class="hn-bad"></i>Constant stoken (&gt;15%)</span><span><i class="hn-x"></i>Zomer (vooral warm water)</span><span class="muted">Hoogte = gas per maand, percentage = deel tussen 00 en 05 uur</span></div>
        ${prof.length ? `<div class="hsplit">
          <div><span class="label">Gas per uur, gemiddeld laatste dagen</span><div class="pchart2">${pbars}</div><div class="axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div></div>
          <div><span class="label">Deel 's nachts per dag</span><div class="hdays">${days}</div></div>
        </div>` : ''}
      </section>`;
  }

  // Status van de datalogger (voor de energie-analyse)
  function logCard() {
    const l = S.log;
    if (!l) return '';
    const ago = l.lastRow ? Math.round((Date.now() - l.lastRow) / 60000) : null;
    const ok = ago != null && ago <= 3;
    return `<section class="card s12 logcard">
        <span class="zp-src"><i class="zp-dot ${ok ? 'ok' : 'bad'}"></i><b>Data verzamelen</b></span>
        <span class="muted">Sinds ${esc(dshort(l.since))} · ${l.days} ${l.days === 1 ? 'dag' : 'dagen'} · ${nl(l.mb, 1)} MB · laatste meting ${ago == null ? 'nog geen' : ago === 0 ? 'net' : `${ago} min geleden`}${l.backfill ? ` · Homey-geschiedenis veiliggesteld (${l.backfill.logs} reeksen)` : ' · Homey-geschiedenis wordt veiliggesteld'}</span>
      </section>`;
  }

  function manualCostCard() {
    const c = S.costs;
    if (!c || !c.available) return '';
    const st = S.settings || {};
    const month = new Date().toLocaleDateString('nl-NL', { month: 'long', timeZone: 'Europe/Amsterdam' });
    const needSetup = !zpConnected() && (st.gasPrice == null || st.powerPrice == null);
    if (ui.costEdit || needSetup) {
      const f = (id, label, val, ph, unit) => `<label>${label}<span>€ <input id="${id}" class="field" inputmode="decimal" value="${numStr(val)}" placeholder="${ph}"> ${unit}</span></label>`;
      return `<section class="card s12">
        <div class="card-head"><h2>Energiekosten</h2><span>${zpConnected() ? 'Vaste kosten en reserveprijzen' : '<button type="button" class="btn primary" data-zp="open">Zonneplan koppelen</button>'}</span></div>
        <div class="cost-form">
          <div><b>Stroom</b>${f('pw-price', 'Prijs per kWh (alles erin)', st.powerPrice, '0,25', '/kWh')}${f('pw-return', 'Terugleververgoeding per kWh', st.powerReturn, '0,25', '/kWh')}${f('pw-fixed', 'Vaste kosten per maand', st.powerFixed, '0', '/mnd')}</div>
          <div><b>Gas</b>${f('gas-price', 'Prijs per m³ (alles erin)', st.gasPrice, '1,25', '/m³')}${f('gas-fixed', 'Vaste kosten per maand', st.gasFixed, '0', '/mnd')}</div>
          <div><b>Contract (uit je welkomstbrief)</b>${f('eb-power', 'Energiebelasting stroom', st.ebPower, '0,11085', '/kWh')}${f('eb-gas', 'Energiebelasting gas', st.ebGas, '0,72680', '/m³')}${f('ret-fee', 'Inkoopvergoeding teruglevering', st.returnFee, '0,02', '/kWh')}<label>Zonnebonus<span><input id="sun-bonus" class="field" inputmode="decimal" value="${numStr(st.sunBonusPct)}" placeholder="10"> %</span></label></div>
        </div>
        <small class="muted">Gemiddelde prijzen inclusief energiebelasting en btw staan in je Zonneplan-app. Tot 1 januari 2027 wordt teruglevering nog gesaldeerd: vul dan bij teruglevering dezelfde prijs in als bij stroom. Daarna krijg je bij een dynamisch contract de marktprijs voor teruglevering.</small>
        <div class="gz-foot" style="justify-content:flex-end">${needSetup ? '' : '<button type="button" class="btn" data-cost="cancel">Annuleren</button>'}<button type="button" class="btn primary" data-cost="save">Opslaan</button></div>
      </section>`;
    }
    const part = (frac) => frac; // vaste kosten naar rato
    const frac = (x) => (x ? x.dayOfMonth / x.daysInMonth : 0);
    const P = c.consumed; const R = c.returned; const G = c.gas;
    const pFixed = st.powerFixed || 0; const gFixed = st.gasFixed || 0;
    const pRet = st.powerReturn == null ? st.powerPrice : st.powerReturn;
    const powerSoFar = P && P.month != null ? P.month * st.powerPrice - ((R && R.month) || 0) * pRet + pFixed * part(frac(P)) : null;
    const powerFc = P && P.forecast != null ? P.forecast * st.powerPrice - ((R && R.forecast) || 0) * pRet + pFixed : null;
    const gasSoFar = G && G.month != null ? G.month * st.gasPrice + gFixed * frac(G) : null;
    const gasFc = G && G.forecast != null ? G.forecast * st.gasPrice + gFixed : null;
    const add = (a2, b2) => (a2 == null && b2 == null ? null : (a2 || 0) + (b2 || 0));
    const block = (cls, title, soFar, fc, lines) => `<div class="cost-block ${cls}">
        <span class="cost-title">${title}</span>
        <div class="cost-row"><span>Verwachting ${esc(month)}</span><strong>${eur(fc)}</strong></div>
        <div class="cost-row small"><span>Tot nu</span><span>${eur(soFar)}</span></div>
        ${lines.map((l) => `<div class="cost-row small muted"><span>${l[0]}</span><span>${l[1]}</span></div>`).join('')}
      </div>`;
    const kwh = (v) => (v == null ? '–' : `${nl(v, 0)} kWh`);
    const rough = (P && P.forecastRough) || (G && G.forecastRough);
    return `<section class="card s12">
        <div class="card-head"><h2>Energiekosten ${esc(month)}</h2><span><button type="button" class="linkbtn" data-zp="open">Zonneplan koppelen</button> · <button type="button" class="linkbtn" data-cost="edit">Prijzen aanpassen</button></span></div>
        <div class="cost-grid">
          ${block('c-power', 'Stroom', powerSoFar, powerFc, [['Afname tot nu', kwh(P && P.month)], ['Teruglevering tot nu', kwh(R && R.month)], ['Verwacht netto', kwh(P && P.forecast != null ? P.forecast - ((R && R.forecast) || 0) : null)]])}
          ${block('c-gas', 'Gas', gasSoFar, gasFc, [['Verbruik tot nu', m3(G && G.month, 1)], ['Gemiddeld per dag', m3(G && G.avgDay)], ['Verwacht verbruik', m3(G && G.forecast, 0)]])}
          ${block('c-total', 'Totaal', add(powerSoFar, gasSoFar), add(powerFc, gasFc), [['Prijzen', `${eur(st.powerPrice)}/kWh · ${eur(st.gasPrice)}/m³`], ['Vaste kosten', eur(pFixed + gFixed) + ' /mnd']])}
        </div>
        <small class="muted">Verwachting = verbruik tot nu + het gemiddelde van de laatste 7 dagen voor de rest van de maand${rough ? ' (nog weinig gegevens, dus een ruwe schatting)' : ''}. Met een dynamisch contract wisselen de prijzen; dit rekent met de prijzen die je hebt ingevuld.</small>
      </section>`;
  }


  // ----- Muziek (Sonos via Homey) -----
  const speakers = () => Object.values(S.devices)
    .filter((d) => d.class === 'speaker' && 'speaker_playing' in d.caps)
    .sort((a, b) => a.name.localeCompare(b.name, 'nl'));
  const shortName = (d) => d.name.replace(/^sonos\s+/i, '').replace(/^arc\s+/i, '');

  function markPos(id) {
    const d = S.devices[id];
    if (d) ui.posAt[id] = { pos: Number(d.caps.speaker_position) || 0, at: Date.now() };
  }

  // Wat er speelt: liefst rechtstreeks van de Sonos (actueel), anders zoals Homey het kent.
  function np(d) {
    const rooms = S.sonos && S.sonos.status === 'online' ? S.sonos.rooms || {} : {};
    const r = rooms[d.id];
    let out;
    if (r) {
      const c = (r.coordinator && rooms[r.coordinator]) || r;
      let pos = c.position;
      if (pos != null && c.playing) pos += (Date.now() - ui.sonosRx) / 1000;
      out = { src: 'sonos', playing: !!c.playing, track: c.title, artist: c.artist, album: c.album, duration: c.duration, pos, groupKey: r.coordinator || d.id, artKey: c.art };
    } else {
      out = { src: 'homey', playing: !!d.caps.speaker_playing, track: d.caps.speaker_track, artist: d.caps.speaker_artist, album: d.caps.speaker_album, duration: d.caps.speaker_duration, pos: homeyPos(d), groupKey: d.caps.sonos_group || d.id, artKey: d.art };
    }
    const o = ui.optimistic[out.groupKey];
    if (o && o.until > Date.now()) out.playing = o.playing;
    if (out.duration && out.pos != null) out.pos = Math.min(out.pos, out.duration);
    return out;
  }

  function livePos(d) { return np(d).pos; }

  function homeyPos(d) {
    if (!ui.posAt[d.id]) markPos(d.id);
    const p = ui.posAt[d.id];
    let pos = p ? p.pos : Number(d.caps.speaker_position) || 0;
    if (p && d.caps.speaker_playing) pos += (Date.now() - p.at) / 1000;
    return pos;
  }

  const mmss = (sec) => {
    if (sec == null || !Number.isFinite(sec)) return '–';
    const s = Math.max(0, Math.floor(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  function groups() {
    const map = new Map();
    for (const d of speakers()) {
      const key = np(d).groupKey;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(d);
    }
    return [...map.entries()].map(([name, list]) => ({ name, list }));
  }

  function selectedSpeaker() {
    const list = speakers();
    let d = list.find((x) => x.id === ui.speaker);
    // Speelt de gekozen speaker niet, maar een andere wel (bijv. gestart vanuit de Sonos-app)? Laat dan die zien.
    // Behalve vlak nadat je zelf een speaker hebt gekozen of er iets op hebt gestart: dan blijft jouw keuze staan.
    const recent = ui.speakerAt && Date.now() - ui.speakerAt < 3 * 60000;
    if (d && !recent && !np(d).playing) {
      const other = list.find((x) => np(x).playing);
      if (other) d = other;
    }
    if (!d) d = list.find((x) => np(x).playing) || list[0] || null;
    return d;
  }

  function groupOf(d) {
    if (!d) return [];
    const k = np(d).groupKey;
    return speakers().filter((x) => np(x).groupKey === k);
  }

  const ICON = {
    play: '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
    pause: '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>',
    next: '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 6.2v11.6a.8.8 0 0 0 1.2.7l8.6-5.8a.8.8 0 0 0 0-1.4L6.2 5.5A.8.8 0 0 0 5 6.2z"/><rect x="16.5" y="5.5" width="2.5" height="13" rx="1"/></svg>',
    prev: '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 6.2v11.6a.8.8 0 0 1-1.2.7l-8.6-5.8a.8.8 0 0 1 0-1.4l8.6-5.8a.8.8 0 0 1 1.2.7z"/><rect x="5" y="5.5" width="2.5" height="13" rx="1"/></svg>',
    shuffle: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>',
    repeat: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>',
    vol: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>',
    mute: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="m23 9-6 6M17 9l6 6"/></svg>',
    note: '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  };

  const EQ = '<span class="eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
  function artSrc(d) {
    const n = d ? np(d) : null;
    if (!n || !(n.artKey || n.track)) return null;
    const key = [n.track, n.artist, n.album, n.artKey].map((x) => x || '').join('|');
    const url = `/api/art/${encodeURIComponent(d.id)}?k=${encodeURIComponent(key)}`;
    return badArt.has(url) ? null : url;
  }
  const badArt = new Set(); // hoezen die niet bestaan niet steeds opnieuw opvragen
  function artBox(d, cls) {
    // De sleutel verandert per nummer, zodat de browser bij elk nieuw nummer de nieuwe hoes ophaalt.
    const url = artSrc(d);
    return `<div class="art ${cls}">${ICON.note}${url ? `<img class="art-img" src="${esc(url)}" alt="">` : ''}</div>`;
  }

  function trackLine(d) {
    const n = np(d);
    const parts = [n.artist, n.album].filter(Boolean);
    return parts.join(' · ');
  }

  function muziekStrip(span = 's12') {
    const list = speakers();
    if (!list.length) return '';
    const playing = groups().filter((g) => g.list.some((d) => np(d).playing));
    const items = playing.map((g) => {
      const d = g.list[0];
      return `<div class="np-mini playing">
        ${artBox(d, 'art-s')}
        <div class="np-mini-t"><strong>${EQ}${esc(np(d).track || 'Speelt')}</strong><span>${esc(trackLine(d) || g.list.map(shortName).join(', '))}</span><span class="muted">${esc(g.list.map(shortName).join(' + '))}</span></div>
        <button type="button" class="tile-btn" data-act="sp-play" data-id="${esc(d.id)}" aria-label="Pauzeer ${esc(shortName(d))}">${ICON.pause}</button>
      </div>`;
    }).join('');
    return `<section class="card ${span}">
      <div class="card-head"><h2>Muziek</h2><button type="button" class="linkbtn" data-tab="muziek">Kies wat er speelt</button></div>
      ${items ? `<div class="np-mini-list">${items}</div>` : '<p class="muted" style="margin:0">Er speelt nu niets.</p>'}
    </section>`;
  }

  function muziek() {
    const list = speakers();
    if (!list.length) {
      return `${offlineBanner()}<div class="card notice"><h2>Muziek</h2><p class="muted">Geen Sonos-speakers gevonden in Homey. Installeer de Sonos-app in Homey en voeg je speakers toe.</p></div>`;
    }
    const sel = selectedSpeaker();
    if (!M.favorites && !M.loading && !M.error) loadSources();
    const grp = groupOf(sel);
    const cur = np(sel);
    const playing = cur.playing;
    const dur = Number(cur.duration) || 0;
    const pos = cur.pos;
    const repeat = sel.caps.speaker_repeat || 'none';
    const artUrl = artSrc(sel);

    const chips = groups().map((g) => {
      const on = g.list.some((d) => d.id === sel.id);
      const p = g.list.some((d) => np(d).playing);
      return `<button type="button" class="chip ${on ? 'on' : ''}" data-act="sp-select" data-id="${esc(g.list[0].id)}" aria-pressed="${on}">
        ${p ? EQ : ''}${esc(g.list.map(shortName).join(' + '))}</button>`;
    }).join('');

    const nowPlaying = `<section class="card s8 np-card ${playing ? 'is-playing' : ''}">
      ${artUrl ? `<div class="np-bg" style="background-image:url('${esc(artUrl)}')" aria-hidden="true"></div>` : ''}
      <div class="card-head"><h2>Nu speelt ${playing ? EQ : ''}</h2><span>${esc(grp.map(shortName).join(' + '))}</span></div>
      <div class="chips" role="group" aria-label="Kies speaker">${chips}</div>
      <div class="np">
        ${artBox(sel, 'art-l')}
        <div class="np-body">
          <div class="np-title">${esc(cur.track || (playing ? 'Speelt' : 'Er speelt niets'))}</div>
          <div class="np-sub">${esc(trackLine(sel) || ' ')}</div>
          <div class="progress" aria-hidden="true"><div id="np-bar"></div></div>
          <div class="np-times"><span id="np-pos"></span><span>${dur ? mmss(dur) : ''}</span></div>
          <div class="np-ctrl">
            <button type="button" class="ctrl ${sel.caps.speaker_shuffle ? 'on' : ''}" data-act="sp-shuffle" data-id="${esc(sel.id)}" aria-pressed="${!!sel.caps.speaker_shuffle}" aria-label="Shuffle">${ICON.shuffle}</button>
            <button type="button" class="ctrl" data-act="sp-prev" data-id="${esc(sel.id)}" aria-label="Vorige">${ICON.prev}</button>
            <button type="button" class="ctrl big-play" data-act="sp-play" data-id="${esc(sel.id)}" aria-label="${playing ? 'Pauzeer' : 'Speel af'}">${playing ? ICON.pause : ICON.play}</button>
            <button type="button" class="ctrl" data-act="sp-next" data-id="${esc(sel.id)}" aria-label="Volgende">${ICON.next}</button>
            <button type="button" class="ctrl ${repeat !== 'none' ? 'on' : ''}" data-act="sp-repeat" data-id="${esc(sel.id)}" aria-label="Herhalen: ${repeat === 'track' ? 'nummer' : repeat === 'playlist' ? 'lijst' : 'uit'}">${ICON.repeat}${repeat === 'track' ? '<small>1</small>' : ''}</button>
          </div>
        </div>
      </div>
    </section>`;

    const selGroup = new Set(grp.map((x) => x.id));
    const spRows = list.map((d) => {
      const vol = Math.round((Number(d.caps.volume_set) || 0) * 100);
      const muted = !!d.caps.volume_mute;
      const n = np(d);
      const isSel = d.id === sel.id;
      const inSel = selGroup.has(d.id);
      const others = groupOf(d).filter((x) => x.id !== d.id).map(shortName);
      const busy = ui.pendingJoin[d.id];
      let joinBtn = '';
      if (!isSel && d.available) {
        joinBtn = inSel
          ? `<button type="button" class="join on" data-act="sp-leave" data-id="${esc(d.id)}" aria-pressed="true" title="Haal ${esc(shortName(d))} uit de groep">${busy ? '…' : '✓ Speelt mee'}</button>`
          : `<button type="button" class="join" data-act="sp-join" data-id="${esc(d.id)}" aria-pressed="false" title="Laat ${esc(shortName(d))} meespelen met ${esc(shortName(sel))}">${busy ? '…' : '+ Meespelen'}</button>`;
      } else if (isSel && others.length) {
        joinBtn = `<button type="button" class="join" data-act="sp-leave" data-id="${esc(d.id)}" title="${esc(shortName(d))} los laten spelen">${busy ? '…' : 'Los'}</button>`;
      }
      const status = !d.available ? 'Onbeschikbaar'
        : n.playing ? (n.track ? `${n.track}${n.artist ? ` · ${n.artist}` : ''}` : 'Speelt') : 'Gepauzeerd';
      return `<div class="sp-row ${isSel ? 'sel' : ''} ${n.playing ? 'playing' : ''} ${inSel && !isSel ? 'joined' : ''}">
        <div class="sp-head">
          <button type="button" class="name" data-act="sp-select" data-id="${esc(d.id)}" aria-pressed="${isSel}">
            <strong>${n.playing ? EQ : ''}${esc(shortName(d))}${isSel ? ' <em class="tag">gekozen</em>' : ''}</strong>
            <span>${esc(status)}${others.length ? ` · met ${esc(others.join(', '))}` : ''}</span>
          </button>
          ${joinBtn}
        </div>
        <div class="vol">
          <button type="button" class="ctrl sm ${muted ? 'on' : ''}" data-act="sp-mute" data-id="${esc(d.id)}" aria-pressed="${muted}" aria-label="${muted ? 'Geluid aan' : 'Dempen'} ${esc(shortName(d))}">${muted ? ICON.mute : ICON.vol}</button>
          <input type="range" min="0" max="100" step="1" value="${vol}" data-vol="${esc(d.id)}" aria-label="Volume ${esc(shortName(d))}" style="--v:${vol}%" ${d.available ? '' : 'disabled'}>
          <span class="vol-val" id="vol-${esc(d.id)}">${vol}</span>
        </div>
      </div>`;
    }).join('');

    // Groepsvolume: één schuif voor alle gekoppelde speakers (verschuift ze samen, verhoudingen blijven)
    const grpOn = grp.filter((d) => d.available);
    const gAvg = grpOn.length ? Math.round(grpOn.reduce((t, d) => t + (Number(d.caps.volume_set) || 0) * 100, 0) / grpOn.length) : 0;
    const gMuted = grpOn.length > 0 && grpOn.every((d) => d.caps.volume_mute);
    const groupVol = grpOn.length > 1 ? `<div class="sp-row group-vol">
        <div class="sp-head"><div class="name"><strong>${EQ}Groep</strong><span>${esc(grpOn.map(shortName).join(' + '))}</span></div></div>
        <div class="vol">
          <button type="button" class="ctrl sm ${gMuted ? 'on' : ''}" data-act="sp-gmute" aria-pressed="${gMuted}" aria-label="${gMuted ? 'Geluid aan' : 'Dempen'} voor de hele groep">${gMuted ? ICON.mute : ICON.vol}</button>
          <input type="range" min="0" max="100" step="1" value="${gAvg}" data-gvol="${esc(grpOn.map((d) => d.id).join(','))}" aria-label="Volume van de hele groep" style="--v:${gAvg}%">
          <span class="vol-val" id="gvol-val">${gAvg}</span>
        </div>
      </div>` : '';

    const spCard = `<section class="card s4 sp-card">
      <div class="card-head"><h2>Speakers</h2><span>tik op een naam om te kiezen</span></div>
      <div class="rows">${groupVol}${spRows}</div>
    </section>`;

    const items = ui.srcTab === 'favorite' ? M.favorites : M.playlists;
    let body;
    if (ui.srcTab === 'spotify') body = spotifyPane(grp);
    else if (M.loading && !items) body = '<p class="muted">Laden…</p>';
    else if (M.error) body = `<p class="muted">${esc(M.error)}</p>`;
    else if (!items || !items.length) {
      body = ui.srcTab === 'favorite'
        ? `<div class="empty"><strong>Nog geen Sonos-favorieten</strong><p class="muted">Open de Sonos-app, zoek een Spotify-playlist, album of radiozender en kies <em>Toevoegen aan Sonos-favorieten</em>. Druk daarna hier op Vernieuwen.</p></div>`
        : `<div class="empty"><strong>Nog geen Sonos-afspeellijsten</strong><p class="muted">Afspeellijsten die je in de Sonos-app maakt, verschijnen hier. Spotify-playlists zet je het makkelijkst bij de favorieten.</p></div>`;
    } else {
      body = ui.favOpen ? favDetail() : `<div class="src-grid">${items.map((it, i) => `
        <button type="button" class="src" data-act="${refOf(it) ? 'fav-open' : 'sp-source'}" data-kind="${ui.srcTab}" data-item="${esc(it.id)}">
          <div class="src-art" style="--h:${(i * 47) % 360}">${it.image ? `<img class="art-img" src="${esc(it.image)}" alt="" referrerpolicy="no-referrer">` : ''}<span>${esc((it.name || '?').charAt(0).toUpperCase())}</span></div>
          <strong>${esc(it.name)}</strong><span>${esc(it.description || '')}${refOf(it) ? ' · nummers bekijken' : ''}</span>
        </button>`).join('')}</div>`;
    }

    const srcCard = `<section class="card s12">
      <div class="card-head">
        <h2>Kies wat er speelt</h2>
        <div class="src-head">
          <div class="seg" role="tablist">
            <button type="button" role="tab" class="${ui.srcTab === 'favorite' ? 'on' : ''}" aria-selected="${ui.srcTab === 'favorite'}" data-act="src-tab" data-kind="favorite">Favorieten${M.favorites ? ` (${M.favorites.length})` : ''}</button>
            <button type="button" role="tab" class="${ui.srcTab === 'playlist' ? 'on' : ''}" aria-selected="${ui.srcTab === 'playlist'}" data-act="src-tab" data-kind="playlist">Afspeellijsten${M.playlists ? ` (${M.playlists.length})` : ''}</button>
            <button type="button" role="tab" class="${ui.srcTab === 'spotify' ? 'on' : ''}" aria-selected="${ui.srcTab === 'spotify'}" data-act="src-tab" data-kind="spotify">Spotify</button>
          </div>
          ${ui.srcTab === 'spotify' ? '' : `<button type="button" class="btn sm" data-act="src-refresh">${M.loading ? 'Laden…' : 'Vernieuwen'}</button>`}
        </div>
      </div>
      <p class="muted" style="margin:0;font-size:13px">Speelt af op: <strong>${esc(grp.map(shortName).join(' + '))}</strong></p>
      ${body}
    </section>`;

    return `${offlineBanner()}<div class="grid">${nowPlaying}${spCard}${srcCard}</div>`;
  }

  function updateProgress() {
    if (ui.tab !== 'muziek') return;
    const sel = selectedSpeaker();
    const bar = document.getElementById('np-bar');
    const lbl = document.getElementById('np-pos');
    if (!sel || !bar || !lbl) return;
    const cur = np(sel);
    const dur = Number(cur.duration) || 0;
    const pos = cur.pos;
    bar.style.width = `${dur ? (pos / dur) * 100 : 0}%`;
    lbl.textContent = mmss(pos);
  }


  // ----- Spotify: zoeken en bladeren, afspelen op de Sonos -----
  const ICON_SEARCH = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
  const ICON_PLAY_S = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
  const ICON_BACK = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';

  function spotifyPane(grp) {
    const st = S.spotify || {};
    if (!st.configured) {
      return `<div class="empty"><strong>Spotify is nog niet ingesteld</strong>
        <p class="muted">Maak op developer.spotify.com een app aan (met je Premium-account), voeg als Redirect URI <code>${esc(st.redirectUri || 'http://127.0.0.1:8090/callback')}</code> toe en zet de Client ID in het project als <code>SPOTIFY_CLIENT_ID</code>. Zie de README.</p></div>`;
    }
    if (!st.connected) {
      return `${S.dataWritable === false ? `<p class="err">De map <code>data</code> op de NAS is niet schrijfbaar, daardoor moet je na elke herstart opnieuw koppelen. Geef die map eerst schrijfrechten (zie README).</p>` : ''}<div class="empty connect">
        <strong>Koppel je Spotify-account</strong>
        <ol class="steps">
          <li>Klik op <em>Inloggen bij Spotify</em> en geef toestemming.</li>
          <li>Spotify stuurt je daarna naar een pagina die <em>niet laadt</em> (adres begint met <code>http://127.0.0.1</code>). Dat hoort zo.</li>
          <li>Kopieer het hele adres uit de adresbalk van dat tabblad en plak het hieronder.</li>
        </ol>
        <div class="connect-row">
          <button type="button" class="btn primary" data-act="sp-auth">${SP.busy ? 'Even geduld…' : 'Inloggen bij Spotify'}</button>
        </div>
        <div class="connect-row">
          <input id="sp-cb" class="field" type="url" inputmode="url" autocomplete="off" placeholder="http://127.0.0.1:8090/callback?code=…" value="${esc(ui.cb)}" aria-label="Adres na het inloggen">
          <button type="button" class="btn" data-act="sp-finish">Koppelen</button>
        </div>
        ${SP.error ? `<p class="err">${esc(SP.error)}</p>` : ''}
      </div>`;
    }

    const sonosOk = S.sonos && S.sonos.status === 'online';
    const dataWarn = S.dataWritable === false ? `<p class="err">Let op: het dashboard kan niet schrijven in de map <code>data</code> op de NAS. Na een herstart of update ben je de Spotify-koppeling kwijt. Geef die map schrijfrechten (zie README, Problemen oplossen).</p>` : '';
    const warn = sonosOk ? '' : `<p class="err">Afspelen kan nu niet: het dashboard bereikt de Sonos-speakers niet rechtstreeks${S.sonos && S.sonos.error ? ` (${esc(S.sonos.error)})` : ''}.</p>`;
    const search = `<form class="search" data-form="sp-search" role="search">
        <span class="search-ico">${ICON_SEARCH}</span>
        <input id="sp-q" class="field" type="search" enterkeyhint="search" autocomplete="off" placeholder="Zoek nummers, artiesten, albums of playlists" value="${esc(ui.q)}" aria-label="Zoeken in Spotify">
      </form>`;
    const foot = `<p class="attrib">Muziekgegevens en afbeeldingen van Spotify${st.user ? ` · ingelogd als ${esc(st.user)}` : ''} · <button type="button" class="linkbtn" data-act="sp-disconnect">Ontkoppelen</button></p>`;

    let body = '';
    if (ui.detail) body = spDetail();
    else if (ui.q.trim()) body = spResults();
    else body = spHome();
    return `${dataWarn}${warn}${search}${body}${foot}`;
  }

  function tile(it) {
    return `<button type="button" class="src" data-act="sp-open" data-kind="${esc(it.kind)}" data-id="${esc(it.id)}">
      <div class="src-art ${it.kind === 'artist' ? 'round-art' : ''}" style="--h:${hue(it.name)}">${it.image ? `<img class="art-img" src="${esc(it.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}<span>${esc((it.name || '?').charAt(0).toUpperCase())}</span></div>
      <strong>${esc(it.name)}</strong>${it.sub ? `<span>${esc(it.sub)}</span>` : ''}
    </button>`;
  }
  const hue = (s) => { let h = 0; for (const c of String(s || '')) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

  function trackRows(tracks, numbered) {
    if (!tracks || !tracks.length) return '<p class="muted">Geen nummers.</p>';
    return `<div class="tracks">${tracks.map((t, i) => `
      <button type="button" class="trk" data-act="spf-play" data-uri="${esc(t.uri)}" data-name="${esc(t.name)}">
        ${numbered ? `<span class="trk-n">${i + 1}</span>` : `<span class="trk-img" style="--h:${hue(t.name)}">${t.image ? `<img class="art-img" src="${esc(t.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`}
        <span class="trk-t"><strong>${esc(t.name)}</strong><span>${esc(t.sub || '')}${t.album && !numbered ? ` · ${esc(t.album)}` : ''}</span></span>
        <span class="trk-d">${t.duration ? mmss(t.duration) : ''}</span>
        <span class="trk-p" aria-hidden="true">${ICON_PLAY_S}</span>
      </button>`).join('')}</div>`;
  }

  function spHome() {
    if (!SP.mine && !SP.error) loadMine();
    if (SP.error && !SP.mine) return `<p class="err">${esc(SP.error)}</p>`;
    if (!SP.mine) return '<p class="muted">Je playlists laden…</p>';
    const liked = { kind: 'liked', id: 'liked', name: 'Opgeslagen nummers', sub: 'Jouw bibliotheek', image: null };
    return `<h3 class="sec">Jouw playlists</h3><div class="src-grid">${tile(liked)}${SP.mine.map(tile).join('')}</div>`;
  }

  function spResults() {
    if (SP.searching && !SP.results) return '<p class="muted">Zoeken…</p>';
    if (SP.error) return `<p class="err">${esc(SP.error)}</p>`;
    const r = SP.results;
    if (!r) return '';
    const none = !r.tracks.length && !r.albums.length && !r.artists.length && !r.playlists.length;
    if (none) return `<p class="muted">Niets gevonden voor "${esc(ui.q)}".</p>`;
    if (ui.spMore) return spMoreView();
    const head = (type, label) => `<div class="sec-row"><h3 class="sec">${label}</h3><button type="button" class="linkbtn" data-act="sp-more" data-type="${type}">Alles tonen ›</button></div>`;
    return `
      ${r.tracks.length ? `${head('tracks', 'Nummers')}${trackRows(r.tracks.slice(0, 6))}` : ''}
      ${r.artists.length ? `${head('artists', 'Artiesten')}<div class="src-grid">${r.artists.map(tile).join('')}</div>` : ''}
      ${r.albums.length ? `${head('albums', 'Albums')}<div class="src-grid">${r.albums.map(tile).join('')}</div>` : ''}
      ${r.playlists.length ? `${head('playlists', 'Playlists')}<div class="src-grid">${r.playlists.map(tile).join('')}</div>` : ''}`;
  }

  // "Alles tonen": één soort resultaten, steeds 50 erbij met "Meer laden"
  function spMoreView() {
    const m = SP.more || {};
    const label = { tracks: 'Nummers', artists: 'Artiesten', albums: 'Albums', playlists: 'Playlists' }[ui.spMore];
    const back = `<button type="button" class="btn sm back" data-act="sp-more-back">${ICON_BACK} Alle resultaten</button>`;
    const items = m.items || [];
    const list = ui.spMore === 'tracks' ? trackRows(items) : `<div class="src-grid">${items.map(tile).join('')}</div>`;
    return `${back}<div class="sec-row"><h3 class="sec">${label} voor "${esc(ui.q)}"</h3><span class="muted">${items.length}${m.total ? ` van ${m.total}` : ''}</span></div>
      ${m.error ? `<p class="err">${esc(m.error)}</p>` : ''}
      ${items.length ? list : (m.loading ? '<p class="muted">Laden…</p>' : '<p class="muted">Niets gevonden.</p>')}
      ${m.next != null ? `<div class="more-row"><button type="button" class="btn" data-act="sp-more-next">${m.loading ? 'Laden…' : 'Meer laden'}</button></div>` : ''}`;
  }

  const refOf = (it) => (M.refs && it ? M.refs[String(it.name || '').trim().toLowerCase()] : null);

  // Een Sonos-favoriet openen: de nummers komen van Spotify, "Afspelen" start de favoriet zelf.
  function favDetail() {
    const f = ui.favOpen;
    const back = `<button type="button" class="btn sm back" data-act="sp-back">${ICON_BACK} Terug</button>`;
    const play = `<button type="button" class="btn primary" data-act="sp-source" data-kind="${esc(f.kind)}" data-item="${esc(f.itemId)}">${ICON_PLAY_S} Afspelen</button>`;
    const st = S.spotify || {};
    if (!st.connected) {
      return `${back}<div class="det-head"><div class="det-t"><span class="muted">Sonos-favoriet</span><h3>${esc(f.name)}</h3>
        <div class="det-actions">${play}</div></div></div>
        <p class="muted">Koppel Spotify (tabblad Spotify) om de nummers van deze favoriet te zien.</p>`;
    }
    return spDetail({ playAll: play, label: 'Sonos-favoriet', name: f.name, image: f.image });
  }

  function spDetail(opts = {}) {
    const d = SP.detail;
    const back = `<button type="button" class="btn sm back" data-act="sp-back">${ICON_BACK} Terug</button>`;
    if (SP.detailLoading || !d) return `${back}<p class="muted">Laden…</p>`;
    if (d.error) return `${back}<p class="err">${esc(d.error)}</p>`;
    const it = { ...(d.item || {}) };
    if (opts.name) it.name = opts.name;
    if (opts.image && !it.image) it.image = opts.image;
    const playAll = opts.playAll ? opts.playAll : it.kind === 'liked' ? '' : `<button type="button" class="btn primary" data-act="spf-play" data-uri="${esc(it.uri)}" data-name="${esc(it.name)}">${ICON_PLAY_S} ${it.kind === 'artist' ? 'Populaire nummers afspelen' : 'Alles afspelen'}</button>`;
    return `${back}
      <div class="det-head">
        <div class="src-art det-art ${it.kind === 'artist' ? 'round-art' : ''}" style="--h:${hue(it.name)}">${it.image ? `<img class="art-img" src="${esc(it.image)}" alt="" referrerpolicy="no-referrer">` : ''}<span>${esc((it.name || '?').charAt(0).toUpperCase())}</span></div>
        <div class="det-t">
          <span class="muted">${opts.label || { album: 'Album', playlist: 'Playlist', artist: 'Artiest', liked: 'Bibliotheek' }[it.kind] || ''}</span>
          <h3>${esc(it.name || '')}</h3>
          <span class="muted">${esc(it.sub || '')}</span>
          <div class="det-actions">${playAll}${it.url ? `<a class="linkbtn" href="${esc(it.url)}" target="_blank" rel="noopener">Open in Spotify</a>` : ''}</div>
        </div>
      </div>
      ${d.albums ? `<h3 class="sec">Albums en singles</h3><div class="src-grid">${d.albums.map(tile).join('')}</div>` : trackRows(d.tracks, it.kind === 'album')}`;
  }

  async function loadMine() {
    if (SP.loadingMine) return;
    SP.loadingMine = true;
    try { SP.mine = (await api('GET', '/api/spotify/playlists')).playlists; SP.error = null; } catch (e) { SP.error = e.message; } finally { SP.loadingMine = false; schedule(); }
  }

  async function loadMore(reset) {
    const type = ui.spMore; const q = ui.q.trim();
    if (!type || !q) return;
    if (reset) SP.more = { type, q, items: [], next: 0, total: 0 };
    const m = SP.more;
    if (m.loading || m.next == null) return;
    m.loading = true; m.error = null; schedule();
    try {
      const r = await api('GET', `/api/spotify/search/${type}?q=${encodeURIComponent(q)}&offset=${m.next}`);
      if (SP.more !== m) return;
      const seen = new Set(m.items.map((x) => x.id));
      m.items = m.items.concat(r.items.filter((x) => !seen.has(x.id)));
      m.total = r.total; m.next = r.next;
    } catch (e) { m.error = e.message; } finally { m.loading = false; schedule(); }
  }

  let searchSeq = 0;
  async function runSearch() {
    ui.spMore = null; SP.more = null;
    const q = ui.q.trim();
    if (!q) { SP.results = null; schedule(); return; }
    const seq = ++searchSeq;
    SP.searching = true; SP.error = null; schedule();
    try {
      const r = await api('GET', `/api/spotify/search?q=${encodeURIComponent(q)}`);
      if (seq === searchSeq) SP.results = r;
    } catch (e) {
      if (seq === searchSeq) SP.error = e.message;
    } finally {
      if (seq === searchSeq) { SP.searching = false; schedule(); }
    }
  }

  async function openDetail(kind, id) {
    ui.detail = { kind, id };
    SP.detail = null; SP.detailLoading = true; schedule();
    try { SP.detail = await api('GET', `/api/spotify/detail/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`); } catch (e) { SP.detail = { error: e.message }; }
    SP.detailLoading = false; schedule();
  }

  async function spotifyAction(act, el) {
    if (act === 'sp-auth') {
      // Het venster meteen openen (anders blokkeert de browser het), daarna het adres invullen.
      const w = window.open('about:blank', '_blank');
      SP.busy = true; SP.error = null; render();
      try {
        const { url } = await api('POST', '/api/spotify/auth');
        if (w) w.location.href = url; else location.href = url;
      } catch (e) { if (w) w.close(); SP.error = e.message; }
      SP.busy = false; render();
    } else if (act === 'sp-finish') {
      const v = (document.getElementById('sp-cb') || {}).value || ui.cb;
      try {
        S.spotify = await api('POST', '/api/spotify/callback', { url: v });
        ui.cb = ''; SP.error = null; SP.mine = null;
        toast('Spotify is gekoppeld');
      } catch (e) { SP.error = e.message; }
      render();
    } else if (act === 'sp-disconnect') {
      S.spotify = await api('POST', '/api/spotify/disconnect');
      SP.mine = null; SP.results = null; ui.detail = null; render();
    } else if (act === 'sp-open') {
      openDetail(el.dataset.kind, el.dataset.id);
    } else if (act === 'sp-back') {
      ui.detail = null; ui.favOpen = null; SP.detail = null; render();
    } else if (act === 'sp-more') {
      ui.spMore = el.dataset.type; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); loadMore(true);
    } else if (act === 'sp-more-back') {
      ui.spMore = null; SP.more = null; render();
    } else if (act === 'sp-more-next') {
      loadMore(false);
    } else if (act === 'fav-open') {
      const list = el.dataset.kind === 'favorite' ? M.favorites : M.playlists;
      const it = (list || []).find((x) => x.id === el.dataset.item);
      const ref = refOf(it);
      if (!it || !ref) return;
      ui.favOpen = { itemId: it.id, kind: el.dataset.kind, name: it.name, image: it.image };
      if (S.spotify && S.spotify.connected) openDetail(ref.kind, ref.id); else render();
    }
  }

  async function loadSources() {
    const sel = selectedSpeaker();
    if (!sel || M.loading) return;
    M.loading = true; M.error = null; schedule();
    try {
      const [r, sf] = await Promise.all([
        api('GET', `/api/music/sources?speaker=${encodeURIComponent(sel.id)}`),
        api('GET', '/api/sonos/favorites').catch(() => ({ favorites: [] })),
      ]);
      M.favorites = r.favorites; M.playlists = r.playlists;
      M.refs = {};
      for (const f of sf.favorites || []) if (f.spotify) M.refs[f.title.trim().toLowerCase()] = f.spotify;
    } catch (e) {
      M.error = e.message;
    } finally {
      M.loading = false; schedule();
    }
  }

  async function setCap(id, capabilityId, value) {
    return api('POST', `/api/devices/${encodeURIComponent(id)}/capability`, { capabilityId, value });
  }

  async function musicAction(act, el) {
    const id = el.dataset.id;
    const d = id ? S.devices[id] : null;
    if (act.startsWith('sp-') && act !== 'sp-select') {
      // Je bedient de gekozen speaker: niet ineens naar een andere springen
      const cur = selectedSpeaker(); if (cur) { ui.speaker = cur.id; ui.speakerAt = Date.now(); }
    }
    if (act === 'sp-select') {
      ui.speaker = id; ui.speakerAt = Date.now();
      try { localStorage.setItem('td-speaker', id); } catch (e) { /* geen opslag */ }
      render();
    } else if (act === 'sp-play') {
      const next = !np(d).playing;
      ui.optimistic[np(d).groupKey] = { playing: next, until: Date.now() + 5000 };
      groupOf(d).forEach((x) => { x.caps.speaker_playing = next; markPos(x.id); });
      render();
      await setCap(id, 'speaker_playing', next);
    } else if (act === 'sp-next' || act === 'sp-prev') {
      await setCap(id, act === 'sp-next' ? 'speaker_next' : 'speaker_prev', true);
    } else if (act === 'sp-shuffle') {
      d.caps.speaker_shuffle = !d.caps.speaker_shuffle; render();
      await setCap(id, 'speaker_shuffle', d.caps.speaker_shuffle);
    } else if (act === 'sp-repeat') {
      const order = ['none', 'playlist', 'track'];
      const next = order[(order.indexOf(d.caps.speaker_repeat || 'none') + 1) % order.length];
      d.caps.speaker_repeat = next; render();
      await setCap(id, 'speaker_repeat', next);
    } else if (act === 'sp-mute') {
      d.caps.volume_mute = !d.caps.volume_mute; render();
      await setCap(id, 'volume_mute', d.caps.volume_mute);
    } else if (act === 'sp-gmute') {
      const members = groupOf(selectedSpeaker()).filter((x) => x.available);
      const next = !members.every((x) => x.caps.volume_mute);
      members.forEach((x) => { x.caps.volume_mute = next; }); render();
      await Promise.all(members.map((x) => setCap(x.id, 'volume_mute', next)));
    } else if (act === 'sp-join' || act === 'sp-leave') {
      const sel = selectedSpeaker();
      ui.pendingJoin[id] = true; render();
      try {
        if (act === 'sp-join') {
          await api('POST', '/api/music/join', { memberId: id, targetId: sel.id });
          toast(`${shortName(d)} speelt mee met ${shortName(sel)}`);
        } else {
          await api('POST', '/api/music/leave', { id });
          toast(`${shortName(d)} speelt weer los`);
        }
      } finally {
        setTimeout(() => { delete ui.pendingJoin[id]; schedule(); }, 1200);
      }
    } else if (act === 'src-tab') {
      ui.srcTab = el.dataset.kind; ui.favOpen = null; ui.detail = null; SP.detail = null; render();
    } else if (act === 'src-refresh') {
      M.favorites = null; M.playlists = null; loadSources();
    } else if (act === 'spf-play') {
      const sel = selectedSpeaker();
      el.classList.add('busy');
      try {
        await api('POST', '/api/music/spotify', { speakerId: sel.id, uri: el.dataset.uri });
        ui.optimistic[np(sel).groupKey] = { playing: true, until: Date.now() + 5000 };
        toast(`${el.dataset.name || 'Muziek'} speelt op ${groupOf(sel).map(shortName).join(' + ')}`);
      } finally {
        el.classList.remove('busy');
      }
    } else if (['sp-auth', 'sp-finish', 'sp-disconnect', 'sp-open', 'sp-back', 'fav-open', 'sp-more', 'sp-more-back', 'sp-more-next'].includes(act)) {
      await spotifyAction(act, el);
    } else if (act === 'sp-source') {
      const sel = selectedSpeaker();
      const list = el.dataset.kind === 'favorite' ? M.favorites : M.playlists;
      const it = (list || []).find((x) => x.id === el.dataset.item);
      el.classList.add('busy');
      try {
        await api('POST', '/api/music/play', { speakerId: sel.id, kind: el.dataset.kind, itemId: el.dataset.item });
        toast(`${it ? it.name : 'Muziek'} speelt op ${groupOf(sel).map(shortName).join(' + ')}`);
      } finally {
        el.classList.remove('busy');
      }
    }
  }

  // Zoekveld en koppelveld: waarde bewaren zodat hertekenen niets wist.
  let searchTimer;
  document.addEventListener('input', (ev) => {
    if (ev.target.id === 'sp-q') {
      ui.q = ev.target.value;
      ui.detail = null;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(runSearch, 450);
      if (!ui.q.trim()) { SP.results = null; schedule(); }
    } else if (ev.target.id === 'sp-cb') {
      ui.cb = ev.target.value;
    }
  });
  document.addEventListener('submit', (ev) => {
    if (ev.target.dataset.form === 'sp-search') {
      ev.preventDefault();
      clearTimeout(searchTimer);
      runSearch();
      const q = document.getElementById('sp-q');
      if (q) q.blur(); // toetsenbord dicht op tablet en telefoon
    }
  });

  // Volumeschuif: tijdens het slepen niet hertekenen, bij loslaten versturen.
  document.addEventListener('pointerdown', (ev) => { if (ev.target.matches('input[data-vol]')) ui.sliding = true; });
  document.addEventListener('input', (ev) => {
    const el = ev.target;
    if (!el.matches('input[data-vol]')) return;
    ui.sliding = true;
    const lbl = document.getElementById(`vol-${el.dataset.vol}`);
    if (lbl) lbl.textContent = el.value;
    el.style.setProperty('--v', `${el.value}%`);
  });
  // Groepsschuif: alle leden schuiven even ver mee (zoals in de Sonos-app), begrensd op 0-100
  const groupTargets = (el) => {
    const ids = el.dataset.gvol.split(',').filter(Boolean);
    const cur = ids.map((id) => Math.round((Number((S.devices[id] || { caps: {} }).caps.volume_set) || 0) * 100));
    const avg = cur.reduce((t, v) => t + v, 0) / (cur.length || 1);
    const target = Number(el.value);
    // verhoudingen behouden; bij 0 of vanaf 0 gewoon gelijk zetten
    return ids.map((id, i) => ({ id, value: avg > 0 && target > 0 ? Math.max(0, Math.min(100, Math.round(cur[i] * (target / avg)))) : target }));
  };
  document.addEventListener('input', (ev) => {
    const el = ev.target;
    if (!el.matches('input[data-gvol]')) return;
    ui.sliding = true;
    el.style.setProperty('--v', `${el.value}%`);
    const l = document.getElementById('gvol-val'); if (l) l.textContent = el.value;
    for (const t of groupTargets(el)) {
      const s = document.querySelector(`input[data-vol="${CSS.escape(t.id)}"]`);
      if (s) { s.value = t.value; s.style.setProperty('--v', `${t.value}%`); }
      const v = document.getElementById(`vol-${t.id}`); if (v) v.textContent = t.value;
    }
  });
  document.addEventListener('change', async (ev) => {
    const el = ev.target;
    if (!el.matches('input[data-gvol]')) return;
    ui.sliding = false;
    const targets = groupTargets(el);
    for (const t of targets) { const d = S.devices[t.id]; if (d) d.caps.volume_set = t.value / 100; }
    try { await Promise.all(targets.map((t) => setCap(t.id, 'volume_set', t.value / 100))); } catch (e) { toast(e.message); }
    schedule();
  });
  document.addEventListener('change', async (ev) => {
    const el = ev.target;
    if (!el.matches('input[data-vol]')) return;
    ui.sliding = false;
    const d = S.devices[el.dataset.vol];
    const value = Math.round(Number(el.value)) / 100;
    if (d) d.caps.volume_set = value;
    try { await setCap(el.dataset.vol, 'volume_set', value); } catch (e) { toast(e.message); }
    schedule();
  });
  document.addEventListener('pointerup', () => { if (ui.sliding) setTimeout(() => { ui.sliding = false; }, 300); });
  // Kapotte albumhoes verbergen, het muzieknootje blijft dan zichtbaar.
  document.addEventListener('error', (ev) => {
    const t = ev.target;
    if (t.classList && t.classList.contains('art-img')) {
      const src = t.getAttribute('src');
      badArt.add(src);
      t.remove();
      document.querySelectorAll('.np-bg').forEach((bg) => { if (bg.style.backgroundImage.includes(src.slice(0, 40))) bg.remove(); });
      ui.lastMusicHtml = null;
    }
  }, true);

  // ---------- klikken ----------
  document.addEventListener('change', (ev) => {
    const ys = ev.target.closest('[data-cmpyear]');
    if (ys) { if (ys.dataset.cmpyear === 'a') ui.cmpYear = ys.value; else ui.cmpYearB = ys.value; ui.lastEnHtml = ''; schedule(); return; }
    const ye = ev.target.closest('[data-cmpedityear]');
    if (ye) { ui.cmpEditYear = ye.value; ui.lastEnHtml = ''; schedule(); }
  });
  document.addEventListener('click', async (ev) => {
    const ck = ev.target.closest('[data-cmpkind]');
    if (ck) { ui.cmpKind = ck.dataset.cmpkind; ui.lastEnHtml = ''; schedule(); return; }
    const cb2 = ev.target.closest('[data-cmp]');
    if (cb2) {
      const k = cb2.dataset.cmp;
      if (k === 'edit') ui.cmpEdit = true;
      else if (k === 'cancel') ui.cmpEdit = false;
      else if (k === 'save') {
        const y = String(ui.cmpEditYear || (S.cmp.thisYear - 1));
        const hist = { gas: {}, powerIn: {}, powerOut: {} };
        for (const kind of Object.keys(hist)) hist[kind][y] = Array.from({ length: 12 }, (_, i) => { const el = document.querySelector(`.cin[data-kind="${kind}"][data-m="${i}"]`); return el ? el.value.trim() : ''; });
        try {
          S.settings = await api('PUT', '/api/settings', { history: hist, house: { type: $('#cmp-type').value, persons: $('#cmp-pers').value } });
          S.cmp = await api('GET', '/api/history/compare');
          ui.cmpEdit = false;
          if (window.tdToast) window.tdToast(`Verbruik ${y} opgeslagen`);
        } catch (err) { if (window.tdToast) window.tdToast(err.message); }
      }
      ui.lastEnHtml = ''; schedule(); return;
    }
    const zb = ev.target.closest('[data-zp]');
    if (zb) {
      const k = zb.dataset.zp;
      const toast = (m) => window.tdToast && window.tdToast(m);
      try {
        if (k === 'open') { ui.zpSetup = true; ui.zpStep = 'email'; ui.zpError = ''; ui.costEdit = false; }
        else if (k === 'close') { ui.zpSetup = false; ui.zpError = ''; }
        else if (k === 'again') { ui.zpStep = 'email'; ui.zpError = ''; }
        else if (k === 'code') {
          ui.zpEmail = $('#zp-email').value.trim();
          zb.disabled = true;
          await api('POST', '/api/zonneplan/code', { email: ui.zpEmail });
          ui.zpStep = 'code'; ui.zpError = '';
          toast('Code verstuurd. Kijk in je mail.');
        } else if (k === 'verify') {
          zb.disabled = true;
          await api('POST', '/api/zonneplan/verify', { code: $('#zp-code').value.trim() });
          ui.zpSetup = false; ui.zpError = '';
          toast('Zonneplan gekoppeld');
          setTimeout(loadHistory, 1500);
        } else if (k === 'manage') {
          // Ontkoppelen pas bij een tweede tik binnen 6 seconden (geen pop-up nodig)
          if (!ui.zpManage) { ui.zpManage = true; toast('Tik binnen 6 seconden nog een keer op "Koppeling" om Zonneplan te ontkoppelen'); setTimeout(() => { ui.zpManage = false; }, 6000); return; }
          ui.zpManage = false;
          await api('POST', '/api/zonneplan/logout', {});
          toast('Zonneplan ontkoppeld');
          loadHistory();
        }
      } catch (err) { ui.zpError = err.message; zb.disabled = false; }
      ui.lastEnHtml = ''; schedule();
      return;
    }
    const cb = ev.target.closest('[data-cost]');
    if (cb) {
      const k = cb.dataset.cost;
      if (k === 'edit') { ui.costEdit = true; schedule(); return; }
      if (k === 'cancel') { ui.costEdit = false; schedule(); return; }
      const v = (id) => ($(`#${id}`) ? $(`#${id}`).value.trim() : '');
      if (!zpConnected() && (!v('pw-price') || !v('gas-price'))) { if (window.tdToast) window.tdToast('Vul in elk geval de stroom- en gasprijs in'); return; }
      try {
        S.settings = await api('PUT', '/api/settings', { powerPrice: v('pw-price'), powerReturn: v('pw-return'), powerFixed: v('pw-fixed'), gasPrice: v('gas-price'), gasFixed: v('gas-fixed'), ebPower: v('eb-power'), ebGas: v('eb-gas'), returnFee: v('ret-fee'), sunBonusPct: v('sun-bonus') });
        ui.costEdit = false; schedule();
        if (window.tdToast) window.tdToast('Prijzen opgeslagen');
      } catch (err) { if (window.tdToast) window.tdToast(err.message); }
      return;
    }
    const gv = ev.target.closest('[data-gasview]');
    if (gv) { ui.gasView = gv.dataset.gasview; schedule(); return; }
    const el = ev.target.closest('[data-act], [data-tab], #themeBtn');
    if (!el) return;

    if (el.dataset.tab) {
      ui.tab = el.dataset.tab;
      document.querySelectorAll('.tab').forEach((t) => {
        const on = t.dataset.tab === ui.tab;
        t.classList.toggle('active', on);
        if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
      });
      document.querySelectorAll('.tabpanel').forEach((p) => { p.hidden = p.id !== `tab-${ui.tab}`; });
      if (ui.tab === 'energie') loadHistory();
      if (ui.tab === 'gezin' && window.Gezin) setTimeout(() => window.Gezin.show(), 0);
      ui.lastMusicHtml = null; ui.lastOvHtml = null;
      window.scrollTo(0, 0);
      render();
      return;
    }

    if (el.id === 'themeBtn') {
      const dark = document.body.classList.contains('th-dark');
      S.settings.theme = dark ? 'light' : 'dark';
      render();
      api('PUT', '/api/settings', { theme: S.settings.theme }).catch((e) => toast(e.message));
      return;
    }

    const act = el.dataset.act;
    try {
      if (act.startsWith('sp-') || act.startsWith('spf-') || act.startsWith('src-') || act === 'fav-open') {
        await musicAction(act, el);
      } else if (act === 'expand') {
        ui.expanded[el.dataset.zone] = !ui.expanded[el.dataset.zone];
        render();
      } else if (act === 'toggle') {
        const d = S.devices[el.dataset.id];
        const next = !(d.caps.onoff === true);
        d.caps.onoff = next; render();
        await api('POST', `/api/devices/${encodeURIComponent(d.id)}/capability`, { capabilityId: 'onoff', value: next });
      } else if (act === 'lights-zone' || act === 'lights-all') {
        const on = el.dataset.on === 'true';
        const r = await api('POST', '/api/lights', { zoneId: act === 'lights-zone' ? el.dataset.zone : null, on });
        if (r.failed) toast(`${r.failed} van de ${r.count} lampen reageerden niet`);
      } else if (act === 'covers-zone' || act === 'covers-all') {
        const r = await api('POST', '/api/covers', { zoneId: act === 'covers-zone' ? el.dataset.zone : null, state: el.dataset.state });
        if (r.failed) toast(`${r.failed} van de ${r.count} screens reageerden niet`);
        else if (act === 'covers-all') toast(el.dataset.state === 'down' ? 'Screens gaan dicht' : 'Screens gaan open');
      } else if (act === 'temp') {
        const id = S.roles.thermostat;
        const d = S.devices[id];
        const m = d.meta.target_temperature || {};
        let t = (d.caps.target_temperature ?? 19) + Number(el.dataset.delta);
        if (m.min != null) t = Math.max(m.min, t);
        if (m.max != null) t = Math.min(m.max, t);
        d.caps.target_temperature = t; render();
        clearTimeout(ui.tempTimer);
        ui.tempTimer = setTimeout(() => {
          api('POST', `/api/devices/${encodeURIComponent(id)}/capability`, { capabilityId: 'target_temperature', value: t })
            .catch((e) => toast(e.message));
        }, 700);
      }
    } catch (e) {
      toast(e.message);
    }
  });

  // ---------- klok ----------
  function tick() {
    const now = new Date();
    const h = now.getHours();
    $('#greeting').textContent = h < 6 ? 'Goedenacht' : h < 12 ? 'Goedemorgen' : h < 18 ? 'Goedemiddag' : 'Goedenavond';
    const date = now.toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' });
    const time = now.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
    $('#clock').textContent = `${date.charAt(0).toUpperCase()}${date.slice(1)} · ${time}`;
    if (S.settings.theme === 'auto') applyTheme();
  }

  tick();
  setInterval(tick, 15000);
  loadScores();
  setInterval(loadScores, 5 * 60 * 1000);
  setInterval(() => { if (ui.tab === 'energie') loadHistory(); }, 5 * 60 * 1000);
  setInterval(updateProgress, 1000);
  api('GET', '/api/state').then((st) => { checkVersion(st.version); Object.assign(S, st); render(); }).catch(() => {});
  connect();
  if (location.hash === '#gezin') { const t = document.querySelector('[data-tab="gezin"]'); if (t) t.click(); history.replaceState(null, '', '/'); }
  if (location.hash === '#muziek') { const t = document.querySelector('[data-tab="muziek"]'); if (t) t.click(); history.replaceState(null, '', '/'); }
})();
