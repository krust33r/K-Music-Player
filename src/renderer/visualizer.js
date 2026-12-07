// Audio visualizers of the now-playing view. They replace the cover as the focal point and spread
// under the whole view. Eight styles: five drawn in 2D (light anywhere), three on the GPU (WebGL).
//
// Lightness, so modest computers keep up:
// - drawn at a reduced resolution, then scaled up by the browser (organic effects hide it);
// - adaptive quality: the frame time is measured and the resolution goes down (or back up);
// - nothing is computed while the view is closed or the window hidden, and very little when the
//   music is paused (the image settles, then the loop slows down to a few frames per second).

export const VIZ_MODES = ['cover', 'topo', 'circle', 'spectro', 'aurora', 'julia', 'nebula', 'sphere', 'waves'];
export const SECRET_VIZ = 'neon'; // unlocked by clicking the logo (see app.js)
const ALL_MODES = [...VIZ_MODES, SECRET_VIZ];
const GL_MODES = new Set(['julia', 'nebula', 'waves']);

export function createVisualizer({ c2d, cgl, getAnalyser, getAccent, getCover, getFocus }) {
  const ctx = c2d.getContext('2d');
  let mode = 'cover', active = false, raf = 0, last = 0, time = 0, zoomPhase = 0, zoomSpeed = 0.4, punch = 0;
  let scale = 0.75;            // render scale (× device pixels), adapted to the frame time
  let avgMs = 16;
  const freq = new Uint8Array(256), wave = new Uint8Array(512);
  const spec = new Float32Array(64);       // smoothed log-spaced spectrum, 0..1
  const audio = { bass: 0, mid: 0, high: 0, level: 0, beat: 0, bassAvg: 0 };
  const coverImg = new Image();
  let coverUrl = null;

  /* ---------------- audio features ---------------- */
  // 64 bands on a logarithmic scale (bins 1..200 of 256: up to ~17 kHz)
  const bandBins = Array.from({ length: 65 }, (_, i) => Math.round(Math.pow(200, i / 64)));
  function readAudio(dt) {
    const an = getAnalyser();
    if (an) { an.getByteFrequencyData(freq); an.getByteTimeDomainData(wave); }
    else { freq.fill(0); wave.fill(128); }
    for (let i = 0; i < 64; i++) {
      const a = bandBins[i], b = Math.max(a + 1, bandBins[i + 1]);
      let m = 0;
      for (let k = a; k < b; k++) m = Math.max(m, freq[k]);
      const v = m / 255;
      // quick attack, slow release
      spec[i] = v > spec[i] ? spec[i] + (v - spec[i]) * 0.6 : spec[i] + (v - spec[i]) * 0.12;
    }
    const avg = (from, to) => { let s = 0; for (let i = from; i < to; i++) s += spec[i]; return s / (to - from); };
    audio.bass = avg(0, 10); audio.mid = avg(10, 36); audio.high = avg(36, 64);
    audio.level = audio.bass * 0.5 + audio.mid * 0.35 + audio.high * 0.15;
    audio.bassAvg += (audio.bass - audio.bassAvg) * Math.min(1, dt * 1.5);
    const kick = audio.bass > audio.bassAvg * 1.25 && audio.bass > 0.35;
    audio.beat = kick ? 1 : Math.max(0, audio.beat - dt * 3);
  }

  /* ---------------- sizing ---------------- */
  let W = 0, H = 0, focus = { x: 0.3, y: 0.5, r: 0.2 };
  function resize() {
    const cv = GL_MODES.has(mode) ? cgl : c2d;
    const dpr = window.devicePixelRatio || 1;
    const glScale = mode === 'nebula' ? 0.6 : 1; // the nebula is soft: fewer pixels do; the fractal needs them all (fine lines)
    W = Math.max(1, Math.round(cv.clientWidth * dpr * scale * glScale));
    H = Math.max(1, Math.round(cv.clientHeight * dpr * scale * glScale));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    // focal point = where the cover is in this view (normalized to the canvas)
    const f = getFocus(), r = cv.getBoundingClientRect();
    if (f && r.width) focus = { x: (f.x - r.left) / r.width, y: (f.y - r.top) / r.height, r: f.r / r.height };
  }

  /* ================= 2D modes ================= */
  const accent = () => getAccent() || [198, 255, 26];
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  const fade = (amount) => { // trails: erase a little of the previous frame (transparent canvas)
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = `rgba(0,0,0,${amount})`;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
  };

  // 1. Topography: the spectrum's recent history as stacked ridge lines in perspective
  // each ridge: 96 points across, low frequencies on the left to highs on the right (log scale),
  // from the raw spectrum with its local contrast boosted so every band makes its own peak or valley
  const TOPO_LINES = 40, TP = 96, topo = Array.from({ length: TOPO_LINES }, () => new Float32Array(TP));
  const tRaw = new Float32Array(TP), tBins = Array.from({ length: TP }, (_, i) => Math.round(2 + Math.pow(i / (TP - 1), 1.8) * 190));
  function topoLine() {
    for (let i = 0; i < TP; i++) {
      const b = tBins[i];
      tRaw[i] = ((freq[b] + freq[b + 1]) / 510) * (1 + (i / TP) * 0.9); // tilt: highs are naturally quieter
    }
    const out = new Float32Array(TP);
    for (let i = 0; i < TP; i++) {
      let s = 0, n = 0;
      for (let k = Math.max(0, i - 5); k <= Math.min(TP - 1, i + 5); k++) { s += tRaw[k]; n++; }
      const local = tRaw[i] - (s / n) * 0.6;            // what stands out from its neighbours
      out[i] = Math.min(1, Math.pow(Math.max(0, local * 1.9 + tRaw[i] * 0.3), 1.25));
    }
    return out;
  }
  let topoTick = 0;
  const ENV = Array.from({ length: TP }, (_, i) => Math.pow(Math.sin((i / (TP - 1)) * Math.PI), 1.4)); // ridges calm at both ends
  // Drawn turned 90° clockwise: the ridges stand vertical, peaks pointing right, low frequencies at
  // the top. The newest ridge enters from beyond the left edge (its start is never seen) and the
  // older ones recede to the right, fainter and fainter.
  function drawTopo(dt) {
    // a new ridge every 1/30 s; in between the ridges glide continuously (phase), so the motion
    // is smooth at any frame rate instead of stepping 30 times a second
    topoTick += dt;
    while (topoTick >= 1 / 30) { topoTick -= 1 / 30; topo.pop(); topo.unshift(topoLine()); }
    const phase = topoTick * 30;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // virtual space before the turn: VW across (= screen height), VH deep (= screen width)
    const VW = H, VH = W;
    ctx.setTransform(0, 1, -1, 0, W, 0); // (u, v) -> screen (W - v, u): 90° clockwise
    const c = accent();
    const baseY = VH * 1.06, depth = VH * 0.66;
    const cx = VW * focus.y;
    const lw = Math.max(1, 1.6 * scale * (window.devicePixelRatio || 1));
    ctx.fillStyle = '#000'; // opaque: the erase is complete
    for (let k = TOPO_LINES - 1; k >= 0; k--) { // back to front
      const z = (k + phase) / TOPO_LINES;       // 0 front .. 1 back, moving continuously
      if (z >= 1) continue;
      const persp = 1 - z * 0.5;
      const width = VW * 0.96 * persp, x0 = cx - width / 2;
      const y = baseY - z * depth;
      const amp = VH * 0.2 * persp;
      const line = topo[k];
      const ridge = new Path2D();
      for (let i = 0; i < TP; i++) {
        const px = x0 + (i / (TP - 1)) * width, py = y - line[i] * amp * ENV[i];
        i ? ridge.lineTo(px, py) : ridge.moveTo(px, py);
      }
      // what is in front hides what is behind. Everything behind lies above this ridge's
      // baseline, so erasing down to the baseline is enough (a small area, not the whole canvas)
      const under = new Path2D(ridge);
      under.lineTo(x0 + width, y + 1); under.lineTo(x0, y + 1); under.closePath();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fill(under);
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineWidth = lw * persp;
      const g = ctx.createLinearGradient(x0, 0, x0 + width, 0);
      const a = Math.pow(1 - z, 1.6); // fainter and fainter towards the right (the past)
      g.addColorStop(0, rgba(c, 0)); g.addColorStop(0.18, rgba(c, a)); g.addColorStop(0.82, rgba(c, a)); g.addColorStop(1, rgba(c, 0));
      ctx.strokeStyle = g;
      ctx.stroke(ridge);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  // 2. Circular spectrum: a ring of radial bars, nothing in the middle. Each bar grows outwards AND
  // inwards from the ring (radial bars never cross; the inner end stops short of the centre), and
  // the whole ring turns, faster when the music is loud, with a push on the kicks.
  // 128 bars, each its own band all the way round (no mirror): lows to highs, clockwise from the top
  const CB = 128, cbBins = Array.from({ length: CB }, (_, i) => Math.round(1 + Math.pow(i / (CB - 1), 1.7) * 180)), cbVal = new Float32Array(CB);
  let cRot = 0, cSpin = 0;
  function drawCircle(dt) {
    ctx.clearRect(0, 0, W, H);
    for (let i = 0; i < CB; i++) {
      const b = cbBins[i];
      const v = Math.min(1, (Math.max(freq[b], freq[b + 1]) / 255) * (1 + (i / CB) * 0.9)); // tilt: highs are quieter
      const t = Math.pow(v, 1.6);                                                          // more contrast
      cbVal[i] += (t - cbVal[i]) * (t > cbVal[i] ? 0.85 : 0.4);                             // fast attack, quick release
    }
    // spin: a calm drift, faster with the level, a kick adds a push that eases off
    const target = 0.06 + audio.level * 1.1 + audio.beat * 0.9;
    cSpin += (target - cSpin) * Math.min(1, dt * 3);
    cRot += cSpin * dt;
    const c = accent();
    const cx = W * focus.x, cy = H * focus.y;
    const R = Math.min(W, H) * Math.max(0.14, Math.min(0.24, focus.r * 0.6)) * (1 + audio.bass * 0.05);
    const N = CB;
    const bw = ((Math.PI * 2 * R) / N) * 0.34; // a little thinner
    ctx.lineCap = 'round';
    for (let pass = 0; pass < 2; pass++) { // a wide faint pass (glow) then the bars
      ctx.lineWidth = pass ? bw : bw * 2.6;
      ctx.strokeStyle = rgba(c, pass ? 0.95 : 0.12);
      ctx.beginPath();
      for (let i = 0; i < N; i++) {
        // the lows and the highs meet at the top: over ~16 bars on each side the two ends cross-fade
        // (each bar blends with its partner across the seam), so the seam keeps the energy of both
        // ends and has no jump, instead of a loud bar next to a quiet one
        const d = Math.min(i, N - 1 - i), e = Math.min(1, d / 16), s = e * e * (3 - 2 * e);
        const v = cbVal[i] * s + ((cbVal[i] + cbVal[N - 1 - i]) / 2) * (1 - s);
        const a = cRot + (i / N) * Math.PI * 2 - Math.PI / 2;
        const r0 = Math.max(R * 0.22, R - v * R * 0.7); // inwards (never reaching the centre)
        const r1 = R + Math.max(1.5, v * R * 1.3);       // outwards
        ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      }
      ctx.stroke();
    }
  }  // 3. Spectrogram: frequencies over time, scrolling (a small buffer scaled up)
  const sbuf = document.createElement('canvas'), sctx = sbuf.getContext('2d');
  const SR = 256; // rows: one per screen-ish pixel band, the frequencies interpolated between bins
  const col = sctx.createImageData(1, SR);
  let lut = null, lutFor = '';
  function drawSpectro() {
    const c = accent(), key = c.join(',');
    if (key !== lutFor) { // colour ramp: transparent -> accent -> white
      lutFor = key;
      lut = new Uint8ClampedArray(256 * 4);
      for (let i = 0; i < 256; i++) {
        const t = i / 255, w = Math.max(0, (t - 0.88) / 0.12) * 0.7; // white only on the loudest peaks
        lut[i * 4] = c[0] + (255 - c[0]) * w; lut[i * 4 + 1] = c[1] + (255 - c[1]) * w; lut[i * 4 + 2] = c[2] + (255 - c[2]) * w;
        lut[i * 4 + 3] = Math.min(235, Math.pow(t, 1.7) * 300);
      }
    }
    // buffer width from the canvas' real size (not the adaptive render scale, which moves when the
    // window is dragged): it only changes on a real resize, and then the history is kept (scaled)
    const bw = Math.max(64, Math.round((c2d.clientWidth * (window.devicePixelRatio || 1)) / 1.5));
    if (sbuf.width !== bw || sbuf.height !== SR) {
      let keep = null;
      if (sbuf.width > 1 && sbuf.height > 1) { keep = document.createElement('canvas'); keep.width = sbuf.width; keep.height = sbuf.height; keep.getContext('2d').drawImage(sbuf, 0, 0); }
      sbuf.width = bw; sbuf.height = SR;
      if (keep) sctx.drawImage(keep, 0, 0, bw, SR);
    }
    sctx.globalCompositeOperation = 'copy';
    sctx.drawImage(sbuf, 1, 0); // scroll right by one column: the newest sound enters on the left, the past drifts under the text
    sctx.globalCompositeOperation = 'source-over';
    for (let y = 0; y < SR; y++) { // low frequencies at the bottom, log scale, interpolated
      const fb = Math.min(254, Math.pow(200, (SR - 1 - y) / (SR - 1))), b0 = Math.floor(fb), t = fb - b0;
      const v = Math.round(freq[b0] * (1 - t) + freq[b0 + 1] * t), o = y * 4;
      col.data[o] = lut[v * 4]; col.data[o + 1] = lut[v * 4 + 1]; col.data[o + 2] = lut[v * 4 + 2]; col.data[o + 3] = lut[v * 4 + 3];
    }
    sctx.putImageData(col, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    const top = H * 0.12, h = H * 0.76;
    ctx.drawImage(sbuf, 0, top, W, h);
    // soft top and bottom edges (48 px): the spectrum fades out instead of stopping abruptly
    const unit = (window.devicePixelRatio || 1) * scale;
    const e = Math.min(h / 3, 48 * unit), eb = Math.min(h / 2, 128 * unit); // top 48 px, bottom 128 px
    ctx.globalCompositeOperation = 'destination-out';
    let g = ctx.createLinearGradient(0, top, 0, top + e); // opaque from the edge outwards (the 3 px above are fully erased too)
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, top - 3, W, e + 3); // 3 px past the edge: no stray row of pixels
    g = ctx.createLinearGradient(0, top + h - eb, 0, top + h);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = g; ctx.fillRect(0, top + h - eb, W, eb + 3);
    ctx.globalCompositeOperation = 'source-over';
  }

  // 4. Aurora: the waveform drawn as a few soft ribbons leaving trails
  function drawAurora() {
    fade(0.32); // short trails only (no ghosted steps)
    const c = accent();
    ctx.globalCompositeOperation = 'lighter';
    const cy = H * focus.y, N = 96;
    for (let j = 0; j < 5; j++) {
      ctx.beginPath();
      const amp = H * (0.16 + audio.level * 0.22) * (1 - j * 0.14);
      for (let i = 0; i <= N; i++) {
        const w = (wave[Math.floor((i / N) * 511)] - 128) / 128;
        const x = (i / N) * W;
        const y = cy + w * amp + Math.sin(time * (0.5 + j * 0.13) + i * 0.09 + j * 1.7) * H * 0.06 * (1 + audio.mid);
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.lineWidth = Math.max(1, (2.2 - j * 0.3) * (window.devicePixelRatio || 1) * scale);
      ctx.strokeStyle = rgba(j % 2 ? [255, 255, 255] : c, 0.22 - j * 0.03 + audio.high * 0.2);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // 8. Sphere: a wireframe globe (parallels + meridians) turning slowly. Its surface swells with
  // the music: each latitude follows a band of the spectrum (bass at the equator, highs towards the
  // poles), with a slow wave running around it so the deformation stays organic; the kicks
  // make the whole sphere pulse. Lines behind are dimmer than lines in front.
  const LAT = 40, LON = 44, SEG = 120;     // parallels, meridians, points per line (drawn as curves)
  const LONB = 24, lDisp = new Float32Array(LONB); // displacement around the globe (longitude bands)
  const sDisp = new Float32Array(LAT + 1); // smoothed displacement per latitude (in time)
  const sSoft = new Float32Array(LAT + 1); // ...and across neighbouring latitudes (no steps)
  function drawSphere(dt) {
    ctx.clearRect(0, 0, W, H);
    const c = accent();
    for (let j = 0; j <= LAT; j++) { // latitude j -> spectrum band (mirrored: same band north and south)
      const band = Math.min(63, Math.round(Math.abs(j / LAT - 0.5) * 2 * 48)); // bass at the equator, highs towards the poles
      const v = Math.pow(spec[band], 1.3);
      sDisp[j] += (v - sDisp[j]) * (v > sDisp[j] ? 0.75 : 0.3);
    }
    for (let b = 0; b < LONB; b++) { // longitude bands: mids and highs, interleaved so neighbours differ
      const band = 8 + ((b * 7) % LONB) * 2;
      const v = Math.pow(spec[band], 1.4);
      lDisp[b] += (v - lDisp[b]) * (v > lDisp[b] ? 0.75 : 0.3);
    }
    // around the globe, smoothly (cosine interpolation between bands): curved bumps, never facets
    const lonAt = (lon) => { const x = ((lon / (Math.PI * 2)) % 1 + 1) % 1 * LONB, a = Math.floor(x) % LONB, b = (a + 1) % LONB, t = (1 - Math.cos((x - Math.floor(x)) * Math.PI)) / 2; return lDisp[a] * (1 - t) + lDisp[b] * t; };
    for (let j = 0; j <= LAT; j++) { // soft bulges: each latitude blends with its neighbours
      let s = 0, w = 0;
      for (let k = -1; k <= 1; k++) { const q = j + k; if (q < 0 || q > LAT) continue; const wk = 2 - Math.abs(k); s += sDisp[q] * wk; w += wk; } // light blend: defined bumps
      sSoft[j] = s / w;
    }
    const dispAt = (jf) => { const a = Math.floor(jf), b = Math.min(LAT, a + 1), t = jf - a; return sSoft[a] * (1 - t) + sSoft[b] * t; };
    const cx = W * focus.x, cy = H * focus.y;
    const R = Math.min(W, H) * Math.max(0.2, Math.min(0.32, focus.r * 0.9)) * (1 + audio.bass * 0.06 + audio.beat * 0.04);
    const rotY = time * 0.25, tilt = 0.42;
    const cyR = Math.cos(rotY), syR = Math.sin(rotY), ct = Math.cos(tilt), st = Math.sin(tilt);
    const persp = 3.2; // camera distance, in radii
    // point on the deformed sphere -> [screen x, screen y, depth]
    const proj = (lat, lon, j) => {
      const wave = 0.5 + 0.5 * Math.sin(lon * 3 + time * 1.6 + lat * 2);
      // the poles move less (cos(lat)): the sphere breathes without tearing open at the top and bottom
      const r = 1 + (dispAt(j) * 0.28 * (0.55 + wave * 0.45) + lonAt(lon + time * 0.3) * 0.16) * (0.3 + 0.7 * Math.cos(lat));
      let x = Math.cos(lat) * Math.cos(lon) * r, y = Math.sin(lat) * r, z = Math.cos(lat) * Math.sin(lon) * r;
      const x1 = x * cyR + z * syR, z1 = -x * syR + z * cyR;       // turn around the vertical axis
      const y2 = y * ct - z1 * st, z2 = y * st + z1 * ct;          // tilt towards the viewer
      const k = persp / (persp - z2);
      return [cx + x1 * R * k, cy - y2 * R * k, z2];
    };
    // three depth buckets (back / middle / front): three strokes for the whole globe
    const paths = [new Path2D(), new Path2D(), new Path2D()];
    const bucket = (z) => (z < -0.35 ? 0 : z < 0.35 ? 1 : 2);
    // each line as a chain of quadratic curves through the midpoints: smooth, whatever the bumps
    const addLine = (pointAt, n) => {
      const pts = [];
      for (let i = 0; i <= n; i++) pts.push(pointAt(i));
      for (let i = 1; i < n; i++) {
        const a = pts[i - 1], p = pts[i], b = pts[i + 1];
        const path = paths[bucket(p[2])];
        path.moveTo(i === 1 ? a[0] : (a[0] + p[0]) / 2, i === 1 ? a[1] : (a[1] + p[1]) / 2);
        path.quadraticCurveTo(p[0], p[1], i === n - 1 ? b[0] : (p[0] + b[0]) / 2, i === n - 1 ? b[1] : (p[1] + b[1]) / 2);
      }
    };
    for (let j = 1; j < LAT; j++) { // parallels
      const lat = -Math.PI / 2 + (j / LAT) * Math.PI;
      addLine((i) => proj(lat, (i / SEG) * Math.PI * 2, j), SEG);
    }
    for (let m = 0; m < LON; m++) { // meridians
      const lon = (m / LON) * Math.PI * 2;
      addLine((i) => proj(-Math.PI / 2 + (i / SEG) * Math.PI, lon, (i / SEG) * LAT), SEG); // fractional latitude: smooth
    }
    const lw = Math.max(1, 1.2 * (window.devicePixelRatio || 1) * scale);
    ctx.lineCap = 'round';
    const alpha = [0.14, 0.38, 0.85];
    for (let b = 0; b < 3; b++) {
      ctx.lineWidth = lw * (b === 2 ? 1.15 : 1);
      ctx.strokeStyle = rgba(c, alpha[b] * (0.75 + audio.level * 0.5)); // accent colour only
      ctx.stroke(paths[b]);
    }
  }
  /* ================= WebGL modes ================= */
  let gl = null, quad = null, progs = {};
  const VERT = 'attribute vec2 p; varying vec2 uv; void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }';
  const HEAD = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 uv; uniform vec2 u_res, u_center; uniform float u_time, u_bass, u_mid, u_high, u_level, u_beat; uniform vec3 u_color;
vec2 P(){ return (uv - u_center) * vec2(u_res.x / u_res.y, 1.0); }
`;
  // 9. Waves: rows of glowing dots forming a rolling surface seen in perspective (the dots are GPU
  // points: ~19 000 per frame cost next to nothing). The swell is a few travelling sine waves, lifted
  // by the music; the spectrum raises ridges across the field (lows on the left, highs on the right),
  // strongest near the viewer. Crests glow brighter; distant rows fade into the dark.
  const WAVE_ROWS = 72, WAVE_COLS = 420; // rows of dense dotted lines
  let gridBuf = null;
  const WAVE_VERT = `attribute vec2 g;
    uniform vec2 u_res, u_center; uniform float u_time, u_bass, u_level, u_dpr, u_size;
    uniform float u_spec[64];
    varying float v_b;
    float specAt(float x){ float i = clamp(pow(x, 1.5), 0.0, 1.0) * 62.0; int a = int(floor(i)); float t = fract(i);
      float va = 0.0, vb = 0.0;
      for (int k = 0; k < 64; k++) { if (k == a) va = u_spec[k]; if (k == a + 1) vb = u_spec[k]; }
      return mix(va, vb, t); }
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p){ vec2 i = floor(p), f = fract(p), w = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), w.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), w.x), w.y); }
    float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * noise(p); p *= 2.07; a *= 0.5; } return s; }
    void main(){
      float u = g.x, v = g.y, t = u_time;
      // terrain: a fractal map scrolling slowly towards the viewer; only its higher parts rise, as
      // hills separated by flat dark ground, and the music lifts them (the spectrum, lows on the left)
      vec2 q = vec2(u * 3.2, v * 4.2 - t * 0.25);   // broad hills
      float n = fbm(q + vec2(0.0, fbm(q * 0.6 + t * 0.05) * 1.5));
      float hill = max(0.0, n - 0.36) * 2.4;
      float h = hill * hill * (0.3 + u_level * 1.2) * (0.6 + specAt(u) * 1.2);
      h += u_bass * 0.12 * hill;
      // low camera, seen across the field in perspective, slowly sliding sideways
      float X = (u - 0.5) * 9.0 + sin(t * 0.03) * 0.6, Z = 1.4 + v * 6.5, Y = h * 1.1 - 1.25;   // camera a little above: rows stay apart
      vec2 s = vec2(X, Y) / Z * 1.6;
      s.y += 0.55;
      gl_Position = vec4(s.x * u_res.y / u_res.x + (u_center.x * 2.0 - 1.0) * 0.5, s.y, 0.0, 1.0);
      // lit by height: the ground stays almost black, the hills glow (and fade with distance)
      float lit = smoothstep(0.01, 0.45, h);
      v_b = (0.16 + lit * 1.6) * exp(-(Z - 1.4) * 0.11);   // ground rows faintly visible, hills bright
      v_b *= smoothstep(0.0, 0.3, u) * smoothstep(1.0, 0.85, u); // the rows fade out at their ends instead of stopping
      gl_PointSize = u_size * u_dpr * (2.6 / Z) * (0.8 + lit * 0.6);
    }`;  const WAVE_FRAG = `precision mediump float;
    varying float v_b; uniform vec3 u_color; uniform float u_alpha;
    void main(){
      float r = length(gl_PointCoord - 0.5);
      float a = smoothstep(0.5, 0.0, r); a *= a;
      vec3 col = mix(u_color, vec3(1.0), clamp(v_b - 0.55, 0.0, 1.0) * 0.8);  // crests run towards white
      float al = a * min(v_b, 1.0) * u_alpha;
      gl_FragColor = vec4(col * al, al);
    }`;
  function drawWaves() {
    const pr = progs.waves;
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gridBuf);
    const loc = gl.getAttribLocation(pr, 'g');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const c = accent();
    const set = (n, f, ...v) => { const u = gl.getUniformLocation(pr, n); if (u) gl[f](u, ...v); };
    set('u_res', 'uniform2f', W, H);
    set('u_center', 'uniform2f', focus.x, 1 - focus.y);
    set('u_time', 'uniform1f', time);
    set('u_bass', 'uniform1f', audio.bass); set('u_level', 'uniform1f', audio.level);
    set('u_dpr', 'uniform1f', (window.devicePixelRatio || 1) * scale);
    set('u_color', 'uniform3f', c[0] / 255, c[1] / 255, c[2] / 255);
    const us = gl.getUniformLocation(pr, 'u_spec[0]') || gl.getUniformLocation(pr, 'u_spec');
    if (us) gl.uniform1fv(us, spec);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);                       // additive: the dots glow where they gather
    set('u_size', 'uniform1f', 11.0); set('u_alpha', 'uniform1f', 0.24);  // halo
    gl.drawArrays(gl.POINTS, 0, WAVE_ROWS * WAVE_COLS);
    set('u_size', 'uniform1f', 3.2); set('u_alpha', 'uniform1f', 1.0);    // the dots
    gl.drawArrays(gl.POINTS, 0, WAVE_ROWS * WAVE_COLS);
    gl.disable(gl.BLEND);
  }
  const FRAG = {
    // 6. Julia set, in a true endless zoom INTO the set, towards its fixed point alpha (where the
    // branches meet: structure on every side). Around alpha, f is exactly conjugate to the
    // multiplication by lam = f'(alpha): Psi(lam w) = f(Psi(w)) with Psi(w) = lim f^n(alpha + w lam^-n).
    // So each pixel starts from alpha + p * S * lam2^-E (E = depth, lam2 = lam^2) and the set is
    // iterated as usual: the 2E first steps of f unroll the tiny start back to the visible scale.
    // Going one unit deeper (E + 1) gives exactly the same picture (the escape count just grows by 2,
    // taken off for the colours): the depth can wrap around with no seam and no cross-fade.
    // c sits on the edge of the period-2 bulb of the Mandelbrot set: lam2 is close to a positive
    // real number, so the view dives in without spinning.
    julia: HEAD + `uniform float u_zoom, u_punch;
    vec2 cmul(vec2 a, vec2 b){ return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
    vec2 csqrt(vec2 z){ float r = length(z); return vec2(sqrt(max(0.0, 0.5 * (r + z.x))), (z.y < 0.0 ? -1.0 : 1.0) * sqrt(max(0.0, 0.5 * (r - z.x)))); }
    vec2 cpow(vec2 l, float t){ float r = length(l), a = atan(l.y, l.x); return pow(r, t) * vec2(cos(a * t), sin(a * t)); }
    // off = iterations spent unrolling the depth (removed from the count used for the colours).
    // pz = size of a screen pixel in the plane of z: the distance to the set (|z| ln|z| / |z'|)
    // gives how much of the pixel the outside covers, which smooths the edges with few samples.
    // The point is followed as its offset d from alpha (z = alpha + d, d -> d (lam + d)): the start is
    // far too close to alpha for single precision floats to tell z apart, d keeps all its digits.
    vec4 shade(vec2 d, vec2 za, vec2 lam, float pz, float off){
      vec2 dz = vec2(1.0, 0.0), z = za + d;
      float it = 0.0; bool inside = true;
      for (int i = 0; i < 112; i++) {
        dz = 2.0 * cmul(z, dz);
        d = cmul(d, lam + d);
        z = za + d;
        if (dot(z, z) > 64.0) { inside = false; break; }
        it += 1.0;
      }
      if (inside) return vec4(0.0);
      float r2 = dot(z, z);
      float sm = it - log2(log2(r2)) + 4.0 - off;           // smooth iteration count, from the visible scale
      float f = clamp(sm / 56.0, 0.0, 1.0);
      float g = pow(f, 0.7);
      // the hits light the edges of the set up (white glow), the treble adds sparkle
      vec3 col = mix(u_color * 0.25, u_color, g) + vec3(1.0) * pow(f, 3.0) * (0.15 + u_high * 0.9 + u_punch * 0.9);
      float de = 0.25 * sqrt(r2) * log(r2) / max(length(dz), 1e-6);
      float cover = clamp(0.4 + de / pz, 0.0, 1.0);
      float al = clamp(pow(f, 0.55) * 1.4, 0.0, 1.0) * (0.55 + u_level * 0.3 + u_punch * 0.5) * cover;
      return vec4(col * al, al);
    }
    void main(){
      // right part: hidden by the mask of the canvas (CSS): nothing to compute there
      if (gl_FragCoord.x > u_res.x * 0.66) { gl_FragColor = vec4(0.0); return; }
      // c travels slowly along the edge of the period-2 bulb (centre -1, radius 1/4), avoiding the
      // side where it touches the main cardioid (there the zoom would stall); on the edge: lacy sets
      float ph = 3.14159 + 1.9 * sin(u_time * 0.02);
      vec2 c = vec2(-1.0, 0.0) + 0.255 * vec2(cos(ph), sin(ph));  // (not moved by the audio: a steady dive)
      vec2 sq = csqrt(vec2(1.0, 0.0) - 4.0 * c);
      vec2 z1 = 0.5 * (vec2(1.0, 0.0) + sq), z2 = 0.5 * (vec2(1.0, 0.0) - sq);
      vec2 za = length(z1) < length(z2) ? z1 : z2;          // alpha: the fixed point inside the set
      vec2 lam = 2.0 * za;
      vec2 l2 = cmul(lam, lam);                             // self-similarity factor (two steps of f)
      // depth: deep enough for the conjugacy to be exact to the eye (start ~3000x smaller than the
      // view), plus the zoom phase. Whole steps of depth change nothing in the picture.
      float E = min(22.0, ceil(log(3000.0) / log(length(l2)))) + u_zoom;
      float S = 0.7 * (1.0 - u_punch * 0.14);               // window size: the hits push the view in
      vec2 px = vec2(u_res.x / u_res.y, 1.0) / u_res;
      vec2 p = P() - vec2(0.15, 0.0);                       // shifted towards the text: fills the space up to it
      vec2 m = cpow(l2, -E) * S;
      float pz = length(m) * px.y;
      // 2 samples per pixel (diagonal) + the edge coverage above
      gl_FragColor = 0.5 * (shade(cmul(p + px * vec2(0.25, 0.25), m), za, lam, pz, 2.0 * E)
                          + shade(cmul(p - px * vec2(0.25, 0.25), m), za, lam, pz, 2.0 * E));
    }`,
    // 7. Nebula: domain-warped noise. The bass swells and twists it, the kicks flash it,
    // the highs light up its folds.
    nebula: HEAD + `float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float n(vec2 p){ vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
      return mix(mix(h(i), h(i + vec2(1.0, 0.0)), u.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), u.x), u.y); }
    float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * n(p); p *= 2.03; a *= 0.5; } return v; }
    void main(){
      vec2 p = P() * (2.4 - u_bass * 0.6);                 // bass: the cloud swells
      float t = u_time * 0.08;
      float warp = 2.5 + u_bass * 3.5 + u_beat * 1.5;      // bass and kicks: stronger swirls
      vec2 q = vec2(fbm(p + t), fbm(p + vec2(5.2, 1.3) - t));
      vec2 r = vec2(fbm(p + warp * q + vec2(1.7, 9.2) + t * 1.5), fbm(p + warp * q + vec2(8.3, 2.8)));
      float f = fbm(p + warp * r);
      vec3 col = mix(u_color * 0.12, u_color, clamp(f * f * 2.4, 0.0, 1.0));
      col += vec3(1.0) * smoothstep(0.55, 0.9, f) * (0.15 + u_high * 1.2);   // highs: bright folds
      float vig = 1.0 - clamp(length(P()) / 1.6, 0.0, 1.0);
      float al = clamp((f * 1.6 - 0.3) * vig * (0.35 + u_level * 1.3 + u_beat * 0.35), 0.0, 1.0);
      gl_FragColor = vec4(col * al, al);
    }`,
  };
  function initGL() {
    if (gl !== null) return !!gl;
    gl = cgl.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false, powerPreference: 'low-power' }) || false;
    if (!gl) return false;
    quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(s)); return s; };
    // 9. Waves: a field of glowing dots (rows of dotted lines) in perspective
    const wp = gl.createProgram();
    gl.attachShader(wp, sh(gl.VERTEX_SHADER, WAVE_VERT)); gl.attachShader(wp, sh(gl.FRAGMENT_SHADER, WAVE_FRAG));
    gl.linkProgram(wp);
    progs.waves = wp;
    const grid = new Float32Array(WAVE_ROWS * WAVE_COLS * 2);
    for (let r = 0, o = 0; r < WAVE_ROWS; r++) for (let q = 0; q < WAVE_COLS; q++) { grid[o++] = q / (WAVE_COLS - 1); grid[o++] = r / (WAVE_ROWS - 1); }
    gridBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, gridBuf);
    gl.bufferData(gl.ARRAY_BUFFER, grid, gl.STATIC_DRAW);
    for (const [k, src] of Object.entries(FRAG)) {
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, src));
      gl.linkProgram(pr);
      progs[k] = pr;
    }
    return true;
  }
  function run(pr, uniforms) {
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    const loc = gl.getAttribLocation(pr, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const c = accent();
    const set = (n, f, ...v) => { const u = gl.getUniformLocation(pr, n); if (u) gl[f](u, ...v); };
    set('u_res', 'uniform2f', W, H);
    set('u_center', 'uniform2f', focus.x, 1 - focus.y); // GL: y goes up
    set('u_time', 'uniform1f', time);
    set('u_bass', 'uniform1f', audio.bass); set('u_mid', 'uniform1f', audio.mid); set('u_high', 'uniform1f', audio.high);
    set('u_level', 'uniform1f', audio.level); set('u_beat', 'uniform1f', audio.beat);
    set('u_color', 'uniform3f', c[0] / 255, c[1] / 255, c[2] / 255);
    set('u_zoom', 'uniform1f', zoomPhase); set('u_punch', 'uniform1f', punch);
    for (const [n, unit, tex] of uniforms || []) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); set(n, 'uniform1i', unit); }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function drawGL() {
    if (!initGL()) return;
    gl.viewport(0, 0, W, H);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (mode === 'waves') drawWaves(); else run(progs[mode]);
  }

  /* ================= secret mode (unlocked from the logo) ================= */
  // Neon: the K logo as a neon sign where the cover sits. It lights up with a flicker when the mode
  // opens; then the music sets how brightly each tube burns (0 to 100 %), the glow and the light
  // cast around it follow the bass, and every kick throws sparks off the tubes.
  // Geometry from the logo (60 x 60 box): the outer and inner edges of the frame, and the outline of the K.
  const NEON_K = [[43.6, 16], [33.1, 16], [25, 26.8], [25, 16], [16, 16], [16, 44], [25, 44], [25, 38.3], [27.6, 35.2], [32.9, 44], [44, 44], [34.2, 28.1]];
  function contour(points, step) { // closed polyline resampled every `step`, with its normals
    const out = [];
    for (let i = 0; i < points.length; i++) {
      const [x0, y0] = points[i], [x1, y1] = points[(i + 1) % points.length];
      const len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(len / step));
      const nx = (y1 - y0) / len, ny = -(x1 - x0) / len;
      for (let k = 0; k < n; k++) out.push([x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, nx, ny]);
    }
    return out;
  }
  function roundedSquare(a, b, r, step) { // centre line of the frame
    const pts = [], seg = (cx, cy, from) => { for (let k = 0; k <= 8; k++) { const t = from + (k / 8) * (Math.PI / 2); pts.push([cx + Math.cos(t) * r, cy + Math.sin(t) * r]); } };
    seg(b - r, a + r, -Math.PI / 2); seg(b - r, b - r, 0); seg(a + r, b - r, Math.PI / 2); seg(a + r, a + r, Math.PI);
    return contour(pts, step);
  }
  // exactly the outlines of the logo: the outer and inner edges of the frame, and the K
  const NEON_TUBES = [roundedSquare(0, 60, 16, 0.35), roundedSquare(8, 52, 8, 0.35), contour(NEON_K, 0.35)];
  const neon = { t: 0, sparks: [], prevBeat: 0, glow: 0, lit: [0, 0, 0], peak: [null, null, null], floor: [null, null, null] };
  // ignition: a few on / off flickers, then steady
  const IGNITE = [[0.06, 1], [0.12, 0], [0.2, 1], [0.26, 0.15], [0.42, 1], [0.48, 0.3], [0.6, 1]];
  function neonPower(t) { let v = 0; for (const [at, p] of IGNITE) if (t >= at) v = p; return v; }
  function drawNeon(dt) {
    neon.t += dt;
    const power = neonPower(neon.t);
    const cx = focus.x * W, cy = focus.y * H;
    const S = Math.min(W, H) * 0.5;
    const map = (x, y) => [cx + ((x - 30) / 60) * S, cy + ((y - 30) / 60) * S];
    const rise = Math.max(0, audio.bass - audio.bassAvg);
    neon.glow += (Math.min(1, rise * 3 + audio.beat * 0.6) - neon.glow) * Math.min(1, dt * (rise > 0.05 ? 18 : 4));
    const c = accent();
    const white = `rgba(${Math.min(255, c[0] + 150)},${Math.min(255, c[1] + 150)},${Math.min(255, c[2] + 150)},${0.95 * power})`;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // the light the sign casts on the wall around it
    const halo = ctx.createRadialGradient(cx, cy, S * 0.2, cx, cy, S * 1.3);
    halo.addColorStop(0, rgba(c, (0.03 + (neon.bassGlow || 0) * 0.22) * power));
    halo.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, W, H);
    // Tubes, drawn like a real sign: thin glass, a white-hot core, a soft glow in layers, and a
    // small gap in each tube (the electrodes). The shape never moves: the music sets how brightly
    // each tube burns, from off (0 %) to full (100 %), smoothly (quick to light up, slower to fade).
    // The outer frame follows the bass, the inner frame the mids, the K the whole track; each is
    // measured between its own recent low and high, so quiet and loud records both use the full range.
    // The glow (its size and strength) and the light on the wall follow the bass.
    const unit = S / 60;
    // The neon measures the sound itself, in decibels: the shared 0..1 levels saturate on loudly
    // mastered records (the bass then sits at 1 all the time), which leaves nothing to follow.
    // Energy of three bands (bass, mids, whole track), each placed between its recent low and its
    // recent high (a slowly moving window of a few dB): proportional, never all or nothing.
    const an = getAnalyser();
    const db = neon.db || (neon.db = new Float32Array(256));
    if (an) an.getFloatFrequencyData(db); else db.fill(-140);
    const energy = (from, to) => { let p = 0; for (let k = from; k < to; k++) p += Math.pow(10, Math.max(-140, db[k]) / 10); return 10 * Math.log10(p / (to - from) + 1e-14); };
    const src = [energy(1, 6), energy(6, 48), energy(1, 180)]; // ~90-500 Hz, 500 Hz-4 kHz, all
    for (let t = 0; t < 3; t++) {
      const x = src[t];
      if (neon.peak[t] == null || !isFinite(neon.peak[t])) { neon.peak[t] = x + 3; neon.floor[t] = x - 9; }
      neon.peak[t] = Math.max(x, neon.peak[t] - dt * 1.5);   // dB per second
      neon.floor[t] = Math.min(x, neon.floor[t] + dt * 1.2);
      if (neon.peak[t] - neon.floor[t] < 6) neon.floor[t] = neon.peak[t] - 6; // at least 6 dB of range
      const target = Math.min(1, Math.max(0, (x - neon.floor[t]) / (neon.peak[t] - neon.floor[t])));
      neon.lit[t] += (target - neon.lit[t]) * Math.min(1, dt * (target > neon.lit[t] ? 16 : 6));
    }
    // kicks: the bass jumping above its short average (in dB) flashes the outer frame and the glow
    neon.bassAvg = neon.bassAvg == null ? src[0] : neon.bassAvg + (src[0] - neon.bassAvg) * Math.min(1, dt * 4);
    const kick = Math.min(1, Math.max(0, (src[0] - neon.bassAvg - 1.5) / 4));
    neon.kick = Math.max(kick, (neon.kick || 0) - dt * 4);
    neon.lit[0] = Math.min(1, neon.lit[0] + neon.kick * 0.3);
    const bassTarget = Math.min(1, neon.lit[0] * 0.7 + neon.kick * 0.5);
    neon.bassGlow = (neon.bassGlow || 0) + (bassTarget - (neon.bassGlow || 0)) * Math.min(1, dt * (bassTarget > (neon.bassGlow || 0) ? 14 : 4));
    const bassGlow = neon.bassGlow;
    const whiteA = (a) => `rgba(${Math.min(255, c[0] + 160)},${Math.min(255, c[1] + 160)},${Math.min(255, c[2] + 160)},${a})`;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    NEON_TUBES.forEach((tube, ti) => {
      const n = tube.length, gap = Math.round(n * 0.012);
      const p = new Path2D();
      for (let i = gap; i <= n - gap; i++) {
        const [px, py] = map(tube[i % n][0], tube[i % n][1]);
        i === gap ? p.moveTo(px, py) : p.lineTo(px, py);
      }
      const lit = neon.lit[Math.min(2, ti)] * power;
      // the glass tube, visible even when off
      ctx.globalCompositeOperation = 'source-over';
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(255,255,255,.07)';
      ctx.lineWidth = unit * 0.75;
      ctx.stroke(p);
      if (lit < 0.01) return;
      ctx.globalCompositeOperation = 'lighter';
      // glow: wide and faint, then tighter; its reach and strength follow the bass
      ctx.shadowColor = rgba(c, lit);
      ctx.shadowBlur = unit * (3 + bassGlow * 12);
      ctx.strokeStyle = rgba(c, (0.08 + bassGlow * 0.4) * lit);
      ctx.lineWidth = unit * (1.2 + bassGlow * 1.4);
      ctx.stroke(p);
      ctx.shadowBlur = unit * (1 + bassGlow * 2.5);
      ctx.strokeStyle = rgba(c, 0.9 * lit);
      ctx.lineWidth = unit * 0.7;
      ctx.stroke(p);
      ctx.shadowBlur = 0;
      ctx.strokeStyle = whiteA(0.95 * lit);
      ctx.lineWidth = unit * 0.28;
      ctx.stroke(p);
    });
    ctx.globalCompositeOperation = 'lighter';
    // sparks: thrown off the tubes on every kick, falling with gravity
    if (power > 0.9 && neon.kick > 0.5 && neon.prevBeat <= 0.5) {
      for (let k = 0; k < 36 + Math.round(audio.bass * 40); k++) {
        const tube = NEON_TUBES[Math.floor(Math.random() * NEON_TUBES.length)], [x, y, nx, ny] = tube[Math.floor(Math.random() * tube.length)];
        const [px, py] = map(x, y), sp = S * (0.3 + Math.random() * 0.9);
        const a = Math.atan2(ny, nx) + (Math.random() - 0.5) * 1.4;
        neon.sparks.push({ x: px, y: py, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - S * 0.2, life: 0.5 + Math.random() * 0.7, age: 0 });
      }
      if (neon.sparks.length > 400) neon.sparks.splice(0, neon.sparks.length - 400);
    }
    neon.prevBeat = neon.kick;
    ctx.lineWidth = Math.max(1, unit * 0.22);
    for (let i = neon.sparks.length - 1; i >= 0; i--) {
      const s = neon.sparks[i];
      s.age += dt;
      if (s.age >= s.life) { neon.sparks.splice(i, 1); continue; }
      const ox = s.x, oy = s.y;
      s.vy += S * 1.6 * dt; s.vx *= Math.exp(-dt * 1.5);
      s.x += s.vx * dt; s.y += s.vy * dt;
      const k = 1 - s.age / s.life;
      ctx.strokeStyle = s.age < 0.12 ? white : rgba(c, k);
      ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(s.x, s.y); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /* ================= loop ================= */
  const DRAW = { topo: drawTopo, circle: drawCircle, spectro: drawSpectro, aurora: drawAurora, sphere: drawSphere, neon: drawNeon };
  function frame(now) {
    raf = 0;
    if (!active || mode === 'cover' || document.hidden) return;
    const dt = Math.min(0.1, (now - (last || now)) / 1000);
    last = now;
    readAudio(dt);
    // the music sets the pace: slow drift in quiet parts, livelier when it is loud
    time += dt * (0.35 + audio.level * 1.6);
    // fractal zoom: one loop (x1.5 to x2) every ~2.5 s in quiet parts, faster when the music is loud
    // It reacts to the contrasts of the music rather than to its volume: punch = how far the bass
    // jumps above its recent average, plus the kicks. Quick attack, slower release: the dive
    // surges forward on the hits and settles back in between (eased: never a jolt).
    if (mode === 'julia') {
      const hit = Math.min(1, Math.max(0, audio.bass - audio.bassAvg) * 4 + audio.beat * 0.6);
      punch += (hit - punch) * Math.min(1, dt * (hit > punch ? 14 : 3));
      const target = 0.2 + audio.level * 0.35 + punch * 1.6;
      zoomSpeed += (target - zoomSpeed) * Math.min(1, dt * (target > zoomSpeed ? 6 : 1.8));
      zoomPhase = (zoomPhase + dt * zoomSpeed) % 1;
    }
    resize();
    if (GL_MODES.has(mode)) drawGL(); else DRAW[mode](dt);
    // adaptive quality from the time between frames (this also catches a busy graphics chip,
    // whose work does not show in the drawing time): too slow -> fewer pixels, room -> more
    if (dt > 0) {
      avgMs = avgMs * 0.92 + dt * 1000 * 0.08;
      if (avgMs > 24 && scale > 0.35) { scale = Math.max(0.35, scale - 0.05); avgMs = 17; }
      else if (avgMs < 17.5 && scale < 1) scale = Math.min(1, scale + 0.01);
    }
    schedule();
  }
  function schedule() {
    if (raf || !active || mode === 'cover') return;
    raf = requestAnimationFrame(frame);
  }
  function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } last = 0; }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });

  function clearAll() {
    ctx.clearRect(0, 0, c2d.width, c2d.height);
    if (gl) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
  }
  return {
    get mode() { return mode; },
    setMode(m) {
      if (!ALL_MODES.includes(m)) m = 'cover';
      if (m === SECRET_VIZ && mode !== m) { neon.t = 0; neon.sparks.length = 0; } // the sign lights up again
      mode = m;
      c2d.hidden = mode === 'cover' || GL_MODES.has(mode);
      cgl.hidden = !GL_MODES.has(mode);
      stop();
      clearAll();
      schedule();
    },
    setActive(on) { active = on; if (on) schedule(); else stop(); },
    wake() { schedule(); },
  };
}
