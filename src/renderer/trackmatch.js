// Pairs the files of an album with the tracks of a release found online, by their CONTENT rather
// than by their number: the duration (the surest clue), the title (or the file name when the
// title tag is empty), and the current number only to break near ties. So tracks numbered in
// the wrong order, or not numbered at all, still find their right match, and the dialog can
// propose to fix their number (and disc) instead of renaming them.

const norm = (s) => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// title likeness, 0..1 (shared pairs of letters: tolerant to case, punctuation, small typos)
export function similarity(a, b) {
  a = norm(a); b = norm(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = (s) => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
  const A = grams(a), B = grams(b);
  let inter = 0;
  for (const [g, n] of A) inter += Math.min(n, B.get(g) || 0);
  return (2 * inter) / (a.length + b.length - 2);
}

// the title a file name suggests: "03 - Into the Everblack.flac" -> "Into the Everblack"
export function titleFromFile(path) {
  return String(path || '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '').replace(/^[\s\d._()[\]-]+/, '').trim();
}

// a title worth comparing (not empty, not the file name, not "Track 01" / "Piste 3")
const realTitle = (t) => {
  const s = String(t.title || '').trim();
  return s && norm(s) !== norm(String(t.path || '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '')) && !/^(track|piste|audio ?track|titre)\s*\d*$/i.test(s);
};
// score of a local track for a remote one (higher is better; below MIN: not the same track)
function score(t, r) {
  const ts = Math.max(similarity(t.title, r.title), similarity(titleFromFile(t.path), r.title));
  let ds = null;
  if (t.duration > 0 && r.duration > 0) {
    const d = Math.abs(t.duration - r.duration);
    ds = d <= 2 ? 1 : d <= 5 ? 0.8 : d <= 10 ? 0.4 : d <= 30 ? 0 : -0.6;
  }
  let s;
  if (ds == null) s = ts * 1.6;
  // a real title that does not look alike: the duration alone (a coincidence?) is not enough
  else if (realTitle(t) && ts < 0.35) s = ts + ds * 0.3;
  else s = ts * 1.4 + ds * 0.8;
  if (t.track && t.track === r.track) s += (t.disc || 1) === (r.disc || 1) ? 0.2 : 0.08;
  return s;
}
export const MIN = 0.6;   // below: no match (better nothing than a wrong pairing)
export const SURE = 1.0;  // from here a renumbering is proposed ticked

// local: [{ title, path, duration, track, disc }], remote: [{ title, duration, track, disc }]
// returns, for each local track, { r, score } or null. Best pairs first, each used once.
export function matchTracks(local, remote) {
  const pairs = [];
  local.forEach((t, i) => remote.forEach((r, j) => { const s = score(t, r); if (s >= MIN) pairs.push([s, i, j]); }));
  pairs.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const out = new Array(local.length).fill(null), used = new Set();
  for (const [s, i, j] of pairs) {
    if (out[i] || used.has(j)) continue;
    out[i] = { r: remote[j], score: s };
    used.add(j);
  }
  return out;
}

// what the pairing says about the files: numbers to fix, and whether the edition looks different
export function analyse(local, remote, matched, multiDisc) {
  const moved = [], durDiff = [];
  local.forEach((t, i) => {
    const m = matched[i];
    if (!m) return;
    const wrongTrack = t.track && t.track !== m.r.track;
    const wrongDisc = multiDisc && t.disc && t.disc !== m.r.disc;
    if (wrongTrack || wrongDisc) moved.push(i);
    if (t.duration > 0 && m.r.duration > 0 && Math.abs(t.duration - m.r.duration) > 6) durDiff.push(i);
  });
  const unmatched = matched.filter((m) => !m).length;
  const pairedCount = local.length - unmatched;
  return {
    moved, durDiff, unmatched,
    countDiff: local.length !== remote.length,
    // a different edition: several durations far off, or many files without a match
    otherEdition: durDiff.length >= Math.max(2, pairedCount * 0.3) || unmatched >= Math.max(2, local.length * 0.3),
  };
}
