// Overlay scrollbar: the native one takes room on the right of the content (visual offset);
// this one is drawn ON TOP of the content, transparent track, thin rounded thumb.
// Shown while scrolling or hovering the area, draggable, accent-coloured on hover.
const BAR = 12;      // hit area width (px); the 4px thumb is centred in it (4px each side)
const INSET = 4;     // XS: the track stops 4px from the top and the bottom of the area
const MIN_THUMB = 32;

export function overlayScrollbar(el, { z = 12 } = {}) {
  el.classList.add('osb-host'); // hides the native scrollbar (see styles.css)
  const bar = document.createElement('div');
  bar.className = 'osb';
  bar.style.zIndex = z;
  const thumb = document.createElement('div');
  thumb.className = 'osb-thumb';
  bar.appendChild(thumb);
  document.body.appendChild(bar);

  let thumbH = 0, track = 0, hideTimer = 0, dragging = false, raf = 0;

  const update = () => {
    raf = 0;
    const r = el.getBoundingClientRect();
    const scrollable = el.scrollHeight > el.clientHeight + 1;
    const onScreen = r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && el.isConnected && getComputedStyle(el).visibility !== 'hidden';
    bar.hidden = !(scrollable && onScreen);
    if (bar.hidden) return;
    const h = r.height - INSET * 2;
    bar.style.top = `${r.top + INSET}px`;
    bar.style.height = `${h}px`;
    bar.style.left = `${r.right - BAR}px`;
    thumbH = Math.max(MIN_THUMB, h * (el.clientHeight / el.scrollHeight));
    track = h - thumbH;
    const y = track * (el.scrollTop / (el.scrollHeight - el.clientHeight));
    thumb.style.height = `${thumbH}px`;
    thumb.style.transform = `translateY(${y}px)`;
  };
  const schedule = () => { if (!raf) raf = requestAnimationFrame(update); };

  const show = () => {
    bar.classList.add('on');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (!dragging && !bar.matches(':hover') && !el.matches(':hover')) bar.classList.remove('on'); }, 900);
  };

  el.addEventListener('scroll', () => { schedule(); show(); }, { passive: true });
  el.addEventListener('mouseenter', () => { schedule(); show(); });
  el.addEventListener('mousemove', () => { if (!bar.classList.contains('on')) show(); }, { passive: true });
  el.addEventListener('mouseleave', show);
  bar.addEventListener('mouseleave', show);
  window.addEventListener('resize', schedule);

  // content and size changes (views re-rendered, panels resized, progressive rendering)
  const ro = new ResizeObserver(schedule);
  ro.observe(el);
  const observeChildren = () => { for (const c of el.children) ro.observe(c); };
  observeChildren();
  const mo = new MutationObserver(() => { observeChildren(); schedule(); });
  mo.observe(el, { childList: true });

  // drag the thumb
  thumb.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { thumb.setPointerCapture(e.pointerId); } catch {}
    dragging = true;
    bar.classList.add('drag', 'on');
    const startY = e.clientY, start = el.scrollTop;
    const k = (el.scrollHeight - el.clientHeight) / Math.max(1, track);
    const move = (ev) => { el.scrollTop = start + (ev.clientY - startY) * k; };
    const up = () => {
      dragging = false;
      bar.classList.remove('drag');
      thumb.removeEventListener('pointermove', move);
      thumb.removeEventListener('pointerup', up);
      thumb.removeEventListener('pointercancel', up);
      show();
    };
    thumb.addEventListener('pointermove', move);
    thumb.addEventListener('pointerup', up);
    thumb.addEventListener('pointercancel', up);
  });
  // click on the track: jump there
  bar.addEventListener('pointerdown', (e) => {
    if (e.target !== bar) return;
    const r = bar.getBoundingClientRect();
    el.scrollTo({ top: ((e.clientY - r.top - thumbH / 2) / Math.max(1, track)) * (el.scrollHeight - el.clientHeight), behavior: 'smooth' });
  });

  update();
  return { update: schedule, destroy: () => { ro.disconnect(); mo.disconnect(); window.removeEventListener('resize', schedule); bar.remove(); } };
}
