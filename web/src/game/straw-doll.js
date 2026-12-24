// The doll you burn to carry on from the night you reached: black straw, bound with cord. No face and no
// clothes, only bundles tied off at the head, the waist, the knees and the wrists, the loose ends standing
// out like brushes, and a red thread wound round its neck.
//
// It lies along X with its head at +X, its front up (+Y) and its arms out along Z. Everything on it is in
// one mesh; every straw is a ridge of its own, so it catches the light like straw.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as PS1 from '../ps1.js';
import { seeded } from '../levels/build.js';

export const DOLL = { halfLength: 0.25, radius: 0.043 }; // metres
/** What there is of it to take hold of: body, arms, legs. [[middle], [half its size]] */
export const DOLL_BOXES = [[[0.11, 0, 0], [0.14, 0.04, 0.04]], [[0.036, 0, 0], [0.04, 0.036, 0.185]], [[-0.13, 0, 0], [0.12, 0.036, 0.085]]];

const STRAW = new THREE.Color(0x3d3c43), CORD = 0x565a7c, RED = 0xc4231b;
const GROOVE = 0.16;   // how much of its colour is left down between the straws
const GLOW = 0.28;
const BRIGHTEST = 1.5; // the most of it any straw has
const COLOURS = [STRAW, new THREE.Color(CORD), new THREE.Color(RED)];
const _x = new THREE.Vector3(), _u = new THREE.Vector3(), _w = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();
const _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _one = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);

/** Two directions square to this one. */
function across(dir) {
  _u.set(0, 1, 0).addScaledVector(dir, -dir.y).normalize();
  _w.crossVectors(dir, _u);
}

/**
 * A bundle of straws from a to b. girth: [how far along it, 0 to 1, how thick there (metres)], ...
 * cut: it ends there, in a brush, every straw at its own length.
 */
function bundle(rnd, a, b, girth, { straws = 24, cut = false } = {}) {
  const from = new THREE.Vector3(...a), dir = new THREE.Vector3(...b).sub(from), length = dir.length();
  dir.divideScalar(length);
  across(dir);
  const each = Array.from({ length: straws }, (_, i) => ({
    at: (i + (rnd() - 0.5) * 0.5) / straws * Math.PI * 2, thick: 0.95 + rnd() * 0.1, shade: 0.5 + rnd() * 0.75, more: (rnd() - 0.4) * 0.022, lean: (rnd() - 0.5) * 0.3,
  }));
  const twist = (rnd() - 0.5) * 0.35, last = girth.length - 1;
  const point = (k, i, valley) => {
    const s = each[i % straws], n = each[(i + 1) % straws], [t, r] = girth[k], end = cut && k === last;
    const turn = (i >= straws ? Math.PI * 2 : 0), next = i + 1 >= straws ? Math.PI * 2 : 0;
    const angle = (valley ? (s.at + turn + n.at + next) / 2 : s.at + turn + (end ? s.lean : 0)) + twist * t;
    const out = r * (valley ? 0.87 : s.thick);
    _p.copy(from).addScaledVector(dir, t * length + (end ? (valley ? -0.006 : s.more) : 0));
    return _p.addScaledVector(_u, Math.cos(angle) * out).addScaledVector(_w, Math.sin(angle) * out).toArray();
  };
  const pos = [], col = [], uv = [];
  const put = (p, shade) => { pos.push(...p); _c.copy(STRAW).multiplyScalar(shade).toArray(col, col.length); uv.push(...swatch(0, shade)); };
  for (let i = 0; i < straws; i++) {
    const shade = each[i].shade, after = each[(i + 1) % straws].shade;
    for (let k = 0; k < last; k++) {
      // From the ridge of this straw down into the groove after it, and up to the next one.
      const r0 = point(k, i), r1 = point(k + 1, i), g0 = point(k, i, true), g1 = point(k + 1, i, true), n0 = point(k, i + 1), n1 = point(k + 1, i + 1);
      const dark = k === last - 1 && cut ? 0.75 : 1; // (the ends are a little burnt)
      put(r0, shade); put(g1, shade * GROOVE); put(r1, shade * dark);
      put(r0, shade); put(g0, shade * GROOVE); put(g1, shade * GROOVE);
      put(g0, after * GROOVE); put(n1, after * dark); put(g1, after * GROOVE);
      put(g0, after * GROOVE); put(n0, after); put(n1, after * dark);
    }
    if (!cut) continue;
    // The cut ends.
    const r = point(last, i), g = point(last, i, true), n = point(last, i + 1), mid = _p.copy(from).addScaledVector(dir, length - 0.012).toArray();
    put(r, shade * 1.15); put(g, shade * 0.4); put(mid, 0.12);
    put(g, after * 0.4); put(n, after * 1.15); put(mid, 0.12);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** Where on the chart of its colours (see dollMaterial) the straw, the cord or the thread is, that bright. */
const swatch = (which, shade) => [Math.min(0.99, shade / BRIGHTEST), (which + 0.5) / COLOURS.length];

/** Something all of one colour (`which` of them), turned so that its Y points along dir, at p. */
function plain(geo, which, p = null, dir = null, shade = 1) {
  const g = geo.index ? geo.toNonIndexed() : geo, col = [], uv = [];
  if (p) g.applyMatrix4(_m.compose(p, _q.setFromUnitVectors(UP, dir), _one));
  _c.copy(COLOURS[which]).multiplyScalar(shade);
  for (let i = 0; i < g.attributes.position.count; i++) { _c.toArray(col, i * 3); uv.push(...swatch(which, which ? 0.55 : shade)); } // (cord and thread are lighter as it is)
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/** A cord wound round a bundle at p so many times, r round, not quite straight. */
function wound(rnd, p, dir, r, { times = 2, thick = 0.0029, which = 1, slack = 0.12 } = {}) {
  const at = new THREE.Vector3(...p), way = new THREE.Vector3(...dir).normalize();
  return Array.from({ length: times }, (_, i) => {
    const tilt = way.clone().add(_x.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(slack)).normalize();
    const spot = at.clone().addScaledVector(way, (i - (times - 1) / 2) * thick * 1.9);
    return plain(new THREE.TorusGeometry(r, thick, 4, 13).rotateX(Math.PI / 2), which, spot, tilt);
  });
}

/** One straw that has come loose. */
function loose(rnd, p, dir, length) {
  const way = new THREE.Vector3(...dir).add(_x.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(0.7)).normalize();
  const g = new THREE.CylinderGeometry(0.0004, 0.0013, length, 3, 1, true).translate(0, length / 2, 0);
  return plain(g, 0, new THREE.Vector3(...p), way, 0.6 + rnd() * 0.6);
}

function thread(points, thick = 0.0021) {
  return plain(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), 12, thick, 4), 2);
}

let shape = null;
/** All of it, in one geometry (coloured by its vertices). */
export function strawDoll() {
  if (shape) return shape;
  const rnd = seeded(23), parts = [];
  const tie = (...o) => parts.push(...wound(rnd, ...o));
  const body = (...o) => parts.push(bundle(rnd, ...o));

  // The head, hanging a little to one side, and the brush on top of it.
  body([0.13, 0, 0], [0.214, 0.003, 0.011], [[0, 0.033], [0.2, 0.038], [0.5, 0.041], [0.8, 0.037], [1, 0.028]]);
  body([0.212, 0.003, 0.0107], [0.25, 0.005, 0.017], [[0, 0.028], [0.35, 0.034], [1, 0.044]], { cut: true });
  tie([0.213, 0.003, 0.011], [1, 0.03, 0.13], 0.0295);
  // Neck to shoulders, and the trunk.
  body([0.13, 0, 0], [0.083, 0, 0], [[0, 0.033], [0.3, 0.038], [0.7, 0.0395], [1, 0.035]]);
  body([0.083, 0, 0], [-0.03, 0, 0], [[0, 0.035], [0.15, 0.04], [0.5, 0.0425], [0.8, 0.04], [1, 0.034]], { straws: 27 });
  tie([0.083, 0, 0], [1, 0, 0], 0.0365);
  // Its arms, straight out, one a bit lower than the other.
  for (const [s, droop] of [[1, 0.012], [-1, -0.004]]) {
    const x = 0.036, wrist = [x - droop * 0.75, 0, s * 0.138], end = [x - droop, 0.002, s * 0.186];
    body([x, 0, s * 0.03], wrist, [[0, 0.036], [0.25, 0.037], [0.6, 0.034], [0.88, 0.028], [1, 0.0255]]);
    body(wrist, end, [[0, 0.0255], [0.3, 0.031], [1, 0.043]], { cut: true });
    tie(wrist, [-droop * 0.6, 0, s], 0.0272);
  }
  // Two legs apart: a short thigh, a longer shin, and the brush it stands on.
  for (const [s, knee, ankle, foot] of [[1, [-0.092, 0, 0.034], [-0.198, 0, 0.066], [-0.25, 0, 0.083]], [-1, [-0.088, 0, -0.037], [-0.197, 0, -0.073], [-0.249, 0, -0.092]]]) {
    const hip = [-0.028, 0, s * 0.019], along = (p, q) => p.map((v, i) => v - q[i]);
    body(hip, knee, [[0, 0.0195], [0.3, 0.0265], [0.65, 0.027], [1, 0.0225]], { straws: 18 });
    body(knee, ankle, [[0, 0.0225], [0.25, 0.031], [0.5, 0.0345], [0.75, 0.031], [1, 0.0225]], { straws: 21 });
    body(ankle, foot, [[0, 0.0225], [0.35, 0.028], [1, 0.0385]], { straws: 21, cut: true });
    tie(hip, along(hip, knee), 0.021);
    tie(knee, along(knee, ankle), 0.0242);
    tie(ankle, along(ankle, foot), 0.0242);
    parts.push(loose(rnd, foot, along(foot, ankle), 0.03), loose(rnd, ankle, along(foot, ankle), 0.075));
  }
  for (const [p, d, l] of [
    [[0.235, 0.02, 0.02], [1, 0.4, 0.5], 0.035], [[0.23, -0.01, -0.02], [1, 0, -0.8], 0.04], [[0.03, 0.02, 0.16], [0, 0.4, 1], 0.05], [[0.03, 0, -0.165], [-0.3, 0, -1], 0.045],
    [[0.15, 0.036, -0.01], [0.7, 0.9, -0.4], 0.03], [[0, 0.04, 0.012], [-0.8, 0.7, 0.3], 0.035], [[0.05, 0.02, -0.036], [0.5, 0.4, -0.9], 0.03],
  ]) parts.push(loose(rnd, p, d, l));

  // The red thread: three times round its neck, knotted at the side, one end standing up and the other hanging down its front.
  tie([0.13, 0, 0], [1, 0, 0], 0.0348, { times: 3, thick: 0.0024, which: 2, slack: 0.16 });
  const knot = [0.131, 0.022, 0.031];
  parts.push(plain(new THREE.IcosahedronGeometry(0.0058, 0), 2, new THREE.Vector3(...knot), _x.set(0.4, 0.5, 0.7).normalize().clone()));
  parts.push(thread([knot, [0.142, 0.026, 0.04], [0.156, 0.024, 0.046], [0.163, 0.028, 0.044]]));
  parts.push(thread([knot, [0.121, 0.034, 0.037], [0.098, 0.042, 0.03], [0.07, 0.0455, 0.026], [0.05, 0.047, 0.031], [0.041, 0.0465, 0.029]]));

  return shape = mergeGeometries(parts);
}

/**
 * What it's made of. The fire is behind it where it stands waiting for you, so it glows ever so slightly in
 * its own colours: enough to tell one straw from the next.
 */
export function dollMaterial() {
  const across = 32, chart = new Uint8Array(across * COLOURS.length * 4);
  COLOURS.forEach((c, row) => {
    for (let i = 0; i < across; i++) {
      const [r, g, b] = _c.copy(c).multiplyScalar((i + 0.5) / across * BRIGHTEST).convertLinearToSRGB().toArray();
      chart.set([r, g, b, 1].map((v) => Math.round(Math.min(1, v) * 255)), (row * across + i) * 4);
    }
  });
  const map = new THREE.DataTexture(chart, across, COLOURS.length);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;
  return PS1.material({ vertexColors: true, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: GLOW });
}
