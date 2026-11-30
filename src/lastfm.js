// Last.fm: desktop auth flow, now playing, scrobbling (with offline queue) and artist info.
const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');

const API = 'https://ws.audioscrobbler.com/2.0/';

class LastFm {
  constructor(file) {
    this.file = file;
    this.cfg = { apiKey: '', secret: '', session: '', user: '', enabled: true, queue: [] };
    this.pendingToken = null;
    this.infoCache = new Map();
  }

  async load() {
    try { Object.assign(this.cfg, JSON.parse(await fsp.readFile(this.file, 'utf8'))); } catch {}
  }
  async save() {
    await fsp.mkdir(path.dirname(this.file), { recursive: true });
    await fsp.writeFile(this.file, JSON.stringify(this.cfg));
  }

  status() {
    const { apiKey, user, enabled, queue, session } = this.cfg;
    return { configured: !!(apiKey && this.cfg.secret), connected: !!session, user, enabled, queued: queue.length, apiKey };
  }

  sign(params) {
    const str = Object.keys(params).filter((k) => k !== 'format' && k !== 'callback').sort()
      .map((k) => k + params[k]).join('') + this.cfg.secret;
    return crypto.createHash('md5').update(str, 'utf8').digest('hex');
  }

  async call(method, params = {}, { signed = false, post = false } = {}) {
    const p = { method, api_key: this.cfg.apiKey, ...params };
    if (signed) p.api_sig = this.sign(p);
    p.format = 'json';
    const body = new URLSearchParams(p);
    const res = post
      ? await fetch(API, { method: 'POST', body })
      : await fetch(API + '?' + body.toString());
    const json = await res.json();
    if (json.error) throw Object.assign(new Error(json.message), { code: json.error });
    return json;
  }

  async setCredentials(apiKey, secret) {
    if (apiKey !== this.cfg.apiKey || secret !== this.cfg.secret) {
      Object.assign(this.cfg, { apiKey: apiKey.trim(), secret: secret.trim(), session: '', user: '' });
    }
    await this.save();
    return this.status();
  }

  // Step 1: get a token and return the URL the user must open to authorize the app.
  async beginAuth() {
    const { token } = await this.call('auth.getToken', {}, { signed: true });
    this.pendingToken = token;
    return `https://www.last.fm/api/auth/?api_key=${encodeURIComponent(this.cfg.apiKey)}&token=${encodeURIComponent(token)}`;
  }
  // Step 2: after the user authorized in the browser, exchange the token for a session key.
  async completeAuth() {
    if (!this.pendingToken) throw new Error('Aucune autorisation en cours');
    const { session } = await this.call('auth.getSession', { token: this.pendingToken }, { signed: true });
    this.pendingToken = null;
    this.cfg.session = session.key;
    this.cfg.user = session.name;
    await this.save();
    return this.status();
  }
  async disconnect() {
    this.cfg.session = '';
    this.cfg.user = '';
    await this.save();
    return this.status();
  }
  async setEnabled(v) { this.cfg.enabled = !!v; await this.save(); return this.status(); }

  canScrobble() { return this.cfg.enabled && this.cfg.session && this.cfg.apiKey && this.cfg.secret; }

  static trackParams(t) {
    const p = { artist: t.artist, track: t.title };
    if (t.album) p.album = t.album;
    if (t.albumArtist && t.albumArtist !== t.artist) p.albumArtist = t.albumArtist;
    if (t.duration) p.duration = String(Math.round(t.duration));
    if (t.track) p.trackNumber = String(t.track);
    return p;
  }

  async nowPlaying(t) {
    if (!this.canScrobble()) return;
    try {
      await this.call('track.updateNowPlaying', { ...LastFm.trackParams(t), sk: this.cfg.session }, { signed: true, post: true });
    } catch (e) { console.warn('[lastfm] nowPlaying', e.message); }
  }

  async scrobble(t, timestamp) {
    if (!this.canScrobble()) return this.status();
    this.cfg.queue.push({ ...LastFm.trackParams(t), timestamp: String(timestamp) });
    await this.flush();
    return this.status();
  }

  // Sends queued scrobbles in batches of 50; keeps them if the network is down.
  async flush() {
    while (this.cfg.queue.length && this.canScrobble()) {
      const batch = this.cfg.queue.slice(0, 50);
      const p = { sk: this.cfg.session };
      batch.forEach((s, i) => { for (const [k, v] of Object.entries(s)) p[`${k}[${i}]`] = v; });
      try {
        await this.call('track.scrobble', p, { signed: true, post: true });
        this.cfg.queue.splice(0, batch.length);
      } catch (e) {
        console.warn('[lastfm] scrobble', e.message);
        if (e.code === 9) { this.cfg.session = ''; this.cfg.user = ''; } // invalid session
        break;
      }
    }
    await this.save();
  }

  async artistInfo(artist) {
    if (!this.cfg.apiKey) return null;
    if (this.infoCache.has(artist)) return this.infoCache.get(artist);
    try {
      const params = { artist, autocorrect: '1', lang: 'fr' };
      if (this.cfg.user) params.username = this.cfg.user;
      const { artist: a } = await this.call('artist.getInfo', params);
      const clean = (s) => (s || '').replace(/<a [^>]*>Read more on Last\.fm<\/a>\.?/i, '').replace(/<[^>]+>/g, '').trim();
      const info = {
        name: a.name,
        url: a.url,
        listeners: +a.stats?.listeners || 0,
        playcount: +a.stats?.playcount || 0,
        userPlaycount: a.stats?.userplaycount != null ? +a.stats.userplaycount : null,
        tags: (a.tags?.tag || []).map((t) => t.name),
        similar: (a.similar?.artist || []).map((s) => s.name),
        bio: clean(a.bio?.summary),
      };
      this.infoCache.set(artist, info);
      return info;
    } catch (e) {
      return null;
    }
  }
}

module.exports = { LastFm };
