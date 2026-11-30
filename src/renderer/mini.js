// Mini player window: cover, title, transport buttons, progress. Everything it shows comes from the
// main window (state relayed by the main process); its buttons send commands back the same way.
import { icon } from './icons.js';

const api = window.kmp;
const $ = (s) => document.querySelector(s);
let st = null, at = 0; // last state, and when it arrived (to move the progress bar between updates)

$('#m-prev').innerHTML = icon('prev');
$('#m-next').innerHTML = icon('next');
$('#m-restore').innerHTML = icon('restoreMain');
$('#m-close').innerHTML = icon('x');

function setTip(el, text) { el.title = text || ''; el.setAttribute('aria-label', text || ''); }

api.mini.onState((s) => {
  st = s;
  at = performance.now();
  if (!s) { $('#m-title').textContent = '—'; $('#m-artist').textContent = ''; return; }
  document.documentElement.style.setProperty('--accent', s.accent || '#c6ff1a');
  $('#m-art').style.backgroundImage = s.cover ? `url("${s.cover}")` : '';
  $('#m-art').classList.toggle('none', !s.cover);
  $('#m-title').textContent = s.title;
  $('#m-artist').textContent = s.artist;
  $('#m-play').innerHTML = icon(s.playing ? 'pause' : 'play', 'solid');
  document.body.classList.toggle('playing', s.playing);
  const tips = s.tips || {};
  setTip($('#m-prev'), tips.prev);
  setTip($('#m-next'), tips.next);
  setTip($('#m-play'), s.playing ? tips.pause : tips.play);
  setTip($('#m-restore'), tips.restore);
  setTip($('#m-close'), tips.close);
  document.title = `${s.title} — ${s.artist}`;
});

// progress: from the last known position, moving on while playing
(function paint() {
  if (st && st.duration) {
    const t = st.time + (st.playing ? (performance.now() - at) / 1000 : 0);
    $('#m-fill').style.width = `${Math.min(100, (t / st.duration) * 100)}%`;
  }
  requestAnimationFrame(paint);
})();

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-c]');
  if (b) api.mini.cmd(b.dataset.c);
});
$('#m-restore').addEventListener('click', () => api.mini.restore());
$('#m-art').addEventListener('click', () => api.mini.restore());
$('#m-close').addEventListener('click', () => api.mini.close());
$('#m-bar').addEventListener('click', (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  api.mini.cmd('seek', Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
});
document.addEventListener('keydown', (e) => {
  if (e.key === ' ') { e.preventDefault(); api.mini.cmd('toggle'); }
  if (e.key === 'Escape') api.mini.restore();
});
api.mini.cmd('sync'); // ask the main window for the current state
