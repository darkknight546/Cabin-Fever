// A stand-in for other players until the real cloaked avatar (src/avatar.js) is in:
// a hooded, cloaked figure with two eyes in the dark of the hood, and two hands.
// Same interface as PlayerAvatar: setPose, setVoiceLevel, update, dispose.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0);

let mats = null;
function materials() {
  if (mats) return mats;
  mats = {
    cloak: PS1.material({ color: 0x1d1b1a }),
    hood: PS1.material({ color: 0x26221f }),
    skin: PS1.material({ color: 0x8c7b6c }),
    sleeve: PS1.material({ color: 0x1a1817 }),
    void: new THREE.MeshBasicMaterial({ color: 0x020202 }),
  };
  return mats;
}

export class PlaceholderAvatar {
  constructor(parent, { local = false } = {}) {
    const m = materials();
    this.root = new THREE.Group();
    parent.add(this.root);

    // Head: the hood, a dark face hole and two eyes. The body hangs below it.
    this.head = new THREE.Group();
    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.16, 9, 7), m.hood);
    hood.scale.set(1, 1.15, 1.1);
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.115, 8, 6), m.void);
    face.position.set(0, -0.01, -0.09);
    face.scale.set(1, 1.1, 0.6);
    this.eyeMat = new THREE.MeshBasicMaterial({ color: 0xd8d2c0 });
    this.eyes = [-0.04, 0.04].map((x) => {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.014, 6, 4), this.eyeMat);
      e.position.set(x, 0.0, -0.16);
      this.head.add(e);
      return e;
    });
    this.head.add(hood, face);

    this.body = new THREE.Group();
    const cloak = new THREE.Mesh(new THREE.ConeGeometry(0.36, 1.2, 8, 2, true), m.cloak);
    cloak.position.y = -0.62;
    cloak.material.side = THREE.DoubleSide;
    const shoulders = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), m.cloak);
    shoulders.position.y = -0.2;
    shoulders.scale.set(1.2, 0.6, 0.9);
    this.body.add(cloak, shoulders);

    const hand = () => {
      const g = new THREE.Group();
      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.03, 0.09), m.skin);
      const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.025, 0.06), m.skin);
      fingers.position.set(0, 0, -0.07);
      g.add(palm, fingers);
      g.userData.fingers = fingers;
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 1, 6, 1, true), m.sleeve);
      arm.material.side = THREE.DoubleSide;
      this.root.add(arm);
      g.userData.arm = arm;
      this.root.add(g);
      return g;
    };
    this.left = hand();
    this.right = hand();
    this.root.add(this.head, this.body);
    // Your own avatar would only show arms; this stand-in is only used for other players.
    this.local = local;
    this.voice = 0;
    this.blink = 0;
  }

  setPose(p) {
    this.head.position.copy(p.head.pos);
    this.head.quaternion.copy(p.head.quat);
    // The body hangs under the head, turned the way the head faces (yaw only).
    _e.setFromQuaternion(_q.copy(p.head.quat), 'YXZ');
    this.body.position.copy(p.head.pos);
    this.body.rotation.set(0, _e.y, 0);
    for (const [g, h, side] of [[this.left, p.left, -1], [this.right, p.right, 1]]) {
      g.position.copy(h.pos);
      g.quaternion.copy(h.quat);
      g.userData.fingers.rotation.x = -(h.grip || 0) * 1.2; // curl with the grip
      // Sleeve from the shoulder to the wrist.
      const shoulder = _v.set(side * 0.2, -0.25, 0).applyEuler(this.body.rotation).add(this.body.position);
      const wrist = _w.copy(h.pos);
      const arm = g.userData.arm;
      const len = shoulder.distanceTo(wrist);
      arm.position.copy(shoulder).add(wrist).multiplyScalar(0.5);
      arm.scale.set(1, Math.max(0.05, len), 1);
      arm.quaternion.setFromUnitVectors(UP, wrist.sub(shoulder).normalize());
    }
  }

  setVoiceLevel(v) { this.voice = Math.max(0, Math.min(1, v || 0)); }

  update(dt) {
    // Eyes widen and brighten as they speak, and blink now and then.
    this.blink -= dt;
    if (this.blink < -4 - Math.random() * 3) this.blink = 0.12;
    const open = this.blink > 0 ? 0.15 : 1;
    const s = 1 + this.voice * 0.9;
    for (const e of this.eyes) e.scale.set(s, s * open, s);
    const c = 0.75 + this.voice * 0.25;
    this.eyeMat.color.setRGB(0.85 * c + this.voice * 0.15, 0.82 * c, 0.75 * c);
  }

  set visible(v) { this.root.visible = v; }
  get visible() { return this.root.visible; }

  dispose() {
    this.root.parent?.remove(this.root);
    this.root.traverse((o) => o.geometry?.dispose());
  }
}
