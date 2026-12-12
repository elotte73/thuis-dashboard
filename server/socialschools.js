// Social Schools-koppeling: berichten van school ophalen voor het Gezin-tabblad.
//
// Social Schools heeft geen openbare API. De website (app.socialschools.eu) logt in via
// login.socialschools.eu (OpenID Connect, code + PKCE) en haalt daarna alles op bij
// api.socialschools.eu met een Bearer-token. Wij doen precies hetzelfde vanaf de NAS:
//   1. inlogpagina ophalen, formulier invullen met e-mail en wachtwoord (alleen e-mail/wachtwoord-accounts)
//   2. de autorisatiecode inwisselen voor een toegangstoken (geldig ~1 uur, geen refresh-token)
//   3. bij verlopen eerst stil opnieuw aanvragen met de inlogsessie (prompt=none),
//      lukt dat niet dan opnieuw inloggen met de opgeslagen gegevens.
// Inloggegevens en sessie staan alleen in /data/socialschools.json (rechten 600), nooit in git.
// Alleen lezen: we posten niets naar Social Schools behalve het inloggen zelf.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const LOGIN = (process.env.SS_LOGIN || 'https://login.socialschools.eu').replace(/\/$/, '');
const API = (process.env.SS_API || 'https://api.socialschools.eu').replace(/\/$/, '');
const CLIENT_ID = 'eu.socialschools.webapp';
const REDIRECT = process.env.SS_REDIRECT || 'https://app.socialschools.eu/callback.html';
const SCOPE = 'openid SocsWebApi';
const POLL = 15 * 60000;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const htmlDecode = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x2F;/gi, '/').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

class SsError extends Error {
  constructor(message, kind) { super(message); this.kind = kind; }
}

class SocialSchools {
  constructor({ dataDir, log = console }) {
    this.file = path.join(dataDir, 'socialschools.json');
    this.log = log;
    this.state = this.load();
    this.posts = { list: [], fetchedAt: 0, error: null, total: null };
    this.busy = null;
    this.timer = null;
  }

  load() {
    try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return {}; }
  }

  save() {
    try {
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
      try { fs.chmodSync(this.file, 0o600); } catch { /* */ }
    } catch (e) { this.log.warn && this.log.warn('[school] opslaan mislukt:', e.message); }
  }

  get configured() { return Boolean(this.state.username && this.state.password); }

  start() {
    if (this.timer) return;
    const tick = () => { if (this.configured) this.refresh().catch(() => {}); };
    setTimeout(tick, 5000);
    this.timer = setInterval(tick, POLL);
  }

  stop() { clearInterval(this.timer); this.timer = null; }

  // ---------- cookies (alleen voor login.socialschools.eu) ----------
  jar() { return this.state.cookies || (this.state.cookies = {}); }
  cookieHeader() { return Object.entries(this.jar()).map(([k, v]) => `${k}=${v}`).join('; '); }
  takeCookies(res) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const c of list) {
      const [pair, ...attrs] = c.split(';');
      const i = pair.indexOf('=');
      if (i < 1) continue;
      const name = pair.slice(0, i).trim(); const value = pair.slice(i + 1).trim();
      const expired = attrs.some((a) => /^\s*expires=/i.test(a) && Date.parse(a.split('=')[1]) < Date.now()) || attrs.some((a) => /^\s*max-age=0/i.test(a));
      if (!value || expired) delete this.jar()[name]; else this.jar()[name] = value;
    }
  }

  async loginFetch(url, opts = {}) {
    const res = await fetch(url, {
      ...opts,
      redirect: 'manual',
      headers: { 'User-Agent': UA, Accept: 'text/html,application/json', ...(opts.headers || {}), Cookie: this.cookieHeader() },
      signal: AbortSignal.timeout(20000),
    });
    this.takeCookies(res);
    return res;
  }

  // Volg redirects op het inlogdomein tot we bij de callback (code) of een HTML-pagina uitkomen
  async follow(url, opts) {
    let res = await this.loginFetch(url, opts);
    for (let i = 0; i < 10; i++) {
      if (res.status < 300 || res.status >= 400) return { res, url };
      const loc = res.headers.get('location');
      if (!loc) return { res, url };
      const next = new URL(loc, url).toString();
      if (next.startsWith(REDIRECT)) return { callback: new URL(next) };
      url = next;
      res = await this.loginFetch(url);
    }
    throw new SsError('Te veel doorverwijzingen bij het inloggen', 'login');
  }

  authorizeUrl(verifier, prompt) {
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const q = new URLSearchParams({
      client_id: CLIENT_ID, redirect_uri: REDIRECT, response_type: 'code', scope: SCOPE,
      state: b64url(crypto.randomBytes(12)), code_challenge: challenge, code_challenge_method: 'S256', response_mode: 'query',
    });
    if (prompt) q.set('prompt', prompt);
    return `${LOGIN}/connect/authorize?${q}`;
  }

  async exchange(code, verifier) {
    const res = await fetch(`${LOGIN}/connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
      body: new URLSearchParams({ grant_type: 'authorization_code', client_id: CLIENT_ID, code, redirect_uri: REDIRECT, code_verifier: verifier }),
      signal: AbortSignal.timeout(20000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.access_token) throw new SsError(`Token ophalen mislukt (${j.error || res.status})`, 'token');
    this.state.token = j.access_token;
    this.state.expiresAt = Date.now() + Math.max(300, (j.expires_in || 3600) - 120) * 1000;
    this.save();
  }

  // Stil vernieuwen met de bestaande inlogsessie (zoals de website doet)
  async silent() {
    if (!Object.keys(this.jar()).length) return false;
    const verifier = b64url(crypto.randomBytes(32));
    try {
      const r = await this.follow(this.authorizeUrl(verifier, 'none'));
      if (!r.callback) return false;
      const code = r.callback.searchParams.get('code');
      if (!code) return false;
      await this.exchange(code, verifier);
      return true;
    } catch { return false; }
  }

  // Volledig inloggen met e-mail en wachtwoord
  async passwordLogin() {
    if (!this.configured) throw new SsError('Nog niet ingelogd bij Social Schools', 'config');
    this.state.cookies = {};
    const verifier = b64url(crypto.randomBytes(32));
    const first = await this.follow(this.authorizeUrl(verifier));
    if (first.callback) {
      const code = first.callback.searchParams.get('code');
      if (code) { await this.exchange(code, verifier); return; }
    }
    const html = await first.res.text();
    const forms = [...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)];
    const form = forms.find((f) => /name="Password"/i.test(f[2]));
    if (!form || !/name="Password"/i.test(form[2])) throw new SsError('Inlogpagina van Social Schools niet herkend', 'login');
    const attr = (tag, name) => { const m = new RegExp(`\\b${name}="([^"]*)"`, 'i').exec(tag); return m ? htmlDecode(m[1]) : null; };
    const field = (name) => {
      const tag = (form[2].match(/<input\b[^>]*>/gi) || []).find((t) => attr(t, 'name') === name);
      return tag ? (attr(tag, 'value') || '') : '';
    };
    // Een leeg of ontbrekend action-attribuut betekent: posten naar dezelfde pagina (inclusief ?ReturnUrl=...)
    const actAttr = attr(`<form ${form[1]}>`, 'action');
    const action = actAttr ? new URL(actAttr, first.url).toString() : first.url;
    const returnUrl = field('ReturnUrl') || new URL(first.url).searchParams.get('ReturnUrl') || '';
    const body = new URLSearchParams({
      ReturnUrl: returnUrl, Username: this.state.username, Password: this.state.password,
      button: 'login', __RequestVerificationToken: field('__RequestVerificationToken'),
    });
    const r = await this.follow(action, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: LOGIN, Referer: first.url }, body: body.toString() });
    if (!r.callback) {
      const page = r.res ? await r.res.text() : '';
      const txt = page.replace(/<[^>]+>/g, ' ');
      // Weer het inlogformulier of een foutmelding = gegevens kloppen niet
      if (/invalid|ongeldig|onjuist|incorrect|wrong|klopt niet/i.test(txt) || (r.res && r.res.status === 200 && /name="Password"/i.test(page))) throw new SsError('E-mailadres of wachtwoord klopt niet', 'auth');
      throw new SsError('Inloggen bij Social Schools mislukt', 'login');
    }
    const code = r.callback.searchParams.get('code');
    if (!code) throw new SsError(`Inloggen geweigerd (${r.callback.searchParams.get('error') || 'geen code'})`, 'login');
    await this.exchange(code, verifier);
  }

  async ensureToken(force) {
    if (!force && this.state.token && Date.now() < (this.state.expiresAt || 0)) return;
    if (this.busy) return this.busy;
    this.busy = (async () => {
      if (!(await this.silent())) await this.passwordLogin();
      if (!this.state.schoolId) await this.loadAccount();
    })().finally(() => { this.busy = null; });
    return this.busy;
  }

  async api(p, retry = true) {
    await this.ensureToken();
    const headers = { Authorization: `Bearer ${this.state.token}`, Accept: 'application/json', 'Accept-Language': 'nl', 'User-Agent': UA };
    if (this.state.schoolId) { headers.Schoolid = String(this.state.schoolId); headers.Roletypeid = String(this.state.roleType); }
    const res = await fetch(`${API}${p}`, { headers, signal: AbortSignal.timeout(20000) });
    if (res.status === 401 && retry) { this.state.token = null; await this.ensureToken(true); return this.api(p, false); }
    if (!res.ok) throw new SsError(`Social Schools gaf fout ${res.status}`, 'api');
    return res.json();
  }

  async loadAccount() {
    const headers = { Authorization: `Bearer ${this.state.token}`, Accept: 'application/json', 'Accept-Language': 'nl', 'User-Agent': UA };
    const res = await fetch(`${API}/api/v1/useraccounts/current`, { headers, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new SsError(`Account ophalen mislukt (${res.status})`, 'api');
    const j = await res.json();
    const roles = Array.isArray(j.roles) ? j.roles : [];
    const role = roles.find((r) => r.type === 1) || roles[0];
    if (!role || !role.school) throw new SsError('Geen school gevonden bij dit account', 'api');
    this.state.schoolId = role.school.id;
    this.state.roleType = role.type;
    this.state.school = role.school.displayName || role.school.name || null;
    this.save();
  }

  static parsePost(p) {
    const media = (p.media || []).map((m) => ({
      type: m.type === 1 ? 'image' : 'file',
      name: m.fileName || null,
      thumb: m.thumb_md || m.thumb_sm || null,
      url: m.fullPath || null,
    })).filter((m) => m.url);
    return {
      id: p.id,
      title: p.title || '',
      body: String(p.body || '').slice(0, 8000),
      date: p.scheduled && Date.parse(p.scheduled) <= Date.now() ? p.scheduled : p.created,
      author: (p.author && p.author.displayName) || '',
      avatar: (p.author && p.author.avatar) || null,
      groups: (p.communities || []).map((c) => ({ name: c.name, color: (c.color && c.color.hex) ? (c.color.hex.startsWith('#') ? c.color.hex : `#${c.color.hex}`) : null })),
      media,
      urgent: Boolean(p.urgent),
      likes: p.likesCount || 0,
      comments: p.commentsCount || 0,
    };
  }

  async refresh() {
    if (!this.configured) return;
    try {
      const j = await this.api('/api/v1/communityposts?offset=0&limit=20&filterType=0');
      const list = (j.values || []).map(SocialSchools.parsePost);
      this.posts = { list, fetchedAt: Date.now(), error: null, total: j.totalCount ?? null };
      if (this.state.lastSeen == null && list.length) { this.state.lastSeen = list[0].id; this.save(); }
    } catch (e) {
      this.posts.error = e.message;
      this.posts.fetchedAt = this.posts.fetchedAt || 0;
      this.log.warn && this.log.warn('[school]', e.message);
      if (e.kind === 'auth') { this.state.password = null; this.save(); }
    }
  }

  async login(username, password) {
    username = String(username || '').trim(); password = String(password || '');
    if (!username || !password) throw new SsError('Vul je e-mailadres en wachtwoord in', 'input');
    const prev = { ...this.state };
    this.state = { username, password, cookies: {} };
    try {
      await this.passwordLogin();
      await this.loadAccount();
    } catch (e) {
      this.state = prev.username ? prev : {};
      this.save();
      throw e;
    }
    this.save();
    await this.refresh();
    return this.status();
  }

  logout() {
    this.state = {};
    this.posts = { list: [], fetchedAt: 0, error: null, total: null };
    try { fs.unlinkSync(this.file); } catch { /* */ }
  }

  markSeen(id, all) {
    if (all) {
      const top = Math.max(this.state.lastSeen || 0, ...this.posts.list.map((p) => p.id));
      this.state.lastSeen = top; this.state.read = []; this.save(); return;
    }
    const n = Number(id);
    if (!Number.isFinite(n) || n <= (this.state.lastSeen || 0)) return;
    const read = new Set(this.state.read || []); read.add(n);
    this.state.read = [...read].sort((a, b) => b - a).slice(0, 200);
    this.save();
  }

  status() {
    return {
      connected: this.configured,
      needsLogin: Boolean(this.state.username && !this.state.password),
      user: this.state.username ? this.state.username.replace(/^(.{2}).*(@.*)$/, '$1…$2') : null,
      school: this.state.school || null,
      lastSeen: this.state.lastSeen || 0,
      read: this.state.read || [],
      fetchedAt: this.posts.fetchedAt,
      error: this.posts.error,
      total: this.posts.total,
      posts: this.posts.list,
    };
  }
}

module.exports = { SocialSchools, SsError };
