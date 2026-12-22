// The Hollows: rotting, long-haired, a pale mask for a face. They come for the cabin.
//
// One walks in out of the dark, trunk to trunk, keeping each trunk between you and it, and only
// moves while you're not looking. Then it tries an entrance: it may just look in and go away again,
// or it may pull at the boards and push at the door until it's in.
//
// Getting in isn't the end. While the lights are on it can't touch you: it goes for the fuse box and
// beats on it until the power dies. In the dark it comes for you, indoors or out, and if it gets
// hold of you, you're dead. The hammer drives it off (inside it takes two blows), and so does
// getting the generator going again.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { segmentBlocked } from '../collision.js';
import { smoothstep } from './gait.js';
import { Walker, flat, rand, pick, nearest } from './creature.js';

/** Pale mask on a hunched, shaggy moss body, until the real model has loaded. */
function placeholder() {
  const g = new THREE.Group();
  const moss = PS1.material({ color: 0x2c3a22 }), moss2 = PS1.material({ color: 0x3b4a2a });
  const mask = PS1.material({ color: 0xd8d4c8 }), hole = new THREE.MeshBasicMaterial({ color: 0x050505 });
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  add(new THREE.ConeGeometry(0.55, 1.7, 7, 3), moss, 0, 0.85, 0);
  for (let i = 0; i < 14; i++) { // hanging strands
    const a = i / 14 * Math.PI * 2;
    add(new THREE.ConeGeometry(0.07, 0.9, 3), i % 2 ? moss : moss2, Math.cos(a) * 0.38, 0.75 + (i % 3) * 0.2, Math.sin(a) * 0.38)
      .rotation.set(Math.PI + Math.sin(a) * 0.3, 0, Math.cos(a) * 0.3);
  }
  add(new THREE.SphereGeometry(0.2, 8, 6), mask, 0, 1.62, -0.12).scale.set(0.85, 1.15, 0.75);
  for (const x of [-0.07, 0.07]) add(new THREE.SphereGeometry(0.035, 5, 4), hole, x, 1.68, -0.26);
  add(new THREE.BoxGeometry(0.06, 0.015, 0.02), hole, 0, 1.5, -0.26);
  return g;
}

export const HOLLOW = {
  name: 'hollow', models: ['assets/models/hollow.json', 'assets/models/hollow.glb'], placeholder, snapScale: 0.15,
  gaits: { Walk: 1.3, Run: 2.8 }, stride: (v) => 1.5 * (Math.max(v, 0.3) / 1.3) ** 0.35,
  steer: { turnTime: 0.3, maxTurn: 3.2, accelTime: 0.5, brakeTime: 0.3, decel: 2.5 },
  fades: { foot: 0.45, Peek: 0.6, Strike: 0.12, Flinch: 0.12, ClimbIn: 0.4 },
  legs: [['ThighL', 'ShinL', 'FootL', ['Toe1aL', 'Toe0aL', 'Toe2aL']], ['ThighR', 'ShinR', 'FootR', ['Toe1aR', 'Toe0aR', 'Toe2aR']]],
  neck: ['neck2', 'neck4', 'head'], look: { side: 1.1, up: 0.5, time: 0.4 },
  feet: { lift: 0.13, speed: 1.3 },
  height: 1.73, hips: 0.89, girth: 0.24, room: 0.38, step: { volume: 0.6, rate: 1.1 },
};

const REACH = 1.0;       // metres: near enough to get hold of you
const LANDS = 0.22;      // seconds into its strike that the blow lands
const CLIMB = 3.4;       // seconds to come through a window
const FUSE_BLOWS = 3;    // this many blows and the fuse box is dead
const GATHERS = 0.9;     // seconds it takes to straighten up and look round once it's in
const ROAM = 16;         // in the dark it goes after anyone this near the middle of the cabin

// Through a window, head first: how far along its hips are (metres from the spot outside it, the
// wall is at 1), how high they are, and how far over it's bent (radians), at each moment (0 to 1).
const THROUGH = new THREE.CubicInterpolant(
  [0, 0.16, 0.36, 0.58, 0.78, 0.9, 1],
  [0, 0.89, 0, 0.2, 0.88, 0.35, 0.6, 0.98, 1.25, 1.2, 1.04, 1.62, 1.95, 0.86, 1.3, 2.2, 0.72, 0.5, 2.3, 0.89, 0], 3);

const AT_ENTRANCE = new Set(['approach', 'peek', 'attack', 'enter', 'climb']);
const LOOKS_AT_YOU = new Set(['sighting', 'approach', 'peek', 'attack', 'enter', 'hunt', 'wait', 'flinch']);
const _v = new THREE.Vector3(), _w = new THREE.Vector3();

export class Hollow extends Walker {
  constructor(level, sfx) {
    super(level, sfx, HOLLOW);
    this.entrance = null; // the one it's at (or on its way to)
    this.climbT = 1;      // how far through a window, 0 to 1
    this.climbing = 0;    // how much its body is held for that
    this._spot = new THREE.Vector3();
  }

  // ---------- its body (everyone's game) ----------

  play(name, again = false) {
    if (name === 'ClimbIn' && this._wanted !== name) this.climbT = 0;
    super.play(name, again);
  }

  get afoot() { return this.climbing < 0.02; }

  gaze(heads) {
    if (!LOOKS_AT_YOU.has(this.state) && !(this.state === 'sneak' && Math.abs(this.gauge.speed) < 0.2)) return null;
    const h = nearest(heads, this.root.position);
    return h && flat(h.pos, this.root.position) < 22 ? h.pos : null;
  }

  _hold(dt, speed) {
    super._hold(dt, speed);
    const through = this._wanted === 'ClimbIn';
    if (through) this.climbT = Math.min(1, this.climbT + dt / CLIMB);
    this.climbing = THREE.MathUtils.clamp(this.climbing + (through ? dt / 0.2 : -dt / 0.3), 0, 1);
    if (this.climbing <= 0) return;
    const [along, up, bend] = THROUGH.evaluate(this.climbT), k = smoothstep(this.climbing), hip = this.kind.hips;
    const b = this.body;
    // Bent over at the hips, which go where THROUGH says; the rest of it follows them.
    b.rotation.x += (-bend - b.rotation.x) * k;
    b.position.y += (up - hip * Math.cos(bend) - b.position.y) * k;
    b.position.z += (2.3 * smoothstep(this.climbT) - along + hip * Math.sin(bend) - b.position.z) * k;
  }

  // ---------- orders ----------

  /**
   * Out of the woods to an entrance. kind: 'attack', or 'fakeout' (it looks in and leaves).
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
    this.cameBy = this.exit = this.awayTo = null;
    this.away = 0;
  }

  /** Off back into the woods, on foot (and out of the cabin first, if it's in there). */
  leave(speed = 1.7) {
    if (!this.busy) return;
    if (this.path === null && this.state === 'sneak') { this.hide(); return; } // it hadn't set out yet
    this._letGo();
    if (this.state === 'climb') { this.leaveAfter = speed; return; } // once it's down off the sill
    this.state = 'leave';
    this.speed = speed;
    this.entrance = this.awayTo = this.exit = null;
    this.strikeIn = -1;
    this.away = 0;
    this._afresh();
  }

  /** This game has just taken over the night: carry on from where it was last seen. */
  resume() {
    if (!this.root.visible) { this.hide(); return; }
    this.steer.reset();
    this.path = [];
    this.state = 'inside';
    this.leave();
  }

  hide() {
    this._letGo();
    super.hide();
    this.entrance = null;
  }

  _letGo() { if (this.entrance?.kind === 'door') this.entrance.model.pushing = false; }

  /** Is it at this entrance, or about to be? */
  isAt(e) { return this.entrance === e && AT_ENTRANCE.has(this.state); }

  /** Hit by the hammer. Outside, one blow drives it off. Inside, the first staggers it, the second drives it out. */
  hit() {
    if (!this.root.visible || ['away', 'flinch', 'leave'].includes(this.state) && this._since.Flinch < 1.2) return false;
    this.hits += 1;
    this._letGo();
    if (this.state === 'climb') { // knocked off the sill: back down on the side it's nearer to
      const { from, to, t } = this.sill;
      this.root.position.copy(t < 0.5 ? from : to);
    }
    this.state = 'flinch';
    this.timer = 0.95;
    this.strikeIn = -1;
    this.steer.reset();
    this.play('Flinch', true);
    this.sfx.play('hollow_hurt', this.facePos(_v), { volume: 1 });
    return true;
  }

  // ---------- every frame (the host's game) ----------

  /**
   * @param ctx  heads, sight, world, ears (see creature.js), and: powerOn, fuseSpot (where to stand
   *   at the fuse box), fusePos, isInside(p), ways (nav.js), openDoor(e, dt), wayOut(p): the easiest
   *   window or door to break out by, strike(e), smash(): a blow at the fuse box, gotIn(e), noteVisit(e),
   *   entranceNear(p): one nobody else is at, caught(head)
   */
  update(dt, ctx) {
    this.animate(dt, ctx.heads);
    this._sounds(dt, ctx);
    if (!this.busy) return;
    const seen = this.root.visible && this.seen(ctx);
    switch (this.state) {
      case 'sneak': this._sneak(dt, ctx, seen); break;
      case 'sighting': this._sighting(dt, ctx, seen); break;
      case 'approach': this._approach(dt, ctx, seen); break;
      case 'peek': this._peek(dt, ctx); break;
      case 'attack': this._attack(dt, ctx); break;
      case 'enter': this._enter(dt, ctx); break;
      case 'climb': this._climb(dt, ctx); return; // it moves itself
      case 'toPower': this._toPower(dt, ctx); break;
      case 'smash': this._smash(dt, ctx); break;
      case 'hunt': this._hunt(dt, ctx); break;
      case 'wait': this._wait(dt, ctx); break;
      case 'flinch': this._flinch(dt, ctx); break;
      case 'leave': this._leave(dt, ctx); break;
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
      const next = this.trees.filter((t) => t !== cur && flat(t, goal) < here - 2.5 && flat(t, cur) < 11 && (t === goal || Math.hypot(t.x, t.z) > 6));
      if (!next.length) break;
      next.sort((a, b) => flat(a, goal) - flat(b, goal));
      cur = !e && next[0] === goal ? goal : pick(next.slice(0, 4));
      path.push(cur);
    }
    if (!e && cur !== goal) path.push(goal);
    this.path = path;
    this.leg = 0;
    this.hidden = false;
    this._comeFrom(this.behind(path[0], nearest(ctx.heads, path[0]).pos, 0, this._spot), goal);
    return true;
  }

  /** A trunk you could see from where you are, to look round. */
  _sightTree(ctx) {
    const at = this.sightAt, eye = nearest(ctx.heads, at).pos;
    const near = this.trees.filter((t) => { const d = flat(t, at); return d > 9 && d < Math.min(17, ctx.sight) && Math.hypot(t.x, t.z) > 6; });
    for (let i = 0; i < 14 && near.length; i++) {
      const t = near.splice(Math.floor(Math.random() * near.length), 1)[0];
      for (const side of [1, -1]) {
        this.behind(t, eye, side * 0.5, _w).setY(1.6);
        if (!segmentBlocked(ctx.world, eye, _w, (c) => c.blocksSight)) { this.lean = side * 0.5; return t; }
      }
      if (i === 13) { this.lean = 0.5; return t; }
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
    const p = this.root.position, eye = nearest(ctx.heads, p).pos, last = this.leg === this.path.length - 1;
    const was = this.hidden;
    if (!this._creep(dt, this.behind(this.path[this.leg], eye, 0, this._spot), seen, ctx, this._hurry(ctx), 7)) {
      if (this.frozenFor >= 7) this.leave(); // stared at for long enough, it gives up
      return;
    }
    if (!was) this.timer = this.apart(ctx, p.x, p.z) > ctx.sight ? 0 : rand(0.9, 3);
    // Behind cover: it waits, and leans out to look before it goes on.
    this.timer -= dt;
    this.steer.face(this.entrance?.center || eye);
    if (this.timer < 1) this.play('Peek');
    if (this.timer > 0 || seen) return;
    this.hidden = false;
    this.frozenFor = 0;
    if (!last) { this.leg++; return; }
    if (this.entrance) { this.state = 'approach'; return; }
    this.state = 'sighting';
    this.timer = this.sightSeconds;
    this.watchedFor = 0;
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

  // ---------- at an entrance ----------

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
    const e = this.entrance, m = e.model;
    this.timer -= dt;
    this.steer.halt(dt);
    this.steer.face(e.center);
    if (e.kind === 'door') m.pushing = true;
    this._blows(dt, this.strikeEvery, () => ctx.strike(e));
    if (m.breached) this._comeIn(ctx);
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
    this._letGo();
    e.model.breached = false;
    e.model.climb = 0;
    this.cameBy = e;
    this.hits = 0;
    this._afresh();
    ctx.gotIn(e);
    if (e.kind === 'window') { this._mount(e, true); return; }
    this.state = 'enter';
    this.steps = [e.center, e.inside];
  }

  _enter(dt, ctx) {
    if (this._step(dt, this.steps[0], 1.1, { stop: false })) this.steps.shift();
    if (!this.steps.length) this._indoors(ctx);
  }

  /** Up over a window sill, in or out. */
  _mount(e, inward) {
    const to = inward ? e.inside : e.outside;
    this.state = 'climb';
    this.sill = { from: this.root.position.clone(), to: to.clone(), inward, t: 0 };
    this.leaveAfter = 0;
    this.steer.reset();
    this.steer.face(to);
    this.play('ClimbIn');
  }

  _climb(dt, ctx) {
    const s = this.sill, p = this.root.position;
    s.t = Math.min(1, s.t + dt / CLIMB);
    const k = smoothstep(s.t);
    p.x = s.from.x + (s.to.x - s.from.x) * k;
    p.z = s.from.z + (s.to.z - s.from.z) * k;
    p.y += (this.level.groundAt(p.x, p.z) - p.y) * (1 - Math.exp(-dt * 6));
    this.steer.update(dt);
    if (s.t < 1) return;
    this.play('Idle');
    this.state = 'inside';
    if (this.leaveAfter) this.leave(this.leaveAfter);
    else if (s.inward) this._indoors(ctx);
    else if (this.out) { this.out = false; this.timer = 0; this._pursue(); } else this.leave();
  }

  // ---------- indoors ----------

  _indoors(ctx) {
    this.entrance = null;
    this.timer = GATHERS;
    if (ctx.powerOn) { this.state = 'toPower'; this._afresh(); } else this._pursue();
  }

  /** Just inside: a moment before it does anything. */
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
    this.exit = null;
    this._afresh();
  }

  _toPower(dt, ctx) {
    if (!ctx.powerOn) { this._pursue(); return; }
    if (this._gathering(dt, ctx)) return;
    if (!this._travel(dt, ctx.fuseSpot, 1.25, ctx, { reach: 0.2 })) return;
    this.state = 'smash';
    this.strikeWait = 0.5;
    this.blows = 0;
  }

  _smash(dt, ctx) {
    this.steer.halt(dt);
    this.steer.face(ctx.fusePos);
    this._blows(dt, 1.5, () => ctx.smash(++this.blows >= FUSE_BLOWS));
    if (!ctx.powerOn && this._since.Strike > 0.7) { this.timer = 0.4; this._pursue(); }
  }

  /** In the dark: is there someone out here it can go for? (Then it forgets the entrance.) */
  _startHunt(ctx) {
    if (ctx.powerOn || !this.root.visible) return false;
    const prey = this._prey(ctx);
    if (!prey || ctx.isInside(prey.pos) || flat(prey.pos, this.root.position) > 9) return false;
    this._letGo();
    this.entrance = null;
    this.timer = 0;
    this._pursue();
    return true;
  }

  /** Who it's after: the nearest person in the cabin with it, or out here near the cabin. */
  _prey(ctx) {
    const p = this.root.position, inside = ctx.isInside(p);
    const same = ctx.heads.filter((h) => ctx.isInside(h.pos) === inside && (inside || Math.hypot(h.pos.x, h.pos.z) < ROAM || flat(h.pos, p) < 8));
    return nearest(same.length ? same : ctx.heads.filter((h) => ctx.isInside(h.pos) || Math.hypot(h.pos.x, h.pos.z) < ROAM), p);
  }

  /** Nothing solid between its body and theirs? */
  _reaches(head, ctx) {
    _w.copy(this.root.position); _w.y += this.kind.hips + 0.3;
    return !segmentBlocked(ctx.world, head.pos, _w, (c) => c.blocksSight);
  }

  _hunt(dt, ctx) {
    if (ctx.powerOn) { this.leave(); return; } // the lights are back
    if (this._gathering(dt, ctx)) return;
    const p = this.root.position, inside = ctx.isInside(p);
    if (this.strikeIn >= 0) { // reaching for them
      const prey = ctx.heads.find((h) => h.id === this.grabbing);
      this.steer.halt(dt);
      if (prey) this.steer.face(prey.pos);
      this.strikeIn -= dt;
      if (this.strikeIn < 0 && prey && flat(prey.pos, p) < REACH + 0.35 && this._reaches(prey, ctx)) ctx.caught(prey);
      return;
    }
    const prey = this._prey(ctx);
    if (!prey) {
      if (inside) { this.state = 'wait'; this.timer = 45; } else this.leave();
      return;
    }
    if (flat(prey.pos, p) < REACH && this._since.Strike > 1.1 && this._reaches(prey, ctx)) {
      this.grabbing = prey.id;
      this.strikeIn = LANDS;
      this.play('Strike', true);
      return;
    }
    if (inside && !ctx.isInside(prey.pos)) { this._getOut(dt, ctx, prey.pos, 1.6); return; }
    this._travel(dt, _v.copy(prey.pos).setY(0), inside ? ctx.pace : 2.4, ctx, { stop: false, reach: 0.4 });
    if (this.noWay) { // they're shut in and it's shut out: back to breaking in
      const e = ctx.entranceNear(prey.pos);
      if (e) this.visitAgain(e); else this.leave();
    }
  }

  visitAgain(e) {
    Object.assign(this, { entrance: e, visitKind: 'attack', attackSeconds: 18, strikeEvery: Math.min(this.strikeEvery || 2, 2), speed: 1.8 });
    this.state = 'approach';
    this._afresh();
  }

  /** Nobody in here with it, in the dark: it stands and waits for them to come back. */
  _wait(dt, ctx) {
    this.timer -= dt;
    if (ctx.powerOn || this.timer <= 0) { this.leave(); return; }
    if (this._prey(ctx)) { this.timer = 0; this._pursue(); return; }
    const e = ctx.entranceNear(this.root.position, 'door');
    if (this._travel(dt, _v.set(0.2, 0, -0.2), 0.9, ctx, { reach: 0.4 }) && e) this.steer.face(e.center);
  }

  // ---------- going ----------

  _flinch(dt, ctx) {
    const p = this.root.position, inside = ctx.isInside(p);
    this.timer -= dt;
    // Knocked back a step or two, never through a wall.
    const s = 1.5 * Math.max(0, this.timer - 0.5) * dt * 2, yaw = this.root.rotation.y;
    _v.set(p.x + Math.sin(yaw) * 0.4, 0, p.z + Math.cos(yaw) * 0.4);
    if (s > 0 && ctx.isInside(_v) === inside) { p.x += Math.sin(yaw) * s; p.z += Math.cos(yaw) * s; }
    if (this.timer > 0) return;
    this.timer = 0;
    this.play('Idle');
    if (!inside || this.hits >= 2) this.leave(2.5);
    else if (ctx.powerOn) { this.state = 'toPower'; this._afresh(); } else this._pursue();
  }

  _leave(dt, ctx) {
    const p = this.root.position;
    this.away += dt;
    if (!this.awayTo) this.awayTo = this._treeAway(ctx);
    if (ctx.isInside(p)) { this._getOut(dt, ctx, this.awayTo, Math.min(this.speed, 2)); return; }
    if (this._lostToSight(ctx)) { this.hide(); return; }
    if (this._travel(dt, this.awayTo, this.speed, ctx, { stop: false, reach: 1 })) this.awayTo = this._treeAway(ctx);
  }

  /** From inside, on its way to somewhere outside: by a door that will open, else it breaks out. */
  _getOut(dt, ctx, goal, speed) {
    if (!this.exit) {
      this._travel(dt, goal, speed, ctx, { stop: false });
      if (!this.noWay) return;
      this.exit = ctx.wayOut(this.root.position);
      this.strikeWait = 0.6;
      this._afresh();
    }
    const e = this.exit;
    if (!this._travel(dt, e.inside, speed, ctx, { reach: 0.15 })) return;
    this.steer.face(e.center);
    if (e.model.boardCount) { this._blows(dt, 1.3, () => { if (e.model.boardCount) ctx.strike(e); }); return; }
    this.exit = null;
    this._afresh();
    if (e.kind !== 'window') return; // the door will open now
    this.out = this.state === 'hunt';
    this._mount(e, false);
  }
}
