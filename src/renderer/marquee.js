// One-line texts of the player bar: a text wider than its place scrolls in a loop, a text that fits
// stays still. The text is written twice, one gap apart, and the pair moves by exactly one text and
// one gap: when the loop starts again, the second copy is where the first one was. Each turn starts
// with a pause, so the beginning can be read. Only a transform moves (no layout, no repaint).
const GAP = 48, SPEED = 34, HOLD = 2800; // px, px per second, ms
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const lines = new Map(); // element -> { html, over, run }

function fit(el) {
  const line = lines.get(el), first = el.querySelector('.run-text');
  if (!line || !first) return;
  const room = el.parentElement.clientWidth, width = first.getBoundingClientRect().width;
  if (!room || !width) return; // not laid out yet: called again when it is
  const over = width > room + 0.5 && !calm.matches;
  if (over && line.run && Math.abs(line.width - width) < 0.5) return; // already running, same text: do not start over
  line.run?.cancel();
  line.run = null;
  line.width = width;
  el.classList.toggle('runs', over);
  const track = first.parentElement;
  while (track.children.length > 1) track.lastElementChild.remove();
  if (!over) return;
  const copy = first.cloneNode(true);
  copy.setAttribute('aria-hidden', 'true');
  copy.style.marginLeft = `${GAP}px`;
  track.append(copy);
  const way = width + GAP, time = HOLD + (way / SPEED) * 1000;
  line.run = track.animate(
    [{ transform: 'none' }, { transform: 'none', offset: HOLD / time }, { transform: `translateX(${-way}px)` }],
    { duration: time, iterations: Infinity },
  );
  if (el.parentElement.matches(':hover')) line.run.pause();
}

// the room changes with the window; the width of the text, when its font arrives
const fitAll = () => { for (const el of lines.keys()) fit(el); };
const sizes = new ResizeObserver(fitAll);
document.fonts.ready.then(fitAll);
document.fonts.addEventListener('loadingdone', fitAll);
calm.addEventListener('change', fitAll);

/** Writes `html` in `el` (a one-line box, alone on its row in its parent). */
export function setLine(el, html) {
  let line = lines.get(el);
  if (line?.html === html) return; // same text again: the scroll goes on
  if (!line) {
    lines.set(el, line = {});
    const box = el.parentElement;
    if (!box.dataset.runs) { // the mouse over the texts holds them still, to click on a name
      box.dataset.runs = '1';
      const each = (what) => () => lines.forEach((l, e) => { if (e.parentElement === box) l.run?.[what](); });
      box.addEventListener('pointerenter', each('pause'));
      box.addEventListener('pointerleave', each('play'));
      sizes.observe(box);
    }
  }
  line.run?.cancel();
  line.run = null;
  line.html = html;
  el.classList.remove('runs');
  el.innerHTML = `<span class="run"><span class="run-text">${html}</span></span>`;
  fit(el);
}
