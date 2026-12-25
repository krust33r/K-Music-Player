// Audio visualizers of the now-playing view, drawn on the GPU (WebGL). The first one is the record
// and the light behind the cover; the eleven others replace the cover as the focal point and spread
// under the whole view.
//
// Lightness, so modest computers keep up:
// - drawn at a reduced resolution, then scaled up by the browser (organic effects hide it);
// - adaptive quality: the frame time is measured and the resolution goes down (or back up);
// - nothing is computed while the view is closed or the window hidden, and less when the music is
//   paused (the image settles, then the loop slows down to about thirty frames per second).

export const VIZ_MODES = ['cover', 'topo', 'circle', 'spectro', 'aurora', 'julia', 'nebula', 'sphere', 'waves', 'kaleido', 'plasma', 'lasers'];

export function createVisualizer({ canvas, getAnalyser, getAccent, getCover, getFocus, getRecord, onLean, onNoGL }) {
  let mode = 'cover', active = false, raf = 0, last = 0, time = 0, zoomPhase = 0, zoomSpeed = 0.4, punch = 0;
  let scale = 0.75;            // render scale (× device pixels), adapted to the frame time
  let avgMs = 16, still = 0;   // still: seconds of silence
  const pointer = { x: 0, y: 0 }; // over the view, -1..1 from its centre
  const freq = new Uint8Array(256);
  const spec = new Float32Array(64);       // smoothed log-spaced spectrum, 0..1
  const audio = { bass: 0, mid: 0, high: 0, level: 0, beat: 0, bassAvg: 0 };

  /* ---------------- audio features ---------------- */
  // 64 bands on a logarithmic scale (bins 1..200 of 256: up to ~17 kHz)
  const bandBins = Array.from({ length: 65 }, (_, i) => Math.round(Math.pow(200, i / 64)));
  function readAudio(dt) {
    const an = getAnalyser();
    if (an) an.getByteFrequencyData(freq); else freq.fill(0);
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

  /* ---------------- contrasts ----------------
     What moves in the music rather than how loud it is: every value is placed between its own recent
     low and recent high, so a quiet song and a saturated one both use the full range, from 0 to 1.
     lit: bass, mids, whole track. bands: 16 bands, lows first. kick: the bass jumping (falls back in
     a quarter of a second); age and hit: time since the last kick and its strength (kicks: the last four). flow: a clock
     that follows the energy without ever stopping or racing. */
  const dyn = { lit: new Float32Array(3), lo: [], hi: [], bands: new Float32Array(16), level: new Float32Array(16), bLo: [], bHi: [], kick: 0, hit: 0, age: 9, kicks: new Float32Array([9, 0, 9, 0, 9, 0, 9, 0]), slot: 0, avg: null, flow: Math.random() * 200, spin: Math.random() * 6, spinV: 0, db: new Float32Array(256) };
  const BAND_BINS = [1, 2, 3, 4, 5, 7, 9, 12, 16, 22, 30, 41, 56, 76, 104, 142, 200]; // 86 Hz per bin
  function readDynamics(dt) {
    const an = getAnalyser();
    if (an) an.getFloatFrequencyData(dyn.db); else dyn.db.fill(-140);
    const energy = (from, to) => { let p = 0; for (let k = from; k < to; k++) p += Math.pow(10, Math.max(-140, dyn.db[k]) / 10); return 10 * Math.log10(p / (to - from) + 1e-14); };
    const src = [energy(1, 6), energy(6, 48), energy(1, 180)], quiet = dyn.quiet = src[2] < -100;
    for (let t = 0; t < 3; t++) {
      const x = src[t];
      if (dyn.hi[t] == null) { dyn.hi[t] = x + 3; dyn.lo[t] = x - 9; }
      dyn.hi[t] = Math.max(x, dyn.hi[t] - dt * 1.5);
      dyn.lo[t] = Math.min(x, dyn.lo[t] + dt * 1.2);
      if (dyn.hi[t] - dyn.lo[t] < 6) dyn.lo[t] = dyn.hi[t] - 6; // at least 6 dB
      const target = quiet ? 0 : Math.min(1, Math.max(0, (x - dyn.lo[t]) / (dyn.hi[t] - dyn.lo[t])));
      dyn.lit[t] += (target - dyn.lit[t]) * Math.min(1, dt * (target > dyn.lit[t] ? 16 : 5));
    }
    for (let i = 0; i < 16; i++) { // in decibels too: the volume slider does not change the picture
      const x = dyn.level[i] = energy(BAND_BINS[i], BAND_BINS[i + 1]);
      if (dyn.bHi[i] == null) { dyn.bHi[i] = x + 3; dyn.bLo[i] = x - 12; }
      dyn.bHi[i] = Math.max(x, dyn.bHi[i] - dt * 1.5);
      dyn.bLo[i] = Math.min(x, dyn.bLo[i] + dt * 1.5);
      if (dyn.bHi[i] - dyn.bLo[i] < 9) dyn.bLo[i] = dyn.bHi[i] - 9;
      const target = quiet ? 0 : Math.pow(Math.min(1, Math.max(0, (x - dyn.bLo[i]) / (dyn.bHi[i] - dyn.bLo[i]))), 1.6);
      dyn.bands[i] += (target - dyn.bands[i]) * Math.min(1, dt * (target > dyn.bands[i] ? 20 : 6));
    }
    dyn.avg = dyn.avg == null ? src[0] : dyn.avg + (src[0] - dyn.avg) * Math.min(1, dt * 4);
    const kick = quiet ? 0 : Math.min(1, Math.max(0, (src[0] - dyn.avg - 1.5) / 4));
    dyn.age += dt;
    for (let i = 0; i < 4; i++) dyn.kicks[i * 2] += dt;
    if (kick > 0.35 && dyn.age > 0.22 && kick > dyn.kick) { dyn.age = 0; dyn.hit = kick; dyn.slot = (dyn.slot + 1) % 4; dyn.kicks[dyn.slot * 2 + 1] = kick; dyn.kicks[dyn.slot * 2] = 0; }
    dyn.kick = Math.max(kick, dyn.kick - dt * 4);
    dyn.flow += dt * (0.35 + dyn.lit[2] * 0.75 + dyn.kick * 0.8);
    dyn.spinV += ((0.05 + dyn.lit[2] * 0.06 + dyn.kick * 0.9) - dyn.spinV) * Math.min(1, dt * 7); // eased: turns, never jerks
    dyn.spin = (dyn.spin + dt * dyn.spinV) % (Math.PI * 2);
  }
  // the album cover as a texture (kaleidoscope), with the range of its greys so that dark and pale
  // covers both give a contrasted figure
  const cover = { url: undefined, tex: null, ready: false, show: 0, tone: [0, 1], curve: 1.6 };
  function loadCover() {
    const url = getCover?.() || null;
    if (url === cover.url) return;
    cover.url = url;
    cover.show = 0;
    cover.pending = !!url;
    if (!url) { cover.ready = false; cover.tone = [0.25, 0.75]; cover.curve = 1.8; return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cover.url !== url || !gl) return;
      const cv = document.createElement('canvas');
      cv.width = cv.height = 512;                          // a power of two: smooth when made smaller
      const c = cv.getContext('2d', { willReadFrequently: true });
      c.drawImage(img, 0, 0, 512, 512);
      const px = c.getImageData(0, 0, 512, 512).data, greys = [];
      for (let i = 0; i < px.length; i += 4 * 61) greys.push((px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) / 255);
      greys.sort((a, b) => a - b);
      cover.tone = [greys[Math.floor(greys.length * 0.08)], greys[Math.floor(greys.length * 0.96)]];
      // curve that brings the middle grey of any cover to the same darkness: a pale one keeps contrast
      const [lo, hi] = cover.tone, mid = (greys[greys.length >> 1] - lo) / Math.max(0.08, hi - lo);
      cover.curve = Math.min(5, Math.max(0.9, Math.log(0.16) / Math.log(Math.min(0.92, Math.max(0.05, mid)))));
      cover.tex ||= gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, cover.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, cv);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      cover.ready = true;
      cover.pending = false;
    };
    img.onerror = () => { if (cover.url === url) { cover.ready = cover.pending = false; cover.tone = [0.25, 0.75]; cover.curve = 1.8; } };
    img.src = url;
  }

  /* ---------------- sizing ---------------- */
  let W = 0, H = 0, focus = { x: 0.3, y: 0.5, r: 0.2, room: 2 }; // room: from its centre to the text, in half covers
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const glScale = mode === 'nebula' ? 0.75 : 1; // the nebula is soft: fewer pixels do; the others need them all (fine lines)
    W = Math.max(1, Math.round(canvas.clientWidth * dpr * scale * glScale));
    H = Math.max(1, Math.round(canvas.clientHeight * dpr * scale * glScale));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    // focal point = where the cover is in this view (normalized to the canvas)
    const f = getFocus(), r = canvas.getBoundingClientRect();
    if (f && r.width) focus = { x: (f.x - r.left) / r.width, y: (f.y - r.top) / r.height, r: f.r / r.height, room: f.room / f.r };
  }

  /* ================= shared pieces ================= */
  const accent = () => getAccent() || [198, 255, 26];
  // One row of the spectrum: 96 points, low frequencies first (log scale), from the raw spectrum with
  // its local contrast boosted so every band makes its own peak or valley
  const TP = 96, tRaw = new Float32Array(TP), tBins = Array.from({ length: TP }, (_, i) => Math.round(2 + Math.pow(i / (TP - 1), 1.8) * 190));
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
  // Peaks rounded along the row, never in time: smooth to the eye, as quick as the music
  function rounded(row, sigma) {
    const out = new Float32Array(TP), reach = Math.ceil(sigma * 2.7);
    let before = 0, after = 0;
    for (let i = 0; i < TP; i++) {
      let sum = 0, w = 0;
      for (let k = -reach; k <= reach; k++) { const j = i + k, g = Math.exp(-k * k / (2 * sigma * sigma)); sum += row[j < 0 ? -j : j >= TP ? 2 * TP - 2 - j : j] * g; w += g; }
      out[i] = sum / w; after = Math.max(after, out[i]); before = Math.max(before, row[i]);
    }
    const lift = after > 0.001 ? Math.min(2.2, before / after) : 1; // rounding lowers the peaks: back to their height
    for (let i = 0; i < TP; i++) out[i] = Math.min(1, out[i] * lift);
    return out;
  }
  // The recent rows as a texture for the shaders (16 bits per height, in two channels). A new row every
  // 1/30 s; `phase` says how far the next one is, so what is drawn glides at any frame rate.
  function history(ages, shape) {
    const rows = Array.from({ length: ages }, () => new Float32Array(TP)), data = new Uint8Array(TP * ages * 2);
    let tex = null, tick = 0;
    return {
      get phase() { return tick * 30; },
      update(dt) {
        tick += dt;
        let fresh = false;
        while (tick >= 1 / 30) { tick -= 1 / 30; rows.pop(); rows.unshift(shape(topoLine())); fresh = true; }
        gl.activeTexture(gl.TEXTURE0);
        if (!tex) { tex = texture(gl.CLAMP_TO_EDGE); fresh = true; } else gl.bindTexture(gl.TEXTURE_2D, tex);
        if (!fresh) return;
        let o = 0;
        for (const row of rows) for (let i = 0; i < TP; i++) { const v = Math.round(Math.min(1, row[i]) * 65535); data[o++] = v >> 8; data[o++] = v & 255; }
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE_ALPHA, TP, ages, 0, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, data);
      },
    };
  }
  function texture(wrap) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const [k, v] of [['MIN_FILTER', gl.LINEAR], ['MAG_FILTER', gl.LINEAR], ['WRAP_S', wrap], ['WRAP_T', gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, gl['TEXTURE_' + k], v);
    return tex;
  }
  function ribbons(first, lines, segs) { // triangles for a set of lines, as (start, line, corner)
    const out = [];
    for (let l = 0; l < lines; l++) for (let i = 0; i < segs; i++) for (const corner of [0, 1, 2, 2, 1, 3]) out.push(i / segs, l + first, corner);
    return out;
  }

  /* ================= WebGL modes ================= */
  let gl = null, quad = null, minmax = null, progs = {};
  const VERT = 'attribute vec2 p; varying vec2 uv; void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }';
  const HEAD = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 uv; uniform vec2 u_res, u_center; uniform float u_time, u_bass, u_mid, u_high, u_level, u_beat; uniform vec3 u_color;
vec2 P(){ return (uv - u_center) * vec2(u_res.x / u_res.y, 1.0); }
`;
  // the contrasts of the music (readDynamics) and some noise
  const PULSE = `uniform vec3 u_lit; uniform float u_kick, u_hit, u_age, u_flow, u_b[16];
    float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453); }
    float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
    float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
    mat2 turn(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
    float at16(float x){ float v = 0.0; for (int i = 0; i < 16; i++) v += u_b[i] * max(0.0, 1.0 - abs(x - float(i))); return v; }
`;
  const DYN = PULSE + `
    // light on a transparent canvas: as opaque as it is bright, softly limited, with a grain finer
    // than one step of colour (no visible bands in the dark gradients)
    vec4 lightOut(vec3 c){
      float m = max(c.r, max(c.g, c.b));
      c *= (1.0 - exp(-m * 1.5)) / max(m, 1e-4);           // the hue is kept, only the strength is limited
      c = max(c + (hash(gl_FragCoord.xy) - 0.5) / 255.0, 0.0);
      return vec4(c, max(c.r, max(c.g, c.b)));
    }
`;
  /* ---------------- air: mist, shock waves and motes, shared by the scenes ----------------
     mist: a slow fog lit from a point (u_at) that fades around it (u_spread); the bass feeds its light.
     u_shock > 0: every kick sends a ring of light from that radius.
     motes: a few hundred grains of light whose place is computed from their random numbers and the
     clock alone (nothing to keep between frames). u_kind: 0 embers rising from the ground, 1 thrown
     off a ring, 2 flying past the viewer, 3 carried along with the sound, 4 stars. */
  const AIR = `uniform vec2 u_kicks[4]; uniform float u_px;`; // the last four kicks: time since, strength
  const MOTES = 520;
  const MOTES_VERT = `precision highp float;
    attribute vec4 g; uniform vec2 u_res, u_center, u_at; uniform float u_kind, u_ground, u_ring, u_flip, u_dive, u_amt;
    ` + AIR + PULSE + `uniform float u_spin;
    varying float v_a, v_white;
    void main(){
      const float PI = 3.14159265;
      vec2 view = vec2(u_res.x / u_res.y, 1.0), lo = -u_center * view, hi = (1.0 - u_center) * view, p;
      float band = at16(g.z * 15.0), a, white, size = 0.7 + 1.1 * g.y, life;
      if (u_kind < 0.5) {                                  // embers: up from the ground, swaying
        life = fract(u_flow * (0.05 + 0.08 * g.y) + g.w);
        p = vec2(mix(lo.x, hi.x, g.x) + 0.05 * sin(u_flow * 0.8 + g.z * 40.0 + life * 7.0), u_ground + life * (0.30 + 0.75 * g.y));
        a = sin(life * PI) * (0.10 + 0.95 * band * band); white = band * 0.6;
      } else if (u_kind < 1.5) {                           // off a ring: a steady stream, and a burst on each kick
        float r, ang = g.x * 2.0 * PI;
        if (g.w < 0.55) {
          life = fract(u_flow * (0.10 + 0.14 * g.y) + g.w * 7.0);
          r = u_ring * (1.0 + life * 1.7); ang += life * 0.9 + u_spin * 0.5;
          a = pow(1.0 - life, 1.4) * smoothstep(0.0, 0.1, life) * (0.06 + 0.9 * band * band);
        } else {
          int slot = int(g.z * 3.99); vec2 k = u_kicks[slot];
          life = k.x * (0.6 + 0.9 * g.y);
          r = u_ring * (0.9 + 2.3 * (1.0 - exp(-life * 1.5))); ang += 0.35 * life;
          a = k.y * exp(-life * 2.3); size *= 1.25;
        }
        p = u_at + r * vec2(cos(ang), sin(ang)); white = a * 0.7;
      } else if (u_kind < 2.5) {                           // towards us, from the vanishing point
        life = fract(u_dive * (0.18 + 0.16 * g.y) + g.w);
        p = u_at + (0.02 + 0.05 * g.z) * exp(life * 4.0) * vec2(cos(g.x * 2.0 * PI), sin(g.x * 2.0 * PI));
        a = smoothstep(0.05, 0.5, life) * (0.18 + 0.8 * band * band + 0.5 * u_kick); size *= 0.5 + life * 1.8; white = 0.25 + 0.5 * band;
      } else if (u_kind < 3.5) {                           // along with the sound, at the height of their band
        life = fract(u_flow * (0.05 + 0.07 * g.y) + g.w);
        p = vec2(mix(lo.x, hi.x, life), mix(lo.y + 0.14, hi.y - 0.14, u_flip > 0.5 ? 1.0 - g.z : g.z) + 0.05 * sin(life * 9.0 + g.x * 40.0) + (g.x - 0.5) * 0.10);
        a = pow(1.0 - life, 1.2) * smoothstep(0.0, 0.06, life) * (0.05 + 1.0 * band * band); white = band * 0.65;
      } else {                                             // stars: far away, twinkling; a few bright ones
        float big = pow(g.w, 9.0);
        p = vec2(mix(lo.x, hi.x, fract(g.x + u_flow * 0.0012 * (0.4 + g.w))), mix(lo.y, hi.y, g.y));
        a = (0.16 + 0.24 * g.w + 0.75 * big) * (0.62 + 0.38 * sin(u_flow * (1.0 + 2.5 * g.z) + g.z * 60.0)) + big * 0.6 * band;
        a *= smoothstep(u_ground, u_ground + 0.30, p.y); size = 0.55 + 0.4 * g.z + 2.2 * big; white = 0.75;
      }
      if (u_kind < 3.5 && g.y > 0.955) { size *= 4.5; a *= 0.20; white = 0.0; } // a few, close to us and out of focus
      v_a = a * u_amt; v_white = clamp(white, 0.0, 0.9);
      gl_PointSize = max(1.5, u_px * size * 3.6);
      gl_Position = vec4((p / view + u_center) * 2.0 - 1.0, 0.0, 1.0);
    }`;
  const MOTES_FRAG = `precision highp float;
    varying float v_a, v_white; uniform vec3 u_color;
    void main(){
      float d = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5));
      float al = min(1.0, d * d * v_a * 1.5);
      gl_FragColor = vec4(mix(u_color, vec3(1.0), v_white * d) * al, al);
    }`;
  let motesBuf = null;
  function mist(at, spread, amt, shock = 0) {
    const p = use('mist');
    p.set('u_at', ...at); p.set('u_spread', ...spread); p.set('u_amt', amt); p.set('u_shock', shock);
    p.draw(quad, 'p', 2, 3);
  }
  function motes(kind, count, amt, o = {}) {
    if (!motesBuf) motesBuf = fill(Float32Array.from({ length: MOTES * 4 }, Math.random));
    const p = use('motes');
    p.set('u_kind', kind); p.set('u_amt', amt); p.set('u_at', ...(o.at || [0, 0])); p.set('u_ground', o.ground ?? -1);
    p.set('u_ring', o.ring ?? 0.2); p.set('u_flip', o.flip ? 1 : 0); p.set('u_dive', dive);
    p.draw(motesBuf, 'g', 4, count, gl.POINTS);
  }
  const leftEdge = () => -focus.x * (W / H); // of the view, in the units of P()

  // 1. Cover and record: the view shown by default. The sleeve is the page's own image; everything else
  // is drawn here, behind it: light, waves and embers, then the record (see FRAG.glow and FRAG.record).
  // Both lean together, slowly, and a little towards the pointer. The record slides out of the sleeve
  // when the view opens, and goes back in to come out with its new label when the album changes.
  const DISC_ROWS = 54, TURN = 1.8; // 33 1/3 rpm: one turn in 1.8 s, that is 54 rows of sound
  // each row burns with the strength of its instant, so the beats show as strokes across the grooves
  const discRows = history(DISC_ROWS + 2, (row) => { const power = 0.18 + 0.52 * dyn.lit[2] + 0.55 * dyn.kick; return rounded(row, 1.0).map((v) => v * power); });
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const disc = { slide: 0, v: 0, wait: 0, turn: 0, speed: 0, lean: 0, x: 0, y: 0, gaps: new Float32Array(24) };
  const putAway = (wait) => { disc.slide = disc.v = disc.lean = 0; disc.wait = wait; };
  function drawCover(dt) {
    const d = disc, now = getRecord();
    const swap = cover.url !== undefined && cover.url !== (getCover() || null);
    if (!swap || d.slide < 0.05) loadCover();
    d.wait = Math.max(0, d.wait - dt);
    const h = Math.min(dt, 0.033);
    d.v += (((d.wait || swap || cover.pending ? 0 : 1) - d.slide) * 46 - d.v * 11.5) * h;
    d.slide = Math.max(0, d.slide + d.v * h);
    d.speed += ((now.playing ? 1 : 0) - d.speed) * Math.min(1, dt * (now.playing ? 3 : 1.8)); // spins up, winds down
    d.turn = (d.turn + (dt * d.speed * Math.PI * 2) / TURN) % (Math.PI * 2);
    d.lean += ((calm.matches ? 0 : 1) - d.lean) * Math.min(1, dt * 1.2);
    d.x += (pointer.x - d.x) * Math.min(1, dt * 3); d.y += (pointer.y - d.y) * Math.min(1, dt * 3);
    const a = d.lean * (0.050 * Math.sin(dyn.flow * 0.19 + 1.3) - 0.055 * d.y), b = d.lean * (0.090 * Math.sin(dyn.flow * 0.23) + 0.085 * d.x);
    const grow = 1 + 0.014 * dyn.kick, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    onLean(a, b, grow);

    const reach = Math.min(1, Math.max(0.6, (focus.room - 1.04) / 0.8)); // it stops just before the text
    const own = (p) => { p.set('u_slide', d.slide * reach); p.set('u_radius', focus.r * grow); };
    picture('glow', own);
    motes(1, MOTES, 0.9, { at: [focus.r * 0.5, 0], ring: focus.r * 1.02 });
    motes(0, 110, 0.6, { ground: focus.y - 1 });
    gl.blendFunc(gl.ZERO, gl.SRC_ALPHA); picture('veil');
    matter();
    discRows.update(dt * d.speed);
    picture('record', (p) => {
      own(p);
      p.int('u_hist', 0); p.int('u_cover', 1);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, cover.tex); gl.activeTexture(gl.TEXTURE0);
      p.set('u_hasCover', cover.ready ? 1 : 0);
      p.set('u_turn', d.turn); p.set('u_phase', discRows.phase); p.set('u_play', d.speed);
      p.set('u_played', now.played ?? -1); p.set('u_count', Math.min(24, now.gaps.length));
      d.gaps.set(now.gaps.slice(0, 24)); p.list('u_gaps', '1fv', d.gaps);
      p.set('u_ex', cb, -sa * sb, -ca * sb); p.set('u_ey', 0, ca, -sa); p.set('u_ez', sb, cb * sa, cb * ca); // the axes of the leaning plane
    });
    screen();
  }

  // 2. Topography: the recent history of the spectrum as ridges in perspective, drawn standing: peaks
  // pointing right, low frequencies at the top. The newest ridge enters from beyond the left edge and
  // the older ones recede to the right, under the text, fainter and fainter. Each ridge hides what is behind it (depth
  // buffer) and its flank is lit from the crest down. The peaks burn towards white, a wave of light
  // runs into the past on each kick, embers fly off with the sound.
  const TOPO_LINES = 40, TOPO_SEG = 190, topoRows = history(TOPO_LINES, (row) => rounded(row, 1.15));
  let topoBuf = null;
  const TOPO_VERT = `precision highp float;
    attribute vec3 v; uniform vec2 u_res, u_center; uniform float u_phase, u_fill, u_kick; uniform sampler2D u_hist;
    ` + AIR + `
    varying float v_edge, v_w, v_power, v_white;
    float height(float x, float line){
      vec4 t = texture2D(u_hist, vec2((x * ${(TP - 1).toFixed(1)} + 0.5) / ${TP.toFixed(1)}, (line + 0.5) / ${TOPO_LINES.toFixed(1)}));
      return (t.r * 65280.0 + t.a * 255.0) / 65535.0 * pow(max(0.0, sin(x * 3.14159265)), 1.4); // calm at both ends
    }
    void main(){
      float end = mod(v.z, 2.0), side = v.z < 1.5 ? -1.0 : 1.0, z = (v.y + u_phase) / ${TOPO_LINES.toFixed(1)}, persp = 1.0 - z * 0.5;
      float x0 = v.x, x1 = v.x + 1.0 / ${TOPO_SEG.toFixed(1)}, h0 = height(x0, v.y), h1 = height(x1, v.y), h = mix(h0, h1, end), x = mix(x0, x1, end);
      float ground = u_res.x * (-0.06 + z * 0.84), rise = u_res.x * 0.20 * persp, tall = u_res.y * 0.96 * persp;
      vec2 a = vec2(ground + h0 * rise, u_center.y * u_res.y - (x0 - 0.5) * tall), b = vec2(ground + h1 * rise, u_center.y * u_res.y - (x1 - 0.5) * tall), at = mix(a, b, end);
      float wave = 0.0;
      for (int i = 0; i < 4; i++) wave += u_kicks[i].y * exp(-u_kicks[i].x * 1.6) * exp(-pow((z - u_kicks[i].x * 0.85) * 8.0, 2.0));
      float far = pow(max(0.0, 1.0 - z), 1.6), ends = smoothstep(0.0, 0.18, x) * smoothstep(1.0, 0.82, x);
      v_white = clamp((h * h * 1.1 + wave * 0.5) * (1.0 - z), 0.0, 0.85);
      if (u_fill > 0.5) {
        if (side > 0.0) at.x = ground - 1.0;
        v_edge = side > 0.0 ? 0.0 : 1.0; v_w = 0.0;
        v_power = ends * far * (0.10 + 0.55 * h + 0.35 * wave);
      } else {
        vec2 t = b - a; float len = length(t); t = len > 1e-3 ? t / len : vec2(1.0, 0.0);
        v_w = u_px * (0.70 + 0.35 * h) * persp;
        v_power = ends * far * (0.60 + 0.80 * h + 0.9 * wave);
        v_edge = side * (v_w + 7.0 * u_px);
        at += vec2(-t.y, t.x) * v_edge + t * (end * 2.0 - 1.0) * v_w * 0.7;
      }
      gl_Position = vec4(at / u_res * 2.0 - 1.0, z * 1.6 - 0.8 - (u_fill > 0.5 ? 0.0 : 0.006), 1.0);
    }`;
  const TOPO_FRAG = `precision highp float;
    varying float v_edge, v_w, v_power, v_white; uniform vec3 u_color; uniform float u_fill, u_px;
    void main(){
      float al;
      if (u_fill > 0.5) al = v_power * v_edge * v_edge * 0.55;               // the flank, lit from the crest down
      else { float d = abs(v_edge); al = clamp(v_w + 0.5 - d, 0.0, 1.0) * v_power + exp(-d * d / (7.0 * u_px * u_px)) * v_power * (0.10 + 0.35 * v_white); }
      al = min(1.0, al);
      gl_FragColor = vec4(mix(u_color, vec3(1.0), u_fill > 0.5 ? 0.0 : v_white) * al, al);
    }`;
  function drawTopo(dt) {
    const left = leftEdge();
    mist([left + 0.1, 0], [1.6, 2.2], 0.30);
    if (!topoBuf) topoBuf = fill(new Float32Array(ribbons(0, TOPO_LINES, TOPO_SEG))); // front to back: a ridge is drawn before what it hides
    topoRows.update(dt);
    const p = use('topo'), count = TOPO_LINES * TOPO_SEG * 6;
    p.set('u_phase', topoRows.phase); p.int('u_hist', 0);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    p.set('u_fill', 1); p.draw(topoBuf, 'v', 3, count);
    gl.depthMask(false);
    brightest(true); p.set('u_fill', 0); p.draw(topoBuf, 'v', 3, count); brightest(false);
    gl.depthMask(true); gl.disable(gl.DEPTH_TEST);
    motes(3, 300, 0.9, { flip: true });
  }

  // 3. Circular spectrum: a ring of radial bars around a hollow heart. Each bar grows outwards and
  // inwards from the ring, its tip burning towards white, and the whole ring turns, faster when the
  // music is loud, with a push on the kicks. Fog glows in the middle, sparks leave the bars, and each
  // kick sends a ring of light and a burst.
  // 128 bars, each its own band all the way round (no mirror): lows to highs, clockwise from the top
  const CB = 128, cbBins = Array.from({ length: CB }, (_, i) => Math.round(1 + Math.pow(i / (CB - 1), 1.7) * 180)), cbVal = new Float32Array(CB);
  const cbData = new Float32Array(CB * 6 * 5);
  let cRot = 0, cSpin = 0, circleBuf = null;
  const CIRCLE_VERT = `precision highp float;
    attribute vec4 v; attribute float corner; uniform vec2 u_res, u_center; uniform float u_bar; // v: angle, inner end, outer end, level
    varying vec2 v_at, v_ends; varying float v_level;
    void main(){
      float end = mod(corner, 2.0), side = corner < 1.5 ? -1.0 : 1.0, room = u_bar * 5.0;
      vec2 dir = vec2(cos(v.x), -sin(v.x));
      v_at = vec2(side * room, end > 0.5 ? v.z + room : v.y - room); v_ends = v.yz; v_level = v.w;
      gl_Position = vec4((u_center * u_res + dir * v_at.y + vec2(-dir.y, dir.x) * v_at.x) / u_res * 2.0 - 1.0, 0.0, 1.0);
    }`;
  const CIRCLE_FRAG = `precision highp float;
    varying vec2 v_at, v_ends; varying float v_level; uniform vec3 u_color; uniform float u_bar, u_radius_px, u_kick;
    void main(){
      float d = length(vec2(v_at.x, v_at.y - clamp(v_at.y, v_ends.x, v_ends.y))) / u_bar; // in half bars
      float out_ = smoothstep(u_radius_px, max(v_ends.y, u_radius_px + 1.0), v_at.y);     // 0 on the ring, 1 at the tip
      float in_ = smoothstep(u_radius_px, u_radius_px * 0.2, v_at.y);
      float core = clamp((1.0 - d) * u_bar + 0.5, 0.0, 1.0) * (0.62 + 0.38 * v_level) * (1.0 - 0.6 * in_);
      float glow = exp(-d * d * 0.22) * (0.04 + 0.30 * v_level * v_level + 0.08 * u_kick) * (1.0 - 0.7 * in_);
      float white = smoothstep(0.30, 0.95, v_level) * out_ * 0.95;
      float al = min(1.0, core + glow);
      gl_FragColor = vec4(mix(u_color, vec3(1.0), white * core) * al, al);
    }`;
  function drawCircle(dt) {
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
    const R = Math.min(W, H) * Math.max(0.14, Math.min(0.24, focus.r * 0.6)) * (1 + audio.bass * 0.05);
    let o = 0;
    for (let i = 0; i < CB; i++) {
      // the lows and the highs meet at the top: over ~16 bars on each side the two ends cross-fade
      // (each bar blends with its partner across the seam), so the seam keeps the energy of both
      // ends and has no jump, instead of a loud bar next to a quiet one
      const d = Math.min(i, CB - 1 - i), e = Math.min(1, d / 16), s = e * e * (3 - 2 * e);
      const v = cbVal[i] * s + ((cbVal[i] + cbVal[CB - 1 - i]) / 2) * (1 - s);
      const a = cRot + (i / CB) * Math.PI * 2 - Math.PI / 2;
      const r0 = Math.max(R * 0.22, R - v * R * 0.7), r1 = R + Math.max(1.5, v * R * 1.3); // inwards (never reaching the centre), outwards
      for (const corner of [0, 1, 2, 2, 1, 3]) { cbData[o++] = a; cbData[o++] = r0; cbData[o++] = r1; cbData[o++] = v; cbData[o++] = corner; }
    }
    const ring = R / H;
    mist([0, 0], [9, 9], 0.42, ring);
    mist([0, 0], [70, 70], 1.1);                            // the heart, lit by the bass
    const p = use('circle');
    p.set('u_bar', ((Math.PI * 2 * R) / CB) * 0.17); p.set('u_radius_px', R);
    if (!circleBuf) circleBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, circleBuf); gl.bufferData(gl.ARRAY_BUFFER, cbData, gl.DYNAMIC_DRAW);
    const lv = p.at('v'), lc = p.at('corner');
    gl.enableVertexAttribArray(lv); gl.vertexAttribPointer(lv, 4, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(lc); gl.vertexAttribPointer(lc, 1, gl.FLOAT, false, 20, 16);
    gl.drawArrays(gl.TRIANGLES, 0, CB * 6);
    gl.disableVertexAttribArray(lv); gl.disableVertexAttribArray(lc);
    motes(1, MOTES, 1, { ring: ring * 1.1 });
  }

  // 4. Spectrogram: frequencies over time (lows at the bottom), flowing to the right. The newest sound
  // enters as a line of light on the left. The sound is a relief: lit from the side, its loudest
  // folds white; each kick sweeps it with light, and embers drift along at the height of their band.
  const SC = 1024, SR = 256; // columns kept (60 a second) and frequencies
  const sgram = { tex: null, col: new Uint8Array(SR), raw: new Float32Array(SR), soft: new Float32Array(SR), sum: new Float32Array(SR + 1), head: 0, tick: 0, filled: 0 };
  function drawSpectro(dt) {
    const s = sgram;
    gl.activeTexture(gl.TEXTURE0);
    if (!s.tex) { s.tex = texture(gl.REPEAT); gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, SC, SR, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, new Uint8Array(SC * SR)); }
    else gl.bindTexture(gl.TEXTURE_2D, s.tex);
    s.tick += dt;
    if (s.tick >= 1 / 60) {
      const { raw, sum } = s;
      for (let y = 0; y < SR; y++) { // log scale, interpolated between the bins, highs lifted
        const fb = Math.min(254, Math.pow(200, y / (SR - 1))), b0 = Math.floor(fb), t = fb - b0;
        raw[y] = ((freq[b0] * (1 - t) + freq[b0 + 1] * t) / 255) * (1 + (y / SR) * 0.35);
        sum[y + 1] = sum[y] + raw[y];
      }
      const start = Math.min(1, s.filled / 150); // the very first sound fades in: no hard edge travelling across
      for (let y = 0; y < SR; y++) { // what stands out from its neighbours: detail, even in a wall of sound
        const a = Math.max(0, y - 14), b = Math.min(SR, y + 15), v = raw[y] * 0.62 + (raw[y] - (sum[b] - sum[a]) / (b - a)) * 2.3;
        s.soft[y] += (v - s.soft[y]) * 0.55;                  // a hair of blur along time: silk rather than grain
        s.col[y] = Math.max(0, Math.min(255, s.soft[y] * 255 * start));
      }
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      while (s.tick >= 1 / 60) { s.tick -= 1 / 60; s.head = (s.head + 1) % SC; s.filled++; gl.texSubImage2D(gl.TEXTURE_2D, 0, s.head, 0, 1, SR, gl.LUMINANCE, gl.UNSIGNED_BYTE, s.col); }
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    }
    const p = use('spectro');
    p.int('u_sound', 0); p.set('u_head', (s.head + 0.5 + s.tick * 60 - 1) / SC);
    p.draw(quad, 'p', 2, 3);
    motes(3, 420, 1.1);
  }

  // 7. Nebula: far stars, the cloud (FRAG.nebula) and shooting stars. These fall when the music really
  // changes: every band is compared with its last seconds, and when most of them move away together
  // (a chorus, a break, an instrument coming in) by clearly more than usual in this song, the sky
  // answers. A rise brings a shower and makes the cloud flare up; a fall, a single one, long and slow.
  const COMETS = 8, comets = [], cometLight = new Float32Array(COMETS * 3), cometData = new Float32Array(COMETS * 6 * 7);
  const sky = { quick: new Float32Array(16), slow: new Float32Array(16), warm: 0, usual: 1.2, rest: 0, flare: 0, awake: false, buf: null };
  const COMET_VERT = `precision highp float;
    attribute vec4 v; attribute vec3 info; uniform vec2 u_res, u_center;
    varying vec4 v_at; varying float v_seed;
    void main(){
      v_at = vec4(v.zw, info.xy); v_seed = info.z;         // along the trail (0 to 1), across it, its length, its power
      gl_Position = vec4((v.xy * vec2(u_res.y / u_res.x, 1.0) + u_center) * 2.0 - 1.0, 0.0, 1.0);
    }`;
  const COMET_FRAG = `precision highp float;
    varying vec4 v_at; varying float v_seed; uniform vec3 u_color;
    ` + PULSE + `
    void main(){
      float x = v_at.y, back = (1.0 - v_at.x) * v_at.z, s = clamp(v_at.x, 0.0, 1.0), on = clamp(back + 0.5, 0.0, 1.0);
      float trail = s * s * on * (0.70 + 0.60 * noise(vec2(back * 0.10 + v_seed * 40.0, v_seed)));
      float w = 0.60 + 1.70 * s, d = length(vec2(x, back));
      float core = exp(-x * x / (w * w)) * trail, halo = exp(-abs(x) / (2.0 + 7.0 * s)) * trail * 0.42;
      float head = exp(-d * d / 14.0) * 1.5 + exp(-d / 7.0) * 0.60;
      float al = min(1.0, (core + halo + head) * v_at.w);
      gl_FragColor = vec4(mix(u_color, vec3(1.0), clamp(core * s + head, 0.0, 0.95)) * al, al);
    }`;
  function shoot(count, calmly) {
    const wide = W / H, left = -focus.x * wide, angle = Math.PI * (1.12 + Math.random() * 0.12); // down to the left, away from the text
    for (let i = 0; i < count && comets.length < COMETS; i++) {
      const life = calmly ? 2.1 + Math.random() * 0.6 : 1.0 + Math.random() * 0.5;
      comets.push({
        x: left + wide * (0.30 + 0.42 * ((i + Math.random()) / count)), y: focus.y * (0.50 + 0.55 * Math.random()),
        angle: angle + (Math.random() - 0.5) * 0.10, speed: (calmly ? 0.62 : 1.35 + Math.random() * 0.6), length: calmly ? 0.80 : 0.50 + Math.random() * 0.35,
        life, age: i ? -Math.random() * 0.22 * count : 0, power: i ? 0.55 + Math.random() * 0.45 : 1, seed: Math.random(),
      });
    }
  }
  function watchMusic(dt) {
    const k = sky;
    k.flare *= Math.exp(-dt * 1.5);
    k.rest = Math.max(0, k.rest - dt);
    if (dyn.quiet) { k.awake = false; return; }
    if (!k.awake) { k.awake = true; k.quick.set(dyn.level); k.slow.set(dyn.level); k.warm = 1.2; }
    let size = 0, way = 0;
    for (let i = 0; i < 16; i++) {
      k.quick[i] += (dyn.level[i] - k.quick[i]) * Math.min(1, dt * 3.5);
      k.slow[i] += (dyn.level[i] - k.slow[i]) * Math.min(1, dt * 0.4);
      const d = Math.max(-18, Math.min(18, k.quick[i] - k.slow[i]));
      size += Math.abs(d) / 16; way += d / 16;
    }
    if (k.warm > 0) { k.warm -= dt; k.slow.set(k.quick); return; } // the sound coming back is not a change
    k.usual += (Math.min(size, k.usual * 1.5 + 0.3) - k.usual) * Math.min(1, dt * 0.15);
    const enough = Math.max(1.6, k.usual * 1.7);            // in dB, all bands together
    if (k.rest || size < enough) return;
    const strength = Math.min(1, (size / enough - 1) * 0.8 + (size - enough) / 10);
    if (way > 0) { shoot(3 + Math.round(strength * 5), false); k.flare = 0.55 + 0.45 * strength; } else shoot(1, true);
    for (let i = 0; i < 16; i++) k.slow[i] += (k.quick[i] - k.slow[i]) * 0.7; // that change is known now
    k.rest = 2.5;
  }
  // The view was away: what it knew of the music is out of date, and must not pass for a change.
  function clearSky() { sky.awake = false; sky.flare = 0; comets.length = 0; }
  function drawNebula(dt) {
    watchMusic(dt);
    const unit = Math.max(0.8, H / 900) / H;                // one "pixel" of a 900-line view, in heights
    let n = 0;
    cometLight.fill(0);
    for (let i = comets.length - 1; i >= 0; i--) {
      const c = comets[i];
      c.age += dt;
      if (c.age >= c.life) { comets.splice(i, 1); continue; }
      if (c.age <= 0) continue;
      const t = c.age / c.life, out = Math.min(1, Math.max(0, (t - 0.62) / 0.38)), way = c.speed * c.age * (1 - 0.22 * t);
      const power = Math.min(1, t / 0.10) * (1 - out * out * (3 - 2 * out)) * c.power, long = Math.max(unit * 4, Math.min(way, c.length) * (1 - 0.45 * out));
      const dx = Math.cos(c.angle), dy = Math.sin(c.angle), hx = c.x + dx * way, hy = c.y + dy * way, side = unit * 26, extra = side / long;
      cometLight.set([hx, hy, power], n * 3);
      let o = n * 42;
      for (const [s, q] of [[-extra, -1], [1 + extra, -1], [-extra, 1], [-extra, 1], [1 + extra, -1], [1 + extra, 1]]) {
        cometData[o++] = hx - dx * long * (1 - s) - dy * side * q; cometData[o++] = hy - dy * long * (1 - s) + dx * side * q;
        cometData[o++] = s; cometData[o++] = q * 26; cometData[o++] = long / unit; cometData[o++] = power; cometData[o++] = c.seed;
      }
      n++;
    }
    motes(4, 420, 1, { ground: -2 });
    picture('nebula', (p) => { p.set('u_flare', sky.flare); p.list('u_comets', '3fv', cometLight); });
    if (!n) return;
    const p = use('comet');
    sky.buf ||= gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, sky.buf); gl.bufferData(gl.ARRAY_BUFFER, cometData, gl.DYNAMIC_DRAW);
    const v = p.at('v'), info = p.at('info');
    gl.enableVertexAttribArray(v); gl.vertexAttribPointer(v, 4, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(info); gl.vertexAttribPointer(info, 3, gl.FLOAT, false, 28, 16);
    gl.drawArrays(gl.TRIANGLES, 0, n * 6);
    gl.disableVertexAttribArray(v); gl.disableVertexAttribArray(info);
  }

  // 8. Sphere: a globe made of level circles only, leaning to the left on its axis, with orbits around
  // it. Each circle belongs to a band of the spectrum (bass at the equator, highs at the poles): the
  // band widens it and lights it. The peaks of the music run along the circles and the orbits as rounded waves.
  // On each kick a wave of light leaves the equator towards both poles and a new orbit opens.
  // Depth is continuous: every point is lit by its own distance, fading smoothly to the back.
  // Lines are ribbons (two triangles per step), so they are smooth and as thick as wanted.
  const RINGS = 48, RSEG = 576, SAGES = 26, ORBITS = [1.42, 2.05, 2.85], sphereRows = history(SAGES, spikes);
  let lineBuf = null, lineCount = 0, dustBuf = null, dustCount = 0;
  // shared by the lines and the dust: the globe turned on its axis, leaning towards us and to the left
  const GLOBE = `precision highp float;
    uniform vec2 u_res, u_center; uniform float u_R, u_rot, u_pitch, u_px, u_kick, u_hit, u_age, u_b[16];
    const float PI = 3.14159265, EYE = 5.5;                // distance of the eye, in radii
    vec3 lean(vec3 p, float turn){
      float c = cos(turn), s = sin(turn);
      p = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
      c = cos(u_pitch); s = sin(u_pitch);
      p = vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c);
      c = cos(0.30); s = sin(0.30);
      return vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z);
    }
    vec2 screen(vec3 p){ return u_center * u_res + p.xy * u_R * EYE / (EYE - p.z); }
    float hidden(vec3 p){                                  // what passes behind the globe shows through it, faintly
      float d = length(p.xy) * EYE / (EYE - p.z);
      return 1.0 - 0.88 * (1.0 - smoothstep(0.97, 1.05, d)) * smoothstep(0.15, -0.25, p.z);
    }
  `;
  const SPHERE_VERT = GLOBE + `
    attribute vec3 v;                                      // start of the step, line, corner of its bar (0 to 3)
    uniform sampler2D u_hist; uniform float u_phase;
    varying float v_edge, v_w, v_power, v_white;
    float peak(float x, float times, float age){
      float c = 0.5 - 0.5 * cos(x * times * 2.0 * PI);      // lows to highs and back, several times round, without a corner
      vec4 t = texture2D(u_hist, vec2((c * float(${TP - 1}) + 0.5) / float(${TP}), (age + 1.5 - u_phase) / float(${SAGES})));
      return (t.r * 65280.0 + t.a * 255.0) / 65535.0;
    }
    float radius(float o){                                 // of an orbit; the last one opens on the kick
      return o < 0.5 ? ${ORBITS[0].toFixed(2)} : o < 1.5 ? ${ORBITS[1].toFixed(2)} : o < 2.5 ? ${ORBITS[2].toFixed(2)} : 1.05 + 2.3 * (1.0 - exp(-u_age * 1.5));
    }
    float far(float line){ return abs(line - float(${RINGS / 2})) / float(${RINGS / 2}); } // 0 equator, 1 pole
    float band(float line){ return u_b[int(min(15.0, far(line) * 17.0))]; }
    vec3 place(float x, float line, out float h){
      float lon = x * 2.0 * PI;
      if (line > 99.5) {
        float o = line - 100.0, r = radius(o);
        h = o > 2.5 ? 0.0 : peak(x, 1.0 + o, 2.0 + o * 7.0); h *= h;     // clean curves, lifted by the strongest peaks only
        r *= 1.0 + h * 0.085;
        return lean(vec3(cos(lon) * r, 0.0, sin(lon) * r), u_rot * (1.0 - o * 0.55));
      }
      float lat = (line / float(${RINGS}) - 0.5) * PI;
      h = peak(x, 3.0, far(line) * 22.0);
      float wide = cos(lat) * (1.0 + band(line) * 0.085 + h * 0.10);
      return lean(vec3(cos(lon) * wide, sin(lat) + h * 0.115 * cos(lat), sin(lon) * wide), u_rot);
    }
    void main(){
      float h0, h1, end = mod(v.z, 2.0), side = v.z < 1.5 ? -1.0 : 1.0;
      vec3 p0 = place(v.x, v.y, h0), p1 = place(v.x + 1.0 / float(${RSEG}), v.y, h1), p = mix(p0, p1, end);
      vec2 a = screen(p0), b = screen(p1), at = mix(a, b, end);
      vec2 t = b - a; float len = length(t); t = len > 1e-3 ? t / len : vec2(1.0, 0.0);
      float h = mix(h0, h1, end), front;
      if (v.y > 99.5) {
        float o = v.y - 100.0;
        front = smoothstep(-1.1, 0.7, p.z / radius(o));
        v_power = (0.14 + 0.86 * front) * hidden(p) * (o > 2.5 ? u_hit * exp(-u_age * 2.4) : (o < 0.5 ? 0.42 : o < 1.5 ? 0.70 : 0.34) + 0.35 * u_kick + 0.5 * h);
        v_white = (0.25 * u_kick + 0.6 * h) * front;
      } else {
        float b0 = band(v.y), wave = u_hit * exp(-u_age * 1.7) * exp(-pow((far(v.y) - u_age * 1.7) * 7.0, 2.0));
        front = smoothstep(-0.95, 0.50, p.z);
        v_power = (0.05 + 0.95 * front) * (0.34 + 0.62 * b0 + 0.7 * wave + 0.45 * h);
        v_white = clamp(0.75 * smoothstep(0.55, 1.0, b0) + 0.8 * wave + 0.5 * h, 0.0, 0.85) * front * front;
      }
      v_w = u_px * (0.50 + 0.40 * front + 0.35 * v_white);
      v_edge = side * (v_w + 1.0);
      at += vec2(-t.y, t.x) * v_edge + t * (end * 2.0 - 1.0) * v_w * 0.7;
      gl_Position = vec4(at / u_res * 2.0 - 1.0, 0.0, 1.0);
    }`;
  const SPHERE_FRAG = `precision highp float;
    varying float v_edge, v_w, v_power, v_white; uniform vec3 u_color;
    void main(){
      float al = min(1.0, clamp(v_w + 0.5 - abs(v_edge), 0.0, 1.0) * v_power);
      gl_FragColor = vec4(mix(u_color, vec3(1.0), v_white) * al, al);
    }`;
  // the dust: a dotted orbit and grains floating around, each one twinkling with its own band
  const DUST_VERT = GLOBE + `
    attribute vec4 g; varying float v_a, v_white;          // place, then a random number (above 1: the dotted orbit)
    void main(){
      bool dots = g.w > 1.0;
      float seed = fract(g.w), lit = u_b[int(seed * 15.9)];
      vec3 p = lean(g.xyz, u_rot * (dots ? 0.7 : 0.35));
      v_a = (dots ? 0.42 + 0.3 * u_kick : 0.10 + 0.75 * lit * lit) * smoothstep(-3.2, 1.6, p.z) * hidden(p);
      v_white = dots ? 0.1 : 0.55 * lit;
      gl_PointSize = u_px * (dots ? 2.4 : 1.8 + 2.2 * seed) * EYE / (EYE - p.z);
      gl_Position = vec4(screen(p) / u_res * 2.0 - 1.0, 0.0, 1.0);
    }`;
  const DUST_FRAG = `precision highp float;
    varying float v_a, v_white; uniform vec3 u_color;
    void main(){
      float al = smoothstep(0.5, 0.15, length(gl_PointCoord - 0.5)) * v_a;
      gl_FragColor = vec4(mix(u_color, vec3(1.0), v_white) * al, al);
    }`;
  function dust() {
    const out = [];
    for (let i = 0; i < 132; i++) { const a = i / 132 * Math.PI * 2; out.push(Math.cos(a) * 1.72, 0, Math.sin(a) * 1.72, 1 + (i % 16) / 16.1 + 0.01); }
    for (let i = 0; i < 260; i++) {
      const a = Math.random() * Math.PI * 2, r = 1.3 + 2.4 * Math.sqrt(Math.random());
      out.push(Math.cos(a) * r, (Math.random() + Math.random() - 1) * 1.7, Math.sin(a) * r, Math.random() * 0.99);
    }
    return new Float32Array(out);
  }
  // only what clearly stands out of a row lifts the circles: most of each one stays a clean circle.
  function spikes(row) {
    const base = Float32Array.from(row).sort()[Math.floor(TP * 0.55)], top = Math.max(0.12, 1 - base);
    return rounded(row.map((v, i) => (Math.max(0, v - base) / top) * Math.min(1, i / 6)), 2.6);
  }
  function drawSphere(dt) {
    sphereRows.update(dt);
    if (!lineBuf) {
      const lines = new Float32Array([...ribbons(100, ORBITS.length + 1, RSEG), ...ribbons(1, RINGS - 1, RSEG)]), grains = dust();
      lineBuf = fill(lines); lineCount = lines.length / 3;
      dustBuf = fill(grains); dustCount = grains.length / 4;
    }
    const R = H * Math.max(0.2, Math.min(0.30, focus.r * 0.9)) * (1 + dyn.lit[0] * 0.02 + dyn.kick * 0.04);
    brightest(true);                                       // where lines overlap the brightest shows: no dots at the joints
    // the glow around the outline, then the dust, then the lines
    for (const [name, buf, attr, size, count, shape] of [['halo', quad, 'p', 2, 3, gl.TRIANGLES], ['dust', dustBuf, 'g', 4, dustCount, gl.POINTS], ['sphere', lineBuf, 'v', 3, lineCount, gl.TRIANGLES]]) {
      const p = use(name);
      p.set('u_R', R); p.set('u_rot', dyn.flow * 0.22); p.set('u_pitch', 0.44 + 0.13 * Math.sin(dyn.flow * 0.11)); // nods slowly
      p.set('u_phase', sphereRows.phase); p.int('u_hist', 0);
      p.draw(buf, attr, size, count, shape);
    }
    brightest(false);
  }
  const HALO_FRAG = `precision highp float;
    uniform vec2 u_res, u_center; uniform vec3 u_color; uniform float u_R, u_kick; uniform vec3 u_lit;
    void main(){
      float d = length(gl_FragCoord.xy - u_center * u_res) / (u_R * 1.03);
      float glow = d < 1.0 ? exp((d - 1.0) * 6.0) : exp((1.0 - d) * 4.5);
      float noise = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5; // no visible steps in the fade
      float al = max(0.0, glow * (0.07 + 0.11 * u_lit.z + 0.18 * u_kick) + noise / 255.0);
      gl_FragColor = vec4(u_color * al, al);
    }`;
  // 9. Waves: rows of glowing dots forming a rolling surface seen in perspective (the dots are GPU
  // points: ~19 000 per frame cost next to nothing). The swell is a few travelling sine waves, lifted
  // by the music; the spectrum raises ridges across the field (lows on the left, highs on the right),
  // strongest near the viewer. Crests glow brighter; distant rows fade into the dark. Behind the hills, a
  // light on the horizon breathes with the bass, fog lies on the ground and embers rise from it.
  const WAVE_ROWS = 72, WAVE_COLS = 420; // rows of dense dotted lines (420 points for a 16:9 view, more on a wider one)
  let gridBuf = null, gridCols = 0;
  const WAVE_VERT = `attribute vec2 g;
    uniform vec2 u_res, u_center, u_kicks[4]; uniform float u_time, u_bass, u_level, u_dpr, u_size, u_wide;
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
      vec2 q = vec2((u - 0.5) * 3.2 * u_wide + 1.6, v * 4.2 - t * 0.25);   // broad hills
      float n = fbm(q + vec2(0.0, fbm(q * 0.6 + t * 0.05) * 1.5));
      float hill = max(0.0, n - 0.36) * 2.4;
      float h = hill * hill * (0.3 + u_level * 1.2) * (0.6 + specAt(u) * 1.2);
      h += u_bass * 0.12 * hill;
      // low camera, seen across the field in perspective, slowly sliding sideways
      float X = (u - 0.5) * 9.0 * u_wide + sin(t * 0.03) * 0.6, Z = 1.4 + v * 6.5, Y = h * 1.1 - 1.25;   // camera a little above: rows stay apart
      vec2 s = vec2(X, Y) / Z * 1.6;
      s.y += 0.55;
      gl_Position = vec4(s.x * u_res.y / u_res.x + (u_center.x * 2.0 - 1.0) * 0.5, s.y, 0.0, 1.0);
      // lit by height: the ground stays almost black, the hills glow (and fade with distance)
      float lit = smoothstep(0.01, 0.45, h);
      v_b = (0.16 + lit * 1.6) * exp(-(Z - 1.4) * 0.11);   // ground rows faintly visible, hills bright
      for (int i = 0; i < 4; i++) v_b += u_kicks[i].y * exp(-u_kicks[i].x * 1.3) * exp(-pow((v - u_kicks[i].x * 0.75) * 9.0, 2.0)) * (0.22 + 0.5 * lit); // a ripple of light, from us to the horizon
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
    const horizon = 0.655 - (1 - focus.y);                 // where the field meets the sky
    mist([-0.05, horizon], [0.9, 16], 0.85);               // the light behind the hills
    mist([-0.25, horizon - 0.45], [0.8, 5], 0.26);         // and the fog lying on the ground
    motes(4, 200, 0.8, { ground: horizon - 0.12 });
    const wide = Math.max(1, Math.min(2.6, W / H / 1.75)), cols = Math.round(WAVE_COLS * wide);
    if (cols !== gridCols) {
      const grid = new Float32Array(WAVE_ROWS * cols * 2);
      for (let r = 0, o = 0; r < WAVE_ROWS; r++) for (let q = 0; q < cols; q++) { grid[o++] = q / (cols - 1); grid[o++] = r / (WAVE_ROWS - 1); }
      if (gridBuf) gl.deleteBuffer(gridBuf);
      gridBuf = fill(grid); gridCols = cols;
    }
    const p = use('waves');
    p.set('u_wide', wide); p.set('u_dpr', (window.devicePixelRatio || 1) * scale);
    p.list('u_spec', '1fv', spec);
    gl.blendFunc(gl.ONE, gl.ONE);                       // additive: the dots glow where they gather
    for (const [size, alpha] of [[11, 0.24], [3.2, 1]]) { // halo, then the dots
      p.set('u_size', size); p.set('u_alpha', alpha);
      p.draw(gridBuf, 'g', 2, WAVE_ROWS * cols, gl.POINTS);
    }
    screen();
    motes(0, 260, 1, { ground: horizon - 0.55 });
  }
  const FRAG = {
    // The fog shared by the scenes (see mist())
    mist: HEAD + DYN + AIR + `uniform vec2 u_at, u_spread; uniform float u_amt, u_shock;
    void main(){
      vec2 p = P(), q = p - u_at;
      float t = u_flow * 0.10, near = exp(-dot(q * q, u_spread));
      p *= vec2(1.0, clamp(sqrt(u_spread.y / u_spread.x), 1.0, 3.0));  // long flat banks where the light lies flat
      vec2 w = vec2(fbm(p * 1.3 + t), fbm(p * 1.3 + 7.7 - t));
      float fog = smoothstep(0.22, 0.80, fbm(p * 1.8 + w * 1.7 + vec2(-t * 1.3, t * 0.4)));
      float light = near * (0.10 + 1.05 * fog * fog) * u_amt * (0.35 + 0.60 * u_lit.x + 0.45 * u_kick);
      if (u_shock > 0.0) {
        float r = length(q);
        for (int i = 0; i < 4; i++) {
          float a = u_kicks[i].x, R = u_shock * (0.9 + 2.9 * (1.0 - exp(-a * 1.7))), d = r - R;
          light += u_kicks[i].y * exp(-a * 2.7) * (0.75 * exp(-d * d * 9000.0) + 0.38 * exp(-abs(d) * (d < 0.0 ? 9.0 : 40.0)) * (0.35 + 0.9 * fog));
        }
      }
      gl_FragColor = lightOut(u_color * light);
    }`,
    // 1. Cover and record, what is behind them: the light they cast on the fog. It leaks out from
    // behind their outline, in slow rays; the bass feeds it, and each kick sends out a wave that
    // keeps the shape of the sleeve and its record.
    glow: HEAD + DYN + AIR + `uniform float u_radius, u_slide;
    float outline(vec2 p){                                 // distance to the sleeve and the record, joined
      vec2 q = abs(p) - u_radius * 0.94;
      float sleeve = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - u_radius * 0.06;
      float disc = length(p - vec2(u_radius * 0.80 * u_slide, 0.0)) - u_radius * 0.94;
      float k = u_radius * 0.3, h = clamp(0.5 + 0.5 * (disc - sleeve) / k, 0.0, 1.0);
      return mix(disc, sleeve, h) - k * h * (1.0 - h);
    }
    void main(){
      vec2 p = P(), dir = normalize(p - vec2(u_radius * 0.35, 0.0));
      float d = max(0.0, outline(p)) / u_radius, t = u_flow * 0.10;
      vec2 w = vec2(fbm(p * 1.3 + t), fbm(p * 1.3 + 7.7 - t));
      float fog = smoothstep(0.22, 0.80, fbm(p * 1.8 + w * 1.7 + vec2(-t * 1.3, t * 0.4)));
      float rays = smoothstep(0.10, 0.60, noise(dir * 4.0 + vec2(t * 1.6, -t)) * noise(dir * 9.0 - vec2(t, t * 2.2)) * 1.7);
      float power = 0.13 + 0.55 * u_lit.x + 0.48 * u_kick;
      float light = 0.62 * exp(-d * 5.0) * power + exp(-d * 1.25) * power * (0.14 + 0.82 * rays) * (0.22 + 0.95 * fog);
      for (int i = 0; i < 4; i++) {
        float a = u_kicks[i].x, off = d - 1.9 * (1.0 - exp(-a * 1.5));
        light += u_kicks[i].y * exp(-a * 2.4) * (0.42 * exp(-off * off * 1500.0) + 0.24 * exp(-abs(off) * (off < 0.0 ? 3.2 : 16.0)) * (0.3 + 0.9 * fog));
      }
      gl_FragColor = lightOut(mix(u_color, vec3(1.0), 0.45 * exp(-d * 14.0) * power) * light);
    }`,
    // under the text, what is behind the record fades with the same long slope as the other scenes
    veil: HEAD + `void main(){
      float a = 1.0 / (1.0 + exp((uv.x - 0.53) * 18.0));
      gl_FragColor = vec4(0.0, 0.0, 0.0, uv.x < 0.34 ? 1.0 : mix(pow(max(0.0, (1.0 - uv.x) / 0.66), 1.5), a, 0.75));
    }`,
    // The record itself, a real surface in perspective: it leans with the sleeve and its grooves catch
    // two lamps, a white one and one in the accent colour. The sound is engraved as it plays: under a
    // fixed ray of light the spectrum is written across the grooves (lows outside, highs inside),
    // turns away with the record and cools down. The gaps are the tracks of the album, and a thin
    // circle shows how far it has been played.
    record: HEAD + DYN + `uniform sampler2D u_cover, u_hist; uniform vec3 u_ex, u_ey, u_ez;
    uniform float u_hasCover, u_radius, u_slide, u_turn, u_phase, u_play, u_played, u_count, u_gaps[24];
    const float RAY = 0.96, OUT = 0.965, IN = 0.405;       // angle of the ray; first and last grooves
    vec3 local(vec3 v){ return vec3(dot(u_ex, v), dot(u_ey, v), dot(u_ez, v)); }
    void main(){
      vec2 p = P();
      float r = u_radius, size = r * 0.94;
      vec3 eye = vec3(0.0, 0.0, r * 7.0), ray = vec3(p, -r * 7.0);
      vec3 at = eye + ray * ((-0.05 * r - dot(u_ez, eye)) / dot(u_ez, ray));
      vec2 l = local(at).xy, v = (l - vec2(r * 0.80 * u_slide, 0.0)) / size;
      float q = length(v), px = 1.0 / (u_res.y * size), body = clamp((1.0 - q) / px + 0.5, 0.0, 1.0);
      if (body <= 0.0 || max(abs(l.x), abs(l.y)) < r * 0.92) { gl_FragColor = vec4(0.0); return; } // around it, or behind the sleeve
      vec2 n = v / max(q, 1e-4);

      // the lamps on the grooves: each one draws a long highlight across them, never quite still as
      // no record is perfectly flat
      vec3 V = normalize(local(eye - at)), T = vec3(-n.y, n.x, 0.0);
      T.z = -dot(T.xy, 0.045 * vec2(cos(u_turn), -sin(u_turn)));
      vec3 h1 = normalize(normalize(local(vec3(0.90, 0.26, 0.42))) + V), h2 = normalize(normalize(local(vec3(0.52, -0.84, 0.36))) + V);
      float a1 = dot(T, h1), a2 = dot(T, h2);
      float s1 = pow(max(0.0, 1.0 - a1 * a1), 42.0), s2 = pow(max(0.0, 1.0 - a2 * a2), 30.0);

      float lanes = 74.0, fine = smoothstep(0.60, 0.30, lanes * px);
      float lane = mix(0.5, 0.5 + 0.5 * sin(q * lanes * 6.2832), fine), grain = noise(vec2(q * 210.0, 3.0));
      float area = smoothstep(IN - 0.02, IN, q) * smoothstep(OUT + 0.008, OUT, q), gap = 0.0;
      for (int i = 0; i < 24; i++) {
        if (float(i) >= u_count) break;
        float g = (q - mix(OUT, IN, u_gaps[i])) / 0.0065;
        gap = max(gap, exp(-g * g));
      }
      float cut = area * (1.0 - gap), tex = mix(0.85, (0.30 + 0.70 * lane) * (0.45 + 1.0 * grain), cut);
      vec3 col = vec3(0.014 + 0.014 * lane * cut);
      col += vec3(1.0) * s1 * tex * (0.26 + 0.14 * u_lit.z);
      col += u_color * s2 * tex * (0.20 + 0.70 * u_lit.x + 0.45 * u_kick);

      // the sound
      float back = fract((RAY - atan(v.y, v.x)) / 6.2832);  // since this point passed under the ray, in turns
      float x = (clamp((OUT - q) / (OUT - IN), 0.0, 1.0) * ${(TP - 1).toFixed(1)} + 0.5) / ${TP.toFixed(1)};
      vec4 k = texture2D(u_hist, vec2(x, (max(back * ${DISC_ROWS.toFixed(1)} - u_phase, 0.0) + 0.5) / ${(DISC_ROWS + 2).toFixed(1)}));
      vec4 k0 = texture2D(u_hist, vec2(x, 0.5 / ${(DISC_ROWS + 2).toFixed(1)}));
      float s = (k.r * 65280.0 + k.a * 255.0) / 65535.0, now = (k0.r * 65280.0 + k0.a * 255.0) / 65535.0;
      float lit = smoothstep(0.10, 0.85, s) * exp(-back * 2.9) * area * (0.30 + 0.70 * lane) * (1.0 - 0.8 * gap);
      col += mix(u_color, vec3(1.0), 0.8 * smoothstep(0.50, 1.0, s) * exp(-back * 5.0)) * lit * 1.3;
      vec2 needle = vec2(cos(RAY), sin(RAY));
      float side = abs(dot(v, vec2(-needle.y, needle.x))), ahead = step(0.0, dot(v, needle)) * area * u_play;
      col += mix(u_color, vec3(1.0), 0.6) * ahead * (exp(-side * side * 26000.0) * (0.22 + 1.1 * now) + exp(-side * 26.0) * (0.03 + 0.26 * now));
      if (u_played >= 0.0) {
        float R = mix(OUT, IN, u_played), c = (q - R) / 0.0035, e = length(v - needle * R);
        col += u_color * exp(-c * c) * 0.42;
        col += mix(u_color, vec3(1.0), 0.8) * (exp(-e * e * 6000.0) * 1.2 + exp(-e * 22.0) * (0.16 + 0.5 * u_kick)) * (0.35 + 0.65 * u_play);
      }

      // the label: the cover, turning
      vec2 c = turn(-u_turn) * v / 0.345;
      vec3 art = mix(u_color * (0.82 + 0.18 * step(0.0, c.x * c.y)), texture2D(u_cover, vec2(0.5 + 0.5 * c.x, 0.5 - 0.5 * c.y)).rgb, u_hasCover);
      art = art * (0.86 + 0.30 * s1) + 0.05 * s1;
      float label = clamp((0.345 - q) / px + 0.5, 0.0, 1.0), ring = clamp((0.363 - q) / px + 0.5, 0.0, 1.0), hole = clamp((0.024 - q) / px + 0.5, 0.0, 1.0);
      col = mix(mix(col, u_color * (0.80 + 0.35 * u_kick), ring), art, label);
      col = mix(col, vec3(0.012), hole);

      col += (vec3(1.0) * (0.05 + 0.35 * s1) + u_color * (0.10 + 0.55 * s2 + 0.35 * u_kick)) * exp(-(1.0 - q) / 0.006) * (1.0 - ring); // its edge
      col *= 1.0 - 0.80 * exp(-max(0.0, l.x - r) / (r * 0.10));  // the shadow of the sleeve
      gl_FragColor = vec4(min(col, 1.0) * body, body);
    }`,
    // 4. Spectrogram: the picture itself (the sound is written column by column, see drawSpectro)
    spectro: HEAD + DYN + AIR + `uniform sampler2D u_sound; uniform float u_head;
    float sound(vec2 at){ return texture2D(u_sound, at).r; }
    void main(){
      float f = (uv.y - 0.12) / 0.76;
      if (f < 0.0 || f > 1.0) { gl_FragColor = vec4(0.0); return; }
      vec2 at = vec2(u_head - uv.x * 0.62, f), e = vec2(2.6 / 1024.0, 2.2 / 256.0);
      float v = sound(at), l = sound(at + vec2(e.x, 0.0)), r = sound(at - vec2(e.x, 0.0)), d = sound(at - vec2(0.0, e.y)), u = sound(at + vec2(0.0, e.y));
      v = v * 0.5 + (l + r + d + u) * 0.125;
      vec3 n = normalize(vec3((l - r) * 2.4, (d - u) * 1.8, 0.50));     // the slope of the sound
      float side = max(0.0, dot(n, normalize(vec3(-0.65, 0.45, 0.62)))), shine = pow(side, 14.0);
      float wave = 0.0;
      for (int i = 0; i < 4; i++) wave += u_kicks[i].y * exp(-u_kicks[i].x * 1.5) * exp(-pow((uv.x - u_kicks[i].x * 0.55) * 9.0, 2.0));
      float age = 1.0 - smoothstep(0.0, 0.85, uv.x), s = pow(v, 1.5);
      vec3 col = u_color * s * (0.22 + 1.05 * side) * (0.55 + 0.75 * age) + mix(u_color, vec3(1.0), 0.6) * shine * s * v * (0.5 + 0.9 * age);
      col += mix(u_color, vec3(1.0), 0.35) * wave * (s * 1.3 + 0.03);
      float now = at16(f * 15.0);                                       // the sound of this instant, on the edge
      col += u_color * (0.10 + now) * exp(-uv.x * 26.0) * 0.32 + mix(u_color, vec3(1.0), 0.6) * now * now * exp(-uv.x * 140.0) * 0.9;
      gl_FragColor = lightOut(col * smoothstep(0.0, 0.20, f) * smoothstep(1.0, 0.68, f) * 1.15);
    }`,
    // 5. Aurora: curtains of light hanging over a dark lake. Each one is a fold of fabric waving
    // slowly; its rays stand up from a bright hem, taller and brighter where their band plays (lows on
    // the left). Each kick sends a shiver of light along the curtains. The lake mirrors everything.
    aurora: HEAD + DYN + AIR + `
    void main(){
      vec2 p = P(); float shore = -u_center.y + 0.20, deep = 0.0, dim = 1.0;
      if (p.y < shore) {                                    // the lake: upside down, shorter, troubled by ripples
        deep = shore - p.y;
        p.x += (noise(vec2(p.x * 9.0, deep * 90.0 / (0.25 + deep * 5.0) - u_flow * 1.3)) - 0.5) * (0.02 + deep * 0.30);
        p.y = shore + deep * 2.1;
        dim = 0.42 * exp(-deep * 5.0);
      }
      float x = uv.x + (p.x - P().x) * u_res.y / u_res.x, b = at16(clamp(x / 0.85, 0.0, 1.0) * 15.0), shiver = 0.0;
      for (int i = 0; i < 4; i++) shiver += u_kicks[i].y * exp(-u_kicks[i].x * 1.7) * exp(-pow((x - u_kicks[i].x * 0.6) * 7.0, 2.0));
      vec3 col = vec3(0.0);
      for (int k = 0; k < 3; k++) {
        float K = float(k), t = u_flow * (0.17 - K * 0.03) + K * 3.7;
        float fold = 0.11 * sin(p.x * (1.7 + K * 0.5) + t * 1.2 + K * 2.0) + (noise(vec2(p.x * 1.6 - t * 0.6, K * 9.0 + t * 0.3)) - 0.5) * 0.36
          + (noise(vec2(p.x * 5.5 + t * 0.9, K * 5.0)) - 0.5) * 0.08;
        float h = p.y - (-0.15 + K * 0.12 + fold);
        float ray = 0.62 * noise(vec2((p.x + fold * 1.1) * 24.0 + K * 31.0, t * 1.5)) + 0.38 * noise(vec2((p.x + fold * 0.8) * 75.0, t * 2.2 + K * 7.0));
        float tall = (0.06 + 0.15 * b + 0.05 * u_lit.z + 0.12 * shiver) * (0.30 + 1.50 * ray);
        float body = smoothstep(-0.045, 0.015, h) * exp(-max(h, 0.0) / tall) * (0.08 + 1.35 * ray * ray);
        float hem = exp(-abs(h - 0.006) * 55.0) * (0.25 + ray);
        float power = (0.16 + 0.95 * b + 0.8 * shiver) * (1.0 - K * 0.24);
        col += u_color * (body * power + exp(-abs(h) * 5.0) * 0.07 * (0.4 + u_lit.x)) + mix(u_color, vec3(1.0), 0.65) * hem * power * 0.55;
      }
      col *= dim;
      col += u_color * exp(-abs(P().y - shore) * 26.0) * (0.05 + 0.10 * u_lit.x + 0.08 * u_kick);   // haze on the water line
      gl_FragColor = lightOut(col * 1.15);
    }`,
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
    // 7. Nebula: clouds of gas (domain-warped noise) lit from inside by three young stars, each fed by
    // its own part of the music (lows, mids, whole track), with dark lanes of dust in front. Every fold
    // of the gas also answers to its own band, so the cloud shimmers with the spectrum. A kick flashes
    // the first star and its light travels outwards through the gas, fold after fold; the shooting
    // stars light the gas they fly over (see drawNebula).
    nebula: HEAD + DYN + AIR + `uniform vec3 u_comets[8]; uniform float u_flare;
    void main(){
      vec2 p = P(), s = p * (1.9 - 0.18 * u_lit.x) + vec2(6.3, 2.1); // bass: the cloud swells
      float t = u_flow * 0.055;
      vec2 q = vec2(fbm(s + t), fbm(s + vec2(5.2, 1.3) - t));
      vec2 r = vec2(fbm(s + 2.3 * q + vec2(1.7, 9.2) + t * 1.4), fbm(s + 2.3 * q + vec2(8.3, 2.8)));
      float f = fbm(s + 2.0 * r), wisps = fbm(s * 4.5 + r * 4.0 - t), gas = smoothstep(0.18, 0.78, f) * (0.35 + 1.25 * wisps), dust = smoothstep(0.42, 0.70, fbm(s * 1.6 + q * 2.4 + 9.0));
      float clear = 1.0 - 0.88 * dust, note = at16(clamp((f - 0.24) / 0.44, 0.0, 1.0) * 15.0);
      vec3 hot = mix(u_color, vec3(1.0), 0.55), stars = vec3(0.0);
      gas *= 0.25 + 0.80 * gas;                              // deeper hollows between the folds
      vec3 col = u_color * gas * (0.06 + 0.36 * note * note + 0.35 * u_flare) * (0.25 + 0.75 * clear);
      for (int i = 0; i < 3; i++) {
        float I = float(i), lit = i == 0 ? u_lit.x : i == 1 ? u_lit.y : u_lit.z;
        float power = 0.05 + (i == 1 ? 0.85 : 1.10) * lit * lit * lit + (i == 0 ? 1.0 : 0.40) * u_kick + 0.9 * u_flare;
        vec2 at = i == 0 ? vec2(-0.04, 0.02) : i == 1 ? vec2(-0.46, 0.24) : vec2(0.26, -0.27);
        at += 0.05 * vec2(sin(t * 1.7 + I * 2.1), cos(t * 1.3 + I * 4.0));
        vec2 d = p - at; float l = length(d);
        float glow = power / (1.0 + l * l * (i == 0 ? 18.0 : 34.0));
        col += u_color * (gas * 0.95 + 0.03) * glow * clear;
        col += hot * pow(gas, 3.0) * glow * glow * 0.55;                                 // the folds nearest to the star
        if (i == 0) for (int j = 0; j < 4; j++) {                                       // its flashes, on their way through the gas
          float a = u_kicks[j].x, off = (l + 0.35 * (f - 0.47) - 0.05 - a * 0.80) / (0.035 + 0.06 * a);
          col += hot * u_kicks[j].y * exp(-a * 1.9) * exp(-off * off) * gas * (0.30 + 0.70 * clear) * 1.25;
        }
        float size = i == 0 ? 1.0 : 0.6, spark = min(power, 1.7);
        stars += vec3(1.0) * spark * exp(-l * l * 5200.0 / (size * size)) * 1.6;
        stars += mix(u_color, vec3(1.0), 0.5) * spark * (exp(-abs(d.y) * 420.0 - abs(d.x) * 11.0 / (size * (0.6 + 0.6 * spark))) + exp(-abs(d.x) * 420.0 - abs(d.y) * 11.0 / (size * (0.6 + 0.6 * spark)))) * 0.55;
      }
      for (int i = 0; i < 8; i++) {
        vec2 d = p - u_comets[i].xy;
        col += hot * u_comets[i].z * (gas * 0.9 + 0.03) / (1.0 + dot(d, d) * 75.0);
      }
      col *= 1.0 - 0.7 * smoothstep(0.55, 1.0, uv.x);                                    // thinner under the text
      gl_FragColor = lightOut(col * 0.85 + stars);
    }`,
    // 10. Kaleidoscope: the album cover itself, seen through folded mirrors, so every record has its own
    // figure. The cover only gives the light and dark (its contrast stretched, see loadCover): the
    // colour stays the accent. Three mirrors in a triangle, as in the real instrument: their reflections
    // of reflections tile the whole view with stars, whatever its width. A few inner folds then cut the
    // picture into facets; the seams between the mirrors shine. The bass breathes the lens, each kick
    // turns it by a notch and lights the seams, and the bands follow one another from the heart outwards.
    kaleido: HEAD + DYN + `uniform sampler2D u_cover; uniform float u_hasCover, u_spin, u_radius, u_show; uniform vec3 u_tone;
    float picture(vec2 q){
      vec2 c = 0.5 + q + 0.16 * vec2(sin(u_flow * 0.23), cos(u_flow * 0.19));
      c = abs(mod(c + 1.0, 2.0) - 1.0);                    // the cover repeats as in a mirror
      float l = u_hasCover > 0.5 ? dot(texture2D(u_cover, c).rgb, vec3(0.3, 0.59, 0.11)) : fbm(c * 5.0 + 3.0);
      return clamp((l - u_tone.x) / max(0.08, u_tone.y - u_tone.x), 0.0, 1.0);
    }
    void main(){
      vec2 p = P();
      float R = u_radius * 1.5, r = length(p) / R, px = 1.0 / u_res.y;
      float lens = (1.0 - 0.10 * u_lit.x - 0.05 * u_kick) / (1.0 + 0.09 * r); // the far stars come closer
      vec2 q = turn(u_spin * 0.5) * p * lens / R;          // half a turn brings the same figure back: no jump when u_spin wraps
      float wall = 1.04 + 0.05 * sin(u_flow * 0.15);
      for (int i = 0; i < 6; i++) {                        // the three mirrors: a 30-60-90 degree triangle
        q = abs(q);
        q -= 2.0 * max(0.0, dot(q, vec2(-0.8660254, 0.5))) * vec2(-0.8660254, 0.5);
        q -= 2.0 * max(0.0, dot(q, vec2(-0.5, 0.8660254))) * vec2(-0.5, 0.8660254);
        if (q.x > wall) q.x = 2.0 * wall - q.x;
      }
      float seam = min(min(q.y, wall - q.x), -dot(q, vec2(-0.5, 0.8660254))), k = 1.0;
      for (int i = 0; i < 3; i++) {                        // inner mirrors, slowly opening and closing
        float fi = float(i);
        q = abs(q) - vec2(0.34 + 0.05 * sin(u_flow * 0.21 + fi), 0.20 + 0.05 * cos(u_flow * 0.17 + fi * 2.0));
        q = turn(0.62 + fi * 0.35 + 0.18 * sin(u_flow * 0.13 + fi)) * q * 1.32;
        k *= 1.32;
        seam = min(seam, min(abs(q.x), abs(q.y)) / k);
      }
      float l = picture(q * 0.42);
      float band = at16((1.0 - abs(1.0 - mod(r, 2.0))) * 13.0); // lows at the heart, then up and down again outwards
      float glass = pow(l, u_tone.z);
      float body = glass * (0.20 + 0.72 * band) + 0.02;
      float d = seam * R / (px * lens);                           // distance to the nearest seam, in pixels
      float heart = 1.0 + 0.45 * exp(-r * r * 7.0);
      float line = smoothstep(1.5, 0.2, d) * (0.22 + 0.95 * band);
      float halo = exp(-d * 0.10) * (0.08 + 0.42 * band + 0.30 * u_kick);
      vec3 col = u_color * (body + halo) * heart + mix(u_color, vec3(1.0), 0.30 + 0.4 * band) * line * (0.7 + 1.1 * u_kick) * heart;
      col += mix(u_color, vec3(1.0), 0.75) * smoothstep(0.60, 1.0, glass) * (0.03 + 0.34 * band);
      // light moving behind the glass, strongest around the heart
      float lamp = mix(1.0, 0.42, smoothstep(0.5, 3.2, r)) * mix(1.0, 0.45 + 1.0 * noise(p * 2.3 + vec2(u_flow * 0.16, -u_flow * 0.11)), smoothstep(0.4, 1.3, r));
      col *= lamp * (0.55 + 0.65 * u_lit.z) * u_show * u_show;
      gl_FragColor = lightOut(col);
    }`,
    // 11. Plasma: a liquid sheet lit from the side, like molten metal in the accent colour. The height
    // is a few warped waves; its slope gives the light (a glossy highlight, deep shadows), and thin
    // bright lines run along its levels. The bass raises the swell, each kick sends a light up
    // the relief: it leaves the hollows and sets the level lines ablaze one after the other, up to the
    // crests. The highs polish the highlights.
    plasma: HEAD + DYN + AIR + `float height(vec2 p){
      float t = u_flow * 0.55;
      vec2 q = p * 2.75;
      q += 0.60 * vec2(sin(q.y * 1.15 + t * 0.9), cos(q.x * 0.95 - t * 0.7));
      q += 0.32 * vec2(sin(q.y * 2.10 - t * 1.1 + 1.7), cos(q.x * 1.90 + t * 0.8 + 0.6));
      float h = sin(q.x * 1.45 + t * 0.6) * cos(q.y * 1.25 - t * 0.5)
              + 0.60 * sin(dot(q, vec2(0.83, 1.31)) + t * 0.75)
              + 0.35 * cos(dot(q, vec2(-1.71, 0.92)) - t * 0.55);
      return h;
    }
    void main(){
      vec2 p = P();
      const float e = 0.004;
      float h = height(p);
      vec2 g = vec2(height(p + vec2(e, 0.0)) - h, height(p + vec2(0.0, e)) - h) / e;
      vec3 n = normalize(vec3(-g * (0.24 + 0.17 * u_lit.x), 1.0)); // the bass makes the relief stand out
      vec3 light = normalize(vec3(-0.55 + 0.25 * sin(u_flow * 0.2), 0.62, 0.55));
      float dif = 0.5 + 0.5 * dot(n, light);               // light wrapping round the relief
      float spec = pow(max(0.0, dot(reflect(-light, n), vec3(0.0, 0.0, 1.0))), 44.0);
      float depth = smoothstep(-1.25, 0.70, h);            // hollows go black, crests catch the colour
      float lev = h * 2.1;
      float w = max(0.012, length(g) * 2.1 / u_res.y * 1.1); // about one pixel wide, whatever the slope
      float iso = abs(fract(lev) - 0.5);
      float line = smoothstep(w * 1.8, w * 0.3, 0.5 - iso) * smoothstep(-0.7, 0.6, h);
      depth *= depth;
      float zone = 0.5 + 0.5 * cos(6.2832 * lev);          // sheets of colour, brightest along the lines
      zone = 0.30 + 0.95 * zone * zone;
      vec3 col = u_color * depth * (0.10 + 1.15 * dif * dif * dif) * zone * (0.62 + 0.80 * u_lit.z);
      spec *= depth * (0.45 + 1.0 * u_lit.y + 0.6 * u_kick);
      col += mix(u_color, vec3(1.0), clamp(spec * 1.3, 0.0, 0.85)) * spec * 1.2;  // white only at its heart
      col += mix(u_color, vec3(1.0), 0.45) * line * (0.10 + 0.38 * u_lit.y + 0.35 * u_kick);
      float slope = length(g), rise = smoothstep(0.25, 2.2, slope), near = 0.5 - iso, climb = 0.0;
      for (int i = 0; i < 4; i++) {                        // the light of the last kicks, on its way up
        float a = u_kicks[i].x, off = h + 0.75 - 2.9 * (1.0 - exp(-a * 2.3));
        off /= off > 0.0 ? 0.16 : 0.55;                    // a sharp front, a long tail behind it
        climb += u_kicks[i].y * exp(-a * 1.3) * exp(-off * off);
      }
      float halo = exp(-near * near * 60.0) * rise;        // on the slopes only: the flat hollows stay dark
      col += mix(u_color, vec3(1.0), 0.70) * climb * line * 1.40;
      col += mix(u_color, vec3(1.0), 0.25) * climb * halo * (0.16 + 0.80 * dif * dif);
      float d = length(p * vec2(0.70 / clamp(u_res.x / u_res.y / 1.85, 1.0, 2.6), 1.0)); // as wide as the view
      col *= smoothstep(1.05, 0.25, d);                    // the sheet sinks into the dark around it
      gl_FragColor = lightOut(col);
    }`,
    // 12. Lasers: two projectors facing each other, one under the view and one above it, whose fans
    // of beams cross on the spot where the cover sits. Each beam burns with its own band (from off to
    // full); smoke drifting through the room makes them visible. The fans sway together like a real
    // rig (whole groups moving, not each beam on its own); a kick opens them and sends a flash of
    // light up the beams.
    lasers: HEAD + DYN + `vec2 beam(vec2 q, float th, float power){
      vec2 dir = vec2(sin(th), cos(th));
      float along = dot(q, dir);
      if (along <= 0.0) return vec2(0.0);
      float off = abs(q.x * dir.y - q.y * dir.x) * u_res.y; // distance to the axis, in pixels
      float px = u_res.y / 900.0;
      float w = px * (0.9 + 1.5 * power + along * 1.3);
      float front = along - u_age * 2.6;                   // flash travelling up the beam
      float flash = u_hit * exp(-u_age * 2.2) * exp(-front * front * 26.0);
      float p2 = power + flash * 0.9;
      float core = exp(-off * off / (w * w));
      float g = off / (px * (5.0 + 13.0 * p2));
      float glow = 1.0 / (1.0 + g * g * (1.0 + 0.10 * g));  // tight round the beam, fading to nothing
      float fall = 1.0 / (1.0 + along * along * 0.75), root = smoothstep(0.02, 0.55, along);
      return vec2(core * (0.03 + 1.45 * p2 * p2), glow * (0.008 + 0.40 * p2 * p2) * (0.18 + 0.82 * root)) * fall;
    }
    void main(){
      vec2 p = P();
      float sway = sin(u_flow * 0.42), open = 0.150 + 0.045 * sin(u_flow * 0.27) + 0.035 * u_kick;
      open *= 1.0 + 0.60 * (clamp(u_res.x / u_res.y / 1.85, 1.0, 2.6) - 1.0); // the fans open wider in a wide view
      vec2 low = p + vec2(0.0, u_center.y + 0.05), top = vec2(p.x, 1.05 - u_center.y - p.y);
      vec2 b = vec2(0.0);
      for (int i = 0; i < 9; i++) {
        float k = float(i) - 4.0;
        b += beam(low, k * open + 0.20 * sway + 0.05 * sin(u_flow * 0.5 + k), u_b[i]);
      }
      for (int i = 0; i < 7; i++) {
        float k = float(i) - 3.0;
        b += 0.8 * beam(top, k * open * 1.25 - 0.26 * sway + 0.06 * sin(u_flow * 0.4 - k), u_b[i + 9]);
      }
      vec2 s = p * vec2(1.7, 2.4);                         // smoke: slow, stretched sideways
      float smoke = fbm(s + vec2(u_flow * 0.16, -u_flow * 0.07) + 0.7 * fbm(s * 1.9 - u_flow * 0.05));
      smoke = smoothstep(0.22, 0.78, smoke);
      float air = 0.10 + 1.55 * smoke * smoke;
      vec3 col = u_color * (b.y * air * 1.7 + b.x * (0.45 + 0.65 * air));
      col += vec3(1.0) * b.x * b.x * 0.55;                 // white-hot hearts, above all where beams cross
      col += u_color * (exp(-length(low) * 3.4) + 0.7 * exp(-length(top) * 3.6)) * (0.05 + 0.25 * u_lit.x + 0.30 * u_kick) * (0.25 + air); // the lamps
      gl_FragColor = lightOut(col);
    }`,
  };
  function initGL() {
    if (gl !== null) return !!gl;
    gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false, powerPreference: 'low-power' }) || false;
    if (!gl) { onNoGL(); return false; }
    minmax = gl.getExtension('EXT_blend_minmax');
    quad = fill(new Float32Array([-1, -1, 3, -1, -1, 3]));
    return true;
  }
  const fill = (data) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; };
  // how a layer joins what is already drawn: as light (never clips), as matter, or the brightest wins
  const screen = () => gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
  const matter = () => gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const brightest = (on) => { if (minmax) gl.blendEquation(on ? minmax.MAX_EXT : gl.FUNC_ADD); };
  // the programs that are not a plain full-screen picture (those are in FRAG)
  const SHADERS = {
    motes: [MOTES_VERT, MOTES_FRAG], topo: [TOPO_VERT, TOPO_FRAG], circle: [CIRCLE_VERT, CIRCLE_FRAG], waves: [WAVE_VERT, WAVE_FRAG],
    sphere: [SPHERE_VERT, SPHERE_FRAG], dust: [DUST_VERT, DUST_FRAG], comet: [COMET_VERT, COMET_FRAG], halo: [VERT, HALO_FRAG],
  };
  // a program, built the first time a scene needs it (opening the view stays instant)
  function program(name) {
    if (progs[name]) return progs[name];
    const [vs, fs] = SHADERS[name] || [VERT, FRAG[name]], pr = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn(name, gl.getShaderInfoLog(s));
      gl.attachShader(pr, s);
    }
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) console.warn(name, gl.getProgramInfoLog(pr));
    const places = {}, attrs = {};
    const place = (n) => (n in places ? places[n] : (places[n] = gl.getUniformLocation(pr, n)));
    return progs[name] = {
      pr,
      at: (n) => (n in attrs ? attrs[n] : (attrs[n] = gl.getAttribLocation(pr, n))),
      set(n, ...v) { const u = place(n); if (u) gl[`uniform${v.length}f`](u, ...v); },
      int(n, v) { const u = place(n); if (u) gl.uniform1i(u, v); },
      list(n, kind, v) { const u = place(n + '[0]') || place(n); if (u) gl['uniform' + kind](u, v); },
      draw(buf, attr, size, count, shape = gl.TRIANGLES) {
        const a = this.at(attr);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(a);
        gl.vertexAttribPointer(a, size, gl.FLOAT, false, 0, 0);
        gl.drawArrays(shape, 0, count);
        gl.disableVertexAttribArray(a);
      },
    };
  }
  // a program ready to draw, with everything the scenes share (each one takes what it declares)
  function use(name) {
    const p = program(name), c = accent();
    gl.useProgram(p.pr);
    p.set('u_res', W, H);
    p.set('u_center', focus.x, 1 - focus.y); // GL: y goes up
    p.set('u_color', c[0] / 255, c[1] / 255, c[2] / 255);
    p.set('u_time', time); p.set('u_px', Math.max(0.8, H / 900)); p.set('u_radius', focus.r);
    p.set('u_bass', audio.bass); p.set('u_mid', audio.mid); p.set('u_high', audio.high); p.set('u_level', audio.level); p.set('u_beat', audio.beat);
    p.set('u_lit', dyn.lit[0], dyn.lit[1], dyn.lit[2]);
    p.set('u_kick', dyn.kick); p.set('u_hit', dyn.hit); p.set('u_age', dyn.age); p.set('u_flow', dyn.flow); p.set('u_spin', dyn.spin);
    p.list('u_b', '1fv', dyn.bands); p.list('u_kicks', '2fv', dyn.kicks);
    return p;
  }
  // the plain full-screen pictures
  function picture(name, more) {
    const p = use(name);
    more?.(p);
    p.draw(quad, 'p', 2, 3);
  }
  // Every scene, from back to front
  const SCENES = {
    cover: drawCover, topo: drawTopo, circle: drawCircle, spectro: drawSpectro, nebula: drawNebula, sphere: drawSphere, waves: drawWaves,
    aurora() { motes(4, 320, 1, { ground: -0.05 }); picture('aurora'); motes(0, 90, 0.5, { ground: focus.y - 0.82 }); },
    julia(dt) {
      dive += dt * zoomSpeed;
      matter(); picture('julia', (p) => { p.set('u_zoom', zoomPhase); p.set('u_punch', punch); }); screen();
      mist([0.15, 0], [2.2, 3.2], 0.34);
      motes(2, MOTES, 0.9, { at: [0.15, 0] });
    },
    kaleido(dt) {
      loadCover();
      if (!cover.pending) cover.show = Math.min(1, cover.show + dt * 2.5);
      picture('kaleido', (p) => {
        if (cover.tex) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cover.tex); p.int('u_cover', 0); }
        p.set('u_hasCover', cover.ready ? 1 : 0); p.set('u_tone', cover.tone[0], cover.tone[1], cover.curve); p.set('u_show', cover.show);
      });
      motes(1, 420, 0.8, { ring: focus.r * 0.95 });
    },
    plasma() { picture('plasma'); motes(0, 200, 0.7, { ground: focus.y - 1 }); },
    lasers() { picture('lasers'); motes(0, 240, 0.8, { ground: focus.y - 1 }); },
  };
  let dive = Math.random() * 50; // how far the fractal has been travelled, for the grains flying past
  function drawGL(dt) {
    if (!initGL()) return;
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    screen();
    SCENES[mode](dt);
  }

  /* ================= loop ================= */
  function frame(now) {
    raf = 0;
    if (!active || document.hidden) return;
    if (still > 4 && now - last < 26) return schedule();    // silence: a slow drift does not need every frame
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
    readDynamics(dt);
    still = dyn.quiet ? still + dt : 0;
    resize();
    drawGL(dt);
    if (!gl) return;
    // adaptive quality from the time between frames (this also catches a busy graphics chip,
    // whose work does not show in the drawing time): too slow -> fewer pixels, room -> more
    if (dt > 0 && still < 4) {
      avgMs = avgMs * 0.92 + dt * 1000 * 0.08;
      if (avgMs > 24 && scale > 0.35) { scale = Math.max(0.35, scale - 0.05); avgMs = 17; }
      else if (avgMs < 17.5 && scale < 1) scale = Math.min(1, scale + 0.01);
    }
    schedule();
  }
  function schedule() {
    if (raf || !active || gl === false) return;
    raf = requestAnimationFrame(frame);
  }
  function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } last = 0; }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });

  function clearAll() {
    if (gl) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
  }
  return {
    get mode() { return mode; },
    setMode(m) {
      if (!VIZ_MODES.includes(m)) m = 'cover';
      mode = m;
      if (m === 'cover') putAway(0.1);
      clearSky();
      stop();
      clearAll();
      schedule();
    },
    setActive(on) { if (on && !active) clearSky(); active = on; if (on) { putAway(0.4); schedule(); } else stop(); },
    point(x, y) { pointer.x = x; pointer.y = y; },
    wake() { schedule(); },
  };
}
