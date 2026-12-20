// The woods around the cabin: several kinds of tree, undergrowth, rocks, logs, stumps and
// mushrooms. Everything is drawn with InstancedMesh (one draw call per kind of thing), so a
// dense forest stays cheap enough for the Quest browser.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as PS1 from '../ps1.js';
import { tex } from './common.js';
import { BoxCollider } from '../collision.js';

const CLEARING = 8;     // no trees closer than this to the cabin
const FAR = 52;         // forest edge (beyond is the dark wall)
const COLLIDE = 30;     // trunks closer than this can be climbed and hidden behind

// ---------- shapes (built once, shared by every instance) ----------

function pineGeometry(tiers, height) {
  const trunk = new THREE.CylinderGeometry(0.11, 0.2, height, 6, 4).translate(0, height / 2, 0);
  const parts = [];
  for (let i = 0; i < tiers; i++) {
    const t = i / tiers;
    const r = 1.9 * (1 - t * 0.8);
    const cone = new THREE.ConeGeometry(r, 2.1 - t * 0.6, 7, 1, false);
    cone.rotateY(i * 0.7);
    cone.translate(0, height * 0.32 + i * (height * 0.62 / tiers), 0);
    parts.push(cone);
  }
  return { trunk, crown: mergeGeometries(parts) };
}

function deadTreeGeometry() {
  const parts = [new THREE.CylinderGeometry(0.08, 0.22, 9, 5, 4).translate(0, 4.5, 0)];
  const branch = (y, yaw, tilt, len) => {
    const b = new THREE.CylinderGeometry(0.02, 0.06, len, 4).translate(0, len / 2, 0);
    b.rotateZ(tilt); b.rotateY(yaw); b.translate(0, y, 0);
    parts.push(b);
  };
  branch(3.0, 0.3, 1.0, 1.8); branch(4.2, 2.4, 0.9, 1.5); branch(5.5, 4.1, 1.1, 1.3);
  branch(6.6, 1.2, 0.8, 1.0); branch(7.4, 3.3, 1.2, 0.8); branch(2.2, 5.0, 1.3, 1.1);
  return mergeGeometries(parts);
}

function birchGeometry() {
  const parts = [new THREE.CylinderGeometry(0.07, 0.13, 10, 6, 5).translate(0, 5, 0)];
  for (let i = 0; i < 4; i++) {
    const b = new THREE.CylinderGeometry(0.015, 0.035, 1.2, 4).translate(0, 0.6, 0);
    b.rotateZ(0.7 + i * 0.1); b.rotateY(i * 1.7); b.translate(0, 5.5 + i * 0.9, 0);
    parts.push(b);
  }
  return mergeGeometries(parts);
}

function fernGeometry() {
  const parts = [];
  for (let i = 0; i < 5; i++) {
    const f = new THREE.ConeGeometry(0.06, 0.7, 3).translate(0, 0.35, 0);
    f.rotateZ(0.6 + (i % 2) * 0.25); f.rotateY(i * 1.26);
    parts.push(f);
  }
  return mergeGeometries(parts);
}

// ---------- placement ----------

export function buildForest(level, mats) {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const group = level.group;
  const trees = []; // {x, z, r} for the creatures to hide behind
  const taken = []; // [x, z, radius] so things don't overlap
  const free = (x, z, r) => taken.every(([tx, tz, tr]) => Math.hypot(x - tx, z - tz) > r + tr);
  const inCabin = (x, z, pad = 0.6) => Math.abs(x) < 3 + pad && Math.abs(z) < 2.5 + pad;

  /** Random spot in a ring around the cabin. */
  const spot = (min, max) => {
    const a = rnd() * Math.PI * 2, d = min + Math.sqrt(rnd()) * (max - min);
    return [Math.cos(a) * d, Math.sin(a) * d, d];
  };

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const place = (list, x, y, z, yaw, sx, sy = sx, sz = sx, tiltX = 0, tiltZ = 0) => {
    q.setFromEuler(e.set(tiltX, yaw, tiltZ, 'YXZ'));
    list.push(m4.compose(p.set(x, y, z), q, s.set(sx, sy, sz)).clone());
  };
  const instanced = (geo, mat, list, colors) => {
    if (!list.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((m, i) => im.setMatrixAt(i, m));
    if (colors) colors.forEach((c, i) => im.setColorAt(i, c));
    im.frustumCulled = false; // spread everywhere; culling the whole batch would pop
    group.add(im);
    return im;
  };
  const tint = (base, spread) => new THREE.Color(base).offsetHSL((rnd() - 0.5) * spread, (rnd() - 0.5) * spread, (rnd() - 0.5) * spread * 1.5);

  const climbable = (x, z, r, h) => {
    level.addCollider(new BoxCollider(new THREE.Vector3(x, h / 2, z), new THREE.Vector3(r, h / 2, r)));
  };

  // Pines in three sizes: the bulk of the forest.
  const pines = [pineGeometry(4, 9), pineGeometry(5, 12), pineGeometry(6, 15)];
  const pineLists = pines.map(() => ({ trunk: [], crown: [], colors: [] }));
  for (let i = 0; i < 230; i++) {
    const [x, z, d] = spot(i < 25 ? CLEARING : CLEARING + 2, FAR);
    if (!free(x, z, 1.1)) continue;
    const k = Math.floor(rnd() * 3), sc = 0.75 + rnd() * 0.5;
    taken.push([x, z, 1.1]);
    const yaw = rnd() * 6.28;
    place(pineLists[k].trunk, x, 0, z, yaw, sc, sc * (0.9 + rnd() * 0.25));
    pineLists[k].crown.push(pineLists[k].trunk[pineLists[k].trunk.length - 1]);
    pineLists[k].colors.push(tint(0xa8b8a4, 0.1));
    if (d < COLLIDE) { climbable(x, z, 0.2 * sc, 12); trees.push({ x, z, r: 0.2 * sc }); }
  }
  const needles = mats.needles;
  pines.forEach((g, k) => {
    instanced(g.trunk, mats.bark, pineLists[k].trunk);
    instanced(g.crown, needles, pineLists[k].crown, pineLists[k].colors);
  });

  // Dead trees, bare and crooked.
  const dead = [], deadCol = [];
  for (let i = 0; i < 40; i++) {
    const [x, z, d] = spot(CLEARING, FAR);
    if (!free(x, z, 0.8)) continue;
    taken.push([x, z, 0.8]);
    const sc = 0.8 + rnd() * 0.5;
    place(dead, x, 0, z, rnd() * 6.28, sc, sc, sc, (rnd() - 0.5) * 0.12, (rnd() - 0.5) * 0.12);
    deadCol.push(tint(0x8c8278, 0.1));
    if (d < COLLIDE) { climbable(x, z, 0.2 * sc, 9); trees.push({ x, z, r: 0.2 * sc }); }
  }
  instanced(deadTreeGeometry(), mats.bark, dead, deadCol);

  // Pale birches, the ghostly ones you notice in the torchlight.
  const birch = [], birchCol = [];
  for (let i = 0; i < 35; i++) {
    const [x, z, d] = spot(CLEARING, FAR * 0.8);
    if (!free(x, z, 0.7)) continue;
    taken.push([x, z, 0.7]);
    const sc = 0.8 + rnd() * 0.4;
    place(birch, x, 0, z, rnd() * 6.28, sc, sc, sc, (rnd() - 0.5) * 0.08, (rnd() - 0.5) * 0.08);
    birchCol.push(tint(0xcfcbbf, 0.06));
    if (d < COLLIDE) { climbable(x, z, 0.12 * sc, 10); trees.push({ x, z, r: 0.12 * sc }); }
  }
  instanced(birchGeometry(), mats.birch, birch, birchCol);

  // Stumps.
  const stumps = [];
  for (let i = 0; i < 22; i++) {
    const [x, z] = spot(6, FAR * 0.8);
    if (!free(x, z, 0.5)) continue;
    taken.push([x, z, 0.5]);
    const sc = 0.8 + rnd() * 0.6;
    place(stumps, x, 0, z, rnd() * 6.28, sc, sc * (0.6 + rnd() * 0.8));
    if (Math.hypot(x, z) < COLLIDE) level.addCollider(new BoxCollider(new THREE.Vector3(x, 0.25 * sc, z), new THREE.Vector3(0.25 * sc, 0.25 * sc, 0.25 * sc)));
  }
  instanced(new THREE.CylinderGeometry(0.24, 0.3, 0.5, 7, 1).translate(0, 0.25, 0), mats.bark, stumps);

  // Fallen logs you can climb over.
  const logs = [];
  for (let i = 0; i < 14; i++) {
    const [x, z] = spot(7, FAR * 0.7);
    if (!free(x, z, 2.2)) continue;
    taken.push([x, z, 2.2]);
    const yaw = rnd() * Math.PI, len = 3 + rnd() * 2.5, r = 0.22 + rnd() * 0.12;
    q.setFromEuler(e.set(0, yaw, Math.PI / 2, 'YXZ'));
    logs.push(m4.compose(p.set(x, r, z), q, s.set(r / 0.25, len / 4, r / 0.25)).clone());
    const qq = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
    if (Math.hypot(x, z) < COLLIDE) level.addCollider(new BoxCollider(new THREE.Vector3(x, r, z), new THREE.Vector3(len / 2, r, r), qq));
  }
  instanced(new THREE.CylinderGeometry(0.25, 0.25, 4, 7, 3), mats.bark, logs);

  // Rocks, some big enough to stand on.
  const rocks = [], rockCol = [];
  for (let i = 0; i < 70; i++) {
    const [x, z] = spot(5, FAR);
    if (inCabin(x, z, 2) || !free(x, z, 0.6)) continue;
    const big = rnd() < 0.25, sc = big ? 0.7 + rnd() * 0.6 : 0.15 + rnd() * 0.3;
    taken.push([x, z, sc]);
    place(rocks, x, sc * 0.2, z, rnd() * 6.28, sc, sc * (0.5 + rnd() * 0.4), sc * (0.8 + rnd() * 0.4), rnd() * 0.4, rnd() * 0.4);
    rockCol.push(tint(rnd() < 0.4 ? 0x9aa88a : 0xb2b0ac, 0.06)); // some mossy
    if (big && Math.hypot(x, z) < COLLIDE) level.addCollider(new BoxCollider(new THREE.Vector3(x, sc * 0.35, z), new THREE.Vector3(sc * 0.7, sc * 0.4, sc * 0.7)));
  }
  instanced(new THREE.DodecahedronGeometry(1, 0), mats.rock, rocks, rockCol);

  // Bushes, in clumps, thicker toward the forest.
  const bushes = [], bushCol = [];
  for (let i = 0; i < 70; i++) {
    const [cx, cz] = spot(6.5, FAR);
    const n = 1 + Math.floor(rnd() * 4);
    for (let k = 0; k < n; k++) {
      const x = cx + (rnd() - 0.5) * 2, z = cz + (rnd() - 0.5) * 2;
      if (inCabin(x, z, 2)) continue;
      const sc = 0.4 + rnd() * 0.6;
      place(bushes, x, sc * 0.35, z, rnd() * 6.28, sc * 1.2, sc * 0.8, sc);
      bushCol.push(tint(0x8a9a80, 0.12));
    }
  }
  instanced(new THREE.IcosahedronGeometry(0.8, 0), mats.leaves, bushes, bushCol);

  // Ferns and tall grass: lots, including a few in the clearing.
  const ferns = [], fernCol = [];
  for (let i = 0; i < 650; i++) {
    const [x, z, d] = spot(i < 80 ? 4 : 6.5, FAR);
    if (inCabin(x, z, 1)) continue;
    const sc = (d < 8 ? 0.5 : 0.7) + rnd() * 0.7;
    place(ferns, x, 0, z, rnd() * 6.28, sc);
    fernCol.push(tint(rnd() < 0.3 ? 0xb8b878 : 0x9ab088, 0.12));
  }
  instanced(fernGeometry(), mats.leaves, ferns, fernCol);

  // Pale mushrooms around logs and stumps.
  const shrooms = [];
  for (let i = 0; i < 90; i++) {
    const [x, z] = spot(6, FAR * 0.7);
    const sc = 0.5 + rnd() * 0.8;
    place(shrooms, x, 0, z, rnd() * 6.28, sc);
  }
  const cap = new THREE.ConeGeometry(0.06, 0.05, 6).translate(0, 0.1, 0);
  const stem = new THREE.CylinderGeometry(0.012, 0.016, 0.09, 4).translate(0, 0.045, 0);
  instanced(mergeGeometries([cap, stem]), mats.shroom, shrooms);

  // Leaf litter: dark patches on the ground.
  const litter = [];
  for (let i = 0; i < 120; i++) {
    const [x, z] = spot(4.5, FAR);
    if (inCabin(x, z, 1)) continue;
    const sc = 0.6 + rnd() * 1.6;
    place(litter, x, 0.04 + rnd() * 0.01, z, rnd() * 6.28, sc, 1, sc * (0.6 + rnd() * 0.6));
  }
  instanced(new THREE.CircleGeometry(1, 7).rotateX(-Math.PI / 2), mats.litter, litter);

  // A wall of dark trunks past the edge, so the forest never seems to end.
  const wall = [];
  for (let i = 0; i < 160; i++) {
    const a = rnd() * Math.PI * 2, d = FAR + 2 + rnd() * 8;
    const sc = 0.9 + rnd() * 0.6;
    place(wall, Math.cos(a) * d, 0, Math.sin(a) * d, rnd() * 6.28, sc * 1.6, sc);
  }
  instanced(new THREE.ConeGeometry(1.5, 16, 5, 1).translate(0, 8, 0), mats.wall, wall);

  return trees;
}

export function forestMaterials() {
  return {
    bark: PS1.material({ map: tex('Bark', 1, 4) }),
    needles: PS1.material({ map: tex('Needles', 2, 2) }),
    birch: PS1.material({ color: 0xffffff }),
    rock: PS1.material({ map: tex('ForestFloor', 1, 1) }),
    leaves: PS1.material({ map: tex('Needles', 1, 1), side: THREE.DoubleSide }),
    shroom: PS1.material({ color: 0xd9cfb8 }),
    litter: PS1.material({ map: tex('ForestFloor', 1, 1), color: 0xa88a62 }),
    wall: PS1.material({ color: 0x0d140f }),
  };
}
