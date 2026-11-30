// "Corriger l'album" dialog: search several sources, compare field by field,
// pick the cover, write only what was ticked. Works on ONE album at a time.
import { icon } from './icons.js';
import { t as L, locale } from './i18n.js';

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
    if (!state.results.length) { list.innerHTML = errs + `<p class="fix-empty">${L('Aucun résultat. Essayez une orthographe plus simple.')}</p>`; return; }
    list.innerHTML = errs + state.results.map((c, i) => `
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
    state.candidate = c;
    state.release = r.data;
    if (!state.cover || state.cover.kind !== 'keep') state.cover = c.cover ? { kind: 'url', url: c.cover } : state.cover;
    renderCompare();
  }

  function matchTracks(remote) {
    const local = album.tracks;
    const byNum = new Map(remote.map((r) => [`${r.disc || 1}-${r.track}`, r]));
    const byTitle = new Map(remote.map((r) => [norm(r.title), r]));
    const numbered = local.every((t) => t.track);
    return local.map((t, i) => (numbered && byNum.get(`${t.disc || 1}-${t.track}`)) || byTitle.get(norm(t.title)) || remote[i] || null);
  }

  function renderCompare() {
    const rel = state.release, c = state.candidate;
    const first = album.tracks[0];
    const albumFields = [
      ['album', L('Album'), album.title, rel.title],
      ['albumArtist', L("Artiste de l'album"), album.artist, rel.artist],
      ['year', L('Année'), album.year, rel.year],
      ['genre', L('Genre'), album.genres[0], rel.genre],
      ['label', L('Label'), first.label, rel.label],
    ].filter(([, , , next]) => next != null && next !== '');
    const matched = matchTracks(rel.tracks);
    const multiDisc = rel.discCount > 1;

    // a row is ticked by default only when we fill a blank — existing values stay unless you tick them
    const fieldRow = ([key, label, cur, next]) => {
      const same = exact(cur, next);
      const checked = !same && isMissing(cur);
      return `<label class="fix-row ${same ? 'same' : ''}">
        <input type="checkbox" data-field="${key}" ${checked ? 'checked' : ''} ${same ? 'disabled' : ''}>
        <span class="fix-k">${label}</span>
        <span class="fix-cur">${isMissing(cur) ? `<em>${L('vide')}</em>` : esc(cur)}</span>
        ${icon('arrowRight', 'fix-arrow')}
        ${same ? `<span class="fix-same">${L('Identique')}</span>` : `<input class="fix-next" data-value="${key}" value="${esc(next)}" spellcheck="false">`}
      </label>`;
    };
    const trackRow = (t, i) => {
      const r = matched[i];
      if (!r) return `<div class="fix-row same"><input type="checkbox" disabled><span class="fix-k">${t.track || '–'}</span><span class="fix-cur">${esc(t.title)}</span>${icon('arrowRight', 'fix-arrow')}<span class="fix-same">${L('Aucune correspondance')}</span></div>`;
      const titleMissing = t.title === baseName(t.path);
      const same = exact(t.title, r.title) && t.track === r.track && (!multiDisc || (t.disc || 1) === r.disc);
      const checked = !same && (titleMissing || !t.track);
      const durWarn = t.duration && r.duration && Math.abs(t.duration - r.duration) > 6
        ? `<span class="fix-warn" title="${L('Durée locale {local} / proposée {remote} : édition peut-être différente', { local: fmtTime(t.duration), remote: fmtTime(r.duration) })}">${fmtTime(t.duration)} ≠ ${fmtTime(r.duration)}</span>` : '';
      return `<label class="fix-row ${same ? 'same' : ''}">
        <input type="checkbox" data-track="${i}" ${checked ? 'checked' : ''} ${same ? 'disabled' : ''}>
        <span class="fix-k">${multiDisc ? `${r.disc}.` : ''}${r.track}</span>
        <span class="fix-cur">${t.track ? `${t.track}. ` : ''}${esc(t.title)}</span>
        ${icon('arrowRight', 'fix-arrow')}
        ${same ? `<span class="fix-same">${L('Identique')}</span>` : `<input class="fix-next" data-tvalue="${i}" value="${esc(r.title)}" spellcheck="false">`}
        ${durWarn}
      </label>`;
    };

    // cover choices: current, the chosen release, then every other cover found
    const covers = [];
    if (album.cover) covers.push({ kind: 'keep', src: thumb(album.cover), label: L('Actuelle') });
    if (c.cover) covers.push({ kind: 'url', url: c.cover, src: c.thumb || c.cover, label: SOURCES[c.source] });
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
      <div class="fix-chosen"><span class="fix-src fix-src-${c.source}">${SOURCES[c.source]}</span> ${esc(rel.title)} — ${esc(rel.artist || '')} ${rel.year ? `· ${rel.year}` : ''} · ${L('{n} titres', { n: rel.tracks.length })}</div>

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
        ${album.tracks.map(trackRow).join('')}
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
    body.addEventListener('input', updateFoot);
    updateFoot();
    body.scrollTop = 0;
    body.refreshFade?.();
  }

  function collect() {
    const fields = {};
    body.querySelectorAll('input[data-field]:checked').forEach((cb) => {
      fields[cb.dataset.field] = body.querySelector(`[data-value="${cb.dataset.field}"]`).value.trim();
    });
    const matched = matchTracks(state.release.tracks);
    const multiDisc = state.release.discCount > 1;
    const total = state.release.tracks.filter((r) => (r.disc || 1) === 1).length;
    const writes = album.tracks.map((t, i) => {
      const f = { ...fields };
      const cb = body.querySelector(`input[data-track="${i}"]`);
      if (cb?.checked && matched[i]) {
        f.title = body.querySelector(`[data-tvalue="${i}"]`).value.trim();
        f.track = matched[i].track;
        f.trackCount = multiDisc ? state.release.tracks.filter((r) => r.disc === matched[i].disc).length : total;
        if (multiDisc) { f.disc = matched[i].disc; f.discCount = state.release.discCount; }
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
      case 'back': state.release = null; return renderSearch();
      case 'cancel': return close();
      case 'apply': return apply();
      case 'restore': return restore();
      case 'all': case 'none':
        body.querySelectorAll('input[data-track]:not(:disabled)').forEach((cb) => { cb.checked = el.dataset.fix === 'all'; });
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
