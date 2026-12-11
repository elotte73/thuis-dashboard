// Zonneplan-koppeling via dezelfde app-API die de Zonneplan-app en Home Assistant gebruiken.
// Gebaseerd op de open source bibliotheek pyzonneplan (Home Assistant-integratie "zonneplan").
//
// Uitgangspunten, zodat we nooit op verkeerde data sturen:
// - Prijzen komen met een begin- en eindtijd (UTC). We kijken alleen of "nu" daarbinnen valt;
//   geen eigen uur-rekenwerk, dus geen tijdzonefouten.
// - Een prijs telt alleen als er een prijspunt is dat "nu" bevat. Anders: geen prijs (null),
//   en het dashboard valt terug op de handmatig ingevulde prijs.
// - Elke prijs krijgt een leeftijd mee. Te oud = "verouderd" en dus niet bruikbaar voor sturing.
// - Weinig verzoeken (ruim onder 200 per dag) en alles wordt lokaal bewaard.
// - Het verversingstoken wisselt bij elke vernieuwing; we slaan het direct op en vernieuwen
//   nooit twee keer tegelijk.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const API = process.env.ZONNEPLAN_API || 'https://app-api.zonneplan.nl/';
const APP_VERSION = '6.23.0'; // de API weigert verzoeken zonder deze app-versie
const MONEY = 1e-7; // bedragen in de API zijn in eenheden van 0,0000001 euro
const PRICE_MAX_AGE = 75 * 60000; // prijzen ouder dan dit gelden als verouderd
const COST_INTERVAL = 2 * 3600000;

const euro = (m) => (m && typeof m.amount === 'number' ? m.amount * MONEY : (typeof m === 'number' ? m * MONEY : null));
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

class ZonneplanError extends Error {
  constructor(message, status, kind) { super(message); this.status = status; this.kind = kind; }
}

class Zonneplan {
  constructor({ dataDir, log = console }) {
    this.file = path.join(dataDir, 'zonneplan.json');
    this.log = log;
    this.state = this.load();
    this.challenge = null; // { auth_session, verifier, email, at }
    this.refreshing = null;
    this.prices = { power: null, quarter: null, gas: null, fetchedAt: 0, error: null };
    this.costs = { data: null, fetchedAt: 0, error: null };
    this.calls = []; // tijdstempels van verzoeken (laatste 24 uur), voor controle
    this.lastError = null;
  }

  // ---------- opslag ----------
  load() {
    try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return {}; }
  }

  save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  get connected() { return Boolean(this.state.token && this.state.token.refresh_token); }

  status() {
    const now = Date.now();
    this.calls = this.calls.filter((t) => now - t < 86400000);
    const email = this.state.email || '';
    const masked = email.replace(/^(.).*(@.*)$/, (m, a, b) => `${a}…${b}`);
    return {
      connected: this.connected,
      email: this.connected ? masked : null,
      pending: Boolean(this.challenge && now - this.challenge.at < 15 * 60000),
      electricityConnection: Boolean(this.state.electricityConnection),
      gasConnection: Boolean(this.state.gasConnection),
      pricesFetchedAt: this.prices.fetchedAt || null,
      pricesStale: this.prices.fetchedAt ? now - this.prices.fetchedAt > PRICE_MAX_AGE : true,
      costsFetchedAt: this.costs.fetchedAt || null,
      callsLast24h: this.calls.length,
      error: this.lastError,
    };
  }

  // ---------- HTTP ----------
  async request(uri, { method = 'GET', body, params, auth = true, allow403 = false } = {}) {
    if (auth) await this.ensureToken();
    const url = new URL(uri, API);
    if (params) for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const headers = {
      'content-type': 'application/json;charset=utf-8',
      'user-agent': 'thuis-dashboard',
      'x-app-version': APP_VERSION,
      'x-app-environment': 'production',
    };
    if (auth && this.state.token) headers.authorization = `Bearer ${this.state.token.access_token}`;
    this.calls.push(Date.now());
    let res;
    try {
      res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
    } catch (err) {
      throw new ZonneplanError(`Zonneplan niet bereikbaar (${err.message})`, 0, 'connection');
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* geen JSON */ }
    if (res.ok || (allow403 && res.status === 403)) return json;
    if (res.status === 401) {
      if (auth) { this.lastError = 'Zonneplan heeft de login geweigerd. Log opnieuw in.'; }
      throw new ZonneplanError('Zonneplan weigert de login', 401, 'auth');
    }
    if (res.status === 429) throw new ZonneplanError('Te veel verzoeken naar Zonneplan; probeer het later', 429, 'rate');
    throw new ZonneplanError(`Zonneplan gaf fout ${res.status}${json && json.message ? `: ${json.message}` : ''}`, res.status, 'api');
  }

  async ensureToken() {
    const t = this.state.token;
    if (!t) throw new ZonneplanError('Niet ingelogd bij Zonneplan', 401, 'auth');
    if (Date.now() < t.expires_at - 5 * 60000) return;
    if (!this.refreshing) {
      this.refreshing = (async () => {
        try {
          const r = await this.request('oauth/token', { method: 'POST', auth: false, body: { grant_type: 'refresh_token', refresh_token: t.refresh_token } });
          this.storeToken(r);
        } catch (err) {
          if (err.kind === 'auth' || err.status === 400) {
            this.state.token = null; this.save();
            this.lastError = 'De Zonneplan-login is verlopen. Log opnieuw in.';
          }
          throw err;
        } finally {
          this.refreshing = null;
        }
      })();
    }
    await this.refreshing;
  }

  storeToken(r) {
    if (!r || !r.access_token || !r.refresh_token) throw new ZonneplanError('Onverwacht antwoord van Zonneplan bij inloggen', 0, 'api');
    this.state.token = { access_token: r.access_token, refresh_token: r.refresh_token, expires_at: Date.now() + Number(r.expires_in || 3600) * 1000 };
    this.save();
  }

  // ---------- inloggen ----------
  async requestCode(email) {
    email = String(email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ZonneplanError('Vul een geldig e-mailadres in', 400, 'input');
    const verifier = b64url(crypto.randomBytes(96)).slice(0, 128);
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const r = await this.request('oauth/authorize-challenge', {
      method: 'POST', auth: false, allow403: true,
      body: { response_type: 'code', email, code_challenge: challenge, code_challenge_method: 'S256', source_name: 'Thuis dashboard' },
    });
    if (!r || !r.otp_required || !r.auth_session) throw new ZonneplanError('Zonneplan stuurde geen code. Klopt het e-mailadres?', 400, 'api');
    this.challenge = { auth_session: r.auth_session, verifier, email, at: Date.now() };
    return { ok: true };
  }

  async verifyCode(code) {
    if (!this.challenge || Date.now() - this.challenge.at > 15 * 60000) throw new ZonneplanError('Vraag eerst een nieuwe code aan', 400, 'input');
    code = String(code || '').replace(/\s/g, '');
    if (!code) throw new ZonneplanError('Vul de code uit de e-mail in', 400, 'input');
    let r;
    try {
      r = await this.request('oauth/authorize-challenge', { method: 'POST', auth: false, body: { auth_session: this.challenge.auth_session, otp: code } });
    } catch (err) {
      if (err.kind === 'auth' || err.status === 400 || err.status === 422) throw new ZonneplanError('Die code klopt niet (of is verlopen)', 400, 'input');
      throw err;
    }
    if (!r || !r.authorization_code) throw new ZonneplanError('Die code klopt niet (of is verlopen)', 400, 'input');
    const tok = await this.request('oauth/token', { method: 'POST', auth: false, body: { grant_type: 'authorization_code', code: r.authorization_code, code_verifier: this.challenge.verifier } });
    this.state.email = this.challenge.email;
    this.challenge = null;
    this.storeToken(tok);
    this.lastError = null;
    await this.loadAccount();
    this.prices.fetchedAt = 0; this.costs.fetchedAt = 0;
    this.refreshPrices().catch(() => {});
    return this.status();
  }

  async logout() {
    if (this.state.token) {
      try { await this.request('auth/logout', { method: 'POST', body: {} }); } catch { /* lokaal toch uitloggen */ }
    }
    this.state = {}; this.save();
    this.prices = { power: null, quarter: null, gas: null, fetchedAt: 0, error: null };
    this.costs = { data: null, fetchedAt: 0, error: null };
    this.lastError = null;
  }

  // Zoek de aansluiting(en) met een stroom- en gascontract
  async loadAccount() {
    const acc = await this.request('user-accounts/me');
    const data = (acc && acc.data) || acc || {};
    const groups = data.address_groups || [];
    const conns = groups.flatMap((g) => g.connections || []);
    const active = (c) => !c.end_date || new Date(c.end_date) > new Date();
    const withType = (type) => conns.find((cn) => (cn.contracts || []).some((c) => c.type === type && active(c)));
    const el = withType('electricity');
    const gas = withType('gas');
    this.state.electricityConnection = el ? el.uuid : null;
    this.state.gasConnection = gas ? gas.uuid : null;
    this.state.accountCheckedAt = Date.now();
    this.save();
  }

  // ---------- prijzen ----------
  static parsePrices(resp) {
    const data = (resp && resp.data) || resp || {};
    const list = (((data.chart || {}).series || {}).prices) || [];
    // Dagprijzen (gas) kunnen als losse datum komen ("2026-12-11"): dan geldt de prijs die hele dag (Nederlandse tijd)
    const dateOnly = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
    const nlMidnight = (d) => { const t = Date.parse(`${d}T00:00:00Z`); const off = new Date(t).toLocaleString('en-US', { timeZone: 'Europe/Amsterdam', hour: 'numeric', hourCycle: 'h23' }); return t - Number(off) * 3600000; };
    return list.map((p) => {
      let start = dateOnly(p.start_date) ? nlMidnight(p.start_date) : Date.parse(p.start_date);
      let end = p.end_date ? (dateOnly(p.end_date) ? nlMidnight(p.end_date) : Date.parse(p.end_date)) : NaN;
      if (!Number.isFinite(end) || end <= start) end = start + 86400000;
      return { p, start, end };
    }).map(({ p, start, end }) => ({
      start,
      end,
      incl: euro(p.price_tax_included),
      excl: euro(p.price_tax_excluded),
      group: p.tariff_group ? String(p.tariff_group).toLowerCase() : null,
      green: p.sustainability_score ? p.sustainability_score.permille / 1000 : null,
    })).filter((p) => Number.isFinite(p.start) && Number.isFinite(p.end) && p.end > p.start && p.incl != null)
      .sort((a, b) => a.start - b.start);
  }

  async fetchChart(chart) {
    const conn = chart.startsWith('gas') ? this.state.gasConnection : this.state.electricityConnection;
    try {
      if (conn) {
        const list = Zonneplan.parsePrices(await this.request(`api/connections/${conn}/consumer-prices/charts/${chart}`));
        if (list.length) return list; // leeg? dan de algemene prijzen proberen
      }
    } catch (err) {
      if (err.kind === 'auth' || err.kind === 'rate') throw err;
    }
    return Zonneplan.parsePrices(await this.request(`api/consumer-prices/charts/${chart}`));
  }

  // Vaker verversen rond de middag, als de prijzen van morgen verschijnen
  needsPriceRefresh(now = Date.now()) {
    if (!this.connected) return false;
    const age = now - (this.prices.fetchedAt || 0);
    if (age > 60 * 60000) return true;
    const p = this.prices.power || [];
    const last = p.length ? p[p.length - 1].end : 0;
    const hour = Number(new Intl.DateTimeFormat('nl-NL', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Amsterdam' }).format(new Date(now)));
    const tomorrowMissing = last < now + 12 * 3600000;
    if (tomorrowMissing && hour >= 13 && hour < 17 && age > 15 * 60000) return true;
    if (!this.pointAt(p, now) && age > 10 * 60000) return true; // geen prijs voor nu: sneller opnieuw proberen
    return false;
  }

  async refreshPrices() {
    if (!this.connected) return;
    if (this.refreshingPrices) return this.refreshingPrices;
    this.refreshingPrices = (async () => {
      try {
        if (!this.state.accountCheckedAt || Date.now() - this.state.accountCheckedAt > 86400000) await this.loadAccount();
        const [power, quarter, gas] = await Promise.all([
          this.state.electricityConnection !== null ? this.fetchChart('electricity-hourly') : [],
          this.state.electricityConnection !== null ? this.fetchChart('electricity-quarter-hourly').catch(() => []) : [],
          this.state.gasConnection ? this.fetchChart('gas-daily').catch(() => []) : [],
        ]);
        if (!power.length && !quarter.length) throw new ZonneplanError('Zonneplan gaf geen stroomprijzen terug', 0, 'data');
        this.prices = { power, quarter, gas, fetchedAt: Date.now(), error: null };
        if (this.lastError && !/login/i.test(this.lastError)) this.lastError = null;
      } catch (err) {
        this.prices.error = err.message;
        this.lastError = err.message;
        this.log.warn && this.log.warn('[zonneplan] prijzen:', err.message);
        throw err;
      } finally {
        this.refreshingPrices = null;
      }
    })();
    return this.refreshingPrices;
  }

  pointAt(list, t) {
    return (list || []).find((p) => p.start <= t && t < p.end) || null;
  }

  // Alles wat het dashboard nodig heeft, met duidelijke "is dit betrouwbaar"-vlaggen
  priceView(now = Date.now()) {
    const p = this.prices;
    const stale = !p.fetchedAt || now - p.fetchedAt > PRICE_MAX_AGE;
    const hour = this.pointAt(p.power, now);
    const quarter = this.pointAt(p.quarter, now);
    const gas = this.pointAt(p.gas, now);
    const cur = quarter || hour;
    // Controle: de prijs inclusief belasting moet passen bij de energiebelasting uit het contract
    const c = this.contract || {};
    const problems = [];
    if (cur && c.ebPower != null) { const m = cur.incl - c.ebPower; if (m < -0.65 || m > 1.25) problems.push(`stroomprijs ${cur.incl.toFixed(3)} past niet bij de energiebelasting`); }
    if (gas && c.ebGas != null) { const m = gas.incl - c.ebGas; if (m < 0 || m > 2.5) problems.push(`gasprijs ${gas.incl.toFixed(3)} past niet bij de energiebelasting`); }
    if (cur && (cur.incl < -2 || cur.incl > 3)) problems.push('stroomprijs buiten het mogelijke bereik');
    const next = this.pointAt(p.power, (hour ? hour.end : now) + 1);
    const lastEnd = (p.power || []).length ? p.power[p.power.length - 1].end : null;
    return {
      connected: this.connected,
      fetchedAt: p.fetchedAt || null,
      stale,
      reliable: Boolean(cur) && !stale && !problems.length, // alleen hierop sturen
      error: problems.length ? `Prijs lijkt niet te kloppen: ${problems.join('; ')}` : p.error,
      now: cur ? { start: cur.start, end: cur.end, incl: cur.incl, excl: cur.excl, group: (hour && hour.group) || null, quarter: Boolean(quarter) } : null,
      hour: hour ? { incl: hour.incl, excl: hour.excl, group: hour.group, end: hour.end } : null,
      next: next ? { start: next.start, incl: next.incl, group: next.group } : null,
      gas: gas ? { incl: gas.incl, excl: gas.excl, start: gas.start, end: gas.end } : null,
      pricesUntil: lastEnd,
      hours: (p.power || []).filter((x) => x.end > now - 12 * 3600000).map((x) => ({ start: x.start, end: x.end, incl: x.incl, excl: x.excl, group: x.group })),
    };
  }

  priceFor(kind, t) {
    const list = kind === 'gas' ? this.prices.gas : (this.prices.power || []);
    return this.pointAt(list, t);
  }

  // ---------- werkelijke kosten (komen via de netbeheerder, meestal een dag later) ----------
  async refreshCosts(now = Date.now()) {
    if (!this.connected) return null;
    if (this.costs.data && now - this.costs.fetchedAt < COST_INTERVAL) return this.costs.data;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
    const monthStart = `${today.slice(0, 8)}01`;
    const insight = async (conn, product) => {
      if (!conn) return null;
      const r = await this.request(`api/connections/${conn}/${product}/charts/consumption-insight`, { params: { start_date: monthStart, end_date: today, granularity: 'months' } });
      const chart = (((r || {}).data || r || {}).chart) || {};
      return chart;
    };
    const days = async (conn, product) => {
      if (!conn) return null;
      return this.request(`connections/${conn}/${product}/charts/days`, { params: { date: today } });
    };
    try {
      const [ei, gi, ed, gd] = await Promise.all([
        insight(this.state.electricityConnection, 'electricity').catch((e) => ({ error: e.message })),
        insight(this.state.gasConnection, 'gas').catch((e) => ({ error: e.message })),
        days(this.state.electricityConnection, 'electricity_delivered').catch((e) => ({ error: e.message })),
        days(this.state.gasConnection, 'gas').catch((e) => ({ error: e.message })),
      ]);
      const data = { month: monthStart, power: Zonneplan.parseInsight(ei, 'wh'), gas: Zonneplan.parseInsight(gi, 'dm3'), powerDays: Zonneplan.parseDays(ed, 'power'), gasDays: Zonneplan.parseDays(gd, 'gas') };
      this.costs = { data, fetchedAt: now, error: null };
      return data;
    } catch (err) {
      this.costs.error = err.message;
      throw err;
    }
  }

  // Maandoverzicht: afname (delivery) en teruglevering (production), elk met volume en gemiddelde prijs.
  // De gemiddelde prijs van teruglevering is negatief (het levert geld op).
  static parseInsight(chart, unit) {
    if (!chart || chart.error) return { error: chart && chart.error };
    const vol = (v) => (v && v[unit] != null ? Number(v[unit]) / 1000 : null); // Wh -> kWh, dm3 -> m3
    const series = (s) => {
      if (!s) return null;
      const agg = s.aggregate || {};
      const volume = vol(agg.sum_volume);
      const avgPrice = agg.average_cost ? euro(agg.average_cost.amount) : null;
      return { volume, avgPrice, cost: volume != null && avgPrice != null ? volume * avgPrice : null };
    };
    const ser = chart.series || {};
    return { start: (chart.range || {}).start_date || null, end: (chart.range || {}).end_date || null, delivery: series(ser.delivery), production: series(ser.production) };
  }

  // Dagenoverzicht van deze maand: welke dagen zijn al binnen, en de totale kosten volgens Zonneplan
  static parseDays(resp, kind) {
    if (!resp || resp.error) return { error: resp && resp.error };
    const g = ((resp.data || resp).measurement_groups || [])[0];
    if (!g) return { days: [] };
    const meta = g.meta || {};
    const days = (g.measurements || []).map((m) => {
      if (kind === 'gas') return { date: String(m.measured_at || m.date).slice(0, 10), m3: Number(m.value || 0) / 1000 };
      const v = m.values || {};
      return { date: String(m.date).slice(0, 10), kwhIn: Math.abs(Number(v.d || 0)) / 1000, kwhOut: Math.abs(Number(v.p || 0)) / 1000 };
    });
    const withData = days.filter((d) => (kind === 'gas' ? d.m3 > 0 : d.kwhIn > 0 || d.kwhOut > 0));
    return {
      hasData: meta.energy_delivered_sum != null,
      costIncl: meta.delivery_costs_incl_tax != null ? euro(meta.delivery_costs_incl_tax) : null,
      lastDay: withData.length ? withData[withData.length - 1].date : null,
      days,
      metaKeys: Object.keys(meta),
    };
  }
}

module.exports = { Zonneplan, ZonneplanError };
