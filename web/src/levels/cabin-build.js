// The cabin's scenery: one big room of logs under a shingled gable roof, a front porch under a
// tin roof, a stone chimney, and a lived-in (and abandoned in a hurry) interior. Everything
// static goes into one Batch, so all this detail costs about twenty draw calls.
//
// Gameplay shapes (walls with their openings, doors, board slots) are made in cabin.js. Where things are is
// down here, for both of them and for everyone else: the front is +Z, and the middle of the room is 0, 0.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { BoxCollider } from '../collision.js';
import { tex, paintedPanel, wrapText } from './common.js';
import { box, log, rock, projectUV, between, xform, seeded, solids } from './build.js';
import { cutOut } from './forest-layout.js';
import { WayUp } from '../game/climb.js';

const COURSES = 11;            // logs in the front and back walls, one on top of the other
export const T = 0.26;         // wall thickness = log diameter
export const R = T / 2;        // log radius
export const H = COURSES * T;  // wall height (top of the front and back walls)
export const HALF_X = 5, HALF_Z = 4;
export const PITCH = THREE.MathUtils.degToRad(30);
const EXT = 0.24;              // logs run past the corners by this much
const OUT_Z = HALF_Z + R, OUT_X = HALF_X + R;   // outer faces
const IN_Z = HALF_Z - R, IN_X = HALF_X - R;     // inner faces
const EAVE = 0.45, RAKE = 0.35;                 // roof overhangs
const ROOF_T = 0.16;
export const FLOOR = 0.05;     // top of the cabin floor
/** The cabin's roof: how far it reaches from the middle, and how thick it is, straight up. */
export const ROOF = { x: OUT_X + RAKE, z: OUT_Z + EAVE, thick: ROOF_T / Math.cos(PITCH) };
export const SILL = 0.27;      // how far a window's inner sill comes into the room, from the middle of the wall
/** Where along the front wall the front door is. */
export const DOOR_X = 1.2;
/** The chimney on the left gable: its middle, and how high its mouth is. The stove stands in front of it. */
export const CHIMNEY = { x: -OUT_X - 0.3, z: 2.1, top: 5.75 };
/** The front porch: deck extent and height, the railing posts, the gap in the railing by the step. */
export const PORCH = (() => {
  const z0 = OUT_Z, z1 = OUT_Z + 1.75, x0 = -OUT_X - 0.25, x1 = OUT_X + 0.25;
  const gap = [DOOR_X - 1.18, DOOR_X + 1.18]; // (the crawler needs this much room at the door: see crawler.js)
  return { z0, z1, x0, x1, top: 0.07, postZ: z1 - 0.15, posts: [x0 + 0.12, -3.55, -1.25, ...gap, 3.82, x1 - 0.12], gap, stepX: DOOR_X };
})();
/** Its tin roof: from this high against the wall (`in`) down to this high at its front edge (`out`). */
export const PORCH_ROOF = { x: PORCH.x1 + 0.15, z0: PORCH.z0, z1: PORCH.z1 + 0.25, in: H - 0.32, out: H - 0.6, thick: 0.055 };
/** The clearing the cabin stands in: no trees nearer the middle than this, */
export const CLEARING = 10.2;
/** ...and nothing at all lying about in its yard (or no nearer to it than `spare` metres). */
export const inYard = (x, z, spare = 0) => x > -6.3 - spare && x < 7.3 + spare && z > -5.5 - spare && z < 6.4 + spare;
/** The middle of the breaker box's back, on the back wall. */
export const BREAKERS = new THREE.Vector3(3.3, 1.17, -IN_Z);
/** The middle of the bed, and of the stove. */
export const BED = { x: IN_X - 0.45, z: IN_Z - 0.89 }, STOVE = { x: -IN_X + 0.42, z: CHIMNEY.z };
/** The opening in the floor for the stairs down to the cellar (cellar.js): they go down towards the back. */
export const STAIRS = { x0: -4.75, x1: -3.85, z0: -3.05, z1: -0.95 };
/** The attic (attic.js), a small room in the middle under the ridge: half its width, half its depth, and how high its floor is. */
export const ATTIC = { x: 2, z: 2.2, floor: H + 0.2 };
/**
 * The trapdoor up to it, over the very middle of the cabin: two leaves, their hinges on the left and on the right (x).
 * Each is two of the boards that the ceiling is made of anyway: [x0, x1, z0, z1]. In their picture
 * (FloorBoards.png) a board is 0.2 wide, and ends where a dark line crosses it. So do these, and shut there's
 * nothing to be seen of it. Round it (`pit`) the ceiling is only as thick as those boards.
 */
export const HATCH = {
  leaves: [[[-0.4, -0.2, -0.827, 0.373], [-0.2, 0, -0.603, 0.597]], [[0, 0.2, -0.735, 0.465], [0.2, 0.4, -0.58, 0.62]]],
  x: 0.4, z0: -0.75, z1: 0.55, pit: [-0.92, 0.92, -1, 0.8], thick: 0.04,
};
/** The stack of boards in the cabin: beside the wall round that. */
export const STACK = { x: STAIRS.x1 + 0.195, z: -2 };
/** What stands about in the yard for others to walk round: [x, z, how wide]. The chopping block, the rain barrel, the chimney. */
export const BLOCK = [OUT_X + 1.47, 1.3], BARREL = [OUT_X + 0.42, -OUT_Z - 0.4];

/** The materials the batch uses, by key. */
export function cabinMaterials() {
  const m = (map, extra = {}) => PS1.material({ map, vertexColors: true, ...extra });
  return {
    ground: m(tex('ForestFloor', 1, 1, null, { anisotropy: 4 })),
    dirt: m(tex('camp/Dirt', 1, 1, 'ForestFloor', { anisotropy: 4 }), { lift: 0.0045, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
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
    web: m(tex('cabin/Web'), { side: THREE.DoubleSide, transparent: true, depthWrite: false }),
    wrap: m(tex('cabin/Web')),
    paint: PS1.material({ vertexColors: true }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
  };
}

const rnd = seeded(31);
const jitter = (a) => (rnd() - 0.5) * 2 * a;

// ---------- walls ----------

/** Log courses: [centre height, radius scale] for a wall. Side walls sit half a log higher. */
function courses(side) {
  const out = [];
  if (side) {
    out.push([R * 0.5, 0.5]); // a split sill log
    for (let i = 1; i <= COURSES; i++) out.push([2 * R * i, 1]);
  } else {
    for (let i = 0; i < COURSES; i++) out.push([R + 2 * R * i, 1]);
  }
  return out;
}

/**
 * Logs, chinking and trim for one wall.
 * wall: {along:'x'|'z', fixed, normal, from, to}; ops: openings on this wall [{u, w, bottom, top, kind}]
 */
export function buildWall(b, level, wall, ops) {
  const S = solids(b, level);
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
      S.box('trim', size, xform(place(c.u + s * (c.w / 2 - 0.0125), (c.top + c.bottom) / 2)), 0.6);
    }
    for (const face of [-1, 1]) { // casings
      const off = face * (R + 0.018);
      const cw = 0.09, ct = 0.035;
      const vert = wall.along === 'x' ? [cw, hgt + cw * (c.kind === 'window' ? 2 : 1), ct] : [ct, hgt + cw * (c.kind === 'window' ? 2 : 1), cw];
      const vy = c.kind === 'window' ? (c.top + c.bottom) / 2 : (c.top + cw) / 2;
      for (const s of [-1, 1]) S.box('trim', vert, xform(place(c.u + s * (c.w / 2 + cw / 2), vy, off)), 0.7);
      const horiz = wall.along === 'x' ? [c.w + cw * 2, cw, ct] : [ct, cw, c.w + cw * 2];
      S.box('trim', horiz, xform(place(c.u, c.top + cw / 2, off)), 0.7);
      if (c.kind === 'window') {
        // A sill outside, and a deeper one inside: wide enough to clamp the big flashlight to.
        const from = R, to = face > 0 ? R + 0.1 : SILL, deep = to - from;
        const sill = wall.along === 'x' ? [c.w + cw * 2.6, 0.04, deep] : [deep, 0.04, c.w + cw * 2.6];
        S.box('trim', sill, xform(place(c.u, c.bottom - 0.02, face * (from + to) / 2)), 0.65);
      }
    }
  }
}

// ---------- roof ----------

/** The beams under the ceiling, from the front to the back. (None over the middle of the room.) */
export const BEAMS = [-4.2, -2.6, -1, 1, 2.6, 4.2];
export const CEILING = 0.6; // how light its boards are

/** The underside of the cabin's roof, and of the porch's. */
export const underY = (z) => H + 0.02 + (OUT_Z - Math.abs(z)) * Math.tan(PITCH);
export const porchUnderY = (z) => PORCH_ROOF.in + (PORCH_ROOF.out - PORCH_ROOF.in) * (z - PORCH_ROOF.z0) / (PORCH_ROOF.z1 - PORCH_ROOF.z0);

/** How high the roof is that somebody at (x, z), this high up, is on top of: the cabin's, or the porch's. null: neither. */
export function roofUnder(x, z, y) {
  if (Math.abs(x) < ROOF.x && Math.abs(z) < ROOF.z && y > underY(z)) return underY(z) + ROOF.thick;
  const { z0, z1, thick } = PORCH_ROOF;
  return Math.abs(x) < PORCH_ROOF.x && z > z0 && z < z1 && y > porchUnderY(z) ? porchUnderY(z) + thick : null;
}

const RIDGE = { z: 0.157, high: 0.08 }; // the strips of tin over the peak: this far to either side, and this much higher than the shingles

/** Both roofs, as something that's up there already has them (climber.js): from the back eave over the ridge to the edge of the porch's. */
export const ROOFTOP = {
  /** How high it is here (or at the nearest edge of it), and how much it goes up for every metre toward +z. */
  top(z) {
    const { z0, z1, thick } = PORCH_ROOF, end = ROOF.z + ROOF_T * Math.sin(PITCH); // (its edges are cut square to it)
    if (z < end) return { y: underY(Math.max(z, -end)) + ROOF.thick, up: (z < 0 ? 1 : -1) * Math.tan(PITCH) };
    return { y: porchUnderY(Math.min(z, z1)) + thick, up: (PORCH_ROOF.out - PORCH_ROOF.in) / (z1 - z0) };
  },
  /** How high a hand or a foot is there: along the peak there's tin on top of the shingles. */
  on(z) { return this.top(z).y + RIDGE.high * (1 - THREE.MathUtils.smoothstep(Math.abs(z), RIDGE.z, RIDGE.z + 0.08)); },
  /** The nearest place to this up there that's no less than so many metres in from its edges. */
  spot({ x, z }, pad, out) {
    out.z = THREE.MathUtils.clamp(z, pad - ROOF.z, PORCH_ROOF.z1 - pad);
    const wide = (out.z > ROOF.z ? PORCH_ROOF.x : ROOF.x) - pad;
    out.x = THREE.MathUtils.clamp(x, -wide, wide);
    return out;
  },
  /** The edges to leap down from: where each is, which way is out, and how far along it goes either side of the middle. */
  drops: [{ z: -ROOF.z, out: -1, x: ROOF.x }, { z: PORCH_ROOF.z1, out: 1, x: PORCH_ROOF.x }],
};

/** Is somebody up on top of it, or only just off the edge (on the chimney, or hanging on up there)? */
export function overRoof({ x, y, z }) {
  const at = ROOFTOP.spot({ x, z }, 0, { x: 0, z: 0 }), under = at.z < ROOF.z ? underY(at.z) : porchUnderY(at.z);
  return y > under && Math.hypot(x - at.x, z - at.z) < 0.6;
}

/** The free stretches of the back wall, for something to climb it by. taken: [[from, to], ...] along it, with whatever is in the way there. */
export function waysUp(taken) {
  const corner = HALF_X - R, body = 0.45, eave = { out: EAVE, low: underY(ROOF.z) - 0.07, high: underY(ROOF.z) + ROOF.thick };
  const ends = [-corner, ...taken.sort((a, b) => a[0] - b[0]).flat(), corner], out = [];
  for (let i = 0; i < ends.length; i += 2) {
    const free = ends[i + 1] - ends[i], n = Math.floor(free / (2 * body + 0.1));
    for (let k = 0; k < n; k++) out.push(new WayUp({ x: ends[i] + free * (k + 0.5) / n, wide: free / n / 2 - body, z: -OUT_Z, out: -1, eave, pitch: PITCH, course: 2 * R }));
  }
  return out;
}

export function buildRoof(b, level) {
  const S = solids(b, level);
  const run = ROOF.z, slope = run / Math.cos(PITCH), len = 2 * ROOF.x;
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
    S.box('trim', [len + 0.04, 0.2, 0.035], xform(eave.toArray()), 0.5);
    for (const x of [-1, 1]) {
      const rake = new THREE.Vector3(x * (OUT_X + RAKE + 0.02), 0, 0).add(base).addScaledVector(nrm, 0.06);
      S.box('trim', [0.035, 0.22, slope + 0.04], xform(rake.toArray(), rot), 0.5);
    }
    // Rafter tails poking out under the eave.
    for (let i = 0; i <= 13; i++) {
      const x = -OUT_X + i * (2 * OUT_X / 13);
      const p = new THREE.Vector3(x, underY(s * (OUT_Z + EAVE / 2)) - 0.06, s * (OUT_Z + EAVE / 2));
      S.box('trim', [0.06, 0.12, EAVE + 0.1], xform(p.toArray(), rot), 0.45, 0.5);
    }
    // Climbable.
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot, 'YXZ'));
    level.addCollider(new BoxCollider(base.clone().addScaledVector(nrm, 0.08), new THREE.Vector3(len / 2, 0.08, slope / 2), q));
  }
  // Ridge cap: two strips of tin over the peak.
  const ridgeY = underY(0) + ROOF_T / Math.cos(PITCH) - 0.005;
  for (const s of [-1, 1]) S.box('tin', [2 * (OUT_X + RAKE) + 0.04, 0.02, 0.2], xform([0, ridgeY + 0.035, s * 0.07], [s * PITCH, 0, 0]), 0.7, 1);

  // Gables: vertical board siding in the triangle above the side walls.
  for (const sx of [-1, 1]) {
    const tri = new THREE.Shape([new THREE.Vector2(-OUT_Z, H + R), new THREE.Vector2(OUT_Z, H + R), new THREE.Vector2(0, underY(0) - 0.02)].map(v => new THREE.Vector2(v.x, v.y)));
    const g = new THREE.ExtrudeGeometry(tri, { depth: 0.08, bevelEnabled: false });
    g.rotateY(sx > 0 ? Math.PI / 2 : -Math.PI / 2);
    g.translate(sx * (HALF_X + (sx > 0 ? -0.04 : 0.04)), 0, 0);
    level.solidGeometry(g);
    b.add('boards', projectUV(g, 1.2), null, 0.6);
    // Battens over the board joints and a small vent.
    for (let i = -10; i <= 10; i++) {
      const z = i * 0.4, hTop = underY(z) - 0.04;
      if (hTop - (H + R) < 0.15) continue;
      b.add('trim', box(0.02, hTop - (H + R), 0.05, 0.6), xform([sx * (HALF_X + 0.045), (hTop + H + R) / 2, z]), 0.45);
    }
    b.add('paint', box(0.03, 0.34, 0.44, 1), xform([sx * (HALF_X + 0.06), H + 1.25, 0]), 0x141414);
  }

  // Ceiling inside: planks on joists, with beams across. (The leaves of the trapdoor in it are in attic.js.)
  plates(b, level, 'boards', [-OUT_X, OUT_X, -OUT_Z, OUT_Z], H, ATTIC.floor, CEILING, [HATCH.pit]);
  plates(b, level, 'boards', HATCH.pit, H, H + HATCH.thick, CEILING, HATCH.leaves.flat());
  for (const x of BEAMS) {
    b.add('log', box(0.16, 0.2, 2 * IN_Z, 1), xform([x, H - 0.1, 0]), 0.65);
    level.solidBox([0.16, 0.2, 2 * IN_Z], xform([x, H - 0.1, 0]));
  }
}

/**
 * Boards laid flat, from y0 up to y1, over a rectangle [x0, x1, z0, z1] with holes in it. Their grain goes on
 * from one piece to the next (and to whatever else is cut from the same boards with projectUV).
 */
function plates(b, level, key, whole, y0, y1, shade, holes = [], tile = 1.2) {
  for (const [x0, x1, z0, z1] of cutOut(whole, holes)) {
    b.add(key, plate([x0, x1, z0, z1], y0, y1, tile), null, shade);
    level.solidBox([x1 - x0, y1 - y0, z1 - z0], xform([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]));
  }
}

/** One such piece. */
export function plate([x0, x1, z0, z1], y0, y1, tile = 1.2) {
  return projectUV(box(x1 - x0, y1 - y0, z1 - z0, tile).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), tile);
}

// ---------- porch ----------

export function buildPorch(b, level) {
  const { z0, z1, x0, x1, top, postZ, posts, gap } = PORCH, S = solids(b, level);
  // Deck on a log sill.
  b.add('floor', box(x1 - x0, top, z1 - z0, 1.2), xform([0, top / 2, (z0 + z1) / 2]), 0.7);
  level.addCollider(new BoxCollider(new THREE.Vector3(0, top / 2, (z0 + z1) / 2), new THREE.Vector3((x1 - x0) / 2, top / 2, (z1 - z0) / 2)));
  b.add('trim', box(x1 - x0, top + 0.005, 0.05, 0.6), xform([0, (top + 0.005) / 2, z1 - 0.025]), 0.45);
  // Posts, a beam, and the tin roof sloping off the wall.
  const { in: roofIn, out: roofOut, z1: zEdge } = PORCH_ROOF, roofY = porchUnderY;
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
    for (const y of [0.92, 0.25]) S.box('trim', [0.06, 0.06, len], xform([(xa + xb) / 2, y, (za + zb) / 2], [0, yaw, 0]), 0.55);
    for (let t = 0.12; t < len - 0.05; t += 0.18) {
      const x = xa + (xb - xa) * t / len, z = za + (zb - za) * t / len;
      S.box('trim', [0.035, 0.64, 0.035], xform([x, 0.585, z], [0, 0, jitter(0.03)]), 0.5);
    }
  };
  posts.forEach((x, i) => { if (i && x !== gap[1]) rail(posts[i - 1], postZ, x, postZ); });
  for (const x of [posts[0], posts[posts.length - 1]]) rail(x, z0 + 0.05, x, postZ);
  // A step down in front of the door.
  S.box('boards', [1.3, 0.04, 0.35], xform([PORCH.stepX, 0.02, z1 + 0.2]), 0.6, 1.2);

  // Rocking chair at the far end, and a bucket.
  const chair = xform([x0 + 1.1, top, z0 + 0.8], [0, 0.5, 0]), C = solids(b, level, chair);
  for (const s of [-1, 1]) {
    // The runners: an arc, made solid as a string of short round lengths.
    const runner = new THREE.TorusGeometry(0.55, 0.02, 4, 10, 1.1).rotateZ(-Math.PI / 2 - 0.55).rotateY(Math.PI / 2);
    b.add('plank', runner, chair.clone().multiply(xform([s * 0.22, 0.56, 0])), 0.5);
    const arc = Array.from({ length: 6 }, (_, i) => { const a = -Math.PI / 2 - 0.55 + 1.1 * i / 5; return [s * 0.22, 0.56 + 0.55 * Math.sin(a), -0.55 * Math.cos(a)]; });
    for (let i = 0; i < 5; i++) level.solidPost(arc[i], arc[i + 1], 0.02, 0.02, { matrix: chair, thin: true });
    for (const z of [-0.18, 0.18]) C.box('plank', [0.04, 0.42, 0.04], xform([s * 0.22, 0.23, z]), 0.55, 0.5);
    C.box('plank', [0.04, 0.6, 0.04], xform([s * 0.22, 0.72, -0.24], [-0.18, 0, 0]), 0.55, 0.5);
  }
  C.box('plank', [0.5, 0.04, 0.45], xform([0, 0.44, 0]), 0.6, 0.5);
  C.box('plank', [0.46, 0.45, 0.03], xform([0, 0.78, -0.26], [-0.18, 0, 0]), 0.6, 0.5);
  const bx = x1 - 0.98;
  level.solidPost([bx, top, z0 + 0.35], [bx, top + 0.28, z0 + 0.35], 0.12, 0.15);
  const bucket = new THREE.CylinderGeometry(0.15, 0.12, 0.28, 10, 1, true);
  b.add('paint', bucket, xform([bx, top + 0.14, z0 + 0.35]), 0x4a4d50);
  b.add('paint', new THREE.CircleGeometry(0.12, 10).rotateX(-Math.PI / 2), xform([bx, top + 0.005, z0 + 0.35]), 0x1a1a1a);
  // A lantern hanging by the door; it glows while the power is on.
  const lx = DOOR_X + 0.9, ly = 1.9, hook = roofY(z0 + 0.45) - 0.02;
  b.add('paint', new THREE.CylinderGeometry(0.004, 0.004, hook - ly - 0.1, 3), xform([lx, (hook + ly + 0.1) / 2, z0 + 0.45]), 0x222222);
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.16, 8), new THREE.MeshBasicMaterial({ color: 0xffc070 }));
  lantern.position.set(lx, ly, z0 + 0.45);
  S.box('paint', [0.14, 0.03, 0.14], xform([lx, ly + 0.1, z0 + 0.45]), 0x2a2a2a, 0.2);
  S.box('paint', [0.15, 0.03, 0.15], xform([lx, ly - 0.095, z0 + 0.45]), 0x2a2a2a, 0.2);
  level.solidPost([lx, ly - 0.08, z0 + 0.45], [lx, ly + 0.08, z0 + 0.45], 0.055, 0.05, { thin: true });
  return { lantern, top };
}

// ---------- outside ----------

export function buildYard(b, level) {
  // Bare dirt all round the cabin, but not under it, with an uneven edge. (The ground itself comes with the woods.)
  const span = (from, to, n) => Array.from({ length: n + 1 }, (_, i) => from + (to - from) * i / n);
  const wx = OUT_X - 0.15, wz = OUT_Z - 0.15; // just under the walls
  const xs = [-OUT_X - 1.3, ...span(-wx, wx, 8), OUT_X + 1.3], zs = [-OUT_Z - 1.5, ...span(-wz, wz, 7), OUT_Z + 1.4, OUT_Z + 2.7];
  const at = zs.map((z, j) => xs.map((x, i) => {
    const edge = i === 0 || j === 0 || i === xs.length - 1 || j === zs.length - 1;
    return edge ? [x * (0.93 + rnd() * 0.19), 0.002, z * (0.93 + rnd() * 0.15)] : [x, 0.002, z];
  })), corners = [];
  for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < xs.length - 1; i++) {
    if (i > 0 && i < 9 && j > 0 && j < 8) continue;
    const a = at[j][i], c = at[j + 1][i], d = at[j][i + 1], e = at[j + 1][i + 1];
    corners.push(a, c, d, d, c, e);
  }
  const apron = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(corners.flat(), 3));
  b.add('dirt', projectUV(apron, 1.5), null, 0.8);
  // And a worn path from the porch out to the trees.
  for (let i = 0; i < 7; i++) {
    const g = new THREE.CircleGeometry(0.55 + rnd() * 0.2, 9).rotateX(-Math.PI / 2).scale(1, 1, 1.9);
    g.rotateY(jitter(0.3)).translate(PORCH.stepX + jitter(0.4), 0.003, OUT_Z + 2.6 + i * 1.5);
    b.add('dirt', projectUV(g, 1.5), null, 0.75 + rnd() * 0.1);
  }
  // Flat stones under the corners.
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const g = rock(0.32, { detail: 0, rough: 0.2, seed: 50 + x * 3 + z, squash: 0.35 });
    g.applyMatrix4(xform([x * (OUT_X - 0.05), -0.03, z * (OUT_Z - 0.05)], [0, rnd() * 6, 0], [1.2, 1, 1.2]));
    b.add('rock', projectUV(g, 0.5), null, 1.1);
    level.solidGeometry(g);
  }

  // Stone chimney on the left gable, fed by the stove inside.
  const { x: cx, z: cz } = CHIMNEY;
  const stack = (w, h, d, y, x = cx) => {
    const g = box(w, h, d, 1);
    g.translate(x, y, cz);
    b.add('stone', projectUV(g, 1), null, 0.8);
    level.solidBox([w, h, d], xform([x, y, cz]));
  };
  stack(0.62, 2.1, 0.95, 1.05);
  stack(0.52, 0.25, 0.8, 2.2, cx + 0.02); // shoulder
  stack(0.46, CHIMNEY.top - 2.3, 0.62, CHIMNEY.top / 2 + 1.05, cx + 0.04);
  b.add('stone', projectUV(box(0.56, 0.08, 0.72, 1).translate(cx + 0.04, CHIMNEY.top - 0.06, cz), 1), null, 0.65);
  b.add('paint', box(0.26, 0.02, 0.36, 1), xform([cx + 0.04, CHIMNEY.top - 0.01, cz]), 0x0a0a0a);
  level.solidBox([0.56, 0.1, 0.72], xform([cx + 0.04, CHIMNEY.top - 0.05, cz]));

  // Firewood stacked under the eave along the right wall.
  const S = solids(b, level), fx = OUT_X + 0.32, fz = 1.05;
  for (let row = 0; row < 6; row++) {
    for (let i = 0; i < 9; i++) {
      const u = 0.13 + i * 0.165 + (row % 2) * 0.08, r = 0.065 + rnd() * 0.02;
      if (u > 1.63) continue;
      const len = 0.42 + rnd() * 0.06;
      S.log(r, len, xform([fx + jitter(0.03), 0.08 + row * 0.14, fz + u], [0, 0, Math.PI / 2]), 0.75 + rnd() * 0.25, 0.8 + rnd() * 0.2, { tile: 0.5, radial: 7 });
    }
  }
  for (const u of [0, 1.73]) S.box('log', [0.06, 0.95, 0.06], xform([fx, 0.47, fz + u]), 0.55, 1);
  level.solidBox([0.3, 0.74, 1.4], xform([fx, 0.4, fz + 0.85])); // and nobody sees through the pile
  // Chopping block with the axe still in it.
  const block = log(0.27, 0.5, { tile: 0.6, radial: 10, rTop: 0.25 }), [ax, az] = BLOCK;
  b.addLog('firewood', 'logEnd', block, xform([ax, 0.25, az]), 0.8);
  level.solidPost([ax, 0, az], [ax, 0.5, az], 0.265, 0.245);
  const haft = [[ax - 0.02, 0.52, az + 0.03], [ax + 0.18, 1.02, az + 0.2]], head = xform([ax - 0.02, 0.52, az + 0.01], [0.6, 0.2, 0.3]), h = between(...haft);
  b.add('plank', new THREE.CylinderGeometry(0.018, 0.022, h.length, 6), h.matrix, 0.6);
  b.add('paint', box(0.03, 0.12, 0.17, 0.2), head, 0x3a3c3e);
  level.solidPost(...haft, 0.022, 0.018, { thin: true });
  level.solidBox([0.03, 0.12, 0.17], head, { thin: true });

  // Rain barrel at the back corner.
  const barrel = log(0.3, 0.85, { tile: 0.8, radial: 12, rTop: 0.29 }), [rx, rz] = BARREL;
  b.add('boards', barrel.side, xform([rx, 0.425, rz]), 0.55);
  b.add('paint', new THREE.CircleGeometry(0.28, 12).rotateX(-Math.PI / 2), xform([rx, 0.8, rz]), 0x0b0f12);
  for (const y of [0.15, 0.7]) b.add('paint', new THREE.CylinderGeometry(0.31, 0.31, 0.04, 12, 1, true), xform([rx, y, rz]), 0x3a3634);
  level.solidPost([rx, 0, rz], [rx, 0.85, rz], 0.305, 0.295);
}

// ---------- inside ----------

/** The table: where it stands, and the matrix that places things on it (its front faces the room). */
export const TABLE = (() => {
  const x = IN_X - 0.4, z = -1.9;
  return { x, z, y: 0.75, matrix: xform([x, 0, z], [0, -Math.PI / 2, 0]) };
})();

export function buildInterior(b, level) {
  const F = FLOOR, S = solids(b, level);
  plates(b, level, 'floor', [-IN_X - 0.01, IN_X + 0.01, -IN_Z - 0.01, IN_Z + 0.01], 0, F, 0.85, [[STAIRS.x0, STAIRS.x1, STAIRS.z0, STAIRS.z1]]);
  // Rag rug before the hearth (fringe cut out by the texture's alpha).
  const rug = new THREE.PlaneGeometry(1.35, 2.0).rotateX(-Math.PI / 2).rotateY(0.07);
  b.add('rug', rug, xform([-3.02, F + 0.012, STOVE.z - 0.1]), 0.85);

  // The table stands against the right wall, clear of the window and the doors, with the note,
  // someone's last meal and a candle stub on it.
  const table = solids(b, level, TABLE.matrix), ty = TABLE.y;
  table.box('plank', [1.3, 0.06, 0.72], xform([0, ty - 0.03, 0]), 0.7, 1);
  for (const [dx, dz] of [[-0.56, -0.28], [0.56, -0.28], [-0.56, 0.28], [0.56, 0.28]]) table.box('plank', [0.07, ty - 0.06, 0.07], xform([dx, (ty - 0.06) / 2 + F * 0.5, dz]), 0.6);
  for (const dz of [-0.28, 0.28]) table.box('plank', [1.05, 0.08, 0.03], xform([0, ty - 0.12, dz]), 0.55);
  table.box('plank', [0.03, 0.06, 0.5], xform([0, 0.18, 0]), 0.5);
  const thing = (r, rTop, h, dx, dz, color, sides = 10) => table.round('paint', r, rTop, h, xform([dx, ty + h / 2, dz]), color, sides);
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
    const C = solids(b, level, g.matrixWorld), piece = (size, pos, shade) => C.box('plank', size, xform(pos), shade);
    piece([0.42, 0.04, 0.4], [0, 0.45, 0], 0.65);
    for (const [dx, dz] of [[-0.18, -0.17], [0.18, -0.17], [-0.18, 0.17], [0.18, 0.17]]) piece([0.035, 0.45, 0.035], [dx, 0.225, dz], 0.6);
    for (const dx of [-0.18, 0.18]) piece([0.035, 0.5, 0.035], [dx, 0.7, -0.18], 0.6);
    for (const y of [0.68, 0.86]) piece([0.38, 0.06, 0.025], [0, y, -0.185], 0.6);
  };
  chair(TABLE.x - 0.63, TABLE.z + 0.34, Math.PI / 2 + 0.3, false);
  chair(2.45, -1.35, 1.1, true);

  // A brick hearth against the chimney wall, for the stove (stove.js).
  const sz = STOVE.z;
  b.add('brick', projectUV(box(1.0, 0.05, 1.05, 1).translate(-IN_X + 0.5, F + 0.025, sz), 1), null, 0.75);
  b.add('brick', projectUV(box(0.06, 1.3, 1.05, 1).translate(-IN_X + 0.03, F + 0.65, sz), 1), null, 0.7);
  level.solidBox([1.0, 0.05, 1.05], xform([-IN_X + 0.5, F + 0.025, sz]));
  level.solidBox([0.06, 1.3, 1.05], xform([-IN_X + 0.03, F + 0.65, sz]));
  // Firewood box by the stove, right against the logs of the wall (a hand gets stuck in a gap).
  S.box('plank', [0.42, 0.3, 0.36], xform([-IN_X + 0.21, F + 0.15, sz + 0.71]), 0.6, 0.6, { thin: false });
  for (let i = 0; i < 5; i++) S.log(0.05, 0.4, xform([-IN_X + 0.24 + jitter(0.06), F + 0.33 + (i % 2) * 0.05, sz + 0.61 + i * 0.05], [0, jitter(0.3), Math.PI / 2]), 0.85, 0.85, { tile: 0.5, radial: 6 });

  // Bed in the front-right corner: frame, thin mattress, a grimy blanket half off it.
  const { x: bx, z: bz } = BED;
  // Open underneath, for whatever hides there.
  for (const [dx, dz, hh] of [[-0.38, -0.85, 0.55], [0.38, -0.85, 0.55], [-0.38, 0.85, 0.85], [0.38, 0.85, 0.85]]) S.box('plank', [0.07, hh, 0.07], xform([bx + dx, F + hh / 2, bz + dz]), 0.6);
  for (const dx of [-0.38, 0.38]) S.box('plank', [0.05, 0.14, 1.7], xform([bx + dx, F + 0.32, bz]), 0.55);
  S.box('plank', [0.76, 0.16, 0.04], xform([bx, F + 0.62, bz + 0.85]), 0.55);
  S.box('fabric', [0.72, 0.12, 1.66], xform([bx, F + 0.45, bz]), 0xc8bea4, 0.6, { thin: false });
  S.box('fabric', [0.5, 0.1, 0.3], xform([bx, F + 0.56, bz + 0.62], [0.1, 0, 0]), 0xe2dac6, 0.5);
  S.box('fabric', [0.8, 0.05, 1.0], xform([bx - 0.02, F + 0.535, bz - 0.25], [0, 0.08, -0.04]), 0xa8584a);
  S.box('fabric', [0.04, 0.36, 0.8], xform([bx - 0.43, F + 0.36, bz - 0.3], [0, 0.08, 0.12]), 0xa8584a);

  // Shelves on the back wall between the door and the window: jars, cans, books, a radio.
  const shx = 0, shz = -IN_Z + 0.16;
  for (const dx of [-0.66, 0.66]) S.box('plank', [0.035, 1.95, 0.3], xform([shx + dx, F + 0.975, shz]), 0.55);
  for (const y of [0.3, 0.8, 1.3, 1.8]) S.box('plank', [1.36, 0.035, 0.3], xform([shx, F + y, shz]), 0.6);
  const jarColors = [0x7a6a2a, 0x3a5a3a, 0x8a5a2a, 0x5a3a2a, 0x9a9a7a];
  let k = 0;
  for (const y of [0.3, 0.8, 1.3, 1.8]) {
    let x = shx - 0.6;
    while (x < shx + 0.55) {
      const kind = (k * 7 + Math.floor(y * 10)) % 5;
      if (kind < 2) { // jar
        const r = 0.045 + rnd() * 0.02, h = 0.12 + rnd() * 0.08;
        const z = shz + jitter(0.04);
        S.round('paint', r, r, h, xform([x + r, F + y + 0.018 + h / 2, z]), jarColors[k % 5]);
        S.round('paint', r * 0.8, r * 0.8, 0.02, xform([x + r, F + y + 0.028 + h, z]), 0x6a6a6a);
        x += r * 2 + 0.03;
      } else if (kind < 4) { // books, leaning
        for (let i = 0; i < 3 + (k % 3); i++) {
          const w = 0.03 + rnd() * 0.025, h = 0.17 + rnd() * 0.07;
          S.box('paint', [w, h, 0.17], xform([x + w / 2, F + y + 0.018 + h / 2, shz], [0, 0, i === 0 ? 0.25 : 0]), [0x4a2a20, 0x2a3a4a, 0x3a3a2a, 0x5a4a30][i % 4], 0.3);
          x += w + 0.003;
        }
        x += 0.05;
      } else { // cans
        S.round('paint', 0.035, 0.035, 0.11, xform([x + 0.04, F + y + 0.073, shz]), 0x8a8a8a);
        S.round('paint', 0.035, 0.035, 0.11, xform([x + 0.12, F + y + 0.073, shz]), 0x7a2a20);
        x += 0.2;
      }
      k++;
    }
  }
  S.box('paint', [0.3, 0.18, 0.14], xform([shx + 0.35, F + 1.83 + 0.09, shz]), 0x3a2a1a, 0.3); // radio
  b.add('paint', new THREE.CircleGeometry(0.05, 10), xform([shx + 0.28, F + 1.92, shz + 0.071]), 0x9a8a6a);

  // Coat pegs over the head of the bed, with a coat and a hat. (The switch goes between them and the door: cabin.js.)
  const peg = BED.x - 0.15;
  S.box('plank', [0.7, 0.07, 0.03], xform([peg, 1.62, IN_Z - 0.02]), 0.55);
  for (const x of [-0.25, 0, 0.25]) S.round('plank', 0.012, 0.012, 0.09, xform([peg + x, 1.62, IN_Z - 0.06], [Math.PI / 2 - 0.3, 0, 0]), 0.5, 5);
  S.box('fabric', [0.4, 0.8, 0.12], xform([peg - 0.23, 1.16, IN_Z - 0.1], [0.08, 0, 0.04]), 0x7a6a50, 0.6, { thin: false });
  S.box('fabric', [0.46, 0.14, 0.16], xform([peg - 0.23, 1.55, IN_Z - 0.1], [0, 0, 0.04]), 0x7a6a50);
  S.round('fabric', 0.12, 0.1, 0.12, xform([peg + 0.25, 1.62, IN_Z - 0.13]), 0x4a3a2a, 10);
  S.round('fabric', 0.17, 0.17, 0.015, xform([peg + 0.25, 1.56, IN_Z - 0.13]), 0x4a3a2a, 12);
  // Antlers over the inside of the front door.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const a = between([DOOR_X + s * 0.04, 2.31, IN_Z - 0.05], [DOOR_X + s * (0.18 + i * 0.07), 2.44 + i * 0.05, IN_Z - 0.1 - i * 0.02]);
      S.round('paint', 0.015, 0.008, a.length, a.matrix, 0xcfc4a8, 4);
    }
  }
  S.box('plank', [0.16, 0.12, 0.03], xform([DOOR_X, 2.3, IN_Z - 0.02]), 0.55, 0.5);
  buildMoreFurniture(b, level);
}

/** The rest of what stands along the walls. It all goes right down to the floor and right up to the logs: no gaps for a hand to get stuck in. */
function buildMoreFurniture(b, level) {
  const F = FLOOR, dark = 0x3b2a1c;
  // An old armchair in the corner by the stove, turned to the fire, its stuffing coming out.
  const A = solids(b, level, xform([-3.86, F, 3.24], [0, Math.PI * 0.79, 0])), cloth = 0x55603f, solid = { thin: false };
  A.box('fabric', [0.52, 0.4, 0.6], xform([0, 0.2, 0.04]), 0x3e472f, 0.6, solid);
  A.box('fabric', [0.5, 0.1, 0.56], xform([0, 0.43, 0.06], [0.05, 0, 0]), cloth, 0.5, solid);
  A.box('fabric', [0.76, 0.92, 0.17], xform([0, 0.46, -0.3], [-0.13, 0, 0]), cloth, 0.6, solid);
  for (const s of [-1, 1]) {
    A.box('fabric', [0.15, 0.56, 0.66], xform([s * 0.32, 0.28, 0.02]), cloth, 0.6, solid);
    A.box('fabric', [0.18, 0.09, 0.68], xform([s * 0.32, 0.585, 0.03], [0.03, 0, s * 0.05]), 0x4b5538, 0.4, solid);
  }
  for (const [x, y, z, r] of [[0.08, 0.485, 0.12, 0.4], [-0.33, 0.632, 0.25, 0.9]]) b.add('fabric', new THREE.CircleGeometry(0.07, 6).rotateX(-Math.PI / 2).scale(1.5, 1, 0.8), A.at([x, y, z], [0.05, r, 0]), 0xe6dfc9);
  b.add('fabric', new THREE.PlaneGeometry(0.5, 0.62, 3, 3), A.at([0.1, 0.72, -0.205], [-0.13, 0, 0.12]), 0x7d3f33); // a blanket thrown over the back

  // A sideboard on the front wall, between the window and the door.
  const D = solids(b, level, xform([-0.55, F, IN_Z - 0.21], [0, Math.PI, 0]));
  D.box('plank', [1.26, 0.8, 0.4], xform([0, 0.4, 0]), 0.42, 0.8, solid);
  D.box('plank', [1.34, 0.045, 0.44], xform([0, 0.82, 0.01]), 0.62, 0.8, solid);
  for (const s of [-1, 0, 1]) {
    for (const [y, h] of [[0.68, 0.16], [0.32, 0.46]]) {
      D.box('plank', [0.38, h, 0.018], xform([s * 0.41, y, 0.207]), 0.55, 0.6);
      D.round('iron', 0.014, 0.014, 0.03, xform([s * 0.41 + (h > 0.2 ? 0.14 * (s || 1) : 0), y + (h > 0.2 ? 0.1 : 0), 0.225], [Math.PI / 2, 0, 0]), 0x6b5a38, 6);
    }
  }
  const on = 0.8425;
  D.round('paint', 0.15, 0.21, 0.1, xform([0.34, on + 0.05, 0.01]), 0xb9bcb4, 12, solid); // an enamel basin
  b.add('paint', new THREE.CircleGeometry(0.19, 12).rotateX(-Math.PI / 2), D.at([0.34, on + 0.101, 0.01]), 0x4d3326); // (what's in it has dried)
  D.round('paint', 0.07, 0.05, 0.2, xform([-0.02, on + 0.1, -0.05]), 0x9aa39f, 10); // its jug
  D.round('paint', 0.075, 0.075, 0.03, xform([-0.42, on + 0.015, 0]), 0x3a3224, 10); // an oil lamp with no oil in it
  D.round('paint', 0.065, 0.03, 0.09, xform([-0.42, on + 0.075, 0]), 0x4a4330, 10);
  D.round('glass', 0.035, 0.028, 0.18, xform([-0.42, on + 0.21, 0]), 0xffffff, 8);
  D.round('paint', 0.03, 0.03, 0.09, xform([-0.24, on + 0.045, 0.1]), 0x5a2a1a, 8); // pill bottles
  D.round('paint', 0.024, 0.024, 0.07, xform([-0.17, on + 0.035, 0.06]), 0x6a3018, 8);

  // A tall cupboard in the back right corner. Its doors are nailed shut.
  const cw = 0.9, cd = 0.5, C = solids(b, level, xform([IN_X - cw / 2, F, -IN_Z + cd / 2]));
  C.box('plank', [cw, 1.95, cd], xform([0, 0.975, 0]), 0.4, 0.9, solid);
  C.box('plank', [cw, 0.06, cd + 0.05], xform([0, 1.98, 0.025]), 0.55, 0.9, solid);
  for (const s of [-1, 1]) {
    C.box('boards', [cw / 2 - 0.05, 1.76, 0.02], xform([s * (cw / 4 - 0.01), 0.98, cd / 2 + 0.01]), 0.62, 1.2);
    C.round('iron', 0.016, 0.016, 0.035, xform([s * 0.05, 1.02, cd / 2 + 0.035], [Math.PI / 2, 0, 0]), 0x3a3633, 6);
  }
  for (const [y, tilt] of [[1.4, 0.1], [0.62, -0.13]]) C.box('boards', [0.82, 0.13, 0.024], xform([0, y, cd / 2 + 0.032], [0, 0, tilt]), 0.85, 0.7);

  // A trunk at the foot of the bed.
  const K = solids(b, level, xform([BED.x, F, BED.z - 1.115]));
  K.box('plank', [0.8, 0.32, 0.44], xform([0, 0.16, 0]), dark, 0.8, solid);
  K.box('plank', [0.84, 0.1, 0.46], xform([0, 0.37, 0]), 0x4a3524, 0.8, solid);
  for (const x of [-0.27, 0.27]) K.box('iron', [0.05, 0.43, 0.475], xform([x, 0.215, 0]), 0x2b2724, 0.5);
  K.box('iron', [0.09, 0.11, 0.02], xform([0, 0.31, -0.23]), 0x54462c, 0.5);

  // A bench by the front door, for pulling boots on, with a pair still under it, and a saw on the wall above.
  const N = solids(b, level, xform([3.0, F, IN_Z - 0.18]));
  N.box('plank', [1.3, 0.05, 0.36], xform([0, 0.435, 0]), 0.6, 0.8, solid);
  for (const s of [-1, 1]) N.box('plank', [0.05, 0.41, 0.34], xform([s * 0.58, 0.205, 0]), 0.5, 0.6, solid);
  N.box('plank', [1.11, 0.41, 0.03], xform([0, 0.205, 0.155]), 0.38, 0.8, solid);
  for (const [x, yaw] of [[-0.2, 0.15], [-0.05, -0.1]]) {
    const at = xform([x, 0, -0.02], [0, yaw, 0]), boot = solids(b, level, N.at([0, 0, 0]).multiply(at));
    boot.box('paint', [0.1, 0.09, 0.27], xform([0, 0.045, -0.02]), 0x1d1712, 0.3);
    boot.round('paint', 0.052, 0.058, 0.2, xform([0, 0.18, 0.055]), 0x231b15, 8);
  }
  const blade = new THREE.Shape([[-0.62, 0.04], [0.62, 0.04], [0.62, -0.02], ...Array.from({ length: 25 }, (_, i) => [0.6 - i * 0.05, i % 2 ? -0.075 : -0.05]), [-0.62, -0.02]].map(([x, y]) => new THREE.Vector2(x, y)));
  const saw = new THREE.ExtrudeGeometry(blade, { depth: 0.006, bevelEnabled: false });
  b.add('paint', saw, xform([3.0, 1.74, IN_Z - 0.016], [0, 0, 0.03]), 0x4a3a30);
  level.solidBox([1.24, 0.1, 0.012], xform([3.0, 1.73, IN_Z - 0.012], [0, 0, 0.03]), { thin: true });
  for (const s of [-1, 1]) level.solidPost(...grip(b, [3.0 + s * 0.6, 1.71 + s * 0.02, IN_Z - 0.022]), 0.016, 0.016, { thin: true });

  // A picture hung crooked over the sideboard, its glass gone.
  const P = solids(b, level, xform([-0.55, 1.62, IN_Z - 0.015], [0, Math.PI, 0.07]));
  for (const s of [-1, 1]) { P.box('trim', [0.62, 0.05, 0.03], xform([0, s * 0.205, 0]), 0.5, 0.5); P.box('trim', [0.05, 0.36, 0.03], xform([s * 0.285, 0, 0]), 0.5, 0.5); }
}

/** One of the handles of the two-man saw on the wall: returns its ends. */
function grip(b, [x, y, z]) {
  const ends = [[x, y - 0.06, z], [x, y + 0.11, z]], g = between(...ends);
  b.add('plank', new THREE.CylinderGeometry(0.016, 0.016, g.length, 6), g.matrix, 0.6);
  return ends;
}

/** A curtain pair and rod for a window (inside face). */
export function curtains(b, level, e) {
  const inward = e.normal.clone().multiplyScalar(-1);
  const along = e.along;
  const base = e.center.clone().addScaledVector(inward, R + 0.1);
  const rodY = (e.top ?? e.center.y + 0.4) + 0.14;
  const rod = base.clone().setY(rodY);
  const yaw = Math.atan2(along.x, along.z);
  solids(b, level).round('paint', 0.01, 0.01, e.width + 1, xform(rod.toArray(), [0, yaw - Math.PI / 2, Math.PI / 2]), 0x2a2a2a, 5); // the cloth itself gives way
  for (const s of [-1, 1]) {
    const p = rod.clone().addScaledVector(along, s * (e.width / 2 + 0.31)).setY(rodY - 0.52); // clear of the ends of the boards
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
    for (const line of ['Board every window before dark.', 'Two nails or it won\u2019t hold.', 'If it opens the door, shove it shut.', 'If you hear me outside, it isn\u2019t me.', 'Whatever happens,', "DON'T OPEN THE DOOR."]) {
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
  cal.position.set(-3.2, 1.5, -IN_Z + 0.004);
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
  photo.position.set(IN_X - 0.002, 1.6, 1.5);
  photo.rotation.y = -Math.PI / 2;
  photo.rotation.z = 0.04;
  group.add(photo);
}

export { OUT_X, OUT_Z, IN_X, IN_Z };
