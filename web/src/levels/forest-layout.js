// Where everything in the woods stands: every tree, rock, log and fern, and the ring of cliffs
// that closes the place in. Pure sums and no drawing: the same options always give the same woods,
// so every player in a room walks through the same ones.
import { seeded } from './build.js';

const TAU = Math.PI * 2;

// ---------- noise ----------

function hash(x, z, s) {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth noise over the ground, 0 to 1, in lumps about `size` metres across. */
export function lumps(x, z, size, seed = 1) {
  const fx = x / size, fz = z / size, ix = Math.floor(fx), iz = Math.floor(fz);
  const u = fx - ix, v = fz - iz, su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
  const a = hash(ix, iz, seed), b = hash(ix + 1, iz, seed), c = hash(ix, iz + 1, seed), d = hash(ix + 1, iz + 1, seed);
  return (a + (b - a) * su) * (1 - sv) + (c + (d - c) * su) * sv;
}

// ---------- what's already taken ----------

/** Circles on the ground, filed by squares, so asking "is this spot free?" stays quick. */
class Taken {
  constructor(cell = 5) { this.cell = cell; this.squares = new Map(); }

  _each(x, z, r, fn) {
    const c = this.cell;
    for (let ix = Math.floor((x - r) / c); ix <= Math.floor((x + r) / c); ix++) {
      for (let iz = Math.floor((z - r) / c); iz <= Math.floor((z + r) / c); iz++) if (fn(ix * 8192 + iz) === false) return false;
    }
    return true;
  }

  add(x, z, r) {
    this._each(x, z, r, (key) => {
      const list = this.squares.get(key);
      if (list) list.push([x, z, r]); else this.squares.set(key, [[x, z, r]]);
    });
  }

  free(x, z, r) {
    return this._each(x, z, r, (key) => !(this.squares.get(key) || []).some(([tx, tz, tr]) => Math.hypot(x - tx, z - tz) < r + tr));
  }
}

/** Distance from a point to a path [[x, z], ...]. */
export function distanceToPath(points, x, z) {
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, az] = points[i], [bx, bz] = points[i + 1];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

/** How far down a path [[x, z], ...] its nearest spot to a point is, in metres. */
export function downPath(points, x, z) {
  let best = Infinity, down = 0, at = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, az] = points[i], [bx, bz] = points[i + 1];
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1e-6;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (l * l))), d = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (d < best) { best = d; at = down + t * l; }
    down += l;
  }
  return at;
}

/** The spot this many metres down a path: [x, z]. Off its ends, the end. */
export function alongPath(points, metres) {
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, az] = points[i], [bx, bz] = points[i + 1], l = Math.hypot(bx - ax, bz - az), t = Math.max(0, metres / l);
    if (t <= 1) return [ax + (bx - ax) * t, az + (bz - az) * t];
    metres -= l;
  }
  return points[points.length - 1];
}

// ---------- the edge ----------

const CLIFF_ROWS = [-0.4, 0.9, 2.2, 3.6, 5.1, 6.8]; // heights up the rock face (the last is its lip)

/**
 * The cliffs at the edge of the woods: a ring with bays and spurs in it, about `radius` metres
 * out. {columns: [{angle, foot, face: [[x, y, z], ...], top: [[x, y, z], ...]}], footAt(angle)}
 */
export function layoutCliffs(radius, seed = 1) {
  const rnd = seeded(seed + 0.37);
  const ph = [rnd() * TAU, rnd() * TAU, rnd() * TAU];
  const wave = Math.min(1, radius / 100);
  const footAt = (a) => radius + wave * (2.4 * Math.sin(3 * a + ph[0]) + 1.6 * Math.sin(8 * a + ph[1]) + 0.9 * Math.sin(17 * a + ph[2]));
  const n = Math.max(24, Math.round(TAU * radius / 4.4));
  const columns = [];
  for (let i = 0; i < n; i++) {
    const angle = i / n * TAU, foot = footAt(angle), c = Math.cos(angle), s = Math.sin(angle);
    const tall = 1 + (lumps(i, 3, 5, seed) - 0.4) * 0.45; // some stretches rise higher
    const at = (y, out) => [c * (foot + out), y, s * (foot + out)];
    const face = CLIFF_ROWS.map((y, k) => at(k === 0 ? y : y * tall + (rnd() - 0.5) * 0.7, y * 0.24 + (k === 0 ? 0 : (rnd() - 0.5) * 1.3) + (k === 3 ? 0.5 : 0)));
    const lip = face[face.length - 1][1], back = CLIFF_ROWS[5] * 0.24;
    const top = [[back + 3.5, lip + 0.3 + rnd() * 0.4], [back + 11, lip + 0.8 + rnd() * 0.6], [back + 26, lip + 0.6]].map(([out, y]) => at(y, out));
    columns.push({ angle, foot, face, top });
  }
  return { radius, columns, footAt };
}

// ---------- the ground ----------

/**
 * A rectangle [x0, x1, z0, z1] with others cut out of it: the rectangles that are left.
 * (The ground is one flat box, but for where a lake goes down into it, or a cellar.)
 */
export function cutOut(whole, holes = []) {
  let left = [whole];
  for (const [hx0, hx1, hz0, hz1] of holes) {
    left = left.flatMap(([x0, x1, z0, z1]) => {
      const a = Math.max(x0, hx0), b = Math.min(x1, hx1), c = Math.max(z0, hz0), d = Math.min(z1, hz1);
      if (a >= b || c >= d) return [[x0, x1, z0, z1]];
      return [[x0, x1, z0, c], [x0, x1, d, z1], [x0, a, c, d], [b, x1, c, d]].filter(([p, q, r, s]) => q - p > 1e-6 && s - r > 1e-6);
    });
  }
  return left;
}

// ---------- the woods ----------

const PINES = ['pine_tall', 'pine_medium', 'pine_medium', 'pine_scraggly'];
const DEAD = ['dead_tree_a', 'dead_tree_b'];

/**
 * o: {
 *   radius      how far out the cliffs are
 *   clearing    no trees closer to the middle than this
 *   seed
 *   exclude     (x, z, pad) => true where nothing may stand (a cabin)
 *   reserve     [[x, z, radius], ...] already taken by the level's own things
 *   paths       [{points: [[x, z], ...], width}] kept clear enough to walk
 *   more        {kind: [thing, ...]} put in by hand besides (`drowned` ones stand in the lake, where nobody walks)
 *   felled      [[x, z, radius], ...] where the trees have been cut down again, to see something behind them
 * }
 * Returns {radius, cliffs, kinds: {name: [{x, y, z, yaw, sx, sy, tiltX, tiltZ, shade: [r, g, b]}, ...]}}
 */
export function layoutForest(o = {}) {
  const radius = o.radius ?? 120, clearing = o.clearing ?? 8, seed = o.seed ?? 7;
  const exclude = o.exclude || (() => false), reserve = o.reserve || [], paths = o.paths || [];
  const rnd = seeded(seed);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const cliffs = layoutCliffs(radius, seed);
  const kinds = {};
  const taken = new Taken();
  const reserved = new Taken();
  for (const [x, z, r] of reserve) { taken.add(x, z, r); reserved.add(x, z, r); }

  const put = (kind, x, z, scale, { y = 0, yaw = rnd() * TAU, tilt = 0, shade = 0.12 } = {}) => {
    const v = 1 - shade + rnd() * shade * 1.6; // no two quite the same brightness
    const it = {
      x, y, z, yaw, sx: scale, sy: scale * (0.92 + rnd() * 0.16),
      tiltX: (rnd() - 0.5) * tilt, tiltZ: (rnd() - 0.5) * tilt,
      shade: [v, v * (0.97 + rnd() * 0.06), v],
    };
    (kinds[kind] ||= []).push(it);
    return it;
  };
  const offPaths = (x, z, pad) => paths.every((p) => distanceToPath(p.points, x, z) > p.width / 2 + pad);
  const inside = (x, z, pad) => Math.hypot(x, z) < cliffs.footAt((Math.atan2(z, x) + TAU) % TAU) - pad;
  const open = (x, z, room, pad = room) => !exclude(x, z, pad) && inside(x, z, pad) && offPaths(x, z, pad);
  /** n spots spread evenly between two distances from the middle, per 1000 square metres. */
  const scatter = (per1000, min, max, fn) => {
    const n = Math.round(per1000 * Math.PI * (max * max - min * min) / 1000);
    for (let i = 0; i < n; i++) {
      const a = rnd() * TAU, d = Math.sqrt(min * min + rnd() * (max * max - min * min));
      fn(Math.cos(a) * d, Math.sin(a) * d, d);
    }
  };

  // Trees, on a loose grid: thick in places, thin in others, with the odd glade, birch grove and
  // stand of dead trees, so one part of the woods doesn't look like the next.
  const step = 5.2, n = Math.ceil(radius / step);
  for (let ix = -n; ix < n; ix++) for (let iz = -n; iz < n; iz++) {
    const x = (ix + 0.5 + (rnd() - 0.5) * 0.92) * step, z = (iz + 0.5 + (rnd() - 0.5) * 0.92) * step;
    const thin = lumps(x, z, 21, seed + 9), grove = lumps(x, z, 37, seed + 3);
    if (rnd() > (thin < 0.2 ? 0.22 : 0.94)) continue;
    const r = rnd();
    const mix = grove > 0.74 ? [0.3, 0.4] : grove < 0.2 ? [0.35, 0.9] : [0.76, 0.9]; // up to here pines, up to here dead trees, the rest birches
    const kind = r < mix[0] ? pick(PINES) : r < mix[1] ? pick(DEAD) : 'dead_birch';
    const room = kind.startsWith('pine') ? 1.3 : 0.8;
    if (Math.hypot(x, z) < clearing || !open(x, z, room, 0.9) || !taken.free(x, z, room)) continue;
    taken.add(x, z, room);
    put(kind, x, z, 0.8 + rnd() * 0.4, { tilt: kind.startsWith('dead') ? 0.08 : 0.03 });
  }

  // Boulders tumbled along the foot of the cliffs, and the trees along the top of them.
  for (const c of cliffs.columns) {
    const out = (d, a = 0) => [Math.cos(c.angle + a) * (c.foot + d), Math.sin(c.angle + a) * (c.foot + d)];
    if (rnd() < 0.42) {
      const [x, z] = out(-0.5 - rnd() * 1.4), sc = 0.8 + rnd() * 0.9;
      if (taken.free(x, z, 1.2 * sc)) { taken.add(x, z, 1.2 * sc); put(rnd() < 0.6 ? 'boulder' : 'rock_medium', x, z, sc, { tilt: 0.4 }); }
    }
    for (let row = 0; row < 3; row++) {
      if (rnd() < 0.25) continue;
      const [x, z] = out(3.4 + row * 4.2 + rnd() * 3, (rnd() - 0.5) * 3 / radius);
      put(rnd() < 0.8 ? pick(PINES) : pick(DEAD), x, z, 0.8 + rnd() * 0.45, { y: c.face[c.face.length - 1][1] - 0.2, tilt: 0.05 });
    }
  }

  // Stumps and fallen logs.
  scatter(2.6, 6, radius, (x, z) => {
    if (!open(x, z, 0.7) || !taken.free(x, z, 0.7)) return;
    taken.add(x, z, 0.7);
    put('stump', x, z, 0.7 + rnd() * 0.5);
  });
  scatter(3.4, 7, radius, (x, z) => {
    const yaw = rnd() * Math.PI, sc = 0.8 + rnd() * 0.4;
    const spots = [-2.2, -1.1, 0, 1.1, 2.2].map((u) => [x + Math.cos(yaw) * u * sc, z - Math.sin(yaw) * u * sc]);
    if (!spots.every(([lx, lz]) => open(lx, lz, 0.6, 1) && taken.free(lx, lz, 0.6))) return;
    for (const [lx, lz] of spots) taken.add(lx, lz, 0.6);
    put('log_fallen', x, z, sc, { yaw, shade: 0.08 });
  });

  // Rocks, from pebbles to boulders you can stand on.
  const SIZE = { rock_small: 0.4, rock_medium: 1, boulder: 1.8 };
  scatter(10, 5, radius, (x, z) => {
    const r = rnd(), kind = r < 0.55 ? 'rock_small' : r < 0.85 ? 'rock_medium' : 'boulder', room = SIZE[kind] * 0.8;
    if (!open(x, z, room, Math.max(room, 1.2)) || !taken.free(x, z, room)) return;
    taken.add(x, z, room);
    put(kind, x, z, 0.7 + rnd() * 0.6, { tilt: 0.3 });
  });

  // Bushes in clumps, ferns and grass everywhere, mushrooms near the wood.
  scatter(9, 6.5, radius, (cx, cz) => {
    for (let k = 0, m = 1 + Math.floor(rnd() * 3); k < m; k++) {
      const x = cx + (rnd() - 0.5) * 2.5, z = cz + (rnd() - 0.5) * 2.5;
      if (open(x, z, 0.5, 1) && !exclude(x, z, 2) && reserved.free(x, z, 0.6)) put(pick(['bush_a', 'bush_b']), x, z, 0.6 + rnd() * 0.6);
    }
  });
  const plants = (per1000, min, max) => scatter(per1000, min, max, (x, z, d) => {
    if (!open(x, z, 0.1, 0.8) || !reserved.free(x, z, 0.2)) return;
    put(d < 8 ? 'grass_tuft' : pick(['fern_a', 'fern_b', 'grass_tuft', 'grass_tuft']), x, z, 0.7 + rnd() * 0.7);
  });
  plants(180, 3.8, 14);
  plants(110, 14, radius);
  scatter(8, 6, radius, (x, z) => {
    if (open(x, z, 0.1, 0.5) && reserved.free(x, z, 0.2)) put('mushrooms', x, z, 0.8 + rnd() * 0.8);
  });
  // Patches of leaf litter.
  scatter(7, 4.5, radius, (x, z) => {
    if (exclude(x, z, 1) || !inside(x, z, 1)) return;
    const it = put('litter', x, z, 0.6 + rnd() * 1.6, { y: 0.04 + rnd() * 0.01, shade: 0.06 });
    it.sz = it.sx * (0.6 + rnd() * 0.6);
  });

  // Only their stumps are left of these. (Last of all: the rest of the woods is as it was.)
  for (const [x, z, r] of o.felled || []) for (const kind of new Set([...PINES, ...DEAD, 'dead_birch'])) {
    const down = (kinds[kind] || []).filter((t) => t.y < 0.5 && Math.hypot(t.x - x, t.z - z) < r);
    if (!down.length) continue;
    kinds[kind] = kinds[kind].filter((t) => !down.includes(t));
    kinds.stump.push(...down);
  }
  for (const [kind, list] of Object.entries(o.more || {})) kinds[kind] = [...kinds[kind] || [], ...list];

  return { radius, seed, cliffs, kinds };
}

// ---------- for whoever walks through them ----------

const ROCK_ROOM = { rock_small: 0.4, rock_medium: 1, boulder: 1.7 }; // how wide a berth to give one, walking

/**
 * What the woods are to someone walking through them. {solid: [{x, z, r}] round things to walk round
 * (a fallen log is a row of them), trees: [{x, z, r, bare}] trunks to hide behind (bare: no needles in
 * the way of a face that looks round it)}
 */
export function walkingRound(layout) {
  const solid = [], trees = [];
  for (const [kind, list] of Object.entries(layout.kinds)) {
    const tree = /^(pine|dead)_/.test(kind);
    for (const { x, y, z, yaw, sx, drowned } of list) {
      if (y > 0.5 || drowned) continue; // up on the cliffs, or out in the water
      if (tree) {
        solid.push({ x, z, r: 0.33 * sx });
        trees.push({ x, z, r: 0.3 * sx, bare: kind.startsWith('dead') });
      } else if (kind === 'stump') solid.push({ x, z, r: 0.5 * sx });
      else if (kind === 'log_fallen') for (let u = -2.2; u <= 2.21; u += 0.55) solid.push({ x: x + Math.cos(yaw) * u * sx, z: z - Math.sin(yaw) * u * sx, r: 0.33 * sx });
      else if (ROCK_ROOM[kind]) solid.push({ x, z, r: ROCK_ROOM[kind] * sx });
    }
  }
  return { solid, trees };
}
