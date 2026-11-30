// Playlists: ordered lists of track ids. Stored in their own file, playlists.json, in the app data
// folder (written by the main process), so they survive a reset of the app's local storage and can
// be backed up. They used to live in localStorage: moved to the file on first launch (the old copy
// is kept as a fallback). Track ids are derived from the file path (scanner.js), so they survive
// rescans and tag edits. Ids of files that disappear are kept: the track comes back if the file does.
const KEY = 'kmp.playlists';

const clean = (v) => (Array.isArray(v) ? v.filter((p) => p && p.id && Array.isArray(p.tracks)) : []);
function loadLocal() {
  try { return clean(JSON.parse(localStorage.getItem(KEY))); } catch { return []; }
}
let list = loadLocal();
let store = null; // window.kmp.playlists (absent in the browser preview)

export async function initPlaylists(api) {
  store = api?.playlists || null;
  if (!store) return;
  const fromFile = await store.load().catch(() => null);
  if (Array.isArray(fromFile)) list = clean(fromFile);
  else if (list.length) store.save(list); // first launch with the file: migration
}
const save = () => {
  if (store) store.save(list);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {} // fallback copy
};
const touch = (p) => { p.updated = Date.now(); save(); };
const uid = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// most recently changed first
export const playlists = () => [...list].sort((a, b) => (b.updated || 0) - (a.updated || 0));
export const getPlaylist = (id) => list.find((p) => p.id === id) || null;

export function createPlaylist(name) {
  const now = Date.now();
  const p = { id: uid(), name: String(name).trim().slice(0, 80) || 'Nouvelle playlist', tracks: [], created: now, updated: now };
  list.push(p);
  save();
  return p;
}
export function renamePlaylist(id, name) {
  const p = getPlaylist(id);
  name = String(name).trim().slice(0, 80);
  if (!p || !name) return;
  p.name = name;
  touch(p);
}
// custom image (a copy in the app data folder) instead of the cover mosaic; null = back to the mosaic.
// Returns the previous image file, for the caller to delete.
export function setPlaylistCover(id, file) {
  const p = getPlaylist(id);
  if (!p) return null;
  const old = p.cover || null;
  if (file) p.cover = file; else delete p.cover;
  touch(p);
  return old;
}
export function deletePlaylist(id) {
  list = list.filter((p) => p.id !== id);
  save();
}
// adds the tracks not already in the playlist (in the given order); returns how many were added
export function addTracks(id, ids) {
  const p = getPlaylist(id);
  if (!p) return 0;
  const have = new Set(p.tracks);
  const fresh = ids.filter((t) => !have.has(t) && have.add(t));
  if (!fresh.length) return 0;
  p.tracks.push(...fresh);
  touch(p);
  return fresh.length;
}
export function removeTrackAt(id, index) {
  const p = getPlaylist(id);
  if (!p || index < 0 || index >= p.tracks.length) return;
  p.tracks.splice(index, 1);
  touch(p);
}
// moves the entry at `from` to the place of the entry at `to` (stored indices)
export function moveTrack(id, from, to) {
  const p = getPlaylist(id);
  if (!p || from === to || from < 0 || to < 0 || from >= p.tracks.length || to >= p.tracks.length) return;
  const [t] = p.tracks.splice(from, 1);
  p.tracks.splice(to, 0, t);
  touch(p);
}
