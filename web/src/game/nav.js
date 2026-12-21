// Getting round the cabin. Plain logic, no three.js: points are {x, z}.
//
// The cabin and its porch are one box that nothing crosses. The porch is open, but only through
// the gap in its railing by the step: from outside you go to the gap, step in, then walk the deck.
// planRoute() finds the shortest way between two points along the box's corners and the gap.

/**
 * @typedef {object} Nav
 * @property {number[]} box    [x0, x1, z0, z1]: cabin and porch, with a margin for the body
 * @property {number[]} porch  [x0, x1, z0, z1]: the deck (inside the box)
 * @property {{x:number, z:number}} gate     just outside the gap in the railing
 * @property {{x:number, z:number}} porchIn  just inside it, on the deck
 */

const EPS = 0.01;

export const inBox = ([x0, x1, z0, z1], p, pad = 0) =>
  p.x > x0 - pad && p.x < x1 + pad && p.z > z0 - pad && p.z < z1 + pad;

/** Does the segment a-b pass through the inside of the box (shrunk a hair, so its edges are free)? */
export function crossesBox([x0, x1, z0, z1], a, b) {
  x0 += EPS; x1 -= EPS; z0 += EPS; z1 -= EPS;
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dz = b.z - a.z;
  const clip = (p, q) => {
    if (Math.abs(p) < 1e-12) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  if (!clip(-dx, a.x - x0) || !clip(dx, x1 - a.x) || !clip(-dz, a.z - z0) || !clip(dz, z1 - a.z)) return false;
  return t1 - t0 > 1e-6;
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** The nearest point just outside the box, straight out from a point inside it. */
function exitPoint([x0, x1, z0, z1], p) {
  const out = [{ x: x0 - 0.05, z: p.z, d: p.x - x0 }, { x: x1 + 0.05, z: p.z, d: x1 - p.x },
    { x: p.x, z: z0 - 0.05, d: p.z - z0 }, { x: p.x, z: z1 + 0.05, d: z1 - p.z }];
  out.sort((a, b) => a.d - b.d);
  return { x: out[0].x, z: out[0].z };
}

/**
 * Shortest way from `from` to `to` (either may be on the porch). Returns the points to visit in
 * order, ending with `to`. If `from` is stuck inside the box (not on the deck), the first point
 * is the nearest way out; if `to` is (someone pressed against a wall), the route goes to just
 * outside it, then straight in.
 * @param {Nav} nav
 */
export function planRoute(from, to, nav) {
  const onPorch = (p) => inBox(nav.porch, p);
  const stuck = (p) => inBox(nav.box, p) && !onPorch(p);
  const [x0, x1, z0, z1] = nav.box;
  if (stuck(from)) {
    const out = exitPoint(nav.box, from);
    return [out, ...planRoute(out, to, nav)];
  }
  if (stuck(to)) {
    const out = exitPoint(nav.box, to);
    return [...planRoute(from, out, nav), to];
  }
  const nodes = [from, to,
    { x: x0, z: z0 }, { x: x1, z: z0 }, { x: x0, z: z1 }, { x: x1, z: z1 },
    nav.gate, nav.porchIn];
  const GATE = 6, IN = 7;
  const porch = nodes.map(onPorch);
  const can = (i, j) => {
    const a = nodes[i], b = nodes[j];
    if (porch[i] && porch[j]) return true;                      // along the deck
    if ((i === GATE && j === IN) || (i === IN && j === GATE)) return true; // through the gap
    if (porch[i] || porch[j]) return false;                     // the railing
    return !crossesBox(nav.box, a, b);
  };
  // Dijkstra over eight points.
  const n = nodes.length;
  const best = new Array(n).fill(Infinity), prev = new Array(n).fill(-1), done = new Array(n).fill(false);
  best[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && best[i] < Infinity && (u < 0 || best[i] < best[u])) u = i;
    if (u < 0 || u === 1) break;
    done[u] = true;
    for (let v = 0; v < n; v++) {
      if (done[v] || v === u || !can(u, v)) continue;
      const d = best[u] + dist(nodes[u], nodes[v]);
      if (d < best[v]) { best[v] = d; prev[v] = u; }
    }
  }
  if (best[1] === Infinity) return [to]; // no way round found: just go
  const path = [];
  for (let i = 1; i !== 0; i = prev[i]) path.unshift(nodes[i]);
  return path;
}
