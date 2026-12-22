// Your own arms, cut out of the cloak.
//
// The camera is inside your hood, so all you see of yourself is your sleeves and the hands in them. A
// sleeve runs into the rest of the cloak without a seam: cut out by whole triangles, it ends in long torn
// points that you look straight through whenever you see the top of your arm. So the cloak is sliced
// straight across, just off the shoulder, and the sleeve is closed with a rounded end about the joint. It
// also gets slimmer toward the shoulder, because an arm held up to a window would hide half of it.
import * as THREE from 'three';

const ARM = /^(Shoulder|UpperArm|LowerArm|Hand|Thumb|Index|Middle|Ring|Pinky)/;
const SLICE = 0.18;   // where a sleeve is cut, as a share of the way from the shoulder to the elbow
const ROUND = 1.15;   // cloth further out from the arm than this (x the sleeve's own radius) hangs from the body
const SLIM = 0.62;    // how thick the sleeve is at the shoulder, against the cloak's own: it's right by your eyes

const _p = new THREE.Vector3();

/** Grows a new geometry out of the vertices of an old one: copies, points between two, or moved copies. */
class Cutting {
  constructor(from) {
    this.from = Object.entries(from.attributes);
    this.data = this.from.map(() => []);
    this.index = [];
    this.copies = new Map();
    this.count = 0;
  }

  /** The new vertex for the old vertex i. */
  copy(i) {
    if (!this.copies.has(i)) this.copies.set(i, this.between(i, i, 0));
    return this.copies.get(i);
  }

  /** A new vertex part of the way (f) from the old vertex i to the old vertex j. */
  between(i, j, f) {
    this.from.forEach(([, a], n) => {
      for (let k = 0; k < a.itemSize; k++) this.data[n].push(a.getComponent(i, k) * (1 - f) + a.getComponent(j, k) * f);
    });
    return this.count++;
  }

  /** Another new vertex like the new vertex v. */
  again(v) {
    this.from.forEach(([, a], n) => { for (let k = 0; k < a.itemSize; k++) this.data[n].push(this.data[n][v * a.itemSize + k]); });
    return this.count++;
  }

  set(name, v, ...values) {
    const n = this.from.findIndex(([key]) => key === name);
    if (n >= 0) values.forEach((x, k) => { this.data[n][v * values.length + k] = x; });
  }

  position(v, out) { return out.fromArray(this.data[this.from.findIndex(([key]) => key === 'position')], v * 3); }

  geometry() {
    const geo = new THREE.BufferGeometry();
    this.from.forEach(([name, a], n) => {
      const Type = name === 'skinIndex' ? THREE.Uint16BufferAttribute : THREE.Float32BufferAttribute;
      geo.setAttribute(name, new Type(this.data[n], a.itemSize));
    });
    geo.setIndex(this.index);
    return geo;
  }
}

/** A skinned mesh's geometry (as it was bound) with only its two arms left, or null if it has none. */
export function sleeves({ geometry, skeleton }) {
  const { position, skinIndex, skinWeight } = geometry.attributes;
  if (!skeleton || !skinIndex || !skinWeight) return null;
  const names = skeleton.bones.map((b) => b.userData.name || b.name);
  const isArm = names.map((n) => ARM.test(n));
  const share = new Float32Array(position.count); // how much of each vertex moves with an arm
  for (let i = 0; i < position.count; i++) {
    for (let k = 0; k < 4; k++) if (isArm[skinIndex.getComponent(i, k)]) share[i] += skinWeight.getComponent(i, k);
  }
  const index = geometry.index ? geometry.index.array : Array.from({ length: position.count }, (_, i) => i);
  const cut = new Cutting(geometry);
  for (const s of ['L', 'R']) {
    const upper = names.findIndex((n) => n === `UpperArm.${s}` || n === `UpperArm${s}`);
    const lower = names.findIndex((n) => n === `LowerArm.${s}` || n === `LowerArm${s}`);
    if (upper < 0 || lower < 0) return null;
    const joint = (b) => new THREE.Vector3().setFromMatrixPosition(skeleton.boneInverses[b].clone().invert());
    sleeve(cut, { position, index, share, upper, from: joint(upper), to: joint(lower) });
  }
  return cut.index.length ? cut.geometry() : null;
}

/** One arm: everything past the slice that's on the arm, and the rounded end. */
function sleeve(cut, { position, index, share, upper, from, to }) {
  const axis = to.clone().sub(from), length = axis.length();
  axis.divideScalar(length);
  const along = (p) => _p.copy(p).sub(from).dot(axis);
  const out = (p, a, to = new THREE.Vector3()) => to.copy(p).sub(from).addScaledVector(axis, -a); // straight out from the arm's middle
  const v = new THREE.Vector3(), r = new THREE.Vector3();

  const T = new Float32Array(position.count); // how far along the arm each vertex is
  let radius = 0;
  for (let i = 0; i < position.count; i++) {
    T[i] = along(v.fromBufferAttribute(position, i));
    if (share[i] > 0.99 && T[i] > 0 && T[i] < length / 2) radius = Math.max(radius, out(v, T[i], r).length());
  }

  const at = SLICE * length, onArm = (t) => t < length * 0.9;
  const faces = [];
  // Cloth that's sewn to the body moves with the upper arm alone here.
  const loose = (n) => { cut.set('skinIndex', n, upper, 0, 0, 0); cut.set('skinWeight', n, 1, 0, 0, 0); return n; };
  const kept = (i) => (share[i] > 0.99 ? cut.copy(i) : loose(cut.copy(i)));
  for (let f = 0; f < index.length; f += 3) {
    const tri = [index[f], index[f + 1], index[f + 2]];
    if (tri.every((i) => T[i] <= at) || !tri.some((i) => share[i] > 0.2)) continue;
    if (tri.every((i) => share[i] > 0.99 && T[i] >= at)) { faces.push(tri.map((i) => cut.copy(i))); continue; }
    if (!tri.every((i) => onArm(T[i]))) continue;
    // Near the shoulder: slice it, and leave out what hangs from the body (the cape over the sleeve).
    const part = [];
    tri.forEach((i, k) => {
      const j = tri[(k + 1) % 3];
      if (T[i] >= at) part.push(kept(i));
      if ((T[i] >= at) !== (T[j] >= at)) part.push(loose(cut.between(i, j, (at - T[i]) / (T[j] - T[i]))));
    });
    if (part.some((n) => out(cut.position(n, v), along(v), r).length() > radius * ROUND)) continue;
    faces.push(part);
  }
  for (const face of faces) for (let k = 2; k < face.length; k++) cut.index.push(face[0], face[k - 1], face[k]);

  // The open edge: sides with a face on one side only. (The cuff has one too, at the other end.)
  const place = (n) => cut.position(n, v).toArray().map((x) => Math.round(x * 1e4)).join();
  const sides = new Map();
  for (const face of faces) face.forEach((a, k) => { const b = face[(k + 1) % face.length]; sides.set(`${place(a)}|${place(b)}`, [a, b]); });
  const edge = [...sides].filter(([key, [a]]) => {
    const [p, q] = key.split('|');
    return p !== q && !sides.has(`${q}|${p}`) && along(cut.position(a, v)) < length / 2;
  }).map(([, side]) => side);

  // From there round the joint to a point behind it.
  const rings = new Map();
  let mean = 0;
  for (const [a] of edge) mean += out(cut.position(a, v), along(v), r).length() / edge.length;
  const PROFILE = [[0, 1], [-0.55, 0.8], [-0.88, 0.42], [-1, 0]]; // along the arm and out from it, in radii
  const ring = (n) => {
    const key = place(n);
    if (!rings.has(key)) {
      const dir = out(cut.position(n, v), along(v)).normalize();
      rings.set(key, PROFILE.map(([a, o]) => {
        const m = cut.again(n);
        cut.set('position', m, ...v.copy(from).addScaledVector(axis, a * mean).addScaledVector(dir, o * mean).toArray());
        cut.set('normal', m, ...v.copy(axis).multiplyScalar(a).addScaledVector(dir, o).normalize().toArray());
        return m;
      }));
    }
    return rings.get(key);
  };
  const mine = new Set(faces.flat());
  for (const [a, b] of edge) {
    const A = [a, ...ring(a)], B = [b, ...ring(b)];
    for (const n of [...A, ...B]) mine.add(n);
    for (let k = 1; k < A.length; k++) {
      cut.index.push(B[k - 1], A[k - 1], A[k]);
      if (k < A.length - 1) cut.index.push(B[k - 1], A[k], B[k]);
    }
  }

  // Slimmer toward the shoulder, from halfway down the forearm.
  for (const n of mine) {
    const a = along(cut.position(n, v)), k = SLIM + (1 - SLIM) * THREE.MathUtils.smoothstep(a, 0, length * 1.5);
    out(v, a, r);
    cut.set('position', n, ...v.addScaledVector(r, k - 1).toArray());
  }
}
