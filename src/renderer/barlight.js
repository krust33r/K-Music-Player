// The light of the player bar: its top edge glows like a horizon and the glow falls a little way into
// the bar. Along the edge the light follows the spectrum, the lows around the play button and the highs
// towards both ends; every kick sends a gleam from the middle outwards. It stays above the texts, it
// goes out on pause, and nothing is computed until the music starts again.
import { createDynamics } from './dynamics.js';

const VERT = 'attribute vec2 a; varying vec2 uv; void main(){ uv = a * 0.5 + 0.5; gl_Position = vec4(a, 0.0, 1.0); }';
const FRAG = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 uv;
uniform vec2 u_size, u_kicks[4]; uniform vec3 u_color; uniform float u_mid, u_flow, u_light, u_b[16]; // sizes in CSS pixels
float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
float band(float x){ float v = 0.0, w = 0.0; for (int i = 0; i < 16; i++) { float d = x - float(i), g = exp(-d * d * 0.55); v += u_b[i] * g; w += g; } return v / w; }
void main(){
  float x = uv.x * u_size.x, down = (1.0 - uv.y) * u_size.y, away = abs(x - u_mid);
  // stretches of the edge light up and rest in turn, so it never shines everywhere at once
  float swell = mix(0.18, 1.0, smoothstep(0.30, 0.68, fbm(vec2(x / 300.0 + u_flow * 0.16, u_flow * 0.13))));
  float amp = (0.05 + 1.1 * band(away / max(u_mid, u_size.x - u_mid) * 15.0)) * swell;
  for (int i = 0; i < 4; i++) { float t = u_kicks[i].x, q = (away - t * 1000.0) / (90.0 + 130.0 * t); amp += 0.85 * u_kicks[i].y * exp(-q * q - t * 1.7); }
  vec3 c = mix(u_color, vec3(1.0), 0.45) * amp * exp(-down / 1.2) * 0.95                             // the edge, paler
         + u_color * amp * (exp(-down / 5.0) * 0.34 + exp(-down / (9.0 + 17.0 * amp)) * 0.36);       // its glow
  c *= u_light;
  float m = max(c.r, max(c.g, c.b));
  c *= (1.0 - exp(-m * 1.5)) / max(m, 1e-4);              // the hue is kept, only the strength is limited
  c = max(c + (hash(gl_FragCoord.xy) - 0.5) / 255.0, 0.0); // a grain finer than one step of colour: no visible bands
  gl_FragColor = vec4(c, max(c.r, max(c.g, c.b)));
}`;

/** getMid: where the play button is, in pixels from the left of the bar. wake(): the music starts. */
export function createBarLight({ canvas, getAnalyser, getAccent, isPlaying, getMid }) {
  const { dyn, read } = createDynamics(getAnalyser);
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false, powerPreference: 'low-power' });
  if (!gl) return { wake() {} };
  const bands = new Float32Array(16), usual = new Float32Array(16);
  let color = null, u = null, raf = 0, last = 0, fade = 0;

  function build() {
    const pr = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn('bar light', gl.getShaderInfoLog(s));
      gl.attachShader(pr, s);
    }
    gl.linkProgram(pr); gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(pr, 'a');
    gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    u = Object.fromEntries(['size', 'kicks', 'color', 'mid', 'flow', 'light', 'b'].map((n) => [n, gl.getUniformLocation(pr, 'u_' + n)]));
  }
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (now - last < 12) return; // about sixty pictures a second are enough for a soft light
    const dt = Math.min(0.1, (now - last) / 1000), on = isPlaying() && !calm.matches;
    last = now;
    fade += ((on ? 1 : 0) - fade) * Math.min(1, dt * (on ? 1.6 : 2.5));
    if (!on && fade < 0.004) { fade = 0; cancelAnimationFrame(raf); raf = 0; gl.clear(gl.COLOR_BUFFER_BIT); return; }
    read(dt);
    for (let i = 0; i < 16; i++) { // a held sound settles, a new one stands out: the edge follows the notes, not the volume
      const b = dyn.bands[i], light = 0.42 * b * b + 1.25 * Math.max(0, b - usual[i]);
      usual[i] += (b - usual[i]) * Math.min(1, dt * 1.1);
      bands[i] += (light - bands[i]) * Math.min(1, dt * (light > bands[i] ? 16 : 4.5)); // swells, never flickers
    }
    const w = canvas.clientWidth, h = canvas.clientHeight, k = devicePixelRatio;
    const pw = Math.max(1, Math.round(w * k / 2)), ph = Math.max(1, Math.round(h * k)); // soft along the edge, sharp across it
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    gl.viewport(0, 0, pw, ph);
    const accent = (getAccent() || [255, 255, 255]).map((v) => v / 255);
    color = color ? color.map((v, i) => v + (accent[i] - v) * Math.min(1, dt * 4)) : accent;
    // a white or yellow light looks far brighter than a red one: about the same brightness for every accent
    const lum = color[0] ** 2.2 * 0.21 + color[1] ** 2.2 * 0.72 + color[2] ** 2.2 * 0.07;
    gl.uniform1f(u.light, fade * Math.min(1.1, (0.3 / Math.max(0.05, lum)) ** 0.45));
    gl.uniform2f(u.size, w, h); gl.uniform1f(u.mid, getMid());
    gl.uniform3fv(u.color, color); gl.uniform1fv(u.b, bands); gl.uniform2fv(u.kicks, dyn.kicks); gl.uniform1f(u.flow, dyn.flow);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  const wake = () => { if (!raf && !calm.matches && !gl.isContextLost()) { last = performance.now(); raf = requestAnimationFrame(frame); } };
  // the graphics driver restarted
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(raf); raf = 0; });
  canvas.addEventListener('webglcontextrestored', () => { build(); if (isPlaying()) wake(); });
  build();
  return { wake };
}
