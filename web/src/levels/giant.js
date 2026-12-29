// The one that wades about, far out on the lake: as tall as the trees, starved down to his bones, with whoever he
// has found so far on a rope round his middle.
//
// How he walks is worked out here every frame, not played back: a foot that's down stays where it is in the mud
// while the rest of him goes over it, and his knees and hips follow from that. When he goes past you his head comes
// round. haunts.js says when he comes, and where along.
//
// He's drawn as everything else in the mist is: how much of him there is to see goes by how far off he is, not by
// how thick the mist is.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { loadModel } from '../models.js';
import { drownedAtlas } from './drowned.js';
import { WATER } from './lake-layout.js';

const { sin, cos, min, max, hypot, atan2, PI, exp, random, sqrt } = Math;
const TAU = 2 * PI, DEG = PI / 180;
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp, smooth = THREE.MathUtils.smoothstep;
const rand = (a, b) => a + random() * (b - a), part = (v) => v - Math.floor(v);

/** How many times as big as a man he is. (His model is as big as a man, and all lengths below are a man's.) */
export const SIZE = 11.5;
const STRIDE = 1.5;          // from where a foot comes down to where it does so again
const TAKES = 6.2;           // seconds that takes him
/** Metres a second. */
export const PACE = STRIDE * SIZE / TAKES;
const DOWN = 0.62;           // for this much of it the foot is down
const AHEAD = 0.37;          // it comes down this far in front of his hips
const APART = 0.075;         // and this far to its own side
const LIFT = 0.2;            // how much higher than it has to it comes up on the way
const HEEL = { from: 0.4, most: 62 * DEG, down: -9 * DEG }; // a foot that's down: from when its heel comes up, how far, and how it lands
const SINK = 2.8;            // metres of water he wades in, whatever the lake's bed does (nobody can see that)
const HALT = 0.09;           // of a stride, from where a foot comes down till he's come to a stand on it
const STRAIGHT = 0.98;       // a leg this much of its full length is as good as straight
const STOOP = { pelvis: 5 * DEG, spine: 7 * DEG, chest: 12 * DEG };
const LOOK = { most: 102 * DEG, neck: 0.42, fast: 0.8 };
const DROPS = 160;           // of water off his legs, at once

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ'), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _n = new THREE.Matrix4(), FRONT = new THREE.Vector3(0, 0, 1);

/** Which way something is turned that points along `to`, with its front this way. */
function frame(m, to, front) {
  _y.copy(to).normalize().negate();
  _z.copy(front).addScaledVector(_y, -front.dot(_y)).normalize();
  return m.makeBasis(_x.crossVectors(_y, _z), _y, _z);
}
/** And the turn that takes it there from how it was made (rest, FRONT). */
const aimed = (q, rest, to, front) => q.setFromRotationMatrix(frame(_m, to, front).multiply(frame(_n, rest, FRONT).transpose()));

/** From a to b, setting off at speed va and arriving at speed vb. */
const curve = (a, va, b, vb, t) => { const s = t * t, c = s * t; return a * (2 * c - 3 * s + 1) + va * (c - 2 * s + t) + b * (3 * s - 2 * c) + vb * (c - s); };

// ---------- how he's drawn ----------

const VERT = /* glsl */`
#include <skinning_pars_vertex>
attribute vec4 aShade;
attribute vec2 aHang;
uniform vec3 uHead;
uniform float uSnap;
uniform float uTime;
uniform vec2 uTrail;
varying vec2 vUv;
varying vec3 vAt;
varying vec3 vOut;
varying float vShade;
void main() {
  #include <skinbase_vertex>
  #include <beginnormal_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  // Hair, weed and ropes hang straight down whichever way he's bent, trail behind him, and swing.
  float t = uTime * 1.1 + aHang.y * 6.283 - aHang.x * 5.0;
  transformed.y -= aHang.x;
  transformed.xz += aHang.x * ( uTrail + 0.1 * vec2( sin( t ), cos( t * 0.83 ) ) );
  vec4 at = modelMatrix * vec4( transformed, 1.0 );
  vAt = at.xyz;
  vOut = mat3( modelMatrix ) * objectNormal;
  vUv = uv;
  vShade = aShade.x;
  vec3 rel = at.xyz - uHead;
  float grid = uSnap * max( 0.6, length( rel ) );
  at.xyz = uHead + floor( rel / grid + 0.5 ) * grid;
  gl_Position = projectionMatrix * viewMatrix * at;
}`;
// uMood: how strong he is (0 to 1 and more), how pale, how far off you can still make him out (metres), and how much the mist closes over him higher up.
const FRAG = /* glsl */`
uniform sampler2D map;
uniform vec3 uFog;
uniform vec3 uHead;
uniform vec3 uWater;
uniform vec4 uMood;
uniform float uTime;
uniform float uSteps;
uniform float uDither;
varying vec2 vUv;
varying vec3 vAt;
varying vec3 vOut;
varying float vShade;
float bayer( vec2 p ) {
  ivec2 q = ivec2( mod( p, 4.0 ) );
  float m[16] = float[16]( 0.,8.,2.,10., 12.,4.,14.,6., 3.,11.,1.,9., 15.,7.,13.,5. );
  return ( m[ q.x + q.y * 4 ] + 0.5 ) / 16.0 - 0.5;
}
void main() {
  float over = vAt.y - uWater.x;
  if ( over < 0.05 * sin( vAt.x * 2.0 + uTime * 1.3 ) ) discard;
  vec4 texel = texture2D( map, vUv );
  if ( texel.a < 0.5 ) discard;
  vec3 look = vAt - uHead, out_ = normalize( vOut ) * ( gl_FrontFacing ? 1.0 : - 1.0 );
  float far = length( look );
  // The mist lies thickest on the water, and drifts past in front of him in banks as big as he is.
  float low = smoothstep( - 0.4, 3.4, over ), high = 1.0 / ( 1.0 + max( 0.0, over - 8.0 ) * uMood.w );
  float bank = 0.74 + 0.26 * sin( vAt.x * 0.21 + uTime * 0.23 + 1.8 * sin( vAt.y * 0.27 - uTime * 0.11 ) ) * sin( vAt.z * 0.24 - uTime * 0.17 + vAt.y * 0.31 );
  float k = clamp( uMood.x * exp( - far / uMood.z ) * low * high * bank, 0.0, 1.0 );
  // What light there is comes from over him.
  float grey = pow( dot( pow( texel.rgb, vec3( 1.0 / 2.2 ) ), vec3( 0.34 ) ), 1.4 ), lit = ( 0.3 + 0.7 * smoothstep( - 0.35, 0.95, out_.y ) + 0.22 * max( 0.0, - dot( out_, look / far ) ) ) * vShade;
  vec3 day = uFog * ( 0.05 + 2.1 * lit * grey ), night = uFog * 0.75 + vec3( 0.2, 0.25, 0.22 ) * ( 0.06 + 6.0 * lit * grey );
  vec3 color = mix( uFog, mix( day, night, uMood.y ), k );
  if ( uSteps > 0.0 ) color = floor( ( color + bayer( gl_FragCoord.xy ) * uDither / uSteps ) * uSteps + 0.5 ) / uSteps;
  gl_FragColor = vec4( color, 1.0 );
}`;

export class Giant {
  /** parent: what he's drawn in. shared: uFog, the colour of the mist, as it's seen on the screen. */
  constructor(parent, shared) {
    const { uHead, uSnap, uTime, uWater, uSteps, uDither } = PS1.uniforms;
    this.group = new THREE.Group();
    this.group.name = 'giant';
    this.group.visible = false;
    parent.add(this.group);
    this.mood = new THREE.Vector4(0, 0, 45, 0.02);
    this.trail = new THREE.Vector2();
    this.uniforms = { uHead, uSnap, uTime, uWater, uSteps, uDither, uFog: shared.uFog, uMood: { value: this.mood }, uTrail: { value: this.trail } };
    this.asked = this.ready = this.here = false;
    this.bones = {};
    this.turned = {};         // how each of them is turned, in his own terms
    this.at = new THREE.Vector3(); // under his hips. y: what he stands on
    this.yaw = 0;             // which way he goes
    this.phase = 0;           // how many strides he's taken
    this.pace = 1;            // how fast he goes: 0, he stands there, to 1
    this.stop = null;         // where in his walk he comes to a stand, once he's been told to
    this.legs = [1, -1].map((side, i) => ({ side, half: i / 2, at: new THREE.Vector3(), from: new THREE.Vector3(), down: true, hip: new THREE.Vector3(), knee: new THREE.Vector3(), ankle: new THREE.Vector3(), pitch: 0, wet: false }));
    this.look = { yaw: 0, up: 0, much: 0 };
    this._water();
  }

  /** Get him from the server: once, when somebody comes near the lake. */
  fetch() {
    if (this.asked) return;
    this.asked = true;
    loadModel('giant').then(({ scene }) => {
      const meshes = [];
      scene.traverse((o) => { if (o.isBone) this.bones[o.name] = o; if (o.isSkinnedMesh) meshes.push(o); });
      for (const mesh of meshes) {
        const { geometry: g, material: { map } } = mesh;
        for (const [was, is] of [['color', 'aShade'], ['_hang', 'aHang']]) { g.setAttribute(is, g.getAttribute(was) || g.getAttribute(is)); g.deleteAttribute(was); }
        mesh.material = new THREE.ShaderMaterial({ name: 'the giant', vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, uniforms: { ...this.uniforms, map: { value: map || drownedAtlas() } } });
        mesh.frustumCulled = false;
      }
      const at = (...names) => names.reduce((p, name) => p.add(this.bones[name].position), new THREE.Vector3());
      this.rest = { pelvis: this.bones.pelvis.position.clone(), thigh: at('kneeL'), shin: at('footL'), sole: at('toesL'), ankle: at('pelvis', 'legL', 'kneeL', 'footL').y };
      for (const name of Object.keys(this.bones)) this.turned[name] = new THREE.Quaternion();
      this.hung = Object.keys(this.bones).filter((name) => /^hang/.test(name)).map((name) => ({ name, front: this.bones[name].position.z > 0, side: Math.sign(this.bones[name].position.x), x: 0, z: 0, vx: 0, vz: 0, pace: rand(0.9, 1.1), was: new THREE.Vector3() }));
      this.group.add(scene);
      this.ready = true;
    });
  }

  // ---------- his walk ----------

  /** He's here: at x, z, on his way along yaw. */
  begin(x, z, yaw) {
    Object.assign(this, { yaw, here: true, phase: random(), k: 0, time: 0, pace: 1, stop: null, halts: false });
    this.at.set(x, WATER - SINK, z);
    Object.assign(this.look, { yaw: 0, up: 0, much: 0 });
    for (const leg of this.legs) {
      const p = part(this.phase + leg.half);
      this._along(leg.at, AHEAD - p * STRIDE, leg.side * APART);
      leg.from.copy(leg.at);
      leg.down = p < DOWN;
      leg.wet = true;
    }
    for (const h of this.hung) h.x = h.z = h.vx = h.vz = 0, h.fresh = true;
    this.step(0);
  }

  end() {
    this.here = this.group.visible = this.spray.visible = false;
    this.k = 0;
    this.born.fill(-99);
    this.spray.geometry.attributes.aBorn.needsUpdate = true;
  }

  /** So far ahead of him and to his left, in the world. */
  _along(out, ahead, left) {
    const s = sin(this.yaw), c = cos(this.yaw), a = ahead * SIZE, l = left * SIZE;
    return out.set(this.at.x + s * a + c * l, this.at.y, this.at.z + c * a - s * l);
  }
  /** Something of his, in his own terms, in the world. */
  world(p, out = new THREE.Vector3()) {
    const s = sin(this.yaw), c = cos(this.yaw);
    return out.set(this.at.x + (c * p.x + s * p.z) * SIZE, this.at.y + p.y * SIZE, this.at.z + (c * p.z - s * p.x) * SIZE);
  }

  /** A foot that's down: how far its heel is up, and where that puts its ankle: {pitch, z (forward of where it lay flat), y}. p: how long it has been down. */
  _stands(p) {
    const { sole, ankle } = this.rest, u = max(0, (p - HEEL.from) / (DOWN - HEEL.from)), pitch = HEEL.down * (1 - smooth(p, 0, 0.08)) + HEEL.most * u * u;
    if (pitch <= 0) return { pitch, z: 0, y: ankle };
    const c = cos(pitch), s = sin(pitch); // it goes up over its toes
    return { pitch, z: sole.z - (sole.z * c + sole.y * s), y: ankle + sole.y - (sole.y * c - sole.z * s) };
  }

  /**
   * On he goes. eye: whose head he may turn to (null: he doesn't). Returns what his feet did just now:
   * [{lands: true or false (it came up), leg, at (in the world)}].
   */
  step(dt, eye = null) {
    const { at, legs, rest } = this, did = [];
    this.time += dt;
    // Told to halt, he does so on the next foot that comes down; and sets off again as slowly.
    if (!this.halts) { this.stop = null; this.pace = min(1, this.pace + dt / 1.6); }
    else {
      const landed = Math.ceil(this.phase * 2) / 2;
      this.stop ??= (this.phase * 2 % 1 < 0.01 ? this.phase : landed) + HALT;
      this.pace = min(this.pace, max(0, (this.stop - this.phase) / HALT) ** 0.7);
      if (this.stop - this.phase < 2e-4) this.pace = 0;
    }
    const on = this.pace * dt / TAKES, was = this.phase;
    this.phase += on;
    // He's quickest as his weight comes onto the next foot, and slow going up over it.
    const far = STRIDE * SIZE * (on + 0.2 / (2 * TAU) * (sin(2 * TAU * (this.phase - 0.03)) - sin(2 * TAU * (was - 0.03))));
    at.x += sin(this.yaw) * far;
    at.z += cos(this.yaw) * far;

    const { phase } = this, turn = TAU * phase, s = sin(this.yaw), c = cos(this.yaw);
    // His hips: over whichever foot he's on, and lowest with both of them down.
    const { pelvis } = this.bones, sway = 0.024 * cos(turn - 1.5), bob = -0.058 + 0.024 * cos(2 * (turn - 1.5));
    pelvis.position.copy(rest.pelvis).add(_a.set(sway, bob, 0));
    this._turn('pelvis', STOOP.pelvis + 1.5 * DEG * cos(2 * turn), -7 * DEG * cos(turn), 3.5 * DEG * cos(turn - 1.2));

    for (const leg of legs) {
      const p = part(phase + leg.half), end = this._stands(DOWN);
      if (p < DOWN) {
        if (!leg.down) { leg.down = true; this._along(leg.at, AHEAD - p * STRIDE, leg.side * APART); did.push({ lands: true, leg, at: leg.at }); }
        const f = this._stands(p);
        leg.pitch = f.pitch;
        this._own(leg.ankle, leg.at);
        leg.ankle.z += f.z; leg.ankle.y += f.y;
      } else {
        if (leg.down) { leg.down = false; leg.from.copy(leg.at); }
        // Up out of the mud with its heel first, toes trailing, and on to where it comes down next.
        const u = (p - DOWN) / (1 - DOWN), h = 1e-3, was = this._stands(DOWN - h), rate = (1 - DOWN) / h;
        this._along(leg.at, AHEAD + (1 - p) * STRIDE, leg.side * APART);
        const a = this._own(_a, leg.from), b = this._own(_b, leg.at), up = sin(PI * u) ** 2;
        leg.ankle.set(lerp(a.x, b.x, smooth(u, 0, 1)) + leg.side * 0.03 * up, curve(a.y + end.y, (end.y - was.y) * rate, b.y + rest.ankle, -0.05, u) + LIFT * up, curve(a.z + end.z, (end.z - was.z) * rate, b.z, 0, u));
        leg.pitch = curve(HEEL.most, 90 * DEG, HEEL.down, 0, u) + 8 * DEG * up;
      }
      this._leg(leg);
      // Is his shin out of the water, or in it?
      const wet = this.world(leg.ankle, _a).y < WATER + 0.4;
      if (wet !== leg.wet) { leg.wet = wet; did.push({ lands: false, out: !wet, leg, at: _a.clone().setY(WATER) }); }
    }

    // Stooped, each step going up through him, and his shoulders the other way from his hips.
    const q = part(2 * phase), jolt = (q / 0.14) ** 2 * exp(2 - 2 * q / 0.14) * this.pace, over = cos(turn), breath = 1.6 * DEG * sin(this.time * 1.1);
    this._turn('spine', STOOP.pelvis + STOOP.spine + 1.5 * DEG * jolt, 1 * DEG * over, 1.2 * DEG * cos(turn - 1.2));
    this._turn('chest', STOOP.pelvis + STOOP.spine + STOOP.chest + 3.5 * DEG * jolt + breath, 8 * DEG * cos(turn - 0.35), -2 * DEG * cos(turn - 1.0));
    this._head(dt, eye, jolt);
    for (const [name, side, half] of [['L', 1, 0], ['R', -1, 0.5]]) {
      const w = (late) => cos(turn + half * TAU - late); // back when the leg on that side is forward
      const arm = (-3 + 12 * w(0.35)) * DEG, fore = arm - (6 - 6 * w(0.9)) * DEG, hand = fore + (10 + 9 * w(1.5)) * DEG;
      this._turn(`shoulder${name}`, (STOOP.pelvis + STOOP.spine + STOOP.chest) * 0.9 + 2 * DEG * jolt, 6 * DEG * cos(turn - 0.35), side * (-3 - 2.5 * jolt) * DEG);
      this._turn(`arm${name}`, arm, 0, side * -5 * DEG);
      this._turn(`elbow${name}`, fore, side * -6 * DEG, side * -4 * DEG);
      this._turn(`hand${name}`, hand, side * -14 * DEG, side * -2 * DEG);
      this._turn(`fingers${name}`, hand - (13 + 5 * w(2)) * DEG, side * -14 * DEG, 0);
      this._turn(`tips${name}`, hand - (30 + 8 * w(2.3)) * DEG, side * -14 * DEG, 0);
    }
    this._bodies(dt);
    this.trail.set(-0.02 * over, -0.1 - 0.05 * cos(2 * turn));

    this.group.position.copy(at);
    this.group.rotation.y = this.yaw;
    this.group.scale.setScalar(SIZE);
    return did;
  }

  /** A spot in the world, in his own terms. */
  _own(out, p) {
    const x = (p.x - this.at.x) / SIZE, z = (p.z - this.at.z) / SIZE, s = sin(this.yaw), c = cos(this.yaw);
    return out.set(c * x - s * z, (p.y - this.at.y) / SIZE, s * x + c * z);
  }

  /** Turn one of his bones (in his own terms: forward, to his left, over to his right side), whatever the one it hangs from does. */
  _turn(name, x, y, z) { this._set(name, _q.setFromEuler(_e.set(x, y, z))); }
  _set(name, q) {
    const bone = this.bones[name], up = this.turned[bone.parent.name];
    this.turned[name].copy(q);
    if (up) bone.quaternion.copy(up).invert().multiply(this.turned[name]); else bone.quaternion.copy(q);
  }

  /** From his hip to where the ankle is, with the knee bent out in front. */
  _leg(leg) {
    const { bones, turned, rest } = this, name = leg.side > 0 ? 'L' : 'R', long = rest.thigh.length(), short = rest.shin.length();
    const hip = leg.hip.copy(bones[`leg${name}`].position).applyQuaternion(turned.pelvis).add(bones.pelvis.position), to = _b.subVectors(leg.ankle, hip), most = long + short, all = to.length() / most;
    if (all > STRAIGHT) leg.ankle.copy(hip).add(to.setLength(most * (1 - (1 - STRAIGHT) * exp((STRAIGHT - all) / (1 - STRAIGHT))))); // (never quite straight)
    const d = to.length(), a = (long * long - short * short + d * d) / (2 * d), out = sqrt(max(0, long * long - a * a));
    to.divideScalar(d);
    const front = _c.set(leg.side * 0.1, 0, 1); front.addScaledVector(to, -front.dot(to)).normalize();
    leg.knee.copy(hip).addScaledVector(to, a).addScaledVector(front, out);
    const mirror = (v, w) => w.copy(v).setX(v.x * leg.side);
    leg.bend = PI - Math.acos(clamp((long * long + short * short - d * d) / (2 * long * short), -1, 1));
    this._set(`leg${name}`, aimed(_q, mirror(rest.thigh, this._r ||= new THREE.Vector3()), this._t = (this._t || new THREE.Vector3()).subVectors(leg.knee, hip), front));
    this._set(`knee${name}`, aimed(_q, mirror(rest.shin, this._r), this._t.subVectors(leg.ankle, leg.knee), front));
    this._turn(`foot${name}`, leg.pitch, leg.side * 5 * DEG, 0);
    this._turn(`toes${name}`, leg.down ? min(0, leg.pitch) : leg.pitch * 0.75, leg.side * 5 * DEG, 0);
  }

  /** It hangs forward, and comes round to whoever he's passing. */
  _head(dt, eye, jolt) {
    const { look } = this, base = STOOP.pelvis + STOOP.spine + STOOP.chest;
    let yaw = 0, up = 14 * DEG;
    if (eye && look.much > 0) {
      const p = this._own(_a, eye), y = this.rest.pelvis.y + 0.5, side = atan2(p.x, p.z);
      if (Math.abs(side) < 125 * DEG) { yaw = clamp(side, -LOOK.most, LOOK.most); up = clamp(atan2(y - p.y, hypot(p.x, p.z)), -0.2, 0.7); }
    }
    const go = 1 - exp(-LOOK.fast * dt);
    look.yaw += (yaw * look.much - look.yaw) * go;
    look.up += (up - look.up) * go;
    const round = look.yaw / LOOK.most;
    this._turn('neck', base * 0.75 + 3 * DEG * jolt, look.yaw * LOOK.neck, 6 * DEG * round);
    this._turn('skull', look.up + 5 * DEG * jolt, look.yaw, 11 * DEG * round + 2 * DEG * sin(this.time * 0.7));
    const { jaw } = this.bones;
    jaw.quaternion.setFromEuler(_e.set((9 + 20 * look.much * Math.abs(round) + 3 * jolt) * DEG, 0, 2 * DEG * sin(this.time * 0.9)));
  }

  /** The ones on the rope: they swing, and his thighs push them out of the way. */
  _bodies(dt) {
    const { bones, turned, legs } = this, n = Math.ceil(dt / 0.02), h = n && dt / n;
    for (const b of this.hung) {
      const top = _a.copy(bones[b.name].position).applyQuaternion(turned.pelvis).add(bones.pelvis.position), leg = legs[b.side > 0 ? 0 : 1];
      // How his hips move, and how his thigh is in the way (it's out in front, or behind).
      const move = this._u = (this._u || new THREE.Vector3()).subVectors(top, b.was);
      if (b.fresh || !dt) { move.set(0, 0, 0); b.fresh = false; }
      b.was.copy(top);
      const thigh = (leg.knee.z - leg.hip.z) / 0.467, push = b.front ? max(0, thigh - 0.12) : min(0, thigh + 0.12);
      b.vz -= move.z / 0.12 * 0.5; b.vx -= move.x / 0.12 * 0.5;
      for (let i = 0; i < n; i++) {
        const w = 7.5 * b.pace;
        b.vz += (-w * (b.z - push * 0.7) - 1.5 * b.vz) * h; b.vx += (-w * (b.x - b.side * 0.03) - 1.5 * b.vx) * h;
        b.z += b.vz * h; b.x += b.vx * h;
      }
      // (x and z: how far its feet are out to that side of straight down.)
      this._turn(b.name, -clamp(b.z, -0.9, 0.9), 0.25 * sin(this.time * 0.5 + b.pace * 40), clamp(b.x, -0.6, 0.6));
    }
  }

  // ---------- the water he wades through ----------

  /** Drops off his legs: they fly by themselves, from where and when and how fast they were thrown. */
  _water() {
    const geo = new THREE.BufferGeometry(), dynamic = (n) => new THREE.BufferAttribute(new Float32Array(DROPS * n), n).setUsage(THREE.DynamicDrawUsage), { uHead, uTime, uWater } = PS1.uniforms;
    geo.setAttribute('position', dynamic(3));
    geo.setAttribute('aFly', dynamic(4));  // how fast, and how big
    geo.setAttribute('aBorn', dynamic(1));
    this.born = geo.attributes.aBorn.array.fill(-99);
    this.next = 0;
    this.now = { value: 0 };
    this.spray = new THREE.Points(geo, new THREE.ShaderMaterial({
      name: 'spray', transparent: true, depthWrite: false, uniforms: { uHead, uTime, uWater, uFog: this.uniforms.uFog, uMood: this.uniforms.uMood, uNow: this.now },
      vertexShader: /* glsl */`
        attribute vec4 aFly; attribute float aBorn; uniform vec3 uHead; uniform vec3 uWater; uniform float uNow; varying float vA;
        void main() {
          float t = uNow - aBorn;
          vec3 p = position + aFly.xyz * t - vec3( 0.0, 4.9 * t * t, 0.0 );
          float far = distance( p, uHead );
          vA = step( 0.0, t ) * step( uWater.x, p.y ) * smoothstep( 1.9, 0.5, t );
          gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
          gl_PointSize = vA > 0.0 ? max( 1.0, aFly.w * ( 1.0 + t ) * projectionMatrix[1][1] * 520.0 / far ) : 0.0;
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uFog; uniform vec4 uMood; varying float vA;
        void main() {
          if ( vA <= 0.0 ) discard;
          gl_FragColor = vec4( uFog * 1.12 + 0.012, vA * 0.45 * min( 1.0, uMood.x ) );
        }`,
    }));
    this.spray.frustumCulled = this.spray.visible = false;
    this.spray.renderOrder = 2;
    this.spray.name = 'spray';
    this.group.parent.add(this.spray);
  }
  /** So much water up from there, thrown this hard, on the whole along yaw. */
  splash(at, much, up, along = 0) {
    const { position: p, aFly: f, aBorn: b } = this.spray.geometry.attributes;
    for (let i = 0; i < much; i++) {
      const k = this.next++ % DROPS, a = rand(0, TAU), r = rand(0.4, 1), out = rand(0.2, 1.7);
      p.setXYZ(k, at.x + cos(a) * r, WATER + 0.02, at.z + sin(a) * r);
      f.setXYZW(k, cos(a) * out + sin(this.yaw) * along, up * rand(0.2, 1), sin(a) * out + cos(this.yaw) * along, rand(0.05, 0.15));
      b.setX(k, this.time + rand(0, 0.16));
    }
    for (const a of [p, f, b]) a.needsUpdate = true;
  }

  // ---------- just before each frame is drawn ----------

  /** much: how much of the mist you're in. mood: [how strong, how pale, how far off, how much the mist closes over him]. */
  draw(much, mood) {
    this.now.value = this.time || 0;
    this.group.visible = this.spray.visible = this.here && this.ready && much > 0 && this.k > 0.004;
    if (this.group.visible) this.mood.set(this.k * much * mood[0], mood[1], mood[2], mood[3]);
  }
}
