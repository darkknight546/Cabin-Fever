// What's out there in the mist on the lake.
//
// Nobody can see more than a few metres in it, so nearly all of this is shapes: a shade darker than the mist by day,
// a shade paler by night, and gone when you look at them for long. They stand on water that's far too deep to stand
// in, they go by in a row on one chain, somebody rows past, and a giant wades about furthest out of all (giant.js).
// Heads come up and watch. Once in a long while hands come up over the edge of the dock behind you. None of it does
// you any harm: it's there so that you'd rather not go out on the water, and hurry when you're on the dock.
//
// All of it keeps a long way off, further than you can see anything else, and it's rare: minutes go by with nothing
// at all out there but the mist.
//
// It's all on your own headset only. What you saw out there, the one next to you may not have seen.
//
// The figures are the drowned (drowned.js), drawn as shapes in the mist: how dark they are is worked out here from
// how far off they are, not from how thick the mist is, or there would never be anything to see.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { LAKE_SOUNDS } from '../sfx.js';
import { boatShell } from './lake-things.js';
import { KINDS, DRIFT, Copies, drownedAtlas, drownedShape, plain } from './drowned.js';
import { Giant } from './giant.js';
import { loadShape } from './forest.js';
import { WATER, LAKE, DOCK, DOCK_YAW, fromBank, bedAt, onDock, toDock, hasDock, LADDER } from './lake-layout.js';

const { sin, cos, min, max, hypot, atan2, PI, exp, abs, random, floor, sqrt } = Math;
const smooth = THREE.MathUtils.smoothstep, lerp = THREE.MathUtils.lerp, clamp = THREE.MathUtils.clamp;
const rand = (a, b) => a + random() * (b - a), one = (list) => list[floor(random() * list.length)];
const near = (a, b) => ((a - b + PI) % (2 * PI) + 2 * PI) % (2 * PI) - PI; // the short way round, from b to a
const NAMES = Object.keys(KINDS);

const HEARD = 34;            // metres from the bank that you begin to hear the lake
const STARED = 0.42;         // radians from the middle of your view that you're looking straight at it
const TOO_NEAR = 13;         // nobody out there waits for you to come closer than this
const FAR_OUT = 34;          // and the giant keeps at least this far off
const REACH = 26;            // how far off you can make out what stands on the water, more or less
const GIANT = { day: [1.5, 0, 45, 0.02], night: [1.9, 1, 45, 0.03] }; // how he's drawn (giant.js draw)
// Seconds between one thing and the next: on the bank, at the end of the dock, in the water. By night a little less than that.
// That's one, or none, each time you go fishing: a day is seven minutes. (The clock stands still while you aren't there.)
const EVERY = { bank: [280, 480], dock: [220, 400], water: [140, 260], night: 0.8 };
const AT_FIRST = [110, 300]; // and till the first of them
// And between one sound and the next: of a loon or the boards, and of something that's neither.
const LOONS = [14, 34], STRANGE = [60, 150];
const MOST = 26;             // figures at once
const LIMBS = 24;            // and lengths of chain and neck and oar
const HAND = 1.16;           // how big the hands on the dock are

// ---------- how they're drawn ----------

const VERT = (bends) => /* glsl */`
${bends ? DRIFT.head : 'uniform float uTime;\n'}
attribute vec4 aMood;
uniform vec3 uHead;
uniform float uSnap;
varying vec2 vUv;
varying vec3 vAt;
varying vec3 vOut;
varying vec4 vMood;
void main() {
  vec3 transformed = position;
  ${bends ? DRIFT.move : ''}
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
    m = modelMatrix * instanceMatrix;
  #endif
  vec4 at = m * vec4( transformed, 1.0 );
  vAt = at.xyz;
  vOut = mat3( m ) * normal;
  vUv = uv;
  vMood = aMood;
  vec3 rel = at.xyz - uHead;
  float grid = uSnap * 0.6 * max( 0.6, length( rel ) );
  at.xyz = uHead + floor( rel / grid + 0.5 ) * grid;
  gl_Position = projectionMatrix * viewMatrix * at;
}`;
// aMood: how strong it is (0 to 1), how pale, how far off you can still make it out (metres), and how high it's gone in the mist.
const FRAG = /* glsl */`
uniform sampler2D map;
uniform vec3 uFog;
uniform vec3 uHead;
uniform vec3 uWater;
uniform float uTime;
uniform float uThick;
uniform float uLit;
uniform float uSteps;
uniform float uDither;
varying vec2 vUv;
varying vec3 vAt;
varying vec3 vOut;
varying vec4 vMood;
float bayer( vec2 p ) {
  ivec2 q = ivec2( mod( p, 4.0 ) );
  float m[16] = float[16]( 0.,8.,2.,10., 12.,4.,14.,6., 3.,11.,1.,9., 15.,7.,13.,5. );
  return ( m[ q.x + q.y * 4 ] + 0.5 ) / 16.0 - 0.5;
}
void main() {
  float over = vAt.y - uWater.x;
  if ( over < 0.012 * sin( vAt.x * 7.0 + uTime * 1.3 ) ) discard;
  vec4 texel = texture2D( map, vUv );
  if ( texel.a < 0.5 ) discard;
  vec3 look = vAt - uHead, out_ = normalize( vOut );
  float far = length( look );
  // Soft at its edges, lost where the mist lies on the water, and with some of it drifting past in front.
  float edge = 0.4 + 0.6 * smoothstep( 0.0, 0.6, abs( dot( out_, look / far ) ) );
  float low = 0.3 + 0.7 * smoothstep( 0.0, 0.8, over ), high = 1.0 / ( 1.0 + max( 0.0, over - 1.6 ) * vMood.w );
  float wisp = 0.72 + 0.28 * sin( vAt.x * 1.1 + uTime * 0.37 + 2.0 * sin( vAt.y * 0.9 - uTime * 0.23 ) ) * sin( vAt.z * 1.3 - uTime * 0.29 + vAt.y * 1.7 );
  float k = clamp( vMood.x * exp( - far / vMood.z ) * edge * low * high * wisp, 0.0, 1.0 );
  vec3 skin = pow( texel.rgb, vec3( 1.0 / 2.2 ) );
  vec3 shape = mix( uFog * 0.12, uFog * 1.35 + vec3( 0.17, 0.215, 0.19 ) * ( 0.35 + 1.3 * dot( skin, vec3( 0.34 ) ) ), vMood.y );
  vec3 color = mix( uFog, shape, k );
  // Near enough to see it for what it is.
  color = mix( color, skin * uLit * ( 0.62 + 0.38 * out_.y ), exp( - uThick * far ) * min( 1.0, vMood.x * 1.6 ) );
  if ( uSteps > 0.0 ) color = floor( ( color + bayer( gl_FragCoord.xy ) * uDither / uSteps ) * uSteps + 0.5 ) / uSteps;
  gl_FragColor = vec4( color, 1.0 );
}`;
// (Shared by all of them, and set once a frame. The rest is ps1.js's.)
const own = { uFog: { value: new THREE.Color() }, uThick: { value: 0.8 }, uLit: { value: 1 } };
const made = {};
function shade(kind = '') {
  if (!made[kind]) {
    const { uHead, uSnap, uTime, uWater, uSteps, uDither } = PS1.uniforms;
    made[kind] = new THREE.ShaderMaterial({
      name: 'in the mist', vertexShader: VERT(!!kind), fragmentShader: FRAG, side: THREE.DoubleSide,
      uniforms: { map: { value: drownedAtlas() }, uHead, uSnap, uTime, uWater, uSteps, uDither, ...own, uNeck: { value: new THREE.Vector3(...(KINDS[kind]?.neck || [0, 0, 0])) } },
    });
  }
  return made[kind];
}

/** So many copies of one shape, each with a mood (and a look, if it has a head to turn). */
class Shapes extends Copies {
  constructor(parent, name, most, kind, geo) {
    super(parent, `mist:${name}`, most, shade(kind), geo);
    if (geo) this.moods(geo);
  }
  moods(geo) { geo.setAttribute('aMood', new THREE.InstancedBufferAttribute(new Float32Array(this.most * 4), 4).setUsage(THREE.DynamicDrawUsage)); this.mesh.geometry = geo; }
  put(matrix, mood, look = null) {
    const { mesh } = this, a = mesh.geometry.attributes.aMood;
    if (!a || !this.add(matrix, 1, look)) return;
    a.array.set(mood, (mesh.count - 1) * 4);
  }
  show() {
    super.show();
    const a = this.mesh.geometry.attributes.aMood;
    if (a && this.mesh.visible) { a.clearUpdateRanges(); a.addUpdateRange(0, this.mesh.count * 4); a.needsUpdate = true; }
  }
}

/** Everything of a shape shows the same bit of the picture: weathered stone and wood (drowned.js STONE). */
function weathered(geo) {
  const p = geo.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { const f = (v) => ((v % 1) + 1) % 1; uv[i * 2] = (930 + 60 * f(p.getX(i) * 0.9 + p.getZ(i) * 0.7)) / 1024; uv[i * 2 + 1] = (434 + 76 * f(p.getY(i) * 0.6)) / 512; }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}
/** The other hand of a pair. */
function mirrored(geo) {
  const g = geo.clone(), i = g.index;
  for (const name of ['position', 'normal']) { const a = g.attributes[name]; for (let k = 0; k < a.count; k++) a.setX(k, -a.getX(k)); }
  for (let k = 0; k < i.count; k += 3) { const b = i.getX(k + 1); i.setX(k + 1, i.getX(k + 2)); i.setX(k + 2, b); }
  return g;
}
/** What's left of a church, with the water up to its belfry. */
function steeple() {
  const parts = [], add = (g, x, y, z, rz = 0) => parts.push(g.rotateZ(rz).translate(x, y, z).toNonIndexed());
  add(new THREE.BoxGeometry(2.3, 6, 2.3), 0, -2.2, 0);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) add(new THREE.BoxGeometry(0.34, 1.7, 0.34), x * 0.96, 1.6, z * 0.96); // the belfry: open between its posts
  add(new THREE.BoxGeometry(2.7, 0.2, 2.7), 0, 2.52, 0);
  add(new THREE.ConeGeometry(1.8, 4.6, 4).rotateY(PI / 4), 0, 4.9, 0);
  add(new THREE.BoxGeometry(0.1, 1.1, 0.1), 0, 7.5, 0);
  add(new THREE.BoxGeometry(0.62, 0.1, 0.1), 0.05, 7.66, 0, 0.5);
  add(new THREE.CylinderGeometry(0.16, 0.42, 0.62, 8, 1, true), 0, 1.75, 0); // its bell
  const pos = [], nor = [];
  for (const g of parts) { pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return weathered(geo);
}
const STEEPLE = (() => { const [x, z] = onDock(34, 7.5); return { x, z, yaw: DOCK_YAW + 0.5, lean: [0.05, 0.19], reach: 21 }; })();
export { STEEPLE };

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _s = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

export class Haunts {
  /** level: the cabin's (or anything with a ctx and a director). lake: what they're out on. */
  constructor(level, lake) {
    this.level = level;
    this.lake = lake;
    this.group = new THREE.Group();
    this.group.name = 'haunts';
    lake.group.add(this.group);
    this.time = this.dt = 0;
    this.eye = new THREE.Vector3(0, 1.6, 0);
    this.yaw = 0;            // which way you look
    this.figures = [];       // everybody out there just now
    this.limbs = [];         // {a, b, r, mood}: lengths of whatever isn't a figure, this frame
    this.boat = this.crane = null; // {x, z, yaw, ...}, and the head on the long neck
    this.peep = null;        // the head that comes up between the hands: {x, z, turn, out}
    this.hands = [];         // on the edge of the dock: {s, w, turn, out: 0 to 1, side}
    this.act = null;         // what's going on: a generator that's stepped every frame
    this.last = '';
    this.next = rand(...AT_FIRST); // seconds till something else does
    this.since = 0;          // how many of them there have been since the giant went by
    this.sound = 5;          // ...till you hear a loon, or the boards
    this.strange = rand(...STRANGE); // ...and something that's neither
    this.hush = 0;           // 0 to 1: how quiet it has gone (frogs, and the lantern burns low)
    this.quiet = 0;          // and how quiet it's going to be
    this.fetched = false;
    this.shapes = {};
    for (const kind of NAMES) {
      const c = this.shapes[kind] = new Shapes(this.group, kind, MOST, kind, null);
      drownedShape(kind, MOST, (g) => { if (!level.gone) c.moods(g); });
    }
    const lone = (name, most, geo) => (this.shapes[name] = new Shapes(this.group, name, most, '', geo));
    lone('limb', LIMBS, weathered(new THREE.CylinderGeometry(0.72, 1, 1, 7, 1).translate(0, 0.5, 0)));
    lone('boat', 1, weathered(boatShell()));
    lone('steeple', 1, steeple());
    lone('head', 2, null);
    loadShape('drowned_head', (g) => { if (!level.gone) this.shapes.head.moods(g.clone()); });
    this.arms = [-1, 1].map((side) => new Copies(this.group, `hand on the dock, ${side}`, 1, plain(true)));
    loadShape('drowned_arm', (g) => { if (!level.gone) this.arms.forEach((c, i) => { c.mesh.geometry = i ? g.clone() : mirrored(g); }); });
    this.brow = new Copies(this.group, 'head at the dock', 1, plain(true));
    loadShape('drowned_head', (g) => { if (!level.gone) this.brow.mesh.geometry = g.clone(); });
    this.trunk = new Copies(this.group, 'shoulders at the dock', 1, plain(true));
    loadShape('drowned_trunk', (g) => { if (!level.gone) this.trunk.mesh.geometry = g.clone(); });
    this.giant = new Giant(this.group, own);
    this._mist();
    _e.set(STEEPLE.lean[0], STEEPLE.yaw, STEEPLE.lean[1]);
    this.steeple = new THREE.Matrix4().compose(new THREE.Vector3(STEEPLE.x, WATER, STEEPLE.z), new THREE.Quaternion().setFromEuler(_e), new THREE.Vector3(1, 1, 1));
    level.solidBox?.([2.3, 6, 2.3], this.steeple.clone().multiply(new THREE.Matrix4().makeTranslation(0, -2.2, 0)));
    level.solidPost?.([0, 2.6, 0], [0, 7.2, 0], 1.3, 0.05, { matrix: this.steeple });
  }

  get atNight() { return this.level.director.dark > 0.5; }

  // ---------- every frame ----------

  update(dt) {
    const { player, sfx } = this.level.ctx, { eye } = this;
    this.time += dt;
    this.dt = dt;
    eye.copy(player.headPos);
    if (hypot(player.headDir.x, player.headDir.z) > 0.05) this.yaw = atan2(player.headDir.x, player.headDir.z);
    const off = hypot(eye.x - LAKE.x, eye.z - LAKE.z) - LAKE.long; // metres from the bank, or less
    if (off < HEARD && !this.fetched) { this.fetched = true; sfx.load(LAKE_SOUNDS); this.giant.fetch(); }
    this._listen(dt, off);
    this.hush += clamp(this.quiet - this.hush, -dt / 5, dt / 0.6);
    const here = this.lake.inMist > 0.13 && !this.lake.wet;
    if (!here) {
      if (this.act || this.figures.length || this.hands.length) this.clear();
      return;
    }
    this.limbs.length = 0;
    if (this.act) {
      if (this.act.next().done) { this.act = null; this.quiet = 0; this.next = this._wait(); }
    } else if ((this.next -= dt) <= 0) this.start();
    for (const f of this.figures) this._figure(f, dt);
    this.figures = this.figures.filter((f) => f.k > 0.002 || f.goal > 0);
  }

  clear() {
    if (this.act) this.next = this._wait(); // (that was one of them, even if you've missed the end of it)
    this.act = this.boat = null;
    this.giant.end();
    this.figures.length = this.limbs.length = this.hands.length = 0;
    this.crane = this.peep = null;
    this.quiet = 0;
  }

  /** Where you are, for whoever is out there: on the bank, out on the dock, or in the water. */
  get place() {
    const { eye } = this;
    if (hasDock(eye.x, eye.z, 0.2) && eye.y > DOCK.top) return toDock(eye.x, eye.z)[0] > 5.5 ? 'dock' : 'bank';
    return fromBank(eye.x, eye.z) > 0.6 ? 'water' : 'bank';
  }

  _wait() { return rand(...EVERY[this.place]) * (this.atNight ? EVERY.night : 1); }

  /** Something begins. name: this one (or whatever suits the place and the hour). at: where, if that's one that has to be told. */
  start(name = null, at = null) {
    const { place, atNight: night } = this, out = place !== 'bank';
    const odds = {
      watch: 3.4, row: 1.4, heads: out ? 1.6 : 0.6, crowd: night ? 1.8 : 1.1, march: 1.5, neck: out ? 1.2 : 0.7, stride: 1.6 + 2 * this.since, // (sooner or later you see him)
      run: night ? 1 : 0.6, hands: place === 'dock' ? (night ? 0.8 : 0.3) : 0, ring: place === 'water' || (night && out) ? 1.6 : 0, behind: toDock(this.eye.x, this.eye.z)[0] > 10 && place === 'dock' ? 1 : 0,
    };
    delete odds[this.last];
    if (!name) {
      let n = random() * Object.values(odds).reduce((a, b) => a + b, 0);
      name = Object.keys(odds).find((k) => (n -= odds[k]) < 0) || 'watch';
    }
    this.last = name;
    this.since = name === 'stride' ? 0 : this.since + 1;
    this.act = this[`_${name}`](at);
  }

  // ---------- somebody ----------

  /**
   * Somewhere on the water: so far from you, and so many radians to one side of where you look. {x, z, side}, or null
   * if there's only land there, or the dock.
   */
  _spot(close, far, inner, outer, side = random() < 0.5 ? -1 : 1) {
    for (let i = 0; i < 16; i++, side = i % 3 ? side : -side) {
      const a = this.yaw + side * rand(inner, outer), r = rand(close, far), x = this.eye.x + sin(a) * r, z = this.eye.z + cos(a) * r;
      if (this._clear(x, z)) return { x, z, side };
    }
    return null;
  }

  _clear(x, z) { return fromBank(x, z) > 0.8 && !hasDock(x, z, 1.5) && hypot(x - STEEPLE.x, z - STEEPLE.z) > 3.5; }

  /** Somebody new, standing in the water up to here (deep: metres; it's far too deep to stand there, most places). */
  _add(kind, { x, z }, { strong = 1, rate = 0.5, deep = rand(0.2, 0.7), reach = REACH, turn = null, pale = null } = {}) {
    const y = max(bedAt(x, z), WATER - deep);
    const f = {
      kind, x, y, z, turn: turn ?? this._to(x, z), head: 0, nod: 0, k: 0, goal: strong * (this.atNight ? 1.5 : 1), rate, reach, pale: pale ?? (this.atNight ? 1 : random() < 0.12 ? 0.8 : 0),
      size: rand(0.96, 1.12), phase: rand(0, 6.28), lean: 0, tilt: 0, eyes: true, stared: 0, loose: 1,
    };
    this.figures.push(f);
    return f;
  }

  /** The way it would have to face, here, to look at you. */
  _to(x, z) { return atan2(this.eye.x - x, this.eye.z - z); }
  _far(p) { return hypot(p.x - this.eye.x, p.z - this.eye.z); }
  /** How far it is to one side of the middle of your view, in radians. */
  _aside(p) { return abs(near(atan2(p.x - this.eye.x, p.z - this.eye.z), this.yaw)); }

  _figure(f, dt) {
    f.k += clamp(f.goal - f.k, -f.rate * dt, f.rate * dt);
    f.stared = this._aside(f) < STARED ? f.stared + dt : max(0, f.stared - dt * 0.4);
    if (!f.eyes) return;
    const turn = clamp(near(this._to(f.x, f.z), f.turn), -1.25, 1.25);
    f.head += clamp(turn - f.head, -0.7 * dt, 0.7 * dt);
  }

  /** They all go, into the mist. */
  *_fade(list, rate = 0.5) {
    for (const f of list) { f.goal = 0; f.rate = rate; }
    while (list.some((f) => f.k > 0.01)) yield;
  }

  /** Straight down, without a ripple. */
  *_sink(f, pace = 0.55) {
    const top = KINDS[f.kind].tall * f.size;
    this._sfx('bubbles', f, 0.35);
    for (let v = 0; f.y + top > WATER - 0.1;) { v = min(pace, v + pace * this.dt); f.y -= v * this.dt; f.nod = min(0.5, f.nod + 0.3 * this.dt); yield; }
    f.goal = f.k = 0;
  }

  _sfx(name, at, volume = 1, opts = {}) { this.level.ctx.sfx.play(name, _a.set(at.x, at.y !== undefined && at.y > WATER ? at.y : WATER + 0.5, at.z), { near: 7, volume, ...opts }); }

  *_rest(seconds) { for (let t = 0; t < seconds; t += this.dt) yield; }

  // ---------- what goes on ----------

  /** One of them, at the edge of your sight. Look at it, and it sinks. Don't, and it's nearer. */
  *_watch() {
    const at = this._spot(20, 28, 0.3, 0.9) || this._spot(18, 32, 0, 1.6);
    if (!at) return;
    const f = this._add(one(NAMES), at, { strong: 1.3 });
    let t = 0, moved = 0;
    while (f.stared < 1.5 && this._far(f) > TOO_NEAR && t < 26) {
      t += this.dt;
      if (this._aside(f) > 0.95 && (moved += this.dt) > 3.2) { // you looked away
        moved = 0;
        const go = min(2.6, this._far(f) - 15.5), a = this._to(f.x, f.z), x = f.x + sin(a) * go, z = f.z + cos(a) * go;
        if (go > 0.3 && this._clear(x, z)) { f.x = x; f.z = z; f.y = max(bedAt(x, z), f.y); f.turn = this._to(x, z); if (random() < 0.5) this._sfx('lake_splash', f, 0.4); }
      }
      yield;
    }
    if (t >= 26) yield* this._fade([f], 0.3); else { this.quiet = 0.7; yield* this._sink(f, this._far(f) < TOO_NEAR ? 1.1 : 0.45); }
  }

  /** What you had on your hook wasn't a fish (game/rod.js). It comes up where the line went in, and looks at you. */
  *_caught(at) {
    this.figures.length = this.hands.length = 0;
    this.peep = this.boat = this.crane = null;
    this.quiet = 1;
    const kind = one(['bride', 'sailor']), up = KINDS[kind].head[1], f = this._add(kind, at, { strong: this.atNight ? 1.75 : 2.6, rate: 6, deep: up + 0.3, reach: 13, pale: this.atNight ? 1 : 0.35 });
    f.y = WATER - up - 0.3;
    f.loose = 2.4;
    this._sfx('bubbles', f, 0.9);
    yield* this._rest(0.5);
    this._sfx('lake_splash', f, 0.7);
    // Slowly at first, its hair, its face; as far as its chest.
    for (let t = 0; t < 4.6; t += this.dt) { f.y = min(WATER - up * 0.62, f.y + (0.18 + 0.3 * t) * this.dt); f.nod = lerp(0.5, -0.32, min(1, t / 2.4)); yield; }
    this._sfx('lake_moan', f, 0.9, { near: 2 });
    yield* this._rest(1.1);
    yield* this._sink(f, 1.3);
  }

  /** On the path you came by, back there behind the dock, when you turn round. */
  *_behind() {
    const [x, z] = onDock(-7.4, rand(-0.9, 0)), f = this._add(one(NAMES), { x, z }, { strong: 1.05 });
    f.y = -0.02;
    for (let t = 0; t < 30 && f.stared < 2.6 && this._far(f) > TOO_NEAR; t += this.dt) yield;
    this.quiet = 0.8;
    yield* this._fade([f], 0.7);
  }

  /** A whole row of them, a long way out, turned away. Then their heads come round. */
  *_crowd() {
    const at = this._spot(26, 32, 0, 0.6);
    if (!at) return;
    const a0 = atan2(at.x - this.eye.x, at.z - this.eye.z), r = this._far(at), all = [], n = 11 + floor(random() * 6), away = random() < 0.5 ? 1.1 : -1.1;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i - n / 2) * 0.062 + rand(-0.014, 0.014), d = r + rand(-1.6, 2), x = this.eye.x + sin(a) * d, z = this.eye.z + cos(a) * d;
      if (this._clear(x, z)) { const f = this._add(one(NAMES), { x, z }, { strong: 1.35, rate: 0.25 }); f.turn += away; f.eyes = false; all.push(f); }
    }
    this.quiet = 1;
    this._sfx('lake_hum', at, 0.9, { near: 12 });
    yield* this._rest(rand(4.5, 6.5));
    for (const f of all) f.eyes = true;
    this._sfx('lake_whisper', at, 0.8, { near: 12 });
    for (let t = 0; t < 8 && !all.some((f) => this._far(f) < TOO_NEAR); t += this.dt) yield;
    yield* this._fade(all, 0.3);
  }

  /** One after the other, on one chain. */
  *_march() {
    const at = this._spot(21, 27, 0.3, 0.7) || this._spot(20, 30, 0, 1.2);
    if (!at) return;
    const way = atan2(at.x - this.eye.x, at.z - this.eye.z) - at.side * PI / 2, dx = sin(way), dz = cos(way), n = 6 + floor(random() * 4), all = [];
    for (let i = 0; i < n; i++) {
      const p = { x: at.x - dx * i * 1.45, z: at.z - dz * i * 1.45 }, f = this._add(i % 3 === 1 ? 'shroud' : one(['keeper', 'sailor', 'bride']), p, { strong: 1.35, rate: 0.35, deep: 0.4, turn: way });
      f.eyes = false; f.size = 1.02; f.beat = i * 0.9; f.base = f.y;
      all.push(f);
    }
    let step = 0, looked = false;
    for (let t = 0; t < 21; t += this.dt) {
      if ((step -= this.dt) < 0) { step = rand(2.1, 2.9); this._sfx(random() < 0.6 ? 'lake_drag' : 'lake_chain', all[floor(random() * n)], 0.85); }
      if (!looked && t > 6 && all.some((f) => f.stared > 1)) { looked = true; const f = all[n - 1]; f.eyes = true; } // only the last one looks
      if (t > 17) for (const f of all) { f.goal = 0; f.rate = 0.3; }
      for (const f of all) {
        const s = sin(this.time * 2.6 + f.beat), go = 0.62 * (0.6 + 0.4 * abs(s));
        f.x += dx * go * this.dt; f.z += dz * go * this.dt;
        f.y = f.base + 0.05 * abs(s); f.lean = 0.16 + 0.05 * s; f.tilt = 0.07 * cos(this.time * 1.3 + f.beat);
        if (hasDock(f.x, f.z, 1) || fromBank(f.x, f.z) < 0.4) f.goal = 0;
      }
      for (let i = 1; i < n; i++) this._chain(all[i - 1], all[i], 1.02);
      yield;
    }
    yield* this._fade(all);
  }

  /** What two of them have between them, sagging. */
  _chain(p, q, high) {
    const k = min(p.k, q.k) * 0.9, y0 = p.y + high, y1 = q.y + high, mx = (p.x + q.x) / 2, mz = (p.z + q.z) / 2, my = (y0 + y1) / 2 - 0.26;
    this._limb([p.x, y0, p.z], [mx, my, mz], 0.028, [k, p.pale, REACH, 0]);
    this._limb([mx, my, mz], [q.x, y1, q.z], 0.028, [k, p.pale, REACH, 0]);
  }

  _limb(a, b, r, mood) { this.limbs.push({ a, b, r, mood }); }

  /** Somebody rows by, and somebody stands in the back of it. */
  *_row() {
    const at = this._spot(20, 26, 0.35, 0.75) || this._spot(19, 30, 0, 1.4);
    if (!at) return;
    const way = atan2(at.x - this.eye.x, at.z - this.eye.z) - at.side * (PI / 2 - 0.12), dx = sin(way), dz = cos(way);
    const boat = this.boat = { x: at.x, z: at.z, yaw: way + PI, k: 0, pale: this.atNight ? 1 : 0, pitch: 0 };
    const rower = this._add('keeper', at, { strong: 1.35, rate: 0.35, deep: 0.3, turn: way + PI, pale: boat.pale }), other = this._add(one(['shroud', 'bride']), at, { strong: 1.35, rate: 0.35, deep: 0, pale: boat.pale });
    rower.eyes = false;
    let v = 0.4, stroke = 0, pulled = true;
    for (let t = 0; t < 25; t += this.dt) {
      stroke = (stroke + this.dt / 3.4) % 1;
      const pull = stroke < 0.42 ? sin(stroke / 0.42 * PI) : 0;
      if (pull && !pulled) this._sfx('lake_row', boat, 0.95);
      pulled = pull > 0;
      v += (pull * 1.5 - v * 0.55) * this.dt;
      boat.x += dx * v * this.dt; boat.z += dz * v * this.dt;
      if (t > 20 || hasDock(boat.x, boat.z, 2.2) || fromBank(boat.x, boat.z) < 1.5 || this._far(boat) < TOO_NEAR) { rower.goal = other.goal = 0; rower.rate = other.rate = 0.45; }
      boat.k = rower.k;
      boat.pitch = 0.03 * sin(this.time * 1.1);
      const lean = stroke < 0.42 ? lerp(0.42, -0.22, stroke / 0.42) : lerp(-0.22, 0.42, (stroke - 0.42) / 0.58);
      rower.x = boat.x; rower.z = boat.z; rower.y = WATER - 0.42; rower.lean = lean;
      other.x = boat.x - dx * 1.12; other.z = boat.z - dz * 1.12; other.y = WATER + 0.16; other.turn += clamp(near(this._to(other.x, other.z), other.turn), -0.5 * this.dt, 0.5 * this.dt); other.tilt = boat.pitch;
      // The oars: in the water while he pulls, over it on the way back.
      const swing = lerp(-0.55, 0.55, (lean + 0.22) / 0.64), up = pull ? -0.1 : 0.16;
      for (const s of [-1, 1]) {
        const px = dz * s, pz = -dx * s, hx = boat.x + px * 0.52, hz = boat.z + pz * 0.52, out = 1.75, ox = px * cos(swing) + dx * sin(swing), oz = pz * cos(swing) + dz * sin(swing);
        this._limb([hx - ox * 0.55, WATER + 0.72, hz - oz * 0.55], [hx + ox * out, WATER + up, hz + oz * out], 0.045, [boat.k * 1.1, boat.pale, REACH, 0]);
      }
      if (rower.goal === 0 && rower.k < 0.01) break;
      yield;
    }
    this.boat = null;
    yield* this._fade([rower, other]);
  }

  /** Heads, eyes just over the water. Each one you look at goes under. */
  *_heads() {
    const all = [], n = 3 + floor(random() * 4);
    for (let i = 0; i < n; i++) {
      const at = this._spot(14, 20, 0.1, 1.2);
      if (!at || all.some((f) => hypot(f.x - at.x, f.z - at.z) < 2)) continue;
      const kind = one(['bride', 'sailor', 'sailor', 'shroud', 'keeper']), f = this._add(kind, at, { strong: 1.9, rate: 0.9, deep: KINDS[kind].head[1] + 0.3 });
      f.top = WATER - (KINDS[kind].head[1] - 0.05) * f.size; f.y = f.top - 0.35; f.wait = rand(0, 3);
      all.push(f);
    }
    for (let t = 0; t < 20 && all.some((f) => f.goal); t += this.dt) {
      for (const f of all) {
        if ((f.wait -= this.dt) > 0 || !f.goal) continue;
        if (f.gone || (f.gone = f.stared > 0.8 || t > 15 || this._far(f) < 9)) { f.y -= 0.42 * this.dt; if (f.y < f.top - 0.36) { f.goal = f.k = 0; this._sfx('plop', f, 0.5, { rate: 0.7 }); } } else f.y = min(f.top + 0.02 * sin(this.time * 1.4 + f.phase), f.y + 0.16 * this.dt);
      }
      yield;
    }
  }

  /** It comes up out of the water, higher and higher, and there's a head on it. */
  *_neck() {
    const at = this._spot(22, 29, 0.1, 0.7);
    if (!at) return;
    const n = 9, tall = rand(5.4, 7), pale = this.atNight ? 1 : 0, pts = Array.from({ length: n + 1 }, () => [0, 0, 0]);
    let up = 0, k = this.atNight ? 2 : 1.4, stared = 0, sway = rand(0, 6);
    this.quiet = 1;
    this._sfx('lake_splash', at, 0.8);
    this._sfx('lake_moan', at, 0.9, { near: 10 });
    const head = this.crane = { x: at.x, y: WATER, z: at.z, turn: 0, nod: 0, k: 0, pale };
    for (let t = 0; t < 22; t += this.dt) {
      stared = this._aside(at) < STARED ? stared + this.dt : stared;
      const down = t > 11 || stared > 3.6 || this._far(at) < TOO_NEAR;
      if (down) t = max(t, 11);
      up = clamp(up + (down ? -0.42 : 0.26) * this.dt, 0, 1);
      if (down && up === 0) break;
      const to = this._to(at.x, at.z), dx = sin(to), dz = cos(to), h = tall * up;
      for (let i = 0; i <= n; i++) {
        const u = i / n, bend = 0.9 * u * u * up, side = 0.5 * sin(this.time * 0.8 + sway + u * 2.6) * u;
        pts[i][0] = at.x + dx * bend * 1.6 + dz * side; pts[i][1] = WATER - 0.3 + (h + 0.3) * (u - 0.22 * up * u ** 5); pts[i][2] = at.z + dz * bend * 1.6 - dx * side;
        if (i) this._limb(pts[i - 1], pts[i], lerp(0.27, 0.11, u), [k, pale, REACH, 0]);
      }
      const [x, y, z] = pts[n];
      Object.assign(head, { x, y, z, k: up > 0.06 ? k : 0, turn: this._to(x, z), nod: -clamp(atan2(y - this.eye.y, this._far(head)), 0, 0.9), roll: 0.35 * sin(this.time * 0.5 + sway) });
      yield;
    }
    this.crane = null;
    this._sfx('lake_splash', at, 0.8);
  }

  /**
   * Where the giant can wade by, a long way out: {x, z, yaw, long (metres)}, or null. Straight on over deep water, never
   * nearer to you than FAR_OUT, as much across the middle of your view as there is room for.
   */
  _wide() {
    const { eye } = this;
    let best = null, most = 0;
    for (let i = 0; i < 90; i++) {
      const a = this.yaw + rand(-1, 1), r = rand(FAR_OUT + 1, FAR_OUT + 16), x = eye.x + sin(a) * r, z = eye.z + cos(a) * r;
      if (!this._deep(x, z)) continue;
      const yaw = a + (random() < 0.5 ? -1 : 1) * (PI / 2 + rand(-0.3, 0.3)), dx = sin(yaw), dz = cos(yaw), ends = [-1, 1].map((way) => {
        let d = 0;
        while (d < 24 && this._deep(x + dx * way * (d + 1.5), z + dz * way * (d + 1.5))) d += 1.5;
        return d;
      });
      const long = ends[0] + ends[1], good = min(long, 40) - 12 * abs(near(a, this.yaw)) - 0.35 * (r - FAR_OUT) - 0.2 * abs(ends[0] - ends[1]);
      if (long > 29 && (!best || good > most)) { most = good; best = { x: x - dx * ends[0], z: z - dz * ends[0], yaw, long }; }
    }
    return best;
  }
  _deep(x, z) { return fromBank(x, z) > 3.2 && !hasDock(x, z, 5) && hypot(x - STEEPLE.x, z - STEEPLE.z) > 5 && this._far({ x, z }) > FAR_OUT; }

  /** Something as tall as the trees wades by, as far out as you can still make out anything that big (giant.js). */
  *_stride() {
    const { giant } = this, { player } = this.level.ctx, way = giant.ready && this._wide();
    if (!way) return;
    giant.begin(way.x, way.z, way.yaw);
    this.quiet = 1;
    const rings = [], turns = min(way.long * rand(0.34, 0.46), way.long - 21), stands = rand(5, 7);
    let gone = 0, stood = 0, said = false;
    this._sfx('lake_huge', { x: way.x, y: 8, z: way.z }, 0.9, { near: 12 });
    for (let t = 0; t < 40; t += this.dt) {
      gone = hypot(giant.at.x - way.x, giant.at.z - way.z);
      const going = gone > way.long - 11 || this._far(giant.at) < FAR_OUT * 0.6;
      giant.k = clamp(giant.k + (going ? -0.26 : 0.3) * this.dt, 0, 1);
      if (going && giant.k <= 0) break;
      // Half way he stops, and his head comes round to you. He stands there a while, and goes on with his eyes on you.
      giant.halts = gone > turns && stood < stands && !going;
      if (giant.halts && giant.pace < 0.3) stood += this.dt;
      giant.look.much = stood > 0.5 && !going ? 1 : 0;
      if (stood > 1.6 && !said) { // ...and out of his mouth, very low and long, comes a woman crying
        said = true;
        const from = { x: giant.at.x, y: 13, z: giant.at.z };
        this._sfx('lake_huge', from, 1.2, { near: 14, rate: 0.8 });
        this._sfx('lake_moan', from, 1.5, { near: 20, rate: rand(0.5, 0.56) });
      }
      for (const { lands, out, at } of giant.step(this.dt, this.eye)) {
        if (lands) {
          this._sfx('giant_step', at, 1.6, { near: 20, rate: rand(0.9, 1.02) });
          for (const h of player.hands) player.buzz(h, 0.18 * giant.k, 160);
          for (let i = 0; i < 3; i++) rings.push({ late: 2.2 + 0.5 * i + rand(0, 0.4), a: rand(-0.9, 0.9), r: rand(2.5, 6) }); // it gets to you a little later
        } else {
          giant.splash(at, out ? 26 : 40, out ? 4 : 5.5, out ? 1.6 : 0.6);
          this._sfx('wade', at, 1.3, { near: 14, rate: out ? rand(0.42, 0.5) : rand(0.34, 0.4) });
        }
      }
      for (const r of rings) if ((r.late -= this.dt) <= 0 && !r.was) {
        r.was = true;
        const a = atan2(giant.at.x - this.eye.x, giant.at.z - this.eye.z) + r.a, x = this.eye.x + sin(a) * r.r, z = this.eye.z + cos(a) * r.r;
        if (fromBank(x, z) > 0.3 && !hasDock(x, z)) this.lake.ring?.(x, z, rand(0.5, 1));
      }
      yield;
    }
    giant.end();
  }

  /** Across in front of you, as fast as anyone could on land. */
  *_run() {
    const at = this._spot(18, 23, 0.4, 0.6);
    if (!at) return;
    const way = atan2(at.x - this.eye.x, at.z - this.eye.z) - at.side * (PI / 2 + 0.1), f = this._add('sailor', at, { strong: 1.6, rate: 3, deep: 0.5, turn: way });
    let step = 0;
    this.quiet = 1;
    for (let t = 0; t < 3.6; t += this.dt) {
      const s = sin(t * 13);
      f.x += sin(way) * 6.4 * this.dt; f.z += cos(way) * 6.4 * this.dt;
      f.y = WATER - 0.42 + 0.09 * abs(s); f.lean = 0.42 + 0.06 * s; f.tilt = 0.1 * cos(t * 6.5); f.loose = 3;
      if ((step -= this.dt) < 0) { step = 0.25; this._sfx('wade', f, 0.95, { rate: rand(1.15, 1.4) }); }
      if (hasDock(f.x, f.z, 0.9) || fromBank(f.x, f.z) < 0.4 || t > 3.2) { f.goal = 0; f.rate = 4; }
      yield;
    }
    yield* this._fade([f], 4);
  }

  /** All round you. Whichever you aren't looking at come closer. */
  *_ring() {
    const n = 13, all = [], a0 = rand(0, 6), r0 = 22;
    for (let i = 0; i < n; i++) {
      const a = a0 + i / n * 2 * PI + rand(-0.1, 0.1), at = { x: this.eye.x + sin(a) * r0, z: this.eye.z + cos(a) * r0 };
      if (this._clear(at.x, at.z)) all.push(this._add(one(NAMES), at, { strong: 1.35, rate: 0.25, deep: rand(0.55, 1.1) }));
    }
    if (all.length < 3) { yield* this._fade(all, 2); return; }
    this.quiet = 1;
    this._sfx('lake_hum', all[0], 0.9, { near: 11 });
    for (let t = 0; t < 19 && !(t > 6 && all.every((f) => this._far(f) < 17)); t += this.dt) {
      for (const f of all) {
        if (this._aside(f) < 0.8 || this._far(f) < 16) continue;
        const a = this._to(f.x, f.z), x = f.x + sin(a) * 0.6 * this.dt, z = f.z + cos(a) * 0.6 * this.dt;
        if (this._clear(x, z)) { f.x = x; f.z = z; f.turn = a; }
      }
      yield;
    }
    this._sfx('lake_moan', this.eye, 0.9);
    const down = all.map((f) => this._sink(f, 0.9));
    while (down.length) { for (let i = down.length - 1; i >= 0; i--) if (down[i].next().done) down.splice(i, 1); yield; }
  }

  /** Hands, on the edge of the boards near you, where you aren't looking. Give them time, and somebody looks over the edge. */
  *_hands() {
    const { eye } = this, [s, w] = toDock(eye.x, eye.z);
    let best = null;
    for (let i = 0; i < 24; i++) { // along either side, or the end
      const end = s > DOCK.end.from && random() < 0.35, side = random() < 0.5 ? -1 : 1, hs = end ? DOCK.to : clamp(s + rand(-2.4, 2), 1, DOCK.to - 0.4), hw = end ? clamp(w + rand(-1.5, 1.5), -1.9, 1.6) : side * (hs > DOCK.end.from ? DOCK.end.half : DOCK.half);
      const [x, z] = onDock(hs, hw), p = { x, z, end, side }, far = this._far(p);
      if (end ? abs(hw - LADDER.w) < 0.75 : abs(hs - DOCK.end.from) < 0.5) continue; // (not on the ladder, or round a corner)
      if (this.lake.clutter.some((c) => hypot(c.s - hs, c.w - hw) < 0.55)) continue; // (nor through a post)
      if (far > 0.9 && far < 3 && this._aside(p) > 0.85 && (!best || abs(this._aside(p) - 1.5) < abs(this._aside(best) - 1.5))) best = p;
    }
    if (!best) return;
    // Which way is in, from that edge.
    const turn = best.end ? DOCK_YAW + PI : DOCK_YAW + (best.side > 0 ? -PI / 2 : PI / 2), ax = cos(turn), az = -sin(turn), last = rand(9, 14), loud = this.atNight ? 0.9 : 0.6;
    this.hands = [-1, 1].map((h) => ({ x: best.x + ax * h * 0.24, z: best.z + az * h * 0.24, turn: turn - h * rand(0.02, 0.22), side: h, out: 0, late: h > 0 ? 0.8 : 0, was: false }));
    let seen = 0, away = false, hurry = 0.7;
    this._sfx('lake_splash', best, 0.25);
    for (let t = 0; t < 20; t += this.dt) {
      seen = this._aside(best) < 0.6 ? seen + this.dt : seen;
      if (!away && (seen > (this.peep ? 0.45 : 0.9) || t > last || this._far(best) > 5)) { away = true; if (seen > 0.4) hurry = 2.8; }
      for (const h of this.hands) {
        h.out = away ? h.out - this.dt * hurry : t < h.late ? 0 : min(1, h.out + this.dt * 0.85);
        if (h.out > 0.9 && !h.was) { h.was = true; this._sfx('dock_creak', best, loud, { near: 1.2 }); }
      }
      if (!this.peep && !away && t > 3.6) { this.peep = { x: best.x, z: best.z, turn, out: 0 }; this._sfx('bubbles', best, loud * 0.6, { near: 1.2, rate: 0.8 }); }
      if (this.peep) this.peep.out = clamp(this.peep.out + (away ? -hurry * 1.2 : 0.3) * this.dt, 0, 1);
      if (away && !(this.peep?.out > 0) && this.hands.every((h) => h.out <= 0)) break;
      yield;
    }
    this.hands = [];
    this.peep = null;
    this._sfx('plop', best, 0.9, { rate: 0.6, near: 1.5 });
  }

  // ---------- what there is to hear ----------

  _listen(dt, off) {
    const { sfx } = this.level.ctx, { director } = this.level, over = director.clock.state === 'lost', close = over ? 0 : smooth(-off, -HEARD, 1), { dark } = director;
    this._level('lake_water', close * 0.75);
    this._level('lake_frogs', close * lerp(0.16, 0.5, dark) * (1 - this.hush));
    if (close <= 0 || this.lake.wet) return;
    const { place, eye } = this, out = place !== 'bank', night = dark > 0.5, less = (night ? 0.8 : 1) * (out ? 1 : 1.3);
    let odds; // (when there's somebody out there, you hear nothing else that's strange; and when it has gone quiet, nothing at all)
    if (!this.act && (this.strange -= dt) <= 0) {
      this.strange = rand(...STRANGE) * less;
      odds = { lake_splash: 2, lake_chain: 1.1, lake_bell: 0.7, lake_moan: night ? 0.8 : 0.4, lake_weep: night ? 0.8 : 0.4, lake_whisper: out ? (night ? 1.2 : 0.7) : 0, lake_hum: night ? 0.5 : 0.2 };
    } else if (this.hush < 0.4 && (this.sound -= dt) <= 0) {
      this.sound = rand(...LOONS) * less;
      odds = { loon: night ? 0.8 : 2, dock_creak: hasDock(eye.x, eye.z, 0.3) ? 0.8 : 0.2 };
    } else return;
    let n = random() * Object.values(odds).reduce((a, b) => a + b, 0);
    const name = Object.keys(odds).find((k) => (n -= odds[k]) < 0) || Object.keys(odds)[0];
    if (name === 'lake_bell') { this._sfx(name, { x: STEEPLE.x, y: 2, z: STEEPLE.z }, 0.7 * close, { near: 10 }); return; }
    if (name === 'dock_creak') { // boards, a few steps behind you
      const [s] = toDock(eye.x, eye.z), [x, z] = onDock(clamp(s - rand(2, 4.5), 0, DOCK.to), rand(-0.7, 0.7));
      this._sfx(name, { x, y: DOCK.top, z }, 0.65 * close, { near: 2 });
      return;
    }
    if (name === 'lake_whisper') { const a = this.yaw + PI + rand(-0.7, 0.7); this._sfx(name, { x: eye.x + sin(a) * 1.2, y: eye.y, z: eye.z + cos(a) * 1.2 }, 0.5, { near: 1 }); return; }
    const a = rand(0, 2 * PI), r = rand(9, 20), toLake = atan2(LAKE.x - eye.x, LAKE.z - eye.z), b = out ? a : toLake + rand(-0.9, 0.9);
    this._sfx(name, { x: eye.x + sin(b) * r, z: eye.z + cos(b) * r }, (name === 'loon' ? 0.75 : 0.8) * close, { near: 5, rate: rand(0.9, 1.05) });
  }

  /** How loud a sound that goes on all the time is. (Only told when it changes.) */
  _level(name, v) {
    const was = (this.loud ||= {})[name] ?? 0;
    if (v === was || (v && abs(v - was) < 0.04)) return;
    this.level.ctx.sfx.loop(name, this.loud[name] = v, v < was ? 0.6 : 2.5);
  }

  // ---------- the mist itself ----------

  /** Lighter drifts of it, that go by; and what floats about in the water. */
  _mist() {
    const N = 9, pos = [], at = new THREE.BufferAttribute(new Float32Array(N * 16), 4).setUsage(THREE.DynamicDrawUsage), idx = [];
    for (let i = 0; i < N; i++) { pos.push(-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0); const o = i * 4; idx.push(o, o + 1, o + 2, o, o + 2, o + 3); }
    const geo = new THREE.BufferGeometry(), { uHead, uTime } = PS1.uniforms;
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aAt', at);
    geo.setIndex(idx);
    this.drifts = Array.from({ length: N }, (_, i) => ({ x: 0, z: 0, y: rand(0.5, 1.7), wide: rand(2.4, 4), seed: i * 3.7, far: Infinity }));
    this.thick = { value: 0 };
    this.wisps = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      name: 'drifts of mist', transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uHead, uTime, uFog: own.uFog, uMuch: this.thick },
      vertexShader: /* glsl */`
        attribute vec4 aAt; uniform vec3 uHead; varying vec3 vP; varying float vFar;
        void main() {
          vec3 to = aAt.xyz - uHead; vFar = length( to.xz );
          vec3 right = normalize( vec3( to.z, 0.0, - to.x ) );
          float wide = 2.4 + fract( aAt.w * 0.37 ) * 1.8;
          vP = vec3( position.xy, aAt.w );
          gl_Position = projectionMatrix * viewMatrix * vec4( aAt.xyz + right * position.x * wide + vec3( 0.0, position.y * wide * 0.34, 0.0 ), 1.0 );
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uFog; uniform float uTime; uniform float uMuch; varying vec3 vP; varying float vFar;
        void main() {
          float r = length( vP.xy ), n = sin( vP.x * 3.1 + vP.z + uTime * 0.21 ) * sin( vP.y * 4.3 - vP.z * 1.7 + uTime * 0.17 + vP.x * 1.9 );
          float a = smoothstep( 1.0, 0.15, r + n * 0.22 ) * smoothstep( 1.4, 3.6, vFar ) * smoothstep( 13.0, 8.0, vFar );
          gl_FragColor = vec4( uFog * 1.16 + 0.012, a * uMuch );
        }`,
    }));
    this.wisps.frustumCulled = false;
    this.wisps.renderOrder = 3;
    this.wisps.name = 'drifts of mist';
    this.group.add(this.wisps);

    const M = 170, motes = new THREE.BufferGeometry(), spots = new Float32Array(M * 3).map(() => random() * 6);
    motes.setAttribute('position', new THREE.BufferAttribute(spots, 3));
    this.motes = new THREE.Points(motes, new THREE.ShaderMaterial({
      name: 'silt', transparent: true, depthWrite: false, uniforms: { uHead, uTime, uFog: own.uFog, uWater: PS1.uniforms.uWater },
      vertexShader: /* glsl */`
        uniform vec3 uHead; uniform float uTime; uniform vec3 uWater; varying float vA;
        void main() {
          vec3 p = position + vec3( 0.05 * uTime, - 0.03 * uTime, 0.02 * uTime ) + 0.12 * sin( position.yzx * 5.0 + uTime * 0.4 );
          p = uHead + mod( p - uHead, 6.0 ) - 3.0;
          float far = distance( p, uHead );
          vA = smoothstep( 3.0, 1.6, far ) * smoothstep( 0.15, 0.5, far ) * step( p.y, uWater.x );
          gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
          gl_PointSize = 1.0 + 2.2 / far;
        }`,
      fragmentShader: /* glsl */`uniform vec3 uFog; varying float vA; void main() { gl_FragColor = vec4( uFog * 1.9 + 0.03, vA * 0.5 ); }`,
    }));
    this.motes.frustumCulled = false;
    this.motes.renderOrder = 3;
    this.motes.name = 'silt';
    this.group.add(this.motes);
  }

  // ---------- just before each frame is drawn ----------

  /** After the lake has said what colour the mist is. */
  draw(eye) {
    const { scene } = this.level.ctx, { lake } = this, dark = this.level.director.dark, wet = lake.wet;
    own.uFog.value.copy(scene.fog.color).convertLinearToSRGB();
    own.uThick.value = PS1.uniforms.uMist.value * max(0.3, lake.inMist);
    own.uLit.value = lerp(0.8, 0.1, dark);
    this.motes.visible = wet;
    const much = wet ? 0 : smooth(lake.inMist, 0.05, 0.35);
    this.thick.value = much * lerp(0.34, 0.42, dark);
    this.wisps.visible = much > 0;
    if (much > 0) this._blow(eye);

    const { shapes } = this;
    for (const c of Object.values(shapes)) c.clear();
    if (much > 0) {
      for (const f of this.figures) {
        if (f.k < 0.004) continue;
        _e.set(f.lean + 0.03 * sin(this.time * 0.5 + f.phase), f.turn, f.tilt + 0.03 * cos(this.time * 0.41 + f.phase));
        shapes[f.kind].put(_m.compose(_a.set(f.x, f.y, f.z), _q.setFromEuler(_e), _s.setScalar(f.size)), [f.k * much, f.pale, f.reach, 0], [f.head, f.nod, f.loose, f.phase]);
      }
      for (const { a, b, r, mood } of this.limbs) {
        _d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        const long = _d.length();
        if (long < 1e-4) continue;
        shapes.limb.put(_m.compose(_a.set(...a), _q.setFromUnitVectors(UP, _d.divideScalar(long)), _s.set(r, long, r)), [mood[0] * much, ...mood.slice(1)]);
      }
      if (this.boat) { _e.set(this.boat.pitch, this.boat.yaw, 0.04 * sin(this.time * 0.8)); shapes.boat.put(_m.compose(_a.set(this.boat.x, WATER - 0.12, this.boat.z), _q.setFromEuler(_e), _s.setScalar(1.12)), [this.boat.k * much, this.boat.pale, REACH, 0]); }
      if (this.crane) { const h = this.crane; _e.set(-h.nod, h.turn, h.roll || 0); shapes.head.put(_m.compose(_a.set(h.x, h.y - 0.02, h.z), _q.setFromEuler(_e), _s.setScalar(2.3)), [h.k * much, h.pale, REACH, 0]); }
      // The church is always there, more or less.
      const seen = 0.5 + 0.5 * sin(this.time * 0.047 + 1) * sin(this.time * 0.031);
      shapes.steeple.put(this.steeple, [much * lerp(0.35, 1.05, seen), dark > 0.5 ? 0.5 : 0, STEEPLE.reach, 0.02]);
    }
    for (const c of Object.values(shapes)) c.show();
    this.giant.draw(much, dark > 0.5 ? GIANT.night : GIANT.day);
    for (const c of this.arms) c.clear();
    this.brow.clear();
    this.trunk.clear();
    for (const h of this.hands) if (h.out > 0) {
      const u = min(1, h.out * 1.35), over = max(0, (h.out - 0.55) / 0.45), back = 0.05 * (1 - over) - 0.03; // up past the edge first, and then down flat on the boards
      _e.set(-0.9 * (1 - over), h.turn, 0);
      this.arms[h.side > 0 ? 1 : 0].add(_m.compose(_a.set(h.x - sin(h.turn) * back, lerp(WATER - 0.35, DOCK.top + 0.02 + 0.09 * (1 - over), u), h.z - cos(h.turn) * back), _q.setFromEuler(_e), _s.setScalar(HAND)), 1.5);
    }
    if (this.peep?.out > 0) {
      // Its hair first, and then it looks up at you.
      const p = this.peep, u = p.out * p.out * (3 - 2 * p.out), y = lerp(WATER - 0.3, DOCK.top - 0.05, u), up = atan2(eye.y - y - 0.15, max(0.4, this._far(p)));
      _a.set(p.x - sin(p.turn) * 0.22, y, p.z - cos(p.turn) * 0.22);
      _e.set(lerp(0.4, -min(0.75, up * 0.8), smooth(u, 0.55, 1)), p.turn + clamp(near(this._to(p.x, p.z), p.turn), -0.7, 0.7), 0.2 * u);
      this.brow.add(_m.compose(_a, _q.setFromEuler(_e), _s.setScalar(1.08)), 1.1);
      _e.set(0.06, p.turn, 0.05 * u);
      this.trunk.add(_m.compose(_a, _q.setFromEuler(_e), _s), 1.1);
    }
    for (const c of this.arms) c.show();
    this.brow.show();
    this.trunk.show();
  }

  /** The drifts go by on what little wind there is, always round about you. */
  _blow(eye) {
    const a = this.wisps.geometry.attributes.aAt, dt = min(0.05, this.dt);
    this.drifts.forEach((d, i) => {
      d.x += 0.22 * dt; d.z += 0.1 * dt;
      const far = hypot(d.x - eye.x, d.z - eye.z);
      if (far > 13.5) { const w = rand(0, 2 * PI), r = far > 40 ? rand(3, 13) : 13; d.x = eye.x + sin(w) * r; d.z = eye.z + cos(w) * r; }
      for (let k = 0; k < 4; k++) a.setXYZW(i * 4 + k, d.x, WATER + d.y + 0.15 * sin(this.time * 0.3 + d.seed), d.z, d.seed);
    });
    a.needsUpdate = true;
  }
}
