// K Music Player — renderer
import { icon, hydrateIcons } from './icons.js';
import { openFixer } from './fixer.js';
import { initTooltips, setTip } from './tooltip.js';
import { openColorPicker } from './colorpicker.js';
import { overlayScrollbar } from './scrollbar.js';
import { createVisualizer, VIZ_MODES, SECRET_VIZ } from './visualizer.js';
import { EQ_TYPES, EQ_PRESETS, FREQ_MIN, FREQ_MAX, GAIN_MAX, Q_MIN, Q_MAX, defaultBands, defaultEq, preampOf, isFlat, createEqNodes, responseCurve } from './eq.js';
import { t as L, isMany, locale, getLang, setLang, LANGS, translateStatic } from './i18n.js';
import { initPlaylists, playlists, getPlaylist, createPlaylist, renamePlaylist, deletePlaylist, setPlaylistCover, addTracks, removeTrackAt, moveTrack } from './playlists.js';
import { applyAccent, transitionAccent, currentAccent, accentSetting, setAccentSetting, accentFromCover, brandSrc, PRESETS, DEFAULT_ACCENT } from './accent.js';
const api = window.kmp;
const $ = (s, r = document) => r.querySelector(s);
const view = $('#view');
applyAccent(currentAccent(), { save: false }); // before anything is painted: no flash of the default colour
hydrateIcons(); // swap the <i data-icon> placeholders of index.html for Lucide SVGs
initTooltips(); // custom tooltips for every [title]
translateStatic(document, setTip); // static texts of index.html in the interface language

/* ================= helpers ================= */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// file URLs: kmp:// in the app; the browser preview (scripts/preview-server.js) provides http ones
const media = api.mediaUrl || ((p) => 'kmp://media/' + encodeURIComponent(p));
const thumb = api.thumbUrl || ((p) => 'kmp://thumb/' + encodeURIComponent(p));
const norm = (s) => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
const cmp = (a, b) => collator.compare(a ?? '', b ?? '');
const sortName = (s) => String(s || '').replace(/^(the|les|le|la|l')\s*/i, '');
// French number format uses a narrow no-break space (U+202F) that Basement Grotesque
// does not have: swap it for a regular no-break space so "32 749" keeps its separator.
const fixSpaces = (s) => s.replace(/ /g, ' ');
// numbers in the interface language (French: narrow-space thousands, fixed above)
const nf = { format: (v) => fixSpaces(new Intl.NumberFormat(locale()).format(v)) };
const store = {
  get: (k, d) => { try { const v = localStorage.getItem('kmp.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('kmp.' + k, JSON.stringify(v)); } catch {} },
};

function fmtTime(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
}
function fmtLong(s) {
  s = Math.round(s || 0);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d} ${L('j')} ${h} h`;
  if (h) return `${h} h ${String(m).padStart(2, '0')}`;
  return m ? `${m} min` : '< 1 min';
}
function fmtSize(b) {
  if (!b) return null;
  const u = ['o', 'Ko', 'Mo', 'Go', 'To'].map((x) => L(x));
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toLocaleString(locale(), { maximumFractionDigits: 1 })} ${u[i]}`;
}
const plural = (n, one, many) => `${nf.format(n)} ${isMany(n) ? L(many) : L(one)}`;

function codecName(t) {
  if (t._cd) return 'CD';
  const c = String(t.codec || '');
  if (/layer 3/i.test(c)) return 'MP3';
  if (/vorbis/i.test(c)) return 'Vorbis';
  if (/pcm/i.test(c)) return /aiff/i.test(t.container || '') ? 'AIFF' : 'WAV';
  if (/mpeg-4|aac/i.test(c)) return 'AAC';
  return c.split(' ')[0].toUpperCase() || '?';
}
const isHiRes = (t) => (t.bitDepth || 0) > 16 || (t.sampleRate || 0) > 48000;
function quality(t) {
  const c = codecName(t);
  if (t.lossless) {
    const sr = t.sampleRate ? +(t.sampleRate / 1000).toFixed(1) : null;
    return `${c} ${t.bitDepth || 16}/${sr ?? '?'}`;
  }
  return t.bitrate ? `${c} ${t.bitrate}k` : c;
}
const fmtBadge = (t) => `<span class="fmt${isHiRes(t) ? ' hires' : ''}">${esc(quality(t))}</span>`;

const ICON = {
  play: icon('play', 'solid'),
  shuffle: icon('shuffle'),
  folder: icon('folder'),
  folderPlus: icon('folderPlus'),
  arrow: icon('arrow'),
  disc: icon('disc'),
  ext: icon('ext'),
  radio: icon('radio'),
  x: icon('x'),
  refresh: icon('refresh'),
  wand: icon('wand'),
  heart: icon('heart'),
  search: icon('search'),
  eq: icon('eq'),
  import: icon('import'),
  eject: icon('eject'),
  plus: icon('plus'),
  check: icon('check'),
  listPlus: icon('listPlus'),
  trash: icon('trash'),
  pencil: icon('pencil'),
  playlists: icon('playlists'),
  imagePlus: icon('imagePlus'),
  mosaic: icon('mosaic'),
  listStart: icon('listStart'),
  listEnd: icon('listEnd'),
  fileUp: icon('fileUp'),
  fileDown: icon('fileDown'),
};

// Stable album id derived from "album artist + album" (survives rescans and tag edits elsewhere)
function albumId(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return 'a' + (h >>> 0).toString(36);
}
// playing indicator: three SVG strokes with round line caps (true half circles at any size),
// their length animated in CSS (see .eq in styles.css)
const eq = '<svg class="eq" viewBox="0 0 13 12" aria-hidden="true"><path transform="translate(1.5 0)"/><path transform="translate(6.5 0)"/><path transform="translate(11.5 0)"/></svg>';

function art(cover, label, { full = false } = {}) {
  if (!cover) return `<div class="placeholder" title="${esc(label || '')}"><img data-brand="sigle" src="${brandSrc('sigle')}" alt="" draggable="false"></div>`;
  return `<img loading="lazy" decoding="async" src="${full ? media(cover) : thumb(cover)}" alt="" draggable="false">`;
}
// Images fade in once loaded (inline handlers are blocked by the CSP).
document.addEventListener('load', (e) => { if (e.target.tagName === 'IMG') e.target.classList.add('loaded'); }, true);
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

/* ================= library index ================= */
let lib = { roots: [], tracks: [] };
let byId = new Map();
let albums = [], albumById = new Map();
let artists = [], artistByName = new Map();
let genres = [], genreByName = new Map();
let years = new Map();

const UNKNOWN_LABELS = new Set(['Artiste inconnu', 'Album inconnu', 'Artistes divers']);
const unknownLabel = (v) => (UNKNOWN_LABELS.has(v) ? L(v) : v);
function buildIndex() {
  byId = new Map(lib.tracks.map((t) => [t.id, t]));
  const am = new Map();
  for (const t of lib.tracks) {
    // placeholders written by the scanner ("Artiste inconnu"…) are shown in the interface language;
    // the album key (and so its id) keeps using the stored values
    t._o ||= { artist: t.artist, album: t.album, albumArtist: t.albumArtist };
    t.artist = unknownLabel(t._o.artist);
    t.album = unknownLabel(t._o.album);
    t.albumArtist = unknownLabel(t._o.albumArtist);
    t._s = norm(t.title); // search: each kind of result matches on its own name only (track title here)
    const key = norm(t._o.albumArtist) + '\u0000' + norm(t._o.album);
    let a = am.get(key);
    if (!a) am.set(key, (a = { id: albumId(key), title: t.album, artist: t.albumArtist, tracks: [], genres: new Set(), year: null, added: 0, duration: 0, cover: null, label: null, size: 0 }));
    a.tracks.push(t);
    t.genre.forEach((g) => a.genres.add(g));
    if (t.year && (!a.year || t.year < a.year)) a.year = t.year;
    a.added = Math.max(a.added, t.added || 0);
    a.duration += t.duration || 0;
    a.size += t.size || 0;
    a.cover ||= t.cover;
    a.label ||= t.label;
    t._album = a;
  }
  albums = [...am.values()];
  albumById = new Map();
  for (const a of albums) {
    a.tracks.sort((x, y) => (x.disc || 1) - (y.disc || 1) || (x.track || 999) - (y.track || 999) || cmp(x.title, y.title));
    a.genres = [...a.genres];
    a.discs = new Set(a.tracks.map((t) => t.disc || 1)).size;
    const counts = {};
    a.tracks.forEach((t) => { const q = quality(t); counts[q] = (counts[q] || 0) + 1; });
    a.quality = Object.entries(counts).sort((x, y) => y[1] - x[1])[0][0];
    a.hires = a.tracks.some(isHiRes);
    a.lossless = a.tracks.every((t) => t.lossless); // the whole album is lossless
    a.codec = codecName(a.tracks[0]);
    a._s = norm(a.title); // search: album title only
    albumById.set(a.id, a);
  }

  artistByName = new Map();
  for (const a of albums) {
    let ar = artistByName.get(a.artist);
    if (!ar) artistByName.set(a.artist, (ar = { name: a.artist, albums: [], tracks: 0, duration: 0, genres: new Set(), cover: null }));
    ar.albums.push(a);
    ar.tracks += a.tracks.length;
    ar.duration += a.duration;
    a.genres.forEach((g) => ar.genres.add(g));
  }
  artists = [...artistByName.values()];
  for (const ar of artists) {
    ar.albums.sort((x, y) => (x.year || 9999) - (y.year || 9999) || cmp(x.title, y.title));
    ar.cover = [...ar.albums].reverse().find((a) => a.cover)?.cover || null;
    ar.genres = [...ar.genres];
    ar._s = norm(ar.name);
  }

  const gm = new Map();
  for (const a of albums) {
    for (const g of a.genres) {
      const k = norm(g);
      let G = gm.get(k);
      if (!G) gm.set(k, (G = { name: g, albums: [], tracks: 0, duration: 0 }));
      G.albums.push(a);
      G.tracks += a.tracks.filter((t) => t.genre.some((x) => norm(x) === k)).length;
      G.duration += a.duration;
    }
  }
  genres = [...gm.values()];
  genreByName = new Map(genres.map((g) => [norm(g.name), g]));

  computeSortGroups();
  years = new Map();
  for (const a of albums) if (a.year) (years.get(a.year) || years.set(a.year, []).get(a.year)).push(a);

  const total = lib.tracks.reduce((s, t) => s + (t.duration || 0), 0);
  const size = lib.tracks.reduce((s, t) => s + (t.size || 0), 0);
  renderLibStats(total, size);
  buildCdTracks(); // the disc in the drive (its tracks are not part of the library)
  addExternalTracks(); // files opened from Windows that are not in the library
  refreshOpenFiles();  // files rewritten while they are playing or preloaded
}

/* ---- library stats tiles (sidebar) ---- */
function renderLibStats(seconds, bytes) {
  const box = $('#lib-stats');
  if (!lib.tracks.length) { box.innerHTML = ''; return; }
  const hours = seconds / 3600;
  const [time, timeUnit] = hours >= 1 ? [Math.round(hours), 'h'] : [Math.round(seconds / 60), 'min'];
  const gb = bytes / 1024 ** 3;
  const [disk, diskUnit, diskDec] = gb >= 1000 ? [gb / 1024, L('To'), 1] : gb >= 1 ? [gb, L('Go'), gb < 10 ? 1 : 0] : [bytes / 1024 ** 2, L('Mo'), 0];
  const stats = [
    { key: 'albums', v: albums.length, label: isMany(albums.length) ? L('Albums') : L('Album') },
    { key: 'tracks', v: lib.tracks.length, label: isMany(lib.tracks.length) ? L('Titres') : L('Titre') },
    { key: 'time', v: time, unit: timeUnit, label: L("Heures d'écoute") },
    { key: 'disk', v: disk, unit: diskUnit, dec: diskDec, label: L('Stockage') },
  ];
  if (!box.children.length) {
    box.innerHTML = `<div class="stat-stage">${stats.map((s, i) => `<div class="stat-slide${i === 0 ? ' on' : ''}" data-stat="${s.key}">
        <b><span class="n" data-v="0">0</span><small></small></b><span class="l"></span></div>`).join('')}</div>
      <div class="stat-dots">${stats.map((_, i) => `<i${i === 0 ? ' class="on"' : ''}></i>`).join('')}</div>`;
    box.title = L('Cliquer pour la statistique suivante');
    startStatRotation(box);
  }
  for (const s of stats) {
    const el = box.querySelector(`[data-stat="${s.key}"]`);
    el.querySelector('small').textContent = s.unit || '';
    el.querySelector('.l').textContent = s.key === 'time' && s.unit === 'min' ? L("Minutes d'écoute") : s.label;
    countUp(el.querySelector('.n'), s.v, s.dec || 0);
  }
}
// Rotating counter: one statistic at a time, next one every 4 s (click = next).
// Paused while the pointer is over it or the window is hidden.
function startStatRotation(box) {
  let i = 0, timer = 0;
  const show = (n) => {
    const slides = box.querySelectorAll('.stat-slide'), dots = box.querySelectorAll('.stat-dots i');
    i = n % slides.length;
    slides.forEach((s, k) => s.classList.toggle('on', k === i));
    dots.forEach((d, k) => d.classList.toggle('on', k === i));
  };
  const stop = () => { clearInterval(timer); timer = 0; };
  const start = () => { stop(); if (!document.hidden && !box.matches(':hover')) timer = setInterval(() => show(i + 1), 4000); };
  box.addEventListener('click', () => { show(i + 1); start(); });
  box.addEventListener('mouseenter', stop);
  box.addEventListener('mouseleave', start);
  document.addEventListener('visibilitychange', start);
  start();
}
// numbers roll up to their new value
function countUp(el, to, dec) {
  const from = parseFloat(el.dataset.v) || 0;
  el.dataset.v = to;
  const fmt = (v) => fixSpaces(v.toLocaleString('fr-FR', { minimumFractionDigits: dec, maximumFractionDigits: dec }));
  if (from === to) { el.textContent = fmt(to); return; }
  const start = performance.now(), dur = 900;
  const step = (now) => {
    const k = Math.min(1, (now - start) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(from + (to - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ---- groups of the albums / artists views ----
   Each sort shows its items in groups (letter, year, month added, genre, tiers), their headers
   stuck at the top while scrolling. The genre of an album is its first genre,
   written the same way whatever the tags say ("Black  Metal", "black Metal" -> "Black Metal");
   a genre held by a single album goes to "Other genres", "Unknown genre" counts as none. */
const OTHER_GENRES = '\u0001other';
const genreKeyOf = (g) => norm(g).replace(/[^a-z0-9]+/g, '');
const NO_GENRE = new Set(['', 'unknown', 'unknowngenre', 'genreinconnu', 'inconnu', 'none', 'other', 'misc', 'genre']);
function computeSortGroups() {
  const spell = new Map(), count = new Map();
  for (const a of albums) {
    const g = a.genres[0], k = g ? genreKeyOf(g) : '';
    if (NO_GENRE.has(k)) continue;
    count.set(k, (count.get(k) || 0) + 1);
    const m = spell.get(k) || new Map();
    const tidy = g.trim().replace(/\s+/g, ' ');
    m.set(tidy, (m.get(tidy) || 0) + 1);
    spell.set(k, m);
  }
  const best = (k) => [...spell.get(k)].sort((x, y) => y[1] - x[1] || (/[A-Z]/.test(y[0][0]) - /[A-Z]/.test(x[0][0])))[0][0];
  for (const a of albums) {
    const g = a.genres[0], k = g ? genreKeyOf(g) : '';
    a._g = NO_GENRE.has(k) ? null : count.get(k) < 2 ? OTHER_GENRES : best(k);
  }
  // an artist's genre: the one most of their albums have
  for (const ar of artists) {
    const c = new Map();
    for (const a of ar.albums) if (a._g && a._g !== OTHER_GENRES) c.set(a._g, (c.get(a._g) || 0) + 1);
    ar._g = [...c].sort((x, y) => y[1] - x[1])[0]?.[0] ?? (ar.albums.some((a) => a._g === OTHER_GENRES) ? OTHER_GENRES : null);
  }
}
const genreLabel = (g) => (g === OTHER_GENRES ? L('Autres genres') : g || L('Sans genre'));
const genreLast = (g) => (g === OTHER_GENRES ? 1 : g ? 0 : 2); // "other genres", then "no genre", always at the end

// play counts, from the listening log (plays.log), by album and by artist
const playCounts = { album: new Map(), artist: new Map(), version: 0 };
const albumPlayKey = (artist, album) => `${titleKey(artist)}\n${titleKey(album)}`;
function countPlay(p) {
  const ak = albumPlayKey(p.aa || p.ar, p.al), rk = titleKey(p.aa || p.ar);
  playCounts.album.set(ak, (playCounts.album.get(ak) || 0) + 1);
  playCounts.artist.set(rk, (playCounts.artist.get(rk) || 0) + 1);
  playCounts.version++;
}
const albumPlayCount = (a) => playCounts.album.get(albumPlayKey(a.artist, a.title)) || 0;
const artistPlayCount = (ar) => playCounts.artist.get(titleKey(ar.name)) || 0;
const qualityRank = (a) => (a.hires ? 2 : a.lossless ? 1 : 0);

const monthFmt = () => new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric' });
const capFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// A-Z; digits and signs: '#'; other scripts (Cyrillic, Japanese...): one group of their own
const OTHER_SCRIPTS = '\u0002';
// Latin letters that do not break down into a base letter (Æther, Øyvind, Łódź...) go with it,
// as the alphabetical sort puts them there
const LATIN_EXTRA = { Æ: 'A', Ø: 'O', Œ: 'O', ß: 'S', Đ: 'D', Ð: 'D', Ł: 'L', Þ: 'T', Ħ: 'H', Ŧ: 'T', 'ẞ': 'S' };
const letterOf = (s) => {
  let c = norm(s).charAt(0).toUpperCase();
  c = LATIN_EXTRA[c] || c;
  return /[A-Z]/.test(c) ? c : /\p{L}/u.test(c) ? OTHER_SCRIPTS : '#';
};
// '#' always first, other scripts always last, whatever the direction (letter groups stay whole)
const letterRank = (s) => { const l = letterOf(s); return l === '#' ? -1 : l === OTHER_SCRIPTS ? 1 : 0; };
const letterLabel = (s) => { const l = letterOf(s); return l === OTHER_SCRIPTS ? L('Autres écritures') : l; };
const tierOf = (n, steps) => steps.find(([min]) => n >= min)[1];
const PLAY_TIERS = [[50, '50 écoutes et plus'], [10, '10 à 49 écoutes'], [1, '1 à 9 écoutes'], [0, 'Jamais écoutés']];
// the group of an item for the sort on screen (null: no groups)
function groupOf(kind, key, x) {
  if (kind === 'albums') {
    switch (key) {
      case 'artist': return letterLabel(sortName(x.artist));
      case 'title': return letterLabel(x.title);
      case 'year': return x.year ? String(x.year) : L('Sans date');
      case 'genre': return genreLabel(x._g);
      case 'added': return x.added ? capFirst(monthFmt().format(x.added)) : L('Sans date');
      case 'plays': return L(tierOf(albumPlayCount(x), PLAY_TIERS));
      case 'quality': return [L('Compressé'), L('Sans perte'), 'Hi-Res'][qualityRank(x)];
    }
  } else if (kind === 'artists') {
    switch (key) {
      case 'name': return letterLabel(sortName(x.name));
      case 'albums': return L(tierOf(x.albums.length, [[10, '10 albums et plus'], [5, '5 à 9 albums'], [2, '2 à 4 albums'], [1, '1 album']]));
      case 'tracks': return L(tierOf(x.tracks, [[100, '100 titres et plus'], [50, '50 à 99 titres'], [10, '10 à 49 titres'], [0, 'Moins de 10 titres']]));
      case 'plays': return L(tierOf(artistPlayCount(x), PLAY_TIERS));
      case 'genre': return genreLabel(x._g);
    }
  }
  return null;
}

// a sorted list shown in groups (albums and artists views, genre pages)
function groupedList(list, kind, card, unitOne, unitMany) {
  const key = sortState[kind].key;
  const groups = [];
  for (const x of list) {
    const g = groupOf(kind, key, x);
    if (!groups.length || groups[groups.length - 1].k !== g) groups.push({ k: g, items: [] });
    groups[groups.length - 1].items.push(x);
  }
  if (groups.length === 1 && groups[0].k == null) return `<div class="grid">${chunked(list, card)}</div>`;
  jumpGroups = groups.length >= 4 ? { list: groups.map((g) => ({ label: g.k, n: g.items.length })), one: unitOne, many: unitMany } : null;
  const jump = jumpGroups ? ` class="jumpable" title="${L('Aller à un autre groupe')}"` : '';
  const groupHtml = (g) => `<section class="group" data-group="${groups.indexOf(g)}"><div class="group-label"><div class="gl"><h3${jump}>${esc(g.k)}</h3><span>${plural(g.items.length, unitOne, unitMany)}</span></div></div>
    <div class="grid">${g.items.map(card).join('')}</div></section>`;
  // whole groups per slice: the first slice holds at least ~72 items
  let firstGroups = 0, n = 0;
  const need = Math.max(72, Math.ceil(screenCapacity() * 1.5));
  while (firstGroups < groups.length && n < need) n += groups[firstGroups++].items.length;
  return groups.slice(0, firstGroups).map(groupHtml).join('') + chunked(groups.slice(firstGroups), groupHtml, 0, 1);
}

/* jump grid: a click on a group header (the big "A", "2009", "Black Metal"...) opens, over the
   view, a panel with every group of the page and its count; a click on one goes there. A click
   in the empty area around the panel, or Esc, closes it. */
let jumpGroups = null; // [{ label, n }] of the page on screen, with its unit words
function openJumpGrid(fromIndex) {
  if (!jumpGroups) return;
  closeJumpGrid();
  const { list, one, many } = jumpGroups;
  // the size of the tiles follows the labels (letters, years, words), the end groups aside
  const special = new Set([L('Autres écritures'), L('Autres genres'), L('Sans genre'), L('Sans date')]);
  const longest = Math.max(...list.filter((g) => !special.has(g.label)).map((g) => g.label.length));
  const size = longest <= 2 ? 'short' : longest <= 4 ? 'mid' : 'long';
  const el = document.createElement('div');
  el.className = 'jump-grid';
  el.innerHTML = `<div class="jump-panel ${size}">
    <div class="jump-head"><div class="eyebrow">${L('Aller à')}</div></div>
    <div class="jump-list scroll-fade">${list.map((g, i) => `<button class="jump-item ${i === fromIndex ? 'on' : ''} ${special.has(g.label) ? 'end' : ''}" data-jump="${i}" title="${esc(g.label)}"><b>${esc(g.label)}</b><span>${size === 'short' && !special.has(g.label) ? nf.format(g.n) : plural(g.n, one, many)}</span></button>`).join('')}</div>
  </div>`;
  const r = view.getBoundingClientRect();
  // inside the view's own left / top border (1px), so the blur leaves it visible
  Object.assign(el.style, { left: `${r.left + 1}px`, top: `${r.top + 1}px`, width: `${r.width - 1}px`, height: `${r.height - 1}px` });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-jump]');
    if (b) { jumpToGroup(+b.dataset.jump); closeJumpGrid(); return; }
    if (!e.target.closest('.jump-panel')) closeJumpGrid(); // the empty area around the panel
  });
  document.body.appendChild(el);
  bindScrollFade(el.querySelector('.jump-list')); // fades at the top / bottom when there is more to scroll
  requestAnimationFrame(() => el.classList.add('open'));
  el.querySelector('.jump-item.on')?.scrollIntoView({ block: 'center' });
}
function closeJumpGrid() {
  const el = document.querySelector('.jump-grid');
  if (!el) return false;
  el.classList.remove('open');
  setTimeout(() => el.remove(), 200);
  return true;
}
function jumpToGroup(i) {
  flushDeferred();
  const sec = view.querySelector(`.group[data-group="${i}"]`);
  if (!sec) return;
  view.scrollTo({ top: view.scrollTop + sec.getBoundingClientRect().top - view.getBoundingClientRect().top, behavior: 'instant' });
}
view.addEventListener('click', (e) => {
  const h = e.target.closest('.group-label h3');
  if (h && jumpGroups) { e.stopPropagation(); openJumpGrid(+h.closest('.group').dataset.group); }
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && closeJumpGrid()) e.stopImmediatePropagation(); }, true);

/* artist photos (artists view): looked up on Deezer as the cards come into view, checked
   against the artist's albums (no homonym), kept by the main process (artistinfo.js) */
const artistPhotos = new Map(); // name -> url | null
let photoObserver = null;
function observeArtistPhotos() {
  if (!store.get('artistPhotos', true) || !api.artistPhoto || route.view !== 'artists' || query) return;
  photoObserver ||= new IntersectionObserver((list) => {
    for (const e of list) {
      if (!e.isIntersecting) continue;
      photoObserver.unobserve(e.target);
      const name = e.target.dataset.artist, ar = artistByName.get(name);
      if (!ar || artistPhotos.has(name)) continue;
      artistPhotos.set(name, null);
      api.artistPhoto(name, ar.albums.map((a) => a.title)).then((r) => {
        const url = r.ok ? r.data : null;
        artistPhotos.set(name, url);
        if (url) for (const c of view.querySelectorAll(`.card.round[data-artist="${CSS.escape(name)}"] .art`)) c.innerHTML = artistPhotoImg(url);
      });
    }
  }, { root: view, rootMargin: '300px' });
  for (const c of view.querySelectorAll('.card.round[data-artist]:not([data-ph])')) { c.dataset.ph = '1'; if (!artistPhotos.has(c.dataset.artist)) photoObserver.observe(c); }
}
const artistPhotoImg = (url) => `<img class="artist-photo" src="${esc(url)}" alt="" draggable="false">`;

/* ================= sorting ================= */
const SORTS = {
  albums: {
    artist: { label: 'Artiste', fn: (a, b) => cmp(letterOf(sortName(a.artist)), letterOf(sortName(b.artist))) || cmp(sortName(a.artist), sortName(b.artist)) || (a.year || 0) - (b.year || 0) || cmp(a.title, b.title), last: (a) => letterRank(sortName(a.artist)) },
    title: { label: 'Titre', fn: (a, b) => cmp(letterOf(a.title), letterOf(b.title)) || cmp(a.title, b.title), last: (a) => letterRank(a.title) },
    year: { label: 'Année', fn: (a, b) => (a.year || 0) - (b.year || 0) || cmp(sortName(a.artist), sortName(b.artist)), last: (a) => (a.year ? 0 : 1) },
    added: { label: 'Ajout', fn: (a, b) => a.added - b.added },
    genre: { label: 'Genre', fn: (a, b) => cmp(a._g || '', b._g || '') || cmp(sortName(a.artist), sortName(b.artist)), last: (a) => genreLast(a._g) },
    plays: { label: 'Écoutes', fn: (a, b) => albumPlayCount(a) - albumPlayCount(b) || cmp(sortName(b.artist), sortName(a.artist)) },
    quality: { label: 'Qualité', fn: (a, b) => qualityRank(a) - qualityRank(b) || cmp(sortName(b.artist), sortName(a.artist)) },
  },
  artists: {
    name: { label: 'Nom', fn: (a, b) => cmp(letterOf(sortName(a.name)), letterOf(sortName(b.name))) || cmp(sortName(a.name), sortName(b.name)), last: (a) => letterRank(sortName(a.name)) },
    albums: { label: 'Albums', fn: (a, b) => a.albums.length - b.albums.length || a.tracks - b.tracks },
    tracks: { label: 'Titres', fn: (a, b) => a.tracks - b.tracks },
    plays: { label: 'Écoutes', fn: (a, b) => artistPlayCount(a) - artistPlayCount(b) || cmp(sortName(b.name), sortName(a.name)) },
    genre: { label: 'Genre', fn: (a, b) => cmp(a._g || '', b._g || '') || cmp(sortName(a.name), sortName(b.name)), last: (a) => genreLast(a._g) },
  },
  genres: {
    count: { label: 'Albums', fn: (a, b) => a.albums.length - b.albums.length },
    name: { label: 'Nom', fn: (a, b) => cmp(a.name, b.name) },
    duration: { label: 'Durée', fn: (a, b) => a.duration - b.duration },
  },
  tracks: {
    title: { label: 'Titre', fn: (a, b) => cmp(a.title, b.title) },
    artist: { label: 'Artiste', fn: (a, b) => cmp(sortName(a.artist), sortName(b.artist)) || (a.year || 0) - (b.year || 0) || cmp(a.album, b.album) || (a.disc || 1) - (b.disc || 1) || (a.track || 0) - (b.track || 0) },
    album: { label: 'Album', fn: (a, b) => cmp(a.album, b.album) || (a.disc || 1) - (b.disc || 1) || (a.track || 0) - (b.track || 0) },
    year: { label: 'Année', fn: (a, b) => (a.year || 0) - (b.year || 0) || cmp(a.album, b.album) || (a.track || 0) - (b.track || 0) },
    genre: { label: 'Genre', fn: (a, b) => cmp(a.genre[0] || '~', b.genre[0] || '~') },
    format: { label: 'Format', fn: (a, b) => (a.lossless - b.lossless) || (a.bitDepth || 0) - (b.bitDepth || 0) || (a.sampleRate || 0) - (b.sampleRate || 0) || (a.bitrate || 0) - (b.bitrate || 0) },
    duration: { label: 'Durée', fn: (a, b) => a.duration - b.duration },
  },
  years: { year: { label: 'Année', fn: () => 0 } },
};
const sortState = store.get('sort', {
  albums: { key: 'artist', dir: 1 }, artists: { key: 'name', dir: 1 }, genres: { key: 'count', dir: -1 },
  tracks: { key: 'artist', dir: 1 }, years: { key: 'year', dir: -1 },
});
// Sorting 30 000+ tracks with a locale collator is costly: results are cached per list and
// per sort order. The cache is keyed by the list itself, so a rebuilt library invalidates it.
const sortCache = new WeakMap();
function sorted(list, kind) {
  if (kind !== 'tracks' && kind !== 'years') ensureSort(kind);
  const s = sortState[kind];
  const key = `${kind}|${s.key}|${s.dir}|${s.key === 'plays' ? playCounts.version : ''}`;
  let byKey = sortCache.get(list);
  if (!byKey) sortCache.set(list, (byKey = new Map()));
  if (byKey.has(key)) return byKey.get(key);
  const { fn, last } = SORTS[kind][s.key];
  const out = [...list].sort((a, b) => (last ? last(a) - last(b) : 0) || s.dir * fn(a, b));
  byKey.set(key, out);
  return out;
}
function sorter(kind) {
  if (SORTS[kind] && kind !== 'tracks' && kind !== 'years') ensureSort(kind);
  const s = sortState[kind];
  const keys = kind === 'tracks' || kind === 'years' ? Object.entries(SORTS[kind]) : sortKeys(kind);
  return `<div class="sorter">${keys.length > 1 ? keys.map(([k, v]) => `<button data-sort="${kind}:${k}" class="${s.key === k ? 'active' : ''}">${L(v.label)}</button>`).join('') : ''}
    <button class="dir ${s.dir < 0 ? 'desc' : ''}" data-sortdir="${kind}" title="${L("Inverser l'ordre")}">${ICON.arrow}</button></div>`;
}

/* ================= routing ================= */
let route = store.get('route', { view: 'albums' });
if (!['albums', 'artists', 'genres', 'years', 'tracks', 'playlists', 'settings'].includes(route.view)) route = { view: 'albums' };
// Browser-like history: back / forward stacks, each entry remembers its scroll position
const historyStack = [];
const forwardStack = [];
let query = '';
let viewTracks = [];
let onViewScroll = null;

const here = () => ({ ...route, scroll: view.scrollTop });
/* Page changes: a short crossfade (View Transitions API), and the clicked album cover grows into
   the cover of the album page. Skipped while the accent colour is crossfading (one transition at
   a time) and with reduced motion. */
let navSource = null; // cover (.art) of the clicked card, set by the click handler
let accentBusy = false;
function navTransition(update) {
  const src = navSource;
  navSource = null;
  if (!document.startViewTransition || accentBusy || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) { update(); return; }
  const root = document.documentElement;
  if (src?.isConnected) src.style.viewTransitionName = 'cover';
  root.classList.add('nav-vt');
  let dest = null;
  const vt = document.startViewTransition(() => {
    if (src) src.style.viewTransitionName = '';
    update();
    dest = src && view.querySelector('.hero > .art');
    if (dest) dest.style.viewTransitionName = 'cover';
  });
  vt.finished.catch(() => {}).finally(() => { root.classList.remove('nav-vt'); if (dest) dest.style.viewTransitionName = ''; });
}
function go(v, param = null) {
  if (route.view === v && route.param === param && !query) return; // already there
  historyStack.push(here());
  forwardStack.length = 0; // a new navigation drops the "forward" branch
  route = { view: v, param };
  if (query) { query = ''; $('#search').value = ''; }
  closeNP();
  navTransition(() => render());
}
function travel(from, to) {
  const target = from.pop();
  if (!target) return;
  to.push(here());
  route = { view: target.view, param: target.param };
  if (query) { query = ''; $('#search').value = ''; }
  closeNP();
  navTransition(() => render(target.scroll));
}
const back = () => travel(historyStack, forwardStack);
const forward = () => travel(forwardStack, historyStack);

function render(scroll = 0, animate = scroll === 0) {
  closePlMenu();
  sel.ids.clear();
  sel.anchor = null;
  if (NAV_VIEWS.some(([v]) => v === route.view) && !navShown(route.view)) route = { view: NAV_VIEWS.find(([v]) => navShown(v))[0] };
  if (['albums', 'artists', 'genres', 'years', 'tracks', 'playlists', 'radios', 'settings'].includes(route.view)) store.set('route', route);
  // a playlist page keeps the "Playlists" entry lit (it is that section's own page)
  const section = route.view === 'playlist' ? 'playlists' : route.view;
  document.querySelectorAll('#nav a, .sidebar-foot a').forEach((a) => a.classList.toggle('active', a.dataset.view === section));
  $('#eq-btn')?.classList.toggle('active', route.view === 'eq');
  $('#back').disabled = !historyStack.length;
  $('#forward').disabled = !forwardStack.length;
  onViewScroll = null;
  viewTracks = [];
  let html;
  jumpGroups = null;
  closeJumpGrid();
  deferred.length = 0;
  deferred.full = false;
  const token = ++renderToken;
  if (!lib.roots.length) html = emptyView();
  else if (query) html = searchView();
  else html = ({
    albums: albumsView, artists: artistsView, genres: genresView, years: yearsView, tracks: tracksView,
    settings: settingsView, album: albumView, artist: artistView, genre: genreView,
    playlists: playlistsView, playlist: playlistView, cd: cdView, eq: eqView, radios: radiosView,
  }[route.view] || albumsView)(route.param);
  view.innerHTML = html;
  stagger(view, animate); // no entrance animation when coming back to a scrolled page or after an edit
  // restoring a scroll position or jumping to an anchor needs the whole page right away
  if (scroll > 0 || deferred.full) flushDeferred();
  else pumpDeferred(token);
  view.scrollTop = scroll;
  observeArtistPhotos();
  afterRender?.();
  afterRender = null;
  kIdx = -1;
  if (query) highlightResults();
  fitHero();
  markPlaying();
}
let afterRender = null;

/* ---- big page titles (album, artist, genre, playlist): two lines at most ----
   The title keeps its large CSS size whenever it fits in two lines without cutting a word.
   Otherwise, two tricks before making it small:
   1. the narrower cut of the typeface (Basement instead of Basement Expanded), which holds
      far more letters per line at the same size, when it allows a clearly bigger size;
   2. the largest size that fits (binary search).
   Below HERO_MIN it is clamped to two lines with an ellipsis. Re-fitted whenever the main
   view changes width (window, queue panel). */
/* Cover: when there is room, as tall as the text block next to it (eyebrow to chips), so the
   two read as one block; never less than its CSS size, never more than 36% of the hero width
   (the title keeps room). The title is re-fitted to the width left. */
const HERO_ART_SHARE = 0.36;
function fitHero() {
  const art = view.querySelector('.hero > .art');
  if (art) art.style.width = '';
  fitHeroTitle();
  const text = view.querySelector('.hero-text');
  if (!art || !text) return;
  const hero = art.parentElement, cs = getComputedStyle(hero);
  const room = (hero.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) * HERO_ART_SHARE;
  const base = art.offsetWidth;
  const target = Math.floor(Math.min(room, text.offsetHeight));
  if (target <= base + 2) return;
  art.style.width = `${target}px`;
  fitHeroTitle(); // less width for the text: the title may have to shrink, the block may get shorter
  art.style.width = `${Math.max(base, Math.floor(Math.min(room, text.offsetHeight)))}px`;
}const HERO_MIN = 24;
function fitHeroTitle() {
  const h = view.querySelector('.hero h1');
  if (!h) return;
  h.style.fontSize = '';
  h.classList.remove('clamped', 'narrow');
  const max = parseFloat(getComputedStyle(h).fontSize);
  const fits = () => Math.round(h.scrollHeight / parseFloat(getComputedStyle(h).lineHeight)) <= 2 && h.scrollWidth <= h.clientWidth + 1;
  if (fits()) return;
  const best = () => { // largest size that fits, HERO_MIN if none
    let lo = HERO_MIN, hi = max;
    for (let i = 0; i < 9 && hi - lo > 0.5; i++) {
      const mid = (lo + hi) / 2;
      h.style.fontSize = `${mid}px`;
      if (fits()) lo = mid; else hi = mid;
    }
    return Math.floor(lo);
  };
  const wide = best();
  h.classList.add('narrow');
  h.style.fontSize = '';
  const narrow = fits() ? max : best();
  if (narrow < wide * 1.15) h.classList.remove('narrow'); // the expanded cut stays unless the narrow one wins clearly
  h.style.fontSize = h.classList.contains('narrow') && narrow === max ? '' : `${h.classList.contains('narrow') ? narrow : wide}px`;
  if (!fits()) h.classList.add('clamped');
}
{
  let w = 0, raf = 0;
  new ResizeObserver(() => {
    if (view.clientWidth === w) return;
    w = view.clientWidth;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(fitHero);
  }).observe(view);
  document.fonts?.ready.then(fitHero); // measured again once the display font is in
}

/* ---- smooth scroll that stays on target ----
   Off-screen cards use an estimated size (content-visibility), so the page height changes
   while scrolling past them: the target position is re-measured every frame, then snapped. */
function scrollToEl(el, duration = 500) {
  if (!el) return;
  const offset = () => el.getBoundingClientRect().top - view.getBoundingClientRect().top - 8;
  const start = performance.now(), from = view.scrollTop;
  const step = (now) => {
    const k = Math.min(1, (now - start) / duration);
    const e = 1 - Math.pow(1 - k, 3);
    const target = view.scrollTop + offset(); // current, re-measured target
    view.scrollTop = from + (target - from) * e;
    if (k < 1) requestAnimationFrame(step);
    else requestAnimationFrame(() => { view.scrollTop += offset(); }); // final snap once layout settled
  };
  requestAnimationFrame(step);
}

/* ---- progressive rendering ----
   Big grids (thousands of albums) are rendered in slices: the first slice (what is on
   screen) immediately, the rest inserted before a hidden <template class="more"> marker,
   one slice per task, so navigation never freezes the UI. */
const deferred = []; // functions returning HTML, in page order
let renderToken = 0;
const MORE = '<template class="more"></template>';
// first slice: at least 1.5 screens of cards, so even a 4K / 5120x1440 window is filled at once
function chunked(items, toHtml, first = Math.max(72, Math.ceil(screenCapacity() * 1.5)), size = 240) {
  for (let i = first; i < items.length; i += size) {
    const part = items.slice(i, i + size);
    deferred.push(() => part.map(toHtml).join(''));
  }
  return items.slice(0, first).map(toHtml).join('') + (items.length > first ? MORE : '');
}
function insertSlice(html) {
  const marker = view.querySelector('template.more');
  if (!marker) { deferred.length = 0; return; }
  marker.insertAdjacentHTML('beforebegin', html);
  observeArtistPhotos();
}
// once everything is inserted the marker goes away, so ":last-child" rules (bottom spacing) apply
const removeMarker = () => view.querySelector('template.more')?.remove();
function flushDeferred() {
  if (!deferred.length) return;
  insertSlice(deferred.splice(0).map((f) => f()).join(''));
  removeMarker();
}
function pumpDeferred(token) {
  if (!deferred.length) return;
  setTimeout(() => {
    if (token !== renderToken || !deferred.length) return;
    insertSlice(deferred.shift()());
    if (deferred.length) pumpDeferred(token);
    else removeMarker();
  }, 0);
}

// Entrance cascade on the items that are actually on screen (whatever the screen size: a 4K
// or 5120x1440 window shows ~100 cards), never on the off-screen ones (performance).
// The whole cascade lasts at most ~0.6 s, however many items are visible.
const ENTER_SCAN_MAX = 400;   // items examined, in page order
const ENTER_SPREAD = 600;     // ms between the first and the last item's start
function stagger(root, animate = true) {
  root.querySelectorAll('.timeline').forEach((tl) => { let i = 0; for (const el of tl.children) el.style.setProperty('--i', Math.min(i++, 60)); });
  if (!animate) return;
  const bottom = view.getBoundingClientRect().bottom;
  const visible = [];
  let scanned = 0;
  outer: for (const parent of root.querySelectorAll('.grid, .genres, .tracklist')) {
    for (const el of parent.children) {
      if (++scanned > ENTER_SCAN_MAX) break outer;
      if (el.tagName === 'TEMPLATE') continue;
      const top = el.getBoundingClientRect().top;
      if (top > bottom) break; // items are in reading order: the rest of this list is below the fold
      visible.push(el);
    }
  }
  const step = Math.min(28, ENTER_SPREAD / Math.max(1, visible.length));
  visible.forEach((el, k) => { el.classList.add('enter'); el.style.setProperty('--d', `${Math.round(k * step)}ms`); });
}

// How many album cards fit on screen (grid: 180px min columns, 24px gaps, ~250px rows),
// used to size the first rendered slice so a large screen is filled at once.
function screenCapacity() {
  const w = Math.max(view.clientWidth - 64, 180), h = view.clientHeight || 800;
  const cols = Math.max(1, Math.floor((w + 24) / (180 + 24)));
  const rows = Math.ceil(h / 220) + 1;
  return cols * rows;
}

/* ================= views ================= */
// empty pages (no result, empty playlist…): same spirit as the welcome screen, sigle + big title
function emptyState(title, text, action = '') {
  return `<div class="empty-state">
    <img class="es-sigle" data-brand="sigle" src="${brandSrc('sigle')}" alt="" draggable="false">
    <h2>${title}</h2>${text ? `<p>${text}</p>` : ''}${action}</div>`;
}
function emptyView() {
  return `<div class="empty"><div>
    <img class="empty-sigle" data-brand="sigle" src="${brandSrc('sigle')}" alt="" draggable="false">
    <h1>${L('Votre musique,')}<br><em>${L("rien d'autre.")}</em></h1>
    <p>${L("Choisissez le dossier qui contient votre bibliothèque. K lit les métadonnées de chaque fichier et organise tout par artiste, album, genre et année.")}</p>
    <button class="btn primary" data-act="add-folder">${ICON.folderPlus} ${L('Choisir un dossier')}</button>
  </div></div>`;
}

// Quality badge on album covers: "Hi-Res" (accent) above CD quality, the lossless format
// name (FLAC, ALAC, WAV…) for CD-quality lossless albums, nothing for lossy ones.
function qualityBadge(a) {
  if (a.hires) return `<span class="q-badge hires" title="${esc(a.quality)}">Hi-Res</span>`;
  if (a.lossless) return `<span class="q-badge" title="${esc(a.quality)}">${esc(a.codec)}</span>`;
  return '';
}

function albumCard(a, { showArtist = true, showYear = true } = {}) {
  const sub = [showArtist ? `<a data-artist="${esc(a.artist)}">${esc(a.artist)}</a>` : null, showYear && a.year ? `<a data-year="${a.year}">${a.year}</a>` : null]
    .filter(Boolean).join('<span class="dot">·</span>') || `${plural(a.tracks.length, 'titre', 'titres')}`;
  return `<div class="card" data-album="${a.id}">
    <div class="art">${art(a.cover, a.title)}${qualityBadge(a)}<button class="play-fab" data-play-album="${a.id}" title="${L('Lire')}">${ICON.play}</button></div>
    <div class="card-title" title="${esc(a.title)}">${esc(a.title)}</div>
    <div class="card-sub">${sub}</div></div>`;
}

function groupedGrid(list, key, opts) {
  return groupedList(list, 'albums', (a) => albumCard(a, opts), 'album', 'albums');
}
function albumsView() {
  const list = sorted(albums, 'albums');
  return `<div class="page">
    <div class="page-head"><h1 class="page-title">${L('Albums')}<span class="count">${nf.format(albums.length)}</span></h1>${sorter('albums')}</div>
    ${groupedGrid(list, sortState.albums.key)}</div>`;
}

function artistCard(ar) {
  const photo = store.get('artistPhotos', true) && artistPhotos.get(ar.name);
  return `<div class="card round" data-artist="${esc(ar.name)}">
    <div class="art">${photo ? artistPhotoImg(photo) : art(ar.cover, ar.name)}</div>
    <div class="card-title">${esc(ar.name)}</div>
    <div class="card-sub">${plural(ar.albums.length, 'album', 'albums')}<span class="dot">·</span>${plural(ar.tracks, 'titre', 'titres')}</div></div>`;
}
function artistsView() {
  return `<div class="page">
    <div class="page-head"><h1 class="page-title">${L('Artistes')}<span class="count">${nf.format(artists.length)}</span></h1>${sorter('artists')}</div>
    ${groupedList(sorted(artists, 'artists'), 'artists', artistCard, 'artiste', 'artistes')}</div>`;
}

function genreTile(g) {
  const uniq = [...new Set(g.albums.map((a) => a.cover).filter(Boolean))];
  const covers = uniq.length ? Array.from({ length: 9 }, (_, i) => uniq[i % uniq.length]) : [];
  return `<div class="genre-tile" data-genre="${esc(g.name)}">
    <div class="mosaic">${covers.map((c) => `<img loading="lazy" src="${thumb(c)}" alt="">`).join('')}</div>
    <div class="gt"><h4>${esc(g.name)}</h4><p>${plural(g.albums.length, 'album', 'albums')} · ${fmtLong(g.duration)}</p></div></div>`;
}
function genresView() {
  return `<div class="page">
    <div class="page-head"><h1 class="page-title">${L('Genres')}<span class="count">${nf.format(genres.length)}</span></h1>${sorter('genres')}</div>
    <div class="genres">${sorted(genres, 'genres').map(genreTile).join('')}</div></div>`;
}

function yearsView(focusYear) {
  const ys = [...years.keys()].sort((a, b) => a - b);
  if (!ys.length) return `<div class="page"><h1 class="page-title">${L('Années')}</h1>${emptyState(L('Aucune date'), L('Aucun album daté dans la bibliothèque.'))}</div>`;
  const min = ys[0], max = ys[ys.length - 1];
  const dir = sortState.years.dir;
  const decades = new Map();
  for (const y of ys) { const d = Math.floor(y / 10) * 10; (decades.get(d) || decades.set(d, []).get(d)).push(y); }
  // decade selector: one rounded bar per decade (album count), with its label underneath
  const albumsIn = (d) => (decades.get(d) || []).reduce((s, y) => s + years.get(y).length, 0);
  const firstD = Math.floor(min / 10) * 10, lastD = Math.floor(max / 10) * 10;
  let peak = 1;
  for (let d = firstD; d <= lastD; d += 10) peak = Math.max(peak, albumsIn(d));
  const cols = [];
  for (let d = firstD; d <= lastD; d += 10) {
    const n = albumsIn(d);
    cols.push(`<button class="tcol${n ? '' : ' empty'}" data-tip-anchor=".tb" ${n ? `data-jump="d-${d}"` : 'disabled'} title="${n ? L('Années {d} ({n})', { d, n: plural(n, 'album', 'albums') }) : L('Années {d} : aucun album', { d })}">
      <span class="tbw"><span class="tb" style="height:${n ? 8 + (n / peak) * 92 : 4}%"></span></span>
      <span class="tl">${d}</span></button>`);
  }
  const decadeKeys = [...decades.keys()].sort((a, b) => dir * (a - b));
  if (focusYear) {
    deferred.full = true; // the target year must exist before scrolling to it
    afterRender = () => document.getElementById('y-' + focusYear)?.scrollIntoView({ block: 'start' });
  }
  const yearRow = (y) => {
    const list = years.get(y).sort((a, b) => cmp(sortName(a.artist), sortName(b.artist)));
    return `<div class="year-row" id="y-${y}"><div class="y">${y}<small>${plural(list.length, 'album', 'albums')}</small></div>
      <div class="grid">${list.map((a) => albumCard(a, { showYear: false })).join('')}</div></div>`;
  };
  // one flat list of decade titles + year rows, rendered progressively (one slice = a few years)
  const items = [];
  for (const d of decadeKeys) {
    items.push({ decade: d });
    for (const y of decades.get(d).sort((a, b) => dir * (a - b))) items.push({ year: y });
  }
  const itemHtml = (it) => (it.decade != null ? `<div class="decade-title" id="d-${it.decade}">${it.decade}s</div>` : yearRow(it.year));
  return `<div class="page">
    <div class="page-head"><h1 class="page-title">${L('Années')}<span class="count">${min} – ${max}</span></h1>${sorter('years')}</div>
    <div class="timeline">${cols.join('')}</div>
    <div class="years-list">${chunked(items, itemHtml, 6, 4)}</div>
  </div>`;
}

/* ---- all tracks: virtualized table ---- */
/* ---- all tracks: virtualized list ----
   No header bar: sorting uses the same sorter as the other views, and the
   column the list is sorted by is highlighted in every row. */
const COLS = '--cols: minmax(0,2.3fr) minmax(0,1.4fr) minmax(0,1.6fr) 48px minmax(0,1fr) 96px 48px var(--control-sm)';
function tracksView() {
  const list = sorted(lib.tracks, 'tracks');
  viewTracks = list.map((t) => t.id);
  const H = 48;
  afterRender = () => {
    const box = $('#vlist');
    let last = -1;
    const draw = () => {
      const top = view.scrollTop - box.offsetTop;
      const start = Math.max(0, Math.floor(top / H) - 8);
      if (start === last) return;
      last = start;
      const end = Math.min(list.length, start + Math.ceil(view.clientHeight / H) + 16);
      let html = '';
      for (let i = start; i < end; i++) {
        const t = list[i];
        html += `<div class="trow" data-track="${t.id}" style="top:${i * H}px">
          <div class="tt c-title">${t.cover ? `<img src="${thumb(t.cover)}" alt="" loading="lazy">` : '<span class="mini"></span>'}<span>${esc(t.title)}</span></div>
          <div class="c-artist"><a data-artist="${esc(t.albumArtist)}">${esc(t.artist)}</a></div>
          <div class="c-album"><a data-album="${t._album.id}">${esc(t.album)}</a></div>
          <div class="c-year">${t.year ? `<a data-year="${t.year}">${t.year}</a>` : '–'}</div>
          <div class="c-genre">${t.genre[0] ? `<a data-genre="${esc(t.genre[0])}">${esc(t.genre[0])}</a>` : '–'}</div>
          <div class="r c-format">${fmtBadge(t)}</div>
          <div class="r c-duration">${fmtTime(t.duration)}</div>
          <div class="r c-add">${addBtn(t)}</div></div>`;
      }
      box.innerHTML = html;
      markPlaying();
      paintSelection();
    };
    onViewScroll = draw;
    draw();
  };
  return `<div class="page tracks-page" style="${COLS}" data-sorted="${sortState.tracks.key}">
    <div class="page-head"><h1 class="page-title">${L('Morceaux')}<span class="count">${nf.format(list.length)}</span></h1>
      <div class="row-btns">${sorter('tracks')}<button class="btn small" data-act="shuffle-view">${ICON.shuffle} ${L('Aléatoire')}</button></div></div>
    <div class="vlist" id="vlist" style="height:${list.length * H}px"></div></div>`;
}

/* ---- album detail ---- */
function albumKind(a) {
  if (a.tracks.length <= 3 && a.duration < 1500) return L('Single');
  if (a.tracks.length <= 7 && a.duration < 1800) return L('EP');
  return L('Album');
}
function trackRows(tracks, { showArtist = null, showDiscs = false, noAdd = false } = {}) {
  let html = '', disc = null;
  for (const t of tracks) {
    if (showDiscs && t.disc !== disc) { disc = t.disc; html += `<div class="disc">${ICON.disc} ${L('Disque {n}', { n: disc || 1 })}</div>`; }
    const sub = showArtist === 'always' || (showArtist && t.artist !== showArtist) ? `<div class="ta">${esc(t.artist)}</div>` : '';
    html += `<div class="row" data-track="${t.id}">
      <div class="n"><span class="num">${t.track || '–'}</span><span class="pl" data-play-track="${t.id}">${ICON.play}</span></div>
      <div class="t"><div class="tt">${esc(t.title)}</div>${sub}</div>
      <div class="q">${esc(quality(t))}</div>
      <div class="d">${fmtTime(t.duration)}</div>
      ${noAdd ? '<span></span>' : addBtn(t)}</div>`;
  }
  return `<div class="tracklist">${html}</div>`;
}
// "add to a playlist" button at the end of a track row (shown on hover)
const addBtn = (t) => `<button class="icon-btn row-btn" data-pl-add="${t.id}" title="${L('Ajouter à une playlist')}">${ICON.listPlus}</button>`;
function albumView(id) {
  const a = albumById.get(id);
  if (!a) return albumsView();
  viewTracks = a.tracks.map((t) => t.id);
  const composers = [...new Set(a.tracks.map((t) => t.composer).filter(Boolean))];
  return `<div class="hero">
      <div class="hero-bg" style="${a.cover ? `background-image:url('${thumb(a.cover)}')` : ''}"></div>
      <div class="art" ${a.cover ? `data-zoom="${esc(a.cover)}" title="${L('Agrandir la pochette')}"` : ''}>${art(a.cover, a.title, { full: true })}</div>
      <div class="hero-text">
        <div class="eyebrow">${albumKind(a)}</div>
        <h1>${esc(a.title)}</h1>
        <div class="by"><a data-artist="${esc(a.artist)}">${esc(a.artist)}</a></div>
        <div class="facts">${a.year ? `<span><a data-year="${a.year}">${a.year}</a></span>` : ''}<span>${plural(a.tracks.length, 'titre', 'titres')}</span><span>${fmtLong(a.duration)}</span><span>${esc(a.quality)}</span>${a.size ? `<span>${fmtSize(a.size)}</span>` : ''}</div>
        <div class="chips">${a.hires ? '<span class="chip hi">Hi-Res</span>' : ''}${a.genres.map((g) => `<span class="chip" data-genre="${esc(g)}">${esc(g)}</span>`).join('')}${a.label ? `<span class="chip" style="cursor:default">${esc(a.label)}</span>` : ''}</div>
      </div></div>
    <div class="actions">
      <button class="btn primary" data-act="play-view">${ICON.play} ${L('Lecture')}</button>
      <button class="btn" data-act="shuffle-view">${ICON.shuffle} ${L('Aléatoire')}</button>
      <button class="btn" data-act="reveal" data-path="${esc(a.tracks[0].path)}">${ICON.folder} ${L('Dossier')}</button>
      <button class="btn" data-act="fix-album" data-fix-album="${a.id}" title="${L('Corriger les tags et la pochette de cet album')}">${ICON.wand} ${L('Corriger')}</button>
    </div>
    <div class="section">${trackRows(a.tracks, { showArtist: a.artist, showDiscs: a.discs > 1 })}
      ${composers.length ? `<p class="bio-src" style="margin-top:24px">${L('Composition : {names}', { names: esc(composers.join(', ')) })}</p>` : ''}
    </div>`;
}

/* ---- artist detail ---- */
function artistView(name) {
  const ar = artistByName.get(name);
  if (!ar) return artistsView();
  const all = ar.albums.flatMap((a) => a.tracks);
  viewTracks = all.map((t) => t.id);
  const ys = ar.albums.map((a) => a.year).filter(Boolean);
  const span = ys.length ? (Math.min(...ys) === Math.max(...ys) ? `${ys[0]}` : `${Math.min(...ys)} – ${Math.max(...ys)}`) : null;
  const known = artistCtx?.name === name ? artistCtx : null; // coming back to the page: no flash of the local version
  artistCtx = known || { name, ar, data: undefined, lf: undefined, plays: undefined };
  artistCtx.ar = ar;
  afterRender = () => loadArtist(name);
  return `<div class="hero round" id="artist-hero">
      <div class="hero-bg" style="${ar.cover ? `background-image:url('${thumb(ar.cover)}')` : ''}"></div>
      <div class="art">${art(ar.cover, ar.name)}</div>
      <div class="hero-text">
        <div class="eyebrow">${L('Artiste')}</div>
        <h1>${esc(ar.name)}</h1>
        <div class="facts"><span class="ar-origin" hidden></span><span>${plural(ar.albums.length, 'album', 'albums')}</span><span>${plural(ar.tracks, 'titre', 'titres')}</span><span>${fmtLong(ar.duration)}</span>${span ? `<span>${span}</span>` : ''}</div>
        <div class="chips" id="artist-chips">${ar.genres.slice(0, 8).map((g) => `<span class="chip" data-genre="${esc(g)}">${esc(g)}</span>`).join('')}</div>
      </div></div>
    <div class="actions">
      <button class="btn primary" data-act="play-view">${ICON.play} ${L('Tout lire')}</button>
      <button class="btn" data-act="shuffle-view">${ICON.shuffle} ${L('Aléatoire')}</button>
      <button class="btn" data-act="artist-radio" title="${L("Cet artiste et les artistes similaires de votre bibliothèque, en aléatoire")}">${ICON.radio} ${L('Radio')}</button>
    </div>
    <div class="section" id="artist-disco">${artistDiscoHTML(artistCtx)}</div>
    <div class="section" id="artist-about"></div>
    <div class="section" id="artist-members"></div>
    <div class="section" id="artist-plays"></div>
    <div class="section" id="artist-similar"></div>`;
}

/* ---- enriched artist page ----
   Shown at once from the library, then each part fills in as its data arrives: the listening log
   (local), Last.fm (bio, audience) and the online artist data (main process, artistinfo.js:
   MusicBrainz + Deezer, cached 30 days): photo, origin, complete discography, members, similar
   artists. Without a connection the page stays as the library shows it. */
let artistCtx = null; // { name, ar, data, lf, plays } of the artist page on screen
let artistTab = store.get('artistTab', 'all');
let artistOwnedOnly = store.get('artistOwnedOnly', false);
// comparable album title (same rules as artistinfo.js): brackets ("(Deluxe)"), accents, punctuation
function titleKey(s) {
  const base = norm(s).replace(/&/g, 'and');
  const clean = (x) => x.replace(/[^a-z0-9]+/g, ' ').trim().replace(/^the /, '');
  return clean(base.replace(/\s*[([{].*?[)\]}]\s*/g, ' ')) || clean(base);
}
const sameName = (a, b) => titleKey(a) === titleKey(b);
const isHere = (name) => route.view === 'artist' && route.param === name;

function loadArtist(name) {
  const ctx = artistCtx;
  if (!ctx || ctx.name !== name) return;
  paintArtist(ctx); // what is already known (coming back to the page)
  if (ctx.plays === undefined) api.plays?.get().then((p) => { ctx.plays = p || []; if (isHere(name)) paintArtist(ctx); });
  if (ctx.lf === undefined) api.lastfm.artistInfo(name).then((r) => { ctx.lf = (r.ok && r.data) || null; if (isHere(name)) paintArtist(ctx); });
  if (ctx.data === undefined && api.artistInfo) {
    ctx.data = null;
    $('#artist-disco')?.classList.add('ar-loading');
    api.artistInfo(name, ctx.ar.albums.map((a) => a.title)).then((r) => {
      ctx.data = (r.ok && r.data) || null;
      if (isHere(name)) paintArtist(ctx);
    });
  }
}
function paintArtist(ctx) {
  const set = (id, html) => { const el = $(id); if (el) el.innerHTML = html; };
  paintArtistHero(ctx);
  set('#artist-disco', artistDiscoHTML(ctx));
  $('#artist-disco')?.classList.remove('ar-loading');
  set('#artist-about', artistAboutHTML(ctx));
  set('#artist-members', artistMembersHTML(ctx));
  set('#artist-plays', artistPlaysHTML(ctx));
  set('#artist-similar', artistSimilarHTML(ctx));
}

/* hero: the artist's photo, origin and years */
function paintArtistHero(ctx) {
  const d = ctx.data;
  const hero = $('#artist-hero');
  if (!hero) return;
  if (d?.photo && !hero.classList.contains('has-photo')) {
    hero.classList.add('has-photo');
    hero.querySelector('.hero-bg').style.backgroundImage = `url('${d.photo}')`;
    hero.querySelector('.art').innerHTML = `<img src="${esc(d.photo)}" alt="" draggable="false">`;
  }
  const origin = hero.querySelector('.ar-origin');
  const parts = [artistPlace(d), artistYears(d)].filter(Boolean);
  if (origin && parts.length) { origin.outerHTML = parts.map((p) => `<span>${esc(p)}</span>`).join(''); }
  // Last.fm tags the library does not have yet, after the genres
  const chips = $('#artist-chips');
  if (chips && ctx.lf?.tags?.length && !chips.dataset.lf) {
    chips.dataset.lf = '1';
    const have = new Set([...chips.querySelectorAll('.chip')].map((c) => norm(c.textContent)));
    chips.insertAdjacentHTML('beforeend', ctx.lf.tags.filter((t) => !have.has(norm(t))).slice(0, 5)
      .map((t) => genreByName.has(norm(t)) ? `<span class="chip" data-genre="${esc(t)}">${esc(t)}</span>` : `<span class="chip" style="cursor:default;opacity:.6">${esc(t)}</span>`).join(''));
  }
}
function countryName(code) {
  try { return new Intl.DisplayNames([locale()], { type: 'region' }).of(code); } catch { return null; }
}
function artistPlace(d) {
  if (!d) return null;
  const country = (d.country && countryName(d.country)) || d.area;
  const city = d.beginArea && d.beginArea !== d.area ? d.beginArea : null;
  return [city, country].filter(Boolean).join(', ') || null;
}
function artistYears(d) {
  if (!d?.begin || d.type === 'Person') return null; // a person's "begin" is their birth
  return d.end ? `${d.begin} – ${d.end}` : L('Depuis {year}', { year: d.begin });
}

/* complete discography: the library's albums matched to the releases MusicBrainz knows */
const DISCO_TABS = [['all', 'Tout'], ['studio', 'Studio'], ['live', 'Live'], ['compilation', 'Compilations'], ['ep', 'EP']];
const KIND_NAME = { live: 'Live', compilation: 'Compilation', ep: 'EP', other: null, studio: null };
function artistDiscoItems(ctx) {
  const rel = ctx.data?.releases || [];
  if (!rel.length) return null;
  const owned = ctx.ar.albums, used = new Set();
  const items = rel.map((r) => {
    const k = titleKey(r.title);
    const a = owned.find((x) => !used.has(x) && titleKey(x.title) === k);
    if (a) used.add(a);
    return { ...r, album: a || null };
  });
  // albums of the library MusicBrainz does not list are always shown (under "all")
  for (const a of owned) if (!used.has(a)) items.push({ id: null, title: a.title, year: a.year, kind: 'other', album: a });
  return items.sort((x, y) => (x.year || 9999) - (y.year || 9999) || x.title.localeCompare(y.title));
}
function artistDiscoHTML(ctx) {
  const items = artistDiscoItems(ctx);
  // nothing online (yet): the library's albums, as before
  if (!items) return `<h2>${L('Discographie')}</h2><div class="grid">${ctx.ar.albums.map((a) => albumCard(a, { showArtist: false })).join('')}</div>`;
  const tabs = DISCO_TABS.filter(([k]) => k === 'all' || items.some((i) => i.kind === k));
  if (!tabs.some(([k]) => k === artistTab)) artistTab = 'all';
  const inTab = items.filter((i) => artistTab === 'all' || i.kind === artistTab);
  const shown = artistOwnedOnly ? inTab.filter((i) => i.album) : inTab;
  const have = inTab.filter((i) => i.album).length;
  const meter = artistOwnedOnly
    ? `<div class="ar-meter"><b>${nf.format(have)}</b><span>${L('dans votre bibliothèque')}</span></div>`
    : `<div class="ar-meter"><b>${nf.format(have)}/${nf.format(inTab.length)}</b><div><span>${L('dans votre bibliothèque')}</span><div class="bar"><i style="width:${inTab.length ? (have / inTab.length) * 100 : 0}%"></i></div></div></div>`;
  return `<div class="ar-head"><h2>${L('Discographie')}</h2>${meter}</div>
    <div class="ar-filters">
      <div class="sorter">${tabs.map(([k, label]) => `<button data-act="artist-tab" data-tab="${k}" class="${k === artistTab ? 'active' : ''}">${L(label)}</button>`).join('')}</div>
      <label class="toggle"><input type="checkbox" id="artist-owned" ${artistOwnedOnly ? 'checked' : ''}> ${L('Possédés uniquement')}</label>
    </div>
    ${shown.length ? `<div class="grid">${shown.map((i) => artistReleaseCard(i, ctx.data)).join('')}</div>`
      : `<p class="ar-empty">${L('Aucune sortie de ce type dans votre bibliothèque.')}</p>`}`;
}
function artistReleaseCard(i, d) {
  const kind = KIND_NAME[i.kind] ? `<span class="dot">·</span>${L(KIND_NAME[i.kind])}` : '';
  const a = i.album;
  if (a) {
    return `<div class="card" data-album="${a.id}">
      <div class="art">${art(a.cover, a.title)}${qualityBadge(a)}<button class="play-fab" data-play-album="${a.id}" title="${L('Lire')}">${ICON.play}</button></div>
      <div class="card-title" title="${esc(a.title)}">${esc(a.title)}</div>
      <div class="card-sub">${a.year || i.year ? `<a data-year="${a.year || i.year}">${a.year || i.year}</a>` : ''}${kind}</div></div>`;
  }
  // not in the library: its MusicBrainz page (where to find it), cover from Deezer or the Cover Art Archive
  const cover = d?.covers?.[titleKey(i.title)] || `https://coverartarchive.org/release-group/${i.id}/front-250`;
  return `<a class="card ar-missing" href="https://musicbrainz.org/release-group/${i.id}" target="_blank" title="${L('Pas dans votre bibliothèque · voir sur MusicBrainz')}">
    <div class="art"><div class="placeholder"><img data-brand="sigle" src="${brandSrc('sigle')}" alt="" draggable="false"></div><img class="ar-cover" loading="lazy" src="${esc(cover)}" alt="" draggable="false"><span class="ar-miss">${L('Manquant')}</span></div>
    <div class="card-title" title="${esc(i.title)}">${esc(i.title)}</div>
    <div class="card-sub">${i.year}${kind}</div></a>`;
}

/* about: Last.fm bio and audience, links; quick facts on the right */
function artistAboutHTML(ctx) {
  const lf = ctx.lf, d = ctx.data;
  const left = [];
  if (lf?.bio) left.push(`<p class="bio">${esc(lf.bio)}</p>`);
  if (lf) left.push(`<div class="stats-line">
      <div class="stat"><b>${nf.format(lf.listeners)}</b><span>${L('Auditeurs')}</span></div>
      <div class="stat"><b>${nf.format(lf.playcount)}</b><span>${L('Écoutes')}</span></div>
      ${lf.userPlaycount != null ? `<div class="stat"><b>${nf.format(lf.userPlaycount)}</b><span>${L('Vos scrobbles')}</span></div>` : ''}</div>`);
  const ln = d?.links || {};
  const wiki = ln.wikipedia || (ln.wikidata ? `https://www.wikidata.org/wiki/Special:GoToLinkedPage/${getLang() === 'fr' ? 'frwiki' : 'enwiki'}/${ln.wikidata}` : null);
  const links = [[ln.official, L('Site officiel')], [wiki, 'Wikipédia'], [ln.bandcamp, 'Bandcamp'], [ln.discogs, 'Discogs'], [ln.musicbrainz, 'MusicBrainz'], [lf?.url, 'Last.fm']]
    .filter(([u]) => u).map(([u, label]) => `<a class="chip" href="${esc(u)}" target="_blank">${ICON.ext} ${esc(label)}</a>`).join('');
  if (links) left.push(`<div class="chips ar-links">${links}</div>`);
  const facts = artistFacts(ctx);
  if (!left.length && !facts.length) return '';
  return `<div class="ar-cols${facts.length ? '' : ' single'}">
    ${left.length ? `<div><h2>${L('À propos')}</h2>${left.join('')}</div>` : ''}
    ${facts.length ? `<div><h2>${L('En bref')}</h2><div class="ar-facts">${facts.map(([k, v]) => `<div><span>${L(k)}</span><b>${v}</b></div>`).join('')}</div></div>` : ''}
  </div>`;
}
function artistFacts(ctx) {
  const d = ctx.data, out = [];
  const place = artistPlace(d);
  if (place) out.push([d.type === 'Person' ? 'Originaire de' : 'Origine', esc(place)]);
  if (d?.begin && d.type !== 'Person') out.push(['Actif', esc(d.end ? `${d.begin} – ${d.end}` : `${d.begin} – ${L("aujourd'hui")}`)]);
  // labels, from the library's own tags
  const labels = new Map();
  for (const a of ctx.ar.albums) for (const t of a.tracks) if (t.label) labels.set(t.label, (labels.get(t.label) || 0) + 1);
  if (labels.size) out.push(['Labels', esc([...labels].sort((x, y) => y[1] - x[1]).slice(0, 4).map(([l]) => l).join(', '))]);
  const mine = artistPlays(ctx);
  if (mine.length) {
    const by = new Map();
    for (const p of mine) by.set(p.al, (by.get(p.al) || 0) + 1);
    const [top] = [...by].sort((x, y) => y[1] - x[1])[0];
    const a = ctx.ar.albums.find((x) => sameName(x.title, top));
    out.push(['Album le plus écouté', a ? `<a data-album="${a.id}">${esc(a.title)}</a>` : esc(top)]);
  }
  const last = (d?.releases || []).filter((r) => r.kind === 'studio').at(-1) || (d?.releases || []).at(-1);
  if (last) out.push(['Dernière sortie', esc(`${last.title} (${last.year})`)]);
  return out;
}

/* members, on a timeline (bands only) */
const ROLES = {
  'lead vocals': 'Chant', vocals: 'Chant', 'background vocals': 'Chœurs', guitar: 'Guitare', 'electric guitar': 'Guitare',
  'acoustic guitar': 'Guitare acoustique', 'bass guitar': 'Basse', 'electric bass guitar': 'Basse', bass: 'Basse',
  'double bass': 'Contrebasse', 'drums (drum set)': 'Batterie', drums: 'Batterie', keyboard: 'Claviers', keyboards: 'Claviers',
  synthesizer: 'Synthétiseur', piano: 'Piano', turntable: 'Platines', turntables: 'Platines', percussion: 'Percussions',
  saxophone: 'Saxophone', trumpet: 'Trompette', violin: 'Violon', cello: 'Violoncelle', programming: 'Programmation',
  bagpipes: 'Cornemuse', 'rhythm guitar': 'Guitare rythmique', 'lead guitar': 'Guitare solo', harmonica: 'Harmonica', flute: 'Flûte',
};
function artistMembersHTML(ctx) {
  const d = ctx.data;
  const list = d?.members || [];
  if (!list.length || d.type === 'Person') return '';
  const now = new Date().getFullYear();
  const Y1 = d.end || now;
  const Y0 = Math.min(...[d.begin, ...list.flatMap((m) => m.spans.map((s) => s[0]))].filter(Boolean)) || Y1 - 10;
  const pct = (y) => (Y1 === Y0 ? 0 : ((Math.min(Math.max(y, Y0), Y1) - Y0) / (Y1 - Y0)) * 100);
  const end = (s) => (s[1] == null ? Y1 : s[1] === -1 ? (s[0] || Y0) + 1 : s[1]);
  const current = (m) => m.spans.some((s) => s[1] == null);
  const rows = [...list].sort((a, b) => current(b) - current(a) || (a.spans[0][0] || 0) - (b.spans[0][0] || 0)).map((m) => {
    const roles = [...new Set(m.roles.map((r) => L(ROLES[r] || r.charAt(0).toUpperCase() + r.slice(1))))].join(', ');
    const years = m.spans.map((s) => `${s[0] || '?'}–${s[1] == null ? '' : s[1] === -1 ? '?' : s[1]}`).join(', ');
    return `<div class="ar-mrow">
      <div class="ar-mname"><b>${esc(m.name)}</b><span>${esc(roles)}</span></div>
      <div class="ar-track">${m.spans.map((s) => `<i class="${s[1] == null && !d.end ? 'now' : ''}" style="left:${pct(s[0] || Y0)}%;width:${Math.max(0.6, pct(end(s)) - pct(s[0] || Y0))}%"></i>`).join('')}</div>
      <div class="ar-years">${years}</div></div>`;
  }).join('');
  const step = Y1 - Y0 > 30 ? 10 : 5;
  const ticks = [Y0];
  for (let y = Math.ceil((Y0 + 1) / step) * step; y < Y1 - step / 2; y += step) ticks.push(y);
  ticks.push(Y1);
  const marks = (d.releases || []).filter((r) => r.kind === 'studio' && r.year >= Y0 && r.year <= Y1)
    .map((r) => `<i style="left:${pct(r.year)}%" title="${esc(`${r.title} (${r.year})`)}"></i>`).join('');
  return `<h2>${L('Membres')}</h2>
    <div class="ar-lineup">${rows}</div>
    <div class="ar-axis">${marks}${ticks.map((y) => `<span style="left:${pct(y)}%">${y}</span>`).join('')}</div>
    ${marks ? `<div class="ar-axis-cap">${L('Repères : sorties des albums studio')}</div>` : ''}`;
}

/* your listening, from the listening log (plays.log) */
function artistPlays(ctx) {
  if (!ctx.plays) return [];
  const k = titleKey(ctx.name);
  return ctx.plays.filter((p) => titleKey(p.aa || p.ar) === k || titleKey(p.ar) === k);
}
function artistPlaysHTML(ctx) {
  if (ctx.plays === undefined) return '';
  const mine = artistPlays(ctx);
  if (!mine.length) return `<h2>${L('Vos écoutes')}</h2><p class="ar-empty">${L("Vos statistiques d'écoute pour cet artiste apparaîtront ici au fil de vos écoutes.")}</p>`;
  const secs = mine.reduce((s, p) => s + (p.d || 0), 0);
  // rank among all the artists listened to
  const per = new Map();
  for (const p of ctx.plays) { const a = titleKey(p.aa || p.ar); per.set(a, (per.get(a) || 0) + 1); }
  const rank = [...per.values()].filter((n) => n > mine.length).length + 1;
  // the last 24 months
  const now = new Date(), months = [];
  for (let i = 23; i >= 0; i--) months.push(new Date(now.getFullYear(), now.getMonth() - i, 1));
  const bucket = new Array(24).fill(0);
  for (const p of mine) {
    const d = new Date(p.at), i = (d.getFullYear() - months[0].getFullYear()) * 12 + d.getMonth() - months[0].getMonth();
    if (i >= 0 && i < 24) bucket[i]++;
  }
  const mx = Math.max(1, ...bucket);
  const mfmt = new Intl.DateTimeFormat(locale(), { month: 'short', year: 'numeric' });
  const dfmt = new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
  const top = new Map();
  for (const p of mine) { const key = `${p.t}\n${p.al}`; top.set(key, (top.get(key) || 0) + 1); }
  const best = [...top].sort((x, y) => y[1] - x[1]).slice(0, 5);
  const first = Math.min(...mine.map((p) => p.at)), lastAt = Math.max(...mine.map((p) => p.at));
  return `<h2>${L('Vos écoutes')}</h2>
    <div class="ar-you">
      <div>
        <div class="ar-big">
          <div><b>${nf.format(mine.length)}</b><span>${L(mine.length > 1 ? 'Écoutes' : 'Écoute')}</span></div>
          <div><b>${fmtLong(secs)}</b><span>${L("Temps d'écoute")}</span></div>
          <div><b>#${rank}</b><span>${L('Dans vos artistes')}</span></div>
        </div>
        <div class="ar-chart">${bucket.map((v, i) => `<i style="height:${Math.max(3, (v / mx) * 100)}%" class="${i === 23 ? 'now' : ''}" title="${esc(mfmt.format(months[i]))} · ${plural(v, 'écoute', 'écoutes')}"></i>`).join('')}</div>
        <div class="ar-chart-cap"><span>${esc(mfmt.format(months[0]))}</span><span>${L('Écoutes par mois')}</span><span>${esc(mfmt.format(months[23]))}</span></div>
        <p class="ar-when">${L('Première écoute le {first} · dernière le {last}', { first: dfmt.format(first), last: dfmt.format(lastAt) })}</p>
      </div>
      <div><div class="ar-sub">${L('Vos titres les plus écoutés')}</div>${best.map(([key, n], i) => {
        const [t, al] = key.split('\n');
        return `<div class="ar-top"><span class="n">${i + 1}</span><div><b>${esc(t)}</b><span>${esc(al)}</span></div><div class="ar-topbar"><i style="width:${(n / best[0][1]) * 100}%"></i></div><span class="c">${nf.format(n)}</span></div>`;
      }).join('')}</div>
    </div>`;
}

/* similar artists: those of the library first-class (their page), the others on Last.fm */
function artistSimilar(ctx) {
  const fromDeezer = ctx.data?.similar || [];
  const list = fromDeezer.length ? fromDeezer : (ctx.lf?.similar || []).map((n) => ({ name: n, picture: null }));
  const byKey = new Map([...artistByName.keys()].map((n) => [titleKey(n), n]));
  return list.slice(0, 12).map((s) => ({ ...s, here: byKey.get(titleKey(s.name)) || null }));
}
function artistSimilarHTML(ctx) {
  const list = artistSimilar(ctx).slice(0, 8);
  if (!list.length) return '';
  const ph = `<div class="placeholder"><img data-brand="sigle" src="${brandSrc('sigle')}" alt="" draggable="false"></div>`;
  return `<h2>${L('Artistes similaires')}</h2><div class="ar-sims">${list.map((s) => {
    const pic = `<div class="ph">${ph}${s.picture ? `<img src="${esc(s.picture)}" alt="" draggable="false">` : ''}</div>`;
    return s.here
      ? `<a class="ar-sim have" data-artist="${esc(s.here)}">${pic}<b>${esc(s.name)}</b><span>${L('Dans votre bibliothèque')}</span></a>`
      : `<a class="ar-sim" href="https://www.last.fm/music/${encodeURIComponent(s.name)}" target="_blank">${pic}<b>${esc(s.name)}</b><span>${L('Découvrir')}</span></a>`;
  }).join('')}</div>`;
}

/* radio: this artist and the similar artists of the library, shuffled */
function artistRadio() {
  const ctx = artistCtx;
  if (!ctx) return;
  const names = [ctx.ar.name, ...artistSimilar(ctx).map((s) => s.here).filter(Boolean)];
  const ids = names.flatMap((n) => artistByName.get(n)?.albums.flatMap((a) => a.tracks.map((t) => t.id)) || []);
  if (ids.length) playList(ids, 0, { shuffle: true });
}

/* ---- genre detail ---- */
function genreView(name) {
  const g = genreByName.get(norm(name));
  if (!g) return genresView();
  const list = sorted(g.albums, 'albums');
  viewTracks = list.flatMap((a) => a.tracks).filter((t) => t.genre.some((x) => norm(x) === norm(name))).map((t) => t.id);
  const ys = g.albums.map((a) => a.year).filter(Boolean);
  const topArtists = Object.entries(g.albums.reduce((m, a) => ((m[a.artist] = (m[a.artist] || 0) + a.tracks.length), m), {}))
    .sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n]) => n);
  const cover = g.albums.find((a) => a.cover)?.cover;
  return `<div class="hero">
      <div class="hero-bg" style="${cover ? `background-image:url('${thumb(cover)}')` : ''}"></div>
      <div class="hero-text">
        <div class="eyebrow">${L('Genre')}</div>
        <h1>${esc(g.name)}</h1>
        <div class="facts"><span>${plural(g.albums.length, 'album', 'albums')}</span><span>${plural(g.tracks, 'titre', 'titres')}</span><span>${fmtLong(g.duration)}</span>${ys.length ? `<span>${Math.min(...ys)} – ${Math.max(...ys)}</span>` : ''}</div>
        <div class="chips">${topArtists.map((n) => `<span class="chip" data-artist="${esc(n)}">${esc(n)}</span>`).join('')}</div>
      </div></div>
    <div class="actions">
      <button class="btn primary" data-act="shuffle-view">${ICON.shuffle} ${L('Lecture aléatoire')}</button>
      <div style="margin-left:auto">${sorter('albums')}</div>
    </div>
    <div class="section">${groupedGrid(list, sortState.albums.key)}</div>`;
}

/* ---- playlists ---- */
const plTracks = (p) => p.tracks.map((id) => byId.get(id)).filter(Boolean); // files still in the library
// covers of the first (up to) four different albums of a playlist
function plCovers(p, max = 4) {
  const seen = new Set(), out = [];
  for (const id of p.tracks) {
    const t = byId.get(id);
    if (!t?.cover || seen.has(t._album.id)) continue;
    seen.add(t._album.id);
    out.push(t.cover);
    if (out.length === max) break;
  }
  return out;
}
// playlist artwork: the image chosen for it, else a 2 x 2 mosaic from four albums, else the first
// cover, else the sigle placeholder
function plArt(p, { full = false } = {}) {
  if (p.cover) return art(p.cover, p.name, { full });
  const c = plCovers(p);
  if (c.length === 4) return `<div class="pl-mosaic">${c.map((x) => `<img loading="lazy" decoding="async" src="${thumb(x)}" alt="" draggable="false">`).join('')}</div>`;
  return art(c[0], p.name);
}
function plSummary(p) {
  const ts = plTracks(p);
  return { ts, duration: ts.reduce((s, t) => s + (t.duration || 0), 0) };
}
function playlistCard(p) {
  const { ts, duration } = plSummary(p);
  return `<div class="card" data-playlist="${p.id}">
    <div class="art">${plArt(p)}${ts.length ? `<button class="play-fab" data-play-playlist="${p.id}" title="${L('Lire')}">${ICON.play}</button>` : ''}</div>
    <div class="card-title" title="${esc(p.name)}">${esc(p.name)}</div>
    <div class="card-sub">${plural(ts.length, 'titre', 'titres')}${ts.length ? `<span class="dot">·</span>${fmtLong(duration)}` : ''}</div></div>`;
}
function playlistsView() {
  const list = playlists();
  return `<div class="page">
    <div class="page-head"><h1 class="page-title">${L('Playlists')}<span class="count">${nf.format(list.length)}</span></h1>
      <div class="row-btns">${api.playlists ? `<button class="btn small" data-act="pl-import">${ICON.fileUp} ${L('Importer')}</button>` : ''}<button class="btn small primary" data-act="pl-new">${ICON.plus} ${L('Nouvelle playlist')}</button></div></div>
    ${list.length ? `<div class="grid">${list.map(playlistCard).join('')}</div>`
      : emptyState(L('Aucune playlist'), L("Aucune playlist pour l'instant. Créez-en une, puis ajoutez des titres avec le bouton {icon} au bout de chaque ligne, ou par clic droit sur un titre.", { icon: ICON.listPlus }), `<button class="btn primary" data-act="pl-new">${ICON.plus} ${L('Nouvelle playlist')}</button>`)}
  </div>`;
}
function playlistRow(t, i, k) {
  return `<div class="row pl-row" data-track="${t.id}" data-i="${i}">
    <div class="n"><span class="num">${k + 1}</span><span class="pl" data-play-track="${t.id}">${ICON.play}</span></div>
    <div class="t">${t.cover ? `<img src="${thumb(t.cover)}" alt="" loading="lazy" draggable="false">` : '<span class="mini"></span>'}
      <div class="tx"><div class="tt">${esc(t.title)}</div><div class="ta"><a data-artist="${esc(t.albumArtist)}">${esc(t.artist)}</a><span class="sep">—</span><a data-album="${t._album.id}">${esc(t.album)}</a></div></div></div>
    <div class="q">${esc(quality(t))}</div>
    <div class="d">${fmtTime(t.duration)}</div>
    <button class="icon-btn row-btn" data-pl-remove="${i}" title="${L('Retirer de la playlist')}">${ICON.x}</button></div>`;
}
function playlistView(id) {
  const p = getPlaylist(id);
  if (!p) return playlistsView();
  // stored index (i) kept on each row: moves and removals act on the stored list
  const entries = p.tracks.map((tid, i) => ({ t: byId.get(tid), i })).filter((e) => e.t);
  viewTracks = entries.map((e) => e.t.id);
  const duration = entries.reduce((s, e) => s + (e.t.duration || 0), 0);
  const nArtists = new Set(entries.map((e) => e.t.artist)).size;
  const cover = p.cover || plCovers(p, 1)[0];
  afterRender = () => bindSortable($('#pl-list'), {
    rowSel: '.row', scroller: view,
    onDrop: (a, b) => { moveTrack(p.id, +a.dataset.i, +b.dataset.i); render(view.scrollTop, false); },
  });
  const off = entries.length ? '' : 'disabled';
  // on hover of the artwork: choose an image of one's own, or go back to the cover mosaic
  const tools = api.playlist ? `<div class="pl-art-tools">
      <button class="btn small" data-act="pl-cover" data-pl="${p.id}">${ICON.imagePlus} ${p.cover ? L("Changer l'image") : L('Choisir une image')}</button>
      ${p.cover ? `<button class="icon-btn pl-art-reset" data-act="pl-cover-reset" data-pl="${p.id}" title="${L('Revenir à la mosaïque de pochettes')}">${ICON.mosaic}</button>` : ''}
    </div>` : '';
  return `<div class="hero">
      <div class="hero-bg" style="${cover ? `background-image:url('${thumb(cover)}')` : ''}"></div>
      <div class="art pl-art">${plArt(p, { full: true })}${tools}</div>
      <div class="hero-text">
        <div class="eyebrow">${L('Playlist')}</div>
        <h1>${esc(p.name)}</h1>
        <div class="facts"><span>${plural(entries.length, 'titre', 'titres')}</span>${entries.length ? `<span>${fmtLong(duration)}</span><span>${plural(nArtists, 'artiste', 'artistes')}</span>` : ''}</div>
      </div></div>
    <div class="actions">
      <button class="btn primary" data-act="play-view" ${off}>${ICON.play} ${L('Lecture')}</button>
      <button class="btn" data-act="shuffle-view" ${off}>${ICON.shuffle} ${L('Aléatoire')}</button>
      <button class="btn" data-act="pl-rename" data-pl="${p.id}">${ICON.pencil} ${L('Renommer')}</button>
      ${api.playlists ? `<button class="btn" data-act="pl-export" data-pl="${p.id}" ${off}>${ICON.fileDown} ${L('Exporter')}</button>` : ''}
      <button class="btn" data-act="pl-delete" data-pl="${p.id}">${ICON.trash} ${L('Supprimer')}</button>
    </div>
    <div class="section">${entries.length
      ? `<div class="tracklist pl-list" id="pl-list">${entries.map((e, k) => playlistRow(e.t, e.i, k)).join('')}</div>`
      : emptyState(L('Playlist vide'), L('Cette playlist est vide. Ajoutez des titres avec le bouton {icon} au bout de chaque ligne (albums, morceaux, recherche), ou par clic droit sur un titre.', { icon: ICON.listPlus }))}
    </div>`;
}
// after a playlist change: refresh the playlist pages in place (same scroll, no entrance animation)
function refreshPlaylistPages() {
  if (!query && (route.view === 'playlists' || route.view === 'playlist')) render(view.scrollTop, false);
}
function addToPlaylist(pid, ids) {
  const p = getPlaylist(pid);
  if (!p) return;
  const n = addTracks(pid, ids);
  toast(n ? L('{count} à « {name} »', { count: plural(n, 'titre ajouté', 'titres ajoutés'), name: p.name }) : L('Déjà dans « {name} »', { name: p.name }));
  refreshPlaylistPages();
}

/* ---- playlist menu: add to a playlist / create / rename ----
   One small panel, anchored to a button or opened at the pointer (right click).
   opts: { ids } add these tracks · { create: true } new playlist · { rename: playlist } */
let plMenu = null;
function closePlMenu() {
  if (!plMenu) return false;
  const m = plMenu;
  plMenu = null;
  m.el.classList.remove('on');
  m.anchor?.classList.remove('open');
  m.row?.classList.remove('ctx');
  document.removeEventListener('pointerdown', m.outside, true);
  window.removeEventListener('resize', closePlMenu);
  view.removeEventListener('scroll', closePlMenu);
  setTimeout(() => m.el.remove(), 200);
  return true;
}
function plThumb(p) {
  if (p.cover) return `<img class="one" src="${thumb(p.cover)}" alt="" draggable="false">`;
  const c = plCovers(p);
  if (c.length === 4) return c.map((x) => `<img src="${thumb(x)}" alt="" draggable="false">`).join('');
  return c[0] ? `<img class="one" src="${thumb(c[0])}" alt="" draggable="false">` : ICON.playlists;
}
function openPlMenu(at, opts) {
  const anchor = at instanceof Element ? at : null;
  if (anchor && plMenu?.anchor === anchor) { closePlMenu(); return; } // second click on the same button closes it
  closePlMenu();
  const { ids, rename } = opts;
  const list = ids ? playlists() : [];
  const title = L(rename ? 'Renommer la playlist' : ids ? 'Ajouter à une playlist' : 'Nouvelle playlist');
  const el = document.createElement('div');
  el.className = 'plm';
  const many = ids && ids.length > 1 ? ` <b>${nf.format(ids.length)}</b>` : '';
  el.innerHTML = `${ids ? `<div class="plm-acts">
      <button class="plm-act" data-qact="next">${ICON.listStart}<span>${L('Lire ensuite')}${many}</span></button>
      <button class="plm-act" data-qact="end">${ICON.listEnd}<span>${L('Ajouter à la file')}${many}</span></button>
      ${opts.removeFrom ? `<button class="plm-act" data-qact="remove">${ICON.x}<span>${L('Retirer de la playlist')}${many}</span></button>` : ''}
    </div>` : ''}<div class="plm-head">${title}</div>
    ${list.length ? `<div class="plm-list">${list.map((p) => {
      const has = ids.every((id) => p.tracks.includes(id));
      return `<button class="plm-item${has ? ' has' : ''}" data-pick="${p.id}" ${has ? `title="${L('Déjà dans cette playlist')}"` : ''}>
        <span class="plm-art${!p.cover && plCovers(p).length === 4 ? ' quad' : ''}">${plThumb(p)}</span>
        <span class="plm-name">${esc(p.name)}</span>
        <span class="plm-n">${has ? ICON.check : nf.format(plTracks(p).length)}</span></button>`;
    }).join('')}</div>` : ''}
    <form class="plm-new">
      <input maxlength="80" spellcheck="false" placeholder="${L(rename ? 'Nom de la playlist' : 'Nouvelle playlist…')}" value="${rename ? esc(rename.name) : ''}">
      <button type="submit" class="icon-btn" title="${L(rename ? 'Renommer' : ids ? 'Créer et ajouter' : 'Créer')}">${rename ? ICON.check : ICON.plus}</button>
    </form>`;
  document.body.appendChild(el);
  // place it under the button (right-aligned) or at the pointer, always inside the window
  const r = anchor ? anchor.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y };
  const M = 12, w = el.offsetWidth, h = el.offsetHeight;
  let x = anchor ? r.right - w : r.left;
  let y = r.bottom + (anchor ? 4 : 2);
  if (y + h > window.innerHeight - M) y = Math.max(M, r.top - h - (anchor ? 4 : 2));
  x = Math.min(Math.max(M, x), window.innerWidth - w - M);
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  requestAnimationFrame(() => el.classList.add('on'));
  anchor?.classList.add('open');
  opts.row?.classList.add('ctx');

  const input = el.querySelector('input');
  if (!list.length) { input.focus(); if (rename) input.select(); }
  el.addEventListener('click', (e) => {
    const a = e.target.closest('[data-qact]');
    if (a) {
      e.stopPropagation();
      closePlMenu();
      if (a.dataset.qact === 'remove') return removeFromPlaylist(opts.removeFrom, ids);
      return enqueue(ids, a.dataset.qact === 'next');
    }
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    e.stopPropagation();
    closePlMenu();
    addToPlaylist(b.dataset.pick, ids);
  });
  el.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) { input.focus(); return; }
    closePlMenu();
    if (rename) { renamePlaylist(rename.id, name); toast(L('Playlist renommée : « {name} »', { name })); refreshPlaylistPages(); return; }
    const p = createPlaylist(name);
    if (ids) addToPlaylist(p.id, ids);
    else { toast(L('Playlist « {name} » créée', { name: p.name })); refreshPlaylistPages(); }
  });
  // Escape closes the menu only (the global handler would also clear the search)
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePlMenu(); } });
  const outside = (e) => { if (!el.contains(e.target) && !(anchor && anchor.contains(e.target))) closePlMenu(); };
  document.addEventListener('pointerdown', outside, true);
  window.addEventListener('resize', closePlMenu);
  view.addEventListener('scroll', closePlMenu, { passive: true });
  plMenu = { el, anchor, row: opts.row, outside };
}

/* ---- multi-selection in track lists ----
   Click = select one row, Ctrl+click = add / remove, Shift+click = range (in the list's order,
   viewTracks: the whole list, even the rows the virtual list has not drawn). Esc or leaving the
   page clears it. The row menu and the "add" button then act on every selected track. */
const sel = { ids: new Set(), anchor: null };
function paintSelection() {
  view.querySelectorAll('[data-track]').forEach((r) => r.classList.toggle('sel', sel.ids.has(r.dataset.track)));
}
function clearSelection() {
  if (!sel.ids.size) return false;
  sel.ids.clear();
  sel.anchor = null;
  paintSelection();
  return true;
}
view.addEventListener('click', (e) => {
  const row = e.target.closest('.row[data-track], .trow[data-track]');
  if (!row || e.target.closest('a, button, [data-play-track]')) return;
  const id = row.dataset.track;
  if (e.shiftKey && sel.anchor) {
    const a = viewTracks.indexOf(sel.anchor), b = viewTracks.indexOf(id);
    if (a < 0 || b < 0) return;
    if (!(e.ctrlKey || e.metaKey)) sel.ids.clear();
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) sel.ids.add(viewTracks[i]);
  } else if (e.ctrlKey || e.metaKey) {
    if (sel.ids.has(id)) sel.ids.delete(id); else sel.ids.add(id);
    sel.anchor = id;
  } else {
    sel.ids.clear();
    sel.ids.add(id);
    sel.anchor = id;
  }
  paintSelection();
});
// selected ids in list order
const selectedIds = () => viewTracks.filter((id) => sel.ids.has(id));
function rowMenuOpts(row) {
  const id = row.dataset.track;
  if (!sel.ids.has(id)) { sel.ids.clear(); sel.ids.add(id); sel.anchor = id; paintSelection(); }
  const ids = sel.ids.size > 1 ? selectedIds() : [id];
  return { ids, row: row instanceof Element ? row : null, removeFrom: route.view === 'playlist' && !query ? route.param : null };
}
function removeFromPlaylist(pid, ids) {
  const p = getPlaylist(pid);
  if (!p) return;
  const drop = new Set(ids);
  // stored indices, from the end so the earlier ones stay valid
  for (let i = p.tracks.length - 1; i >= 0; i--) if (drop.has(p.tracks[i])) removeTrackAt(pid, i);
  clearSelection();
  toast(L('{count} retirés de « {name} »', { count: plural(ids.length, 'titre', 'titres'), name: p.name }));
  render(view.scrollTop, false);
}

/* ---- reorderable lists (playlist page, queue panel): drag a row anywhere ----
   Pressing a row and moving it by a few pixels lifts it (a plain click, a double click or a click
   on its links and buttons keeps working). The row follows the pointer, the others slide out of
   its way; the list scrolls when the pointer nears its top or bottom edge. Dropped = onDrop(). */
const DRAG_START = 5; // px of movement before a press becomes a drag
function bindSortable(box, { rowSel, scroller, canDrag = () => true, onDrop }) {
  if (!box) return;
  let justDragged = false;
  box.addEventListener('click', (e) => { if (justDragged) { e.stopPropagation(); e.preventDefault(); } }, true);
  box.addEventListener('pointerdown', (e) => {
    const row = e.target.closest(rowSel);
    if (!row || !box.contains(row) || e.button !== 0 || e.ctrlKey || e.shiftKey || e.metaKey) return;
    if (e.target.closest('button, a, [data-play-track]') || !canDrag(row)) return;
    const rows = [...box.querySelectorAll(rowSel)];
    const from = rows.indexOf(row);
    const mids = rows.map((r) => r.offsetTop + r.offsetHeight / 2);
    const h = row.offsetHeight + (parseFloat(getComputedStyle(box).rowGap) || 0);
    const y0 = e.clientY, s0 = scroller.scrollTop;
    let lastY = e.clientY, to = from, raf = 0, dragging = false;
    const paint = () => {
      const dy = Math.max(mids[0] - mids[from], Math.min(mids[mids.length - 1] - mids[from], lastY - y0 + scroller.scrollTop - s0));
      row.style.transform = `translateY(${dy}px)`;
      const c = mids[from] + dy;
      let best = Infinity;
      mids.forEach((m, k) => { const d = Math.abs(m - c); if (d < best) { best = d; to = k; } });
      rows.forEach((r, k) => {
        if (r === row) return;
        const sh = from < to && k > from && k <= to ? -h : to < from && k >= to && k < from ? h : 0;
        r.style.transform = sh ? `translateY(${sh}px)` : '';
      });
    };
    const tick = () => { // auto-scroll near the edges of the scrolling area
      const vr = scroller.getBoundingClientRect(), edge = 56;
      const v = lastY < vr.top + edge ? -(vr.top + edge - lastY) / 4 : lastY > vr.bottom - edge ? (lastY - vr.bottom + edge) / 4 : 0;
      if (v) { scroller.scrollTop += Math.round(v); paint(); }
      raf = requestAnimationFrame(tick);
    };
    const start = (ev) => {
      dragging = true;
      try { row.setPointerCapture(ev.pointerId); } catch {}
      box.classList.add('sorting');
      document.body.classList.add('grabbing');
      row.classList.add('lifted');
      raf = requestAnimationFrame(tick);
    };
    const move = (ev) => {
      lastY = ev.clientY;
      if (!dragging) { if (Math.abs(lastY - y0) < DRAG_START) return; start(ev); }
      paint();
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!dragging) return; // a plain click
      cancelAnimationFrame(raf);
      justDragged = true;
      setTimeout(() => { justDragged = false; }, 0);
      document.body.classList.remove('grabbing');
      box.classList.remove('sorting');
      row.classList.remove('lifted');
      if (to !== from) onDrop(rows[from], rows[to]); // the caller re-renders: rows are already in place
      else rows.forEach((r) => { r.style.transform = ''; });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
}

/* ---- search ---- */
function searchView() {
  const words = norm(query).split(/\s+/).filter(Boolean);
  const match = (s) => words.every((w) => s.includes(w));
  const ar = artists.filter((a) => match(a._s)).slice(0, 12);
  const al = albums.filter((a) => match(a._s)).sort((a, b) => cmp(sortName(a.artist), sortName(b.artist)) || (a.year || 0) - (b.year || 0)).slice(0, 48);
  const tr = lib.tracks.filter((t) => match(t._s)).slice(0, 60);
  const ge = genres.filter((g) => match(norm(g.name))).sort((a, b) => b.albums.length - a.albums.length).slice(0, 12);
  const pl = playlists().filter((p) => match(norm(p.name))).slice(0, 12);
  viewTracks = tr.map((t) => t.id);
  const radios = navShown('radios') && query.trim().length >= 2; // stations: filled in just after (online)
  if (radios) afterRender = () => fillSearchRadios(query);
  const none = !ar.length && !al.length && !tr.length && !ge.length && !pl.length;
  if (none && radios) return `<div class="page" id="search-page">
    <h1 class="page-title" style="margin-bottom:30px"><small>${L('Recherche')}</small>« ${esc(query)} »</h1>
    <div id="search-radios" data-none="1"><p class="rd-wait">${L('Recherche parmi les radios…')}</p></div></div>`;
  if (none) return `<div class="page">${emptyState(L('Aucun résultat'), L('Rien ne correspond à « {q} » parmi les artistes, albums, playlists, genres et titres.', { q: esc(query) }))}</div>`;
  return `<div class="page">
    <h1 class="page-title" style="margin-bottom:30px"><small>${L('Recherche')}</small>« ${esc(query)} »</h1>
    ${ar.length ? `<div class="section" style="padding:0 0 30px"><h2>${L('Artistes')}</h2><div class="grid">${ar.map(artistCard).join('')}</div></div>` : ''}
    ${al.length ? `<div class="section" style="padding:0 0 30px"><h2>${L('Albums')}</h2><div class="grid">${al.map((a) => albumCard(a)).join('')}</div></div>` : ''}
    ${pl.length ? `<div class="section" style="padding:0 0 30px"><h2>${L('Playlists')}</h2><div class="grid">${pl.map(playlistCard).join('')}</div></div>` : ''}
    ${ge.length ? `<div class="section" style="padding:0 0 30px"><h2>${L('Genres')}</h2><div class="genres">${ge.map(genreTile).join('')}</div></div>` : ''}
    ${radios ? '<div id="search-radios"></div>' : ''}
    ${tr.length ? `<div class="section" style="padding:0"><h2>${L('Titres')}</h2>${trackRows(tr, { showArtist: 'always' })}</div>` : ''}
  </div>`;
}

/* ---- settings ---- */
let lfStatus = { configured: false, connected: false };
let lfAwaitingAuth = false;
function accentPanel() {
  const auto = accentSetting() === 'auto';
  const cur = currentAccent();
  const isPreset = auto || PRESETS.some(([, hex]) => hex === cur);
  return `<div class="panel" id="accent-panel">
      <h2>${L('Apparence')}</h2>
      <p>${L("Couleur d'accent de l'application : boutons, sélections, logo, sigle… En mode <b>Auto</b>, elle suit la pochette de l'album en cours d'écoute.")}</p>
      <div class="swatches">
        <button class="swatch auto ${auto ? 'sel' : ''}" data-accent="auto" style="--sw:${cur}" title="${L('Auto : couleur de la pochette en cours')}">Auto</button>
        ${PRESETS.map(([name, hex]) => `<button class="swatch ${!auto && hex === cur ? 'sel' : ''}" data-accent="${hex}" style="--sw:${hex}" title="${name}"></button>`).join('')}
        <button class="swatch custom ${isPreset ? '' : 'sel'}" id="accent-custom" style="--sw:${cur}" title="${L('Couleur personnalisée')}">${icon('plus')}</button>
      </div>
      <div class="accent-meta">
        <span class="accent-chip"></span><code id="accent-hex">${cur.toUpperCase()}</code>
        ${auto ? `<span class="accent-note">${L('pris sur la pochette en cours')}</span>` : ''}      </div>
    </div>`;
}
function refreshAccentPanel() {
  const panel = $('#accent-panel');
  if (!panel) return;
  panel.outerHTML = accentPanel();
  bindCustomPicker();
}
// "+" swatch: opens the app's own colour picker (live preview while picking)
function bindCustomPicker() {
  const btn = $('#accent-custom');
  btn?.addEventListener('click', () => {
    openColorPicker(btn, currentAccent(), { onInput: setAccentLive, onClose: refreshAccentPanel });
  });
}
function setAccent(hex) {
  if (hex === 'auto') { setAccentSetting('auto'); autoAccent(current()); return; }
  accentBusy = true;
  transitionAccent(hex, { update: refreshAccentPanel }).finally(() => { accentBusy = false; });
}
// Auto mode: accent taken from the playing cover (white for black & white artwork; default lime when
// nothing plays, the album has no cover or the image cannot be read)
async function autoAccent(t) {
  if (accentSetting() !== 'auto') return;
  const hex = (t?.cover && (await accentFromCover(thumb(t.cover)))) || DEFAULT_ACCENT;
  if (accentSetting() !== 'auto' || (t && current() !== t)) return; // setting or track changed meanwhile
  accentBusy = true; // page transitions wait (one view transition at a time)
  transitionAccent(hex, { save: 'auto', update: refreshAccentPanel }).finally(() => { accentBusy = false; miniSync(); }); // one 1.2 s crossfade, everything at once
}
// live preview while dragging in the colour picker, without rebuilding the panel each time
function setAccentLive(hex) {
  hex = applyAccent(hex);
  $('#accent-hex').textContent = hex.toUpperCase();
  document.querySelectorAll('#accent-panel .swatch').forEach((s) => s.classList.toggle('sel', s.classList.contains('custom')));
  $('#accent-panel .swatch.custom').style.setProperty('--sw', hex);
}

/* ---- interface choices (settings "Interface") ----
   Entries of the left menu and sort options can be hidden; at least one of each stays.
   Settings is never hidden (always a way back). The view or sort on screen, when hidden,
   gives way to the first one still shown. */
const NAV_VIEWS = [['albums', 'Albums'], ['artists', 'Artistes'], ['genres', 'Genres'], ['years', 'Années'], ['tracks', 'Morceaux'], ['playlists', 'Playlists'], ['radios', 'Radios']];
const SORT_KINDS = [['albums', 'Tri des albums'], ['artists', 'Tri des artistes'], ['genres', 'Tri des genres']];
const ui = { nav: store.get('uiHiddenNav', []), sorts: store.get('uiHiddenSorts', {}), scale: store.get('uiScale', 'normal') };
// interface size: small screens / normal / large ones (a TV): the zoom of the whole window
const UI_SCALES = [['small', 'Petite', 0.85], ['normal', 'Normale', 1], ['large', 'Grande', 1.25]];
const applyScale = () => api.setZoom?.((UI_SCALES.find(([k]) => k === ui.scale) || UI_SCALES[1])[2]);
const navShown = (v) => !ui.nav.includes(v);
const sortKeys = (kind) => Object.entries(SORTS[kind]).filter(([k]) => !(ui.sorts[kind] || []).includes(k));
// the sort of a view, moved to the first one shown when it was hidden
function ensureSort(kind) {
  const s = sortState[kind], keys = sortKeys(kind);
  if (!keys.length || keys.some(([k]) => k === s.key)) return;
  s.key = keys[0][0];
  s.dir = ['added', 'count', 'albums', 'tracks', 'duration', 'plays', 'quality'].includes(s.key) ? -1 : 1;
  store.set('sort', sortState);
}
function applyNav() {
  document.querySelectorAll('#nav a[data-view]').forEach((a) => { a.hidden = !navShown(a.dataset.view); });
}
function interfacePanel() {
  const chip = (attr, on, label) => `<button class="chip ${on ? 'hi' : ''}" ${attr} aria-pressed="${on}">${esc(L(label))}</button>`;
  return `<div class="panel" id="ui-panel">
      <h2>${L('Interface')}</h2>
      <p>${L('Choisissez ce qui est affiché. Les éléments masqués restent disponibles ici ; au moins un de chaque reste visible.')}</p>
      <div class="ui-label">${L('Taille')}</div>
      <div class="sorter ui-scale">${UI_SCALES.map(([k, label]) => `<button data-ui-scale="${k}" class="${ui.scale === k ? 'active' : ''}">${L(label)}</button>`).join('')}</div>
      <div class="ui-label">${L('Menu')}</div>
      <div class="chips">${NAV_VIEWS.map(([v, label]) => chip(`data-ui-nav="${v}"`, navShown(v), label)).join('')}</div>
      ${SORT_KINDS.map(([kind, title]) => `<div class="ui-label">${L(title)}</div>
      <div class="chips">${Object.entries(SORTS[kind]).map(([k, v]) => chip(`data-ui-sort="${kind}:${k}"`, !(ui.sorts[kind] || []).includes(k), v.label)).join('')}</div>`).join('')}
    </div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-ui-nav],[data-ui-sort],[data-ui-scale]');
  if (!b) return;
  if (b.dataset.uiScale) {
    ui.scale = b.dataset.uiScale;
    store.set('uiScale', ui.scale);
    applyScale();
  } else if (b.dataset.uiNav) {
    const v = b.dataset.uiNav, hide = navShown(v);
    if (hide && NAV_VIEWS.filter(([x]) => navShown(x)).length <= 1) { toast(L('Au moins une entrée du menu doit rester visible.')); return; }
    ui.nav = hide ? [...ui.nav, v] : ui.nav.filter((x) => x !== v);
    store.set('uiHiddenNav', ui.nav);
    applyNav();
  } else {
    const [kind, key] = b.dataset.uiSort.split(':');
    const list = ui.sorts[kind] || [];
    const hide = !list.includes(key);
    if (hide && sortKeys(kind).length <= 1) { toast(L('Au moins une option de tri doit rester visible.')); return; }
    ui.sorts = { ...ui.sorts, [kind]: hide ? [...list, key] : list.filter((x) => x !== key) };
    store.set('uiHiddenSorts', ui.sorts);
    ensureSort(kind);
  }
  $('#ui-panel').outerHTML = interfacePanel();
});

/* ---- interface language ---- */
function langPanel() {
  return `<div class="panel" id="lang-panel">
      <h2>${L('Langue')}</h2>
      <p>${L("Langue de l'interface.")}</p>
      <div class="sorter lang-switch">${LANGS.map(([k, name]) => `<button data-lang="${k}" class="${getLang() === k ? 'active' : ''}">${name}</button>`).join('')}</div>
    </div>`;
}
// switches the whole interface live: static texts, the page (same scroll), queue, player, now playing
function applyLanguage(l) {
  if (l === getLang()) return;
  setLang(l);
  api.setLang?.(l);
  translateStatic(document, setTip);
  setTip($('#play'), L(audio.paused ? 'Lecture (Espace)' : 'Pause (Espace)'));
  setTip($('#win-max'), L(document.body.classList.contains('maximized') ? 'Restaurer' : 'Agrandir'));
  setTip($('#win-full'), L(document.body.classList.contains('fullscreen') ? 'Quitter le plein écran (F11)' : 'Plein écran (F11)'));
  setTip($('#t-dur'), L(showRemaining ? 'Afficher la durée totale' : 'Afficher le temps restant'));
  $('#lib-stats').title = L('Cliquer pour la statistique suivante');
  buildIndex(); // names shown for unknown artist / album, stats labels
  render(view.scrollTop, false);
  renderQueue();
  if (npOpen()) renderNP();
}

function settingsView() {
  afterRender = () => {
    refreshLastfmPanel();
    bindCustomPicker();
  };
  return `<div class="page settings">
    <div class="page-head"><h1 class="page-title">${L('Réglages')}</h1></div>
    <div class="settings-grid">
    ${accentPanel()}
    ${langPanel()}
    ${interfacePanel()}
    <div class="panel">
      <h2>${L('Bibliothèque')}</h2>
      <p>${L('Dossiers analysés. Les nouveaux fichiers et les tags modifiés sont détectés à chaque analyse.')}</p>
      ${lib.roots.map((r) => `<div class="folder">${ICON.folder}<span title="${esc(r)}">${esc(r)}</span><button class="icon-btn sm" data-act="remove-folder" data-path="${esc(r)}" title="${L('Retirer')}">${ICON.x}</button></div>`).join('')}
      <div class="row-btns" style="margin-top:14px">
        <button class="btn small" data-act="add-folder">${ICON.folderPlus} ${L('Ajouter un dossier')}</button>
        <button class="btn small" data-act="rescan">${ICON.refresh} ${L('Réanalyser')}</button>
      </div>
      <label class="toggle" style="margin-top:16px"><input type="checkbox" id="artist-photos" ${store.get('artistPhotos', true) ? 'checked' : ''}> ${L('Photos des artistes (Deezer)')}</label>
    </div>
    <div class="panel" id="lf-panel"></div>
    <div class="panel">
      <h2>${L('Lecteur par défaut')}</h2>
      <p>${L('Ouvrez vos fichiers audio (MP3, FLAC, AAC, Ogg, Opus, WAV) avec K Music Player d’un double-clic. Windows demande de faire ce choix vous-même : le bouton ouvre la page des applications par défaut, où il suffit de cliquer sur « Définir par défaut ».')}</p>
      <div class="row-btns"><button class="btn small" data-act="default-apps">${ICON.ext} ${L('Choisir K Music Player par défaut')}</button></div>
    </div>
    <div class="panel">
      <h2>Discord</h2>
      <p>${L("Affiche le morceau en cours dans votre statut Discord, avec sa pochette, tant que l'application Discord est ouverte sur cet ordinateur. Le statut disparaît à la pause.")}</p>
      <label class="toggle"><input type="checkbox" id="discord-enabled" ${store.get('discord', true) ? 'checked' : ''}> ${L('Afficher la musique en cours sur Discord')}</label>
    </div>
    <div class="panel">
      <h2>${L('Mises à jour')}</h2>
      <p>${L('Version installée : {v}. Les nouvelles versions publiées sur GitHub sont proposées au lancement ; rien n’est installé sans votre accord.', { v: '<b id="app-version">…</b>' })}</p>
      <label class="toggle"><input type="checkbox" id="update-auto" ${store.get('autoUpdate', true) ? 'checked' : ''}> ${L('Vérifier les mises à jour au démarrage')}</label>
      <div class="row-btns" style="margin-top:16px"><button class="btn small" data-act="update-check">${ICON.refresh} ${L('Vérifier maintenant')}</button></div>
    </div>
    </div>
  </div>`;
}
/* ---- automatic updates (main process, updater.js) ----
   A card above the player bar: a newer version -> "update" or "later"; then the download
   progress; then "restart and install" (or it installs itself at the next quit). */
let updateManual = false; // checked from the settings: say it when there is nothing new
function updateCard(html) {
  let el = $('#update-card');
  if (!html) { el?.classList.remove('open'); return; }
  if (!el) { el = document.createElement('div'); el.id = 'update-card'; el.className = 'update-card'; document.body.appendChild(el); }
  el.innerHTML = html;
  requestAnimationFrame(() => el.classList.add('open'));
}
function onUpdateEvent(ev) {
  if (ev.type === 'available') {
    updateCard(`<div class="eyebrow">${L('Mise à jour')}</div>
      <b>${L('Version {v} disponible', { v: esc(ev.version) })}</b>
      ${ev.notes ? `<p class="update-notes">${esc(ev.notes)}</p>` : ''}
      <div class="row-btns"><button class="btn small primary" data-act="update-download">${L('Mettre à jour')}</button><button class="btn small" data-act="update-later">${L('Plus tard')}</button></div>`);
  } else if (ev.type === 'progress') {
    updateCard(`<div class="eyebrow">${L('Mise à jour')}</div>
      <b>${L('Téléchargement… {p} %', { p: ev.percent })}</b>
      <div class="update-bar"><i style="width:${ev.percent}%"></i></div>
      <p class="update-notes">${L('Vous pouvez continuer à écouter pendant ce temps.')}</p>`);
  } else if (ev.type === 'ready') {
    updateCard(`<div class="eyebrow">${L('Mise à jour')}</div>
      <b>${ev.version ? L('Version {v} prête', { v: esc(ev.version) }) : L('Mise à jour prête')}</b>
      <p class="update-notes">${L('Elle s’installera au redémarrage de l’application, ou à sa prochaine fermeture.')}</p>
      <div class="row-btns"><button class="btn small primary" data-act="update-install">${L('Redémarrer et installer')}</button><button class="btn small" data-act="update-later">${L('Plus tard')}</button></div>`);
  } else if (ev.type === 'none') {
    if (updateManual) toast(L('Vous avez la dernière version.'));
    updateManual = false;
  } else if (ev.type === 'error') {
    if (updateManual || $('#update-card.open')) { toast(L('Mise à jour impossible : {e}', { e: ev.message })); updateCard(null); }
    updateManual = false;
  }
}
function checkUpdates(manual = false) {
  if (!api.update) return;
  updateManual = manual;
  api.update.check().then((r) => { if (manual && !r.ok) { toast(r.error === 'dev' ? L('Les mises à jour ne concernent que la version installée.') : L('Mise à jour impossible : {e}', { e: r.error })); updateManual = false; } });
}
api.update?.onEvent(onUpdateEvent);

// Discord status (main process, discord.js): on by default, remembered
function setDiscord(on) { store.set('discord', on); api.discord?.setEnabled(on); }
document.addEventListener('change', (e) => {
  if (e.target.id === 'discord-enabled') setDiscord(e.target.checked);
  if (e.target.id === 'update-auto') store.set('autoUpdate', e.target.checked);
  if (e.target.id === 'artist-photos') store.set('artistPhotos', e.target.checked);
  if (e.target.id === 'artist-owned') { artistOwnedOnly = e.target.checked; store.set('artistOwnedOnly', artistOwnedOnly); if (artistCtx) $('#artist-disco').innerHTML = artistDiscoHTML(artistCtx); }
});
async function refreshLastfmPanel() {
  api.version?.().then((v) => { const el = $('#app-version'); if (el) el.textContent = v; });
  const res = await api.lastfm.status();
  if (res.ok) lfStatus = res.data;
  const el = $('#lf-panel');
  if (!el) return;
  const s = lfStatus;
  let body;
  if (!s.configured) {
    body = `<p>${L('Créez une clé API sur {link} (le champ « Callback URL » peut rester vide), puis collez la clé et le secret ci-dessous.', { link: '<a href="https://www.last.fm/api/account/create" target="_blank">last.fm/api/account/create</a>' })}</p>
      <div class="field"><label>${L('Clé API')}</label><input id="lf-key" spellcheck="false" autocomplete="off"></div>
      <div class="field"><label>${L('Secret partagé')}</label><input id="lf-secret" type="password" spellcheck="false" autocomplete="off"></div>
      <div class="row-btns"><button class="btn small primary" data-act="lf-save">${L('Enregistrer')}</button></div>`;
  } else if (!s.connected) {
    body = lfAwaitingAuth
      ? `<p>${L("Autorisez K dans la page Last.fm qui vient de s'ouvrir dans votre navigateur, puis revenez ici.")}</p>
         <div class="row-btns"><button class="btn small primary" data-act="lf-complete">${L("J'ai autorisé l'application")}</button><button class="btn small" data-act="lf-connect">${L('Rouvrir la page')}</button></div>`
      : `<p>${L('Clé API enregistrée. Connectez votre compte pour activer le scrobbling.')}</p>
         <div class="row-btns"><button class="btn small primary" data-act="lf-connect">${L('Se connecter à Last.fm')}</button><button class="btn small" data-act="lf-reset">${L('Modifier les clés')}</button></div>`;
  } else {
    body = `<div class="lf-user"><span class="lf"></span>${L('Connecté en tant que')} <b>${esc(s.user)}</b></div>
      <label class="toggle"><input type="checkbox" id="lf-enabled" ${s.enabled ? 'checked' : ''}> ${L('Scrobbler les morceaux écoutés')}</label>
      <label class="toggle" style="margin-top:12px"><input type="checkbox" id="lf-radio" ${store.get('radioScrobble', true) ? 'checked' : ''}> ${L('Scrobbler aussi les titres des radios (quand la radio les annonce)')}</label>
      ${s.queued ? `<p style="margin-top:12px;color:var(--muted)">${L("{count} d'envoi.", { count: plural(s.queued, 'scrobble en attente', 'scrobbles en attente') })}</p>` : ''}
      <div class="row-btns" style="margin-top:16px"><a class="btn small" href="https://www.last.fm/user/${encodeURIComponent(s.user)}" target="_blank">${ICON.ext} ${L('Mon profil')}</a><button class="btn small" data-act="lf-disconnect">${L('Déconnecter')}</button></div>`;
  }
  el.innerHTML = `<h2>Last.fm</h2>${s.connected ? `<p>${L("Scrobbling, « en cours d'écoute » et biographies d'artistes.")}</p>` : ''}${body}`;
  $('#lf-enabled')?.addEventListener('change', async (e) => { const r = await api.lastfm.setEnabled(e.target.checked); if (r.ok) lfStatus = r.data; });
  $('#lf-radio')?.addEventListener('change', (e) => store.set('radioScrobble', e.target.checked));
}

/* ================= audio CD (main process: cd.js) =================
   A disc in the drive shows a "CD" entry in the menu. Its page plays it like an album (tracks are
   streamed from the drive), lets the names be corrected, and imports it (secure rip by cyanrip,
   FLAC or MP3) into the library with the chosen folder and file naming. */
let cdState = { available: false, disc: null, ripping: null };
let cdAlbum = null;
let cdIds = [];
let cdEdit = false;      // name editing open
let cdImport = false;    // import options open
let cdLastRip = null;    // result of the last import (shown until the disc changes)
const RIP_PRESETS = {
  fr: ['{artiste}/{album}/{piste} - {titre}', '{artiste}/{année} - {album}/{piste} - {titre}', '{artiste}/{album}/{piste}. {titre}', '{artiste} - {album}/{piste} - {titre}'],
  en: ['{artist}/{album}/{track} - {title}', '{artist}/{year} - {album}/{track} - {title}', '{artist}/{album}/{track}. {title}', '{artist} - {album}/{track} - {title}'],
};
const ripPrefs = () => ({ format: 'flac', bitrate: 320, root: null, template: RIP_PRESETS[getLang() === 'en' ? 'en' : 'fr'][0], eject: false, ...store.get('rip', {}) });
const setRipPref = (k, v) => store.set('rip', { ...ripPrefs(), [k]: v });

function buildCdTracks() {
  for (const id of cdIds) if (!current() || current().id !== id) byId.delete(id);
  cdIds = [];
  cdAlbum = null;
  const d = cdState.disc;
  if (!d) return;
  const m = d.meta || {};
  const artist = m.artist || L('Artiste inconnu');
  const title = m.title || L('CD audio');
  const genre = m.genre ? [m.genre] : [];
  cdAlbum = {
    id: 'cd', title, artist, tracks: [], genres: genre, year: m.year || null, cover: d.cover || null, label: m.label || null,
    duration: d.tracks.reduce((s, t) => s + t.duration, 0), discs: 1, quality: 'CD 16/44.1', hires: false, lossless: true, size: 0,
  };
  d.tracks.forEach((x, i) => {
    const mt = m.tracks?.[i] || {};
    const t = {
      id: `cd:${d.id}:${x.n}`, path: `cdda/${d.drive}/${x.n}`, _cd: true,
      title: mt.title || L('Piste {n}', { n: x.n }), artist: mt.artist || artist, albumArtist: artist, album: title,
      duration: x.duration, track: x.n, disc: 1, year: m.year || null, genre, cover: d.cover || null,
      codec: 'PCM', lossless: true, bitDepth: 16, sampleRate: 44100, _album: cdAlbum,
    };
    t._s = norm(t.title);
    cdAlbum.tracks.push(t);
    byId.set(t.id, t);
    cdIds.push(t.id);
  });
}
function applyCdState(s, { announce = false } = {}) {
  const before = cdState.disc?.id || null;
  cdState = s || { available: false, disc: null };
  const now = cdState.disc?.id || null;
  if (before !== now) { cdEdit = false; cdLastRip = null; }
  // a CD track playing when the disc goes away: playback stops
  const t = current();
  if (t?._cd && !now) { audio.pause(); }
  buildCdTracks();
  $('#nav-cd').hidden = !now;
  if (now) $('#nav-cd span').textContent = cdAlbum.title === L('CD audio') ? L('CD audio') : cdAlbum.title;
  if (announce && now && now !== before) toast(L('CD inséré : {name}', { name: cdAlbum.title }));
  if (t?._cd && now) { updateNowPlaying(); renderQueue(); }
  if (route.view === 'cd' && !document.activeElement?.closest?.('.cd-edit')) render(view.scrollTop, false);
}

function cdView() {
  const d = cdState.disc, a = cdAlbum;
  if (!d || !a) return `<div class="page">${emptyState(L('Aucun CD'), L('Insérez un CD audio dans le lecteur : il apparaîtra ici.'))}</div>`;
  viewTracks = a.tracks.map((t) => t.id);
  const ripping = cdState.ripping && cdState.ripping.id === d.id ? cdState.ripping : null;
  const busy = !!ripping;
  const lookup = { pending: L('Recherche sur MusicBrainz…'), offline: L('MusicBrainz injoignable'), unknown: L('Disque inconnu de MusicBrainz') }[d.lookup];
  return `<div class="hero">
      <div class="hero-bg" style="${a.cover ? `background-image:url('${thumb(a.cover)}')` : ''}"></div>
      <div class="art cd-art" data-act="cd-cover" title="${L('Changer la pochette')}">${art(a.cover, a.title, { full: true })}</div>
      <div class="hero-text">
        <div class="eyebrow">${L('CD audio')} · ${esc(d.drive)}</div>
        <h1>${esc(a.title)}</h1>
        <div class="by">${a.artist && a.artist !== L('Artiste inconnu') && artistByName.has(a.artist) ? `<a data-artist="${esc(a.artist)}">${esc(a.artist)}</a>` : esc(a.artist)}</div>
        <div class="facts">${a.year ? `<span>${a.year}</span>` : ''}<span>${plural(a.tracks.length, 'titre', 'titres')}</span><span>${fmtLong(a.duration)}</span><span>CD 16/44.1</span></div>
        <div class="chips">${a.genres.map((g) => `<span class="chip" style="cursor:default">${esc(g)}</span>`).join('')}${a.label ? `<span class="chip" style="cursor:default">${esc(a.label)}</span>` : ''}${lookup ? `<span class="chip cd-lookup" style="cursor:default">${esc(lookup)}</span>` : ''}</div>
      </div></div>
    <div class="actions">
      <button class="btn primary" data-act="play-view" ${busy ? 'disabled' : ''}>${ICON.play} ${L('Lecture')}</button>
      <button class="btn" data-act="shuffle-view" ${busy ? 'disabled' : ''}>${ICON.shuffle} ${L('Aléatoire')}</button>
      <button class="btn${cdImport || busy ? ' on' : ''}" data-act="cd-import" ${cdState.rippable ? '' : 'disabled'}>${ICON.import} ${L('Importer')}</button>
      <button class="btn${cdEdit ? ' on' : ''}" data-act="cd-edit" ${busy ? 'disabled' : ''}>${ICON.pencil} ${L('Modifier')}</button>
      <button class="btn" data-act="cd-eject" ${busy ? 'disabled' : ''}>${ICON.eject} ${L('Éjecter')}</button>
    </div>
    ${d.releases?.length > 1 && !busy ? cdReleasesHTML(d) : ''}
    ${busy || cdLastRip ? cdProgressHTML(ripping || cdLastRip) : cdImport ? cdImportHTML() : ''}
    ${cdEdit && !busy ? cdEditHTML(d, a) : ''}
    <div class="section">${trackRows(a.tracks, { showArtist: a.artist, noAdd: true })}</div>`;
}
// several editions share this disc: the user picks the right one
function cdReleasesHTML(d) {
  const cur = d.meta?.releaseId;
  return `<div class="section cd-block"><div class="ui-label">${L('Édition')}</div><div class="chips">${d.releases.map((r) => {
    const label = [r.year, r.country, r.label].filter(Boolean).join(' · ') || r.title;
    return `<button class="chip ${r.id === cur ? 'hi' : ''}" data-act="cd-release" data-release="${esc(r.id)}" title="${esc(`${r.artist} — ${r.title}${r.barcode ? ` (${r.barcode})` : ''}`)}">${esc(label)}</button>`;
  }).join('')}</div></div>`;
}
function cdEditHTML(d, a) {
  const m = d.meta || {};
  const f = (id, label, value, extra = '') => `<div class="field"><label for="${id}">${L(label)}</label><input id="${id}" value="${esc(value ?? '')}" spellcheck="false" autocomplete="off" ${extra}></div>`;
  return `<div class="section cd-block"><div class="panel cd-edit">
      <h2>${L('Modifier les informations')}</h2>
      <div class="cd-fields">
        ${f('cd-artist', 'Artiste', m.artist)}${f('cd-title', 'Album', m.title)}
        ${f('cd-year', 'Année', m.year || '', 'inputmode="numeric" maxlength="4"')}${f('cd-genre', 'Genre', m.genre)}
      </div>
      <div class="ui-label">${L('Titres')}</div>
      <div class="cd-titles">${a.tracks.map((t, i) => `<div class="cd-trow"><span class="num">${String(t.track).padStart(2, '0')}</span><input data-cd-title="${i}" value="${esc(m.tracks?.[i]?.title || '')}" placeholder="${esc(L('Piste {n}', { n: t.track }))}" spellcheck="false" autocomplete="off"></div>`).join('')}</div>
      <div class="row-btns"><button class="btn primary small" data-act="cd-save">${ICON.check} ${L('Enregistrer')}</button><button class="btn small" data-act="cd-edit">${L('Annuler')}</button></div>
    </div></div>`;
}
function cdImportHTML() {
  const p = ripPrefs();
  const lang = getLang() === 'en' ? 'en' : 'fr';
  const root = p.root || lib.roots[0] || '';
  const presets = RIP_PRESETS[lang];
  const custom = p.custom || !presets.includes(p.template);
  return `<div class="section cd-block"><div class="panel cd-import">
      <h2>${L('Importer le CD')}</h2>
      <p>${L('Copie sécurisée avec cyanrip : chaque passage est relu jusqu’à obtenir une lecture identique, puis comparé à la base AccurateRip. Les tags et la pochette sont écrits, et l’album rejoint votre bibliothèque.')}</p>
      <div class="ui-label">${L('Format')}</div>
      <div class="cd-opts">
        <div class="sorter">${[['flac', 'FLAC'], ['mp3', 'MP3']].map(([k, l]) => `<button data-rip-format="${k}" class="${p.format === k ? 'active' : ''}">${l}</button>`).join('')}</div>
        ${p.format === 'mp3' ? `<div class="sorter">${[320, 256, 192].map((b) => `<button data-rip-bitrate="${b}" class="${+p.bitrate === b ? 'active' : ''}">${b} kbit/s</button>`).join('')}</div>` : `<span class="cd-hint">${L('Sans perte : identique au CD')}</span>`}
      </div>
      <div class="ui-label">${L('Dossier')}</div>
      <div class="folder">${ICON.folder}<span title="${esc(root)}">${esc(root || L('Aucun dossier choisi'))}</span><button class="btn small" data-act="cd-folder">${L('Changer')}</button></div>
      <div class="ui-label">${L('Nommage')}</div>
      <div class="chips cd-presets">${presets.map((t) => `<button class="chip ${t === p.template && !custom ? 'hi' : ''}" data-rip-template="${esc(t)}">${esc(presetLabel(t))}</button>`).join('')}<button class="chip ${custom ? 'hi' : ''}" data-rip-template="">${L('Personnalisé')}</button></div>
      ${custom ? `<div class="field cd-template"><input id="rip-template" value="${esc(p.template)}" spellcheck="false" autocomplete="off"></div>
      <p class="cd-hint">${L('Champs : {artiste} {album} {année} {piste} {titre} {disque} {genre}. Un « / » crée un dossier.')}</p>` : ''}
      <div class="cd-preview" id="rip-preview">${esc(ripPreview(p.template, root, p.format))}</div>
      <label class="toggle"><input type="checkbox" id="rip-eject" ${p.eject ? 'checked' : ''}> ${L('Éjecter le CD à la fin')}</label>
      <div class="row-btns"><button class="btn primary" data-act="cd-rip" ${root ? '' : 'disabled'}>${ICON.import} ${L('Lancer l’import')}</button></div>
    </div></div>`;
}
// "{artiste}/{année} - {album}/{piste} - {titre}" -> "Artiste / Année - Album / 01 - Titre"
function presetLabel(t) {
  const words = { artist: L('Artiste'), album: L('Album'), year: L('Année'), title: L('Titre'), track: '01', disc: L('Disque'), genre: L('Genre') };
  return t.replace(/\{([^}]+)\}/g, (m, k) => words[RIP_TOKENS[k.trim().toLowerCase()]] || m).split('/').join(' / ');
}
// same rules as the main process (cd.js renderTemplate), for the example under the options
const RIP_TOKENS = { artiste: 'artist', artist: 'artist', album: 'album', 'année': 'year', annee: 'year', year: 'year', titre: 'title', title: 'title', piste: 'track', track: 'track', disque: 'disc', disc: 'disc', genre: 'genre' };
function ripPreview(template, root, format) {
  const a = cdAlbum, t = a?.tracks[0];
  if (!t) return '';
  const v = { artist: a.artist, album: a.title, year: a.year || '', title: t.title, track: String(t.track).padStart(2, '0'), disc: '1', genre: a.genres[0] || '' };
  const clean = (s) => s.replace(/[<>:"/\\|?*]/g, (c) => (c === ':' ? ' -' : c === '"' ? "'" : c === '?' || c === '*' ? '' : '_')).replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  const segs = String(template || '').replace(/\\/g, '/').split('/').map((seg) => clean(seg.replace(/\{([^}]+)\}/g, (m, k) => {
    const key = RIP_TOKENS[k.trim().toLowerCase()];
    return key ? String(v[key] ?? '') : m;
  }).replace(/\s*-\s*-\s*/g, ' - ').replace(/^\s*-\s*|\s*-\s*$/g, ''))).filter(Boolean);
  return [root.replace(/[\\/]+$/, ''), ...segs].join('\\') + '.' + (format === 'mp3' ? 'mp3' : 'flac');
}
function cdProgressHTML(r) {
  const d = cdState.disc;
  const n = d?.tracks.length || 0;
  const phase = {
    start: L('Préparation…'), offset: L('Mesure du décalage du lecteur (une seule fois par modèle)…'),
    rip: r.track ? L('Copie de la piste {n} sur {total}', { n: r.track, total: n }) : L('Lecture du disque…'),
    tags: L('Écriture des tags et de la pochette…'), done: L('Import terminé'), error: L('L’import a échoué'), cancelled: L('Import annulé'),
  }[r.phase] || '';
  const running = !['done', 'error', 'cancelled'].includes(r.phase);
  let summary = '';
  if (r.phase === 'done') {
    const res = r.results || {};
    const checked = Object.keys(res).filter((k) => /^\d+$/.test(k));
    const ok = checked.filter((k) => res[k].accurate === true).length;
    const unknown = checked.filter((k) => res[k].accurate == null).length;
    summary = `<p>${L('{n} titres importés.', { n: r.files?.length || 0 })} ${ok ? L('{ok} sur {n} identiques à la base AccurateRip.', { ok, n: checked.length }) : unknown === checked.length ? L('Ce disque n’est pas dans la base AccurateRip : la copie a été relue mais ne peut pas être comparée.') : ''}${r.offsetKnown === false ? ' ' + L('Décalage du lecteur inconnu : il sera mesuré avec un disque présent dans AccurateRip.') : ''}</p>`;
  }
  if (r.phase === 'error') summary = `<p class="cd-error">${esc(r.error || '')}</p>`;
  return `<div class="section cd-block"><div class="panel cd-progress${running ? ' running' : ''}">
      <div class="cd-phase"><span>${esc(phase)}</span><b>${running ? Math.floor(r.percent || 0) + ' %' : ''}</b></div>
      <div class="cd-bar"><i style="width:${r.phase === 'done' ? 100 : Math.max(0, Math.min(100, r.percent || 0))}%"></i></div>
      ${summary}
      <div class="row-btns">${running ? `<button class="btn small" data-act="cd-cancel">${ICON.x} ${L('Annuler')}</button>`
        : r.phase === 'done' ? `<button class="btn primary small" data-act="cd-open-album">${ICON.disc} ${L('Voir l’album')}</button><button class="btn small" data-act="reveal" data-path="${esc(r.files?.[0] || '')}">${ICON.folder} ${L('Dossier')}</button><button class="btn small" data-act="cd-close-rip">${L('Fermer')}</button>`
        : `<button class="btn small" data-act="cd-close-rip">${L('Fermer')}</button>`}</div>
    </div></div>`;
}
// per track state in the track list while importing: waiting, %, AccurateRip check
function paintRipRows(r) {
  if (route.view !== 'cd' || !cdAlbum) return;
  for (const t of cdAlbum.tracks) {
    const q = view.querySelector(`.row[data-track="${CSS.escape(t.id)}"] .q`);
    if (!q) continue;
    let txt = 'CD 16/44.1', cls = '';
    if (r && ['rip', 'tags', 'offset', 'start'].includes(r.phase)) {
      if (r.phase === 'tags' || (r.track && t.track < r.track)) { txt = L('Copié'); cls = 'ok'; }
      else if (r.track === t.track) { txt = `${Math.floor(r.trackPercent || 0)} %`; cls = 'cur'; }
      else txt = L('En attente');
    }
    if (r && r.phase === 'done') {
      const res = r.results?.[t.track];
      txt = res?.accurate === true ? `${L('AccurateRip')} ✓` : res?.accurate === false ? L('Non vérifié') : L('Copié');
      cls = res?.accurate === true ? 'ok' : res?.accurate === false ? 'warn' : 'ok';
    }
    q.textContent = txt;
    q.className = 'q' + (cls ? ' rip-' + cls : '');
  }
}
function onCdProgress(p) {
  cdState.ripping = p;
  if (route.view !== 'cd') return;
  const box = view.querySelector('.cd-progress');
  if (!box || !['rip', 'offset', 'start', 'tags'].includes(p.phase)) { if (['done', 'error', 'cancelled'].includes(p.phase)) cdLastRip = p; render(view.scrollTop, false); return; }
  box.closest('.cd-block').outerHTML = cdProgressHTML(p);
  paintRipRows(p);
}
async function cdAction(act, el) {
  const d = cdState.disc;
  switch (act) {
    case 'cd-import': cdImport = !cdImport; cdEdit = false; cdLastRip = null; return render(view.scrollTop, false);
    case 'cd-edit': cdEdit = !cdEdit; if (cdEdit) cdImport = false; return render(view.scrollTop, false);
    case 'cd-eject': if (current()?._cd) audio.pause(); return api.cd.eject();
    case 'cd-cover': { if (!d) return; const r = await api.cd.pickCover(d.id); if (r && !r.ok) toast(r.error); return; }
    case 'cd-release': { if (!d) return; const r = await api.cd.chooseRelease(d.id, el.dataset.release); if (r?.ok) applyCdState(r.data); return; }
    case 'cd-save': {
      if (!d) return;
      const val = (id) => $('#' + id)?.value.trim() || '';
      const meta = {
        artist: val('cd-artist'), title: val('cd-title'), year: parseInt(val('cd-year'), 10) || null, genre: val('cd-genre'),
        tracks: [...view.querySelectorAll('[data-cd-title]')].map((i) => ({ title: i.value.trim(), artist: d.meta?.tracks?.[+i.dataset.cdTitle]?.artist || '' })),
      };
      const r = await api.cd.saveMeta(d.id, meta);
      cdEdit = false;
      if (r?.ok) applyCdState(r.data); else render(view.scrollTop, false);
      return;
    }
    case 'cd-folder': { const r = await api.cd.pickFolder(); if (r?.ok && r.data) { setRipPref('root', r.data); render(view.scrollTop, false); } return; }
    case 'cd-rip': {
      if (!d) return;
      if (current()?._cd) audio.pause(); // cyanrip needs the drive for itself
      const p = ripPrefs();
      cdImport = false;
      cdLastRip = null;
      cdState.ripping = { id: d.id, phase: 'start', percent: 0 };
      render(view.scrollTop, false);
      paintRipRows(cdState.ripping);
      const r = await api.cd.rip({ format: p.format, bitrate: p.bitrate, root: p.root || lib.roots[0], template: p.template, eject: p.eject });
      if (r.ok) {
        lib = r.data.library;
        buildIndex();
        buildCdTracks();
        cdLastRip = { ...(cdLastRip || {}), phase: 'done', files: r.data.files, results: r.data.results, offsetKnown: r.data.offset != null };
        toast(L('Import terminé : {name}', { name: cdAlbum?.title || '' }));
      } else if (r.error !== 'cancelled') cdLastRip = { phase: 'error', error: r.error };
      else cdLastRip = null;
      cdState.ripping = null;
      if (route.view === 'cd') { render(view.scrollTop, false); if (cdLastRip) paintRipRows(cdLastRip); }
      return;
    }
    case 'cd-cancel': return api.cd.cancelRip();
    case 'cd-close-rip': cdLastRip = null; return render(view.scrollTop, false);
    case 'cd-open-album': {
      const file = cdLastRip?.files?.[0];
      const t = file && lib.tracks.find((x) => x.path === file);
      const a = t && byId.get(t.id)?._album;
      if (a) go('album', a.id);
      return;
    }
  }
}
// import options: format, bitrate, naming
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-rip-format],[data-rip-bitrate],[data-rip-template]');
  if (!b) return;
  const d = b.dataset;
  if (d.ripFormat) setRipPref('format', d.ripFormat);
  else if (d.ripBitrate) setRipPref('bitrate', +d.ripBitrate);
  else if (d.ripTemplate != null) {
    const custom = d.ripTemplate === '';
    store.set('rip', { ...ripPrefs(), custom, ...(custom ? {} : { template: d.ripTemplate }) });
  }
  render(view.scrollTop, false);
  if (d.ripTemplate === '') $('#rip-template')?.focus();
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'rip-template') {
    setRipPref('template', e.target.value);
    const p = ripPrefs();
    $('#rip-preview').textContent = ripPreview(p.template, p.root || lib.roots[0] || '', p.format);
  }
});
document.addEventListener('change', (e) => { if (e.target.id === 'rip-eject') setRipPref('eject', e.target.checked); });

/* ================= audio files opened from Windows =================
   Double-click, "Open with" or K as the default player: the main process hands over the files.
   A file of the library plays as itself; any other file is played without being added to the
   library (it gets an album of its own, so the player, the queue and the album page work).
   Several files opened at once (one launch per file) are queued one after the other. */
const extTracks = new Map();
let lastOpenAt = 0;
function addExternalTracks() {
  const albumsOut = new Map();
  for (const [id, t] of extTracks) {
    if (byId.has(id) && !byId.get(id)._ext) { extTracks.delete(id); continue; } // now in the library
    t._ext = true;
    t._o ||= { artist: t.artist, album: t.album, albumArtist: t.albumArtist };
    t.artist = unknownLabel(t._o.artist);
    t.album = unknownLabel(t._o.album);
    t.albumArtist = unknownLabel(t._o.albumArtist);
    t.genre ||= [];
    t._s = norm(t.title);
    const key = 'x' + norm(t._o.albumArtist) + '\u0000' + norm(t._o.album);
    let a = albumsOut.get(key);
    if (!a) albumsOut.set(key, (a = { id: albumId(key), title: t.album, artist: t.albumArtist, tracks: [], genres: [], year: null, duration: 0, cover: null, label: null, size: 0, _ext: true }));
    a.tracks.push(t);
    t.genre.forEach((g) => { if (!a.genres.includes(g)) a.genres.push(g); });
    if (t.year && (!a.year || t.year < a.year)) a.year = t.year;
    a.duration += t.duration || 0;
    a.size += t.size || 0;
    a.cover ||= t.cover;
    a.label ||= t.label;
    t._album = a;
    byId.set(id, t);
  }
  for (const a of albumsOut.values()) {
    a.tracks.sort((x, y) => (x.disc || 1) - (y.disc || 1) || (x.track || 999) - (y.track || 999) || cmp(x.title, y.title));
    a.discs = new Set(a.tracks.map((t) => t.disc || 1)).size;
    a.quality = quality(a.tracks[0]);
    a.hires = a.tracks.some(isHiRes);
    a.lossless = a.tracks.every((t) => t.lossless);
    a.codec = codecName(a.tracks[0]);
    albumById.set(a.id, a);
  }
}
function playOpened(list) {
  const ids = [];
  for (const x of list || []) {
    if (x.id && byId.has(x.id)) ids.push(x.id);
    else if (x.track) { extTracks.set(x.track.id, x.track); ids.push(x.track.id); }
  }
  if (!ids.length) return;
  addExternalTracks();
  const now = Date.now();
  // the files of one selection arrive a few at a time: the later ones go after the first
  if (now - lastOpenAt < 2000 && current()) enqueue(ids, false);
  else playList(ids, 0, { shuffle: false });
  lastOpenAt = now;
}

/* ================= web radios (main process: radio.js) =================
   The Radios page: search, genres, favourites, popular stations of the user's country. A station
   plays like a track: live stream relayed by the main process (visualizers and equalizer work),
   "now playing" title from the stream, logo as the cover. The menu entry can be hidden in the
   settings (Interface); while it is hidden nothing is ever asked to the directory. */
const RADIO_TAGS = [['', 'Pour vous'], ['rock', 'Rock'], ['metal', 'Metal'], ['jazz', 'Jazz'], ['electronic', 'Électro'], ['hip hop', 'Hip-hop'], ['classical', 'Classique'], ['lofi', 'Lo-fi'], ['news', 'Info']];
const rd = { tag: '', q: '', favs: null, count: null, lists: new Map(), logos: new Map(), logoQueue: [], logoBusy: 0, token: 0 };
const radioCountry = () => {
  const region = (navigator.language || '').split('-')[1];
  return (region || (getLang() === 'fr' ? 'FR' : 'US')).toUpperCase();
};
const stationOf = (uuid) => rd.favs?.find((s) => s.uuid === uuid) || [...rd.lists.values()].flat().find((s) => s.uuid === uuid) || byId.get('radio:' + uuid)?.station;
const isFav = (uuid) => !!rd.favs?.some((s) => s.uuid === uuid);
const radioHue = (s) => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
const radioInitials = (n) => n.replace(/[^\p{L}\p{N} ]/gu, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '♪';
const radioQuality = (s) => [s.codec, s.bitrate ? s.bitrate : ''].filter(Boolean).join(' ');
const radioTags = (s) => s.tags.slice(0, 2).map((t) => t.replace(/(^|\s)\S/g, (c) => c.toUpperCase())).join(' · ') || L('Radio');

function radioCard(s) {
  const h = radioHue(s.name), logo = rd.logos.get(s.uuid);
  const playing = current()?.id === 'radio:' + s.uuid;
  return `<div class="card rd-card" data-radio="${esc(s.uuid)}">
    <div class="art"><div class="rd-tile" style="background:linear-gradient(135deg,hsl(${h} 42% 26%),hsl(${(h + 50) % 360} 48% 11%))"><b>${esc(radioInitials(s.name))}</b>${logo ? `<img class="rd-logo" src="${media(logo)}" alt="" draggable="false">` : ''}${playing ? `<span class="rd-live"><i></i>${L('En direct')}</span>` : ''}</div>
      ${radioQuality(s) ? `<span class="q-badge">${esc(radioQuality(s))}</span>` : ''}
      <button class="rd-fav ${isFav(s.uuid) ? 'on' : ''}" data-radio-fav="${esc(s.uuid)}" title="${L(isFav(s.uuid) ? 'Retirer des favoris' : 'Ajouter aux favoris')}">${ICON.heart}</button>
      <button class="play-fab" data-radio-play="${esc(s.uuid)}" title="${L('Écouter')}">${ICON.play}</button></div>
    <div class="card-title" title="${esc(s.name)}">${esc(s.name)}</div>
    <div class="card-sub">${esc(radioTags(s))}${s.country ? `<span class="dot">·</span>${esc(s.country)}` : ''}</div></div>`;
}
const radioSection = (title, list, more = null) => `<div class="rd-sec"><h2>${esc(title)}${more ? `<button class="rd-more" data-radio-tag="${esc(more)}">${L('Tout voir')}</button>` : ''}</h2><div class="grid">${list.map(radioCard).join('')}</div></div>`;

function radiosView() {
  afterRender = () => { loadRadios(); bindRadioSearch(); };
  return `<div class="page rd-page">
    <div class="page-head"><h1 class="page-title">${L('Radios')}<span class="count" id="rd-count">${rd.count ? nf.format(rd.count) : ''}</span></h1>
      <label class="rd-search">${ICON.search}<input id="rd-q" value="${esc(rd.q)}" placeholder="${L('Rechercher une radio…')}" spellcheck="false" autocomplete="off"><button class="search-clear" id="rd-clear" type="button" title="${L('Effacer')}">${ICON.x}</button></label></div>
    <div class="sorter rd-tags">${RADIO_TAGS.map(([k, label]) => `<button data-radio-tag="${esc(k)}" class="${!rd.q && rd.tag === k ? 'active' : ''}">${L(label)}</button>`).join('')}</div>
    <div id="rd-body"><p class="rd-wait">${L('Chargement des radios…')}</p></div>
  </div>`;
}
async function radioList(key, opts) {
  if (rd.lists.has(key)) return rd.lists.get(key);
  const r = await api.radio.search(opts);
  if (!r.ok) throw new Error(r.error);
  rd.lists.set(key, r.data);
  return r.data;
}
async function loadRadios() {
  const token = ++rd.token, cc = radioCountry();
  const body = () => (route.view === 'radios' && token === rd.token ? $('#rd-body') : null);
  if (rd.favs == null) rd.favs = (await api.radio.favs()) || [];
  if (rd.count == null) api.radio.count().then((r) => { if (r.ok) { rd.count = r.data; const el = $('#rd-count'); if (el) el.textContent = nf.format(r.data); } });
  try {
    let html = '';
    if (rd.q) {
      const list = await radioList('q:' + rd.q, { name: rd.q, limit: 60 });
      html = list.length ? radioSection(L('Résultats pour « {q} »', { q: rd.q }), list) : emptyState(L('Aucune radio'), L('Aucune radio ne correspond à « {q} ».', { q: esc(rd.q) }));
    } else if (rd.tag) {
      const label = RADIO_TAGS.find(([k]) => k === rd.tag)?.[1] || rd.tag;
      html = radioSection(L(label), await radioList('t:' + rd.tag, { tag: rd.tag, limit: 60 }));
    } else {
      const [top, rock, jazz] = await Promise.all([
        radioList('c:' + cc, { country: cc, limit: 15 }),
        radioList('t5:rock', { tag: 'rock', limit: 10 }),
        radioList('t5:jazz', { tag: 'jazz', limit: 10 }),
      ]);
      html = (rd.favs.length ? radioSection(L('Vos favoris'), rd.favs) : '')
        + radioSection(L('Populaires : {country}', { country: countryName(cc) || cc }), top)
        + radioSection(L('Rock'), rock, 'rock') + radioSection(L('Jazz'), jazz, 'jazz');
    }
    const el = body();
    if (!el) return;
    el.innerHTML = html;
    stagger(el, true);
    queueRadioLogos(el);
  } catch (e) {
    const el = body();
    if (el) el.innerHTML = emptyState(L('Radios indisponibles'), L('Le répertoire Radio Browser ne répond pas. Vérifiez la connexion, puis réessayez.'), `<button class="btn small" data-radio-tag="${esc(rd.tag)}">${ICON.refresh} ${L('Réessayer')}</button>`);
  }
}
// logos: asked a few at a time, each one only once; shown when big enough (a 16 px favicon stays out)
function queueRadioLogos(root) {
  root.querySelectorAll('.rd-card').forEach((c) => { const id = c.dataset.radio; if (!rd.logos.has(id) && !rd.logoQueue.includes(id)) rd.logoQueue.push(id); });
  pumpRadioLogos();
}
function pumpRadioLogos() {
  while (rd.logoBusy < 4 && rd.logoQueue.length) {
    const id = rd.logoQueue.shift();
    rd.logoBusy++;
    api.radio.logo(id).then((file) => {
      rd.logos.set(id, file || null);
      if (file) document.querySelectorAll(`.rd-card[data-radio="${CSS.escape(id)}"] .rd-tile`).forEach(addRadioLogo(file));
      const t = byId.get('radio:' + id);
      if (file && t && !t.cover) { t.cover = file; t._album.cover = file; if (current() === t) updateNowPlaying(); }
    }).finally(() => { rd.logoBusy--; pumpRadioLogos(); });
  }
}
const addRadioLogo = (file) => (tile) => {
  if (tile.querySelector('.rd-logo')) return;
  const img = new Image();
  img.className = 'rd-logo';
  img.draggable = false;
  img.onload = () => { if (img.naturalWidth >= 96 || /\.svg$/i.test(file)) { img.classList.add('loaded'); tile.appendChild(img); } };
  img.src = media(file);
};
function bindRadioSearch() {
  const input = $('#rd-q');
  if (!input) return;
  $('#rd-clear')?.addEventListener('click', (e) => {
    e.preventDefault();
    input.value = '';
    input.focus();
    if (!rd.q) return;
    rd.q = '';
    document.querySelectorAll('.rd-tags button').forEach((b) => b.classList.toggle('active', b.dataset.radioTag === rd.tag));
    loadRadios();
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && input.value) { e.stopPropagation(); $('#rd-clear').click(); } });
  let timer = 0;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { rd.q = input.value.trim(); document.querySelectorAll('.rd-tags button').forEach((b) => b.classList.toggle('active', !rd.q && b.dataset.radioTag === rd.tag)); loadRadios(); }, 350);
  });
}

/* ---- Last.fm: the titles heard on a station are scrobbled when the station names them ----
   Last.fm rules for a track of unknown length: an artist and a title, and at least 30 s really
   heard (pauses do not count). It is sent when the next title arrives, or when the station is left. */
const radioLfOn = () => lfStatus.connected && lfStatus.enabled && store.get('radioScrobble', true);
function radioScrobble(t, live) {
  if (!live || live.sent || !live.artist || (live.heard || 0) < 30 || !radioLfOn()) return;
  live.sent = true;
  api.lastfm.scrobble({ title: live.title, artist: live.artist }, Math.floor(live.at / 1000)).then((res) => { if (res.ok) lfStatus = res.data; paintScrobble(); });
}
let radioOnAir = null; // the station playing, to send its last title when another track starts
/* ---- the global search: matching favourites first, then the directory ---- */
async function fillSearchRadios(q) {
  const box = () => (query === q ? $('#search-radios') : null);
  await new Promise((res) => setTimeout(res, 300)); // typing: only the last query goes online
  if (!box()) return;
  if (rd.favs == null) rd.favs = (await api.radio.favs()) || [];
  const words = norm(q).split(/\s+/).filter(Boolean);
  const favs = rd.favs.filter((s) => words.every((w) => norm(s.name).includes(w)));
  let found = [];
  try { found = await radioList('q:' + q.trim(), { name: q.trim(), limit: 20 }); } catch {}
  const el = box();
  if (!el) return;
  const list = [...favs, ...found.filter((s) => !favs.some((x) => x.uuid === s.uuid))].slice(0, 10);
  if (!list.length) {
    if (el.dataset.none) $('#search-page').innerHTML = emptyState(L('Aucun résultat'), L('Rien ne correspond à « {q} » parmi les artistes, albums, playlists, genres, titres et radios.', { q: esc(q) }));
    else el.remove();
    return;
  }
  el.outerHTML = `<div class="section" id="search-radios" style="padding:0 0 30px"><h2>${L('Radios')}</h2><div class="grid">${list.map(radioCard).join('')}</div></div>`;
  queueRadioLogos($('#search-radios'));
}
/* ---- playing a station ---- */
function radioTrack(st) {
  const id = 'radio:' + st.uuid;
  let t = byId.get(id);
  if (!t) {
    t = { id, path: 'radio/' + st.uuid, _radio: true, station: st, title: st.name, artist: L('En direct'), albumArtist: st.name, album: st.name,
      duration: 0, genre: st.tags.slice(0, 2), codec: st.codec || 'MP3', lossless: false, bitrate: st.bitrate || null, cover: rd.logos.get(st.uuid) || null };
    t._album = { id: 'radio', title: st.name, artist: st.name, tracks: [t], genres: [], cover: t.cover };
    byId.set(id, t);
  }
  return t;
}
function playRadio(uuid) {
  const st = stationOf(uuid);
  if (!st) return;
  const t = radioTrack(st);
  t.title = st.name; t.artist = L('En direct');
  t.live = null; t.recent = [];
  rd.retries = 0;
  playList([t.id], 0, { queue: false });
  api.radio.click(uuid);
  if (!rd.logos.has(uuid)) { rd.logoQueue.unshift(uuid); pumpRadioLogos(); }
  if (route.view === 'radios') document.querySelectorAll('.rd-card').forEach((c) => { c.querySelector('.rd-live')?.remove(); if (c.dataset.radio === uuid) c.querySelector('.rd-tile').insertAdjacentHTML('beforeend', `<span class="rd-live"><i></i>${L('En direct')}</span>`); });
}
// the "now playing" title sent by the station: "Artist - Title" most of the time
api.radio?.onTitle(({ uuid, title }) => {
  const t = byId.get('radio:' + uuid);
  if (!t || !title) return;
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(title);
  if (t.live) { radioScrobble(t, t.live); (t.recent ||= []).unshift(t.live); }
  t.recent = (t.recent || []).slice(0, 20);
  t.live = { title: m ? m[2] : title, artist: m ? m[1] : '', at: Date.now() };
  t.title = t.live.title;
  t.artist = t.live.artist || t.station.name;
  if (current() === t) {
    updateNowPlaying();
    renderQueue();
    if (t.live.artist && radioLfOn()) api.lastfm.nowPlaying({ title: t.live.title, artist: t.live.artist });
  }
});
// a live stream that drops (network, station restart): reconnect a few times instead of moving on
function retryRadio() {
  const t = current();
  if (!t?._radio || (rd.retries = (rd.retries || 0) + 1) > 4) return false;
  setTimeout(() => { if (current() === t) { audio.src = media(t.path); audio.play().catch(() => {}); } }, 1500 * rd.retries);
  return true;
}
const LIVE_HTML = () => `<span class="p-live"><i></i>${L('En direct')}</span>`;

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-radio-fav],[data-radio-play],[data-radio-tag],.rd-card');
  if (!el) return;
  e.preventDefault();
  e.stopPropagation();
  const d = el.dataset;
  if (d.radioFav) {
    const on = !isFav(d.radioFav);
    rd.favs = await api.radio.setFav(d.radioFav, on);
    toast(L(on ? 'Ajoutée aux favoris' : 'Retirée des favoris'));
    if (!rd.tag && !rd.q) loadRadios(); else { el.classList.toggle('on', on); el.title = L(on ? 'Retirer des favoris' : 'Ajouter aux favoris'); }
    return;
  }
  if (d.radioTag != null) { rd.tag = d.radioTag; rd.q = ''; const i = $('#rd-q'); if (i) i.value = ''; document.querySelectorAll('.rd-tags button').forEach((b) => b.classList.toggle('active', b.dataset.radioTag === rd.tag)); $('#view').scrollTop = 0; return loadRadios(); }
  playRadio(d.radioPlay || d.radio);
}, true);

/* ================= player ================= */
// Two audio elements: the one playing ("audio") and a standby one that preloads the next track.
// When a track ends, the standby element, already buffered, starts at once and the two swap
// roles: an album plays on without the reload gap between tracks (near-gapless).
const players = [new Audio(), new Audio()];
for (const el of players) { el.preload = 'auto'; el.crossOrigin = 'anonymous'; } // crossOrigin: the analyser reads kmp:// audio
let audio = players[0];
const standby = () => (audio === players[0] ? players[1] : players[0]);
// events of the standby element (its preloading) are ignored: only the playing element counts
const onAudio = (type, fn) => players.forEach((el) => el.addEventListener(type, (e) => { if (el === audio) fn(e); }));

const P = { queue: [], order: [], pos: -1, shuffle: store.get('shuffle', false), repeat: store.get('repeat', 'off') };
const sc = { played: 0, last: 0, done: false, start: 0 };
const current = () => (P.pos >= 0 ? byId.get(P.queue[P.order[P.pos]]) : null);
// recently played tracks (most recent first), shown in the queue panel
let history = store.get('history', []).filter((x) => typeof x === 'string');
function pushHistory(id) {
  if (history[0] === id) return;
  history = [id, ...history.filter((x) => x !== id)].slice(0, 100);
  store.set('history', history);
}

function buildOrder(startIdx) {
  P.order = P.queue.map((_, i) => i);
  if (P.shuffle) {
    for (let i = P.order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [P.order[i], P.order[j]] = [P.order[j], P.order[i]]; }
    if (startIdx != null) { P.order.splice(P.order.indexOf(startIdx), 1); P.order.unshift(startIdx); }
    P.pos = 0;
  } else P.pos = startIdx ?? 0;
}
// in order mode the queue itself follows the play order (so turning shuffle off keeps edits)
function normalizeQueue() {
  if (P.shuffle) return;
  P.queue = P.order.map((i) => P.queue[i]);
  P.order = P.queue.map((_, i) => i);
}
function playList(ids, startIdx = 0, { shuffle, queue = true } = {}) {
  if (!ids.length) return;
  if (shuffle != null && shuffle !== P.shuffle) setShuffle(shuffle, false);
  P.queue = [...ids];
  buildOrder(shuffle ? null : startIdx);
  if (shuffle) P.pos = 0;
  load();
  if (queue) setQueueOpen(true);
}
// queue state + position in the track, restored at the next launch (paused, same place)
function saveSession() {
  if (!P.queue.length) return;
  store.set('session', { queue: P.queue, order: P.order, pos: P.pos, time: Math.floor(audio.currentTime || 0) });
}
// play order position of the track that comes next on its own (null: none), as next(true) decides
function nextPos() {
  if (P.repeat === 'one') return null;
  if (P.pos + 1 < P.order.length) return P.pos + 1;
  if (P.repeat !== 'off' && !P.shuffle) return 0;
  return null;
}
/* ---- files rewritten while they are open (tags corrected during playback) ----
   The audio engine keeps the file as it was when it opened it. A new cover or longer tags move the
   sound inside the file: the decoder then breaks in the middle of the track, or the end is cut.
   - the address of a track carries its version (date + size): a rewritten file is a new address;
   - when the library changes, the track playing is reopened at the same position (in the standby
     element, then swapped) and the preloaded one is loaded again;
   - an error or an end that comes too early resumes the same track where it stopped (twice at
     most at the same place) before giving up and moving on. */
const fileVersion = (t) => (t.mtime ? `${Math.round(t.mtime)}-${t.size || 0}` : '');
function openTrack(el, t, nonce = '') {
  const v = fileVersion(t);
  el.dataset.id = t.id;
  el.dataset.ver = v;
  el.src = media(t.path) + (v ? `?v=${v}${nonce}` : '');
}
let reopening = 0;
function reopenTrack(t, at, nonce = '', failed = null) {
  const token = ++reopening, sb = standby(), old = audio;
  const resume = !old.paused || !!failed; // an element stopped by an error or its end was playing
  const live = () => token === reopening && audio === old && current()?.id === t.id && sb.dataset.id === t.id;
  const done = () => { clearTimeout(timer); sb.removeEventListener('loadedmetadata', ready); sb.removeEventListener('seeked', swap); sb.removeEventListener('error', fail); };
  const fail = () => { done(); if (!live()) return; delete sb.dataset.id; if (failed) failed(); };
  const ready = () => { if (!live()) return done(); sb.currentTime = Math.min(failed ? at : old.currentTime, Math.max(0, (sb.duration || at + 1) - 0.05)); };
  const swap = () => {
    done();
    if (!live()) return;
    audio = sb;
    old.pause();
    delete old.dataset.id;
    sc.last = audio.currentTime;
    if (resume) audio.play().catch(() => {});
    preloadNext();
  };
  const timer = setTimeout(fail, 8000);
  sb.addEventListener('loadedmetadata', ready);
  sb.addEventListener('seeked', swap);
  sb.addEventListener('error', fail);
  sb.pause();
  openTrack(sb, t, nonce);
  sb.load();
}
// the library was read again: anything open that was rewritten meanwhile is opened again
function refreshOpenFiles() {
  const t = current(), sb = standby();
  if (t && audio.dataset.id === t.id && audio.dataset.ver !== fileVersion(t)) {
    audio.dataset.ver = fileVersion(t);
    if (!audio.error) reopenTrack(t, audio.currentTime);
    return;
  }
  const n = sb.dataset.id && byId.get(sb.dataset.id);
  if (sb.dataset.id && sb.dataset.id !== t?.id && (!n || sb.dataset.ver !== fileVersion(n))) { delete sb.dataset.id; preloadNext(); }
}
const rescue = { id: null, at: -1, tries: 0, n: 0 };
// Position really heard. When the data stops too early the engine reports a normal end and jumps to
// the full duration: a jump that neither a seek nor the time elapsed explains is not followed.
const heard = { el: null, pos: 0, wall: 0 };
function followPosition(jumped = false) {
  const now = performance.now(), c = audio.currentTime;
  const most = ((now - heard.wall) / 1000) * (audio.playbackRate || 1) + 2;
  if (jumped || heard.el !== audio || c - heard.pos <= most) Object.assign(heard, { el: audio, pos: c, wall: now });
}
function resumeTrack(why) {
  const t = current(), at = heard.el === audio ? heard.pos : audio.currentTime || 0;
  if (!t || t._radio || t._cd) return false;
  if (rescue.id !== t.id || at > rescue.at + 2) Object.assign(rescue, { id: t.id, tries: 0 });
  rescue.at = at;
  if (++rescue.tries > 2) return false;
  console.warn('playback resumed', why, at.toFixed(1), '/', Math.round(t.duration || 0), t.path);
  reopenTrack(t, at, `&r=${++rescue.n}`, () => skipBroken(t));
  return true;
}
function skipBroken(t) {
  if (current() !== t && current()?.id !== t.id) return;
  console.warn('playback failed', audio.error?.message || '', t.path);
  toast(L('Lecture impossible : {title} ({codec})', { title: t.title, codec: codecName(t) }));
  setTimeout(() => { if (current()?.id === t.id) next(true); }, 600);
}
function preloadNext() {
  const sb = standby();
  const np = nextPos();
  const t = np == null ? null : byId.get(P.queue[P.order[np]]);
  if (!t) { if (sb.dataset.id) { delete sb.dataset.id; sb.removeAttribute('src'); sb.load(); } return; }
  if (sb.dataset.id === t.id && sb.dataset.ver === fileVersion(t)) return;
  openTrack(sb, t);
  sb.load();
}
// starts the track at P.pos. opts.at: start position (s); opts.restore: launch (no Last.fm, no history)
function load(autoplay = true, { at = 0, restore = false } = {}) {
  const t = current();
  if (radioOnAir && radioOnAir !== t) { radioScrobble(radioOnAir, radioOnAir.live); radioOnAir = null; }
  if (t?._radio) radioOnAir = t;
  if (!t) return;
  const sb = standby();
  reopening++; // a reopening still under way was for the previous track
  if (!at && sb.dataset.id === t.id && sb.dataset.ver === fileVersion(t) && sb.readyState >= 2 && !sb.error) {
    // already buffered by the standby element: swap (no reload gap)
    const old = audio;
    audio = sb;
    old.pause();
    audio.currentTime = 0;
  } else {
    openTrack(audio, t);
    if (at) audio.addEventListener('loadedmetadata', () => { audio.currentTime = Math.min(at, (audio.duration || at + 1) - 1); }, { once: true });
  }
  if (autoplay) audio.play().catch(() => {});
  else document.body.classList.add('paused');
  Object.assign(sc, { played: 0, last: at, done: false, start: Math.floor(Date.now() / 1000) });
  updateNowPlaying();
  renderQueue();
  if (!restore && !t._radio) { api.lastfm.nowPlaying(lfTrack(t)); pushHistory(t.id); }
  saveSession();
  preloadNext();
}
function next(auto = false) {
  if (!P.queue.length) return;
  if (current()?._radio && P.queue.length === 1) return;
  if (auto && P.repeat === 'one') { audio.currentTime = 0; audio.play(); Object.assign(sc, { played: 0, last: 0, done: false, start: Math.floor(Date.now() / 1000) }); return; }
  if (P.pos + 1 < P.order.length) P.pos++;
  else if (P.repeat !== 'off') { if (P.shuffle) buildOrder(null); P.pos = 0; }
  else { audio.pause(); audio.currentTime = 0; return; }
  load();
}
function prev() {
  if (current()?._radio) return;
  if (audio.currentTime > 3 || P.pos <= 0) { audio.currentTime = 0; return; }
  P.pos--;
  load();
}
function toggle() {
  if (!current()) { if (viewTracks.length) playList(viewTracks); return; }
  audio.paused ? audio.play() : audio.pause();
}
function setShuffle(v, keep = true) {
  P.shuffle = v;
  store.set('shuffle', v);
  $('#shuffle').classList.toggle('on', v);
  if (keep && P.queue.length) {
    const cur = P.order[P.pos];
    buildOrder(cur);
    if (!v) P.pos = cur;
    renderQueue();
    saveSession();
    preloadNext();
  }
}

/* ---- queue editing ---- */
// adds tracks right after the current one ("play next") or at the end of the queue
function enqueue(ids, playNext) {
  ids = ids.filter((id) => byId.has(id));
  if (!ids.length) return;
  if (!current()) { playList(ids); return; }
  const base = P.queue.length;
  P.queue.push(...ids);
  P.order.splice(playNext ? P.pos + 1 : P.order.length, 0, ...ids.map((_, k) => base + k));
  normalizeQueue();
  saveSession();
  renderQueue();
  preloadNext();
  toast(L(playNext ? '{count} à la suite' : '{count} ajoutés à la file', { count: plural(ids.length, 'titre', 'titres') }));
}
// moves the entry at play position "from" to position "to"
function moveInQueue(from, to) {
  if (from === to || from < 0 || to < 0 || from >= P.order.length || to >= P.order.length) return;
  const [x] = P.order.splice(from, 1);
  P.order.splice(to, 0, x);
  if (from === P.pos) P.pos = to;
  else if (from < P.pos && to >= P.pos) P.pos--;
  else if (from > P.pos && to <= P.pos) P.pos++;
  normalizeQueue();
  saveSession();
  renderQueue();
  preloadNext();
}
function removeFromQueue(p) {
  if (p === P.pos || p < 0 || p >= P.order.length) return; // the playing track stays
  P.order.splice(p, 1);
  if (p < P.pos) P.pos--;
  normalizeQueue();
  saveSession();
  renderQueue();
  preloadNext();
}
// a track from the history: inserted right after the current one, then played
function playFromHistory(id) {
  if (!byId.has(id)) return;
  if (!current()) { playList([id]); return; }
  const base = P.queue.length;
  P.queue.push(id);
  P.order.splice(P.pos + 1, 0, base);
  normalizeQueue();
  P.pos++;
  load();
}

function cycleRepeat() {
  P.repeat = { off: 'all', all: 'one', one: 'off' }[P.repeat];
  store.set('repeat', P.repeat);
  paintRepeat();
  preloadNext();
  toast(L({ off: 'Répétition désactivée', all: 'Répéter la file', one: 'Répéter ce titre' }[P.repeat]));
}
function paintRepeat() {
  $('#repeat').classList.toggle('on', P.repeat !== 'off');
  $('#repeat').classList.toggle('one', P.repeat === 'one');
}
const lfTrack = (t) => ({ title: t.title, artist: t.artist, album: t.album, albumArtist: t.albumArtist, duration: t.duration, track: t.track });

onAudio('play', () => { document.body.classList.add('is-playing'); document.body.classList.remove('paused'); navigator.mediaSession.playbackState = 'playing'; setTip($('#play'), L('Pause (Espace)')); miniSync(); });
onAudio('pause', () => { document.body.classList.remove('is-playing'); document.body.classList.add('paused'); navigator.mediaSession.playbackState = 'paused'; setTip($('#play'), L('Lecture (Espace)')); saveSession(); miniSync(); });
onAudio('play', () => followPosition(true));
onAudio('seeked', () => followPosition(true));
onAudio('timeupdate', () => followPosition());
onAudio('ended', () => {
  if (retryRadio()) return;
  const full = isFinite(audio.duration) ? audio.duration : 0;
  if (heard.el === audio && heard.pos < full - 5 && resumeTrack('early end')) return; // cut before its end
  next(true);
});
onAudio('error', () => {
  const t = current();
  if (!t || !audio.src) return;
  if (t._radio) { if (!retryRadio()) toast(L('La radio ne répond pas : {name}', { name: t.station.name })); return; }
  if (!resumeTrack(audio.error?.message || 'error')) skipBroken(t);
});
let lastSave = 0;
onAudio('timeupdate', () => {
  const t = current();
  if (!t) return;
  if (t._radio) { // live: no position; the time heard counts for the scrobble of the current title
    rd.retries = 0;
    if (!$('#t-cur .p-live')) $('#t-cur').innerHTML = LIVE_HTML();
    if (t.live) { const d = audio.currentTime - (t.live.pos ?? audio.currentTime); if (d > 0 && d < 2) t.live.heard = (t.live.heard || 0) + d; t.live.pos = audio.currentTime; }
    return;
  }
  const d = audio.currentTime - sc.last;
  if (d > 0 && d < 2) sc.played += d;
  sc.last = audio.currentTime;
  if (!dragging) paintProgress(audio.currentTime / (audio.duration || t.duration || 1));
  $('#t-cur').textContent = fmtTime(audio.currentTime);
  paintDur();
  if (Math.abs(audio.currentTime - lastSave) > 5) { lastSave = audio.currentTime; saveSession(); miniSync(); }
  const dur = audio.duration || t.duration;
  if (!sc.done && dur > 30 && sc.played >= Math.min(dur / 2, 240)) {
    sc.done = true;
    // the listening log (statistics of the artist pages), same rule as a scrobble
    const play = { id: t.id, t: t.title, ar: t.artist, aa: t.albumArtist || t.artist, al: t.album, d: Math.round(dur) };
    api.plays?.add(play);
    countPlay(play);
    if (lfStatus.connected && lfStatus.enabled) {
      api.lastfm.scrobble(lfTrack(t), sc.start).then((r) => { if (r.ok) lfStatus = r.data; paintScrobble(); });
    }
  }
});
onAudio('loadedmetadata', () => {
  paintDur();
  const t = current();
  if (t && !t.duration && isFinite(audio.duration)) t.duration = audio.duration; // tracks whose duration could not be read at scan time
});
window.addEventListener('beforeunload', saveSession);

// Time on the right of the progress bar: total duration, or (click to switch, remembered) time remaining
let showRemaining = store.get('timeRemaining', false);
function paintDur(at = audio.currentTime) {
  const t = current();
  if (t?._radio) { $('#t-dur').textContent = ''; return; }
  const dur = (isFinite(audio.duration) && audio.duration) || t?.duration || 0;
  $('#t-dur').textContent = showRemaining ? `-${fmtTime(Math.max(0, dur - (at || 0)))}` : fmtTime(dur);
}
$('#t-dur').addEventListener('click', () => {
  showRemaining = !showRemaining;
  store.set('timeRemaining', showRemaining);
  setTip($('#t-dur'), L(showRemaining ? 'Afficher la durée totale' : 'Afficher le temps restant'));
  paintDur();
});
setTip($('#t-dur'), L(showRemaining ? 'Afficher la durée totale' : 'Afficher le temps restant'));
function paintProgress(r) {
  r = Math.min(1, Math.max(0, r || 0));
  $('#seek-fill').style.width = r * 100 + '%';
  $('#seek-knob').style.left = r * 100 + '%';
}

// ---- audio analyser: drives the --beat CSS variable (logo glow, now-playing sigle) ----
const viz = { ctx: null, analyser: null, data: null, raf: 0, lastBeat: 0, logo: null, sigle: null };
function ensureAudioGraph() {
  if (viz.ctx) { if (viz.ctx.state === 'suspended') viz.ctx.resume(); return; }
  try {
    viz.ctx = new AudioContext();
    viz.analyser = viz.ctx.createAnalyser();
    viz.analyser.fftSize = 512;
    viz.analyser.smoothingTimeConstant = 0.78;
    // players -> equalizer -> analyser -> speakers (the visualizers show what is heard)
    eqNodes = createEqNodes(viz.ctx);
    eqNodes.apply(eqs);
    for (const el of players) viz.ctx.createMediaElementSource(el).connect(eqNodes.input);
    eqNodes.output.connect(viz.analyser);
    viz.analyser.connect(viz.ctx.destination);
    viz.analyser.minDecibels = -100; viz.analyser.maxDecibels = -30; // the starting window (see autoRange)
    viz.data = new Uint8Array(viz.analyser.frequencyBinCount);
  } catch (e) { console.warn('audio analyser disabled', e); }
}
/* The analyser turns decibels into 0..255 over a fixed window (-100 to -30 dB by default). Loudly
   mastered records sit above it: everything reads 255, and the visualizers (and the logo) have
   nothing left to follow. Automatic range: the top of the window follows the loudest recent peak
   (instantly up, slowly down), never below the default -30 dB, so normal records look as before
   and loud ones keep their contrasts. */
const RANGE_DB = 70;
function autoRange(now = performance.now()) {
  const an = viz.analyser, d = viz.data;
  const dt = Math.min(0.1, (now - (viz.rangeAt || now)) / 1000);
  viz.rangeAt = now;
  let top = 0, clipped = 0;
  for (let i = 1; i < 200; i++) { if (d[i] > top) top = d[i]; if (d[i] >= 254) clipped++; }
  const max = an.maxDecibels, min = an.minDecibels;
  const peak = min + (top / 255) * (max - min) + (clipped > 2 ? 4 : 0); // saturated: the real peak is higher
  viz.peakDb = Math.max(peak, (viz.peakDb ?? max) - dt * 1.5);
  const target = Math.min(-5, Math.max(-30, viz.peakDb + 2));
  const next = target > max ? max + Math.min(target - max, dt * 40) : max - Math.min(max - target, dt * 3);
  if (Math.abs(next - max) < 0.05) return;
  try {
    if (next > max) { an.maxDecibels = next; an.minDecibels = next - RANGE_DB; }
    else { an.minDecibels = next - RANGE_DB; an.maxDecibels = next; }
  } catch {}
}
function vizLoop() {
  if (!viz.analyser) return;
  let idle = false;
  if (audio.paused) {
    // fade back to rest after a pause, then stop the loop
    for (let i = 0; i < viz.data.length; i++) viz.data[i] = Math.max(0, viz.data[i] - 6);
    idle = !viz.data.some((v) => v > 0);
  } else { viz.analyser.getByteFrequencyData(viz.data); autoRange(); }
  let bass = 0;
  for (let i = 1; i < 8; i++) bass += viz.data[i];
  const beat = Math.max(0, (bass / (7 * 255) - 0.35) / 0.65);
  // Performance: --beat is set ONLY on the two elements that use it (setting it on the
  // document root restyled every node of the page 60 times a second), and only when it
  // actually changes. The now-playing sigle is skipped while that view is closed.
  if (Math.abs(beat - viz.lastBeat) > 0.015 || (beat === 0 && viz.lastBeat !== 0)) {
    viz.lastBeat = beat;
    const v = beat.toFixed(3);
    viz.logo ||= $('.brand'); // the logo and, once unlocked, the record
    viz.logo?.style.setProperty('--beat', v);
    viz.play ||= $('#play');
    viz.play?.style.setProperty('--beat', v); // its glow follows the music too
    if (npOpen()) { viz.sigle ||= $('.np-sigle'); viz.sigle?.style.setProperty('--beat', v); }
  }
  if (!idle) viz.raf = requestAnimationFrame(vizLoop);
}
onAudio('play', () => { ensureAudioGraph(); cancelAnimationFrame(viz.raf); vizLoop(); visualizer?.wake(); });

function updateNowPlaying() {
  const t = current();
  if (!t) return;
  $('#p-title').innerHTML = `<a data-album="${t._album.id}">${esc(t.title)}</a>`;
  $('#p-sub').innerHTML = `<a data-artist="${esc(t.albumArtist)}">${esc(t.artist)}</a> — <a data-album="${t._album.id}">${esc(t.album)}</a>`;
  $('#p-cover').style.backgroundImage = t.cover ? `url('${thumb(t.cover)}')` : '';
  $('#p-quality').innerHTML = fmtBadge(t);
  document.body.classList.toggle('live', !!t._radio);
  if (t._radio) { $('#t-cur').innerHTML = LIVE_HTML(); paintProgress(1); }
  paintDur();
  const amb = $('#ambient');
  amb.classList.toggle('on', !!t.cover);
  if (t.cover) $('.ambient-img', amb).style.backgroundImage = `url('${thumb(t.cover)}')`;
  document.title = `${t.title} — ${t.artist}`;
  if ('mediaSession' in navigator) setMediaSession(t);
  autoAccent(t);
  if (egg.vinyl) paintVinylLabel();
  markPlaying();
  if ($('#np').classList.contains('open')) renderNP();
  miniSync();
}

// Windows media overlay only accepts http/data/blob artwork, so the cover is turned into a blob URL.
let artworkUrl = null;
async function setMediaSession(t) {
  const meta = { title: t.title, artist: t.artist, album: t.album, artwork: [] };
  navigator.mediaSession.metadata = new MediaMetadata(meta);
  if (!t.cover) return;
  try {
    const blob = await (await fetch(thumb(t.cover))).blob();
    if (current() !== t) return;
    if (artworkUrl) URL.revokeObjectURL(artworkUrl);
    artworkUrl = URL.createObjectURL(blob);
    navigator.mediaSession.metadata = new MediaMetadata({ ...meta, artwork: [{ src: artworkUrl, sizes: '480x480', type: blob.type }] });
  } catch {}
}

function markPlaying() {
  const t = current();
  view.querySelectorAll('.playing').forEach((el) => el.classList.remove('playing'));
  view.querySelectorAll('.row .n .num .eq').forEach((el) => { el.parentElement.textContent = el.parentElement.dataset.n; });
  if (!t) return;
  view.querySelectorAll(`[data-track="${t.id}"]`).forEach((el) => {
    el.classList.add('playing');
    const num = el.querySelector('.n .num');
    if (num) { num.dataset.n = num.textContent; num.innerHTML = eq; }
  });
}

/* ---- scroll fades: show the top/bottom fade only where there is more content ---- */
const FADE = '48px';
function bindScrollFade(el) {
  const update = () => {
    const max = el.scrollHeight - el.clientHeight;
    el.style.setProperty('--fade-top', el.scrollTop > 1 ? FADE : '0px');
    el.style.setProperty('--fade-bottom', el.scrollTop < max - 1 ? FADE : '0px');
  };
  el.addEventListener('scroll', update, { passive: true });
  new ResizeObserver(update).observe(el);
  el.refreshFade = () => requestAnimationFrame(update); // call after the content changes
  update();
}

/* ---- queue panel (right side) ---- */
function setQueueOpen(open) {
  document.body.classList.toggle('queue-open', open);
  $('#queue-btn').classList.toggle('on', open);
  store.set('queueOpen', open);
}

/* ---- queue panel width: drag its left edge (saved), double-click resets ---- */
const QUEUE_DEFAULT = 344, QUEUE_MIN = 280, QUEUE_MAX = 640;
const MAIN_MIN = 480; // the main view always keeps at least this much room
function clampQueueWidth(w) {
  const max = Math.min(QUEUE_MAX, window.innerWidth - 232 - MAIN_MIN);
  return Math.round(Math.max(QUEUE_MIN, Math.min(max, w)));
}
function setQueueWidth(w, save = false) {
  w = clampQueueWidth(w);
  document.documentElement.style.setProperty('--queue', `${w}px`);
  if (save) store.set('queueW', w);
  return w;
}
function initQueueResize() {
  setQueueWidth(store.get('queueW', QUEUE_DEFAULT));
  const handle = $('#q-resize');
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try { handle.setPointerCapture(e.pointerId); } catch {}
    document.body.classList.add('resizing');
    const startX = e.clientX, startW = $('#queue').getBoundingClientRect().width;
    let w = startW, raf = 0;
    const move = (ev) => {
      w = startW + (startX - ev.clientX); // dragging left widens the panel
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; w = setQueueWidth(w); });
    };
    const up = () => {
      cancelAnimationFrame(raf);
      setQueueWidth(w, true);
      document.body.classList.remove('resizing');
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  });
  handle.addEventListener('dblclick', () => setQueueWidth(QUEUE_DEFAULT, true));
  // keep the main view usable when the window gets smaller
  window.addEventListener('resize', () => setQueueWidth(store.get('queueW', QUEUE_DEFAULT)));
}
let qTab = 'queue'; // queue panel: "queue" (what comes next) or "history"
function renderQueue() {
  const head = $('#q-head'), list = $('#q-list');
  const t = current();
  if (!t || !P.queue.length) { head.innerHTML = ''; list.innerHTML = ''; return; }
  if (t._radio) return renderRadioQueue(t, head, list);
  const tracks = P.queue.map((id) => byId.get(id));
  const album = tracks.every((x) => x._album === tracks[0]._album) ? tracks[0]._album : null;
  const curIdx = P.order[P.pos];
  const total = tracks.reduce((s, x) => s + (x.duration || 0), 0);
  const ref = album || t._album;
  const pad = (n) => String(n).padStart(2, '0');
  // Header: a big track counter ("02 / 12") instead of a text label
  head.innerHTML = `
    <div class="q-top">
      <div class="q-count"><b>${pad(P.pos + 1)}</b><span>/${pad(P.order.length)}</span></div>
      <div class="sorter q-tabs"><button data-qtab="queue" class="${qTab === 'queue' ? 'active' : ''}">${L('À venir')}</button><button data-qtab="history" class="${qTab === 'history' ? 'active' : ''}">${L('Historique')}</button></div>
    </div>
    <div class="q-album">
      ${ref.cover ? `<img src="${thumb(ref.cover)}" alt="" data-album="${ref.id}">` : '<span class="mini"></span>'}
      <div class="t">
        <h3 data-album="${ref.id}">${esc(album ? album.title : t.album)}</h3>
        <div class="a"><a data-artist="${esc(ref.artist)}">${esc(ref.artist)}</a></div>
        <div class="m">${[album?.year, plural(tracks.length, 'titre', 'titres'), fmtLong(total)].filter(Boolean).join(' / ')}</div>
      </div>
      ${album && album.id !== 'cd' ? `<button class="icon-btn q-fix" data-act="fix-album" data-fix-album="${album.id}" title="${L('Corriger les tags et la pochette')}">${ICON.wand}</button>` : ''}
    </div>`;

  let html;
  if (qTab === 'history') {
    const items = history.map((id) => byId.get(id)).filter(Boolean);
    html = items.length ? items.map((x) => `<div class="q-row q-hist" data-hist="${x.id}">
      <div class="q-n"><span class="num">${x.cover ? `<img src="${thumb(x.cover)}" alt="" loading="lazy">` : '<span class="mini"></span>'}</span><span class="pl">${ICON.play}</span></div>
      <div class="q-t"><div>${esc(x.title)}</div><div>${esc(x.artist)}</div></div>
      <div class="q-end"><span class="q-d">${fmtTime(x.duration)}</span></div></div>`).join('')
      : `<p class="q-empty">${L('Rien d\'écouté pour l\'instant.')}</p>`;
    list.innerHTML = html;
    list.refreshFade?.();
    return;
  }
  // rows in PLAY order (with shuffle too): what is listed is what comes next.
  // Long queues (e.g. the whole library shuffled) only show what comes around the current track.
  const from = P.order.length > 400 ? Math.max(0, P.pos - 10) : 0;
  const to = P.order.length > 400 ? Math.min(P.order.length, P.pos + 300) : P.order.length;
  const discs = album && album.discs > 1 && !P.shuffle;
  html = '';
  let disc = null;
  for (let p = from; p < to; p++) {
    const i = P.order[p];
    const x = tracks[i];
    if (discs && x.disc !== disc) { disc = x.disc; html += `<div class="q-disc">${L('Disque {n}', { n: disc || 1 })}</div>`; }
    const cls = p === P.pos ? 'now' : p < P.pos ? 'past' : '';
    const num = p === P.pos ? eq : album && !P.shuffle ? x.track || '–' : p + 1;
    const sub = !album || x.artist !== album.artist ? `<div>${esc(x.artist)}</div>` : '';
    html += `<div class="q-row ${cls}" data-qidx="${i}" data-p="${p}">
      <div class="q-n"><span class="num">${num}</span><span class="pl">${ICON.play}</span></div>
      <div class="q-t"><div>${esc(x.title)}</div>${sub}</div>
      <div class="q-end"><span class="q-d">${fmtTime(x.duration)}</span>${p === P.pos ? '' : `<button class="q-x" data-q-remove="${p}" title="${L('Retirer de la file')}">${ICON.x}</button>`}</div></div>`;
  }
  list.innerHTML = html;
  list.querySelector('.q-row.now')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  list.refreshFade?.();
}

// queue panel of a station: its card, what is on air now, then the titles it played before
function renderRadioQueue(t, head, list) {
  const st = t.station;
  const clock = new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit' });
  head.innerHTML = `
    <div class="q-top">
      <div class="q-count q-live"><span class="p-live"><i></i>${L('En direct')}</span></div>
      <div class="sorter q-tabs"><button class="active">${L('À l’antenne')}</button></div>
    </div>
    <div class="q-album">
      ${t.cover ? `<img src="${thumb(t.cover)}" alt="" data-album="radio">` : '<span class="mini"></span>'}
      <div class="t">
        <h3 data-album="radio">${esc(st.name)}</h3>
        <div class="a">${esc(radioTags(st))}</div>
        <div class="m">${[radioQuality(st), st.country ? countryName(st.country) || st.country : null].filter(Boolean).join(' / ')}</div>
      </div>
    </div>`;
  const row = (x, now) => `<div class="q-row ${now ? 'now' : 'past'} q-radio">
      <div class="q-n"><span class="num">${now ? eq : ''}</span></div>
      <div class="q-t"><div>${esc(x.title)}</div>${x.artist ? `<div>${esc(x.artist)}</div>` : ''}</div>
      <div class="q-end"><span class="q-d">${now ? L('En direct') : clock.format(x.at)}</span></div></div>`;
  const now = t.live || { title: st.name, artist: L('Titre en cours inconnu') };
  list.innerHTML = row(now, true)
    + (t.recent?.length ? `<div class="q-disc">${L('Diffusés avant')}</div>` + t.recent.map((x) => row(x, false)).join('') : '');
  list.refreshFade?.();
}

/* ---- mini player + taskbar buttons ----
   A small always-on-top window (mini.html) shows the cover, title and transport buttons; the
   main process relays its commands here and this window's state there. The same state drives
   the previous / play / next buttons of the Windows taskbar preview. */
let miniOpen = false;
function miniSync() {
  if (!api.mini) return;
  const t = current();
  api.mini.state(t ? {
    title: t.title, artist: t.artist, album: t.album, cover: t.cover ? thumb(t.cover) : null,
    playing: !audio.paused, time: audio.currentTime || 0, duration: (isFinite(audio.duration) && audio.duration) || t.duration || 0,
    accent: getComputedStyle(document.documentElement).getPropertyValue('--lime').trim(),
    tips: { prev: L('Précédent'), play: L('Lecture (Espace)'), pause: L('Pause (Espace)'), next: L('Suivant'), restore: L('Agrandir le lecteur'), close: L('Fermer') },
  } : null);
}
// taskbar icons: drawn from the app's own pictograms (white), as PNG data for the main process
async function thumbIcons() {
  const draw = (name, solid) => new Promise((resolve) => {
    const svg = icon(name, solid ? 'solid' : '').replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" ')
      .replace('class="', 'style="fill:' + (solid ? '#fff' : 'none') + ';stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round" class="');
    const img = new Image();
    img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 32; c.getContext('2d').drawImage(img, 0, 0, 32, 32); resolve(c.toDataURL('image/png')); };
    img.onerror = () => resolve(null);
    img.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
  });
  return { prev: await draw('prev'), play: await draw('play', true), pause: await draw('pause', true), next: await draw('next') };
}
function initMini() {
  if (!api.mini) { $('#mini-btn').hidden = true; return; }
  api.mini.onCmd((c, arg) => {
    if (c === 'toggle') toggle();
    else if (c === 'prev') prev();
    else if (c === 'next') next();
    else if (c === 'seek' && audio.duration) audio.currentTime = arg * audio.duration;
    else if (c === 'sync') miniSync();
  });
  api.mini.onOpen((open) => { miniOpen = open; $('#mini-btn').classList.toggle('on', open); if (open) miniSync(); });
  thumbIcons().then((icons) => { api.mini.thumbIcons(icons); miniSync(); });
  $('#mini-btn').addEventListener('click', () => (miniOpen ? api.mini.close() : api.mini.open()));
}

/* ---- audio visualizers of the now-playing view (visualizer.js) ----
   Up / down arrows on the left (or the keyboard arrows) go through the cover and 8 visualizers. */
const VIZ_NAMES = { cover: 'Pochette', topo: 'Topographie', circle: 'Spectre circulaire', spectro: 'Spectrogramme', aurora: 'Aurore', julia: 'Fractale', nebula: 'Nébuleuse', sphere: 'Sphère', waves: 'Ondes', neon: 'Néon' };
let visualizer = null, vizNameTimer = 0;
let accentRGB = null, accentAt = 0;
function initVisualizer() {
  visualizer = createVisualizer({
    c2d: $('#np-viz2d'), cgl: $('#np-vizgl'),
    getAnalyser: () => viz.analyser,
    // accent read at most twice a second (not every frame)
    getAccent: () => {
      const now = performance.now();
      if (!accentRGB || now - accentAt > 500) {
        accentAt = now;
        const v = getComputedStyle(document.documentElement).getPropertyValue('--lime-rgb').split(',').map((x) => parseInt(x, 10));
        if (v.length === 3 && v.every((x) => x >= 0)) accentRGB = v;
      }
      return accentRGB;
    },
    getCover: () => { const t = current(); return t?.cover ? thumb(t.cover) : null; },
    // focal point: where the cover sits in this view
    getFocus: () => { const r = $('#np-cover').getBoundingClientRect(); return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.height / 2 } : null; },
  });
  setVizMode(store.get('viz', 'cover'), false);
  $('#viz-prev').addEventListener('click', () => stepViz(-1));
  $('#viz-next').addEventListener('click', () => stepViz(1));
}
function setVizMode(m, flash = true) {
  if (!vizModes().includes(m)) m = 'cover';
  visualizer.setMode(m);
  store.set('viz', m);
  $('#np').classList.toggle('viz-on', m !== 'cover');
  $('#viz-n').textContent = String(vizModes().indexOf(m) + 1).padStart(2, '0');
  if (!flash) return;
  const el = $('#viz-name');
  el.textContent = L(VIZ_NAMES[m]);
  el.classList.add('on');
  clearTimeout(vizNameTimer);
  vizNameTimer = setTimeout(() => el.classList.remove('on'), 1400);
}
function stepViz(d) {
  const modes = vizModes(), i = modes.indexOf(visualizer.mode);
  setVizMode(modes[(i + d + modes.length) % modes.length]);
}

/* ================= easter egg: the logo =================
   Quick clicks on the logo (less than 0.7 s apart):
   - 3 clicks: unlocks a secret visualizer (the K as a neon sign), kept for good in the rotation,
     and opens it. It opens once the clicks stop, so that going on to 5 is still possible.
   - 5 clicks: the logo turns into a small record spinning with the music. Grab it to scratch:
     the track follows the hand (faster, slower, back), pitch included, then spins up again on
     release. 5 quick clicks again bring the logo back. */
const egg = { clicks: 0, last: 0, vinyl: false, angle: 0, raf: 0, t: 0, drag: null, ease: 0 };
const SPIN = (Math.PI * 2) / 1.8; // 33 1/3 rpm: one turn in 1.8 s
const vizUnlocked = () => !!store.get('vizSecret', false);
const vizModes = () => (vizUnlocked() ? [...VIZ_MODES, SECRET_VIZ] : VIZ_MODES);

function eggClick() {
  const now = performance.now();
  egg.clicks = now - egg.last < 700 ? egg.clicks + 1 : 1;
  egg.last = now;
  clearTimeout(egg.timer);
  if (egg.clicks === 5) { setVinyl(!egg.vinyl); egg.clicks = 0; } // counted again from zero: 5 more clicks switch back
  else if (egg.clicks >= 3 && egg.clicks < 5) egg.timer = setTimeout(unlockSecretViz, 700); // the clicks stopped at 3 or 4
}
function setVinyl(on) {
  egg.vinyl = on;
  const brand = $('.brand');
  let v = $('.brand-vinyl');
  if (on && !v) {
    v = document.createElement('div');
    v.className = 'brand-vinyl';
    v.innerHTML = '<div class="bv-disc"><div class="bv-label"></div></div>';
    brand.insertBefore(v, brand.firstChild);
    bindScratch(v);
  }
  brand.classList.toggle('egg-vinyl', on);
  refreshDragRegions(); // the record (or the logo back) must not be taken for the window's drag area
  if (on) {
    paintVinylLabel();
    if (!store.get('vinylSeen', false)) { store.set('vinylSeen', true); toast(L('Wiki-wiki ! Attrapez le disque pour scratcher.')); }
    spinLoop();
  }
}
function paintVinylLabel() {
  const label = $('.bv-label');
  if (!label) return;
  const t = current();
  label.style.backgroundImage = t?.cover ? `url('${thumb(t.cover)}')` : '';
}
// the record turns with the music (rate included), and stops with it
function spinLoop() {
  if (egg.raf) return;
  egg.t = performance.now();
  const tick = (now) => {
    egg.raf = 0;
    if (!egg.vinyl) return;
    const dt = Math.min(0.1, (now - egg.t) / 1000);
    egg.t = now;
    if (!egg.drag && !audio.paused) egg.angle += dt * SPIN * (audio.playbackRate || 1);
    const disc = $('.bv-disc');
    if (disc) disc.style.transform = `rotate(${egg.angle}rad)`;
    egg.raf = requestAnimationFrame(tick);
  };
  egg.raf = requestAnimationFrame(tick);
}
// Scratch: the angle of the pointer around the centre drives the record. Forward: the playback
// rate follows the hand (pitch not preserved, like a real record). Backward: small jumps back.
// Held still: silence. Release: the record spins up to speed again.
function bindScratch(v) {
  const angleAt = (e) => { const r = v.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)); };
  v.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try { v.setPointerCapture(e.pointerId); } catch {}
    cancelAnimationFrame(egg.ease);
    egg.drag = { a: angleAt(e), x: e.clientX, y: e.clientY, moved: false, t: performance.now(), speed: 0, muted: audio.muted, back: 0, lastSeek: 0 };
    v.classList.add('grab');
    if (!audio.paused) { audio.preservesPitch = false; audio.muted = true; } // the hand stops the record
  });
  v.addEventListener('pointermove', (e) => {
    const d = egg.drag;
    if (!d) return;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 6) d.moved = true; // a small slip of the mouse is still a click
    const a = angleAt(e);
    let delta = a - d.a;
    if (delta > Math.PI) delta -= Math.PI * 2;
    if (delta < -Math.PI) delta += Math.PI * 2;
    d.a = a;
    egg.angle += delta;
    const now = performance.now(), dt = Math.max(0.008, (now - d.t) / 1000);
    d.t = now;
    d.speed = d.speed * 0.5 + (delta / dt / SPIN) * 0.5; // relative to the normal speed
    if (audio.paused) return;
    if (d.speed > 0.08) {
      audio.muted = d.muted;
      audio.playbackRate = Math.min(4, Math.max(0.25, d.speed));
    } else if (d.speed < -0.08) {
      // backwards: the media element cannot play in reverse, so it jumps back in small steps
      audio.muted = d.muted;
      audio.playbackRate = 0.5;
      d.back += delta / SPIN;
      if (now - d.lastSeek > 45) { audio.currentTime = Math.max(0, audio.currentTime + d.back); d.back = 0; d.lastSeek = now; }
    } else audio.muted = true;
  });
  const release = (e) => {
    const d = egg.drag;
    if (!d) return;
    egg.drag = null;
    v.classList.remove('grab');
    try { v.releasePointerCapture(e.pointerId); } catch {}
    audio.muted = d.muted;
    if (!d.moved) { audio.preservesPitch = true; audio.playbackRate = 1; eggClick(); return; } // a plain click counts
    // spin-up to the normal speed (pitch slides up, like a turntable)
    const from = audio.paused ? 1 : Math.min(4, Math.max(0.25, d.speed > 0 ? d.speed : 0.25)), t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / 450);
      audio.playbackRate = from + (1 - from) * (1 - Math.pow(1 - k, 3));
      if (k < 1) egg.ease = requestAnimationFrame(step);
      else { audio.playbackRate = 1; audio.preservesPitch = true; }
    };
    egg.ease = requestAnimationFrame(step);
  };
  v.addEventListener('pointerup', release);
  v.addEventListener('pointercancel', release);
}
function unlockSecretViz() {
  const first = !vizUnlocked();
  store.set('vizSecret', true);
  toast(first ? L('Visualiseur secret débloqué : {name}', { name: L(VIZ_NAMES[SECRET_VIZ]) }) : L(VIZ_NAMES[SECRET_VIZ]));
  if (!current()) return;
  setVizMode(SECRET_VIZ, true);
  if (!npOpen()) openNP();
}
$('.brand-logo').addEventListener('click', eggClick);

/* ================= parametric equalizer (eqs.js) =================
   A page of its own (button in the player bar, or E): the response curve over the live
   spectrum, one point per band. Drag a point: frequency (left / right) and gain (up / down);
   wheel over it: width (Q); double-click: back to 0 dB. The selected band's type and exact values
   are set under the curve. Presets, on / off, automatic preamp (no clipping). Kept in the settings. */
let eqs = (() => { const d = defaultEq(), s = store.get('eq', null); return s && Array.isArray(s.bands) && s.bands.length === 6 ? { ...d, ...s } : d; })();
let eqNodes = null, eqSel = 0, eqRaf = 0, eqDrag = null;
const EQ_DB = 18; // graph range: ±18 dB
function saveEq() { store.set('eq', eqs); eqNodes?.apply(eqs); paintEqBtn(); }
function paintEqBtn() { $('#eq-btn')?.classList.toggle('on', !isFlat(eqs)); }
const fmtHz = (f) => (f >= 1000 ? `${+(f / 1000).toFixed(f >= 10000 ? 1 : 2)} kHz` : `${Math.round(f)} Hz`);
const fmtDb = (g) => `${g > 0 ? '+' : ''}${(Math.round(g * 10) / 10).toFixed(1)} dB`;
function parseHz(s) {
  const m = /^\s*([\d.,]+)\s*(k)?/i.exec(String(s));
  if (!m) return null;
  const v = parseFloat(m[1].replace(',', '.')) * (m[2] ? 1000 : 1);
  return isFinite(v) ? Math.min(FREQ_MAX, Math.max(FREQ_MIN, v)) : null;
}
// the graph stays in place (it is being dragged on); only the head and the controls are redrawn
function eqView() {
  afterRender = () => { const p = $('#eq-panel'); if (p) { bindEqPanel(p); eqLoop(); } };
  return `<div class="page eq-page" id="eq-panel">
    <div class="page-head"><h1 class="page-title">${L('Égaliseur')}</h1></div>
    <div class="eq-bar" id="eq-headbox">${eqHeadHTML()}</div>
    <div class="eq-graph"><canvas id="eq-canvas"></canvas></div>
    <div class="eq-controls" id="eq-controls">${eqControlsHTML()}</div>
  </div>`;
}
function eqHeadHTML() {
  return `<div class="sorter eq-presets">${Object.entries(EQ_PRESETS).map(([k, p]) => `<button data-eq-preset="${k}" class="${eqs.preset === k ? 'active' : ''}">${L(p.label)}</button>`).join('')}</div>
    <div class="eq-bar-right">
      <label class="toggle" title="${L('Baisse le niveau d’autant que le plus fort boost : le son ne sature jamais')}"><input type="checkbox" id="eq-auto" ${eqs.autoPreamp ? 'checked' : ''}> ${L('Préampli auto')}</label>
      ${eqs.autoPreamp ? '' : `<input type="range" id="eq-pre" min="-18" max="6" step="0.5" value="${eqs.preamp}">`}
      <span class="eq-pre">${fmtDb(preampOf(eqs))}</span>
      <span class="eq-sep"></span>
      <label class="toggle"><input type="checkbox" id="eq-on" ${eqs.enabled ? 'checked' : ''}> ${L(eqs.enabled ? 'Activé' : 'Désactivé')}</label>
      <button class="btn small" data-eq-reset>${ICON.refresh} ${L('Réinitialiser')}</button>
    </div>`;
}
function eqControlsHTML() {
  const b = eqs.bands[eqSel], t = EQ_TYPES[b.type];
  return `<div class="eq-tabs">${eqs.bands.map((x, i) => `<button class="eq-tab ${i === eqSel ? 'active' : ''} ${x.on ? '' : 'muted'}" data-eq-band="${i}"><span class="eq-n">${i + 1}</span><span>${fmtHz(x.freq)}</span><span class="eq-g">${EQ_TYPES[x.type].gain ? fmtDb(x.gain) : L(EQ_TYPES[x.type].label)}</span></button>`).join('')}</div>
    <div class="eq-editor">
      <div class="eq-ed-field eq-ed-type"><span>${L('Type de la bande {n}', { n: eqSel + 1 })}</span><div class="sorter eq-types">${Object.entries(EQ_TYPES).map(([k, x]) => `<button data-eq-type="${k}" class="${b.type === k ? 'active' : ''}">${L(x.label)}</button>`).join('')}</div></div>
      <label class="eq-ed-field"><span>${L('Fréquence')}</span><input id="eq-freq" value="${fmtHz(b.freq)}" spellcheck="false"></label>
      <label class="eq-ed-field ${t.gain ? '' : 'na'}"><span>${L('Gain')}</span><input id="eq-gain" value="${t.gain ? fmtDb(b.gain) : '—'}" ${t.gain ? '' : 'disabled'} spellcheck="false"></label>
      <label class="eq-ed-field ${t.q ? '' : 'na'}"><span>${L('Largeur (Q)')}</span><input id="eq-q" value="${t.q ? b.q.toFixed(2) : '—'}" ${t.q ? '' : 'disabled'} spellcheck="false"></label>
      <label class="toggle eq-ed-on"><input type="checkbox" id="eq-band-on" ${b.on ? 'checked' : ''}> ${L('Bande active')}</label>
    </div>`;
}
const eqOpen = () => route.view === 'eq' && !!$('#eq-canvas');
function toggleEqPage() { if (route.view === 'eq') back(); else go('eq'); }
function refreshEqPanel() { // values changed: redraw the head and the controls (not while typing in them)
  const p = $('#eq-panel');
  if (!p?.querySelector('#eq-controls')) return;
  const a = document.activeElement;
  if (p.contains(a) && a.tagName === 'INPUT' && a.type !== 'checkbox' && a.type !== 'range') return;
  const keep = a?.id;
  $('#eq-headbox').innerHTML = eqHeadHTML();
  $('#eq-controls').innerHTML = eqControlsHTML();
  if (keep === 'eq-pre') $('#eq-pre')?.focus();
}
function eqChanged({ panel = true } = {}) { eqs.preset = Object.entries(EQ_PRESETS).find(([, p]) => p.gains.every((g, i) => eqs.bands[i].on && Math.abs(eqs.bands[i].gain - g) < 0.05 && eqs.bands[i].type === defaultBands()[i].type && Math.abs(eqs.bands[i].freq - defaultBands()[i].freq) < 0.5))?.[0] || 'custom'; saveEq(); if (panel) refreshEqPanel(); }

/* ---- the graph ---- */
const EQ_PAD = { l: 40, r: 16, t: 16, b: 28 };
const eqX = (f, w) => EQ_PAD.l + (Math.log(f / FREQ_MIN) / Math.log(FREQ_MAX / FREQ_MIN)) * (w - EQ_PAD.l - EQ_PAD.r);
const eqF = (x, w) => FREQ_MIN * Math.pow(FREQ_MAX / FREQ_MIN, Math.min(1, Math.max(0, (x - EQ_PAD.l) / (w - EQ_PAD.l - EQ_PAD.r))));
const eqY = (db, h) => EQ_PAD.t + (1 - (db + EQ_DB) / (2 * EQ_DB)) * (h - EQ_PAD.t - EQ_PAD.b);
const eqDbAt = (y, h) => (1 - (y - EQ_PAD.t) / (h - EQ_PAD.t - EQ_PAD.b)) * 2 * EQ_DB - EQ_DB;
function eqPoint(b, w, h) { return { x: eqX(b.freq, w), y: eqY(EQ_TYPES[b.type].gain ? b.gain : 0, h) }; }
let eqSpec = null;
function drawEq() {
  const cv = $('#eq-canvas');
  if (!cv) return;
  const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (!w || !h) return;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const rgb = getComputedStyle(document.documentElement).getPropertyValue('--lime-rgb').trim() || '198,255,26';
  const L0 = EQ_PAD.l, R0 = w - EQ_PAD.r, T0 = EQ_PAD.t, B0 = h - EQ_PAD.b;
  // scales: frequencies under the plot, decibels on its left
  g.font = '600 10px Inter Variable, Segoe UI, sans-serif';
  g.fillStyle = 'rgba(255,255,255,.32)';
  g.textAlign = 'center'; g.textBaseline = 'top';
  for (const fq of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) {
    const x = Math.round(eqX(fq, w)) + 0.5;
    if (fq > 20 && fq < 20000) { g.strokeStyle = 'rgba(255,255,255,.05)'; g.beginPath(); g.moveTo(x, T0); g.lineTo(x, B0); g.stroke(); }
    g.fillText(fq >= 1000 ? `${fq / 1000}k` : `${fq}`, Math.min(R0 - 8, Math.max(L0 + 8, x)), B0 + 9);
  }
  g.textAlign = 'right'; g.textBaseline = 'middle';
  for (const db of [-12, -6, 0, 6, 12]) {
    const y = Math.round(eqY(db, h)) + 0.5;
    g.strokeStyle = db === 0 ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.05)'; g.beginPath(); g.moveTo(L0, y); g.lineTo(R0, y); g.stroke();
    g.fillText(db > 0 ? `+${db}` : `${db}`, L0 - 10, y);
  }
  g.save();
  g.beginPath(); g.rect(L0, T0, R0 - L0, B0 - T0); g.clip();
  // live spectrum (what is heard, after the equalizer)
  const an = viz.analyser;
  if (an && !audio.paused) {
    eqSpec ||= new Float32Array(an.frequencyBinCount);
    an.getFloatFrequencyData(eqSpec);
    const ny = (viz.ctx?.sampleRate || 44100) / 2, lo = an.minDecibels, hi = an.maxDecibels;
    g.beginPath(); g.moveTo(L0, B0);
    for (let x = L0; x <= R0; x += 2) {
      const bin = Math.min(eqSpec.length - 1, Math.max(1, Math.round((eqF(x, w) / ny) * eqSpec.length)));
      const v = Math.min(1, Math.max(0, (eqSpec[bin] - lo) / (hi - lo)));
      g.lineTo(x, B0 - v * (B0 - T0) * 0.9);
    }
    g.lineTo(R0, B0); g.closePath();
    const grad = g.createLinearGradient(0, T0, 0, B0);
    grad.addColorStop(0, `rgba(${rgb},.18)`); grad.addColorStop(1, `rgba(${rgb},.02)`);
    g.fillStyle = grad; g.fill();
  }
  // response: the selected band on its own (faint fill), then the whole curve
  const N = Math.max(64, Math.round((R0 - L0) / 2));
  const xs = Array.from({ length: N }, (_, i) => L0 + (i / (N - 1)) * (R0 - L0));
  const total = responseCurve(eqs, xs.map((x) => eqF(x, w)));
  const clampDb = (db) => Math.max(-EQ_DB, Math.min(EQ_DB, db));
  const sel = total.perBand?.[eqSel];
  if (sel && eqs.enabled && eqs.bands[eqSel].on) {
    g.beginPath(); g.moveTo(L0, eqY(0, h));
    sel.forEach((db, i) => g.lineTo(xs[i], eqY(clampDb(db), h)));
    g.lineTo(R0, eqY(0, h)); g.closePath();
    g.fillStyle = `rgba(${rgb},.1)`; g.fill();
  }
  g.beginPath();
  total.forEach((db, i) => (i ? g.lineTo(xs[i], eqY(clampDb(db), h)) : g.moveTo(xs[i], eqY(clampDb(db), h))));
  g.lineWidth = 2.2; g.lineJoin = 'round';
  g.strokeStyle = eqs.enabled ? `rgb(${rgb})` : 'rgba(255,255,255,.3)';
  g.shadowColor = `rgba(${rgb},.6)`; g.shadowBlur = eqs.enabled ? 10 : 0;
  g.stroke(); g.shadowBlur = 0;
  g.restore();
  // points (above the clip, so they are never cut at the edges)
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '800 10px Inter Variable, Segoe UI, sans-serif';
  eqs.bands.forEach((b, i) => {
    const p = eqPoint(b, w, h), r = i === eqSel ? 10 : 8, on = b.on && eqs.enabled;
    g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2);
    g.fillStyle = !on ? 'rgba(60,60,60,.9)' : i === eqSel ? `rgb(${rgb})` : 'rgba(20,20,20,.95)';
    g.fill();
    g.lineWidth = 1.5; g.strokeStyle = on ? `rgb(${rgb})` : 'rgba(255,255,255,.3)'; g.stroke();
    g.fillStyle = i === eqSel && on ? '#0b0b0d' : on ? `rgb(${rgb})` : 'rgba(255,255,255,.5)';
    g.fillText(String(i + 1), p.x, p.y + 0.5);
  });
  g.textAlign = 'start';
}
function eqLoop() {
  cancelAnimationFrame(eqRaf);
  const tick = () => { drawEq(); eqRaf = eqOpen() ? requestAnimationFrame(tick) : 0; };
  eqRaf = requestAnimationFrame(tick);
}
function bindEqPanel(p) {
  const hit = (e) => {
    const cv = $('#eq-canvas'), r = cv.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    let best = -1, bd = 16;
    eqs.bands.forEach((b, i) => { const q = eqPoint(b, r.width, r.height), d = Math.hypot(q.x - x, q.y - y); if (d < bd) { bd = d; best = i; } });
    return { best, x, y, r };
  };
  p.addEventListener('pointerdown', (e) => {
    if (e.target.id !== 'eq-canvas' || e.button !== 0) return;
    const { best } = hit(e);
    if (best < 0) return;
    eqSel = best;
    eqDrag = { id: e.pointerId };
    try { e.target.setPointerCapture(e.pointerId); } catch {}
    refreshEqPanel();
  });
  p.addEventListener('pointermove', (e) => {
    const cv = $('#eq-canvas');
    if (!cv) return;
    if (!eqDrag) { cv.style.cursor = e.target === cv && hit(e).best >= 0 ? 'grab' : ''; return; }
    const r = cv.getBoundingClientRect(), b = eqs.bands[eqSel];
    b.freq = Math.round(eqF(e.clientX - r.left, r.width));
    if (EQ_TYPES[b.type].gain) {
      let db = Math.max(-GAIN_MAX, Math.min(GAIN_MAX, eqDbAt(e.clientY - r.top, r.height)));
      if (Math.abs(db) < 0.4) db = 0; // snaps to 0 dB
      b.gain = Math.round(db * 10) / 10;
    }
    b.on = true;
    cv.style.cursor = 'grabbing';
    eqChanged({ panel: false });
    updateEqTab(eqSel);
  });
  const end = () => { if (!eqDrag) return; eqDrag = null; refreshEqPanel(); };
  p.addEventListener('pointerup', end);
  p.addEventListener('pointercancel', end);
  p.addEventListener('wheel', (e) => {
    if (e.target.id !== 'eq-canvas') return;
    const { best } = hit(e);
    const i = best >= 0 ? best : eqSel, b = eqs.bands[i];
    if (!EQ_TYPES[b.type].q) return;
    e.preventDefault();
    eqSel = i;
    b.q = Math.min(Q_MAX, Math.max(Q_MIN, Math.round(b.q * Math.exp(-e.deltaY * 0.0015) * 100) / 100));
    eqChanged();
  }, { passive: false });
  p.addEventListener('dblclick', (e) => {
    if (e.target.id !== 'eq-canvas') return;
    const { best } = hit(e);
    if (best < 0) return;
    eqs.bands[best].gain = 0;
    eqChanged();
  });
  p.addEventListener('click', (e) => {
    const t = e.target.closest('[data-eq-preset],[data-eq-band],[data-eq-type],[data-eq-reset],[data-eq-close]');
    if (!t) return;
    const d = t.dataset;
    if (d.eqBand) { eqSel = +d.eqBand; return refreshEqPanel(); }
    if (d.eqType) { eqs.bands[eqSel].type = d.eqType; eqs.bands[eqSel].on = true; return eqChanged(); }
    if (d.eqReset != null) { eqs = { ...defaultEq(), enabled: eqs.enabled }; return eqChanged(); }
    if (d.eqPreset) {
      const base = defaultBands();
      eqs.bands = base.map((b, i) => ({ ...b, gain: EQ_PRESETS[d.eqPreset].gains[i] }));
      eqs.enabled = true;
      return eqChanged();
    }
  });
  p.addEventListener('change', (e) => {
    const id = e.target.id, b = eqs.bands[eqSel];
    if (id === 'eq-on') eqs.enabled = e.target.checked;
    else if (id === 'eq-auto') eqs.autoPreamp = e.target.checked;
    else if (id === 'eq-band-on') b.on = e.target.checked;
    else if (id === 'eq-freq') { const v = parseHz(e.target.value); if (v) b.freq = Math.round(v); }
    else if (id === 'eq-gain') { const v = parseFloat(String(e.target.value).replace(',', '.')); if (isFinite(v)) b.gain = Math.max(-GAIN_MAX, Math.min(GAIN_MAX, v)); }
    else if (id === 'eq-q') { const v = parseFloat(String(e.target.value).replace(',', '.')); if (isFinite(v)) b.q = Math.max(Q_MIN, Math.min(Q_MAX, v)); }
    else return;
    e.target.blur?.();
    eqChanged();
  });
  p.addEventListener('input', (e) => {
    if (e.target.id !== 'eq-pre') return;
    eqs.preamp = +e.target.value;
    saveEq();
    const b = p.querySelector('.eq-pre'); if (b) b.textContent = fmtDb(preampOf(eqs));
  });
  p.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.target.blur(); });
}
function updateEqTab(i) { // while dragging: only the numbers of that band and the preamp
  const tab = $(`[data-eq-band="${i}"]`), b = eqs.bands[i];
  if (tab) { tab.children[1].textContent = fmtHz(b.freq); tab.children[2].textContent = EQ_TYPES[b.type].gain ? fmtDb(b.gain) : L(EQ_TYPES[b.type].label); }
  const f = $('#eq-freq'), gn = $('#eq-gain'), pre = $('.eq-pre');
  if (f) f.value = fmtHz(b.freq);
  if (gn && EQ_TYPES[b.type].gain) gn.value = fmtDb(b.gain);
  if (pre) pre.textContent = fmtDb(preampOf(eqs));
}

/* ---- now playing overlay ---- */
const npOpen = () => $('#np').classList.contains('open');
function openNP() {
  if (!current()) return;
  renderNP();
  $('#np').classList.add('open');
  $('#np').setAttribute('aria-hidden', 'false');
  visualizer?.setActive(true);
  document.body.classList.add('np-open');
}
function closeNP() {
  $('#np').classList.remove('open');
  $('#np').setAttribute('aria-hidden', 'true');
  visualizer?.setActive(false);
  document.body.classList.remove('np-open');
}

/* ---- window drag area over the now-playing overlay ----
   Chromium (Electron) only collects the window's drag regions (-webkit-app-region) after a layout.
   The overlay slides in and out with a transform and changes its visibility, which cause no layout:
   the drag regions stayed those of the previous state, so the top of the window could not be used
   to move it. A tiny layout change once each slide has ended makes them current again. */
const dragNudge = document.createElement('div');
dragNudge.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;pointer-events:none';
document.body.appendChild(dragNudge);
const refreshDragRegions = () => { dragNudge.style.width = dragNudge.style.width ? '' : '1px'; };
$('#np').addEventListener('transitionend', (e) => {
  if (e.target === $('#np') && (e.propertyName === 'transform' || e.propertyName === 'visibility')) refreshDragRegions();
});
// The top band of the overlay moves the window itself (main process follows the cursor), since the
// native drag region is not reliable over the sliding overlay. Double click = maximize / restore.
if (api.win?.dragStart) {
  const band = $('.np-drag');
  band.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    try { band.setPointerCapture(e.pointerId); } catch {}
    api.win.dragStart();
  });
  const end = () => api.win.dragEnd();
  band.addEventListener('pointerup', end);
  band.addEventListener('pointercancel', end);
  band.addEventListener('lostpointercapture', end);
  band.addEventListener('dblclick', () => api.win.toggleMaximize());
}

/* ---- per-album tag fixing ---- */
function fixAlbum(album) {
  if (!album) return;
  openFixer(album, {
    api, esc, thumb, toast, fmtTime, bindScrollFade, overlayScrollbar,
    onDone(newLib, firstPath) {
      lib = newLib;
      buildIndex();
      // the album may have been renamed: follow it to its new page
      const t = lib.tracks.find((x) => x.path === firstPath);
      const renamed = t && byId.get(t.id)?._album;
      if (renamed && route.view === 'album') route.param = renamed.id;
      render(view.scrollTop);
      if (current()) { updateNowPlaying(); renderQueue(); }
    },
  });
}

/* ---- full-size cover viewer ---- */
function openLightbox(cover) {
  closeLightbox();
  const box = document.createElement('div');
  box.className = 'lightbox';
  box.innerHTML = `<img src="${media(cover)}" alt=""><span class="lb-hint">${L('Cliquer ou Échap pour fermer')}</span>`;
  box.addEventListener('click', closeLightbox);
  document.body.appendChild(box);
  requestAnimationFrame(() => box.classList.add('open'));
}
function closeLightbox() {
  const box = $('.lightbox');
  if (!box) return false;
  box.classList.remove('open');
  setTimeout(() => box.remove(), 300);
  return true;
}
function paintScrobble() {
  const el = $('#np-scrobble');
  if (!el) return;
  const t = current();
  if (!lfStatus.connected || !lfStatus.enabled) { el.remove(); return; }
  const dur = audio.duration || t.duration;
  el.classList.toggle('done', sc.done);
  el.innerHTML = `<span class="lf"></span>${sc.done ? L('Scrobblé sur Last.fm') : dur > 30 ? L("Scrobble à {time} d'écoute", { time: fmtTime(Math.min(dur / 2, 240)) }) : L('Trop court pour être scrobblé')}`;
}
function renderNP() {
  const t = current();
  if (!t) return;
  const a = t._album;
  $('#np-cover').src = t.cover ? media(t.cover) : '';
  $('.np-bg').style.backgroundImage = t.cover ? `url('${thumb(t.cover)}')` : '';
  $('#np-vinyl-label').style.backgroundImage = t.cover ? `url('${thumb(t.cover)}')` : '';
  const words = `<span>${esc(t.artist)} — ${esc(t.title)}</span>`;
  $('#np-marquee').innerHTML = words.repeat(4);
  // only the essentials: eyebrow, title, artist and album / year (vertically centred)
  $('#np-info').innerHTML = `
    <div class="eyebrow">${L('En cours de lecture')}</div>
    <h1 style="margin-top:12px">${esc(t.title)}</h1>
    <div class="np-meta">
      <div class="by"><a data-artist="${esc(t.albumArtist)}">${esc(t.artist)}</a></div>
      <div class="alb"><a data-album="${a.id}">${esc(t.album)}</a>${t.year ? ` · <a data-year="${t.year}">${t.year}</a>` : ''}</div>
    </div>`;
  $('#np-info').refreshFade?.();
}

/* ================= interactions ================= */
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-pl-add],[data-pl-remove],[data-play-playlist],[data-playlist],[data-lang],[data-accent],[data-q-remove],[data-qtab],[data-zoom],[data-play-album],[data-play-track],[data-act],[data-sort],[data-sortdir],[data-jump],[data-qjump],[data-album],[data-artist],[data-genre],[data-year],[data-view],a[target=_blank]');
  if (!el) return;
  const d = el.dataset;
  if (el.matches('a[target=_blank]')) return; // handled by the main process (opens the browser)
  e.preventDefault();
  e.stopPropagation();
  if (d.plAdd) return openPlMenu(el, rowMenuOpts(el.closest('[data-track]') || { dataset: { track: d.plAdd } }));
  if (d.plRemove != null) {
    const p = getPlaylist(route.param);
    if (!p) return;
    removeTrackAt(p.id, +d.plRemove);
    toast(L('Retiré de « {name} »', { name: p.name }));
    return render(view.scrollTop, false);
  }
  if (d.playPlaylist) { const p = getPlaylist(d.playPlaylist); if (p) playList(plTracks(p).map((t) => t.id), 0, { shuffle: false }); return; }
  if (d.playlist) return go('playlist', d.playlist);
  if (d.lang) return applyLanguage(d.lang);
  if (d.accent) return setAccent(d.accent);
  if (d.zoom) return openLightbox(d.zoom);
  if (d.qRemove != null) return removeFromQueue(+d.qRemove);
  if (d.qtab) { qTab = d.qtab; return renderQueue(); }
  if (d.playAlbum) { const a = albumById.get(d.playAlbum); playList(a.tracks.map((t) => t.id), 0, { shuffle: false }); return; }
  if (d.playTrack) { playList(viewTracks, Math.max(0, viewTracks.indexOf(d.playTrack))); return; }
  if (d.qjump) { P.pos = +d.qjump; load(); return; }
  if (d.sort) {
    const [kind, key] = d.sort.split(':');
    const s = sortState[kind];
    if (s.key === key && kind === 'tracks') s.dir *= -1; else { s.key = key; if (kind !== 'tracks') s.dir = ['added', 'count', 'albums', 'tracks', 'duration', 'plays', 'quality'].includes(key) ? -1 : 1; else s.dir = 1; }
    store.set('sort', sortState);
    render(kind === 'tracks' ? 0 : view.scrollTop);
    return;
  }
  if (d.sortdir) { sortState[d.sortdir].dir *= -1; store.set('sort', sortState); render(); return; }
  if (d.jump) { flushDeferred(); scrollToEl(document.getElementById(d.jump.startsWith('d-') ? d.jump : 'y-' + d.jump)); return; }
  if (d.view) { go(d.view); return; }
  if (d.act) return action(d.act, el);
  if (d.album === 'cd') return go('cd');
  if (d.album === 'radio') return go('radios');
  if (d.album) { navSource = el.closest('.card')?.querySelector('.art') || null; return go('album', d.album); }
  if (d.artist) return artistByName.has(d.artist) ? go('artist', d.artist) : null;
  if (d.genre) return go('genre', d.genre);
  if (d.year) return go('years', +d.year);
});
view.addEventListener('dblclick', (e) => {
  const row = e.target.closest('[data-track]');
  if (!row || e.target.closest('button')) return; // a double click on a row's buttons does not play it
  playList(viewTracks, Math.max(0, viewTracks.indexOf(row.dataset.track)));
});
view.addEventListener('scroll', () => onViewScroll?.(), { passive: true });
// right click on a track (any list, the queue included): add it to a playlist
view.addEventListener('contextmenu', (e) => {
  const row = e.target.closest('[data-track]');
  if (row) {
    e.preventDefault();
    openPlMenu({ x: e.clientX, y: e.clientY }, rowMenuOpts(row));
    return;
  }
  // right click on an album cover: the whole album
  const card = e.target.closest('.card[data-album]');
  const a = card && albumById.get(card.dataset.album);
  if (a) { e.preventDefault(); openPlMenu({ x: e.clientX, y: e.clientY }, { ids: a.tracks.map((t) => t.id), row: card }); }
});
$('#q-list').addEventListener('contextmenu', (e) => {
  const row = e.target.closest('[data-qidx]');
  const id = row && P.queue[+row.dataset.qidx];
  if (!id) return;
  e.preventDefault();
  openPlMenu({ x: e.clientX, y: e.clientY }, { ids: [id], row });
});

async function action(act, el) {
  if (act.startsWith('cd-')) return cdAction(act, el);
  switch (act) {
    case 'queue-close': return setQueueOpen(false);
    case 'fix-album': return fixAlbum(albumById.get(el.dataset.fixAlbum));
    case 'play-view': return playList(viewTracks, 0, { shuffle: false });
    case 'shuffle-view': return playList(viewTracks, 0, { shuffle: true });
    case 'artist-radio': return artistRadio();
    case 'default-apps': return api.defaultApps?.();
    case 'update-check': return checkUpdates(true);
    case 'update-download': api.update.download(); return onUpdateEvent({ type: 'progress', percent: 0 });
    case 'update-install': return api.update.install();
    case 'update-later': return updateCard(null);
    case 'artist-tab': artistTab = el.dataset.tab; store.set('artistTab', artistTab); if (artistCtx) $('#artist-disco').innerHTML = artistDiscoHTML(artistCtx); return;
    case 'reveal': return api.reveal(el.dataset.path);
    case 'pl-new': return openPlMenu(el, { create: true });
    case 'pl-export': {
      const p = getPlaylist(el.dataset.pl);
      if (!p) return;
      const entries = plTracks(p).map((t) => ({ path: t.path, duration: t.duration, artist: t.artist, title: t.title }));
      const r = await api.playlists.exportM3u(p.name, entries);
      if (!r.ok) return toast(r.error);
      if (r.data) toast(L('Playlist exportée'));
      return;
    }
    case 'pl-import': {
      const r = await api.playlists.importM3u();
      if (!r.ok) return toast(r.error);
      if (!r.data) return; // cancelled
      // the playlist's files matched to the library (paths compared without case, like Windows)
      const byPath = new Map(lib.tracks.map((t) => [t.path.toLowerCase(), t.id]));
      const ids = r.data.paths.map((x) => byPath.get(x.toLowerCase())).filter(Boolean);
      const missing = r.data.paths.length - ids.length;
      const p = createPlaylist(r.data.name);
      addTracks(p.id, ids);
      toast(missing ? L('{count} importés, {missing} introuvables dans la bibliothèque', { count: plural(ids.length, 'titre', 'titres'), missing: nf.format(missing) })
        : L('{count} importés', { count: plural(ids.length, 'titre', 'titres') }));
      return go('playlist', p.id);
    }
    case 'pl-cover': {
      const p = getPlaylist(el.dataset.pl);
      if (!p) return;
      const r = await api.playlist.pickCover(p.id);
      if (!r.ok) return toast(L('Image impossible à importer : {error}', { error: r.error }));
      if (!r.data) return; // cancelled
      const old = setPlaylistCover(p.id, r.data);
      if (old) api.playlist.removeCover(old);
      toast(L('Image de la playlist mise à jour'));
      return refreshPlaylistPages();
    }
    case 'pl-cover-reset': {
      const p = getPlaylist(el.dataset.pl);
      if (!p) return;
      const old = setPlaylistCover(p.id, null);
      if (old) api.playlist.removeCover(old);
      toast(L('Mosaïque de pochettes rétablie'));
      return refreshPlaylistPages();
    }
    case 'pl-rename': { const p = getPlaylist(el.dataset.pl); return p && openPlMenu(el, { rename: p }); }
    case 'pl-delete': {
      const p = getPlaylist(el.dataset.pl);
      if (!p) return;
      // two steps: the first click turns the button into a confirmation (for 3 s)
      if (!el.classList.contains('confirm')) {
        el.classList.add('confirm');
        el.innerHTML = `${ICON.trash} ${L('Confirmer la suppression')}`;
        setTimeout(() => { if (el.isConnected) { el.classList.remove('confirm'); el.innerHTML = `${ICON.trash} ${L('Supprimer')}`; } }, 3000);
        return;
      }
      deletePlaylist(p.id);
      if (p.cover) api.playlist?.removeCover(p.cover);
      toast(L('Playlist « {name} » supprimée', { name: p.name }));
      route = { view: 'playlists' }; // replaces the deleted playlist's page (no history entry)
      return render();
    }
    case 'add-folder': { const r = await api.addFolder(); if (r) { lib = r; buildIndex(); render(); } return; }
    case 'rescan': lib = await api.rescan(); buildIndex(); render(); return toast(L('Bibliothèque à jour'));
    case 'remove-folder': lib = await api.removeFolder(el.dataset.path); buildIndex(); return render();
    case 'lf-save': {
      const key = $('#lf-key').value.trim(), secret = $('#lf-secret').value.trim();
      if (!key || !secret) return toast(L('Clé et secret requis'));
      const r = await api.lastfm.setCredentials(key, secret);
      if (r.ok) lfStatus = r.data;
      return refreshLastfmPanel();
    }
    case 'lf-reset': { const r = await api.lastfm.setCredentials('', ''); if (r.ok) lfStatus = r.data; return refreshLastfmPanel(); }
    case 'lf-connect': {
      const r = await api.lastfm.beginAuth();
      if (!r.ok) return toast(L('Last.fm : {error}', { error: r.error }));
      lfAwaitingAuth = true;
      return refreshLastfmPanel();
    }
    case 'lf-complete': {
      const r = await api.lastfm.completeAuth();
      if (!r.ok) return toast(L("Autorisation non confirmée — validez d'abord sur Last.fm"));
      lfAwaitingAuth = false;
      lfStatus = r.data;
      toast(L('Connecté à Last.fm : {user}', { user: r.data.user }));
      return refreshLastfmPanel();
    }
    case 'lf-disconnect': { const r = await api.lastfm.disconnect(); if (r.ok) lfStatus = r.data; return refreshLastfmPanel(); }
  }
}

// custom window controls (the browser preview has no window to drive: hide them there)
if (api.win) {
  $('#win-full').addEventListener('click', () => api.win.toggleFullscreen());
  // F11, like in a browser (works even while typing in a field)
  document.addEventListener('keydown', (e) => { if (e.key === 'F11') { e.preventDefault(); api.win.toggleFullscreen(); } });
  $('#win-min').addEventListener('click', () => api.win.minimize());
  $('#win-max').addEventListener('click', () => api.win.toggleMaximize());
  $('#win-close').addEventListener('click', () => api.win.close());
  api.win.onState(({ maximized, fullscreen }) => {
    document.body.classList.toggle('maximized', maximized);
    document.body.classList.toggle('fullscreen', !!fullscreen);
    setTip($('#win-max'), L(maximized ? 'Restaurer' : 'Agrandir'));
    setTip($('#win-full'), L(fullscreen ? 'Quitter le plein écran (F11)' : 'Plein écran (F11)'));
  });
} else $('#win-ctrls').hidden = true;

$('#back').addEventListener('click', back);
$('#forward').addEventListener('click', forward);

// Mouse side buttons (button 3 = back, 4 = forward). Windows also sends them to the
// window as "app commands" (forwarded by the main process); both paths go through
// navKey() so one click never moves twice.
let lastNav = 0;
function navKey(dir) {
  const now = performance.now();
  if (now - lastNav < 250) return;
  lastNav = now;
  if (dir === 'back') { if (closeLightbox()) return; back(); } else forward();
}
window.addEventListener('mouseup', (e) => {
  if (e.button === 3 || e.button === 4) { e.preventDefault(); navKey(e.button === 3 ? 'back' : 'forward'); }
});
// stop Chromium's own handling of the side buttons (it would try to navigate the page itself)
window.addEventListener('mousedown', (e) => { if (e.button === 3 || e.button === 4) e.preventDefault(); });
api.onNav?.((dir) => navKey(dir));
$('#play').addEventListener('click', toggle);
$('#next').addEventListener('click', () => next());
$('#prev').addEventListener('click', prev);
$('#shuffle').addEventListener('click', () => { setShuffle(!P.shuffle); toast(L(P.shuffle ? 'Lecture aléatoire' : "Lecture dans l'ordre")); });
$('#repeat').addEventListener('click', cycleRepeat);
$('#p-cover').addEventListener('click', () => (npOpen() ? closeNP() : openNP()));
$('#np-cover').addEventListener('click', closeNP);
$('#queue-btn').addEventListener('click', () => setQueueOpen(!document.body.classList.contains('queue-open')));


// clear button of the search field: empties it and leaves the search results (focus stays in the field)
$('#search-clear').addEventListener('click', (e) => {
  e.preventDefault();
  clearTimeout(searchTimer);
  $('#search').value = '';
  $('#search').focus();
  if (query) { query = ''; render(); }
});
let searchTimer;
$('#search').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { query = e.target.value.trim(); closeNP(); render(); }, 140);
});
// keyboard in the search field: arrows move through the results (cards, tiles, track rows),
// Enter opens the highlighted one (a track is played)
let kIdx = -1;
const searchItems = () => (query ? [...view.querySelectorAll('.card, .genre-tile, .row[data-track]')] : []);
function paintKbd(items) {
  items.forEach((el, i) => el.classList.toggle('kbd', i === kIdx));
  items[kIdx]?.scrollIntoView({ block: 'nearest' });
}
$('#search').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
  // Enter right after typing: show the results of what is typed now (the debounce may be pending)
  if (e.key === 'Enter' && e.target.value.trim() !== query) { clearTimeout(searchTimer); query = e.target.value.trim(); closeNP(); render(); }
  const items = searchItems();
  if (!items.length) return;
  e.preventDefault();
  if (e.key === 'ArrowDown') { kIdx = Math.min(items.length - 1, kIdx + 1); return paintKbd(items); }
  if (e.key === 'ArrowUp') { kIdx = Math.max(0, kIdx - 1); return paintKbd(items); }
  const el = items[Math.max(0, kIdx)];
  if (el.matches('.row[data-track]')) playList(viewTracks, Math.max(0, viewTracks.indexOf(el.dataset.track)));
  else el.click();
});
// matched words of the query highlighted in the results (accent-insensitive, like the search)
function highlightResults() {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return;
  view.querySelectorAll('.card-title, .genre-tile h4, .row .tt').forEach((el) => {
    const text = el.textContent;
    // per-character normalisation keeps positions aligned with the original text
    const map = [];
    let flat = '';
    for (let i = 0; i < text.length; i++) { const n = norm(text[i]); for (const c of n) { flat += c; map.push(i); } }
    const marks = new Array(text.length).fill(false);
    for (const w of words) {
      let at = flat.indexOf(w);
      while (at !== -1) { for (let k = at; k < at + w.length; k++) marks[map[k]] = true; at = flat.indexOf(w, at + w.length); }
    }
    if (!marks.some(Boolean)) return;
    let html = '', open = false;
    for (let i = 0; i < text.length; i++) {
      if (marks[i] && !open) { html += '<mark>'; open = true; }
      if (!marks[i] && open) { html += '</mark>'; open = false; }
      html += esc(text[i]);
    }
    el.innerHTML = html + (open ? '</mark>' : '');
  });
}

// seek & volume bars (pointer drag)
let dragging = false;
function bindBar(el, onMove, onEnd) {
  const ratio = (e) => { const r = el.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId);
    el.classList.add('drag');
    onMove(ratio(e));
    const move = (ev) => onMove(ratio(ev));
    const up = (ev) => { el.classList.remove('drag'); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); onEnd?.(ratio(ev)); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  });
}
bindBar($('#seek'), (r) => { if (current()?._radio) return; dragging = true; paintProgress(r); $('#t-cur').textContent = fmtTime(r * (audio.duration || 0)); paintDur(r * (audio.duration || 0)); },
  (r) => { if (current()?._radio) return; dragging = false; if (audio.duration) audio.currentTime = r * audio.duration; });
let volume = store.get('volume', 0.8);
let muted = false;
// flash: briefly show the percentage bubble (wheel, keyboard, mute) — hover and drag show it via CSS
let volTipTimer = 0;
function setVolume(v, flash = false) {
  volume = Math.min(1, Math.max(0, v));
  for (const el of players) el.volume = muted ? 0 : volume * volume; // perceptual curve
  $('#vol-fill').style.width = volume * 100 + '%';
  $('#mute').classList.toggle('muted', muted || volume === 0);
  const tip = $('#vol-tip');
  tip.textContent = muted ? L('Muet') : `${Math.round(volume * 100)} %`;
  tip.style.left = volume * 100 + '%';
  if (flash) {
    $('#vol').classList.add('flash');
    clearTimeout(volTipTimer);
    volTipTimer = setTimeout(() => $('#vol').classList.remove('flash'), 1000);
  }
  store.set('volume', volume);
}
bindBar($('#vol'), (r) => { muted = false; setVolume(r); });
$('#mute').addEventListener('click', () => { muted = !muted; setVolume(volume, true); });
$('#vol').addEventListener('wheel', (e) => { e.preventDefault(); muted = false; setVolume(volume - Math.sign(e.deltaY) * 0.05, true); }, { passive: false });

document.addEventListener('keydown', (e) => {
  const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName);
  if ((e.ctrlKey && e.key.toLowerCase() === 'f')) { e.preventDefault(); $('#search').focus(); $('#search').select(); return; }
  if (e.key === 'Escape') {
    if (closePlMenu()) return;
    if (closeLightbox()) return;
    if (!typing && clearSelection()) return;
    if (npOpen()) return closeNP();
    if (query || typing) { $('#search').value = ''; query = ''; $('#search').blur(); return render(); }
  }
  if (typing) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && viewTracks.length && !npOpen()) {
    e.preventDefault();
    viewTracks.forEach((id) => sel.ids.add(id));
    sel.anchor = viewTracks[0];
    return paintSelection();
  }
  if (e.altKey && e.key === 'ArrowLeft') return back();
  if (e.altKey && e.key === 'ArrowRight') return forward();
  switch (e.key) {
    case ' ': e.preventDefault(); return toggle();
    case 'ArrowRight': if (e.ctrlKey) return next(); audio.currentTime += 10; return;
    case 'ArrowLeft': if (e.ctrlKey) return prev(); audio.currentTime -= 10; return;
    case 'ArrowUp': if (e.ctrlKey) { e.preventDefault(); setVolume(volume + 0.05, true); } else if (npOpen()) { e.preventDefault(); stepViz(-1); } return;
    case 'ArrowDown': if (e.ctrlKey) { e.preventDefault(); setVolume(volume - 0.05, true); } else if (npOpen()) { e.preventDefault(); stepViz(1); } return;
    case 's': case 'S': $('#shuffle').click(); return;
    case 'r': case 'R': return cycleRepeat();
    case 'm': case 'M': return $('#mute').click();
    case 'n': case 'N': return npOpen() ? closeNP() : openNP();
    case 'q': case 'Q': return setQueueOpen(!document.body.classList.contains('queue-open'));
    case 'p': case 'P': return api.mini && (miniOpen ? api.mini.close() : api.mini.open());
    case 'e': case 'E': return toggleEqPage();
  }
});

if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('play', () => audio.play());
  navigator.mediaSession.setActionHandler('pause', () => audio.pause());
  navigator.mediaSession.setActionHandler('nexttrack', () => next());
  navigator.mediaSession.setActionHandler('previoustrack', () => prev());
  navigator.mediaSession.setActionHandler('seekto', (d) => { audio.currentTime = d.seekTime; });
}

/* ================= scan progress & boot ================= */
api.onScanProgress(async (p) => {
  const el = $('#scan-status');
  if (p) {
    el.innerHTML = `<span class="spinner"></span>${p.total ? L('Analyse {done} / {total}', { done: nf.format(p.done), total: nf.format(p.total) }) : L('Recherche des fichiers…')}`;
    return;
  }
  el.innerHTML = '';
  const fresh = await api.getLibrary();
  const changed = fresh.tracks.length !== lib.tracks.length || fresh.roots.length !== lib.roots.length;
  lib = fresh;
  buildIndex();
  if (changed && route.view !== 'tracks') render(view.scrollTop);
});

const bootStart = performance.now();
(async function boot() {
  initQueueResize();
  // overlay scrollbars (z: below the now-playing overlay for the page and the queue, above it for its own column)
  overlayScrollbar(view, { z: 12 });
  overlayScrollbar($('#q-list'), { z: 12 });
  overlayScrollbar($('#np-info'), { z: 16 });
  bindScrollFade($('#np-info'));
  bindScrollFade($('#q-list'));
  // queue / history rows: a DOUBLE click plays (a single click near the remove button must not);
  // the play icon shown on hover in the number column plays with a single click
  const playRow = (row) => {
    if (row.dataset.hist) return playFromHistory(row.dataset.hist);
    const p = +row.dataset.p;
    if (p >= 0 && p < P.order.length) { P.pos = p; load(); }
  };
  $('#q-list').addEventListener('dblclick', (e) => {
    const row = e.target.closest('.q-row');
    if (row && !e.target.closest('button')) playRow(row);
  });
  $('#q-list').addEventListener('click', (e) => {
    const row = e.target.closest('.q-row');
    if (row && e.target.closest('.q-n .pl')) playRow(row);
  });
  bindSortable($('#q-list'), {
    rowSel: '.q-row', scroller: $('#q-list'), canDrag: () => qTab === 'queue',
    onDrop: (a, b) => moveInQueue(+a.dataset.p, +b.dataset.p),
  });
  api.setLang?.(getLang()); // the main process uses it for its dialogs
  setVolume(volume);
  setShuffle(P.shuffle, false);
  paintRepeat();
  const st = await api.lastfm.status();
  if (st.ok) lfStatus = st.data;
  await initPlaylists(api);
  lib = await api.getLibrary();
  buildIndex();
  initMini();
  initVisualizer();
  applyNav();
  applyScale();
  $('#eq-btn')?.addEventListener('click', toggleEqPage);
  paintEqBtn();
  if (api.cd) {
    api.cd.state().then((s) => applyCdState(s));
    api.cd.onState((s) => applyCdState(s, { announce: true }));
    api.cd.onProgress(onCdProgress);
  }
  api.discord?.setEnabled(store.get('discord', true));
  api.plays?.get().then((list) => { (list || []).forEach(countPlay); if (['albums', 'artists'].includes(route.view) && sortState[route.view]?.key === 'plays') render(view.scrollTop, false); });
  if (store.get('autoUpdate', true)) setTimeout(() => checkUpdates(false), 5000); // a little after the start, not to slow it down
  // restore last queue (paused)
  const s = store.get('session', null);
  if (s && s.queue?.length && s.queue.every((id) => byId.has(id))) {
    Object.assign(P, { queue: s.queue, order: s.order, pos: s.pos });
    const t = current();
    if (t) { load(false, { at: s.time || 0, restore: true }); setQueueOpen(store.get('queueOpen', false)); }
  }
  render();
  // files opened from Windows (K as the default player): at launch, and while the app is open
  if (api.opened) {
    api.opened.take().then(playOpened).catch(() => {});
    api.opened.onFiles(playOpened);
  }
  // splash: let the sigle play its entrance, then fade out
  const shown = performance.now() - bootStart;
  setTimeout(() => {
    const sp = $('#splash');
    sp.classList.add('out');
    setTimeout(() => sp.remove(), 800);
  }, Math.max(0, 1300 - shown));
})();
