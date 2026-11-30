// Custom colour picker (replaces the native <input type="color"> window).
// Saturation / brightness area + hue bar + hex field, anchored under a button.
// onInput(hex) is called live while picking; onClose() when the popover closes.

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function hexToHsv(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: ((h * 60) + 360) % 360, s: max ? d / max : 0, v: max };
}
function hsvToHex({ h, s, v }) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return '#' + [f(5), f(3), f(1)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
}

let open = null; // the popover currently shown

export function openColorPicker(anchor, initialHex, { onInput, onClose } = {}) {
  closeColorPicker();
  let hsv = hexToHsv(initialHex);

  const pop = document.createElement('div');
  pop.className = 'cpick';
  pop.innerHTML = `
    <div class="cpick-sv"><div class="cpick-sv-knob"></div></div>
    <div class="cpick-hue"><div class="cpick-hue-knob"></div></div>
    <div class="cpick-row">
      <span class="cpick-preview"></span>
      <label class="cpick-hex"><span>#</span><input maxlength="6" spellcheck="false" autocomplete="off"></label>
    </div>`;
  document.body.appendChild(pop);
  const sv = pop.querySelector('.cpick-sv'), svKnob = pop.querySelector('.cpick-sv-knob');
  const hue = pop.querySelector('.cpick-hue'), hueKnob = pop.querySelector('.cpick-hue-knob');
  const preview = pop.querySelector('.cpick-preview'), input = pop.querySelector('input');

  // place under the anchor, kept inside the window
  const r = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight, gap = 8;
  let top = r.bottom + gap;
  if (top + h > window.innerHeight - gap) top = r.top - h - gap;
  pop.style.left = `${clamp(r.left + r.width / 2 - w / 2, gap, window.innerWidth - w - gap)}px`;
  pop.style.top = `${clamp(top, gap, window.innerHeight - h - gap)}px`;
  requestAnimationFrame(() => pop.classList.add('on'));

  let raf = 0;
  const paint = (fromInput = false) => {
    const hex = hsvToHex(hsv);
    sv.style.setProperty('--hue', `hsl(${hsv.h} 100% 50%)`);
    svKnob.style.left = `${hsv.s * 100}%`;
    svKnob.style.top = `${(1 - hsv.v) * 100}%`;
    svKnob.style.background = hex;
    hueKnob.style.left = `${(hsv.h / 360) * 100}%`;
    hueKnob.style.background = `hsl(${hsv.h} 100% 50%)`;
    preview.style.background = hex;
    if (!fromInput) input.value = hex.slice(1).toUpperCase();
    // live preview of the whole app, at most once per frame
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; onInput?.(hsvToHex(hsv)); });
  };

  const drag = (el, move) => {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch {}
      const at = (ev) => { const b = el.getBoundingClientRect(); move(clamp((ev.clientX - b.left) / b.width, 0, 1), clamp((ev.clientY - b.top) / b.height, 0, 1)); paint(); };
      at(e);
      const mv = (ev) => at(ev);
      const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
      el.addEventListener('pointermove', mv);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
  };
  drag(sv, (x, y) => { hsv.s = x; hsv.v = 1 - y; });
  drag(hue, (x) => { hsv.h = x * 360; });

  input.addEventListener('input', () => {
    const v = input.value.replace(/[^0-9a-f]/gi, '').slice(0, 6);
    if (v !== input.value) input.value = v;
    if (v.length === 6) { hsv = hexToHsv('#' + v); paint(true); }
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') closeColorPicker(); });

  // close on outside click / Escape
  const outside = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) closeColorPicker(); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); closeColorPicker(); } };
  setTimeout(() => document.addEventListener('pointerdown', outside, true));
  document.addEventListener('keydown', esc, true);

  open = { pop, cleanup: () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', esc, true); cancelAnimationFrame(raf); }, onClose };
  paint();
  return pop;
}

export function closeColorPicker() {
  if (!open) return false;
  const { pop, cleanup, onClose } = open;
  open = null;
  cleanup();
  pop.classList.remove('on');
  setTimeout(() => pop.remove(), 200);
  onClose?.();
  return true;
}
