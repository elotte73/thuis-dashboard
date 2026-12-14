// Datalogger: legt alles vast wat nodig is om later te analyseren waar energie (en geld) heen gaat.
// Bestanden in DATA_DIR/log:
//   YYYY-MM-DD.jsonl        elke minuut alle meters, vermogens en temperaturen (na de dag gezipt: .jsonl.gz)
//   prices-YYYY-MM-DD.jsonl elk kwartier de Zonneplan-prijs en de buitentemperatuur
//   zonneplan-YYYY-MM-DD.json  elke nacht de prijzen per uur en de afgerekende kosten van Zonneplan
//   devices.json            welke apparaat-id bij welke naam, klasse en ruimte hoort
//   backfill-*.json.gz      eenmalig: de geschiedenis die Homey al had

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const KEEP = /^(numeric_time_elapsed$|numeric_time_remaining$|meter_energy_consumption$|meter_water_consumption$|measure_power|meter_power|meter_gas|measure_gas|meter_water|measure_water|measure_temperature|target_temperature|measure_humidity|measure_battery|measure_current|measure_voltage|measure_luminance|anker_|onoff$|evcharger|measure_co2)/;
const SKIP = /(rssi|wifi|fail_count|voltage_sag|voltage_swell|_pct$|frequency)/;

const localDate = (ms = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

class DataLog {
  constructor({ dataDir, homey, zonneplan, log = console }) {
    this.dir = path.join(dataDir, 'log');
    this.homey = homey;
    this.zonneplan = zonneplan;
    this.log = log;
    this.rows = 0;
    this.lastRow = null;
    this.errors = 0;
    this.startedAt = Date.now();
    try { fs.mkdirSync(this.dir, { recursive: true }); } catch { /* bestaat al */ }
  }

  start() {
    const minute = () => this.sample().catch((e) => { this.errors++; this.log.warn && this.log.warn('[log] meting:', e.message); });
    // op de hele minuut
    setTimeout(() => { minute(); setInterval(minute, 60000); }, 60000 - (Date.now() % 60000) + 2000);
    setInterval(() => this.quarter().catch(() => {}), 60000); // controleert zelf of er een kwartier om is
    setInterval(() => this.nightly().catch(() => {}), 10 * 60000);
    setTimeout(() => this.backfill().catch((e) => this.log.warn && this.log.warn('[log] backfill:', e.message)), 30000);
    setTimeout(() => this.nightly().catch(() => {}), 60000);
  }

  append(file, obj) {
    fs.appendFileSync(path.join(this.dir, file), `${JSON.stringify(obj)}\n`);
  }

  // Elke minuut: alle relevante numerieke waarden van alle apparaten
  async sample() {
    if (!this.homey || this.homey.status !== 'online') return;
    const now = Date.now();
    const d = {};
    for (const [id, dev] of Object.entries(this.homey.devices || {})) {
      const caps = {};
      for (const [cap, v] of Object.entries(dev.caps || {})) {
        // status en programma van huishoudapparaten (Miele e.d.) als korte tekst
        if (typeof v === 'string' && /^display_(status|program)$/.test(cap)) { caps[cap] = v.slice(0, 40); continue; }
        if (!KEEP.test(cap) || SKIP.test(cap)) continue;
        if (typeof v === 'number' && Number.isFinite(v)) caps[cap] = Math.round(v * 1000) / 1000;
        else if (typeof v === 'boolean') caps[cap] = v ? 1 : 0;
      }
      if (Object.keys(caps).length) d[id] = caps;
    }
    const row = { t: now, d };
    this.append(`${localDate(now)}.jsonl`, row);
    this.rows++;
    this.lastRow = now;
    this.writeDevices();
  }

  writeDevices() {
    const day = localDate();
    if (this.devicesDay === day) return;
    const zones = this.homey.zones || {};
    const out = {};
    for (const [id, dev] of Object.entries(this.homey.devices || {})) {
      out[id] = { name: dev.name, class: dev.class, zone: (zones[dev.zone] || {}).name || null };
    }
    fs.writeFileSync(path.join(this.dir, 'devices.json'), JSON.stringify(out, null, 1));
    this.devicesDay = day;
  }

  // Elk kwartier: prijs van Zonneplan en het weer
  async quarter() {
    const now = Date.now();
    const q = Math.floor(now / 900000);
    if (q === this.lastQuarter) return;
    this.lastQuarter = q;
    const row = { t: now };
    if (this.zonneplan && this.zonneplan.connected) {
      const pv = this.zonneplan.priceView(now);
      if (pv.now) row.power = { incl: pv.now.incl, excl: pv.now.excl, group: pv.now.group, quarter: pv.now.quarter, reliable: pv.reliable };
      if (pv.gas) row.gas = { incl: pv.gas.incl, excl: pv.gas.excl };
    }
    try {
      const w = this.homey.api && this.homey.api.weather && await this.homey.api.weather.getWeather();
      if (w) row.weather = { temp: w.temperature, humidity: w.humidity, pressure: w.pressure, state: w.state };
    } catch { /* geen weer beschikbaar */ }
    this.append(`prices-${localDate(now)}.jsonl`, row);
  }

  // Elke nacht (na 00:30): bestanden van gisteren inpakken en Zonneplan-gegevens bewaren
  async nightly() {
    const now = Date.now();
    const today = localDate(now);
    const hour = Number(new Intl.DateTimeFormat('nl-NL', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Amsterdam' }).format(new Date(now)));
    // oude dagbestanden zippen
    for (const f of fs.readdirSync(this.dir)) {
      const m = /^(prices-)?(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(f);
      if (m && m[2] < today) {
        const src = path.join(this.dir, f);
        fs.writeFileSync(`${src}.gz`, zlib.gzipSync(fs.readFileSync(src)));
        fs.unlinkSync(src);
      }
    }
    // Zonneplan: prijzen per uur en kosten, één keer per dag
    if (!this.zonneplan || !this.zonneplan.connected || hour < 1) return;
    const file = path.join(this.dir, `zonneplan-${today}.json`);
    if (fs.existsSync(file)) return;
    const prices = this.zonneplan.prices || {};
    const strip = (l) => (l || []).map((p) => ({ start: p.start, end: p.end, incl: p.incl, excl: p.excl, group: p.group || undefined }));
    let costs = null;
    try { costs = await this.zonneplan.refreshCosts(now); } catch (e) { costs = { error: e.message }; }
    fs.writeFileSync(file, JSON.stringify({ savedAt: now, hourly: strip(prices.power), quarter: strip(prices.quarter), gas: strip(prices.gas), costs }, null, 1));
  }

  // Eenmalig: de geschiedenis die Homey al heeft veiligstellen voordat die grover wordt
  async backfill() {
    const flag = path.join(this.dir, 'backfill-done.json');
    if (fs.existsSync(flag) || !this.homey || this.homey.status !== 'online' || !this.homey.meterSeries) return;
    const WANT = /^(measure_power|meter_power|meter_gas|meter_water|measure_temperature|target_temperature|measure_battery)/;
    const out = { savedAt: Date.now(), logs: {} };
    let n = 0;
    for (const [id, dev] of Object.entries(this.homey.devices || {})) {
      for (const cap of Object.keys(dev.caps || {})) {
        if (!WANT.test(cap) || SKIP.test(cap)) continue;
        for (const res of ['last31Days', 'lastYear']) {
          try {
            const s = await this.homey.meterSeries(id, cap, res);
            if (s.length) { out.logs[`${id}:${cap}:${res}`] = s.map((x) => [x.t, Math.round(x.v * 1000) / 1000]); n++; }
          } catch { /* geen logboek voor deze waarde */ }
          await new Promise((r) => setTimeout(r, 150)); // Homey niet overbelasten
        }
      }
    }
    this.writeDevices();
    fs.writeFileSync(path.join(this.dir, `backfill-${localDate()}.json.gz`), zlib.gzipSync(JSON.stringify(out)));
    fs.writeFileSync(flag, JSON.stringify({ at: Date.now(), logs: n }));
    this.log.log && this.log.log(`[log] backfill: ${n} logboeken bewaard`);
  }

  status() {
    let files = [];
    let bytes = 0;
    try {
      files = fs.readdirSync(this.dir).filter((f) => !f.endsWith('.tmp'));
      for (const f of files) bytes += fs.statSync(path.join(this.dir, f)).size;
    } catch { /* leeg */ }
    const days = [...new Set(files.map((f) => (/^(\d{4}-\d{2}-\d{2})\.jsonl/.exec(f) || [])[1]).filter(Boolean))].sort();
    let backfill = null;
    try { backfill = JSON.parse(fs.readFileSync(path.join(this.dir, 'backfill-done.json'), 'utf8')); } catch { /* nog niet */ }
    return { active: true, since: days[0] || localDate(this.startedAt), days: days.length, files: files.length, mb: Math.round((bytes / 1048576) * 10) / 10, rowsThisRun: this.rows, lastRow: this.lastRow, errors: this.errors, backfill };
  }

  file(name) {
    if (!/^[\w.-]+$/.test(name)) return null;
    const f = path.join(this.dir, name);
    return fs.existsSync(f) ? f : null;
  }
}

module.exports = { DataLog };
