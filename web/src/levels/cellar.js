// The cellar: a very small room under the back left corner of the cabin, down one short, steep flight of stairs.
// Field stone, a dirt floor, one bulb that runs off the generator like the lamps upstairs, and the freezer (freezer.js).
// Monsters that get into the cabin find their way down here too.
import * as THREE from 'three';
import { box, projectUV, xform, seeded, solids } from './build.js';
import { FLOOR, IN_X, STAIRS } from './cabin-build.js';

/** The room itself, and how low its floor is. The foot of the stairs is beside it, on the left. */
export const CELLAR = { x0: -3.7, x1: -1.4, z0: -3.75, z1: -1.35, floor: -2.2 };
const DOORWAY = -2.75;     // the way in from there goes from the back wall to here (z)
const RISERS = 11, UP = (FLOOR - CELLAR.floor) / RISERS, DEEP = (STAIRS.z1 - STAIRS.z0) / (RISERS - 1); // one step
const WALL = 0.55;         // how high the wall of planks round the opening in the floor is
/** What the ground has to be cut away for: [x0, x1, z0, z1]. */
export const CELLAR_HOLE = [STAIRS.x0 - 0.2, CELLAR.x1 + 0.15, CELLAR.z0 - 0.12, STAIRS.z1 + 0.1];
/** The way down for whoever walks: just before the first step, and just past the last (for Storeys in nav.js). */
export const FLIGHT = [{ x: (STAIRS.x0 + STAIRS.x1) / 2, z: STAIRS.z1 + 0.4 }, { x: (STAIRS.x0 + STAIRS.x1) / 2, z: (CELLAR.z0 + STAIRS.z0) / 2 }];

const over = ({ x0, x1, z0, z1 }, x, z, spare = 0) => x > x0 - spare && x < x1 + spare && z > z0 - spare && z < z1 + spare;
/** Is this over (or on) the stairs? */
export const onStairs = (x, z, spare = 0) => over(STAIRS, x, z, spare);
/** On which floor somebody is: 'stairs', 'lower' or 'upper'. */
export const storeyOf = (p) => (onStairs(p.x, p.z) ? 'stairs' : p.y < 0 ? 'lower' : 'upper');

/** How high the cellar's floor or its stairs are here. null: there's only the cabin's own floor. */
export function cellarGround(x, z, y, walking) {
  if (onStairs(x, z)) {
    const down = (STAIRS.z1 - z) / DEEP;
    return FLOOR - UP * (walking ? down + 0.5 : Math.floor(down) + 1);
  }
  return y < 0 && over({ ...CELLAR, x0: STAIRS.x0 }, x, z) ? CELLAR.floor : null;
}

/** The steps, as something on all fours has them that's on its way up or down (climber.js). */
export const STEPS = {
  /** Metres up for every one toward +z under something here that reaches so far ahead and behind. 0: it's level here. */
  steep({ x, y, z }, reach) {
    if (x < STAIRS.x0 || x > STAIRS.x1 || (z < STAIRS.z0 && y > CELLAR.floor / 2)) return 0;
    const high = (at) => -UP * THREE.MathUtils.clamp((STAIRS.z1 - at) / DEEP + 0.5, 0, RISERS);
    return (high(z + reach) - high(z - reach)) / (2 * reach);
  },
  /** How high a hand or a foot is there: on one of them, or on the floor at either end. */
  on: (z) => FLOOR - UP * THREE.MathUtils.clamp(Math.floor((STAIRS.z1 - z) / DEEP) + 1, 0, RISERS),
};

/** Whoever is down there, or on the stairs, comes up against the walls (p is moved): `room` metres off them. */
export function keepInCellar(p, room = 0.25) {
  if (p.y > -0.15 || p.z > STAIRS.z1) return; // up in the cabin
  const within = (v, a, b) => Math.max(a + room, Math.min(b - room, v));
  if (p.z > STAIRS.z0 && p.y > CELLAR.floor + 0.2) { p.x = within(p.x, STAIRS.x0, STAIRS.x1); return; }
  p.z = within(p.z, CELLAR.z0, CELLAR.z1);
  p.x = within(p.x, p.z > DOORWAY ? CELLAR.x0 : STAIRS.x0, CELLAR.x1);
}

export class Cellar {
  constructor(level, b) {
    this.level = level;
    this._stairs(b);
    this._room(b);
    this._things(b);
    // One bulb on a cord. Its light is one of the two lamps upstairs, lent out while you're down here (cabin.js setLamps).
    const at = this.lightPos = new THREE.Vector3(-2.72, -0.42, -2.5);
    b.add('paint', new THREE.CylinderGeometry(0.005, 0.005, 0.25, 3), xform([at.x, -0.125, at.z]), 0x141414);
    solids(b, level).round('paint', 0.022, 0.018, 0.05, xform([at.x, -0.27, at.z]), 0x1e1e1e, 6);
    this.bulb = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), level.mats.lampOff);
    this.bulb.position.copy(at).y += 0.1;
    level.group.add(this.bulb);
  }

  /** How far down somebody's eyes are: 0 up in the cabin, 1 as soon as they are under its floor. */
  depth(eye) { return storeyOf(eye) === 'upper' ? 0 : THREE.MathUtils.clamp((0.45 - eye.y) / 0.55, 0, 1); }

  _stairs(b) {
    const { level } = this, { x0, x1, z0, z1 } = STAIRS, wide = x1 - x0, x = (x0 + x1) / 2;
    for (let k = 1; k < RISERS; k++) {
      const top = FLOOR - UP * k, from = z1 - DEEP * (k - 1), to = from - DEEP, shade = 0.62 + 0.13 * ((k * 5) % 3);
      b.add('plank', box(wide, 0.04, DEEP + 0.02, 0.9), xform([x, top - 0.02, (from + to) / 2 - 0.01]), shade);
      b.add('boards', box(wide, UP - 0.04, 0.02, 1.2), xform([x, top - 0.04 - (UP - 0.04) / 2, to + 0.01]), 0.42);
      level.solidBox([wide, top - CELLAR.floor, DEEP], xform([x, (top + CELLAR.floor) / 2, (from + to) / 2]));
    }
    b.add('boards', box(wide, UP - 0.05, 0.02, 1.2), xform([x, -(UP - 0.05) / 2, z1 + 0.01]), 0.42);
    // The wall round the opening, on the side of the room and at the back: solid planks (a hand gets stuck in a railing), and a post at each corner.
    const S = solids(b, level), solid = { thin: false }, t = 0.05;
    const side = [t, WALL, z1 - z0 + t], back = [x1 + IN_X, WALL, t];
    S.box('boards', side, xform([x1 + t / 2, FLOOR + WALL / 2, (z0 - t + z1) / 2]), 0.62, 1.2, solid);
    S.box('boards', back, xform([(x1 - IN_X) / 2, FLOOR + WALL / 2, z0 - t / 2]), 0.62, 1.2, solid);
    S.box('trim', [0.1, 0.04, z1 - z0 + 0.1], xform([x1 + t / 2, FLOOR + WALL + 0.02, (z0 - t + z1) / 2]), 0.6, 0.6, solid);
    S.box('trim', [x1 + IN_X + 0.05, 0.04, 0.1], xform([(x1 - IN_X) / 2 + 0.025, FLOOR + WALL + 0.02, z0 - t / 2]), 0.6, 0.6, solid);
    for (const z of [z0 - t / 2, z1 - 0.02]) S.box('log', [0.1, WALL + 0.13, 0.1], xform([x1 + t / 2, FLOOR + (WALL + 0.13) / 2, z]), 0.55, 1, solid);
    // Its edges, and the beam that carries the floor over the foot of it.
    for (const [w, d, ex, ez] of [[wide, 0.06, x, z1 + 0.03], [0.05, z1 - z0, x0 - 0.025, (z0 + z1) / 2]]) b.add('trim', box(w, 0.012, d, 0.6), xform([ex, FLOOR + 0.004, ez]), 0.5);
    S.box('log', [wide + 0.15, 0.14, 0.1], xform([x + 0.075, -0.07, z0 - 0.05]), 0.5, 1, solid);
  }

  _room(b) {
    const { level } = this, { x0, x1, z0, z1, floor } = CELLAR, left = STAIRS.x0;
    // Field stone all round, as far up as the floorboards.
    const wall = (ax, bx, az, bz, shade) => {
      const size = [bx - ax, -floor + 0.2, bz - az], at = [(ax + bx) / 2, (floor - 0.2) / 2, (az + bz) / 2];
      b.add('stone', projectUV(box(...size, 1).translate(...at), 1), null, shade);
      level.solidBox(size, xform(at));
    };
    wall(left - 0.2, left, z0 - 0.12, STAIRS.z1 + 0.1, 0.5);      // along the stairs
    wall(left, x1 + 0.15, z0 - 0.12, z0, 0.46);                   // at the back
    wall(x1, x1 + 0.15, z0, z1 + 0.1, 0.5);                       // on the right
    wall(x0, x1, z1, z1 + 0.1, 0.46);                             // towards the front
    wall(STAIRS.x1, x0, DOORWAY, STAIRS.z1 + 0.1, 0.5);           // between the stairs and the room
    wall(left, STAIRS.x1, STAIRS.z1 + 0.02, STAIRS.z1 + 0.1, 0.4); // behind the first steps
    // Trodden dirt.
    const w = x1 - left, d = z1 - z0;
    b.add('dirt', projectUV(box(w, 0.2, d, 1.5).translate(left + w / 2, floor - 0.1, (z0 + z1) / 2), 1.5), null, 0.5);
    level.solidBox([w, 0.2, d], xform([left + w / 2, floor - 0.1, (z0 + z1) / 2]));
    // The joists under the floorboards, and the frame of the way in.
    const S = solids(b, level), beam = { thin: false };
    for (const x of [-3.1, -2.4, -1.7]) S.box('log', [0.08, 0.13, d], xform([x, -0.065, (z0 + z1) / 2]), 0.42, 1, beam);
    const post = x0 - 0.075;
    S.box('log', [0.17, 0.13, DOORWAY - z0 + 0.1], xform([post, -0.065, (z0 + DOORWAY) / 2 + 0.05]), 0.5, 1, beam);
    S.box('log', [0.18, -floor - 0.13, 0.1], xform([post, (floor - 0.13) / 2, DOORWAY - 0.05]), 0.55, 1, beam);
  }

  _things(b) {
    const { level } = this, { x0, x1, z1, floor } = CELLAR, S = solids(b, level), rnd = seeded(17);
    // Two shelves of preserves on the front wall, what's in them gone dark, from one side of the room to the other.
    const deep = 0.2, long = x1 - x0, sz = z1 - deep / 2;
    for (const y of [-1.5, -1.02]) {
      S.box('plank', [long, 0.035, deep], xform([(x0 + x1) / 2, y, sz]), 0.5);
      for (let x = x0 + 0.1; x < x1 - 0.12; x += 0.13 + rnd() * 0.09) {
        if (rnd() < 0.2) continue;
        const r = 0.043 + rnd() * 0.017, h = 0.13 + rnd() * 0.07, z = sz + (rnd() - 0.5) * 0.05, on = y + 0.0175;
        S.round('paint', r, r, h, xform([x, on + h / 2, z]), [0x3d3212, 0x2a2f1a, 0x4a1c14, 0x2f2018, 0x55492c][Math.floor(rnd() * 5)], 8);
        S.round('paint', r * 0.82, r * 0.82, 0.022, xform([x, on + h + 0.011, z]), 0x55524c, 8);
      }
    }
    // Sacks of potatoes under them, long since gone soft, slumped against the wall.
    for (const [x, r, h, yaw] of [[-3.4, 0.2, 0.47, 0.3], [-2.97, 0.22, 0.4, 1.9], [-2.56, 0.19, 0.5, 4]]) {
      const g = sack(r, h, rnd), m = xform([x, floor, z1 - r * 1.08], [0, yaw, 0]);
      b.add('fabric', g, m, 0xd8b888);
      level.solidGeometry(g, { matrix: m });
    }
  }
}

/** A burlap sack standing on y = 0, r wide and h high, its neck tied up and sagging to one side. */
function sack(r, h, rnd) {
  const profile = [[0, 0.86], [0.12, 1.02], [0.36, 1.05], [0.58, 0.9], [0.74, 0.56], [0.82, 0.2], [0.88, 0.17], [1, 0.42], [0.95, 0.02]];
  const g = new THREE.LatheGeometry(profile.map(([y, k]) => new THREE.Vector2(k * r, y * h)), 10), p = g.attributes.position;
  const lean = 0.35 + rnd() * 0.3, folds = Array.from({ length: 10 }, (_, i) => (i % 2 ? 1 : 0.86) + (rnd() - 0.5) * 0.12);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / h, k = 1 + (folds[Math.floor(i / profile.length) % 10] - 1) * (0.35 + y), sag = lean * r * Math.max(0, y - 0.35) ** 2;
    p.setXYZ(i, p.getX(i) * k + sag * 2, p.getY(i) - sag * 0.5, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
}
