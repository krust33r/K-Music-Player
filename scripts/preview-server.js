// Browser preview of the K Music Player UI (no Electron).
// Serves the renderer as-is, replaces the Electron bridge (window.kmp) with a read-only
// mock, and streams audio / covers from the already-scanned library.
// Listens on 127.0.0.1 only. Usage: npm run preview  ->  http://localhost:5179
const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = +process.env.PORT || 5179;
// data folder kept under its original name (see src/main.js)
const DATA = process.env.KMP_DATA || path.join(process.env.APPDATA || '', 'K Media Player');
const LIB_FILE = path.join(DATA, 'library.json');

let library = { roots: [], tracks: [] };
let allowed = new Set();
async function loadLibrary() {
  try { library = JSON.parse(await fsp.readFile(LIB_FILE, 'utf8')); } catch { library = { roots: [], tracks: [] }; }
  // only files that belong to the library can be served
  allowed = new Set();
  for (const t of library.tracks || []) { allowed.add(path.resolve(t.path).toLowerCase()); if (t.cover) allowed.add(path.resolve(t.cover).toLowerCase()); }
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.json': 'application/json',
  '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.webm': 'audio/webm',
};

// window.kmp replacement: reads go to this server, writes are disabled
const MOCK_API = `
(() => {
  const no = (what) => ({ ok: false, error: what + ' : indisponible dans l\\'aperçu navigateur' });
  const q = (p) => encodeURIComponent(p);
  window.kmp = {
    preview: true,
    mediaUrl: (p) => '/api/media?p=' + q(p),
    thumbUrl: (p) => '/api/media?p=' + q(p),
    getLibrary: () => fetch('/api/library').then((r) => r.json()),
    rescan: () => fetch('/api/library').then((r) => r.json()),
    addFolder: async () => { alert('Ajout de dossier : disponible dans l\\'application.'); return null; },
    removeFolder: () => fetch('/api/library').then((r) => r.json()),
    reveal: async () => {},
    onScanProgress: () => {},
    onNav: () => {},
    fix: {
      search: async () => no('Correction'), release: async () => no('Correction'), backup: async () => ({ ok: true, data: null }),
      pickCover: async () => no('Correction'), apply: async () => no('Correction'), restore: async () => no('Correction'), onProgress: () => {},
    },
    lastfm: {
      status: async () => ({ ok: true, data: { configured: false, connected: false } }),
      setCredentials: async () => no('Last.fm'), beginAuth: async () => no('Last.fm'), completeAuth: async () => no('Last.fm'),
      disconnect: async () => no('Last.fm'), setEnabled: async () => no('Last.fm'),
      nowPlaying: async () => ({ ok: true }), scrobble: async () => ({ ok: true }), artistInfo: async () => ({ ok: false }),
    },
  };
})();
`;

async function sendFile(req, res, file, extraHeaders = {}) {
  let stat;
  try { stat = await fsp.stat(file); } catch { res.writeHead(404).end('Not found'); return; }
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', ...extraHeaders };
  const m = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
  if (m) {
    const start = m[1] ? +m[1] : 0;
    const end = m[2] ? Math.min(+m[2], stat.size - 1) : stat.size - 1;
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    fs.createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { ...headers, 'Content-Length': stat.size });
    fs.createReadStream(file).pipe(res);
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const p = decodeURIComponent(url.pathname);
    if (p === '/' ) { res.writeHead(302, { Location: '/src/renderer/index.html' }).end(); return; }
    if (p === '/preview-api.js') { res.writeHead(200, { 'Content-Type': MIME['.js'] }).end(MOCK_API); return; }
    if (p === '/api/library') { await loadLibrary(); res.writeHead(200, { 'Content-Type': MIME['.json'] }).end(JSON.stringify(library)); return; }
    if (p === '/api/media') {
      const file = path.resolve(url.searchParams.get('p') || '');
      if (!allowed.has(file.toLowerCase())) { res.writeHead(403).end('Forbidden'); return; }
      await sendFile(req, res, file, { 'Cache-Control': 'max-age=3600' });
      return;
    }
    // the UI itself, unchanged, except that the Electron CSP is dropped and the mock API injected
    if (p === '/src/renderer/index.html') {
      let html = await fsp.readFile(path.join(ROOT, 'src', 'renderer', 'index.html'), 'utf8');
      html = html.replace(/<meta http-equiv="Content-Security-Policy"[\s\S]*?\/>/, '')
        .replace('<script src="app.js" type="module"></script>', '<script src="/preview-api.js"></script>\n  <script src="app.js" type="module"></script>');
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' }).end(html);
      return;
    }
    // static files: renderer and the Inter font only
    const file = path.resolve(ROOT, '.' + p);
    const ok = [path.join(ROOT, 'src', 'renderer'), path.join(ROOT, 'node_modules', '@fontsource-variable')]
      .some((dir) => file.toLowerCase().startsWith(dir.toLowerCase() + path.sep));
    if (!ok) { res.writeHead(404).end('Not found'); return; }
    await sendFile(req, res, file, { 'Cache-Control': 'no-store' });
  } catch (e) {
    if (!res.headersSent) res.writeHead(500).end(String(e.message));
  }
});

loadLibrary().then(() => {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`K Music Player preview: http://localhost:${PORT}  (${library.tracks.length} tracks from ${LIB_FILE})`);
  });
});
