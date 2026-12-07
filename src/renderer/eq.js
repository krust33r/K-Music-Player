// Parametric equalizer: a preamp then six filters (Web Audio biquads), between the players and the
// analyser, so the visualizers show what is heard. Each band has a type, a frequency, a gain and a
// width (Q). Settings are plain data, applied to the nodes when the audio graph exists.

export const EQ_TYPES = {
  highpass: { label: 'Passe-haut', gain: false, q: true },
  lowshelf: { label: 'Plateau grave', gain: true, q: false },
  peaking: { label: 'Cloche', gain: true, q: true },
  highshelf: { label: 'Plateau aigu', gain: true, q: false },
  lowpass: { label: 'Passe-bas', gain: false, q: true },
};
export const FREQ_MIN = 20, FREQ_MAX = 20000, GAIN_MAX = 15, Q_MIN = 0.3, Q_MAX = 12;

const band = (type, freq, gain = 0, q = 1, on = true) => ({ type, freq, gain, q, on });
export const defaultBands = () => [
  band('lowshelf', 80), band('peaking', 220), band('peaking', 800),
  band('peaking', 2500), band('peaking', 6500), band('highshelf', 12000),
];
// presets: only gains (and types where it matters) change, the six bands stay in place
export const EQ_PRESETS = {
  flat: { label: 'Plat', gains: [0, 0, 0, 0, 0, 0] },
  bass: { label: 'Basses', gains: [6, 3, 0, 0, 0, 0] },
  treble: { label: 'Aigus', gains: [0, 0, 0, 1.5, 3.5, 5] },
  loudness: { label: 'Loudness', gains: [5, 1.5, -1, 0, 2, 4.5] },
  vocal: { label: 'Voix', gains: [-2, -1, 1.5, 3.5, 2, 0] },
  warm: { label: 'Chaleur', gains: [3, 2, 0.5, -1, -2, -3] },
};

export const defaultEq = () => ({ enabled: true, autoPreamp: true, preamp: 0, bands: defaultBands(), preset: 'flat' });

// headroom: the louder the strongest boost, the lower the preamp, so boosts never clip
export function preampOf(eq) {
  if (!eq.autoPreamp) return eq.preamp;
  const boost = Math.max(0, ...eq.bands.filter((b) => b.on && EQ_TYPES[b.type].gain).map((b) => b.gain));
  return -boost;
}
export const isFlat = (eq) => !eq.enabled || eq.bands.every((b) => !b.on || (EQ_TYPES[b.type].gain ? Math.abs(b.gain) < 0.05 : false));

export function createEqNodes(ctx) {
  const pre = ctx.createGain();
  const filters = defaultBands().map(() => ctx.createBiquadFilter());
  let prev = pre;
  for (const f of filters) { prev.connect(f); prev = f; }
  const ramp = (param, v) => param.setTargetAtTime(v, ctx.currentTime, 0.015); // no clicks while dragging
  return {
    input: pre,
    output: filters[filters.length - 1],
    filters,
    apply(eq) {
      const on = eq.enabled;
      ramp(pre.gain, on ? Math.pow(10, preampOf(eq) / 20) : 1);
      eq.bands.forEach((b, i) => {
        const f = filters[i];
        const active = on && b.on;
        f.type = active ? b.type : 'peaking';
        ramp(f.frequency, b.freq);
        ramp(f.Q, active && EQ_TYPES[b.type].q ? b.q : 0.7);
        ramp(f.gain, active && EQ_TYPES[b.type].gain ? b.gain : 0); // a 0 dB bell lets everything through
      });
    },
  };
}

// The response curve (dB) at the given frequencies, computed offline with the same filters as the
// audio (an OfflineAudioContext gives biquads without touching the playing graph).
let probe = null;
export function responseCurve(eq, freqs) {
  probe ||= new OfflineAudioContext(1, 128, 48000);
  const hz = Float32Array.from(freqs), mag = new Float32Array(freqs.length), ph = new Float32Array(freqs.length);
  // the shape of the equalizer only: the preamp (a plain level change) is shown apart
  const total = new Float32Array(freqs.length);
  if (!eq.enabled) return total;
  const perBand = [];
  for (const b of eq.bands) {
    const out = new Float32Array(freqs.length);
    if (b.on) {
      const f = probe.createBiquadFilter();
      f.type = b.type; f.frequency.value = b.freq; f.Q.value = EQ_TYPES[b.type].q ? b.q : 0.7; f.gain.value = EQ_TYPES[b.type].gain ? b.gain : 0;
      f.getFrequencyResponse(hz, mag, ph);
      for (let i = 0; i < freqs.length; i++) { out[i] = 20 * Math.log10(Math.max(1e-6, mag[i])); total[i] += out[i]; }
    }
    perBand.push(out);
  }
  total.perBand = perBand;
  return total;
}
