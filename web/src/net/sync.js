// Keeps everyone's game in step: which level you're in, the things people carry, the night in
// the cabin, and the sounds and messages that go with it.
//
// One player's game, the host's, is the real one. Everyone sends where their head and hands
// are 20 times a second, and asks the host when they want to change something (grab a board,
// nail it, start the generator). The host sends back a snapshot of the world 10 times a second,
// plus the sounds and messages its game makes.
//
// What you do with your own hands happens at once on your own headset (you hear your nail go
// in straight away); the host then makes it real for everyone else. Someone who's dead until
// morning can't ask for anything.
import * as THREE from 'three';
import { packPose, packV, packPQ, unpackPQ, unpackV, levelKey, parseLevelKey, MM } from './codec.js';
import { ClockSync, SampleBuffer, lerpV, slerpQ } from './interp.js';
import { cabinSnapshot, CabinMirror } from './cabin-sync.js';
import { wallBetween } from './occlusion.js';
import { cleanNight } from '../game/round.js';
import { KINDS, LOOKS } from '../game/fish.js';
import { LAKE, WATER } from '../levels/lake-layout.js';
import { LAKE_SOUNDS } from '../sfx.js';

const POSE_EVERY = 1 / 20;   // seconds between your pose updates
const SNAP_EVERY = 1 / 10;   // seconds between the host's world snapshots
export const DELAY_MS = 140; // the host's world is drawn this far in the past, to glide between snapshots
const FULL_EVERY = 10;       // every 10th snapshot repeats every item, for anyone who missed something
const GRAB_RETRY_MS = 1200;  // the host hasn't confirmed a grab by now: ask again
const SIM_AFTER_RELEASE_MS = 700; // after you let go, your headset moves the item until the host catches up
const LEFT_BEHIND_S = 2;     // the host drops what a player was holding once they've left the level this long
const JUMPS = 2.5;           // metres an item can't go between two snapshots: it's been put there (your hammer, when you call for it)
const CALL_REACH = 3;        // ...and as far as that can be from the one who called for it

// Sounds each headset works out for itself and never sends: your own grabs, your own hand on something
// that has no power, the defeat screen, creature footsteps and murmurs (worked out from where each
// listener is), the current in a lock and somebody shaking a flashlight (it's told of those another way),
// lids, the trapdoor and the pulley (each headset moves its own, after whoever has it), and all there is to
// hear at the lake (who's in the water, what's on a line and what's out in the mist it sees for itself).
export const LOCAL_ONLY = new Set(['grab', 'breaker_dead', 'lamp_dead', 'defeat', 'creature_step', 'hollow_near', 'stilt_near', 'crawler_step', 'crawler_near',
  'shock_switch', 'shock_buzz', 'shock_spark', 'shock_dead', 'torch_shake',
  'freezer_open', 'freezer_creak', 'freezer_shut', 'hatch_open', 'hatch_creak', 'hatch_slam', 'hatch_shut',
  'rope_pull', 'rope_run', 'tray_down', 'tray_fall', 'spider_scurry', 'spider_tap', 'spider_hiss', 'spider_doll',
  ...LAKE_SOUNDS]);
// Sounds your own headset plays straight away for what your own hands did; the host sends them
// to everyone else.
export const PREDICTED = new Set(['board_place', 'nail_hit', 'board_nailed', 'nail_out', 'nail_pry',
  'hammer_knock', 'door_open', 'door_shut', 'door_swing', 'door_lock', 'door_unlock', 'door_locked',
  'lamp_clamp', 'lamp_flash', 'lamp_charge', 'crate_open']);
// Of those, the ones that nothing else comes of: a guest tells the host of the noise itself.
const NOISES = ['hammer_knock', 'nail_pry'];
const DOOR_SEND_MS = 70; // a door you're swinging is sent to the host this often
const LEFT = 0, RIGHT = 1, FACE = 2, HOOK = 3; // what holds a thing of yours: a hand, a keyboard player's head, or the line of your fishing rod

const rand = (a, b) => a + Math.random() * (b - a);
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const text = (v, max = 90) => String(v ?? '').slice(0, max);
const ONE = new THREE.Vector3(1, 1, 1);
const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _s = new THREE.Vector3();

/** What kind of place a level is: 'cabin' (a night) or 'lobby' (the camp before a match). */
export function levelKind(level) {
  if (!level) return '';
  return level.netKind || (level.director ? 'cabin' : 'lobby');
}

/** What another headset needs to build the same level: the night's length, which night of the run, and where the crates are. */
function levelOpts(level) {
  const c = level?.director?.clock;
  return c ? { ls: c.lengthScale, n: c.night, s: level.seed } : {};
}

/** Level options from the network, cleaned. */
const cleanOpts = (o) => {
  const ls = cleanLength(o?.ls);
  return { ls, n: cleanNight(o?.n, ls), s: cleanSeed(o?.s) };
};

/** A night's length from the network: 1 = full night, 0.5 = short. */
export const cleanLength = (ls) => (typeof ls === 'number' && ls >= 0.1 && ls <= 3 ? ls : 1);

/** Which places the supply crates are in, from the network (undefined: any). */
export const cleanSeed = (s) => (Number.isInteger(s) && s >= 0 && s < 1e9 ? s : undefined);

export class GameSync {
  /**
   * @param {object} ctx      the game
   * @param {NetSession} session
   * @param {object} opts {voice, remotes: RemotePlayers, load(kind, opts): switch level locally, now}
   */
  constructor(ctx, session, { voice = null, remotes, load, now = () => performance.now() } = {}) {
    this.ctx = ctx;
    this.session = session;
    this.voice = voice;
    this.remotes = remotes;
    this.load = load;
    this.now = now;
    this.onLevel = null;  // (level, kind): a new level is up
    this.onFrame = null;  // (dt): every frame, after the game

    this.level = null;
    this.kind = '';
    this.epoch = Math.floor(Math.random() * 1e6); // which level this is; the host counts up from here
    this.target = null;   // where the host is: {kind, epoch, opts}
    this.followAt = 0;
    this.switchAt = 0;
    this.mirror = null;

    this.hostClock = new ClockSync();
    this.items = [];      // per item index: ownership, smoothing, what we last sent
    this.heldPrev = new Map(); // item -> anchor, what your hands held last frame
    this.heads = [];
    this.poseTimer = 0;
    this.snapTimer = 0;
    this.snapCount = 0;
    this.forceFull = true;
    this.fx = [];         // effects to send at the end of the frame
    this.origin = null;   // while handling a player's request: they already saw and heard it
    this.inUpdate = false;
    this.inLevelUpdate = false;
    this.alone = false;   // what's happening is for this headset only (privately)

    this.spoke = new Set();  // players who've said something (so there's a voice to copy)
    this.muted = new Set();  // players whose voice you've muted
    this.mimicTimer = rand(25, 45);
    this.teammateWasVisible = false;
    this.teammateCall = 0;

    this._wrapEffects();
    session.on('po', (d, from) => this._onPose(d, from));
    session.on('ws', (d, from) => this._onSnapshot(d, from));
    session.on('fx', (d, from) => this._onFx(d, from));
    session.on('rq', (d, from) => this._onRequest(d, from));
    session.on('lv', (d, from) => this._onLevelMsg(d, from));
    session.listen('host', (id, prev) => this._onHostChange(id, prev));
    session.listen('leave', (id) => this._onPeerLeave(id));
    session.listen('peers', () => {
      this.forceFull = true;
      this.poseTimer = 0;
      if (this.isHost && this.level) this._announceLevel();
    });
    session.listen('state', (s) => { if (s !== 'online') { this.spoke.clear(); this.muted.clear(); } });
  }

  // ---------- who's who ----------

  get myId() { return this.session.id || 'me'; }
  get isClient() { return this.session.isClient; }
  get isHost() { return !this.session.isClient; }
  get online() { return this.session.state === 'online'; }
  get levelKey() { return levelKey(this.kind, this.epoch); }

  nameOf(id) {
    if (!id || id === this.myId || id === 'me') return this.session.name;
    return this.session.peers.get(id)?.name || 'Camper';
  }

  /** Heads of everyone in this level, yours first: [{id, pos, dir, me}]. */
  allHeads() {
    if (!this.heads.length) this._collectHeads();
    return this.heads;
  }

  /** How hard the other players are pushing this door shut, together (see SHOVE in levels/cabin.js). */
  doorShove(entranceId) {
    let sum = 0;
    for (const p of this.remotes.all()) if (p.present) for (const [id, push] of p.latest?.doors ?? []) if (id === entranceId) sum += push;
    return sum;
  }

  /** How far down another player has the lever on the generator, 0 to 1. */
  leverPull() {
    let most = 0;
    for (const p of this.remotes.all()) if (p.present) most = Math.max(most, p.latest?.lever ?? 0);
    return most;
  }

  /** How far another player has one of the cabin's workings (level.workings) moved just now, the furthest if it's two (null: nobody has it). */
  working(i) {
    let most = null;
    for (const p of this.remotes.all()) if (p.present) for (const [k, far] of p.latest?.workings ?? []) if (k === i) most = Math.max(most ?? 0, far);
    return most;
  }

  /** The fishing rods that other players have a line out with, and what each of their games says about it (`mine` in game/rod.js). */
  rodsOut() {
    const { rods = [] } = this.level?.fishing ?? {}, out = [];
    for (const p of this.remotes.all()) if (p.present) for (const r of p.latest?.rods ?? []) if (rods[r.rod] && this._item(this.level.items.indexOf(rods[r.rod])).owner === p.id) out.push(r);
    return out;
  }

  /** How much is left in another player's own flashlight, 0 to 1 (their game keeps count of it). */
  torchOf(id) {
    const p = this.remotes.get(id);
    return p?.present ? p.latest?.torch ?? 0 : 0;
  }

  /** A message for one player only (you, or someone else). */
  bannerFor(id, title, sub = '', color) {
    if (!id || id === this.myId || id === 'me' || !this.isHost) this._banner(title, sub, color);
    else this._queueFx({ k: 'b', a: title || '', s: sub || '', c: color }, null, id);
  }

  /** Something for this headset alone: what it plays, says or fades isn't sent to anyone, nor kept back on a guest's. */
  privately(fn) {
    const was = this.alone;
    this.alone = true;
    try { fn(); } finally { this.alone = was; }
  }

  /** Mute (or unmute) one player's voice, for you only. */
  setMuted(id, on) {
    if (on) this.muted.add(id); else this.muted.delete(id);
    this.voice?.setPeerBlocked(id, on);
  }

  /** The moment in the host's clock that the world is drawn at (for smoothing). */
  renderTime() {
    return this.hostClock.offset === null ? -Infinity : this.now() - this.hostClock.offset - DELAY_MS;
  }

  // ---------- every frame ----------

  /** Call at the start of every frame, before the player and level update. */
  beforeUpdate() {
    this.session.tick();
    this._checkLevel();
    this._follow();
    this.inUpdate = true;
  }

  /** Call every frame after the player and level update, before drawing. */
  afterUpdate(dt) {
    this._sendDoors();
    this.inUpdate = false;
    if (!this.level) return;
    const now = this.now();
    this._trackHeld(now);
    this.remotes.update(dt, this.levelKey, this.level.director?.out);
    this._collectHeads();
    this._updateItems(dt, now);
    if (this.voice) { this.voice.attach(); this.voice.update(dt); }
    this._noteSpeakers();
    if (this.online) {
      this.poseTimer -= dt;
      if (this.poseTimer <= 0) {
        this.poseTimer = Math.max(0, this.poseTimer + POSE_EVERY);
        this._sendPose(now);
      }
    }
    if (this.isHost) {
      this._hostItems(dt);
      if (this.kind === 'cabin') this._hostMimic(dt);
      if (this.online && this.session.peerCount) {
        this.snapTimer -= dt;
        if (this.snapTimer <= 0) { this.snapTimer = SNAP_EVERY; this._sendSnapshot(now); }
      }
    }
    this._flushFx(now);
    this.onFrame?.(dt);
  }

  // ---------- levels ----------

  _checkLevel() {
    const level = this.ctx.level;
    if (level === this.level) return;
    this.level = level;
    this.kind = levelKind(level);
    this.items = [];
    this.heldPrev = new Map();
    this.mirror = null;
    this.forceFull = true;
    this.snapCount = 0;
    this.teammateWasVisible = false;
    this.mimicTimer = rand(25, 45);
    const t = this.target;
    if (this.isClient) this.epoch = t && t.kind === this.kind ? t.epoch : -1; // -1: not where the host is yet
    else this.epoch = (this.epoch < 0 ? Math.floor(Math.random() * 1e6) : this.epoch) + 1;
    if (!level) return;
    this._prepare(level);
    if (this.isHost) this._announceLevel();
    this.onLevel?.(level, this.kind);
  }

  _prepare(level) {
    // On every player but the host, the level's own logic runs with shared sounds and messages
    // muted: the host's game makes those and sends them.
    const update = level.update.bind(level);
    level.update = (dt) => {
      this.inLevelUpdate = true;
      try { update(dt); } finally { this.inLevelUpdate = false; }
    };
    if (this.kind !== 'cabin' || !level.director) return;

    const d = level.director;
    const strike = level.strike.bind(level);
    level.strike = (e, by) => {
      const res = strike(e, by);
      this._queueFx({ k: 'z', e: level.entrances.indexOf(e) }, null); // players touching it feel the hit
      return res;
    };
    const claw = level.claw.bind(level);
    level.claw = (e) => {
      const clear = claw(e);
      this._queueFx({ k: 'z', e: level.entrances.indexOf(e) }, null);
      return clear;
    };
    // Hitting a monster: you feel it at once; the host's is the one that flinches.
    const hitMonster = level.hitMonster.bind(level);
    level.hitMonster = (i) => { if (this.isClient) this.request({ hm: i }); else hitMonster(i); };
    const swat = level.swat.bind(level);
    level.swat = (p) => { swat(p); if (this.isClient) this.request({ sw: packV(p) }); };
    // What's on your hook: a guest goes on reeling while the host says which of the fish that is (see _hooked below).
    // And whoever drowns is dead once the host says so.
    const hookFish = level.hookFish.bind(level), drown = level.drown.bind(level);
    level.hookFish = (kind, look) => {
      if (!this.isClient) return hookFish(kind, look);
      this.request({ fh: [kind, look] });
      return null;
    };
    level.drown = () => { if (this.isClient) this.request({ dr: 1 }); else drown(); };
    const nail = level._nail.bind(level);
    level._nail = (e, i, n) => {
      nail(e, i, n);
      if (this.isClient) {
        this.request({ n: [level.entrances.indexOf(e), i, n] });
        this.mirror?.predict(e, i);
      }
    };
    const pry = level._pry.bind(level);
    level._pry = (e, i, n) => {
      const board = e.boards[i];
      if (!pry(e, i, n)) return false;
      if (this.isClient) {
        this.request({ pr: [level.entrances.indexOf(e), i, n] });
        this.mirror?.predict(e, i);
        if (!board.slot) this._item(level.items.indexOf(board)).simUntil = this.now() + SIM_AFTER_RELEASE_MS; // off it comes, here already
      }
      return true;
    };
    // The switch by a door: a guest sees at once whether that got it. (The host has the last word: 'e' below.)
    const shock = level.fireSwitch.bind(level);
    level.fireSwitch = (e) => {
      const ei = level.entrances.indexOf(e);
      if (!this.isClient) {
        const caught = shock(e);
        this._queueFx({ k: 'e', e: ei, c: caught ? 1 : 0 }, null);
        return caught;
      }
      const caught = e.model.openness < 0.02 && d.crawler.holds(e);
      e.shock.goOff(caught);
      this.request({ zp: ei });
      return caught;
    };
    const restore = d.restorePower.bind(d);
    d.restorePower = () => { if (this.isClient) this.request({ b: 1 }); else restore(); };
    // The big flashlight: whoever sets it off sees it at once, everyone else hears of it from the host.
    const show = level.showFlash.bind(level), fire = level.fireFlash.bind(level);
    level.showFlash = () => { show(); this._queueFx({ k: 'l' }); };
    level.fireFlash = () => {
      if (!this.isClient) { fire(); return; }
      level.showFlash();
      this.request({ fl: 1 });
      this.mirror?.predictLamp();
    };
    const lid = level.openCrate.bind(level);
    level.openCrate = (i) => {
      lid(i);
      if (this.isClient) { this.request({ ct: i }); this.mirror?.predictLids(); }
    };
    // Your own hammer or flashlight comes when the host says so: it's the host's game that knows which is whose.
    const summon = level.summon.bind(level);
    level.summon = (kind, id, pos, yaw) => { if (this.isClient) this.request({ sm: [kind, ...packV(pos), Math.round(yaw * 1000)] }); else summon(kind, id, pos, yaw); };
    // Doors your own hands swing or bolt: a guest's headset shows it at once and asks the host.
    this.doorOut = new Map();
    this.doorSentAt = 0;
    level.onDoorMoved = (e) => {
      if (!this.isClient) return;
      const ei = level.entrances.indexOf(e);
      this.doorOut.set(ei, Math.round(e.model.openness * 1000));
      this.mirror?.predictDoor(ei);
    };
    level.onLockToggled = (e, on) => {
      if (!this.isClient) return;
      const ei = level.entrances.indexOf(e);
      this.request({ lk: [ei, on ? 1 : 0] });
      this.mirror?.predictLock(ei);
    };
    if (this.isClient) this._mirrorOn();
  }

  _mirrorOn() {
    if (this.kind !== 'cabin' || this.mirror || !this.level?.director) return;
    this.mirror = this.level.mirror = new CabinMirror(this.level, this);
  }

  /** The host left mid-night and it's our game now. Pick up where the mirror was. */
  _takeOver() {
    const level = this.level;
    this.mirror = null;
    level.mirror = null;
    // The creatures were only being drawn here, without their plans: they carry on from where they stand.
    level.director.resume();
    level.crates?.tidy();
    level.items.forEach((it, i) => {
      const st = this.items[i];
      if (it.heldBy === 'remote' && !(st?.owner && this.session.peers.get(st.owner)?.hello)) {
        it.heldBy = null;
        if (st) st.owner = '';
      }
      if (!it.heldBy && !it.slot && it.object.visible) { it.resting = false; it.velocity?.set(0, 0, 0); } // settle where they are
    });
  }

  _announceLevel() {
    if (this.online) this.session.send('lv', { k: this.levelKey, o: levelOpts(this.level) });
  }

  _onLevelMsg(d, from) {
    if (!d || from !== this.session.hostId || typeof d.k !== 'string') return;
    const { kind, epoch } = parseLevelKey(d.k);
    this.target = { kind, epoch, opts: d.o && typeof d.o === 'object' ? d.o : {} };
  }

  /** Not where the host is? Go there. */
  _follow() {
    const t = this.target;
    if (!t || !this.isClient || !this.level) return;
    if (t.kind === this.kind && t.epoch === this.epoch) return;
    if (t.kind === this.kind && t.kind !== 'cabin') { this.epoch = t.epoch; return; } // the camp is the camp
    const now = this.now();
    if (now < this.followAt) return;
    this.followAt = now + 2500;
    this._letGo();
    this.load(t.kind, cleanOpts(t.opts));
  }

  /** Start a night or go back to camp: the host does it, everyone else asks the host. */
  requestLevel(kind, opts = {}) {
    if (this.isClient) { this.request({ go: [kind, cleanOpts(opts)] }); return; }
    const now = this.now();
    if (now < this.switchAt) return;
    this.switchAt = now + 1500;
    this.load(kind, cleanOpts(opts));
  }

  /** Doors you've swung since the last send: to the host, a few times a second at most. */
  _sendDoors() {
    if (!this.doorOut?.size || !this.isClient) return;
    const now = this.now();
    if (now - this.doorSentAt < DOOR_SEND_MS) return;
    this.doorSentAt = now;
    this.request({ dm: [...this.doorOut].slice(0, 4) });
    for (const ei of this.doorOut.keys()) this.mirror?.predictDoor(ei);
    this.doorOut.clear();
  }

  /** Ask the host to do something. */
  request(body) {
    if (!this.isClient) return;
    this.session.send('rq', { ...body, lv: this.levelKey }, this.session.hostId);
  }

  // ---------- host changes ----------

  _onHostChange() {
    this.hostClock = new ClockSync();
    for (const st of this.items) st?.buf.clear();
    this.target = null; // wait for the new host to say where it is
    if (!this.level) return;
    if (this.isHost) {
      if (this.mirror) this._takeOver();
      this._announceLevel();
      this.forceFull = true;
    } else {
      if (this.kind === 'cabin') this._mirrorOn();
      // Tell the new host what we're holding.
      for (const it of this.heldPrev.keys()) {
        const i = this.level.items.indexOf(it);
        if (i >= 0) this.request({ g: i });
      }
    }
  }

  _onPeerLeave(id) {
    this.remotes.remove(id);
    this.spoke.delete(id);
    if (!this.level) return;
    this.level.putAway?.(id);
    this.level.director?.out.delete(id);
    this.level.items.forEach((it, i) => {
      const st = this.items[i];
      if (st?.owner !== id) return;
      st.owner = '';
      st.buf.clear();
      if (it.heldBy === 'remote') { it.heldBy = null; it.resting = false; it.velocity?.set(0, 0, 0); }
    });
  }

  // ---------- poses ----------

  _onPose(d, from) {
    const peer = this.session.peers.get(from);
    this.remotes.ensure(from, peer?.name || '');
    this.remotes.onPose(from, d);
  }

  _collectHeads() {
    const p = this.ctx.player;
    const out = this.heads;
    out.length = 0;
    out.push({ id: this.myId, pos: p.headPos, dir: p.headDir, me: true });
    for (const h of this.remotes.heads()) out.push(h);
  }

  _sendPose(now) {
    const p = this.ctx.player;
    const head = { pos: p.headPos, quat: p.camera.getWorldQuaternion(_q).clone() };
    const held = [];
    for (const [it, a] of this.heldPrev) {
      const i = this.level.items.indexOf(it);
      if (i < 0 || a === HOOK) continue; // (what's on a line goes with the rod)
      // Where the item sits relative to the hand (or head) holding it.
      this._localAnchor(a, _m).invert();
      _m2.compose(it.object.position, it.object.quaternion, ONE);
      _m.multiply(_m2).decompose(_p, _q2, _s);
      held.push({ i, a, pos: { x: _p.x, y: _p.y, z: _p.z }, quat: { x: _q2.x, y: _q2.y, z: _q2.z, w: _q2.w } });
    }
    const hand = (h) => ({
      pos: h.shown, quat: h.quat, grip: h.gripping || h.held ? 1 : 0,
      trigger: h.source?.gamepad?.buttons?.[0]?.value || 0,
    });
    const torch = this.level.own?.torch.find((t) => t.power > 0 && (t.belongs === this.myId || t.belongs === 'me'));
    this.session.send('po', packPose({
      t: now, lv: this.levelKey, head, left: hand(p.left), right: hand(p.right),
      voice: this.voice?.localLevel() || 0, ...this.voice?.tone.now, vr: !!this.ctx.renderer?.xr?.isPresenting,
      held, doors: this.mirror?.localDoors, torch: torch?.power, lever: this.level.generator?.lever.mine,
      workings: this.level.workings?.flatMap((w, i) => (w.mine === null ? [] : [[i, w.mine]])), rods: this.level.fishing?.mine,
    }));
  }

  _localAnchor(a, out) {
    const p = this.ctx.player;
    if (a === LEFT) return out.compose(p.left.shown, p.left.quat, ONE);
    if (a === RIGHT) return out.compose(p.right.shown, p.right.quat, ONE);
    return out.compose(p.headPos, p.camera.getWorldQuaternion(_q), ONE);
  }

  _remoteAnchor(pose, a, out) {
    const src = a === LEFT ? pose.left : a === RIGHT ? pose.right : pose.head;
    _v.set(src.pos.x, src.pos.y, src.pos.z);
    _q.set(src.quat.x, src.quat.y, src.quat.z, src.quat.w);
    return out.compose(_v, _q, ONE);
  }

  // ---------- items: boards, the hammer, things to throw ----------

  _item(i) {
    return this.items[i] || (this.items[i] = {
      owner: '', buf: new SampleBuffer(16), simUntil: 0, grabAt: 0, from: '', sent: '',
      shakeSeq: 0, lastShake: 0, shakeSeen: null, away: 0,
    });
  }

  _isLocallyHeld(it) {
    return it.heldBy === 'left' || it.heldBy === 'right' || it.heldBy === 'desktop' || it.heldBy === 'line';
  }

  _localHeld() {
    const p = this.ctx.player;
    const out = new Map();
    if (p.left.held) out.set(p.left.held, LEFT);
    if (p.right.held) out.set(p.right.held, RIGHT);
    if (p.desktopHeld) out.set(p.desktopHeld, FACE);
    for (const { fish } of this.level.fishing?.rods ?? []) if (fish?.heldBy === 'line') out.set(fish, HOOK);
    return out;
  }

  /** Notice what your hands picked up and let go of this frame, and tell the host. */
  _trackHeld(now) {
    const cur = this._localHeld();
    const items = this.level.items;
    for (const it of cur.keys()) {
      if (this.heldPrev.has(it)) continue;
      const i = items.indexOf(it);
      if (i < 0) continue;
      const st = this._item(i);
      st.grabAt = now;
      st.from = st.owner; // (whose it was: you can take a fish off somebody else's hook)
      st.simUntil = 0;
      st.buf.clear();
      if (this.isClient) this.request({ g: i });
    }
    for (const it of this.heldPrev.keys()) {
      if (cur.has(it)) continue;
      const i = items.indexOf(it);
      if (i < 0) continue;
      const st = this._item(i);
      st.buf.clear();
      if (!this.isClient) continue;
      let slot = null;
      if (it.slot) {
        slot = [this.level.entrances.indexOf(it.slot.entrance), it.slot.index];
        if (it.clamps) this.mirror?.predictLamp(); else this.mirror?.predict(it.slot.entrance, it.slot.index);
      } else st.simUntil = now + SIM_AFTER_RELEASE_MS;
      const v = it.velocity || _v.set(0, 0, 0);
      this.request({ r: [i, ...packPQ(it.object.position, it.object.quaternion), ...packV(v), slot] });
    }
    this.heldPrev = cur;
  }

  /** Let go of everything without a fuss (we're leaving this level). */
  _letGo() {
    const p = this.ctx.player;
    for (const h of p.hands) if (h.held) { h.held.heldBy = null; h.held = null; }
    if (p.desktopHeld) { p.desktopHeld.heldBy = null; p.desktopHeld = null; }
    this.heldPrev.clear();
  }

  /** Someone else got it first: it leaves your hand. */
  _loseItem(it) {
    const p = this.ctx.player;
    for (const h of p.hands) if (h.held === it) { h.held = null; p.buzz(h, 0.3, 30); }
    if (p.desktopHeld === it) p.desktopHeld = null;
    this.heldPrev.delete(it);
    it.heldBy = 'remote';
  }

  _updateItems(dt, now) {
    const items = this.level.items;
    // Things other players are holding move with their hands.
    for (const p of this.remotes.all()) {
      if (!p.present || !p.pose || !p.latest?.held.length) continue;
      for (const h of p.latest.held) {
        const it = items[h.i];
        const st = this.items[h.i];
        if (!it || !st || st.owner !== p.id || this._isLocallyHeld(it) || it.slot) continue;
        it.heldBy = 'remote';
        this._remoteAnchor(p.pose, h.a, _m);
        _m2.compose(_v.set(h.pos.x, h.pos.y, h.pos.z), _q.set(h.quat.x, h.quat.y, h.quat.z, h.quat.w), ONE);
        _m.multiply(_m2).decompose(it.object.position, it.object.quaternion, _s);
      }
    }
    if (!this.isClient) return;
    // Everything else moves the way the host's game moves it.
    const at = this.renderTime();
    items.forEach((it, i) => {
      const st = this.items[i];
      if (!st || st.owner || it.slot || this._isLocallyHeld(it)) return;
      if (now < st.simUntil) {
        if (this.mirror) it.updateLoose(dt, this.level); // the camp's own update does this outside the cabin
        return;
      }
      it.resting = true;
      const br = st.buf.bracket(at);
      if (!br) return;
      if (br.a === br.b || br.k <= 0) {
        it.object.position.set(br.a.pos.x, br.a.pos.y, br.a.pos.z);
        it.object.quaternion.set(br.a.quat.x, br.a.quat.y, br.a.quat.z, br.a.quat.w);
      } else {
        lerpV(br.a.pos, br.b.pos, br.k, it.object.position);
        const q = slerpQ(br.a.quat, br.b.quat, br.k);
        it.object.quaternion.set(q.x, q.y, q.z, q.w);
      }
    });
  }

  /** Host: housekeeping for items (shakes to pass on, things left behind by players who moved on). */
  _hostItems(dt) {
    this.level.items.forEach((it, i) => {
      const st = this._item(i);
      const shake = it.shake || 0;
      if (shake > st.lastShake + 0.01) st.shakeSeq = (st.shakeSeq + 1) % 1000;
      st.lastShake = shake;
      // Whoever has it in their hand, or whose own it is (a hammer, a flashlight), has been gone for a while.
      const whose = it.heldBy === 'remote' ? st.owner : it.belongs === this.myId || it.belongs === 'me' ? '' : it.belongs;
      st.away = !whose || this.remotes.get(whose)?.present ? 0 : st.away + dt;
      if (st.away <= LEFT_BEHIND_S) return;
      st.owner = '';
      if (it.belongs) { this.level.putAway(whose); return; }
      it.heldBy = null;
      it.resting = false;
      it.velocity?.set(0, 0, 0);
    });
  }

  _ownerOf(it, st) {
    if (it.heldBy === 'remote') return st.owner || '';
    if (it.heldBy) return this.myId;
    return '';
  }

  /** [index, owner, flags, shake count, ...position and rotation if nobody is holding it and it's there to be seen] */
  _itemRow(i, it, st) {
    const owner = this._ownerOf(it, st);
    const o = it.object;
    const flags = (it.resting ? 1 : 0) | (it.broken ? 2 : 0) | (o.visible === false ? 8 : 0);
    const row = [i, owner, flags, st.shakeSeq];
    if (!owner && !(flags & 8)) row.push(...packPQ(o.position, o.quaternion));
    return row;
  }

  _applyItems(rows, t, now) {
    if (!Array.isArray(rows)) return;
    const items = this.level.items;
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const [i, owner = '', flags = 0, shake = 0] = row;
      const it = items[i];
      if (!it || typeof owner !== 'string') continue;
      const st = this._item(i);
      if (owner !== st.owner) { st.buf.clear(); st.owner = owner; }
      if ((flags & 2) && !it.broken && it.breakApart) it.breakApart();
      else if (!(flags & 2) && it.broken && it.repair) it.repair(); // a new night's supplies
      const shown = !(flags & 8);
      if (shown && !it.object.visible) st.buf.clear(); // it has just appeared: it doesn't come gliding in from somewhere
      it.object.visible = shown;
      if (shake !== st.shakeSeen) {
        if (st.shakeSeen !== null && it.slot) it.shake = 0.3;
        st.shakeSeen = shake;
      }
      const mine = this._isLocallyHeld(it);
      if (mine && !shown) { this._loseItem(it); it.heldBy = null; continue; } // nothing is left of it
      if (owner === this.myId) { // ours (or ours until the host hears we let go)
        if (!mine && it.kind === 'fish') this._hooked(it, i, st, now);
        continue;
      }
      if (owner) {
        if (!mine) it.heldBy = 'remote';
        else if (owner !== st.from || now - st.grabAt > GRAB_RETRY_MS) this._loseItem(it); // (else the host hasn't heard yet that we took it from them)
        continue;
      }
      if (mine) {
        // The host hasn't heard about our grab yet (or missed it): remind it now and then.
        if (now - st.grabAt > GRAB_RETRY_MS) { st.grabAt = now; this.request({ g: i }); }
        continue;
      }
      if (it.heldBy === 'remote') it.heldBy = null;
      if (row.length >= 11) {
        const to = unpackPQ(row, 4), was = st.buf.latest?.pos;
        if (t - st.buf.latestTime > 500) st.buf.clear(); // after a quiet spell: don't glide from long ago
        else if (was && Math.hypot(was.x - to.pos.x, was.y - to.pos.y, was.z - to.pos.z) > JUMPS) st.buf.clear();
        st.buf.push(t, to);
      }
    }
  }

  /** A guest's game: the host has given us this fish, and it's in none of our hands. It's what has just taken the hook, then. */
  _hooked(it, i, st, now) {
    if (now < st.simUntil + GRAB_RETRY_MS) return; // (we've just let go of it, and the host will hear of that)
    if (this.level.fishing.gotIt(it)) return;
    // The line broke before we knew which one it was: back it goes.
    st.simUntil = now;
    it.object.position.set(LAKE.x, WATER - 1, LAKE.z);
    this.request({ r: [i, ...packPQ(it.object.position, it.object.quaternion), 0, 0, 0] });
  }

  // ---------- the host's world snapshot ----------

  _sendSnapshot(now) {
    const level = this.level;
    const full = this.forceFull || this.snapCount % FULL_EVERY === 0;
    this.forceFull = false;
    this.snapCount++;
    const it = [];
    level.items.forEach((item, i) => {
      const st = this._item(i);
      const row = this._itemRow(i, item, st);
      const key = row.join(',');
      if (full || key !== st.sent) { it.push(row); st.sent = key; }
    });
    const msg = { t: Math.round(now), lv: this.levelKey, o: levelOpts(level), it };
    if (this.kind === 'cabin' && level.director) msg.cb = cabinSnapshot(level);
    this.session.send('ws', msg);
  }

  _onSnapshot(d, from) {
    if (!d || typeof d.lv !== 'string') return;
    if (from !== this.session.hostId) {
      // Two players both think they're running the game (they joined at almost the same
      // moment): the one with the larger id steps back.
      if (this.isHost && this.online && from < this.session.id) this.session.yieldHost();
      return;
    }
    const { kind, epoch } = parseLevelKey(d.lv);
    this.target = { kind, epoch, opts: d.o && typeof d.o === 'object' ? d.o : {} };
    const now = this.now();
    if (Number.isFinite(d.t)) this.hostClock.note(d.t, now);
    if (d.lv !== this.levelKey || !this.level) return; // not there yet
    this._trackHeld(now); // (what you let go of since the last frame, before the host's older picture of it undoes that)
    if (d.cb && this.mirror) this.mirror.apply(d.cb, d.t);
    this._applyItems(d.it, d.t, now);
  }

  // ---------- requests (host side) ----------

  _onRequest(d, from) {
    if (!d || !this.isHost || !this.level || d.lv !== this.levelKey) return; // about a level we've left
    const level = this.level, alive = !level.director?.out.has(from), cabin = alive && !!level.director;
    const lamp = level.flashlight, flash = d.fl && cabin && lamp.slot && level.power && lamp.charge > 0.9; // (theirs may be a moment ahead)
    const zapped = cabin && Number.isInteger(d.zp) && level.power ? level.entrances[d.zp] : null;
    this.origin = from;
    try {
      if (Array.isArray(d.r)) this._hostRelease(d.r, from);
      if (alive && Number.isInteger(d.g)) this._hostGrab(d.g, from);
      if (cabin && Array.isArray(d.fh)) this._hostHook(d.fh, from);
      if (cabin && Array.isArray(d.n)) this._hostNail(d.n);
      if (cabin && Array.isArray(d.pr)) this._hostPry(d.pr);
      if (Array.isArray(d.kn)) this.ctx.sfx.play(NOISES[d.kn[4]] ?? NOISES[0], unpackV(d.kn), { volume: Math.min(1, num(d.kn[3], 50) / 100) });
      if (cabin && Array.isArray(d.dm)) this._hostDoors(d.dm);
      if (cabin && Array.isArray(d.lk)) this._hostLock(d.lk);
      if (cabin && Number.isInteger(d.ct)) level.openCrate(d.ct);
      if (flash) level.showFlash();
      if (zapped?.shock?.charge > 0.9) level.fireSwitch(zapped);
      if (cabin && typeof d.hp === 'string' && d.hp !== from && this.near(from, d.hp)) this.bonk(d.hp);
    } finally { this.origin = null; }
    // These everyone sees and hears, the player who asked included.
    const was = this.inUpdate;
    this.inUpdate = true; // their messages and sounds go out like the game's own
    try {
      if (cabin && d.b) level.director.restorePower();
      if (cabin && Number.isInteger(d.hm)) level.hitMonster(d.hm);
      if (cabin && Array.isArray(d.sw)) level.swat(unpackV(d.sw));
      if (cabin && d.dr) level.director.drowned(from);
      if (cabin && Array.isArray(d.sm)) this._hostSummon(d.sm, from);
      if (flash) level.director.flashed(lamp.slot.entrance);
      if (d.sk) this.ctx.skipPhase?.();
      if (d.carry && this.kind === 'lobby') this.ctx.carryOn?.();
      if (Array.isArray(d.go) && (d.go[0] === 'cabin' || d.go[0] === 'lobby')) this.requestLevel(d.go[0], d.go[1] || {});
    } finally { this.inUpdate = was; }
  }

  _hostGrab(i, from) {
    const it = this.level.items[i];
    if (!it || (it.slot && !it.clamps) || !it.object.visible || (it.belongs && it.belongs !== from)) return;
    const st = this._item(i);
    if (it.heldBy && !it.hooked && !(it.heldBy === 'remote' && st.owner === from)) return; // someone has it (but what hangs from a hook anybody can take)
    if (it.slot) it.unclamp();
    st.owner = from;
    st.away = 0;
    it.heldBy = 'remote';
    it.resting = true;
  }

  _hostRelease(r, from) {
    const i = r[0] | 0;
    const it = this.level.items[i];
    const st = this.items[i];
    if (!it || !st || st.owner !== from || it.heldBy !== 'remote' || r.length < 11) return;
    st.owner = '';
    it.heldBy = null;
    const { pos, quat } = unpackPQ(r, 1);
    it.object.position.set(pos.x, pos.y, pos.z);
    it.object.quaternion.set(quat.x, quat.y, quat.z, quat.w);
    const vel = new THREE.Vector3(r[8] / MM, r[9] / MM, r[10] / MM);
    // They put a board up: same slot as on their headset, if it's still free. Or the big flashlight on a sill.
    const slot = r[11], e = Array.isArray(slot) ? this.level.entrances?.[slot[0]] : null;
    if (e && it.clamps && e.kind === 'window') { this.level._clampLamp(e); return; }
    if (e && it.kind === 'board' && !it.broken && e.model.slots[slot[1]]?.state === 'empty' && this.level._placeBoard(it, e, slot[1])) return;
    this.level.onRelease(it, vel, false);
  }

  /** Something has taken a guest's hook: [which of the kinds of fish, which look of that]. It's one of ours, and theirs from now on. */
  _hostHook([kind, look], from) {
    if (!Number.isInteger(kind) || !KINDS[kind] || !Number.isInteger(look) || look < 0 || look >= LOOKS) return;
    const it = this.level.hookFish(kind, look), st = it && this._item(this.level.items.indexOf(it));
    if (!it) return;
    st.owner = from;
    st.away = 0;
    it.heldBy = 'remote';
  }

  /** A guest swung doors with their hands: [[entrance, openness x 1000], ...]. */
  _hostDoors(list) {
    const { crawler } = this.level.director;
    for (const item of list.slice(0, 4)) {
      if (!Array.isArray(item)) continue;
      const e = this.level.entrances?.[item[0] | 0];
      if (!e?.door || crawler?.breaksIn(e) || crawler?.leansOn(e)) continue; // (then it takes more than that: doorShove)
      const open = Math.min(1, Math.max(0, num(item[1], 0) / 1000));
      if (open > e.model.openness + 1e-3 && !e.model.canOpen) continue; // bolted or boarded here
      this.level._setDoorOpen(e, open, false);
    }
  }

  /** A guest worked a bolt: [entrance, 1 bolted | 0 drawn back]. (Bolted already, but being picked: they threw it home again.) */
  _hostLock([ei, on]) {
    const e = this.level.entrances?.[ei | 0];
    if (!e?.door) return;
    if (on && e.model.locked && e.door.picked > 0) this.level.workBolt(e, false);
    else if (!!on !== e.model.locked) this.level.toggleLock(e, false);
  }

  /** A guest called for something of their own: ['hammer' | 'torch', x, y, z in mm, which way they're facing x 1000]. */
  _hostSummon([kind, ...row], from) {
    if (!['hammer', 'torch'].includes(kind) || row.length < 4 || !row.every(Number.isFinite)) return;
    const at = new THREE.Vector3().copy(unpackV(row)), head = this.remotes.get(from)?.headPos;
    if (head && head.distanceTo(at) < CALL_REACH) this.level.summon(kind, from, at, row[3] / 1000);
  }

  _hostNail([ei, si, nail]) {
    const e = this.level.entrances?.[ei], slot = e?.model.slots[si];
    if (!e?.boards[si] || slot?.state !== 'loose') return;
    if (nail !== 0 && nail !== 1) nail = e.model.nailOut(si);
    if (!(slot.home & (1 << nail))) this.level._nail(e, si, nail);
  }

  /** ...and here their hammer's claw drew one out again. (It only does at the doors.) */
  _hostPry([ei, si, nail]) {
    const e = this.level.entrances?.[ei];
    if (e?.kind === 'door' && e.boards[si] && (nail === 0 || nail === 1)) this.level._pry(e, si, nail);
  }

  /** Are these two close enough to each other to reach across with a hammer? */
  near(a, b) {
    const at = (id) => (id === this.myId ? this.ctx.player.headPos : this.remotes.get(id)?.present ? this.remotes.get(id).headPos : null);
    return !!at(a) && !!at(b) && at(a).distanceTo(at(b)) < 3;
  }

  /** Somebody's been hit with a hammer. It does them no harm: on every headset, their eyes show how much it hurt. */
  bonk(id) {
    if (this.level.director?.out.has(id)) return;
    this._bonked(id);
    if (this.isClient) this.request({ hp: id }); else this._queueFx({ k: 'h', w: id });
  }
  _bonked(id) {
    const me = id === this.myId, p = this.remotes.get(id);
    if (!me && !p?.present) return;
    p?.avatar.hurt();
    if (me) for (const h of this.ctx.player.hands) this.ctx.player.buzz(h, 0.4, 60);
    this._play('bonk', me ? this.ctx.player.headPos : p.headPos, { rate: 1.35 + 0.25 * Math.random() });
  }

  // ---------- sounds and messages ----------

  _wrapEffects() {
    const sfx = this.ctx.sfx;
    const player = this.ctx.player;
    this._play = sfx.play.bind(sfx);
    this._banner = player.banner.bind(player);
    this._fade = player.fadeTo.bind(player);
    sfx.play = (name, position = null, opts = {}) => {
      if (this.alone) { this._play(name, position, opts); return; }
      const shared = !LOCAL_ONLY.has(name);
      if (shared && this._muting() && !PREDICTED.has(name)) return;
      this._play(name, position, opts);
      if (shared) this._queueFx({ k: 's', n: name, p: position ? packV(position) : 0, v: opts.volume, r: opts.rate, ...this._whose(opts) });
      if (NOISES.includes(name) && this.isClient) this.request({ kn: [...packV(position), Math.round((opts.volume ?? 1) * 100), NOISES.indexOf(name)] });
    };
    player.banner = (title, sub = '', color) => {
      if (this._muting() && !this.alone) return;
      this._banner(title, sub, color);
      if (this.inUpdate && !this.alone) this._queueFx({ k: 'b', a: title || '', s: sub || '', c: color });
    };
    player.fadeTo = (opacity, seconds, color) => {
      if (this._muting() && !this.alone) return;
      this._fade(opacity, seconds, color);
      if (this.inUpdate && !this.alone) this._queueFx({ k: 'f', o: opacity, d: seconds, c: color });
    };
  }

  /** Which monster is making this noise (after the last of them: the false teammate), so that it stays with it on every game. */
  _whose({ of, low }) {
    const d = of && this.level?.director;
    if (!d) return {};
    const o = of === d.teammate ? d.creatures.length : d.creatures.indexOf(of);
    return o < 0 ? {} : { o, l: low ? 1 : 0 };
  }
  _maker(o) {
    const d = Number.isInteger(o) ? this.level?.director : null;
    return !d ? null : o === d.creatures.length ? d.teammate : d.creatures[o] ?? null;
  }

  /** On a client, inside the level's own update: the host makes the shared sounds and messages. */
  _muting() { return this.inLevelUpdate && this.isClient; }

  /**
   * Queue an effect to send to the other players at the end of the frame.
   * skip: a player who already played it themselves; only: send to this player alone.
   */
  _queueFx(fx, skip = this.origin, only = null) {
    if (!this.isHost || !this.online || !this.session.peerCount) return;
    this.fx.push({ fx, skip, only, lv: this.levelKey });
  }

  _flushFx(now) {
    if (!this.fx.length) return;
    const peers = this.session.activePeers().map(p => p.id);
    const groups = new Map();
    for (const { fx, skip, only, lv } of this.fx) {
      const to = only ? [only] : skip ? peers.filter(id => id !== skip) : null;
      const key = `${lv}|${to ? to.join(',') : '*'}`;
      if (!groups.has(key)) groups.set(key, { to, lv, list: [] });
      groups.get(key).list.push(fx);
    }
    this.fx.length = 0;
    const t = Math.round(now);
    for (const { to, lv, list } of groups.values()) {
      if (to && !to.length) continue;
      this.session.send('fx', { t, lv, l: list }, to || undefined);
    }
  }

  _onFx(d, from) {
    if (!d || from !== this.session.hostId || d.lv !== this.levelKey || !Array.isArray(d.l)) return;
    // Play them in step with the world, which is drawn a little behind the host.
    const off = this.hostClock.offset;
    const wait = off === null || !Number.isFinite(d.t) ? 0
      : Math.max(0, Math.min(400, d.t + off + DELAY_MS - this.now()));
    const run = () => { if (d.lv === this.levelKey) for (const fx of d.l.slice(0, 32)) this._applyFx(fx); };
    if (wait > 5) setTimeout(run, wait); else run();
  }

  _applyFx(fx) {
    if (!fx || typeof fx !== 'object') return;
    switch (fx.k) {
      case 's':
        this._play(text(fx.n, 40), Array.isArray(fx.p) ? unpackV(fx.p) : null,
          { volume: Math.min(3, num(fx.v, 1)), rate: Math.min(3, Math.max(0.25, num(fx.r, 1))), of: this._maker(fx.o), low: !!fx.l });
        break;
      case 'b': this._banner(text(fx.a, 40), text(fx.s), typeof fx.c === 'string' ? text(fx.c, 12) : undefined); break;
      case 'f': this._fade(Math.min(1, Math.max(0, num(fx.o, 0))), num(fx.d, 0.6), num(fx.c, 0)); break;
      case 'm': this._playMimic(fx); break;
      case 'z': this._feelStrike(fx.e); break;
      case 'l': this.level.flashlight?.goOff(); break;
      case 'e': this.level.entrances?.[fx.e]?.shock?.goOff(!!fx.c); break;
      case 'h': this._bonked(text(fx.w, 64)); break;
    }
  }

  _feelStrike(ei) {
    const e = this.level?.entrances?.[ei];
    if (!e) return;
    const p = this.ctx.player;
    for (const h of p.hands) {
      const c = h.collider;
      if (c && (c.owner === e || e.boards.includes(c.owner))) p.buzz(h, 0.8, 120);
    }
  }

  // ---------- the creature copies voices ----------

  _noteSpeakers() {
    if (!this.voice) return;
    if (this.voice.localLevel() > 0.3 && !this.voice.muted) this.spoke.add(this.myId);
    for (const p of this.remotes.all()) if (this.voice.level(p.id) > 0.3) this.spoke.add(p.id);
  }

  /**
   * Host, during the night: now and then something outside speaks in one of your voices.
   * Midnight and deep night every 25 to 60 seconds, and whenever the thing pretending to be a
   * teammate shows up outside.
   */
  _hostMimic(dt) {
    const d = this.level.director;
    if (!d || !this.voice || d.clock.state !== 'running') return;
    const phase = d.clock.phase.id;
    const night = phase === 'midnight' || phase === 'deepnight';
    const tm = !!d.teammate?.group.visible;
    if (tm && !this.teammateWasVisible && night) this.teammateCall = 1.4;
    this.teammateWasVisible = tm;
    if (this.teammateCall > 0) {
      this.teammateCall -= dt;
      if (this.teammateCall <= 0 && tm) this.mimic(d.teammate.group.position.clone().setY(1.5));
    }
    if (!night) return;
    this.mimicTimer -= dt;
    if (this.mimicTimer > 0) return;
    this.mimicTimer = rand(25, 60);
    this.mimic();
  }

  /**
   * Play a copy of someone's voice from `pos` for everyone (host only). Without a spot, it
   * comes from outside the entrance farthest from the person being copied.
   * @returns {boolean} whether there was anyone to copy
   */
  mimic(pos = null, who = null) {
    if (!this.isHost || this.kind !== 'cabin') return false;
    const present = (id) => id === this.myId || this.remotes.get(id)?.present;
    const speakers = who ? [who] : [...this.spoke].filter(present);
    if (!speakers.length) return false;
    const w = speakers[Math.floor(Math.random() * speakers.length)];
    if (!pos) {
      const head = this.allHeads().find(h => h.id === w)?.pos || this.ctx.player.headPos;
      let best = null;
      for (const e of this.level.entrances) if (!best || e.outside.distanceTo(head) > best.outside.distanceTo(head)) best = e;
      if (!best) return false;
      pos = best.outside.clone().addScaledVector(best.normal, rand(2.5, 5)).setY(1.5);
    }
    const fx = { k: 'm', w, p: packV(pos), pk: Math.round(Math.random() * 1000) / 1000, r: Math.round(rand(0.9, 0.97) * 100) / 100 };
    this._applyFx(fx);
    this._queueFx(fx, null);
    return true;
  }

  _playMimic(fx) {
    if (!this.voice || !Array.isArray(fx.p) || typeof fx.w !== 'string' || this.muted.has(fx.w)) return;
    const who = fx.w === this.myId ? 'self' : fx.w;
    const pos = unpackV(fx.p);
    const occluded = wallBetween(this.ctx.world, this.ctx.player.headPos, pos);
    this.voice.playMimic(who, pos, { pick: num(fx.pk, Math.random()), rate: Math.min(1.2, Math.max(0.7, num(fx.r, 0.94))), occluded });
  }
}
