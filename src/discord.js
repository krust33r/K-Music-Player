// Discord status ("Rich Presence"): shows the track being played in the user's Discord profile.
// Talks to the Discord app installed on this computer through its local named pipe (the same
// protocol as the official SDK, without any dependency): nothing goes through the internet
// except the cover lookup below. Nothing happens when Discord is not running.
//
// Discord cannot show a local file: the cover is looked up by artist / album on Deezer (public
// API, no account; already used by the tag fixer) and given as a URL; cached per album.
const net = require('net');
const crypto = require('crypto');

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };
const RETRY_MS = 20000;   // reconnection attempts while Discord is closed
const MIN_GAP_MS = 4000;  // Discord accepts ~5 updates per 20 s: never faster than this

class DiscordPresence {
  constructor(clientId, log = () => {}) {
    this.clientId = clientId;
    this.log = log;
    this.enabled = false;
    this.sock = null;
    this.ready = false;
    this.buf = Buffer.alloc(0);
    this.retry = null;
    this.state = null;      // last playback state received
    this.sentKey = null;    // what Discord currently shows
    this.sentAt = 0;
    this.pending = null;
    this.connecting = false;
    this.covers = new Map(); // "artist\nalbum" -> URL | null
  }

  setEnabled(on) {
    on = !!on && !!this.clientId;
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) this.connect();
    else { this.clear(); this.disconnect(); }
  }

  // state = { title, artist, album, playing, time, duration } (or null: nothing loaded)
  update(state) {
    this.state = state && { ...state, at: Date.now() }; // when that position was true
    if (!this.enabled) return;
    if (!this.ready) { this.connect(); return; }
    this.schedule();
  }

  /* ---- connection ---- */
  connect(i = 0) {
    if (!this.enabled || this.sock || this.retry || (i === 0 && this.connecting)) return;
    this.connecting = true; // one attempt at a time (a state update during it must not open a second pipe)
    if (i > 9) { this.connecting = false; this.retry = setTimeout(() => { this.retry = null; this.connect(); }, RETRY_MS); return; }
    const sock = net.createConnection(`\\\\?\\pipe\\discord-ipc-${i}`);
    sock.once('error', () => { sock.destroy(); if (this.sock === sock) this.sock = null; this.connect(i + 1); });
    sock.once('connect', () => {
      sock.removeAllListeners('error');
      this.connecting = false;
      if (!this.enabled) { sock.end(); return; }
      this.sock = sock;
      this.buf = Buffer.alloc(0);
      sock.on('data', (d) => this.onData(d));
      sock.on('error', () => {});
      sock.on('close', () => this.onClose());
      this.send(OP.HANDSHAKE, { v: 1, client_id: this.clientId });
    });
  }
  disconnect() {
    clearTimeout(this.retry); this.retry = null;
    clearTimeout(this.pending); this.pending = null;
    if (this.sock) { try { this.send(OP.CLOSE, {}); } catch {} this.sock.end(); } // end: lets the last frames go out
    this.sock = null; this.ready = false; this.sentKey = null;
  }
  onClose() {
    const was = this.ready;
    this.sock = null; this.ready = false; this.sentKey = null;
    if (was) this.log('discord: disconnected');
    if (this.enabled && !this.retry) this.retry = setTimeout(() => { this.retry = null; this.connect(); }, RETRY_MS);
  }
  send(op, data) {
    if (!this.sock) return;
    const json = Buffer.from(JSON.stringify(data), 'utf8');
    const head = Buffer.alloc(8);
    head.writeInt32LE(op, 0); head.writeInt32LE(json.length, 4);
    this.sock.write(Buffer.concat([head, json]));
  }
  onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (this.buf.length >= 8) {
      const op = this.buf.readInt32LE(0), len = this.buf.readInt32LE(4);
      if (this.buf.length < 8 + len) return;
      let msg = null;
      try { msg = JSON.parse(this.buf.subarray(8, 8 + len).toString('utf8')); } catch {}
      this.buf = this.buf.subarray(8 + len);
      if (op === OP.PING) this.send(OP.PONG, msg || {});
      else if (op === OP.CLOSE) { this.log('discord: closed by Discord', msg?.message || ''); this.sock?.destroy(); }
      else if (msg?.evt === 'READY') { this.ready = true; this.log('discord: connected'); this.schedule(); }
      else if (msg?.evt === 'ERROR') this.log('discord: error', msg.cmd || '', msg.data?.code || '', msg.data?.message || '');
      else if (msg?.cmd === 'SET_ACTIVITY') this.log(msg.data ? `discord: status shown (${msg.data.details} / ${msg.data.state})` : 'discord: status cleared');
    }
  }

  /* ---- activity ---- */
  // what is shown; the start time is rounded so that the regular state updates do not resend
  // anything, but a seek (several seconds off) does
  key(s) {
    if (!s || !s.playing) return 'none';
    const start = Math.round((s.at - s.time * 1000) / 3000);
    return [s.title, s.artist, s.album, start, Math.round(s.duration)].join('\n');
  }
  schedule() {
    if (!this.ready || this.pending) return;
    if (this.key(this.state) === this.sentKey) return;
    const wait = Math.max(0, this.sentAt + MIN_GAP_MS - Date.now());
    this.pending = setTimeout(() => { this.pending = null; this.push(); }, Math.max(wait, 600)); // 600 ms: let quick skips settle
  }
  async push() {
    if (!this.ready) return;
    const s = this.state, key = this.key(s);
    if (key === this.sentKey) return;
    this.sentKey = key; this.sentAt = Date.now();
    if (key === 'none') { this.setActivity(null); return; }
    const cover = await this.cover(s.artist, s.album);
    if (this.key(this.state) !== key) { this.sentKey = null; this.schedule(); return; } // changed meanwhile
    const start = s.at - s.time * 1000;
    const text = (v, fallback) => { v = String(v || fallback).trim(); return (v.length < 2 ? v + '  ' : v).slice(0, 128); };
    this.setActivity({
      type: 2,                 // "Listening to"
      status_display_type: 1,  // the member list shows the artist rather than the app name
      details: text(s.title, '—'),
      state: text(s.artist, '—'),
      timestamps: s.duration > 0 ? { start: Math.round(start), end: Math.round(start + s.duration * 1000) } : { start: Math.round(start) },
      assets: cover ? { large_image: cover, large_text: text(s.album, s.title) } : undefined,
      instance: false,
    });
  }
  setActivity(activity) {
    this.send(OP.FRAME, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: activity || undefined }, nonce: crypto.randomUUID() });
  }
  clear() { if (this.ready) { this.setActivity(null); this.sentKey = 'none'; } }

  async cover(artist, album) {
    if (!album) return null;
    const k = `${artist}\n${album}`;
    if (this.covers.has(k)) return this.covers.get(k);
    let url = null;
    try {
      const q = artist ? `artist:"${artist}" album:"${album}"` : album;
      const res = await fetch(`https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=1`, { signal: AbortSignal.timeout(6000) });
      if (res.ok) url = (await res.json()).data?.[0]?.cover_medium || null;
    } catch {}
    this.covers.set(k, url);
    return url;
  }
}

module.exports = { DiscordPresence };
