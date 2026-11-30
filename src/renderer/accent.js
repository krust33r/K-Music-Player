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

/* ---- auto mode: dominant vivid colour of a cover ---- */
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
const coverCache = new Map();
// Resolves to a hex accent: the cover's vivid colour, white for greyscale artwork,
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
        c.width = c.height = 40;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, 40, 40);
        const d = g.getImageData(0, 0, 40, 40).data;
        // 24 hue buckets, weighted towards saturated mid-tones
        const bins = Array.from({ length: 24 }, () => ({ w: 0, h: 0, s: 0 }));
        for (let i = 0; i < d.length; i += 4) {
          const [h, s, l] = rgbToHsl(d[i], d[i + 1], d[i + 2]);
          const w = s * s * Math.max(0, 1 - Math.abs(l - 0.5) * 1.8);
          if (w < 0.03) continue;
          const b = bins[Math.floor(h * 24) % 24];
          b.w += w; b.h += h * w; b.s += s * w;
        }
        const best = bins.reduce((a, b) => (b.w > a.w ? b : a));
        // greyscale artwork (no real colour): white accent, like the "Blanc" preset
        let hex = NEUTRAL_ACCENT;
        if (best.w > 12) {
          // make it legible on the dark UI: vivid and fairly light
          const h = best.h / best.w;
          const s = Math.min(1, Math.max(0.65, best.s / best.w));
          hex = hslToHex(h, s, 0.64);
        }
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
