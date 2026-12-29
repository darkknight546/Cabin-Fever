// Key art for the store listing: a clearing at night, the cabin with its lamps lit and the door
// ajar, and a Hollow caught in your flashlight as it peeks out from behind a tree.
//
// Built from the game's own art kit (PS1 material, CC0 photo textures, forest props, the Hollow),
// so the covers look like the game. render.mjs loads this page in headless Chromium and calls
// window.renderShot() once per cover size.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import * as PS1 from 'ps1';

const KIT = '/kit/assets/';
const FOG = 0x0b1018;

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
PS1.setup(renderer, scene, { fogColor: FOG, fogNear: 9, fogFar: 52 });
PS1.uniforms.uSnap.value = 0.0015;
PS1.uniforms.uGrain.value = 0;
const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 400);

const manager = new THREE.LoadingManager();
const loaded = new Promise((resolve, reject) => { manager.onLoad = resolve; manager.onError = (u) => reject(new Error('failed to load ' + u)); });
const tl = new THREE.TextureLoader(manager);
const gltfLoader = new GLTFLoader(manager);
const texCache = new Map();
function tex(path, rx = 1, ry = rx, opts = {}) {
  const key = `${path}|${rx}|${ry}`;
  if (!texCache.has(key)) {
    const t = PS1.texture(tl.load(KIT + 'textures/' + path), opts);
    t.repeat.set(rx, ry);
    texCache.set(key, t);
  }
  return texCache.get(key);
}

let seed = 20261220;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const range = (a, b) => a + rnd() * (b - a);

// ---------------------------------------------------------------- lights
scene.add(new THREE.HemisphereLight(0x26365a, 0x0d0b09, 1.35));
const moon = new THREE.DirectionalLight(0x8ea4d8, 1.5);
moon.position.set(16, 18, -10);
scene.add(moon);

// ---------------------------------------------------------------- sky with moon
const MOON_DIR = new THREE.Vector3(0.35, 0.42, -1).normalize();
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: {
    uStars: { value: tex('camp/NightSky.png', 1) },
    uHorizon: { value: new THREE.Color(FOG) },
    uZenith: { value: new THREE.Color(0x03050a) },
    uMoonDir: { value: MOON_DIR },
  },
  vertexShader: /* glsl */`
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D uStars;
    uniform vec3 uHorizon, uZenith, uMoonDir;
    varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      float up = clamp(d.y, 0.0, 1.0);
      vec3 col = mix(uHorizon, uZenith, smoothstep(0.02, 0.55, up));
      vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.1415927 + 0.5) * vec2(4.0, 2.0);
      vec3 stars = texture2D(uStars, uv).rgb;
      col += stars * smoothstep(0.08, 0.45, up) * 0.55;
      float m = max(dot(d, normalize(uMoonDir)), 0.0);
      col += vec3(0.62, 0.70, 0.86) * (pow(m, 12.0) * 0.16 + pow(m, 90.0) * 0.35);
      col = mix(col, vec3(0.88, 0.90, 0.94), smoothstep(0.99955, 0.99975, m));
      gl_FragColor = vec4(col, 1.0);
      #include <colorspace_fragment>
    }`,
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 48, 24), skyMat);
sky.renderOrder = -1;
scene.add(sky);

// ---------------------------------------------------------------- ground
{
  const size = 180, seg = 90;
  const g = new THREE.PlaneGeometry(size, size, seg, seg).rotateX(-Math.PI / 2);
  const pos = g.attributes.position, colors = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const bump = r < 8 ? 0 : (Math.sin(x * 0.37) * Math.cos(z * 0.29) + Math.sin(x * 0.11 + z * 0.17)) * 0.18 * Math.min(1, (r - 8) / 6);
    pos.setY(i, bump);
    const n = 0.72 + rnd() * 0.28;
    colors.push(n, n * 0.97, n * 0.92);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  scene.add(new THREE.Mesh(g, PS1.material({ map: tex('ForestFloor.png', size / 1.5, size / 1.5, { anisotropy: 4 }), vertexColors: true })));
}

// ---------------------------------------------------------------- the cabin
// The game's cabin (web/src/levels/cabin-build.js): ten metres of logs by eight, eleven logs high under
// a 30 degree shingled roof, a porch all along the front under a tin roof, a railing with a gap at the
// door, and the stone chimney on the left gable. Its own frame is the game's: the front is +Z and the
// middle of the room is 0, 0. Where it stands in the shot is up to the layout (render.mjs).
const HX = 5, HZ = 4;                // half width (x) and half depth (z), to the middle of the logs
const R = 0.13, S = 0.26, ROWS = 11; // log radius, row spacing, rows
const WALL_H = R + (ROWS - 1) * S + R;
const OVER = 0.24;                   // logs stick out past the corners
const OUT_X = HX + R, OUT_Z = HZ + R; // outer faces
const PITCH = Math.PI / 6;
const RIDGE = WALL_H + Math.tan(PITCH) * OUT_Z;
const DOOR_X = 1.2;
const cabin = new THREE.Group();
scene.add(cabin);

const logEndMat = PS1.material({ map: tex('cabin/LogEnd.png', 1) });
const logMatCache = new Map();
function logMat(len) {
  const k = Math.round(len * 4) / 4;
  if (!logMatCache.has(k)) logMatCache.set(k, PS1.material({ map: tex('cabin/LogWall.png', 1, k) }));
  return logMatCache.get(k);
}
function log(axis, length, x, y, z) {
  const g = new THREE.CylinderGeometry(R, R * 1.04, length, 10, 1);
  if (axis === 'x') g.rotateZ(Math.PI / 2); else g.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(g, [logMat(length), logEndMat, logEndMat]);
  m.position.set(x, y, z);
  m.rotation[axis === 'x' ? 'x' : 'z'] = rnd() * 6.28;
  cabin.add(m);
}
// Openings, where the game has them: [wall, centre along the wall, width, bottom, top]
const OPENINGS = [
  ['front', -2.4, 0.9, 0.8, 1.72],
  ['front', DOOR_X, 1.05, 0, 2.15],
  ['left', 0.4, 0.9, 0.8, 1.72],
  ['right', 0.2, 0.9, 0.8, 1.72],
  ['back', 2.2, 0.9, 0.8, 1.72],
];
function wall(name, axis, fixed, half, rowOffset) {
  for (let i = 0; i < ROWS; i++) {
    const y = R + i * S + rowOffset;
    if (y > WALL_H) break;
    let start = -half - OVER;
    const cuts = OPENINGS.filter((o) => o[0] === name && y > o[3] - R * 0.4 && y < o[4] + R * 0.4)
      .map((o) => [o[1] - o[2] / 2, o[1] + o[2] / 2]).sort((a, b) => a[0] - b[0]);
    for (const [a, b] of [...cuts, [half + OVER, Infinity]]) {
      const len = a - start;
      if (len > 0.05) {
        const mid = (start + a) / 2;
        if (axis === 'x') log('x', len, mid, y, fixed); else log('z', len, fixed, y, mid);
      }
      start = b;
    }
  }
}
wall('front', 'x', HZ, HX, 0);
wall('back', 'x', -HZ, HX, 0);
wall('left', 'z', -HX, HZ, S / 2);
wall('right', 'z', HX, HZ, S / 2);
// Gables: shorter and shorter logs up to the ridge, on the side walls.
for (let y = WALL_H + S / 2; y < RIDGE - 0.1; y += S) {
  const half = OUT_Z * (1 - (y - WALL_H) / (RIDGE - WALL_H));
  log('z', half * 2, -HX, y, 0);
  log('z', half * 2, HX, y, 0);
}
// Roof: two slopes of shakes, with a ridge log.
{
  const eave = OUT_Z + 0.45, drop = Math.tan(PITCH) * eave, len = eave / Math.cos(PITCH), width = (OUT_X + 0.35) * 2;
  const shakes = tex('cabin/RoofShingles.png', width / 1.5, len / 1.5);
  for (const s of [1, -1]) {
    const g = new THREE.BoxGeometry(width, 0.16, len);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, s > 0 ? 1 - uv.getY(i) : uv.getY(i));
    const roof = new THREE.Mesh(g, PS1.material({ map: shakes, color: 0xb8b0a4 }));
    roof.position.set(0, RIDGE + 0.08 - drop / 2, s * eave / 2);
    roof.rotation.x = s * PITCH;
    cabin.add(roof);
  }
  log('x', width + 0.1, 0, RIDGE + 0.12, 0);
}
// Chimney of river stone on the left gable.
{
  const h = 5.75;
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.9, h, 1.1), PS1.material({ map: tex('cabin/Stone.png', 1, h) }));
  m.position.set(-OUT_X - 0.3, h / 2, 2.1);
  cabin.add(m);
}
// The porch along the front: a low deck, posts, a railing with a gap at the door, a tin roof.
{
  const z0 = OUT_Z, z1 = OUT_Z + 1.75, x0 = -OUT_X - 0.25, x1 = OUT_X + 0.25, postZ = z1 - 0.15;
  const gap = [DOOR_X - 1.18, DOOR_X + 1.18];
  const posts = [x0 + 0.12, -3.55, -1.25, ...gap, 3.82, x1 - 0.12];
  const boards = PS1.material({ map: tex('cabin/FloorBoards.png', (x1 - x0) / 2, 1), color: 0x9a8a74 });
  const deck = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.14, z1 - z0), boards);
  deck.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
  cabin.add(deck);
  const roofIn = WALL_H - 0.32, roofOut = WALL_H - 0.6;
  const wood = PS1.material({ map: tex('cabin/DoorWood.png', 0.25, 2), color: 0x9a8a78 });
  const stick = (w, h, d, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wood);
    m.position.set(x, y, z);
    cabin.add(m);
  };
  for (const x of posts) stick(0.15, roofOut, 0.15, x, roofOut / 2, postZ);
  stick(x1 - x0, 0.15, 0.15, (x0 + x1) / 2, roofOut - 0.075, postZ);
  // The railing between the posts, but not across the gap at the door.
  for (let i = 0; i + 1 < posts.length; i++) {
    const a = posts[i] + 0.075, b = posts[i + 1] - 0.075;
    if (Math.abs(posts[i] - gap[0]) < 1e-6) continue;
    stick(b - a, 0.07, 0.07, (a + b) / 2, 0.92, postZ);
    stick(b - a, 0.05, 0.05, (a + b) / 2, 0.16, postZ);
    for (let x = a + 0.1; x < b - 0.04; x += 0.12) stick(0.035, 0.74, 0.035, x, 0.54, postZ);
  }
  // Its tin roof, from just under the eaves down to the front edge.
  const depth = z1 + 0.25 - z0, fall = roofIn - roofOut;
  const tin = new THREE.Mesh(new THREE.BoxGeometry(2 * (x1 + 0.15), 0.055, Math.hypot(depth, fall)),
    PS1.material({ map: tex('cabin/RoofTin.png', (x1 + 0.15) * 2 / 1.5, 1), color: 0x9c968c }));
  tin.position.set(0, (roofIn + roofOut) / 2 + 0.03, z0 + depth / 2);
  tin.rotation.x = Math.atan2(fall, depth);
  cabin.add(tin);
}
// Interior, seen through the windows and the open door: a warm, lit room.
{
  const w = (HX - R) * 2 - 0.1, d = (HZ - R) * 2 - 0.1, h = WALL_H;
  const inner = PS1.material({ map: tex('cabin/LogWall.png', 1, 3), color: 0xd9a87a, side: THREE.BackSide });
  const floor = PS1.material({ map: tex('cabin/FloorBoards.png', 4, 4), color: 0xd0a070, side: THREE.BackSide });
  const room = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [inner, inner, inner, floor, inner, inner]);
  room.position.y = h / 2 + 0.01;
  cabin.add(room);
  for (const [x, z] of [[-2.4, 2.4], [DOOR_X - 0.4, 2.2], [-4.0, 0.4]]) {
    const lamp = new THREE.PointLight(0xffa04a, 14, 4.6, 2);
    lamp.position.set(x, 1.9, z);
    cabin.add(lamp);
  }
  // A table and a candle on it for the eye to land on through the door.
  const table = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.08, 0.8), PS1.material({ map: tex('Planks.png', 1, 0.5), color: 0x8a6440 }));
  table.position.set(DOOR_X + 0.4, 0.78, 1.8);
  cabin.add(table);
  const flame = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.14), new THREE.MeshBasicMaterial({ color: 0xffc070, fog: false }));
  flame.position.set(DOOR_X + 0.4, 0.95, 1.8);
  cabin.add(flame);
}
// Window frames with lit curtains, and warm light spilling out of each one.
function windowAt(x, z, rotY) {
  const g = new THREE.Group();
  const frameMat = PS1.material({ map: tex('cabin/WindowFrame.png', 1, 1), color: 0xcfc6b6 });
  const W = 0.9, H = 0.92, t = 0.08;
  const bars = [[W + t * 2, t, 0, H / 2 + t / 2], [W + t * 2, t, 0, -H / 2 - t / 2], [t, H, -W / 2 - t / 2, 0], [t, H, W / 2 + t / 2, 0], [0.05, H, 0, 0], [W, 0.05, 0, 0.08]];
  for (const [bw, bh, bx, by] of bars) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.12), frameMat);
    b.position.set(bx, by, 0);
    g.add(b);
  }
  const curtain = PS1.material({ map: tex('cabin/Curtain.png', 1, 1), color: 0xffd9a8, emissive: 0x5a2a08, side: THREE.DoubleSide });
  for (const s of [-1, 1]) {
    const c = new THREE.Mesh(new THREE.PlaneGeometry(0.3, H), curtain);
    c.position.set(s * (W / 2 - 0.15), 0, -0.16);
    g.add(c);
  }
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshBasicMaterial({ color: 0xff9a40, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false }));
  glass.position.z = -0.02;
  g.add(glass);
  g.position.set(x, 1.26, z);
  g.rotation.y = rotY;
  cabin.add(g);
  const spill = new THREE.SpotLight(0xff9440, 22, 9, Math.PI / 3.2, 0.7, 1.5);
  const out = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
  spill.position.set(x - out.x * 0.4, 1.6, z - out.z * 0.4);
  spill.target.position.set(x + out.x * 3, 0, z + out.z * 3);
  cabin.add(spill, spill.target);
}
windowAt(-2.4, HZ + 0.02, 0);
windowAt(-HX - 0.02, 0.4, -Math.PI / 2);
// The front door, standing open a hand's width, light leaking around it.
{
  const doorMat = PS1.material({ map: tex('cabin/DoorWood.png', 1, 1) });
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.0, 2.1, 0.07), doorMat);
  door.geometry.translate(0.5, 1.05, 0);
  const hinge = new THREE.Group();
  hinge.position.set(DOOR_X - 0.52, 0.07, HZ - 0.05);
  hinge.rotation.y = 0.5;
  hinge.add(door);
  cabin.add(hinge);
  const spill = new THREE.SpotLight(0xffa050, 40, 12, Math.PI / 4, 0.6, 1.4);
  spill.position.set(DOOR_X + 0.15, 2.0, HZ - 0.6);
  spill.target.position.set(DOOR_X + 0.6, 0, HZ + 5);
  cabin.add(spill, spill.target);
  // The lantern on the wall by the door.
  const lantern = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, 0.16), new THREE.MeshBasicMaterial({ color: 0xffb860, fog: false }));
  lantern.position.set(DOOR_X + 0.85, 2.0, OUT_Z + 0.12);
  cabin.add(lantern);
  const ll = new THREE.PointLight(0xff9a48, 6, 7, 1.6);
  ll.position.copy(lantern.position).add(new THREE.Vector3(0, 0, 0.25));
  cabin.add(ll);
}
// Packed dirt in front of the porch.
{
  const dirt = new THREE.Mesh(new THREE.CircleGeometry(6.5, 24).rotateX(-Math.PI / 2),
    PS1.material({ map: tex('camp/Dirt.png', 8, 8), transparent: true, opacity: 0.85, depthWrite: false }));
  dirt.position.set(DOOR_X - 0.6, 0.01, OUT_Z + 3.2);
  cabin.add(dirt);
}
cabin.rotation.y = 0.18;
/** World (x, z) to the cabin's own frame, to keep plants and trees out of it. */
function toCabin(x, z) {
  const dx = x - cabin.position.x, dz = z - cabin.position.z, c = Math.cos(cabin.rotation.y), s = Math.sin(cabin.rotation.y);
  return [dx * c - dz * s, dx * s + dz * c];
}
const inCabinYard = (x, z, spare) => {
  const [lx, lz] = toCabin(x, z);
  return Math.abs(lx) < OUT_X + 0.5 + spare && lz > -OUT_Z - 0.5 - spare && lz < OUT_Z + 2.2 + spare;
};

// ---------------------------------------------------------------- forest
const atlas = PS1.texture(tl.load(KIT + 'textures/ForestAtlas.png'));
atlas.flipY = false;
const propMat = PS1.material({ map: atlas, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.5 });
const PROPS = ['pine_tall', 'pine_medium', 'pine_scraggly', 'dead_tree_a', 'dead_tree_b', 'dead_birch', 'bush_a', 'bush_b',
  'fern_a', 'fern_b', 'grass_tuft', 'rock_small', 'rock_medium', 'boulder', 'log_fallen', 'stump', 'mushrooms'];
const propGeo = {};
const propsReady = Promise.all(PROPS.map((n) => new Promise((resolve, reject) => {
  gltfLoader.load(KIT + 'props/' + n + '.json', (g) => {
    g.scene.traverse((o) => { if (o.isMesh && !propGeo[n]) propGeo[n] = o.geometry; });
    resolve();
  }, undefined, reject);
})));

let hollowGltf;
const hollowReady = new Promise((resolve, reject) => {
  gltfLoader.load(KIT + 'models/hollow.json', (g) => { hollowGltf = g; resolve(); }, undefined, reject);
});

// Textures used by build() must start loading now, so the loading manager waits for them.
const bark = PS1.material({ map: tex('Bark.png', 2, 7) });

// Where things go is decided per shot (render.mjs), so the forest is built once the layout is known.
let forest = null;
function place(kind, list) {
  const mesh = new THREE.InstancedMesh(propGeo[kind], propMat, list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  list.forEach(([x, z, scale, rot], i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot);
    s.setScalar(scale);
    p.set(x, 0, z);
    mesh.setMatrixAt(i, m.compose(p, q, s));
  });
  mesh.frustumCulled = false;
  forest.add(mesh);
}
function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

const hollows = [];
function addHollow(x, z, faceX, faceZ, clip, time, scale = 1) {
  const m = cloneSkinned(hollowGltf.scene);
  PS1.convert(m, { snapScale: 0.6 });
  m.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  m.position.set(x, 0, z);
  // A negative scale mirrors the pose (Peek leans to the Hollow's right; mirrored, to its left).
  m.scale.set(scale, Math.abs(scale), Math.abs(scale));
  // The model faces -Z: turn it to face the given point.
  m.rotation.y = Math.atan2(-(faceX - x), -(faceZ - z));
  scene.add(m);
  const mixer = new THREE.AnimationMixer(m);
  const c = hollowGltf.animations.find((a) => a.name === clip);
  const action = mixer.clipAction(c);
  action.play();
  mixer.setTime(time);
  hollows.push({ m, mixer });
  return m;
}

// ---------------------------------------------------------------- shots
// layout: { cam: [x,y,z], look: [x,y,z], fov, peek: {dist, side, height}, ... }
let built = false;
function build(layout) {
  if (built) return;
  built = true;
  if (layout.cabin) {
    cabin.position.set(layout.cabin.x, 0, layout.cabin.z);
    cabin.rotation.y = layout.cabin.rot;
    cabin.updateMatrixWorld(true);
  }
  forest = new THREE.Group();
  scene.add(forest);
  const [cx, , cz] = layout.cam;
  const lists = Object.fromEntries(PROPS.map((n) => [n, []]));
  // Trees in a ring round the clearing, kept out of the line from the camera to the cabin.
  const trees = ['pine_tall', 'pine_tall', 'pine_medium', 'pine_medium', 'pine_scraggly', 'dead_tree_a', 'dead_tree_b', 'dead_birch'];
  for (let i = 0; i < 900; i++) {
    const a = rnd() * Math.PI * 2, d = 10 + Math.pow(rnd(), 0.8) * 70;
    const x = Math.cos(a) * d, z = Math.sin(a) * d + 1;
    if (distToSegment(x, z, cx, cz, 0, 1) < 4.5) continue;
    if (Math.hypot(x - cx, z - cz) < 7.5 || inCabinYard(x, z, 1.5)) continue;
    const kind = trees[Math.floor(rnd() * trees.length)];
    lists[kind].push([x, z, range(0.8, 1.25), rnd() * 6.28]);
  }
  // Undergrowth everywhere except the packed dirt and right under the camera.
  const small = ['fern_a', 'fern_b', 'grass_tuft', 'grass_tuft', 'grass_tuft', 'bush_a', 'bush_b', 'rock_small', 'mushrooms'];
  for (let i = 0; i < 2600; i++) {
    const a = rnd() * Math.PI * 2, d = 4 + Math.pow(rnd(), 0.7) * 40;
    const x = Math.cos(a) * d, z = Math.sin(a) * d + 2;
    if (inCabinYard(x, z, 0.3) || Math.hypot(x - 0.3, z - 4.2) < 6) continue;
    { const [lx, lz] = toCabin(x, z); if (Math.hypot(lx - (DOOR_X - 0.6), lz - (OUT_Z + 3.2)) < 6) continue; }
    const fromCam = Math.hypot(x - cx, z - cz);
    const kind = small[Math.floor(rnd() * small.length)];
    // Keep the near ground open: only low plants close to the camera, no bushes in the view.
    if (fromCam < (kind.startsWith('bush') ? 12 : 3.5)) continue;
    if (kind.startsWith('bush') && distToSegment(x, z, cx, cz, 0, 1) < 6) continue;
    // Nothing between you and a Hollow.
    if ((layout.hollows || []).some(([hx, hz]) => distToSegment(x, z, cx, cz, hx, hz) < 1.4)) continue;
    lists[kind].push([x, z, range(0.7, 1.2), rnd() * 6.28]);
  }
  for (const [kind, x, z, s, r] of layout.extras || []) lists[kind].push([x, z, s, r]);
  // Big foreground trunks: plain tapered cylinders that run out of the top of the frame.
  for (const [x, z, r] of layout.trunks || []) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.8, r * 1.15, 16, 9, 6), bark);
    t.geometry.translate(0, 8 - 0.3, 0);
    t.position.set(x, 0, z);
    t.rotation.y = rnd() * 6.28;
    forest.add(t);
  }
  for (const n of PROPS) if (lists[n].length) place(n, lists[n]);
  for (const h of layout.hollows || []) addHollow(...h);
}

function aimCamera(shot) {
  camera.fov = shot.fov;
  camera.aspect = shot.w / shot.h;
  camera.position.set(...shot.cam);
  camera.lookAt(new THREE.Vector3(...shot.look));
  if (shot.roll) camera.rotateZ(shot.roll);
  camera.updateProjectionMatrix();
  if (shot.moon) skyMat.uniforms.uMoonDir.value.set(...shot.moon).normalize();
}

// The flashlight in your hand, aimed at whatever the shot says.
const torch = new THREE.SpotLight(0xfff1dc, 0, 30, Math.PI / 11, 0.85, 1.2);
scene.add(torch, torch.target);

window.renderShot = async (shot) => {
  await loaded; await propsReady; await hollowReady;
  build(shot.layout);
  renderer.setSize(shot.w, shot.h, false);
  aimCamera(shot);
  if (shot.torch) {
    torch.intensity = shot.torch.intensity ?? 60;
    torch.position.set(...(shot.torch.from || shot.cam));
    if (shot.torch.at === 'head') {
      scene.updateMatrixWorld(true);
      hollows[0].m.getObjectByName('head').getWorldPosition(torch.target.position);
    } else torch.target.position.set(...shot.torch.at);
    torch.angle = shot.torch.angle ?? Math.PI / 11;
    torch.distance = shot.torch.distance ?? 30;
  } else torch.intensity = 0;
  PS1.update(renderer, camera);
  renderer.render(scene, camera);
  renderer.render(scene, camera);
  return renderer.domElement.toDataURL('image/png');
};
// Floodlight everything (render.mjs --debug) to check the layout.
const debugHemi = new THREE.HemisphereLight(0xffffff, 0x888888, 0);
scene.add(debugHemi);
window.debugInfo = () => hollows.map((h) => {
  const b = new THREE.Box3().setFromObject(h.m, true);
  return { pos: h.m.position.toArray().map((v) => +v.toFixed(2)), min: b.min.toArray().map((v) => +v.toFixed(2)), max: b.max.toArray().map((v) => +v.toFixed(2)) };
});
window.debugLight = (on) => { debugHemi.intensity = on ? 3 : 0; scene.fog.far = on ? 1000 : 52; };
window.keyartReady = true;
