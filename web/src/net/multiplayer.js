// Playing together. Every copy of the game opens its own room with a 4-digit code as soon as
// it starts, so friends can join you by typing that code at the camp's room board, in the menu,
// or by opening an invite link (?room=1234). You can type theirs to join them instead.
//
// Players connect straight to each other (transport-p2p.js); the one who's been in the room
// longest, the host, runs the game for everyone (sync.js). Voice chat stays off until you turn
// your mic on.
//
// None of this works inside the Claude artifact preview (no microphone, no connections to other
// players there): the game then plays alone and points to its website.
import { NetSession } from './session.js';
import { P2PTransport } from './transport-p2p.js';
import { Voice, VOICE_VOLUMES } from './voice.js';
import { RemotePlayers } from './remote-players.js';
import { GameSync, cleanLength } from './sync.js';
import { cleanNight } from '../game/round.js';
import { addRoomBoard } from './room-board.js';
import { randomRoomCode, cleanRoomCode } from './codec.js';

export const WEBSITE = 'https://darkknight546.github.io/Cabin-Fever/';
const NAMES = ['Ash', 'Birch', 'Cedar', 'Elm', 'Fern', 'Hazel', 'Juniper', 'Larch', 'Moss', 'Oak',
  'Pine', 'Reed', 'Rowan', 'Sage', 'Spruce', 'Willow', 'Wren', 'Yew'];

/** Is this the preview inside Claude, where connections to other players are blocked? */
export function inArtifact() {
  if (globalThis.claude?.use) return true;
  const host = globalThis.location?.hostname || '';
  return /(^|\.)claudeusercontent\.com$/.test(host) || /(^|\.)claude\.ai$/.test(host);
}

function storage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

export class Multiplayer {
  constructor(ctx, { params = new URLSearchParams(globalThis.location?.search || '') } = {}) {
    this.ctx = ctx;
    this.params = params;
    this.store = storage();
    this.available = !inArtifact() && typeof globalThis.RTCPeerConnection === 'function';
    this.code = cleanRoomCode(this._get('cf-room')) || this._newCode();
    this.name = this._get('cf-name') || this._set('cf-name', `${NAMES[Math.floor(Math.random() * NAMES.length)]} ${10 + Math.floor(Math.random() * 90)}`);
    this.board = null;
    this.known = new Map(); // players we've announced: id -> name
    this.hudTimer = 0;

    const relay = params.get('relay'); // own relay instead of the public ones (testing)
    this.transport = new P2PTransport({
      relayUrls: relay ? relay.split(',').filter(Boolean) : null,
      iceServers: params.get('ice') === 'none' ? [] : null,
    });
    this.session = new NetSession(this.transport, { name: this.name });
    this.voice = new Voice(() => (ctx.sfx.ctx ? { ctx: ctx.sfx.ctx, master: ctx.sfx.master } : null));
    this.voice.setVolume(this._get('cf-voice-volume') || 'normal');
    this.remotes = new RemotePlayers(ctx, { voice: this.voice });

    // Starting a night or going back to camp goes through the host.
    const start = ctx.startMatch, lobby = ctx.goLobby, skip = ctx.skipPhase, carry = ctx.carryOn;
    this.sync = new GameSync(ctx, this.session, {
      voice: this.voice,
      remotes: this.remotes,
      load: (kind, o) => (kind === 'cabin' ? start(cleanLength(o?.ls), cleanNight(o?.n)) : lobby()),
    });
    ctx.startMatch = (ls, n) => this.sync.requestLevel('cabin', { ls, n });
    ctx.goLobby = () => this.sync.requestLevel('lobby');
    // Carrying on: from the night the host reached.
    if (carry) ctx.carryOn = () => { if (this.session.isClient) this.sync.request({ carry: 1 }); else carry(); };
    if (skip) {
      ctx.skipPhase = () => {
        if (this.session.isClient) { this.sync.request({ sk: 1 }); return; }
        const was = this.sync.inUpdate;
        this.sync.inUpdate = true; // its banner goes to everyone
        try { skip(); } finally { this.sync.inUpdate = was; }
      };
    }
    this.sync.onLevel = (level, kind) => this._onLevel(level, kind);
    this.sync.onFrame = (dt) => this._frame(dt);

    this.session.listen('stream', (from, stream) => this.voice.addPeer(from, stream));
    this.session.listen('peers', () => this._peersChanged());
    this.session.listen('state', () => this._refresh());
    this.session.listen('host', () => this._refresh());
    this.voice.onMic = () => this._sendMic();

    ctx.net = this.sync;
    ctx.voice = this.voice;
    ctx.multiplayer = this;
    this._bindMenu();
    this._loadAvatar();
    this.sync.beforeUpdate(); // pick up the level that's already running
    this.sync.inUpdate = false;
    const invite = cleanRoomCode(params.get('room'));
    if (this.available) this.joinRoom(invite || this.code, { open: !invite });
    this._refresh();
  }

  // ---------- rooms ----------

  /**
   * Join a room by its code (leaving the one you're in).
   * open: it's meant to be your own room. If strangers turn out to be using that code already,
   * you move to a fresh one instead of landing in their game.
   */
  async joinRoom(code, { open = false } = {}) {
    code = cleanRoomCode(code);
    if (!code || !this.available) return false;
    if (code === this.session.room && this.session.state === 'online') return true;
    this.opening = open ? { code, until: Infinity } : null;
    const p = this.session.join(code);
    this._refresh();
    await p;
    if (this.opening?.code === code) this.opening.until = performance.now() + 10000; // anyone already here shows up by then
    this._sendMic();
    this._refresh();
    return this.session.state === 'online';
  }

  /** A fresh room with a new code, just you in it. */
  newRoom() {
    this.code = this._newCode();
    return this.joinRoom(this.code, { open: true });
  }

  /**
   * Send your voice to the room. In a room you've just opened, not until we know the code
   * wasn't already in use by strangers.
   */
  _sendMic() {
    clearTimeout(this.micTimer);
    if (!this.voice.mic || this.session.state !== 'online') return;
    const wait = this.opening?.code === this.session.room ? this.opening.until - performance.now() : 0;
    if (wait === Infinity) return; // still connecting: joinRoom calls again
    if (wait > 0) { this.micTimer = setTimeout(() => this._sendMic(), wait + 50); return; }
    this.transport.addStream(this.voice.mic);
  }

  /** Opening our own room and someone who was already there said hello: the code is taken. */
  _codeTaken() {
    const o = this.opening;
    const s = this.session;
    if (!o || o.code !== s.room || s.state !== 'online' || performance.now() > o.until) return false;
    if (!s.activePeers().some(p => p.joinedAt < s.joinedAt)) return false;
    this.opening = null;
    const old = s.room;
    this.code = this._newCode();
    this.known = new Map();
    this._flash(`Room ${old} was already in use, so your room is now ${this.code}.`);
    this.board?._say(`Room ${old} was taken. Your new code: ${this.code}`);
    this.joinRoom(this.code, { open: true });
    return true;
  }

  inviteLink(code = this.session.room || this.code) {
    const url = new URL(globalThis.location?.href || WEBSITE);
    url.search = '';
    url.hash = '';
    url.searchParams.set('room', code);
    return url.href;
  }

  async copyInvite() {
    const link = this.inviteLink();
    try {
      await navigator.clipboard.writeText(link);
      this._flash('Invite link copied.');
    } catch {
      this._flash(`Invite link: ${link}`);
    }
  }

  setName(name) {
    const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!clean) return;
    this.name = this._set('cf-name', clean);
    this.session.setName(clean);
    this._refresh();
  }

  // ---------- voice ----------

  /** Turn the mic on (asking the browser first), or mute and unmute it. */
  async toggleMic() {
    if (this.voice.state !== 'on') {
      this.ctx.sfx.unlock?.();
      const ok = await this.voice.enableMic();
      this._refresh();
      return ok;
    }
    this.voice.setMuted(!this.voice.muted);
    this._refresh();
    return true;
  }

  // ---------- what the player sees ----------

  /** How loud other players' voices are for you, for the menu button. */
  voiceVolumeText() { return `Voices: ${this.voice.volume.label}`; }

  /** Next voice volume (normal, loud, very loud, quiet, normal...), kept on this device. */
  nextVoiceVolume() {
    const i = VOICE_VOLUMES.indexOf(this.voice.volume);
    const v = this.voice.setVolume(VOICE_VOLUMES[(i + 1) % VOICE_VOLUMES.length].id);
    this._set('cf-voice-volume', v.id);
    return this.voiceVolumeText();
  }

  statusText() {
    if (!this.available) return "Multiplayer works on the game's website.";
    const s = this.session;
    if (s.state === 'connecting') return `Opening room ${s.room}...`;
    if (s.state === 'error') return `Couldn't open room ${s.room}. Check the internet connection.`;
    if (s.state !== 'online') return 'Offline.';
    const others = s.activePeers();
    if (!others.length) return 'Just you so far.';
    const host = s.isHost ? 'you' : s.peers.get(s.hostId)?.name || 'someone';
    return `${others.length + 1} here: you, ${others.map(p => p.name).join(', ')}. Host: ${host}.`;
  }

  micText() {
    const v = this.voice;
    if (!this.available) return 'Voice chat works on the website';
    if (v.state === 'on') return v.muted ? 'Unmute mic' : 'Mute mic';
    if (v.state === 'asking') return 'Allow the mic in the browser...';
    if (v.state === 'blocked') return 'Mic blocked: allow it in the browser settings';
    if (v.state === 'unsupported') return 'No mic found';
    return 'Turn on voice chat';
  }

  _onLevel(level, kind) {
    this.board = null;
    if (kind !== 'lobby') return;
    try { this.board = addRoomBoard(level, this); } catch (err) { console.warn('[net] room board failed', err); }
  }

  _frame(dt) {
    if (this.board && this.board.level === this.ctx.level) this.board.update(dt);
    // (Y on the left controller opens the in-game menu, which has the mic button: src/vrmenu.js.)
    this.hudTimer -= dt;
    if (this.hudTimer <= 0) { this.hudTimer = 0.5; this._refreshHud(); }
  }

  _peersChanged() {
    if (this._codeTaken()) return;
    const here = new Map(this.session.activePeers().map(p => [p.id, p.name]));
    for (const [id, name] of here) if (!this.known.has(id)) this.sync._banner('', `${name} is here`);
    for (const [id, name] of this.known) {
      if (!this.session.peers.has(id)) this.sync._banner('', `${name} left`);
      else if (!here.has(id)) here.set(id, name); // still connected, just quiet for a moment
    }
    this.known = here;
    this._refresh();
  }

  _bindMenu() {
    const $ = (id) => globalThis.document?.getElementById(id);
    const u = this.ui = {
      section: $('mp'), off: $('mp-off'), status: $('mp-status'), code: $('mp-code'), copy: $('mp-copy'),
      fresh: $('mp-new'), form: $('mp-join-form'), input: $('mp-join-code'), mic: $('mp-mic'), name: $('mp-name'),
      hud: $('hud-room'), hudMic: $('hud-mic'),
    };
    if (!this.available) {
      if (u.section) u.section.hidden = true;
      if (u.off) u.off.hidden = false;
      return;
    }
    u.copy?.addEventListener('click', () => this.copyInvite());
    u.fresh?.addEventListener('click', () => this.newRoom());
    u.form?.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = cleanRoomCode(u.input.value);
      if (!code) { this._flash('Room codes are 4 digits.'); return; }
      u.input.value = '';
      this.joinRoom(code);
    });
    u.mic?.addEventListener('click', () => this.toggleMic());
    u.hudMic?.addEventListener('click', () => this.toggleMic());
    if (u.name) {
      u.name.value = this.name;
      u.name.addEventListener('change', () => this.setName(u.name.value));
    }
  }

  _flash(text) {
    this.flashText = text;
    this.flashUntil = performance.now() + 4000;
    this._refresh();
  }

  _refresh() {
    const u = this.ui;
    if (!u || !this.available) return;
    const s = this.session;
    if (u.code) u.code.textContent = s.room || this.code;
    if (u.status) u.status.textContent = this.flashUntil > performance.now() ? this.flashText : this.statusText();
    for (const b of [u.mic, u.hudMic]) {
      if (!b) continue;
      b.textContent = this.micText();
      b.disabled = this.voice.state === 'asking' || this.voice.state === 'unsupported';
    }
    if (u.hudMic) u.hudMic.hidden = s.state !== 'online';
    if (u.fresh) u.fresh.disabled = s.state === 'connecting';
    this._refreshHud();
  }

  _refreshHud() {
    const hud = this.ui?.hud;
    if (!hud) return;
    if (!this.available) { hud.textContent = ''; return; }
    const s = this.session;
    const n = s.state === 'online' ? s.peerCount + 1 : 0;
    const mic = this.voice.state === 'on' ? (this.voice.muted ? 'mic muted' : 'mic on') : 'mic off';
    hud.textContent = s.room ? `Room ${s.room} · ${n === 1 ? 'just you' : n ? `${n} players` : s.state} · ${mic}` : '';
  }

  async _loadAvatar() {
    try {
      const m = await import('../avatar.js');
      if (m.PlayerAvatar) this.remotes.setAvatarClass(m.PlayerAvatar);
    } catch { /* not there yet: other players show as the stand-in figure */ }
  }

  _get(key) { try { return this.store?.getItem(key) || ''; } catch { return ''; } }
  _set(key, value) { try { this.store?.setItem(key, value); } catch { /* private mode */ } return value; }
  _newCode() { return this._set('cf-room', randomRoomCode()); }
}
