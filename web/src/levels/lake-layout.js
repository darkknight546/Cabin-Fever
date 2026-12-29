// Where the lake in the woods lies: its banks, how deep it is, the dock and the way there from the cabin.
// Pure sums and no drawing, like forest-layout.js: the same lake on every headset, and tests can swim in it.
import { lumps } from './forest-layout.js';
import { seeded } from './build.js';

const { sin, cos, atan2, hypot, min, max, exp, PI } = Math;
const smooth = (a, b, x) => { const t = min(1, max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** How high the water stands. The ground everywhere is at 0, and the bank slopes down to it. */
export const WATER = -0.34;

/**
 * An uneven oval. x, z: its middle. long, short: half its length and half its width. along: which way it's long
 * (the short way is straight out from the cabin).
 */
export const LAKE = { x: -48, z: 59, long: 40, short: 27, along: [0.779, 0.627] };
const [AX, AZ] = LAKE.along, OUT = [-AZ, AX]; // OUT: away from the cabin, across the lake
const DEEP = 8.5;       // metres down that it gets to, far from any bank
const SHELF = 12.5;     // and how far out from the bank it takes to be most of the way there
const wobble = (a) => 1 + 0.07 * sin(2 * a + 2.9) + 0.05 * sin(3 * a + 0.6) + 0.03 * sin(5 * a + 1.9);

/** Where a spot is in the lake's own terms: 0 in the middle, 1 on the bank, more on land. */
export function across(x, z) {
  const dx = x - LAKE.x, dz = z - LAKE.z;
  const u = (dx * AX + dz * AZ) / LAKE.long, v = (dx * OUT[0] + dz * OUT[1]) / LAKE.short;
  return hypot(u, v) / wobble(atan2(v, u));
}

/** Roughly how many metres in from the bank a spot is (less than 0 on land). It has no edge in the middle. */
export function fromBank(x, z) {
  const q = across(x, z);
  return 0.6 * LAKE.short * (1 - q * q);
}

/** A spot on the bank, this way from the middle (0: along the lake, a quarter turn: away from the cabin). q: how far out (1: the bank itself). */
export function bankAt(angle, q = 1) {
  const r = wobble(angle) * q, u = cos(angle) * r * LAKE.long, v = sin(angle) * r * LAKE.short;
  return [LAKE.x + u * AX + v * OUT[0], LAKE.z + u * AZ + v * OUT[1]];
}

/** The way to the bank from here, more or less: [x, z], one metre of it. */
export function toBank(x, z) {
  const dx = fromBank(x - 0.5, z) - fromBank(x + 0.5, z), dz = fromBank(x, z - 0.5) - fromBank(x, z + 0.5), l = hypot(dx, dz);
  return l > 1e-4 ? [dx / l, dz / l] : [AX, AZ];
}

/** How high the bed of the lake is: 0 on land, down to about -7. */
export function bedAt(x, z) {
  const d = fromBank(x, z);
  if (d <= 0) return 0;
  const rough = smooth(4, 12, d) * (lumps(x, z, 5.5, 41) - 0.5) * 1.3 + smooth(1, 4, d) * (lumps(x, z, 1.9, 43) - 0.5) * 0.16;
  return -DEEP * (1 - exp(-((d / SHELF) ** 1.25))) + rough;
}

/** What the lake takes out of the flat ground: [x0, x1, z0, z1], in whole steps of its own grid (CELL). */
export const CELL = 1.6;
export const HOLE = (() => {
  const box = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < 720; i++) {
    const [x, z] = bankAt(i / 360 * PI);
    box[0] = min(box[0], x); box[1] = max(box[1], x); box[2] = min(box[2], z); box[3] = max(box[3], z);
  }
  const lo = (v) => Math.floor((v - 1.2) / CELL) * CELL, hi = (v) => Math.ceil((v + 1.2) / CELL) * CELL;
  return [lo(box[0]), hi(box[1]), lo(box[2]), hi(box[3])];
})();
export const overLake = (x, z) => x > HOLE[0] && x < HOLE[1] && z > HOLE[2] && z < HOLE[3];

// ---------- the dock ----------

/**
 * The dock, in its own terms: s metres out from the bank towards the middle, w metres to the right of
 * its middle line (looking out). from, to: where the walkway starts (on land) and ends. The end is wider.
 */
export const DOCK = { from: -1.7, to: 13.2, half: 1.0, end: { from: 9.6, half: 2.3 }, top: 0.17, thick: 0.055 };
const FOOT = bankAt(-PI / 2), dockOut = (() => { const dx = LAKE.x - FOOT[0], dz = LAKE.z - FOOT[1], l = hypot(dx, dz); return [dx / l, dz / l]; })();
/** Which way out along it is, and what turn round the vertical makes -Z point that way. */
export const DOCK_OUT = dockOut, DOCK_YAW = atan2(-dockOut[0], -dockOut[1]);
/** A spot on the dock, in the world: [x, z]. */
export const onDock = (s, w = 0) => [FOOT[0] + dockOut[0] * s - dockOut[1] * w, FOOT[1] + dockOut[1] * s + dockOut[0] * w];
/** A spot in the world, in the dock's terms: [s, w]. */
export const toDock = (x, z) => { const dx = x - FOOT[0], dz = z - FOOT[1]; return [dx * dockOut[0] + dz * dockOut[1], -dx * dockOut[1] + dz * dockOut[0]]; };
/** Is there dock over (or under) this spot? pad: metres more all round. */
export function hasDock(x, z, pad = 0) {
  const [s, w] = toDock(x, z);
  return s > DOCK.from - pad && s < DOCK.to + pad && Math.abs(w) < (s > DOCK.end.from - pad ? DOCK.end.half : DOCK.half) + pad;
}

/** Whoever walks on it and has stepped over its edge is put back on it, `room` metres in from there (p, {x, y, z}, is moved). Where the water is shallow they may. */
export function keepOnDock(p, room = 0.25) {
  if (p.y < DOCK.top - 0.25 || hasDock(p.x, p.z) || !hasDock(p.x, p.z, 1) || bedAt(p.x, p.z) > -0.5) return;
  const [s, w] = toDock(p.x, p.z), { half, to, end } = DOCK, within = (v, lo, hi) => max(lo + room, min(hi - room, v));
  const walkway = [min(s, end.from), within(w, -half, half)], wide = [within(s, end.from, to), within(w, -end.half, end.half)];
  const off = ([s1, w1]) => hypot(s1 - s, w1 - w);
  [p.x, p.z] = onDock(...(off(walkway) < off(wide) ? walkway : wide));
}

/** Where its sign stands, to the right of where you step onto it: [x, z]. */
export const DOCK_SIGN = onDock(DOCK.from - 1.1, 1.75);

/** The ladder at the end of it, to get out of the water by: how far to the right, half how wide, how far down it goes. */
export const LADDER = { w: 0.75, half: 0.24, down: -1.5, step: 0.29 };
/** How high a keyboard player's feet are on it, this far out from the dock (null: that's not on the ladder). */
export function onLadder(x, z) {
  const [s, w] = toDock(x, z), out = s - DOCK.to;
  return out < 0 || out > 0.8 || Math.abs(w - LADDER.w) > 0.5 ? null : LADDER.down + (DOCK.top - LADDER.down) * min(1, (0.8 - out) / 0.45);
}

// ---------- the way there ----------

/** The path from the porch step to the dock: [[x, z], ...]. porch: {stepX, z1}, the way out of the cabin. */
export function lakePath({ stepX: x, z1: z }) {
  const through = [
    [x, z + 0.8], [x, z + 6], [x - 0.9, z + 10.6], [-4.6, 20.4], [-10.4, 22.2], [-15.2, 26.4], [-20.8, 28.6], [-25, 31.6],
    onDock(-4.4, 0.25), onDock(DOCK.from + 0.2),
  ];
  // A smooth line through those.
  const out = [], n = through.length;
  for (let i = 0; i < n - 1; i++) {
    const p = [max(0, i - 1), i, i + 1, min(n - 1, i + 2)].map((k) => through[k]);
    for (let k = 0; k < 5; k++) {
      const t = k / 5, at = (c) => 0.5 * (2 * p[1][c] + (p[2][c] - p[0][c]) * t + (2 * p[0][c] - 5 * p[1][c] + 4 * p[2][c] - p[3][c]) * t * t + (3 * p[1][c] - p[0][c] - 3 * p[2][c] + p[3][c]) * t * t * t);
      out.push([at(0), at(1)]);
    }
  }
  out.push(through[n - 1]);
  return out;
}
export const PATH_WIDE = 2.2;

// ---------- what stands in it ----------

/** Dead trees that were there before the water: things of the woods, for layoutForest's `more`. */
export function drownedTrees(seed = 19) {
  const rnd = seeded(seed), kinds = { dead_tree_a: [], dead_tree_b: [], dead_birch: [] }, names = Object.keys(kinds), all = [];
  for (let tries = 0; tries < 400 && all.length < 34; tries++) {
    // Most of them stand in the shallows all round, a few far out.
    const far = rnd() < 0.3, [x, z] = bankAt(rnd() * 2 * PI, far ? 0.2 + rnd() * 0.5 : 0.76 + rnd() * 0.19), y = bedAt(x, z);
    if (y > -0.7 || hasDock(x, z, 4) || all.some((t) => hypot(t.x - x, t.z - z) < 4.2)) continue;
    const v = 0.5 + rnd() * 0.2, lean = far ? 0.3 : 0.18;
    const tree = { x, y: y - 0.25, z, yaw: rnd() * 2 * PI, sx: 0.75 + rnd() * 0.35, sy: 0.7 + rnd() * 0.35, tiltX: (rnd() - 0.5) * lean, tiltZ: (rnd() - 0.5) * lean, shade: [v, v * 1.02, v * 0.97], drowned: true };
    all.push(tree);
    kinds[names[Math.floor(rnd() * names.length)]].push(tree);
  }
  return kinds;
}

// ---------- for whoever walks round it ----------

const RING = Array.from({ length: 40 }, (_, i) => { const [x, z] = bankAt(i / 20 * PI, 1.07); return { x, z }; }); // about two metres out from the bank
const inIt = (x, z) => x > HOLE[0] && x < HOLE[1] && z > HOLE[2] && z < HOLE[3] && across(x, z) < 1.03;
const dock = (s, w = 0) => { const [x, z] = onDock(s, w); return { x, z }; };
const gap = (a, b) => hypot(a.x - b.x, a.z - b.z);

/** Is there water between these two? */
function between(a, b) {
  if (max(a.x, b.x) < HOLE[0] || min(a.x, b.x) > HOLE[1] || max(a.z, b.z) < HOLE[2] || min(a.z, b.z) > HOLE[3]) return false;
  const n = Math.ceil(gap(a, b) / 0.8);
  for (let i = 1; i < n; i++) if (inIt(a.x + (b.x - a.x) * i / n, a.z + (b.z - a.z) * i / n)) return true;
  return false;
}

/** Where somebody who won't go into the water goes, to get as near as they can to this: the place itself, or the bank beside it. {x, y?, z} */
export function dryLand(p) {
  if (!inIt(p.x, p.z) || (hasDock(p.x, p.z, 0.1) && !(p.y < WATER + 0.2))) return p;
  const dx = p.x - LAKE.x, dz = p.z - LAKE.z, [x, z] = bankAt(atan2((dx * OUT[0] + dz * OUT[1]) / LAKE.short, (dx * AX + dz * AZ) / LAKE.long), 1.04);
  return { x, z };
}

/** From one spot on the dock to another, without cutting the corner where it gets wider. */
function alongTheDock(a, b) {
  const [s0, w0] = toDock(a.x, a.z), [s1, w1] = toDock(b.x, b.z), at = DOCK.end.from, wide = DOCK.half - 0.3;
  const w = (s0 - at) * (s1 - at) < 0 ? w0 + (w1 - w0) * (at - s0) / (s1 - s0) : 0;
  return Math.abs(w) > wide ? [dock(at, Math.sign(w) * wide), b] : [b];
}

/** The way from one place on dry land (or the dock) to another, round the lake: the spots to go by in order, the last one `b` itself. */
export function roundTheLake(a, b) {
  const onto = [a, b].map((p) => hasDock(p.x, p.z, 0.1) && inIt(p.x, p.z)), foot = dock(DOCK.from);
  if (onto[0] && onto[1]) return alongTheDock(a, b);
  if (onto[0]) return [...alongTheDock(a, foot), ...roundTheLake(foot, b)];
  if (onto[1]) return [...roundTheLake(a, foot), ...alongTheDock(foot, b)];
  if (!between(a, b)) return [b];
  // To the ring, along it one way or the other, and off it again as soon as there's nothing but land ahead.
  const at = (p) => { const d = RING.map((q) => gap(p, q) + (between(p, q) ? 1e3 : 0)); return d.indexOf(min(...d)); }, i = at(a), k = at(b), n = RING.length;
  let best = null, shortest = Infinity;
  for (const way of [1, -1]) {
    const pts = [];
    for (let j = i; ; j = (j + way + n) % n) { pts.push(RING[j]); if (j === k) break; }
    pts.push(b);
    const out = [];
    let from = a, long = 0;
    for (let j = 0; j < pts.length; j++) {
      while (j + 1 < pts.length && !between(from, pts[j + 1])) j++;
      long += gap(from, pts[j]);
      out.push(from = pts[j]);
    }
    if (long < shortest) { shortest = long; best = out; }
  }
  return best;
}

/** Nothing grows here: it's in the water or on its edge, or the dock is there. pad: metres to keep off. */
export function inTheLake(x, z, pad = 0) {
  return x > HOLE[0] - 2 && x < HOLE[1] + 2 && z > HOLE[2] - 2 && z < HOLE[3] + 2 && (fromBank(x, z) > -0.5 - pad || hasDock(x, z, 0.6 + pad));
}
