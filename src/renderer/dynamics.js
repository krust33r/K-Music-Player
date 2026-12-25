/* ---------------- contrasts ----------------
   What moves in the music rather than how loud it is: every value is placed between its own recent
   low and recent high, so a quiet song and a saturated one both use the full range, from 0 to 1.
   lit: bass, mids, whole track. bands: 16 bands, lows first. kick: the bass jumping (falls back in
   a quarter of a second); age and hit: time since the last kick and its strength (kicks: the last four). flow: a clock
   that follows the energy without ever stopping or racing. */
const BAND_BINS = [1, 2, 3, 4, 5, 7, 9, 12, 16, 22, 30, 41, 56, 76, 104, 142, 200]; // 86 Hz per bin
export function createDynamics(getAnalyser) {
  const dyn = { lit: new Float32Array(3), lo: [], hi: [], bands: new Float32Array(16), level: new Float32Array(16), bLo: [], bHi: [], kick: 0, hit: 0, age: 9, kicks: new Float32Array([9, 0, 9, 0, 9, 0, 9, 0]), slot: 0, avg: null, flow: Math.random() * 200, spin: Math.random() * 6, spinV: 0, db: new Float32Array(256) };
  function read(dt) {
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
  return { dyn, read };
}
