// Things you throw into the campfire to choose what happens next: a big log for full nights,
// a bundle of sticks for short ones, and (once you've got past the first night) a little twig
// doll to carry on from where you got to. They fly, bounce off the ground, stumps and logs, and
// if they land in the fire pit they burn and the choice is made.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { Grabbable } from './items.js';
import { tex } from '../levels/common.js';
import { log as logGeo, between } from '../levels/build.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _near = [];
const GRAVITY = 9.81;

function barkMats() {
  const side = PS1.material({ map: tex('camp/Firewood', 1, 1, 'Bark'), color: 0xd9c8b0 });
  const end = PS1.material({ map: tex('cabin/LogEnd', 1, 1, 'Planks'), color: 0xe8d6b8 });
  return { side, end };
}

/** One firewood log, lying along local X. */
function makeLog(len, r) {
  const { side, end } = barkMats();
  const parts = logGeo(r, len, { tile: 0.5, radial: 9 });
  const g = new THREE.Group();
  const rot = new THREE.Matrix4().makeRotationZ(Math.PI / 2);
  const s = new THREE.Mesh(parts.side.applyMatrix4(rot), side);
  const c = new THREE.Mesh(parts.caps.applyMatrix4(rot), end);
  g.add(s, c);
  return { object: g, materials: [side, end] };
}

/** A bundle of thin sticks tied with twine, lying along local X. */
function makeSticks(len) {
  const { side, end } = barkMats();
  const sides = [], caps = [];
  const spots = [[0, 0], [0.034, 0.012], [-0.03, 0.016], [0.012, 0.042], [-0.016, -0.03], [0.03, -0.026], [-0.036, -0.012]];
  spots.forEach(([y, z], i) => {
    const r = 0.014 + (i % 3) * 0.003, l = len * (0.86 + (i % 4) * 0.05);
    const p = logGeo(r, l, { tile: 0.4, radial: 5 });
    const m = new THREE.Matrix4().makeRotationZ(Math.PI / 2 + (i - 3) * 0.03).setPosition((i % 2 ? 0.02 : -0.02), y, z);
    sides.push(p.side.applyMatrix4(m).toNonIndexed());
    caps.push(p.caps.applyMatrix4(m).toNonIndexed());
  });
  const twine = PS1.material({ color: 0x6b5a3a });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(mergeGeometries(sides), side), new THREE.Mesh(mergeGeometries(caps), end));
  for (const x of [-len * 0.25, len * 0.25]) {
    const t = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.008, 4, 10).rotateY(Math.PI / 2), twine);
    t.position.x = x;
    g.add(t);
  }
  return { object: g, materials: [side, end, twine] };
}

/**
 * A twig doll lying on its back along local X (head at +X): a stick body and legs, a crossbar
 * for arms, a head bound in twine, and a rag of stained cloth tied round its middle.
 */
function makeDoll() {
  const { side, end } = barkMats();
  const sides = [], caps = [];
  const stick = (a, b, r) => {
    const { matrix, length } = between(a, b);
    const p = logGeo(r, length, { tile: 0.3, radial: 5 });
    sides.push(p.side.applyMatrix4(matrix).toNonIndexed());
    caps.push(p.caps.applyMatrix4(matrix).toNonIndexed());
  };
  stick([-0.05, 0, 0], [0.15, 0, 0], 0.011);                 // body, up into the head
  stick([0.075, 0.004, -0.1], [0.06, 0.004, 0.1], 0.008);    // arms, a little crooked
  stick([-0.03, 0, -0.012], [-0.19, 0.002, -0.05], 0.008);   // legs
  stick([-0.03, 0, 0.012], [-0.18, -0.002, 0.045], 0.008);
  for (const s of [-1, 1]) stick([0.07, 0.004, s * 0.08], [0.045, 0.004, s * 0.115], 0.005); // twig fingers
  const twine = PS1.material({ color: 0x5e4c32 });
  const cloth = PS1.material({ color: 0xb9ae96, side: THREE.DoubleSide });
  const stain = PS1.material({ color: 0x4a2a22 });
  const g = new THREE.Group();
  const doll = new THREE.Group(); // built small, shown a size bigger (the offering resets its own scale)
  doll.scale.setScalar(DOLL_SCALE);
  g.add(doll);
  doll.add(new THREE.Mesh(mergeGeometries(sides), side), new THREE.Mesh(mergeGeometries(caps), end));
  // The head: a knot of twine, wound round and round.
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 5), twine);
  head.position.x = 0.15;
  head.scale.set(1.15, 0.9, 0.95);
  doll.add(head);
  for (const [x, r] of [[0.075, 0.018], [0.118, 0.016]]) { // bindings at the arms and neck
    const t = new THREE.Mesh(new THREE.TorusGeometry(r, 0.005, 4, 8).rotateY(Math.PI / 2), twine);
    t.position.x = x;
    doll.add(t);
  }
  // A rag skirt from the waist down, and a dark smear on it.
  const rag = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.05, 0.1, 6, 1, true).rotateZ(Math.PI / 2), cloth);
  rag.position.x = 0.0;
  doll.add(rag);
  const smear = new THREE.Mesh(new THREE.CircleGeometry(0.016, 5), stain);
  smear.position.set(-0.01, 0.036, 0.006);
  smear.rotation.set(-Math.PI / 2 + 0.35, 0, 0.6);
  doll.add(smear);
  return { object: g, materials: [side, end, twine, cloth, stain] };
}

const DOLL_SCALE = 1.35;

const SHAPES = {
  log: { make: () => makeLog(0.62, 0.085), halfLength: 0.31, radius: 0.085 },
  sticks: { make: () => makeSticks(0.55), halfLength: 0.275, radius: 0.05 },
  doll: { make: makeDoll, halfLength: 0.19 * DOLL_SCALE, radius: 0.035 * DOLL_SCALE },
};

export class Offering extends Grabbable {
  /**
   * @param {THREE.Object3D} parent
   * @param {'full'|'short'|'carry'} option   what burning it chooses
   * @param {'log'|'sticks'|'doll'} shape
   */
  constructor(parent, option, shape) {
    const kind = SHAPES[shape] || SHAPES.sticks;
    const made = kind.make();
    parent.add(made.object);
    super(made.object, 'offering');
    this.option = option;
    this.shape = shape;
    this.materials = made.materials;
    this.halfLength = kind.halfLength;
    this.radius = kind.radius;
    this.restHeight = this.radius;
    this.grabRadius = 0.2;
    this.home = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
    this.angular = new THREE.Vector3();
    this.idle = 0;
    this.burning = -1;   // seconds spent in the fire (-1 = not burning)
    this.landed = true;
  }

  setHome(position, yaw = 0) {
    this.home.position.copy(position);
    this.home.quaternion.setFromEuler(new THREE.Euler(0, yaw, 0));
    this.goHome();
  }

  goHome() {
    this.object.position.copy(this.home.position);
    this.object.quaternion.copy(this.home.quaternion);
    this.object.scale.setScalar(1);
    this.object.visible = true;
    this.velocity.set(0, 0, 0);
    this.angular.set(0, 0, 0);
    this.resting = true;
    this.idle = 0;
    this.burning = -1;
    for (const m of this.materials) m.color.copy(m.userData.base ||= m.color.clone());
  }

  /** Distance from a point to the log's axis, so you can grab it anywhere along it. */
  distanceTo(point) {
    const local = this.object.worldToLocal(_v.copy(point));
    local.x = Math.max(0, Math.abs(local.x) - this.halfLength);
    return local.length();
  }

  /** Thrown or dropped. */
  release(velocity) {
    this.velocity.copy(velocity);
    // Tumble in the direction of the throw.
    const speed = velocity.length();
    this.angular.set(-velocity.z, 0, velocity.x).normalize().multiplyScalar(Math.min(14, speed * 2.5));
    this.angular.y = (Math.random() - 0.5) * 4;
    this.resting = false;
    this.landed = false;
    this.idle = 0;
  }

  /**
   * Physics for a loose offering. colliders: the level's collision world.
   * fire: {position, radius, height} of the pit. Returns 'burn' when it lands in the fire.
   */
  step(dt, world, fire, sfx) {
    if (this.heldBy) { this.idle = 0; return null; }
    if (this.burning >= 0) return this._burn(dt, fire);

    if (!this.resting) {
      this.velocity.y -= GRAVITY * dt;
      this.object.position.addScaledVector(this.velocity, dt);
      if (this.angular.lengthSq() > 1e-4) {
        _q.setFromAxisAngle(_n.copy(this.angular).normalize(), this.angular.length() * dt);
        this.object.quaternion.premultiply(_q);
      }
      // In the pit?
      const p = this.object.position;
      if (Math.hypot(p.x - fire.position.x, p.z - fire.position.z) < fire.radius && p.y < fire.height) {
        this.burning = 0;
        return 'burn';
      }
      // Bounce off whatever it hits, the ground too. The stones round the fire don't keep it out.
      let hit = false;
      for (const c of world.gather(p, p, this.radius, _near)) {
        if (!c.enabled || c.owner === 'fire-ring') continue;
        const depth = c.penetration(p, this.radius, _n);
        if (depth <= 0) continue;
        p.addScaledVector(_n, depth);
        const into = this.velocity.dot(_n);
        if (into < 0) {
          if (into < -1.6 && !this.landed) sfx?.play('item_land', p, { volume: Math.min(1, -into / 6) });
          this.velocity.addScaledVector(_n, -into * 1.35); // a dull bounce
          this.velocity.multiplyScalar(0.55);
          this.angular.multiplyScalar(0.5);
          hit = true;
        }
      }
      if (hit && this.velocity.length() < 0.6) this._settle();
      if (p.y < -5 || Math.hypot(p.x, p.z) > 45) this.goHome(); // thrown into the woods: it finds its way back
    } else {
      // Left lying somewhere other than its spot for a while: put it back.
      this.idle += dt;
      if (this.idle > 14 && this.object.position.distanceTo(this.home.position) > 0.4) this.goHome();
    }
    return null;
  }

  _settle() {
    this.resting = true;
    this.landed = true;
    this.velocity.set(0, 0, 0);
    this.angular.set(0, 0, 0);
    // Lie down along its length, keeping its heading.
    const fwd = _v.set(1, 0, 0).applyQuaternion(this.object.quaternion);
    const yaw = Math.atan2(-fwd.z, fwd.x);
    this.object.quaternion.setFromEuler(new THREE.Euler(0, yaw, 0));
  }

  /** Slides into the middle of the pit, blackens and crumbles. Returns 'gone' when it's ash. */
  _burn(dt, fire) {
    this.burning += dt;
    const p = this.object.position, u = Math.min(1, this.burning / 3.5);
    _v.copy(fire.position).setY(0.16);
    p.lerp(_v, Math.min(1, dt * 3));
    this.object.quaternion.slerp(_q.setFromEuler(new THREE.Euler(0, this.object.rotation.y, 0)), Math.min(1, dt * 3));
    for (const m of this.materials) m.color.copy(m.userData.base ||= m.color.clone()).multiplyScalar(1 - u * 0.85);
    if (this.burning > 3.5) {
      const k = Math.max(0, 1 - (this.burning - 3.5) / 2);
      this.object.scale.set(1, k, k);
      if (k <= 0) { this.object.visible = false; return 'gone'; }
    }
    return null;
  }
}
