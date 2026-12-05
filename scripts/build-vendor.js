// Prepares vendor/ (shipped next to the app, outside app.asar, see "extraResources"):
//  - cdda.exe, the small CD reader used for playback, compiled from native/cdda.cs with the C# compiler
//    that ships with Windows (.NET Framework 4, no extra toolchain);
//  - cyanrip.exe (LGPL-2.1, https://github.com/cyanreg/cyanrip), the secure ripper, downloaded from its
//    official release and checked against a known SHA-256.
// Runs before "npm run dist"; files already present and valid are kept.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const vendor = path.join(root, 'vendor');
fs.mkdirSync(vendor, { recursive: true });

const CYANRIP = {
  url: 'https://github.com/cyanreg/cyanrip/releases/download/v0.9.3.1/cyanrip-win64.exe',
  sha256: 'ea9075cad63ccecedfacefb8481c13b40d3ffb124a5c8c1bad7b408660a1c08d',
  file: path.join(vendor, 'cyanrip.exe'),
};
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function buildCdda() {
  const src = path.join(root, 'native', 'cdda.cs'), out = path.join(vendor, 'cdda.exe');
  if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(src).mtimeMs) return console.log('cdda.exe up to date');
  const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  execFileSync(csc, ['/nologo', '/optimize+', '/target:exe', `/out:${out}`, src], { stdio: 'inherit' });
  console.log('cdda.exe built');
}

async function fetchCyanrip() {
  if (fs.existsSync(CYANRIP.file) && sha(CYANRIP.file) === CYANRIP.sha256) return console.log('cyanrip.exe present');
  const res = await fetch(CYANRIP.url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`cyanrip download: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = crypto.createHash('sha256').update(buf).digest('hex');
  if (got !== CYANRIP.sha256) throw new Error(`cyanrip download: unexpected SHA-256 ${got}`);
  fs.writeFileSync(CYANRIP.file, buf);
  console.log('cyanrip.exe downloaded');
}

(async () => {
  buildCdda();
  await fetchCyanrip();
})().catch((e) => { console.error(e.message); process.exit(1); });
