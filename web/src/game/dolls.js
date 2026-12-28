// The big ones out of the attic: eight long black legs, and where a spider has its face, the head of an old
// baby doll. This file is only their bodies. Where they go and what they do there is in spiders.js.
//
// The model (assets/props/spider.json) is rigid pieces, and every one of these spiders is put together out of
// them anew each frame: each foot stays where it's planted, on whatever is under it, until its leg swings on to the
// next place, and the joints between it and the body follow from that. The body gives a little, the hind part swings
// after it, and the head looks where it wants to.
import * as THREE from 'three';
import { loadProp } from '../models.js';
import { turnTo } from './shell.js';

/** What the model is like (the same numbers as in its builder): metres, +Z is forward and +Y away from what it stands on. */
const FEMUR = 0.27, TIBIA = 0.3, TARSUS = 0.28;
const HIPS = [[0.052, -0.012, 0.078, 28], [0.074, -0.014, 0.03, 68], [0.074, -0.014, -0.022, 108], [0.052, -0.012, -0.07, 150]]; // on its left, front to back: where, and which way out (degrees from straight ahead)
const NECK = new THREE.Vector3(0, 0.04, 0.088), WAIST = new THREE.Vector3(0, 0.012, -0.108), FEELER = new THREE.Vector3(0.026, -0.014, 0.102);
const PARTS = { HeadA: 1, HeadB: 1, Thorax: 1, Abdomen: 1, Femur: 8, Tibia: 10, Tarsus: 10 }; // how many of each one of them has at most (its feelers are shins and feet too)

export const HIGH = 0.26;      // its middle is this far off what it stands on
const CURLED = 0.075;          // ...and this far when it's curled up
const SPREAD = [0.62, 0.56, 0.56, 0.64]; // how far from its middle it plants its feet
const LEAN = 0.44, TUCK = -0.6; // radians its feet lean out from the ankles, standing and curled up
const STRIDE = 0.5;            // metres it gets on with one step of every leg
const SWING = 0.42;            // the part of that for which a leg is in the air
const LIFT = 0.075;            // how high it lifts its feet
const STRAY = 0.16;            // standing still, it puts a foot right that is this far off
const HEAD = { r: 0.125, up: 0.105 }; // a hammer finds its head here

const { min, max, sin, cos, sqrt, PI, exp, hypot } = Math;
const { clamp, lerp } = THREE.MathUtils;
const smooth = (k) => k * k * (3 - 2 * k);
const V = () => new THREE.Vector3();
const _h = V(), _a = V(), _k = V(), _u = V(), _v = V(), _x = V(), _o = V(), _q = V(), _n = V(), _f = V(), _g = V();
const _m = new THREE.Matrix4();

/** Which way each leg goes out from the middle, and where its hip is: 0-3 on its left, front to back, 4-7 on its right. */
const LEGS = [1, -1].flatMap((s) => HIPS.map(([x, y, z, deg], i) => {
  const a = THREE.MathUtils.degToRad(deg);
  return {
    hip: new THREE.Vector3(s * x, y, z), way: new THREE.Vector3(s * sin(a), 0, cos(a)), out: SPREAD[i],
    curl: new THREE.Vector3(s * (0.1 + 0.025 * (i % 3)), 0, 0.17 - 0.105 * i),
    turn: ((i + (s < 0 ? 1 : 0)) % 2) / 2 + 0.03 * i, // when in a stride it swings: every other one, one side against the other
  };
}));

export class Doll {
  /** which: 0 or 1, which of the two heads it has. size: 1 is as big as the model. */
  constructor(shell, which, size) {
    this.shell = shell;
    this.which = which;
    this.size = size;
    this.pos = V();                        // its middle, HIGH over what it stands on, whatever it does with its body
    this.up = new THREE.Vector3(0, 1, 0);
    this.ahead = new THREE.Vector3(0, 0, 1);
    this.fold = 0; this.folds = 0;         // how far it's curled up, and how far it's going to be
    this.rear = 0; this.rears = 0;         // ...reared up, its front legs in the air
    this.look = null;                      // what it looks at (a point in the world), or null: straight ahead
    this.tilt = 0; this.tilts = 0;         // radians its head hangs over to one side
    this.stride = 0;                       // where in a stride it is
    this.shaken = 0;                       // it has been hit: 1 just now
    this.thrust = V();                     // how far it throws its body out over its feet
    this.feet = LEGS.map(() => ({ at: V(), up: V(), from: V(), fromUp: V(), to: V(), toUp: V(), t: 1, takes: 0.2, high: LIFT, again: false }));
    this.body = V();                       // where it's drawn, and which way it's turned
    this.x = new THREE.Vector3(1, 0, 0); this.y = new THREE.Vector3(0, 1, 0); this.z = new THREE.Vector3(0, 0, 1);
    this.face = new THREE.Vector3(0, 0, 1); // which way the head faces
    this.tail = new THREE.Vector3(0, 0, -1); // ...and the hind part points
    this.head = V();                        // the middle of its head
    this.landed = 0;                        // feet put down since the last frame (for what's heard of them)
    this.still = false;                     // nothing about it moves: it needn't be worked out again
    this._was = V(); this._wasAhead = V(); this._speed = 0;
  }

  /** It's here now, all at once, its feet under it. */
  place(pos, up, ahead) {
    this.pos.copy(pos); this.up.copy(up); this.ahead.copy(ahead);
    this.y.copy(up); this.z.copy(ahead); this.x.crossVectors(up, ahead);
    this._was.copy(pos); this._wasAhead.copy(ahead);
    this.fold = this.folds;
    this._speed = 0;
    this.feet.forEach((f, i) => { this._foothold(i, 0, f.at, f.up); f.t = 1; });
    this._lookAhead(this.face);
    this.tail.copy(ahead).negate();
    this.still = false;
  }

  /** The way its head hangs by itself. */
  _lookAhead(out) { return out.copy(this.ahead).addScaledVector(this.up, -1.25 * this.fold).normalize(); }

  /** From a point in its own terms (the model's) into the world. */
  _world(v, out) { return out.copy(this.body).addScaledVector(this.x, v.x * this.size).addScaledVector(this.y, v.y * this.size).addScaledVector(this.z, v.z * this.size); }

  /** Straight on from `from`, that way, as far as `long`: how far until something solid? */
  _reach(from, way, long) {
    let t = 0;
    for (let i = 0; i < 14 && t < long; i++) {
      const far = this.shell.at(_q.copy(from).addScaledVector(way, t));
      if (far < 0.006) return t;
      t += far;
    }
    return min(t, long);
  }

  /** Where a leg finds something to stand on, `lead` metres further on: into at, and which way it faces there into up. */
  _foothold(i, lead, at, up) {
    const { shell, pos, size } = this, leg = LEGS[i], side = _x.crossVectors(this.up, this.ahead);
    const curled = this.folds > 0.5;
    const way = _o.set(0, 0, 0).addScaledVector(side, curled ? leg.curl.x : leg.way.x).addScaledVector(this.ahead, curled ? leg.curl.z : leg.way.z);
    const out = curled ? way.length() * size : leg.out * size;
    way.normalize();
    const from = _g.copy(pos).addScaledVector(this.ahead, lead);
    const free = this._reach(from, way, out);
    if (free < out - 0.02) at.copy(from).addScaledVector(way, free); // up against something: there
    else {
      from.addScaledVector(way, out);
      const down = _n.copy(this.up).negate(), deep = this._reach(from, down, HIGH + 0.4);
      if (deep < HIGH + 0.38) at.copy(from).addScaledVector(down, deep);
      else { // over an edge: back in under it
        from.addScaledVector(down, HIGH + 0.12);
        way.negate().addScaledVector(down, 0.25).normalize();
        const back = this._reach(from, way, out * 0.9);
        at.copy(from).addScaledVector(way, back);
      }
    }
    if (!shell.foot(at, _q, up)) { up.copy(this.up); return at; } // (nothing there: it stays up in the air)
    return at.copy(_q);
  }

  /** Takes a step with one leg. */
  _step(i, lead, takes, high = LIFT) {
    const f = this.feet[i];
    f.from.copy(f.at); f.fromUp.copy(f.up);
    this._foothold(i, lead, f.to, f.toUp);
    f.t = 0; f.takes = takes; f.high = high; f.again = true;
  }

  /** Goes on for dt seconds, having got to pos, up and ahead. */
  move(dt) {
    const { pos, feet } = this, moved = _a.subVectors(pos, this._was);
    const far = moved.length(), turned = this._wasAhead.angleTo(this.ahead);
    if (far > 0.8) { this.place(pos, this.up, this.ahead); return; } // (somewhere else altogether)
    this._was.copy(pos); this._wasAhead.copy(this.ahead);
    this.landed = 0;
    const quick = exp(-7 * dt), speed = far / max(dt, 1e-4);
    this._speed = lerp(speed, this._speed, quick);
    const on = far * (moved.dot(this.ahead) < 0 ? -1 : 1) + 0.35 * turned;
    const was = this.stride, walks = this._speed > 0.12 || turned > 0.4 * dt;
    this.stride += on / (STRIDE * this.size);
    this._curl(dt);
    for (let i = 0; i < 8; i++) {
      const f = feet[i], cycle = STRIDE * this.size / max(0.25, this._speed), lead = this._speed > 0.12 ? STRIDE * this.size * (1 + SWING) / 2 : 0;
      if (f.t < 1) {
        f.t = min(1, f.t + dt / f.takes);
        if (f.again && f.t > 0.45) { f.again = false; this._foothold(i, lead * (1 - f.t), f.to, f.toUp); } // (by now it knows better where it's going)
        const k = smooth(f.t);
        f.up.copy(f.fromUp).lerp(f.toUp, k).normalize();
        f.at.copy(f.from).lerp(f.to, k).addScaledVector(f.up, f.high * sin(PI * f.t));
        if (f.t === 1) this.landed++;
        continue;
      }
      if (this.fold > 0.02 && this.folds > 0.5) continue;
      const turn = LEGS[i].turn, sign = on < 0 ? -1 : 1;
      if (walks && Math.floor((this.stride - turn) * sign) !== Math.floor((was - turn) * sign)) this._step(i, lead * sign, clamp(cycle * SWING, 0.1, 0.32));
      else if (this._strays(i, walks ? 0.5 : STRAY) && feet.filter((o) => o.t < 1).length < 2) this._step(i, lead, 0.2);
    }
    this._pose(dt);
  }

  /** Is this foot further than that from where it ought to be? */
  _strays(i, most) {
    const leg = LEGS[i], d = _h.subVectors(this.feet[i].at, this.pos), side = _x.crossVectors(this.up, this.ahead);
    return hypot(d.dot(side) / this.size - leg.way.x * leg.out, d.dot(this.ahead) / this.size - leg.way.z * leg.out) > most;
  }

  /** Curling up, or uncurling, one leg after another. */
  _curl(dt) {
    if (this.fold === this.folds) return;
    const was = this.fold, k = (f) => Math.floor(f * 8.999);
    this.fold = this.folds > this.fold ? min(this.folds, this.fold + dt / 0.9) : max(this.folds, this.fold - dt / 1.5);
    const a = k(was), b = k(this.fold);
    if (a !== b) { // (its legs in this order: front and back, one side and the other)
      const i = [0, 7, 4, 3, 1, 6, 5, 2][min(7, min(a, b))];
      this._step(i, 0, 0.4, 0.12);
    }
  }

  _pose(dt) {
    const { pos, up, ahead, x, y, z, body, size } = this;
    this.rear += (this.rears - this.rear) * (1 - exp(-(this.rears > this.rear ? 9 : 14) * dt));
    this.tilt += (this.tilts - this.tilt) * (1 - exp(-16 * dt));
    this.shaken = max(0, this.shaken - dt / 0.7);
    // The body: a little up and down with its steps, from side to side, and up on its hind legs.
    const s = this.stride * 2 * PI, walks = min(1, this._speed / 0.6), up2 = 0.75 * this.rear, jolt = this.shaken * sin(this.shaken * 40) * 0.25;
    z.copy(ahead).multiplyScalar(cos(up2)).addScaledVector(up, sin(up2));
    y.copy(up).multiplyScalar(cos(up2)).addScaledVector(ahead, -sin(up2));
    x.crossVectors(y, z).addScaledVector(y, 0.045 * walks * sin(s) + jolt).normalize();
    y.crossVectors(z, x);
    body.copy(pos).addScaledVector(up, (CURLED - HIGH) * smooth(this.fold) + 0.012 * walks * cos(2 * s) + 0.1 * this.rear).addScaledVector(ahead, -0.05 * this.rear).add(this.thrust);
    // The hind part swings after it, and hangs a little.
    _u.copy(z).negate().addScaledVector(y, 0.12 - 0.22 * this.fold).normalize();
    _u.y -= 0.16 * (1 - this.fold);
    this.tail.lerp(_u.normalize(), 1 - exp(-11 * dt)).normalize();
    // The head: towards what it's looking at, as far as the neck lets it.
    this._world(NECK, _h);
    if (this.look && this.fold < 0.6) _u.subVectors(this.look, _h).normalize(); else this._lookAhead(_u);
    const side = _u.dot(x), high = _u.dot(y), on = _u.dot(z), way = clamp(Math.atan2(side, on), -1.75, 1.75), tip = clamp(Math.asin(clamp(high, -1, 1)), -1.1, 0.95);
    _u.set(0, 0, 0).addScaledVector(x, sin(way) * cos(tip)).addScaledVector(z, cos(way) * cos(tip)).addScaledVector(y, sin(tip));
    turnTo(this.face, _u, (2 + 10 * (1 - this.fold)) * dt);
    this.head.copy(_h).addScaledVector(y, HEAD.up * size);
    this.still = this.fold === 1 && this.folds === 1 && this.feet.every((f) => f.t === 1) && this.face.angleTo(_u) < 1e-3 && this.rear < 1e-3;
  }

  /** Does something going from a to b touch its head or its body, `size` metres thick? */
  hitTest(a, b, size = 0.08) {
    return [[this.head, HEAD.r * this.size], [this.body, 0.11 * this.size], [this._tip(_f), 0.1 * this.size]].some(([c, r]) => {
      _u.subVectors(b, a);
      const k = clamp(_v.subVectors(c, a).dot(_u) / max(1e-9, _u.lengthSq()), 0, 1);
      return _v.copy(a).addScaledVector(_u, k).distanceTo(c) < r + size;
    });
  }

  /** The middle of its hind part. */
  _tip(out) { return this._world(WAIST, out).addScaledVector(this.tail, 0.13 * this.size); }
  get tip() { return this._tip(V()); }
}

// ---------- drawing them ----------

/** A matrix out of three directions, a place and a size, into an array. */
function put(array, at, x, y, z, p, s) {
  array[at] = x.x * s; array[at + 1] = x.y * s; array[at + 2] = x.z * s; array[at + 3] = 0;
  array[at + 4] = y.x * s; array[at + 5] = y.y * s; array[at + 6] = y.z * s; array[at + 7] = 0;
  array[at + 8] = z.x * s; array[at + 9] = z.y * s; array[at + 10] = z.z * s; array[at + 11] = 0;
  array[at + 12] = p.x; array[at + 13] = p.y; array[at + 14] = p.z; array[at + 15] = 1;
}

/** All of them, drawn together: one mesh for every kind of piece. */
export class Dolls {
  constructor(group, most) {
    this.meshes = null;
    this.parts = null; // the loose bits of dolls that come with them: {Torso, Arm, Leg}
    this.loaded = loadProp('spider').then(({ parts }) => {
      this.parts = parts;
      this.meshes = {};
      for (const [name, n] of Object.entries(PARTS)) {
        const mesh = this.meshes[name] = new THREE.InstancedMesh(parts[name].geometry, parts[name].material, n * most);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false; // (they're all over the house)
        mesh.count = 0;
        group.add(mesh);
      }
    });
  }

  _add(name, x, y, z, p, s) {
    const mesh = this.meshes[name];
    put(mesh.instanceMatrix.array, 16 * mesh.count++, x, y, z, p, s);
  }

  /** A piece from a to b, bristles up towards `v` (which it's square to). */
  _bone(name, a, b, v, s) {
    const z = _u.subVectors(b, a).normalize(), y = _v.copy(v).addScaledVector(z, -v.dot(z)).normalize();
    this._add(name, _x.crossVectors(y, z), y, z, a, s);
  }

  /** Puts them together as they are now. list: those there are to see. */
  draw(list) {
    if (!this.meshes) return;
    for (const mesh of Object.values(this.meshes)) mesh.count = 0;
    for (const d of list) this._one(d);
    for (const mesh of Object.values(this.meshes)) { mesh.visible = mesh.count > 0; mesh.instanceMatrix.needsUpdate = true; }
  }

  _one(d) {
    const { size, x, y, z, body, tail, face } = d;
    this._add('Thorax', x, y, z, body, size);
    // The hind part: its own +Z is towards the waist.
    d._world(WAIST, _h);
    _g.copy(tail).negate();
    _o.crossVectors(y, _g).normalize();
    _n.crossVectors(_g, _o);
    this._add('Abdomen', _o, _n, _g, _h, size);
    // The head: upright on its neck, turned, and hanging over a little.
    d._world(NECK, _h);
    _n.copy(y).addScaledVector(face, -y.dot(face));
    if (_n.lengthSq() < 1e-4) _n.copy(z).negate();
    _n.normalize();
    _o.crossVectors(_n, face);
    _g.copy(_n).multiplyScalar(cos(d.tilt)).addScaledVector(_o, sin(d.tilt)); // up
    _o.crossVectors(_g, face);
    this._add(d.which ? 'HeadB' : 'HeadA', _o, _g, face, _h, size);
    LEGS.forEach((leg, i) => this._leg(d, leg, d.feet[i], i));
    for (const s of [1, -1]) this._feeler(d, s);
  }

  _leg(d, leg, foot, i) {
    const { size, up } = d, femur = FEMUR * size, tibia = TIBIA * size, tarsus = TARSUS * size, raised = i % 4 === 0 ? d.rear : i % 4 === 1 ? 0.45 * d.rear : 0;
    d._world(leg.hip, _h);
    // The foot, or up in front of it with its forelegs when it rears.
    const to = _f.copy(foot.at);
    if (raised > 0.001) {
      const s = Math.sign(leg.way.x);
      _a.copy(d.body).addScaledVector(d.ahead, 0.42 * size).addScaledVector(up, (0.46 - 0.12 * (i % 4)) * size).addScaledVector(d.x, s * (0.2 + 0.16 * (i % 4)) * size);
      to.lerp(_a, smooth(min(1, raised)));
    }
    const n = _n.copy(foot.up).lerp(up, 0.35 + 0.5 * raised).normalize();
    const out = _o.subVectors(to, _h).addScaledVector(n, -_g.subVectors(to, _h).dot(n));
    if (out.lengthSq() < 1e-6) out.copy(d.z); out.normalize();
    const lean = lerp(LEAN, TUCK, d.fold) + 0.9 * raised;
    const ankle = _a.copy(to).addScaledVector(n, tarsus * cos(lean)).addScaledVector(out, -tarsus * sin(lean));
    // Thigh and shin, from the hip to the ankle, with the knee up between them.
    const line = _k.subVectors(ankle, _h);
    let far = line.length();
    const most = femur + tibia - 0.002;
    line.divideScalar(far);
    if (far > most) { far = most; ankle.copy(_h).addScaledVector(line, far); }
    const along = (femur * femur - tibia * tibia + far * far) / (2 * far), high = sqrt(max(0, femur * femur - along * along));
    const bend = _q.copy(up).addScaledVector(out, 0.3).addScaledVector(d.z, 0.12 * leg.way.z);
    bend.addScaledVector(line, -bend.dot(line)).normalize();
    const knee = _k.copy(line).multiplyScalar(along).add(_h).addScaledVector(bend, high);
    this._bone('Femur', _h, knee, bend, size);
    this._bone('Tibia', knee, ankle, bend, size);
    this._bone('Tarsus', ankle, to, bend, size);
  }

  /** The two short ones at its mouth, that never keep still while it's awake. */
  _feeler(d, s) {
    const t = d.stride * 2 * PI + (d.feels ?? 0) + s, wake = 1 - d.fold, size = 0.4 * d.size;
    _g.copy(FEELER); _g.x *= s;
    d._world(_g, _h);
    const a = 0.15 + 0.3 * wake * sin(t * 1.7), b = 1.15 + 0.25 * wake * sin(t * 2.3 + 1);
    const knee = _k.copy(_h).addScaledVector(d.z, TIBIA * size * cos(a)).addScaledVector(d.y, TIBIA * size * sin(a)).addScaledVector(d.x, s * 0.03);
    const tip = _a.copy(knee).addScaledVector(d.z, TARSUS * size * cos(b)).addScaledVector(d.y, -TARSUS * size * sin(b)).addScaledVector(d.x, -s * 0.02);
    this._bone('Tibia', _h, knee, d.y, size);
    this._bone('Tarsus', knee, tip, d.z, size);
  }
}
