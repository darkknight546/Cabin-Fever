// Things you can pick up: planks and hammers. (The big flashlight is one too: flashlight.js.)
//
// What you see is what counts. Your hand takes hold of what it touches, a plank is solid in exactly
// its own shape, and the hammer stops at whatever its head comes down on. A plank on a window has a
// nail started in each end, sticking out: hit it there with the hammer's face and that nail goes in. The
// other end of its head is the claw: get that under a nail and lever, and out it comes (cabin.js).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as PS1 from '../ps1.js';
import { tex } from '../levels/common.js';
import { BoxCollider } from '../collision.js';

export const BOARD_SIZE = { w: 1.15, h: 0.16, d: 0.04 };
/** With the middle of your palm this near to something, your fingers are on it (metres). */
export const GRAB_REACH = 0.1;

const NAIL_X = BOARD_SIZE.w * 0.4;  // how far out from the middle of a plank its nails are
const NAIL_REACH = 0.15;            // a blow lands on a nail this far to either side of it, along the plank
const NAIL_OUT = 0.042, NAIL_IN = 0.005; // how far a nail's head stands off the wood, before and after
const DRAWN = 0.05;                 // ...and when the claw has drawn it right out
const ADRIFT = 180;                 // seconds that something floats about in the lake before it's caught in the weeds

let boardMat, brokenMat, handleMat, metalMat, nailMat, hammerGeo;
function mats() {
  if (boardMat) return;
  boardMat = PS1.material({ map: tex('Planks', 1, 0.25), color: 0xd8c4a0 });
  brokenMat = PS1.material({ map: tex('Planks', 0.5, 0.25), color: 0x6e5a44 });
  handleMat = PS1.material({ map: tex('Bark', 0.3, 1), color: 0xc09a70 });
  metalMat = PS1.material({ vertexColors: true });
  nailMat = PS1.material({ color: 0xb8b2a6, emissive: 0x2c2822 }); // just bright enough to find in the dark
}

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _n = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _near = [];

export class Grabbable {
  /**
   * @param boxes  what it's made of, in its own space: [[middle], [half its size]], ...
   * @param feel   points along it that bump into things while it falls: [[x, y, z], ...]
   */
  constructor(object3d, kind, boxes = [], feel = [[0, 0, 0]]) {
    this.object = object3d;
    this.kind = kind;
    this.boxes = boxes;
    this.feel = feel;
    this.heldBy = null; // 'left' | 'right' | 'desktop' | 'remote'
    this.slot = null;   // where it's fixed: {entrance, index}, for a plank that's up or the flashlight on a sill
    this.belongs = null; // the one player who can take it (their id), or null: anyone
    this.hover = 0;     // seconds it goes on hanging in the air, waiting for someone to take it
    this.grip = null;   // how it sits in a hand (a matrix), if it's a tool: it turns that way once you have hold of it
    this.side = new THREE.Vector3(0, 0, 1); // it comes to rest with this side of it up, or down
    this.velocity = new THREE.Vector3();
    this.resting = true;
    this.restHeight = 0.02; // from the middle of it down to what it's lying on
    this.falling = 0;       // seconds since you let go of it
    this.bumped = 0;        // how hard it just hit something, in metres a second (for the sound)
    this.floats = false;    // in the lake: does it, or does it go to the bottom?
    this.adrift = 0;        // seconds it has been floating about
  }

  /** How far a point is from touching it. */
  distanceTo(point) {
    const { position, quaternion, scale } = this.object;
    _v.copy(point).sub(position).applyQuaternion(_q.copy(quaternion).invert());
    let best = Infinity;
    for (const [c, h] of this.boxes) {
      const x = Math.max(0, Math.abs(_v.x - c[0] * scale.x) - h[0] * scale.x);
      const y = Math.max(0, Math.abs(_v.y - c[1] * scale.y) - h[1] * scale.y);
      const z = Math.max(0, Math.abs(_v.z - c[2] * scale.z) - h[2] * scale.z);
      best = Math.min(best, Math.hypot(x, y, z));
    }
    return best;
  }

  /** Lay it down on its flat side, the nearest way round. */
  layFlat() { this.object.quaternion.copy(this._flat(_q)); }

  _flat(out) {
    _v.copy(this.side).applyQuaternion(this.object.quaternion);
    return out.setFromUnitVectors(_v, _n.set(0, _v.y < 0 ? -1 : 1, 0)).multiply(this.object.quaternion);
  }

  /**
   * Falling, once you've let go of it: it bumps off walls and furniture, tips over as it drops and
   * comes to rest flat on what it lands on. In the lake it sinks to the bottom, or it floats, and washes up on the bank.
   */
  updateLoose(dt, level) {
    this.bumped = 0;
    if (this.heldBy || this.slot) this.hover = 0;
    else if (this.hover > 0 && (this.hover -= dt) <= 0) this.resting = false; // nobody took it: it drops
    if (this.heldBy || this.resting) { this.falling = this.adrift = 0; return; }
    const o = this.object, p = o.position, v = this.velocity, water = level.waterAt?.(p.x, p.z) ?? -Infinity, wet = p.y < water;
    if (wet) {
      this.falling = 0;
      v.multiplyScalar(Math.exp(-(this.floats ? 2 : 3.5) * dt));
      if (this.floats) {
        this.adrift += dt;
        v.y += ((water - p.y) * 40 - v.y * 6) * dt;
        const [x, z] = level.driftAt(p.x, p.z);
        v.x += x * dt; v.z += z * dt;
      } else v.y -= 2.4 * dt;
    } else {
      this.falling += dt;
      v.y -= 9.81 * dt;
    }
    // Over on its side.
    this._flat(_q);
    const tipped = o.quaternion.angleTo(_q);
    o.quaternion.slerp(_q, 1 - Math.exp(-7 * dt));
    let held = false;
    const n = Math.min(12, Math.max(1, Math.ceil(v.length() * dt / 0.03)));
    for (let i = 0; i < n; i++) {
      p.addScaledVector(v, dt / n);
      held = this._bump(level.world) || held;
    }
    const ground = level.groundAt(p.x, p.z, p.y) + this.restHeight;
    if (p.y < ground) { p.y = ground; if (v.y < 0) v.y = 0; held = true; }
    if (held) v.multiplyScalar(Math.exp(-9 * dt)); // scraping along
    if ((held && tipped < 0.06 && v.length() < 0.35) || this.falling > 4 || this.adrift > ADRIFT) {
      this.layFlat();
      if (this.falling > 4) p.y = ground;
      v.set(0, 0, 0);
      this.resting = true;
    }
  }

  /** Push it out of anything it's in. Returns whether something is holding it up. */
  _bump(world) {
    const o = this.object, r = this.restHeight;
    let held = false;
    for (const f of this.feel) {
      _w.set(f[0] * o.scale.x, f[1], f[2]).applyQuaternion(o.quaternion).add(o.position);
      for (const c of world.gather(_w, _w, r, _near)) {
        if (!c.enabled || !c.blocksHands || c.owner === this) continue;
        const depth = c.penetration(_w, r, _d);
        if (depth <= 0) continue;
        o.position.addScaledVector(_d, depth);
        _w.addScaledVector(_d, depth);
        const into = -this.velocity.dot(_d);
        if (into > 0) {
          this.velocity.addScaledVector(_d, into * (into > 1.5 ? 1.25 : 1)); // a dull bounce
          this.bumped = Math.max(this.bumped, into);
        }
        held ||= _d.y > 0.6;
      }
    }
    return held;
  }
}

/** A plank. (What there is of it to see is drawn by Planks, below.) */
export class Board extends Grabbable {
  constructor(parent) {
    const { w, h, d } = BOARD_SIZE, plank = new THREE.Object3D();
    plank.rotation.order = 'YXZ';
    parent.add(plank);
    super(plank, 'board', [[[0, 0, 0], [w / 2, h / 2, d / 2]]],
      [-0.52, -0.26, 0, 0.26, 0.52].flatMap((x) => [[x, 0.06, 0], [x, -0.06, 0]]));
    this.floats = true;
    this.nails = [];
    this.home = 0;    // which of its nails are in: 1 the left one, 2 the right one
    this.drawn = [0, 0]; // and how far each has been pulled out again
    this.broken = false;
    /** Its hitbox: the plank itself, nothing round it. The level adds it to the world. */
    this.hitbox = new BoxCollider(new THREE.Vector3(), new THREE.Vector3(w / 2, h / 2, d / 2), null, this);
    this.hitbox.enabled = false;
  }

  /**
   * Bring the hitbox to where the plank is. Up on a window it's as solid as the wall. Lying about,
   * only hands feel it (nobody trips over one). In someone's hand or in the air it isn't there.
   */
  fit() {
    const c = this.hitbox, o = this.object, half = BOARD_SIZE.w / 2 * o.scale.x;
    c.enabled = o.visible && !this.heldBy && (!!this.slot || this.resting);
    c.blocksBody = c.blocksSight = !!this.slot;
    if (!c.enabled || (c.half.x === half && c.center.equals(o.position) && c.quat.equals(o.quaternion))) return;
    c.half.x = half;
    c.center.copy(o.position);
    c.quat.copy(o.quaternion);
    c.world?.moved(c);
  }

  /** The nails: null for none, or which are in (0 neither: both stick out, 3 both). */
  setNails(home) {
    if (home === null) {
      for (const n of this.nails) this.object.remove(n);
      this.nails.length = this.home = 0;
      return;
    }
    if (!this.nails.length) {
      for (const side of [-1, 1]) {
        const n = new THREE.Object3D();
        n.position.x = side * NAIL_X;
        n.rotation.set(-Math.PI / 2, 0, 0); // its head toward you: the plank's -Z faces the room
        this.object.add(n);
        this.nails.push(n);
      }
    }
    this.home = home;
    this.drawn = [0, 0];
    this.nails.forEach((n, i) => {
      const inn = !!(home & (1 << i));
      n.position.z = -(BOARD_SIZE.d / 2 + (inn ? NAIL_IN : NAIL_OUT));
      n.rotation.z = inn ? 0 : (i ? -0.12 : 0.16); // started a little crooked
    });
  }

  /** One of its nails on its way out again under a hammer's claw: 0 it's as it was, 1 it's out. */
  drawNail(i, k) {
    const n = this.nails[i], from = this.home & (1 << i) ? NAIL_IN : NAIL_OUT;
    n.position.z = -(BOARD_SIZE.d / 2 + from + (DRAWN - from) * k);
    n.rotation.z = (i ? -0.2 : 0.2) * k;
    this.drawn[i] = k;
  }

  /** Which nail a blow landing here drives in: 0 left, 1 right, -1 neither (the middle, the edge or the back). */
  nailAt(point, normal) {
    _q.copy(this.object.quaternion).invert();
    if (_n.copy(normal).applyQuaternion(_q).z > -0.5) return -1;
    const x = _v.copy(point).sub(this.object.position).applyQuaternion(_q).x;
    return Math.abs(Math.abs(x) - NAIL_X) < NAIL_REACH ? (x < 0 ? 0 : 1) : -1;
  }

  /** Where a nail's head is, in the world. */
  nailPos(i, out = new THREE.Vector3()) {
    return out.set(i ? NAIL_X : -NAIL_X, 0, this.nails[i]?.position.z ?? -BOARD_SIZE.d / 2).applyQuaternion(this.object.quaternion).add(this.object.position);
  }

  breakApart() {
    this.broken = true;
    this.object.scale.x = 0.55;
  }

  /** A whole board again (a new night's supplies). */
  repair() {
    this.broken = false;
    this.object.scale.x = 1;
  }
}

/** All the planks there are, and all the nails in them, each drawn in one go. (With the windows boarded up they'd be a hundred meshes.) */
export class Planks {
  constructor(parent, boards) {
    mats();
    const { w, h, d } = BOARD_SIZE, wood = new THREE.BoxGeometry(w, h, d, 3, 1, 1);
    const nail = mergeGeometries([new THREE.CylinderGeometry(0.0055, 0.004, 0.05, 5).translate(0, -0.028, 0), new THREE.CylinderGeometry(0.015, 0.013, 0.007, 7)]);
    const each = (geo, mat, most) => {
      const mesh = new THREE.InstancedMesh(geo, mat, most);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      parent.add(mesh);
      return mesh;
    };
    this.boards = boards;
    this.whole = each(wood, boardMat, boards.length);
    this.broken = each(wood, brokenMat, boards.length);
    this.nails = each(nail, nailMat, boards.length * 2);
  }

  /** Just before each frame is drawn. */
  draw() {
    const { whole, broken, nails } = this;
    whole.count = broken.count = nails.count = 0;
    for (const b of this.boards) {
      if (!b.object.visible) continue;
      const mesh = b.broken ? broken : whole;
      b.object.updateWorldMatrix(true, true);
      mesh.setMatrixAt(mesh.count++, b.object.matrixWorld);
      for (const n of b.nails) nails.setMatrixAt(nails.count++, n.matrixWorld);
    }
    for (const mesh of [whole, broken, nails]) {
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

// The hammer's head, in its own space (the handle runs along Y, the face looks along +X).
const HEAD_Y = 0.17, HEAD_R = 0.021;
const HEAD = [0.052, 0, -0.052];   // spheres along it: the face, the middle, the claw
const CLAW = new THREE.Vector3(-0.081, HEAD_Y - 0.0205, 0); // the claw's tip
/** How a hammer sits in a fist: held near the end of its handle, the head on the thumb's side, its face away from you. Or turned round, claw first. */
const IN_HAND = new THREE.Matrix4()
  .makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0)).setPosition(0, 0.01, -0.1);
const CLAW_FIRST = IN_HAND.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI));
const SKIN = 0.002;
const GIVE = 0.3;                  // your hand can go on this far without it (metres), then it comes through

/** One geometry out of several, each in its own colour: [[geometry, 0xrrggbb], ...]. */
export function coloured(parts) {
  const c = new THREE.Color();
  return mergeGeometries(parts.map(([geo, hex]) => {
    const g = geo.index ? geo.toNonIndexed() : geo, col = new Float32Array(g.attributes.position.count * 3);
    c.set(hex);
    for (let i = 0; i < col.length; i += 3) c.toArray(col, i);
    return g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }));
}

/** What a hammer is made of: the wooden handle, and everything on it. */
function hammerShape() {
  const steel = 0x6a6d72, parts = [[new THREE.CylinderGeometry(0.019, 0.018, 0.13, 7).translate(0, -0.11, 0), 0x3a2a20]];
  // Face, neck, the eye the handle goes through, and the claw curving down at the back.
  parts.push([new THREE.CylinderGeometry(0.02, 0.022, 0.03, 8).rotateZ(-Math.PI / 2).translate(0.058, HEAD_Y, 0), steel]);
  parts.push([new THREE.CylinderGeometry(0.014, 0.016, 0.035, 8).rotateZ(-Math.PI / 2).translate(0.028, HEAD_Y, 0), steel]);
  parts.push([new THREE.BoxGeometry(0.036, 0.046, 0.036).translate(0, HEAD_Y, 0), steel]);
  for (const s of [-1, 1]) {
    parts.push([new THREE.BoxGeometry(0.04, 0.016, 0.013).rotateZ(0.16).translate(-0.034, HEAD_Y + 0.006, s * 0.01), steel]);
    parts.push([new THREE.BoxGeometry(0.036, 0.01, 0.011).rotateZ(0.62).translate(-0.066, HEAD_Y - 0.01, s * 0.012), steel]);
  }
  return [new THREE.CylinderGeometry(0.013, 0.016, 0.36, 7), coloured(parts)];
}

export class Hammer extends Grabbable {
  constructor(parent) {
    mats();
    const g = new THREE.Group();
    hammerGeo ||= hammerShape(); // there's one for every player, all alike
    g.add(new THREE.Mesh(hammerGeo[0], handleMat), new THREE.Mesh(hammerGeo[1], metalMat));
    parent.add(g);
    super(g, 'hammer', [[[0, 0, 0], [0.018, 0.18, 0.018]], [[-0.008, HEAD_Y, 0], [0.08, 0.023, 0.02]]],
      [[0, -0.16, 0], [0, 0, 0], [0.05, HEAD_Y, 0], [-0.05, HEAD_Y, 0]]);
    this.restHeight = 0.021;
    this.grip = IN_HAND;
    this.headPos = new THREE.Vector3();      // the middle of its head, where it's shown
    this.lastHeadPos = new THREE.Vector3();  // and where that was a frame ago
    this.headVelocity = new THREE.Vector3(); // how fast your hand is swinging it
    this.push = new THREE.Vector3();         // how far something is holding it back from your hand
    this.blow = null;                        // what it came down on this frame: {collider, point, normal, speed, claw: with that end?}
    this.hooked = null;                      // where its claw is caught under a nail: that end of it stays there
    this.job = null;                         // ...and which nail that is (cabin.js, _claw)
    this.cooldown = 0;
    this._hand = new THREE.Vector3();        // where your hand has the head
    this._points = HEAD.map(() => new THREE.Vector3());
    this._through = [];
    this._following = this._touching = false;
  }

  /** Hang it in the air here for somebody to take: handle down, its face away from someone looking along `yaw`. */
  hang(pos, yaw, seconds = 20) {
    const tip = 0.4, s = Math.sin(tip), c = Math.cos(tip); // leaning away a little, as it would sit in your hand
    _v.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    _w.set(_v.x * c, -s, _v.z * c);                // its face
    _n.set(_v.x * s, c, _v.z * s);                 // up its handle
    this.object.quaternion.setFromRotationMatrix(_m.makeBasis(_w, _n, _d.crossVectors(_w, _n)));
    this.object.position.copy(pos).addScaledVector(_n, 0.1); // your hand goes near the end of the handle
    this.object.visible = true;
    this.velocity.set(0, 0, 0);
    this.resting = true;
    this.hover = seconds;
  }

  /** Your hand has just taken hold of it. */
  picked() {
    this._following = false;
    this.blow = this.hooked = this.job = null;
    this.grip = IN_HAND;
  }

  /** Round it goes in your hand: claw first, or face first again. */
  turn() { this.grip = this.clawFirst ? IN_HAND : CLAW_FIRST; }
  get clawFirst() { return this.grip === CLAW_FIRST; }

  /** Where the tip of its claw is, and which way that points. */
  clawTip(out) { return out.copy(CLAW).applyQuaternion(this.object.quaternion).add(this.object.position); }
  clawWay(out) { return out.set(-1, 0, 0).applyQuaternion(this.object.quaternion); }

  /**
   * Your hand has just moved it. Its head goes along, but stops at whatever it comes down on and
   * holds the hammer back there until you lift it off. Returns `push`, how far back it's held.
   * free: nothing stops it (that hand is busy holding you up).
   */
  follow(world, dt, free = false) {
    const o = this.object, to = _w.set(0, HEAD_Y, 0).applyQuaternion(o.quaternion).add(o.position), at = this.headPos;
    if (!this._following) { this._hand.copy(to); at.copy(to); this.headVelocity.set(0, 0, 0); this._following = true; this._touching = true; }
    if (dt > 0) this.headVelocity.lerp(_v.copy(to).sub(this._hand).divideScalar(dt), 0.7);
    this._hand.copy(to);
    this.lastHeadPos.copy(at);
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.blow = null;
    if (this.hooked) {
      this.push.copy(this.hooked).sub(this.clawTip(_v));
      if (this.push.length() < GIVE) {
        at.copy(to).add(this.push);
        o.position.add(this.push);
        return this.push;
      }
      this.hooked = null; // it slips off
    }

    let hit = null;
    if (free) at.copy(to); else {
      HEAD.forEach((x, i) => this._points[i].set(x, 0, 0).applyQuaternion(o.quaternion));
      const through = world.around(at, HEAD_R, 0.008, this._points, this._through); // it's in something already: out, any way
      const rest = _v.copy(to).sub(at);
      for (let i = 0; i < 3; i++) {
        const dist = rest.length();
        if (dist < 1e-6) break;
        _d.copy(rest).divideScalar(dist);
        const c = world.sphereCast(at, HEAD_R, _d, dist + SKIN, true, this._points, through);
        if (!c) { at.add(rest); break; }
        const go = Math.max(0, c.distance - SKIN);
        at.addScaledVector(_d, go);
        rest.addScaledVector(_d, -go);
        hit ||= {
          collider: c.collider, normal: c.normal, point: at.clone().add(c.offset).addScaledVector(c.normal, -HEAD_R),
          speed: -this.headVelocity.dot(c.normal), claw: c.offset === this._points[2],
        };
        rest.addScaledVector(c.normal, -rest.dot(c.normal)); // slide along it
      }
    }
    this.push.copy(at).sub(to);
    if (this.push.length() > GIVE) { at.copy(to); this.push.set(0, 0, 0); hit = null; }
    if (hit && !this._touching) this.blow = hit;
    this._touching = !!hit;
    o.position.add(this.push);
    return this.push;
  }
}
