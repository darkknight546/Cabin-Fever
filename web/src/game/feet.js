// Feet that stay where they're put.
//
// The walk clips swing the legs, but at any pace other than the clip's own the feet would skate over
// the ground. So for the monsters that walk upright, this takes the walk's timing (which foot, and
// when) and places the feet itself: a foot on the ground stays on its spot in the world while the
// body goes over it, rolls up onto its toes, then swings through in one smooth arc to where the body
// will be next, and comes down again. Faster means longer strides. Standing still, turning or
// shuffling, they take small steps to catch up instead of sliding round. The legs are bent to reach
// (two joints, hip and knee), and the hips drop when a stride is too long for them.
//
// It works from where the monster is drawn, so every player's game does it for itself.
import * as THREE from 'three';
import { smoothstep } from './gait.js';

const { clamp, lerp } = THREE.MathUtils;
const smoother = (t) => t * t * t * (t * (t * 6 - 15) + 10); // still at both ends
const mod1 = (x) => x - Math.floor(x);

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _u = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
const _q = new THREE.Quaternion(), _p = new THREE.Quaternion(), _r = new THREE.Quaternion(), _t = new THREE.Quaternion(), _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const EARLY = 0.04;   // of a walk: how soon after it's furthest forward a foot comes down
/** A leg's toe bones: none, one, or a list for a foot with several toes (the first is the one it pushes off). */
const toesOf = (leg) => [leg.toe ?? []].flat().filter(Boolean);
const TOE_OFF = 0.75; // radians: how far the heel comes up before the toes leave the ground

/**
 * What a walk does with each foot, measured from the model and its clips.
 * @param model   the loaded model, standing at the origin facing -Z
 * @param legs    [{hip, knee, foot, toe}] bones (toe: one bone, or a list of them)
 * @param tiptoe  it goes on the tips of its toes: they push off, instead of staying flat
 * @returns [{front: where in the walk (0..1) this foot is furthest forward, ankle: how high its bone
 *            is with the foot flat on the ground, x, z: where it stands, ahead, below: from the ankle
 *            to what it pushes off with, flat, toeFlat: which way foot and toes point when it's standing}]
 */
export function measureWalk(model, legs, walk, idle, tiptoe = false) {
  const mixer = new THREE.AnimationMixer(model), N = 32;
  const local = (bone) => model.worldToLocal(bone.getWorldPosition(new THREE.Vector3()));
  const facing = (bone) => model.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
  const pose = (clip, t) => { mixer.setTime(t * clip.duration * 0.9999); model.updateMatrixWorld(true); };
  const play = (clip) => { mixer.stopAllAction(); mixer.clipAction(clip).play(); };
  const out = legs.map(() => ({ front: 0 }));
  play(walk);
  const best = legs.map(() => Infinity);
  for (let i = 0; i < N; i++) {
    pose(walk, i / N);
    legs.forEach((leg, k) => { const { z } = local(leg.foot); if (z < best[k]) { best[k] = z; out[k].front = i / N; } });
  }
  play(idle || walk);
  pose(idle || walk, 0);
  legs.forEach((leg, k) => {
    const toes = toesOf(leg);
    const at = local(leg.foot), sole = soleOf(model, [leg.foot, ...toes]) || { low: at.y - 0.08, tip: at.z - 0.15 };
    const toe = toes.length && !tiptoe ? local(toes[0]) : { y: sole.low, z: sole.tip };
    Object.assign(out[k], {
      x: at.x, z: at.z, ankle: at.y - sole.low, ahead: at.z - toe.z, below: at.y - toe.y,
      flat: facing(leg.foot), toeFlat: toes.map(facing),
    });
  });
  mixer.stopAllAction();
  mixer.uncacheRoot(model);
  return out;
}

/** The skin on some bones, as the model stands: how low it reaches, and how far forward down there. */
function soleOf(model, bones) {
  const pts = [], v = new THREE.Vector3();
  model.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const on = new Set(bones.filter(Boolean).map((b) => mesh.skeleton.bones.indexOf(b)));
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < skinIndex.count; i++) {
      let share = 0;
      for (let c = 0; c < 4; c++) if (on.has(skinIndex.getComponent(i, c))) share += skinWeight.getComponent(i, c);
      if (share < 0.5) continue;
      model.worldToLocal(mesh.localToWorld(mesh.getVertexPosition(i, v)));
      pts.push([v.y, v.z]);
    }
  });
  if (!pts.length) return null;
  const low = Math.min(...pts.map((p) => p[0]));
  return { low, tip: Math.min(...pts.filter((p) => p[0] < low + 0.03).map((p) => p[1])) };
}

export class Feet {
  /**
   * @param root   the monster (it stands on the ground and faces -Z)
   * @param model  the body inside it: lowered by `drop` metres when the legs can't reach
   * @param legs   [{hip, knee, foot, toe}] bones (the toes are optional: one bone, or a list)
   * @param walk   from measureWalk
   * @param opts   {lift: how high a foot swings (metres), slack: how far a standing foot may be from
   *               where it should be before it steps, speed: a comfortable walk (metres a second),
   *               heel: how far its toes are up when its heel comes down (radians), tiptoe: see
   *               measureWalk}
   */
  constructor(root, model, legs, walk, { lift = 0.12, slack = 0.16, speed = 1.3, heel = 0.25, tiptoe = false } = {}) {
    Object.assign(this, { root, model, lift, slack, speed, heel, tiptoe });
    // pos: the spot on the ground a foot is on (or passing over); roll: how far its heel is up, in
    // radians (less than nothing: its toes are); toes: how much of that the toes do too.
    this.feet = legs.map((leg, i) => ({
      ...leg, toe: toesOf(leg), ...walk[i], pos: new THREE.Vector3(), from: new THREE.Vector3(), yaw: 0, fromYaw: 0,
      air: false, u0: 0, step: -1, stepTime: 0.4, aim: new THREE.Vector3(), roll: 0, fromRoll: 0, toes: 0,
      tilt: new THREE.Quaternion(), fromTilt: new THREE.Quaternion(), // the way the ground lies under it
    }));
    // Where in the walk to set off from standing: one foot halfway through its step, the other just
    // under the body.
    this.first = mod1(walk[0].front - EARLY + 0.31);
    this.weight = 0;
    this.height = 0; // where the body is held before any sinking (set by the monster every frame)
    this.drop = 0;
    this.placed = false;
    this.onStep = null; // (where) => a foot has come down
    this._yaw = 0; this._turn = 0;
  }

  /** It has been put somewhere new: the feet go with it. */
  reset() { this.placed = false; }

  /** It gets up onto its feet from all fours: they begin at these spots (in the order of its legs), and it steps on from there. */
  plant(spots, groundAt) {
    this.feet.forEach((f, i) => {
      f.pos.set(spots[i].x, groundAt(spots[i].x, spots[i].z), spots[i].z);
      f.yaw = this.root.rotation.y; f.air = false; f.step = -1; f.roll = f.toes = 0;
    });
    this._yaw = this.root.rotation.y;
    this._turn = 0;
    this.placed = true;
  }

  /** Where a foot stands when the monster stands still. */
  _rest(f, yaw, out) {
    const s = Math.sin(yaw), c = Math.cos(yaw);
    return out.set(this.root.position.x + c * f.x + s * f.z, 0, this.root.position.z - s * f.x + c * f.z);
  }

  /**
   * Every frame, after the clips have posed the model and the monster has moved.
   * @param o {walk: 0..1 where in the walk it is, rate: walks a second, speed: metres a second the
   *           way it faces, moving: 0 standing .. 1 walking, on: should the feet be placed at all,
   *           groundAt: (x, z) => height, lies: (x, z, quaternion) => how the ground is tilted there (nothing: it's flat)}
   */
  update(dt, { walk, rate, speed, moving, on, groundAt, lies = null }) {
    this.lies = lies;
    const yaw = this.root.rotation.y;
    let turned = yaw - this._yaw;
    if (turned > Math.PI) turned -= Math.PI * 2; else if (turned < -Math.PI) turned += Math.PI * 2;
    this._yaw = yaw;
    if (!this.placed) {
      this.placed = true;
      this._turn = 0;
      this.drop = 0;
      for (const f of this.feet) {
        this._rest(f, yaw, f.pos);
        f.pos.y = groundAt(f.pos.x, f.pos.z);
        f.yaw = yaw; f.air = false; f.step = -1; f.roll = f.toes = 0;
        if (lies) lies(f.pos.x, f.pos.z, f.tilt); else f.tilt.identity();
      }
    } else if (dt > 0) this._turn += (clamp(turned / dt, -5, 5) - this._turn) * (1 - Math.exp(-dt * 10));
    this.weight = clamp(this.weight + (on ? dt / 0.15 : -dt / 0.1), 0, 1);
    if (this.weight <= 0) { this.placed = false; this._sink(0, dt); return; }

    const walking = moving > 0.35 && rate > 0.05 && speed > 0;
    const period = walking ? 1 / rate : 1;
    const down = clamp(0.62 - 0.07 * (speed / this.speed - 1), 0.48, 0.64); // share of the walk each foot is down
    for (const f of this.feet) {
      const other = this.feet[0] === f ? this.feet[1] : this.feet[0];
      if (walking) {
        f.step = -1;
        const p = mod1(walk - f.front + EARLY);
        if (p < down) {
          if (f.air) this._land(f, groundAt); // here it stays
          // Down flat, and up onto its toes at the end.
          if (f.roll < 0) f.roll = Math.min(0, f.roll + dt / (down * period * 0.2) * this.heel);
          else { f.roll = Math.max(f.roll, TOE_OFF * smoothstep(clamp((p / down - 0.62) / 0.38, 0, 1))); f.toes = 0; }
          continue;
        }
        const u = (p - down) / (1 - down);
        if (!f.air) this._lift(f, Math.min(0.9, u));
        // Where the body will be when this foot lands, and half a stride on from there.
        const left = (1 - u) * (1 - down) * period, face = yaw + this._turn * left * 0.7;
        const ahead = speed * (left + down * period * 0.5);
        this._rest(f, face, _u).add(_v.set(-Math.sin(face) * ahead, 0, -Math.cos(face) * ahead));
        _u.y = groundAt(_u.x, _u.z);
        this._swing(f, (u - f.u0) / (1 - f.u0), _u, face, this.lift * clamp(0.6 + speed / this.speed * 0.4, 0.6, 1.6), this.heel);
        continue;
      }
      // Standing: a foot too far from where it should be steps there, one foot at a time.
      this._rest(f, yaw, _u);
      _u.y = groundAt(_u.x, _u.z);
      const off = Math.hypot(f.pos.x - _u.x, f.pos.z - _u.z);
      let twist = Math.abs(yaw - f.yaw) % (Math.PI * 2);
      if (twist > Math.PI) twist = Math.PI * 2 - twist;
      if (f.step < 0 && (f.air || ((off > this.slack || twist > 0.7) && other.step < 0))) {
        f.step = 0;
        f.stepTime = clamp(0.28 + off * 0.35, 0.28, 0.6);
        this._lift(f, 0);
      }
      if (f.step >= 0) {
        f.step = Math.min(1, f.step + dt / f.stepTime);
        this._swing(f, f.step, _u, yaw, Math.min(this.lift, 0.03 + off * 0.4), 0);
        if (f.step >= 1) { f.step = -1; this._land(f, groundAt); }
      } else f.roll *= Math.exp(-dt * 10);
    }
    this._legs(dt);
  }

  /** Off the ground: u is how far into its swing it already is. */
  _lift(f, u) {
    f.air = true;
    f.u0 = u;
    f.from.copy(f.pos); f.fromYaw = f.yaw; f.fromRoll = f.roll; f.fromTilt.copy(f.tilt);
  }

  _land(f, groundAt) {
    f.air = false;
    f.pos.y = groundAt(f.pos.x, f.pos.z);
    this.onStep?.(f.pos);
  }

  /** Part way (k, 0..1) through a step, from where it was to a spot on the ground. */
  _swing(f, k, to, yaw, lift, heel) {
    k = clamp(k, 0, 1);
    const e = smoother(k);
    f.pos.lerpVectors(f.from, to, e);
    f.pos.y = lerp(f.from.y, to.y, e) + Math.sin(Math.PI * Math.pow(k, 0.85)) * lift;
    let d = (yaw - f.fromYaw) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
    f.yaw = f.fromYaw + d * e;
    f.tilt.copy(f.fromTilt).slerp(this.lies ? this.lies(to.x, to.z, _t) : _t.identity(), e);
    // The heel leads, the toes trail after it, and come up in time to land.
    f.roll = f.fromRoll * (1 - smoothstep(clamp(k / 0.7, 0, 1))) - heel * smoothstep(clamp((k - 0.5) / 0.45, 0, 1));
    f.toes = smoothstep(clamp(k / 0.35, 0, 1));
  }

  /** Lower the body by up to `want` metres: down as soon as it's needed, up again slowly, so it doesn't bob. */
  _sink(want, dt) {
    this.drop += (want - this.drop) * (1 - Math.exp(-dt * (want > this.drop ? 20 : 4)));
    if (this.drop < 1e-4) this.drop = 0;
    this.model.position.y = this.height - this.drop;
  }

  /** Bend the legs so the feet are where they should be. */
  _legs(dt) {
    this.model.position.y = this.height; // measured standing tall, then lowered
    this.model.updateWorldMatrix(true, true);
    let sink = 0;
    for (const f of this.feet) {
      f.hip.getWorldPosition(_a); f.knee.getWorldPosition(_b); f.foot.getWorldPosition(_c);
      f.upper = _a.distanceTo(_b); f.lower = _b.distanceTo(_c);
      // Rolling up onto its toes, the ankle goes up and over them.
      const up = Math.max(0, f.roll), sin = Math.sin(up), cos = Math.cos(up);
      const over = f.ahead * (1 - cos) + f.below * sin;
      f.aim.set(-Math.sin(f.yaw) * over, f.ankle + f.ahead * sin - f.below * (1 - cos), -Math.cos(f.yaw) * over).applyQuaternion(f.tilt).add(f.pos);
      const long = (f.upper + f.lower) * 0.985, side = Math.hypot(f.aim.x - _a.x, f.aim.z - _a.z);
      const tall = Math.sqrt(Math.max(0, long * long - side * side));
      sink = Math.max(sink, _a.y - f.aim.y - tall);
    }
    this._sink(clamp(sink, 0, (this.feet[0].upper + this.feet[0].lower) * 0.3) * this.weight, dt);
    for (const f of this.feet) this._reach(f);
  }

  /** Two-joint reach: bend the knee to the right length, then swing the leg from the hip to the spot. */
  _reach(f) {
    for (const [bone, at] of [[f.hip, _a], [f.knee, _b], [f.foot, _c]]) at.setFromMatrixPosition(bone.matrixWorld).y -= this.drop;
    const to = _w.copy(_c).lerp(f.aim, this.weight);
    const L = f.upper, M = f.lower, D = clamp(to.distanceTo(_a), Math.abs(L - M) + 1e-3, (L + M) * 0.995);
    _u.copy(_a).sub(_b); _v.copy(_c).sub(_b); // from the knee up to the hip, and down to the foot
    const now = _u.angleTo(_v), want = Math.acos(clamp((L * L + M * M - D * D) / (2 * L * M), -1, 1));
    _s.crossVectors(_u, _v);
    if (_s.lengthSq() < 1e-8) _s.set(1, 0, 0).applyQuaternion(this.root.quaternion); // dead straight: bend it forward
    const bend = _q.setFromAxisAngle(_s.normalize(), want - now);
    _v.applyQuaternion(bend).add(_b).sub(_a).normalize(); // hip to foot, once bent
    const swing = _r.setFromUnitVectors(_v, _u.copy(to).sub(_a).normalize());
    turnBone(f.knee, bend);
    turnBone(f.hip, swing);
    f.hip.updateWorldMatrix(false, true);
    this._point(f, f.foot, f.flat, f.roll);
    if (f.toe.length) {
      f.foot.updateWorldMatrix(false, true);
      const roll = f.roll < 0 || this.tiptoe ? f.roll : f.roll * f.toes;
      f.toe.forEach((toe, i) => this._point(f, toe, f.toeFlat[i], roll));
    }
  }

  /** Hold a foot (or its toes) flat on the ground, turned the way that foot is and tipped forward by `roll`. */
  _point({ yaw, tilt }, bone, flat, roll) {
    bone.parent.matrixWorld.decompose(_v, _p, _s);
    bone.matrixWorld.decompose(_v, _q, _s);
    _r.setFromAxisAngle(_u.set(Math.cos(yaw), 0, -Math.sin(yaw)), -roll);
    _r.multiply(_t.setFromAxisAngle(UP, yaw)).multiply(flat).premultiply(tilt);
    bone.quaternion.copy(_p.invert().multiply(_q.slerp(_r, this.weight)));
  }
}

/**
 * Bones that are bent further after the clips have posed them. The clips only write a bone when
 * its pose changes, so what was added has to come off again first: undo() before the clips are
 * played, keep() straight after.
 */
export class BonePose {
  constructor(bones) { this.bones = bones.map((b) => [b, b.quaternion.clone()]); }
  undo() { for (const [b, q] of this.bones) b.quaternion.copy(q); }
  keep() { for (const [b, q] of this.bones) q.copy(b.quaternion); }
}

/**
 * Lets a body settle into a clip it has cut to: to begin with it's still held (and still is) the way it was
 * just before, and what's different about that dies away. begin() at the cut, whatever else is moved then;
 * undo() before the clips are played, add() once it has been posed.
 */
export class Settle {
  /** @param bones  all of them, first the one that carries the rest      @param time  seconds it takes */
  constructor(bones, time) {
    this.bones = bones.map((bone) => ({ bone, posed: bone.quaternion.clone(), off: new THREE.Quaternion() }));
    this.time = this.t = time;
    this.at = bones[0].position.clone();  // where the clip has the first one
    this.away = new THREE.Vector3();      // and how far from there it was
    this.drawn = new THREE.Matrix4();     // where it was last, in the world
    this.fresh = false;
  }

  /** Nothing to settle from (it wasn't there to be seen). */
  stop() { this.t = this.time; }

  begin() {
    for (const b of this.bones) b.off.copy(b.bone.quaternion);
    this.undo(); // (if it hadn't settled into the last one yet)
    this.t = 0;
    this.fresh = true;
  }

  undo() {
    if (this.t >= this.time || this.fresh) return;
    for (const b of this.bones) b.bone.quaternion.copy(b.posed);
    this.bones[0].bone.position.copy(this.at);
  }

  add(dt) {
    const first = this.bones[0].bone;
    if (this.t < this.time) {
      for (const b of this.bones) b.posed.copy(b.bone.quaternion);
      this.at.copy(first.position);
      if (this.fresh) {
        first.parent.updateWorldMatrix(true, false);
        _settleM.copy(first.parent.matrixWorld).invert().multiply(this.drawn).decompose(this.away, this.bones[0].off, _turnS);
        this.away.sub(first.position);
        for (const b of this.bones) b.off.multiply(_turnQ.copy(b.posed).invert());
        this.fresh = false;
      }
      this.t += dt;
      const left = 1 - smoothstep(Math.min(1, this.t / this.time));
      for (const b of this.bones) b.bone.quaternion.premultiply(_turnQ.identity().slerp(b.off, left));
      first.position.addScaledVector(this.away, left);
    }
    first.updateWorldMatrix(true, false);
    this.drawn.copy(first.matrixWorld);
  }
}
const _settleM = new THREE.Matrix4();

/** Turn a bone (and everything on it) by a rotation given in world space. */
export function turnBone(bone, turn) {
  bone.parent.matrixWorld.decompose(_turnV, _turnP, _turnS);
  _turnQ.copy(_turnP).invert().multiply(turn).multiply(_turnP);
  bone.quaternion.premultiply(_turnQ);
}
const _turnV = new THREE.Vector3(), _turnS = new THREE.Vector3(), _turnP = new THREE.Quaternion(), _turnQ = new THREE.Quaternion();

/**
 * Turns a monster's head toward whoever it's after: smoothly, only as far as a neck goes, a share of
 * it at each joint, on top of whatever the clip is doing.
 */
export class HeadTurn {
  /** @param bones  neck and head bones, lowest first */
  constructor(root, bones, { side = 1.1, up = 0.6, time = 0.35 } = {}) {
    Object.assign(this, { root, bones, side, up, time });
    this.yaw = 0; this.pitch = 0;
  }

  /** target: a point in the world, or null to look ahead again. */
  update(dt, target) {
    let yaw = 0, pitch = 0;
    const head = this.bones[this.bones.length - 1];
    if (target) {
      head.getWorldPosition(_a);
      _u.copy(target).sub(_a);
      const flat = Math.hypot(_u.x, _u.z);
      if (flat > 0.3) {
        yaw = Math.atan2(-_u.x, -_u.z) - this.root.rotation.y;
        yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
        // Too far round behind it: it doesn't try.
        yaw = Math.abs(yaw) > 2.4 ? 0 : clamp(yaw, -this.side, this.side);
        pitch = clamp(Math.atan2(_u.y, flat) + 0.12, -this.up, this.up);
      }
    }
    const k = 1 - Math.exp(-dt / this.time);
    this.yaw += (yaw - this.yaw) * k;
    this.pitch += (pitch - this.pitch) * k;
    if (Math.abs(this.yaw) < 1e-3 && Math.abs(this.pitch) < 1e-3) return;
    const n = this.bones.length;
    _q.setFromAxisAngle(UP, this.yaw / n);
    _w.set(Math.cos(this.root.rotation.y), 0, -Math.sin(this.root.rotation.y)); // its right: tips the face up
    _q.multiply(_r.setFromAxisAngle(_w, this.pitch / n));
    const turn = _p.copy(_q);
    for (const b of this.bones) {
      b.parent.updateWorldMatrix(true, false);
      turnBone(b, turn);
    }
  }
}
