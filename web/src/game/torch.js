// Your own small flashlight, for the walk out to the generator. Everyone has one, and calls for it from the
// inventory like the hammer.
//
// It has no battery, only a magnet that slides to and fro through a coil. Shake it, and it shines for a few
// seconds; then it goes yellow, flickers and dies, and you stand in the dark until you shake it again.
//
// Each headset knows how much is left in its own and tells the others (net/sync.js). One real light does for
// all of them (cabin.js, _torchlight): everything here is what the thing itself looks like.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { Grabbable, coloured } from './items.js';
import { glowTexture, hazy } from './flashlight.js';

export const LASTS = 9;       // seconds it shines for, shaken right up
export const STROKE = 0.24;   // how much of that one good stroke gives it
const FAST = 0.8, TURN = 0.35; // metres a second: a stroke is at least so fast, and has turned back once it's so fast the other way
const QUICK = 0.3;            // seconds from one turn to the next at the most: shaking it, not swinging along on your hands
const LENS = 0.0955;          // its glass, metres ahead of its middle
const THROW = 0.032;          // how far the magnet slides either way

// In your fist: up through it, leaning forward, so it shines where a pointing hand points.
const LEAN = 0.62;
const IN_HAND = new THREE.Matrix4().makeRotationX(-LEAN).setPosition(0, 0.004, -0.012);

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3(), _d = new THREE.Vector3();
const _m = new THREE.Matrix4();
const { min, max } = Math;

let shape = null;
/** It looks along -Z. What all of them share. */
function parts() {
  if (shape) return shape;
  const drum = (front, back, length, z, hex, sides = 12) => [new THREE.CylinderGeometry(back, front, length, sides).rotateX(Math.PI / 2).translate(0, 0, z), hex];
  const black = 0x1b1c1e, olive = 0x4a4f34;
  const beam = new THREE.CylinderGeometry(0.02, 0.62, 2.6, 18, 1, true).rotateX(Math.PI / 2).translate(0, 0, -LENS - 1.3).toNonIndexed();
  const p = beam.attributes.position, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) col.fill(p.getZ(i) > -LENS - 1 ? 1 : 0, i * 3, i * 3 + 3);
  beam.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return shape = {
    body: coloured([
      drum(0.0255, 0.0255, 0.012, -0.091, black, 14), drum(0.025, 0.0185, 0.034, -0.069, olive, 14), drum(0.0195, 0.0195, 0.008, -0.049, black),
      drum(0.0185, 0.0185, 0.022, 0.062, olive), drum(0.0195, 0.0195, 0.006, 0.051, black), drum(0.013, 0.016, 0.006, 0.0755, black),
      drum(0.0128, 0.0128, 0.02, 0, 0xa8632a, 10), // the coil
      [new THREE.BoxGeometry(0.004, 0.004, 0.096).translate(0, -0.0165, 0.001), black], [new THREE.BoxGeometry(0.004, 0.004, 0.096).translate(0, 0.0165, 0.001), black],
    ]),
    tube: new THREE.CylinderGeometry(0.0165, 0.0165, 0.094, 12, 1, true).rotateX(Math.PI / 2),
    magnet: new THREE.CylinderGeometry(0.0085, 0.0085, 0.022, 8).rotateX(Math.PI / 2),
    glass: new THREE.CircleGeometry(0.0225, 14).rotateY(Math.PI).translate(0, 0, -LENS - 0.002),
    beam,
    mats: {
      body: PS1.material({ vertexColors: true }),
      tube: PS1.material({ color: 0xaebcc4, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }),
      magnet: PS1.material({ color: 0xd2d5d8 }),
    },
  };
}

/** How brightly it shines with this much left in it, both 0 to 1. now: seconds, for the flicker at the end. */
export function brightness(power, now = 0) {
  if (power <= 0) return 0;
  const k = min(1, power / 0.34), dying = power < 0.16 && Math.sin(now * 43) * Math.sin(now * 29 + 1) > 0.15;
  return k * k * (3 - 2 * k) * (0.8 + 0.2 * power) * (dying ? 0.25 : 1);
}

export class Torch extends Grabbable {
  constructor(parent) {
    const { body, tube, magnet, glass, beam, mats } = parts(), g = new THREE.Group();
    super(g, 'torch', [[[0, 0, -0.01], [0.022, 0.022, 0.088]]], [[0, 0, -0.085], [0, 0, 0], [0, 0, 0.07]]);
    this.side.set(1, 0, 0);
    this.restHeight = 0.02;
    this.grip = IN_HAND;
    this.power = 0;     // what's left in it, 0 to 1
    this.lit = 0;       // and how brightly it shines with that
    this.time = Math.random() * 9;
    this.end = 1;       // which end the magnet is at
    this._last = new THREE.Vector3();
    this._swing = new THREE.Vector3(); // the stroke it's in: which way, at its fastest
    this._speed = new THREE.Vector3();
    this._turned = 9;   // seconds since it last turned back
    this._held = false;

    this.magnet = new THREE.Mesh(magnet, mats.magnet);
    this.glass = new THREE.MeshBasicMaterial({ color: 0x15150f });
    g.add(new THREE.Mesh(body, mats.body), this.magnet, new THREE.Mesh(tube, mats.tube), new THREE.Mesh(glass, this.glass));
    const add = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false };
    this.beam = new THREE.Mesh(beam, new THREE.MeshBasicMaterial({ ...add, vertexColors: true, side: THREE.DoubleSide }));
    this.beam.material.onBeforeCompile = (shader) => hazy(shader, { value: 1 });
    this.star = new THREE.Sprite(new THREE.SpriteMaterial({ ...add, map: glowTexture() }));
    this.star.position.z = -LENS - 0.012;
    this.beam.visible = this.star.visible = false;
    g.add(this.beam, this.star);
    parent.add(g);
  }

  /** Hang it in the air here for somebody to take, shining away from someone looking along `yaw`. */
  hang(pos, yaw, seconds = 20) {
    this.object.rotation.set(-0.12, yaw, 0, 'YXZ');
    this.object.position.copy(pos);
    this.object.visible = true;
    this.velocity.set(0, 0, 0);
    this.resting = true;
    this.hover = seconds;
  }

  picked() { this._held = false; }

  /**
   * It's in your hand, and your head is there. Is it being shaken? Every quick turn back is a stroke of the
   * magnet through the coil: true for each. It goes by the front end of it, so that a shake from the wrist
   * does as well as one with the whole arm. still: that hand is pushing you along on something.
   */
  shaken(dt, head, still = false) {
    this.aim(_v, _w);
    _v.sub(head);
    const fresh = !this._held || dt <= 0;
    if (!fresh) this._speed.lerp(_u.copy(_v).sub(this._last).divideScalar(dt), 0.6);
    this._last.copy(_v);
    this._turned += dt;
    if (fresh || still) { this._held = !still; this._speed.set(0, 0, 0); this._swing.set(0, 0, 0); this._turned = 9; return false; }
    const v = this._speed, fast = v.length();
    if (this._swing.dot(v) < 0 && fast > TURN) {
      const stroke = this._turned < QUICK && this._swing.length() > FAST;
      this._turned = 0;
      this._swing.copy(v);
      return stroke;
    }
    if (fast > this._swing.length()) this._swing.copy(v);
    else if (this._turned > QUICK) this._swing.multiplyScalar(max(0, 1 - dt * 5)); // that swing has died down
    return false;
  }

  /** The magnet has gone through the coil once more. */
  stroke(gives = STROKE) {
    this.power = min(1, this.power + gives);
    this.end = -this.end;
  }

  /** Where its light comes from, and a spot straight ahead of it. */
  aim(from, to) {
    const { position, quaternion } = this.object;
    from.set(0, 0, -LENS - 0.01).applyQuaternion(quaternion).add(position);
    return to.set(0, 0, -1).applyQuaternion(quaternion).add(from);
  }

  /** Every frame, whoever's game it is. mine: it runs down here (the others say for themselves how theirs is). eye: yours. */
  update(dt, mine, eye) {
    if (!this.object.visible) { this.lit = 0; return; }
    this.time += dt;
    if (mine) this.power = max(0, this.power - dt / LASTS);
    const k = this.lit = brightness(this.power, this.time);
    const z = this.magnet.position, to = this.end * THROW;
    z.z += THREE.MathUtils.clamp(to - z.z, -dt * 0.9, dt * 0.9);
    this.glass.color.setRGB(0.08 + 0.92 * k, 0.08 + 0.86 * k * (0.7 + 0.3 * k), 0.06 + 0.7 * k * k);
    this.beam.visible = this.star.visible = k > 0.01;
    if (k <= 0.01) return;
    this.beam.material.color.setRGB(0.085 * k, 0.073 * k, 0.05 * k);
    // The glare of it, when it's pointing at you.
    this.aim(_u, _d);
    const at = _d.sub(_u).dot(_v.copy(eye).sub(_u).normalize());
    this.star.scale.setScalar((0.1 + 0.5 * max(0, at) ** 3) * (0.5 + 0.5 * k));
    this.star.material.opacity = k * (0.35 + 0.65 * max(0, at));
  }
}
