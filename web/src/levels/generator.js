// The generator, and the wire that leads to it.
//
// The cabin's lights run off an old diesel set in a lean-to a good way out in the back woods. Its
// orange cable leaves the cabin through the back wall behind the breaker box and runs off between the
// trees, hung on low stakes with a band of reflective tape on each. Now and then the thing breaks down:
// then follow the wire to the end and pull down the lever (lever.js).
//
// The set, its control box, the drums and the lamp are a model (assets/props/generator.json), built in
// the lean-to's own space: the ground in the middle of it, its open side towards +Z.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { box, log, projectUV, between, xform, seeded } from './build.js';
import { BREAKERS, CLEARING, OUT_Z, PORCH, inYard } from './cabin-build.js';
import { CELL, DOCK_SIGN, HOLE, PATH_WIDE, lakePath, drownedTrees, inTheLake } from './lake-layout.js';
import { atTheEdge } from './lake-things.js';
import { CELLAR_HOLE } from './cellar.js';
import { Lever } from './lever.js';
import { loadProp } from '../models.js';
import { Smoke } from '../game/smoke.js';

/** Where the lean-to stands. Its open side (+Z before turning) faces back down the trail. */
export const GENERATOR = { x: 17.6, z: -56.3, yaw: -0.24, clearing: 5.2 };
/** Where the cable leaves the cabin: through the back wall behind the breaker box. */
export const WIRE_START = [BREAKERS.x, 1.15, -OUT_Z - 0.04];
/** The stakes it hangs on, from the cabin to the lean-to. */
export const STAKES = [
  [3.0, -6.6], [3.6, -10.0], [2.0, -14.6], [4.4, -18.9], [8.6, -21.4], [10.2, -26.0], [8.0, -30.4],
  [8.8, -35.2], [12.6, -38.4], [15.6, -42.4], [14.8, -47.2], [16.6, -51.6],
];
/** The way there on foot, beside the wire: [[x, z], ...] from the back of the cabin to the lever. */
export const TRAIL = [[BREAKERS.x, -OUT_Z - 0.27], ...STAKES, [17.9, -54.4]];
/** The woods all this is in (see layoutForest): kept off the yard, the lean-to and the trail to it, and the lake and the path there. The ground makes room for the lake and the cellar. */
export const WOODS = {
  radius: 120, seed: 7, clearing: CLEARING, exclude: (x, z, pad = 0.6) => inYard(x, z, pad) || inTheLake(x, z, pad),
  reserve: [...Array.from({ length: 8 }, (_, i) => [PORCH.stepX, PORCH.z1 + 1.2 + i * 1.5, 1.3]), [GENERATOR.x, GENERATOR.z, GENERATOR.clearing]],
  paths: [{ points: TRAIL, width: 2.6 }, { points: lakePath(PORCH), width: PATH_WIDE }],
  holes: [[...HOLE, CELL], CELLAR_HOLE], more: { ...drownedTrees(), ...atTheEdge() }, felled: [[...DOCK_SIGN, 2.4]],
};

const STAKE_H = 0.86, HOOK = 0.68; // the stakes' height, and how high the cable hangs on them

/** Where things are on the model (the same names in it): what the level is built round before it has loaded. */
export const PLACES = { Lever: [1.15, 0.8, 0.585], CableIn: [1.15, 0.488, 0.5], Bulb: [0.75, 2.07, 1.12], Smoke: [-0.36, 2.51, -0.32], Steam: [-1.1, 0.9, -0.15] };
const SPIN = 24;     // radians a second its flywheel turns
const NEEDLE = 1;    // radians from the middle of the green to the stop, with the power off

/** Points along the hanging cable between two spots, sagging in the middle. */
function hang(a, b, sag, n = 8) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t]);
  }
  return pts;
}

/** The cable, its stakes and the trodden trail beside it. Gives back where the tops of the stakes are. */
export function buildWire(b, level) {
  const rnd = seeded(77), tops = [];
  const cable = (pts, r = 0.015) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const s = between(pts[i], pts[i + 1]);
      b.add('cable', new THREE.CylinderGeometry(r, r, s.length + r, 5, 1, true), s.matrix, 0xe0661c);
    }
  };
  // In the cabin, out of the top of the breaker box and back through the wall.
  const bx = BREAKERS.x + 0.1, bz = BREAKERS.z;
  cable([[bx, 1.46, bz + 0.045], [bx, 1.525, bz + 0.043], [bx, 1.57, bz + 0.02], [bx, 1.59, bz - 0.07]], 0.0085);
  // Out of the wall through a junction box, down to the ground, then stake to stake.
  const [wx, wy, wz] = WIRE_START;
  b.add('paint', box(0.18, 0.22, 0.09, 1), xform([wx, wy, wz + 0.01]), 0x4a4d52);
  level.solidBox([0.18, 0.22, 0.09], xform([wx, wy, wz + 0.01]), { thin: true });
  const out = [wx, wy - 0.1, wz - 0.02];
  cable([out, [wx, 0.5, wz - 0.05], [wx - 0.04, 0.12, wz - 0.2], [wx - 0.1, 0.05, wz - 0.7]]);
  let from = [wx - 0.1, 0.05, wz - 0.7];
  STAKES.forEach(([x, z], i) => {
    const lean = [(rnd() - 0.5) * 0.16, 0, (rnd() - 0.5) * 0.16];
    const m = xform([x, 0, z], [lean[0], rnd() * 6, lean[2]]);
    const at = (p) => new THREE.Vector3(...p).applyMatrix4(m).toArray();
    const stake = log(0.032, STAKE_H + 0.1, { tile: 0.5, radial: 6, rTop: 0.028 });
    b.addLog('firewood', 'logEnd', stake, m.clone().multiply(xform([0, STAKE_H / 2 - 0.05, 0])), 0.8);
    b.add('tape', new THREE.CylinderGeometry(0.034, 0.034, 0.07, 6, 1, true), m.clone().multiply(xform([0, HOOK + 0.09, 0])), 0xffa23c);
    level.solidPost(at([0, -0.1, 0]), at([0, STAKE_H, 0]), 0.034, 0.03, { thin: true });
    tops.push(new THREE.Vector3(...at([0, STAKE_H, 0])));
    const hook = at([0.04, HOOK, 0]);
    cable(hang(from, hook, i === 0 ? 0.02 : 0.16 + rnd() * 0.16));
    from = hook;
  });
  // Down off the last stake, across the ground and up into the bottom of the control box.
  const end = new THREE.Vector3(...PLACES.CableIn).applyMatrix4(generatorMatrix()).toArray();
  const down = [from[0] + (end[0] - from[0]) * 0.3, 0.035, from[2] + (end[2] - from[2]) * 0.3];
  cable([from, [(from[0] + down[0]) / 2, 0.22, (from[2] + down[2]) / 2], down, [end[0] - 0.12, 0.035, end[2] + 0.3], [end[0] - 0.02, 0.05, end[2] + 0.06], [end[0], 0.14, end[2]], end]);

  // The trail: bare trodden earth beside the stakes, worn in an uneven line.
  let k = 0;
  for (let i = 0; i < TRAIL.length - 1; i++) {
    const [ax, az] = TRAIL[i], [bx, bz] = TRAIL[i + 1], len = Math.hypot(bx - ax, bz - az), yaw = Math.atan2(bx - ax, bz - az);
    for (let d = 0.4; d < len; d += 1.25) {
      const t = d / len, side = 0.5 + (rnd() - 0.5) * 0.35;
      const x = ax + (bx - ax) * t + Math.cos(yaw) * side, z = az + (bz - az) * t - Math.sin(yaw) * side;
      const g = new THREE.CircleGeometry(0.42 + rnd() * 0.18, 9).rotateX(-Math.PI / 2).scale(1, 1, 1.9);
      g.rotateY(yaw + (rnd() - 0.5) * 0.4).translate(x, 0.002 + (k++ % 5) * 0.0006, z);
      b.add('dirt', projectUV(g, 1.5), null, 0.72 + rnd() * 0.1);
    }
  }
  return tops;
}

const generatorMatrix = () => xform([GENERATOR.x, 0, GENERATOR.z], [0, GENERATOR.yaw, 0]);

export class Generator {
  /** b: the level's batch, for everything that never moves. */
  constructor(level, b) {
    this.level = level;
    const G = generatorMatrix();
    const at = (pos, rot) => new THREE.Matrix4().multiplyMatrices(G, xform(pos, rot));
    const place = (p) => new THREE.Vector3(...p).applyMatrix4(G);
    this.pos = place([0, 0.6, 0]);
    this.on = null;
    this.turns = null; // how fast it's running, 0 to 1
    this.time = 0;

    // ---------- the lean-to: four posts, a tin roof, planks at the back and on one side ----------
    const rnd = seeded(12);
    const dirt = new THREE.CircleGeometry(3.4, 22).rotateX(-Math.PI / 2), p = dirt.attributes.position;
    for (let i = 1; i < p.count; i++) { const s = 0.75 + rnd() * 0.3; p.setXYZ(i, p.getX(i) * s, 0, p.getZ(i) * s); }
    dirt.applyMatrix4(at([0, 0.002, 0.3]));
    b.add('dirt', projectUV(dirt, 1.8), null, 0.7);
    b.add('dirt', projectUV(new THREE.CircleGeometry(0.55, 9).rotateX(-Math.PI / 2).applyMatrix4(at([-0.3, 0.008, 0.5])), 1.8), null, 0.22); // oil
    for (const x of [-1.55, 1.55]) for (const [z, h] of [[1.0, 2.28], [-0.95, 1.9]]) {
      b.add('log', log(0.055, h, { tile: 1, radial: 7, caps: false }).side, at([x, h / 2, z]), 0.65);
      level.solidPost([x, 0, z], [x, h, z], 0.055, 0.055, { matrix: G });
    }
    const pitch = -Math.atan2(0.4, 2.0);
    for (const [z, y] of [[1.0, 2.24], [-0.95, 1.85]]) {
      b.add('log', box(3.3, 0.1, 0.08, 1), at([0, y, z]), 0.55);
      level.solidBox([3.3, 0.1, 0.08], at([0, y, z]), { thin: true });
    }
    b.add('tin', box(3.7, 0.025, 2.75, 1), at([0, 2.1, 0.02], [pitch, 0, 0]), 0.75);
    level.solidBox([3.7, 0.05, 2.75], at([0, 2.1, 0.02], [pitch, 0, 0]));
    for (let i = 0; i < 11; i++) { // planks, not quite touching
      const h = 1.62 + rnd() * 0.12;
      // Built lying down and stood on end, so the grain runs up the plank.
      b.add('plank', box(h, 0.27, 0.03, 1.1), at([-1.42 + i * 0.284, 0.06 + h / 2, -0.98], [0, 0, Math.PI / 2 + (rnd() - 0.5) * 0.02]), 0.42 + rnd() * 0.16);
    }
    level.solidBox([3.14, 1.66, 0.03], at([0, 0.89, -0.98]));
    for (let i = 0; i < 6; i++) b.add('plank', box(0.03, 0.2, 1.9, 0.8), at([-1.6, 0.2 + i * 0.23, 0.02], [(rnd() - 0.5) * 0.02, 0, 0]), 0.4 + rnd() * 0.18);
    level.solidBox([0.032, 1.45, 1.9], at([-1.6, 0.725, 0.02])); // (down to the ground: a hand gets stuck in a gap)

    // ---------- the set, its control box and everything about it ----------
    // The lever's here from the start: it's only its looks that are still on their way.
    const lever = new THREE.Group();
    lever.applyMatrix4(at(PLACES.Lever));
    lever.rotation.order = 'YXZ';
    level.group.add(lever);
    this.lever = new Lever(level, lever, { arm: 0.26, bar: 0.065, thick: 0.02 });
    this.leverPos = this.lever.pivot;
    // A pilot light: green while it runs, blinking red when it's stopped. It shows a long way off.
    this.pilotMats = { on: new THREE.MeshBasicMaterial({ color: 0x3fae4a }), off: new THREE.MeshBasicMaterial({ color: 0xff2a14, fog: false }), dark: new THREE.MeshBasicMaterial({ color: 0x240805 }) };
    // The work lamp under the front of the roof (its light is lent by the cabin: see CabinLevel).
    this.lampPos = place([PLACES.Bulb[0], 1.9, 1.3]);
    // What comes out of the exhaust while it runs, and off the hot radiator once it has stopped.
    this.smoke = new Smoke(level.group, place(PLACES.Smoke), { color: 0x4c4a47, size: 0.55, rise: 0.75, drift: [0.35, 0.1], thick: 0.8 });
    this.steam = new Smoke(level.group, place(PLACES.Steam), { color: 0xb4b8ba, size: 0.24, rise: 0.4, drift: [0.12, 0.06] });
    this.hot = 0;
    this.parts = null;
    loadProp('generator').then(({ root, parts }) => {
      if (level.gone) return;
      root.applyMatrix4(G);
      level.group.add(root);
      root.updateMatrixWorld(true);
      for (const name of ['Set', 'Flywheel', 'Rest']) level.solidGeometry(parts[name].geometry, { matrix: parts[name].matrixWorld, owner: 'generator' });
      lever.add(parts.Lever);
      parts.Lever.position.set(0, 0, 0);
      this.leverMat = parts.Lever.material;
      this.leverMat.emissive.setHex(0x3a0a04);
      this.parts = parts;
      this.rests = parts.Set.position.clone();
    });
  }

  /** What creatures walk round out here. */
  block(forest) {
    for (const [x, z] of STAKES) forest.block(x, z, 0.12);
    const G = generatorMatrix();
    const v = new THREE.Vector3();
    for (const [x, z, r] of [[-1.2, -0.3, 0.9], [-0.4, -0.3, 0.9], [0.5, -0.3, 0.9], [1.2, -0.2, 0.8], [1.15, 0.5, 0.35], [-2.1, 0.35, 0.36], [-2.25, -0.4, 0.36], [-1.18, 0.68, 0.22], [-1.55, 0.9, 0.3], [1.55, 1, 0.12]]) {
      v.set(x, 0, z).applyMatrix4(G);
      forest.block(v.x, v.z, r);
    }
  }

  /** Every frame: the lever, the engine, its gauges and its lights. on: is it running? pulled: how far down somebody else has the lever. */
  update(dt, on, pulled = 0) {
    this.time += dt;
    this.on = on;
    this.lever.update(dt, on, pulled);
    this.turns ??= on ? 1 : 0;
    this.turns += ((on ? 1 : 0) - this.turns) * Math.min(1, dt * (on ? 1.6 : 0.9)); // up to speed, or running down
    this.hot += ((on ? 1 : 0) - this.hot) * Math.min(1, dt * (on ? 0.2 : 0.02));
    const eye = this.level.ctx.player.headPos, near = eye.distanceTo(this.pos) < 45;
    this.smoke.update(dt, eye, near && on ? 1 : 0);
    this.steam.update(dt, eye, near && !on ? this.hot : 0);
    const { parts } = this;
    if (!parts) return;
    const s = this.turns * 0.0035, t = this.time * 52, { Set: set, Flywheel, Fan, Needle0, Needle1, Pilot, Bulb } = parts;
    set.position.set(this.rests.x + Math.sin(t) * s, this.rests.y + Math.abs(Math.sin(t * 0.73)) * s, this.rests.z + Math.cos(t * 1.13) * s);
    Flywheel.rotation.x = (Flywheel.rotation.x - SPIN * this.turns * dt) % (2 * Math.PI);
    Fan.rotation.x = (Fan.rotation.x - SPIN * 0.83 * this.turns * dt) % (2 * Math.PI);
    // The needles lie against their stops with the power off. With it on they stand in the green, trembling, and dip when the cabin draws a lot.
    const draws = this.level.flashlight?.drain ?? 0, off = NEEDLE * (1 - this.turns);
    Needle0.rotation.z = off + this.turns * (0.05 * Math.sin(this.time * 9.1) + 0.03 * Math.sin(t) + 0.7 * draws);
    Needle1.rotation.z = off + this.turns * (0.04 * Math.sin(this.time * 6.3 + 1) + 0.03 * Math.cos(t) + 0.3 * draws);
    Pilot.material = on ? this.pilotMats.on : this.time % 1.4 < 0.7 ? this.pilotMats.off : this.pilotMats.dark;
    Bulb.material = on ? this.level.mats.lamp : this.level.mats.lampOff;
    this.leverMat.emissiveIntensity = on ? 0.4 : 1.6;
  }
}
