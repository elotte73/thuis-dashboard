// Spotify Web API (persoonlijke app) voor zoeken en bladeren.
// Inloggen met Authorization Code + PKCE: er is geen Client Secret nodig.
// Afspelen gebeurt niet via Spotify maar via de Sonos-speakers (zie sonos.js).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { httpError } = require('./homey');

const AUTH_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';
const SCOPES = ['playlist-read-private', 'user-library-read'];

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

class SpotifyClient {
  constructor({ clientId, redirectUri, dataDir, log = console }) {
    this.clientId = clientId || '';
    this.redirectUri = redirectUri;
    this.file = path.join(dataDir, 'spotify.json');
    this.log = log;
    this.tokens = this.load();
    this.pending = new Map(); // state -> { verifier, at }
    this.cache = new Map(); // pad -> { at, data }
    this.quotaUntil = 0;
  }

  load() {
    try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { return null; }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.tokens), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch (err) {
      this.log.warn(`[spotify] kon de koppeling niet opslaan (${err.code || err.message}); na een herstart moet je opnieuw koppelen`);
    }
  }

  status() {
    if (!this.clientId) return { configured: false, connected: false, redirectUri: this.redirectUri };
    return {
      configured: true,
      connected: !!(this.tokens && this.tokens.refresh_token),
      user: this.tokens && this.tokens.user ? this.tokens.user : null,
      redirectUri: this.redirectUri,
    };
  }

  startAuth() {
    if (!this.clientId) throw httpError(400, 'SPOTIFY_CLIENT_ID is niet ingesteld in het project');
    const verifier = b64url(crypto.randomBytes(48));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const state = b64url(crypto.randomBytes(16));
    const now = Date.now();
    for (const [k, v] of this.pending) if (now - v.at > 15 * 60000) this.pending.delete(k);
    this.pending.set(state, { verifier, at: now });
    const q = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      redirect_uri: this.redirectUri,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      state,
      scope: SCOPES.join(' '),
    });
    return `${AUTH_URL}?${q}`;
  }

  // De gebruiker plakt het adres waar Spotify na het inloggen naartoe stuurde.
  async finishAuth(pasted) {
    let url;
    try { url = new URL(String(pasted || '').trim()); } catch (e) { throw httpError(400, 'Plak het volledige adres uit de adresbalk (begint met http://127.0.0.1)'); }
    const err = url.searchParams.get('error');
    if (err) throw httpError(400, err === 'access_denied' ? 'Je hebt de toegang geweigerd bij Spotify' : `Spotify meldt: ${err}`);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const p = state && this.pending.get(state);
    if (!code || !p) throw httpError(400, 'Deze link is verlopen of hoort niet bij deze koppelpoging. Begin opnieuw met "Koppel Spotify".');
    this.pending.delete(state);
    const data = await this.tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri,
      client_id: this.clientId,
      code_verifier: p.verifier,
    });
    this.tokens = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: Date.now() + (data.expires_in - 60) * 1000,
      scope: data.scope,
    };
    try {
      const me = await this.get('/me', { noCache: true });
      this.tokens.user = me.display_name || me.id;
    } catch (e) { /* naam is niet belangrijk */ }
    this.save();
    this.cache.clear();
    return this.status();
  }

  disconnect() {
    this.tokens = null;
    this.cache.clear();
    try { fs.unlinkSync(this.file); } catch (e) { /* al weg */ }
  }

  async tokenRequest(params) {
    let res;
    try {
      res = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params),
        signal: AbortSignal.timeout(15000),
      });
    } catch (e) {
      throw httpError(502, `Spotify is niet bereikbaar (${e.message})`);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (data.error === 'invalid_grant') throw httpError(401, 'De Spotify-koppeling is verlopen of ingetrokken. Koppel Spotify opnieuw.');
      if (data.error === 'invalid_client') throw httpError(400, 'Spotify kent deze Client ID niet. Controleer SPOTIFY_CLIENT_ID.');
      throw httpError(502, `Spotify-aanmelding mislukt: ${data.error_description || data.error || res.status}`);
    }
    return data;
  }

  async accessToken(force = false) {
    if (!this.tokens || !this.tokens.refresh_token) throw httpError(401, 'Spotify is nog niet gekoppeld');
    if (!force && this.tokens.access_token && Date.now() < this.tokens.expires_at) return this.tokens.access_token;
    let data;
    try {
      data = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: this.tokens.refresh_token, client_id: this.clientId });
    } catch (err) {
      if (err.status === 401) { this.tokens = null; try { fs.unlinkSync(this.file); } catch (e) { /* */ } }
      throw err;
    }
    this.tokens.access_token = data.access_token;
    this.tokens.expires_at = Date.now() + (data.expires_in - 60) * 1000;
    if (data.refresh_token) this.tokens.refresh_token = data.refresh_token;
    this.save();
    return this.tokens.access_token;
  }

  async get(pathname, { cacheMs = 0, noCache = false } = {}) {
    const hit = this.cache.get(pathname);
    if (!noCache && cacheMs && hit && Date.now() - hit.at < cacheMs) return hit.data;
    if (Date.now() < this.quotaUntil) throw httpError(429, 'Het Spotify-quotum voor deze app is op. Probeer het later opnieuw.');
    let token = await this.accessToken();
    for (let attempt = 0; attempt < 3; attempt++) {
      let res;
      try {
        res = await fetch(API + pathname, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) });
      } catch (e) {
        throw httpError(502, `Spotify is niet bereikbaar (${e.message})`);
      }
      if (res.ok) {
        const data = await res.json();
        if (cacheMs) this.cache.set(pathname, { at: Date.now(), data });
        if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value);
        return data;
      }
      const body = await res.json().catch(() => ({}));
      const msg = body && body.error && (body.error.message || body.error);
      if (res.status === 401 && attempt === 0) { token = await this.accessToken(true); continue; }
      if (res.status === 429) {
        if (body.reason === 'QUOTA_EXCEEDED' || (body.error && body.error.reason === 'QUOTA_EXCEEDED')) {
          this.quotaUntil = Date.now() + 60 * 60000;
          throw httpError(429, 'Het Spotify-quotum voor deze app is op. Probeer het later opnieuw.');
        }
        const wait = Math.min(Number(res.headers.get('retry-after')) || 2, 10);
        if (attempt < 2) { await new Promise((r) => setTimeout(r, wait * 1000)); continue; }
        throw httpError(429, 'Spotify vraagt even te wachten. Probeer het zo opnieuw.');
      }
      if (res.status === 403) {
        this.log.warn(`[spotify] 403 op ${pathname.split('?')[0]}: ${msg || 'geen uitleg'}`);
        const err = httpError(403, `Spotify weigert dit${msg ? ` ("${msg}")` : ''}. Mogelijke oorzaken: de eigenaar van de Spotify-app heeft geen Premium, je account staat niet bij User Management van de app, of er ontbreekt een recht (koppel dan opnieuw).`);
        err.spotifyMessage = msg || '';
        throw err;
      }
      if (res.status === 404) throw httpError(404, 'Niet gevonden bij Spotify');
      throw httpError(502, `Spotify: ${msg || res.status}`);
    }
    throw httpError(502, 'Spotify reageert niet goed');
  }

  // ---------- vereenvoudigde objecten voor de webapp ----------
  static img(images, size = 300) {
    if (!Array.isArray(images) || !images.length) return null;
    const sorted = [...images].sort((a, b) => (a.width || 0) - (b.width || 0));
    return (sorted.find((i) => (i.width || 0) >= size) || sorted[sorted.length - 1]).url;
  }

  static track(t, albumImages) {
    if (!t || !t.id || t.type !== 'track') return null;
    return {
      kind: 'track', id: t.id, uri: t.uri, name: t.name,
      sub: (t.artists || []).map((a) => a.name).join(', '),
      album: t.album ? t.album.name : null,
      duration: t.duration_ms ? Math.round(t.duration_ms / 1000) : null,
      image: SpotifyClient.img((t.album && t.album.images) || albumImages, 64),
      url: t.external_urls && t.external_urls.spotify,
    };
  }

  static item(x) {
    if (!x || !x.id) return null;
    const base = { kind: x.type, id: x.id, uri: x.uri, name: x.name, image: SpotifyClient.img(x.images), url: x.external_urls && x.external_urls.spotify };
    if (x.type === 'album') return { ...base, sub: [(x.artists || []).map((a) => a.name).join(', '), x.release_date ? x.release_date.slice(0, 4) : ''].filter(Boolean).join(' · ') };
    if (x.type === 'artist') return { ...base, sub: 'Artiest' };
    if (x.type === 'playlist') return { ...base, sub: x.owner ? `Van ${x.owner.display_name || x.owner.id}` : 'Playlist' };
    return null;
  }

  async search(q) {
    const query = String(q || '').trim().slice(0, 100);
    if (!query) return { tracks: [], albums: [], artists: [], playlists: [] };
    const params = new URLSearchParams({ q: query, type: 'track,album,artist,playlist', limit: '10', market: 'from_token' });
    let r;
    try {
      r = await this.get(`/search?${params}`, { cacheMs: 5 * 60000 });
    } catch (err) {
      if (err.status !== 403) throw err;
      // Nog een keer zonder landfilter; dat wordt bij sommige accounts geweigerd.
      params.delete('market');
      r = await this.get(`/search?${params}`, { cacheMs: 5 * 60000 });
    }
    const list = (x, fn) => ((x && x.items) || []).map(fn).filter(Boolean);
    return {
      tracks: list(r.tracks, (t) => SpotifyClient.track(t)),
      albums: list(r.albums, SpotifyClient.item),
      artists: list(r.artists, SpotifyClient.item),
      playlists: list(r.playlists, SpotifyClient.item),
    };
  }

  // Eén soort resultaten verder doorbladeren (voor "Alles tonen"): ~50 per keer, met offset.
  // Sommige Spotify-apps (ontwikkelmodus) staan maar 10 per verzoek toe; dan halen we 5 pagina's van 10
  // en onthouden we dat, zodat er geen mislukte verzoeken bij komen.
  async searchType(q, type, offset = 0) {
    const query = String(q || '').trim().slice(0, 100);
    const kinds = { tracks: 'track', albums: 'album', artists: 'artist', playlists: 'playlist' };
    const t = kinds[type];
    if (!query || !t) return { items: [], total: 0, next: null };
    let off = Math.max(0, Math.min(990, Math.floor(Number(offset) || 0)));
    const page = async (limit, at) => {
      const params = new URLSearchParams({ q: query, type: t, limit: String(limit), offset: String(at), market: 'from_token' });
      try {
        return (await this.get(`/search?${params}`, { cacheMs: 5 * 60000 }))[type] || {};
      } catch (err) {
        if (err.status !== 403) throw err;
        params.delete('market');
        return (await this.get(`/search?${params}`, { cacheMs: 5 * 60000 }))[type] || {};
      }
    };
    const isLimitErr = (err) => /limit/i.test(String(err && err.message));
    const conv = (x) => (type === 'tracks' ? SpotifyClient.track(x) : SpotifyClient.item(x));
    let raw = []; let total = 0; let more = true;
    if (this.searchLimit !== 10) {
      try {
        const p = await page(50, off);
        raw = p.items || []; total = p.total || 0; more = !!p.next;
      } catch (err) {
        if (!isLimitErr(err)) throw err;
        this.searchLimit = 10;
      }
    }
    if (this.searchLimit === 10) {
      for (let i = 0; i < 5 && more; i++) {
        const p = await page(10, off + raw.length);
        const items = p.items || [];
        raw = raw.concat(items); total = p.total || total; more = !!p.next && items.length > 0;
      }
    }
    const got = off + raw.length;
    return { items: raw.map(conv).filter(Boolean), total: total || got, next: more && got < 1000 ? got : null };
  }

  async myPlaylists() {
    const r = await this.get('/me/playlists?limit=50', { cacheMs: 2 * 60000 });
    return { playlists: (r.items || []).map(SpotifyClient.item).filter(Boolean) };
  }

  async detail(kind, id) {
    if (kind !== 'liked' && !/^[A-Za-z0-9]{10,40}$/.test(String(id))) throw httpError(400, 'Ongeldige Spotify-ID');
    if (kind === 'playlist') {
      const [p, items] = await Promise.all([
        this.get(`/playlists/${id}?fields=id,name,uri,type,images,owner(display_name,id),external_urls`, { cacheMs: 5 * 60000 }),
        this.get(`/playlists/${id}/items?limit=50&market=from_token`, { cacheMs: 5 * 60000 }),
      ]);
      const tracks = (items.items || []).map((i) => SpotifyClient.track(i.item || i.track)).filter(Boolean);
      // "Liked Songs" als Sonos-favoriet is een speciale playlist zonder nummers in de API:
      // haal dan de opgeslagen nummers van het gekoppelde account op.
      const isLiked = /liked-songs/.test(SpotifyClient.img(p.images) || '') || /^(liked songs|leuke nummers)$/i.test(p.name || '');
      if (!tracks.length && isLiked) {
        const liked = await this.detail('liked', 'liked');
        return { item: { ...SpotifyClient.item(p), sub: 'Opgeslagen nummers' }, tracks: liked.tracks };
      }
      return { item: SpotifyClient.item(p), tracks };
    }
    if (kind === 'album') {
      const a = await this.get(`/albums/${id}?market=from_token`, { cacheMs: 10 * 60000 });
      return { item: SpotifyClient.item(a), tracks: ((a.tracks && a.tracks.items) || []).map((t) => SpotifyClient.track(t, a.images)).filter(Boolean) };
    }
    if (kind === 'artist') {
      const [a, albums] = await Promise.all([
        this.get(`/artists/${id}`, { cacheMs: 10 * 60000 }),
        this.get(`/artists/${id}/albums?include_groups=album,single&limit=20&market=from_token`, { cacheMs: 10 * 60000 }),
      ]);
      return { item: SpotifyClient.item(a), albums: (albums.items || []).map(SpotifyClient.item).filter(Boolean) };
    }
    if (kind === 'liked') {
      const r = await this.get('/me/tracks?limit=50&market=from_token', { cacheMs: 2 * 60000 });
      return { item: { kind: 'liked', id: 'liked', name: 'Opgeslagen nummers', sub: 'Jouw bibliotheek', image: null }, tracks: (r.items || []).map((i) => SpotifyClient.track(i.track)).filter(Boolean) };
    }
    throw httpError(400, 'Onbekend soort');
  }
}

module.exports = { SpotifyClient };
