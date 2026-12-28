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
 * @property {number[]} [gap]  [x0, x1, z]: the posts either side of the gap (z: the railing's)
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

// ---------- round things in the way ----------

const AHEAD = 4;     // metres ahead that it starts to go round something
const SPARE = 0.12;  // metres of room to spare as it goes round

/** The angle `a`, turned by whole circles until it's within half a circle of `near`. */
const beside = (a, near) => a - Math.round((a - near) / (Math.PI * 2)) * Math.PI * 2;

/** The first thing it would walk into on its way from `from` to `aim` (`to` is where it's going in the end). */
function inTheWay(from, aim, to, obstacles, body, skip) {
  const dx = aim.x - from.x, dz = aim.z - from.z, len = Math.hypot(dx, dz);
  if (len < 1e-4) return null;
  const ux = dx / len, uz = dz / len;
  let hit = null, first = Math.min(len, AHEAD);
  for (const o of obstacles) {
    if (skip?.includes(o)) continue;
    const ox = o.x - from.x, oz = o.z - from.z;
    // It can always stand where it stands, and get to where it's told to stand.
    const reach = Math.min(o.r + body, Math.hypot(ox, oz) - 0.01, Math.hypot(o.x - to.x, o.z - to.z) - 0.01);
    if (reach <= 0) continue;
    const along = ox * ux + oz * uz, aside = oz * ux - ox * uz;
    if (along <= 0 || Math.abs(aside) >= reach) continue;
    const meets = along - Math.sqrt(reach * reach - aside * aside);
    if (meets < first) { hit = o; first = meets; }
  }
  return hit;
}

/**
 * Where to make for on the way to a spot, so as to go round whatever stands in between: tree trunks,
 * rocks, and fallen logs, which are rows of round things. Whatever stands too close together to pass
 * between is gone round as one lump, from end to end, so it never gets caught in the middle of it.
 * Call it every frame: it hugs its way round, and holds on to the side it chose. But only as long as it's on its way
 * round: once it has turned back, or comes by again, that side may be the far one, or the one with a wall behind it.
 * @param from       {x, z} where it is
 * @param to         {x, z} where it's going
 * @param obstacles  [{x, z, r}] round things near it
 * @param body       how much room it needs either side
 * @param memo       {lump, side, way, x, z}: kept by the caller from frame to frame
 * @param out        {x, z} to fill in and return
 */
export function dodge(from, to, obstacles, body, memo, out = { x: 0, z: 0 }) {
  out.x = to.x; out.z = to.z;
  let lump = null, way = Math.atan2(to.z - from.z, to.x - from.x);
  for (let pass = 0; pass < 4; pass++) {
    const hit = inTheWay(from, out, to, obstacles, body, lump);
    if (!hit) break;
    // The lump it's part of: how far round to either side that goes, seen from here (as angles), and
    // what's at each end of it.
    lump = [hit];
    const seen = [beside(Math.atan2(hit.z - from.z, hit.x - from.x), way)];
    let left = -Infinity, right = Infinity, atLeft = hit, atRight = hit;
    for (let i = 0; i < lump.length; i++) {
      const o = lump[i], away = Math.hypot(o.x - from.x, o.z - from.z), room = o.r + body + SPARE;
      const wide = away > room ? Math.asin(room / away) : Math.PI / 2;
      if (seen[i] + wide > left) { left = seen[i] + wide; atLeft = o; }
      if (seen[i] - wide < right) { right = seen[i] - wide; atRight = o; }
      for (const n of obstacles) {
        if (Math.hypot(n.x - o.x, n.z - o.z) >= n.r + o.r + body * 2 || lump.includes(n)) continue;
        lump.push(n);
        seen.push(beside(Math.atan2(n.z - from.z, n.x - from.x), seen[i]));
      }
    }
    if (left - right > Math.PI * 2 - 0.1) { out.x = to.x; out.z = to.z; break; } // shut in all round: straight through, then
    // Round by the shorter side. But the first thing in its way it goes on round the way it was going
    // already, unless the other side has become far shorter.
    let side = left - way < way - right ? 1 : -1;
    if (pass === 0) {
      const going = memo.lump?.some((o) => lump.includes(o)) && Math.hypot(from.x - memo.x, from.z - memo.z) < 1 && Math.cos(way - memo.way) > 0.5;
      if (going && Math.abs(left + right - way * 2) < 1.2) side = memo.side;
      Object.assign(memo, { lump, side, way, x: from.x, z: from.z });
    }
    const end = side > 0 ? atLeft : atRight, away = Math.hypot(end.x - from.x, end.z - from.z), room = end.r + body + SPARE;
    const far = Math.max(0.6, Math.sqrt(Math.max(0, away * away - room * room)));
    way = side > 0 ? left : right;
    out.x = from.x + Math.cos(way) * far;
    out.z = from.z + Math.sin(way) * far;
  }
  return out;
}

// ---------- indoors ----------

/** The floor of a room as a grid of small squares, some taken up by furniture. */
export class FloorMap {
  /**
   * @param {number[]} area  [x0, x1, z0, z1]
   * @param blocked  (x, z) => is there no room to stand here?
   * @param cell     metres a side of each square
   */
  constructor([x0, x1, z0, z1], blocked, cell = 0.2) {
    this.x0 = x0; this.z0 = z0;
    this.w = Math.max(1, Math.round((x1 - x0) / cell));
    this.h = Math.max(1, Math.round((z1 - z0) / cell));
    this.cw = (x1 - x0) / this.w; this.ch = (z1 - z0) / this.h;
    this.open = new Uint8Array(this.w * this.h);
    for (let i = 0; i < this.open.length; i++) { const p = this._at(i); this.open[i] = blocked(p.x, p.z) ? 0 : 1; }
  }

  _at(i) { return { x: this.x0 + (i % this.w + 0.5) * this.cw, z: this.z0 + (Math.floor(i / this.w) + 0.5) * this.ch }; }
  _index(x, z) {
    const ix = Math.floor((x - this.x0) / this.cw), iz = Math.floor((z - this.z0) / this.ch);
    return ix < 0 || iz < 0 || ix >= this.w || iz >= this.h ? -1 : iz * this.w + ix;
  }

  isOpen(x, z) { const i = this._index(x, z); return i >= 0 && !!this.open[i]; }

  /** The middle of the nearest square with room to stand (null if there's none at all). */
  nearest(p) {
    const here = this._index(p.x, p.z);
    if (here >= 0 && this.open[here]) return this._at(here);
    let best = null, bd = Infinity;
    for (let i = 0; i < this.open.length; i++) {
      if (!this.open[i]) continue;
      const q = this._at(i), d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
      if (d < bd) { bd = d; best = q; }
    }
    return best;
  }

  /** Clear floor all the way from a to b? */
  clear(a, b) {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (Math.min(this.cw, this.ch) * 0.4)));
    for (let i = 0; i <= n; i++) if (!this.isOpen(a.x + (b.x - a.x) * i / n, a.z + (b.z - a.z) * i / n)) return false;
    return true;
  }

  /** The way across the floor: the points to visit in order, ending with `to` (or as near as there's room). */
  path(from, to) {
    const a = this.nearest(from), goal = this.nearest(to);
    if (!a || !goal) return [{ x: to.x, z: to.z }];
    const end = this.isOpen(to.x, to.z) ? { x: to.x, z: to.z } : goal;
    if (this.clear(from, end)) return [end];
    const start = this._index(a.x, a.z), stop = this._index(goal.x, goal.z);
    const cost = new Float32Array(this.open.length).fill(Infinity), prev = new Int32Array(this.open.length).fill(-1), done = new Uint8Array(this.open.length);
    const guess = (i) => { const p = this._at(i); return Math.hypot(p.x - goal.x, p.z - goal.z); };
    const edge = [start];
    cost[start] = 0;
    while (edge.length) {
      let k = 0;
      for (let j = 1; j < edge.length; j++) if (cost[edge[j]] + guess(edge[j]) < cost[edge[k]] + guess(edge[k])) k = j;
      const i = edge.splice(k, 1)[0];
      if (i === stop) break;
      if (done[i]) continue;
      done[i] = 1;
      const x = i % this.w, z = Math.floor(i / this.w);
      const free = (dx, dz) => x + dx >= 0 && x + dx < this.w && z + dz >= 0 && z + dz < this.h && this.open[i + dx + dz * this.w];
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dz) || !free(dx, dz)) continue;
        if (dx && dz && !(free(dx, 0) && free(0, dz))) continue; // no squeezing past a corner
        const n = i + dx + dz * this.w, c = cost[i] + Math.hypot(dx * this.cw, dz * this.ch);
        if (c < cost[n]) { cost[n] = c; prev[n] = i; edge.push(n); }
      }
    }
    if (cost[stop] === Infinity) return [end]; // walled in: just go
    const steps = [end];
    for (let i = prev[stop]; i >= 0 && i !== start; i = prev[i]) steps.unshift(this._at(i));
    // Pull it tight: skip every point it can go straight past.
    const out = [];
    let at = { x: from.x, z: from.z };
    if (!this.isOpen(at.x, at.z)) { out.push(a); at = a; } // it stands somewhere cramped: into the open first
    for (let i = 0; i < steps.length; i++) {
      let far = i;
      for (let j = steps.length - 1; j > i; j--) if (this.clear(at, steps[j])) { far = j; break; }
      out.push(steps[far]);
      at = steps[far];
      i = far;
    }
    return out;
  }
}

/**
 * A floor with another one under it, and one flight of stairs between them. To whoever asks the way it's like one
 * FloorMap, but that they say how high up they are (y) and where they're going is.
 */
export class Storeys {
  /**
   * @param upper, lower  a FloorMap of each
   * @param stairs  [top, foot]: {x, z} just before the first step down, and just past the last
   * @param on      (p) => where that is: 'stairs', 'lower' or 'upper'
   */
  constructor(upper, lower, stairs, on) { Object.assign(this, { upper, lower, stairs, on }); }

  isOpen(x, z) { return this.upper.isOpen(x, z); }

  nearest(p) { return (this.on(p) === 'lower' ? this.lower : this.upper).nearest(p); }

  path(from, to) {
    const a = this.on(from), b = this.on(to), [top, foot] = this.stairs, end = { x: to.x, z: to.z };
    if (a === b) return a === 'stairs' ? [end] : this[a].path(from, to);
    const first = a === 'stairs' ? [] : this[a].path(from, a === 'upper' ? top : foot);
    if (b === 'stairs') return [...first, end];
    const last = b === 'upper' ? top : foot;
    return [...first, last, ...this[b].path(last, to)];
  }
}

/** Getting about in and out of the cabin: across its floor, round its outside, through its doors. */
export class Ways {
  /**
   * @param nav     see planRoute
   * @param floor   a FloorMap of the inside (or Storeys)
   * @param doors   [{door: what it is, inside: {x, z}, middle: {x, z}, outside: {x, z}, passable: (goingOut) => bool}]
   * @param inside  (p) => is this point inside the cabin?
   * @param round   (from, to) => the points to visit out of doors, to go round whatever else there is (a lake)
   * @param land    (p) => the nearest to there that it could stand
   */
  constructor({ nav, floor, doors, inside, round = (a, b) => [b], land = (p) => p }) { Object.assign(this, { nav, floor, doors, inside, round, land }); }

  _outdoors(from, to) {
    let at = from;
    return planRoute(from, to, this.nav).flatMap((p) => { const way = this.round(at, p); at = p; return way; });
  }

  /** Is this right by the cabin, or on its porch (where nothing goes in a straight line)? */
  close(p) { return inBox(this.nav.box, p); }

  /**
   * Off the porch at a run, in one go: the point in the gap in its railing to make for, so as to pass
   * the post on the way with `room` to spare. null for somewhere that isn't on the porch.
   */
  offPorch(from, room) {
    const { porch, gap } = this.nav;
    if (!gap || !inBox(porch, from)) return null;
    const [x0, x1, z] = gap, side = from.x < x0 + room ? 1 : from.x > x1 - room ? -1 : 0;
    if (!side) return { x: from.x, z };
    const dx = ((side > 0 ? x0 : x1) - from.x) * side, dz = z - from.z;
    const a = Math.atan2(dz, dx) - Math.asin(Math.min(1, room / Math.hypot(dx, dz)));
    const along = a > 0.05 ? dz / Math.tan(a) : Infinity;
    return { x: Math.min(x1 - room, Math.max(x0 + room, from.x + side * Math.min(along, x1 - x0 + dx))), z };
  }

  /**
   * The points to visit on the way, in order, or null if there's no way in (or out). The middle of a
   * doorway carries its door and whether that's `outward`; the point just past it is `through`.
   */
  route(from, to) {
    const a = this.inside(from), b = this.inside(to);
    if (a && b) return this.floor.path(from, to);
    if (!a && !b) return this._outdoors(from, to);
    let best = null, shortest = Infinity;
    for (const d of this.doors) {
      if (!d.passable(a)) continue;
      const [first, last] = a ? [d.inside, d.outside] : [d.outside, d.inside];
      const way = [
        ...(a ? this.floor.path(from, first) : this._outdoors(from, first)),
        { x: d.middle.x, z: d.middle.z, door: d.door, outward: a }, { x: last.x, z: last.z, through: true },
        ...(b ? this.floor.path(last, to) : this._outdoors(last, to))];
      let len = 0, p = from;
      for (const q of way) { len += dist(p, q); p = q; }
      if (len < shortest) { shortest = len; best = way; }
    }
    return best;
  }
}
