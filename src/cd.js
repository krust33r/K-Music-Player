// Audio CDs: detection, identification (MusicBrainz disc ID), playback and secure ripping.
//  - vendor/cdda.exe (native/cdda.cs): drive list, table of contents, raw audio reads for playback.
//  - vendor/cyanrip.exe (LGPL-2.1): secure rip (paranoia re-reads, AccurateRip check) to FLAC / MP3.
// The rip goes to a temporary folder of the app data first (the library watcher never sees half
// files); the app then writes the tags and the cover and moves each file to its final name.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { Readable } = require('stream');
const tagfix = require('./tagfix');

const UA = 'KMusicPlayer/0.1 (desktop music player)';
const SECTOR = 2352;
const WAV_HEADER = 44;

/* ---------------------------------------------------------------- helpers */

function vendorDir(app) {
  return app.isPackaged ? path.join(process.resourcesPath, 'vendor') : path.join(__dirname, '..', 'vendor');
}
function run(exe, args, timeout = 30000) {
  return new Promise((resolve, reject) => {
    execFile(exe, args, { timeout, windowsHide: true, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim()));
      else resolve(stdout);
    });
  });
}
const yearOf = (d) => (d ? parseInt(String(d).slice(0, 4), 10) || null : null);
const credit = (ac) => (ac || []).map((c) => c.name + (c.joinphrase || '')).join('');

// MusicBrainz disc ID: SHA-1 of the TOC in hexadecimal, in a URL-safe base 64
// (https://musicbrainz.org/doc/Disc_ID_Calculation)
function discId(first, last, leadout, offsets) {
  const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0');
  let s = hex(first, 2) + hex(last, 2) + hex(leadout, 8);
  for (let i = 0; i < 99; i++) s += hex(offsets[i] || 0, 8);
  return crypto.createHash('sha1').update(s, 'ascii').digest('base64').replace(/\+/g, '.').replace(/\//g, '_').replace(/=/g, '-');
}

// Audio part of a TOC. On an enhanced CD (audio then a data session) the audio session ends
// 11 400 sectors before the data track (the gap between the two sessions).
function audioLayout(toc) {
  const audio = toc.tracks.filter((t) => t.audio);
  if (!audio.length) return null;
  const lastAudio = audio[audio.length - 1];
  const after = toc.tracks.find((t) => t.n === lastAudio.n + 1);
  const end = after && !after.audio ? after.lba - 11400 : toc.leadout;
  const tracks = audio.map((t, i) => {
    const stop = i + 1 < audio.length ? audio[i + 1].lba : end;
    return { n: t.n, lba: t.lba, sectors: stop - t.lba, duration: (stop - t.lba) / 75 };
  });
  const first = audio[0].n, last = lastAudio.n;
  const offsets = tracks.map((t) => t.lba + 150);
  return {
    first, last, leadout: end + 150, tracks,
    id: discId(first, last, end + 150, offsets),
    toc: [first, last, end + 150, ...offsets].join('+'),
  };
}

/* ------------------------------------------------------------- the module */

class CdManager {
  constructor({ app, dataDir, log, onChange, onRipProgress }) {
    this.app = app;
    this.dir = dataDir;
    this.log = log || (() => {});
    this.onChange = onChange || (() => {});
    this.onRipProgress = onRipProgress || (() => {});
    this.vendor = vendorDir(app);
    this.cdda = path.join(this.vendor, 'cdda.exe');
    this.cyanrip = path.join(this.vendor, 'cyanrip.exe');
    this.state = { available: fs.existsSync(this.cdda), drives: [], disc: null, ripping: null };
    this.discsFile = path.join(dataDir, 'cd-discs.json');   // metadata per disc ID (with the user's edits)
    this.drivesFile = path.join(dataDir, 'cd-drives.json'); // read offset per drive model
    this.coversDir = path.join(dataDir, 'cd-covers');
    this.discs = this.readJson(this.discsFile, {});
    this.offsets = this.readJson(this.drivesFile, {});
    this.streams = new Set();
    this.checking = null;
    // leftovers of an import interrupted by closing the app
    fsp.rm(path.join(dataDir, 'cd-rip'), { recursive: true, force: true }).catch(() => {});
  }
  readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
  saveJson(file, data) { fsp.writeFile(file, JSON.stringify(data, null, 1)).catch(() => {}); }

  /* ---- detection ---- */
  // Called at launch and whenever Windows signals a device change (disc inserted or removed).
  check() {
    if (!this.state.available) return Promise.resolve(this.state);
    if (this.checking) { this.recheck = true; return this.checking; }
    this.checking = (async () => {
      try {
        const drives = JSON.parse(await run(this.cdda, ['drives']));
        this.state.drives = drives;
        let disc = null;
        for (const d of drives.filter((x) => x.ready)) {
          try {
            const layout = audioLayout(JSON.parse(await run(this.cdda, ['toc', d.drive])));
            if (layout) { disc = { drive: d.drive, ...layout }; break; }
          } catch { /* data disc, or the drive is still spinning up */ }
        }
        const prev = this.state.disc;
        if (disc && prev && prev.id === disc.id && prev.drive === disc.drive) return this.state; // unchanged
        if (!disc && this.state.ripping) return this.state; // cyanrip holds the drive: reads fail meanwhile
        this.state.disc = disc ? { ...disc, meta: this.discs[disc.id]?.meta || null, lookup: 'pending' } : null;
        this.log('cd', disc ? `disc ${disc.id} in ${disc.drive} (${disc.tracks.length} tracks)` : 'no disc');
        this.onChange(this.publicState());
        if (disc) this.identify(disc.id).catch(() => {});
      } catch (e) {
        this.log('cd check failed', e.message);
      } finally {
        this.checking = null;
        if (this.recheck) { this.recheck = false; setTimeout(() => this.check(), 500); }
      }
      return this.state;
    })();
    return this.checking;
  }
  // a disc takes a few seconds to spin up after insertion: several checks in a row
  checkSoon() {
    clearTimeout(this.soon);
    let n = 0;
    const tick = () => { this.check().finally(() => { if (++n < 4) this.soon = setTimeout(tick, 2500); }); };
    this.soon = setTimeout(tick, 800);
  }

  publicState() {
    const d = this.state.disc;
    return {
      available: this.state.available,
      rippable: fs.existsSync(this.cyanrip),
      ripping: this.state.ripping,
      disc: d && {
        id: d.id, drive: d.drive, lookup: d.lookup, releases: d.releases || [],
        tracks: d.tracks.map((t) => ({ n: t.n, duration: t.duration })),
        meta: d.meta, cover: this.coverFile(d.id),
      },
    };
  }

  /* ---- identification ---- */
  // one file per disc, renamed at each change (thumbnails are cached by path)
  coverFile(id) {
    const base = id.replace(/[^\w.-]/g, '_') + '-';
    try {
      const f = fs.readdirSync(this.coversDir).filter((x) => x.startsWith(base)).sort().pop();
      return f ? path.join(this.coversDir, f) : null;
    } catch { return null; }
  }
  async writeCover(id, buf) {
    const old = this.coverFile(id);
    await fsp.mkdir(this.coversDir, { recursive: true });
    await fsp.writeFile(path.join(this.coversDir, `${id.replace(/[^\w.-]/g, '_')}-${Date.now()}.jpg`), buf);
    if (old) await fsp.unlink(old).catch(() => {});
  }
  async identify(id, releaseId = null) {
    const disc = this.state.disc;
    if (!disc || disc.id !== id) return;
    const stored = this.discs[id];
    // the user's own edits (or a previous lookup) are kept as they are
    if (stored?.meta && !releaseId) {
      disc.meta = stored.meta;
      disc.releases = stored.releases || [];
      disc.lookup = 'done';
      this.onChange(this.publicState());
      if (!this.coverFile(id)) this.fetchCover(id, stored.meta).catch(() => {});
      return;
    }
    let releases = stored?.raw;
    try {
      if (!releases) {
        const url = `https://musicbrainz.org/ws/2/discid/${encodeURIComponent(id)}?toc=${disc.toc}&inc=artist-credits+recordings+release-groups+labels+genres&fmt=json`;
        for (let attempt = 0; attempt < 3 && !releases; attempt++) {
          const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
          if (res.status === 404) { releases = []; break; }
          if (res.status === 503 || res.status === 429) { await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); continue; }
          if (!res.ok) throw new Error(`MusicBrainz: HTTP ${res.status}`);
          releases = (await res.json()).releases || [];
        }
        if (!releases) throw new Error('MusicBrainz indisponible');
      }
    } catch (e) {
      this.log('cd lookup failed', e.message);
      if (this.state.disc?.id === id) {
        disc.lookup = 'offline';
        disc.meta ||= this.blankMeta(disc);
        this.onChange(this.publicState());
      }
      return;
    }
    if (this.state.disc?.id !== id) return;
    const list = releases.map((r) => ({
      id: r.id, title: r.title, artist: credit(r['artist-credit']), year: yearOf(r.date), country: r.country || null,
      label: r['label-info']?.[0]?.label?.name || null, barcode: r.barcode || null,
    }));
    const chosen = releases.find((r) => r.id === releaseId) || releases[0];
    disc.releases = list;
    disc.meta = chosen ? this.metaFrom(chosen, disc) : this.blankMeta(disc);
    disc.lookup = chosen ? 'done' : 'unknown';
    this.discs[id] = { meta: disc.meta, releases: list, raw: releases, at: Date.now() };
    this.saveJson(this.discsFile, this.discs);
    this.onChange(this.publicState());
    if (chosen) await this.fetchCover(id, disc.meta, chosen, !!releaseId).catch((e) => this.log('cd cover', e.message));
  }
  blankMeta(disc) {
    return {
      releaseId: null, title: '', artist: '', year: null, genre: '', label: '', disc: 1, discCount: 1,
      tracks: disc.tracks.map((t) => ({ n: t.n, title: '', artist: '' })),
    };
  }
  metaFrom(r, disc) {
    // the medium of the release that holds this disc (several CDs: the right one)
    const media = r.media || [];
    const medium = media.find((m) => (m.discs || []).some((d) => d.id === disc.id))
      || media.find((m) => (m['track-count'] || m.tracks?.length) === disc.tracks.length) || media[0] || {};
    const albumArtist = credit(r['artist-credit']);
    const genres = [...(r.genres || []), ...(r['release-group']?.genres || [])].sort((a, b) => b.count - a.count);
    return {
      releaseId: r.id,
      title: r.title || '',
      artist: albumArtist,
      year: yearOf(r['release-group']?.['first-release-date']) || yearOf(r.date),
      genre: genres[0] ? genres[0].name.replace(/\b\w/g, (c) => c.toUpperCase()) : '',
      label: r['label-info']?.[0]?.label?.name || '',
      disc: medium.position || 1,
      discCount: media.length || 1,
      hasArt: !!r['cover-art-archive']?.front,
      tracks: disc.tracks.map((t, i) => {
        const mt = medium.tracks?.[i];
        const artist = mt ? credit(mt['artist-credit']) : '';
        return { n: t.n, title: mt?.title || '', artist: artist && artist !== albumArtist ? artist : '' };
      }),
    };
  }
  // Cover Art Archive first; otherwise the same album on Apple Music or Deezer (like the tag fixer)
  async fetchCover(id, meta, release = null, replace = false) {
    if (this.coverFile(id) && !replace) return;
    const urls = [];
    if (meta.releaseId && (release ? release['cover-art-archive']?.front : meta.hasArt !== false)) urls.push(`https://coverartarchive.org/release/${meta.releaseId}/front-1200`);
    if (meta.title) {
      try {
        const found = await tagfix.search(meta.artist, meta.title);
        const n = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '');
        const same = found.results.filter((r) => r.cover && r.source !== 'musicbrainz' && n(r.title).startsWith(n(meta.title)) && (!meta.artist || n(r.artist) === n(meta.artist)));
        urls.push(...same.sort((a, b) => (a.source === 'itunes' ? 0 : 1) - (b.source === 'itunes' ? 0 : 1)).map((r) => r.cover));
      } catch { /* no fallback */ }
    }
    for (const url of urls) {
      try {
        const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000), redirect: 'follow' });
        if (!res.ok || !/^image\//.test(res.headers.get('content-type') || '')) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        await this.writeCover(id, buf);
        if (this.state.disc?.id === id) this.onChange(this.publicState());
        return;
      } catch { /* next source */ }
    }
  }
  async setCover(id, file) {
    const img = await tagfix.readLocalImage(file);
    await this.writeCover(id, img.data);
    this.onChange(this.publicState());
  }
  // edits from the CD page (title, artist, year, genre, track titles): kept for this disc
  saveMeta(id, meta) {
    const disc = this.state.disc;
    if (!disc || disc.id !== id) return this.publicState();
    disc.meta = { ...disc.meta, ...meta, tracks: disc.tracks.map((t, i) => ({ n: t.n, title: meta.tracks?.[i]?.title ?? disc.meta?.tracks?.[i]?.title ?? '', artist: meta.tracks?.[i]?.artist ?? disc.meta?.tracks?.[i]?.artist ?? '' })) };
    this.discs[id] = { ...(this.discs[id] || {}), meta: disc.meta, releases: disc.releases || [] };
    this.saveJson(this.discsFile, this.discs);
    this.onChange(this.publicState());
    return this.publicState();
  }
  async chooseRelease(id, releaseId) {
    await this.identify(id, releaseId);
    return this.publicState();
  }

  /* ---- playback: kmp://media/cdda/<drive>/<track> as a WAV stream with range support ---- */
  isCdPath(p) { return /^cdda\/[A-Z]:\/\d+$/i.test(p); }
  stream(p, rangeHeader) {
    const disc = this.state.disc;
    const [, drive, n] = /^cdda\/([A-Z]:)\/(\d+)$/i.exec(p);
    if (this.state.ripping) return new Response('Busy', { status: 503 });
    const t = disc && disc.drive.toUpperCase() === drive.toUpperCase() && disc.tracks.find((x) => x.n === +n);
    if (!t) return new Response('Not found', { status: 404 });
    const dataSize = t.sectors * SECTOR, total = WAV_HEADER + dataSize;
    const m = rangeHeader && /bytes=(\d*)-(\d*)/.exec(rangeHeader);
    const start = m && m[1] ? +m[1] : 0;
    const end = m && m[2] ? Math.min(+m[2], total - 1) : total - 1;
    if (start >= total) return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
    const header = Buffer.alloc(WAV_HEADER);
    header.write('RIFF', 0); header.writeUInt32LE(total - 8, 4); header.write('WAVE', 8);
    header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(2, 22);
    header.writeUInt32LE(44100, 24); header.writeUInt32LE(176400, 28); header.writeUInt16LE(4, 32); header.writeUInt16LE(16, 34);
    header.write('data', 36); header.writeUInt32LE(dataSize, 40);
    const self = this;
    async function* body() {
      let pos = start;
      if (pos < WAV_HEADER) { const part = header.subarray(pos, Math.min(WAV_HEADER, end + 1)); yield part; pos += part.length; }
      if (pos > end) return;
      const off = pos - WAV_HEADER, last = end - WAV_HEADER;
      const s0 = Math.floor(off / SECTOR), s1 = Math.floor(last / SECTOR);
      let skip = off - s0 * SECTOR, left = end - pos + 1;
      const child = spawn(self.cdda, ['read', drive, String(t.lba + s0), String(s1 - s0 + 1)], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      self.streams.add(child);
      try {
        for await (let chunk of child.stdout) {
          if (skip) { const k = Math.min(skip, chunk.length); chunk = chunk.subarray(k); skip -= k; }
          if (chunk.length > left) chunk = chunk.subarray(0, left);
          if (chunk.length) { left -= chunk.length; yield chunk; }
          if (!left) break;
        }
      } finally {
        self.streams.delete(child);
        if (child.exitCode == null) child.kill();
      }
    }
    const headers = { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Content-Length': String(end - start + 1) };
    const stream = Readable.toWeb(Readable.from(body()));
    if (m) return new Response(stream, { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${total}` } });
    return new Response(stream, { status: 200, headers });
  }
  stopStreams() { for (const c of this.streams) c.kill(); this.streams.clear(); }

  async eject() {
    const d = this.state.disc?.drive || this.state.drives.find((x) => x.ready)?.drive || this.state.drives[0]?.drive;
    if (!d) return;
    this.stopStreams();
    await run(this.cdda, ['eject', d]).catch((e) => this.log('cd eject', e.message));
    this.checkSoon();
  }

  /* ---- ripping ---- */
  driveModel() { return this.state.disc?.drive || ''; }
  // read offset of the drive: measured once by cyanrip (needs a disc known to AccurateRip), then kept
  async findOffset(drive, model) {
    if (this.offsets[model] != null) return this.offsets[model];
    this.progress({ phase: 'offset' });
    const out = await new Promise((resolve) => {
      const p = spawn(this.cyanrip, ['-d', drive, '-N', '-f'], { windowsHide: true, cwd: this.dir });
      this.ripChild = p;
      let text = '';
      p.stdout.on('data', (d) => { text += d; });
      p.stderr.on('data', (d) => { text += d; });
      p.on('close', () => resolve(text));
      p.on('error', () => resolve(text));
    });
    const m = /Drive offset of ([+-]?\d+) found/.exec(out);
    if (!m) return null; // disc unknown to AccurateRip: the rip goes on without offset correction
    this.offsets[model] = +m[1];
    this.saveJson(this.drivesFile, this.offsets);
    return +m[1];
  }
  progress(p) {
    this.state.ripping = { ...(this.state.ripping || {}), ...p };
    this.onRipProgress(this.state.ripping);
  }
  cancelRip() {
    if (!this.state.ripping) return;
    this.cancelled = true;
    try { this.ripChild?.kill(); } catch {}
  }

  // opts: { format: 'flac' | 'mp3', bitrate, root, template, eject }
  async rip(opts) {
    const disc = this.state.disc;
    if (!disc) throw new Error('Aucun CD');
    if (this.state.ripping) throw new Error('Import déjà en cours');
    if (!fs.existsSync(this.cyanrip)) throw new Error('cyanrip est introuvable');
    const meta = disc.meta || this.blankMeta(disc);
    this.cancelled = false;
    this.stopStreams();
    const total = disc.tracks.reduce((s, t) => s + t.duration, 0);
    this.state.ripping = { id: disc.id, phase: 'start', track: null, percent: 0, tracks: {} };
    this.onRipProgress(this.state.ripping);
    const tmp = path.join(this.dir, 'cd-rip', disc.id.replace(/[^\w.-]/g, '_'));
    await fsp.rm(tmp, { recursive: true, force: true });
    await fsp.mkdir(tmp, { recursive: true });
    try {
      const model = (this.state.drives.find((d) => d.drive === disc.drive) && await this.modelName(disc.drive)) || disc.drive;
      const offset = await this.findOffset(disc.drive, model);
      if (this.cancelled) throw new Error('cancelled');
      const ext = opts.format === 'mp3' ? 'mp3' : 'flac';
      const args = ['-d', disc.drive, '-s', String(offset || 0), '-N', '-U', '-G', '-o', ext, '-D', 'rip', '-F', '{track}', '-L', 'rip', '-M', 'rip'];
      if (ext === 'mp3') args.push('-b', String(opts.bitrate || 320));
      this.progress({ phase: 'rip', offset, offsetKnown: offset != null });
      const done = new Map(); // track number -> 100
      const code = await new Promise((resolve) => {
        const p = spawn(this.cyanrip, args, { windowsHide: true, cwd: tmp });
        this.ripChild = p;
        let buf = '';
        const onData = (d) => {
          buf += d.toString();
          const parts = buf.split(/[\r\n]+/);
          buf = parts.pop();
          for (const line of parts) {
            const m = /track (\d+), progress - ([\d.]+)%/.exec(line);
            if (!m) continue;
            const n = +m[1], pct = Math.min(100, +m[2]);
            for (const t of disc.tracks) if (t.n < n && !done.has(t.n)) done.set(t.n, 100);
            const doneDur = disc.tracks.filter((t) => done.has(t.n)).reduce((s, t) => s + t.duration, 0);
            const cur = disc.tracks.find((t) => t.n === n);
            const percent = ((doneDur + (cur ? cur.duration * pct / 100 : 0)) / total) * 100;
            this.progress({ phase: 'rip', track: n, trackPercent: pct, percent });
          }
        };
        p.stdout.on('data', onData);
        p.stderr.on('data', onData);
        p.on('close', resolve);
        p.on('error', () => resolve(-1));
      });
      if (this.cancelled) throw new Error('cancelled');
      const ripDir = path.join(tmp, 'rip');
      const logText = await fsp.readFile(path.join(ripDir, 'rip.log'), 'utf8').catch(() => '');
      if (code !== 0) throw new Error(this.lastError(logText) || `cyanrip : code ${code}`);
      const results = this.parseLog(logText, disc.tracks);
      this.progress({ phase: 'tags', percent: 100, results });
      const files = await this.finish(disc, meta, ext, ripDir, opts, logText);
      this.progress({ phase: 'done', files, results });
      if (opts.eject) this.eject();
      return { files, results, offset };
    } catch (e) {
      const cancelled = this.cancelled || e.message === 'cancelled';
      this.progress({ phase: cancelled ? 'cancelled' : 'error', error: cancelled ? null : e.message });
      if (!cancelled) this.log('cd rip failed', e.message);
      throw new Error(cancelled ? 'cancelled' : e.message);
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
      const last = this.state.ripping;
      this.state.ripping = null;
      this.ripChild = null;
      this.onChange(this.publicState());
      this.lastRip = last;
    }
  }
  async modelName(drive) {
    // the drive model as Windows names it (one offset per model, even if the letter changes)
    try {
      const out = await run('powershell.exe', ['-NoProfile', '-Command', `(Get-CimInstance Win32_CDROMDrive | Where-Object Drive -eq '${drive.replace(/[^A-Z:]/gi, '')}').Caption`], 15000);
      return out.trim() || drive;
    } catch { return drive; }
  }
  lastError(log) {
    const lines = String(log).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return lines.reverse().find((l) => /error|fail|unable/i.test(l)) || null;
  }
  // per track: AccurateRip result from cyanrip's log
  // The log does not number its track blocks: each is matched to its track by its start sector.
  parseLog(text, tracks = []) {
    const out = {};
    const blocks = String(text).split(/^\s*Properties:\s*$/m).slice(1);
    for (const b of blocks) {
      const start = /Start LSN:\s*(\d+)/.exec(b);
      const t = start && tracks.find((x) => x.lba === +start[1]);
      if (!t) continue;
      const n = t.n;
      const acc = /\(accurately ripped, confidence (\d+)\)/.exec(b);
      out[n] = acc ? { accurate: true, confidence: +acc[1] }
        : /disc not found|not found in database/i.test(b) ? { accurate: null }
        : /Accurip v\d:\s+[0-9A-F]+/.test(b) ? { accurate: false } : { accurate: null };
    }
    const errors = /Ripping errors:\s*(\d+)/.exec(text);
    out.errors = errors ? +errors[1] : 0;
    return out;
  }

  // tags, cover, final names
  async finish(disc, meta, ext, ripDir, opts, logText) {
    const cover = this.coverFile(disc.id);
    const img = cover ? { data: await fsp.readFile(cover), mime: 'image/jpeg' } : null;
    const albumArtist = meta.artist || 'Artiste inconnu';
    const album = meta.title || `CD ${disc.id.slice(0, 6)}`;
    const files = [];
    let albumDir = null;
    for (let i = 0; i < disc.tracks.length; i++) {
      const t = disc.tracks[i], mt = meta.tracks?.[i] || {};
      const src = path.join(ripDir, `${String(t.n).padStart(2, '0')}.${ext}`);
      if (!fs.existsSync(src)) continue;
      const title = mt.title || `Piste ${t.n}`;
      const fields = {
        title, album, albumArtist, artist: mt.artist || albumArtist,
        track: t.n, trackCount: disc.tracks.length, disc: meta.disc || 1, discCount: meta.discCount || 1,
      };
      if (meta.year) fields.year = meta.year;
      if (meta.genre) fields.genre = meta.genre;
      if (meta.label) fields.label = meta.label;
      tagfix.writeFile(src, fields, img);
      const rel = renderTemplate(opts.template, {
        artist: albumArtist, album, year: meta.year, title, track: t.n, disc: meta.disc || 1, discCount: meta.discCount || 1,
        genre: meta.genre, trackArtist: mt.artist || albumArtist,
      });
      let dest = path.join(opts.root, rel + '.' + ext);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      for (let k = 2; fs.existsSync(dest); k++) dest = path.join(opts.root, `${rel} (${k}).${ext}`);
      await move(src, dest);
      albumDir ||= path.dirname(dest);
      files.push(dest);
    }
    if (albumDir && logText) await fsp.writeFile(path.join(albumDir, sanitize(album) + '.log'), logText).catch(() => {});
    return files;
  }
}

async function move(src, dest) {
  try { await fsp.rename(src, dest); } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    await fsp.copyFile(src, dest);
    await fsp.unlink(src);
  }
}

/* ---- file naming ----
   Template with "/" between folders, e.g. "{artiste}/{année} - {album}/{piste} - {titre}".
   French and English names are both accepted. */
const TOKENS = {
  artiste: 'artist', artist: 'artist', album: 'album', 'année': 'year', annee: 'year', year: 'year',
  titre: 'title', title: 'title', piste: 'track', track: 'track', disque: 'disc', disc: 'disc',
  genre: 'genre', 'artiste piste': 'trackArtist', 'track artist': 'trackArtist',
};
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
function sanitize(s) {
  let out = String(s ?? '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, (c) => (c === ':' ? ' -' : c === '"' ? "'" : c === '?' || c === '*' ? '' : '_'))
    .replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  if (RESERVED.test(out)) out = '_' + out;
  return out.slice(0, 120) || '_';
}
function renderTemplate(template, v) {
  const tpl = String(template || '{artiste}/{album}/{piste} - {titre}').replace(/\\/g, '/');
  const values = {
    artist: v.artist, album: v.album, year: v.year || '', title: v.title, genre: v.genre || '', trackArtist: v.trackArtist,
    track: String(v.track).padStart(2, '0'), disc: String(v.disc || 1),
  };
  const segs = tpl.split('/').map((seg) => sanitize(seg.replace(/\{([^}]+)\}/g, (m, k) => {
    const key = TOKENS[k.trim().toLowerCase()];
    return key ? String(values[key] ?? '') : m;
  }).replace(/\s*-\s*-\s*/g, ' - ').replace(/^\s*-\s*|\s*-\s*$/g, ''))).filter((s) => s && s !== '_');
  return segs.length ? path.join(...segs) : sanitize(v.title);
}

module.exports = { CdManager, renderTemplate, audioLayout, discId };
