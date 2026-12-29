// The woods around a level: what forest-layout.js decided, made visible and solid.
//
// The shapes are the art thread's PS1 forest props (one shared photo atlas). There are far more of
// them than a headset could draw, so each kind is one InstancedMesh that's refilled, as you move
// and look around, with only the ones you could see: near enough to show through the fog and
// roughly in front of you. Until a prop has loaded (or if it can't), a simple stand-in of about the
// same size is drawn in its place.
//
// Everything hard is solid in exactly the shape you see: trunks with their roots and bare limbs,
// stumps, logs and rocks use the props' own triangles, and the cliffs are solid facet by facet.
// Needles, bushes, ferns and grass are soft: you brush through them.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as PS1 from '../ps1.js';
import { tex } from './common.js';
import { projectUV, noiseColors } from './build.js';
import { BoxCollider, FacetCollider, Skin, SkinCollider } from '../collision.js';
import { layoutForest, walkingRound, cutOut } from './forest-layout.js';

// ---------- the shape of each prop ----------

// Up the middle of each trunk, measured from the props: [x, height, z, radius]. It's what you can
// hide behind, and what you bump into until the prop itself has loaded.
export const TRUNKS = {
  pine_tall: [[0, -0.2, 0, 0.33], [-0.08, 3, -0.07, 0.29], [-0.29, 10, -0.21, 0.17]],
  pine_medium: [[0, -0.2, 0, 0.32], [0.09, 2.3, -0.09, 0.27], [0.08, 6.5, -0.1, 0.17]],
  pine_scraggly: [[0, -0.2, 0, 0.32], [-0.06, 3, -0.01, 0.29], [-0.28, 9, -0.21, 0.18]],
  dead_tree_a: [[0, -0.2, 0, 0.3], [-0.05, 3, -0.03, 0.235], [-0.3, 8, 0.05, 0.12]],
  dead_tree_b: [[0, -0.2, 0, 0.3], [-0.16, 2.9, 0.05, 0.215], [-0.55, 6.3, 0.06, 0.115]],
  dead_birch: [[-0.03, -0.2, 0, 0.315], [-0.06, 2.6, -0.02, 0.24], [-0.4, 7, 0.28, 0.14]],
  stump: [[0.01, -0.2, 0.01, 0.47], [0, 0.74, -0.02, 0.4]],
  log_fallen: [[-2.45, 0.3, 0.02, 0.29], [0.4, 0.33, 0, 0.315], [2.48, 0.37, 0.05, 0.3]],
};
const ROCKS = ['rock_small', 'rock_medium', 'boulder'];
/** Which pieces of a prop are hard. The boughs, and the moss on the logs, are little loose sheets. */
export const isHard = (name) => (piece) => ROCKS.includes(name) || (name in TRUNKS && piece.triangles >= 6);

// How far away each kind is still drawn, in metres (trees and big things: as far as the fog lets you
// see). Small things shrink away over the last few metres instead of popping.
const DRAWN_TO = { rock_small: 34, bush_a: 46, bush_b: 46, fern_a: 28, fern_b: 28, grass_tuft: 26, mushrooms: 15, litter: 36, skull_deer: 42, skull_wolf: 38, skull_bear: 42, skull_rabbit: 20 };
const SHRINK_OVER = 4;

// What counts as "in front of you": this far round from straight ahead covers a headset's view
// into the corners, plus how far you can turn before it's worked out again.
const WIDE = THREE.MathUtils.degToRad(68), COS_WIDE = Math.cos(WIDE), SIN_WIDE = Math.sin(WIDE);
const TURNED = Math.cos(THREE.MathUtils.degToRad(4.5)), MOVED = 0.4;

// ---------- stand-ins, the same size and orientation as the props ----------

function tint(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(hex), col = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < col.length; i += 3) c.toArray(col, i);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
function pine(tiers, height) {
  const parts = [tint(new THREE.CylinderGeometry(0.11, 0.3, height, 6, 2).translate(0, height / 2, 0), 0x4a3a2c)];
  for (let i = 0; i < tiers; i++) {
    const t = i / tiers;
    parts.push(tint(new THREE.ConeGeometry(2.2 * (1 - t * 0.8), 2.1 - t * 0.6, 7).translate(0, height * 0.32 + i * (height * 0.62 / tiers), 0), 0x2a4430));
  }
  return mergeGeometries(parts);
}
const STANDINS = {
  pine_tall: () => pine(6, 15), pine_medium: () => pine(5, 10), pine_scraggly: () => pine(4, 11.5),
  dead_tree_a: () => new THREE.CylinderGeometry(0.08, 0.28, 10.5, 5).translate(0, 5.25, 0),
  dead_tree_b: () => new THREE.CylinderGeometry(0.08, 0.28, 7.6, 5).translate(0, 3.8, 0),
  dead_birch: () => new THREE.CylinderGeometry(0.07, 0.3, 9.5, 6).translate(0, 4.75, 0),
  bush_a: () => new THREE.IcosahedronGeometry(0.7, 0).translate(0, 0.4, 0),
  bush_b: () => new THREE.IcosahedronGeometry(1.1, 0).translate(0, 0.5, 0),
  fern_a: () => new THREE.ConeGeometry(0.6, 0.6, 5).translate(0, 0.3, 0),
  fern_b: () => new THREE.ConeGeometry(0.7, 0.6, 5).translate(0, 0.3, 0),
  grass_tuft: () => new THREE.ConeGeometry(0.2, 0.55, 3).translate(0, 0.27, 0),
  rock_small: () => new THREE.DodecahedronGeometry(0.35, 0).scale(1, 0.6, 1),
  rock_medium: () => new THREE.DodecahedronGeometry(0.9, 0).scale(1, 0.6, 1),
  boulder: () => new THREE.DodecahedronGeometry(1.6, 0).scale(1, 0.7, 1),
  log_fallen: () => new THREE.CylinderGeometry(0.32, 0.32, 5.2, 7).rotateZ(Math.PI / 2).translate(0, 0.32, 0),
  stump: () => new THREE.CylinderGeometry(0.4, 0.47, 0.9, 7).translate(0, 0.32, 0),
  mushrooms: () => new THREE.ConeGeometry(0.12, 0.2, 6).translate(0, 0.1, 0),
  litter: () => new THREE.CircleGeometry(1, 7).rotateX(-Math.PI / 2),
};
const STANDIN_COLOR = {
  pine_tall: 0xffffff, pine_medium: 0xffffff, pine_scraggly: 0xffffff, dead_tree_a: 0x4a4038, dead_tree_b: 0x4a4038,
  dead_birch: 0xcfcbbf, bush_a: 0x2b3d24, bush_b: 0x2b3d24, fern_a: 0x2f4a26, fern_b: 0x2f4a26, grass_tuft: 0x4a5a2a,
  rock_small: 0x6c6a66, rock_medium: 0x6c6a66, boulder: 0x5a6650, log_fallen: 0x4a4038, stump: 0x4a4038, mushrooms: 0xd9cfb8,
};

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

/** The matrix that stands one thing from the layout in its place. */
export function placeMatrix(it, out = new THREE.Matrix4()) {
  _q.setFromEuler(_e.set(it.tiltX, it.yaw, it.tiltZ, 'YXZ'));
  return out.compose(_p.set(it.x, it.y, it.z), _q, _s.set(it.sx, it.sy, it.sz ?? it.sx));
}

/** Every copy of one prop, and the one draw call that shows the ones you could see. */
class Crop {
  constructor(name, list, parent) {
    const n = this.n = list.length;
    this.drawnTo = DRAWN_TO[name] ?? Infinity;
    this.x = new Float32Array(n); this.y = new Float32Array(n); this.z = new Float32Array(n);
    this.mats = new Float32Array(n * 16);
    this.cols = new Float32Array(n * 3);
    this.scale = 0;
    list.forEach((it, i) => {
      placeMatrix(it, _m).toArray(this.mats, i * 16);
      this.x[i] = it.x; this.y[i] = it.y; this.z[i] = it.z;
      this.cols.set(it.shade, i * 3);
      this.scale = Math.max(this.scale, it.sx, it.sy);
    });
    const mesh = this.mesh = new THREE.InstancedMesh(new THREE.BufferGeometry(), null, n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false; // it's already only what's in view
    mesh.count = 0;
    mesh.name = `forest:${name}`;
    parent.add(mesh);
  }

  setShape(geo, material) {
    this.mesh.geometry = geo;
    this.mesh.material = material;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const s = geo.boundingSphere;
    this.middle = s.center.y * this.scale;
    this.reach = (s.radius + Math.hypot(s.center.x, s.center.z)) * this.scale;
  }

  /** Pick out the ones within `far` metres of the eye, and (dir given) roughly in front of it. */
  refill(eye, dir, far) {
    const { x, y, z, mats, cols, reach, middle } = this;
    const to = this.mesh.instanceMatrix.array, toCol = this.mesh.instanceColor.array;
    const lim = Math.min(far + reach, this.drawnTo), lim2 = lim * lim, near2 = (reach + 2) ** 2;
    const shrinkFrom = this.drawnTo - SHRINK_OVER;
    let n = 0;
    for (let i = 0; i < this.n; i++) {
      const dx = x[i] - eye.x, dz = z[i] - eye.z, d2 = dx * dx + dz * dz;
      if (d2 > lim2) continue;
      if (dir) {
        const dy = y[i] + middle - eye.y, D2 = d2 + dy * dy;
        if (D2 > near2 && dx * dir.x + dy * dir.y + dz * dir.z < Math.sqrt(D2) * COS_WIDE - reach * 1.15 * SIN_WIDE) continue;
      }
      const a = i * 16, b = n * 16;
      for (let k = 0; k < 16; k++) to[b + k] = mats[a + k];
      if (d2 > shrinkFrom * shrinkFrom) { // on its way out of sight
        const s = Math.max(0.02, (this.drawnTo - Math.sqrt(d2)) / SHRINK_OVER);
        for (let k = 0; k < 11; k++) to[b + k] *= s;
      }
      toCol[n * 3] = cols[i * 3]; toCol[n * 3 + 1] = cols[i * 3 + 1]; toCol[n * 3 + 2] = cols[i * 3 + 2];
      n++;
    }
    const mesh = this.mesh;
    mesh.count = n;
    mesh.visible = n > 0;
    if (!n) return;
    for (const [attr, size] of [[mesh.instanceMatrix, 16], [mesh.instanceColor, 3]]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, n * size);
      attr.needsUpdate = true;
    }
  }
}

// ---------- the forest ----------

/**
 * Grow the woods round a level. opts: what layoutForest takes, plus
 *   allRound  draw what's behind you too (for a level with a mirror in it)
 *   drawTo    draw trees at least this far off, even past the fog (they show against a starry sky)
 *   holes     [[x0, x1, z0, z1, step], ...] left out of the ground, seen and solid: whoever asks for one fills it (a lake, a cellar).
 *             step: how far apart the corners along the edge of what fills it are (leave it out if nothing drawn meets the ground there)
 */
export function buildForest(level, opts = {}) {
  return new Forest(level, opts);
}

export class Forest {
  constructor(level, opts = {}) {
    this.level = level;
    this.allRound = !!opts.allRound;
    this.drawTo = opts.drawTo ?? 0;
    this.layout = layoutForest(opts);
    this.radius = this.layout.radius;
    const { solid, trees } = walkingRound(this.layout);
    this.trees = trees;        // [{x, z, r, bare}] trunks a creature can hide behind (bare: no needles in the way of its face)
    this._solid = new Map();   // squares -> [{x, z, r}] what a creature walks round
    for (const { x, z, r } of solid) this.block(x, z, r);
    this.crops = [];
    this._eye = new THREE.Vector3(Infinity, 0, 0);
    this._dir = new THREE.Vector3();
    this._far = 0;
    this.group = new THREE.Group();
    this.group.name = 'forest';
    level.group.add(this.group);
    level.bounds = this.radius + 12;

    this._ground(opts.holes);
    this._cliffs();
    this._hitboxes();
    this._props();
  }

  // ---------- what you see ----------

  _ground(holes = []) {
    // Fine near the middle, where you look at it closely; coarse further out. And cut along the edges of the holes.
    const R = this.radius + 22, at = [], pos = [], uv = [], idx = [];
    for (let v = -30; v <= 30; v += 2) at.push(v);
    for (let v = 30, step = 3; v < R;) { v = Math.min(R, v + step); step = Math.min(9, step + 1); at.push(v); at.unshift(-v); }
    // The wobble moves every corner for itself. Where only one of two pieces has a corner on the edge between them, it
    // opens a crack you can see the void through: so round a hole the ground has the very corners of what fills it.
    const lines = (k) => {
      const edges = holes.flatMap((h) => [h[k], h[k + 1]]), meets = (v) => holes.find((h) => h[4] && v > h[k] && v < h[k + 1]);
      const on = at.map((v) => { const h = meets(v); return h ? h[k] + Math.round((v - h[k]) / h[4]) * h[4] : v; });
      return [...new Set([...on.filter((v) => Math.abs(v) === R || edges.every((e) => Math.abs(e - v) > 0.4)), ...edges])].sort((a, b) => a - b);
    };
    const xs = lines(0), zs = lines(2), w = xs.length;
    const corner = (x, z) => { pos.push(x, 0, z); uv.push(x / 1.5, -z / 1.5); return pos.length / 3 - 1; };
    const hole = (x, z) => holes.find(([x0, x1, z0, z1]) => x > x0 && x < x1 && z > z0 && z < z1);
    const between = (h, a, b) => { // the corners it has from one corner of the ground to the next
      if (!h?.[4]) return [];
      const k = pos[a * 3] === pos[b * 3] ? 2 : 0, from = pos[a * 3 + k], to = pos[b * 3 + k], n = Math.round(Math.abs(to - from) / h[4]), first = Math.round((from - h[k]) / h[4]);
      return Array.from({ length: n - 1 }, (_, i) => { const v = h[k] + (first + Math.sign(to - from) * (i + 1)) * h[4]; return k ? corner(pos[a * 3], v) : corner(v, pos[a * 3 + 2]); });
    };
    for (const z of zs) for (const x of xs) corner(x, z);
    for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < w - 1; i++) {
      const x = (xs[i] + xs[i + 1]) / 2, z = (zs[j] + zs[j + 1]) / 2;
      if (hole(x, z)) continue;
      const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
      const round = [[a, c, hole(xs[i] - 0.1, z)], [c, d, hole(x, zs[j + 1] + 0.1)], [d, b, hole(xs[i + 1] + 0.1, z)], [b, a, hole(x, zs[j] - 0.1)]].flatMap(([p, q, h]) => [p, ...between(h, p, q)]);
      if (round.length === 4) { idx.push(a, c, b, b, c, d); continue; }
      const mid = corner(x, z);
      round.forEach((p, k) => idx.push(mid, p, round[(k + 1) % round.length]));
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(noiseColors(geo, { scale: 0.18, amount: 0.35, base: [0.95, 0.95, 0.95] }), groundMaterial());
    mesh.name = 'ground';
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    for (const [x0, x1, z0, z1] of cutOut([-R, R, -R, R], holes)) {
      this.level.addCollider(new BoxCollider(new THREE.Vector3((x0 + x1) / 2, -0.5, (z0 + z1) / 2), new THREE.Vector3((x1 - x0) / 2, 0.5, (z1 - z0) / 2)));
    }
  }

  _cliffs() {
    const cols = this.layout.cliffs.columns, n = cols.length;
    const V = (p) => new THREE.Vector3(...p);
    // The rock face: darker at its foot, mossy at its lip, with flat facets that catch the light.
    const face = { pos: [], col: [] }, top = { pos: [], col: [] };
    const shade = (list, row, i) => { const k = 0.62 + 0.4 * ((Math.sin(i * 12.9 + row * 78.2) * 43758.5) % 1); return list.map((c) => c * k); };
    const quad = (out, a, b, c, d, ca, cb, cc, cd) => {
      out.pos.push(...a, ...b, ...c, ...b, ...d, ...c);
      out.col.push(...ca, ...cb, ...cc, ...cb, ...cd, ...cc);
    };
    for (let i = 0; i < n; i++) {
      const A = cols[i], B = cols[(i + 1) % n], j = (i + 1) % n;
      const rows = A.face.length;
      const color = (k, col) => shade(k === 0 ? [0.4, 0.4, 0.42] : k >= rows - 1 ? [0.72, 0.84, 0.6] : [0.95, 0.95, 0.95], k, col);
      for (let k = 0; k < rows - 1; k++) quad(face, A.face[k], B.face[k], A.face[k + 1], B.face[k + 1], color(k, i), color(k, j), color(k + 1, i), color(k + 1, j));
      let pa = A.face[rows - 1], pb = B.face[rows - 1];
      for (let k = 0; k < A.top.length; k++) { quad(top, pa, pb, A.top[k], B.top[k], [0.6, 0.62, 0.55], [0.6, 0.62, 0.55], [0.5, 0.5, 0.48], [0.5, 0.5, 0.48]); pa = A.top[k]; pb = B.top[k]; }

      // Solid, facet by facet.
      const inward = new THREE.Vector3(-Math.cos(A.angle), 0.2, -Math.sin(A.angle));
      for (let k = 0; k < rows - 1; k++) {
        const a = V(A.face[k]), b = V(B.face[k]), c = V(A.face[k + 1]), d = V(B.face[k + 1]);
        for (const t of [[a, b, c], [b, d, c]]) this.level.addCollider(new FacetCollider(...t, inward, 2, 'cliff'));
      }
      // Nobody gets over the top: above the face the way is shut to your head (your hands don't
      // feel it, so there's nothing invisible to climb).
      const mid = V(A.face[4]).add(V(B.face[4])).multiplyScalar(0.5), chord = V(A.face[4]).distanceTo(V(B.face[4]));
      const inner = Math.min(...[A, B].flatMap((c) => c.face.slice(3).map((p) => Math.hypot(p[0], p[2]))));
      const ang = Math.atan2(mid.z, mid.x), out = inner + 2;
      const lid = new BoxCollider(new THREE.Vector3(Math.cos(ang) * out, 42, Math.sin(ang) * out), new THREE.Vector3(2, 38.2, chord / 2 + 0.5),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -ang), 'edge');
      lid.blocksHands = lid.blocksSight = false;
      this.level.addCollider(lid);
    }
    const mesh = (part, mat, tile) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(part.pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(part.col, 3));
      const m = new THREE.Mesh(projectUV(g, tile), mat);
      m.matrixAutoUpdate = false;
      m.name = 'cliffs';
      this.group.add(m);
    };
    mesh(face, cliffMaterial(), 2.6);
    mesh(top, groundMaterial(), 1.5);
  }

  _props() {
    const loader = new GLTFLoader();
    for (const [name, list] of Object.entries(this.layout.kinds)) {
      const crop = new Crop(name, list, this.group);
      this.crops.push(crop);
      const standin = STANDINS[name]();
      if (name === 'litter') { crop.setShape(standin, litterMaterial()); continue; }
      crop.setShape(standin, PS1.material({ color: STANDIN_COLOR[name], vertexColors: !!standin.attributes.color }));
      const hard = this._hard[name];
      if (hard && ROCKS.includes(name)) this._reskin(name, standin);
      loadProp(loader, name, (geo) => {
        if (this.gone) return; // the level has already closed
        standin.dispose();
        crop.setShape(geo.clone(), propMaterial());
        this._eye.x = Infinity; // draw it now
        if (hard) this._reskin(name, geo);
      });
    }
  }

  /** Something else that stands about in the woods ([{x, y, z, yaw, ...}] as in the layout), shown the way its own things are. */
  add(name, list, material, ready = () => {}) {
    if (!list.length) return;
    loadShape(name, (geo) => {
      if (this.gone) return;
      const crop = new Crop(name, list, this.group);
      crop.setShape(geo.clone(), material);
      this.crops.push(crop);
      this._eye.x = Infinity; // draw it now
      ready(geo);
    });
  }

  // ---------- what you bump into ----------

  _hitboxes() {
    this._hard = {}; // each kind of hard prop: its skin, and every copy of it you could reach
    for (const [name, list] of Object.entries(this.layout.kinds)) {
      const rock = ROCKS.includes(name);
      if (!rock && !TRUNKS[name]) continue;
      const hard = this._hard[name] = { skin: new Skin(TRUNKS[name]), copies: [] };
      for (const it of list) {
        if (it.y > 0.5) continue; // up on the cliffs, out of reach
        hard.copies.push(this.level.addCollider(new SkinCollider(hard.skin, placeMatrix(it, _m), rock ? 'rock' : 'tree')));
      }
    }
  }

  /** A prop's real shape: solid exactly as it's drawn. */
  _reskin(name, geo) {
    const { skin, copies } = this._hard[name];
    skin.setGeometry(geo, isHard(name));
    for (const c of copies) c.refit();
  }

  /** Something a creature has to walk round, r metres across its middle. */
  block(x, z, r) {
    const key = Math.floor(x / 4) * 8192 + Math.floor(z / 4), list = this._solid.get(key);
    const it = { x, z, r };
    if (list) list.push(it); else this._solid.set(key, [it]);
    return it;
  }

  /** What a creature near here would have to walk round, into out. */
  around(x, z, r, out = []) {
    out.length = 0;
    for (let ix = Math.floor((x - r) / 4); ix <= Math.floor((x + r) / 4); ix++) {
      for (let iz = Math.floor((z - r) / 4); iz <= Math.floor((z + r) / 4); iz++) {
        for (const it of this._solid.get(ix * 8192 + iz) || []) if (Math.hypot(it.x - x, it.z - z) < r + it.r) out.push(it);
      }
    }
    return out;
  }

  /** How far out from the middle you can walk in this direction before the cliffs. */
  edgeAt(x, z) {
    return this.layout.cliffs.footAt((Math.atan2(z, x) + Math.PI * 2) % (Math.PI * 2));
  }

  // ---------- every frame ----------

  /**
   * Fill in what can be seen from here, looking along dir (null: all round). Cheap to call every
   * frame: it only does something once you've moved or turned a little.
   */
  update(eye, dir, far) {
    far = Math.max(far, this.drawTo);
    if (this.allRound) dir = null;
    const turned = dir ? dir.dot(this._dir) < TURNED : this._dir.lengthSq() > 0;
    if (Math.abs(far - this._far) < 0.5 && eye.distanceToSquared(this._eye) < MOVED * MOVED && !turned) return;
    this._eye.copy(eye); this._far = far;
    if (dir) this._dir.copy(dir); else this._dir.set(0, 0, 0);
    for (const c of this.crops) c.refill(eye, dir, far + 1);
  }

  dispose() {
    this.gone = true;
    for (const c of this.crops) c.mesh.dispose();
  }
}

// ---------- materials and loading ----------

let atlasMat = null, groundMat = null, cliffMat = null, litterMat = null;
function propMaterial() {
  if (!atlasMat) {
    const atlas = PS1.texture(new THREE.TextureLoader().load('assets/textures/ForestAtlas.png'));
    atlas.flipY = false; // glTF UVs
    atlasMat = PS1.material({ map: atlas, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.5 });
  }
  return atlasMat;
}
function groundMaterial() {
  return groundMat ||= PS1.material({ map: tex('ForestFloor', 1, 1, null, { anisotropy: 4 }), vertexColors: true, more: PS1.MEETS });
}
function cliffMaterial() {
  return cliffMat ||= PS1.material({ map: tex('camp/FireStone', 1, 1, 'cabin/Stone'), vertexColors: true });
}
function litterMaterial() {
  return litterMat ||= PS1.material({ map: tex('ForestFloor', 1, 1), color: 0xd2bd96 }); // only a shade off the ground
}

// Props are shipped as embedded glTF JSON (text files the artifact host can serve and review),
// with the original .glb beside them as a fallback.
const geoCache = new Map();
/** The shape of one of the woods' props by name, given to done(geometry) once it's there. It's everybody's: don't change it. */
export function loadShape(name, done) { loadProp(new GLTFLoader(), name, done); }
function loadProp(loader, name, done, i = 0) {
  if (geoCache.has(name)) { done(geoCache.get(name)); return; }
  const url = [`assets/props/${name}.json`, `assets/props/${name}.glb`][i];
  if (!url) return;
  loader.load(url, (gltf) => {
    let geo = null;
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse(o => { if (o.isMesh && !geo) geo = o.geometry.clone().applyMatrix4(o.matrixWorld); });
    if (!geo) return;
    geoCache.set(name, geo);
    done(geo);
  }, undefined, () => loadProp(loader, name, done, i + 1));
}
