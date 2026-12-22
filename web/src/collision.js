// A small collision world: boxes, round posts and convex lumps (all optionally rotated), plus a
// sphere sweep. It answers the one question the arm locomotion asks: "if I sweep a sphere from
// here, what do I hit first?"
//
// Everything solid in the game has one of these shapes, and a whole forest of them is loaded at
// once, so the world is cut into squares on the ground and a sweep only looks at the squares it
// passes through. Something that moves (a door, a monster's arm) has to say so: the shapes' own
// setters do it, and anything changing a shape by hand calls world.moved(shape).
import * as THREE from 'three';
import { ConvexHull } from 'three/addons/math/ConvexHull.js';

const _local = new THREE.Vector3();
const _closest = new THREE.Vector3();
const _inv = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _tri = new THREE.Triangle();
const _low = new THREE.Vector3();
const ONE_SPHERE = [0];

/** What every shape has in common. */
class Collider {
  constructor(owner) {
    this.owner = owner;       // game object this belongs to (a door, a board...)
    this.enabled = true;
    this.blocksHands = true;  // false: only heads bump into it, hands pass through
    this.blocksSight = true;  // false: too thin to hide behind (a railing, a window bar)
    this.center = new THREE.Vector3();
    this.world = null;        // the CollisionWorld it's in
    this._cells = null;       // the squares it's filed under there
    this._range = null;
    this._tick = 0;
  }

  /** Is a sphere here too far from the shape to touch it? */
  _far(point, radius) {
    const reach = radius + this.boundRadius;
    return point.distanceToSquared(this.center) > reach * reach;
  }
}

export class BoxCollider extends Collider {
  /**
   * @param {THREE.Vector3} center  world centre
   * @param {THREE.Vector3} half    half extents
   * @param {THREE.Quaternion} [quat] rotation (identity if omitted)
   * @param {object} [owner]  game object this belongs to (a door, a board...)
   */
  constructor(center, half, quat, owner = null) {
    super(owner);
    this.center.copy(center);
    this.half = half.clone();
    this.quat = quat ? quat.clone() : new THREE.Quaternion();
  }

  get boundRadius() { return this.half.length(); }

  /** Set position/rotation/size from a mesh with a unit BoxGeometry scaled to size. */
  syncFromMesh(mesh) {
    mesh.updateWorldMatrix(true, false);
    mesh.matrixWorld.decompose(this.center, this.quat, _p);
    this.half.copy(_p).multiplyScalar(0.5);
    this.world?.moved(this);
    return this;
  }

  /** Half its size along the world's X and Z, whichever way it's turned. */
  _reach(out) {
    const h = this.half;
    let x = 0, z = 0;
    for (const [ax, hh] of [[0, h.x], [1, h.y], [2, h.z]]) {
      _n.set(ax === 0 ? 1 : 0, ax === 1 ? 1 : 0, ax === 2 ? 1 : 0).applyQuaternion(this.quat);
      x += Math.abs(_n.x) * hh;
      z += Math.abs(_n.z) * hh;
    }
    out.x = x; out.z = z;
  }

  /**
   * Penetration of a sphere into this box. Returns depth (>0 means overlapping) and writes
   * the push-out normal into outNormal.
   */
  penetration(point, radius, outNormal) {
    if (this._far(point, radius)) return -1;
    _inv.copy(this.quat).invert();
    _local.copy(point).sub(this.center).applyQuaternion(_inv);
    const h = this.half;
    _closest.set(
      Math.max(-h.x, Math.min(h.x, _local.x)),
      Math.max(-h.y, Math.min(h.y, _local.y)),
      Math.max(-h.z, Math.min(h.z, _local.z)),
    );
    const dx = _local.x - _closest.x, dy = _local.y - _closest.y, dz = _local.z - _closest.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > 1e-12) {
      const d = Math.sqrt(d2);
      if (d >= radius) return -1;
      outNormal.set(dx / d, dy / d, dz / d).applyQuaternion(this.quat);
      return radius - d;
    }
    // Centre is inside the box: push out through the nearest face.
    const fx = h.x - Math.abs(_local.x), fy = h.y - Math.abs(_local.y), fz = h.z - Math.abs(_local.z);
    if (fx <= fy && fx <= fz) outNormal.set(Math.sign(_local.x) || 1, 0, 0);
    else if (fy <= fz) outNormal.set(0, Math.sign(_local.y) || 1, 0);
    else outNormal.set(0, 0, Math.sign(_local.z) || 1);
    outNormal.applyQuaternion(this.quat);
    return radius + Math.min(fx, fy, fz);
  }

  /** Does a line of length len from `from` along dir pass through? (Not if it starts inside.) */
  blocksLine(from, dir, len) {
    _inv.copy(this.quat).invert();
    const o = _a.copy(from).sub(this.center).applyQuaternion(_inv);
    const h = this.half;
    if (Math.abs(o.x) <= h.x && Math.abs(o.y) <= h.y && Math.abs(o.z) <= h.z) return false; // starts inside
    const d = _b.copy(dir).applyQuaternion(_inv);
    let t0 = 0, t1 = len;
    for (const ax of ['x', 'y', 'z']) {
      const oo = o[ax], dv = d[ax], hh = h[ax];
      if (Math.abs(dv) < 1e-9) { if (oo < -hh || oo > hh) return false; continue; }
      let u = (-hh - oo) / dv, v = (hh - oo) / dv;
      if (u > v) { const tmp = u; u = v; v = tmp; }
      if (u > t0) t0 = u;
      if (v < t1) t1 = v;
      if (t0 > t1) return false;
    }
    return true;
  }
}

/**
 * A round post between two points, thicker at one end if you like: tree trunks, logs, stumps,
 * barrels, table legs, a monster's arm.
 */
export class PostCollider extends Collider {
  /**
   * @param {THREE.Vector3} a  middle of one end
   * @param {THREE.Vector3} b  middle of the other end
   * @param {number} ra  radius at a
   * @param {number} [rb]  radius at b (the same as ra if omitted)
   */
  constructor(a, b, ra, rb = ra, owner = null) {
    super(owner);
    this.axis = new THREE.Vector3(0, 1, 0);
    this.setEnds(a, b, ra, rb);
  }

  get boundRadius() { return Math.hypot(this.halfLength, Math.max(this.ra, this.rb)); }

  /** Move it (radii stay as they were if left out). */
  setEnds(a, b, ra = this.ra, rb = this.rb) {
    this.ra = ra; this.rb = rb;
    this.center.addVectors(a, b).multiplyScalar(0.5);
    this.axis.subVectors(b, a);
    const len = this.axis.length();
    this.halfLength = len / 2;
    if (len > 1e-6) this.axis.divideScalar(len); else this.axis.set(0, 1, 0);
    this.world?.moved(this);
    return this;
  }

  _reach(out) {
    const r = Math.max(this.ra, this.rb);
    out.x = Math.abs(this.axis.x) * this.halfLength + r;
    out.z = Math.abs(this.axis.z) * this.halfLength + r;
  }

  penetration(point, radius, outNormal) {
    if (this._far(point, radius)) return -1;
    // Seen from the side, in the plane through its axis, the post is a four-sided outline:
    // `out` metres from the axis and `y` metres along it.
    _local.copy(point).sub(this.center);
    const h = this.halfLength, ra = this.ra, rb = this.rb;
    const y = _local.dot(this.axis);
    _local.addScaledVector(this.axis, -y);
    const out = _local.length();
    if (out > 1e-6) _local.divideScalar(out);
    else { _local.set(1, 0, 0); if (Math.abs(this.axis.x) > 0.9) _local.set(0, 0, 1); _local.addScaledVector(this.axis, -_local.dot(this.axis)).normalize(); }

    const len = Math.hypot(rb - ra, 2 * h) || 1e-6;
    const nOut = 2 * h / len, nAxis = (ra - rb) / len;            // the slanted side's outward normal
    const side = (out - ra) * nOut + (y + h) * nAxis;             // how far outside the side we are
    const end = Math.abs(y) - h;                                  // and outside the nearer end
    let depth, no, na;
    if (side <= 0 && end <= 0) { // the centre is inside: out through the nearer face
      if (side > end) { depth = radius - side; no = nOut; na = nAxis; } else { depth = radius - end; no = 0; na = Math.sign(y) || 1; }
    } else {
      // Nearest point of the side, and of the nearer flat end.
      const t = Math.max(0, Math.min(1, ((out - ra) * (rb - ra) + (y + h) * 2 * h) / (len * len)));
      no = out - (ra + (rb - ra) * t);
      na = y - (-h + 2 * h * t);
      let d = Math.hypot(no, na);
      if (end > 0) {
        const s = Math.sign(y), eo = out - Math.min(out, y > 0 ? rb : ra), ea = y - s * h, de = Math.hypot(eo, ea);
        if (de < d) { d = de; no = eo; na = ea; }
      }
      if (d >= radius) return -1;
      if (d > 1e-6) { no /= d; na /= d; } else { no = nOut; na = nAxis; }
      depth = radius - d;
    }
    outNormal.copy(_local).multiplyScalar(no).addScaledVector(this.axis, na);
    return depth;
  }

  blocksLine(from, dir, len) {
    // Where along the line is it nearer the axis than the post's radius there?
    const o = _a.copy(from).sub(this.center);
    const h = this.halfLength;
    const oy = o.dot(this.axis), dy = dir.dot(this.axis);
    let t0 = 0, t1 = len;
    if (Math.abs(dy) < 1e-9) { if (Math.abs(oy) > h) return false; } else {
      const u = (-h - oy) / dy, v = (h - oy) / dy;
      t0 = Math.max(0, Math.min(u, v)); t1 = Math.min(len, Math.max(u, v));
      if (t0 > t1) return false;
    }
    const slope = h > 1e-6 ? (this.rb - this.ra) / (2 * h) : 0;
    const r0 = this.ra + (oy + h) * slope, r1 = dy * slope; // radius beside the line's start, and its change along it
    // |across|² - radius² as a quadratic in t
    const qa = 1 - dy * dy - r1 * r1;
    const qb = 2 * (o.dot(dir) - oy * dy - r0 * r1);
    const qc = o.lengthSq() - oy * oy - r0 * r0;
    if (qc <= 0 && Math.abs(oy) <= h) return false; // starts inside
    const at = (t) => (qa * t + qb) * t + qc;
    let best = Math.min(at(t0), at(t1));
    if (qa > 1e-9) best = Math.min(best, at(Math.max(t0, Math.min(t1, -qb / (2 * qa)))));
    return best < 0;
  }
}

/**
 * A lump with flat sides (a rock, a tent, a gable end): the tightest skin round a set of points.
 * points: [[x, y, z], ...] or Vector3s, in world space.
 */
export class HullCollider extends Collider {
  constructor(points, owner = null) {
    super(owner);
    const shape = Array.isArray(points) ? hullOf(points) : points;
    this._set(shape.points, shape.faces);
  }

  /** A copy of a shape from hullOf(), placed by a matrix. */
  static placed(shape, matrix, owner = null) {
    return new HullCollider({ points: shape.points.map((p) => p.clone().applyMatrix4(matrix)), faces: shape.faces }, owner);
  }

  _set(points, faces) {
    this.points = points;
    const box = new THREE.Box3().setFromPoints(points);
    box.getCenter(this.center);
    this._size = box.getSize(new THREE.Vector3());
    let r = 0;
    for (const p of points) r = Math.max(r, p.distanceToSquared(this.center));
    this.boundRadius = Math.sqrt(r);
    // Each face: its three corners and its plane (facing outward).
    this.faces = [];
    for (const [i, j, k] of faces) {
      const a = points[i], b = points[j], c = points[k];
      const normal = new THREE.Vector3().subVectors(c, b).cross(_p.subVectors(a, b));
      const area = normal.length();
      if (area < 1e-10) continue; // a sliver
      normal.divideScalar(area);
      if (normal.dot(_p.subVectors(a, this.center)) < 0) normal.negate();
      this.faces.push({ a, b, c, normal, w: normal.dot(a) });
    }
  }

  _reach(out) { out.x = this._size.x / 2; out.z = this._size.z / 2; }

  penetration(point, radius, outNormal) {
    if (this._far(point, radius)) return -1;
    let best = -Infinity, face = null;
    for (const f of this.faces) {
      const d = f.normal.dot(point) - f.w;
      if (d >= radius) return -1;
      if (d > best) { best = d; face = f; }
    }
    if (!face) return -1;
    if (best <= 0) { outNormal.copy(face.normal); return radius - best; } // centre inside
    // Just outside: near an edge or a corner the true nearest point isn't straight below a face.
    let nearest = Infinity;
    for (const f of this.faces) {
      if (f.normal.dot(point) - f.w <= 0) continue;
      _tri.set(f.a, f.b, f.c).closestPointToPoint(point, _a);
      const d2 = _a.distanceToSquared(point);
      if (d2 < nearest) { nearest = d2; _closest.copy(_a); }
    }
    const d = Math.sqrt(nearest);
    if (d >= radius) return -1;
    if (d > 1e-6) outNormal.subVectors(point, _closest).divideScalar(d); else outNormal.copy(face.normal);
    return radius - d;
  }

  blocksLine(from, dir, len) {
    let t0 = 0, t1 = len, outside = false;
    for (const f of this.faces) {
      const o = f.normal.dot(from) - f.w, d = f.normal.dot(dir);
      if (o > 0) outside = true;
      if (Math.abs(d) < 1e-9) { if (o > 0) return false; continue; }
      const t = -o / d;
      if (d < 0) { if (t > t0) t0 = t; } else if (t < t1) t1 = t;
      if (t0 > t1) return false;
    }
    return outside; // a line starting inside isn't blocked
  }
}

/**
 * One flat three-cornered piece of a big rough surface (a cliff), solid for `depth` metres behind
 * it. Side by side they make a surface of any shape.
 */
export class FacetCollider extends Collider {
  /** a, b, c: its corners. outward: any direction pointing away from the solid side. */
  constructor(a, b, c, outward, depth = 1.5, owner = null) {
    super(owner);
    this.a = a.clone(); this.b = b.clone(); this.c = c.clone();
    this.depth = depth;
    this.normal = new THREE.Vector3().subVectors(this.c, this.b).cross(_p.subVectors(this.a, this.b)).normalize();
    if (this.normal.dot(outward) < 0) this.normal.negate();
    this.w = this.normal.dot(this.a);
    const box = new THREE.Box3().setFromPoints([this.a, this.b, this.c]);
    for (const p of [this.a, this.b, this.c]) box.expandByPoint(_p.copy(p).addScaledVector(this.normal, -depth));
    box.getCenter(this.center);
    this._size = box.getSize(new THREE.Vector3());
    this.boundRadius = this._size.length() / 2;
  }

  _reach(out) { out.x = this._size.x / 2; out.z = this._size.z / 2; }

  penetration(point, radius, outNormal) {
    if (this._far(point, radius)) return -1;
    const s = this.normal.dot(point) - this.w;
    if (s >= radius || s < -this.depth) return -1;
    _tri.set(this.a, this.b, this.c);
    if (s > 0) { // in front: the nearest point of the piece
      _tri.closestPointToPoint(point, _a);
      const d = _a.distanceTo(point);
      if (d >= radius) return -1;
      if (d > 1e-6) outNormal.subVectors(point, _a).divideScalar(d); else outNormal.copy(this.normal);
      return radius - d;
    }
    // Behind the face: inside, if it's behind this piece and not the next one.
    _b.copy(point).addScaledVector(this.normal, -s);
    _tri.closestPointToPoint(_b, _a);
    if (_a.distanceToSquared(_b) > 1e-8) return -1;
    outNormal.copy(this.normal);
    return radius - s;
  }

  blocksLine(from, dir, len) {
    const d = this.normal.dot(dir);
    if (Math.abs(d) < 1e-9) return false;
    const t = (this.w - this.normal.dot(from)) / d;
    if (t < 0 || t > len) return false;
    return _tri.set(this.a, this.b, this.c).containsPoint(_a.copy(from).addScaledVector(dir, t));
  }
}

/**
 * The skin round a cloud of points (a geometry's corners, say): {points, faces: [[i, j, k], ...]}.
 * Work it out once per prop, then place it with HullCollider.placed.
 */
export function hullOf(points) {
  const pts = [], seen = new Set();
  for (const p of points) { // each corner once
    const v = p.isVector3 ? p.clone() : new THREE.Vector3(...p);
    const key = `${Math.round(v.x * 1e3)},${Math.round(v.y * 1e3)},${Math.round(v.z * 1e3)}`;
    if (!seen.has(key)) { seen.add(key); pts.push(v); }
  }
  const hull = new ConvexHull().setFromPoints(pts);
  const out = [], index = new Map(), faces = [];
  const id = (v) => { if (!index.has(v)) { index.set(v, out.length); out.push(v.clone()); } return index.get(v); };
  for (const f of hull.faces) {
    // A face is a loop of edges; cut it into triangles.
    const loop = [];
    let e = f.edge;
    do { loop.push(id(e.head().point)); e = e.next; } while (e !== f.edge);
    for (let i = 1; i < loop.length - 1; i++) faces.push([loop[0], loop[i], loop[i + 1]]);
  }
  return { points: out, faces };
}

/** hullOf() for a geometry (in its own space). */
export function hullOfGeometry(geo) {
  const pos = geo.attributes.position, pts = [];
  for (let i = 0; i < pos.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i));
  return hullOf(pts);
}

// ---------- the world ----------

const CELL = 4;        // metres a side of the squares things are filed under
const MAX_CELLS = 30;  // anything covering more squares than this (the ground) is always looked at
const cellKey = (ix, iz) => (ix + 2048) * 4096 + (iz + 2048);
const _size = { x: 0, z: 0 };

export class CollisionWorld {
  constructor() {
    this.colliders = new Set();
    this._cells = new Map();
    this._big = new Set();
    this._tick = 0;
    this._near = [];
  }

  add(collider) {
    this.colliders.add(collider);
    collider.world = this;
    this._file(collider);
    return collider;
  }

  remove(collider) {
    if (!this.colliders.delete(collider)) return;
    this._unfile(collider);
    collider.world = null;
  }

  has(collider) { return collider.world === this; }

  clear() {
    for (const c of this.colliders) { c.world = null; c._cells = c._range = null; }
    this.colliders.clear();
    this._cells.clear();
    this._big.clear();
  }

  /** A collider changed place or size: file it under the squares it's in now. */
  moved(collider) {
    const r = this._squares(collider), old = collider._range;
    if (old && r[0] === old[0] && r[1] === old[1] && r[2] === old[2] && r[3] === old[3]) return;
    this._unfile(collider);
    this._file(collider, r);
  }

  _squares(c) {
    c._reach(_size);
    return [Math.floor((c.center.x - _size.x) / CELL), Math.floor((c.center.x + _size.x) / CELL),
      Math.floor((c.center.z - _size.z) / CELL), Math.floor((c.center.z + _size.z) / CELL)];
  }

  _file(c, r = this._squares(c)) {
    c._range = r;
    if ((r[1] - r[0] + 1) * (r[3] - r[2] + 1) > MAX_CELLS) { this._big.add(c); c._cells = null; return; }
    c._cells = [];
    for (let ix = r[0]; ix <= r[1]; ix++) for (let iz = r[2]; iz <= r[3]; iz++) {
      const key = cellKey(ix, iz);
      let cell = this._cells.get(key);
      if (!cell) this._cells.set(key, cell = new Set());
      cell.add(c);
      c._cells.push(key);
    }
  }

  _unfile(c) {
    this._big.delete(c);
    for (const key of c._cells || []) {
      const cell = this._cells.get(key);
      cell?.delete(c);
      if (cell && !cell.size) this._cells.delete(key);
    }
    c._cells = c._range = null;
  }

  /** Everything a sphere of radius r going straight from a to b could touch, into out. */
  gather(a, b, r, out = []) {
    out.length = 0;
    const tick = ++this._tick;
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, len2 = dx * dx + dy * dy + dz * dz;
    // Is its bounding ball within reach of the line?
    const take = (c) => {
      if (c._tick === tick) return;
      c._tick = tick;
      const p = c.center, px = p.x - a.x, py = p.y - a.y, pz = p.z - a.z;
      const t = len2 > 1e-12 ? Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / len2)) : 0;
      const ex = px - dx * t, ey = py - dy * t, ez = pz - dz * t, reach = c.boundRadius + r;
      if (ex * ex + ey * ey + ez * ez <= reach * reach) out.push(c);
    };
    for (const c of this._big) take(c);
    if (!this._cells.size) return out;
    const z0 = Math.floor((Math.min(a.z, b.z) - r) / CELL), z1 = Math.floor((Math.max(a.z, b.z) + r) / CELL);
    for (let iz = z0; iz <= z1; iz++) {
      // The stretch of the line that passes this row of squares.
      let t0 = 0, t1 = 1;
      if (Math.abs(dz) > 1e-6) {
        const u = (iz * CELL - r - a.z) / dz, v = ((iz + 1) * CELL + r - a.z) / dz;
        t0 = Math.max(0, Math.min(u, v)); t1 = Math.min(1, Math.max(u, v));
        if (t0 > t1) continue;
      }
      const xa = a.x + dx * t0, xb = a.x + dx * t1;
      const x0 = Math.floor((Math.min(xa, xb) - r) / CELL), x1 = Math.floor((Math.max(xa, xb) + r) / CELL);
      for (let ix = x0; ix <= x1; ix++) {
        const cell = this._cells.get(cellKey(ix, iz));
        if (cell) for (const c of cell) take(c);
      }
    }
    return out;
  }

  /** First of `list` (moving into it) overlapped by a sphere at point (or one hung below it), or null. */
  _overlap(list, point, radius, dir, outNormal, drops) {
    let best = null, bestDepth = 0;
    for (const drop of drops) {
      _low.set(point.x, point.y - drop, point.z);
      for (const c of list) {
        const depth = c.penetration(_low, radius, _n);
        if (depth > bestDepth && _n.dot(dir) < 0) {
          best = c; bestDepth = depth; outNormal.copy(_n);
        }
      }
    }
    return best;
  }

  /**
   * Sweep a sphere. Returns {distance, normal, collider} for the first thing it runs into
   * within maxDistance, or null. Surfaces the sphere is moving away from are ignored, so a
   * hand resting on the floor can always be lifted off it.
   * `drops` sweeps a whole upright body: spheres these many metres below the origin, together.
   */
  sphereCast(origin, radius, dir, maxDistance, forHands = false, drops = ONE_SPHERE) {
    const tall = drops[drops.length - 1] / 2;
    _low.set(origin.x, origin.y - tall, origin.z);
    const list = this.gather(_low, _p.copy(dir).multiplyScalar(maxDistance).add(_low), radius + tall, this._near);
    let n = 0;
    for (const c of list) if (c.enabled && (!forHands || c.blocksHands)) list[n++] = c;
    list.length = n;
    if (!n) return null;

    const normal = new THREE.Vector3();
    const start = this._overlap(list, origin, radius, dir, normal, drops);
    if (start) return { distance: 0, normal, collider: start };

    const step = Math.max(0.005, Math.min(radius * 0.5, 0.03));
    let prev = 0;
    for (let t = Math.min(step, maxDistance); ; t = Math.min(t + step, maxDistance)) {
      _p.copy(dir).multiplyScalar(t).add(origin);
      const hit = this._overlap(list, _p, radius, dir, normal, drops);
      if (hit) {
        // Narrow down the moment of contact.
        let lo = prev, hi = t;
        for (let i = 0; i < 8; i++) {
          const mid = (lo + hi) / 2;
          _p.copy(dir).multiplyScalar(mid).add(origin);
          if (this._overlap(list, _p, radius, dir, normal, drops)) hi = mid; else lo = mid;
        }
        _p.copy(dir).multiplyScalar(hi).add(origin);
        const c = this._overlap(list, _p, radius, dir, normal, drops) || hit;
        return { distance: lo, normal: normal.clone(), collider: c };
      }
      if (t >= maxDistance) return null;
      prev = t;
    }
  }
}

const _d = new THREE.Vector3();
const _line = [];

/**
 * Does the straight line from `from` to `to` pass through something? A quick test with no
 * stepping, for lines of sight and muffling sound through walls. Shapes the line starts inside
 * are ignored. `filter(collider)` can leave some out.
 */
export function segmentBlocked(world, from, to, filter = null) {
  if (!world?.gather) return false;
  _d.copy(to).sub(from);
  const len = _d.length();
  if (len < 1e-4) return false;
  _d.divideScalar(len);
  for (const c of world.gather(from, to, 0, _line)) {
    if (!c.enabled || (filter && !filter(c))) continue;
    if (c.blocksLine(from, _d, len)) return true;
  }
  return false;
}
