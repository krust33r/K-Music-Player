// Scans music folders, reads tags with music-metadata and keeps an incremental cache.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const AUDIO_EXT = new Set(['.mp3', '.flac', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wav', '.aif', '.aiff', '.webm']);
const COVER_NAMES = ['cover', 'folder', 'front', 'album', 'artwork'];
const IMG_EXT = ['.jpg', '.jpeg', '.png', '.webp'];

let mmPromise = null;
const mm = () => (mmPromise ??= import('music-metadata'));

const sha1 = (v) => crypto.createHash('sha1').update(v).digest('hex');

async function walk(dir, out) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full, out);
    else if (AUDIO_EXT.has(path.extname(e.name).toLowerCase())) out.push(full);
  }
}

const folderCoverCache = new Map();
async function findFolderCover(dir) {
  if (folderCoverCache.has(dir)) return folderCoverCache.get(dir);
  let found = null;
  try {
    const files = await fsp.readdir(dir);
    const lower = files.map((f) => f.toLowerCase());
    outer: for (const n of COVER_NAMES) {
      for (const ext of IMG_EXT) {
        const i = lower.indexOf(n + ext);
        if (i !== -1) { found = path.join(dir, files[i]); break outer; }
      }
    }
    if (!found) {
      const i = lower.findIndex((f) => IMG_EXT.includes(path.extname(f)));
      if (i !== -1) found = path.join(dir, files[i]);
    }
  } catch {}
  folderCoverCache.set(dir, found);
  return found;
}

function first(v) { return Array.isArray(v) ? v[0] : v; }

async function readTrack(file, stat, coversDir) {
  const { parseFile } = await mm();
  let meta;
  try {
    meta = await parseFile(file, { duration: true, skipPostHeaders: true });
  } catch (err) {
    // Damaged audio frames can break the duration scan: retry reading tags only
    // (the real duration is picked up by the player once the file is played).
    console.warn('[scan] tags only for', file, '-', err.message);
    try {
      meta = await parseFile(file, { duration: false, skipPostHeaders: true });
    } catch {
      meta = { common: {}, format: {} }; // unreadable tags: fall back to the folder structure
      const parts = file.split(path.sep);
      const folder = parts.at(-2) || '';
      const name = path.basename(file, path.extname(file));
      const yearMatch = /^(\d{4})\s*-\s*/.exec(folder);
      const trackMatch = /^(\d{1,3})\s*[-.]?\s*(.+)$/.exec(name);
      meta.common.album = folder.replace(/^\d{4}\s*-\s*/, '');
      meta.common.artist = parts.at(-3);
      if (yearMatch) meta.common.year = +yearMatch[1];
      if (trackMatch) { meta.common.trackNumber = +trackMatch[1]; meta.common.title = trackMatch[2]; }
    }
  }
  const c = meta.common;
  const f = meta.format;

  let cover = null;
  const pic = c.picture && c.picture[0];
  if (pic && pic.data && pic.data.length) {
    const hash = sha1(pic.data);
    const ext = /png/i.test(pic.format) ? '.png' : '.jpg';
    const dest = path.join(coversDir, hash + ext);
    if (!fs.existsSync(dest)) await fsp.writeFile(dest, pic.data);
    cover = dest;
  } else {
    cover = await findFolderCover(path.dirname(file));
  }

  const base = path.basename(file, path.extname(file));
  // Some taggers write the ID3v2.2 frame name "TP1" inside ID3v2.3/2.4 tags instead of "TPE1":
  // music-metadata ignores it, so read it from the native frames. Last resort: the album artist.
  const nativeArtist = Object.values(meta.native || {}).flat()
    .find((f) => /^(TP1|TPE1)\s*$/.test(f.id) && typeof f.value === 'string' && f.value.trim())?.value.trim();
  const artist = c.artist || (c.artists && c.artists.join(', ')) || nativeArtist || c.albumArtist || 'Artiste inconnu';
  // music-metadata v13 field names, with fallbacks for the older ones.
  const genres = c.genres || c.genre || [];
  const comment = first(c.comments || c.comment);
  const yearOf = (d) => (d ? parseInt(String(d).slice(0, 4), 10) || null : null);
  return {
    id: sha1(file).slice(0, 16),
    path: file,
    mtime: stat.mtimeMs,
    size: stat.size,
    added: fileDate(stat),
    title: c.title || base,
    artist,
    albumArtist: c.albumArtist || c.albumartist || (c.compilation ? 'Artistes divers' : artist),
    album: c.album || 'Album inconnu',
    year: c.originalYear || yearOf(c.originalDate) || c.year || yearOf(c.date),
    releaseYear: c.year || yearOf(c.date),
    date: c.originalDate || c.date || null,
    genre: genres.flatMap((g) => String(g).split(/[;/,]/)).map((g) => g.trim()).filter(Boolean),
    track: c.trackNumber ?? c.track?.no ?? null,
    trackOf: c.trackTotal ?? c.track?.of ?? null,
    disc: c.discNumber ?? c.disk?.no ?? 1,
    discOf: c.discTotal ?? c.disk?.of ?? null,
    composer: first(c.composers || c.composer) || null,
    label: first(c.labels || c.label) || null,
    compilation: !!c.compilation,
    bpm: c.bpm || null,
    key: c.key || null,
    comment: typeof comment === 'string' ? comment : comment?.text ?? null,
    duration: f.duration || 0,
    codec: f.codec || f.container || path.extname(file).slice(1).toUpperCase(),
    container: f.container || null,
    lossless: !!f.lossless,
    bitrate: f.bitrate ? Math.round(f.bitrate / 1000) : null,
    sampleRate: f.sampleRate || null,
    bitDepth: f.bitsPerSample || null,
    channels: f.numberOfChannels || null,
    cover,
  };
}

async function scan(roots, previous, coversDir, onProgress) {
  await fsp.mkdir(coversDir, { recursive: true });
  folderCoverCache.clear();
  const prevByPath = new Map(previous.map((t) => [t.path, t]));
  const files = [];
  for (const r of roots) await walk(r, files);

  const result = [];
  let done = 0;
  const total = files.length;
  const queue = files.slice();
  const worker = async () => {
    while (queue.length) {
      const file = queue.shift();
      try {
        const stat = await fsp.stat(file);
        const prev = prevByPath.get(file);
        if (prev && prev.mtime === stat.mtimeMs && prev.size === stat.size) {
          prev.added = Math.min(prev.added || Infinity, fileDate(stat)); // libraries scanned before the file dates were used
          result.push(prev);
        } else {
          const t = await readTrack(file, stat, coversDir);
          if (prev) t.added = Math.min(prev.added || Infinity, t.added);
          result.push(t);
        }
      } catch (err) {
        console.warn('[scan] skipped', file, err.message);
      }
      done++;
      if (done % 25 === 0 || done === total) onProgress?.({ done, total });
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return result;
}

// When a file arrived in the library: the older of its creation and modification dates (a copy
// gets a new creation date but keeps its modification date; a tag edit changes the modification
// date but not the creation one), never later than now.
function fileDate(stat) {
  const d = [stat.birthtimeMs, stat.mtimeMs].filter((x) => x > 0);
  return Math.min(Date.now(), ...d);
}

// Re-reads a few files after their tags were edited (keeps their "added" date).
async function rereadFiles(paths, previous, coversDir) {
  folderCoverCache.clear();
  const prevByPath = new Map(previous.map((t) => [t.path, t]));
  const out = [];
  for (const file of paths) {
    try {
      const t = await readTrack(file, await fsp.stat(file), coversDir);
      const prev = prevByPath.get(file);
      if (prev) t.added = Math.min(prev.added || Infinity, t.added);
      out.push(t);
    } catch (err) {
      console.warn('[reread] failed', file, err.message);
      if (prevByPath.has(file)) out.push(prevByPath.get(file));
    }
  }
  return out;
}

module.exports = { scan, rereadFiles };
