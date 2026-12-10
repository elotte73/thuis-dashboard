// Agenda's: Google Agenda via een serviceaccount (lezen en schrijven) en de afvalkalender via iCal (lezen).
// De sleutel van het serviceaccount staat alleen in de datamap op de NAS (google-key.json).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { httpError } = require('./homey');

const TZ = process.env.TZ || 'Europe/Amsterdam';
const SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const API = 'https://www.googleapis.com/calendar/v3';
const b64url = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

class Calendars {
  constructor({ dataDir, family, log = console }) {
    this.keyFile = path.join(dataDir, 'google-key.json');
    this.family = family;
    this.log = log;
    this.key = this.loadKey();
    this.token = null;
    this.cache = new Map(); // sleutel -> { at, data }
    this.afval = { at: 0, events: [], error: null };
  }

  loadKey() {
    try {
      const k = JSON.parse(fs.readFileSync(this.keyFile, 'utf8'));
      return k.client_email && k.private_key ? k : null;
    } catch (e) { return null; }
  }

  keyUploaded() { return !!this.key; }
  serviceEmail() { return this.key ? this.key.client_email : null; }

  saveKey(json) {
    let k;
    try { k = typeof json === 'string' ? JSON.parse(json) : json; } catch (e) { throw httpError(400, 'Dit is geen geldig JSON-bestand'); }
    if (!k || k.type !== 'service_account' || !k.client_email || !k.private_key) throw httpError(400, 'Dit is geen sleutel van een serviceaccount');
    try { crypto.createPrivateKey(k.private_key); } catch (e) { throw httpError(400, 'De sleutel in dit bestand is ongeldig'); }
    const slim = { type: k.type, client_email: k.client_email, private_key: k.private_key, token_uri: k.token_uri || 'https://oauth2.googleapis.com/token' };
    const tmp = `${this.keyFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(slim), { mode: 0o600 });
    fs.renameSync(tmp, this.keyFile);
    this.key = slim;
    this.token = null;
    this.cache.clear();
    return slim.client_email;
  }

  async accessToken() {
    if (!this.key) throw httpError(400, 'Upload eerst de sleutel van het serviceaccount (Instellingen → Agenda\'s)');
    if (this.token && Date.now() < this.token.exp) return this.token.value;
    const now = Math.floor(Date.now() / 1000);
    const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claim = b64url(JSON.stringify({ iss: this.key.client_email, scope: SCOPE, aud: this.key.token_uri, iat: now, exp: now + 3600 }));
    const sig = b64url(crypto.createSign('RSA-SHA256').update(`${head}.${claim}`).sign(this.key.private_key));
    let res;
    try {
      res = await fetch(this.key.token_uri, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }),
        signal: AbortSignal.timeout(15000),
      });
    } catch (e) { throw httpError(502, `Google is niet bereikbaar (${e.message})`); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw httpError(502, `Google weigert de sleutel: ${data.error_description || data.error || res.status}`);
    this.token = { value: data.access_token, exp: Date.now() + (data.expires_in - 120) * 1000 };
    return this.token.value;
  }

  async google(method, pathname, body) {
    const token = await this.accessToken();
    let res;
    try {
      res = await fetch(API + pathname, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15000),
      });
    } catch (e) { throw httpError(502, `Google Agenda is niet bereikbaar (${e.message})`); }
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data.error && data.error.message;
      if (res.status === 404) throw httpError(404, 'Agenda niet gevonden. Klopt de agenda-ID en is hij gedeeld met het serviceaccount?');
      if (res.status === 403) throw httpError(403, `Geen toegang tot deze agenda. Deel hem met het serviceaccount met "Wijzigingen aanbrengen in afspraken". (${msg || ''})`);
      throw httpError(502, `Google Agenda: ${msg || res.status}`);
    }
    return data;
  }

  // Afspraken van alle gekoppelde agenda's tussen twee datums (JJJJ-MM-DD, tot en met)
  async events(from, to) {
    const cals = this.family.data.calendars;
    const timeMin = new Date(`${from}T00:00:00Z`); timeMin.setUTCHours(-14);
    const timeMax = new Date(`${to}T23:59:59Z`); timeMax.setUTCHours(timeMax.getUTCHours() + 14);
    const out = [];
    const errors = [];
    await Promise.all(Object.entries(cals).filter(([, id]) => id).map(async ([who, id]) => {
      const key = `${id}|${from}|${to}`;
      const hit = this.cache.get(key);
      if (hit && Date.now() - hit.at < 5 * 60000) { out.push(...hit.data); return; }
      try {
        const q = new URLSearchParams({ timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250', timeZone: TZ });
        const r = await this.google('GET', `/calendars/${encodeURIComponent(id)}/events?${q}`);
        const list = (r.items || []).filter((e) => e.status !== 'cancelled').map((e) => ({
          id: e.id, cal: who, who, title: e.summary || '(zonder titel)', location: e.location || '',
          allDay: !!(e.start && e.start.date),
          start: (e.start && (e.start.dateTime || e.start.date)) || null,
          end: (e.end && (e.end.dateTime || e.end.date)) || null,
          editable: true,
        }));
        this.cache.set(key, { at: Date.now(), data: list });
        out.push(...list);
      } catch (err) {
        errors.push(`${who}: ${err.message}`);
      }
    }));
    const afval = await this.afvalEvents(from, to);
    out.push(...afval);
    const extra = await this.extraEvents(from, to, errors);
    out.push(...extra);
    // Afspraken die in meerdere gedeelde agenda's staan maar één keer tonen
    const seen = new Set();
    const uniq = out.filter((e) => { const k = `${e.title}|${e.start}`; if (seen.has(k)) return false; seen.add(k); return true; });
    const key = (e) => (e.allDay ? `${e.start}T00:00:00.000Z` : new Date(e.start).toISOString());
    uniq.sort((a, b) => key(a).localeCompare(key(b)));
    if (this.afval.error) errors.push(`afvalkalender: ${this.afval.error}`);
    return { events: uniq, errors };
  }

  async createEvent(b) {
    const who = b.who;
    const calId = this.family.data.calendars[who];
    if (!calId) throw httpError(400, `Er is nog geen Google-agenda gekoppeld voor ${who}`);
    const title = String(b.title || '').trim().slice(0, 200);
    if (!title) throw httpError(400, 'Geef de afspraak een titel');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || '')) throw httpError(400, 'Ongeldige datum');
    const ev = { summary: title };
    if (b.location) ev.location = String(b.location).slice(0, 200);
    if (b.allDay || !b.from) {
      const next = new Date(`${b.date}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
      ev.start = { date: b.date };
      ev.end = { date: next.toISOString().slice(0, 10) };
    } else {
      if (!/^\d{2}:\d{2}$/.test(b.from) || (b.to && !/^\d{2}:\d{2}$/.test(b.to))) throw httpError(400, 'Gebruik tijden als 17:00');
      const to = b.to && b.to > b.from ? b.to : addHour(b.from);
      ev.start = { dateTime: `${b.date}T${b.from}:00`, timeZone: TZ };
      ev.end = { dateTime: `${b.date}T${to}:00`, timeZone: TZ };
    }
    const freq = { day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY' }[b.repeat];
    if (freq) {
      const count = Math.max(2, Math.min(100, Number(b.count) || 10));
      ev.recurrence = [`RRULE:FREQ=${freq};COUNT=${count}`];
    }
    const r = await this.google('POST', `/calendars/${encodeURIComponent(calId)}/events`, ev);
    this.cache.clear();
    return { id: r.id };
  }

  async deleteEvent(who, id) {
    const calId = this.family.data.calendars[who];
    if (!calId) throw httpError(400, 'Onbekende agenda');
    await this.google('DELETE', `/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(id)}`);
    this.cache.clear();
  }

  // Controle per agenda voor het instellingenscherm
  async check() {
    const out = {};
    for (const [who, id] of Object.entries(this.family.data.calendars)) {
      if (!id) { out[who] = { ok: false, message: 'Niet ingevuld' }; continue; }
      try {
        await this.google('GET', `/calendars/${encodeURIComponent(id)}/events?maxResults=1&timeMin=${new Date().toISOString()}`);
        out[who] = { ok: true, message: 'Gekoppeld' };
      } catch (err) { out[who] = { ok: false, message: err.message }; }
    }
    for (const x of await this.extraInfo()) {
      out[`extra:${x.id}`] = x.error ? { ok: false, message: x.error } : { ok: true, message: x.count ? `${x.count} afspraken (${x.first} t/m ${x.last})` : 'Geen afspraken gevonden' };
    }
    if (this.family.data.afvalUrl) {
      await this.loadAfval(true);
      out.afval = this.afval.error ? { ok: false, message: this.afval.error } : { ok: true, message: `${this.afval.events.length} ophaaldagen gevonden` };
    } else out.afval = { ok: false, message: 'Niet ingevuld' };
    return out;
  }

  // ---------- afvalkalender (iCal) ----------
  async loadAfval(force = false) {
    const url = this.family.data.afvalUrl;
    if (!url) { this.afval = { at: Date.now(), events: [], error: null, url }; return; }
    if (!force && this.afval.url === url && Date.now() - this.afval.at < 6 * 3600000) return;
    try {
      const isWijzer = /mijnafvalwijzer\.nl\//i.test(url);
      const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'Mozilla/5.0 (thuis-dashboard)' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.text();
      let events;
      if (/BEGIN:VCALENDAR/.test(body)) events = parseIcs(body);
      else if (isWijzer) {
        events = parseAfvalwijzer(body);
        if (!events.length) throw new Error('geen ophaaldagen gevonden op de Afvalwijzer-pagina');
      } else throw new Error('dit is geen agenda-bestand of Afvalwijzer-pagina');
      this.afval = { at: Date.now(), events, error: null, url };
    } catch (err) {
      this.afval = { at: Date.now(), events: this.afval.events || [], error: `ophalen mislukt (${err.message})`, url };
    }
  }

  // ---------- extra agenda's via iCal (bijvoorbeeld AZ-wedstrijden) ----------
  async loadIcs(url, force = false) {
    this.icsCache = this.icsCache || new Map();
    let hit = this.icsCache.get(url);
    if (!force && hit && Date.now() - hit.at < 60 * 60000) return hit;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'thuis-dashboard' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.text();
      if (!/BEGIN:VCALENDAR/.test(body)) throw new Error('dit is geen agenda-bestand');
      hit = { at: Date.now(), events: parseIcs(body), error: null };
    } catch (err) {
      hit = { at: Date.now(), events: (hit && hit.events) || [], error: err.message };
    }
    this.icsCache.set(url, hit);
    return hit;
  }

  async extraEvents(from, to, errors) {
    const list = this.family.data.extraCals || [];
    const out = [];
    await Promise.all(list.map(async (cal) => {
      const hit = await this.loadIcs(cal.url);
      if (hit.error) errors.push(`${cal.name}: ophalen mislukt (${hit.error})`);
      for (const e of hit.events) {
        if (!e.date || e.date < from || e.date > to) continue;
        out.push({ id: `x-${cal.id}-${e.uid || e.start}`, cal: `extra:${cal.id}`, who: cal.who, source: cal.name, title: e.title, allDay: e.allDay, start: e.start, end: e.end, location: e.location, editable: false });
      }
    }));
    return out;
  }

  // Overzicht per extra agenda (voor controle): aantal, eerste en laatste datum
  async extraInfo() {
    const out = [];
    for (const cal of this.family.data.extraCals || []) {
      const hit = await this.loadIcs(cal.url, true);
      const dates = hit.events.map((e) => e.date).filter(Boolean).sort();
      out.push({ id: cal.id, name: cal.name, who: cal.who, count: hit.events.length, first: dates[0] || null, last: dates[dates.length - 1] || null, error: hit.error });
    }
    return out;
  }

  async afvalEvents(from, to) {
    await this.loadAfval();
    return this.afval.events
      .filter((e) => e.date >= from && e.date <= to)
      .map((e) => ({ id: `afval-${e.date}-${e.title}`, cal: 'afval', who: 'afval', title: e.title, allDay: true, start: e.date, end: e.date, location: '', editable: false }));
  }
}

function addHour(hm) {
  const [h, m] = hm.split(':').map(Number);
  return `${String(Math.min(23, h + 1)).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// Tijd in Europe/Amsterdam (of andere lokale tijd zonder zone) omrekenen naar een ISO-tijd
function tzOffsetMs(ms, tz = TZ) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return asUtc - ms;
}
function localToIso(y, mo, d, h, mi, s) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  return new Date(guess - tzOffsetMs(guess)).toISOString();
}
function icsTime(name, params, value) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  const date = `${y}-${mo}-${d}`;
  if (h === undefined || /VALUE=DATE(?!-)/i.test(params)) return { date, allDay: true, iso: date };
  const iso = z ? new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s || 0))).toISOString() : localToIso(+y, +mo, +d, +h, +mi, +(s || 0));
  const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  return { date: localDate, allDay: false, iso };
}
const icsText = (v) => v.replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\n/gi, ' ').replace(/\\\\/g, '\\').trim();

// Mijn Afvalwijzer-pagina (mijnafvalwijzer.nl/nl/POSTCODE/HUISNUMMER/) uitlezen.
// De pagina noemt alleen "maandag 14 december"; het jaar kiezen we aan de hand van de weekdag.
const NL_MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const NL_DAYS = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
const AFVAL_NAMES = { gft: 'GFT', pmd: 'Plastic, blik en pakken', restafval: 'Restafval', papier: 'Papier', kerstbomen: 'Kerstbomen', textiel: 'Textiel', kca: 'Klein chemisch afval', grofvuil: 'Grofvuil' };
function parseAfvalwijzer(html, now = new Date()) {
  const re = /<a[^>]*class="[^"]*wasteInfoIcon[^"]*"[^>]*?(?:title="([^"]*)")?[^>]*>\s*<p[^>]*class="([^"\s]+)[^"]*"[^>]*>\s*<span[^>]*class="[^"]*span-line-break[^"]*"[^>]*>([^<]+)<\/span>/gi;
  const seen = new Set();
  const out = [];
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let m;
  while ((m = re.exec(html))) {
    const [, title, cls, when] = m;
    const w = /^\s*(\p{L}+)\s+(\d{1,2})\s+(\p{L}+)/u.exec(when.toLowerCase());
    if (!w) continue;
    const wd = NL_DAYS.indexOf(w[1]); const day = +w[2]; const mon = NL_MONTHS.indexOf(w[3]);
    if (mon < 0) continue;
    let best = null;
    for (const y of [now.getUTCFullYear() - 1, now.getUTCFullYear(), now.getUTCFullYear() + 1]) {
      const t = Date.UTC(y, mon, day);
      if (new Date(t).getUTCDate() !== day) continue;
      if (wd >= 0 && new Date(t).getUTCDay() !== wd) continue;
      if (!best || Math.abs(t - today) < Math.abs(best - today)) best = t;
    }
    if (best === null) continue;
    const date = new Date(best).toISOString().slice(0, 10);
    const name = AFVAL_NAMES[cls.toLowerCase()] || (title || cls).replace(/&amp;/g, '&').trim();
    const key = `${date}|${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ date, title: name, allDay: true, start: date, end: date, location: '', uid: key });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// Eenvoudige iCal-lezer: losse afspraken met datum of tijd, titel en locatie
function parseIcs(body) {
  const lines = body.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') cur = {};
    else if (line === 'END:VEVENT') {
      if (cur && cur.start && cur.title && cur.status !== 'CANCELLED') {
        out.push({ date: cur.start.date, title: cur.title, allDay: cur.start.allDay, start: cur.start.iso, end: cur.end ? cur.end.iso : cur.start.iso, location: cur.location || '', uid: cur.uid || '' });
      }
      cur = null;
    } else if (cur) {
      const idx = line.indexOf(':');
      if (idx < 0) continue;
      const head = line.slice(0, idx);
      const name = head.split(';')[0].toUpperCase();
      const params = head.slice(name.length);
      const value = line.slice(idx + 1);
      if (name === 'SUMMARY') cur.title = icsText(value);
      else if (name === 'LOCATION') cur.location = icsText(value);
      else if (name === 'UID') cur.uid = value.trim();
      else if (name === 'STATUS') cur.status = value.trim().toUpperCase();
      else if (name === 'DTSTART') cur.start = icsTime(name, params, value);
      else if (name === 'DTEND') cur.end = icsTime(name, params, value);
    }
  }
  return out;
}

module.exports = { Calendars, parseIcs, parseAfvalwijzer, localToIso };
