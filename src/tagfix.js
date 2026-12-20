// Per-album metadata fixing: search online sources, write chosen tags/cover, backup & restore.
// Sources (free, no API key): MusicBrainz + Cover Art Archive, iTunes Search, Deezer.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { File, Picture, PictureType, ByteVector } = require('node-taglib-sharp');

const { UA } = require('./useragent');
const TIMEOUT = 12000;

async function getJson(url, headers = {}, attempt = 0) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(TIMEOUT) });
  // MusicBrainz allows ~1 request/second and answers 503 when exceeded (or when it is busy):
  // wait as long as it asks (Retry-After), or longer at each attempt, then try again
  if ((res.status === 503 || res.status === 429) && attempt < 3) {
    const asked = parseInt(res.headers.get('retry-after') || '', 10);
    await new Promise((r) => setTimeout(r, Math.min(8000, (asked > 0 ? asked * 1000 : 0) || 1500 * (attempt + 1))));
    return getJson(url, headers, attempt + 1);
  }
  if (!res.ok) throw new Error(`${new URL(url).host}: HTTP ${res.status}`);
  return res.json();
}
const yearOf = (d) => (d ? parseInt(String(d).slice(0, 4), 10) || null : null);
const firstNonEmpty = (...v) => v.find((x) => x != null && x !== '') ?? null;

/* ------------------------------------------------------------------ search */

async function searchMusicBrainz(artist, album) {
  const esc = (s) => s.replace(/(["\\])/g, '\\$1');
  const q = `release:"${esc(album)}"` + (artist ? ` AND artist:"${esc(artist)}"` : '');
  const data = await getJson(`https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(q)}&fmt=json&limit=10`);
  return (data.releases || []).map((r) => ({
    source: 'musicbrainz',
    id: r.id,
    title: r.title,
    artist: (r['artist-credit'] || []).map((c) => c.name + (c.joinphrase || '')).join(''),
    year: yearOf(r.date),
    trackCount: r['track-count'] || null,
    country: r.country || null,
    label: r['label-info']?.[0]?.label?.name || null,
    format: [...new Set((r.media || []).map((m) => m.format).filter(Boolean))].join(' + ') || null,
    type: r['release-group']?.['primary-type'] || null,
    thumb: `https://coverartarchive.org/release/${r.id}/front-250`,
    cover: `https://coverartarchive.org/release/${r.id}/front-1200`,
    score: r.score,
  }));
}

async function searchItunes(artist, album) {
  const term = `${artist} ${album}`.trim();
  const data = await getJson(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=album&limit=10`);
  return (data.results || []).map((r) => ({
    source: 'itunes',
    id: String(r.collectionId),
    title: r.collectionName,
    artist: r.artistName,
    year: yearOf(r.releaseDate),
    trackCount: r.trackCount || null,
    country: r.country || null,
    label: r.copyright ? r.copyright.replace(/^[℗©]\s*\d{4}\s*/, '') : null,
    genre: r.primaryGenreName || null,
    thumb: r.artworkUrl100?.replace('100x100bb', '300x300bb'),
    cover: r.artworkUrl100?.replace('100x100bb', '1400x1400bb'),
  }));
}

async function searchDeezer(artist, album) {
  const q = artist ? `artist:"${artist}" album:"${album}"` : album;
  let data = await getJson(`https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=10`);
  // the precise search misses some albums that the plain one finds (e.g. Anaal Nathrakh, Vanitas)
  if (!data.data?.length && artist) data = await getJson(`https://api.deezer.com/search/album?q=${encodeURIComponent(`${artist} ${album}`)}&limit=10`);
  return (data.data || []).map((r) => ({
    source: 'deezer',
    id: String(r.id),
    title: r.title,
    artist: r.artist?.name,
    year: null,
    trackCount: r.nb_tracks || null,
    type: r.record_type || null,
    thumb: r.cover_medium,
    cover: r.cover_xl,
  }));
}

// Runs every source in parallel; a failing source just reports its error.
async function search(artist, album) {
  const sources = { musicbrainz: searchMusicBrainz, itunes: searchItunes, deezer: searchDeezer };
  const out = { results: [], errors: {} };
  await Promise.all(Object.entries(sources).map(async ([name, fn]) => {
    try { out.results.push(...(await fn(artist, album))); } catch (e) { out.errors[name] = e.message; }
  }));
  return out;
}

/* ----------------------------------------------------------- release details */

async function releaseMusicBrainz(id) {
  const r = await getJson(`https://musicbrainz.org/ws/2/release/${id}?inc=recordings+labels+genres+artist-credits+release-groups&fmt=json`);
  const credit = (ac) => (ac || []).map((c) => c.name + (c.joinphrase || '')).join('');
  const tracks = [];
  (r.media || []).forEach((m, di) => (m.tracks || []).forEach((t) => tracks.push({
    disc: m.position || di + 1,
    track: t.position,
    title: t.title,
    artist: credit(t['artist-credit']) || null,
    duration: t.length ? t.length / 1000 : null,
  })));
  const genres = (r.genres || []).sort((a, b) => b.count - a.count).map((g) => cap(g.name));
  return {
    title: r.title,
    artist: credit(r['artist-credit']),
    year: yearOf(r['release-group']?.['first-release-date']) || yearOf(r.date),
    genre: genres[0] || null,
    label: r['label-info']?.[0]?.label?.name || null,
    discCount: (r.media || []).length || 1,
    tracks,
  };
}

async function releaseItunes(id) {
  const data = await getJson(`https://itunes.apple.com/lookup?id=${encodeURIComponent(id)}&entity=song`);
  const coll = data.results.find((x) => x.wrapperType === 'collection') || {};
  const songs = data.results.filter((x) => x.wrapperType === 'track');
  return {
    title: coll.collectionName,
    artist: coll.artistName,
    year: yearOf(coll.releaseDate),
    genre: coll.primaryGenreName || null,
    label: coll.copyright ? coll.copyright.replace(/^[℗©]\s*\d{4}\s*/, '') : null,
    discCount: Math.max(1, ...songs.map((s) => s.discCount || 1)),
    tracks: songs.map((s) => ({ disc: s.discNumber || 1, track: s.trackNumber, title: s.trackName, artist: s.artistName, duration: s.trackTimeMillis ? s.trackTimeMillis / 1000 : null })),
  };
}

async function releaseDeezer(id) {
  const a = await getJson(`https://api.deezer.com/album/${encodeURIComponent(id)}`);
  let list = a.tracks?.data || [];
  // the album endpoint lists tracks in order but without disc numbers
  return {
    title: a.title,
    artist: a.artist?.name,
    year: yearOf(a.release_date),
    genre: a.genres?.data?.[0]?.name || null,
    label: a.label || null,
    discCount: 1,
    tracks: list.map((t, i) => ({ disc: 1, track: i + 1, title: t.title, artist: t.artist?.name, duration: t.duration || null })),
  };
}

const cap = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());

async function release(source, id) {
  const fn = { musicbrainz: releaseMusicBrainz, itunes: releaseItunes, deezer: releaseDeezer }[source];
  if (!fn) throw new Error('source inconnue');
  return fn(id);
}

/* ------------------------------------------------------------------- covers */

async function downloadImage(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000), redirect: 'follow' });
  if (!res.ok) throw new Error(`Pochette introuvable (HTTP ${res.status})`);
  const type = res.headers.get('content-type') || '';
  if (!/^image\/(jpeg|png|webp)/.test(type)) throw new Error('Le fichier téléchargé n\'est pas une image');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 25 * 1024 * 1024) throw new Error('Pochette trop lourde');
  return { data: buf, mime: type.split(';')[0] };
}
async function readLocalImage(file) {
  const ext = path.extname(file).toLowerCase();
  const mime = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }[ext];
  if (!mime) throw new Error('Format d\'image non pris en charge');
  return { data: await fsp.readFile(file), mime };
}

/* ------------------------------------------------------- write / backup / restore */

const albumKey = (paths) => crypto.createHash('sha1').update([...paths].sort().join('\n')).digest('hex').slice(0, 20);
const isFront = (p) => p.type === PictureType.FrontCover || p.type === PictureType.Other;

function snapshot(file) {
  const f = File.createFromPath(file);
  try {
    const t = f.tag;
    return {
      path: file,
      tags: {
        title: t.title ?? null, album: t.album ?? null, albumArtists: [...(t.albumArtists || [])], performers: [...(t.performers || [])],
        year: t.year || 0, genres: [...(t.genres || [])], track: t.track || 0, trackCount: t.trackCount || 0,
        disc: t.disc || 0, discCount: t.discCount || 0, publisher: t.publisher ?? null,
      },
      pictures: (t.pictures || []).map((p) => ({ type: p.type, mime: p.mimeType, description: p.description, data: Buffer.from(p.data.toByteArray()).toString('base64') })),
    };
  } finally { f.dispose(); }
}

function makePicture(data, mime, type = PictureType.FrontCover, description = '') {
  const pic = Picture.fromData(ByteVector.fromByteArray(data));
  pic.type = type;
  if (mime) pic.mimeType = mime;
  pic.description = description || '';
  return pic;
}

// fields: only the keys present are written (unchecked fields are never touched)
function writeFile(file, fields, cover) {
  const f = File.createFromPath(file);
  try {
    const t = f.tag;
    if ('title' in fields) t.title = fields.title;
    if ('album' in fields) t.album = fields.album;
    if ('albumArtist' in fields) t.albumArtists = fields.albumArtist ? [fields.albumArtist] : [];
    if ('artist' in fields) t.performers = fields.artist ? [fields.artist] : [];
    if ('year' in fields) t.year = Number(fields.year) || 0;
    if ('genre' in fields) t.genres = fields.genre ? [fields.genre] : [];
    if ('label' in fields) t.publisher = fields.label || undefined;
    if ('track' in fields) t.track = Number(fields.track) || 0;
    if ('trackCount' in fields) t.trackCount = Number(fields.trackCount) || 0;
    if ('disc' in fields) t.disc = Number(fields.disc) || 0;
    if ('discCount' in fields) t.discCount = Number(fields.discCount) || 0;
    if (cover) {
      // replace the front cover only; back covers, booklets etc. are kept
      const others = (t.pictures || []).filter((p) => !isFront(p));
      t.pictures = [makePicture(cover.data, cover.mime), ...others];
    }
    f.save();
  } finally { f.dispose(); }
}

class TagFixer {
  constructor(dataDir) { this.dir = path.join(dataDir, 'tag-backups'); }

  backupFile(paths) { return path.join(this.dir, albumKey(paths) + '.json'); }
  hasBackup(paths) {
    const file = this.backupFile(paths);
    if (!fs.existsSync(file)) return null;
    try { return { created: JSON.parse(fs.readFileSync(file, 'utf8')).created }; } catch { return null; }
  }

  // writes: [{ path, fields }]; cover: { url } | { file } | null
  async apply(writes, cover, onProgress) {
    const img = cover?.url ? await downloadImage(cover.url) : cover?.file ? await readLocalImage(cover.file) : null;
    const paths = writes.map((w) => w.path);
    // 1. backup the current state of every file of the album
    await fsp.mkdir(this.dir, { recursive: true });
    const backup = { created: Date.now(), files: paths.map(snapshot) };
    await fsp.writeFile(this.backupFile(paths), JSON.stringify(backup));
    // 2. write
    const errors = [];
    for (let i = 0; i < writes.length; i++) {
      const w = writes[i];
      try {
        if (Object.keys(w.fields).length || img) writeFile(w.path, w.fields, img);
      } catch (e) { errors.push(`${path.basename(w.path)} : ${e.message}`); }
      onProgress?.(i + 1, writes.length);
    }
    return { errors };
  }

  async restore(paths) {
    const file = this.backupFile(paths);
    const backup = JSON.parse(await fsp.readFile(file, 'utf8'));
    const errors = [];
    for (const entry of backup.files) {
      try {
        const f = File.createFromPath(entry.path);
        try {
          const t = f.tag, s = entry.tags;
          t.title = s.title ?? undefined; t.album = s.album ?? undefined;
          t.albumArtists = s.albumArtists; t.performers = s.performers;
          t.year = s.year; t.genres = s.genres; t.track = s.track; t.trackCount = s.trackCount;
          t.disc = s.disc; t.discCount = s.discCount; t.publisher = s.publisher ?? undefined;
          t.pictures = entry.pictures.map((p) => makePicture(Buffer.from(p.data, 'base64'), p.mime, p.type, p.description));
          f.save();
        } finally { f.dispose(); }
      } catch (e) { errors.push(`${path.basename(entry.path)} : ${e.message}`); }
    }
    await fsp.unlink(file).catch(() => {});
    return { errors, paths: backup.files.map((f) => f.path) };
  }
}

module.exports = { search, release, TagFixer, readLocalImage, firstNonEmpty, writeFile };
