// A tiny collision world made of boxes (optionally rotated), plus a sphere sweep.
// It answers the one question the arm locomotion asks: "if I sweep a sphere from here,
// what do I hit first?"
import * as THREE from 'three';

const _local = new THREE.Vector3();
const _closest = new THREE.Vector3();
const _inv = new THREE.Quaternion();
const _p = new THREE.Vector3();

export class BoxCollider {
  /**
   * @param {THREE.Vector3} center  world centre
   * @param {THREE.Vector3} half    half extents
   * @param {THREE.Quaternion} [quat] rotation (identity if omitted)
   * @param {object} [owner]  game object this belongs to (a door, a board...)
   */
  constructor(center, half, quat, owner = null) {
    this.center = center.clone();
    this.half = half.clone();
    this.quat = quat ? quat.clone() : new THREE.Quaternion();
    this.owner = owner;
    this.enabled = true;
    this.blocksHands = true;
  }

  get boundRadius() { return this.half.length(); }

  /** Set position/rotation/size from a mesh with a unit BoxGeometry scaled to size. */
  syncFromMesh(mesh) {
    mesh.updateWorldMatrix(true, false);
    mesh.matrixWorld.decompose(this.center, this.quat, _p);
    this.half.copy(_p).multiplyScalar(0.5);
    return this;
  }

  /**
   * Penetration of a sphere into this box. Returns depth (>0 means overlapping) and writes
   * the push-out normal into outNormal.
   */
  penetration(point, radius, outNormal) {
    const reach = radius + this.boundRadius;
    if (point.distanceToSquared(this.center) > reach * reach) return -1; // quick reject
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
}

export class CollisionWorld {
  constructor() {
    this.colliders = [];
  }

  add(collider) { this.colliders.push(collider); return collider; }
  remove(collider) {
    const i = this.colliders.indexOf(collider);
    if (i >= 0) this.colliders.splice(i, 1);
  }
  clear() { this.colliders.length = 0; }

  /** First collider (moving into it) overlapped by a sphere at point, or null. */
  _overlap(point, radius, dir, forHands, outNormal) {
    let best = null, bestDepth = 0;
    const n = new THREE.Vector3();
    for (const c of this.colliders) {
      if (!c.enabled || (forHands && !c.blocksHands)) continue;
      const depth = c.penetration(point, radius, n);
      if (depth > 0 && n.dot(dir) < 0 && depth > bestDepth) {
        best = c; bestDepth = depth; outNormal.copy(n);
      }
    }
    return best;
  }

  /**
   * Sweep a sphere. Returns {distance, normal, collider} for the first thing it runs into
   * within maxDistance, or null. Surfaces the sphere is moving away from are ignored, so a
   * hand resting on the floor can always be lifted off it.
   */
  sphereCast(origin, radius, dir, maxDistance, forHands = false) {
    const normal = new THREE.Vector3();
    const start = this._overlap(origin, radius, dir, forHands, normal);
    if (start) return { distance: 0, normal, collider: start };

    const step = Math.max(0.005, Math.min(radius * 0.5, 0.03));
    let prev = 0;
    for (let t = Math.min(step, maxDistance); ; t = Math.min(t + step, maxDistance)) {
      _p.copy(dir).multiplyScalar(t).add(origin);
      const hit = this._overlap(_p, radius, dir, forHands, normal);
      if (hit) {
        // Narrow down the moment of contact.
        let lo = prev, hi = t;
        for (let i = 0; i < 8; i++) {
          const mid = (lo + hi) / 2;
          _p.copy(dir).multiplyScalar(mid).add(origin);
          if (this._overlap(_p, radius, dir, forHands, normal)) hi = mid; else lo = mid;
        }
        _p.copy(dir).multiplyScalar(hi).add(origin);
        const c = this._overlap(_p, radius, dir, forHands, normal) || hit;
        return { distance: lo, normal: normal.clone(), collider: c };
      }
      if (t >= maxDistance) return null;
      prev = t;
    }
  }
}

const _o = new THREE.Vector3();
const _d = new THREE.Vector3();
const _c = new THREE.Vector3();
const _iq = new THREE.Quaternion();

/**
 * Does the straight line from `from` to `to` pass through a box? A quick test with no
 * stepping, for lines of sight and muffling sound through walls. Boxes the line starts inside
 * are ignored. `filter(collider)` can leave boxes out.
 */
export function segmentBlocked(world, from, to, filter = null) {
  if (!world?.colliders) return false;
  _d.copy(to).sub(from);
  const len = _d.length();
  if (len < 1e-4) return false;
  _d.divideScalar(len);
  for (const c of world.colliders) {
    if (!c.enabled || (filter && !filter(c))) continue;
    // Quick reject: the box's bounding sphere misses the segment.
    const t = Math.max(0, Math.min(len, _c.copy(c.center).sub(from).dot(_d)));
    const r = c.boundRadius;
    if (_c.copy(from).addScaledVector(_d, t).distanceToSquared(c.center) > r * r) continue;
    // Slab test in the box's own frame.
    _iq.copy(c.quat).invert();
    _o.copy(from).sub(c.center).applyQuaternion(_iq);
    const h = c.half;
    if (Math.abs(_o.x) <= h.x && Math.abs(_o.y) <= h.y && Math.abs(_o.z) <= h.z) continue; // starts inside
    const dir = _c.copy(_d).applyQuaternion(_iq);
    let t0 = 0, t1 = len, hit = true;
    for (const ax of ['x', 'y', 'z']) {
      const o = _o[ax], dv = dir[ax], hh = h[ax];
      if (Math.abs(dv) < 1e-9) { if (o < -hh || o > hh) { hit = false; break; } continue; }
      let a = (-hh - o) / dv, b = (hh - o) / dv;
      if (a > b) { const tmp = a; a = b; b = tmp; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) { hit = false; break; }
    }
    if (hit) return true;
  }
  return false;
}
