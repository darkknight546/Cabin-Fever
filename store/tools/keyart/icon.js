// The app icon's picture: the Stilt leaning out from behind a tree at night, its long fingers
// curled around the bark, rendered from the game's own model and textures.
//
// render.mjs --icon loads icon.html, which runs this, and calls window.renderIcon(). It returns three
// 1024 px images, already flipped so the tree stands on the left: the render on a transparent
// background, a mask of the trunk where it can be seen, and the trunk's whole outline.
// make-icons.py puts them over the icon's night background and makes every icon size.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import * as PS1 from 'ps1';

const KIT = '/kit/assets/';
const SIZE = 1024;
const deg = Math.PI / 180;

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
renderer.setPixelRatio(1);
renderer.setSize(SIZE, SIZE, false);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
PS1.setup(renderer, scene, { fogColor: 0x0b1018, fogNear: 50, fogFar: 200 });
scene.background = null; // transparent: make-icons.py draws the background
PS1.uniforms.uSnap.value = 0.001;
PS1.uniforms.uGrain.value = 0;

// Lights: cool fill, a soft key from the front left (as seen in the finished icon), and the cold
// glow behind the trees as a rim.
scene.add(new THREE.HemisphereLight(0x5a6a78, 0x0a0c0c, 0.8));
const key = new THREE.DirectionalLight(0xdfe6ea, 1.5);
key.position.set(-1.5, 2.6, -3);
scene.add(key);
const rim = new THREE.DirectionalLight(0x9fd0c8, 2.4);
rim.position.set(2.5, 2.5, 3);
scene.add(rim);

const [gltf, bark] = await Promise.all([
  new GLTFLoader().loadAsync(KIT + 'models/stilt.json'),
  new THREE.TextureLoader().loadAsync(KIT + 'textures/Bark.png'),
]);
PS1.texture(bark);
bark.wrapS = bark.wrapT = THREE.RepeatWrapping;
bark.repeat.set(2, 3);

// ---------------------------------------------------------------- posing helpers
const wp = (o) => o.getWorldPosition(new THREE.Vector3());

// Turn joint j about its own position so that the world point `from` moves to `to`.
function aim(j, from, to) {
  j.updateMatrixWorld(true);
  const p = wp(j);
  const turn = new THREE.Quaternion().setFromUnitVectors(from.clone().sub(p).normalize(), to.clone().sub(p).normalize());
  const parent = j.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
  j.quaternion.copy(parent.multiply(turn.multiply(j.getWorldQuaternion(new THREE.Quaternion()))));
  j.updateMatrixWorld(true);
}

// Cyclic coordinate descent: bring `end` to `target` by turning the joints of `chain`.
function reach(chain, end, target) {
  for (let i = 0; i < 30; i++) for (let k = chain.length - 1; k >= 0; k--) aim(chain[k], wp(end), target);
}

// A point on the trunk's surface: angle 0 faces +x, -90 deg faces the camera (-z).
const onTrunk = (c, r, angle, y) => new THREE.Vector3(c.x + r * Math.cos(angle), y, c.z + r * Math.sin(angle));

// Lay one finger (joints a, b, c) along the trunk's surface from where its base is, rising by `rise`
// per joint, so it curls around the bark towards the camera.
function wrapFinger(model, names, c, r, rise) {
  const [a, b, tip] = names.map((n) => model.getObjectByName(n));
  const base = wp(a);
  let angle = Math.atan2(base.z - c.z, base.x - c.x);
  let y = base.y;
  for (const [joint, child] of [[a, b], [b, tip]]) {
    const len = wp(child).distanceTo(wp(joint));
    angle -= 2 * Math.asin(Math.min(1, Math.sqrt(Math.max(0, len * len - rise * rise)) / (2 * r)));
    y += rise;
    aim(joint, wp(child), onTrunk(c, r, angle, y));
  }
  // The last bone has no child: it points along its own +y. Keep it on the surface too.
  const p = wp(tip);
  const along = new THREE.Vector3(0, 1, 0).applyQuaternion(tip.getWorldQuaternion(new THREE.Quaternion()));
  aim(tip, p.clone().add(along.multiplyScalar(0.12)), onTrunk(c, r, angle - 2 * Math.asin(0.12 / (2 * r)), p.y));
}

// ---------------------------------------------------------------- the scene
// Everything is laid out with the tree on the right; the finished pictures are flipped.
const stilt = cloneSkinned(gltf.scene);
PS1.convert(stilt, { snapScale: 0.6 });
const mixer = new THREE.AnimationMixer(stilt);
mixer.clipAction(gltf.animations.find((a) => a.name === 'Peek')).play();
mixer.setTime(2.4); // leaning out, head tilted
scene.add(stilt);
stilt.updateMatrixWorld(true);

// The far arm goes behind the body, out of sight.
reach(['shoulderR', 'elbowAR', 'elbowBR'].map((n) => stilt.getObjectByName(n)), stilt.getObjectByName('wristR'), new THREE.Vector3(0, 1.4, 0.4));
// The jaw hangs a little more open.
stilt.getObjectByName('jaw').rotation.x += 14 * deg;
stilt.updateMatrixWorld(true);

// The trunk stands between the camera and the Stilt; the near hand reaches around it.
const trunkAt = new THREE.Vector3(-0.15, 0, -0.62);
const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28 * 0.92, 0.28, 8, 14, 8), PS1.material({ map: bark, color: 0x383834 }));
trunk.position.set(trunkAt.x, 3.5, trunkAt.z);
trunk.rotation.y = 0.3;
scene.add(trunk);

const wrist = stilt.getObjectByName('wristL');
reach(['shoulderL', 'elbowAL', 'elbowBL'].map((n) => stilt.getObjectByName(n)), wrist, new THREE.Vector3(0.07, 2.24, -0.4));
aim(wrist, wp(stilt.getObjectByName('f1aL')), new THREE.Vector3(0.15, 2.24, -0.556)); // palm towards the trunk's edge
['f0', 'f1', 'f2', 'f3'].forEach((f, i) => wrapFinger(stilt, [f + 'aL', f + 'bL', f + 'cL'], trunkAt, 0.305, (i - 1.5) * 0.04 - 0.012));

const head = wp(stilt.getObjectByName('head'));
const look = head.clone().add(new THREE.Vector3(-0.07, -0.05, 0));
const camera = new THREE.PerspectiveCamera(19, 1, 0.05, 100);
camera.position.copy(look).add(new THREE.Vector3(0, 0, -2.6));
camera.lookAt(look);

// ---------------------------------------------------------------- output
const flip = document.createElement('canvas');
flip.width = flip.height = SIZE;
const ctx = flip.getContext('2d');
function grab() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, SIZE, SIZE);
  ctx.setTransform(-1, 0, 0, 1, SIZE, 0);
  ctx.drawImage(renderer.domElement, 0, 0);
  return flip.toDataURL('image/png');
}

window.renderIcon = () => {
  const shots = {};
  renderer.setClearColor(0x000000, 0);
  PS1.update(renderer, camera);
  renderer.render(scene, camera);
  shots.stilt = grab();
  // Masks: white where the trunk shows (the Stilt, in black, still covers it), then the whole trunk.
  const saved = [];
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const black = new THREE.MeshBasicMaterial({ color: 0x000000 });
  scene.traverse((o) => { if (o.isMesh) { saved.push([o, o.material]); o.material = o === trunk ? white : black; } });
  renderer.setClearColor(0x000000, 1);
  renderer.render(scene, camera);
  shots['trunk-visible'] = grab();
  stilt.visible = false;
  renderer.render(scene, camera);
  shots.trunk = grab();
  stilt.visible = true;
  for (const [o, m] of saved) o.material = m;
  renderer.setClearColor(0x000000, 0);
  return shots;
};
window.iconReady = true;
