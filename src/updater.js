// Automatic updates from the GitHub releases (electron-updater).
// At launch (if enabled in the settings) the app looks for a newer release; the window offers it,
// downloads it in the background on request (only the changed parts, thanks to the .blockmap),
// then installs it on restart, or at the next quit. Every release must carry, next to the
// installer, the latest.yml and .blockmap files electron-builder writes in dist/.
// The user's data (library, playlists, settings) is in the app data folder: never touched.
const { app, ipcMain } = require('electron');

function initUpdater(getWin, log = () => {}) {
  // only an installed copy can update itself (not the development version)
  if (!app.isPackaged) {
    ipcMain.handle('update:check', () => ({ ok: false, error: 'dev' }));
    ipcMain.handle('update:download', () => ({ ok: false }));
    ipcMain.handle('update:install', () => {});
    return;
  }
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = false;          // asked first
  // downloaded: installed at the next quit anyway (never from a test profile, see main.js devHooks)
  autoUpdater.autoInstallOnAppQuit = !process.env.KMP_DATA;
  // tests: a local server announcing a fake version (never used by a normal launch)
  if (process.env.KMP_UPDATE_URL && process.env.KMP_DATA) autoUpdater.setFeedURL({ provider: 'generic', url: process.env.KMP_UPDATE_URL });
  autoUpdater.logger = { info: (m) => log('update', String(m)), warn: (m) => log('update warn', String(m)), error: (m) => log('update error', String(m)), debug: () => {} };
  const send = (ch, data) => getWin()?.webContents.send(ch, data);
  let state = 'idle'; // idle | checking | available | downloading | ready

  // GitHub gives the release notes as HTML: plain text for the window
  const notes = (n) => String(Array.isArray(n) ? n.map((x) => x.note).join('\n') : n || '')
    .replace(/<\/(p|li|h\d)>/gi, '\n').replace(/<li>/gi, '• ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n').trim().slice(0, 1200);

  autoUpdater.on('update-available', (i) => { state = 'available'; send('update:event', { type: 'available', version: i.version, notes: notes(i.releaseNotes) }); });
  autoUpdater.on('update-not-available', () => { state = 'idle'; send('update:event', { type: 'none' }); });
  autoUpdater.on('download-progress', (p) => send('update:event', { type: 'progress', percent: Math.round(p.percent || 0) }));
  autoUpdater.on('update-downloaded', (i) => { state = 'ready'; send('update:event', { type: 'ready', version: i.version }); });
  autoUpdater.on('error', (e) => {
    log('update failed', e?.message || String(e));
    if (state === 'downloading') state = 'available';
    else if (state === 'checking') state = 'idle';
    send('update:event', { type: 'error', message: e?.message || String(e) });
  });

  ipcMain.handle('update:check', async () => {
    if (state === 'checking' || state === 'downloading') return { ok: true };
    if (state === 'ready') { send('update:event', { type: 'ready' }); return { ok: true }; }
    state = 'checking';
    try { await autoUpdater.checkForUpdates(); return { ok: true }; } catch (e) { state = 'idle'; return { ok: false, error: e.message }; }
  });
  ipcMain.handle('update:download', async () => {
    if (state !== 'available') return { ok: false };
    state = 'downloading';
    try { await autoUpdater.downloadUpdate(); return { ok: true }; } catch (e) { state = 'available'; return { ok: false, error: e.message }; }
  });
  // quits and runs the installer silently, then the app starts again
  ipcMain.handle('update:install', () => { if (state === 'ready' && !process.env.KMP_DATA) setImmediate(() => autoUpdater.quitAndInstall(true, true)); });
}

module.exports = { initUpdater };
