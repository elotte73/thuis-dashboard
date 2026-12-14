// Thuis Dashboard – server
// Serveert de webapp, praat lokaal met Homey en stuurt wijzigingen live door via WebSocket.

const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const { HomeyConnection } = require('./homey');
const { SonosLocal } = require('./sonos');
const { SpotifyClient } = require('./spotify');
const { FamilyStore, today: familyToday, addDays } = require('./family');
const { Calendars } = require('./calendars');
const { Zonneplan } = require('./zonneplan');
const { DataLog } = require('./datalog');

const PORT = Number(process.env.PORT || 8080);
const HOMEY_ADDRESS = (process.env.HOMEY_ADDRESS || '').replace(/\/$/, '');
const HOMEY_TOKEN = process.env.HOMEY_TOKEN || '';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

// Optioneel: vaste apparaatnamen voor de energietegels (anders automatisch herkend).
const ROLE_NAMES = {
  p1: process.env.P1_DEVICE || '',
  solar: process.env.SOLAR_DEVICE || '',
  battery: process.env.BATTERY_DEVICE || '',
  thermostat: process.env.THERMOSTAT_DEVICE || '',
};

// Versie: nummer uit package.json, bouwgegevens uit GitHub Actions.
const REPO_URL = 'https://github.com/elotte73/thuis-dashboard';
const VERSION = (() => {
  const sha = /^[0-9a-f]{7,40}$/i.test(process.env.GIT_SHA || '') ? process.env.GIT_SHA : null;
  return {
    version: require('../package.json').version,
    build: Number(process.env.BUILD_NUMBER) || null,
    sha,
    shortSha: sha ? sha.slice(0, 7) : null,
    builtAt: process.env.BUILD_DATE || null,
    startedAt: new Date().toISOString(),
    url: sha ? `${REPO_URL}/commit/${sha}` : REPO_URL,
  };
})();

const MOCK = process.env.HOMEY_MOCK === '1';
if (!MOCK && (!HOMEY_ADDRESS || !HOMEY_TOKEN)) {
  console.error('HOMEY_ADDRESS en HOMEY_TOKEN moeten zijn ingesteld (zie README).');
  process.exit(1);
}

// Sonos: waar zoeken naar de speakers (één gevonden speaker kent de rest).
const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
const homeySubnet = /^https?:\/\/(\d+\.\d+\.\d+)\.\d+/.exec(HOMEY_ADDRESS);
const SONOS_HOSTS = list(process.env.SONOS_HOSTS);
const SONOS_SUBNETS = list(process.env.SONOS_SUBNETS).length
  ? list(process.env.SONOS_SUBNETS)
  : [...new Set(['192.168.1.0/24', homeySubnet ? `${homeySubnet[1]}.0/24` : null].filter(Boolean))];

// Spotify (persoonlijke app, PKCE; er is geen Client Secret nodig)
const SPOTIFY_CLIENT_ID = (process.env.SPOTIFY_CLIENT_ID || '').trim();
const SPOTIFY_REDIRECT_URI = (process.env.SPOTIFY_REDIRECT_URI || 'http://127.0.0.1:8090/callback').trim();

// ---------- instellingen (thema, indeling) ----------
const DEFAULT_SETTINGS = { theme: 'light' };
function readSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) };
  } catch (e) {
    return { ...DEFAULT_SETTINGS };
  }
}
function writeSettings(s) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${SETTINGS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
    fs.renameSync(tmp, SETTINGS_FILE);
  } catch (err) {
    console.warn(`[instellingen] kon niet opslaan in ${DATA_DIR} (${err.code || err.message}); ze gelden tot de volgende herstart`);
  }
}
let settings = readSettings();

// Kan het dashboard in de datamap schrijven? Zo niet, dan gaan instellingen en de Spotify-koppeling na een herstart verloren.
let DATA_INFO = {};
function checkDataWritable() {
  try {
    const st = fs.statSync(DATA_DIR);
    DATA_INFO = { dir: DATA_DIR, owner: `${st.uid}:${st.gid}`, mode: (st.mode & 0o777).toString(8) };
  } catch (e) { DATA_INFO = { dir: DATA_DIR, exists: false }; }
  try { DATA_INFO.user = `${process.getuid()}:${process.getgid()}`; } catch (e) { /* niet op elk systeem */ }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const f = path.join(DATA_DIR, '.schrijftest');
    fs.writeFileSync(f, String(Date.now()));
    fs.unlinkSync(f);
    return true;
  } catch (err) {
    DATA_INFO.error = err.code || err.message;
    console.warn(`[data] de map ${DATA_DIR} is niet schrijfbaar (${err.code || err.message}). Instellingen en de Spotify-koppeling gaan na een herstart verloren.`);
    return false;
  }
}
const DATA_WRITABLE = checkDataWritable();

// ---------- Homey ----------
const homey = MOCK
  ? new (require('./mock').MockHomey)()
  : new HomeyConnection({ address: HOMEY_ADDRESS, token: HOMEY_TOKEN });

const sonos = MOCK
  ? new (require('./mock').MockSonos)(homey)
  : new SonosLocal({ homey, hosts: SONOS_HOSTS, subnets: SONOS_SUBNETS, spotifySn: process.env.SONOS_SPOTIFY_SN || null });
const spotify = MOCK && process.env.SPOTIFY_MOCK === '1'
  ? new (require('./mock').MockSpotify)()
  : new SpotifyClient({ clientId: SPOTIFY_CLIENT_ID, redirectUri: SPOTIFY_REDIRECT_URI, dataDir: DATA_DIR });

const family = new FamilyStore({ dataDir: DATA_DIR });
const calendars = MOCK && process.env.CAL_MOCK === '1'
  ? new (require('./mock').MockCalendars)(family)
  : new Calendars({ dataDir: DATA_DIR, family });
const zonneplan = new Zonneplan({ dataDir: DATA_DIR }); // testen kan met ZONNEPLAN_API naar een nagebootste server
const { SocialSchools } = require('./socialschools');
const school = new SocialSchools({ dataDir: DATA_DIR }); // testen kan met SS_LOGIN / SS_API naar een nagebootste server
if (process.env.SCHOOL !== '0') school.start();
// Prijzen bijhouden: de koppeling bepaalt zelf of er iets opgehaald moet worden (zuinig met verzoeken)
setInterval(() => { if (zonneplan.needsPriceRefresh()) zonneplan.refreshPrices().catch(() => {}); }, 5 * 60000);
setTimeout(() => { if (zonneplan.connected) zonneplan.refreshPrices().catch(() => {}); }, 3000);
// Datalogger: elke minuut alles vastleggen voor latere analyse (zie server/datalog.js)
const datalog = new DataLog({ dataDir: DATA_DIR, homey, zonneplan });
if (process.env.DATALOG !== '0') datalog.start();


function detectRoles() {
  const devs = Object.values(homey.devices);
  const byName = (n) => n && devs.find((d) => d.name.toLowerCase() === n.toLowerCase());
  const pick = (role, fn) => {
    const named = byName(ROLE_NAMES[role]);
    if (named) return named.id;
    const found = devs.find(fn);
    return found ? found.id : null;
  };
  return {
    p1: pick('p1', (d) => 'meter_power.returned' in d.caps || 'meter_power.daily' in d.caps || /p1/i.test(d.name)),
    solar: pick('solar', (d) => d.class === 'solarpanel'),
    battery: pick('battery', (d) => d.class === 'battery' && 'measure_battery' in d.caps),
    thermostat: pick('thermostat', (d) => d.class === 'thermostat' && 'target_temperature' in d.caps),
  };
}

function fullState() {
  return { ...homey.snapshot(), roles: detectRoles(), settings, version: VERSION, sonos: sonos.snapshot(), spotify: spotify.status(), dataWritable: DATA_WRITABLE };
}

// ---------- HTTP ----------
const app = express();
app.use(express.json({ limit: '64kb' }));

app.get('/healthz', (req, res) => {
  res.status(homey.status === 'online' ? 200 : 503).json({ status: homey.status, version: VERSION.version, build: VERSION.build, sha: VERSION.shortSha, dataWritable: DATA_WRITABLE, data: DATA_WRITABLE ? undefined : DATA_INFO });
});

app.get('/api/version', (req, res) => res.json(VERSION));

app.get('/api/state', (req, res) => res.json(fullState()));

const wrap = (fn) => (req, res) => {
  Promise.resolve(fn(req, res)).catch((err) => {
    res.status(err.status || 500).json({ error: err.message || 'Onbekende fout' });
  });
};

app.post('/api/devices/:id/capability', wrap(async (req, res) => {
  const { capabilityId, value } = req.body || {};
  if (typeof capabilityId !== 'string') return res.status(400).json({ error: 'capabilityId ontbreekt' });
  await homey.setCapability(req.params.id, capabilityId, value);
  res.json({ ok: true });
}));

app.post('/api/lights', wrap(async (req, res) => {
  const { zoneId = null, on } = req.body || {};
  if (typeof on !== 'boolean') return res.status(400).json({ error: 'on moet true of false zijn' });
  res.json(await homey.setLights({ zoneId, on }));
}));

app.post('/api/covers', wrap(async (req, res) => {
  const { zoneId = null, state } = req.body || {};
  if (!['up', 'down', 'idle'].includes(state)) return res.status(400).json({ error: 'state moet up, down of idle zijn' });
  res.json(await homey.setCovers({ zoneId, state }));
}));

app.get('/api/history/today', wrap(async (req, res) => {
  const roles = detectRoles();
  const out = { consumption: null, solar: null, battery: null, house: null };
  const [grid, solar, batt] = await Promise.all([
    roles.p1 ? homey.hourlyToday(roles.p1).catch(() => null) : null,
    roles.solar ? homey.hourlyToday(roles.solar).catch(() => null) : null,
    roles.battery ? homey.hourlyToday(roles.battery).catch(() => null) : null,
  ]);
  out.consumption = grid; out.solar = solar; out.battery = batt;
  // Huisverbruik = netafname + zon - wat de batterij laadt (+) / + wat hij ontlaadt (-)
  if (grid) {
    out.house = grid.map((g, i) => {
      if (g == null) return null;
      const v = g + ((solar && solar[i]) || 0) - ((batt && batt[i]) || 0);
      return Math.max(0, Math.round(v));
    });
  }
  res.json(out);
}));

// Terugleververgoeding volgens het contract: marktprijs + inkoopvergoeding (+ energiebelasting zolang er gesaldeerd wordt)
// + zonnebonus (percentage van marktprijs + inkoopvergoeding, alleen als dat positief is).
// De marktprijs halen we uit de Zonneplan-prijs inclusief belasting min de energiebelasting, gedeeld door 1,21 (btw).
function exportPrice(pt, t) {
  const eb = settings.ebPower; const fee = settings.returnFee == null ? 0.02 : settings.returnFee; const bonus = (settings.sunBonusPct || 0) / 100;
  if (eb == null) return t < SALDERING_TOT ? pt.incl : (pt.excl != null ? pt.excl : pt.incl);
  const market = (pt.incl - eb) / 1.21 - fee;
  const base = market + fee;
  return base + (t < SALDERING_TOT ? eb : 0) + (base > 0 ? base * bonus : 0);
}

// ---------- Slim stroom gebruiken ----------
// 1) Vooruit: goedkoopste aaneengesloten blok van 1, 2 en 3 uur in de bekende prijzen (vaatwasser, wasmachine, droger).
// 2) Terug: per dag hoeveel stroom er van het net kwam op dure momenten, welke grote verbruikers wanneer draaiden
//    en wat het had gescheeld als ze op het goedkoopste moment van die dag hadden gedraaid. De auto apart.
function bestWindows(now = Date.now()) {
  const pv = zonneplan.priceView(now);
  const hours = (pv.hours || []).filter((h) => h.end > now).sort((a, b) => a.start - b.start);
  if (!hours.length) return { reliable: false, windows: [] };
  const nowP = pv.now ? pv.now.incl : hours[0].incl;
  const out = [];
  for (const len of [1, 2, 3]) {
    let best = null;
    for (let i = 0; i + len <= hours.length; i++) {
      const blk = hours.slice(i, i + len);
      if (blk.some((h, j) => j && h.start !== blk[j - 1].end)) continue;
      const avg = blk.reduce((a, h) => a + h.incl, 0) / len;
      const start = Math.max(blk[0].start, now);
      if (!best || avg < best.avg - 1e-6) best = { start, end: blk[len - 1].end, avg };
    }
    if (best) out.push({ hours: len, start: best.start, end: best.end, avg: Math.round(best.avg * 10000) / 10000, vsNow: Math.round((nowP - best.avg) * 10000) / 10000 });
  }
  const sorted = hours.map((h) => h.incl).sort((a, b) => a - b);
  const q = (f) => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))];
  return {
    reliable: pv.reliable, now: nowP, nowGroup: pv.now && pv.now.group, until: pv.pricesUntil,
    windows: out, cheap: q(0.25), dear: q(0.75),
    dearHours: hours.filter((h) => h.incl >= q(0.75)).map((h) => h.start),
  };
}

let smartCache = null;
function smartReview(daysBack = 7) {
  const now = Date.now();
  if (smartCache && now - smartCache.at < 10 * 60000) return smartCache.data;
  const fsm = require('fs'); const zlib = require('zlib');
  const dir = path.join(DATA_DIR, 'log');
  const roles = detectRoles();
  const read = (name) => {
    const f = path.join(dir, name);
    try {
      if (fsm.existsSync(f)) return fsm.readFileSync(f, 'utf8');
      if (fsm.existsSync(`${f}.gz`)) return zlib.gunzipSync(fsm.readFileSync(`${f}.gz`)).toString('utf8');
    } catch { /* */ }
    return '';
  };
  const days = [];
  const today = localDate(now);
  for (let i = daysBack - 1; i >= 0; i--) {
    const d = localDate(now - i * 86400000);
    if (!days.includes(d)) days.push(d);
  }
  if (!days.includes(today)) days.push(today);
  const result = { days: [], events: [], ev: [], totals: { kwh: 0, cost: 0, dearKwh: 0, avoidable: 0 } };
  // Huishoudapparaten in Homey (wasmachine, droger, vaatwasser, ovens): wanneer liep er een programma?
  const APPL = /^(washer|dryer|washer_dryer|dishwasher|oven|oven_and_microwave|microwave|cooktop|coffeemachine)$/;
  const appliances = Object.values(homey.devices || {}).filter((d) => APPL.test(d.class || '') || APPL.test(d.virtualClass || '') || /wasmachine|droger|vaatwasser|oven|magnetron|kookplaat/i.test(d.name));
  const applKind = (d) => { const c = `${d.class} ${d.name}`.toLowerCase(); return /dryer|droger/.test(c) ? 'droger' : /dish|vaat/.test(c) ? 'vaat' : /wash|was/.test(c) ? 'was' : 'koken'; };
  result.runs = [];
  for (const day of days) {
    const txt = read(`${day}.jsonl`);
    if (!txt || !roles.p1) continue;
    const prices = [];
    for (const line of read(`prices-${day}.jsonl`).split('\n')) {
      if (!line) continue;
      try { const r = JSON.parse(line); if (r.power && r.power.incl != null) prices.push({ t: r.t, p: r.power.incl }); } catch { /* */ }
    }
    if (prices.length < 8) continue;
    prices.sort((a, b) => a.t - b.t);
    const ps = prices.map((x) => x.p).sort((a, b) => a - b);
    const p25 = ps[Math.floor(ps.length * 0.25)]; const p75 = ps[Math.min(ps.length - 1, Math.floor(ps.length * 0.75))];
    const pMin = ps[0];
    let pi = 0;
    const priceAt = (t) => { while (pi + 1 < prices.length && prices[pi + 1].t <= t + 60000) pi++; return prices[pi].t <= t + 60000 ? prices[pi].p : null; };
    const g = (r, id, c) => { const v = ((r.d || {})[id] || {})[c]; return typeof v === 'number' ? v : null; };
    let prev = {}; let lastT = null; const applState = {};
    const D = { day, kwh: 0, cost: 0, dearKwh: 0, avoidable: 0, avgDay: ps.reduce((a, b) => a + b, 0) / ps.length, min: pMin, max: ps[ps.length - 1] };
    // 1) minutenreeks: huisverbruik (zonder accu-laden), netafname en prijs
    const series = [];
    for (const line of txt.split('\n')) {
      if (!line) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      const grid = g(r, roles.p1, 'measure_power') ?? prev.grid;
      const sol = roles.solar ? (g(r, roles.solar, 'measure_power') ?? prev.sol ?? 0) : 0;
      const bat = roles.battery ? (g(r, roles.battery, 'measure_power') ?? prev.bat ?? 0) : 0;
      prev = { grid, sol, bat };
      if (grid == null) continue;
      const dt = lastT == null ? 1 : Math.min(3, Math.max(0, (r.t - lastT) / 60000)); lastT = r.t;
      if (!dt) continue;
      const p = priceAt(r.t);
      const imp = Math.max(0, grid) * dt / 60000;
      if (p != null) {
        D.kwh += imp; D.cost += imp * p;
        if (p >= p75 && p > p25 + 0.005) { D.dearKwh += imp; D.avoidable += imp * (p - p25); }
      }
      const run = {};
      for (const ad of appliances) {
        const c = (r.d || {})[ad.id];
        const st = applState[ad.id] = { ...(applState[ad.id] || {}), ...(c || {}) };
        const on = st.numeric_time_elapsed != null ? st.numeric_time_elapsed > 0 : (st.display_status ? !/^(off|uit|klaar|finished|end|programmed|geprogrammeerd|ready)/i.test(st.display_status) && st.onoff === 1 : st.onoff === 1);
        if (on) run[ad.id] = { e: st.meter_energy_consumption, prog: st.display_program || null };
      }
      series.push({ t: r.t, dt, house: Math.max(0, grid + Math.max(0, sol) - bat), imp, p, run });
    }
    // 2) sluipverbruik: het lage niveau 's nachts (02-06 uur), anders het laagste tiende van de dag
    const hourOf = (t) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZN, hour: '2-digit', hourCycle: 'h23' }).format(new Date(t))) % 24;
    const pct = (arr, f) => { const x = arr.slice().sort((a, b) => a - b); return x.length ? x[Math.floor(f * (x.length - 1))] : null; };
    const night = series.filter((x) => { const h = hourOf(x.t); return h >= 2 && h < 6 && x.house < 4000; }).map((x) => x.house);
    D.base = night.length >= 60 ? pct(night, 0.3) : pct(series.filter((x) => x.house < 4000).map((x) => x.house), 0.1);
    const base = D.base || 0;
    // 3) grote verbruikers: meer dan 1200 W boven het sluipverbruik (wasmachine, vaatwasser, droger, oven, auto),
    //    minstens 5 minuten; pauzes tot 20 minuten horen bij dezelfde beurt
    const segs = []; let cur = null;
    for (const x of series) {
      const extra = x.house - base;
      if (extra > 1200) {
        if (!cur) cur = { t0: x.t, min: 0, kwh: 0, extraKwh: 0, gridExtra: 0, cost: 0, peak: 0, evMin: 0, last: x.t, active: 0 };
        cur.active += x.dt; cur.last = x.t;
      }
      if (cur) {
        cur.min += x.dt; cur.kwh += x.house * x.dt / 60000;
        const ex = Math.max(0, extra) * x.dt / 60000; cur.extraKwh += ex;
        const ge = Math.min(ex, x.imp); cur.gridExtra += ge; cur.cost += ge * (x.p || 0);
        cur.peak = Math.max(cur.peak, x.house); if (x.house > 4500) cur.evMin += x.dt;
        if (x.t - cur.last > 20 * 60000) { cur.min -= (x.t - cur.last) / 60000; segs.push(cur); cur = null; }
      }
    }
    if (cur) segs.push(cur);
    for (const sg of segs) {
      if (sg.active < 5 || sg.extraKwh < 0.25) continue;
      const isEv = sg.evMin >= 15;
      const minutes = Math.max(1, Math.round((sg.last - sg.t0) / 60000) + 1);
      const avgP = sg.gridExtra > 0.01 ? sg.cost / sg.gridExtra : null;
      const need = Math.max(1, Math.round(minutes / 15));
      let best = null;
      for (let i = 0; i + need <= prices.length; i++) { const av = prices.slice(i, i + need).reduce((x, y) => x + y.p, 0) / need; if (best == null || av < best.a) best = { a: av, t: prices[i].t }; }
      const e = {
        start: sg.t0, minutes, kwh: Math.round(sg.extraKwh * 100) / 100, gridKwh: Math.round(sg.gridExtra * 100) / 100, peak: Math.round(sg.peak),
        avgPrice: avgP != null ? Math.round(avgP * 1000) / 1000 : null, bestPrice: best ? Math.round(best.a * 1000) / 1000 : null, bestAt: best ? best.t : null,
      };
      e.cost = Math.round(sg.cost * 100) / 100;
      // ruwe herkenning op het patroon: lang achter elkaar zwaar = droger/oven, kort zwaar (verwarmen water) = was- of vaatwasser
      const hm = hourOf(sg.t0) + Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZN, minute: '2-digit' }).format(new Date(sg.t0))) / 60;
      // rond etenstijd of met een hoge korte piek (inductie/oven) is het vrijwel zeker koken: dat verschuif je niet
      e.kind = isEv ? 'auto' : (hm >= 16.5 && hm <= 19.5) || sg.peak > 4500 ? 'koken' : sg.active >= 40 ? 'droger' : 'was';
      if (e.kind === 'koken') e.saving = 0;
      e.active = Math.round(sg.active);
      e.saving = avgP != null && best ? Math.max(0, Math.round(sg.gridExtra * (avgP - best.a) * 100) / 100) : 0;
      e._day = day;
      (isEv ? result.ev : result.events).push(e);
    }
    // Programma's per apparaat: aaneengesloten minuten waarin het apparaat aan stond / een programma draaide
    const dayRuns = [];
    for (const ad of appliances) {
      let rr = null;
      const flush = () => {
        if (rr && rr.minutes >= 3) {
          const need = Math.max(1, Math.round(rr.minutes / 15));
          let best = null;
          for (let i = 0; i + need <= prices.length; i++) { const av = prices.slice(i, i + need).reduce((x, y) => x + y.p, 0) / need; if (best == null || av < best.a) best = { a: av, t: prices[i].t }; }
          const avgP = rr.grid > 0.01 ? rr.cost / rr.grid : null;
          const kind = applKind(ad);
          // Miele meldt het verbruik van het lopende programma; de hoogste waarde tijdens het programma is het totaal
          const meter = rr.eMax != null ? rr.eMax : null;
          dayRuns.push({
            id: ad.id, name: ad.name, kind, start: rr.t0, end: rr.t1, minutes: Math.round(rr.minutes), prog: rr.prog,
            kwh: Math.round(rr.extra * 100) / 100, gridKwh: Math.round(rr.grid * 100) / 100, cost: Math.round(rr.cost * 100) / 100,
            meterKwh: meter != null && meter > 0 ? Math.round(meter * 100) / 100 : null,
            avgPrice: avgP != null ? Math.round(avgP * 1000) / 1000 : null, bestPrice: best ? Math.round(best.a * 1000) / 1000 : null, bestAt: best ? best.t : null,
            saving: kind !== 'koken' && avgP != null && best ? Math.max(0, Math.round(rr.grid * (avgP - best.a) * 100) / 100) : 0,
          });
        }
        rr = null;
      };
      for (const x of series) {
        const on = x.run[ad.id];
        if (on) {
          if (!rr) rr = { t0: x.t, t1: x.t, minutes: 0, extra: 0, grid: 0, cost: 0, eMax: null, prog: on.prog, gap: 0 };
          rr.t1 = x.t; rr.minutes += x.dt; rr.gap = 0; if (on.e != null) rr.eMax = Math.max(rr.eMax || 0, on.e); if (on.prog) rr.prog = on.prog;
          const ex = Math.max(0, x.house - base) * x.dt / 60000; const ge = Math.min(ex, x.imp);
          rr.extra += ex; rr.grid += ge; rr.cost += ge * (x.p || 0);
        } else if (rr) { rr.gap += x.dt; if (rr.gap > 3) flush(); }
      }
      flush();
    }
    // Grote verbruikers die samenvallen met een programma krijgen de naam van dat apparaat
    for (const e of result.events) {
      if (e._day !== day) continue;
      const end = e.start + e.minutes * 60000;
      const hit = dayRuns.filter((u) => u.start <= end && u.end + 60000 >= e.start).sort((a, b) => (Math.min(b.end, end) - Math.max(b.start, e.start)) - (Math.min(a.end, end) - Math.max(a.start, e.start)))[0];
      if (hit) { e.device = hit.name; e.kind = hit.kind; e.runId = `${hit.id}:${hit.start}`; if (hit.kind === 'koken') e.saving = 0; }
    }
    result.runs.push(...dayRuns);
    const r2 = (x) => Math.round(x * 100) / 100;
    result.days.push({ day, base: D.base != null ? Math.round(D.base) : null, kwh: r2(D.kwh), cost: r2(D.cost), avgPaid: D.kwh > 0.1 ? Math.round((D.cost / D.kwh) * 1000) / 1000 : null, avgDay: Math.round(D.avgDay * 1000) / 1000, min: D.min, max: D.max, dearKwh: r2(D.dearKwh), avoidable: r2(D.avoidable) });
    result.totals.kwh += D.kwh; result.totals.cost += D.cost; result.totals.dearKwh += D.dearKwh; result.totals.avoidable += D.avoidable;
  }
  for (const k of Object.keys(result.totals)) result.totals[k] = Math.round(result.totals[k] * 100) / 100;
  const bases = result.days.map((d) => d.base).filter((x) => x != null).sort((a, b) => a - b);
  result.base = bases.length ? bases[Math.floor(bases.length / 2)] : null;
  result.totals.avgPaid = result.totals.kwh > 0.1 ? Math.round((result.totals.cost / result.totals.kwh) * 1000) / 1000 : null;
  result.events.sort((a, b) => b.start - a.start);
  result.runs.sort((a, b) => b.start - a.start);
  result.appliances = appliances.map((d) => d.name);
  result.ev.sort((a, b) => b.start - a.start);
  smartCache = { at: now, data: result };
  return result;
}
app.get('/api/smart', wrap(async (req, res) => res.json({ ahead: bestWindows(), review: smartReview(7) })));

// Stroomstromen vandaag, per minuut uit de datalogger:
// waar het huisverbruik vandaan komt (zon / accu / net), waar de accu mee geladen is (zon / net)
// en wat het net ziet (ingekocht / teruggeleverd). Zon gaat eerst naar het huis, dan naar de accu, dan het net op.
let flowsCache = null;
function flowsToday() {
  const now = Date.now();
  if (flowsCache && now - flowsCache.at < 60000) return flowsCache.data;
  const fsm = require('fs');
  const dir = path.join(DATA_DIR, 'log');
  const day = localDate(now);
  const file = path.join(dir, `${day}.jsonl`);
  const roles = detectRoles();
  const out = { available: false, day };
  if (!roles.p1 || !fsm.existsSync(file)) { flowsCache = { at: now, data: out }; return out; }
  // Prijs per kwartier (incl. belasting) uit het prijslogboek
  const prices = [];
  const pf = path.join(dir, `prices-${day}.jsonl`);
  if (fsm.existsSync(pf)) {
    for (const line of fsm.readFileSync(pf, 'utf8').split('\n')) {
      if (!line) continue;
      try { const r = JSON.parse(line); if (r.power && r.power.incl != null) prices.push({ t: r.t, p: r.power.incl, pt: r.power }); } catch { /* */ }
    }
  }
  let pi = 0;
  const ptAt = (t) => { while (pi + 1 < prices.length && prices[pi + 1].t <= t + 60000) pi++; return prices.length && prices[pi].t <= t + 60000 ? prices[pi].pt : null; };
  const priceAt = (t) => { const pt = ptAt(t); return pt ? pt.incl : null; };
  const z = { sunHouse: 0, sunBatt: 0, sunExport: 0, battHouse: 0, battExport: 0, gridHouse: 0, gridBatt: 0, gridBattCost: 0, gridBattPriced: 0 };
  // Waarde tegen de prijs van dat moment: zon en accu die het huis voeden besparen inkoop; teruglevering levert de vergoeding op
  const v = { sunHouse: 0, battHouse: 0, sunExport: 0, battExport: 0, sunBattMissed: 0, gridBatt: 0, priced: 0, unpriced: 0 };
  const hourly = Array.from({ length: 24 }, () => ({ sun: 0, batt: 0, grid: 0, prod: 0, exp: 0, chg: 0 }));
  const meter = {};
  const first = {}; const lastV = {};
  let prev = null; let lastT = null; let minutes = 0;
  const g = (r, id, c) => { const v = ((r.d || {})[id] || {})[c]; return typeof v === 'number' ? v : null; };
  for (const line of fsm.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    let r; try { r = JSON.parse(line); } catch { continue; }
    // meterstanden: eerste en laatste waarde van de dag
    for (const [k, id, c] of [['in', roles.p1, 'meter_power.consumed'], ['out', roles.p1, 'meter_power.returned'], ['sun', roles.solar, 'meter_power.day'], ['chg', roles.battery, 'meter_power.charged'], ['dis', roles.battery, 'meter_power.discharged']]) {
      if (!id) continue; const v = g(r, id, c); if (v == null) continue;
      if (first[k] == null) first[k] = v; lastV[k] = v;
    }
    const cur = {
      grid: g(r, roles.p1, 'measure_power') ?? (prev && prev.grid),
      sol: roles.solar ? (g(r, roles.solar, 'measure_power') ?? (prev && prev.sol) ?? 0) : 0,
      bat: roles.battery ? (g(r, roles.battery, 'measure_power') ?? (prev && prev.bat) ?? 0) : 0,
    };
    prev = cur;
    if (cur.grid == null) continue;
    const dtMin = lastT == null ? 1 : Math.min(3, Math.max(0, (r.t - lastT) / 60000));
    lastT = r.t;
    if (!dtMin) continue;
    minutes += dtMin;
    const k = dtMin / 60000; // W * minuten -> kWh
    const S = Math.max(0, cur.sol); const C = Math.max(0, cur.bat); const D = Math.max(0, -cur.bat);
    const house = Math.max(0, cur.grid + S - cur.bat);
    const sh = Math.min(S, house); let rest = S - sh;
    const sb = Math.min(rest, C); rest -= sb;
    const need = house - sh; const bh = Math.min(D, need);
    z.sunHouse += sh * k; z.sunBatt += sb * k; z.sunExport += rest * k;
    z.battHouse += bh * k; z.battExport += (D - bh) * k;
    z.gridHouse += (need - bh) * k;
    const gb = (C - sb) * k; z.gridBatt += gb;
    const pt = ptAt(r.t); const pr = pt ? pt.incl : null;
    if (gb > 0 && pr != null) { z.gridBattCost += gb * pr; z.gridBattPriced += gb; }
    if (pt) {
      const ex = exportPrice(pt, r.t);
      v.sunHouse += sh * k * pr; v.battHouse += bh * k * pr;
      v.sunExport += rest * k * ex; v.battExport += (D - bh) * k * ex;
      v.sunBattMissed += sb * k * ex; v.gridBatt += gb * pr;
      v.priced += dtMin;
    } else v.unpriced += dtMin;
    const hr = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZN, hour: '2-digit', hourCycle: 'h23' }).format(new Date(r.t))) % 24;
    const H = hourly[hr]; const wh = dtMin / 60; // W * minuten -> Wh
    H.sun += sh * wh; H.batt += bh * wh; H.grid += (need - bh) * wh; H.prod += S * wh; H.exp += (rest + D - bh) * wh; H.chg += C * wh;
  }
  const d = (k) => (first[k] != null && lastV[k] != null ? Math.max(0, lastV[k] - first[k]) : null);
  meter.imported = d('in'); meter.exported = d('out'); meter.solar = lastV.sun != null ? lastV.sun : null;
  meter.charged = d('chg'); meter.discharged = d('dis');
  const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
  for (const key of Object.keys(z)) z[key] = r2(z[key]);
  const houseTotal = r2(z.sunHouse + z.battHouse + z.gridHouse);
  let ev = 0; try { ev = evFromLog(localMs(day), now) || 0; } catch { /* */ }
  const data = {
    available: minutes > 30, day, minutes: Math.round(minutes),
    house: { total: houseTotal, sun: z.sunHouse, battery: z.battHouse, grid: z.gridHouse, ev },
    battery: { charged: r2(z.sunBatt + z.gridBatt), fromSun: z.sunBatt, fromGrid: z.gridBatt, discharged: r2(z.battHouse + z.battExport), toHouse: z.battHouse, toGrid: z.battExport,
      gridAvgPrice: z.gridBattPriced > 0.05 ? Math.round((z.gridBattCost / z.gridBattPriced) * 1000) / 1000 : null },
    grid: { imported: meter.imported != null ? r2(meter.imported) : r2(z.gridHouse + z.gridBatt), exported: meter.exported != null ? r2(meter.exported) : r2(z.sunExport + z.battExport) },
    solar: { total: meter.solar != null ? r2(meter.solar) : r2(z.sunHouse + z.sunBatt + z.sunExport), toHouse: z.sunHouse, toBattery: z.sunBatt, toGrid: z.sunExport },
  };
  data.grid.net = r2((data.grid.imported || 0) - (data.grid.exported || 0));
  const e2 = (x) => Math.round(x * 100) / 100;
  if (v.priced > 30) {
    const accuNet = v.battHouse + v.battExport - v.gridBatt - v.sunBattMissed;
    data.value = {
      sunHouse: e2(v.sunHouse), battHouse: e2(v.battHouse), sunExport: e2(v.sunExport), battExport: e2(v.battExport),
      gridBatt: e2(v.gridBatt), sunBattMissed: e2(v.sunBattMissed), accuNet: e2(accuNet),
      sunTotal: e2(v.sunHouse + v.sunExport), total: e2(v.sunHouse + v.sunExport + accuNet),
      coverage: Math.round((v.priced / Math.max(1, v.priced + v.unpriced)) * 100),
      sunHousePrice: z.sunHouse > 0.05 ? Math.round((v.sunHouse / z.sunHouse) * 1000) / 1000 : null,
      battHousePrice: z.battHouse > 0.05 ? Math.round((v.battHouse / z.battHouse) * 1000) / 1000 : null,
    };
  }
  data.hourly = hourly.map((H) => ({ sun: Math.round(H.sun), batt: Math.round(H.batt), grid: Math.round(H.grid), prod: Math.round(H.prod), exp: Math.round(H.exp), chg: Math.round(H.chg) }));
  flowsCache = { at: now, data };
  return data;
}
app.get('/api/flows/today', wrap(async (req, res) => res.json(flowsToday())));

// Gasverbruik: per uur vandaag en per dag, uit de geschiedenis van de gasmeterstand
const { localToIso } = require('./calendars');
const TZN = process.env.TZ || 'Europe/Amsterdam';
const localDate = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: TZN, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const localMs = (date, hour = 0) => { const [y, m, d] = date.split('-').map(Number); return new Date(localToIso(y, m, d, hour, 0, 0)).getTime(); };
function meterAt(series, t) {
  if (!series.length || t < series[0].t) return null;
  for (let i = 1; i < series.length; i++) {
    const a = series[i - 1]; const b = series[i];
    if (t <= b.t) return a.v + ((b.v - a.v) * (t - a.t)) / Math.max(1, b.t - a.t);
  }
  return series[series.length - 1].v;
}
const usage = (series, t1, t2) => { const a = meterAt(series, t1); const b = meterAt(series, t2); return a == null || b == null ? null : Math.max(0, Math.round((b - a) * 1000) / 1000); };
let gasCache = null;
app.get('/api/history/gas', wrap(async (req, res) => {
  const p1 = detectRoles().p1;
  const dev = p1 && homey.devices[p1];
  if (!dev || !('meter_gas' in dev.caps)) return res.json({ available: false });
  if (gasCache && Date.now() - gasCache.at < 5 * 60000) return res.json(gasCache.data);
  const now = Date.now();
  const today = localDate(now);
  const [todaySeries, longSeries] = await Promise.all([
    homey.meterSeries(p1, 'meter_gas', 'today').catch(() => []),
    homey.meterSeries(p1, 'meter_gas', 'last31Days').catch(() => []),
  ]);
  const current = Number(dev.caps.meter_gas);
  const live = Number.isFinite(current) ? [{ t: now, v: current }] : [];
  const short = [...todaySeries, ...live].sort((a, b) => a.t - b.t);
  const long = [...longSeries, ...live].sort((a, b) => a.t - b.t);
  const hours = [];
  const nowHour = Number(new Intl.DateTimeFormat('nl-NL', { hour: 'numeric', hourCycle: 'h23', timeZone: TZN }).format(new Date(now))) % 24;
  for (let hh = 0; hh < 24; hh++) hours.push(hh > nowHour ? null : usage(short, localMs(today, hh), Math.min(now, localMs(today, hh) + 3600000)));
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = localDate(localMs(today, 12) - i * 86400000);
    const start = localMs(d); const end = i === 0 ? now : localMs(localDate(start + 36 * 3600000));
    days.push({ date: d, m3: usage(long, start, end) });
  }
  const todayM3 = Number.isFinite(Number(dev.caps['meter_gas.daily'])) ? Number(dev.caps['meter_gas.daily']) : days[13].m3;
  days[13].m3 = todayM3;
  const sum = (list) => { const v = list.filter((x) => x.m3 != null); return v.length ? Math.round(v.reduce((s2, x) => s2 + x.m3, 0) * 100) / 100 : null; };
  const dow = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7; // maandag = 0
  const monthStart = `${today.slice(0, 8)}01`;
  const data = {
    available: true,
    meter: Number.isFinite(current) ? current : null,
    today: todayM3,
    yesterday: days[12].m3,
    week: sum(days.slice(13 - dow)),
    month: usage(long, localMs(monthStart), now),
    since: long.length ? localDate(long[0].t) : null,
    hours,
    days,
  };
  if (data.month != null && localMs(monthStart) < (long[0] || {}).t) data.monthPartial = true;
  // Verwachting voor de hele maand: wat er al verbruikt is plus het gemiddelde van de laatste 7 hele dagen
  const full = days.slice(6, 13).map((x) => x.m3).filter((v) => v != null);
  const avg = full.length ? full.reduce((a2, b2) => a2 + b2, 0) / full.length : null;
  const [yy, mm, dd] = today.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  data.avgDay = avg == null ? null : Math.round(avg * 100) / 100;
  data.daysInMonth = daysInMonth;
  data.dayOfMonth = dd;
  if (avg != null && data.month != null && !data.monthPartial) {
    data.forecast = Math.round((data.month + avg * (daysInMonth - dd) + Math.max(0, avg - (todayM3 || 0))) * 10) / 10;
  } else if (avg != null) {
    data.forecast = Math.round(avg * daysInMonth * 10) / 10; // te weinig geschiedenis: schatting op basis van het gemiddelde
    data.forecastRough = true;
  }
  gasCache = { at: Date.now(), data };
  res.json(data);
}));

// Maandcijfers voor een meterstand: verbruik deze maand, gemiddelde per dag (laatste 7 hele dagen) en verwachting
function monthStats(series, now) {
  const today = localDate(now);
  const [yy, mm, dd] = today.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const monthStart = localMs(`${today.slice(0, 8)}01`);
  const todayStart = localMs(today);
  const full = [];
  for (let i = 7; i >= 1; i--) {
    const d = localDate(localMs(today, 12) - i * 86400000);
    const st = localMs(d);
    const v = usage(series, st, localMs(localDate(st + 36 * 3600000)));
    if (v != null) full.push(v);
  }
  const avg = full.length ? full.reduce((a, b) => a + b, 0) / full.length : null;
  const partial = !series.length || series[0].t > monthStart;
  const month = partial ? null : usage(series, monthStart, now);
  const todaySoFar = usage(series, todayStart, now) || 0;
  let forecast = null; let rough = false;
  if (avg != null && month != null) forecast = month + avg * (daysInMonth - dd) + Math.max(0, avg - todaySoFar);
  else if (avg != null) { forecast = avg * daysInMonth; rough = true; }
  const r = (v, n = 100) => (v == null ? null : Math.round(v * n) / n);
  return { month: r(month), avgDay: r(avg), forecast: r(forecast, 10), forecastRough: rough, dayOfMonth: dd, daysInMonth };
}

// Kosten volgens Zonneplan: afgerekende dagen uit Zonneplan zelf, de rest live uit de P1-meter keer de Zonneplan-prijs
const SALDERING_TOT = Date.parse('2027-01-01T00:00:00+01:00');
async function zonneplanCosts(p1, dev, now) {
  zonneplan.contract = { ebPower: settings.ebPower, ebGas: settings.ebGas };
  if (zonneplan.needsPriceRefresh(now)) await zonneplan.refreshPrices().catch(() => {});
  const pv = zonneplan.priceView(now);
  const zc = await zonneplan.refreshCosts(now).catch((err) => ({ error: err.message }));
  // Twee aparte reeksen: vandaag (fijne punten) en eerdere dagen (grove punten). Niet mengen:
  // de grove punten zijn gemiddelden en sluiten niet netjes aan op de fijne, wat nep-sprongen gaf.
  const series = async (capId) => {
    if (!(capId in dev.caps)) return { long: [], today: [] };
    const [a, b] = await Promise.all([homey.meterSeries(p1, capId, 'last31Days').catch(() => []), homey.meterSeries(p1, capId, 'today').catch(() => [])]);
    const cur = Number(dev.caps[capId]);
    const live = Number.isFinite(cur) ? [{ t: now, v: cur }] : [];
    const clean = (arr) => arr.sort((x, y) => x.t - y.t).filter((x, i, l) => i === 0 || x.v >= l[i - 1].v - 0.001);
    return { long: clean([...a, ...live]), today: clean([...b, ...live]) };
  };
  const [sIn, sOut, sGas] = await Promise.all([series('meter_power.consumed'), series('meter_power.returned'), series('meter_gas')]);
  const todayStart = localMs(localDate(now));
  // Terugleververgoeding volgens het contract: marktprijs + inkoopvergoeding (+ energiebelasting zolang er gesaldeerd wordt)
  // + zonnebonus (percentage van marktprijs + inkoopvergoeding, alleen als dat positief is).
  // De marktprijs halen we uit de Zonneplan-prijs inclusief belasting min de energiebelasting, gedeeld door 1,21 (btw).
  const returnPrice = exportPrice;
  // Kosten over een periode: per uur verbruik keer de prijs van dat uur (of een gemiddelde als terugval)
  // Onmogelijke uurwaarden (meterfout, sprong in de gegevens) tellen niet mee: liever niets dan iets verkeerds
  const MAX_PER_HOUR = { in: 15, out: 15, gas: 10 };
  const rejected = { hours: 0 };
  const priced = (s, t1, t2, kind, fallback) => {
    let cost = 0; let vol = 0; let missing = 0;
    for (let t = t1; t < t2; t += 3600000) {
      const e = Math.min(t2, t + 3600000);
      const u = usage(t >= todayStart && s.today.length > 1 ? s.today : s.long, t, e);
      if (u == null) continue;
      if (u > MAX_PER_HOUR[kind]) { rejected.hours += 1; continue; }
      vol += u;
      const pt = zonneplan.priceFor(kind === 'gas' ? 'gas' : 'power', t);
      let price = pt ? pt.incl : fallback;
      if (kind === 'out' && pt) price = returnPrice(pt, t);
      if (price == null) { missing += u; continue; }
      if (kind === 'out') price = -price;
      cost += u * price;
    }
    return { cost, vol, missing };
  };
  const today = localDate(now);
  const [yy, mm, dd] = today.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const monthStart = localMs(`${today.slice(0, 8)}01`);
  const dayAfter = (d) => (d ? localMs(localDate(localMs(d) + 36 * 3600000)) : monthStart);
  const ok = zc && !zc.error;
  const pw = ok ? zc.power : null; const gs = ok ? zc.gas : null;
  const avgIn = pw && pw.delivery ? pw.delivery.avgPrice : null;
  const avgOut = pw && pw.production && pw.production.avgPrice != null ? -pw.production.avgPrice : null;
  const avgGas = gs && gs.delivery ? gs.delivery.avgPrice : null;
  // Afgerekend door Zonneplan
  const settledPower = pw && pw.delivery && pw.delivery.cost != null ? pw.delivery.cost + ((pw.production && pw.production.cost) || 0) : null;
  const settledGas = gs && gs.delivery && gs.delivery.cost != null ? gs.delivery.cost : null;
  const powerLast = ok && zc.powerDays ? zc.powerDays.lastDay : null;
  const gasLast = ok && zc.gasDays ? zc.gasDays.lastDay : null;
  // Nog niet afgerekend: van de dag na de laatste Zonneplan-dag tot nu
  const pFrom = Math.max(monthStart, settledPower != null ? dayAfter(powerLast) : monthStart);
  const gFrom = Math.max(monthStart, settledGas != null ? dayAfter(gasLast) : monthStart);
  const liveIn = priced(sIn, pFrom, now, 'in', avgIn);
  const liveOut = priced(sOut, pFrom, now, 'out', avgOut);
  const liveGas = priced(sGas, gFrom, now, 'gas', avgGas);
  const tIn = priced(sIn, todayStart, now, 'in', avgIn);
  const tOut = priced(sOut, todayStart, now, 'out', avgOut);
  const tGas = priced(sGas, todayStart, now, 'gas', avgGas);
  const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
  const powerSoFar = (settledPower || 0) + liveIn.cost + liveOut.cost;
  const gasSoFar = (settledGas || 0) + liveGas.cost;
  const elapsed = Math.max(0.5, (now - monthStart) / 86400000);
  const forecast = (v) => r2(v + (v / elapsed) * Math.max(0, daysInMonth - elapsed));
  // Live: wat kost het op dit moment per uur?
  const watt = Number(dev.caps.measure_power);
  const nowPrice = pv.now ? (watt >= 0 ? pv.now.incl : (now >= SALDERING_TOT ? pv.now.excl : pv.now.incl)) : null;
  return {
    reliable: pv.reliable,
    stale: pv.stale,
    fetchedAt: pv.fetchedAt,
    settled: { powerThrough: powerLast, gasThrough: gasLast, power: r2(settledPower), gas: r2(settledGas), error: ok ? null : (zc && zc.error) || null },
    live: { power: r2(liveIn.cost + liveOut.cost), gas: r2(liveGas.cost), unpricedKwh: r2(liveIn.missing + liveOut.missing), rejectedHours: rejected.hours },
    today: { power: r2(tIn.cost + tOut.cost), gas: r2(tGas.cost), kwhIn: r2(tIn.vol), kwhOut: r2(tOut.vol), m3: r2(tGas.vol) },
    month: { power: r2(powerSoFar), gas: r2(gasSoFar), total: r2(powerSoFar + gasSoFar) },
    forecast: { power: forecast(powerSoFar), gas: forecast(gasSoFar), total: forecast(powerSoFar + gasSoFar) },
    nowPerHour: Number.isFinite(watt) && nowPrice != null ? r2((watt / 1000) * nowPrice) : null,
    saldering: now < SALDERING_TOT,
    avgPrice: { power: avgIn, gas: avgGas, returned: avgOut },
    gasPriceToday: pv.gas ? pv.gas.incl : null,
  };
}

let costCache = null;
app.get('/api/history/costs', wrap(async (req, res) => {
  const p1 = detectRoles().p1;
  const dev = p1 && homey.devices[p1];
  if (!dev) return res.json({ available: false });
  if (costCache && Date.now() - costCache.at < 5 * 60000) return res.json(costCache.data);
  const now = Date.now();
  const load = async (capId) => {
    if (!(capId in dev.caps)) return null;
    const hist = await homey.meterSeries(p1, capId, 'last31Days').catch(() => []);
    const cur = Number(dev.caps[capId]);
    const series = [...hist, ...(Number.isFinite(cur) ? [{ t: now, v: cur }] : [])].sort((a, b) => a.t - b.t);
    return monthStats(series, now);
  };
  const [gas, consumed, returned] = await Promise.all([load('meter_gas'), load('meter_power.consumed'), load('meter_power.returned')]);
  const data = { available: true, gas, consumed, returned };
  if (zonneplan.connected) data.zonneplan = await zonneplanCosts(p1, dev, now).catch((err) => ({ error: err.message }));
  costCache = { at: Date.now(), data };
  res.json(data);
}));

// ---------- Vergelijken met andere jaren en met het gemiddelde ----------
// Referenties (per jaar): gas per woningtype en stroom per huishoudgrootte (Milieu Centraal / energievergelijk.nl),
// gas verdeeld over de maanden volgens het gangbare profiel (Pure Energie). Stroom: jaargemiddelde gelijk verdeeld.
const REF_GAS = { flat: 750, tussenwoning: 990, hoekwoning: 1160, '2-onder-1-kap': 1320, vrijstaand: 1740 };
const REF_POWER = { 1: 1900, 2: 3000, 3: 3600, 4: 4000 };
const GAS_PROFILE = [18.1, 15.6, 13, 7.4, 2.9, 1.7, 1.5, 1.6, 2.1, 6.8, 12.3, 17.0];
let compareCache = null;
app.get('/api/history/compare', wrap(async (req, res) => {
  const now = Date.now();
  const thisYear = Number(localDate(now).slice(0, 4));
  if (compareCache && now - compareCache.at < 30 * 60000) return res.json(withRefs(compareCache.data));
  const p1 = detectRoles().p1;
  const dev = p1 && homey.devices[p1];
  const measured = { gas: {}, powerIn: {}, powerOut: {} };
  if (dev) {
    const caps = { gas: 'meter_gas', powerIn: 'meter_power.consumed', powerOut: 'meter_power.returned' };
    for (const [kind, capId] of Object.entries(caps)) {
      if (!(capId in dev.caps)) continue;
      const [y, m] = await Promise.all([homey.meterSeries(p1, capId, 'lastYear').catch(() => []), homey.meterSeries(p1, capId, 'last31Days').catch(() => [])]);
      const cur = Number(dev.caps[capId]);
      const series = [...y, ...m, ...(Number.isFinite(cur) ? [{ t: now, v: cur }] : [])].sort((a, b) => a.t - b.t).filter((x, i, l) => i === 0 || x.v >= l[i - 1].v - 0.001);
      for (const year of [thisYear - 1, thisYear]) {
        const months = [];
        for (let mo = 1; mo <= 12; mo++) {
          const start = localMs(`${year}-${String(mo).padStart(2, '0')}-01`);
          const end = mo === 12 ? localMs(`${year + 1}-01-01`) : localMs(`${year}-${String(mo + 1).padStart(2, '0')}-01`);
          if (start > now || !series.length || series[0].t > start + 86400000) { months.push(null); continue; } // geen meting vanaf het begin van de maand
          const u = usage(series, start, Math.min(end, now));
          months.push(u == null ? null : Math.round(u * 10) / 10);
        }
        measured[kind][year] = months;
      }
    }
  }
  const data = { thisYear, month: Number(localDate(now).slice(5, 7)), measured };
  compareCache = { at: now, data };
  res.json(withRefs(data));
}));
// Laden van de auto herkennen in de minuutgegevens van de datalogger:
// netafname min wat de thuisbatterij uit het net laadt, minstens 30 minuten boven 4,5 kW (de auto laadt met ~7 kW op 1 fase).
let evCache = null;
function evFromLog(fromMs, toMs) {
  const key = `${fromMs}-${Math.floor(toMs / 600000)}`;
  if (evCache && evCache.key === key) return evCache.kwh;
  const zlib = require('zlib'); const fsm = require('fs');
  const dir = path.join(DATA_DIR, 'log');
  const roles = detectRoles();
  const rows = [];
  for (let t = localMs(localDate(fromMs)); t <= toMs; t += 86400000) {
    const day = localDate(t);
    for (const f of [`${day}.jsonl`, `${day}.jsonl.gz`]) {
      const p = path.join(dir, f);
      if (!fsm.existsSync(p)) continue;
      let txt = fsm.readFileSync(p);
      if (f.endsWith('.gz')) txt = zlib.gunzipSync(txt);
      for (const line of txt.toString().split('\n')) {
        if (!line) continue;
        try {
          const r = JSON.parse(line);
          if (r.t < fromMs || r.t > toMs) continue;
          const grid = ((r.d || {})[roles.p1] || {}).measure_power;
          const bat = ((r.d || {})[roles.battery] || {}).measure_power;
          if (typeof grid === 'number') rows.push({ t: r.t, w: grid - Math.max(0, Number(bat) || 0) });
        } catch { /* kapotte regel */ }
      }
    }
  }
  rows.sort((a, b) => a.t - b.t);
  let kwh = 0; let run = [];
  const flush = () => {
    if (run.length >= 30) for (const x of run) kwh += Math.max(0, x.w - 400) / 60000;
    run = [];
  };
  for (let i = 0; i < rows.length; i++) {
    const x = rows[i];
    if (run.length && x.t - run[run.length - 1].t > 3 * 60000) flush();
    if (x.w > 4500) run.push(x); else flush();
  }
  flush();
  kwh = Math.round(kwh * 10) / 10;
  evCache = { key, kwh };
  return kwh;
}

function withRefs(data) {
  const house = settings.house || { type: 'vrijstaand', persons: 3 };
  const refGas = REF_GAS[house.type] || REF_GAS.vrijstaand;
  const refPower = REF_POWER[Math.min(4, house.persons)] || 3600;
  // Ingevulde cijfers gaan voor op de (onvolledige) metingen; metingen vullen aan waar niets is ingevuld
  const merged = {};
  // Auto (lopende maand): ingelezen deel + wat de datalogger daarna heeft gezien
  const now = Date.now();
  const yNow = String(data.thisYear); const mIdx = data.month - 1;
  const monthStart = localMs(`${yNow}-${String(data.month).padStart(2, '0')}-01`);
  const imported = (((settings.history || {}).powerEv || {})[yNow] || [])[mIdx];
  const until = settings.historyUntil ? Date.parse(settings.historyUntil) : 0;
  let liveEv = null;
  try {
    if (imported != null && until > monthStart) liveEv = Math.round((imported + evFromLog(until, now)) * 10) / 10;
    else if (imported == null) liveEv = evFromLog(monthStart, now);
  } catch { liveEv = null; }
  for (const kind of ['gas', 'powerIn', 'powerOut', 'powerEv']) {
    merged[kind] = {};
    const given = (settings.history || {})[kind] || {};
    const years = new Set([...Object.keys(given), ...Object.keys(data.measured[kind] || {})]);
    for (const y of years) {
      const g = given[y] || []; const m = (data.measured[kind] || {})[y] || [];
      merged[kind][y] = Array.from({ length: 12 }, (_, i) => (g[i] != null ? { v: g[i], src: 'ingevuld' } : (m[i] != null ? { v: m[i], src: 'gemeten' } : null)));
    }
  }
  if (liveEv != null) {
    merged.powerEv[yNow] = merged.powerEv[yNow] || Array(12).fill(null);
    merged.powerEv[yNow][mIdx] = { v: liveEv, src: 'gemeten' };
  }
  return {
    ...data,
    house,
    data: merged,
    ref: {
      gas: GAS_PROFILE.map((p) => Math.round((refGas * p) / 10) / 10),
      gasYear: refGas,
      powerIn: Array(12).fill(Math.round(refPower / 12)),
      powerYear: refPower,
      source: 'Milieu Centraal / energievergelijk.nl (jaargemiddelden), maandverdeling gas: Pure Energie',
    },
  };
}

// ---------- Stookgedrag: hoeveel gas wordt er 's nachts gestookt? ----------
// Bij constant stoken gaat een flink deel van het gas 's nachts (00-05 uur) op; met een schema is dat bijna nul.
let heatCache = null;
app.get('/api/history/heating', wrap(async (req, res) => {
  const now = Date.now();
  if (!heatCache || now - heatCache.at > 15 * 60000) {
    const p1 = detectRoles().p1;
    const dev = p1 && homey.devices[p1];
    let days = []; let profile = null;
    if (dev && 'meter_gas' in dev.caps) {
      const raw = await homey.meterSeries(p1, 'meter_gas', 'last7Days').catch(() => []);
      const cur = Number(dev.caps.meter_gas);
      const s = [...raw, ...(Number.isFinite(cur) ? [{ t: now, v: cur }] : [])].sort((a, b) => a.t - b.t).filter((x, i, l) => i === 0 || x.v >= l[i - 1].v - 0.001);
      const hourSum = Array(24).fill(0); const hourCnt = Array(24).fill(0);
      const today = localDate(now);
      for (let i = 7; i >= 0; i--) {
        const d = localDate(localMs(today, 12) - i * 86400000);
        let tot = 0; let night = 0; let morning = 0; let n = 0;
        for (let h = 0; h < 24; h++) {
          const st = localMs(d, h); const en = st + 3600000;
          if (en > now) break;
          const u = usage(s, st, en);
          if (u == null || u > 10) continue;
          tot += u; n++;
          if (h < 5) night += u; else if (h < 9) morning += u;
          if (i > 0) { hourSum[h] += u; hourCnt[h]++; }
        }
        if (n >= 6) days.push({ date: d, total: Math.round(tot * 10) / 10, nightPct: tot > 0.3 ? Math.round((night / tot) * 100) : null, morningPct: tot > 0.3 ? Math.round((morning / tot) * 100) : null, hours: n });
      }
      if (hourCnt.some((c) => c > 0)) profile = hourSum.map((v, h) => (hourCnt[h] ? Math.round((v / hourCnt[h]) * 100) / 100 : null));
    }
    heatCache = { at: now, days, profile };
  }
  const months = Object.entries(settings.heatingHistory || {}).sort(([a], [b]) => a.localeCompare(b)).map(([ym, v]) => ({ ym, total: v.t, nightPct: v.t > 5 ? Math.round((v.n / v.t) * 100) : null, morningPct: v.t > 5 ? Math.round((v.m / v.t) * 100) : null }));
  // lopende maand: uit de dagen van Homey (alleen de dagen die we hebben)
  const ym = localDate(now).slice(0, 7);
  const cm = heatCache.days.filter((d) => d.date.startsWith(ym));
  if (cm.length && !months.find((m) => m.ym === ym)) {
    const tot = cm.reduce((a, d) => a + d.total, 0);
    const night = cm.reduce((a, d) => a + (d.nightPct || 0) * d.total / 100, 0);
    months.push({ ym, total: Math.round(tot * 10) / 10, nightPct: tot > 1 ? Math.round((night / tot) * 100) : null, partial: true, fromDays: cm.length });
  }
  const recent = heatCache.days.filter((d) => d.date !== localDate(now) && d.nightPct != null).slice(-3);
  const avgNight = recent.length ? Math.round(recent.reduce((a, d) => a + d.nightPct, 0) / recent.length) : null;
  res.json({ months, days: heatCache.days, profile: heatCache.profile, status: avgNight == null ? null : { nightPct: avgNight, mode: avgNight <= 5 ? 'schema' : avgNight <= 15 ? 'gemengd' : 'constant' } });
}));

// ---------- Datalogger ----------
app.get('/api/log/status', (req, res) => res.json(datalog.status()));
app.get('/api/log/files', (req, res) => {
  const fsm = require('fs');
  const dir = path.join(DATA_DIR, 'log');
  let files = [];
  try { files = fsm.readdirSync(dir).map((f) => ({ name: f, bytes: fsm.statSync(path.join(dir, f)).size })).sort((a, b) => a.name.localeCompare(b.name)); } catch { /* leeg */ }
  res.json(files);
});
app.get('/api/log/download/:name', (req, res) => {
  const f = datalog.file(req.params.name);
  if (!f) return res.status(404).json({ error: 'Niet gevonden' });
  res.download(f);
});

// ---------- Zonneplan ----------
app.get('/api/zonneplan', wrap(async (req, res) => {
  zonneplan.contract = { ebPower: settings.ebPower, ebGas: settings.ebGas };
  if (zonneplan.connected && zonneplan.needsPriceRefresh()) await zonneplan.refreshPrices().catch(() => {});
  res.json({ status: zonneplan.status(), prices: zonneplan.priceView() });
}));
app.post('/api/zonneplan/code', wrap(async (req, res) => res.json(await zonneplan.requestCode(req.body && req.body.email))));
app.post('/api/zonneplan/verify', wrap(async (req, res) => { const st = await zonneplan.verifyCode(req.body && req.body.code); costCache = null; res.json(st); }));
app.post('/api/zonneplan/logout', wrap(async (req, res) => { await zonneplan.logout(); costCache = null; res.json({ ok: true }); }));
// Ruwe controle van één prijsgrafiek (alleen prijzen, geen inloggegevens)
app.get('/api/zonneplan/probe', wrap(async (req, res) => {
  const chart = String(req.query.chart || 'gas-daily').replace(/[^a-z-]/g, '');
  const out = {};
  const conns = { gas: zonneplan.state.gasConnection, electricity: zonneplan.state.electricityConnection, algemeen: null };
  for (const [name, conn] of Object.entries(conns)) {
    try {
      const r = await zonneplan.request(conn ? `api/connections/${conn}/consumer-prices/charts/${chart}` : `api/consumer-prices/charts/${chart}`);
      const parsed = Zonneplan.parsePrices(r);
      out[name] = { points: parsed.length, first: parsed[0] || null, last: parsed[parsed.length - 1] || null, shape: JSON.stringify(r).slice(0, 600) };
    } catch (err) { out[name] = { error: err.message }; }
  }
  res.json(out);
}));
app.get('/api/zonneplan/debug', wrap(async (req, res) => {
  const c = zonneplan.costs.data;
  res.json({ status: zonneplan.status(), prices: { power: (zonneplan.prices.power || []).length, quarter: (zonneplan.prices.quarter || []).length, gas: (zonneplan.prices.gas || []).length, until: zonneplan.priceView().pricesUntil }, costs: c ? { power: c.power, gas: c.gas, powerLastDay: c.powerDays && c.powerDays.lastDay, gasLastDay: c.gasDays && c.gasDays.lastDay, powerMeta: c.powerDays && c.powerDays.metaKeys } : null, costError: zonneplan.costs.error });
}));

// ---------- Muziek (Sonos via Homey) ----------
app.get('/api/music/sources', wrap(async (req, res) => {
  const speakerId = String(req.query.speaker || '');
  if (!speakerId) return res.status(400).json({ error: 'speaker ontbreekt' });
  res.json(await homey.musicSources(speakerId));
}));

app.post('/api/music/play', wrap(async (req, res) => {
  const { speakerId, kind, itemId } = req.body || {};
  if (typeof speakerId !== 'string' || itemId == null) return res.status(400).json({ error: 'speakerId en itemId zijn nodig' });
  await homey.playSource(speakerId, kind, String(itemId));
  res.json({ ok: true });
}));

app.post('/api/music/group', wrap(async (req, res) => {
  const { leaderId, memberIds } = req.body || {};
  if (typeof leaderId !== 'string') return res.status(400).json({ error: 'leaderId ontbreekt' });
  if (memberIds != null && !Array.isArray(memberIds)) return res.status(400).json({ error: 'memberIds moet een lijst zijn' });
  res.json(await homey.groupSpeakers(leaderId, memberIds || null));
}));

app.post('/api/music/ungroup', wrap(async (req, res) => {
  const { ids } = req.body || {};
  if (ids != null && !Array.isArray(ids)) return res.status(400).json({ error: 'ids moet een lijst zijn' });
  res.json(await homey.ungroupSpeakers(ids || null));
}));

// Albumhoes: eerst rechtstreeks van de Sonos, anders via Homey.
app.get('/api/art/:id', wrap(async (req, res) => {
  let art;
  try { art = await sonos.albumArt(req.params.id); } catch (e) { art = await homey.albumArt(req.params.id); }
  res.set('Content-Type', art.type).set('Cache-Control', 'private, max-age=86400').send(art.body);
}));

// Eén speaker toevoegen aan of halen uit een groep: liefst rechtstreeks via Sonos, anders via Homey.
app.post('/api/music/join', wrap(async (req, res) => {
  const { memberId, targetId } = req.body || {};
  if (typeof memberId !== 'string' || typeof targetId !== 'string') return res.status(400).json({ error: 'memberId en targetId zijn nodig' });
  try { await sonos.joinGroup(memberId, targetId); } catch (err) {
    if (sonos.status === 'online' && err.status !== 503 && err.status !== 404) throw err;
    const r = await homey.groupSpeakers(targetId, [memberId]);
    if (r.failed) throw Object.assign(new Error('De speaker reageerde niet'), { status: 502 });
  }
  res.json({ ok: true });
}));

app.post('/api/music/leave', wrap(async (req, res) => {
  const { id } = req.body || {};
  if (typeof id !== 'string') return res.status(400).json({ error: 'id ontbreekt' });
  try { await sonos.leaveGroup(id); } catch (err) {
    if (sonos.status === 'online' && err.status !== 503 && err.status !== 404) throw err;
    const r = await homey.ungroupSpeakers([id]);
    if (r.failed) throw Object.assign(new Error('De speaker reageerde niet'), { status: 502 });
  }
  res.json({ ok: true });
}));

app.post('/api/music/spotify', wrap(async (req, res) => {
  const { speakerId, uri } = req.body || {};
  if (typeof speakerId !== 'string' || typeof uri !== 'string') return res.status(400).json({ error: 'speakerId en uri zijn nodig' });
  await sonos.playSpotify(speakerId, uri);
  res.json({ ok: true });
}));

app.get('/api/sonos/favorites', wrap(async (req, res) => res.json({ favorites: await sonos.favorites() })));
app.get('/api/sonos/debug', (req, res) => res.json(sonos.debug ? sonos.debug() : { status: sonos.status }));

// ---------- Spotify ----------
const spotifyChanged = () => broadcast({ type: 'spotify', spotify: spotify.status() });
app.get('/api/spotify/status', (req, res) => res.json(spotify.status()));
app.post('/api/spotify/auth', wrap(async (req, res) => res.json({ url: spotify.startAuth() })));
app.post('/api/spotify/callback', wrap(async (req, res) => {
  const st = await spotify.finishAuth((req.body || {}).url);
  spotifyChanged();
  res.json(st);
}));
// Voor als de terugverwijzing ooit rechtstreeks bij het dashboard uitkomt (bijvoorbeeld via https).
app.get('/callback', wrap(async (req, res) => {
  await spotify.finishAuth(`http://local${req.originalUrl}`);
  spotifyChanged();
  res.redirect('/#muziek');
}));
app.post('/api/spotify/disconnect', wrap(async (req, res) => {
  spotify.disconnect();
  spotifyChanged();
  res.json(spotify.status());
}));
app.get('/api/spotify/search', wrap(async (req, res) => res.json(await spotify.search(req.query.q))));
app.get('/api/spotify/search/:type', wrap(async (req, res) => res.json(await spotify.searchType(req.query.q, req.params.type, req.query.offset))));
app.get('/api/spotify/playlists', wrap(async (req, res) => res.json(await spotify.myPlaylists())));
app.get('/api/spotify/detail/:kind/:id', wrap(async (req, res) => res.json(await spotify.detail(req.params.kind, req.params.id))));

// ---------- Gezin ----------
const pinOf = (req) => req.get('x-pin-token') || '';

// Social Schools: berichten van school (zie server/socialschools.js)
app.get('/api/school', (req, res) => res.json(school.status()));
app.post('/api/school/login', wrap(async (req, res) => {
  family.requirePin(pinOf(req));
  try { res.json(await school.login(req.body && req.body.username, req.body && req.body.password)); } catch (e) { e.status = e.status || 400; throw e; }
  broadcast({ type: 'school' });
}));
app.post('/api/school/logout', wrap(async (req, res) => { family.requirePin(pinOf(req)); school.logout(); res.json({ ok: true }); broadcast({ type: 'school' }); }));
app.post('/api/school/refresh', wrap(async (req, res) => { await school.refresh(); res.json(school.status()); }));
app.post('/api/school/seen', wrap(async (req, res) => { school.markSeen(req.body && req.body.id, req.body && req.body.all); res.json({ ok: true }); }));
const famState = (date) => ({ ...family.snapshot(date, { keyUploaded: calendars.keyUploaded() }), pending: family.pending(), serviceEmail: calendars.serviceEmail() });
app.get('/api/family', (req, res) => res.json(famState(req.query.date)));
app.post('/api/pin/verify', wrap(async (req, res) => res.json({ token: family.verifyPin((req.body || {}).pin) })));

app.post('/api/family/tasks/:id/toggle', wrap(async (req, res) => res.json({ result: family.toggleTask(req.params.id, (req.body || {}).date || familyToday()) })));
app.post('/api/family/tasks/:id/approve', wrap(async (req, res) => {
  family.requirePin(pinOf(req));
  const { date, ok = true } = req.body || {};
  family.approveTask(req.params.id, date, ok !== false);
  res.json({ ok: true });
}));
app.post('/api/family/routines/:id/step', wrap(async (req, res) => {
  const { stepId, date } = req.body || {};
  res.json(family.toggleStep(req.params.id, String(stepId || ''), date || familyToday()));
}));

// Nieuw item (beschermd met de pincode)
app.post('/api/family/items', wrap(async (req, res) => {
  family.requirePin(pinOf(req));
  const b = req.body || {};
  const who = Array.isArray(b.who) ? b.who : [b.who];
  if (!who.length || !who[0]) return res.status(400).json({ error: 'Kies voor wie het is' });
  const made = [];
  if (b.type === 'afspraak') {
    // Voor meerdere personen tegelijk: één keer in de gezamenlijke agenda in plaats van dubbel
    const target = who.length > 1 && family.data.calendars.samen ? ['samen'] : who;
    for (const w of target) made.push(await calendars.createEvent({ ...b, who: w }));
  } else if (b.type === 'taak') {
    for (const w of who) made.push(family.createTask({ ...b, who: w }));
  } else if (b.type === 'routine') {
    for (const w of who) made.push(family.createRoutine({ ...b, who: w }));
  } else if (b.type === 'spaardoel') {
    for (const w of who) made.push(family.createGoal({ ...b, who: w }));
  } else if (b.type === 'lijst') {
    made.push(family.createList(b.title));
  } else return res.status(400).json({ error: 'Onbekend soort' });
  res.json({ ok: true, made });
}));
app.put('/api/family/items/:kind/:id', wrap(async (req, res) => {
  family.requirePin(pinOf(req));
  res.json({ ok: true, item: family.updateItem(req.params.kind, req.params.id, req.body || {}) });
}));
app.delete('/api/family/:kind/:id', wrap(async (req, res) => {
  family.requirePin(pinOf(req));
  family.remove(req.params.kind, req.params.id);
  res.json({ ok: true });
}));
app.post('/api/family/goals/:id/redeem', wrap(async (req, res) => { family.requirePin(pinOf(req)); family.redeemGoal(req.params.id); res.json({ ok: true }); }));

app.put('/api/family/menu', wrap(async (req, res) => { const { date, dish, cook } = req.body || {}; family.setMenu(date, dish, cook); res.json({ ok: true }); }));
app.post('/api/family/lists/:id/items', wrap(async (req, res) => { family.addItems(req.params.id, (req.body || {}).text); res.json({ ok: true }); }));
app.post('/api/family/lists/:id/items/:item/toggle', wrap(async (req, res) => { family.toggleItem(req.params.id, req.params.item); res.json({ ok: true }); }));
app.post('/api/family/lists/:id/clear', wrap(async (req, res) => { family.clearDone(req.params.id); res.json({ ok: true }); }));
app.post('/api/family/notes', wrap(async (req, res) => { const { who, text } = req.body || {}; family.addNote(who, text); res.json({ ok: true }); }));
app.delete('/api/family/notes/:id', wrap(async (req, res) => { family.remove('note', req.params.id); res.json({ ok: true }); }));

app.put('/api/family/settings', wrap(async (req, res) => {
  family.requirePin(pinOf(req));
  family.updateSettings(req.body || {});
  calendars.cache && calendars.cache.clear && calendars.cache.clear();
  res.json({ ok: true });
}));
app.post('/api/family/google-key', express.json({ limit: '32kb' }), wrap(async (req, res) => {
  family.requirePin(pinOf(req));
  const email = calendars.saveKey((req.body || {}).json);
  broadcast({ type: 'family' });
  res.json({ ok: true, email });
}));
app.get('/api/family/calendars/check', wrap(async (req, res) => { family.requirePin(pinOf(req)); res.json(await calendars.check()); }));

// Agenda: afspraken ophalen, toevoegen en verwijderen
app.get('/api/agenda/extra', wrap(async (req, res) => res.json(calendars.extraInfo ? await calendars.extraInfo() : [])));
app.get('/api/agenda', wrap(async (req, res) => {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : familyToday();
  let to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : addDays(from, 6);
  if (to < from) to = from;
  if (to > addDays(from, 62)) to = addDays(from, 62);
  res.json(await calendars.events(from, to));
}));
app.delete('/api/agenda/:who/:id', wrap(async (req, res) => {
  family.requirePin(pinOf(req));
  await calendars.deleteEvent(req.params.who, req.params.id);
  broadcast({ type: 'agenda' });
  res.json({ ok: true });
}));

app.get('/api/settings', (req, res) => res.json(settings));
app.put('/api/settings', (req, res) => {
  try { return saveSettings(req, res); } catch (err) { return res.status(400).json({ error: err.message }); }
});
function saveSettings(req, res) {
  const next = { ...settings };
  if (req.body && ['light', 'dark', 'auto'].includes(req.body.theme)) next.theme = req.body.theme;
  if (req.body && req.body.layout && typeof req.body.layout === 'object') next.layout = req.body.layout;
  // Prijzen en contractgegevens. Vaste kosten mogen negatief zijn (vermindering energiebelasting).
  const NUM = { gasPrice: [0, 10], powerPrice: [0, 5], powerReturn: [0, 5], gasFixed: [-500, 500], powerFixed: [-500, 500], ebPower: [0, 1], ebGas: [0, 3], returnFee: [0, 1], sunBonusPct: [0, 100] };
  for (const [k, [lo, hi]] of Object.entries(NUM)) {
    if (req.body && k in req.body) {
      const v = req.body[k] === '' || req.body[k] === null ? null : Number(String(req.body[k]).replace(',', '.'));
      if (v !== null && (!Number.isFinite(v) || v < lo || v > hi)) return res.status(400).json({ error: 'Vul een geldig bedrag in' });
      next[k] = v;
    }
  }
  // Plek van apparaten op de plattegrond: { deviceId: { floor, x, z } } in meters; null = terug naar automatisch
  if (req.body && req.body.housePlaces && typeof req.body.housePlaces === 'object') {
    const hp = { ...(next.housePlaces || {}) };
    for (const [id, v] of Object.entries(req.body.housePlaces)) {
      if (!/^[\w-]{1,64}$/.test(id)) continue;
      if (v === null) { delete hp[id]; continue; }
      const x = Number(v.x); const z = Number(v.z);
      if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > 50 || Math.abs(z) > 50 || !/^[\w-]{1,32}$/.test(String(v.floor))) continue;
      hp[id] = { floor: String(v.floor), x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100 };
    }
    next.housePlaces = hp;
  }
  // Woning (voor de referentie) en verbruik van eerdere jaren per maand
  if (req.body && req.body.house && typeof req.body.house === 'object') {
    const types = ['flat', 'tussenwoning', 'hoekwoning', '2-onder-1-kap', 'vrijstaand'];
    const h = req.body.house;
    next.house = { type: types.includes(h.type) ? h.type : 'vrijstaand', persons: Math.min(8, Math.max(1, Math.round(Number(h.persons) || 3))) };
  }
  // Stookgedrag per maand (totaal, nacht 00-05, ochtend 05-09), bijvoorbeeld uit een HomeWizard-export
  if (req.body && req.body.heatingHistory && typeof req.body.heatingHistory === 'object') {
    const hh = { ...(next.heatingHistory || {}) };
    for (const [ym, v] of Object.entries(req.body.heatingHistory)) {
      if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(ym)) continue;
      if (v === null) { delete hh[ym]; continue; }
      const num = (x) => { const n = Number(x); if (!Number.isFinite(n) || n < 0 || n > 5000) throw new Error('Ongeldige waarde'); return Math.round(n * 10) / 10; };
      hh[ym] = { t: num(v.t), n: num(v.n), m: num(v.m) };
    }
    next.heatingHistory = hh;
  }
  if (req.body && req.body.history && typeof req.body.history === 'object') {
    const hist = { ...(next.history || {}) };
    for (const kind of ['gas', 'powerIn', 'powerOut', 'powerEv']) {
      const years = req.body.history[kind];
      if (!years || typeof years !== 'object') continue;
      hist[kind] = { ...(hist[kind] || {}) };
      for (const [y, months] of Object.entries(years)) {
        if (!/^20\d\d$/.test(y)) continue;
        if (months === null) { delete hist[kind][y]; continue; }
        if (!Array.isArray(months) || months.length !== 12) return res.status(400).json({ error: 'Twaalf maanden verwacht' });
        hist[kind][y] = months.map((m) => {
          if (m === '' || m === null || m === undefined) return null;
          const v = Number(String(m).replace(',', '.'));
          if (!Number.isFinite(v) || v < 0 || v > 100000) throw new Error('Ongeldige waarde');
          return Math.round(v * 100) / 100;
        });
      }
    }
    next.history = hist;
  }
  if (req.body && typeof req.body.historyUntil === 'string' && !Number.isNaN(Date.parse(req.body.historyUntil))) next.historyUntil = req.body.historyUntil;
  settings = next;
  writeSettings(settings);
  broadcast({ type: 'settings', settings });
  return res.json(settings);
}

// three.js voor de 3D-woning (lokaal meegeleverd, geen internet nodig)
app.use('/vendor/three', express.static(path.join(__dirname, '..', 'node_modules', 'three', 'build'), { maxAge: '7d' }));
app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'], maxAge: 0 }));

// ---------- WebSocket ----------
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(data);
  }
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.send(JSON.stringify({ type: 'state', state: fullState() }));
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

homey.on('capability', (c) => broadcast({ type: 'cap', ...c }));
homey.on('device', (d) => broadcast({ type: 'device', device: d }));
homey.on('reload', () => broadcast({ type: 'state', state: fullState() }));
homey.on('status', (status) => broadcast({ type: 'status', status, error: homey.lastError }));
sonos.on('change', (snap) => broadcast({ type: 'sonos', sonos: snap }));
family.on('change', () => broadcast({ type: 'family' }));

server.listen(PORT, () => {
  console.log(`Thuis Dashboard ${VERSION.version} (build ${VERSION.build || '-'}, ${VERSION.shortSha || 'lokaal'}) draait op poort ${PORT}`);
  homey.start();
  // Sonos pas zoeken als Homey de speakers kent (voor het koppelen van namen).
  setTimeout(() => sonos.start(), MOCK ? 500 : 4000);
});

// Netjes en snel stoppen: open browserverbindingen (WebSocket, keep-alive) zelf sluiten,
// anders blijft "stoppen" in Container Manager hangen. Na 3 seconden hoe dan ook stoppen.
let stopping = false;
function shutdown(sig) {
  if (stopping) return;
  stopping = true;
  console.log(`[server] ${sig} ontvangen, stoppen...`);
  setTimeout(() => process.exit(0), 3000).unref();
  try { for (const c of wss.clients) c.terminate(); wss.close(); } catch { /* al dicht */ }
  try { if (server.closeAllConnections) server.closeAllConnections(); } catch { /* oudere Node */ }
  server.close(() => process.exit(0));
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
