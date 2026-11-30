// Builds the app icon (taskbar, Alt+Tab, window) from the logo SVG.
// Run with Electron (it rasterises the SVG with Chromium):  npm run app-icon
// Output: src/assets/icon.ico (16 to 256 px, PNG-compressed entries) and src/assets/icon.png (256 px).
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
// the app icon is the logo in white (the in-app logo follows the accent colour instead)
const SVG = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'assets', 'logo-lime.svg'), 'utf8').replace(/#c6ff1a/gi, '#ffffff');
const SIZES = [16, 24, 32, 48, 64, 128, 256];
const OUT = path.join(ROOT, 'src', 'assets');

// ICO container holding PNG images (supported by Windows Vista and later)
function buildIco(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
  const entries = [];
  let offset = 6 + 16 * pngs.length;
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0); e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2); e.writeUInt8(0, 3); e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8); e.writeUInt32LE(offset, 12);
    entries.push(e);
    offset += data.length;
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL('about:blank');
  const svgUrl = 'data:image/svg+xml,' + encodeURIComponent(SVG);
  const pngs = [];
  for (const size of SIZES) {
    const dataUrl = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = c.height = ${size};
        const g = c.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, 0, 0, ${size}, ${size});
        resolve(c.toDataURL('image/png'));
      };
      img.onerror = reject;
      img.src = ${JSON.stringify(svgUrl)};
    })`);
    pngs.push({ size, data: Buffer.from(dataUrl.split(',')[1], 'base64') });
  }
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'icon.ico'), buildIco(pngs));
  fs.writeFileSync(path.join(OUT, 'icon.png'), pngs[pngs.length - 1].data);
  console.log(`icon.ico (${SIZES.join(', ')} px) and icon.png written to ${OUT}`);
  app.quit();
});
