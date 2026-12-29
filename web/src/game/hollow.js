// The Hollows: rotting, long-haired, a pale mask for a face. They come for the cabin.
//
// One walks in out of the dark, trunk to trunk, keeping each trunk between you and it, and only
// moves while you're not looking. Then it tries a window: it may just look in and go away again, or it
// may tear at the boards until it's in. Windows are the only way it ever comes in or goes out: doors
// are the crawler's.
//
// Getting in isn't the end, but from then on it's after you: whoever is nearest, lights or no lights, until
// it gets light. If it gets hold of you, you're dead. The hammer drives it off (inside it takes two blows).
// One that hasn't been in yet leaves you alone, wherever it meets you. Who it may go for once it has is up to
// the director (mayChase): it won't follow you down the path to the generator. With nobody left it goes back
// in, stands at a window and looks out at you until you come home. And up on the roof you're no safer: it
// crawls up there after you (climber.js). But once it's outside and has to break in again, whether that's because
// everyone it was after has got in or because every window has been boarded up, it starts all over: till it's in
// once more it goes for nobody.
//
// The one thing it can't bear is the big flashlight in its face. While it's still at the window, or not
// yet all the way over the sill, that sends it reeling back, screeching, hands over its mask, and it's off
// into the woods on all fours like a frightened animal.
import * as THREE from 'three';
import { segmentBlocked } from '../collision.js';
import { smoothstep, angleDiff } from './gait.js';
import { Settle } from './feet.js';
import { flat, rand, pick, pickTrunk, nearest } from './creature.js';
import { Climber } from './climber.js';

export const HOLLOW = {
  name: 'hollow', snapScale: 0.4,
  gaits: { Walk: 1.3, Run: 2.8 }, stride: (v) => 1.5 * (Math.max(v, 0.3) / 1.3) ** 0.35,
  steer: { turnTime: 0.3, maxTurn: 3.2, accelTime: 0.5, brakeTime: 0.3, decel: 2.5 },
  // (Dazzled and FallOut carry it some way themselves, so they cut in, and so does what follows them.)
  fades: { foot: 0.45, Peek: 0.6, Strike: 0.12, Flinch: 0.12, ClimbIn: 0.4, Dazzled: 0, FallOut: 0, Clamber: 0.4, Leap: 0.2 },
  once: ['Strike', 'Flinch', 'ClimbIn', 'Dazzled', 'FallOut'],
  paced: { Flee: 4.8 }, lands: { Flee: [0, 0.5, 1, 1.5].flatMap((stride) => [0.01, 0.05, 0.32, 0.36].map((t) => stride + t)) },
  legs: [['ThighL', 'ShinL', 'FootL', ['Toe1aL', 'Toe0aL', 'Toe2aL']], ['ThighR', 'ShinR', 'FootR', ['Toe1aR', 'Toe0aR', 'Toe2aR']]],
  neck: ['neck2', 'neck4', 'head'], look: { side: 1.1, up: 0.5, time: 0.4 }, face: [0, 0.11, 0.13],
  feet: { lift: 0.13, speed: 1.3 },
  height: 1.73, hips: 0.89, girth: 0.24, room: 0.38, stoop: 0.35, step: { volume: 0.9, rate: 1.1 },
  climb: {
    pose: ['Flee', 0.1], spine: ['pelvis', 'spine1', 'spine2', 'spine3', 'spine4', 'spine5', 'spine6'],
    hangs: ['HairB0_1', 'HairB1_1', 'HairB2_1', 'HairB3_1', 'HairSL_1', 'HairSR_1'],
    limbs: [
      { bones: ['UpperArmL', 'ForearmL', 'HandL'], flat: ['Flee', 0.1], up: 0.11, u: 0.3, phase: 0, ahead: 0.2, splay: 0.15, lift: 0.18 },
      { bones: ['UpperArmR', 'ForearmR', 'HandR'], flat: ['Flee', 0.06], up: 0.11, u: 0.3, phase: 0.45, ahead: 0.2, splay: 0.15, lift: 0.18 },
      { bones: ['ThighL', 'ShinL', 'FootL'], flat: ['Flee', 0.4], up: 0.155, u: 0.26, phase: 0.68, ahead: -0.2, splay: 0.35, lift: 0.14 },
      { bones: ['ThighR', 'ShinR', 'FootR'], flat: ['Flee', 0.4], up: 0.155, u: 0.26, phase: 0.23, ahead: -0.2, splay: 0.35, lift: 0.14 },
    ],
    elbows: { x: 1, y: 0.5, z: 0.35 }, knees: { x: 1, y: 0.5, z: -0.35 },
    stands: [1.2, 0.1], upright: true, crawls: [0.7, -0.335], from: 0.85, half: 0.34, off: 0.42, round: 0.38,
    stride: 0.95, swing: 0.36, sway: 0.1, pace: 0.9, grips: 0.5, lets: 0.5, sound: { volume: 0.8, rate: 0.75 },
  },
  // (out of the way it runs from the light: its feet under it, a push with them, its hands down)
  leap: { clip: 'Flee', gather: 0.32, spring: [0.38, 0.5], lands: 0.56, crouch: 0.32, pace: 4.8 },
};

const REACH = 1.0;       // metres: near enough to get hold of you
const LANDS = 0.22;      // seconds into its strike that the blow lands
const CLIMB = 3.4;       // seconds to come through a window
const GATHERS = 1.4;     // seconds it takes to straighten up and look round once it's in
const AFTER = 2.6;       // ...and to look up again from somebody it has caught
const ACROSS = 2.3;      // metres from the spot outside a window to the one inside it
const ASTRIDE = 0.34;    // this far over a sill, it's more in than out
const TOO_LATE = 0.6;    // ...and this far, a light in its eyes won't stop it any more
const LEAN = 0.5;        // metres it steps out from behind a trunk to look round it
const LOOKS = 1.8;       // seconds it looks for
const STARED = 7;        // seconds of being stared at, and it gives up

// Through a window, head first: how far along its hips are (metres from the spot outside it, the
// wall is at 1), how high they are, and how far over it's bent (radians), at each moment (0 to 1).
const THROUGH = new THREE.CubicInterpolant(
  [0, 0.16, 0.36, 0.58, 0.78, 0.9, 1],
  [0, 0.89, 0, 0.2, 0.88, 0.35, 0.6, 0.98, 1.25, 1.2, 1.04, 1.62, 1.95, 0.86, 1.3, 2.2, 0.72, 0.5, 2.3, 0.89, 0], 3);

/**
 * The big flashlight in its face. Dazzled: it reels back from where it stands, clawing at its mask. FallOut:
 * it was astride the sill, and comes down on its back outside. Both then whirl it round to its right and off,
 * and end `back` metres behind where it stood, in full flight, as Flee begins. In seconds from their start:
 * how long they are, between when the game may turn it further than that (while it whirls, and before it
 * comes to the railing), and what there is to hear.
 */
export const REELS = {
  Dazzled: { length: 2.4, spins: 1.88, round: 2.05, back: 1, cries: [[0.12, 'hollow_screech'], [1.85, 'hollow_yelp']] },
  FallOut: { length: 2.8, spins: 0.9, round: 2.25, back: 1, cries: [[0.12, 'hollow_screech'], [0.63, 'hollow_falls'], [2.2, 'hollow_yelp']] },
};
const SETTLES = 0.15;    // seconds it takes from however it was held into the way one of those begins
const LOUD = { hollow_screech: 1.15, hollow_yelp: 0.9, hollow_falls: 1 };
const RUNS = { turnTime: 0.25, maxTurn: 2.6, accelTime: 0.2, keeps: 0.85 }; // how it goes on all fours (gait.js): flat out, in wide curves
const BERTH = 0.45;      // metres it needs to get past a post like that
const VEER = 1.35;       // radians it can turn as it spins, besides the half circle that's in the clip
const CARRIED = new Set(['Dazzled', 'FallOut', 'Flee', 'Clamber', 'Leap']); // these hold its body and put its feet down themselves
const TALL = 2.35;       // metres above where it stands that it can still reach you
const RISES = 0.8;       // seconds it takes to get to its feet up on the roof
const UP_THERE = new Set(['hunt', 'flinch']); // what it's up to there; for anything else it comes down first

const AT_WINDOW = new Set(['approach', 'peek', 'attack', 'climb']);
const LOOKS_AT_YOU = new Set(['sighting', 'approach', 'peek', 'attack', 'hunt', 'flinch']);
const _v = new THREE.Vector3(), _w = new THREE.Vector3();

export class Hollow extends Climber {
  constructor(level, sfx) {
    super(level, sfx, HOLLOW);
    this.entrance = null; // the window it's at (or on its way to)
    this.gotIn = false;   // it has been inside: now it hunts, until it gets light or it has to break in again
    this.climbT = 1;      // how far through a window, 0 to 1
    this.climbing = 0;    // how much its body is held for that
    this.across = 0;      // metres of the way through that its feet have been moved on already
    this.watch = 0;       // seconds it goes on standing at this window, looking out
    this.grabbing = undefined; // whoever it's reaching for just now (their id)
    this.carried = 0;     // how much of how it's held is up to the clip
    this.reel = null;     // the big flashlight has got it: how it's going (see dazzle)
    this._since.Dazzled = this._since.FallOut = 9;
    this._spot = new THREE.Vector3();
  }

  // ---------- its body (everyone's game) ----------

  dress(model) {
    super.dress(model);
    this.spine = ['pelvis', 'neck1'].map((n) => model.scene.getObjectByName(n));
    const bones = [];
    this.spine[0].traverse((o) => { if (o.isBone) bones.push(o); });
    this.settle = new Settle(bones, SETTLES);
  }

  animate(dt, heads) {
    if (this.root.visible !== this._shown) this.settle?.stop(); // (it wasn't here to be seen until now)
    this.settle?.undo();
    super.animate(dt, heads);
    if (this.root.visible) this.settle?.add(dt);
  }

  play(name, again = false) {
    if (name !== this._wanted) {
      if (name === 'ClimbIn') this.climbT = 0;
      // Off the sill half way over: its feet are back where they came from (or down on the other side already).
      else if (this._wanted === 'ClimbIn' && this.climbT < 1) this.across = this.climbT < 0.5 ? 0 : ACROSS;
      if (name in REELS) { this.settle?.begin(); this.climbing = 0; this.carried = 1; }
    }
    super.play(name, again);
  }

  get afoot() { return this.climbing < 0.02 && !CARRIED.has(this.blend?.active); }

  get prone() { return CARRIED.has(this.blend?.active); }

  get going() { return this.state === 'flee' ? 'Flee' : 'Walk'; }

  gaze(heads) {
    if (!LOOKS_AT_YOU.has(this.state) && !(this.state === 'sneak' && Math.abs(this.gauge.speed) < 0.2)) return null;
    const h = nearest(heads, this.root.position);
    return h && flat(h.pos, this.root.position) < 22 ? h.pos : null;
  }

  _hold(dt, speed) {
    super._hold(dt, speed);
    const b = this.body, { clamp } = THREE.MathUtils;
    this.carried = CARRIED.has(this.blend?.active) ? 1 : Math.max(0, this.carried - dt / 0.3);
    if (this.carried > 0) {
      const own = 1 - smoothstep(this.carried);
      b.rotation.set(b.rotation.x * own, 0, b.rotation.z * own);
      b.position.multiplyScalar(own);
    }
    const through = this._wanted === 'ClimbIn';
    if (through) { this.climbT = Math.min(1, this.climbT + dt / CLIMB); this.across = ACROSS * smoothstep(this.climbT); }
    this.climbing = clamp(this.climbing + (through ? dt / 0.2 : -dt / 0.3), 0, 1);
    if (this.climbing <= 0) return;
    const [along, up, bend] = THROUGH.evaluate(this.climbT), k = smoothstep(this.climbing), hip = this.kind.hips;
    // Bent over at the hips, which go where THROUGH says; the rest of it follows them.
    b.rotation.x += (-bend - b.rotation.x) * k;
    b.position.y += (up - hip * Math.cos(bend) - b.position.y) * k;
    b.position.z += (this.across - along + hip * Math.sin(bend) - b.position.z) * k;
  }

  /** On all fours, or on its back, it's solid along its back and neck, not up from its feet. */
  _fitHitbox() {
    const [pelvis, neck] = this.spine || [];
    if (this.carried < 0.5 || !pelvis || !neck) { super._fitHitbox(); return; }
    pelvis.getWorldPosition(_v);
    neck.getWorldPosition(_w);
    this.hitbox[0].setEnds(_v, _w);
    this.hitbox[1].setEnds(_w, this.facePos(_v));
  }

  /** (None of its muttering while it's screeching, or running for its life.) */
  _sounds(dt, ctx) {
    if (this.scared) this.nearTimer = 6;
    super._sounds(dt, ctx);
  }

  get scared() { return this.state === 'dazzled' || this.state === 'flee'; }

  // ---------- orders ----------

  /**
   * Out of the woods to a window. kind: 'attack', or 'fakeout' (it looks in and leaves).
   * It's told what else it needs to know (ctx) every frame, and sets off on the first.
   */
  visit(entrance, kind, { attackSeconds = 12, strikeEvery = 2.5, speed = 1.6 } = {}) {
    Object.assign(this, { entrance, visitKind: kind, attackSeconds, strikeEvery, speed });
    this._setOut();
  }

  /** Out of the woods to a trunk near someone, to be seen for a moment, and away again. */
  sighting(at, seconds) {
    Object.assign(this, { entrance: null, visitKind: 'sighting', sightAt: { x: at.x, z: at.z }, sightSeconds: seconds, speed: 1.5 });
    this._setOut();
  }

  _setOut() {
    this.state = 'sneak';
    this.path = null;
    this.hits = 0;
    this.strikeIn = -1;
    this.gotIn = false;
    this.exit = this.awayTo = null;
  }

  /** Off back into the woods, on foot (and out of the cabin first, if it's in there). */
  leave(speed = 1.7) {
    if (!this.busy || this.scared) return; // (it's going as fast as it can)
    if (this.path === null && this.state === 'sneak') { this.hide(); return; } // it hadn't set out yet
    if (this.state === 'clamber' || this.state === 'leap') { this._comeOff(() => this.leave(speed)); return; }
    if (this.state === 'climb') { this.leaveAfter = speed; return; } // once it's down off the sill
    this.state = 'leave';
    this.speed = speed;
    this.gotIn = false;
    this.entrance = this.awayTo = this.exit = null;
    this.strikeIn = -1;
    this._afresh();
  }

  /** This game has just taken over the night: carry on from where it was last seen. */
  resume() {
    if (!this.root.visible) { this.hide(); return; }
    this.steer.reset();
    this.path = [];
    this.hits = 0;
    if (this.state === 'dazzled' && this._wanted in REELS) { this._reels(); return; }
    if (this.state === 'dazzled' || this.state === 'flee') { this._runs(); return; }
    if (this._midway(() => this._pursue()) || this.aloft) { this.gotIn = true; if (this.aloft) this._pursue(); return; }
    const p = this.root.position, wasIn = this.state === 'climb' || this.level.isInside(p);
    if (this.state === 'climb') p.copy(nearest(this.level.entrances.map((e) => ({ pos: e.inside })), p).pos);
    if (wasIn || this.state === 'hunt') { this.gotIn = true; this.timer = GATHERS; this._pursue(); return; }
    this.state = 'inside';
    this.leave();
  }

  hide() {
    super.hide();
    this.entrance = this.reel = null;
    Object.assign(this.steer, { keeps: 0, ...HOLLOW.steer });
  }

  /** Is it at this window, or about to be? */
  isAt(e) { return this.entrance === e && AT_WINDOW.has(this.state); }

  /**
   * The big flashlight, full in the face, from over there: it can't stand that. It reels, and runs for its
   * life. Returns whether it did.
   */
  dazzle(light = null) {
    const { root, state, sill } = this, climbing = state === 'climb';
    if (!root.visible || this.scared || this.aloft || state === 'clamber' || state === 'leap' || (climbing && (!sill.inward || sill.t > TOO_LATE))) return false;
    if (climbing) { // back to the spot outside, square to the window
      const { outside, normal } = sill.entrance;
      root.position.set(outside.x, sill.from.y, outside.z);
      root.rotation.y = Math.atan2(normal.x, normal.z);
    }
    this.state = 'dazzled';
    this.strikeIn = -1;
    this.steer.reset();
    this.play(climbing && sill.t > ASTRIDE ? 'FallOut' : 'Dazzled', true);
    const { x, z } = root.position;
    this._reels(light && !climbing ? Math.atan2(x - light.x, z - light.z) : null);
    return true;
  }

  /** Hit by the hammer. Outside, one blow drives it off. Inside, the first staggers it, the second drives it out. */
  hit() {
    if (this.scared) { this.say('hollow_hurt', { volume: 0.7 }); return false; } // it's as good as gone
    if (!this.root.visible || ['away', 'flinch', 'leave'].includes(this.state) && this._since.Flinch < 1.2) return false;
    this.hits += 1;
    if (this.state === 'clamber' || this.state === 'leap') { // off the wall, and it has had enough
      this.say('hollow_hurt');
      this._comeOff(() => this.leave(2.5));
      return true;
    }
    if (this.state === 'climb') { // knocked off the sill: back down on the side it's nearer to
      const { from, to, t } = this.sill;
      this.root.position.copy(t < 0.5 ? from : to);
    }
    this.state = 'flinch';
    this.timer = 0.95;
    this.strikeIn = -1;
    this.steer.reset();
    this.play('Flinch', true);
    this.say('hollow_hurt');
    return true;
  }

  // ---------- every frame (the host's game) ----------

  /**
   * @param ctx  heads, sight, world, ears (see creature.js), and: isInside(p), mayChase(this, head): may it
   *   go for them?, ways (nav.js: its own, with no way through any door), wayOut(p): the easiest window to
   *   break out by, strike(e), comingIn(e): the way is open and here it comes, overSill(e): across that sill,
   *   noteVisit(e), windowNear(p, this): one nobody else is at, caught(head), pace:
   *   how fast it comes for you indoors, onRoof(p), wayUp(this): the wall it could climb to get up there,
   *   boardedUp(): is there a board across every window?, infested: it won't go in there tonight, the spiders have
   *   it (spiders.js)
   */
  update(dt, ctx) {
    this.animate(dt, ctx.heads);
    this._sounds(dt, ctx);
    if (!this.busy) return;
    const seen = this.root.visible && this.seen(ctx);
    if (this.aloft && !UP_THERE.has(this.state)) { // wherever it's off to, it isn't up there
      this._goDown(dt, this.awayTo ?? this.root.position, 2, ctx);
      if (this.state !== 'leap') this._settle(dt);
      return;
    }
    switch (this.state) {
      case 'sneak': this._sneak(dt, ctx, seen); break;
      case 'sighting': this._sighting(dt, ctx, seen); break;
      case 'approach': this._approach(dt, ctx, seen); break;
      case 'peek': this._peek(dt, ctx); break;
      case 'attack': this._attack(dt, ctx); break;
      case 'climb': this._climb(dt, ctx); return; // it moves itself
      case 'clamber':
        if (!this._boardedOut(ctx) || !this._letsGo(() => this._goBack(ctx, this.root.position))) this._clambering(dt, () => { this._pursue(); this.timer = RISES; });
        return;
      case 'leap': this._falling(dt); return;
      case 'hunt': this._hunt(dt, ctx); break;
      case 'flinch': this._flinch(dt, ctx); break;
      case 'leave': this._leave(dt, ctx); break;
      case 'dazzled': this._reeling(ctx); return; // (the clip does)
      case 'flee': this._flee(dt, ctx); break;
    }
    if (this.busy && this.state !== 'climb') this._settle(dt);
  }

  // ---------- out in the woods ----------

  /** The trunks it goes by: from somewhere out of sight, each one nearer, to the last one before `goal`. */
  _plan(ctx) {
    const e = this.entrance, goal = e ? e.outside : this._sightTree(ctx);
    if (!goal) return false;
    const facing = e ? Math.atan2(e.normal.z, e.normal.x) : Math.atan2(goal.z, goal.x);
    const off = (t) => Math.abs(Math.atan2(Math.sin(Math.atan2(t.z, t.x) - facing), Math.cos(Math.atan2(t.z, t.x) - facing)));
    const far = Math.max(28, ctx.sight + 6);
    const from = (spread) => this.trees.filter((t) => {
      const d = Math.hypot(t.x, t.z);
      return d > far && d < far + 16 && off(t) < spread && this.apart(ctx, t.x, t.z) > far - 4 && !this.inView(ctx, t.x, t.z);
    });
    const starts = [1.1, 2, 4].map(from).find((l) => l.length);
    if (!starts) return false;
    let cur = pick(starts);
    const path = [cur];
    for (let i = 0; i < 9; i++) {
      const here = flat(cur, goal);
      if (!e && cur === goal) break;
      const next = this.trees.filter((t) => t !== cur && flat(t, goal) < here - 2.5 && flat(t, cur) < 11 && (t === goal || Math.hypot(t.x, t.z) > 8));
      if (!next.length) break;
      next.sort((a, b) => flat(a, goal) - flat(b, goal));
      cur = !e && next[0] === goal ? goal : pickTrunk(next.slice(0, 4));
      path.push(cur);
    }
    if (!e && cur !== goal) path.push(goal);
    if (e) this.lean = pick([-LEAN, LEAN]);
    this.path = path;
    this.leg = 0;
    this.hidden = false;
    this._comeFrom(this.behind(path[0], nearest(ctx.heads, path[0]).pos, 0, this._spot), goal);
    return true;
  }

  /** A trunk you could see from where you are, to look round. */
  _sightTree(ctx) {
    const at = this.sightAt, eye = nearest(ctx.heads, at).pos;
    const near = this.trees.filter((t) => { const d = flat(t, at); return d > 9 && d < Math.min(17, ctx.sight) && Math.hypot(t.x, t.z) > 8; });
    for (let i = 0; i < 14 && near.length; i++) {
      const t = pickTrunk(near);
      near.splice(near.indexOf(t), 1);
      for (const side of [1, -1]) {
        this.behind(t, eye, side * LEAN, _w).setY(1.6);
        if (!segmentBlocked(ctx.world, eye, _w, (c) => c.blocksSight)) { this.lean = side * LEAN; return t; }
      }
      if (i === 13) { this.lean = LEAN; return t; }
    }
    return null;
  }

  /** How fast it's going about it: at a run while it's too far off in the dark to be seen, then slower and slower. */
  _hurry(ctx) {
    const p = this.root.position, near = 10;
    const far = THREE.MathUtils.clamp((this.apart(ctx, p.x, p.z) - near) / (ctx.sight + 2 - near), 0, 1);
    return this.speed + Math.max(0, 3.2 - this.speed) * smoothstep(far);
  }

  _sneak(dt, ctx, seen) {
    if (!this.path) { if (!this._plan(ctx)) { this.hide(); return; } }
    if (this._startHunt(ctx)) return;
    const p = this.root.position, eye = nearest(ctx.heads, p).pos, tree = this.path[this.leg], last = this.leg === this.path.length - 1;
    // Behind cover it waits, and steps out to look before it goes on (not from behind a pine: you'd never see it).
    const was = this.hidden, looking = was && tree.bare && this.timer < LOOKS;
    if (!this._creep(dt, this.behind(tree, eye, looking ? this.lean : 0, this._spot), seen, ctx, this._hurry(ctx), STARED)) {
      if (this.frozenFor >= STARED) this.leave();
      return;
    }
    if (last && !this.entrance) { // this is the one it came to be seen at
      this.state = 'sighting';
      this.timer = this.sightSeconds;
      this.watchedFor = 0;
      return;
    }
    if (!was) this.timer = this.apart(ctx, p.x, p.z) > ctx.sight ? 0 : rand(0.9, 3) + (tree.bare ? 0.6 : 0);
    this.timer -= dt;
    if (this.timer > 0 || seen) {
      this.steer.face(looking || !this.entrance ? eye : this.entrance.center);
      this.play(looking ? 'Peek' : 'Idle');
      if (this.timer <= 0 && (this.frozenFor += dt) >= STARED) this.leave();
      return;
    }
    this.hidden = false;
    this.frozenFor = 0;
    if (last) this.state = 'approach'; else this.leg++;
  }

  /** Looking round a trunk at you. Once you've had a good look back, it draws in and goes. */
  _sighting(dt, ctx, seen) {
    const p = this.root.position, eye = nearest(ctx.heads, p).pos, tree = this.path[this.leg];
    this.timer -= dt;
    if (seen) this.watchedFor += dt;
    const going = this.timer <= 0 || this.watchedFor > 1.6 || flat(eye, p) < 6;
    this.behind(tree, eye, going ? 0 : this.lean, this._spot);
    const d = flat(p, this._spot), s = Math.min(d, (going ? 0.9 : 0.5) * dt) / (d || 1);
    p.x += (this._spot.x - p.x) * s; p.z += (this._spot.z - p.z) * s;
    this.steer.halt(dt);
    this.steer.face(eye);
    this.play('Peek');
    if (going && d < 0.06) this.leave(1.5);
  }

  // ---------- at a window ----------

  _approach(dt, ctx, seen) {
    if (this._startHunt(ctx)) return;
    const e = this.entrance;
    if (!this._creep(dt, e.outside, seen, ctx, this._hurry(ctx), 2.5)) return;
    this.hidden = false;
    this.steer.face(e.center);
    ctx.noteVisit(e);
    this.state = this.visitKind === 'attack' ? 'attack' : 'peek';
    this.timer = this.visitKind === 'attack' ? this.attackSeconds : rand(2.5, 4.5);
    this.strikeWait = 0.8;
    this.strikeIn = -1;
    this.play('Peek');
  }

  _peek(dt, ctx) {
    this.steer.halt(dt);
    this.timer -= dt;
    if (this.timer <= 0) this.leave();
  }

  _attack(dt, ctx) {
    if (this._startHunt(ctx)) return;
    const e = this.entrance;
    this.timer -= dt;
    this.steer.halt(dt);
    this.steer.face(e.center);
    this._blows(dt, this.strikeEvery, () => ctx.strike(e, this));
    if (e.model.breached) this._comeIn(ctx);
    else if (this.timer <= 0) this.leave();
  }

  /** Strikes every so often; `land` is what each blow does. */
  _blows(dt, every, land) {
    if (this.strikeIn >= 0) {
      this.strikeIn -= dt;
      if (this.strikeIn < 0) land();
      return;
    }
    this.strikeWait -= dt;
    if (this.strikeWait <= 0) {
      this.strikeWait = every * rand(0.7, 1.3);
      this.strikeIn = LANDS;
      this.play('Strike', true);
    } else if (this._since.Strike > 0.8) this.play('Peek');
  }

  /** The way is open. */
  _comeIn(ctx) {
    const e = this.entrance;
    e.model.breached = false;
    e.model.climb = 0;
    this.gotIn = true;
    this.hits = 0;
    this._afresh();
    ctx.comingIn(e);
    this._mount(e, true);
  }

  /** Up over a window sill, in or out. */
  _mount(e, inward) {
    const to = inward ? e.inside : e.outside;
    this.state = 'climb';
    this.sill = { entrance: e, from: this.root.position.clone(), to: to.clone(), inward, t: 0 };
    this.leaveAfter = 0;
    this.steer.reset();
    this.steer.face(to);
    this.play('ClimbIn');
  }

  _climb(dt, ctx) {
    const s = this.sill, p = this.root.position;
    s.t = Math.min(1, s.t + dt / CLIMB);
    if (s.t > (s.inward ? TOO_LATE : 0.3)) ctx.overSill(s.entrance); // (that's where it's over whatever is clamped there)
    const k = smoothstep(s.t);
    p.x = s.from.x + (s.to.x - s.from.x) * k;
    p.z = s.from.z + (s.to.z - s.from.z) * k;
    p.y += (this.level.groundAt(p.x, p.z) - p.y) * (1 - Math.exp(-dt * 6));
    this.steer.update(dt);
    if (s.t < 1) return;
    this.play('Idle');
    this.state = 'inside';
    if (this.leaveAfter) this.leave(this.leaveAfter);
    else if (s.inward) this._indoors();
    else if (this.gotIn) { this.timer = 0; this._pursue(); } // out after them
    else this.leave();
  }

  // ---------- after you ----------

  /** In it is, and it lets everybody know. */
  _indoors() {
    this.say('hollow_strike', { volume: 1.2 });
    this.entrance = null;
    this.timer = GATHERS;
    this._pursue();
  }

  /** Just inside (or done with somebody): a moment before it does anything. */
  _gathering(dt, ctx) {
    if (this.timer <= 0) return false;
    this.timer -= dt;
    this._stand(dt);
    this.steer.face(nearest(ctx.heads, this.root.position).pos);
    return true;
  }

  _pursue() {
    this.state = 'hunt'; // (this.timer: how long it still gathers itself first)
    this.strikeIn = -1;
    this.grabbing = undefined;
    this.exit = null;
    this._afresh();
  }

  /** Is there someone out here it can go for? (Then it forgets the window.) */
  _startHunt(ctx) {
    if (!this.root.visible) return false;
    const prey = this._prey(ctx);
    if (!prey || ctx.isInside(prey.pos) || flat(prey.pos, this.root.position) > 9) return false;
    this.entrance = null;
    this.timer = 0;
    this._pursue();
    return true;
  }

  /**
   * Who it's after, of those it may go for: the nearest of the people where it is (in the cabin, up on the roof, or
   * outside). With nobody there, it sticks to whoever it was after already: on its way round to the wall, or to a
   * window, somebody else may be nearer, and it would never get anywhere.
   */
  _prey(ctx) {
    const p = this.root.position, inside = ctx.isInside(p), { aloft } = this, all = ctx.heads.filter((h) => ctx.mayChase(this, h));
    const here = all.filter((h) => ctx.isInside(h.pos) === inside && ctx.onRoof(h.pos) === aloft);
    const prey = nearest(here, p) ?? all.find((h) => h.id === this.after) ?? nearest(all, p);
    this.after = prey?.id;
    return prey;
  }

  /** Neither above it nor below it, and nothing solid between its body and theirs? */
  _reaches(head, ctx) {
    const up = head.pos.y - this.root.position.y;
    if (up < -0.3 || up > TALL) return false;
    _w.copy(this.root.position); _w.y += this.kind.hips + 0.3;
    return !segmentBlocked(ctx.world, head.pos, _w, (c) => c.blocksSight);
  }

  _hunt(dt, ctx) {
    const p = this.root.position, inside = ctx.isInside(p);
    if (this._gathering(dt, ctx)) return;
    if (this.strikeIn >= 0 && this.grabbing !== undefined) { // reaching for them
      const prey = ctx.heads.find((h) => h.id === this.grabbing);
      this.steer.halt(dt);
      if (prey) this.steer.face(prey.pos);
      this.strikeIn -= dt;
      if (this.strikeIn >= 0) return;
      this.grabbing = undefined;
      if (prey && flat(prey.pos, p) < REACH + 0.35 && this._reaches(prey, ctx)) { this.timer = AFTER; ctx.caught(prey); }
      return;
    }
    if (!inside && this._boardedOut(ctx)) { this._goBack(ctx, p); return; }
    const prey = this._prey(ctx), above = !!prey && ctx.onRoof(prey.pos);
    if (!prey && !this.aloft) { if (this.gotIn && !ctx.infested) this._waits(dt, ctx, inside); else this.leave(); return; }
    this.entrance = null;
    if (prey && flat(prey.pos, p) < REACH && this._since.Strike > 1.1 && this._reaches(prey, ctx)) {
      this.grabbing = prey.id;
      this.strikeIn = LANDS;
      this.play('Strike', true);
      return;
    }
    if (inside && !ctx.isInside(prey.pos)) { this._getOut(dt, ctx, 1.6); return; }
    if (this._changeLevel(dt, prey?.pos ?? p, above, this.aloft ? ctx.pace : 2.4, ctx)) return;
    if (above) { this._prowl(dt, prey.pos, ctx.pace, { stop: false, reach: 0.4 }); return; }
    this._travel(dt, prey.pos, inside ? ctx.pace : 2.4, ctx, { stop: false, reach: 0.4 });
    if (this.noWay) this._goBack(ctx, prey.pos); // they're in there and it's out here
  }

  /** It has been in, and now there's a board across every window. (While the spiders have the cabin, nothing wants to go in.) */
  _boardedOut(ctx) { return this.gotIn && !ctx.infested && ctx.boardedUp(); }

  /** It has to break in again, by the window nearest to there (it won't touch a door, shut or open). Till then it goes for nobody. */
  _goBack(ctx, there) {
    const e = ctx.windowNear(there, this);
    if (e) this.visitAgain(e); else this.leave();
  }

  /** Nobody it may go for: it goes back in, and stands at the window nearest to them, looking out. */
  _waits(dt, ctx, inside) {
    const p = this.root.position, who = nearest(ctx.heads, p).pos;
    this.exit = null;
    if (!inside) { this._goBack(ctx, p); return; }
    if (!this.entrance || (this.watch -= dt) <= 0) { this.entrance = ctx.windowNear(who, this); this.watch = rand(5, 9); } // (nobody else comes by the one it's at)
    if (this.entrance && !this._keepTo(dt, this.entrance.inside, ctx.pace, ctx)) return;
    this._stand(dt);
    this.steer.face(who);
  }

  visitAgain(e) {
    Object.assign(this, { gotIn: false, entrance: e, visitKind: 'attack', attackSeconds: 30, strikeEvery: Math.min(this.strikeEvery || 2, 2), speed: 1.8 });
    this.state = 'approach';
    this._afresh();
  }

  // ---------- going ----------

  _flinch(dt, ctx) {
    const p = this.root.position, inside = ctx.isInside(p);
    this.timer -= dt;
    // Knocked back a step or two, never through a wall (or off the roof).
    const s = 1.5 * Math.max(0, this.timer - 0.5) * dt * 2, yaw = this.root.rotation.y;
    if (s > 0 && this._roomAt(_v.set(p.x + Math.sin(yaw) * 0.4, p.y, p.z + Math.cos(yaw) * 0.4), ctx)) { p.x += Math.sin(yaw) * s; p.z += Math.cos(yaw) * s; }
    if (this.timer > 0) return;
    this.timer = 0;
    this.play('Idle');
    if (!inside || this.hits >= 2) this.leave(2.5); else this._pursue();
  }

  _leave(dt, ctx) {
    const p = this.root.position;
    if (!this.awayTo) this.awayTo = this._treeAway(ctx);
    if (ctx.isInside(p)) { this._getOut(dt, ctx, Math.min(this.speed, 2)); return; }
    if (this._lostToSight(ctx)) { this.hide(); return; }
    if (this._travel(dt, this.awayTo, this.speed, ctx, { stop: false, reach: 1 })) this.awayTo = this._treeAway(ctx);
  }

  // ---------- the big flashlight ----------

  /** It has begun to reel (or this game has just taken over the night half way through that). */
  _reels(toward = null) {
    const yaw = this.root.rotation.y, t = this._since[this._wanted];
    this.reel = {
      yaw, veer: null, // the way it faces to begin with, and how much further round than the clip it goes to run
      toward: toward === null ? 0 : THREE.MathUtils.clamp(angleDiff(yaw, toward), -VEER, VEER), // the light came from there
      cry: REELS[this._wanted].cries.filter(([at]) => at < t).length,
    };
  }

  _reeling(ctx) {
    const { reel, root } = this, clip = REELS[this._wanted], t = this._since[this._wanted];
    if (reel.veer === null) reel.veer = t > clip.spins ? 0 : this._wayOff(ctx, reel.yaw + reel.toward + Math.PI);
    for (; clip.cries[reel.cry]?.[0] <= t; reel.cry++) this._cry(clip.cries[reel.cry][1]);
    const part = (from, to) => smoothstep(THREE.MathUtils.clamp((t - from) / (to - from), 0, 1));
    root.rotation.y = angleDiff(0, reel.yaw + reel.toward * part(0, 0.25) + reel.veer * part(clip.spins, clip.round));
    if (t < clip.length) return;
    // It's down on its hands with its back to where it stood, and off.
    const yaw = root.rotation.y;
    root.position.x += Math.sin(yaw) * clip.back;
    root.position.z += Math.cos(yaw) * clip.back;
    root.rotation.y = angleDiff(0, yaw + Math.PI);
    this._runs();
    this.steer.speed = HOLLOW.paced.Flee;
    this._carryOn('Flee', ctx.heads);
  }

  /**
   * Where it will run to, about the way the clip leaves it facing (away from the light), and how much
   * further it has to turn to set off for that.
   */
  _wayOff(ctx, yaw) {
    const p = this.root.position;
    this.awayTo = this._treeAway(ctx, _v.set(-Math.sin(yaw), 0, -Math.cos(yaw)));
    const first = ctx.ways.offPorch(p, BERTH) || ctx.ways.route(p, this.awayTo)?.[0] || this.awayTo;
    return THREE.MathUtils.clamp(angleDiff(yaw, Math.atan2(p.x - first.x, p.z - first.z)), -VEER, VEER);
  }

  _runs() {
    this.state = 'flee';
    this.entrance = this.exit = this.reel = null;
    this.gotIn = false;
    this.cries = [rand(0.4, 0.8), rand(1.3, 2.2)]; // it goes on yelping for a bit
    Object.assign(this.steer, RUNS);
    this.steer.reset();
    this._afresh();
  }

  /** Off like a frightened animal until it's out of sight, and never mind who's in the way. */
  _flee(dt, ctx) {
    const p = this.root.position, speed = HOLLOW.paced.Flee;
    if (this._lostToSight(ctx)) { this.hide(); return; }
    this.cries = this.cries.map((t) => t - dt).filter((t) => { if (t <= 0) this._cry('hollow_yelp'); return t > 0; });
    if (!this.awayTo) this.awayTo = this._treeAway(ctx);
    if (ctx.ways.close(p)) { // off the porch by the gap in its railing, and well clear of that, all in one go
      const gap = ctx.ways.offPorch(p, BERTH);
      this._step(dt, gap && flat(p, gap) > 0.9 ? gap : this.awayTo, speed, { stop: false });
    } else if (this._travel(dt, this.awayTo, speed, ctx, { stop: false, reach: 1 })) this.awayTo = this._treeAway(ctx);
  }

  _cry(name) {
    this.say(name, { low: name === 'hollow_falls', volume: LOUD[name], rate: rand(0.95, 1.05) });
  }

  /** From inside, on its way to somewhere outside: over a sill, through the boards if there are any. */
  _getOut(dt, ctx, speed) {
    if (!this.exit) {
      this.exit = ctx.wayOut(this.root.position);
      this.strikeWait = 0.6;
      this._afresh();
    }
    const e = this.exit;
    if (!this._keepTo(dt, e.inside, speed, ctx)) return;
    this.steer.halt(dt);
    this.steer.face(e.center);
    if (e.model.boardCount) { this._blows(dt, 1.3, () => { if (e.model.boardCount) ctx.strike(e, this); }); return; }
    this.exit = null;
    this._afresh();
    this._mount(e, false);
  }
}
