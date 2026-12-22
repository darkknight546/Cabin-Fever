// A small collision world: boxes, round posts, convex lumps and the exact skins of props (all
// optionally rotated), plus a sphere sweep. It answers the one question the arm locomotion asks:
// "if I sweep a sphere from here, what do I hit first?"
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
const ONE_SPHERE = [new THREE.Vector3()];

/** What every shape has in common. */
class Collider {
  constructor(owner) {
    this.owner = owner;       // game object this belongs to (a door, a board...)
    this.enabled = true;
    this.blocksHands = true;  // false: only heads bump into it, hands pass through
    this.blocksBody = true;   // false: only hands feel it (a plank lying on the floor)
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

// ---------- the exact skin of a prop ----------

const TRI = 16; // numbers a triangle: middle (3), reach from it, corner a (3), to b (3), to c (3), outward (3)
const _at = { x: 0, y: 0, z: 0 };
const _in = new THREE.Vector3();
const _end = new THREE.Vector3();
const _out = new THREE.Vector3();
const _box = new THREE.Box3();

/** The nearest point to (x, y, z) of the triangle at t[i], into _at. Returns how far, squared. */
function nearestOnTriangle(t, i, x, y, z) {
  const ax = x - t[i + 4], ay = y - t[i + 5], az = z - t[i + 6];
  const bx = t[i + 7], by = t[i + 8], bz = t[i + 9], cx = t[i + 10], cy = t[i + 11], cz = t[i + 12];
  const d1 = bx * ax + by * ay + bz * az, d2 = cx * ax + cy * ay + cz * az;
  let u, v; // along to b, and to c
  if (d1 <= 0 && d2 <= 0) u = v = 0;
  else {
    const bb = bx * bx + by * by + bz * bz, bc = bx * cx + by * cy + bz * cz, cc = cx * cx + cy * cy + cz * cz;
    const d3 = d1 - bb, d4 = d2 - bc, d5 = d1 - bc, d6 = d2 - cc;
    const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) { u = 1; v = 0; }
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) { u = d1 / (d1 - d3); v = 0; }
    else if (d6 >= 0 && d5 <= d6) { u = 0; v = 1; }
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) { u = 0; v = d2 / (d2 - d6); }
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { v = (d4 - d3) / (d4 - d3 + d5 - d6); u = 1 - v; }
    else { const k = 1 / (va + vb + vc); u = vb * k; v = vc * k; }
  }
  _at.x = t[i + 4] + bx * u + cx * v; _at.y = t[i + 5] + by * u + cy * v; _at.z = t[i + 6] + bz * u + cz * v;
  return (x - _at.x) ** 2 + (y - _at.y) ** 2 + (z - _at.z) ** 2;
}

/**
 * The shape of a prop, exactly as it's drawn, shared by every copy of it (SkinCollider places
 * them). It's kept as the prop's separate pieces (a trunk, each root, each limb), each a closed skin
 * of triangles.
 */
export class Skin {
  /** posts: rough round posts through the middle of it, [[x, y, z, radius], ...] from one end to the
   * other. They stand in until there's a geometry, and tell whether you can be seen behind it. */
  constructor(posts = null) {
    this.pieces = [];
    this.posts = [];
    this.box = new THREE.Box3();
    const v = ([x, y, z]) => new THREE.Vector3(x, y, z);
    for (let i = 0; posts && i < posts.length - 1; i++) this.posts.push(new PostCollider(v(posts[i]), v(posts[i + 1]), posts[i][3], posts[i + 1][3]));
    for (const p of posts || []) this.box.expandByPoint(v(p).addScalar(p[3])).expandByPoint(v(p).addScalar(-p[3]));
  }

  /** Take the shape of a geometry. solid(piece): is this piece of it hard? {triangles, box}. */
  setGeometry(geo, solid = () => true) {
    const pos = geo.attributes.position, index = geo.index, n = index ? index.count : pos.count;
    // Corners in the same place are one corner, and triangles that share one belong together.
    const ids = new Map(), corner = new Int32Array(pos.count), group = [];
    const top = (i) => { while (group[i] !== i) i = group[i] = group[group[i]]; return i; };
    for (let i = 0; i < pos.count; i++) {
      const key = `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
      if (!ids.has(key)) { ids.set(key, group.length); group.push(group.length); }
      corner[i] = ids.get(key);
    }
    const at = (k) => (index ? index.getX(k) : k), sorted = new Map();
    for (let k = 0; k < n; k += 3) { const g = top(corner[at(k)]); group[top(corner[at(k + 1)])] = g; group[top(corner[at(k + 2)])] = g; }
    for (let k = 0; k < n; k += 3) { const g = top(corner[at(k)]); if (!sorted.has(g)) sorted.set(g, []); sorted.get(g).push(k); }

    this.pieces.length = 0;
    this.box.makeEmpty();
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), m = new THREE.Vector3(), nrm = new THREE.Vector3(), mid = new THREE.Vector3();
    for (const list of sorted.values()) {
      const box = new THREE.Box3();
      for (const k of list) for (let j = 0; j < 3; j++) box.expandByPoint(a.fromBufferAttribute(pos, at(k + j)));
      if (!solid({ triangles: list.length, box })) continue;
      box.getCenter(mid);
      const t = new Float32Array(list.length * TRI);
      let used = 0, facing = 0;
      for (const k of list) {
        a.fromBufferAttribute(pos, at(k)); b.fromBufferAttribute(pos, at(k + 1)); c.fromBufferAttribute(pos, at(k + 2));
        nrm.subVectors(c, b).cross(m.subVectors(a, b));
        if (nrm.lengthSq() < 1e-14) continue; // a sliver
        m.copy(a).add(b).add(c).divideScalar(3);
        facing += nrm.dot(_p.subVectors(m, mid)); // bigger triangles count for more
        nrm.normalize();
        const r = Math.sqrt(Math.max(m.distanceToSquared(a), m.distanceToSquared(b), m.distanceToSquared(c)));
        t.set([m.x, m.y, m.z, r, a.x, a.y, a.z, b.x - a.x, b.y - a.y, b.z - a.z, c.x - a.x, c.y - a.y, c.z - a.z, nrm.x, nrm.y, nrm.z], TRI * used++);
      }
      if (!used) continue;
      if (facing < 0) for (let i = 0; i < used; i++) for (let j = 13; j < 16; j++) t[i * TRI + j] *= -1; // it was inside out
      this.pieces.push({ t: t.slice(0, used * TRI), n: used * TRI, x: mid.x, y: mid.y, z: mid.z, r: box.getSize(m).length() / 2 });
      this.box.union(box);
    }
    return this;
  }
}

/** One copy of a prop, solid in the exact shape of its Skin. */
export class SkinCollider extends Collider {
  /** matrix: where it stands (it may be stretched a little). */
  constructor(skin, matrix, owner = null) {
    super(owner);
    this.skin = skin;
    this.matrix = matrix.clone();
    this.inverse = matrix.clone().invert();
    const e = matrix.elements;
    this.least = Math.min(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10])); // how much its smallest side is scaled
    this._size = new THREE.Vector3();
    this.refit();
  }

  /** The skin has changed (the real prop has loaded): work out how far it reaches again. */
  refit() {
    _box.copy(this.skin.box).applyMatrix4(this.matrix);
    _box.getCenter(this.center);
    _box.getSize(this._size);
    this.boundRadius = this._size.length() / 2;
    this.world?.moved(this);
  }

  _reach(out) { out.x = this._size.x / 2; out.z = this._size.z / 2; }

  penetration(point, radius, outNormal) {
    if (this._far(point, radius)) return -1;
    const { pieces, posts } = this.skin, p = _in.copy(point).applyMatrix4(this.inverse), reach = radius / this.least;
    let depth = -1;
    if (!pieces.length) { // not loaded yet
      for (const post of posts) {
        const d = post.penetration(p, reach, _out) * this.least;
        if (d > depth) { depth = d; outNormal.copy(_out).transformDirection(this.matrix); }
      }
      return depth > 0 ? depth : -1;
    }
    for (const piece of pieces) {
      if ((p.x - piece.x) ** 2 + (p.y - piece.y) ** 2 + (p.z - piece.z) ** 2 > (piece.r + reach) ** 2) continue;
      // The nearest spot on this piece. On an edge two triangles are equally near: the one you're
      // more squarely in front of (or behind) tells which side of the skin you're on.
      const t = piece.t;
      let best = reach * reach, square = 0, tri = -1, bx = 0, by = 0, bz = 0;
      for (let i = 0; i < piece.n; i += TRI) {
        const far = t[i + 3] + reach;
        if ((p.x - t[i]) ** 2 + (p.y - t[i + 1]) ** 2 + (p.z - t[i + 2]) ** 2 > far * far) continue;
        const d2 = nearestOnTriangle(t, i, p.x, p.y, p.z);
        if (d2 > best + 1e-10) continue;
        const sq = Math.abs((p.x - _at.x) * t[i + 13] + (p.y - _at.y) * t[i + 14] + (p.z - _at.z) * t[i + 15]);
        if (tri >= 0 && d2 > best - 1e-10 && sq <= square) continue;
        best = Math.min(best, d2); square = sq; tri = i;
        bx = _at.x; by = _at.y; bz = _at.z;
      }
      if (tri < 0) continue;
      const inside = (p.x - bx) * t[tri + 13] + (p.y - by) * t[tri + 14] + (p.z - bz) * t[tri + 15] < 0;
      _out.subVectors(point, _end.set(bx, by, bz).applyMatrix4(this.matrix));
      const d = _out.length(), sunk = inside ? radius + d : radius - d;
      if (sunk <= depth || sunk <= 0) continue;
      depth = sunk;
      if (d > 1e-6) outNormal.copy(_out).multiplyScalar((inside ? -1 : 1) / d);
      else { // right on the skin: straight out of the triangle, however the prop is stretched
        const e = this.inverse.elements, nx = t[tri + 13], ny = t[tri + 14], nz = t[tri + 15];
        outNormal.set(e[0] * nx + e[1] * ny + e[2] * nz, e[4] * nx + e[5] * ny + e[6] * nz, e[8] * nx + e[9] * ny + e[10] * nz).normalize();
      }
    }
    return depth > 0 ? depth : -1;
  }

  blocksLine(from, dir, len) {
    const { pieces, posts } = this.skin, a = _in.copy(from).applyMatrix4(this.inverse);
    const d = _end.copy(dir).multiplyScalar(len).add(from).applyMatrix4(this.inverse).sub(a), l = d.length();
    d.divideScalar(l);
    if (posts.length) return posts.some((post) => post.blocksLine(a, d, l));
    for (const { t, n } of pieces) for (let i = 0; i < n; i += TRI) {
      // Going in through a triangle's outside. (Coming out, the line started inside: not blocked.)
      const facing = d.x * t[i + 13] + d.y * t[i + 14] + d.z * t[i + 15];
      if (facing > -1e-9) continue;
      const u = ((t[i + 4] - a.x) * t[i + 13] + (t[i + 5] - a.y) * t[i + 14] + (t[i + 6] - a.z) * t[i + 15]) / facing;
      if (u < 0 || u > l) continue;
      const x = a.x + d.x * u, y = a.y + d.y * u, z = a.z + d.z * u;
      if ((x - t[i]) ** 2 + (y - t[i + 1]) ** 2 + (z - t[i + 2]) ** 2 > t[i + 3] ** 2) continue;
      if (nearestOnTriangle(t, i, x, y, z) < 1e-8) return true;
    }
    return false;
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
    this.hitOffset = null; // which of a sweep's spheres touched something last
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

  /** What a sphere at point (or one of its offsets) is in, deeper than `depth`, into out. */
  around(point, radius, depth, offsets = ONE_SPHERE, out = []) {
    let wide = 0;
    for (const o of offsets) wide = Math.max(wide, o.length());
    let n = 0;
    const list = this.gather(point, point, radius + wide, out);
    for (const c of list) {
      if (c.enabled && offsets.some((o) => c.penetration(_low.copy(point).add(o), radius, _n) > depth)) list[n++] = c;
    }
    list.length = n;
    return list;
  }

  /** First of `list` (moving into it) overlapped by a sphere at point (or one of its offsets), or null. */
  _overlap(list, point, radius, dir, outNormal, offsets) {
    let best = null, bestDepth = 0;
    for (const offset of offsets) {
      _low.copy(point).add(offset);
      for (const c of list) {
        const depth = c.penetration(_low, radius, _n);
        if (depth > bestDepth && _n.dot(dir) < 0) {
          best = c; bestDepth = depth; outNormal.copy(_n); this.hitOffset = offset;
        }
      }
    }
    return best;
  }

  /**
   * Sweep a sphere. Returns {distance, normal, collider, offset} for the first thing it runs into
   * within maxDistance, or null. Surfaces the sphere is moving away from are ignored, so a
   * hand resting on the floor can always be lifted off it.
   * `offsets` sweeps several together, that far from the origin: a whole body, the head of a hammer.
   * `through` lists hitboxes that don't stop it.
   */
  sphereCast(origin, radius, dir, maxDistance, forHands = false, offsets = ONE_SPHERE, through = null) {
    // One ball round all of them, to see what's near.
    _low.copy(offsets[0]).add(offsets[offsets.length - 1]).multiplyScalar(0.5);
    let wide = 0;
    for (const o of offsets) wide = Math.max(wide, o.distanceTo(_low));
    _low.add(origin);
    const list = this.gather(_low, _p.copy(dir).multiplyScalar(maxDistance).add(_low), radius + wide, this._near);
    let n = 0;
    for (const c of list) if (c.enabled && (forHands ? c.blocksHands : c.blocksBody) && !through?.includes(c)) list[n++] = c;
    list.length = n;
    if (!n) return null;

    const normal = new THREE.Vector3();
    const start = this._overlap(list, origin, radius, dir, normal, offsets);
    if (start) return { distance: 0, normal, collider: start, offset: this.hitOffset };

    const step = Math.max(0.005, Math.min(radius * 0.5, 0.03));
    let prev = 0;
    for (let t = Math.min(step, maxDistance); ; t = Math.min(t + step, maxDistance)) {
      _p.copy(dir).multiplyScalar(t).add(origin);
      const hit = this._overlap(list, _p, radius, dir, normal, offsets);
      if (hit) {
        // Narrow down the moment of contact.
        let lo = prev, hi = t;
        for (let i = 0; i < 8; i++) {
          const mid = (lo + hi) / 2;
          _p.copy(dir).multiplyScalar(mid).add(origin);
          if (this._overlap(list, _p, radius, dir, normal, offsets)) hi = mid; else lo = mid;
        }
        _p.copy(dir).multiplyScalar(hi).add(origin);
        const c = this._overlap(list, _p, radius, dir, normal, offsets) || hit;
        return { distance: lo, normal: normal.clone(), collider: c, offset: this.hitOffset };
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
