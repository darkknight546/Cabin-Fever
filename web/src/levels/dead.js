// The dead out in the woods: deer, wolves and rabbits strung up by their necks from the limbs of the bare
// trees (and skulls and bears: remains.js). The first can be seen from the cabin, nearly every bare tree
// along the wire has something in it, and the further out the more there are.
//
// They hang on real ropes: they turn a little in the wind, and swing when something brushes past, which
// may have been you. Where they are is worked out from the seed, so everybody in a room finds the same ones.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { Skin, SkinCollider } from '../collision.js';
import { TRUNKS, placeMatrix, loadShape } from './forest.js';
import { distanceToPath } from './forest-layout.js';
import { seeded } from './build.js';
import { TRAIL } from './generator.js';

/**
 * What hangs in the trees. long: how far it reaches below the knot (its origin), thick: its body, to push
 * against, heavy: how much it takes to move it, low..high: how far its feet are off the ground, cord: how
 * thick its rope is, next to a deer's.
 */
export const HANGS = {
  dead_deer: { long: 2.1, thick: 0.19, heavy: 1, low: 0.1, high: 0.5, cord: 1 },
  dead_deer_b: { long: 1.97, thick: 0.18, heavy: 1, low: 0.12, high: 0.55, cord: 1 },
  dead_wolf: { long: 1.74, thick: 0.17, heavy: 0.75, low: 0.15, high: 0.7, cord: 1 },
  dead_rabbit: { long: 0.55, thick: 0.07, heavy: 0.1, low: 0.6, high: 1.35, cord: 0.42 },
  dead_rabbit_b: { long: 0.55, thick: 0.07, heavy: 0.1, low: 0.6, high: 1.35, cord: 0.42 },
};
const BIG = Object.keys(HANGS).filter((k) => HANGS[k].cord === 1), SMALL = Object.keys(HANGS).filter((k) => HANGS[k].cord < 1);

/**
 * Where a rope can go round a limb of a bare tree, in the tree's own space, measured from the props:
 * at: the middle of the limb there, to: a little further along it, r: how thick it is at the one and at the other. The
 * strong ones first.
 */
export const LIMBS = {
  dead_tree_a: [
    { at: [-0.856, 3.941, -0.155], to: [-1.223, 4.168, -0.14], r: [0.05, 0.031] },
    { at: [-0.9, 3.987, -0.456], to: [-1.099, 4.121, -0.691], r: [0.028, 0.016] },
  ],
  dead_tree_b: [
    { at: [0.019, 4.044, 0.5], to: [0.098, 4.189, 0.634], r: [0.039, 0.026] },
    { at: [-0.439, 2.467, 0.655], to: [-0.538, 2.504, 0.867], r: [0.046, 0.03] },
  ],
  dead_birch: [
    { at: [-0.853, 3.132, -0.065], to: [-1.197, 3.173, -0.144], r: [0.052, 0.033] },
    { at: [-0.58, 4.906, -0.736], to: [-0.73, 4.989, -1.017], r: [0.041, 0.027] },
    { at: [-1.924, 3.236, -0.711], to: [-2.09, 3.256, -0.951], r: [0.029, 0.015] },
  ],
};
const STRONG = 0.035;       // a limb thinner than this (metres) only holds rabbits
const ROW = [0.1, -0.6, 0.8]; // where up to three of those hang along one, from its `at` (0) to its `to` (1)
const WRAP = { r: 0.05, drop: 0.11 }; // the turns of rope round a limb: made for one this thick, and where the rope leaves them
const BOUGHS = { pine_tall: 3.4, pine_medium: 2.5, pine_scraggly: 2.7 }; // how far a pine's needles reach, low down: nothing hangs in those

const NEAR = 15;            // nothing nearer to the cabin than this
export const BY_TRAIL = 11; // along the trail means this near to it
const APART = 3;            // metres between one and the next
const SHOWN = 12;           // how near the detailed ones are drawn, metres
const MOVES = 30;           // ...and how near they swing
const DRAG = 0.16;          // how quickly they come to rest again
const CREAKS = 0.14;        // a swing this wide (metres, down at its middle) makes the limb creak
const G = 9.8, TAU = Math.PI * 2;
const { min, max, hypot, sin, cos, sqrt, abs, round } = Math;

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _r = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _v = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);

// ---------- where they are ----------

/** The middle of a tree's trunk this high up in the world, and how thick it is there: {x, z, r}. */
export function trunkAt(kind, tree, y) {
  const line = TRUNKS[kind].map(([x, h, z, r]) => [_p.set(x, h, z).applyMatrix4(placeMatrix(tree, _m)).clone(), r * tree.sx]);
  let i = 0;
  while (i < line.length - 2 && line[i + 1][0].y < y) i++;
  const [a, ra] = line[i], [b, rb] = line[i + 1], t = (y - a.y) / (b.y - a.y);
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, r: ra + (rb - ra) * t };
}

/** Round where the needles of the pines reach, low down: [{x, z, r}]. Anything in there can't be seen. */
export function needles({ kinds }) {
  return Object.keys(BOUGHS).flatMap((k) => (kinds[k] || []).filter((t) => t.y < 0.5).map((t) => ({ x: t.x, z: t.z, r: BOUGHS[k] * t.sx })));
}

/**
 * What hangs where: {hung: [{kind, at (the middle of the limb its rope goes round), along (which way that runs),
 * thick (its radius there), feet (how far off the ground those are), size, yaw, shade, trunk: {x, z, r}}]}
 */
export function placeDead(layout, seed) {
  const rnd = seeded(seed + 0.23), { kinds } = layout, hung = [], pick = (list) => list[Math.floor(rnd() * list.length)];
  const pines = needles(layout);
  const trees = Object.keys(LIMBS).flatMap((kind) => (kinds[kind] || []).filter((t) => t.y < 0.5 && !t.drowned).map((tree) => ({ kind, tree, out: hypot(tree.x, tree.z), trail: distanceToPath(TRAIL, tree.x, tree.z) })));
  // The ones by the trail come first, so that none of those is left out for being near another.
  trees.sort((a, b) => (b.trail < BY_TRAIL) - (a.trail < BY_TRAIL) || a.out - b.out);
  for (const { kind, tree, out, trail } of trees) {
    const byTrail = trail < BY_TRAIL, wants = byTrail ? 0.92 : 0.12 + 0.18 * min(1, (out - NEAR) / 45);
    if (out < NEAR || rnd() > wants) continue;
    const matrix = placeMatrix(tree, new THREE.Matrix4()), world = (p) => new THREE.Vector3(...p).applyMatrix4(matrix);
    const limbs = LIMBS[kind].map((l) => ({ at: world(l.at), to: world(l.to), r: l.r.map((r) => r * tree.sx) }))
      .filter(({ at }) => pines.every((p) => hypot(p.x - at.x, p.z - at.z) > p.r) && hung.every((h) => hypot(h.at.x - at.x, h.at.z - at.z) > APART));
    if (!limbs.length) continue;
    const small = rnd() < (byTrail ? 0.3 : 0.45), hang = (what, limb, u) => {
      const one = HANGS[what], size = 0.92 + rnd() * 0.16, at = limb.at.clone().lerp(limb.to, u);
      // (their feet at least so far off the ground, and at least so much rope to be seen above them)
      const feet = min(one.low + (one.high - one.low) * rnd(), at.y - one.long * size - 0.4);
      if (feet < one.low) return false;
      hung.push({
        kind: what, at, along: limb.to.clone().sub(limb.at).normalize(), thick: limb.r[0] + (limb.r[1] - limb.r[0]) * u, feet, size, yaw: rnd() * TAU, shade: 0.82 + rnd() * 0.3,
        trunk: trunkAt(kind, tree, feet + one.long * size * 0.45),
      });
      return true;
    };
    if (small) {
      const limb = pick(limbs), n = 1 + Math.floor(rnd() * ROW.length);
      for (let i = 0; i < n; i++) hang(pick(SMALL), limb, ROW[i]);
    } else {
      const what = pick(BIG);
      limbs.some((limb) => limb.r[0] > STRONG && hang(what, limb, 0));
    }
  }
  return { hung };
}

// ---------- what you see ----------

/** All the copies of one shape that are in view, in one draw call. */
class Copies {
  constructor(parent, name, most) {
    const mesh = this.mesh = new THREE.InstancedMesh(new THREE.BufferGeometry(), fur(), most);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(most * 3), 3).setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false; // it's already only what's in view
    mesh.name = `dead:${name}`;
    mesh.count = 0;
    mesh.visible = false;
    parent.add(mesh);
  }

  add(matrix, shade = 1) {
    const { mesh } = this;
    if (mesh.count >= mesh.instanceMatrix.count) return;
    matrix.toArray(mesh.instanceMatrix.array, mesh.count * 16);
    mesh.instanceColor.array.fill(shade, mesh.count * 3, mesh.count * 3 + 3);
    mesh.count++;
  }

  show() {
    const { mesh } = this;
    mesh.visible = mesh.count > 0;
    if (!mesh.visible) return;
    for (const [attr, size] of [[mesh.instanceMatrix, 16], [mesh.instanceColor, 3]]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, mesh.count * size);
      attr.needsUpdate = true;
    }
  }
}

let furMat = null;
/** Everything dead is painted on one picture. */
export function fur() {
  if (!furMat) {
    const atlas = PS1.texture(new THREE.TextureLoader().load('assets/textures/DeadAtlas.png'));
    atlas.flipY = false; // glTF UVs
    furMat = PS1.material({ map: atlas, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.5 });
  }
  return furMat;
}

const COS_WIDE = cos(THREE.MathUtils.degToRad(64)), SIN_WIDE = sin(THREE.MathUtils.degToRad(64)); // a headset's view, into its corners

/** Could something this big, here, be in view? dir: null for all round. */
function seen(eye, dir, x, y, z, reach, far) {
  const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z, d2 = dx * dx + dz * dz;
  if (d2 > (far + reach) ** 2) return false;
  if (!dir) return true;
  const D = sqrt(d2 + dy * dy);
  return D < reach + 1 || dx * dir.x + dy * dir.y + dz * dir.z > D * COS_WIDE - reach * SIN_WIDE;
}

export class Dead {
  /** level: {group, forest, ctx, director}. */
  constructor(level, seed) {
    this.level = level;
    const { hung } = placeDead(level.forest.layout, seed);
    this.group = new THREE.Group();
    this.group.name = 'dead';
    level.group.add(this.group);
    this.time = 0;
    this.shapes = {};
    const count = {};
    this.hung = hung.map((h) => this._hang(h));
    for (const h of hung) count[h.kind] = (count[h.kind] || 0) + 1;
    for (const [kind, n] of Object.entries(count)) for (const name of [kind, `${kind}_lo`]) this._shape(name, n);
    this._shape('rope_wrap', hung.length);
    this._shape('rope', this.hung.reduce((n, h) => n + h.links, 0));
    this.pushers = []; // what they can be brushed by, this frame: {at, by (its speed), r}
    this.were = new Map(); // where those were, a moment ago
  }

  _shape(name, most) {
    this.shapes[name] = new Copies(this.group, name, most);
    loadShape(name, (geo) => { if (!this.level.gone) this.shapes[name].mesh.geometry = geo.clone(); });
  }

  /** What there is to know about one of them that never changes, and how it hangs just now. */
  _hang(h) {
    const one = HANGS[h.kind], { along } = h, k = max(0.5, h.thick / WRAP.r);
    // The turns round the limb: along it, their loose side down.
    const side = along.clone().cross(UP).normalize(), up = side.clone().cross(along);
    const wrap = new THREE.Matrix4().makeBasis(along, up, side).scale(_s.set(k * (one.cord < 1 ? 0.55 : 1), k, k)).setPosition(h.at);
    const pivot = new THREE.Vector3(0, -WRAP.drop, 0).applyMatrix4(wrap); // where the rope leaves them
    const rope = pivot.y - h.feet - one.long * h.size, links = max(1, round(rope));
    return {
      ...h, one, wrap, pivot, rope, links, long: one.long * h.size, cord: one.cord * min(1, max(0.8, k * 1.1)),
      deep: rope + one.long * h.size * 0.55,  // down to the middle of its weight
      far: rope + one.long * h.size,
      x: 0, z: 0, vx: 0, vz: 0,               // how far it hangs out to the side, for every metre down, and how fast that changes
      turn: 0, spin: 0,                       // ...and how far it has turned
      phase: h.yaw * 7, creaked: 0, lit: false,
    };
  }

  /** The middle of each of the big ones, hanging still. */
  carcasses() { return this.hung.filter((h) => h.one.cord === 1).map((h) => new THREE.Vector3(h.pivot.x, h.pivot.y - h.deep, h.pivot.z)); }

  // ---------- how they swing ----------

  /** Every frame, whoever's game it is. */
  update(dt) {
    this.time += dt;
    const eye = this.level.ctx.player.headPos;
    this._gather(dt);
    for (const h of this.hung) {
      if (hypot(h.pivot.x - eye.x, h.pivot.z - eye.z) > MOVES) { h.x = h.z = h.vx = h.vz = h.turn = h.spin = 0; continue; }
      for (const p of this.pushers) this._brush(h, p, dt);
      this._swing(h, dt);
    }
  }

  /** Everything that could brush against one: your hands and what's in them, everybody's bodies, the monsters. */
  _gather(dt) {
    const { ctx, director } = this.level, { player } = ctx, out = this.pushers;
    out.length = 0;
    const add = (key, x, y, z, r, by) => {
      let was = this.were.get(key);
      if (!was) this.were.set(key, was = new THREE.Vector3(x, y, z));
      const v = by || new THREE.Vector3(x, y, z).sub(was).divideScalar(max(dt, 1e-3));
      was.set(x, y, z);
      if (v.lengthSq() < 400) out.push({ at: new THREE.Vector3(x, y, z), by: v, r }); // (further than that in one frame: it didn't walk there)
    };
    if (!player.watching) for (const h of player.hands) {
      add(h.name, h.shown.x, h.shown.y, h.shown.z, 0.06, h.velocity);
      if (h.held?.headPos) add(`${h.name} head`, h.held.headPos.x, h.held.headPos.y, h.held.headPos.z, 0.05);
    }
    for (const { id = 'me', pos } of director.living()) {
      add(id, pos.x, pos.y, pos.z, 0.17);
      add(`${id} body`, pos.x, pos.y - 0.32, pos.z, 0.2);
    }
    director.creatures.forEach((c, i) => {
      if (!c.there) return;
      const { x, y, z } = c.position, { height, girth } = c.kind;
      for (let k = 0.45; k < height; k += 0.5) add(`${i} ${k}`, x, y + k, z, girth);
    });
  }

  /** Something's in its way: it's pushed aside, and off it swings. */
  _brush(h, { at, by, r }, dt) {
    const down = h.pivot.y - at.y;
    if (down < 0.3 || down > h.far + r) return;
    const dx = h.pivot.x + h.x * down - at.x, dz = h.pivot.z + h.z * down - at.z, room = r + (down < h.rope ? 0.015 : h.one.thick * h.size);
    const d = hypot(dx, dz);
    if (d >= room) return;
    const nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0, out = (room - d) / down;
    h.x += nx * out; h.z += nz * out;
    const into = (by.x - h.vx * down) * nx + (by.z - h.vz * down) * nz;
    if (into > 0) { const give = into / down / (0.6 + 0.6 * h.one.heavy); h.vx += nx * give; h.vz += nz * give; }
    h.spin += (nx * by.z - nz * by.x) * 5 * dt / h.one.heavy; // brushing past turns it round
  }

  _swing(h, dt) {
    const w2 = G / h.deep, { trunk } = h;
    h.vx -= (h.x * w2 + h.vx * DRAG) * dt; h.vz -= (h.z * w2 + h.vz * DRAG) * dt;
    h.x += h.vx * dt; h.z += h.vz * dt;
    const wide = hypot(h.x, h.z);
    if (wide > 0.9) { h.x *= 0.9 / wide; h.z *= 0.9 / wide; }
    // Against the trunk, with a thud.
    const dx = h.pivot.x + h.x * h.deep - trunk.x, dz = h.pivot.z + h.z * h.deep - trunk.z, d = hypot(dx, dz) || 1, room = trunk.r + h.one.thick * h.size;
    if (d < room) {
      const nx = dx / d, nz = dz / d, into = -(h.vx * nx + h.vz * nz);
      h.x += nx * (room - d) / h.deep; h.z += nz * (room - d) / h.deep;
      if (into > 0) {
        h.vx += nx * into * 1.35; h.vz += nz * into * 1.35;
        if (into * h.deep > 0.5) this.level.ctx.sfx.play('carcass_hit', _p.set(trunk.x, h.pivot.y - h.deep, trunk.z), { volume: min(0.7, into * h.deep * 0.3), rate: 1.25 });
      }
    }
    h.spin -= (h.turn * 0.4 + h.spin * 0.25) * dt;
    h.spin = min(4, max(-4, h.spin));
    h.turn += h.spin * dt;
    // The limb creaks where a wide swing turns back.
    h.creaked -= dt;
    const v = h.vx * h.x + h.vz * h.z, turned = h.was > 0 && v <= 0, swing = wide * h.deep;
    h.was = v;
    if (turned && swing > CREAKS && h.creaked <= 0) {
      h.creaked = 0.8;
      this.level.ctx.sfx.play('rope_creak', h.pivot, { volume: min(0.9, 0.3 + swing), rate: (h.one.heavy > 0.5 ? 0.85 : 1.15) + 0.15 * Math.random() });
    }
  }

  /** The wind in it: a slow swing to and fro that comes and goes, and a slower turn one way and the other. */
  _wind(h, out) {
    const t = this.time, w = sqrt(G / h.deep), p = h.phase, gust = 0.014 + 0.012 * sin(t * 0.19 + p);
    out.x = h.x + gust * sin(t * w + p);
    out.z = h.z + gust * sin(t * w * 0.94 + p * 1.7);
    out.turn = h.yaw + h.turn + 0.3 * sin(t * 0.23 + p) + 0.14 * sin(t * 0.53 + p * 2.3);
    return out;
  }

  // ---------- every frame, from where your head is ----------

  draw(eye, dir, far) {
    const { shapes } = this, hangs = this._how ||= {};
    for (const s of Object.values(shapes)) s.mesh.count = 0;
    for (const h of this.hung) {
      const { pivot, one } = h;
      if (!seen(eye, dir, pivot.x, pivot.y - h.far / 2, pivot.z, h.far / 2 + 0.6, far)) continue;
      this._wind(h, hangs);
      shapes.rope_wrap.add(h.wrap, h.shade);
      // The rope, in lengths of about a metre, and at the end of it...
      _v.set(hangs.x, -1, hangs.z).normalize();
      _q.setFromUnitVectors(DOWN, _v);
      const each = h.rope / h.links;
      for (let i = 0; i < h.links; i++) shapes.rope.add(_m.compose(_p.copy(pivot).addScaledVector(_v, each * i), _q, _s.set(h.cord, each, h.cord)), h.shade);
      // ...the animal, which swings a little after it.
      _p.copy(pivot).addScaledVector(_v, h.rope);
      _v.set(hangs.x - h.vx * 0.12, -1, hangs.z - h.vz * 0.12).normalize();
      _q.setFromUnitVectors(DOWN, _v).multiply(_r.setFromAxisAngle(UP, hangs.turn));
      const near = hypot(pivot.x - eye.x, pivot.z - eye.z) < SHOWN;
      shapes[near ? h.kind : `${h.kind}_lo`].add(_m.compose(_p, _q, _s.setScalar(h.size)), h.shade);
    }
    for (const s of Object.values(shapes)) s.show();
  }
}
