// A canvas ridge tent: two sloping sides laced over a ridge pole, crossed poles at each end, the
// door tied back, guy lines pegged out at the sides, and somebody's bedding still inside.
import * as THREE from 'three';
import { box, projectUV, between, xform, seeded } from './build.js';

/**
 * Add a tent to a level's batch, with hitboxes that match the canvas, the poles and the bedding.
 * It stands at (x, z) with its door facing its own +Z, turned by yaw.
 * @param o {x, z, yaw, width, height, depth, color (canvas), bag (bedding colour), seed}
 */
export function buildTent(b, level, { x, z, yaw = 0, width = 2.0, height = 1.4, depth = 2.3, color = 0x7a7550, bag = 0x3c4a5a, seed = 1 }) {
  const rnd = seeded(seed);
  const M = xform([x, 0, z], [0, yaw, 0]);
  const at = (pos, rot) => new THREE.Matrix4().multiplyMatrices(M, xform(pos, rot));
  // The cloth texture is dark, so the colours are lifted by this much to come out as named.
  const GAIN = 6.5, dye = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k * GAIN), tone = (k) => dye(color, k);
  const hw = width / 2, hd = depth / 2;
  const DOOR = 0.66;           // how much of the front the open door takes up, at the ground
  const top = height - 0.02;   // the canvas hangs over the ridge pole

  // A sheet of canvas from a grid of points: fn(u, v) -> [x, y, z], both 0..1.
  const sheet = (nu, nv, fn, tint) => {
    const g = new THREE.PlaneGeometry(1, 1, nu, nv), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, ...fn(p.getX(i) + 0.5, p.getY(i) + 0.5));
    b.add('canvas', projectUV(g, 0.9), M, tint);
  };

  // ---------- the two sides ----------
  const sag = 0.05, bow = 0.035; // the ridge dips a little in the middle, and the sides hang slack
  const side = (s, inner) => (u, v) => { // u along the tent, v from the hem up to the ridge
    const mid = Math.sin(u * Math.PI);
    const inx = (inner ? 0.012 : 0) + bow * mid * Math.sin(v * Math.PI);
    return [s * (hw * (1 - v) - inx), Math.max(0.01, top * v - sag * mid * v - inx * 0.6), (u - 0.5) * (depth + 0.16)];
  };
  for (const s of [-1, 1]) {
    sheet(6, 4, side(s, false), tone(1));
    sheet(4, 3, side(s, true), tone(0.42));           // the inside, in shadow
    sheet(6, 1, (u, v) => [s * (hw + 0.012 - v * 0.05), 0.012 + v * 0.09, (u - 0.5) * (depth + 0.17)], tone(0.6)); // muddy hem
    // Solid as it hangs: a slab bent to the canvas, from its outside to its inside.
    const slab = new THREE.BoxGeometry(1, 1, 1, 6, 4, 1), p = slab.attributes.position;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, ...side(s, p.getZ(i) < 0)(p.getX(i) + 0.5, p.getY(i) + 0.5));
    level.solidGeometry(slab, { matrix: M });
  }

  // ---------- the ends: closed at the back, the door tied open at the front ----------
  const CLOTH = 0.012;
  const wall = (pts, z, facing, tint) => { // facing 1 to the front, -1 to the back: its outside, its inside in shadow, solid between
    const shape = new THREE.Shape(pts.map(([px, py]) => new THREE.Vector2(px, py)));
    for (const [zz, t] of [[z, tint], [z - facing * CLOTH, tone(0.4)]]) b.add('canvas', projectUV(new THREE.ShapeGeometry(shape).translate(0, 0, zz), 0.9), M, t);
    level.solidGeometry(new THREE.ExtrudeGeometry(shape, { depth: CLOTH, bevelEnabled: false }).translate(0, 0, facing > 0 ? z - CLOTH : z), { matrix: M });
  };
  wall([[-hw, 0], [hw, 0], [0, top]], -hd, -1, tone(0.85));
  for (const s of [-1, 1]) {
    const edge = hw * DOOR;
    const pts = [[s * hw, 0], [0, top], [s * 0.01, top - 0.06], [s * edge * 0.52, top * 0.44], [s * edge, 0]];
    wall(s > 0 ? pts : pts.reverse(), hd, 1, tone(0.92));
    // The flap itself: rolled up along the edge of the doorway and tied in the middle.
    const roll = [[s * 0.03, top - 0.14, hd + 0.02], [s * edge * 0.55, top * 0.44, hd + 0.05], [s * (edge + 0.03), 0.02, hd + 0.03]];
    for (let i = 0; i < 2; i++) {
      const r = between(roll[i], roll[i + 1]);
      const g = new THREE.CylinderGeometry(i ? 0.05 : 0.02, i ? 0.075 : 0.05, r.length, 7, 1);
      b.add('canvas', projectUV(g, 0.5), M.clone().multiply(r.matrix), tone(i ? 0.78 : 0.86));
      level.solidPost(roll[i], roll[i + 1], i ? 0.05 : 0.02, i ? 0.075 : 0.05, { matrix: M, thin: true });
    }
    b.add('canvas', new THREE.TorusGeometry(0.056, 0.012, 4, 9), at([s * edge * 0.55, top * 0.44, hd + 0.05], [Math.PI / 2, s * 0.6, 0]), dye(0x2c2418));
  }

  // ---------- poles: a ridge pole on crossed sticks ----------
  const pole = (p, q, r) => {
    const t = between(p, q);
    b.add('wood', new THREE.CylinderGeometry(r * 0.9, r, t.length, 6), M.clone().multiply(t.matrix), 0.62 + rnd() * 0.12);
    level.solidPost(p, q, r, r, { matrix: M, thin: true });
  };
  pole([0, height, -hd - 0.22], [0, height, hd + 0.24], 0.022);
  for (const zz of [-hd - 0.06, hd + 0.07]) for (const s of [-1, 1]) {
    const over = 1.13; // on past the ridge, where they cross
    pole([s * (hw + 0.05), 0, zz + s * 0.02], [s * (hw + 0.05) * (1 - over), (height + 0.01) * over, zz + s * 0.02], 0.02);
  }
  // Lashings where the sticks cross.
  for (const zz of [-hd - 0.06, hd + 0.07]) b.add('canvas', new THREE.TorusGeometry(0.036, 0.013, 4, 8), at([0, height + 0.01, zz]), dye(0x8d8062));

  // ---------- guy lines and pegs ----------
  for (const s of [-1, 1]) for (const zz of [-hd * 0.82, 0, hd * 0.82]) {
    const a = [s * hw * 0.45, top * 0.55 - 0.03, zz], c = [s * (hw + 0.55), 0.03, zz * 1.18];
    const t = between(a, c);
    b.add('canvas', new THREE.CylinderGeometry(0.005, 0.005, t.length, 4, 1, true), M.clone().multiply(t.matrix), dye(0xb0a684));
    b.add('wood', box(0.026, 0.2, 0.026, 0.3), at([c[0], 0.05, c[2]], [0, 0, -s * 0.45]), 0.6);
    level.solidPost(a, c, 0.006, 0.006, { matrix: M, thin: true });
    level.solidBox([0.026, 0.2, 0.026], at([c[0], 0.05, c[2]], [0, 0, -s * 0.45]), { thin: true });
  }

  // ---------- inside ----------
  sheet(2, 2, (u, v) => [(u - 0.5) * (width - 0.12), 0.03, (0.5 - v) * (depth - 0.06)], tone(0.3)); // groundsheet
  // A sleeping bag with someone's shape still pressed into it, and a rolled blanket for a pillow.
  const bx = -hw * 0.34, bagLen = Math.min(1.7, depth - 0.45);
  const bagGeo = new THREE.BoxGeometry(0.56, 0.13, bagLen, 4, 1, 7), bp = bagGeo.attributes.position;
  for (let i = 0; i < bp.count; i++) {
    const px = bp.getX(i) / 0.28, pz = bp.getZ(i) / (bagLen / 2);
    const lump = 0.6 + 0.3 * Math.sin(pz * 5 + px) + 0.2 * Math.sin(px * 6 + pz * 3);
    bp.setX(i, bp.getX(i) * (1 - 0.18 * Math.max(0, -pz)));
    if (bp.getY(i) > 0) bp.setY(i, 0.02 + 0.05 * lump * (1 - px * px * 0.8));
  }
  b.add('canvas', projectUV(bagGeo, 0.35), at([bx, 0.09, 0.02], [0, 0.05, 0]), dye(bag));
  level.solidBox([0.54, 0.12, bagLen], at([bx, 0.085, 0.02], [0, 0.05, 0]));
  b.add('canvas', projectUV(new THREE.CylinderGeometry(0.085, 0.085, 0.42, 9), 0.3), at([bx, 0.17, -bagLen / 2 + 0.06], [0, 0.05, Math.PI / 2]), dye(0x8a7f6a));
  level.solidPost([bx - 0.21, 0.17, -bagLen / 2 + 0.06], [bx + 0.21, 0.17, -bagLen / 2 + 0.06], 0.085, 0.085, { matrix: M });
}
