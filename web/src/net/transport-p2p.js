// Peer-to-peer transport: headsets connect straight to each other over WebRTC, the same
// technology as a video call, using Trystero (MIT, vendor/trystero.js).
//
// To find each other they briefly use free public Nostr relays as a noticeboard (no
// accounts, nothing to pay for). Only encrypted connection offers pass through those
// relays; game data and voice then go directly between players.
//
// Transport interface (shared with transport-loopback.js):
//   join(room, {message(from, topic, data), peerJoin(id), peerLeave(id), stream(from, stream), error(err)}) -> own id
//   send(topic, data, to?)   to: undefined = everyone, id, or [ids]
//   addStream(stream) / removeStream(stream)   voice, sent to everyone now and later
//   ping(id) -> ms,  relayCount() -> open relay connections,  leave()

// Players on different versions of the network code must never meet: bump with PROTOCOL.
export const APP_ID = 'cabin-fever-vr.quest/mp4';

export class P2PTransport {
  /**
   * @param {object} opts
   *   relayUrls: own WebSocket relays (local tests) instead of the public Nostr relays
   *   iceServers: replace the default STUN servers ([] for same-machine tests)
   *   turn: TURN servers for players whose networks block direct connections
   */
  constructor({ relayUrls = null, iceServers = null, turn = null, maxUsers = 8 } = {}) {
    this.kind = 'p2p';
    this.opts = { relayUrls, iceServers, turn, maxUsers };
    this.room = null;
    this.action = null;
    this.streams = new Set();
    this.lib = null;
  }

  async join(roomCode, cb) {
    this.lib = await import('../../vendor/trystero.js');
    const { relayUrls, iceServers, turn, maxUsers } = this.opts;
    const join = relayUrls ? this.lib.joinWsRelay : this.lib.joinNostr;
    const config = {
      appId: APP_ID,
      identity: 'none', // a fresh id every visit; nothing stored on the device
      maxUsers,
      relayConfig: relayUrls ? { urls: relayUrls } : { redundancy: 5, warnOnRelayFailure: false },
    };
    if (iceServers) config.rtcConfig = { iceServers };
    if (turn?.length) config.turnConfig = turn;

    const room = this.room = join(config, roomCode);
    this.action = room.makeAction('m');
    this.action.onMessage((msg, ctx) => {
      if (!msg || typeof msg.t !== 'string') return;
      cb.message(ctx.peerId, msg.t, msg.d);
    });
    room.onPeerJoin(({ peerId }) => {
      cb.peerJoin(peerId);
      for (const s of this.streams) room.addStream(s, { target: peerId }).catch(() => {});
    });
    room.onPeerLeave(({ peerId }) => cb.peerLeave(peerId));
    room.onPeerStream((stream, { peerId }) => cb.stream(peerId, stream));
    room.onError((err) => cb.error?.(err));
    const self = await room.getSelf();
    return self.peerId;
  }

  send(topic, data, to) {
    if (!this.action) return;
    const opts = to == null ? undefined : { target: to };
    this.action.send({ t: topic, d: data }, opts).catch(() => { /* they left mid-send */ });
  }

  addStream(stream) {
    if (this.streams.has(stream)) return;
    this.streams.add(stream);
    return this.room?.addStream(stream).catch(() => {});
  }

  removeStream(stream) {
    this.streams.delete(stream);
    try { this.room?.removeStream(stream); } catch { /* not sending it */ }
  }

  ping(id) { return this.room ? this.room.ping(id) : Promise.reject(new Error('not connected')); }

  relayCount() {
    try {
      return Object.values(this.lib?.getRelaySockets?.() || {}).filter(ws => ws.readyState === 1).length;
    } catch { return 0; }
  }

  async leave() {
    const room = this.room;
    this.room = null;
    this.action = null;
    this.streams.clear();
    if (room) await room.leave();
  }
}
