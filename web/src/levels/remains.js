// What else lies dead in the woods: skulls, nailed up on the bare trunks, standing on stumps, lying under
// what hangs there, and stuck on the stakes of the wire with their faces to whoever comes along it; and here
// and there a bear nobody hung.
// None of it moves. Where it all is is worked out from the seed, like the rest of the dead (dead.js).
import * as THREE from 'three';
import { Skin, SkinCollider } from '../collision.js';
import { loadShape, placeMatrix } from './forest.js';
import { distanceToPath, downPath, alongPath } from './forest-layout.js';
import { seeded } from './build.js';
import { GENERATOR, TRAIL } from './generator.js';
import { inTheLake } from './lake-layout.js';
import { HANGS, BY_TRAIL, needles, trunkAt, fur } from './dead.js';

/**
 * The skulls, a rusty spike through the forehead of each. Their origin is on the bark behind it, and their nose is
 * +Z. long: from the one to the other, nose: how far down they look from a trunk, rest: how far back they're tipped
 * and how high the origin is when they lie on their teeth, many: how many of these there are to so many of the others.
 */
export const SKULLS = {
  skull_deer: { long: 0.293, nose: 0.85, rest: [-0.153, 0.027], many: 5 },
  skull_wolf: { long: 0.275, nose: 0.65, rest: [-0.253, 0.018], many: 3 },
  skull_rabbit: { long: 0.096, nose: 0.75, rest: [-0.131, 0.008], many: 2 },
  skull_bear: { long: 0.358, nose: 0.6, rest: [-0.257, 0.022], many: 1 },
};
const BIG = Object.keys(SKULLS).filter((k) => k !== 'skull_rabbit');
const NEAR = 11;             // none of them nearer to the cabin than this
const LOW = 0.95, HIGH = 1.55; // how far up a trunk they're nailed
const SUNK = 0.01;           // their origin is this far off the bone: so far into the bark it touches
const STUMP = 0.69;          // how high the top of a stump is, where it's splintered: they lie on that

/**
 * How far off round the trunks of the bare trees are between LOW and HIGH: the bark's distance from the middle, in
 * millimetres more than TRUNKS says, every 15 degrees from +Z towards +X. Measured from the props.
 */
export const BARK = {
  dead_tree_a: [-39, -56, -57, -42, -5, -21, -44, -48, -36, -6, -40, -53, -50, -32, -25, -57, -68, -63, -42, -37, -63, -72, -67, -45],
  dead_tree_b: [-55, -61, -68, -61, -38, 10, -1, -2, 14, 50, 8, -8, -6, 5, -37, -57, -60, -53, -41, -83, -104, -112, -109, -93],
  dead_birch: [-74, -88, -87, -74, -42, -31, -53, -56, -42, -7, 5, -9, -5, 20, 44, 4, -11, -7, 19, -31, -62, -73, -69, -48],
};

export const BEARS = 3;
/** What a monster walks round of a bear: [x, z, r], its head towards +X and its legs towards +Z. */
const BULK = [[-0.7, 0.25, 0.67], [0.23, 0.2, 0.74], [0.98, -0.02, 0.26]];
const ROOM = 1.35;           // metres round its middle that a bear needs to itself

const TAU = Math.PI * 2;
const { sin, cos, atan2, hypot, abs, floor } = Math;

/** The bark of a bare tree this high up on the side that looks this way (0: +Z), in the world: {x, z}. */
export function barkAt(kind, tree, y, way) {
  const { x, z, r } = trunkAt(kind, tree, y), round = ((((way - tree.yaw) / TAU) % 1) + 1) % 1 * BARK[kind].length, i = floor(round);
  const off = BARK[kind][i] + (BARK[kind][(i + 1) % BARK[kind].length] - BARK[kind][i]) * (round - i);
  const d = r + off / 1000 * tree.sx;
  return { x: x + sin(way) * d, z: z + cos(way) * d };
}

/**
 * Where they are, as things of the woods: {skulls: [{kind, x, y, z, yaw, tiltX, tiltZ, sx, sy, shade}], bears: [...]}.
 * hung: what hangs in the trees already. stakes: the tops of the ones that carry the wire. Needs the crates and the
 * generator to be in their places (forest.around).
 */
export function placeRemains(forest, seed, hung, stakes = []) {
  const rnd = seeded(seed + 0.47), { kinds } = forest.layout, skulls = [], bears = [];
  const thing = (kind, x, y, z, yaw, tiltX, tiltZ, size) => { const v = 0.84 + rnd() * 0.26; return { kind, x, y, z, yaw, tiltX, tiltZ, sx: size, sy: size, shade: [v, v, v] }; };
  const some = (list) => { let n = rnd() * list.reduce((sum, k) => sum + SKULLS[k].many, 0); return list.find((k) => (n -= SKULLS[k].many) < 0) || list[0]; };
  const size = () => 0.95 + rnd() * 0.2;
  const pines = needles(forest.layout), hidden = ({ x, z }) => pines.some((p) => hypot(p.x - x, p.z - z) < p.r);
  /** Which way something here looks: to the trail, up it more often than down, so it watches you come; or back to the cabin. */
  const facing = (x, z, byTrail, past = 1) => {
    const [tx, tz] = byTrail ? alongPath(TRAIL, downPath(TRAIL, x, z) - 4 + rnd() * (4 + past)) : [0, 0];
    return atan2(tx - x, tz - z) + (rnd() - 0.5) * (byTrail ? 0.4 : 1.8);
  };
  /** Lying there on its teeth, the middle of it here. */
  const lying = (kind, x, y, z, yaw) => {
    const { long, rest: [tip, up] } = SKULLS[kind], s = size();
    skulls.push(thing(kind, x - sin(yaw) * long * s / 2, y + up * s - 0.012, z - cos(yaw) * long * s / 2, yaw, tip + (rnd() - 0.5) * 0.12, (rnd() - 0.5) * 0.3, s));
  };

  // Nailed up, where nothing hangs. Rabbits' by the string, one over the other.
  for (const kind of Object.keys(BARK)) for (const tree of kinds[kind] || []) {
    if (tree.y > 0.5 || tree.drowned || hypot(tree.x, tree.z) < NEAR || hidden(tree)) continue;
    if (hung.some((h) => hypot(h.trunk.x - tree.x, h.trunk.z - tree.z) < 0.7)) continue;
    const byTrail = distanceToPath(TRAIL, tree.x, tree.z) < BY_TRAIL;
    if (rnd() > (byTrail ? 0.85 : 0.3)) continue;
    const what = some(Object.keys(SKULLS)), way = facing(tree.x, tree.z, byTrail), y = LOW + (HIGH - LOW) * rnd(), n = what === 'skull_rabbit' ? 3 : 1;
    for (let i = 0; i < n; i++) {
      const at = y - i * 0.17 * (0.8 + rnd() * 0.4), turn = way + (n > 1 ? (rnd() - 0.5) * 0.3 : 0), b = barkAt(kind, tree, at, turn);
      skulls.push(thing(what, b.x - sin(turn) * SUNK, at, b.z - cos(turn) * SUNK, turn, SKULLS[what].nose + (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.3, size()));
    }
  }
  // Stuck on the stakes of the wire, looking back up it. The first few are bare: you're nearly past the last one before you see.
  stakes.forEach((top, i) => {
    if (i < 2 || rnd() > 0.55) return;
    const kind = some(BIG), s = size(), way = facing(top.x, top.z, true, -2), tip = 0.1 + rnd() * 0.25, back = SKULLS[kind].long * s * 0.36;
    skulls.push(thing(kind, top.x - sin(way) * cos(tip) * back, top.y + sin(tip) * back + 0.01, top.z - cos(way) * cos(tip) * back, way, tip, (rnd() - 0.5) * 0.3, s));
  });
  // One over the open side of the lean-to, on its beam.
  skulls.push(thing('skull_deer', GENERATOR.x + sin(GENERATOR.yaw) * 1.03, 2.23, GENERATOR.z + cos(GENERATOR.yaw) * 1.03, GENERATOR.yaw, 0.75, 0.06, 1.1));
  // Left on the stumps.
  for (const s of kinds.stump || []) {
    if (s.y > 0.5 || hypot(s.x, s.z) < NEAR || hidden(s)) continue;
    const byTrail = distanceToPath(TRAIL, s.x, s.z) < BY_TRAIL;
    if (rnd() < (byTrail ? 0.7 : 0.4)) lying(some(BIG), s.x, STUMP * s.sy, s.z, facing(s.x, s.z, byTrail));
  }
  // And on the ground, under what hangs there.
  for (const h of hung) {
    if (HANGS[h.kind].cord < 1 || rnd() > (distanceToPath(TRAIL, h.at.x, h.at.z) < BY_TRAIL ? 0.8 : 0.4)) continue;
    for (let tries = 0; tries < 8; tries++) {
      const a = rnd() * TAU, d = 0.35 + rnd() * 0.6, x = h.at.x + cos(a) * d, z = h.at.z + sin(a) * d;
      if (forest.around(x, z, 0.3).length || inTheLake(x, z) || distanceToPath(TRAIL, x, z) < 0.9) continue;
      lying(some(Object.keys(SKULLS)), x, 0, z, rnd() * TAU);
      break;
    }
  }

  // The bears lie where there's nothing under them. The first is one you pass on your way to the generator.
  const plants = ['grass_tuft', 'fern_a', 'fern_b', 'mushrooms'].flatMap((k) => kinds[k] || []), bushes = [...kinds.bush_a || [], ...kinds.bush_b || []];
  const count = (list, x, z, r) => list.reduce((n, o) => n + (abs(o.x - x) < r && hypot(o.x - x, o.z - z) < r), 0);
  for (let i = 0; i < BEARS; i++) {
    let best = null;
    for (let k = 0; k < 160; k++) {
      let x, z, aside = 0;
      if (i === 0) {
        const down = 22 + rnd() * 24, [ax, az] = alongPath(TRAIL, down), [bx, bz] = alongPath(TRAIL, down + 1);
        aside = (rnd() < 0.5 ? -1 : 1) * (3.2 + rnd() * 5);
        x = ax + (bz - az) * aside; z = az - (bx - ax) * aside;
      } else { const a = rnd() * TAU, d = 28 + rnd() * 55; x = sin(a) * d; z = cos(a) * d; }
      if (forest.around(x, z, ROOM).length || inTheLake(x, z, 2) || hypot(x - GENERATOR.x, z - GENERATOR.z) < 9 || distanceToPath(TRAIL, x, z) < (i ? 18 : 2.7)) continue;
      if (hung.some((h) => hypot(h.at.x - x, h.at.z - z) < 1.7) || bears.some((b) => hypot(b.x - x, b.z - z) < 40)) continue;
      const worse = count(plants, x, z, 1) + 3 * count(bushes, x, z, 2) + 0.4 * abs(aside);
      if (!best || worse < best.worse) best = { x, z, worse };
    }
    if (best) bears.push(thing('dead_bear', best.x, 0, best.z, facing(best.x, best.z, i === 0), 0, 0, 1));
  }
  return { skulls, bears };
}

/** What a hand slides off instead of taking hold of it. */
class Bone extends SkinCollider {
  get slight() { return true; }
}

export class Remains {
  /** level: {forest, addCollider}. hung: what hangs in the trees (Dead's). stakes: the tops of the wire's. */
  constructor(level, seed, hung, stakes) {
    const { forest } = level, { skulls, bears } = placeRemains(forest, seed, hung, stakes);
    for (const [kind, { long }] of Object.entries(SKULLS)) {
      const list = skulls.filter((s) => s.kind === kind), skin = new Skin([[0, 0, long * 0.2, long * 0.18], [0, 0, long * 0.85, long * 0.1]]);
      const solid = list.map((s) => level.addCollider(new Bone(skin, placeMatrix(s), 'bone')));
      // (its antlers and its long teeth are too thin to stop a hand)
      forest.add(kind, list, fur(), (geo) => { skin.setGeometry(geo, (piece) => piece.triangles > 40); for (const c of solid) c.refit(); });
    }
    const hide = new Skin([[-0.75, 0.2, 0.1, 0.24], [0.8, 0.2, 0, 0.2]]);
    const solid = bears.map((b) => level.addCollider(new SkinCollider(hide, placeMatrix(b), 'bear')));
    forest.add('dead_bear', bears, fur());
    loadShape('dead_bear_solid', (geo) => { if (!level.gone) { hide.setGeometry(geo); for (const c of solid) c.refit(); } });
    for (const { x, z, yaw } of bears) for (const [u, w, r] of BULK) forest.block(x + u * cos(yaw) + w * sin(yaw), z - u * sin(yaw) + w * cos(yaw), r);
    this.skulls = skulls;
    this.bears = bears;
  }
}
