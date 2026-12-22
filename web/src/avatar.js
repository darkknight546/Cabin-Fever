// The player character: a floating, tattered cloak with a dark hollow for a face, two glowing eyes
// in it, a torn robe for a body and gaunt ash-grey hands with two fingers and a thumb (the art
// thread's assets/models/avatar.json). No legs, like a Gorilla Tag body: the lower robe is cloth
// (robe.js) that swings and trails as the figure moves and drags and folds on the ground.
//
// One class draws both you and the other players:
//   new PlayerAvatar(parent, { local: true })   your own arms and hands only (the camera is inside
//                                               the hood, so the rest is cut away)
//   new PlayerAvatar(parent)                    another player: the whole figure, with eyes in the
//                                               dark of the hood that glow and widen while they talk
//   new PlayerAvatar(parent, { layer: 3 })      drawn only by cameras that see that layer (the
//                                               mirror at the campfire shows you this way)
// Each frame: setPose({ head: {pos, quat}, left: {pos, quat, grip, trigger, thumb, touching},
// right: {...} }) with world-space poses, setVoiceLevel(0..1), update(dt). A hand's pos is the
// game's hand point, the middle of the palm (what player.js and the network use); its quat is
// the WebXR grip orientation.
//
// Bones (T-pose, facing -Z, palms down, thumbs forward): Hips, Spine, Chest, Neck, Head,
// Shoulder/UpperArm/LowerArm/Hand .L/.R, Thumb1-3/Index1-3/Middle1-3/Ring1-3/Pinky1-3 .L/.R,
// and, when the model has legs, UpperLeg/LowerLeg/Foot .L/.R under Hips (feet planted by _legs).
// The arm solver works from each bone's rest pose, so it doesn't care how the bones are rolled.
// Until the model has loaded, a stand-in of rigid pieces hangs on a skeleton of the same names.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import * as PS1 from './ps1.js';
import { RobeCloth } from './robe.js';

const SIDES = ['L', 'R'];
const SIGN = { L: -1, R: 1 };          // the character's left is -X (it faces -Z)
// The game's hand point (the palm) in WebXR grip space: a little in front of the grip origin.
export const PALM_IN_GRIP = new THREE.Vector3(0, -0.01, -0.03);
// Where the wrist sits in WebXR grip space (origin = middle of the fist; +Y runs up the forearm).
const WRIST_IN_GRIP = { L: new THREE.Vector3(-0.01, 0.075, 0.015), R: new THREE.Vector3(0.01, 0.075, 0.015) };
const ARM_BONES = /^(Shoulder|UpperArm|LowerArm|Hand|Thumb|Index|Middle|Ring|Pinky)/;
// Stand-in skeleton (same proportions as the model).
const STANDIN = { shoulderY: 1.415, shoulderW: 0.165, upper: 0.28, lower: 0.26, palm: 0.09 };
const FINGERS = {
  Index: [-0.027, [0.046, 0.028, 0.022], 0.0175],
  Middle: [-0.008, [0.05, 0.031, 0.023], 0.018],
  Ring: [0.011, [0.047, 0.029, 0.022], 0.0172],
  Pinky: [0.028, [0.037, 0.023, 0.02], 0.0155],
};
const THUMB_LENS = [0.036, 0.031, 0.026];
const THUMB_DIR = new THREE.Vector3(0.55, -0.12, -0.83).normalize(); // right hand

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

const approach = (v, target, rate, dt) => v + (target - v) * Math.min(1, rate * dt);

let modelPromise = null;
function loadModel() {
  modelPromise ||= new Promise((resolve) => {
    const loader = new GLTFLoader();
    const next = (urls) => {
      if (!urls.length) { resolve(null); return; }
      loader.load(urls[0], resolve, undefined, () => next(urls.slice(1)));
    };
    next(['assets/models/avatar.json', 'assets/models/avatar.glb']);
  });
  return modelPromise;
}

export class PlayerAvatar {
  /** Height of the ground under a world point. main.js points it at the current level. */
  static groundAt = () => 0;

  constructor(parent, { local = false, layer = null } = {}) {
    this.local = local;
    this.layer = layer;
    this.root = new THREE.Group();
    this.root.name = local ? 'avatar-local' : 'avatar';
    parent.add(this.root);
    this.voice = 0;
    this.voiceShown = 0;
    this.blink = 0; this.nextBlink = 2 + Math.random() * 3;
    this.bodyYaw = null;
    this.pose = {
      head: { pos: new THREE.Vector3(0, 1.6, 0), quat: new THREE.Quaternion() },
      L: { pos: new THREE.Vector3(-0.25, 0.9, -0.2), quat: new THREE.Quaternion(), grip: 0, trigger: 0, thumb: 0, touching: false },
      R: { pos: new THREE.Vector3(0.25, 0.9, -0.2), quat: new THREE.Quaternion(), grip: 0, trigger: 0, thumb: 0, touching: false },
    };
    this.curl = { L: { grip: 0.1, trigger: 0.1, thumb: 0 }, R: { grip: 0.1, trigger: 0.1, thumb: 0 } };
    this.eyes = null;
    this._buildStandin();
    this.ready = loadModel().then((gltf) => { if (gltf && !this.disposed) this._useModel(gltf); return this; });
  }

  set visible(v) { this.root.visible = v; }
  get visible() { return this.root.visible; }

  bone(name) { return this.bones[name] || this.bones[name.replace('.', '')]; }

  // ---------- rest pose ----------

  /** Record each bone's rest (T-pose) transform and the body measurements the solver needs. */
  _measure(rootBone, eyes) {
    this.thumbAxes = null;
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

  // ---------- stand-in ----------

  _bone(name, parent, pos, dir) {
    const b = new THREE.Bone();
    b.name = name;
    const q = new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize());
    const world = new THREE.Matrix4().compose(pos, q, new THREE.Vector3(1, 1, 1));
    b.userData.buildWorld = world;
    if (parent) {
      new THREE.Matrix4().copy(parent.userData.buildWorld).invert().multiply(world).decompose(b.position, b.quaternion, b.scale);
      parent.add(b);
    } else {
      world.decompose(b.position, b.quaternion, b.scale);
    }
    this.bones[name] = b;
    return b;
  }

  _buildStandin() {
    this.bones = {};
    const D = STANDIN, Y = D.shoulderY;
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const hips = this._bone('Hips', null, V(0, 0.95, 0), V(0, 1, 0));
    const spine = this._bone('Spine', hips, V(0, 1.08, 0), V(0, 1, 0));
    const chest = this._bone('Chest', spine, V(0, 1.25, 0), V(0, 1, 0));
    const neck = this._bone('Neck', chest, V(0, 1.45, 0), V(0, 1, 0));
    this._bone('Head', neck, V(0, 1.55, 0), V(0, 1, 0));
    const wx = D.shoulderW + D.upper + D.lower;
    for (const s of SIDES) {
      const x = SIGN[s];
      const sh = this._bone(`Shoulder.${s}`, chest, V(x * 0.03, Y, 0), V(x, 0, 0));
      const ua = this._bone(`UpperArm.${s}`, sh, V(x * D.shoulderW, Y, 0), V(x, 0, 0));
      const la = this._bone(`LowerArm.${s}`, ua, V(x * (D.shoulderW + D.upper), Y, 0), V(x, 0, 0));
      const hand = this._bone(`Hand.${s}`, la, V(x * wx, Y, 0), V(x, 0, 0));
      for (const [f, [z, lens]] of Object.entries(FINGERS)) {
        let parent = hand, px = wx + D.palm;
        lens.forEach((len, i) => { parent = this._bone(`${f}${i + 1}.${s}`, parent, V(x * px, Y, z), V(x, 0, 0)); px += len; });
      }
      const tdir = THUMB_DIR.clone().multiply(V(x, 1, 1));
      let parent = hand;
      const p = V(x * (wx + 0.022), Y - 0.005, -0.026);
      for (let i = 0; i < 3; i++) { parent = this._bone(`Thumb${i + 1}.${s}`, parent, p.clone(), tdir); p.addScaledVector(tdir, THUMB_LENS[i]); }
    }
    this.root.add(hips);
    this.standin = hips;

    // Rigid pieces: dark sackcloth sleeves and pale hands, built in rest-pose world space and
    // then moved onto their bones.
    const cloth = PS1.material({ color: 0x4a3c2e, snapScale: this.local ? 0 : 1, side: THREE.DoubleSide });
    const skin = PS1.material({ color: 0xc8b8a6, snapScale: this.local ? 0 : 1 });
    const put = (name, geo, mat) => {
      geo.applyMatrix4(_m2.copy(this.bones[name].userData.buildWorld).invert());
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      this.bones[name].add(mesh);
    };
    const along = (x0, len, r0, r1, side) => new THREE.CylinderGeometry(r1, r0, len, 8, 1, true)
      .rotateZ(-Math.PI / 2).translate(x0 + len / 2, Y, 0).scale(side, 1, 1);
    for (const s of SIDES) {
      const x = SIGN[s];
      put(`UpperArm.${s}`, along(D.shoulderW - 0.02, D.upper + 0.03, 0.068, 0.06, x), cloth);
      put(`LowerArm.${s}`, along(D.shoulderW + D.upper - 0.01, D.lower + 0.015, 0.06, 0.07, x), cloth);
      put(`Hand.${s}`, new THREE.BoxGeometry(D.palm, 0.028, 0.072).translate(x * (wx + D.palm / 2), Y, 0), skin);
      for (const [f, [z, lens, w]] of Object.entries(FINGERS)) {
        let px = wx + D.palm;
        lens.forEach((len, i) => { put(`${f}${i + 1}.${s}`, new THREE.BoxGeometry(len, w * 0.85, w).translate(x * (px + len / 2), Y, z), skin); px += len; });
      }
      const tdir = THUMB_DIR.clone().multiply(new THREE.Vector3(x, 1, 1));
      const p = new THREE.Vector3(x * (wx + 0.022), Y - 0.005, -0.026);
      for (let i = 0; i < 3; i++) {
        const g = new THREE.BoxGeometry(THUMB_LENS[i], 0.017, 0.019).translate(THUMB_LENS[i] / 2, 0, 0)
          .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), tdir)).translate(p.x, p.y, p.z);
        put(`Thumb${i + 1}.${s}`, g, skin);
        p.addScaledVector(tdir, THUMB_LENS[i]);
      }
    }
    if (!this.local) {
      // A plain robe and hood until the real figure loads.
      const robe = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.34, 1, 10, 1, true).translate(0, -0.5, 0), cloth);
      robe.frustumCulled = false;
      this.standinRobe = robe;
      this.root.add(robe);
      put('Head', new THREE.SphereGeometry(0.14, 10, 8).translate(0, 1.6, 0.02), cloth);
    }
    this._measure(hips, new THREE.Vector3(0, 1.636, -0.09));
    this._applyLayer();
  }

  /** Put every part on this avatar's layer, if it has one. */
  _applyLayer() {
    if (this.layer === null) return;
    this.root.traverse((o) => o.layers.set(this.layer));
  }

  // ---------- the real model ----------

  _useModel(gltf) {
    const model = SkeletonUtils.clone(gltf.scene);
    PS1.convert(model, this.local ? { snapScale: 0 } : {});
    const bones = {};
    let eyesMesh = null;
    const skinned = [];
    model.traverse((o) => {
      if (o.isBone) { bones[o.name] = o; if (o.userData.name) bones[o.userData.name] = o; }
      if (o.isMesh) {
        o.frustumCulled = false;
        if ((o.userData.name || o.name).startsWith('Eyes') || o.material?.name === 'Eyes') eyesMesh = o;
        else skinned.push(o);
      }
    });
    if (!bones.Hips || !(bones['UpperArm.R'] || bones.UpperArmR)) { console.warn('avatar: bones not found'); return; }

    // Swap: drop the stand-in, measure the model in its rest pose.
    this.standin.removeFromParent();
    this.standinRobe?.removeFromParent();
    this.standin.traverse((o) => o.geometry?.dispose?.());
    this.standinRobe?.geometry.dispose();
    this.standinRobe = null;
    this.bones = bones;
    this.root.add(model);
    model.updateWorldMatrix(true, true);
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
      // First person: keep only what's skinned to the arms (sleeves and hands).
      if (eyesMesh) eyesMesh.visible = false;
      for (const mesh of skinned) this._keepArms(mesh);
    } else if (eyesMesh) {
      const dict = eyesMesh.morphTargetDictionary || {};
      this.eyes = { mesh: eyesMesh, wide: dict.Wide, narrow: dict.Narrow, mat: eyesMesh.material };
      eyesMesh.material.emissiveIntensity = 0.6;
    }
    this._applyLayer();
    this.modelLoaded = true;
  }

  /** Cut a skinned mesh down to the triangles that move only with the arm bones. */
  _keepArms(mesh) {
    const geo = mesh.geometry.clone();
    const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
    if (!si || !sw || !mesh.skeleton) { mesh.visible = false; return; }
    const armBone = mesh.skeleton.bones.map(b => ARM_BONES.test(b.userData.name || b.name));
    const keep = new Uint8Array(si.count);
    for (let i = 0; i < si.count; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (armBone[si.getComponent(i, k)]) w += sw.getComponent(i, k);
      keep[i] = w > 0.99 ? 1 : 0;
    }
    const src = geo.index ? geo.index.array : Array.from({ length: si.count }, (_, i) => i);
    const out = [];
    for (let i = 0; i < src.length; i += 3) {
      if (keep[src[i]] && keep[src[i + 1]] && keep[src[i + 2]]) out.push(src[i], src[i + 1], src[i + 2]);
    }
    geo.setIndex(out);
    mesh.geometry = geo;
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

  setVoiceLevel(v) { this.voice = Math.max(0, Math.min(1, v || 0)); }

  // ---------- per frame ----------

  update(dt) {
    if (!this.root.visible) return;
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
    if (!this.local) this._face(dt);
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
    if (this.standinRobe) {
      this.standinRobe.position.copy(chestTop);
      this.standinRobe.quaternion.copy(bodyQ);
      this.standinRobe.scale.set(1, Math.max(0.3, chestTop.y - this._groundY(chestTop) - 0.02), 1);
    }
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
    const g = PlayerAvatar.groundAt(w.x, w.z);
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
    const UPPER = D.upper, LOWER = D.lower;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(bodyQ);
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(bodyQ);
    // The stand-in's shoulder sits 2 cm back; a model's sits where its rest pose has it (moving it
    // would pull the sleeve away from the hoodie and fold the cloth at the seam).
    const S = chestTop.clone().addScaledVector(right, x * D.shoulderW).addScaledVector(back, this.modelLoaded ? 0 : 0.02);
    const W = WRIST_IN_GRIP[s].clone().applyQuaternion(P.quat).add(P.pos);
    // Out of reach: the shoulder comes forward to meet the hand (out of sight on your own body).
    const reach = UPPER + LOWER - 0.002;
    const toW = W.clone().sub(S);
    let c = toW.length();
    if (c > reach) { S.addScaledVector(toW, (c - reach) / c); c = reach; }
    c = Math.max(c, Math.abs(UPPER - LOWER) + 0.02);
    const d = toW.copy(W).sub(S).normalize();

    // Elbow hint: back along the forearm from the hand, pulled a little down and out.
    const forearm = new THREE.Vector3(0, 1, 0).applyQuaternion(P.quat);
    const pole = W.clone().addScaledVector(forearm, LOWER).multiplyScalar(0.6)
      .add(S.clone().lerp(W, 0.5).addScaledVector(UP, -0.3).addScaledVector(right, x * 0.22).addScaledVector(back, 0.12).multiplyScalar(0.4));
    const perp = pole.sub(S);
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

  /** Rest-space axes of a thumb: `bend` folds it toward the palm, `swing` brings it in beside the fingers. */
  _thumbAxes(s) {
    this.thumbAxes ||= {};
    const P = (n) => this.bone(n)?.userData.restPos;
    const t0 = P(`Thumb1.${s}`), t2 = P(`Thumb3.${s}`), h = P(`Hand.${s}`), m = P(`Middle1.${s}`);
    if (!t0 || !t2 || !h || !m) return (this.thumbAxes[s] = null);
    const along = t2.clone().sub(t0).normalize();
    const fingers = m.clone().sub(h).normalize();
    const palm = new THREE.Vector3(0, -1, 0);                       // rest pose: palms down
    return (this.thumbAxes[s] = {
      bend: new THREE.Vector3().crossVectors(along, palm).normalize(),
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

  _face(dt) {
    // The eyes glow brighter and open wider while they speak; a slow blink now and then.
    this.voiceShown = approach(this.voiceShown, this.voice, this.voice > this.voiceShown ? 25 : 6, dt);
    this.nextBlink -= dt;
    if (this.nextBlink <= 0) { this.blink = 0.15; this.nextBlink = 2.5 + Math.random() * 4; }
    this.blink = Math.max(0, this.blink - dt);
    const e = this.eyes;
    if (!e) return;
    const v = this.voiceShown;
    const inf = e.mesh.morphTargetInfluences;
    if (inf) {
      if (e.wide !== undefined) inf[e.wide] = v;
      if (e.narrow !== undefined) inf[e.narrow] = this.blink > 0 ? 1 : 0;
    }
    e.mat.emissiveIntensity = 0.6 + v * 1.2;
  }

  dispose() {
    this.disposed = true;
    this.root.removeFromParent();
  }
}
