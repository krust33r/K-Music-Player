// Custom tooltips in the app's style, replacing the native "title" bubbles.
// Any element with a title works as before; a trailing "(...)" in the title
// becomes a lime shortcut chip:  title="Lecture (Espace)"  ->  Lecture [Espace]
import { icon } from './icons.js';

const SHOW_DELAY = 450;   // first tooltip
const SWITCH_DELAY = 60;  // moving from one tooltip to the next
const GAP = 8;            // distance to the element (S)
const EDGE = 8;           // min distance to the window edge

let tip, target = null, timer = 0, lastHide = 0;

function ensureTip() {
  if (tip) return tip;
  tip = document.createElement('div');
  tip.className = 'tip';
  tip.setAttribute('role', 'tooltip');
  document.body.appendChild(tip);
  return tip;
}

// the native tooltip is suppressed by moving "title" into data-tip
function adopt(el) {
  const t = el.getAttribute('title');
  if (t) { el.dataset.tip = t; el.removeAttribute('title'); if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', t); }
  return el.dataset.tip;
}

function content(text) {
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const m = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(text);
  if (!m) return `<span>${esc(text)}</span>`;
  // arrow characters are too small to read in a chip: draw them with icons
  const arrows = (s) => esc(s).replace(/←/g, icon('arrowLeft')).replace(/→/g, icon('arrowRight'));
  const keys = m[2].split(/,\s*/).map((k) => `<kbd>${arrows(k)}</kbd>`).join('');
  return `<span>${esc(m[1])}</span>${keys}`;
}

function place(el) {
  // data-tip-anchor: the bubble points at a part of the element (e.g. the bar of a decade column)
  const anchor = (el.dataset.tipAnchor && el.querySelector(el.dataset.tipAnchor)) || el;
  const r = anchor.getBoundingClientRect();
  const t = tip.getBoundingClientRect();
  // above by default, below when there is no room (e.g. title bar)
  let top = r.top - t.height - GAP, side = 'top';
  if (top < EDGE) { top = r.bottom + GAP; side = 'bottom'; }
  let left = r.left + r.width / 2 - t.width / 2;
  left = Math.max(EDGE, Math.min(left, window.innerWidth - t.width - EDGE));
  // arrow keeps pointing at the element even when the bubble is shifted
  const arrow = Math.max(12, Math.min(r.left + r.width / 2 - left, t.width - 12));
  tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  tip.style.setProperty('--arrow', `${arrow}px`);
  tip.dataset.side = side;
}

function show(el) {
  const text = el.dataset.tip;
  if (!text || !el.isConnected) return;
  ensureTip();
  tip.innerHTML = content(text);
  tip.classList.remove('on');
  tip.style.transform = 'translate(-9999px, 0)';
  requestAnimationFrame(() => { place(el); tip.classList.add('on'); });
}

function hide() {
  clearTimeout(timer);
  if (tip?.classList.contains('on')) lastHide = performance.now();
  tip?.classList.remove('on');
  target = null;
}

export function initTooltips() {
  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest?.('[title], [data-tip]');
    if (el === target) return;
    if (!el) { hide(); return; }
    if (!adopt(el)) return;
    clearTimeout(timer);
    target = el;
    const recent = performance.now() - lastHide < 400 || tip?.classList.contains('on');
    timer = setTimeout(() => show(el), recent ? SWITCH_DELAY : SHOW_DELAY);
  });
  document.addEventListener('mouseout', (e) => { if (target && !target.contains(e.relatedTarget)) hide(); });
  // anything that changes the page hides the tooltip
  for (const ev of ['mousedown', 'keydown', 'wheel']) document.addEventListener(ev, hide, { capture: true, passive: true });
  document.addEventListener('scroll', hide, { capture: true, passive: true });
  window.addEventListener('blur', hide);
}

// lets code update a tooltip text (e.g. play/pause) without bringing back the native one
export function setTip(el, text) {
  if (!el) return;
  el.removeAttribute('title');
  el.dataset.tip = text;
  if (el === target && tip?.classList.contains('on')) tip.innerHTML = content(text);
}
