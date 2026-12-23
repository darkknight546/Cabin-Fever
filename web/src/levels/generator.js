// The generator, and the wire that leads to it.
//
// The cabin's lights run off an old diesel set in a lean-to a good way out in the back woods. Its
// orange cable leaves the cabin through the back wall behind the breaker box and runs off between the
// trees, hung on low stakes with a band of reflective tape on each. Now and then the thing breaks down:
// then follow the wire to the end and throw the lever.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { paintedPanel } from './common.js';
import { Batch, box, log, projectUV, between, xform, seeded, solids } from './build.js';

/** Where the lean-to stands. Its open side (+Z before turning) faces back down the trail. */
export const GENERATOR = { x: 17.6, z: -56.3, yaw: -0.24, clearing: 5.2 };
/** Where the cable leaves the cabin: through the back wall behind the breaker box. */
export const WIRE_START = [2.5, 1.15, -2.67];
/** The stakes it hangs on, from the cabin to the lean-to. */
export const STAKES = [
  [2.2, -5.4], [3.6, -10.0], [2.0, -14.6], [4.4, -18.9], [8.6, -21.4], [10.2, -26.0], [8.0, -30.4],
  [8.8, -35.2], [12.6, -38.4], [15.6, -42.4], [14.8, -47.2], [16.6, -51.6],
];
/** The way there on foot, beside the wire: [[x, z], ...] from the back of the cabin to the lever. */
export const TRAIL = [[2.5, -2.9], ...STAKES, [17.9, -54.4]];

const STAKE_H = 0.86, HOOK = 0.68; // the stakes' height, and how high the cable hangs on them

/** Points along the hanging cable between two spots, sagging in the middle. */
function hang(a, b, sag, n = 8) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t]);
  }
  return pts;
}

/** The cable, its stakes and the trodden trail beside it. */
export function buildWire(b, level) {
  const rnd = seeded(77);
  const cable = (pts, r = 0.015) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const s = between(pts[i], pts[i + 1]);
      b.add('cable', new THREE.CylinderGeometry(r, r, s.length + r, 5, 1, true), s.matrix, 0xe0661c);
    }
  };
  // In the cabin, out of the top of the breaker box and back through the wall.
  cable([[2.6, 1.46, -2.325], [2.6, 1.525, -2.327], [2.6, 1.57, -2.35], [2.6, 1.59, -2.44]], 0.0085);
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
    const hook = at([0.04, HOOK, 0]);
    cable(hang(from, hook, i === 0 ? 0.02 : 0.16 + rnd() * 0.16));
    from = hook;
  });
  // Down off the last stake, across the ground and up into the bottom of the control box.
  const end = new THREE.Vector3(1.15, 0.78, 0.47).applyMatrix4(generatorMatrix()).toArray();
  const down = [from[0] + (end[0] - from[0]) * 0.3, 0.035, from[2] + (end[2] - from[2]) * 0.3];
  cable([from, [(from[0] + down[0]) / 2, 0.22, (from[2] + down[2]) / 2], down, [end[0] - 0.12, 0.035, end[2] + 0.3], [end[0], 0.12, end[2]], end]);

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
}

const generatorMatrix = () => xform([GENERATOR.x, 0, GENERATOR.z], [0, GENERATOR.yaw, 0]);

export class Generator {
  /** b: the level's batch, for everything that never moves. */
  constructor(level, b) {
    this.level = level;
    const G = generatorMatrix();
    const at = (pos, rot) => new THREE.Matrix4().multiplyMatrices(G, xform(pos, rot));
    const place = (p) => new THREE.Vector3(...p).applyMatrix4(G), S = solids(b, level, G);
    this.pos = place([0, 0.6, 0]);
    this.on = null;
    this.throwT = 0; // the lever, 0 down (off) to 1 up (on)
    this.shake = 0;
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
    level.solidBox([0.032, 1.35, 1.9], at([-1.6, 0.775, 0.02]));

    // Oil drums and a jerrycan.
    for (const [x, z, color] of [[-2.1, 0.35, 0x2c4a52], [-2.25, -0.4, 0x5c3a20]]) {
      S.round('paint', 0.29, 0.29, 0.88, xform([x, 0.44, z]), color, 12);
      for (const y of [0.02, 0.3, 0.6, 0.87]) S.round('paint', 0.302, 0.302, 0.03, xform([x, y, z]), new THREE.Color(color).multiplyScalar(0.7), 12);
    }
    S.box('paint', [0.16, 0.4, 0.32], xform([-1.25, 0.2, 0.72], [0, 0.4, 0]), 0x5a1a12, 1);
    S.box('paint', [0.04, 0.05, 0.16], xform([-1.25, 0.43, 0.72], [0, 0.4, 0]), 0x3a120c, 1);

    // ---------- the set itself (its own mesh, because it shudders while it runs) ----------
    const eb = new Batch();
    // Drawn from its own middle, and solid where that stands.
    const E = solids(eb, level, null, at([-0.2, 0, -0.15])), solid = { thin: false };
    const block = (size, pos, color) => E.box('paint', size, xform(pos), color, 1, solid);
    const drum = (r, rTop, h, sides, pos, color, rot) => E.round('paint', r, rTop, h, xform(pos, rot), color, sides, solid);
    const X = [0, 0, Math.PI / 2]; // a drum lying along the set
    for (const z of [-0.27, 0.27]) block([1.9, 0.09, 0.08], [-0.1, 0.05, z], 0x26282a);
    for (const x of [-0.85, 0.6]) block([0.08, 0.08, 0.6], [x, 0.1, 0], 0x26282a);
    block([0.7, 0.46, 0.44], [-0.4, 0.38, 0], 0x5e2118);                       // engine block
    block([0.54, 0.15, 0.3], [-0.4, 0.68, 0], 0x2e2d2a);                       // head
    for (let i = 0; i < 4; i++) block([0.05, 0.05, 0.34], [-0.6 + i * 0.13, 0.77, 0], 0x1c1c1b);
    block([0.08, 0.6, 0.52], [-0.82, 0.42, 0], 0x1d1f20);                      // radiator
    for (let i = 0; i < 6; i++) eb.add('paint', box(0.02, 0.03, 0.44, 1), xform([-0.865, 0.2 + i * 0.09, 0]), 0x4a4c4c);
    drum(0.2, 0.2, 0.09, 14, [0.02, 0.36, 0], 0x202224, X);                    // flywheel
    drum(0.21, 0.21, 0.5, 14, [0.36, 0.36, 0], 0x39444a, X);                   // alternator
    drum(0.17, 0.14, 0.1, 14, [0.66, 0.36, 0], 0x272b2d, X);
    block([0.3, 0.16, 0.2], [0.36, 0.62, 0], 0x4a4f4c);                        // terminal box
    block([0.62, 0.2, 0.36], [-0.42, 0.98, -0.02], 0x6e2c1e);                  // fuel tank on its brackets
    for (const x of [-0.66, -0.18]) block([0.03, 0.22, 0.3], [x, 0.8, -0.02], 0x222222);
    drum(0.03, 0.03, 0.05, 8, [-0.6, 1.1, 0], 0x111111);
    drum(0.075, 0.075, 0.18, 10, [-0.12, 0.8, 0.16], 0x33372f, X);             // air filter
    drum(0.035, 0.035, 1.75, 7, [-0.16, 1.6, -0.17], 0x3a2016);                // exhaust, out through the roof
    drum(0.06, 0.06, 0.42, 9, [-0.16, 1.15, -0.17], 0x46281a);
    this.engine = new THREE.Group();
    this.engine.matrixAutoUpdate = true;
    this.engine.position.copy(place([-0.2, 0, -0.15]));
    this.engine.rotation.y = GENERATOR.yaw;
    eb.build(this.engine, { paint: level.mats.paint });
    level.group.add(this.engine);
    this.enginePos = this.engine.position.clone();

    // ---------- the control box and its lever ----------
    const cx = 1.15, cz = 0.5;
    for (const s of [-0.17, 0.17]) S.box('paint', [0.04, 0.8, 0.04], xform([cx + s, 0.4, cz]), 0x26282a, 1);
    S.box('paint', [0.46, 0.6, 0.17], xform([cx, 1.06, cz]), 0x4c5450, 1, solid);
    S.box('paint', [0.5, 0.03, 0.22], xform([cx, 1.375, cz + 0.01]), 0x3a403d, 1);
    b.add('paint', box(0.1, 0.36, 0.012, 1), at([cx, 0.98, cz + 0.09]), 0x161817); // the lever's slot
    for (const s of [-0.13, 0.13]) {
      b.add('paint', new THREE.CylinderGeometry(0.048, 0.048, 0.02, 14), at([cx + s, 1.27, cz + 0.09], [Math.PI / 2, 0, 0]), 0x1a1c1b);
      b.add('paint', new THREE.CircleGeometry(0.04, 14), at([cx + s, 1.27, cz + 0.102]), 0xcfc7a8);
      b.add('paint', box(0.004, 0.032, 0.002, 1), at([cx + s, 1.28, cz + 0.104], [0, 0, 0.8 * Math.sign(s)]), 0x701010);
    }
    const plate = paintedPanel(0.3, 0.42, (g, W, H) => {
      g.clearRect(0, 0, W, H);
      g.fillStyle = '#d9cfae'; g.textAlign = 'center';
      g.font = `bold ${Math.round(H * 0.11)}px system-ui, sans-serif`;
      g.fillText('ON', W * 0.16, H * 0.24); g.fillText('OFF', W * 0.16, H * 0.92);
    }, { px: 192 });
    plate.material.transparent = true; plate.material.alphaTest = 0.4;
    plate.applyMatrix4(at([cx, 0.98, cz + 0.0935]));
    level.group.add(plate);
    this.leverMat = PS1.material({ color: 0xb02a18, emissive: 0x3a0a04 });
    const lever = this.lever = new THREE.Group();
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.2).translate(0, 0, 0.1), level.mats.bolt);
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.13, 8).rotateZ(Math.PI / 2).translate(0, 0, 0.2), this.leverMat);
    lever.add(arm, grip);
    lever.applyMatrix4(at([cx, 0.98, cz + 0.085]));
    lever.rotation.order = 'YXZ';
    level.group.add(lever);
    this.leverPos = place([cx, 1.0, cz + 0.2]);
    // The lever itself, wherever it is: touch it to throw it.
    this.leverArm = level.solidPost([0, 0, 0], [0, 1, 0], 0.016, 0.016, { owner: 'generator', thin: true });
    this.leverGrip = level.solidPost([0, 0, 0], [0, 1, 0], 0.03, 0.03, { owner: 'generator', thin: true });
    // A pilot light: green while it runs, blinking red when it's stopped. It shows a long way off.
    this.pilotMats = { on: new THREE.MeshBasicMaterial({ color: 0x3fae4a }), off: new THREE.MeshBasicMaterial({ color: 0xff2a14, fog: false }), dark: new THREE.MeshBasicMaterial({ color: 0x240805 }) };
    this.pilot = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), this.pilotMats.on);
    this.pilot.position.copy(place([cx, 1.27, cz + 0.1]));
    // The work lamp under the front of the roof (its light is lent by the cabin: see CabinLevel).
    b.add('paint', new THREE.ConeGeometry(0.13, 0.1, 10, 1, true), at([0.75, 2.12, 1.12]), 0x2a3a34);
    b.add('paint', box(0.03, 0.1, 0.1, 1), at([0.75, 2.18, 1.06]), 0x222222);
    this.bulb = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), level.mats.lamp);
    this.bulb.position.copy(place([0.75, 2.07, 1.12]));
    level.solidPost([0.75, 2.04, 1.12], [0.75, 2.17, 1.12], 0.12, 0.03, { matrix: G, thin: true });
    this.lampPos = place([0.75, 1.9, 1.3]);
    level.group.add(this.pilot, this.bulb);
  }

  /** What creatures walk round out here. */
  block(forest) {
    for (const [x, z] of STAKES) forest.block(x, z, 0.12);
    const G = generatorMatrix();
    const v = new THREE.Vector3();
    for (const [x, z, r] of [[-1.2, -0.3, 0.9], [-0.4, -0.3, 0.9], [0.5, -0.3, 0.9], [1.2, -0.2, 0.8], [1.15, 0.5, 0.35], [-2.15, 0, 0.6], [-1.55, 0.9, 0.3], [1.55, 1, 0.12]]) {
      v.set(x, 0, z).applyMatrix4(G);
      forest.block(v.x, v.z, r);
    }
  }

  /** Every frame: the lever, the shudder of the engine, the pilot light. on: is it running? */
  update(dt, on) {
    this.time += dt;
    this.on = on;
    this.throwT += ((on ? 1 : 0) - this.throwT) * Math.min(1, dt * 14);
    const tilt = 0.8 - 1.6 * this.throwT;
    if (tilt !== this.lever.rotation.x) {
      this.lever.rotation.x = tilt;
      this.lever.updateMatrix();
      const at = (x, z) => new THREE.Vector3(x, 0, z).applyMatrix4(this.lever.matrix);
      this.leverArm.setEnds(at(0, 0), at(0, 0.2));
      this.leverGrip.setEnds(at(-0.065, 0.2), at(0.065, 0.2));
    }
    this.shake += ((on ? 1 : 0) - this.shake) * Math.min(1, dt * 2.5);
    const s = this.shake * 0.0035, t = this.time * 52;
    this.engine.position.set(this.enginePos.x + Math.sin(t) * s, this.enginePos.y + Math.abs(Math.sin(t * 0.73)) * s, this.enginePos.z + Math.cos(t * 1.13) * s);
    this.pilot.material = on ? this.pilotMats.on : this.time % 1.4 < 0.7 ? this.pilotMats.off : this.pilotMats.dark;
    this.bulb.material = on ? this.level.mats.lamp : this.level.mats.lampOff;
    this.leverMat.emissiveIntensity = on ? 0.4 : 1.6;
  }
}
