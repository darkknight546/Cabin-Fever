// The characters' models: the cloaked figure every player has, and the monsters. And props with parts
// that move: the breaker box and the supply crates. (The woods' own props are forest.js's.)
//
// Each file is fetched and read once, and everyone who needs it gets a body of their own. It's tried
// as embedded glTF JSON first (a text file the artifact host serves), then as the original .glb.
//
// Nothing stands in for a model while it's on the way: until then it just isn't drawn. So a download
// that fails is tried again until it works.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import * as PS1 from './ps1.js';

const AGAIN = [1, 3, 6, 12]; // seconds to wait after each failure (the last one from then on)

const files = new Map(), props = new Map();

async function fetchModel(name) {
  const loader = new GLTFLoader();
  for (let failures = 0; ; failures++) {
    for (const type of ['json', 'glb']) {
      try { return await loader.loadAsync(`assets/${name}.${type}`); } catch (err) { console.warn(`${name}.${type} didn't load`, err); }
    }
    await new Promise((next) => { setTimeout(next, AGAIN[Math.min(failures, AGAIN.length - 1)] * 1000); });
  }
}

/** A character's model by name: {scene: a body of its own, animations: the clips it can play}. */
export async function loadModel(name) {
  if (!files.has(name)) files.set(name, fetchModel(`models/${name}`));
  const { scene, animations } = await files.get(name);
  return { scene: SkeletonUtils.clone(scene), animations };
}

/** A prop by name: {root: one of your own, parts: what it's made of, by name}. Every copy shares its shapes and materials. */
export async function loadProp(name) {
  if (!props.has(name)) props.set(name, fetchModel(`props/${name}`).then(({ scene }) => PS1.convert(scene)));
  const root = (await props.get(name)).clone(), parts = {};
  root.traverse((o) => { if (o.name) parts[o.name] = o; });
  return { root, parts };
}
