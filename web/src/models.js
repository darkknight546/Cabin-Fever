// The characters' models: the cloaked figure every player has, and the monsters.
//
// Each file is fetched and read once, and everyone who needs it gets a body of their own. It's tried
// as embedded glTF JSON first (a text file the artifact host serves), then as the original .glb.
//
// Nothing stands in for a character while its model is on the way: until then it just isn't drawn.
// So a download that fails is tried again until it works.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const AGAIN = [1, 3, 6, 12]; // seconds to wait after each failure (the last one from then on)

const files = new Map();

async function fetchModel(name) {
  const loader = new GLTFLoader();
  for (let failures = 0; ; failures++) {
    for (const type of ['json', 'glb']) {
      try { return await loader.loadAsync(`assets/models/${name}.${type}`); } catch (err) { console.warn(`${name}.${type} didn't load`, err); }
    }
    await new Promise((next) => { setTimeout(next, AGAIN[Math.min(failures, AGAIN.length - 1)] * 1000); });
  }
}

/** A character's model by name: {scene: a body of its own, animations: the clips it can play}. */
export async function loadModel(name) {
  if (!files.has(name)) files.set(name, fetchModel(name));
  const { scene, animations } = await files.get(name);
  return { scene: SkeletonUtils.clone(scene), animations };
}
