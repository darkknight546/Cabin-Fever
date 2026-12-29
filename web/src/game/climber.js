// What the Hollows and the crawler can do that the Stilt can't. When somebody they're after has gone up on the
// roof of the cabin, they crawl up the outside of the wall and over the edge (climb.js), go for them up there, and
// leap down again after anybody who has got off it.
//
// The host's game decides that, and moves them. How it looks goes by nothing but where the monster is and which
// clip it's in, so it looks the same in everybody's: up there the roof is what its hands and feet are on, and in
// the air it stretches out until the ground comes up. Whatever goes on all fours lies along the stairs to the
// cellar in the same way, with its hands and feet on the steps.
import * as THREE from 'three';
import { Walker, flat } from './creature.js';
import { Climb, reach, face } from './climb.js';
import { smoothstep, angleDiff } from './gait.js';

const { clamp, lerp } = THREE.MathUtils;
const UP_THERE = 1.5;    // metres: nothing else that they ever stand on is as high as that
const SHORT = 0.62;      // up there it takes this much of its stride
const SPAN = 0.4;        // metres either side of it that its body lies across (over the ridge that's level)
const REACHES = 0.55;    // ...and on the stairs
const PALM = 0.07;       // metres from its wrist to the middle of its hand (or from its ankle to that of its foot)
const INSET = 0.3;       // metres from the edge that it goes by itself, and that it's stopped at
const BRINK = 0.15;
const STEPS = 2.4;       // metres a second that it goes up or down where one roof goes over into the other
const MOUNTS = 0.5;      // seconds it takes from where it stood onto its way up the wall
const LEAPS_FROM = 0.4;  // metres in from the edge
const SPRING = { up: 1.5, out: 2.4 }; // metres a second
const KNOCKED = { up: 1.2, out: 1.4 }; // ...and off the wall
const CLEAR = 0.3;       // metres that it falls past the edge of the roof
const GRAVITY = 9.8;
const DIVES = 0.5;       // radians that it's head down in the air
const DOWN = 0.35;       // seconds on its hands and feet once it's landed

const Y = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _pole = new THREE.Vector3(), _s = new THREE.Vector3();
const _q = new THREE.Quaternion(), _p = new THREE.Quaternion(), _tilt = new THREE.Quaternion();

export class Climber extends Walker {
  constructor(level, sfx, kind) {
    super(level, sfx, kind);
    this.climb = level.climbs?.length ? new Climb(this, kind.climb) : null;
    if (this.climb) this.climb.onGrip = (l, at) => this._gripped(l, at);
    this.wall = null;   // the way up that it's on, or making for
    this.rise = null;   // how it's going up that
    this.edge = null;   // where it's going to leap from
    this.fall = null;   // how it's going down
    this.bound = null;  // what that looks like
    this.slope = 0;     // how steep it lies under it: metres up for every one toward +z
    this.lying = 0;     // how much of that its body goes along with
    this.dive = 0;      // radians it's head down
    this._foot = new THREE.Vector3();
  }

  // ---------- its body (everyone's game) ----------

  /** Is it up on the roof? */
  get aloft() { return this.root.position.y > UP_THERE && this._wanted !== 'Clamber' && this._wanted !== 'Leap'; }

  /** On all fours, does it lie along whatever it's on? */
  get prone() { return true; }

  /** How steep that is here: metres up for every one toward +z (the roof and the stairs both go that way). null: it's level. */
  _steep(p) {
    const { roof, steps } = this.level;
    if (p.y < UP_THERE) return steps?.steep(p, REACHES) || null;
    return roof ? (roof.top(p.z + SPAN).y - roof.top(p.z - SPAN).y) / (2 * SPAN) : null;
  }

  /** (The Hollows' feet look after themselves: feet.js.) */
  _along() { return this.feet ? 1 : Math.hypot(1, this.slope * this.lying * Math.cos(this.root.rotation.y)); }

  _ownMoves(model, clips) {
    const held = this.climb?.rig(model, clips), gallop = clips.find((c) => c.name === this.kind.leap.clip), own = held ? [held] : [];
    if (gallop) { const leap = gallop.clone(); leap.name = 'Leap'; own.push(leap); }
    return { clips: own, bones: this.climb?.bones ?? [] };
  }

  play(name, again = false) {
    if (name !== this._wanted || again) {
      if (name === 'Clamber') this.climb?.begin(this.level.climbs);
      else {
        if (this._wanted === 'Clamber') this._getsUp();
        this.climb?.end();
      }
      if (name === 'Leap') this.bound = { t: 0, sprung: 0, landed: -1, gone: 0, off: this.root.position.y > UP_THERE && this._wanted !== 'Clamber' };
    }
    super.play(name, again);
  }

  /** Over the edge: its feet stay where they had hold of it last, and it steps on from there. */
  _getsUp() {
    const { climb, feet } = this;
    if (climb?.limbs && climb.k > 0.9 && feet) feet.plant(climb.limbs.filter((l) => !l.arm).map((l) => l.end.getWorldPosition(new THREE.Vector3())), (x, z) => this._floorAt(x, z));
  }

  animate(dt, heads) {
    if (this.root.visible !== this._shown && this.climb) this.climb.k = 0; // (it wasn't here to be seen until now)
    if (this._wanted === 'Leap') this._bounds(dt);
    this.strides = this.aloft ? SHORT : 1;
    super.animate(dt, heads);
  }

  /** Gathered at the edge, off it, stretched out all the way down, and its hands take the ground as that comes up. */
  _bounds(dt) {
    const b = this.bound, { position: p } = this.root, { gather, spring, lands, crouch, pace } = this.kind.leap, action = this.actions.Leap;
    b.t += dt;
    const high = p.y - this.level.groundAt(p.x, p.z), crouched = b.off && b.t < crouch;
    let at = lerp(gather, spring[0], smoothstep(clamp(b.t / crouch, 0, 1)));
    if (!crouched) {
      b.sprung += dt;
      if (b.landed < 0 && high < 0.03) { b.landed = 0; b.gone = 0; }
      if (b.landed < 0) at = Math.max(lerp(spring[0], spring[1], smoothstep(clamp(b.sprung / 0.35, 0, 1))), lerp(lands, spring[1], smoothstep(clamp(high / 0.9, 0, 1))));
      else { b.landed += dt; b.gone += Math.abs(this.gauge.gone); at = lands + Math.min(b.gone / pace, 0.18); }
    }
    if (action) { action.timeScale = 0; action.time = at; }
  }

  /** Is it in the air? */
  get flying() { return this._wanted === 'Leap' && this.bound.landed < 0 && !(this.bound.off && this.bound.t < this.kind.leap.crouch); }

  _carry(dt) {
    const { position: p, quaternion: turned } = this.root, { body } = this, steep = this.flying || this._wanted === 'Clamber' ? null : this._steep(p);
    const ease = (now, to, rate) => { const next = now + (to - now) * (1 - Math.exp(-dt * rate)); return Math.abs(next) < 1e-4 && !to ? 0 : next; };
    if (steep !== null) this.slope = this.lying > 0.01 ? ease(this.slope, steep, 16) : steep;
    this.lying = ease(this.lying, steep !== null && this.prone ? 1 : 0, 12);
    this.dive = ease(this.dive, this.flying ? DIVES * smoothstep(clamp((p.y - this.level.groundAt(p.x, p.z)) / 1.1, 0, 1)) : 0, this.flying ? 9 : 16);
    if (this.dive) { _q.setFromAxisAngle(X, -this.dive); body.quaternion.premultiply(_q); }
    if (this.lying) {
      _v.set(0, 1, -this.slope).normalize().applyQuaternion(_p.copy(turned).invert());
      _q.identity().slerp(_p.setFromUnitVectors(Y, _v), this.lying);
      body.quaternion.premultiply(_q);
      body.position.applyQuaternion(_q);
    }
    this.climb?.hold(dt);
  }

  _grip(dt) {
    if (this.lying > 0.05) this._footing(dt); else for (const l of this.climb?.limbs ?? []) l.off = 0;
    this.climb?.grip();
  }

  /** Its body lies straight across the ridge, where one roof goes over into the other, and along the stairs: its hands and feet go down (or up) to what's really there. */
  _footing(dt) {
    const { position: p, rotation: { y: yaw } } = this.root, { roof, steps } = this.level, up = p.y > UP_THERE;
    if (!up) _tilt.identity().slerp(_p.setFromUnitVectors(Y, _v.set(0, 1, -this.slope).normalize()), this.lying).invert();
    this.body.updateWorldMatrix(true, true);
    for (const l of this.climb?.limbs ?? []) {
      l.end.matrixWorld.decompose(_v, _q, _s);
      let off = ((up ? roof.on(_v.z) : steps.on(_v.z - PALM * Math.cos(yaw))) - p.y - this.slope * (_v.z - p.z)) * this.lying;
      if (!up) { // flat on it, and from one step to the next in a moment (sooner up than down, or it would go through it)
        off = l.off += (off - l.off) * (1 - Math.exp(-dt * (off > l.off ? 50 : 25)));
        _q.premultiply(_tilt);
      } else if (Math.abs(off) < 0.004) continue;
      _pole.setFromMatrixPosition(l.lower.matrixWorld).sub(_w.setFromMatrixPosition(l.upper.matrixWorld).add(_v).multiplyScalar(0.5)).normalize();
      _w.copy(_v).y += off;
      reach(l, _w, _pole);
      face(l.end, _q);
    }
  }

  // Up there the ground is the roof, right up to its edge.
  _floorAt(x, z) { return this.aloft ? this.level.roof.on(z) : super._floorAt(x, z); }
  get _lies() { return this.aloft ? (x, z, q) => q.setFromAxisAngle(X, -Math.atan(this.level.roof.top(z).up)) : null; }

  /** ...and it's heard from inside. */
  _footfall(at) {
    if (!this.aloft) { super._footfall(at); return; }
    if (this._ear && flat(this._ear, at) < 18) this.sfx.play('roof_step', at, { volume: 0.55 * (0.85 + Math.random() * 0.3), rate: 0.55 + Math.random() * 0.1 });
  }

  /** A hand or a foot has taken hold of the wall, or of the roof. (Each headset works these out for its own ears.) */
  _gripped(l, at) {
    if (!this._ear || flat(this._ear, at) > 18) return;
    const { volume, rate } = this.kind.climb.sound;
    this.sfx.play('wall_grip', at, { volume: volume * (l.arm ? 1 : 0.7) * (0.85 + Math.random() * 0.3), rate: rate * (0.9 + Math.random() * 0.2) });
  }

  // ---------- up, and down again (the host's game) ----------

  /**
   * One frame of getting up on the roof to somebody who's up there (`above`), or down from it: `to` is where they are, or
   * where it's off to. False if that's no way to them: it's on the same level.
   */
  _changeLevel(dt, to, above, speed, ctx) {
    if (above === this.aloft) { this.wall = this.edge = null; return false; } // (nor does it keep the others from that wall)
    if (above) this._goUp(dt, to, speed, ctx); else this._goDown(dt, to, speed, ctx);
    return true;
  }

  /** Where it sets out from, up the free stretch of wall that's nearest. With none, or something on every one of them: null. */
  _below(ctx) {
    this.wall ??= ctx.wayUp?.(this) ?? null;
    return this.wall && this.wall.place(this.kind.climb.from, 0, this.wall.within(this.root.position.x), 0, this._foot);
  }

  _goUp(dt, to, speed, ctx) {
    const { root, steer } = this, from = this._below(ctx);
    if (!from) { this._stand(dt); steer.face(to); return; } // it stands down there and looks up at them
    if (!this._keepTo(dt, from, speed, ctx)) return;
    this._stand(dt);
    steer.yawGoal = this.wall.yaw;
    if (steer.speed > 0.3 || Math.abs(angleDiff(root.rotation.y, steer.yawGoal)) > 0.12) return;
    this._clamber();
  }

  /** Up it goes. */
  _clamber() {
    const { wall, steer, root: { position: p }, kind: { climb: how } } = this, track = wall.track(how), s = track.find(wall.outAt(p.z), p.y), x = wall.within(p.x);
    this.rise = { s, from: s, x, t: 0, off: p.clone().sub(wall.place(...track.rootAt(s), x, 0, _v)) };
    this.state = 'clamber';
    steer.reset();
    steer.yawGoal = wall.yaw;
    this.play('Clamber');
  }

  /** One frame of that. `then`: once it's on all fours on top of the roof. */
  _clambering(dt, then) {
    const { rise: r, wall, kind: { climb: how } } = this, track = wall.track(how), { position: p } = this.root;
    r.t += dt;
    // Once it's off the ground it pulls itself up with one hand after the other. (One that's going to get up onto its feet there comes to a stop.)
    const pulls = 0.3 * smoothstep(clamp((track.body(r.s).y - how.stands[0]) / 0.6, 0, 1)), pull = 1 + pulls * Math.cos(((r.s - r.from) / how.stride - 0.41) * Math.PI * 4);
    const stops = how.upright ? Math.min(1, 0.25 + (track.end - r.s) / 0.15) : 1;
    const speed = how.pace * pull * stops * smoothstep(Math.min(1, r.t / 0.7)), past = r.s + speed * dt - track.end;
    r.s = track.end + Math.min(0, past);
    wall.place(...track.rootAt(r.s), r.x, 0, p).addScaledVector(r.off, 1 - smoothstep(Math.min(1, r.t / MOUNTS)));
    this.steer.update(dt);
    if (past < 0) return;
    this.wall = this.rise = null;
    this._afresh();
    if (!how.upright) { this.steer.speed = speed * Math.cos(wall.pitch); this.steer.coast(past / speed); } // on all fours already, it crawls straight on
    this.play('Idle');
    then();
  }

  /** One frame of getting about up there. True once it's there. */
  _prowl(dt, to, speed, opts) { return this._step(dt, this.level.roof.spot(to, INSET, this._foot), speed, opts); }

  /** To the edge of the roof that's best for getting there, and off it. */
  _goDown(dt, to, speed, ctx) {
    const { root: { position: p }, steer, level: { roof } } = this;
    if (!this.edge) {
      const far = (d) => Math.abs(p.z - d.z) + Math.hypot(to.x - clamp(p.x, -d.x, d.x), to.z - d.z);
      const drop = roof.drops.reduce((a, b) => (far(b) < far(a) ? b : a)), wide = drop.x - 0.6;
      this.edge = { out: drop.out, x: clamp(lerp(p.x, to.x, 0.4), -wide, wide), z: drop.z - drop.out * LEAPS_FROM, there: false };
    }
    const { edge } = this;
    if (!edge.there && !(edge.there = this._step(dt, edge, speed, { stop: false, reach: 0.25 }))) return;
    steer.yawGoal = edge.out > 0 ? Math.PI : 0;
    this._stand(dt);
    if (Math.abs(angleDiff(this.root.rotation.y, steer.yawGoal)) < 0.5) this._leap();
  }

  /** Off it, to somewhere there's room for it. Then it goes on with what it was doing. */
  _leap() {
    const { root: { position: p }, steer, state } = this, flight = (SPRING.up + Math.sqrt(SPRING.up ** 2 + 2 * GRAVITY * p.y)) / GRAVITY;
    let yaw = steer.yawGoal, out = SPRING.out;
    search: for (const far of [1, 0.75, 1.3]) for (const turn of [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9]) {
      const a = steer.yawGoal + turn, x = p.x - Math.sin(a) * out * far * flight, z = p.z - Math.cos(a) * out * far * flight;
      if (this.woods.around(x, z, this.kind.room, this._near).length) continue;
      yaw = a; out *= far;
      break search;
    }
    steer.halt(0, true);
    steer.yawGoal = yaw;
    this._drop({ x: -Math.sin(yaw) * out, y: SPRING.up, z: -Math.cos(yaw) * out }, this.kind.leap.crouch, () => { this.state = state; });
  }

  /** Down it comes, with so much of a push (metres a second), after so long. `then`: once it's down there. sinks: metres that its root goes down by while it turns over (see _comeOff). */
  _drop(push, waits, then, sinks = 0) {
    this.fall = { ...push, waits, landed: -1, then, sinks, t: 0 };
    this.wall = this.rise = this.edge = null;
    this.state = 'leap';
    this.play('Leap', true);
  }

  _falling(dt) {
    const f = this.fall, { position: p } = this.root;
    this.steer.update(dt);
    if (f.waits > 0) { f.waits -= dt; return; }
    if (f.landed < 0) {
      const over = () => smoothstep(Math.min(1, f.t / this.kind.climb.lets)), was = over(); // how far it has turned over
      f.t += dt;
      f.y -= GRAVITY * dt;
      p.x += f.x * dt; p.z += f.z * dt;
      p.y += f.y * dt - f.sinks * (over() - was);
      const floor = this.level.groundAt(p.x, p.z);
      if (p.y > floor) return;
      p.y = floor;
      f.landed = 0;
      this.say('hollow_falls', { low: true, volume: 0.9, rate: 1.1 });
      return;
    }
    f.landed += dt;
    const left = Math.max(0, 1 - f.landed / DOWN); // what's left of its way takes it on over its hands
    p.x += f.x * left * dt; p.z += f.z * left * dt;
    if (left > 0) return;
    this.fall = null;
    this.state = 'hunt';
    this.steer.reset();
    this._afresh();
    f.then();
  }

  /** It comes off the wall (or it's in the air already), and once it's down it does that. */
  _comeOff(then) {
    if (this.state !== 'clamber') { this.fall.then = then; return; }
    const { wall, wall: { eave }, rise: { s }, root: { position: p }, kind: { climb: how } } = this, { up, out } = KNOCKED, track = wall.track(how);
    // In the air its body is further up from its root than it was on the wall: while it turns over its root goes down by that, or the whole of it would go up first.
    const sinks = Math.max(0, how.crawls[0] - track.body(s).y + track.rootAt(s)[1]);
    // Half over the edge already, it has to go far enough back to fall clear of that.
    const down = (up + Math.sqrt(up ** 2 + 2 * GRAVITY * Math.max(0, p.y - sinks - eave.low))) / GRAVITY;
    this._drop({ x: 0, y: up, z: wall.out * Math.max(out, (eave.out + CLEAR - wall.outAt(p.z)) / down) }, 0, then, sinks);
  }

  /** There's nobody for it up there any more: it lets go, unless it has pulled itself over the edge already, and once it's down it does that. True if so. */
  _letsGo(then) {
    if (this.state !== 'clamber' || this.root.position.y > this.wall.eave.high) return false;
    this._comeOff(then);
    return true;
  }

  /** This game has just taken over the night, and it was on its way up, or down: on from there. True if that's so. */
  _midway(then) {
    const { position: p, rotation: { y: yaw } } = this.root;
    if (this.state === 'clamber' && this.level.climbs?.length) {
      this.wall = this.level.climbs.reduce((a, b) => (Math.abs(b.x - p.x) < Math.abs(a.x - p.x) ? b : a));
      this._clamber();
    } else if (this.state === 'leap') { // off the roof it goes the way it faces; off the wall, away from that
      const out = this.level.climbs?.some((w) => w.outAt(p.z) > 0 && Math.abs(angleDiff(yaw, w.yaw)) < 0.5) ? -KNOCKED.out : SPRING.out;
      this.fall = { x: -Math.sin(yaw) * out, y: -1, z: -Math.cos(yaw) * out, waits: 0, landed: -1, then, sinks: 0, t: 0 };
    } else return false;
    return true;
  }

  // ---------- the rest of it, up there ----------

  _afresh() { super._afresh(); this.wall = this.edge = null; }

  hide() {
    super.hide();
    this.wall = this.rise = this.edge = this.fall = null;
  }

  _settle(dt) {
    super._settle(dt);
    if (!this.aloft) return;
    const { position: p } = this.root, { roof } = this.level;
    p.y += clamp((roof.top(p.z).y - p.y) * (1 - Math.exp(-dt * 25)), -STEPS * dt, STEPS * dt);
    roof.spot(p, BRINK, p); // it never walks off the edge
  }

  /** Is there room for it to be knocked back that far, on this side of the walls (and of the edge)? */
  _roomAt(q, ctx) { return this.aloft ? flat(this.level.roof.spot(q, BRINK, _w), q) < 0.01 : ctx.isInside(q) === ctx.isInside(this.root.position); }
}
