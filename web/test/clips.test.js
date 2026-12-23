// The clips are baked at 30 pictures a second and a headset shows 72 to 120: what it shows in between has to
// be on the way from the one to the next. Where a joint is rolled over by half a turn from one to the next,
// the hand or foot is flung out and back, which no film at 30 a second ever shows.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { shipped } from './shipped.js';

const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
const FPS = 30;

for (const name of ['hollow', 'crawler', 'stilt']) test(`nothing of the ${name} is flung about between two baked pictures`, async () => {
  const { scene, animations } = await new Promise((done, failed) => { new GLTFLoader().parse(shipped(name), '', done, failed); });
  const mixer = new THREE.AnimationMixer(scene), ends = [];
  scene.traverse((o) => { if (o.isBone && /^(hand[LR]|foot[LR]|ankle[LR]|head|headbase)$/i.test(o.name)) ends.push(o); });
  assert.ok(ends.length >= 5, `${ends.length} hands, feet and heads`);
  for (const clip of animations) {
    const action = mixer.clipAction(clip).setLoop(THREE.LoopOnce);
    action.clampWhenFinished = true;
    const at = (t) => {
      mixer.stopAllAction();
      action.reset().play();
      mixer.setTime(Math.min(t, clip.duration - 1e-5));
      scene.updateMatrixWorld(true);
      return ends.map((b) => ({ p: b.getWorldPosition(new THREE.Vector3()), q: b.getWorldQuaternion(new THREE.Quaternion()) }));
    };
    let was = at(0);
    for (let f = 0; f < Math.round(clip.duration * FPS); f++) {
      const between = at((f + 0.5) / FPS), is = at((f + 1) / FPS);
      ends.forEach(({ name: end }, i) => {
        const off = between[i].p.distanceTo(was[i].p.clone().lerp(is[i].p, 0.5)), turned = THREE.MathUtils.radToDeg(between[i].q.angleTo(was[i].q.clone().slerp(is[i].q, 0.5)));
        assert.ok(off < 0.15 && turned < 30, `${clip.name}, just after ${(f / FPS).toFixed(2)} s: ${end} is ${(off * 100).toFixed(0)} cm and ${turned.toFixed(0)} degrees off its way`);
      });
      was = is;
    }
  }
});
