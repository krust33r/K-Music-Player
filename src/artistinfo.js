// Enriched artist pages: what the library cannot tell about an artist, gathered online and cached.
//  - MusicBrainz (open database, no account): origin, active years, members (with their periods
//    and instruments), complete discography by type (studio / live / compilation / EP), links.
//  - Deezer (public API, no account): artist photo, album covers, similar artists with photos.
// Kept 30 days in artists-cache.json (app data folder). "Not found" is kept a day; a network
// error is not kept at all (tried again next time). MusicBrainz asks for at most one request per
// second: its calls go through a queue.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const { UA } = require('./useragent');
const TIMEOUT = 15000;
const TTL = 30 * 24 * 3600e3, RETRY = 24 * 3600e3;
const MB = 'https://musicbrainz.org/ws/2';
const VERSION = 2; // bump when the cached shape changes

// comparable form of a name or title: case, accents, punctuation, bracketed parts
// ("Issues (Deluxe Edition)", "Untitled [Remastered]") and a leading "the" are ignored
function norm(s) {
  const base = String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, 'and');
  const clean = (x) => x.replace(/[^a-z0-9]+/g, ' ').trim().replace(/^the /, '');
  return clean(base.replace(/\s*[([{].*?[)\]}]\s*/g, ' ')) || clean(base); // "[untitled]" stays "untitled"
}
// at most one letter apart (names written with other characters, e.g. Deezer's "KoЯn")
function close(a, b) {
  a = a.replace(/ /g, ''); b = b.replace(/ /g, '');
  if (!a || !b || Math.abs(a.length - b.length) > 1) return false;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length] <= 1;
}
const yearOf = (d) => (d ? parseInt(String(d).slice(0, 4), 10) || null : null);

async function getJson(url, attempt = 0) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT) });
  // busy (503) or too fast (429): wait as long as asked, or longer at each attempt
  if ((res.status === 503 || res.status === 429) && attempt < 2) {
    const asked = parseInt(res.headers.get('retry-after') || '', 10);
    await new Promise((r) => setTimeout(r, Math.min(8000, (asked > 0 ? asked * 1000 : 0) || 2000 * (attempt + 1))));
    return getJson(url, attempt + 1);
  }
  if (!res.ok) { const e = new Error(`${new URL(url).host}: HTTP ${res.status}`); e.status = res.status; throw e; }
  return res.json();
}
// MusicBrainz: one call at a time, 1.1 s apart
let mbChain = Promise.resolve(), mbLast = 0;
function mb(pathAndQuery) {
  const run = async () => {
    for (let attempt = 0; ; attempt++) {
      const wait = mbLast + 1100 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      mbLast = Date.now();
      try { return await getJson(`${MB}${pathAndQuery}${pathAndQuery.includes('?') ? '&' : '?'}fmt=json`); }
      // too fast (503 / 429) or a network hiccup (no status): wait a little more and try again, twice
      catch (e) { if ((e.status === 503 || e.status === 429 || !e.status) && attempt < 2) { mbLast += 1500; continue; } throw e; }
    }
  };
  const p = mbChain.then(run, run);
  mbChain = p.catch(() => {});
  return p;
}

/* ---- MusicBrainz ---- */
// candidates: an exact name (or alias) first, the best scored; otherwise a near-certain match
async function findArtists(name) {
  const q = encodeURIComponent(`artist:"${name.replace(/"/g, '')}"`);
  const { artists = [] } = await mb(`/artist?query=${q}&limit=8`);
  const n = norm(name);
  const exact = artists.filter((a) => norm(a.name) === n || (a.aliases || []).some((x) => norm(x.name) === n)).sort((a, b) => b.score - a.score);
  if (exact.length) return exact.slice(0, 3);
  const sure = artists.find((a) => a.score >= 98);
  return sure ? [sure] : [];
}
// does a discography contain one of the library's albums? (homonyms: two bands called "Nirvana")
// (equal titles, or one containing the other: "Issues" / "Issues Tour Edition")
const overlaps = (titles, owned) => titles.some((t) => { const k = norm(t); return k && [...owned].some((o) => o === k || (o.length >= 4 && k.length >= 4 && (o.includes(k) || k.includes(o)))); });
const ROLE_SKIP = new Set(['original', 'founder', 'additional', 'guest', 'minor']);
function members(relations) {
  const byId = new Map();
  for (const r of relations || []) {
    if (r.type !== 'member of band' || r.direction !== 'backward' || !r.artist) continue;
    const m = byId.get(r.artist.id) || { name: r.artist.name, roles: [], spans: [] };
    for (const a of r.attributes || []) if (!ROLE_SKIP.has(a) && !m.roles.includes(a)) m.roles.push(a);
    m.spans.push([yearOf(r.begin), r.ended ? (yearOf(r.end) ?? -1) : null]); // -1: left, year unknown
    byId.set(r.artist.id, m);
  }
  let list = [...byId.values()].map((m) => ({
    ...m,
    spans: m.spans.filter((x, i, all) => all.findIndex((y) => y[0] === x[0] && y[1] === x[1]) === i).sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0)),
  }));
  // when the line-up is dated, people without any date are touring / session musicians
  if (list.some((m) => m.spans.some((x) => x[0] != null))) list = list.filter((m) => m.spans.some((x) => x[0] != null || x[1] > 0));
  return list;
}
function links(relations, mbid) {
  const out = { musicbrainz: `https://musicbrainz.org/artist/${mbid}` };
  for (const r of relations || []) {
    const url = r.url?.resource;
    if (!url) continue;
    if (r.type === 'official homepage' && !out.official) out.official = url;
    else if (r.type === 'wikidata') out.wikidata = url.split('/').pop();
    else if (r.type === 'wikipedia' && !out.wikipedia) out.wikipedia = url;
    else if (r.type === 'bandcamp') out.bandcamp = url;
    else if (r.type === 'discogs') out.discogs = url;
    const dz = url.match(/deezer\.com\/(?:[a-z]{2}\/)?artist\/(\d+)/);
    if (dz) out.deezer = dz[1];
  }
  return out;
}
async function releaseGroups(mbid) {
  const out = [];
  for (let offset = 0; offset < 400; offset += 100) {
    const r = await mb(`/release-group?artist=${mbid}&type=album|ep&limit=100&offset=${offset}`);
    out.push(...(r['release-groups'] || []));
    if (out.length >= (r['release-group-count'] || 0) || !(r['release-groups'] || []).length) break;
  }
  return out.map((g) => {
    const sec = (g['secondary-types'] || []).map((x) => x.toLowerCase());
    // tabs: studio album / live / compilation / EP; the rest (soundtracks, remixes, demos...) only in "all"
    const kind = sec.includes('live') ? 'live' : sec.includes('compilation') ? 'compilation'
      : sec.length ? 'other' : (g['primary-type'] || '').toLowerCase() === 'ep' ? 'ep' : 'studio';
    return { id: g.id, title: g.title, year: yearOf(g['first-release-date']), kind };
  }).filter((g) => g.year).sort((a, b) => a.year - b.year || a.title.localeCompare(b.title));
}

/* ---- Deezer ---- */
// id: the Deezer artist linked from MusicBrainz (exact); otherwise found by name
async function deezer(name, id) {
  let a = id ? await getJson(`https://api.deezer.com/artist/${id}`).catch(() => null) : null;
  if (!a || a.error) {
    const n = norm(name);
    const { data = [] } = await getJson(`https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=10`);
    a = data.filter((x) => norm(x.name) === n).sort((x, y) => y.nb_fan - x.nb_fan)[0]
      || (data[0] && close(norm(data[0].name), n) ? data[0] : null); // the top result, spelled a little differently
  }
  if (!a) return null;
  let albums = [], url = `https://api.deezer.com/artist/${a.id}/albums?limit=100`;
  for (let i = 0; url && i < 4; i++) { const r = await getJson(url); albums = albums.concat(r.data || []); url = r.next; }
  const related = (await getJson(`https://api.deezer.com/artist/${a.id}/related?limit=12`).catch(() => ({}))).data || [];
  const covers = {};
  for (const al of albums) { const k = norm(al.title); if (k && !covers[k]) covers[k] = al.cover_medium; }
  return {
    byLink: !!id && a.id == id, // found through MusicBrainz's own link (no doubt about who it is)
    titles: albums.map((x) => x.title),
    photo: realPicture(a.picture_xl || a.picture_big),
    covers,
    similar: related.map((r) => ({ name: r.name, picture: r.picture_medium })),
  };
}

// Deezer gives a grey silhouette to artists without a picture (an empty image id in the URL)
const realPicture = (url) => (url && !/\/artist\/\//.test(url) ? url : null);

// Deezer allows ~50 requests / 5 s: photos go two at a time, 250 ms apart
let dzActive = 0, dzLast = 0;
const dzWaiting = [];
function deezerQueue(fn) {
  return new Promise((resolve, reject) => {
    dzWaiting.push({ fn, resolve, reject });
    const pump = () => {
      while (dzActive < 2 && dzWaiting.length) {
        const wait = dzLast + 250 - Date.now();
        if (wait > 0) { setTimeout(pump, wait); return; }
        dzLast = Date.now();
        const job = dzWaiting.shift();
        dzActive++;
        job.fn().then(job.resolve, job.reject).finally(() => { dzActive--; pump(); });
      }
    };
    pump();
  });
}
// the artist's picture, if Deezer has this artist (name, then one of the library's albums)
async function deezerPhoto(name, titles) {
  const n = norm(name);
  const { data = [] } = await getJson(`https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=5`);
  const a = data.filter((x) => norm(x.name) === n).sort((x, y) => y.nb_fan - x.nb_fan)[0]
    || (data[0] && close(norm(data[0].name), n) ? data[0] : null);
  if (!a) return null;
  const owned = new Set(titles.map(norm).filter(Boolean));
  if (owned.size) {
    const { data: albums = [] } = await getJson(`https://api.deezer.com/artist/${a.id}/albums?limit=100`);
    if (!overlaps(albums.map((x) => x.title), owned)) return null; // someone else with the same name
  }
  return realPicture(a.picture_big || a.picture_medium);
}

/* ---- cache + public entry ---- */
class ArtistInfo {
  constructor(dir, log = () => {}) {
    this.file = path.join(dir, 'artists-cache.json');
    this.log = log;
    this.cache = null;
    this.pending = new Map();
  }
  load() {
    if (this.cache) return;
    try { this.cache = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { this.cache = {}; }
  }
  async save() {
    // one write at a time (photos arrive in bursts)
    this.saving = (this.saving || Promise.resolve()).then(async () => {
      const tmp = this.file + '.tmp';
      await fsp.writeFile(tmp, JSON.stringify(this.cache));
      await fsp.rename(tmp, this.file);
    }).catch(() => {});
    return this.saving;
  }
  saveSoon() { clearTimeout(this.saveTimer); this.saveTimer = setTimeout(() => this.save(), 2000); }

  // just the photo, for the artists view (Deezer only: two requests, no MusicBrainz queue).
  // The full data of the artist page has one already when it was visited.
  async photo(name, titles = []) {
    this.load();
    const key = norm(name);
    if (!key) return null;
    if (realPicture(this.cache[key]?.data?.photo)) return this.cache[key].data.photo;
    const pk = `photo:${key}`, hit = this.cache[pk];
    if (hit && Date.now() - hit.at < (hit.url ? TTL : 7 * RETRY)) return realPicture(hit.url); // (older entries may hold Deezer's silhouette)
    let url;
    try { url = await deezerQueue(() => deezerPhoto(name, titles)); } catch { return null; } // offline: not kept
    this.cache[pk] = { at: Date.now(), url };
    this.saveSoon();
    return url;
  }
  // the artist's data (from the cache when fresh), or null when nothing could be found
  get(name, titles = []) {
    this.load();
    const key = norm(name);
    if (!key) return Promise.resolve(null);
    const hit = this.cache[key];
    if (hit && hit.v === VERSION && Date.now() - hit.at < (hit.data ? TTL : RETRY)) return Promise.resolve(hit.data);
    if (this.pending.has(key)) return this.pending.get(key);
    const p = this.fetch(name, titles).then(async (data) => {
      this.cache[key] = { v: VERSION, at: Date.now(), data };
      await this.save().catch(() => {});
      return data;
    }, (e) => {
      this.log('artist info failed', name, e.message);
      return hit?.data ?? null; // offline: an older copy is better than nothing
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, p);
    return p;
  }
  // titles: the library's albums of this artist. An online match is only trusted when its
  // discography contains one of them (homonyms, or an artist the databases do not know)
  async fetch(name, titles) {
    const owned = new Set(titles.map(norm).filter(Boolean));
    let found = null, groups = null;
    for (const c of await findArtists(name)) { // a network error is thrown: nothing kept
      const g = await releaseGroups(c.id);
      if (!owned.size || overlaps(g.map((x) => x.title), owned)) { found = c; groups = g; break; }
    }
    let mbData = {};
    if (found) {
      const a = await mb(`/artist/${found.id}?inc=artist-rels+url-rels`);
      mbData = {
        mbid: found.id,
        type: a.type || null, // Group, Person, Orchestra...
        area: a.area?.name || null,
        country: a.area?.['iso-3166-1-codes']?.[0] || a.country || null, // shown in the interface language
        beginArea: a['begin-area']?.name || null,
        begin: yearOf(a['life-span']?.begin),
        end: a['life-span']?.ended ? yearOf(a['life-span']?.end) : null,
        members: members(a.relations),
        links: links(a.relations, found.id),
        releases: groups,
      };
    }
    let dz = await deezer(name, mbData.links?.deezer).catch(() => null);
    if (dz && !dz.byLink && owned.size && !overlaps(dz.titles, owned)) dz = null; // someone else with the same name
    if (!found && !dz) return null;
    return { name, members: [], releases: [], links: {}, ...mbData, photo: dz?.photo || null, covers: dz?.covers || {}, similar: dz?.similar || [] };
  }
}

module.exports = { ArtistInfo, norm };
