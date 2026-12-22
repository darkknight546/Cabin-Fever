// The cabin's scenery: a one-room log cabin with a shingled gable roof, a front porch under a
// tin roof, a stone chimney, and a lived-in (and abandoned in a hurry) interior. Everything
// static goes into one Batch, so all this detail costs about twenty draw calls.
//
// Gameplay shapes (walls with their openings, doors, board slots) are made in cabin.js; this
// file only has to agree with it on the numbers below.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { BoxCollider } from '../collision.js';
import { tex, paintedPanel, wrapText } from './common.js';
import { box, slab, log, rock, projectUV, between, xform, seeded, noiseColors } from './build.js';

export const H = 2.6;          // wall height (top of the front and back walls)
export const T = 0.26;         // wall thickness = log diameter
export const R = T / 2;        // log radius
export const HALF_X = 3, HALF_Z = 2.5;
export const PITCH = THREE.MathUtils.degToRad(30);
const EXT = 0.24;              // logs run past the corners by this much
const OUT_Z = HALF_Z + R, OUT_X = HALF_X + R;   // outer faces
const IN_Z = HALF_Z - R, IN_X = HALF_X - R;     // inner faces
const EAVE = 0.45, RAKE = 0.35;                 // roof overhangs
const ROOF_T = 0.16;
/** The front porch: deck extent and height, the railing posts, the gap in the railing by the step. */
export const PORCH = (() => {
  const z0 = OUT_Z, z1 = OUT_Z + 1.75, x0 = -OUT_X - 0.25, x1 = OUT_X + 0.25;
  return { z0, z1, x0, x1, top: 0.07, postZ: z1 - 0.15, posts: [x0 + 0.12, -0.38, 1.98, x1 - 0.12], stepX: 0.8 };
})();

/** The materials the batch uses, by key. */
export function cabinMaterials() {
  const m = (map, extra = {}) => PS1.material({ map, vertexColors: true, ...extra });
  return {
    ground: m(tex('ForestFloor', 1, 1, null, { anisotropy: 4 })),
    dirt: m(tex('camp/Dirt', 1, 1, 'ForestFloor', { anisotropy: 4 }), { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
    log: m(tex('cabin/LogWall', 1, 1, 'Bark')),
    logEnd: m(tex('cabin/LogEnd', 1, 1, 'Planks')),
    chink: m(tex('cabin/Chinking', 1, 1, '#8a8478')),
    floor: m(tex('cabin/FloorBoards', 1, 1, 'Planks', { anisotropy: 4 })),
    boards: m(tex('cabin/FloorBoards', 1, 1, 'Planks')),
    shingle: m(tex('cabin/RoofShingles', 1, 1, 'Planks', { anisotropy: 4 })),
    tin: m(tex('cabin/RoofTin', 1, 1, '#6a4a3a')),
    stone: m(tex('cabin/Stone', 1, 1, '#77736c')),
    rock: m(tex('camp/FireStone', 1, 1, '#77736c')),
    brick: m(tex('cabin/HearthBrick', 1, 1, '#6a3a2a')),
    trim: m(tex('cabin/WindowFrame', 1, 1, 'Planks')),
    plank: m(tex('Planks', 1, 1)),
    firewood: m(tex('camp/Firewood', 1, 1, 'Bark')),
    rug: m(tex('cabin/Rug', 1, 1, '#6a4a3a'), { alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
    fabric: m(tex('cabin/Curtain', 1, 1, '#8a8470'), { side: THREE.DoubleSide }),
    paint: PS1.material({ vertexColors: true }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
  };
}

/** The corner points of a geometry, for making it solid. */
const corners = (g) => Array.from({ length: g.attributes.position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(g.attributes.position, i));

const rnd = seeded(31);
const jitter = (a) => (rnd() - 0.5) * 2 * a;

// ---------- walls ----------

/** Log courses: [centre height, radius scale] for a wall. Side walls sit half a log higher. */
function courses(side) {
  const out = [];
  if (side) {
    out.push([R * 0.5, 0.5]); // a split sill log
    for (let i = 1; i <= 10; i++) out.push([2 * R * i, 1]);
  } else {
    for (let i = 0; i < 10; i++) out.push([R + 2 * R * i, 1]);
  }
  return out;
}

/**
 * Logs, chinking and trim for one wall.
 * wall: {along:'x'|'z', fixed, normal, from, to}; ops: openings on this wall [{u, w, bottom, top, kind}]
 */
export function buildWall(b, name, wall, ops) {
  const side = wall.along === 'z';
  const half = side ? HALF_Z : HALF_X;
  const start = -(half + R + EXT), end = half + R + EXT;
  const place = (u, y, outward = 0) => wall.along === 'x' ? [u, y, wall.fixed + wall.normal.z * outward] : [wall.fixed + wall.normal.x * outward, y, u];
  const rotLog = wall.along === 'x' ? [0, 0, Math.PI / 2] : [Math.PI / 2, 0, 0];

  // Where each opening cuts the logs, and the gaps to fill with sill and header blocks.
  const cuts = ops.map(o => ({ ...o, u0: o.u - o.w / 2, u1: o.u + o.w / 2, low: o.bottom, high: o.top }));
  for (const [yc, k] of courses(side)) {
    const r = R * k;
    const y0 = yc - r, y1 = yc + r;
    const segs = [];
    let cursor = start;
    for (const c of cuts.slice().sort((a, b) => a.u0 - b.u0)) {
      if (Math.min(y1, c.top) - Math.max(y0, c.bottom) > 0.01) {
        segs.push([cursor, c.u0]);
        cursor = c.u1;
        c.low = Math.min(c.low, y0); c.high = Math.max(c.high, y1);
      }
    }
    segs.push([cursor, end]);
    for (const [a, z] of segs) {
      const len = z - a;
      if (len < 0.05) continue;
      const rr = r * (0.94 + rnd() * 0.1);
      const l = log(rr, len, { tile: 1, radial: 10, rTop: rr * (0.96 + rnd() * 0.06) });
      const m = xform(place((a + z) / 2, yc, k < 1 ? -R * 0.4 : 0), [rotLog[0], rotLog[1] + jitter(0.004), rotLog[2] + jitter(0.003)], k < 1 ? [1, 1, 1] : 1);
      if (k < 1) m.multiply(new THREE.Matrix4().makeScale(1, 1, 1.0));
      b.addLog('log', 'logEnd', l, m, 0.78 + rnd() * 0.22, 0.85 + rnd() * 0.15);
    }
  }

  // Chinking core: plaster showing in the grooves between logs, cut around the openings.
  const coreT = T * 0.7;
  const coreTop = side ? H + R : H;
  let cursor = -half - (side ? 0 : R);
  const coreEnd = half + (side ? 0 : R);
  const core = (u0, u1, y0, y1) => {
    if (u1 - u0 < 0.01 || y1 - y0 < 0.01) return;
    const size = wall.along === 'x' ? [u1 - u0, y1 - y0, coreT] : [coreT, y1 - y0, u1 - u0];
    b.add('chink', box(...size, 0.5), xform(place((u0 + u1) / 2, (y0 + y1) / 2)), 0.75 + rnd() * 0.1);
  };
  for (const c of cuts.slice().sort((a, b) => a.u0 - b.u0)) {
    core(cursor, c.u0, 0, coreTop);
    core(c.u0, c.u1, 0, c.bottom);
    core(c.u0, c.u1, c.top, coreTop);
    cursor = c.u1;
  }
  core(cursor, coreEnd, 0, coreTop);

  // Frames: sill and header blocks fill to the cut logs, a lining inside the opening and
  // casing boards around it on both faces.
  for (const c of cuts) {
    const blockAt = (y0, y1, kind) => {
      if (y1 - y0 < 0.005) return;
      const size = wall.along === 'x' ? [c.w, y1 - y0, T + 0.02] : [T + 0.02, y1 - y0, c.w];
      b.add('trim', box(...size, 0.6), xform(place(c.u, (y0 + y1) / 2)), kind === 'sill' ? 0.62 : 0.55);
    };
    if (c.kind === 'window') blockAt(c.low, c.bottom, 'sill');
    blockAt(c.top, c.high, 'head');
    const hgt = c.top - c.bottom;
    for (const s of [-1, 1]) { // jamb linings
      const size = wall.along === 'x' ? [0.025, hgt, T + 0.02] : [T + 0.02, hgt, 0.025];
      b.add('trim', box(...size, 0.6), xform(place(c.u + s * (c.w / 2 - 0.0125), (c.top + c.bottom) / 2)), 0.6);
    }
    for (const face of [-1, 1]) { // casings
      const off = face * (R + 0.018);
      const cw = 0.09, ct = 0.035;
      const vert = wall.along === 'x' ? [cw, hgt + cw * (c.kind === 'window' ? 2 : 1), ct] : [ct, hgt + cw * (c.kind === 'window' ? 2 : 1), cw];
      const vy = c.kind === 'window' ? (c.top + c.bottom) / 2 : (c.top + cw) / 2;
      for (const s of [-1, 1]) b.add('trim', box(...vert, 0.6), xform(place(c.u + s * (c.w / 2 + cw / 2), vy, off)), 0.7);
      const horiz = wall.along === 'x' ? [c.w + cw * 2, cw, ct] : [ct, cw, c.w + cw * 2];
      b.add('trim', box(...horiz, 0.6), xform(place(c.u, c.top + cw / 2, off)), 0.7);
      if (c.kind === 'window') {
        // A deeper sill outside, a plain apron inside.
        const sill = wall.along === 'x' ? [c.w + cw * 2.6, 0.04, face > 0 ? 0.1 : ct] : [face > 0 ? 0.1 : ct, 0.04, c.w + cw * 2.6];
        b.add('trim', box(...sill, 0.6), xform(place(c.u, c.bottom - 0.02, off + face * (face > 0 ? 0.03 : 0))), 0.65);
      }
    }
  }
}

// ---------- roof ----------

const underY = (z) => H + 0.02 + (OUT_Z - Math.abs(z)) * Math.tan(PITCH);

export function buildRoof(b, level) {
  const run = OUT_Z + EAVE, slope = run / Math.cos(PITCH), len = 2 * (OUT_X + RAKE);
  for (const s of [-1, 1]) {
    const rot = [s * PITCH, 0, 0];
    const zc = s * run / 2, nrm = new THREE.Vector3(0, Math.cos(PITCH), s * Math.sin(PITCH));
    const base = new THREE.Vector3(0, underY(zc), zc);
    // Decking (boards seen from below) and shingles on top.
    const deck = base.clone().addScaledVector(nrm, 0.05);
    b.add('boards', box(len, 0.1, slope, 1.2), xform(deck.toArray(), rot), 0.55);
    const top = base.clone().addScaledVector(nrm, 0.1 + 0.03);
    b.add('shingle', box(len, 0.06, slope + 0.05, 1.5), xform(top.toArray(), rot), 0.85);
    // Fascia along the eave and up the rakes.
    const eave = new THREE.Vector3(0, underY(s * run) + 0.03, s * (run + 0.02));
    b.add('trim', box(len + 0.04, 0.2, 0.035, 0.6), xform(eave.toArray(), [0, 0, 0]), 0.5);
    for (const x of [-1, 1]) {
      const rake = new THREE.Vector3(x * (OUT_X + RAKE + 0.02), 0, 0).add(base).addScaledVector(nrm, 0.06);
      b.add('trim', box(0.035, 0.22, slope + 0.04, 0.6), xform(rake.toArray(), rot), 0.5);
    }
    // Rafter tails poking out under the eave.
    for (let i = 0; i <= 8; i++) {
      const x = -OUT_X + i * (2 * OUT_X / 8);
      const p = new THREE.Vector3(x, underY(s * (OUT_Z + EAVE / 2)) - 0.06, s * (OUT_Z + EAVE / 2));
      b.add('trim', box(0.06, 0.12, EAVE + 0.1, 0.5), xform(p.toArray(), rot), 0.45);
    }
    // Climbable.
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot, 'YXZ'));
    level.addCollider(new BoxCollider(base.clone().addScaledVector(nrm, 0.08), new THREE.Vector3(len / 2, 0.08, slope / 2), q));
  }
  // Ridge cap: two strips of tin over the peak.
  const ridgeY = underY(0) + ROOF_T / Math.cos(PITCH) - 0.005;
  for (const s of [-1, 1]) b.add('tin', box(2 * (OUT_X + RAKE) + 0.04, 0.02, 0.2, 1), xform([0, ridgeY + 0.035, s * 0.07], [s * PITCH, 0, 0]), 0.7);

  // Gables: vertical board siding in the triangle above the side walls.
  for (const sx of [-1, 1]) {
    const tri = new THREE.Shape([new THREE.Vector2(-OUT_Z, H + R), new THREE.Vector2(OUT_Z, H + R), new THREE.Vector2(0, underY(0) - 0.02)].map(v => new THREE.Vector2(v.x, v.y)));
    const g = new THREE.ExtrudeGeometry(tri, { depth: 0.08, bevelEnabled: false });
    g.rotateY(sx > 0 ? Math.PI / 2 : -Math.PI / 2);
    g.translate(sx * (HALF_X + (sx > 0 ? -0.04 : 0.04)), 0, 0);
    b.add('boards', projectUV(g, 1.2), null, 0.6);
    level.solidHull([-0.05, 0.05].flatMap((d) => [[-OUT_Z, H + R], [OUT_Z, H + R], [0, underY(0) - 0.02]].map(([z, y]) => [sx * HALF_X + d, y, z])));
    // Battens over the board joints and a small vent.
    for (let i = -6; i <= 6; i++) {
      const z = i * 0.4, hTop = underY(z) - 0.04;
      if (hTop - (H + R) < 0.15) continue;
      b.add('trim', box(0.02, hTop - (H + R), 0.05, 0.6), xform([sx * (HALF_X + 0.045), (hTop + H + R) / 2, z]), 0.45);
    }
    b.add('paint', box(0.03, 0.28, 0.36, 1), xform([sx * (HALF_X + 0.06), H + 0.75, 0]), 0x141414);
  }

  // Ceiling inside: planks on joists, with three beams across.
  b.add('boards', box(2 * HALF_X + T, 0.2, 2 * HALF_Z + T, 1.2), xform([0, H + 0.1, 0]), 0.6);
  level.addCollider(new BoxCollider(new THREE.Vector3(0, H + 0.1, 0), new THREE.Vector3(HALF_X + R, 0.1, HALF_Z + R)));
  for (const x of [-1.5, 0, 1.5]) {
    b.add('log', box(0.16, 0.2, 2 * IN_Z, 1), xform([x, H - 0.1, 0]), 0.65);
    level.solidBox([0.16, 0.2, 2 * IN_Z], xform([x, H - 0.1, 0]));
  }
}

// ---------- porch ----------

export function buildPorch(b, level) {
  const { z0, z1, x0, x1, top, postZ, posts } = PORCH;
  // Deck on a log sill.
  b.add('floor', box(x1 - x0, top, z1 - z0, 1.2), xform([0, top / 2, (z0 + z1) / 2]), 0.7);
  level.addCollider(new BoxCollider(new THREE.Vector3(0, top / 2, (z0 + z1) / 2), new THREE.Vector3((x1 - x0) / 2, top / 2, (z1 - z0) / 2)));
  b.add('trim', box(x1 - x0, top + 0.005, 0.05, 0.6), xform([0, (top + 0.005) / 2, z1 - 0.025]), 0.45);
  // Posts, a beam, and the tin roof sloping off the wall.
  const roofIn = 2.3, roofOut = 2.02, zEdge = z1 + 0.25;
  const roofY = (z) => roofIn + (roofOut - roofIn) * (z - z0) / (zEdge - z0);
  for (const x of posts) {
    const h = roofY(postZ) - 0.12 - top;
    const l = log(0.07, h, { tile: 1, radial: 8, caps: false });
    b.add('log', l.side, xform([x, top + h / 2, postZ]), 0.7);
    level.solidPost([x, top, postZ], [x, top + h, postZ], 0.07);
  }
  b.add('log', box(x1 - x0, 0.14, 0.14, 1), xform([0, roofY(postZ) - 0.07, postZ]), 0.65);
  level.solidBox([x1 - x0, 0.14, 0.14], xform([0, roofY(postZ) - 0.07, postZ]), { thin: true });
  const pitch = Math.atan2(roofIn - roofOut, zEdge - z0), slope = (zEdge - z0) / Math.cos(pitch);
  const mid = new THREE.Vector3(0, (roofIn + roofOut) / 2, (z0 + zEdge) / 2);
  b.add('boards', box(x1 - x0 + 0.3, 0.05, slope, 1.2), xform(mid.toArray(), [pitch, 0, 0]), 0.5);
  b.add('tin', box(x1 - x0 + 0.34, 0.025, slope + 0.06, 1), xform(mid.clone().add(new THREE.Vector3(0, 0.04, 0)).toArray(), [pitch, 0, 0]), 0.8);
  level.addCollider(new BoxCollider(mid.clone().add(new THREE.Vector3(0, 0.03, 0)), new THREE.Vector3((x1 - x0) / 2 + 0.15, 0.05, slope / 2), new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, 0, 0))));
  // Railings between the outer posts, with the gap in front of the door left open.
  const rail = (xa, za, xb, zb) => {
    const len = Math.hypot(xb - xa, zb - za), yaw = Math.atan2(xb - xa, zb - za);
    for (const y of [0.92, 0.25]) b.add('trim', box(0.06, 0.06, len, 0.6), xform([(xa + xb) / 2, y, (za + zb) / 2], [0, yaw, 0]), 0.55);
    for (let t = 0.12; t < len - 0.05; t += 0.18) {
      const x = xa + (xb - xa) * t / len, z = za + (zb - za) * t / len;
      b.add('trim', box(0.035, 0.64, 0.035, 0.6), xform([x, 0.585, z], [0, 0, jitter(0.03)]), 0.5);
    }
    level.solidBox([0.08, 0.74, len], xform([(xa + xb) / 2, 0.58, (za + zb) / 2], [0, yaw, 0]), { thin: true });
  };
  rail(posts[0], postZ, posts[1], postZ);
  rail(posts[2], postZ, posts[3], postZ);
  rail(posts[0], z0 + 0.05, posts[0], postZ);
  rail(posts[3], z0 + 0.05, posts[3], postZ);
  // A step down in front of the door.
  b.add('boards', box(1.3, 0.04, 0.35, 1.2), xform([PORCH.stepX, 0.02, z1 + 0.2]), 0.6);
  level.solidBox([1.3, 0.04, 0.35], xform([PORCH.stepX, 0.02, z1 + 0.2]));

  // Rocking chair at the far end, and a bucket.
  const cx = -2.35, cz = z0 + 0.8, chair = new THREE.Group();
  chair.position.set(cx, top, cz); chair.rotation.y = 0.5; chair.updateMatrixWorld();
  const C = (m) => new THREE.Matrix4().multiplyMatrices(chair.matrixWorld, m);
  for (const s of [-1, 1]) {
    const runner = new THREE.TorusGeometry(0.55, 0.02, 4, 10, 1.1).rotateZ(-Math.PI / 2 - 0.55).rotateY(Math.PI / 2);
    b.add('plank', runner, C(xform([s * 0.22, 0.56, 0])), 0.5);
    for (const [z, h] of [[-0.18, 0.42], [0.18, 0.42]]) b.add('plank', box(0.04, h, 0.04, 0.5), C(xform([s * 0.22, h / 2 + 0.02, z])), 0.55);
    b.add('plank', box(0.04, 0.6, 0.04, 0.5), C(xform([s * 0.22, 0.72, -0.24], [-0.18, 0, 0])), 0.55);
    level.solidBox([0.05, 0.44, 0.5], C(xform([s * 0.22, 0.22, 0])), { thin: true });
  }
  b.add('plank', box(0.5, 0.04, 0.45, 0.5), C(xform([0, 0.44, 0])), 0.6);
  b.add('plank', box(0.46, 0.45, 0.03, 0.5), C(xform([0, 0.78, -0.26], [-0.18, 0, 0])), 0.6);
  level.solidBox([0.5, 0.05, 0.46], C(xform([0, 0.44, 0])), { thin: true });
  level.solidBox([0.48, 0.6, 0.05], C(xform([0, 0.72, -0.25], [-0.18, 0, 0])), { thin: true });
  level.solidPost([2.8, top, z0 + 0.35], [2.8, top + 0.28, z0 + 0.35], 0.12, 0.15);
  const bucket = new THREE.CylinderGeometry(0.15, 0.12, 0.28, 10, 1, true);
  b.add('paint', bucket, xform([2.8, top + 0.14, z0 + 0.35]), 0x4a4d50);
  b.add('paint', new THREE.CircleGeometry(0.12, 10).rotateX(-Math.PI / 2), xform([2.8, top + 0.005, z0 + 0.35]), 0x1a1a1a);
  // A lantern hanging by the door; it glows while the power is on.
  b.add('paint', new THREE.CylinderGeometry(0.004, 0.004, 0.18, 3), xform([1.7, roofY(z0 + 0.45) - 0.12, z0 + 0.45]), 0x222222);
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.16, 8), new THREE.MeshBasicMaterial({ color: 0xffc070 }));
  lantern.position.set(1.7, roofY(z0 + 0.45) - 0.33, z0 + 0.45);
  b.add('paint', box(0.14, 0.03, 0.14, 0.2), xform([1.7, lantern.position.y + 0.1, z0 + 0.45]), 0x2a2a2a);
  b.add('paint', box(0.15, 0.03, 0.15, 0.2), xform([1.7, lantern.position.y - 0.095, z0 + 0.45]), 0x2a2a2a);
  level.solidBox([0.14, 0.24, 0.14], xform([1.7, lantern.position.y, z0 + 0.45]), { thin: true });
  return { lantern, top };
}

// ---------- outside ----------

export function buildYard(b, level) {
  // A worn path from the porch out to the trees, and bare dirt around the cabin (the ground itself
  // comes with the woods).
  const apron = new THREE.PlaneGeometry(2 * OUT_X + 2.6, 2 * OUT_Z + 4.2, 8, 8).rotateX(-Math.PI / 2);
  const p = apron.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const edge = Math.abs(x) > OUT_X + 1.1 || Math.abs(z) > OUT_Z + 1.9;
    if (edge) p.setXYZ(i, x * (0.9 + rnd() * 0.25), 0, z * (0.9 + rnd() * 0.2));
  }
  apron.translate(0, 0.02, 0.6);
  b.add('dirt', projectUV(apron, 1.5), null, 0.8);
  for (let i = 0; i < 7; i++) {
    const g = new THREE.CircleGeometry(0.55 + rnd() * 0.2, 9).rotateX(-Math.PI / 2).scale(1, 1, 1.9);
    g.rotateY(jitter(0.3)).translate(0.8 + jitter(0.4), 0.021, OUT_Z + 2.6 + i * 1.5);
    b.add('dirt', projectUV(g, 1.5), null, 0.75 + rnd() * 0.1);
  }
  // Flat stones under the corners.
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const g = rock(0.32, { detail: 0, rough: 0.2, seed: 50 + x * 3 + z, squash: 0.35 });
    g.applyMatrix4(xform([x * (OUT_X - 0.05), -0.03, z * (OUT_Z - 0.05)], [0, rnd() * 6, 0], [1.2, 1, 1.2]));
    b.add('rock', projectUV(g, 0.5), null, 1.1);
    level.solidHull(corners(g));
  }

  // Stone chimney on the left gable, fed by the stove inside.
  const cz = 1.35, cx = -OUT_X - 0.3;
  const stack = (w, h, d, y, x = cx) => {
    const g = box(w, h, d, 1);
    g.translate(x, y, cz);
    b.add('stone', projectUV(g, 1), null, 0.8);
    level.solidBox([w, h, d], xform([x, y, cz]));
  };
  stack(0.62, 2.1, 0.95, 1.05);
  stack(0.52, 0.25, 0.8, 2.2, cx + 0.02); // shoulder
  stack(0.46, 2.4, 0.62, 3.4, cx + 0.04);
  b.add('stone', projectUV(box(0.56, 0.08, 0.72, 1).translate(cx + 0.04, 4.64, cz), 1), null, 0.65);
  b.add('paint', box(0.26, 0.02, 0.36, 1), xform([cx + 0.04, 4.69, cz]), 0x0a0a0a);
  level.solidBox([0.56, 0.1, 0.72], xform([cx + 0.04, 4.65, cz]));

  // Firewood stacked under the eave along the right wall.
  const wx = OUT_X + 0.32;
  for (let row = 0; row < 6; row++) {
    for (let i = 0; i < 9; i++) {
      const z = 0.75 + i * 0.165 + (row % 2) * 0.08, r = 0.065 + rnd() * 0.02;
      if (z > 2.25) continue;
      const l = log(r, 0.42 + rnd() * 0.06, { tile: 0.5, radial: 7 });
      b.addLog('firewood', 'logEnd', l, xform([wx + jitter(0.03), 0.08 + row * 0.14, z], [0, 0, Math.PI / 2]), 0.75 + rnd() * 0.25, 0.8 + rnd() * 0.2);
    }
  }
  for (const z of [0.62, 2.35]) b.add('log', box(0.06, 0.95, 0.06, 1), xform([wx, 0.47, z]), 0.55);
  level.solidBox([0.46, 0.86, 1.62], xform([wx, 0.43, 1.49]));
  for (const z of [0.62, 2.35]) level.solidBox([0.06, 0.95, 0.06], xform([wx, 0.47, z]), { thin: true });
  // Chopping block with the axe still in it.
  const block = log(0.27, 0.5, { tile: 0.6, radial: 10, rTop: 0.25 });
  b.addLog('firewood', 'logEnd', block, xform([4.6, 0.25, 1.3]), 0.8);
  level.solidPost([4.6, 0, 1.3], [4.6, 0.5, 1.3], 0.265, 0.245);
  const h = between([4.58, 0.52, 1.33], [4.78, 1.02, 1.5]);
  b.add('plank', new THREE.CylinderGeometry(0.018, 0.022, h.length, 6), h.matrix, 0.6);
  b.add('paint', box(0.03, 0.12, 0.17, 0.2), xform([4.58, 0.52, 1.31], [0.6, 0.2, 0.3]), 0x3a3c3e);
  level.solidPost([4.58, 0.52, 1.33], [4.78, 1.02, 1.5], 0.022, 0.018, { thin: true });
  level.solidBox([0.03, 0.12, 0.17], xform([4.58, 0.52, 1.31], [0.6, 0.2, 0.3]), { thin: true });

  // Rain barrel at the back corner.
  const barrel = log(0.3, 0.85, { tile: 0.8, radial: 12, rTop: 0.29 });
  b.add('boards', barrel.side, xform([OUT_X + 0.42, 0.425, -OUT_Z - 0.4]), 0.55);
  b.add('paint', new THREE.CircleGeometry(0.28, 12).rotateX(-Math.PI / 2), xform([OUT_X + 0.42, 0.8, -OUT_Z - 0.4]), 0x0b0f12);
  for (const y of [0.15, 0.7]) b.add('paint', new THREE.CylinderGeometry(0.31, 0.31, 0.04, 12, 1, true), xform([OUT_X + 0.42, y, -OUT_Z - 0.4]), 0x3a3634);
  level.solidPost([OUT_X + 0.42, 0, -OUT_Z - 0.4], [OUT_X + 0.42, 0.85, -OUT_Z - 0.4], 0.305, 0.295);
}

// ---------- inside ----------

/** The table: where it stands, and the matrix that places things on it (its front faces the room). */
export const TABLE = (() => {
  const x = IN_X - 0.4, z = -1.25;
  return { x, z, y: 0.75, matrix: xform([x, 0, z], [0, -Math.PI / 2, 0]) };
})();

export function buildInterior(b, level) {
  const F = 0.05; // floor height
  b.add('floor', box(2 * IN_X + 0.02, 0.05, 2 * IN_Z + 0.02, 1.2), xform([0, F - 0.025, 0]), 0.85);
  // Rag rug in the middle of the room (fringe cut out by the texture's alpha).
  const rug = new THREE.PlaneGeometry(1.35, 2.0).rotateX(-Math.PI / 2).rotateY(Math.PI / 2 + 0.06);
  b.add('rug', rug, xform([0.15, F + 0.012, 0.25]), 0.85);

  // The table stands against the right wall between the two windows, clear of the doors, with the
  // note, someone's last meal and a candle stub on it.
  const at = (m) => new THREE.Matrix4().multiplyMatrices(TABLE.matrix, m);
  const ty = TABLE.y;
  const part = (w, h, d, pos, shade) => { b.add('plank', box(w, h, d, h < 0.07 && w > 1.2 ? 1 : 0.6), at(xform(pos)), shade); level.solidBox([w, h, d], at(xform(pos)), { thin: true }); };
  part(1.3, 0.06, 0.72, [0, ty - 0.03, 0], 0.7);
  for (const [dx, dz] of [[-0.56, -0.28], [0.56, -0.28], [-0.56, 0.28], [0.56, 0.28]]) part(0.07, ty - 0.06, 0.07, [dx, (ty - 0.06) / 2 + F * 0.5, dz], 0.6);
  for (const dz of [-0.28, 0.28]) part(1.05, 0.08, 0.03, [0, ty - 0.12, dz], 0.55);
  b.add('plank', box(0.03, 0.06, 0.5, 0.6), at(xform([0, 0.18, 0])), 0.5);
  const thing = (r, rTop, h, dx, dz, color, sides = 10) => {
    b.add('paint', new THREE.CylinderGeometry(rTop, r, h, sides), at(xform([dx, ty + h / 2, dz])), color);
    if (h > 0.03) level.solidPost([dx, ty, dz], [dx, ty + h, dz], r, rTop, { matrix: TABLE.matrix, thin: true });
  };
  thing(0.1, 0.12, 0.025, 0.42, 0.12, 0x8e9295, 12); // tin plate
  thing(0.04, 0.045, 0.1, 0.17, 0.24, 0x5c6b78);     // enamel mug
  thing(0.035, 0.035, 0.11, -0.52, -0.24, 0x7a2020); // can
  thing(0.06, 0.06, 0.012, 0.4, -0.2, 0x3a3a3a);
  thing(0.03, 0.025, 0.06, 0.4, -0.2, 0xd8d0b8, 8);  // candle stub
  // Two chairs: one pulled out, one knocked over.
  const chair = (x, z, yaw, tipped) => {
    const g = new THREE.Group();
    g.position.set(x, F, z); g.rotation.set(tipped ? -Math.PI / 2 + 0.1 : 0, yaw, 0, 'YXZ'); g.updateMatrixWorld();
    if (tipped) g.position.y = F + 0.22, g.updateMatrixWorld();
    const C = (m) => new THREE.Matrix4().multiplyMatrices(g.matrixWorld, m);
    const piece = (size, pos, shade) => { b.add('plank', box(...size, 0.6), C(xform(pos)), shade); level.solidBox(size, C(xform(pos)), { thin: true }); };
    piece([0.42, 0.04, 0.4], [0, 0.45, 0], 0.65);
    for (const [dx, dz] of [[-0.18, -0.17], [0.18, -0.17], [-0.18, 0.17], [0.18, 0.17]]) piece([0.035, 0.45, 0.035], [dx, 0.225, dz], 0.6);
    for (const dx of [-0.18, 0.18]) piece([0.035, 0.5, 0.035], [dx, 0.7, -0.18], 0.6);
    for (const y of [0.68, 0.86]) piece([0.38, 0.06, 0.025], [0, y, -0.185], 0.6);
  };
  chair(TABLE.x - 0.63, TABLE.z + 0.34, Math.PI / 2 + 0.3, false);
  chair(-0.55, -0.75, 1.1, true);

  // Wood stove on a brick hearth against the chimney wall, its pipe through the wall.
  const sx = -IN_X + 0.42, sz = 1.35;
  b.add('brick', projectUV(box(1.0, 0.05, 1.05, 1).translate(-IN_X + 0.5, F + 0.025, sz), 1), null, 0.75);
  b.add('brick', projectUV(box(0.06, 1.3, 1.05, 1).translate(-IN_X + 0.03, F + 0.65, sz), 1), null, 0.7);
  level.solidBox([1.0, 0.05, 1.05], xform([-IN_X + 0.5, F + 0.025, sz]));
  level.solidBox([0.06, 1.3, 1.05], xform([-IN_X + 0.03, F + 0.65, sz]));
  b.add('paint', box(0.5, 0.48, 0.56, 1), xform([sx, F + 0.42, sz]), 0x1b1c1d);
  b.add('paint', box(0.54, 0.04, 0.6, 1), xform([sx, F + 0.68, sz]), 0x141516);
  for (const [dx, dz] of [[-0.2, -0.22], [0.2, -0.22], [-0.2, 0.22], [0.2, 0.22]]) b.add('paint', box(0.04, 0.18, 0.04, 1), xform([sx + dx, F + 0.09, sz + dz]), 0x141516);
  b.add('paint', box(0.02, 0.26, 0.34, 1), xform([sx + 0.255, F + 0.42, sz]), 0x0e0e0e); // door
  b.add('glow', box(0.01, 0.025, 0.22, 1), xform([sx + 0.27, F + 0.33, sz]), 0xff6a20); // glowing draught slot
  b.add('paint', new THREE.CylinderGeometry(0.075, 0.075, 0.75, 10), xform([sx, F + 1.07, sz]), 0x18191a);
  b.add('paint', new THREE.CylinderGeometry(0.075, 0.075, 0.45, 10), xform([sx - 0.2, F + 1.44, sz], [0, 0, Math.PI / 2]), 0x18191a);
  level.solidBox([0.54, 0.7, 0.6], xform([sx, F + 0.35, sz]));
  level.solidPost([sx, F + 0.7, sz], [sx, F + 1.5, sz], 0.075);
  level.solidPost([sx + 0.02, F + 1.44, sz], [sx - 0.43, F + 1.44, sz], 0.075);
  // Firewood box by the stove.
  b.add('plank', box(0.42, 0.3, 0.36, 0.6), xform([-IN_X + 0.3, F + 0.15, 2.0]), 0.6);
  level.solidBox([0.42, 0.42, 0.36], xform([-IN_X + 0.3, F + 0.21, 2.0]));
  for (let i = 0; i < 5; i++) {
    const l = log(0.05, 0.4, { tile: 0.5, radial: 6 });
    b.addLog('firewood', 'logEnd', l, xform([-IN_X + 0.3 + jitter(0.1), F + 0.33 + (i % 2) * 0.05, 1.9 + i * 0.05], [0, jitter(0.3), Math.PI / 2]), 0.85);
  }

  // Bed in the front-right corner: frame, thin mattress, a grimy blanket half off it.
  const bx = IN_X - 0.45, bz = 1.55;
  for (const [dx, dz, hh] of [[-0.38, -0.85, 0.55], [0.38, -0.85, 0.55], [-0.38, 0.85, 0.85], [0.38, 0.85, 0.85]]) {
    b.add('plank', box(0.07, hh, 0.07, 0.6), xform([bx + dx, F + hh / 2, bz + dz]), 0.6);
    level.solidBox([0.07, hh, 0.07], xform([bx + dx, F + hh / 2, bz + dz]), { thin: true });
  }
  level.solidBox([0.76, 0.16, 0.04], xform([bx, F + 0.62, bz + 0.85]), { thin: true });
  for (const dx of [-0.38, 0.38]) b.add('plank', box(0.05, 0.14, 1.7, 0.6), xform([bx + dx, F + 0.32, bz]), 0.55);
  b.add('plank', box(0.76, 0.16, 0.04, 0.6), xform([bx, F + 0.62, bz + 0.85]), 0.55);
  b.add('fabric', box(0.72, 0.12, 1.66, 0.6), xform([bx, F + 0.45, bz]), 0xc8bea4);
  b.add('fabric', box(0.5, 0.1, 0.3, 0.5), xform([bx, F + 0.56, bz + 0.62], [0.1, 0, 0]), 0xe2dac6);
  b.add('fabric', box(0.8, 0.05, 1.0, 0.6), xform([bx - 0.02, F + 0.535, bz - 0.25], [0, 0.08, -0.04]), 0xa8584a);
  b.add('fabric', box(0.04, 0.36, 0.8, 0.6), xform([bx - 0.43, F + 0.36, bz - 0.3], [0, 0.08, 0.12]), 0xa8584a);
  level.solidBox([0.84, 0.3, 1.72], xform([bx, F + 0.4, bz])); // open underneath, for whatever hides there
  level.solidBox([0.5, 0.1, 0.3], xform([bx, F + 0.56, bz + 0.62], [0.1, 0, 0]), { thin: true });

  // Shelves on the back wall between the door and the window: jars, cans, books, a radio.
  const shx = 0.12, shz = -IN_Z + 0.16;
  for (const dx of [-0.66, 0.66]) {
    b.add('plank', box(0.035, 1.95, 0.3, 0.6), xform([shx + dx, F + 0.975, shz]), 0.55);
    level.solidBox([0.035, 1.95, 0.3], xform([shx + dx, F + 0.975, shz]));
  }
  for (const y of [0.3, 0.8, 1.3, 1.8]) {
    b.add('plank', box(1.36, 0.035, 0.3, 0.6), xform([shx, F + y, shz]), 0.6);
    level.solidBox([1.36, 0.035, 0.3], xform([shx, F + y, shz]));
    level.solidBox([1.2, 0.19, 0.17], xform([shx, F + y + 0.11, shz])); // the row of things on it
  }
  const jarColors = [0x7a6a2a, 0x3a5a3a, 0x8a5a2a, 0x5a3a2a, 0x9a9a7a];
  let k = 0;
  for (const y of [0.3, 0.8, 1.3, 1.8]) {
    let x = shx - 0.6;
    while (x < shx + 0.55) {
      const kind = (k * 7 + Math.floor(y * 10)) % 5;
      if (kind < 2) { // jar
        const r = 0.045 + rnd() * 0.02, h = 0.12 + rnd() * 0.08;
        b.add('paint', new THREE.CylinderGeometry(r, r, h, 8), xform([x + r, F + y + 0.018 + h / 2, shz + jitter(0.04)]), jarColors[k % 5]);
        b.add('paint', new THREE.CylinderGeometry(r * 0.8, r * 0.8, 0.02, 8), xform([x + r, F + y + 0.028 + h, shz]), 0x6a6a6a);
        x += r * 2 + 0.03;
      } else if (kind < 4) { // books, leaning
        for (let i = 0; i < 3 + (k % 3); i++) {
          const w = 0.03 + rnd() * 0.025, h = 0.17 + rnd() * 0.07;
          b.add('paint', box(w, h, 0.17, 0.3), xform([x + w / 2, F + y + 0.018 + h / 2, shz], [0, 0, i === 0 ? 0.25 : 0]), [0x4a2a20, 0x2a3a4a, 0x3a3a2a, 0x5a4a30][i % 4]);
          x += w + 0.003;
        }
        x += 0.05;
      } else { // cans
        b.add('paint', new THREE.CylinderGeometry(0.035, 0.035, 0.11, 8), xform([x + 0.04, F + y + 0.073, shz]), 0x8a8a8a);
        b.add('paint', new THREE.CylinderGeometry(0.035, 0.035, 0.11, 8), xform([x + 0.12, F + y + 0.073, shz]), 0x7a2a20);
        x += 0.2;
      }
      k++;
    }
  }
  b.add('paint', box(0.3, 0.18, 0.14, 0.3), xform([shx + 0.35, F + 1.83 + 0.09, shz]), 0x3a2a1a); // radio
  b.add('paint', new THREE.CircleGeometry(0.05, 10), xform([shx + 0.28, F + 1.92, shz + 0.071]), 0x9a8a6a);

  // Coat pegs by the front door, with a coat and a hat.
  b.add('plank', box(0.7, 0.07, 0.03, 0.6), xform([1.85, 1.62, IN_Z - 0.02]), 0.55);
  for (const x of [1.6, 1.85, 2.1]) b.add('plank', new THREE.CylinderGeometry(0.012, 0.012, 0.09, 5), xform([x, 1.62, IN_Z - 0.06], [Math.PI / 2 - 0.3, 0, 0]), 0.5);
  b.add('fabric', box(0.4, 0.8, 0.12, 0.6), xform([1.62, 1.16, IN_Z - 0.1], [0.08, 0, 0.04]), 0x7a6a50);
  b.add('fabric', box(0.46, 0.14, 0.16, 0.6), xform([1.62, 1.55, IN_Z - 0.1], [0, 0, 0.04]), 0x7a6a50);
  b.add('fabric', new THREE.CylinderGeometry(0.1, 0.12, 0.12, 10), xform([2.1, 1.62, IN_Z - 0.13]), 0x4a3a2a);
  b.add('fabric', new THREE.CylinderGeometry(0.17, 0.17, 0.015, 12), xform([2.1, 1.56, IN_Z - 0.13]), 0x4a3a2a);
  level.solidBox([0.42, 0.86, 0.13], xform([1.62, 1.19, IN_Z - 0.1], [0.06, 0, 0.04]));
  level.solidPost([2.1, 1.55, IN_Z - 0.13], [2.1, 1.68, IN_Z - 0.13], 0.17, 0.1, { thin: true });
  // Antlers over the inside of the front door.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const a = between([0.8 + s * 0.04, 2.25, IN_Z - 0.05], [0.8 + s * (0.18 + i * 0.07), 2.38 + i * 0.05, IN_Z - 0.1 - i * 0.02]);
      b.add('paint', new THREE.CylinderGeometry(0.008, 0.015, a.length, 4), a.matrix, 0xcfc4a8);
    }
  }
  b.add('plank', box(0.16, 0.12, 0.03, 0.5), xform([0.8, 2.24, IN_Z - 0.02]), 0.55);
  level.solidBox([0.62, 0.22, 0.12], xform([0.8, 2.36, IN_Z - 0.07]), { thin: true });

  // Curtains, pulled back from every window.
  return { F };
}

/** A curtain pair and rod for a window (inside face). */
export function curtains(b, e) {
  const inward = e.normal.clone().multiplyScalar(-1);
  const along = e.along;
  const base = e.center.clone().addScaledVector(inward, R + 0.1);
  const rodY = (e.top ?? e.center.y + 0.4) + 0.14;
  const rod = base.clone().setY(rodY);
  const yaw = Math.atan2(along.x, along.z);
  b.add('paint', new THREE.CylinderGeometry(0.01, 0.01, e.width + 0.6, 5), xform(rod.toArray(), [0, yaw, Math.PI / 2]), 0x2a2a2a);
  for (const s of [-1, 1]) {
    const p = rod.clone().addScaledVector(along, s * (e.width / 2 + 0.2)).setY(rodY - 0.52);
    const g = new THREE.PlaneGeometry(0.3, 1.0, 4, 1);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.sin(pos.getX(i) * 40) * 0.025); // folds
    b.add('fabric', g, xform(p.toArray(), [0, yaw + Math.PI / 2 + (s > 0 ? 0 : Math.PI), 0]), 0xd8cca8);
  }
}

/** Paper things pinned up around the room: the note on the table, a calendar, a photo. */
export function paperProps(group) {
  const note = paintedPanel(0.21, 0.28, (g, W, H) => {
    g.fillStyle = '#d6cdb2'; g.fillRect(0, 0, W, H);
    for (let y = H * 0.12; y < H; y += H * 0.065) { g.fillStyle = 'rgba(80,100,140,0.25)'; g.fillRect(0, y, W, 1); }
    g.fillStyle = '#1c1a2a'; g.font = `italic ${Math.round(H * 0.052)}px Georgia, serif`;
    let y = H * 0.16;
    for (const line of ['Board every window before dark.', 'Two nails or it won\u2019t hold.', 'If it pushes the door, hold it.', 'If you hear me outside, it isn\u2019t me.', 'Whatever happens,', "DON'T OPEN THE DOOR."]) {
      for (const l of wrapText(g, line, W * 0.86)) { g.fillText(l, W * 0.07, y); y += H * 0.065; }
      y += H * 0.02;
    }
  }, { px: 360 });
  note.rotation.set(-Math.PI / 2, 0, 0.25);
  const page = new THREE.Group(); // lying on the table, turned to whoever stands in front of it
  page.applyMatrix4(TABLE.matrix);
  note.position.set(-0.28, TABLE.y + 0.005, 0.14);
  page.add(note);
  group.add(page);

  const cal = paintedPanel(0.34, 0.48, (g, W, H) => {
    g.fillStyle = '#e2dcc8'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#5a1a14'; g.fillRect(0, 0, W, H * 0.4);
    g.fillStyle = '#d8d0b8'; g.font = `bold ${Math.round(H * 0.07)}px Georgia, serif`; g.textAlign = 'center';
    g.fillText('NOVEMBER 1997', W / 2, H * 0.47);
    const cw = W / 7, ch = H * 0.08;
    g.font = `${Math.round(H * 0.035)}px Georgia, serif`;
    for (let d = 0; d < 30; d++) {
      const cx = (d + 6) % 7, cy = Math.floor((d + 6) / 7);
      const x = cx * cw, y = H * 0.52 + cy * ch;
      g.strokeStyle = 'rgba(60,40,30,0.4)'; g.strokeRect(x + 1, y, cw - 2, ch - 2);
      g.fillStyle = '#3a2a20'; g.fillText(String(d + 1), x + cw / 2, y + ch * 0.45);
      if (d < 19) { g.strokeStyle = 'rgba(150,20,10,0.85)'; g.lineWidth = 2; g.beginPath(); g.moveTo(x + 3, y + 2); g.lineTo(x + cw - 4, y + ch - 4); g.moveTo(x + cw - 4, y + 2); g.lineTo(x + 3, y + ch - 4); g.stroke(); }
    }
  }, { px: 340 });
  cal.position.set(-2.3, 1.5, -IN_Z + 0.004);
  group.add(cal);

  const photo = paintedPanel(0.22, 0.28, (g, W, H) => {
    g.fillStyle = '#2a2018'; g.fillRect(0, 0, W, H);
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#6a6a5a'); grad.addColorStop(1, '#3a3a30');
    g.fillStyle = grad; g.fillRect(W * 0.1, H * 0.1, W * 0.8, H * 0.8);
    g.fillStyle = '#1a1a14'; // a family by a cabin, three figures
    for (const [x, h] of [[0.32, 0.42], [0.5, 0.48], [0.66, 0.3]]) { g.fillRect(W * (x - 0.05), H * (0.9 - h), W * 0.1, H * h); g.beginPath(); g.arc(W * x, H * (0.86 - h), W * 0.06, 0, 7); g.fill(); }
    g.strokeStyle = 'rgba(220,210,190,0.8)'; g.lineWidth = 3; // one face scratched out
    for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(W * 0.43 + Math.random() * W * 0.14, H * 0.36 + Math.random() * H * 0.06); g.lineTo(W * 0.43 + Math.random() * W * 0.14, H * 0.36 + Math.random() * H * 0.06); g.stroke(); }
  }, { px: 220 });
  photo.position.set(IN_X - 0.002, 1.6, 0.95);
  photo.rotation.y = -Math.PI / 2;
  photo.rotation.z = 0.04;
  group.add(photo);
}

export { OUT_X, OUT_Z, IN_X, IN_Z };
