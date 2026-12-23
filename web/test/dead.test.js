// What hangs in the trees out in the woods: where it is, that its rope goes round a real limb, and how it swings.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';

globalThis.document = {
  createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }),
  createElement: () => ({ width: 0, height: 0, getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }) }),
};
THREE.FileLoader.prototype.load = () => {}; // (nothing is drawn here)
const { placeDead, HANGS, LIMBS, Dead } = await import('../src/levels/dead.js');
const { layoutForest, distanceToPath } = await import('../src/levels/forest-layout.js');
const { GENERATOR, TRAIL } = await import('../src/levels/generator.js');
const { placeMatrix } = await import('../src/levels/forest.js');

const V = (x, y, z) => new THREE.Vector3(x, y, z), DT = 1 / 72;
const layout = layoutForest({ // as in levels/cabin.js
  radius: 120, seed: 7,
  exclude: (x, z, pad = 0.6) => x > -4.3 - pad && x < 5.3 + pad && z > -4 - pad && z < 4.9 + pad,
  reserve: [[GENERATOR.x, GENERATOR.z, GENERATOR.clearing]],
  paths: [{ points: TRAIL, width: 2.6 }],
});
const file = (name) => new URL(`../assets/props/${name}.json`, import.meta.url);
function shape(name) {
  const g = JSON.parse(fs.readFileSync(file(name), 'utf8')), bin = Buffer.from(g.buffers[0].uri.split(',')[1], 'base64');
  const read = (i, T, n) => { const a = g.accessors[i], v = g.bufferViews[a.bufferView], at = bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0); return new T(bin.buffer.slice(at, at + a.count * n * T.BYTES_PER_ELEMENT)); };
  const p = g.meshes[0].primitives[0];
  return { pos: read(p.attributes.POSITION, Float32Array, 3), index: read(p.indices, g.accessors[p.indices].componentType === 5125 ? Uint32Array : Uint16Array, 1) };
}
/** Metres from a point to the nearest triangle of a shape. */
function distance({ pos, index }, p) {
  const t = new THREE.Triangle(), out = V(0, 0, 0);
  let best = Infinity;
  for (let i = 0; i < index.length; i += 3) {
    [t.a, t.b, t.c].forEach((v, k) => v.fromArray(pos, index[i + k] * 3));
    best = Math.min(best, t.closestPointToPoint(p, out).distanceTo(p));
  }
  return best;
}

test('every rope goes round a real limb of its tree', () => {
  for (const [name, limbs] of Object.entries(LIMBS)) {
    const tree = shape(name);
    for (const { at, to, r } of limbs) for (const u of [-0.6, 0, 0.5, 1]) { // all along where something may hang
      const p = V(...at).lerp(V(...to), u), thick = r[0] + (r[1] - r[0]) * u;
      assert.ok(distance(tree, p) < thick, `${name}: ${distance(tree, p).toFixed(3)} m from the bark at ${p.toArray().map((v) => v.toFixed(2))}`);
    }
  }
});

test('the dead hang on a lot of trees, more of them the further out, and all along the wire', () => {
  const seen = new Set();
  for (let seed = 1; seed < 9; seed++) {
    const { hung } = placeDead(layout, seed), trees = new Set(hung.map((h) => `${h.trunk.x.toFixed(0)},${h.trunk.z.toFixed(0)}`));
    assert.ok(trees.size > 70 && trees.size < 190, `${trees.size} trees`);
    assert.deepEqual(new Set(hung.map((h) => h.kind)), new Set(Object.keys(HANGS)), 'some of everything');
    const out = hung.map((h) => Math.hypot(h.at.x, h.at.z));
    assert.ok(Math.min(...out) > 13, `none by the cabin (${Math.min(...out).toFixed(1)} m)`);
    assert.ok(Math.min(...out) < 24, 'but you can see the first from there');
    // Going to the generator there's never a long stretch without.
    for (let i = 14; i < 56; i++) {
      const at = along(TRAIL, i), near = Math.min(...hung.map((h) => Math.hypot(h.at.x - at[0], h.at.z - at[1])));
      assert.ok(near < 19, `${near.toFixed(1)} m to the nearest, ${i} m down the trail`);
    }
    for (const h of hung) seen.add(`${h.at.x.toFixed(1)} ${h.at.z.toFixed(1)}`);
    if (seed === 1) assert.deepEqual(placeDead(layout, 1), placeDead(layout, 1), 'the same for everyone');
  }
  assert.ok(seen.size > 500, 'and somewhere else every time');
});
/** The spot this many metres down a path. */
function along(path, metres) {
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, az] = path[i], [bx, bz] = path[i + 1], l = Math.hypot(bx - ax, bz - az);
    if (metres <= l) return [ax + (bx - ax) * metres / l, az + (bz - az) * metres / l];
    metres -= l;
  }
  return path[path.length - 1];
}

test('they hang clear of the ground, with rope to be seen, off the trail and out of the needles', () => {
  const pines = ['pine_tall', 'pine_medium', 'pine_scraggly'].flatMap((k) => layout.kinds[k]).filter((t) => t.y < 0.5);
  const { hung } = placeDead(layout, 3);
  for (const h of hung) {
    const one = HANGS[h.kind], rope = h.at.y - h.feet - one.long * h.size;
    assert.ok(h.feet > 0.09 && h.feet < 1.4, `${h.kind}: feet ${h.feet.toFixed(2)} m up`);
    assert.ok(rope > 0.38, `${h.kind}: ${rope.toFixed(2)} m of rope`);
    assert.ok(distanceToPath(TRAIL, h.at.x, h.at.z) > 1, 'you can get by');
    assert.ok(pines.every((p) => Math.hypot(p.x - h.at.x, p.z - h.at.z) > 2), 'nothing hides it');
  }
});

test('the models are there, and as long as the game takes them to be', () => {
  for (const [name, one] of Object.entries(HANGS)) {
    const { pos } = shape(name);
    let low = 0;
    for (let i = 1; i < pos.length; i += 3) low = Math.min(low, pos[i]);
    assert.ok(Math.abs(-low - one.long) < 0.02, `${name}: ${(-low).toFixed(2)} m`);
    assert.ok(fs.existsSync(file(`${name}_lo`)), `${name} from further off`);
  }
});

/** The woods with one of them near you, and nobody else about. */
function woods(kind) {
  const all = layout, heard = [], player = { headPos: V(0, 0.6, 0), hands: [], watching: false };
  const level = {
    group: new THREE.Group(), forest: { layout: all }, gone: true, ctx: { player, sfx: { play: (n) => heard.push(n) } },
    director: { creatures: [], living: () => [] },
  };
  const dead = new Dead(level, 2), h = dead.hung.find((o) => o.kind === kind);
  player.headPos.copy(h.pivot).setY(0.6).x += 3;
  const run = (seconds, each = () => {}) => { for (let i = 0; i < seconds / DT; i++) { each(i * DT); dead.update(DT); } };
  return { dead, h, run, player, heard, level };
}
const swing = (h) => Math.hypot(h.x, h.z) * h.deep;

test('a push sets one swinging: it creaks, and comes to rest again', () => {
  for (const [kind, least] of [['dead_deer', 0.12], ['dead_rabbit', 0.2]]) {
    const { h, run, player, heard } = woods(kind);
    run(3);
    assert.ok(swing(h) < 1e-3 && !heard.length, 'nothing has touched it');
    // A hand goes into its side at an easy speed, and stops there.
    const hand = { name: 'left', shown: V(0, 0, 0), velocity: V(0.9, 0, 0), held: null }, level = h.pivot.y - h.rope - h.long * 0.5;
    player.hands = [hand];
    run(0.5, (t) => hand.shown.set(h.pivot.x - 0.45 + 0.9 * t, level, h.pivot.z));
    assert.ok(h.x * (h.rope + h.long * 0.5) > 0.03, 'out of the way of it');
    player.hands = [];
    let wide = 0;
    run(8, () => { wide = Math.max(wide, swing(h)); });
    assert.ok(wide > least && wide < 1.5, `${kind} swings ${wide.toFixed(2)} m`);
    assert.ok(heard.includes('rope_creak'), 'and creaks');
    run(60);
    assert.ok(swing(h) < 0.02, `still again (${swing(h).toFixed(3)} m)`);
  }
});

test('a monster going past sets them swinging too', () => {
  const { h, run, level } = woods('dead_wolf');
  const c = { there: true, position: V(0, 0, 0), kind: { height: 2.8, girth: 0.22 } };
  level.director.creatures = [c];
  run(3, (t) => c.position.set(h.pivot.x + 0.25, 0, h.pivot.z - 3 + 2 * t));
  c.there = false;
  run(1);
  assert.ok(swing(h) > 0.05 && Math.abs(h.turn) > 0.02, `it swings ${swing(h).toFixed(2)} m and turns`);
});

test('swinging hard it knocks against the trunk, and never goes through it', () => {
  const { h, run, heard } = woods('dead_deer'), { trunk } = h;
  const dx = trunk.x - h.pivot.x, dz = trunk.z - h.pivot.z, d = Math.hypot(dx, dz);
  h.vx = dx / d * 2.2; h.vz = dz / d * 2.2;
  let nearest = Infinity;
  run(4, () => { nearest = Math.min(nearest, Math.hypot(h.pivot.x + h.x * h.deep - trunk.x, h.pivot.z + h.z * h.deep - trunk.z)); });
  assert.ok(nearest > trunk.r + h.one.thick * 0.6, `${nearest.toFixed(2)} m from the middle of it`);
  assert.ok(heard.includes('carcass_hit'), 'with a thud');
});
