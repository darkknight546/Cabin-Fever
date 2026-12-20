// An in-memory stand-in for the network, so several game sessions can talk inside one
// program (used by the tests). Same interface as transport-p2p.js.

export class LoopbackHub {
  constructor({ latencyMs = 0 } = {}) {
    this.latencyMs = latencyMs;
    this.rooms = new Map(); // room -> Map(id -> transport)
    this.nextId = 1;
  }
  transport() { return new LoopbackTransport(this); }
  _later(fn) { if (this.latencyMs > 0) setTimeout(fn, this.latencyMs); else queueMicrotask(fn); }
}

export class LoopbackTransport {
  constructor(hub) {
    this.hub = hub;
    this.kind = 'loopback';
    this.id = null;
    this.room = null;
    this.cb = null;
  }

  async join(room, callbacks) {
    this.id = `peer${String(this.hub.nextId++).padStart(3, '0')}`;
    this.room = room;
    this.cb = callbacks;
    if (!this.hub.rooms.has(room)) this.hub.rooms.set(room, new Map());
    const members = this.hub.rooms.get(room);
    for (const other of members.values()) {
      this.hub._later(() => { other.cb?.peerJoin(this.id); this.cb?.peerJoin(other.id); });
    }
    members.set(this.id, this);
    return this.id;
  }

  send(topic, data, to) {
    const members = this.hub.rooms.get(this.room);
    if (!members) return;
    const targets = to == null ? [...members.keys()].filter(id => id !== this.id) : [].concat(to);
    const json = JSON.stringify(data ?? null); // what a real network would do to it
    for (const id of targets) {
      const t = members.get(id);
      if (t) this.hub._later(() => t.cb?.message(this.id, topic, JSON.parse(json)));
    }
  }

  async leave() {
    const members = this.hub.rooms.get(this.room);
    if (!members) return;
    members.delete(this.id);
    for (const other of members.values()) this.hub._later(() => other.cb?.peerLeave(this.id));
    this.cb = null;
  }
}
