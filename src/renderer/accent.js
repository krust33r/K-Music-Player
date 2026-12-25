// Accent colour: one place that recolours the whole app (CSS variables, the logo,
// the sigle and the small SVG patterns), keeps text on the accent readable, and
// remembers the choice.
import { LOGO, SIGLE } from './brand.js';

export const DEFAULT_ACCENT = '#c6ff1a';
export const PRESETS = [
  ['Lime', '#c6ff1a'],
  ['Menthe', '#3dffb0'],
  ['Cyan', '#2de2ff'],
  ['Azur', '#5b8cff'],
  ['Violet', '#b18cff'],
  ['Rose', '#ff5fae'],
  ['Corail', '#ff6b4a'],
  ['Orange', '#ff9f1c'],
  ['Soleil', '#ffd60a'],
  ['Blanc', '#f2f2f2'],
];
export const NEUTRAL_ACCENT = '#f2f2f2'; // auto mode, black & white covers

const KEY = 'kmp.accent';
const svgUrl = (svg) => `data:image/svg+xml,${encodeURIComponent(svg)}`;
const urls = { logo: '', sigle: '' };

export function normalizeHex(v) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(v || '').trim());
  if (!m) return null;
  let h = m[1].toLowerCase();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return '#' + h;
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

// WCAG relative luminance, to pick dark or light text on top of the accent
function luminance([r, g, b]) {
  const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

// The saved setting is either a hex colour or "auto" (colour taken from the playing cover).
// Default (nothing saved yet): auto mode. The lime stays the fallback colour when nothing plays.
export function accentSetting() {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'auto' || v == null ? 'auto' : normalizeHex(v) || 'auto';
  } catch { return 'auto'; }
}
export function setAccentSetting(v) { try { localStorage.setItem(KEY, v); } catch {} }
// colour currently on screen (in auto mode: the last colour taken from a cover)
export function currentAccent() {
  const s = accentSetting();
  if (s !== 'auto') return s;
  try { return normalizeHex(localStorage.getItem(KEY + '.auto')) || DEFAULT_ACCENT; } catch { return DEFAULT_ACCENT; }
}

/* ---- auto mode: dominant colour of a cover, as the eye sees it ---- */
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToHex(h, s, l) {
  const f = (n) => { const k = (n + h * 12) % 12; const a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return '#' + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('');
}
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const ramp = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
const HUES = 36; // hue slices of 10 degrees
const MIN_CONTRAST = 6.1; // of a cover colour on the panels (WCAG asks 4.5 for small text)
const SATURATION = 1.2; // a touch more colour than the cover itself
const MAX_SOFT = 0.62; // of the weakest channel to the strongest (linear light): paler, a tint would pass for white
const PANEL_LUM = 0.0048; // #0f0f0f, the lightest large surface
const toByte = (c) => Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
// The accent of a small picture (RGBA pixels). Colours are compared in OKLab, where equal distances look
// equal: a soft blue spread over a whole cover counts as blue, although no pixel of it is vivid, and the
// tint of a nearly black pixel hardly counts. Vivid pixels weigh more, so a red logo on a black cover
// still gives red. The answer is white only when there is no visible colour at all.
// The colour keeps the character it has on the cover, soft or vivid, with just a little more saturation;
// its light is raised, like a longer exposure, until it stands out on the dark interface.
export function accentOfPixels(d) {
  const mass = new Float32Array(HUES), seen = [];
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    const r = LINEAR[d[i]], g = LINEAR[d[i + 1]], b = LINEAR[d[i + 2]];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const light = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    const chroma = Math.hypot(A, B);
    const w = chroma ** 1.4 * ramp(0.008, 0.03, chroma) * ramp(0.09, 0.30, light) * (1 - ramp(0.93, 1, light));
    if (w <= 0) continue;
    const h = ((Math.atan2(B, A) / (2 * Math.PI) + 1) % 1) * HUES;
    mass[Math.floor(h) % HUES] += w;
    seen.push(h, w, chroma, r, g, b);
  }
  // the strongest family of neighbouring hues (a colour is never a single slice)
  let best = 0, top = -1;
  for (let i = 0; i < HUES; i++) {
    let sum = 0;
    for (let k = -2; k <= 2; k++) sum += mass[(i + k + HUES) % HUES] * (3 - Math.abs(k));
    if (sum > top) { top = sum; best = i + 0.5; }
  }
  // its average colour, over 30 degrees on each side
  let W = 0, C = 0;
  const mean = [0, 0, 0]; // linear light
  for (let i = 0; i < seen.length; i += 6) {
    const off = Math.abs(seen[i] - best), w = seen[i + 1];
    if (Math.min(off, HUES - off) > 3) continue;
    W += w; C += seen[i + 2] * w;
    // each pixel counts by its colour, not by its light: a dark one is as good a witness as a bright one
    const e = w / Math.max(seen[i + 3], seen[i + 4], seen[i + 5]);
    for (let k = 0; k < 3; k++) mean[k] += seen[i + 3 + k] * e;
  }
  const chroma = W ? C / W : 0, share = (W / (d.length / 4)) * 1000;
  // greyscale artwork: white accent, like the "Blanc" preset. A faint tint must cover more of the picture than a vivid one
  if (share < 0.85 - 0.55 * ramp(0.03, 0.10, chroma)) return NEUTRAL_ACCENT;
  // more exposure: the strongest channel comes near its maximum (less near for a soft colour, whose other
  // channels follow close behind: it would end up almost white), the proportions unchanged
  const high = Math.max(...mean), soft = Math.min(...mean) / high; // 0: pure colour, 1: grey
  const widen = Math.max(1, (1 - MAX_SOFT) / Math.max(1e-6, 1 - soft)); // the faintest tints move away from grey
  const tint = (c) => LINEAR[Math.max(0, Math.round(255 - (255 - toByte(1 - (1 - c / high) * widen)) * SATURATION))];
  const light = mean.map((c) => tint(c) * (0.86 - 0.26 * ramp(0.1, 0.7, soft)));
  // a deep blue or red is still dark at that point: white is mixed in, just enough for the contrast
  const lum = 0.2126 * light[0] + 0.7152 * light[1] + 0.0722 * light[2], need = MIN_CONTRAST * (PANEL_LUM + 0.05) - 0.05;
  const mix = Math.max(0, (need - lum) / (1 - lum));
  return '#' + light.map((c) => toByte(c + (1 - c) * mix).toString(16).padStart(2, '0')).join('');
}
const coverCache = new Map();
// Resolves to a hex accent: the cover's dominant colour, white for greyscale artwork,
// or null when the image cannot be read.
export function accentFromCover(url) {
  if (!url) return Promise.resolve(null);
  if (coverCache.has(url)) return Promise.resolve(coverCache.get(url));
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 48;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, 48, 48);
        const hex = accentOfPixels(g.getImageData(0, 0, 48, 48).data);
        coverCache.set(url, hex);
        resolve(hex);
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
export const brandSrc = (name) => urls[name];

// Smooth, simultaneous colour change: the View Transitions API snapshots the UI, applies the
// new accent in one go, then crossfades old -> new on the GPU (animating the colour variable
// itself would restyle the whole page every frame). The recoloured logo/sigle are decoded
// before the new state is captured, so nothing switches late.
let transitioning = null;
// opts.update: extra DOM changes that must happen inside the same crossfade (e.g. the settings panel)
export async function transitionAccent(hex, opts = {}) {
  hex = normalizeHex(hex) || DEFAULT_ACCENT;
  const { update, ...applyOpts } = opts;
  const same = getComputedStyle(document.documentElement).getPropertyValue('--lime').trim().toLowerCase() === hex;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (same || reduce || !document.startViewTransition || document.hidden) { applyAccent(hex, applyOpts); update?.(); return hex; }
  try { await transitioning?.finished; } catch {}
  const vt = document.startViewTransition(async () => {
    applyAccent(hex, applyOpts);
    update?.();
    await Promise.all([...document.querySelectorAll('img[data-brand]')].map((img) => img.decode().catch(() => {})));
  });
  transitioning = vt;
  try { await vt.finished; } catch {}
  if (transitioning === vt) transitioning = null;
  return hex;
}

// save: true stores hex as the setting, 'auto' remembers it as the last auto colour, false stores nothing
// The accent is never dark: a colour below this luminance (custom colour, cover colour) is lightened,
// keeping its hue, until it reaches it. Text on the accent is therefore always dark (--ink).
const MIN_ACCENT_LUM = 0.2;
function lightAccent(hex) {
  let [h, s, l] = rgbToHsl(...rgb(hex));
  while (luminance(rgb(hex)) < MIN_ACCENT_LUM && l < 0.97) { l = Math.min(0.97, l + 0.02); hex = hslToHex(h, s, l); }
  return hex;
}
export function applyAccent(hex, { save = true } = {}) {
  hex = lightAccent(normalizeHex(hex) || DEFAULT_ACCENT);
  const [r, g, b] = rgb(hex);
  const root = document.documentElement.style;
  root.setProperty('--lime', hex);
  root.setProperty('--lime-rgb', `${r}, ${g}, ${b}`);
  root.setProperty('--lime-dim', `rgb(${Math.round(r * 0.72)}, ${Math.round(g * 0.72)}, ${Math.round(b * 0.72)})`);
  // text drawn on the accent (buttons, badges, toasts, play / pause): always dark, the accent never is
  root.setProperty('--ink', '#0a0a0a');

  // small SVG icons used in CSS (now-playing cover chevrons)
  const enc = encodeURIComponent(hex);
  const chev = (d) => `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${enc}' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='${d}'/%3E%3C/svg%3E")`;
  root.setProperty('--chev-up', chev('M6 15l6-6 6 6'));
  root.setProperty('--chev-down', chev('M6 9l6 6 6-6'));

  // logo + sigle, recoloured
  urls.logo = svgUrl(LOGO.replaceAll('__ACCENT__', hex));
  urls.sigle = svgUrl(SIGLE.replaceAll('__ACCENT__', hex));
  document.querySelectorAll('img[data-brand]').forEach((img) => { img.src = urls[img.dataset.brand]; });
  const icon = document.querySelector('link[rel="icon"]');
  if (icon) icon.href = urls.logo;

  try {
    if (save === 'auto') localStorage.setItem(KEY + '.auto', hex);
    else if (save) localStorage.setItem(KEY, hex);
  } catch {}
  return hex;
}
