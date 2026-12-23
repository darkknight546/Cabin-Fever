// The crawler, from night 3: a pale thing on all fours with long limbs, long black hair and a
// smile. It doesn't hide like the Hollows. Outdoors it runs you down: it comes in out of the dark,
// stops when it's near enough for you to see it looking at you, and then it comes, fast.
//
// If everyone is inside it goes for a door, never a window. It claws off whatever is nailed across it,
// rears up against it and picks the lock: scrape, scrape, and now and then its ear to the wood. The bolt
// creeps back with every scrape: throw it home again and it has to start over. Once the bolt is back (or
// if it never was across) it eases the door open, slowly, just a little way, and looks in. Then it bursts
// in. Shove the door shut in time and it has to begin again. Once it has been in, it's after you, lights
// or no lights, until it gets light. One good hit with the hammer drives it off for a while. The big
// flashlight doesn't bother it.
//
// The director says when it comes out (hunt / raid); this file decides how it moves.
// The model (assets/models/crawler.json, from the art thread) faces -Z with its origin on the
// ground under its chest. Clips: Idle, Walk (the crawl, 1.2 m per cycle), Run (a gallop, 2.04 m),
// Stare (craning round something, no travel), Strike (claws, the hit lands at 0.45 s), Flinch. And at a
// door, from where its right hand is at the lock (AT_LOCK): RearUp, PickLock (a loop), Rattle (the lock
// has shut on it), EaseDoor (pushing it open), Shut (it was shoved shut in its face) and BurstIn (through
// it: its travel is baked in). They run into each other: RearUp, Rattle and Shut end the way PickLock
// begins, Rattle and EaseDoor begin there, and BurstIn begins where EaseDoor ends and ends in Idle. They
// turn its head themselves.
import * as THREE from 'three';
import { segmentBlocked } from '../collision.js';
import { smoothstep } from './gait.js';
import { Walker, flat, rand, pick, nearest, nearestOf } from './creature.js';

// gaits: metres a second its crawl and its gallop cover at normal speed (planted hands and feet slide
// back exactly that fast), so the game plays them to match the ground. band: it goes over to the
// gallop faster than the second speed and back to the crawl slower than the first, because half of
// each has neither's hands and feet on the ground. steer: quick to turn and get going (gait.js Steer).
export const CRAWLER = {
  name: 'crawler', snapScale: 0.15,
  gaits: { Walk: 1.2, Run: 3.4 }, band: [2.2, 2.6],
  steer: { turnTime: 0.2, maxTurn: 5.5, accelTime: 0.35, brakeTime: 0.22, decel: 6 },
  // Seconds each clip takes to blend in ('foot': standing and crawling). BurstIn has its travel baked
  // in, so it cuts out of that (a blend would slide it back).
  fades: { foot: 0.35, Stare: 0.45, Strike: 0.12, Flinch: 0.08, RearUp: 0.2, PickLock: 0.1, Rattle: 0.1, EaseDoor: 0.15, Shut: 0.12, BurstIn: [0.08, 0] },
  once: ['Strike', 'Flinch', 'RearUp', 'Rattle', 'EaseDoor', 'Shut', 'BurstIn'], pingPong: ['Stare'],
  legs: [], neck: ['neck1', 'head'], look: { side: 0.6, up: 0.4, time: 0.3 },
  lean: 0.15, recoil: 0, lunge: 0,
  height: 0.95, hips: 0.74, girth: 0.22, room: 0.42,
};

const CATCH = 0.6;         // its face this close to your head (across the ground): caught
const UNDER = 0.55;        // or you're right underneath it
const LANDS = 0.45;        // seconds into Strike that the claws hit
const INSIDE = 0.6;        // indoors it goes this much of its speed: there's room to swing at it
const LANDED_PAUSE = 1.4;  // seconds it crouches, looking for you, once it's in
const AFTER = 2.6;         // ...and with somebody it has caught
const GIVES_UP = 45;       // seconds it chases someone outdoors for, if it hasn't been in yet

// At a door. Lengths are the clips' (seconds), for as long as its model is on the way.
const AT_LOCK = { side: 0.2, back: 0.75 };        // where it stands: the lock is this far to its right and this far ahead
const THROUGH = { side: -0.17, on: 2.0 };         // where BurstIn puts it down, from there
const CLAWS = 0.15;        // metres further back it stands to claw at what's nailed across it
const LENGTHS = { RearUp: 2.0, PickLock: 4.0, Rattle: 1.2, EaseDoor: 4.0, Shut: 1.5, BurstIn: 1.1 };
const RAKES = [0.3, 0.62, 0.95, 1.27, 3.22, 3.5, 3.78]; // when, in PickLock, it rakes at the lock: the bolt gives a little each time
const LISTENS = [1.4, 3.1]; // ...and has both hands flat on the door and its ear to it: it can't go straight from that to something else
const HURRY = 5;           // so it gets back to the lock this many times as fast
const EASED = 28 / 95;     // how far it eases the door open (0 shut .. 1 wide)
const EASES = 3.6;         // ...in this long
const LOOKS_IN = 0.9;      // seconds it looks in at you, before it comes
const SHUT_BY = 0.2;       // when, in Shut, the door is shut
const SWING = [0.1, 0.3];  // and when, in BurstIn, it flies open the rest of the way
const STRAINS = 4;         // seconds a hand against the door holds it off
const FORCES = 12;         // then it pushes it open this many times as fast as it meant to
const TRIES = 2;           // times you can lock it out before it tries the other door, and as many again before it goes

// What goes with its clips at a door, and when: at the lock, at the handle, a hand on the wood.
const scrape = (c, d) => c.sfx.play('lock_pick', d.lock, { rate: rand(0.94, 1.08) });
const tug = (c, d) => { d.rattle = Math.max(d.rattle, 0.22); c.sfx.play('lock_tug', d.lock, { volume: 0.4, rate: rand(0.95, 1.1) }); };
const pat = (c, d) => c.sfx.play('crawler_step', d.lock, { volume: 0.9, rate: rand(0.75, 0.9) });
const CUES = {
  RearUp: [[0.55, pat], [0.76, pat], [1.5, pat]],
  PickLock: [...RAKES.map((t) => [t, scrape]), [0.48, tug], [1.1, tug], [1.9, pat], [3.4, tug]],
  Rattle: [[0.16, (c, d) => { d.rattle = 0.8; c.sfx.play('lock_rattle', d.lock, { volume: 1.2 }); }], [0.3, (c, d) => c.sfx.play('door_slap', d.lock)]],
  Shut: [[1.1, pat], [1.3, pat]],
  BurstIn: [[SWING[0], (c, d) => c.sfx.play('door_slam', d.lock, { volume: 1.3 })]],
};
// Where its face is, in the model's head bone (the bone sits where the skull meets the neck).
const FACE_IN_HEAD = new THREE.Vector3(0, 0.165, 0.113);
const AT_DOOR = new Set(['toDoor', 'barge', 'claw', 'square', 'rear', 'pick', 'rattle', 'ease', 'force', 'shut', 'burst']);
const UPRIGHT = new Set(['rear', 'pick', 'rattle', 'ease', 'force', 'shut']); // up against the door
const LOOKS_AT_YOU = new Set(['emerge', 'chase', 'hunt']);

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3();

/** How far open (0..1) a door it's easing open is after so many seconds, and the other way round. */
export const easedOpen = (t) => EASED * smoothstep(THREE.MathUtils.clamp(t / EASES, 0, 1));
export const easedFor = (open) => EASES * (0.5 - Math.sin(Math.asin(1 - 2 * THREE.MathUtils.clamp(open / EASED, 0, 1)) / 3));

export class Crawler extends Walker {
  constructor(level, sfx) {
    super(level, sfx, CRAWLER);
    this.doors = level.entrances.filter((e) => e.kind === 'door');
    this.targetId = null;
    this.entrance = null;    // the door it's at, or making for
    this.gotIn = false;      // it has been inside: now it hunts until it gets light
    this.burstT = -1;        // 0..1 through BurstIn, -1 when it isn't in it
    this.burstFrom = 0;      // how far open the door was when that began
    this.clipT = 0;          // seconds into the clip it's in (less than nothing: it hasn't quite begun)
    this.then = null;        // the clip that begins once it has its hands back at the lock
    this.strikeIn = -1;
    this.tries = 0;          // times it has been locked out again
  }

  dress(model) {
    super.dress(model);
    const bone = (n) => model.scene.getObjectByName(n);
    this.headBone = bone('head');
    this.spine = [bone('pelvis'), bone('spine2')];
  }

  /** How long one of its clips is. */
  _length(name) { return this.actions[name]?.getClip().duration ?? LENGTHS[name]; }

  // ---------- its body (everyone's game) ----------

  play(name, again = false) {
    if (name !== this._wanted || again) {
      this.burstT = name === 'BurstIn' ? 0 : -1;
      if (name === 'BurstIn') this.burstFrom = this._doorHere().model.openness;
      const lock = this._wanted === 'PickLock' && (name === 'Rattle' || name === 'EaseDoor') ? this.clipT % this._length('PickLock') : 0;
      this.clipT = lock > LISTENS[0] && lock < LISTENS[1] ? -(LISTENS[1] - lock) / HURRY : name === 'Shut' ? SHUT_BY : 0;
    }
    super.play(name, again);
  }

  /** Its next clip begins, once it has its hands back at the lock (see play). */
  _start(name) {
    const { PickLock, Shut } = this.actions;
    this.then = this.clipT < 0 && this.blend?.active === 'PickLock' ? name : null;
    if (PickLock) PickLock.timeScale = this.then ? HURRY : 1;
    if (this.then) return;
    super._start(name);
    if (name === 'Shut' && Shut) Shut.time = SHUT_BY; // (the door already is)
  }

  animate(dt, heads) {
    this.clipT += dt;
    if (this.then && this.clipT >= 0) this._start(this.then);
    // Its hand is on the door, so where it is in EaseDoor is wherever the door has got to.
    const ease = this._wanted === 'EaseDoor' && !this.then && this.actions.EaseDoor;
    if (ease) {
      const t = easedFor(this._doorHere().model.openness), end = this._length('EaseDoor');
      ease.timeScale = 0;
      ease.time = t < EASES - 0.05 ? Math.max(0, t + 0.04 * Math.sin(this.clipT * 5)) : Math.min(end, Math.max(t, ease.time + dt)); // open as far as it goes: it holds it there
    }
    super.animate(dt, heads);
    if (this.burstT >= 0) this._swing();
  }

  /** The door it's up against (guests are only told where it is). */
  _doorHere() { return this.entrance?.door ? this.entrance : nearestOf(this.doors, this.root.position); }

  /** The door flies open in front of it. */
  _swing() {
    const t = this.burstT * this._length('BurstIn'), k = THREE.MathUtils.clamp((t - SWING[0]) / (SWING[1] - SWING[0]), 0, 1);
    const e = this._doorHere(), open = this.burstFrom + (1 - this.burstFrom) * smoothstep(k);
    if (k > 0 && t < SWING[1] + 0.2 && open > e.model.openness) this.level.forceDoor(e, open);
  }

  gaze(heads) {
    if (!LOOKS_AT_YOU.has(this.state)) return null;
    const h = nearest(heads, this.root.position);
    return h && flat(h.pos, this.root.position) < 20 ? h.pos : null;
  }

  _hold(dt, speed) {
    super._hold(dt, speed);
    if (this.burstT >= 0) { // the travel is in the clip
      this.burstT = Math.min(1, this.burstT + dt / this._length('BurstIn'));
      this.body.rotation.set(0, 0, 0);
    }
  }

  /** Where its face is, in the world (it leads with it). */
  facePos(out = new THREE.Vector3()) {
    if (this.headBone) {
      this.headBone.updateWorldMatrix(true, false); // it may have moved since the last frame was drawn
      return this.headBone.localToWorld(out.copy(FACE_IN_HEAD));
    }
    this.root.updateWorldMatrix(true, false);
    return this.root.localToWorld(out.set(0, 0.95, -0.9));
  }

  _fitHitbox() {
    const face = this.facePos(_w), [pelvis, chest] = this.spine || [];
    if (pelvis) pelvis.getWorldPosition(_v); else this.root.localToWorld(_v.set(0, 0.74, 0.5));
    if (chest) chest.getWorldPosition(_u); else _u.lerpVectors(_v, face, 0.6);
    this.hitbox[0].setEnds(_v, _u);
    this.hitbox[1].setEnds(_u, face);
  }

  /** Its bony knocking as it moves, and now and then a laugh while it's near (the claws are the cabin's: level.claw). */
  _sounds(dt, ctx) {
    if (!this.root.visible) return;
    const d = ctx.ears.distanceTo(this.root.position);
    this.stepTimer = (this.stepTimer ?? 0) - dt;
    if (this.gauge.speed > 0.3 && d < 18 && this.stepTimer <= 0) {
      this.stepTimer = rand(0.09, 0.17);
      this.sfx.play('crawler_step', this.root.position, { volume: 0.7, rate: rand(0.9, 1.25) });
    }
    this.nearTimer = (this.nearTimer ?? 3) - dt;
    if (d < 12 && this.nearTimer <= 0) {
      this.nearTimer = rand(5, 9);
      this.sfx.play('crawler_near', this.facePos(_w), { volume: 0.8 });
    }
  }

  // ---------- orders ----------

  hide() {
    this._letGo();
    super.hide();
    this.entrance = null;
    this.targetId = null;
    this.burstT = -1;
    this.strikeIn = -1;
  }

  /** Out of the woods after someone who's outside. */
  hunt(head) {
    this.targetId = head.id;
    this.entrance = null;
    this.state = 'come';
  }

  /** Everyone's inside: out of the woods to this door. */
  raid(e) {
    this.entrance = e;
    this.state = 'toDoor';
  }

  /** Hit by the hammer. Returns true if that drove it off. */
  hit() {
    if (!this.root.visible || this.state === 'flinch' || this.state === 'retreat') return false;
    // Caught in the doorway: nearly through, it lands; otherwise it drops back where it stood.
    if (this.state === 'burst' && this.burstT >= 0.5) this._land();
    this._letGo();
    this.state = 'flinch';
    this.timer = 0.7;
    this.strikeIn = -1;
    this.play('Flinch', true);
    this.sfx.play('crawler_hurt', this.facePos(), { volume: 1.1 });
    return true;
  }

  /** Time's up (it's getting light): off into the woods, and out of the cabin first if it's inside. */
  leave() {
    if (!this.busy || this.state === 'retreat' || this.state === 'flinch') return;
    if (!this.root.visible) { this.hide(); return; }
    if (this.state === 'burst') { this.fleeing = true; return; } // once it's down
    this._flee();
  }

  /** This game has just taken over the night: carry on from where it was last seen. */
  resume() {
    if (!this.root.visible) { this.hide(); return; }
    this.steer.reset();
    this.fleeing = false;
    this.tries = 0;
    const p = this.root.position, atDoor = AT_DOOR.has(this.state);
    if (this.state === 'burst') { this.entrance = nearestOf(this.doors, p); this._land(); }
    if (this.level.isInside(p)) { this.gotIn = true; this._look(LANDED_PAUSE); }
    else if (atDoor) this._toDoor(nearestOf(this.doors, p));
    else this._flee();
  }

  /** Is it at this door, or on its way there? */
  isAt(e) { return this.entrance === e && AT_DOOR.has(this.state); }

  /** Somebody has thrown the bolt home again while it was at the lock (or before it had the door moving). */
  shutOut(e) {
    if (this.entrance !== e || !['pick', 'ease'].includes(this.state)) return;
    if (++this.tries % TRIES === 0) { // enough of this one
      const other = this.doors.find((d) => d !== e);
      if (this.tries < TRIES * 2 || this.gotIn) this.next = other; else this.giveUp = true;
    }
    this._clip('rattle', 'Rattle');
  }

  /** It takes its hands off the lock: the bolt drops back where it was. */
  _letGo() { if (this.entrance?.door) this.entrance.door.picked = 0; }

  // ---------- every frame (the host's game) ----------

  /**
   * @param ctx {heads, sight, world, ears (see creature.js), isInside(p), ways, doors, free(e): nobody
   *   else at that door, clawAt(e) -> true once nothing is nailed across it, pickingAt(e): it has begun on
   *   that lock, unlocked(e): and got it, moveDoor(e, open), gotIn(e), caught(head), speed: how fast it
   *   chases tonight, strikeEvery, picks: times it goes through PickLock to pick a lock tonight}
   */
  update(dt, ctx) {
    this.animate(dt, ctx.heads);
    this._sounds(dt, ctx);
    if (!this.busy) return;
    this._cues(dt);
    const heads = ctx.heads, p = this.root.position;
    const outside = heads.filter((h) => !ctx.isInside(h.pos)), inside = heads.filter((h) => ctx.isInside(h.pos));
    const target = heads.find((h) => h.id === this.targetId) || null;
    if (!this.root.visible && !this._setOut(ctx, this.entrance?.outside || target?.pos || heads[0].pos)) { this.hide(); return; }
    // At a door, it drops everything for somebody who's out here with it.
    if (AT_DOOR.has(this.state) && this.state !== 'burst') {
      const near = nearest(outside, p);
      if (near && flat(near.pos, p) < (UPRIGHT.has(this.state) ? 9 : 24)) { this._chase(near); return; }
    }

    switch (this.state) {
      case 'come': this._come(dt, ctx, target, outside, inside); break;
      case 'emerge': this._emerge(dt, ctx, target || nearest(outside, p) || nearest(heads, p)); break;
      case 'chase': this._chasing(dt, ctx, target, outside, inside); break;
      case 'toDoor': this._goToDoor(dt, ctx); break;
      case 'barge': this._barge(dt, ctx); break;
      case 'claw': this._claw(dt, ctx); break;
      case 'square': this._square(dt); break;
      case 'rear': case 'rattle': case 'shut': // up against the door: whatever it's doing, then back to the lock
        this.steer.halt(dt);
        if ((this.timer -= dt) <= 0) this._atLock(ctx);
        break;
      case 'pick': this._pick(dt, ctx); break;
      case 'ease': this._ease(dt, ctx); break;
      case 'force': // no hand can hold it now
        this.steer.halt(dt);
        if (!this._further(dt * FORCES, ctx)) this._burst(ctx);
        break;
      case 'burst':
        if (this.burstT < 1) break;
        this._land(ctx.heads);
        this.gotIn = true;
        if (this.fleeing) this._flee(); else this._look(LANDED_PAUSE);
        break;
      case 'landed':
        this.timer -= dt;
        this.steer.halt(dt);
        this.steer.face(nearest(inside.length ? inside : heads, p).pos);
        this.play(this.timer > this.looksFrom ? 'Idle' : 'Stare');
        if (this.timer <= 0) this._goIn();
        break;
      case 'hunt': this._hunting(dt, ctx, inside); break;
      case 'flinch': this._flinch(dt, ctx); break;
      case 'retreat':
        if (!this.awayTo) this.awayTo = this._treeAway(ctx);
        if (ctx.isInside(p)) { this._getOut(dt, ctx, this.awayTo, ctx.speed * INSIDE * 1.2); break; }
        if (this._lostToSight(ctx)) { this.hide(); break; }
        if (this._run(dt, this.awayTo, 3.4, ctx)) this.awayTo = this._treeAway(ctx);
        break;
    }
    // Bursting in, the clip carries it, square through the doorway.
    if (this.busy && this.state !== 'burst') this._settle(dt);
  }

  // ---------- after someone outdoors ----------

  /** Where it comes from: well out of sight, on the far side of wherever it's going from the cabin. */
  _setOut(ctx, goal) {
    const far = Math.max(28, ctx.sight + 6), out = Math.hypot(goal.x, goal.z) || 1;
    const at = this.trees.filter((t) => {
      const d = flat(t, goal);
      return d > far && d < far + 20 && this.apart(ctx, t.x, t.z) > far && Math.hypot(t.x, t.z) < this.woods.edgeAt(t.x, t.z) - 6;
    });
    if (!at.length) return false;
    const beyond = at.filter((t) => ((t.x - goal.x) * goal.x + (t.z - goal.z) * goal.z) / (flat(t, goal) * out) > 0.3);
    this._comeFrom(this.behind(pick(beyond.length ? beyond : at), goal), goal);
    this.fleeing = this.giveUp = this.gotIn = false;
    this.next = this.exit = null;
    this.tries = 0;
    if (this.entrance) this.sfx.play('crawler_rattle', this.root.position.clone().setY(0.6), { volume: 0.9 });
    return true;
  }

  /** On its way in from the dark. */
  _come(dt, ctx, target, outside, inside) {
    const p = this.root.position;
    if (!target || ctx.isInside(target.pos)) { this._lost(ctx, outside, inside); return; }
    if (flat(p, target.pos) >= 15) { this._run(dt, target.pos, ctx.speed * 0.8, ctx); return; }
    this.state = 'emerge';
    this.timer = 3.2; // gives up waiting to be noticed after this
    this.seenFor = 0;
    this.sfx.play('crawler_laugh', p.clone().setY(1), { volume: 1.1 });
  }

  /** It waits to be seen. Then it holds your eye a moment, and comes. */
  _emerge(dt, ctx, target) {
    this.timer -= dt;
    this.steer.halt(dt);
    this.steer.face(target.pos);
    this.play('Stare');
    if (this.seen(ctx)) this.seenFor += dt;
    if (this.seenFor <= 0.7 && this.timer > 0) return;
    this._chase(target);
    this.sfx.play('crawler_rattle', this.root.position.clone().setY(0.6), { volume: 1.2 });
  }

  _chasing(dt, ctx, target, outside, inside) {
    this.chaseTime += dt;
    if (!target || ctx.isInside(target.pos)) { this._lost(ctx, outside, inside); return; }
    if (this.chaseTime > GIVES_UP && !this.gotIn) { this._flee(); return; }
    this._run(dt, target.pos, ctx.speed, ctx);
    if (this._catches(target, ctx)) this._catch(target, ctx);
  }

  _chase(target) {
    if (!target) { this._flee(); return; }
    this._letGo();
    this.targetId = target.id;
    this.entrance = null;
    this.state = 'chase';
    this.chaseTime = 0;
    this.strikeIn = -1;
    this._afresh();
  }

  /** Whoever it was after has got inside, or gone: someone else out here, or in after them by the nearest door. */
  _lost(ctx, outside, inside) {
    const p = this.root.position, next = nearest(outside, p);
    if (next) { this.targetId = next.id; this.chaseTime = 0; return; }
    const at = nearest(inside, p)?.pos || p, free = ctx.doors.filter((e) => ctx.free(e));
    if (free.length) this._toDoor(nearestOf(free, at)); else this._flee();
  }

  /** Skittering: it surges and eases off, surges again (a smooth swell, the same pace on average). True once there. */
  _run(dt, goal, speed, ctx, opts = { stop: false, reach: 0.3 }) {
    this.surge = (this.surge ?? 0) + dt;
    return this._travel(dt, goal, speed * (0.9 + 0.12 * Math.sin(this.surge * 6)), ctx, opts);
  }

  _catches(target, ctx) {
    const face = this.facePos(_v);
    if (Math.abs(target.pos.y - face.y) > 1.5 || (flat(face, target.pos) > CATCH && flat(this.root.position, target.pos) > UNDER)) return false;
    return !segmentBlocked(ctx.world, target.pos, face, (c) => c.blocksSight);
  }

  /** Got them. It stays with them a moment, before it goes for anybody else. */
  _catch(target, ctx) {
    this._look(AFTER);
    ctx.caught(target);
  }

  // ---------- at a door ----------

  /** Where it stands at a door, its hand on the lock (`back`: metres further off). */
  _spot(e, back = 0, out = new THREE.Vector3()) {
    const n = e.normal, d = AT_LOCK.back + back;
    return out.set(e.door.lock.x + n.x * d - n.z * AT_LOCK.side, 0, e.door.lock.z + n.z * d + n.x * AT_LOCK.side);
  }

  _toDoor(e) {
    this._letGo();
    this.entrance = e;
    this.state = 'toDoor';
    this.strikeIn = -1;
    this._afresh();
  }

  _goToDoor(dt, ctx) {
    const e = this.entrance, m = e.model;
    if (m.openness > 0.8 && !m.boardCount) { this._goIn(); return; } // it's standing wide open
    if (!this._run(dt, this._spot(e, 0.6, _v), ctx.speed * 0.8, ctx, { stop: true, reach: 0.12 })) return;
    this.steer.face(this._spot(e, 0, _v));
    if (m.openness > EASED && !m.boardCount) { this.state = 'barge'; return; } // or half open
    this.sfx.play('crawler_laugh', e.outside.clone().setY(1.2), { volume: 0.9 });
    if (!m.boardCount) { this.state = 'square'; return; }
    this.state = 'claw';
    this.timer = 50;
    this.strikeWait = 0.3;
  }

  /** The door isn't shut: straight in, throwing it wide. */
  _barge(dt, ctx) {
    const e = this.entrance, m = e.model, p = this.root.position;
    if (m.openness < EASED && flat(p, e.center) > 0.6) { this._toDoor(e); return; } // shut in its face
    if (flat(p, e.center) < 1.5) ctx.moveDoor(e, m.openness + dt * 4);
    if (this._step(dt, e.center, ctx.speed * 0.8, { stop: false, reach: 0.3 })) this._goIn();
  }

  /** Tearing off what's nailed across it. */
  _claw(dt, ctx) {
    const e = this.entrance;
    this.timer -= dt;
    if (flat(this.root.position, this._spot(e, CLAWS, _v)) > 0.06 && this.strikeIn < 0) { this.steer.toward(dt, _v, 0.8, { reach: 0.05 }); this.play('Walk'); return; }
    this.steer.halt(dt);
    this.steer.face(this._spot(e, -1, _v));
    let clear = false;
    this._claws(dt, ctx.strikeEvery, () => { clear = ctx.clawAt(e); });
    if (clear) this.state = 'square';
    else if (this.timer <= 0) this._flee();
  }

  /** Clawing: a strike every so often, and `land` is what each one does. */
  _claws(dt, every, land) {
    if (this.strikeIn >= 0) {
      this.strikeIn -= dt;
      if (this.strikeIn < 0) land();
      return;
    }
    if (this._since.Strike > 0.9) this.play('Idle');
    this.strikeWait -= dt;
    if (this.strikeWait > 0) return;
    this.play('Strike', true);
    this.strikeIn = LANDS;
    this.strikeWait = every * rand(0.8, 1.2);
  }

  /** The last step up to the door, and square to it: then up it goes. */
  _square(dt) {
    const e = this.entrance, p = this.root.position, to = this._spot(e, 0, _v), far = flat(p, to);
    if (this._since.Strike < 0.8) { this.steer.halt(dt); return; }
    this.play('Walk');
    if (far > 0.05) { this.steer.toward(dt, to, 0.8, { reach: 0.04 }); return; }
    this.steer.reset();
    p.x = to.x; p.z = to.z;
    this.steer.face(_w.copy(to).sub(e.normal), true);
    this._clip('rear', 'RearUp');
    this.sfx.play('crawler_rattle', e.door.lock, { volume: 0.9 });
  }

  /** One of its clips, from the start, and this state until it's over. */
  _clip(state, name) {
    this.state = state;
    this.play(name, true);
    this.timer = this._length(name) - this.clipT;
  }

  /** The sounds its hands make at the door, and the door shaking under them. (The other players' games hear of them from the host's.) */
  _cues(dt) {
    const cues = CUES[this._wanted], door = this.entrance?.door;
    if (!cues || !door) return;
    const to = this.clipT, from = to - dt, loop = this._wanted === 'PickLock' ? this._length('PickLock') : Infinity;
    const base = loop < Infinity ? Math.floor(Math.max(0, to) / loop) * loop : 0;
    for (const [t, does] of cues) if (t > from - base && t <= to - base) does(this, door);
  }

  /** Up against the door: what now? */
  _atLock(ctx) {
    const e = this.entrance, m = e.model;
    const { next } = this;
    this.next = null;
    if (this.giveUp) { this._flee(); return; }
    if (next && ctx.free(next)) { this._toDoor(next); return; }
    if (m.boardCount) { this._toDoor(e); return; } // somebody has put one up
    if (!m.locked) { this._startEasing(); return; }
    this.state = 'pick';
    this.clicked = false;
    e.door.picked = 0.001;
    this.play('PickLock');
    ctx.pickingAt(e);
  }

  /** Working at the lock: the bolt gives a little with every rake. (Throw it home again and it has to start over: shutOut.) */
  _pick(dt, ctx) {
    const e = this.entrance, { door, model: m } = e, loop = this._length('PickLock'), round = Math.floor(this.clipT / loop);
    this.steer.halt(dt);
    if (this.clicked) { // that was the last one: its hands come back, and then the door
      if (m.locked) this.shutOut(e); else if (round >= ctx.picks || m.boardCount) this._atLock(ctx);
      return;
    }
    if (!m.locked || m.boardCount) { this._letGo(); this._atLock(ctx); return; }
    const raked = round * RAKES.length + RAKES.filter((t) => t <= this.clipT - round * loop).length, all = ctx.picks * RAKES.length;
    door.picked = Math.max(door.picked, Math.min(1, raked / all));
    if (raked < all) return;
    this.clicked = true;
    ctx.unlocked(e);
  }

  _startEasing() {
    this.state = 'ease';
    this.wait = 0.7;                 // seconds: a moment, after the click
    this.strain = this.stood = 0;    // ...it has pushed against a hand, and looked in at you
    this.reached = this.entrance.model.openness;
    this.play('EaseDoor');
  }

  /** Easing it open, slowly, a little way. Then in it comes. */
  _ease(dt, ctx) {
    const e = this.entrance, m = e.model;
    this.steer.halt(dt);
    if (m.boardCount) { this._toDoor(e); return; }
    if (m.locked) { this.shutOut(e); return; }
    if (m.openness > EASED + 0.05) { this._burst(ctx); return; } // somebody has opened it the rest of the way for it
    this.reached = Math.max(this.reached, m.openness);
    if (this.reached > 0.03 && m.openness < 0.012) { // shoved shut in its face
      this._clip('shut', 'Shut');
      this.sfx.play('door_push', e.center, { volume: 0.8 });
      return;
    }
    if (this.wait > 0) {
      if ((this.wait -= dt) <= 0) this.sfx.play('door_creak', e.center, { volume: 1.1, rate: 0.8 });
      return;
    }
    if (m.held) { // a hand against it: it leans on it, and leans harder
      this.strain += dt;
      if (this.strain > STRAINS) this.state = 'force';
      else if (this.strain % 1.3 < dt) { e.door.rattle = 0.7; this.sfx.play('door_push', e.center, { volume: 0.7 }); }
      return;
    }
    if (!this._further(dt, ctx) && (this.stood += dt) >= LOOKS_IN) this._burst(ctx);
  }

  /** The door a little further open. False once it's as far as it eases it. */
  _further(dt, ctx) {
    const e = this.entrance, { openness } = e.model, t = easedFor(openness) + dt;
    if (t >= EASES) return false;
    ctx.moveDoor(e, Math.max(easedOpen(t), openness + 1e-4));
    return true;
  }

  /** Is it throwing this door open, whoever has hold of it? */
  breaksIn(e) { return (this.state === 'force' || this.state === 'burst') && this._doorHere() === e; }

  _burst(ctx) {
    const e = this.entrance;
    this.state = 'burst';
    this.steer.reset();
    this.play('BurstIn', true);
    this.sfx.play('crawler_laugh', e.center, { volume: 1.2 });
    ctx.gotIn(e);
  }

  /** Through: it stands where BurstIn put it down. */
  _land(heads) {
    const e = this.entrance, p = this.root.position, n = e.normal;
    this._spot(e, 0, p);
    p.x += -n.x * THROUGH.on + n.z * THROUGH.side;
    p.z += -n.z * THROUGH.on - n.x * THROUGH.side;
    p.y = this.level.groundAt(p.x, p.z);
    this.entrance = null;
    this.steer.reset();
    this._carryOn('Idle', heads); // cuts (the travel is baked in)
  }

  // ---------- once it's in ----------

  /** It stays low a moment and looks about before it does anything. */
  _look(seconds) {
    this.state = 'landed';
    this.timer = seconds;
    this.looksFrom = seconds - 0.3;
    this.entrance = null;
  }

  _goIn() {
    this._letGo();
    this.state = 'hunt';
    this.entrance = this.exit = null;
    this._afresh();
  }

  /** After whoever is nearest: in here with it first, else out after them. */
  _hunting(dt, ctx, inside) {
    const p = this.root.position, within = ctx.isInside(p);
    if (within && !this.gotIn) { this.gotIn = true; ctx.gotIn(nearestOf(ctx.doors, p)); }
    const target = nearest(inside.length || !within ? inside : ctx.heads, p);
    if (!within) { // it hasn't got in yet, or it's out after someone
      const out = nearest(ctx.heads.filter((h) => !ctx.isInside(h.pos)), p);
      if (out) { this._chase(out); return; }
      if (this.noWay) { this._lost(ctx, [], inside); return; }
    }
    if (within && !ctx.isInside(target.pos)) { this._getOut(dt, ctx, target.pos, ctx.speed * INSIDE * 1.2); return; }
    this.targetId = target.id;
    this._run(dt, target.pos, ctx.speed * INSIDE, ctx);
    if (this._catches(target, ctx)) this._catch(target, ctx);
  }

  /** From inside, on its way somewhere out there: by a door that will open, else it tears the boards off one. */
  _getOut(dt, ctx, goal, speed) {
    if (!this.exit) {
      this._run(dt, goal, speed, ctx);
      if (!this.noWay) return;
      this.exit = nearestOf(ctx.doors, this.root.position);
      this.strikeWait = 0.3;
      this._afresh();
    }
    const e = this.exit;
    if (!this._run(dt, e.inside, speed, ctx, { stop: true, reach: 0.15 })) return;
    this.steer.face(e.center);
    if (e.model.boardCount) { this._claws(dt, ctx.strikeEvery, () => ctx.clawAt(e)); return; }
    this.exit = null;
    this._afresh();
  }

  // ---------- going ----------

  _flee() {
    this._letGo();
    this.state = 'retreat';
    this.strikeIn = -1;
    this.gotIn = false;
    this.entrance = this.awayTo = this.exit = null;
    this._afresh();
  }

  _flinch(dt, ctx) {
    const p = this.root.position, yaw = this.root.rotation.y, bx = Math.sin(yaw), bz = Math.cos(yaw);
    this.timer -= dt;
    // Knocked back a step (never through a wall).
    if (this.timer > 0.4 && ctx.isInside(_v.set(p.x + bx * 0.35, 0, p.z + bz * 0.35)) === ctx.isInside(p)) {
      p.x += bx * dt * 1.6; p.z += bz * dt * 1.6;
    }
    if (this.timer <= 0) this._flee();
  }
}
