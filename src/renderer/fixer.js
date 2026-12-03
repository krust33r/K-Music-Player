// "Corriger l'album" dialog: search several sources, compare field by field,
// pick the cover, write only what was ticked. Works on ONE album at a time.
import { icon } from './icons.js';
import { t as L, locale } from './i18n.js';
import { matchTracks as pairTracks, analyse, SURE } from './trackmatch.js';

const SOURCES = { musicbrainz: 'MusicBrainz', itunes: 'Apple Music', deezer: 'Deezer' };
const UNKNOWN = new Set(['', 'album inconnu', 'artiste inconnu', 'artistes divers', 'unknown album', 'unknown artist', 'various artists']);
const exact = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
const norm = (s) => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const isMissing = (v) => v == null || UNKNOWN.has(String(v).trim().toLowerCase());
const baseName = (p) => p.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');

let onProgress = null;      // progress callback of the dialog currently writing
let progressBound = false;  // the IPC listener is registered only once

export function openFixer(album, ctx) {
  const { api, esc, thumb, toast, fmtTime, onDone } = ctx;
  if (!progressBound) { api.fix.onProgress((p) => onProgress?.(p)); progressBound = true; }
  const paths = album.tracks.map((t) => t.path);
  const state = { results: [], errors: {}, release: null, candidate: null, cover: album.cover ? { kind: 'keep' } : null, busy: false };

  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal fix" role="dialog" aria-label="${L("Corriger l'album")}">
    <header class="fix-head">
      <div class="fix-art">${album.cover ? `<img src="${thumb(album.cover)}" alt="">` : ''}</div>
      <div class="fix-titles">
        <div class="eyebrow">${L("Corriger l'album")}</div>
        <h2>${esc(album.title)}</h2>
        <p>${esc(album.artist)} · ${L('{n} fichiers', { n: album.tracks.length })}</p>
      </div>
      <button class="icon-btn fix-close" title="${L('Fermer (Échap)')}">${icon('x')}</button>
    </header>
    <div class="fix-restore" hidden></div>
    <div class="fix-body scroll-fade"></div>
    <footer class="fix-foot"></footer>
  </div>`;
  document.body.appendChild(back);
  requestAnimationFrame(() => back.classList.add('open'));
  const $ = (s) => back.querySelector(s);
  const body = $('.fix-body'), foot = $('.fix-foot');

  let osb = null; // overlay scrollbar of the dialog body
  const close = () => {
    if (state.busy) return;
    back.classList.remove('open');
    osb?.destroy();
    document.removeEventListener('keydown', onKey, true);
    setTimeout(() => back.remove(), 250);
  };
  // capture phase + stopImmediatePropagation: the app's own shortcuts (space, Escape…) stay off while the dialog is open
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); return; }
    if (!/INPUT|TEXTAREA/.test(e.target.tagName)) e.stopImmediatePropagation();
  };
  document.addEventListener('keydown', onKey, true);
  $('.fix-close').addEventListener('click', close);
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });

  // ---- restore banner (last correction of THIS album) ----
  api.fix.backup(paths).then((r) => {
    if (!r.ok || !r.data) return;
    const el = $('.fix-restore');
    const when = new Date(r.data.created).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
    el.hidden = false;
    el.innerHTML = `${icon('refresh')}<span>${L("Une sauvegarde d'avant la dernière correction existe ({when}).", { when })}</span><button class="btn small" data-fix="restore">${L('Restaurer')}</button>`;
  });

  /* ======================= step 1: search ======================= */
  function renderSearch() {
    body.innerHTML = `
      <form class="fix-search">
        <label><span>${L('Artiste')}</span><input name="artist" value="${esc(isMissing(album.artist) ? '' : album.artist)}" spellcheck="false"></label>
        <label><span>${L('Album')}</span><input name="album" value="${esc(isMissing(album.title) ? '' : album.title)}" spellcheck="false"></label>
        <button class="btn primary" type="submit">${icon('search')} ${L('Rechercher')}</button>
      </form>
      <div class="fix-results"></div>`;
    foot.innerHTML = `<span class="fix-note">${L("Rien n'est modifié tant que vous n'avez pas validé.")}</span>`;
    $('.fix-search').addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
    if (state.results.length) paintResults(); else runSearch();
  }

  async function runSearch() {
    const f = $('.fix-search');
    const list = $('.fix-results');
    list.innerHTML = `<div class="fix-loading"><span class="spinner"></span>${L('Recherche sur MusicBrainz, Apple Music et Deezer…')}</div>`;
    const r = await api.fix.search(f.artist.value.trim(), f.album.value.trim());
    if (!r.ok) { list.innerHTML = `<p class="fix-empty">${esc(r.error)}</p>`; return; }
    state.results = rank(r.data.results);
    state.errors = r.data.errors;
    paintResults();
  }

  // closest matches first: same track count, similar title
  function rank(results) {
    const wantTitle = norm(album.title), n = album.tracks.length;
    const scored = results.map((c) => {
      let s = 0;
      if (norm(c.title) === wantTitle) s += 3; else if (norm(c.title).includes(wantTitle) || wantTitle.includes(norm(c.title))) s += 1;
      if (norm(c.artist) === norm(album.artist)) s += 2;
      if (c.trackCount === n) s += 2;
      return { ...c, _s: s };
    }).sort((a, b) => b._s - a._s);
    // round-robin by source (each source keeps its own order), so the top of the list mixes sources
    const bySource = {};
    scored.forEach((c) => (bySource[c.source] ||= []).push(c));
    const out = [];
    while (out.length < scored.length) for (const list of Object.values(bySource)) if (list.length) out.push(list.shift());
    return out;
  }

  function paintResults() {
    const list = $('.fix-results');
    if (!list) return;
    const errs = Object.entries(state.errors).map(([k, v]) => `<p class="fix-err">${L('{source} indisponible : {error}', { source: SOURCES[k], error: esc(v) })}</p>`).join('');
    // manual entry, always first: when no database has the album (or nothing useful)
    const manual = `<button class="fix-cand fix-manual" data-fix="manual">
        <span class="fix-cand-art">${icon('pencil')}</span>
        <span class="fix-cand-t"><b>${L('Saisie manuelle')}</b><span>${L('Corriger les tags vous-même, sans base de données')}</span><span class="fix-cand-meta">${L('Pochette, album, artiste, année, genre, label et titres')}</span></span>
        <span class="fix-src">${L('Manuel')}</span>
      </button>`;
    const auto = `<button class="fix-cand fix-auto-card" data-fix="auto" ${state.results.length ? '' : 'disabled'}>
        <span class="fix-cand-art">${icon('wand')}</span>
        <span class="fix-cand-t"><b>${L('Correction automatique')}</b><span>${L('Choisit l’édition qui correspond à vos fichiers et combine le meilleur de chaque base')}</span><span class="fix-cand-meta">${L('Un récapitulatif vous permet de tout vérifier avant d’appliquer')}</span></span>
        <span class="fix-src">${L('Auto')}</span>
      </button>`;
    if (!state.results.length) { list.innerHTML = auto + manual + errs + `<p class="fix-empty">${L('Aucun résultat. Essayez une orthographe plus simple.')}</p>`; body.refreshFade?.(); return; }
    list.innerHTML = auto + manual + errs + state.results.map((c, i) => `
      <button class="fix-cand" data-cand="${i}">
        <span class="fix-cand-art">${c.thumb ? `<img src="${esc(c.thumb)}" alt="" loading="lazy">` : ''}</span>
        <span class="fix-cand-t">
          <b>${esc(c.title)}</b>
          <span>${esc(c.artist || '')}</span>
          <span class="fix-cand-meta">${[c.year, c.trackCount && L(c.trackCount === 1 ? '{n} titre' : '{n} titres', { n: c.trackCount }), c.type, c.format, c.country, c.label].filter(Boolean).map(esc).join(' · ')}</span>
        </span>
        <span class="fix-src fix-src-${c.source}">${SOURCES[c.source]}</span>
        ${c.trackCount === album.tracks.length ? `<span class="fix-match" title="${L('Même nombre de titres')}">` + icon('tracks') + '</span>' : ''}
      </button>`).join('');
    // hide broken thumbnails (e.g. releases without cover on Cover Art Archive)
    list.querySelectorAll('img').forEach((img) => img.addEventListener('error', () => img.remove()));
    body.refreshFade?.();
  }

  /* ======================= step 2: compare ======================= */
  async function pickCandidate(i) {
    const c = state.results[i];
    body.innerHTML = `<div class="fix-loading"><span class="spinner"></span>${L('Chargement de « {title} » depuis {source}…', { title: esc(c.title), source: SOURCES[c.source] })}</div>`;
    const r = await api.fix.release(c.source, c.id);
    if (!r.ok) { toast(r.error); renderSearch(); return; }
    state.manual = false;
    state.auto = null;
    state.candidate = c;
    state.release = r.data;
    if (!state.cover || state.cover.kind !== 'keep') state.cover = c.cover ? { kind: 'url', url: c.cover } : state.cover;
    renderCompare();
  }

  /* ---- automatic correction ----
     1. the plausible results (title / artist close) are loaded: up to 4 MusicBrainz, 2 Apple Music,
        2 Deezer (MusicBrainz one at a time, as it asks);
     2. each edition is rated by how well YOUR files pair with its tracks (duration, title) and by
        its track count: the edition you actually have wins (16 tracks Japanese, Deluxe...);
     3. the fields come from the best editions, each from the source best at it: titles, numbers
        and label from the winner (MusicBrainz first), the year of the ORIGINAL release, the genre
        from Apple Music / Deezer (MusicBrainz has few), the largest cover;
     4. the usual comparison opens, filled in, with the confidence and where each value comes from. */
  async function runAuto() {
    const n = album.tracks.length;
    const quota = { musicbrainz: 4, itunes: 2, deezer: 2 };
    const pool = [...state.results].filter((c) => c._s >= 3).sort((a, b) => b._s - a._s)
      .filter((c) => quota[c.source]-- > 0);
    const list = $('.fix-results');
    if (!pool.length) { toast(L('Aucun résultat assez proche pour une correction automatique.')); return; }
    let done = 0;
    const progress = () => { list.innerHTML = `<div class="fix-loading"><span class="spinner"></span>${L('Analyse de {n} résultats… ({done}/{n})', { n: pool.length, done })}</div>`; };
    progress();
    const load = async (c) => { const r = await api.fix.release(c.source, c.id); done++; progress(); return r.ok ? { c, rel: r.data } : null; };
    const mbs = pool.filter((c) => c.source === 'musicbrainz'), others = pool.filter((c) => c.source !== 'musicbrainz');
    const loading = Promise.all(others.map(load));
    const loaded = [];
    for (const c of mbs) { loaded.push(await load(c)); await new Promise((r) => setTimeout(r, 1100)); }
    loaded.push(...await loading);
    // rating: share of your files that pair well, a different track count costs a little
    const rated = loaded.filter((x) => x && x.rel.tracks?.length).map((x) => {
      const pairs = pairTracks(album.tracks, x.rel.tracks);
      const fit = pairs.reduce((sum, p) => sum + (p ? Math.min(p.score, 2.2) / 2.2 : 0), 0) / n;
      const unmatched = pairs.filter((p) => !p).length;
      const countCost = x.rel.tracks.length === n ? 0 : Math.min(0.3, (Math.abs(x.rel.tracks.length - n) / n) * 0.5);
      return { ...x, fit, unmatched, total: fit - countCost + (x.c._s / 7) * 0.1 + (x.c.source === 'musicbrainz' ? 0.03 : 0) };
    }).sort((a, b) => b.total - a.total);
    const best = rated[0];
    if (!best || best.fit < 0.5) { toast(L('Aucune édition ne correspond assez à vos fichiers : choisissez un résultat ou passez en saisie manuelle.')); paintResults(); return; }
    // the editions close to the best one lend their fields
    const good = rated.filter((x) => x.fit >= 0.5 && x.total >= best.total - 0.2);
    const from = (order, get) => { for (const src of order) for (const x of good) if (x.c.source === src && get(x.rel)) return [get(x.rel), x.c.source]; return [null, null]; };
    const used = {};
    const merged = { ...best.rel };
    const mbYears = good.filter((x) => x.c.source === 'musicbrainz' && x.rel.year).map((x) => x.rel.year);
    const anyYears = good.filter((x) => x.rel.year).map((x) => x.rel.year);
    if (mbYears.length || anyYears.length) { merged.year = Math.min(...(mbYears.length ? mbYears : anyYears)); used.year = mbYears.length ? 'musicbrainz' : best.c.source; }
    [merged.genre, used.genre] = from(['itunes', 'deezer', 'musicbrainz'], (r) => r.genre);
    [merged.label, used.label] = from(['musicbrainz', 'deezer', 'itunes'], (r) => r.label);
    used.tracks = best.c.source;
    // the largest cover among the good editions (each one probed)
    const probe = (url) => new Promise((res) => {
      const img = new Image(), t = setTimeout(() => res(null), 8000);
      img.onload = () => { clearTimeout(t); const ratio = img.naturalWidth / img.naturalHeight; res(ratio > 0.9 && ratio < 1.1 ? { url, w: img.naturalWidth } : null); };
      img.onerror = () => { clearTimeout(t); res(null); };
      img.src = url;
    });
    const covers = (await Promise.all(good.filter((x) => x.c.cover).map(async (x) => ({ ...(await probe(x.c.cover)), source: x.c.source })))).filter((x) => x.url);
    const cover = covers.sort((a, b) => b.w - a.w)[0];
    state.manual = false;
    state.candidate = best.c;
    state.release = merged;
    state.auto = {
      sure: best.fit >= 0.85 && best.unmatched === 0,
      used, cover: cover ? { source: cover.source, w: cover.w } : null,
    };
    // the album has no cover: the best one is chosen; otherwise yours stays (the new one is offered)
    if (cover && !album.cover) state.cover = { kind: 'url', url: cover.url };
    if (cover) state.autoCover = cover.url;
    renderCompare();
  }

  // manual entry: the "release" is the album as it is; every field is then edited by hand
  function pickManual() {
    state.manual = true;
    state.auto = null;
    state.candidate = { source: 'manual' };
    const first = album.tracks[0];
    state.release = {
      title: album.title, artist: album.artist, year: album.year, genre: album.genres[0], label: first.label,
      tracks: album.tracks.map((t) => ({ title: t.title, track: t.track, disc: t.disc || 1, duration: t.duration })),
      discCount: Math.max(1, ...album.tracks.map((t) => t.disc || 1)),
    };
    renderCompare();
  }

  // each file paired with a track of the release by its content (duration, title), not its
  // number (trackmatch.js); kept in state.pairs with the confidence of each pairing
  function matchTracks(remote) {
    state.pairs = state.manual
      ? album.tracks.map((_, i) => ({ r: remote[i], score: 9 })) // the album itself, track by track
      : pairTracks(album.tracks, remote);
    return state.pairs.map((p) => p?.r || null);
  }
  // "7", or "2-07" on a multi-disc album
  const numStr = (disc, track, multi) => (!track ? '' : multi ? `${disc || '?'}-${String(track).padStart(2, '0')}` : String(track));

  function renderCompare() {
    const rel = state.release, c = state.candidate;
    const first = album.tracks[0];
    const albumFields = [
      ['album', L('Album'), album.title, rel.title],
      ['albumArtist', L("Artiste de l'album"), album.artist, rel.artist],
      ['year', L('Année'), album.year, rel.year],
      ['genre', L('Genre'), album.genres[0], rel.genre],
      ['label', L('Label'), first.label, rel.label],
    ].map(([k, label, cur, next]) => [k, label, cur, next != null && next !== '' ? next : (isMissing(cur) ? '' : cur)]); // nothing proposed: the current value, to edit by hand
    const matched = matchTracks(rel.tracks);
    const multiDisc = rel.discCount > 1;

    // a row is ticked by default only when we fill a blank — existing values stay unless you tick them
    const fieldRow = ([key, label, cur, next]) => {
      const same = exact(cur, next);
      const checked = !same && isMissing(cur);
      return `<label class="fix-row ${same ? 'same' : ''}">
        <input type="checkbox" data-field="${key}" ${checked ? 'checked' : ''}>
        <span class="fix-k">${label}</span>
        <span class="fix-cur">${isMissing(cur) ? `<em>${L('vide')}</em>` : esc(cur)}</span>
        ${icon('arrowRight', 'fix-arrow')}
        <input class="fix-next" data-value="${key}" value="${esc(next ?? '')}" spellcheck="false" placeholder="${same ? L('Identique') : ''}">
      </label>`;
    };
    // a track: its number (and disc) and its title, each with its own tick. The number is ticked
    // by default when the pairing is sure and the file's number is missing or different (a
    // track in the wrong order); the title when the file has none (only its file name).
    const info = analyse(album.tracks, rel.tracks, state.pairs, multiDisc);
    const trackRow = (i) => {
      const t = album.tracks[i], p = state.pairs[i], r = p?.r;
      const curNum = numStr(t.disc, t.track, multiDisc);
      const newNum = r ? numStr(r.disc, r.track, multiDisc) : curNum;
      const numSame = !r || (t.track === r.track && (!multiDisc || (t.disc || 1) === r.disc));
      const titleNext = r ? r.title : t.title;
      const titleSame = exact(t.title, titleNext);
      const numChecked = !!r && !numSame && p.score >= SURE;
      const titleChecked = !!r && !titleSame && t.title === baseName(t.path);
      const moved = !!r && !!t.track && !numSame;
      const warn = !r ? `<span class="fix-warn">${L('Aucune correspondance')}</span>`
        : t.duration && r.duration && Math.abs(t.duration - r.duration) > 6
          ? `<span class="fix-warn" title="${L('Durée locale {local} / proposée {remote} : édition peut-être différente', { local: fmtTime(t.duration), remote: fmtTime(r.duration) })}">${fmtTime(t.duration)} ≠ ${fmtTime(r.duration)}</span>` : '';
      return `<div class="fix-row fix-trow ${numSame && titleSame ? 'same' : ''} ${moved ? 'moved' : ''}">
        <input type="checkbox" data-tnum-cb="${i}" ${numChecked ? 'checked' : ''} title="${L('Corriger le numéro')}">
        <span class="fix-num"><span class="fix-numcur" title="${L('Numéro actuel')}">${curNum || '–'}</span>${icon('arrowRight', 'fix-arrow')}<input class="fix-numnext" data-tnum="${i}" value="${newNum}" spellcheck="false" title="${multiDisc ? L('Disque-piste, par exemple 2-07') : L('Numéro de piste')}"></span>
        <input type="checkbox" data-track="${i}" ${titleChecked ? 'checked' : ''} title="${L('Corriger le titre')}">
        <span class="fix-cur">${esc(t.title)}</span>
        ${icon('arrowRight', 'fix-arrow')}
        <input class="fix-next" data-tvalue="${i}" value="${esc(titleNext)}" spellcheck="false">
        ${warn}
      </div>`;
    };
    // rows in the order the release gives (the order the album will have), unpaired files last
    const order = album.tracks.map((_, i) => i).sort((a, b) => {
      const ra = state.pairs[a]?.r, rb = state.pairs[b]?.r;
      if (!ra || !rb) return (!ra) - (!rb) || a - b;
      return (ra.disc || 1) - (rb.disc || 1) || ra.track - rb.track;
    });
    const missingNum = album.tracks.filter((t, i) => state.pairs[i] && !t.track).length;
    const notes = [];
    if (info.moved.length) notes.push(`<p class="fix-info">${L(info.moved.length > 1 ? '{n} pistes semblent dans le mauvais ordre : leur numéro est proposé à la correction.' : '{n} piste semble dans le mauvais ordre : son numéro est proposé à la correction.', { n: info.moved.length })}</p>`);
    if (missingNum) notes.push(`<p class="fix-info">${L(missingNum > 1 ? '{n} pistes sans numéro : il est proposé.' : '{n} piste sans numéro : il est proposé.', { n: missingNum })}</p>`);
    if (!state.manual && (info.otherEdition || info.countDiff)) {
      const parts = [];
      if (info.countDiff) parts.push(L('Ce résultat compte {remote} titres, votre album {local}.', { remote: rel.tracks.length, local: album.tracks.length }));
      if (info.otherEdition) parts.push(L("Plusieurs durées ou titres ne correspondent pas : c'est peut-être une autre édition, essayez un autre résultat."));
      notes.push(`<p class="fix-alert">${parts.join(' ')}</p>`);
    }

    // cover choices: current, the chosen release, then every other cover found
    const covers = [];
    if (album.cover) covers.push({ kind: 'keep', src: thumb(album.cover), label: L('Actuelle') });
    if (c.cover) covers.push({ kind: 'url', url: c.cover, src: c.thumb || c.cover, label: SOURCES[c.source] });
    if (state.auto?.cover && state.autoCover && state.autoCover !== c.cover) covers.push({ kind: 'url', url: state.autoCover, src: state.autoCover, label: SOURCES[state.auto.cover.source] });
    const seen = new Set(covers.map((x) => x.url));
    for (const o of state.results) {
      if (o.cover && !seen.has(o.cover) && o._s >= 3) { seen.add(o.cover); covers.push({ kind: 'url', url: o.cover, src: o.thumb || o.cover, label: SOURCES[o.source] }); }
      if (covers.length >= 9) break;
    }
    if (state.cover?.kind === 'file') covers.push({ kind: 'file', file: state.cover.file, src: state.cover.preview, label: L('Fichier') });
    state.coverChoices = covers;
    const isSel = (x) => !!state.cover && x.kind === state.cover.kind && (x.kind === 'keep' || (x.kind === 'url' ? x.url === state.cover.url : x.file === state.cover.file));

    body.innerHTML = `
      <button class="fix-back" data-fix="back">${icon('back')} ${L('Autres résultats')}</button>
      ${state.auto ? `<div class="fix-autohead">
        <span class="fix-src fix-src-auto">${L('Auto')}</span>
        <span class="fix-conf ${state.auto.sure ? 'sure' : 'check'}">${state.auto.sure ? L('Sûr') : L('À vérifier')}</span>
        <span>${state.auto.sure ? L('Toutes vos pistes correspondent à cette édition.') : L('Une partie seulement de vos pistes correspond : vérifiez avant d’appliquer.')}</span>
      </div>
      <p class="fix-autosrc">${[
        L('Titres et numéros : {s}', { s: SOURCES[state.auto.used.tracks] }),
        state.auto.used.year && L('Année (sortie originale) : {s}', { s: SOURCES[state.auto.used.year] }),
        state.auto.used.genre && L('Genre : {s}', { s: SOURCES[state.auto.used.genre] }),
        state.auto.used.label && L('Label : {s}', { s: SOURCES[state.auto.used.label] }),
        state.auto.cover && L('Pochette : {s} {w}×{w}', { s: SOURCES[state.auto.cover.source], w: state.auto.cover.w }),
      ].filter(Boolean).join(' · ')}</p>` : ''}
      <div class="fix-chosen">${state.manual ? `<span class="fix-src">${L('Manuel')}</span> ${L('Modifiez les champs voulus : chaque ligne modifiée est cochée.')}`
        : `<span class="fix-src fix-src-${c.source}">${SOURCES[c.source]}</span> ${esc(rel.title)} — ${esc(rel.artist || '')} ${rel.year ? `· ${rel.year}` : ''} · ${L('{n} titres', { n: rel.tracks.length })}`}</div>

      <section class="fix-sec">
        <h3>${L('Pochette')}</h3>
        <div class="fix-covers">
          ${covers.map((x, i) => `<button class="fix-cover ${isSel(x) ? 'sel' : ''}" data-cover="${i}">
            <img src="${esc(x.src)}" alt="" data-full="${esc(x.url || '')}"><span class="fix-cover-l">${esc(x.label)}<i class="fix-res"></i></span></button>`).join('')}
          <button class="fix-cover add" data-fix="file">${icon('folderPlus')}<span class="fix-cover-l">${L('Choisir un fichier…')}</span></button>
        </div>
      </section>

      <section class="fix-sec">
        <h3>${L('Album')}</h3>
        ${albumFields.map(fieldRow).join('')}
      </section>

      <section class="fix-sec">
        <h3>${L('Titres')} <span class="fix-bulk"><button data-fix="all">${L('Tout cocher')}</button><button data-fix="none">${L('Tout décocher')}</button></span></h3>
        ${notes.join('')}
        <div class="fix-thead"><span></span><span>${L('N°')}</span><span></span><span>${L('Titre actuel → proposé')}</span></div>
        ${order.map(trackRow).join('')}
      </section>`;

    // show the real resolution of each cover
    body.querySelectorAll('.fix-cover img').forEach((img) => {
      const res = img.parentElement.querySelector('.fix-res');
      const full = img.dataset.full;
      const probe = full ? new Image() : img;
      const show = () => { if (probe.naturalWidth) res.textContent = `${probe.naturalWidth}×${probe.naturalHeight}`; };
      if (full) { probe.onload = show; probe.src = full; } else if (img.complete) show(); else img.addEventListener('load', show);
      img.addEventListener('error', () => img.parentElement.classList.add('broken'));
    });
    body.addEventListener('change', updateFoot);
    body.addEventListener('input', (e) => {
      const row = e.target.closest('.fix-row');
      const cb = e.target.dataset.tnum != null ? row?.querySelector('[data-tnum-cb]')
        : e.target.classList.contains('fix-next') ? row?.querySelector('input[type=checkbox]:not([data-tnum-cb])') : null;
      if (cb) cb.checked = true; // edited: ticked
      updateFoot();
    });
    updateFoot();
    body.scrollTop = 0;
    body.refreshFade?.();
  }

  function collect() {
    const fields = {};
    body.querySelectorAll('input[data-field]:checked').forEach((cb) => {
      fields[cb.dataset.field] = body.querySelector(`[data-value="${cb.dataset.field}"]`).value.trim();
    });
    const rel = state.release;
    const multiDisc = rel.discCount > 1;
    const total = rel.tracks.filter((r) => (r.disc || 1) === 1).length;
    const writes = album.tracks.map((t, i) => {
      const f = { ...fields };
      if (body.querySelector(`input[data-track="${i}"]`)?.checked) f.title = body.querySelector(`[data-tvalue="${i}"]`).value.trim();
      if (body.querySelector(`input[data-tnum-cb="${i}"]`)?.checked) {
        // "7" or "2-07" (disc-track)
        const v = body.querySelector(`[data-tnum="${i}"]`).value.trim();
        const dt = v.match(/^(\d+)\s*[-./:]\s*(\d+)$/), only = /^\d+$/.test(v);
        const r = state.pairs?.[i]?.r;
        const disc = dt ? +dt[1] : only && multiDisc ? (r?.disc || t.disc || 1) : null;
        const track = dt ? +dt[2] : only ? +v : 0;
        if (track > 0) {
          f.track = track;
          if (!state.manual) f.trackCount = multiDisc ? rel.tracks.filter((x) => (x.disc || 1) === (disc || 1)).length : total;
          if (disc) { f.disc = disc; if (!state.manual && multiDisc) f.discCount = rel.discCount; }
        }
      }
      return { path: t.path, fields: f };
    });
    const cover = state.cover && state.cover.kind !== 'keep' ? (state.cover.kind === 'url' ? { url: state.cover.url } : { file: state.cover.file }) : null;
    return { writes, cover };
  }

  function updateFoot() {
    if (!state.release) return;
    const { writes, cover } = collect();
    const nFields = writes.reduce((s, w) => s + Object.keys(w.fields).length, 0);
    const nFiles = writes.filter((w) => Object.keys(w.fields).length || cover).length;
    const parts = [];
    if (nFields) parts.push(L(nFields > 1 ? '{n} champs' : '{n} champ', { n: nFields }));
    if (cover) parts.push(L('la pochette'));
    foot.innerHTML = `
      <span class="fix-note">${parts.length ? L(nFiles > 1 ? "{what} sur {n} fichiers. Une sauvegarde est faite avant l'écriture." : "{what} sur {n} fichier. Une sauvegarde est faite avant l'écriture.", { what: parts.join(L(' et ')), n: nFiles }) : L('Cochez ce que vous voulez corriger.')}</span>
      <button class="btn" data-fix="cancel">${L('Annuler')}</button>
      <button class="btn primary" data-fix="apply" ${parts.length ? '' : 'disabled'}>${icon('check')} ${L('Appliquer')}</button>`;
  }

  async function apply() {
    const { writes, cover } = collect();
    state.busy = true;
    const btn = foot.querySelector('[data-fix="apply"]');
    btn.disabled = true;
    onProgress = (p) => { btn.innerHTML = `<span class="spinner"></span> ${p.done} / ${p.total}`; };
    btn.innerHTML = `<span class="spinner"></span> ${L('Écriture…')}`;
    const r = await api.fix.apply(writes.filter((w) => Object.keys(w.fields).length || cover), cover);
    onProgress = null;
    state.busy = false;
    if (!r.ok) { toast(r.error); updateFoot(); return; }
    if (r.data.errors.length) toast(L('{n} fichier(s) non modifié(s)', { n: r.data.errors.length }));
    else toast(L('Album corrigé'));
    onDone(r.data.library, paths[0]);
    close();
  }

  async function restore() {
    if (!confirm(L("Restaurer les tags et la pochette tels qu'ils étaient avant la dernière correction de cet album ?"))) return;
    state.busy = true;
    const r = await api.fix.restore(paths);
    state.busy = false;
    if (!r.ok) { toast(r.error); return; }
    toast(L('Album restauré'));
    onDone(r.data.library, paths[0]);
    close();
  }

  // ---- clicks inside the dialog ----
  back.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-cand],[data-cover],[data-fix]');
    if (!el) return;
    e.preventDefault();
    if (el.dataset.cand) return pickCandidate(+el.dataset.cand);
    if (el.dataset.cover) {
      const x = state.coverChoices[+el.dataset.cover];
      state.cover = x.kind === 'keep' ? { kind: 'keep' } : x.kind === 'url' ? { kind: 'url', url: x.url } : { kind: 'file', file: x.file, preview: x.src };
      body.querySelectorAll('.fix-cover').forEach((b) => b.classList.toggle('sel', b === el));
      return updateFoot();
    }
    switch (el.dataset.fix) {
      case 'back': state.release = null; state.manual = false; state.auto = null; return renderSearch();
      case 'manual': return pickManual();
      case 'auto': return runAuto();
      case 'cancel': return close();
      case 'apply': return apply();
      case 'restore': return restore();
      case 'all': case 'none':
        body.querySelectorAll('input[data-track], input[data-tnum-cb]').forEach((cb) => { cb.checked = el.dataset.fix === 'all'; });
        return updateFoot();
      case 'file': {
        const r = await api.fix.pickCover();
        if (r.ok && r.data) { state.cover = { kind: 'file', file: r.data.file, preview: r.data.preview }; renderCompare(); }
        return;
      }
    }
  });

  ctx.bindScrollFade?.(body);
  osb = ctx.overlayScrollbar?.(body, { z: 71 }); // above the dialog (z 70)
  renderSearch();
}
