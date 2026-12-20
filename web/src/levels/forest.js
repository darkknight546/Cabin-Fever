// The woods around the cabin. Placement is decided here; the shapes are the art thread's
// PS1 forest props (vertex-coloured GLBs). Each kind of prop is drawn as one InstancedMesh,
// so a dense forest stays cheap enough for the Quest browser. Until a prop has loaded (or if
// it can't), a simple stand-in shape of about the same size is drawn in its place.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as PS1 from '../ps1.js';
import { tex } from './common.js';
import { BoxCollider } from '../collision.js';

const CLEARING = 8;     // no trees closer than this to the cabin
const FAR = 52;         // forest edge (beyond is the dark wall)
const COLLIDE = 30;     // trunks closer than this can be climbed and hidden behind

// Hosted copies (the Claude artifact stores .glb files as assets), then local files.
const PROP_BLOBS = {
  boulder: 'a9c4c6b18d92db5b1ff74ea361de7fdb', bush_a: '809dd4cfd7012ef859cc1db79ac89e5b',
  bush_b: '28c98ac5abce9f404990d4b663123b4e', dead_birch: 'ed57ccfb80628894bb089e479eb0db11',
  dead_tree_a: 'fcd7a98e5edb9b74cb46ada092e23973', dead_tree_b: '539695c9e715c66db7feae6152fad545',
  fern_a: '9ba700a4f692c69c2b4e1fa106fdba7b', fern_b: '5a571329d8485a3d11296934729c49aa',
  grass_tuft: '9b4059b031008116cb26062f53e5b7ed', log_fallen: '05183d3414d9d4ad2e071109add69521',
  mushrooms: '09b2fe5e9924c8ca0aea35d091f63d02', pine_medium: '563c6501d8e3da75418c5f6c3bc8c9b9',
  pine_scraggly: '053015db129d82a1d58ca0e132bb7c25', pine_tall: 'f36be0527361ce27bb7b820badc5480d',
  rock_medium: '62893d9af970e6a78e22076bdfb58ae9', rock_small: '21ba58bfbab93e14eda00c2cfa2170e3',
  stump: '10900598a5b7a64da41da39d2eaf5671',
};

// ---------- stand-ins, the same size and orientation as the props ----------

function pine(tiers, height) {
  const parts = [new THREE.CylinderGeometry(0.11, 0.2, height, 6, 2).translate(0, height / 2, 0)];
  for (let i = 0; i < tiers; i++) {
    const t = i / tiers;
    parts.push(new THREE.ConeGeometry(2.2 * (1 - t * 0.8), 2.1 - t * 0.6, 7).translate(0, height * 0.32 + i * (height * 0.62 / tiers), 0));
  }
  return mergeGeometries(parts);
}
const STANDINS = {
  pine_tall: () => pine(6, 15), pine_medium: () => pine(5, 10), pine_scraggly: () => pine(4, 11.5),
  dead_tree_a: () => new THREE.CylinderGeometry(0.08, 0.22, 10.5, 5).translate(0, 5.25, 0),
  dead_tree_b: () => new THREE.CylinderGeometry(0.08, 0.22, 7.6, 5).translate(0, 3.8, 0),
  dead_birch: () => new THREE.CylinderGeometry(0.07, 0.13, 9.5, 6).translate(0, 4.75, 0),
  bush_a: () => new THREE.IcosahedronGeometry(0.7, 0).translate(0, 0.4, 0),
  bush_b: () => new THREE.IcosahedronGeometry(1.1, 0).translate(0, 0.5, 0),
  fern_a: () => new THREE.ConeGeometry(0.6, 0.6, 5).translate(0, 0.3, 0),
  fern_b: () => new THREE.ConeGeometry(0.7, 0.6, 5).translate(0, 0.3, 0),
  grass_tuft: () => new THREE.ConeGeometry(0.2, 0.55, 3).translate(0, 0.27, 0),
  rock_small: () => new THREE.DodecahedronGeometry(0.35, 0).scale(1, 0.6, 1),
  rock_medium: () => new THREE.DodecahedronGeometry(0.9, 0).scale(1, 0.6, 1),
  boulder: () => new THREE.DodecahedronGeometry(1.6, 0).scale(1, 0.7, 1),
  log_fallen: () => new THREE.CylinderGeometry(0.32, 0.32, 5.2, 7).rotateZ(Math.PI / 2).translate(0, 0.32, 0),
  stump: () => new THREE.CylinderGeometry(0.45, 0.6, 0.9, 7).translate(0, 0.45, 0),
  mushrooms: () => new THREE.ConeGeometry(0.12, 0.2, 6).translate(0, 0.1, 0),
};
const STANDIN_COLOR = {
  pine_tall: 0x2a4430, pine_medium: 0x2a4430, pine_scraggly: 0x2a4430, dead_tree_a: 0x4a4038, dead_tree_b: 0x4a4038,
  dead_birch: 0xcfcbbf, bush_a: 0x2b3d24, bush_b: 0x2b3d24, fern_a: 0x2f4a26, fern_b: 0x2f4a26, grass_tuft: 0x4a5a2a,
  rock_small: 0x6c6a66, rock_medium: 0x6c6a66, boulder: 0x5a6650, log_fallen: 0x4a4038, stump: 0x4a4038, mushrooms: 0xd9cfb8,
};

// ---------- placement ----------

export function buildForest(level) {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const group = level.group;
  const trees = []; // {x, z, r} for the creatures to hide behind
  const taken = [];
  const free = (x, z, r) => taken.every(([tx, tz, tr]) => Math.hypot(x - tx, z - tz) > r + tr);
  const inCabin = (x, z, pad = 0.6) => Math.abs(x) < 3 + pad && Math.abs(z) < 2.5 + pad;
  const spot = (min, max) => {
    const a = rnd() * Math.PI * 2, d = min + Math.sqrt(rnd()) * (max - min);
    return [Math.cos(a) * d, Math.sin(a) * d, d];
  };

  const lists = {}; // prop name -> {matrices, colors}
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const place = (name, x, y, z, yaw, sc, tiltX = 0, tiltZ = 0, shade = 0.12) => {
    const l = lists[name] ||= { matrices: [], colors: [] };
    q.setFromEuler(e.set(tiltX, yaw, tiltZ, 'YXZ'));
    l.matrices.push(m4.compose(p.set(x, y, z), q, s.set(sc, sc * (0.92 + rnd() * 0.16), sc)).clone());
    const v = 1 - shade + rnd() * shade * 1.6; // slight brightness variety
    l.colors.push(new THREE.Color(v, v * (0.97 + rnd() * 0.06), v));
  };
  const climbable = (x, z, r, h) => level.addCollider(new BoxCollider(new THREE.Vector3(x, h / 2, z), new THREE.Vector3(r, h / 2, r)));

  // Trees: pines most of all, then dead trees and pale birches.
  for (let i = 0; i < 260; i++) {
    const [x, z, d] = spot(i < 25 ? CLEARING : CLEARING + 2, FAR);
    const r = rnd();
    const kind = r < 0.7 ? pick(['pine_tall', 'pine_medium', 'pine_medium', 'pine_scraggly'])
      : r < 0.87 ? pick(['dead_tree_a', 'dead_tree_b']) : 'dead_birch';
    const room = kind.startsWith('pine') ? 1.3 : 0.8;
    if (!free(x, z, room)) continue;
    taken.push([x, z, room]);
    const sc = 0.8 + rnd() * 0.4;
    const lean = kind.startsWith('dead') ? 0.08 : 0.03;
    place(kind, x, 0, z, rnd() * 6.28, sc, (rnd() - 0.5) * lean, (rnd() - 0.5) * lean);
    const trunk = (kind === 'dead_birch' ? 0.14 : 0.22) * sc;
    if (d < COLLIDE) { climbable(x, z, trunk, 10); trees.push({ x, z, r: trunk }); }
  }

  // Stumps and fallen logs (both climbable).
  for (let i = 0; i < 22; i++) {
    const [x, z, d] = spot(6, FAR * 0.8);
    if (!free(x, z, 0.7)) continue;
    taken.push([x, z, 0.7]);
    const sc = 0.7 + rnd() * 0.5;
    place('stump', x, 0, z, rnd() * 6.28, sc);
    if (d < COLLIDE) level.addCollider(new BoxCollider(new THREE.Vector3(x, 0.4 * sc, z), new THREE.Vector3(0.5 * sc, 0.4 * sc, 0.5 * sc)));
  }
  for (let i = 0; i < 16; i++) {
    const [x, z, d] = spot(7, FAR * 0.75);
    if (!free(x, z, 2.7)) continue;
    taken.push([x, z, 2.7]);
    const yaw = rnd() * Math.PI, sc = 0.8 + rnd() * 0.4;
    place('log_fallen', x, 0, z, yaw, sc, 0, 0, 0.08);
    if (d < COLLIDE) {
      const qq = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
      level.addCollider(new BoxCollider(new THREE.Vector3(x, 0.32 * sc, z), new THREE.Vector3(2.6 * sc, 0.32 * sc, 0.32 * sc), qq));
    }
  }

  // Rocks: pebbles to boulders you can stand on.
  for (let i = 0; i < 80; i++) {
    const [x, z, d] = spot(5, FAR);
    if (inCabin(x, z, 2)) continue;
    const r = rnd(), kind = r < 0.55 ? 'rock_small' : r < 0.85 ? 'rock_medium' : 'boulder';
    const size = { rock_small: 0.4, rock_medium: 1, boulder: 1.8 }[kind];
    if (!free(x, z, size * 0.8)) continue;
    taken.push([x, z, size * 0.8]);
    const sc = 0.7 + rnd() * 0.6;
    place(kind, x, 0, z, rnd() * 6.28, sc, (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.3);
    if (kind !== 'rock_small' && d < COLLIDE) {
      level.addCollider(new BoxCollider(new THREE.Vector3(x, size * 0.3 * sc, z), new THREE.Vector3(size * 0.75 * sc, size * 0.35 * sc, size * 0.75 * sc)));
    }
  }

  // Bushes in clumps, ferns and grass everywhere, mushrooms near the wood.
  for (let i = 0; i < 75; i++) {
    const [cx, cz] = spot(6.5, FAR);
    for (let k = 0, n = 1 + Math.floor(rnd() * 3); k < n; k++) {
      const x = cx + (rnd() - 0.5) * 2.5, z = cz + (rnd() - 0.5) * 2.5;
      if (!inCabin(x, z, 2)) place(pick(['bush_a', 'bush_b']), x, 0, z, rnd() * 6.28, 0.6 + rnd() * 0.6);
    }
  }
  for (let i = 0; i < 520; i++) {
    const [x, z, d] = spot(i < 90 ? 3.8 : 6.5, FAR);
    if (inCabin(x, z, 0.8)) continue;
    const kind = d < 8 ? 'grass_tuft' : pick(['fern_a', 'fern_b', 'grass_tuft', 'grass_tuft']);
    place(kind, x, 0, z, rnd() * 6.28, 0.7 + rnd() * 0.7);
  }
  for (let i = 0; i < 70; i++) {
    const [x, z] = spot(6, FAR * 0.7);
    place('mushrooms', x, 0, z, rnd() * 6.28, 0.8 + rnd() * 0.8);
  }

  // Leaf litter patches and a wall of dark trunks past the edge (simple shapes, no props).
  const litterMat = PS1.material({ map: tex('ForestFloor', 1, 1), color: 0xa88a62 });
  const litter = [];
  for (let i = 0; i < 110; i++) {
    const [x, z] = spot(4.5, FAR);
    if (inCabin(x, z, 1)) continue;
    const sc = 0.6 + rnd() * 1.6;
    q.setFromEuler(e.set(0, rnd() * 6.28, 0));
    litter.push(m4.compose(p.set(x, 0.04 + rnd() * 0.01, z), q, s.set(sc, 1, sc * (0.6 + rnd() * 0.6))).clone());
  }
  addInstanced(group, new THREE.CircleGeometry(1, 7).rotateX(-Math.PI / 2), litterMat, litter);
  const wall = [];
  for (let i = 0; i < 160; i++) {
    const a = rnd() * Math.PI * 2, d = FAR + 2 + rnd() * 8, sc = 0.9 + rnd() * 0.6;
    q.setFromEuler(e.set(0, rnd() * 6.28, 0));
    wall.push(m4.compose(p.set(Math.cos(a) * d, 0, Math.sin(a) * d), q, s.set(sc * 1.6, sc, sc * 1.6)).clone());
  }
  addInstanced(group, new THREE.ConeGeometry(1.5, 16, 5, 1).translate(0, 8, 0), PS1.material({ color: 0x0d140f }), wall);

  // Draw each prop kind: stand-in now, the real prop as soon as it loads.
  const loader = new GLTFLoader();
  for (const [name, l] of Object.entries(lists)) {
    const standin = addInstanced(group, STANDINS[name](), PS1.material({ color: STANDIN_COLOR[name] }), l.matrices, l.colors);
    loadProp(loader, name, (geo) => {
      if (!standin.parent) return; // level already gone
      const mat = PS1.material({ vertexColors: true, side: THREE.DoubleSide });
      addInstanced(group, geo, mat, l.matrices, l.colors);
      group.remove(standin);
      standin.geometry.dispose();
    });
  }
  return trees;
}

function addInstanced(group, geo, mat, matrices, colors) {
  const im = new THREE.InstancedMesh(geo, mat, matrices.length);
  matrices.forEach((m, i) => im.setMatrixAt(i, m));
  if (colors) colors.forEach((c, i) => im.setColorAt(i, c));
  im.frustumCulled = false; // spread all around; culling the whole batch would pop
  group.add(im);
  return im;
}

const geoCache = new Map();
function loadProp(loader, name, done, i = 0) {
  if (geoCache.has(name)) { done(geoCache.get(name)); return; }
  const url = [`/_blob/${PROP_BLOBS[name]}`, `assets/props/${name}.glb`][i];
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
