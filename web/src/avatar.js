// The player character: a floating, tattered cloak with a dark hollow for a face, two glowing eyes
// in it, a torn robe for a body and gaunt ash-grey hands with two fingers and a thumb (the art
// thread's assets/models/avatar.json). No legs, like a Gorilla Tag body: the lower robe is cloth
// (robe.js) that swings and trails as the figure moves and drags and folds on the ground.
//
// One class draws both you and the other players:
//   new PlayerAvatar(parent, { local: true })   your own arms and hands only (the camera is inside
//                                               the hood, so the rest is cut away)
//   new PlayerAvatar(parent)                    another player: the whole figure, with two fireflies
//                                               for eyes in the dark of the hood (eyes.js)
//   new PlayerAvatar(parent, { layer: 3 })      drawn only by cameras that see that layer (the
//                                               mirror at the campfire shows you this way)
// Each frame: setPose({ head: {pos, quat}, left: {pos, quat, grip, trigger, thumb, touching},
// right: {...} }) with world-space poses, setVoice({level, mood, ...}), update(dt). A hand's pos is the
// game's hand point, the middle of the palm (what player.js and the network use); its quat is
// the WebXR grip orientation.
//
// Bones (T-pose, facing -Z, palms down, thumbs forward): Hips, Spine, Chest, Neck, Head,
// Shoulder/UpperArm/LowerArm/Hand .L/.R, Thumb1-3/Index1-3/Middle1-3/Ring1-3/Pinky1-3 .L/.R,
// and, when the model has legs, UpperLeg/LowerLeg/Foot .L/.R under Hips (feet planted by _legs).
// The arm solver works from each bone's rest pose, so it doesn't care how the bones are rolled.
// There is only this one character: until its model has loaded (models.js), nothing is drawn.
import * as THREE from 'three';
import { loadModel } from './models.js';
import * as PS1 from './ps1.js';
import { Eyes } from './eyes.js';
import { RobeCloth } from './robe.js';
import { sleeves } from './sleeves.js';

const SIDES = ['L', 'R'];
const SIGN = { L: -1, R: 1 };          // the character's left is -X (it faces -Z)
// The game's hand point (the palm) in WebXR grip space: a little in front of the grip origin.
export const PALM_IN_GRIP = new THREE.Vector3(0, -0.01, -0.03);
// Where the wrist sits in WebXR grip space (origin = middle of the fist; +Y runs up the forearm).
const WRIST_IN_GRIP = { L: new THREE.Vector3(-0.01, 0.075, 0.015), R: new THREE.Vector3(0.01, 0.075, 0.015) };
// Hands can get further from your shoulders than the figure's arms are long: your own arms may be longer, and
// a push or a climb takes a hand further still. The arms stretch up to this many times their length, so they
// still come from the shoulders.
const STRETCH = 1.6;
// Your own arms keep this far from your eyes (the middle of an arm; a sleeve is about 7 cm thick round it).
const CLEAR = 0.2;
/**
 * How many times its length an arm gets for a hand this far off (in arm's lengths). From 0.9 on that's a
 * little more than it needs, so the elbow eases straight instead of snapping.
 */
const stretchFor = (far) => (far < 0.9 ? 1 : Math.min(STRETCH, far / (1 - 0.1 * Math.exp((0.9 - far) / 0.1))));

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** Rotation whose +Y is `y` and +Z is (the part of) `z` perpendicular to it. */
function basis(y, z, out) {
  _u.copy(z).addScaledVector(y, -z.dot(y)).normalize();
  _w.crossVectors(y, _u);
  _m.makeBasis(_w, y, _u);
  return out.setFromRotationMatrix(_m);
}

// The shape a hammer finds (hitTest): lines from bone to bone and how thick it is round those, metres. The hood
// goes by the eyes: so far to the right of them, up and back, which is where its middle is.
const BODY = [[[0, -0.04, 0.1], [0, 0.06, 0.08], 0.16], ['Hips', 'Neck', 0.16],
  ...SIDES.flatMap((s) => [[`UpperArm.${s}`, `LowerArm.${s}`, 0.05], [`LowerArm.${s}`, `Hand.${s}`, 0.045]])];
const _line = new THREE.Line3();
const approach = (v, target, rate, dt) => v + (target - v) * Math.min(1, rate * dt);

export class PlayerAvatar {
  /** Height of the ground under a world point. main.js points it at the current level. */
  static groundAt = () => 0;

  constructor(parent, { local = false, layer = null } = {}) {
    this.local = local;
    this.layer = layer;
    this.root = new THREE.Group();
    this.root.name = local ? 'avatar-local' : 'avatar';
    parent.add(this.root);
    this.voice = { level: 0, mood: 'neutral', strength: 0, tone: 0 };
    this.steady = false; // true: its eyes glow without a flicker, and never blink
    this.dead = false;   // it has been caught
    this.bodyYaw = null;
    this.pose = {
      head: { pos: new THREE.Vector3(0, 1.6, 0), quat: new THREE.Quaternion() },
      L: { pos: new THREE.Vector3(-0.25, 0.9, -0.2), quat: new THREE.Quaternion(), grip: 0, trigger: 0, thumb: 0, touching: false },
      R: { pos: new THREE.Vector3(0.25, 0.9, -0.2), quat: new THREE.Quaternion(), grip: 0, trigger: 0, thumb: 0, touching: false },
    };
    this.curl = { L: { grip: 0.1, trigger: 0.1, thumb: 0 }, R: { grip: 0.1, trigger: 0.1, thumb: 0 } };
    this.eyes = null;
    this.bones = null; // until its model is here
    this.ready = loadModel('avatar').then(({ scene }) => { if (!this.disposed) this._dress(scene); return this; });
  }

  set visible(v) { this.root.visible = v; }
  get visible() { return this.root.visible; }

  bone(name) { return this.bones[name] || this.bones[name.replace('.', '')]; }

  // ---------- rest pose ----------

  /** Record each bone's rest (T-pose) transform and the body measurements the solver needs. */
  _measure(rootBone, eyes) {
    rootBone.updateWorldMatrix(true, true);
    const inv = _m2.copy(this.root.matrixWorld).invert();
    rootBone.traverse((b) => {
      if (!b.isBone) return;
      b.userData.restWorld = new THREE.Matrix4().multiplyMatrices(inv, b.matrixWorld);
      b.userData.restWorldQuat = new THREE.Quaternion();
      b.userData.restWorld.decompose(_v, b.userData.restWorldQuat, _s);
      b.userData.restPos = _v.clone();
      b.userData.restLocal = b.quaternion.clone();
    });
    // Which of its own axes an arm bone lies along (1 or 0 each), to stretch it that way only.
    for (const s of SIDES) for (const n of ['UpperArm', 'LowerArm']) {
      const { restWorldQuat } = this.bone(`${n}.${s}`).userData;
      const a = new THREE.Vector3(1, 0, 0).applyQuaternion(_q.copy(restWorldQuat).invert());
      this.bone(`${n}.${s}`).userData.along = a.multiply(a);
    }
    const P = (n) => this.bone(n).userData.restPos;
    const shoulder = P('UpperArm.R');
    this.dims = {
      shoulderW: Math.abs(shoulder.x),
      upper: P('UpperArm.R').distanceTo(P('LowerArm.R')),
      lower: P('LowerArm.R').distanceTo(P('Hand.R')),
      chestTop: new THREE.Vector3(0, shoulder.y, shoulder.z),
      eyes,
      dropToShoulders: eyes.y - shoulder.y,
    };
  }

  // ---------- the model ----------

  /** Its body has arrived. */
  _dress(model) {
    PS1.convert(model, this.local ? { snapScale: 0.35 } : {});
    const bones = {};
    let eyesMesh = null, wings = null;
    const skinned = [];
    model.traverse((o) => {
      if (o.isBone) { bones[o.name] = o; if (o.userData.name) bones[o.userData.name] = o; }
      if (o.isMesh) {
        o.frustumCulled = false;
        const name = o.userData.name || o.name;
        if (name.startsWith('Eyes')) eyesMesh = o;
        else if (name.startsWith('Wings')) wings = o;
        else skinned.push(o);
      }
    });
    this.bones = bones;
    this.root.add(model);
    model.updateWorldMatrix(true, true); // it's in its rest pose: measure it
    // Every part of an arm hangs from the shoulder itself, so that a stretched one doesn't skew the next.
    for (const s of SIDES) for (const n of ['LowerArm', 'Hand']) this.bone(`Shoulder.${s}`).attach(this.bone(`${n}.${s}`));
    const eyes = new THREE.Vector3(0, 1.636, -0.09);
    if (eyesMesh) {
      eyesMesh.geometry.computeBoundingBox();
      eyesMesh.geometry.boundingBox.getCenter(eyes);
      eyes.applyMatrix4(eyesMesh.matrixWorld).applyMatrix4(_m2.copy(this.root.matrixWorld).invert());
    }
    this._measure(this.bone('Hips'), eyes);
    this.hasLegs = SIDES.every((s) => this.bone(`UpperLeg.${s}`) && this.bone(`LowerLeg.${s}`) && this.bone(`Foot.${s}`));
    // A model whose robe hangs on strands of bones (Robe00_0 ...) gets cloth: other players only.
    this.robe = this.local ? null : RobeCloth.fromModel((n) => this.bone(n));
    if (this.robe) {
      const at = new THREE.Vector3(), q = new THREE.Quaternion(), from = this.dims.chestTop;
      this.robeBody = {
        at, q,   // where the body is now: chest top and facing, as _torso uses them
        target: (rest, out) => out.copy(rest).sub(from).applyQuaternion(q).add(at),
        groundY: (p) => this._groundY(p),
        frame: (b, pos, dir, side, restDir, restSide) => this._frame(b, pos, dir, side, restDir, restSide),
      };
    }

    if (this.local) {
      // First person: only the sleeves and hands.
      for (const m of [eyesMesh, wings]) if (m) m.visible = false;
      for (const mesh of skinned) {
        const arms = sleeves(mesh);
        if (arms) mesh.geometry = arms; else mesh.visible = false;
      }
    } else if (eyesMesh) {
      const between = new THREE.Group(); // where the eyes are, going with the head
      between.position.copy(eyes);
      this.root.add(between);
      this.root.updateWorldMatrix(true, true);
      this.bone('Head').attach(between);
      this.eyes = new Eyes(eyesMesh, between, wings);
      this.eyes.steady = this.steady;
    }
    if (this.layer !== null) this.root.traverse((o) => o.layers.set(this.layer));
  }

  // ---------- input ----------

  setPose(p) {
    const P = this.pose;
    if (p.head) { P.head.pos.copy(p.head.pos); P.head.quat.copy(p.head.quat); }
    for (const [key, s] of [['left', 'L'], ['right', 'R']]) {
      const h = p[key];
      if (!h) continue;
      P[s].quat.copy(h.quat);
      P[s].pos.copy(h.pos).sub(_v.copy(PALM_IN_GRIP).applyQuaternion(P[s].quat)); // palm -> grip pose
      P[s].grip = h.grip ?? 0; P[s].trigger = h.trigger ?? 0; P[s].thumb = h.thumb ?? 0;
      P[s].touching = !!h.touching;
    }
  }

  /** What's in its voice just now: {level: 0..1, mood: one of MOODS (net/tone.js), strength: 0..1, tone: -1..1}. */
  setVoice(v) { Object.assign(this.voice, v); }

  /** Somebody has hit it with a hammer. It hurts, for a moment, and that's all. */
  hurt() { this.eyes?.hurt(); }

  /** Did something this big (a hammer's head) touch it, its hood, body or arms, on the way from one point to another? */
  hitTest(from, to, size = 0.03) {
    if (!this.bones || !this.root.visible) return false;
    const steps = Math.max(1, Math.ceil(from.distanceTo(to) / 0.04));
    return BODY.some(([a, b, thick]) => {
      _line.set(this._spot(a, _v), this._spot(b, _w));
      for (let i = 0; i <= steps; i++) {
        const p = _u.lerpVectors(from, to, i / steps);
        if (_line.closestPointToPoint(p, true, _s).distanceTo(p) < thick + size) return true;
      }
      return false;
    });
  }
  _spot(at, out) {
    if (typeof at === 'string') return this.bone(at).getWorldPosition(out);
    const { pos, quat } = this.pose.head;
    return out.fromArray(at).applyQuaternion(quat).add(pos);
  }

  // ---------- per frame ----------

  update(dt) {
    if (!this.bones || !this.root.visible) return;
    const head = this.pose.head;

    // The body turns with your head, lazily: looking around doesn't swing the shoulders.
    const fwd = _v.set(0, 0, -1).applyQuaternion(head.quat);
    const up = _w.set(0, 1, 0).applyQuaternion(head.quat);
    const hx = fwd.x - up.x * fwd.y, hz = fwd.z - up.z * fwd.y;
    const headYaw = Math.atan2(-hx, -hz);
    if (this.bodyYaw === null) this.bodyYaw = headYaw;
    let diff = Math.atan2(Math.sin(headYaw - this.bodyYaw), Math.cos(headYaw - this.bodyYaw));
    if (Math.abs(diff) > 0.55) this.bodyYaw += diff - Math.sign(diff) * 0.55;
    diff = Math.atan2(Math.sin(headYaw - this.bodyYaw), Math.cos(headYaw - this.bodyYaw));
    this.bodyYaw += diff * Math.min(1, dt * 1.5);
    const bodyQ = new THREE.Quaternion().setFromAxisAngle(UP, this.bodyYaw);

    // The neck pivots behind and below the eyes; the shoulders hang from it.
    const neck = new THREE.Vector3(0, -0.1, 0.09).applyQuaternion(head.quat).add(head.pos);
    const chestTop = neck.clone().add(new THREE.Vector3(0, -Math.max(0.05, this.dims.dropToShoulders - 0.1), 0));
    if (!this.local) {
      this._torso(chestTop, bodyQ);
      if (this.robe) {
        this.robeBody.at.copy(chestTop); this.robeBody.q.copy(bodyQ);
        this.robe.update(dt, this.robeBody);
      }
    }
    for (const s of SIDES) this._arm(s, chestTop, bodyQ, dt);
    this.eyes?.update(dt, this.voice, this.dead);
  }

  /**
   * Torso and head of another player's figure: hung from the shoulders, turned with the body.
   * With the head low (walking on your hands keeps it about a metre up), the robe folds down
   * onto the ground instead of going through it: the hips squash, and the spine undoes the
   * squash so the chest, arms and head keep their shape.
   */
  _torso(chestTop, bodyQ) {
    const D = this.dims, head = this.pose.head;
    let fold = 1;
    for (const name of ['Hips', 'Spine', 'Chest', 'Neck']) {
      const b = this.bone(name);
      if (!b) continue;
      const pos = _v.copy(b.userData.restPos).sub(D.chestTop).applyQuaternion(bodyQ).add(chestTop);
      if (name === 'Hips' && !this.hasLegs) fold = this._fold(pos, b.userData.restPos.y);
      this._setWorld(b, pos, _q.copy(bodyQ).multiply(b.userData.restWorldQuat));
      const sy = name === 'Hips' ? fold : name === 'Spine' ? 1 / fold : 1;
      if (b.scale.y !== sy) { b.scale.set(1, sy, 1); b.updateMatrixWorld(true); }
    }
    if (this.hasLegs) this._legs(bodyQ);
    const hb = this.bone('Head');
    const hp = _v.copy(hb.userData.restPos).sub(D.eyes).applyQuaternion(head.quat).add(head.pos);
    this._setWorld(hb, hp, _q.copy(head.quat).multiply(hb.userData.restWorldQuat));
  }

  /**
   * Legs of a figure that has them: each foot is planted on the ground under its hip and the
   * knee bends forward (two-bone IK), so a low head (walking on your hands) reads as a crouch.
   * A taller player than the model gets legs up to 12% longer; past that (a jump) they hang straight.
   */
  _legs(bodyQ) {
    const inv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(bodyQ);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(bodyQ);
    for (const s of SIDES) {
      const ub = this.bone(`UpperLeg.${s}`), lb = this.bone(`LowerLeg.${s}`), fb = this.bone(`Foot.${s}`);
      const rH = ub.userData.restPos, rK = lb.userData.restPos, rA = fb.userData.restPos;
      ub.updateWorldMatrix(true, false);
      const H = new THREE.Vector3().setFromMatrixPosition(ub.matrixWorld).applyMatrix4(inv);
      // The ankle goes under the hip, as far out and forward of it as at rest, at its rest height.
      const A = new THREE.Vector3(rA.x - rH.x, 0, rA.z - rH.z).applyQuaternion(bodyQ).add(H);
      A.y = this._groundY(A) + rA.y;
      const toA = A.clone().sub(H);
      let c = toA.length();
      const sc = THREE.MathUtils.clamp(c / (rH.distanceTo(rK) + rK.distanceTo(rA)), 1, 1.12);
      if (ub.scale.x !== sc) { ub.scale.setScalar(sc); ub.updateMatrixWorld(true); }
      const L1 = rH.distanceTo(rK) * sc, L2 = rK.distanceTo(rA) * sc;
      if (c > L1 + L2 - 0.001) { A.copy(H).addScaledVector(toA, (L1 + L2 - 0.001) / c); c = L1 + L2 - 0.001; }
      c = Math.max(c, Math.abs(L1 - L2) + 0.05);
      const d = toA.normalize();
      // Knees forward and a little out.
      const perp = fwd.clone().addScaledVector(right, SIGN[s] * 0.15);
      perp.addScaledVector(d, -perp.dot(d));
      if (perp.lengthSq() < 1e-6) perp.copy(fwd);
      perp.normalize();
      const cosA = Math.min(1, Math.max(-1, (L1 * L1 + c * c - L2 * L2) / (2 * L1 * c)));
      const K = H.clone().addScaledVector(d, L1 * cosA).addScaledVector(perp, L1 * Math.sqrt(1 - cosA * cosA));
      const Af = H.clone().addScaledVector(d, c);
      const restX = new THREE.Vector3(1, 0, 0);
      this._frame(ub, H, K.clone().sub(H).normalize(), right, rK.clone().sub(rH).normalize(), restX);
      this._frame(lb, K, Af.clone().sub(K).normalize(), right, rA.clone().sub(rK).normalize(), restX);
      // Standing, the foot is flat and points where the body faces. As the shin tips back (knee
      // forward) the toes go down, then back under you when kneeling, sole up.
      const shin = Af.clone().sub(K).normalize();
      const tilt = THREE.MathUtils.clamp(Math.atan2(-shin.dot(fwd), -shin.y), 0, Math.PI / 2);
      const pitch = tilt * (0.4 + 1.6 * tilt / (Math.PI / 2));
      _q.setFromAxisAngle(right, -pitch).multiply(bodyQ).multiply(fb.userData.restWorldQuat);
      this._setWorld(fb, Af, _q);
    }
  }

  /** Ground height under a point in avatar space, in avatar space. */
  _groundY(p) {
    const w = _w.copy(p).applyMatrix4(this.root.matrixWorld);
    const g = PlayerAvatar.groundAt(w.x, w.z, w.y);
    const e = this.root.matrixWorld.elements;
    const sy = Math.hypot(e[4], e[5], e[6]) || 1;
    return p.y - (w.y - g) / sy;
  }

  /** How far the robe below the hips has to fold (1 = not at all) for its hem to stay on the ground. */
  _fold(hips, restHipsY) {
    if (restHipsY <= 0.05) return 1;
    const above = hips.y - this._groundY(hips);
    return THREE.MathUtils.clamp(above / restHipsY, 0.15, 1);
  }

  /** Two-bone arm: shoulder to the wrist under your controller, elbow bent the natural way. */
  _arm(s, chestTop, bodyQ, dt) {
    const D = this.dims, P = this.pose[s], x = SIGN[s];
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(bodyQ);
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(bodyQ);
    const S = chestTop.clone().addScaledVector(right, x * D.shoulderW);
    const W = WRIST_IN_GRIP[s].clone().applyQuaternion(P.quat).add(P.pos);
    // Which way the elbow bends: back along the forearm from the hand, pulled a little down and out.
    const forearm = new THREE.Vector3(0, 1, 0).applyQuaternion(P.quat);
    const perp = W.clone().addScaledVector(forearm, D.lower).multiplyScalar(0.6)
      .add(S.clone().lerp(W, 0.5).addScaledVector(UP, -0.3).addScaledVector(right, x * 0.22).addScaledVector(back, 0.12).multiplyScalar(0.4))
      .sub(S);
    const d = W.clone().sub(S).normalize();
    perp.addScaledVector(d, -perp.dot(d));

    if (this.local) this._clear(S, W, right, x);
    // Out of reach the arm stretches, and past that the shoulder comes forward to meet the hand.
    d.copy(W).sub(S);
    let c = d.length();
    const stretch = stretchFor(c / (D.upper + D.lower));
    const UPPER = D.upper * stretch, LOWER = D.lower * stretch, reach = (UPPER + LOWER) * 0.9999;
    if (c > reach) { S.addScaledVector(d, (c - reach) / c); c = reach; }
    c = Math.max(c, Math.abs(UPPER - LOWER) + 0.02);
    d.normalize();
    perp.addScaledVector(d, -perp.dot(d));
    if (perp.lengthSq() < 1e-6) perp.set(0, -1, 0).addScaledVector(d, d.y);
    perp.normalize();
    const cosA = Math.min(1, Math.max(-1, (UPPER * UPPER + c * c - LOWER * LOWER) / (2 * UPPER * c)));
    const sinA = Math.sqrt(1 - cosA * cosA);
    const E = S.clone().addScaledVector(d, UPPER * cosA).addScaledVector(perp, UPPER * sinA);

    const upperDir = E.clone().sub(S).normalize();
    const lowerDir = W.clone().sub(E).normalize();
    // Bend axis, perpendicular to the arm's plane: +Y for the right arm at rest, -Y for the left.
    const n = new THREE.Vector3().crossVectors(upperDir, lowerDir);
    if (n.lengthSq() < 1e-8) n.crossVectors(upperDir, perp);
    n.normalize();
    const restDir = new THREE.Vector3(x, 0, 0), restN = new THREE.Vector3(0, x, 0);

    // Hand frame from the grip: fingers along grip -Y, back of the hand toward grip +X (right) / -X (left).
    const fingerDir = new THREE.Vector3(0, -1, 0).applyQuaternion(P.quat);
    const backDir = new THREE.Vector3(x, 0, 0).applyQuaternion(P.quat);
    // The forearm rolls halfway with the hand, so the wrist doesn't twist like a sweet wrapper.
    const backOnFore = backDir.clone().addScaledVector(lowerDir, -backDir.dot(lowerDir));
    const nFore = n.clone();
    if (backOnFore.lengthSq() > 1e-6) {
      backOnFore.normalize();
      const ang = Math.atan2(_u.crossVectors(n, backOnFore).dot(lowerDir), n.dot(backOnFore));
      nFore.applyAxisAngle(lowerDir, ang * 0.5);
    }

    for (const n of ['UpperArm', 'LowerArm']) {
      const b = this.bone(`${n}.${s}`);
      b.scale.copy(b.userData.along).multiplyScalar(stretch - 1).addScalar(1);
    }
    const clav = chestTop.clone().addScaledVector(right, x * 0.03);
    this._frame(this.bone(`Shoulder.${s}`), clav, S.clone().sub(clav).normalize(), new THREE.Vector3(0, x, 0), restDir, restN);
    this._frame(this.bone(`UpperArm.${s}`), S, upperDir, n, restDir, restN);
    this._frame(this.bone(`LowerArm.${s}`), E, lowerDir, nFore, restDir, restN);
    this._frame(this.bone(`Hand.${s}`), W, fingerDir, backDir, restDir, UP);

    // Fingers: grip curls the last three, the trigger the index finger, a thumb resting on the
    // buttons curls the thumb. An open, flat hand while it's pressed against something.
    const C = this.curl[s];
    const flat = P.touching && P.grip < 0.5;
    C.grip = approach(C.grip, flat ? 0 : 0.12 + P.grip * 0.88, 18, dt);
    C.trigger = approach(C.trigger, flat ? 0 : 0.12 + P.trigger * 0.88, 18, dt);
    C.thumb = approach(C.thumb, flat ? 0 : P.thumb ? 1 : Math.max(P.grip, P.trigger) * 0.35, 14, dt);
    const fingerAxis = new THREE.Vector3(0, 0, -x); // rest-space axis that curls a finger toward the palm
    const amounts = { Index: C.trigger, Middle: C.grip, Ring: C.grip, Pinky: C.grip };
    const bend = [1.25, 1.5, 1.1];
    for (const [f, k] of Object.entries(amounts)) {
      for (let i = 0; i < 3; i++) this._curl(this.bone(`${f}${i + 1}.${s}`), fingerAxis, k * bend[i]);
    }
    // Resting on the buttons the thumb swings in along the side of the fingers and bends a little,
    // more over a closed fist. It turns about its own axes (from the rest pose), so it folds cleanly.
    const TA = this.thumbAxes?.[s] ?? this._thumbAxes(s);
    if (TA) {
      const k = C.thumb, g = Math.max(C.grip, C.trigger);
      this._turn(this.bone(`Thumb1.${s}`), TA.swing, 0.5 * k, TA.bend, 0.1 * k);
      this._curl(this.bone(`Thumb2.${s}`), TA.bend, (0.3 + 0.2 * g) * k);
      this._curl(this.bone(`Thumb3.${s}`), TA.bend, (0.25 + 0.2 * g) * k);
    }
  }

  /**
   * Reaching up and across, an arm would run right past your own eyes. You don't see your shoulder, so it
   * gives way: down, out, or wherever the arm already passes.
   */
  _clear(S, W, right, x) {
    const eye = this.pose.head.pos;
    for (let i = 0; i < 2; i++) { // moving one end turns the arm, so a second time gets it right
      const arm = _v.copy(W).sub(S);
      const t = THREE.MathUtils.clamp(_u.copy(eye).sub(S).dot(arm) / arm.lengthSq(), 0, 1);
      const off = arm.multiplyScalar(t).add(S).sub(eye), d = off.length();
      if (d >= CLEAR) return;
      off.addScaledVector(UP, -0.03).addScaledVector(right, x * 0.02).normalize();
      // Where the arm passes close to the hand, moving the shoulder is no help.
      S.addScaledVector(off, (CLEAR - d) * (t < 0.5 ? 1 / (1 - t) : 2 - 2 * THREE.MathUtils.smoothstep(t, 0.5, 1)));
    }
  }

  /**
   * Rest-space axes of a thumb: `bend` folds it toward its own pad, the way its knuckles hinge, and `swing` brings it
   * in beside the fingers. A thumb lies turned on its side: its nail faces up and out, about 55 degrees round from the
   * fingers' nails (the model's builder, av3_hand2.py, has it 0.55 up and 0.83 out), so its pad faces down and in
   * toward the fingers. Folded straight down like a finger, it bent sideways at its joints and looked twisted.
   */
  _thumbAxes(s) {
    this.thumbAxes ||= {};
    const P = (n) => this.bone(n)?.userData.restPos;
    const t0 = P(`Thumb1.${s}`), t2 = P(`Thumb3.${s}`), h = P(`Hand.${s}`), m = P(`Middle1.${s}`);
    if (!t0 || !t2 || !h || !m) return (this.thumbAxes[s] = null);
    const along = t2.clone().sub(t0).normalize();
    const fingers = m.clone().sub(h).normalize();
    const palm = new THREE.Vector3(0, -1, 0);                       // rest pose: palms down
    const out = new THREE.Vector3().crossVectors(along, palm).multiplyScalar(SIGN[s]).normalize(); // level, away from the fingers
    const pad = out.multiplyScalar(-0.83).addScaledVector(palm, 0.55).normalize();
    return (this.thumbAxes[s] = {
      bend: new THREE.Vector3().crossVectors(along, pad).normalize(),
      swing: new THREE.Vector3().crossVectors(along, fingers).normalize(),
    });
  }

  /** Turn a bone from its rest pose by two rotations about rest-space axes (first a, then b). */
  _turn(bone, axisA, a, axisB, b) {
    if (!bone) return;
    const W = bone.userData.restWorldQuat;
    _q.setFromAxisAngle(axisA, a).multiply(_q2.setFromAxisAngle(axisB, b));
    _q.premultiply(_q2.copy(W).invert()).multiply(W);
    bone.quaternion.copy(bone.userData.restLocal).multiply(_q);
    bone.updateMatrixWorld(true);
  }

  /** Place a bone at pos, pointing along dir with n as its bend axis, measured against its rest pose. */
  _frame(bone, pos, dir, n, restDir, restN) {
    if (!bone) return;
    const now = basis(dir, n, new THREE.Quaternion());
    const rest = basis(restDir, restN, new THREE.Quaternion());
    this._setWorld(bone, pos, now.multiply(rest.invert()).multiply(bone.userData.restWorldQuat));
  }

  /** Set a bone's transform from a pose in avatar space (world, with the avatar root at the origin). */
  _setWorld(bone, pos, quat) {
    const parent = bone.parent;
    parent.updateWorldMatrix(true, false);
    _m.compose(pos, quat, _s.set(1, 1, 1));
    _m.premultiply(this.root.matrixWorld);
    _m2.copy(parent.matrixWorld).invert().multiply(_m);
    _m2.decompose(bone.position, bone.quaternion, _s);
    bone.updateMatrixWorld(true);
  }

  _curl(bone, restAxis, angle) {
    if (!bone) return;
    _v.copy(restAxis).applyQuaternion(_q.copy(bone.userData.restWorldQuat).invert());
    bone.quaternion.copy(bone.userData.restLocal).multiply(_q.setFromAxisAngle(_v, angle));
    bone.updateMatrixWorld(true);
  }

  dispose() {
    this.disposed = true;
    this.root.removeFromParent();
  }
}
