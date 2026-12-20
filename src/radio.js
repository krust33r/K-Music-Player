// Web radios: the Radio Browser directory (radio-browser.info, open, no account), favourites, logos,
// and the live streams.
//  - Directory: searches go to one of the public Radio Browser servers (a working one is picked
//    from its server list, the next one is tried on failure). Results are kept a few minutes.
//  - Streams are relayed by the main process (kmp://media/radio/<uuid>): the players read them with
//    CORS (needed by the analyser of the visualizers and the equalizer), plain http streams work,
//    and the ICY metadata ("now playing" title most stations send inside the stream) is taken out
//    of the audio and sent to the window.
//  - Only stations that came from the directory (or the favourites) can be played: the relay never
//    opens an address the window made up.
//  - Logos are downloaded once into the app data (radio-logos) and shown like covers.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { UA } = require('./useragent');

const TIMEOUT = 12000;
const CACHE_MS = 10 * 60e3;
const FALLBACK_SERVERS = ['de1.api.radio-browser.info', 'fi1.api.radio-browser.info', 'nl1.api.radio-browser.info', 'at1.api.radio-browser.info'];

// technical words some stations put among their genres
const NOT_GENRES = /^(aac\+?|mp3|ogg|opus|flac|hls|m3u8|icecast|shoutcast|stream(ing)?|radio|webradio|internet radio|online|fm|am|hd|\d+\s*k(bps)?)$/i;
// names without the technical suffix some stations add: "(128k MP3)", "[AAC 64]"…
function cleanName(n) {
  return String(n || '').replace(/\s*[([][^)\]]*\b(\d+\s*k(bps)?|mp3|aac\+?|ogg|opus|hls)\b[^)\]]*[)\]]\s*$/i, '').trim().replace(/\s+/g, ' ').slice(0, 80);
}

class Radio {
  constructor({ dataDir, version, log, onTitle }) {
    this.dir = dataDir;
    this.ua = UA;
    this.log = log || (() => {});
    this.onTitle = onTitle || (() => {});
    this.logosDir = path.join(dataDir, 'radio-logos');
    this.favFile = path.join(dataDir, 'radio-favorites.json');
    this.stations = new Map(); // uuid -> station (everything the window was shown)
    this.cache = new Map();    // query -> { at, data }
    this.servers = null;
    this.favs = [];
    try { this.favs = JSON.parse(fs.readFileSync(this.favFile, 'utf8')); } catch {}
    for (const s of this.favs) this.stations.set(s.uuid, s);
    this.titles = new Map(); // uuid -> last title received
  }

  /* ---- directory ---- */
  async pickServers() {
    if (this.servers) return this.servers;
    try {
      const res = await fetch('https://all.api.radio-browser.info/json/servers', { headers: { 'User-Agent': this.ua }, signal: AbortSignal.timeout(6000) });
      const list = (await res.json()).map((s) => s.name).filter(Boolean);
      this.servers = [...new Set(list)].sort(() => Math.random() - 0.5);
    } catch { this.servers = []; }
    if (!this.servers.length) this.servers = [...FALLBACK_SERVERS];
    return this.servers;
  }
  async api(pathAndQuery) {
    const hit = this.cache.get(pathAndQuery);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
    const servers = await this.pickServers();
    let lastErr;
    for (let i = 0; i < Math.min(3, servers.length); i++) {
      try {
        const res = await fetch(`https://${servers[i]}/json/${pathAndQuery}`, { headers: { 'User-Agent': this.ua }, signal: AbortSignal.timeout(TIMEOUT) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (i) this.servers.push(...this.servers.splice(0, i)); // the working one first next time
        this.cache.set(pathAndQuery, { at: Date.now(), data });
        return data;
      } catch (e) { lastErr = e; }
    }
    throw new Error(`Radio Browser injoignable (${lastErr?.message || 'erreur'})`);
  }
  // only what the window needs; HLS streams (played in segments) are left out
  clean(list) {
    const out = [];
    for (const s of list || []) {
      if (!s.stationuuid || !(s.url_resolved || s.url) || s.hls === 1 || /\.m3u8(\?|$)/i.test(s.url_resolved || '')) continue;
      const st = {
        uuid: s.stationuuid, name: cleanName(s.name),
        url: s.url_resolved || s.url, logo: s.favicon || '', home: s.homepage || '',
        tags: String(s.tags || '').split(',').map((t) => t.trim()).filter((t) => t && !NOT_GENRES.test(t)).slice(0, 6),
        country: s.countrycode || '', codec: s.codec && s.codec !== 'UNKNOWN' ? s.codec.replace('AAC+', 'AAC') : '', bitrate: s.bitrate || 0,
        votes: s.votes || 0,
      };
      if (!st.name) continue;
      this.stations.set(st.uuid, st);
      out.push(st);
    }
    return out;
  }
  qs(o) { return Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&'); }
  async search({ name = '', tag = '', country = '', limit = 60, offset = 0 } = {}) {
    const q = this.qs({ name, tag, countrycode: country, order: 'clickcount', reverse: 'true', hidebroken: 'true', limit, offset });
    return this.clean(await this.api(`stations/search?${q}`));
  }
  async count() {
    const s = await this.api('stats');
    return s.stations || 0;
  }
  // tells the directory a station was played (its popularity ranking relies on it)
  click(uuid) { this.api(`url/${encodeURIComponent(uuid)}`).catch(() => {}); this.cache.delete(`url/${uuid}`); }

  /* ---- favourites ---- */
  setFavorite(uuid, on) {
    const st = this.stations.get(uuid);
    this.favs = this.favs.filter((s) => s.uuid !== uuid);
    if (on && st) this.favs.unshift(st);
    fsp.writeFile(this.favFile, JSON.stringify(this.favs)).catch(() => {});
    return this.favs;
  }

  /* ---- logos: downloaded once, then a plain file (shown like a cover) ---- */
  logoFile(uuid) {
    try {
      const f = fs.readdirSync(this.logosDir).find((x) => x.startsWith(uuid + '.'));
      return f ? path.join(this.logosDir, f) : null;
    } catch { return null; }
  }
  async logo(uuid) {
    const known = this.logoFile(uuid);
    if (known) return known;
    const st = this.stations.get(uuid);
    if (!st?.logo || !/^https?:\/\//i.test(st.logo)) return null;
    const res = await fetch(st.logo, { headers: { 'User-Agent': this.ua }, signal: AbortSignal.timeout(8000), redirect: 'follow' });
    const type = (res.headers.get('content-type') || '').split(';')[0];
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico' }[type];
    if (!res.ok || !ext) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 200 || buf.length > 3 * 1024 * 1024) return null; // empty placeholder or far too big
    await fsp.mkdir(this.logosDir, { recursive: true });
    const file = path.join(this.logosDir, `${uuid}.${ext}`);
    await fsp.writeFile(file, buf);
    return file;
  }

  /* ---- the live stream, relayed with its ICY titles taken out ---- */
  isRadioPath(p) { return /^radio\/[0-9a-f-]{36}$/i.test(p); }
  async stream(p) {
    const uuid = p.split('/')[1];
    const st = this.stations.get(uuid);
    if (!st) return new Response('Unknown station', { status: 404 });
    const ctl = new AbortController();
    let res;
    try {
      res = await fetch(st.url, { headers: { 'User-Agent': this.ua, 'Icy-MetaData': '1' }, signal: ctl.signal, redirect: 'follow' });
    } catch (e) {
      this.log('radio stream failed', st.name, e.message);
      return new Response('Unreachable', { status: 502 });
    }
    if (!res.ok || !res.body) return new Response('Unreachable', { status: 502 });
    const type = (res.headers.get('content-type') || '').split(';')[0] || 'audio/mpeg';
    if (/mpegurl|x-scpls|text\/html/i.test(type)) { ctl.abort(); return new Response('Not an audio stream', { status: 415 }); }
    const metaint = parseInt(res.headers.get('icy-metaint') || '0', 10);
    const self = this;
    const reader = res.body.getReader();
    // ICY: after every <metaint> bytes of audio comes one length byte (x16) and that much text
    let left = metaint, metaLen = -1, meta = [];
    const body = new ReadableStream({
      async pull(controller) {
        for (;;) {
          const { value, done } = await reader.read().catch(() => ({ done: true }));
          if (done) { controller.close(); return; }
          if (!metaint) { controller.enqueue(value); return; }
          const out = [];
          let i = 0;
          while (i < value.length) {
            if (metaLen > 0) { // inside a metadata block
              const n = Math.min(metaLen, value.length - i);
              meta.push(value.subarray(i, i + n)); i += n; metaLen -= n;
              if (!metaLen) { self.title(uuid, Buffer.concat(meta)); meta = []; metaLen = -1; left = metaint; }
            } else if (left === 0) { // the length byte
              metaLen = value[i++] * 16;
              if (!metaLen) { metaLen = -1; left = metaint; }
            } else {
              const n = Math.min(left, value.length - i);
              out.push(value.subarray(i, i + n)); i += n; left -= n;
            }
          }
          if (out.length) { controller.enqueue(out.length === 1 ? out[0] : Buffer.concat(out)); return; }
        }
      },
      cancel() { ctl.abort(); },
    });
    return new Response(body, { status: 200, headers: { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
  }
  title(uuid, buf) {
    let text = buf.toString('utf8');
    if (text.includes('�')) text = buf.toString('latin1'); // older stations send Latin-1
    const m = /StreamTitle='(.*?)';/s.exec(text.replace(/\0+$/, ''));
    if (!m) return;
    const t = m[1].trim();
    if (this.titles.get(uuid) === t) return;
    this.titles.set(uuid, t);
    this.onTitle({ uuid, title: t });
  }
}

module.exports = { Radio };
