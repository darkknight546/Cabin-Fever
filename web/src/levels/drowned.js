// The drowned: who lies on the bed of the lake. Stands, rather: each of them on an iron round one ankle, with a
// chain to a stone in the mud and the rest of them adrift over it.
//
// Four of them, over and over (assets/props/drowned_*). They sway where they are; heads come round after whoever
// swims by, and one you aren't looking at turns to face you. If something has you by the ankle (swim.js), it's
// the nearest of these. All of that is only on your own headset: nobody else has to see the same.
//
// Few are ever in sight, so each kind is one InstancedMesh, filled every frame with the nearest ones.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { loadShape } from './forest.js';
import { seeded } from './build.js';
import { WATER, DOCK, bankAt, bedAt, onDock, hasDock, fromBank } from './lake-layout.js';

const { sin, cos, min, max, hypot, atan2, PI, exp, sqrt } = Math;
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
const TAU = PI * 2;
const near = (a, b) => ((a - b + PI) % TAU + TAU) % TAU - PI; // the short way round, from b to a

/** The models: how high they are over the iron on their ankle, where the neck and the middle of the head are, how many of these there are to so many of the others. */
export const KINDS = {
  keeper: { tall: 1.68, neck: [-0.062, 1.385, 0.01], head: [-0.05, 1.53, 0.07], many: 4 },
  bride: { tall: 1.72, neck: [0.05, 1.33, 0.005], head: [0.04, 1.462, -0.02], many: 3 },
  sailor: { tall: 1.63, neck: [0.07, 1.375, 0.02], head: [0.05, 1.515, 0.078], many: 4 },
  shroud: { tall: 1.66, neck: [0, 1.3, 0], head: [0.012, 1.465, 0.03], many: 4 },
};
const NAMES = Object.keys(KINDS);

const MANY = 74;             // how many of them there are
const APART = 2.3;           // metres between any two
const RING = 0.2;            // how high over the bed the ring in the stone is
const CLEAR = 0.45;          // metres of water there are over their heads, at the least
const FAR = 11.5;            // from this near you can make one out
const SHOWN = 16;            // and so many at once
const LINKS = 0.56;          // metres of chain in one piece of it
const PIECES = 90;
const TURNS = 0.85;          // radians a second that one turns that you aren't looking at, and its head once you are
const HEAD = { fast: 1.3, slow: 0.32, most: 1.15, up: 0.85 };
const REACH = 6.5;           // the one that has you by the ankle comes from no further off than this
const BUMP = 0.42;           // metres from the middle of one that you brush against it

/** Where they are: [{kind, x, y (the bed), z, chain (metres of it), yaw, phase, size, shade, awake: 0 to 1}], the same for everybody in a match. */
export function placeDrowned(seed) {
  const rnd = seeded(seed + 0.83), all = [], sum = NAMES.reduce((n, k) => n + KINDS[k].many, 0);
  const pick = () => { let n = rnd() * sum; return NAMES.find((k) => (n -= KINDS[k].many) < 0) || NAMES[0]; };
  for (let tries = 0; tries < 4000 && all.length < MANY; tries++) {
    // Thickest where you'd go in: off the end of the dock and round it.
    let x, z;
    if (rnd() < 0.5) {
      const a = rnd() * TAU, r = 3 + rnd() * 17, [dx, dz] = onDock(DOCK.to + 2);
      x = dx + cos(a) * r; z = dz + sin(a) * r;
    } else [x, z] = bankAt(rnd() * TAU, sqrt(rnd()) * 0.86);
    const kind = pick(), size = 0.95 + rnd() * 0.12, y = bedAt(x, z), room = WATER - y - RING - KINDS[kind].tall * size - CLEAR;
    if (room < 0.25 || fromBank(x, z) < 1 || hasDock(x, z, 0.8) || all.some((o) => hypot(o.x - x, o.z - z) < APART)) continue;
    // Most are close to the bed; one in six has been let out far enough to be just under whoever swims there.
    const long = rnd() < 0.17, chain = long ? max(0.25, room * (0.7 + rnd() * 0.3)) : min(room, 0.28 + rnd() * 0.9);
    all.push({ kind, x, y, z, chain, yaw: rnd() * TAU, phase: rnd() * TAU, size, shade: 0.82 + rnd() * 0.3, awake: rnd() });
  }
  return all;
}

// ---------- what they're made of ----------

let atlas = null;
export function drownedAtlas() {
  if (!atlas) {
    atlas = PS1.texture(new THREE.TextureLoader().load('assets/textures/lake/Drowned.png'));
    atlas.flipY = false; // glTF UVs
  }
  return atlas;
}

/**
 * How they move, for whatever draws them (haunts.js does too). Per copy, aLook: how far the head is turned, how far
 * it's tipped back, how much what's loose drifts, and a number of its own. Per point, aBend: how much it goes with
 * the head, how loose it hangs, and when.
 */
export const DRIFT = {
  head: /* glsl */`attribute vec4 aBend;\nattribute vec4 aLook;\nuniform vec3 uNeck;\nuniform float uTime;\n`,
  move: /* glsl */`
    {
      vec3 p = transformed - uNeck;
      float a = aLook.x * aBend.x, b = - aLook.y * aBend.x;
      p.yz = vec2( p.y * cos( b ) - p.z * sin( b ), p.y * sin( b ) + p.z * cos( b ) );
      p.xz = vec2( p.x * cos( a ) + p.z * sin( a ), p.z * cos( a ) - p.x * sin( a ) );
      transformed = uNeck + p;
      float t = uTime * 0.62 + aLook.w + aBend.z * 6.283, loose = aBend.y * aLook.z;
      transformed += loose * 0.12 * vec3( sin( t + transformed.y * 1.7 ), 0.6 * sin( t * 0.83 + transformed.x * 2.1 ), cos( t * 0.71 + transformed.y * 1.3 ) );
    }`,
};
const mats = {}, pale = { value: 0 }; // pale: how much light of their own they have, so that there's something to see down there at night
function flesh(kind) {
  return mats[kind] ||= PS1.material({
    map: drownedAtlas(), vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.5,
    more: {
      key: 'drowned', uniforms: { uNeck: { value: new THREE.Vector3(...KINDS[kind].neck) }, uPale: pale }, vertex: [DRIFT.head, DRIFT.move],
      fragment: ['uniform float uPale;\n', 'totalEmissiveRadiance += diffuseColor.rgb * uPale;\n'],
    },
  });
}
/** Anything else that's in the picture, and doesn't drift. faint: you can just make it out in the dark, as you can them. */
export const plain = (faint = false) => mats[faint ? 'faint' : 'plain'] ||= PS1.material({
  map: drownedAtlas(), vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.5,
  ...(faint && { more: { key: 'faint', uniforms: { uPale: pale }, fragment: ['uniform float uPale;\n', 'totalEmissiveRadiance += diffuseColor.rgb * uPale;\n'] } }),
});

/** A shape by name, ready to be drawn many times over: with aBend, and aLook for so many copies. */
export function drownedShape(kind, most, done) {
  loadShape(`drowned_${kind}`, (geo) => {
    const g = geo.clone(), bend = g.getAttribute('_bend');
    if (bend) { g.setAttribute('aBend', bend); g.deleteAttribute('_bend'); }
    g.setAttribute('aLook', new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4).setUsage(THREE.DynamicDrawUsage));
    done(g);
  });
}

// Where the chain and the stone are in the picture (pixels of 1024 x 512).
const CHAIN = [992, 256, 32, 256], STONE = [928, 432, 64, 80];
const u = ([x, , w], a) => (x + 0.5 + (w - 1) * a) / 1024, v = ([, y, , h], b) => (y + 0.5 + (h - 1) * b) / 512;

/** A length of chain, up from the origin: two strips across each other, one a link behind the other. */
function chainShape() {
  const pos = [], uv = [], idx = [], w = 0.034;
  for (let k = 0; k < 2; k++) {
    const [x, z] = k ? [0, w] : [w, 0], o = pos.length / 3;
    for (const [side, t] of [[-1, 0], [1, 0], [-1, 1], [1, 1]]) { pos.push(x * side, t * LINKS, z * side); uv.push(u(CHAIN, side / 2 + 0.5), v(CHAIN, k ? t : 1 - t)); }
    idx.push(o, o + 1, o + 3, o, o + 3, o + 2);
  }
  return finished(pos, uv, idx);
}

/** The stone at the other end of it. */
function stoneShape() {
  const rnd = seeded(5), pos = [], uv = [], idx = [], n = 7, rings = [[-0.1, 0.2], [0.05, 0.245], [0.17, 0.2], [0.215, 0.09]];
  rings.forEach(([y, r], j) => {
    for (let i = 0; i <= n; i++) {
      const a = i / n * TAU, k = i === n ? 0 : i, q = r * (0.82 + 0.36 * ((sin(k * 12.9 + j * 4.1) * 43758.5) % 1 + 1) % 1 * 0.36 + 0.18 * rnd());
      const at = i === n ? pos.slice((j * (n + 1)) * 3, (j * (n + 1)) * 3 + 3) : [cos(a) * q, y + (rnd() - 0.5) * 0.03, sin(a) * q * 0.86];
      pos.push(...at); uv.push(u(STONE, i / n), v(STONE, 1 - j / rings.length));
      if (j && i) { const p = j * (n + 1) + i, d = p - n - 1; idx.push(d - 1, p - 1, p, d - 1, p, d); }
    }
  });
  const top = pos.length / 3, last = top - n - 1;
  pos.push(0, 0.23, 0); uv.push(u(STONE, 0.5), v(STONE, 0));
  for (let i = 0; i < n; i++) idx.push(last + i, top, last + i + 1);
  return finished(pos, uv, idx);
}
function finished(pos, uv, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.length).fill(1), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Copies of one shape, filled afresh every frame. */
export class Copies {
  constructor(parent, name, most, material, geo = null) {
    const mesh = this.mesh = new THREE.InstancedMesh(geo || new THREE.BufferGeometry(), material, most);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(most * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false; // it's already only what's in view
    mesh.name = name;
    mesh.count = 0;
    mesh.visible = false;
    this.most = most;
    parent.add(mesh);
  }
  clear() { this.mesh.count = 0; }
  add(matrix, shade, look = null) {
    const { mesh } = this, i = mesh.count, own = mesh.geometry.attributes.aLook;
    if (i >= this.most || (look && !own)) return false;
    matrix.toArray(mesh.instanceMatrix.array, i * 16);
    mesh.instanceColor.array.fill(shade, i * 3, i * 3 + 3);
    if (look) own.array.set(look, i * 4);
    mesh.count++;
    return true;
  }
  show() {
    const { mesh } = this;
    mesh.visible = mesh.count > 0;
    if (!mesh.visible) return;
    for (const a of [mesh.instanceMatrix, mesh.instanceColor, mesh.geometry.attributes.aLook]) if (a) { a.clearUpdateRanges(); a.addUpdateRange(0, mesh.count * a.itemSize); a.needsUpdate = true; }
  }
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _s = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _UP = new THREE.Vector3(0, 1, 0);
const COS_WIDE = cos(1.15), SIN_WIDE = sin(1.15); // a headset's view, into its corners
const LOOKED_AT = cos(0.6);

export class Drowned {
  /** level: the cabin's (or anything with a ctx, a director and a swim). parent: what they're drawn in. */
  constructor(level, parent, seed) {
    this.level = level;
    this.group = new THREE.Group();
    this.group.name = 'drowned';
    parent.add(this.group);
    this.time = 0;
    this.all = placeDrowned(seed).map((o) => ({
      ...o, body: KINDS[o.kind], tall: KINDS[o.kind].tall * o.size, base: new THREE.Vector3(o.x, o.y + RING, o.z), at: new THREE.Vector3(o.x, o.y + RING + o.chain, o.z),
      turn: o.yaw, head: 0, nod: 0, hold: null, push: new THREE.Vector3(), speed: new THREE.Vector3(), out: 0, seen: 0, rattled: 0, dist: Infinity,
    }));
    this.kinds = {};
    for (const kind of NAMES) {
      const c = this.kinds[kind] = new Copies(this.group, `drowned:${kind}`, SHOWN, flesh(kind));
      drownedShape(kind, SHOWN, (g) => { if (!level.gone) c.mesh.geometry = g; });
    }
    this.chain = new Copies(this.group, 'drowned:chain', PIECES, plain(), chainShape());
    this.stone = new Copies(this.group, 'drowned:stone', SHOWN + 8, plain(), stoneShape());
    this.close = [];     // the ones near enough to bother with, nearest first
    this.holds = null;   // the one that has you by the ankle
  }

  /** Every frame that your head is at `eye`. */
  update(dt) {
    this.time += dt;
    const { player, sfx } = this.level.ctx, eye = player.headPos, dir = player.headDir, held = this.level.swim?.held, dark = this.level.director.dark, { time } = this;
    if (!(fromBank(eye.x, eye.z) > -4) || eye.y > WATER + 3.5) { this.close.length = 0; this.holds = null; return; }
    for (const o of this.all) o.dist = hypot(o.at.x - eye.x, o.at.y + 1 - eye.y, o.at.z - eye.z);
    this.close = this.all.filter((o) => o.dist < FAR + 1.5).sort((p, q) => p.dist - q.dist);
    if (!held) this.holds = null;
    else if (!this.holds) this.holds = this.close.find((o) => o.dist < REACH) || null;
    for (const o of this.close) {
      const { phase, chain, size } = o;
      _d.set(o.at.x - eye.x, o.at.y + 1 - eye.y, o.at.z - eye.z).divideScalar(o.dist || 1);
      const looked = _d.dot(dir) > LOOKED_AT, face = atan2(eye.x - o.at.x, eye.z - o.at.z), has = o === this.holds;
      o.seen = looked ? o.seen + dt : 0;
      // It turns to you while you look the other way (by day not all of them do). Watch one, and only its head comes round.
      const awake = has || o.awake < lerp(0.55, 1, dark);
      if (awake && (!looked || has)) o.turn += clamp(near(face, o.turn), -1, 1) * min(1, dt * TURNS * (has ? 4 : 1));
      const head = awake ? clamp(near(face, o.turn), -HEAD.most, HEAD.most) : 0, up = atan2(eye.y - (o.at.y + o.body.head[1] * size), max(0.4, hypot(eye.x - o.at.x, eye.z - o.at.z)));
      const pace = (looked ? (o.seen > 1.2 ? HEAD.slow : 0) : HEAD.fast) * (has ? 5 : 1) * dt;
      o.head += clamp(head - o.head, -pace, pace);
      o.nod += clamp((awake ? clamp(up, -0.5, HEAD.up) : 0) - o.nod, -pace, pace);
      // Something brushes past it: it swings away, on its chain.
      for (const p of [eye, player.hands[0].position, player.hands[1].position]) {
        if (has || p.y > WATER + 0.1 || p.y < o.at.y - 0.1 || p.y > o.at.y + o.tall + 0.1) continue;
        const dx = o.at.x + o.push.x * (p.y - o.at.y) - p.x, dz = o.at.z + o.push.z * (p.y - o.at.y) - p.z, l = hypot(dx, dz);
        if (l > BUMP || l < 1e-4) continue;
        o.speed.x += dx / l * (BUMP - l) * dt * 22; o.speed.z += dz / l * (BUMP - l) * dt * 22;
        if (o.rattled <= 0) { o.rattled = 3.5; sfx.play('under_chain', o.base, { wet: true, near: 1.5, volume: 0.9 }); }
      }
      o.rattled -= dt;
      o.speed.addScaledVector(o.push, -2.6 * dt).multiplyScalar(exp(-0.9 * dt));
      o.push.addScaledVector(o.speed, dt);
      // Where the iron is: over the stone, adrift; or as far as it has to be to have hold of you.
      const drift = min(0.35, chain * 0.22), sx = sin(time * 0.31 + phase) * drift + o.push.x * 0.5, sz = cos(time * 0.23 + phase * 1.7) * drift + o.push.z * 0.5;
      _a.set(o.base.x + sx, o.base.y + sqrt(max(0.01, chain * chain - sx * sx - sz * sz)), o.base.z + sz);
      o.out = clamp(o.out + dt * (has ? 2.6 : -0.45), 0, 1);
      if (o.out > 0) {
        const k = o.out * o.out * (3 - 2 * o.out);
        if (has) o.hold = (o.hold || new THREE.Vector3()).set(eye.x - sin(face) * 0.5, max(o.base.y + 0.1, eye.y - 0.85 - o.tall), eye.z - cos(face) * 0.5);
        if (o.hold) _a.lerp(o.hold, k);
      }
      o.at.copy(_a);
    }
  }

  /** What of them can be seen from here, this frame. dir: null for all round. dived: is your head under water? */
  draw(eye, dir, dived) {
    for (const c of [...Object.values(this.kinds), this.chain, this.stone]) c.clear();
    let many = 0;
    const { time } = this;
    pale.value = lerp(0.015, 0.05, this.level.director.dark);
    for (const o of this.close) {
      if (o.dist > FAR || many >= SHOWN) break;
      const top = o.at.y + o.tall;
      if (!dived && (top < WATER - 2.6 || o.dist > 7)) continue; // from above you only see what's near the top
      if (dir && o.dist > 2.6) {
        const dx = o.at.x - eye.x, dy = o.at.y + 0.9 - eye.y, dz = o.at.z - eye.z;
        if (dx * dir.x + dy * dir.y + dz * dir.z < o.dist * COS_WIDE - 2 * SIN_WIDE) continue;
      }
      many++;
      const lean = 0.05 + 0.02 * sin(o.phase * 3), wave = o.out * 0.16;
      _e.set(lean * sin(time * 0.43 + o.phase) + o.push.z * 0.45 + wave * sin(time * 9), o.turn + 0.16 * sin(time * 0.19 + o.phase * 2), lean * cos(time * 0.37 + o.phase * 1.3) - o.push.x * 0.45 + wave * cos(time * 7.3));
      _m.compose(o.at, _q.setFromEuler(_e), _s.setScalar(o.size));
      this.kinds[o.kind].add(_m, o.shade, [o.head, o.nod, 1 + o.out * 1.6, o.phase]);
      this.stone.add(_m.compose(_b.copy(o.base).setY(o.base.y - RING), _q.setFromAxisAngle(_UP, o.phase), _s.setScalar(1 + 0.25 * sin(o.phase * 5))), o.shade * 0.9);
      // The chain, from the stone up to the iron, in as many pieces as that takes.
      _d.copy(o.at).sub(o.base);
      const long = _d.length(), n = max(1, Math.ceil(long / LINKS - 0.15));
      _q.setFromUnitVectors(_UP, _d.divideScalar(long || 1));
      for (let i = 0; i < n; i++) this.chain.add(_m.compose(_b.copy(o.base).addScaledVector(_d, long * i / n), _q, _s.set(1, long / n / LINKS, 1)), 0.9);
    }
    for (const c of [...Object.values(this.kinds), this.chain, this.stone]) c.show();
    return many;
  }
}
