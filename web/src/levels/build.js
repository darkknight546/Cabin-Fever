// Helpers for building detailed static scenery cheaply.
//
// A level is made of hundreds of small parts (logs, boards, stones, jars...). Drawing each one
// separately would cost hundreds of draw calls, which the Quest browser can't afford (it draws
// everything twice, once per eye). So parts are collected into a Batch and merged into ONE mesh
// per material: the whole cabin is a dozen or so draw calls, however detailed it gets.
//
// Textures tile in world metres: every helper sets UVs so one texture repeat covers `tile`
// metres, whatever the part's size. That way one material (one texture, repeat 1) can be shared
// by a 6 m log and a 20 cm block without stretching.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _c = new THREE.Color();

/** Matrix from position [x,y,z], rotation [x,y,z] (radians, order YXZ: yaw, then pitch, then roll) and scale. */
export function xform(pos = [0, 0, 0], rot = [0, 0, 0], scale = 1) {
  _q.setFromEuler(_e.set(rot[0] || 0, rot[1] || 0, rot[2] || 0, 'YXZ'));
  if (typeof scale === 'number') _s.set(scale, scale, scale); else _s.set(...scale);
  return new THREE.Matrix4().compose(_p.set(...pos), _q, _s);
}

/** Matrix that turns +Y into the direction from a to b, centred between them (for sticks, pipes, legs). */
export function between(a, b) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const dir = B.clone().sub(A);
  const len = dir.length();
  _q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.divideScalar(len || 1));
  return { matrix: new THREE.Matrix4().compose(A.add(B).multiplyScalar(0.5), _q, _s.set(1, 1, 1)), length: len };
}

// ---------- geometry with world-scaled UVs ----------

/** Box, w x h x d metres, UVs in metres / tile on every face. */
export function box(w, h, d, tile = 1, maxSeg = 1.0) {
  const sx = Math.max(1, Math.ceil(w / maxSeg)), sy = Math.max(1, Math.ceil(h / maxSeg)), sz = Math.max(1, Math.ceil(d / maxSeg));
  const g = new THREE.BoxGeometry(w, h, d, sx, sy, sz);
  const uv = g.attributes.uv, n = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    const [fu, fv] = ax > 0.5 ? [d, h] : ay > 0.5 ? [w, d] : [w, h];
    uv.setXY(i, uv.getX(i) * fu / tile, uv.getY(i) * fv / tile);
  }
  return g;
}

/** Flat rectangle lying in XZ (facing up), UVs in metres / tile. */
export function slab(w, d, tile = 1, maxSeg = 1.0) {
  const g = new THREE.PlaneGeometry(w, d, Math.max(1, Math.ceil(w / maxSeg)), Math.max(1, Math.ceil(d / maxSeg))).rotateX(-Math.PI / 2);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / tile, uv.getY(i) * d / tile);
  return g;
}

/**
 * Round log or pole along +Y, radius r, length len. Bark/side UVs: u around (metres / tile),
 * v along the length. Returns {side, caps}: caps use the whole texture once (for end grain).
 * rTop lets it taper; radial is the number of sides.
 */
export function log(r, len, { tile = 1, radial = 8, rTop = r, caps = true, lenSeg = 1 } = {}) {
  const side = new THREE.CylinderGeometry(rTop, r, len, radial, lenSeg, true);
  const uv = side.attributes.uv;
  const circ = Math.PI * 2 * (r + rTop) / 2;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * circ / tile, uv.getY(i) * len / tile);
  let capGeo = null;
  if (caps) {
    const top = new THREE.CircleGeometry(rTop, radial).rotateX(-Math.PI / 2).translate(0, len / 2, 0);
    const bot = new THREE.CircleGeometry(r, radial).rotateX(Math.PI / 2).translate(0, -len / 2, 0);
    capGeo = mergeGeometries([top, bot]);
  }
  return { side, caps: capGeo };
}

/**
 * Triplanar ("box") UVs from positions: each triangle takes the two axes its normal is least
 * aligned with. Good for rocks, stone stacks and odd shapes. Works in the geometry's own space,
 * so call it AFTER placing the geometry if the texture should line up across parts.
 */
export function projectUV(geo, tile = 1) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.computeVertexNormals();
  const pos = g.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    n.subVectors(c, b).cross(_p.subVectors(a, b)).normalize();
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    for (let k = 0; k < 3; k++) {
      const v = [a, b, c][k];
      const [u, w] = ay >= ax && ay >= az ? [v.x, v.z] : ax >= az ? [v.z, v.y] : [v.x, v.y];
      uv[(i + k) * 2] = u / tile; uv[(i + k) * 2 + 1] = w / tile;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** A lumpy rock: an icosahedron with its corners pushed in and out (seeded, so it's the same every time). */
export function rock(radius, { detail = 1, rough = 0.25, seed = 1, squash = 0.7 } = {}) {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const pos = g.attributes.position;
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  // Same corner, same push (the icosahedron repeats corners per face).
  const pushes = new Map();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    if (!pushes.has(key)) pushes.set(key, 1 + (rnd() - 0.5) * 2 * rough);
    v.multiplyScalar(pushes.get(key));
    v.y *= squash;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  // Sit it on y = 0.
  g.computeBoundingBox();
  g.translate(0, -g.boundingBox.min.y - radius * 0.12, 0);
  return g;
}

/**
 * Soft brightness/colour blotches baked into vertex colours (in world space), so a big tiled
 * surface like the ground doesn't show its repeat. Pass tint: null to Batch.add to keep them.
 */
export function noiseColors(geo, { scale = 0.15, amount = 0.25, base = [1, 1, 1], hue = 0.06, seed = 3 } = {}) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const r = seeded(seed), ph = Array.from({ length: 6 }, () => r() * 6.28), fr = Array.from({ length: 6 }, () => 0.6 + r() * 1.2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) * scale, z = pos.getZ(i) * scale;
    let n = 0;
    for (let k = 0; k < 3; k++) n += Math.sin(x * fr[k] * (k + 1) + ph[k]) * Math.cos(z * fr[k + 3] * (k + 1) + ph[k + 3]) / (k + 1);
    const v = 1 + n * amount * 0.6;
    const h = Math.sin(x * 0.7 + z * 1.1 + ph[2]) * hue;
    col[i * 3] = base[0] * v * (1 + h); col[i * 3 + 1] = base[1] * v; col[i * 3 + 2] = base[2] * v * (1 - h);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// ---------- the batch ----------

export class Batch {
  constructor() {
    this.parts = new Map(); // material key -> geometries (non-indexed, placed, coloured)
  }

  /**
   * Add a part. geo is used as given (cloned); matrix places it; tint (hex or THREE.Color or
   * number 0..1 for grey) multiplies the texture, so parts sharing a material can still differ.
   */
  add(key, geo, matrix = null, tint = 0xffffff) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (matrix) g.applyMatrix4(matrix);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    const keepColor = tint === null && g.attributes.color;
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', ...(keepColor ? ['color'] : [])].includes(name)) g.deleteAttribute(name);
    if (!keepColor) {
      if (tint === null) tint = 0xffffff;
      // A small number is a brightness (1.3 = a third brighter); anything else is a colour (0xd8cca8).
      if (typeof tint === 'number' && tint < 8) _c.setRGB(tint, tint, tint); else _c.set(tint);
      const col = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < col.length; i += 3) { col[i] = _c.r; col[i + 1] = _c.g; col[i + 2] = _c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    g.clearGroups();
    if (!this.parts.has(key)) this.parts.set(key, []);
    this.parts.get(key).push(g);
    return this;
  }

  /** A log from log(): side goes to sideKey, end caps to capKey. */
  addLog(sideKey, capKey, parts, matrix, tint = 0xffffff, capTint = tint) {
    this.add(sideKey, parts.side, matrix, tint);
    if (parts.caps && capKey) this.add(capKey, parts.caps, matrix, capTint);
    return this;
  }

  /** Merge everything into one mesh per material and add them to parent. Returns {key: mesh}. */
  build(parent, materials) {
    const out = {};
    for (const [key, list] of this.parts) {
      const mat = materials[key];
      if (!mat) { console.warn('Batch: no material for', key); continue; }
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = `batch:${key}`;
      mesh.matrixAutoUpdate = false;
      parent.add(mesh);
      out[key] = mesh;
    }
    this.parts.clear();
    return out;
  }
}

/** A seeded random generator: same seed, same scene. */
export function seeded(seed = 1) {
  let s = Math.floor(seed * 2654435761) % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/**
 * Draws parts into a batch and makes them solid in one go, so what you touch is what you see.
 * at: a matrix that places everything made with it (a chair, a table).
 * solidAt: where that ends up in the world, when the batch is a moving thing's own.
 * Parts are small enough to be seen past unless they say {thin: false}.
 */
export function solids(b, level, at = null, solidAt = at) {
  const put = (m, by) => (by ? new THREE.Matrix4().multiplyMatrices(by, m) : m);
  return {
    /** Where something drawn among these goes that isn't solid itself (a stain, a page). */
    at: (pos, rot) => put(xform(pos, rot), at),
    /** A box [w, h, d]. */
    box(key, size, m, shade, tile = 0.6, o = {}) {
      b.add(key, box(...size, tile), put(m, at), shade);
      level.solidBox(size, put(m, solidAt), { thin: true, ...o });
    },
    /** A round thing along Y: r at the foot, rTop at the top. */
    round(key, r, rTop, h, m, shade, sides = 8, o = {}) {
      b.add(key, new THREE.CylinderGeometry(rTop, r, h, sides), put(m, at), shade);
      level.solidPost([0, -h / 2, 0], [0, h / 2, 0], r, rTop, { thin: true, ...o, matrix: put(m, solidAt) });
    },
    /** A piece of firewood along Y. */
    log(r, h, m, shade, capShade, o) {
      b.addLog('firewood', 'logEnd', log(r, h, o), put(m, at), shade, capShade);
      level.solidPost([0, -h / 2, 0], [0, h / 2, 0], r, r, { thin: true, matrix: put(m, solidAt) });
    },
  };
}
