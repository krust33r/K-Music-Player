const { app, BrowserWindow, ipcMain, dialog, protocol, shell, nativeImage, screen } = require('electron');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const { Readable } = require('stream');
const { scan, rereadFiles } = require('./scanner');
const tagfix = require('./tagfix');
const { DiscordPresence } = require('./discord');
const { ArtistInfo } = require('./artistinfo');
const { initUpdater } = require('./updater');
const { CdManager } = require('./cd');
const { Radio } = require('./radio');

protocol.registerSchemesAsPrivileged([
  { scheme: 'kmp', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

const DATA = () => app.getPath('userData');
// interface language, sent by the renderer (settings): used for the native dialogs
let uiLang = 'fr';
const M = (fr, en) => (uiLang === 'en' ? en : fr);
ipcMain.on('app:lang', (_e, l) => { uiLang = l === 'en' ? 'en' : 'fr'; });
const LIB_FILE = () => path.join(DATA(), 'library.json');
const COVERS = () => path.join(DATA(), 'covers');
const PL_COVERS = () => path.join(DATA(), 'playlist-covers'); // images chosen for playlists (copies)

let library = { roots: [], tracks: [] };
let win = null;
let scanning = false;

// library.json is never read half-written (atomic save below), and if it ever cannot be read the
// app falls back to the previous copy (library.json.bak) and refuses to overwrite it with an empty one
let libraryUnreadable = false;
// diagnostic journal (kmp.log in the data folder): startup, library loading, scans, renderer errors
function log(...parts) {
  try { fs.appendFileSync(path.join(DATA(), 'kmp.log'), `${new Date().toISOString()} ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`); } catch {}
}
async function readJson(file) { return JSON.parse(await fsp.readFile(file, 'utf8')); }
async function loadLibrary() {
  let ok = false;
  for (let i = 0; i < 20 && !ok; i++) { // up to ~10 s: another process may be writing it, an antivirus scanning it
    try { library = await readJson(LIB_FILE()); ok = true; } catch (e) {
      log('library read failed', `#${i}`, e.code || '', e.message);
      if (e.code === 'ENOENT') { ok = true; break; } // first launch: nothing to read
      await new Promise((r) => setTimeout(r, 500)); // busy or half-written: try again
    }
  }
  if (!ok) {
    try { library = await readJson(LIB_FILE() + '.bak'); } catch { libraryUnreadable = true; }
  }
  library.roots ||= [];
  library.tracks ||= [];
  log('library loaded', { ok, unreadable: libraryUnreadable, roots: library.roots, tracks: library.tracks.length });
  // v2: the scanner now reads nonstandard "TP1" artist frames. Tracks cached with an
  // unknown artist are marked as changed so the next scan re-reads just those files.
  if ((library.version || 1) < 2) {
    for (const t of library.tracks) if (t.artist === 'Artiste inconnu') t.mtime = 0;
    library.version = 2;
  }
}
async function saveLibrary() {
  if (libraryUnreadable && !library.tracks.length) return; // never replace an unreadable library with an empty one
  await fsp.mkdir(DATA(), { recursive: true });
  // atomic: written next to it, then swapped in; the previous version is kept as library.json.bak
  const tmp = LIB_FILE() + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(library));
  try { await fsp.copyFile(LIB_FILE(), LIB_FILE() + '.bak'); } catch {}
  await fsp.rename(tmp, LIB_FILE());
  libraryUnreadable = false;
}

function isAllowed(p) {
  const n = path.resolve(p).toLowerCase();
  if (openedFiles.has(n)) return true;
  return [...library.roots, COVERS(), PL_COVERS(), path.join(DATA(), 'cd-covers'), path.join(DATA(), 'radio-logos')].some((r) => n.startsWith(path.resolve(r).toLowerCase() + path.sep));
}

const MIME = {
  '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.aif': 'audio/aiff', '.aiff': 'audio/aiff',
  '.webm': 'audio/webm', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
};

// Cached 480px JPEG thumbnails so large grids stay smooth.
// Performance: the main process also streams the audio, so thumbnails must never block it.
// They are made by the OS thumbnailer (off the main thread), two at a time, with a yield
// between jobs; the synchronous decode/resize is only a fallback.
const thumbJobs = new Map();
const thumbQueue = [];
let thumbRunning = 0;
const THUMB_PARALLEL = 2;
const thumbExists = new Set(); // avoids a disk check for every request once a thumb is known
async function makeThumb(src, out) {
  let img = null;
  try { img = await nativeImage.createThumbnailFromPath(src, { width: 480, height: 480 }); } catch {}
  if (!img || img.isEmpty()) {
    img = nativeImage.createFromPath(src);
    if (img.isEmpty()) throw new Error('bad image');
    if (img.getSize().width > 480) img = img.resize({ width: 480, quality: 'good' });
  }
  await fsp.mkdir(path.dirname(out), { recursive: true });
  await fsp.writeFile(out, img.toJPEG(86));
}
function runThumbQueue() {
  while (thumbRunning < THUMB_PARALLEL && thumbQueue.length) {
    const job = thumbQueue.shift();
    thumbRunning++;
    makeThumb(job.src, job.out).then(() => job.resolve(job.out), job.reject).finally(() => {
      thumbRunning--;
      setImmediate(runThumbQueue); // let pending audio / IPC work run between jobs
    });
  }
}
function thumbnail(src) {
  const out = path.join(DATA(), 'thumbs', crypto.createHash('sha1').update(src).digest('hex') + '.jpg');
  if (thumbExists.has(out)) return Promise.resolve(out);
  if (!thumbJobs.has(out)) {
    thumbJobs.set(out, (async () => {
      try { await fsp.access(out); thumbExists.add(out); return out; } catch {}
      await new Promise((resolve, reject) => { thumbQueue.push({ src, out, resolve, reject }); runThumbQueue(); });
      thumbExists.add(out);
      return out;
    })().finally(() => thumbJobs.delete(out)));
  }
  return thumbJobs.get(out);
}

// kmp://media/<encoded absolute path> — streams files with HTTP range support (needed for seeking).
function registerMediaProtocol() {
  protocol.handle('kmp', async (req) => {
    const url = new URL(req.url);
    let file = decodeURIComponent(url.pathname.slice(1));
    if (url.host === 'media' && cd?.isCdPath(file)) return cd.stream(file, req.headers.get('range'));
    if (url.host === 'media' && file.startsWith('radio/')) return radio?.isRadioPath(file) ? radio.stream(file) : new Response('Not found', { status: 404 });
    if (!isAllowed(file)) return new Response('Forbidden', { status: 403 });
    if (url.host === 'thumb') {
      try { file = await thumbnail(file); } catch { /* fall back to the original image */ }
    }
    let stat;
    try { stat = await fsp.stat(file); } catch { return new Response('Not found', { status: 404 }); }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=31536000' };
    const range = req.headers.get('range');
    const m = range && /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      const start = m[1] ? parseInt(m[1], 10) : 0;
      const end = m[2] ? Math.min(parseInt(m[2], 10), stat.size - 1) : stat.size - 1;
      const body = Readable.toWeb(fs.createReadStream(file, { start, end }));
      return new Response(body, {
        status: 206,
        headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': String(end - start + 1) },
      });
    }
    return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers: { ...headers, 'Content-Length': String(stat.size) } });
  });
}

let lastScanStart = Date.now();
async function runScan() {
  if (scanning) return library;
  scanning = true;
  lastScanStart = Date.now();
  log('scan start');
  try {
    win?.webContents.send('scan:progress', { done: 0, total: 0 });
    library.tracks = await scan(library.roots, library.tracks, COVERS(), (p) => win?.webContents.send('scan:progress', p));
    await saveLibrary();
  } finally {
    scanning = false;
    win?.webContents.send('scan:progress', null);
  }
  return library;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1280,
    minHeight: 720,
    backgroundColor: '#0b0b0d',
    icon: path.join(__dirname, 'assets', 'icon.ico'), // the K logo (built by `npm run app-icon`)
    titleBarStyle: 'hidden',
    // no native caption buttons: minimize / maximize / close are drawn by the UI (accent-coloured close hover)
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => (process.env.KMP_SHOT && !app.isPackaged ? win.showInactive() : win.show())); // test captures never take the keyboard
  // Windows: mouse side buttons arrive as app commands
  // window state for the custom title bar buttons
  const sendState = () => win.webContents.send('win:state', { maximized: win.isMaximized(), fullscreen: win.isFullScreen() });
  win.on('maximize', sendState);
  win.on('unmaximize', sendState);
  win.on('enter-full-screen', sendState);
  win.on('leave-full-screen', sendState);
  win.webContents.on('did-finish-load', sendState);
  win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward') win.webContents.send('nav', 'back');
    if (cmd === 'browser-forward') win.webContents.send('nav', 'forward');
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // WM_DEVICECHANGE: a disc was inserted or removed
  if (process.platform === 'win32') win.hookWindowMessage(0x0219, () => cd?.checkSoon());
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.on('closed', () => { if (mini && !mini.isDestroyed()) mini.destroy(); });
  // renderer errors go to the journal too
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 3 || e.level === 'warning') log('renderer', e.level, e.message, e.sourceId ? `(${path.basename(String(e.sourceId))}:${e.lineNumber})` : ''); });
  win.webContents.on('render-process-gone', (_e, d) => log('renderer gone', d));
  win.on('show', updateThumbar); // thumbnail toolbar buttons need a shown window
}

/* ---- mini player: small always-on-top window (renderer/mini.html) ----
   The main window keeps playing; this process relays state (main -> mini) and commands
   (mini -> main). Opening it minimizes the main window, "restore" brings it back. */
let mini = null, miniState = null;
function openMini() {
  if (mini && !mini.isDestroyed()) { mini.show(); mini.focus(); return; }
  const { workArea } = screen.getDisplayMatching(win.getBounds());
  const W = 384, H = 112, M = 24;
  mini = new BrowserWindow({
    width: W, height: H, x: workArea.x + workArea.width - W - M, y: workArea.y + workArea.height - H - M,
    frame: false, resizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true, skipTaskbar: true,
    backgroundColor: '#0b0b0d', show: false, icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  mini.setAlwaysOnTop(true, 'floating');
  mini.loadFile(path.join(__dirname, 'renderer', 'mini.html'));
  mini.once('ready-to-show', () => { mini.show(); if (miniState) mini.webContents.send('mini:state', miniState); });
  mini.on('closed', () => { mini = null; win?.webContents.send('mini:opened', false); });
  win.minimize();
  win.webContents.send('mini:opened', true);
}
function closeMini() { if (mini && !mini.isDestroyed()) mini.close(); }
ipcMain.on('mini:open', openMini);
ipcMain.on('mini:close', closeMini);
ipcMain.on('mini:restore', () => { closeMini(); if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
ipcMain.on('mini:state', (_e, s) => {
  miniState = s;
  discord.update(s);
  if (mini && !mini.isDestroyed()) mini.webContents.send('mini:state', s);
  updateThumbar();
});
// commands from the mini window or the taskbar buttons, executed by the main window
ipcMain.on('mini:cmd', (_e, c, arg) => win?.webContents.send('mini:cmd', c, arg));

/* ---- Windows taskbar preview: previous / play-pause / next ---- */
let thumbIcons = null, thumbPlaying = null;
ipcMain.on('thumbar:icons', (_e, icons) => {
  try {
    thumbIcons = Object.fromEntries(Object.entries(icons).map(([k, v]) => [k, v ? nativeImage.createFromDataURL(v) : null]));
  } catch { thumbIcons = null; }
  thumbPlaying = null;
  updateThumbar();
});
function updateThumbar() {
  if (process.platform !== 'win32' || !win || win.isDestroyed() || !thumbIcons || !win.isVisible()) return;
  const playing = !!miniState?.playing;
  if (playing === thumbPlaying) return;
  thumbPlaying = playing;
  const tips = miniState?.tips || {};
  const send = (c) => () => win.webContents.send('mini:cmd', c);
  const flags = miniState ? [] : ['disabled'];
  try {
    win.setThumbarButtons([
      { tooltip: tips.prev || 'Précédent', icon: thumbIcons.prev, click: send('prev'), flags },
      { tooltip: (playing ? tips.pause : tips.play) || 'Lecture', icon: playing ? thumbIcons.pause : thumbIcons.play, click: send('toggle'), flags },
      { tooltip: tips.next || 'Suivant', icon: thumbIcons.next, click: send('next'), flags },
    ].filter((b) => b.icon));
  } catch {}
}

// error messages of the modules (tagfix, lastfm) are French: English versions when the interface is
const ERR_EN = [
  [/^Aucune autorisation en cours$/, 'No authorisation in progress'],
  [/^source inconnue$/, 'unknown source'],
  [/^Pochette introuvable \(HTTP (\d+)\)$/, 'Cover not found (HTTP $1)'],
  [/^Le fichier téléchargé n'est pas une image$/, 'The downloaded file is not an image'],
  [/^Pochette trop lourde$/, 'Cover too large'],
  [/^Format d'image non pris en charge$/, 'Unsupported image format'],
];
const trErr = (msg) => { msg = String(msg || ''); if (uiLang !== 'en') return msg; for (const [re, en] of ERR_EN) if (re.test(msg)) return msg.replace(re, en); return msg; };
const ok = (fn) => async (_e, ...args) => {
  try { return { ok: true, data: await fn(...args) }; } catch (e) { return { ok: false, error: trErr(e.message) }; }
};

/* ---- library folders watched: new, removed or retagged files are picked up on their own ----
   (recursive fs.watch, supported on Windows). Bursts of events (copying an album, writing tags)
   are grouped: one incremental scan 4 s after the last change. */
const WATCHED = /\.(mp3|flac|m4a|aac|ogg|oga|opus|wav|aif|aiff|webm|jpe?g|png|webp)$/i;
let watchers = [], watchTimer = 0;
function scheduleScan() {
  clearTimeout(watchTimer);
  watchTimer = setTimeout(() => { if (scanning) scheduleScan(); else runScan(); }, 4000);
}
function watchRoots() {
  for (const w of watchers) { try { w.close(); } catch {} }
  watchers = [];
  for (const root of library.roots) {
    try {
      const w = fs.watch(root, { recursive: true }, (type, name) => {
        if (!name) return;
        // a file of interest, or a folder (no extension: renamed / added / removed album folder)
        if (!WATCHED.test(name) && path.extname(name)) return;
        // created / deleted / renamed: rescan
        if (type === 'rename') { log('watch', type, name); scheduleScan(); return; }
        // "change" also fires when Windows only updates a file's attributes (e.g. its last access
        // time, which the scan itself does when it reads the files): only a real modification,
        // newer than the last scan, triggers a new one (otherwise the scans would loop)
        fs.stat(path.join(root, name), (err, st) => {
          if (!err && st.isFile() && st.mtimeMs > lastScanStart) { log('watch', type, name); scheduleScan(); }
        });
      });
      w.on('error', () => {}); // drive unplugged, folder removed: ignored, the next scan copes
      watchers.push(w);
    } catch {}
  }
}

/* ---- playlists: a file of their own in the app data folder (playlists.json), M3U export / import ---- */
const PL_FILE = () => path.join(DATA(), 'playlists.json');
ipcMain.handle('playlists:load', async () => {
  try { const v = JSON.parse(await fsp.readFile(PL_FILE(), 'utf8')); return Array.isArray(v) ? v : null; } catch { return null; }
});
let plWrite = Promise.resolve();
ipcMain.handle('playlists:save', (_e, list) => {
  // written in order, through a temporary file (never a half-written playlists.json)
  plWrite = plWrite.then(async () => {
    const tmp = PL_FILE() + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(list));
    await fsp.rename(tmp, PL_FILE());
  }).catch(() => {});
  return plWrite.then(() => true);
});
ipcMain.handle('playlists:exportM3u', ok(async (name, entries) => {
  const safe = String(name || 'playlist').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'playlist';
  const res = await dialog.showSaveDialog(win, { title: M('Exporter la playlist', 'Export the playlist'), defaultPath: `${safe}.m3u8`, filters: [{ name: 'M3U', extensions: ['m3u8', 'm3u'] }] });
  if (res.canceled || !res.filePath) return null;
  const lines = ['#EXTM3U', `#PLAYLIST:${name}`];
  for (const t of entries) {
    if (!isAllowed(t.path)) continue;
    lines.push(`#EXTINF:${Math.round(t.duration || -1)},${t.artist} - ${t.title}`, t.path);
  }
  await fsp.writeFile(res.filePath, '\ufeff' + lines.join('\r\n') + '\r\n', 'utf8');
  return res.filePath;
}));
ipcMain.handle('playlists:importM3u', ok(async () => {
  const res = await dialog.showOpenDialog(win, { title: M('Importer une playlist', 'Import a playlist'), properties: ['openFile'], filters: [{ name: 'M3U', extensions: ['m3u8', 'm3u'] }] });
  if (res.canceled || !res.filePaths[0]) return null;
  const file = res.filePaths[0];
  const buf = await fsp.readFile(file);
  // .m3u8 is UTF-8; old .m3u files are often in the Windows code page
  let text = buf.toString('utf8');
  if (text.includes('\ufffd')) text = new TextDecoder('windows-1252').decode(buf);
  let name = path.basename(file).replace(/\.m3u8?$/i, '');
  const paths = [];
  for (let line of text.replace(/^\ufeff/, '').split(/\r?\n/)) {
    line = line.trim();
    if (!line) continue;
    if (line.startsWith('#PLAYLIST:')) { name = line.slice(10).trim() || name; continue; }
    if (line.startsWith('#')) continue;
    if (/^file:\/\//i.test(line)) { try { line = require('url').fileURLToPath(line); } catch { continue; } }
    paths.push(path.resolve(path.dirname(file), line)); // relative entries: from the playlist's folder
  }
  return { name, paths };
}));

ipcMain.handle('library:get', () => { log('library requested by the window', { roots: library.roots.length, tracks: library.tracks.length }); return library; });
ipcMain.handle('library:rescan', () => runScan());
ipcMain.handle('library:addFolder', async () => {
  if (libraryUnreadable) return null; // the existing library is not loaded yet: never start a new one over it
  const res = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'multiSelections'], title: M('Ajouter un dossier de musique', 'Add a music folder') });
  if (res.canceled || !res.filePaths.length) return null;
  for (const p of res.filePaths) if (!library.roots.includes(p)) library.roots.push(p);
  await saveLibrary();
  watchRoots();
  return runScan();
});
ipcMain.handle('library:removeFolder', async (_e, root) => {
  library.roots = library.roots.filter((r) => r !== root);
  watchRoots();
  const prefix = path.resolve(root).toLowerCase() + path.sep;
  library.tracks = library.tracks.filter((t) => !path.resolve(t.path).toLowerCase().startsWith(prefix));
  await saveLibrary();
  return library;
});
ipcMain.handle('win:minimize', () => win?.minimize());
ipcMain.handle('win:toggleMaximize', () => (win?.isMaximized() ? win.unmaximize() : win?.maximize()));
ipcMain.handle('win:toggleFullscreen', () => win?.setFullScreen(!win.isFullScreen()));
ipcMain.handle('win:close', () => win?.close());
ipcMain.handle('app:version', () => app.getVersion());
// automatic updates from the GitHub releases (updater.js)
initUpdater(() => win, log);
// Manual window move, for the top of the now-playing overlay, where Chromium's drag regions
// (-webkit-app-region) are not refreshed. The renderer sends start on press and end on release;
// in between the window follows the cursor. A maximized window is restored under the cursor
// (keeping the grabbed point at the same relative place), like a native title bar.
let dragTimer = null;
ipcMain.on('win:dragStart', () => {
  if (!win) return;
  clearInterval(dragTimer);
  const p0 = screen.getCursorScreenPoint();
  let b0 = win.getBounds();
  let moving = false;
  dragTimer = setInterval(() => {
    if (!win || win.isDestroyed()) { clearInterval(dragTimer); return; }
    const p = screen.getCursorScreenPoint();
    const dx = p.x - p0.x, dy = p.y - p0.y;
    if (!moving) {
      if (Math.abs(dx) + Math.abs(dy) < 4) return;
      moving = true;
      if (win.isMaximized()) {
        const rx = (p0.x - b0.x) / b0.width, oy = p0.y - b0.y;
        win.unmaximize();
        const nb = win.getBounds();
        b0 = { x: Math.round(p0.x - rx * nb.width), y: p0.y - oy, width: nb.width, height: nb.height };
      }
    }
    win.setBounds({ x: b0.x + dx, y: b0.y + dy, width: b0.width, height: b0.height });
  }, 8);
});
ipcMain.on('win:dragEnd', () => { clearInterval(dragTimer); dragTimer = null; });
ipcMain.handle('shell:reveal', (_e, p) => { if (isAllowed(p)) shell.showItemInFolder(p); });

// ---- per-album tag fixing ----
let fixer = null;
// only files that belong to the library can be edited
const libraryPaths = (paths) => {
  const known = new Set(library.tracks.map((t) => t.path));
  const list = (paths || []).filter((p) => known.has(p));
  if (!list.length) throw new Error(M('Aucun fichier de la bibliothèque', 'No file of the library'));
  return list;
};
async function refreshFiles(paths) {
  const fresh = await rereadFiles(paths, library.tracks, COVERS());
  const byPath = new Map(fresh.map((t) => [t.path, t]));
  library.tracks = library.tracks.map((t) => byPath.get(t.path) || t);
  await saveLibrary();
  return library;
}
ipcMain.handle('fix:search', ok((artist, album) => tagfix.search(String(artist || ''), String(album || ''))));
ipcMain.handle('fix:release', ok((source, id) => tagfix.release(source, id)));
ipcMain.handle('fix:backup', ok((paths) => fixer.hasBackup(libraryPaths(paths))));
ipcMain.handle('fix:pickCover', ok(async () => {
  const res = await dialog.showOpenDialog(win, { title: M('Choisir une pochette', 'Choose a cover'), properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] });
  if (res.canceled || !res.filePaths[0]) return null;
  const img = await tagfix.readLocalImage(res.filePaths[0]);
  return { file: res.filePaths[0], preview: `data:${img.mime};base64,${img.data.toString('base64')}` };
}));
ipcMain.handle('fix:apply', ok(async (writes, cover) => {
  const allowed = new Set(libraryPaths(writes.map((w) => w.path)));
  const list = writes.filter((w) => allowed.has(w.path));
  const res = await fixer.apply(list, cover, (done, total) => win?.webContents.send('fix:progress', { done, total }));
  return { ...res, library: await refreshFiles(list.map((w) => w.path)) };
}));
ipcMain.handle('fix:restore', ok(async (paths) => {
  const res = await fixer.restore(libraryPaths(paths));
  return { ...res, library: await refreshFiles(res.paths) };
}));

// ---- playlist images ----
// The chosen image is copied into the app data folder (the original can move or disappear);
// a new name each time, so the cached thumbnail of a previous image is never reused.
const inPlCovers = (p) => path.resolve(String(p || '')).toLowerCase().startsWith(path.resolve(PL_COVERS()).toLowerCase() + path.sep);
ipcMain.handle('playlist:pickCover', ok(async (id) => {
  const res = await dialog.showOpenDialog(win, { title: M('Choisir une image pour la playlist', 'Choose an image for the playlist'), properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] });
  if (res.canceled || !res.filePaths[0]) return null;
  const src = res.filePaths[0];
  const ext = path.extname(src).toLowerCase();
  if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) throw new Error(M('Format non pris en charge', 'Unsupported format'));
  await fsp.mkdir(PL_COVERS(), { recursive: true });
  const dest = path.join(PL_COVERS(), `${String(id).replace(/[^\w-]/g, '')}-${Date.now().toString(36)}${ext}`);
  await fsp.copyFile(src, dest);
  return dest;
}));
ipcMain.handle('playlist:removeCover', ok(async (file) => {
  if (inPlCovers(file)) await fsp.rm(file, { force: true });
  return true;
}));

// ---- Last.fm ----
let lastfm = null;
const lf = (fn) => async (_e, ...args) => {
  try { return { ok: true, data: await fn(...args) }; } catch (e) { return { ok: false, error: trErr(e.message) }; }
};
/* ---- enriched artist pages (artistinfo.js): MusicBrainz + Deezer, cached ---- */
let artistInfo = null;
ipcMain.handle('artist:photo', ok((name, titles) => {
  artistInfo ||= new ArtistInfo(DATA(), log);
  return artistInfo.photo(String(name || ''), Array.isArray(titles) ? titles.map(String).slice(0, 500) : []);
}));
ipcMain.handle('artist:info', ok((name, titles) => {
  artistInfo ||= new ArtistInfo(DATA(), log);
  return artistInfo.get(String(name || ''), Array.isArray(titles) ? titles.map(String).slice(0, 500) : []);
}));

/* ---- listening log (plays.log): one line per listen, appended, never rewritten ----
   A listen counts like a scrobble (half the track or 4 minutes). It feeds the "your listening"
   statistics of the artist pages. Each line keeps the names, not only the track id, so the
   statistics survive files being moved or renamed. */
const PLAYS_FILE = () => path.join(DATA(), 'plays.log');
let plays = null;
function loadPlays() {
  if (plays) return plays;
  plays = [];
  try {
    for (const line of fs.readFileSync(PLAYS_FILE(), 'utf8').split('\n')) {
      if (!line) continue;
      try { plays.push(JSON.parse(line)); } catch {} // a damaged line (crash while writing) is skipped
    }
  } catch {}
  return plays;
}
ipcMain.on('plays:add', (_e, p) => {
  if (!p || typeof p !== 'object') return;
  const entry = { at: Date.now(), id: String(p.id || ''), t: String(p.t || ''), ar: String(p.ar || ''), aa: String(p.aa || ''), al: String(p.al || ''), d: Math.round(+p.d || 0) };
  loadPlays().push(entry);
  fs.appendFile(PLAYS_FILE(), JSON.stringify(entry) + '\n', (err) => { if (err) log('plays.log write failed', err.message); });
});
ipcMain.handle('plays:get', () => loadPlays());

/* ---- Discord status (discord.js) ----
   Application registered on the Discord developer portal: its name is what Discord shows
   ("Listening to K Music Player"). The ID is public (not a secret). */
const DISCORD_CLIENT_ID = '1577817311258091663';
const discord = new DiscordPresence(DISCORD_CLIENT_ID, log);
// test profiles (KMP_DATA, see devHooks) never touch the real Discord of this computer
ipcMain.handle('discord:setEnabled', (_e, on) => { discord.setEnabled(on && !process.env.KMP_DATA); return !!DISCORD_CLIENT_ID; });

ipcMain.handle('lastfm:status', lf(() => lastfm.status()));
ipcMain.handle('lastfm:setCredentials', lf((key, secret) => lastfm.setCredentials(key, secret)));
ipcMain.handle('lastfm:beginAuth', lf(async () => { const url = await lastfm.beginAuth(); shell.openExternal(url); return url; }));
ipcMain.handle('lastfm:completeAuth', lf(() => lastfm.completeAuth()));
ipcMain.handle('lastfm:disconnect', lf(() => lastfm.disconnect()));
ipcMain.handle('lastfm:setEnabled', lf((v) => lastfm.setEnabled(v)));
ipcMain.handle('lastfm:nowPlaying', lf((t) => lastfm.nowPlaying(t)));
ipcMain.handle('lastfm:scrobble', lf((t, ts) => lastfm.scrobble(t, ts)));
ipcMain.handle('lastfm:artistInfo', lf((name) => lastfm.artistInfo(name)));

/* ---- web radios (radio.js): Radio Browser directory, favourites, logos, live streams ----
   Created on first use only: with the Radios menu hidden, nothing is ever requested. */
let radio = null;
const useRadio = () => (radio ||= new Radio({ dataDir: DATA(), version: app.getVersion(), log, onTitle: (t) => win?.webContents.send('radio:title', t) }));
ipcMain.handle('radio:search', ok((opts) => useRadio().search(opts || {})));
ipcMain.handle('radio:count', ok(() => useRadio().count()));
ipcMain.handle('radio:favs', () => useRadio().favs);
ipcMain.handle('radio:setFav', (_e, uuid, on) => useRadio().setFavorite(String(uuid), !!on));
ipcMain.handle('radio:logo', async (_e, uuid) => { try { return await useRadio().logo(String(uuid)); } catch { return null; } });
ipcMain.handle('radio:click', (_e, uuid) => useRadio().click(String(uuid)));

/* ---- audio CDs (cd.js): playback, identification, secure rip with cyanrip ---- */
let cd = null;
function initCd() {
  cd = new CdManager({
    app, dataDir: DATA(), log,
    onChange: (s) => win?.webContents.send('cd:state', s),
    onRipProgress: (p) => win?.webContents.send('cd:progress', p),
  });
  cd.check();
}
ipcMain.handle('cd:state', () => (cd ? cd.publicState() : { available: false }));
ipcMain.handle('cd:refresh', async () => { await cd?.check(); return cd?.publicState(); });
ipcMain.handle('cd:saveMeta', ok((id, meta) => cd.saveMeta(id, meta)));
ipcMain.handle('cd:chooseRelease', ok((id, releaseId) => cd.chooseRelease(id, releaseId)));
ipcMain.handle('cd:pickCover', ok(async (id) => {
  const res = await dialog.showOpenDialog(win, { title: M('Choisir une pochette', 'Choose a cover'), properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] });
  if (res.canceled || !res.filePaths[0]) return null;
  await cd.setCover(id, res.filePaths[0]);
  return cd.publicState();
}));
ipcMain.handle('cd:eject', ok(() => cd.eject()));
ipcMain.handle('cd:pickFolder', ok(async () => {
  const res = await dialog.showOpenDialog(win, { title: M('Dossier des imports', 'Import folder'), properties: ['openDirectory', 'createDirectory'] });
  return res.canceled ? null : res.filePaths[0];
}));
ipcMain.handle('cd:cancelRip', () => cd?.cancelRip());
ipcMain.handle('cd:rip', ok(async (opts) => {
  const root = path.resolve(String(opts?.root || library.roots[0] || ''));
  if (!opts?.root && !library.roots.length) throw new Error(M('Choisissez un dossier de destination', 'Choose a destination folder'));
  const res = await cd.rip({ format: opts.format === 'mp3' ? 'mp3' : 'flac', bitrate: [320, 256, 192].includes(+opts.bitrate) ? +opts.bitrate : 320, root, template: String(opts.template || ''), eject: !!opts.eject });
  // the files join the library: their folder is added to it when it is not already inside one
  const inside = (p) => library.roots.some((r) => path.resolve(p).toLowerCase().startsWith(path.resolve(r).toLowerCase() + path.sep));
  if (res.files.length && !inside(res.files[0])) { library.roots.push(root); watchRoots(); }
  await runScan();
  return { ...res, library };
}));

// The app was renamed "K Music Player", but its data (library, settings, Last.fm, tag backups,
// accent…) stays in the original "K Media Player" folder so nothing is lost.
app.setPath('userData', path.join(app.getPath('appData'), 'K Media Player'));

// Dev helpers: KMP_DATA isolates the profile, KMP_ROOT adds a folder, KMP_SHOT saves screenshots.
if (process.env.KMP_DATA) app.setPath('userData', process.env.KMP_DATA);
// One instance per data folder: two would write the same files (library, playlists, settings).
// A second launch just brings the open window to the front.
// Data written by the app while it was started from inside a packaged (MSIX) Windows app was
// redirected by Windows into that app's private folder:
//   %LOCALAPPDATA%\Packages\<package>\LocalCache\Roaming\K Media Player
// The app started normally never sees it. On a launch with no library of its own, the most recent
// such copy is brought into the real data folder, before anything (Chromium storage included) opens it.
function importVirtualizedData() {
  const real = app.getPath('userData');
  if (fs.existsSync(path.join(real, 'library.json'))) return;
  const packages = path.join(process.env.LOCALAPPDATA || '', 'Packages');
  let best = null;
  try {
    for (const d of fs.readdirSync(packages)) {
      const dir = path.join(packages, d, 'LocalCache', 'Roaming', path.basename(real));
      try {
        const st = fs.statSync(path.join(dir, 'library.json'));
        if (!best || st.mtimeMs > best.mtime) best = { dir, mtime: st.mtimeMs };
      } catch {}
    }
  } catch { return; }
  if (!best) return;
  const SKIP = new Set(['lockfile', 'kmp.log', 'Cache', 'Code Cache', 'GPUCache', 'GPUPersistentCache', 'GrShaderCache', 'ShaderCache', 'DawnGraphiteCache', 'DawnWebGPUCache']);
  try {
    fs.mkdirSync(real, { recursive: true });
    fs.cpSync(best.dir, real, { recursive: true, force: true, filter: (src) => !SKIP.has(path.basename(src)) });
    log('imported data from', best.dir);
  } catch (e) { log('data import failed', e.message); }
}
const gotLock = app.requestSingleInstanceLock();
if (gotLock) importVirtualizedData();
if (!gotLock) app.exit(0); // another window is open on the same data: it is brought to the front instead
/* ---- audio files opened from Windows (default player, "Open with", double-click) ----
   The file paths arrive on the command line: at launch, or in a second launch that hands them to
   the open window (one launch per file when several are opened at once). A file outside the
   library is read like the scanner does and played without being added to it; only the files
   opened this way (and their covers) become readable through kmp://. */
const AUDIO_EXT = new Set(['.mp3', '.flac', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wav']);
const openedFiles = new Set();
function audioArgs(argv, cwd = process.cwd()) {
  return argv.slice(1)
    .filter((a) => a && !a.startsWith('-') && AUDIO_EXT.has(path.extname(a).toLowerCase()))
    .map((a) => path.resolve(cwd, a))
    .filter((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
}
let pendingOpen = audioArgs(process.argv);
async function resolveOpened(paths) {
  const byPath = new Map(library.tracks.map((t) => [t.path.toLowerCase(), t]));
  const out = [];
  for (const p of paths) {
    const known = byPath.get(p.toLowerCase());
    if (known) { out.push({ id: known.id }); continue; }
    const [t] = await rereadFiles([p], [], COVERS());
    if (!t || t.path !== p) continue; // unreadable
    openedFiles.add(path.resolve(p).toLowerCase());
    if (t.cover) openedFiles.add(path.resolve(t.cover).toLowerCase());
    out.push({ track: t });
  }
  return out;
}
// Windows does not let an app make itself the default: this opens its settings page for this app
// (Windows 11 shows every audio type with one 'Set default' button), or the general page otherwise
ipcMain.handle('app:defaultApps', async () => {
  try { await shell.openExternal('ms-settings:defaultapps?registeredAppUser=' + encodeURIComponent('K Music Player')); }
  catch { await shell.openExternal('ms-settings:defaultapps').catch(() => {}); }
});
ipcMain.handle('open:take', async () => { const list = pendingOpen; pendingOpen = []; log('opened at launch', list.length); return resolveOpened(list); });
app.on('second-instance', async (_e, argv, cwd) => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  const files = audioArgs(argv, cwd);
  if (files.length) win.webContents.send('open:files', await resolveOpened(files));
});
async function devHooks() {
  if (process.env.KMP_ROOT && !library.roots.includes(process.env.KMP_ROOT)) library.roots.push(process.env.KMP_ROOT);
  if (!process.env.KMP_SHOT) return;
  win.webContents.on('console-message', (e) => console.log('[renderer]', e.level, e.message));
  const steps = (process.env.KMP_STEPS || '').split('|').filter(Boolean);
  win.webContents.once('did-finish-load', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(3500);
    let i = 0;
    for (const js of ['', ...steps]) {
      // "MOVE x,y" moves the real (synthetic) mouse so :hover styles apply
      const move = /^MOVE (\d+),(\d+)$/.exec(js);
      if (move) { win.webContents.sendInputEvent({ type: 'mouseMove', x: +move[1], y: +move[2] }); await wait(1800); }
      else if (/^CLICKS (\d+),(\d+),(\d+)$/.test(js)) { // CLICKS x,y,n: n real quick clicks
        const [, x, y, n] = /^CLICKS (\d+),(\d+),(\d+)$/.exec(js);
        for (let k = 0; k < +n; k++) { win.webContents.sendInputEvent({ type: 'mouseDown', x: +x, y: +y, button: 'left', clickCount: 1 }); await wait(40); win.webContents.sendInputEvent({ type: 'mouseUp', x: +x, y: +y, button: 'left', clickCount: 1 }); await wait(160); }
        await wait(1800);
      }
      else if (js) { await win.webContents.executeJavaScript(js).catch((err) => console.log('[step error]', err.message)); await wait(1800); }
      const img = await win.webContents.capturePage();
      await fsp.writeFile(`${process.env.KMP_SHOT}-${i++}.png`, img.toPNG());
    }
    app.quit();
  });
}

// Windows groups the taskbar button under this id (and its icon) instead of Electron's
if (process.platform === 'win32') app.setAppUserModelId('com.k.musicplayer');

app.whenReady().then(async () => {
  const { LastFm } = require('./lastfm');
  lastfm = new LastFm(path.join(DATA(), 'lastfm.json'));
  fixer = new tagfix.TagFixer(DATA());
  try {
    const f = path.join(DATA(), 'kmp.log');
    if (fs.existsSync(f) && fs.statSync(f).size > 512 * 1024) fs.writeFileSync(f, ''); // keep it small
  } catch {}
  log('start', { version: app.getVersion(), packaged: app.isPackaged, exe: process.execPath, data: DATA(), lock: gotLock, env: Object.keys(process.env).filter((k) => k.startsWith('KMP_')) });
  await lastfm.load();
  lastfm.flush().catch(() => {});
  await loadLibrary();
  registerMediaProtocol();
  initCd();
  createWindow();
  await devHooks();
  // still unreadable: keep trying in the background, then tell the window to reload it
  if (libraryUnreadable) {
    const retry = setInterval(async () => {
      await loadLibrary();
      if (libraryUnreadable) return;
      clearInterval(retry);
      win?.webContents.send('scan:progress', null); // the window fetches the library again
      if (library.roots.length) runScan();
      watchRoots();
    }, 3000);
  }
  if (library.roots.length) runScan(); // refresh in background on launch
  watchRoots();
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { discord.setEnabled(false); cd?.cancelRip(); cd?.stopStreams(); }); // removes the status from Discord
