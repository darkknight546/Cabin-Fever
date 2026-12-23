// A multiplayer session: who is in the room, who is the host, and passing messages around.
// It doesn't care how messages travel; a transport does that (WebRTC peer-to-peer on the
// game's own website, an in-memory hub in tests).
//
// The host is whoever has been in the room longest. Their game runs the night and everyone
// else mirrors it. If the host leaves or freezes (a Quest asleep in a drawer), the next
// longest-serving player takes over. A player whose game froze for a while comes back as
// the newest member, so two players never both think they're in charge for long.
//
// "How long you've been here" travels as an age (milliseconds since you joined), never as a
// clock time, so headsets whose clocks disagree still agree on who's been here longest.
// Players who joined within TIE_MS of each other are ordered by id instead.

export const PROTOCOL = 3;
export const STALE_MS = 4500; // no word from a peer for this long: treat them as gone for now
const FREEZE_MS = 3000;       // our own game stopped for this long: we were frozen
const TIE_MS = 250;           // joined this close together (within network delay): order by id

export class NetSession {
  /**
   * @param {object} transport  see transport-p2p.js for the interface
   * @param {object} opts {name, now: () => ms (monotonic)}
   */
  constructor(transport, { name = 'Camper', now = () => performance.now() } = {}) {
    this.transport = transport;
    this.name = name;
    this.now = now;
    this.id = null;
    this.room = '';
    this.state = 'offline'; // offline | connecting | online | error
    this.error = '';
    this.joinedAt = 0;      // on our own clock
    this.peers = new Map(); // id -> {id, name, joinedAt (our clock), hello, greeted, lastSeen}
    this._handlers = new Map();
    this._listeners = { host: new Set(), peers: new Set(), state: new Set(), stream: new Set(), leave: new Set() };
    this._hostId = null;
    this._lastTick = null;
  }

  // ---------- joining ----------

  async join(room) {
    if (this.state === 'connecting' || this.state === 'online') await this.leave();
    this.room = room;
    this.joinedAt = this.now();
    this._setState('connecting');
    try {
      const id = await this.transport.join(room, {
        message: (from, topic, data) => this._onMessage(from, topic, data),
        peerJoin: (id) => this._onPeerJoin(id),
        peerLeave: (id) => this._onPeerLeave(id),
        stream: (from, stream) => this._emit('stream', from, stream),
        error: (err) => { this.error = err?.message || String(err); this._emit('state', this.state); },
      });
      if (this.room !== room) return id; // left or moved on while connecting
      this.id = id;
      this._setState('online');
      // Say hello to anyone who connected while we were still setting up.
      for (const p of this.peers.values()) p.greeted = true;
      if (this.peers.size) this._sendHello();
      this._recomputeHost();
    } catch (err) {
      this.error = err?.message || String(err);
      this._setState('error');
    }
    return this.id;
  }

  async leave() {
    const was = this.state;
    this.room = '';
    this._setState('offline');
    for (const id of [...this.peers.keys()]) this._onPeerLeave(id);
    if (was !== 'offline') { try { await this.transport.leave(); } catch { /* already gone */ } }
    this._recomputeHost();
  }

  setName(name) {
    this.name = String(name || '').slice(0, 24) || 'Camper';
    if (this.state === 'online') this._sendHello();
  }

  // ---------- who's here ----------

  /** Peers we can play with right now (said hello, not gone quiet). */
  activePeers() {
    const t = this.now();
    return [...this.peers.values()].filter(p => p.hello && t - p.lastSeen < STALE_MS);
  }

  get hostId() { return this._hostId; }
  get isHost() { return this._hostId === this.id || this._hostId === null; }
  get isClient() { return this.state === 'online' && this._hostId !== null && this._hostId !== this.id; }
  get peerCount() { return this.activePeers().length; }

  // ---------- messages ----------

  /** Send to everyone (to omitted), one peer (id) or some peers ([ids]). */
  send(topic, data, to) {
    if (this.state !== 'online') return;
    if (Array.isArray(to) && !to.length) return;
    try { this.transport.send(topic, data, to); } catch { /* a dropped message is fine */ }
  }

  /** Send to the host (or handle it ourselves if we are the host). */
  toHost(topic, data) {
    if (this.isHost) this._dispatch(this.id, topic, data);
    else this.send(topic, data, this._hostId);
  }

  on(topic, fn) {
    if (!this._handlers.has(topic)) this._handlers.set(topic, new Set());
    this._handlers.get(topic).add(fn);
    return () => this._handlers.get(topic)?.delete(fn);
  }

  /** 'host' (hostId), 'peers' (), 'state' (state), 'stream' (from, stream), 'leave' (id) */
  listen(event, fn) {
    this._listeners[event].add(fn);
    return () => this._listeners[event].delete(fn);
  }

  /**
   * Call every frame. Notices peers going quiet, and our own game having been frozen
   * (in which case we rejoin the queue as the newest player).
   */
  tick() {
    const t = this.now();
    if (this._lastTick !== null && t - this._lastTick > FREEZE_MS && this.state === 'online' && this.peers.size) {
      // We were frozen. Others may have moved on without us: step back from hosting.
      this.yieldHost();
    }
    this._lastTick = t;
    this._recomputeHost();
  }

  /** Go to the back of the queue: we become the newest player in the room. */
  yieldHost() {
    this.joinedAt = this.now();
    this._sendHello();
    this._recomputeHost();
  }

  /** Did these two join too close together to tell who was first? */
  static closeCall(a, b) { return Math.abs(a - b) < TIE_MS; }

  // ---------- internals ----------

  _sendHello(to) {
    this.send('hi', { n: this.name, a: Math.max(0, Math.round(this.now() - this.joinedAt)), p: PROTOCOL }, to);
  }

  _onPeerJoin(id) {
    if (!this.peers.has(id)) {
      this.peers.set(id, { id, name: '', joinedAt: Infinity, hello: false, greeted: false, lastSeen: this.now(), rtt: null });
    }
    const p = this.peers.get(id);
    if (this.state === 'online') { p.greeted = true; this._sendHello(id); }
    this._emit('peers');
  }

  _onPeerLeave(id) {
    if (!this.peers.delete(id)) return;
    this._emit('leave', id);
    this._emit('peers');
    this._recomputeHost();
  }

  _onMessage(from, topic, data) {
    if (!from || from === this.id || (this.state !== 'online' && this.state !== 'connecting')) return;
    let p = this.peers.get(from);
    if (!p) {
      if (topic !== 'hi') return; // someone who already left, or hasn't connected properly yet
      this._onPeerJoin(from);
      p = this.peers.get(from);
    }
    p.lastSeen = this.now();
    if (topic === 'hi') {
      if (!data || data.p !== PROTOCOL) return; // a different version of the game: can't play together
      const first = !p.hello;
      p.hello = true;
      const name = String(data.n || '').slice(0, 24) || 'Camper';
      const renamed = p.name !== name;
      p.name = name;
      // Their age, turned into a time on our own clock. Only small wobbles from network delay
      // are ignored; a big change means they rejoined the queue.
      const age = Number.isFinite(+data.a) ? Math.max(0, +data.a) : 0;
      const j = this.now() - age;
      const rejoined = Number.isFinite(p.joinedAt) && !(Math.abs(j - p.joinedAt) < 1000);
      if (!(Math.abs(j - p.joinedAt) < 1000)) p.joinedAt = j;
      // Say hello back to newcomers, and to anyone coming back from a freeze (they may think
      // we've gone quiet).
      if ((!p.greeted || rejoined) && this.state === 'online') { p.greeted = true; this._sendHello(from); }
      if (first || renamed) this._emit('peers');
      this._recomputeHost();
      return;
    }
    if (!p.hello) return; // ignore game traffic until they've introduced themselves
    this._dispatch(from, topic, data);
  }

  _dispatch(from, topic, data) {
    const hs = this._handlers.get(topic);
    if (!hs) return;
    for (const fn of hs) {
      try { fn(data, from); } catch (err) { console.warn(`[net] handler for "${topic}" failed`, err); }
    }
  }

  _recomputeHost() {
    let next = null;
    if (this.state === 'online' && this.id) {
      // Oldest first; anyone who joined within TIE_MS of the oldest is a close call, and the
      // smallest id among those wins. Everyone works this out from the same ages.
      const all = [{ id: this.id, joinedAt: this.joinedAt }, ...this.activePeers()];
      let oldest = all[0];
      for (const p of all) if (p.joinedAt < oldest.joinedAt) oldest = p;
      next = oldest.id;
      for (const p of all) {
        if (NetSession.closeCall(p.joinedAt, oldest.joinedAt) && p.id < next) next = p.id;
      }
    }
    if (next !== this._hostId) {
      const prev = this._hostId;
      this._hostId = next;
      this._emit('host', next, prev);
    }
  }

  _setState(s) {
    if (this.state === s) return;
    this.state = s;
    this._emit('state', s);
  }

  _emit(event, ...args) {
    for (const fn of this._listeners[event]) {
      try { fn(...args); } catch (err) { console.warn(`[net] ${event} listener failed`, err); }
    }
  }
}
