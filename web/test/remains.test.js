// Skulls and bears out in the woods: how many, where, that they're nailed to the bark and not to the air, what a
// hand or a monster makes of them; and the flies on the dead.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';

globalThis.document = {
  createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }),
  createElement: () => ({ width: 0, height: 0, getContext: () => new Proxy({}, { get: () => () => ({ addColorStop() {} }) }) }),
};
THREE.FileLoader.prototype.load = () => {}; // (nothing is drawn here)
const { placeRemains, barkAt, Remains, SKULLS, BARK, BEARS } = await import('../src/levels/remains.js');
const { placeDead } = await import('../src/levels/dead.js');
const { placeCrates } = await import('../src/levels/crates.js');
const { placeMatrix } = await import('../src/levels/forest.js');
const { layoutForest, walkingRound, distanceToPath, downPath, alongPath } = await import('../src/levels/forest-layout.js');
const { GENERATOR, STAKES, TRAIL } = await import('../src/levels/generator.js');
const { Flies } = await import('../src/levels/flies.js');

const V = (x, y, z) => new THREE.Vector3(x, y, z), { hypot, sin, cos } = Math;
const layout = layoutForest({ // as in levels/cabin.js
  radius: 120, seed: 7,
  exclude: (x, z, pad = 0.6) => x > -4.3 - pad && x < 5.3 + pad && z > -4 - pad && z < 4.9 + pad,
  reserve: [[GENERATOR.x, GENERATOR.z, GENERATOR.clearing]],
  paths: [{ points: TRAIL, width: 2.6 }],
});
const { solid, trees } = walkingRound(layout);
const forest = { layout, trees, around: (x, z, r) => solid.filter((s) => hypot(s.x - x, s.z - z) < r + s.r) };
const stakes = STAKES.map(([x, z]) => V(x, 0.86, z));
const place = (seed) => { const { hung } = placeDead(layout, seed); return { hung, ...placeRemains(forest, seed, hung, stakes) }; };

function shape(name) {
  const g = JSON.parse(fs.readFileSync(new URL(`../assets/props/${name}.json`, import.meta.url), 'utf8')), bin = Buffer.from(g.buffers[0].uri.split(',')[1], 'base64');
  const read = (i, T, n) => { const a = g.accessors[i], v = g.bufferViews[a.bufferView], at = bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0); return new THREE.BufferAttribute(new T(bin.buffer.slice(at, at + a.count * n * T.BYTES_PER_ELEMENT)), n); };
  const p = g.meshes[0].primitives[0], geo = new THREE.BufferGeometry().setAttribute('position', read(p.attributes.POSITION, Float32Array, 3));
  geo.setIndex(read(p.indices, g.accessors[p.indices].componentType === 5125 ? Uint32Array : Uint16Array, 1));
  geo.computeBoundingBox();
  return geo;
}
/** Metres from a point to the nearest triangle of a shape. */
function distance(geo, p) {
  const t = new THREE.Triangle(), out = V(0, 0, 0), pos = geo.attributes.position, { index } = geo;
  let best = Infinity;
  for (let i = 0; i < index.count; i += 3) {
    [t.a, t.b, t.c].forEach((v, k) => v.fromBufferAttribute(pos, index.getX(i + k)));
    best = Math.min(best, t.closestPointToPoint(p, out).distanceTo(p));
  }
  return best;
}
const nailed = (s) => s.tiltX > 0.4 && s.y < 1.7, staked = (s) => s.tiltX > 0.05 && s.tiltX < 0.4;

test('how far down a path you are, and where that is', () => {
  for (let d = 1; d < 50; d += 3.7) { const [x, z] = alongPath(TRAIL, d); assert.ok(Math.abs(downPath(TRAIL, x, z) - d) < 1e-6 && distanceToPath(TRAIL, x, z) < 1e-6); }
  assert.deepEqual(alongPath(TRAIL, -3), TRAIL[0]);
  assert.deepEqual(alongPath(TRAIL, 999), TRAIL[TRAIL.length - 1]);
});

test('skulls all over the woods, some of each, on the wire too, the same for everyone', () => {
  const seen = new Set();
  let onStakes = 0;
  for (let seed = 1; seed < 9; seed++) {
    const { skulls } = place(seed);
    assert.ok(skulls.length > 120 && skulls.length < 260, `${skulls.length} skulls`);
    assert.deepEqual(new Set(skulls.map((s) => s.kind)), new Set(Object.keys(SKULLS)));
    assert.ok(skulls.filter(nailed).length > 70, 'most of them on trees');
    assert.ok(Math.min(...skulls.map((s) => hypot(s.x, s.z))) > 9, 'none by the cabin');
    const on = skulls.filter(staked);
    onStakes += on.length;
    for (const s of on) {
      const stake = stakes.findIndex((p) => hypot(p.x - s.x, p.z - s.z) < 0.2);
      assert.ok(stake >= 2, 'on a stake, but not on the first two');
      const [x, z] = alongPath(TRAIL, downPath(TRAIL, s.x, s.z) - 3), d = hypot(x - s.x, z - s.z);
      assert.ok((sin(s.yaw) * (x - s.x) + cos(s.yaw) * (z - s.z)) / d > 0, 'its face to you as you come');
    }
    for (const s of skulls) seen.add(`${s.x.toFixed(1)} ${s.z.toFixed(1)}`);
    if (seed === 1) assert.deepEqual(place(1).skulls, skulls);
  }
  assert.ok(onStakes > 20, `${onStakes} on stakes in eight games`);
  assert.ok(seen.size > 500, 'somewhere else every time');
});

test('they are nailed to the bark, not to the air', () => {
  for (const kind of Object.keys(BARK)) {
    const geo = shape(kind);
    for (const tree of layout.kinds[kind].filter((t) => t.y < 0.5).slice(0, 5)) {
      const back = placeMatrix(tree, new THREE.Matrix4()).invert();
      for (let way = 0; way < 6.2; way += 0.37) for (const y of [0.95, 1.25, 1.6]) {
        const { x, z } = barkAt(kind, tree, y, way), off = distance(geo, V(x, y, z).applyMatrix4(back)) * tree.sx;
        assert.ok(off < 0.03, `${kind}: ${(off * 100).toFixed(1)} cm off the bark, ${y} m up, ${way.toFixed(1)} round`);
      }
    }
  }
});

test('the skulls are as long as the game takes them to be, and hard enough for a hand', () => {
  const world = [], shapes = {}, level = {
    forest: { ...forest, add: (kind, list, mat, ready) => { shapes[kind] = { list, ready }; }, block() {} }, addCollider: (c) => { world.push(c); return c; }, gone: false,
  };
  const { skulls, bears } = new Remains(level, 3, placeDead(layout, 3).hung, stakes);
  assert.equal(world.length, skulls.length + bears.length);
  for (const [kind, { long }] of Object.entries(SKULLS)) {
    const geo = shape(kind);
    assert.ok(Math.abs(geo.boundingBox.max.z - long) < 0.012, `${kind}: ${geo.boundingBox.max.z.toFixed(3)} m`);
    shapes[kind].ready(geo);
    const s = shapes[kind].list[0], c = world[skulls.filter((o) => Object.keys(SKULLS).indexOf(o.kind) < Object.keys(SKULLS).indexOf(kind)).length];
    const mid = V(0, 0, long / 2).applyMatrix4(placeMatrix(s, new THREE.Matrix4()));
    assert.ok(c.penetration(mid, 0.05, V(0, 0, 0)) > 0 && c.slight, `${kind}: a hand slides off it`);
    assert.ok(c.penetration(mid.add(V(0, 0.4, 0)), 0.05, V(0, 0, 0)) <= 0, 'but not off the air above it');
  }
});

test('bears lie in the open, the first where you pass it on the way to the generator', () => {
  for (let seed = 1; seed < 13; seed++) {
    const { bears, hung } = place(seed), crates = placeCrates(forest, seed);
    assert.equal(bears.length, BEARS);
    const trail = bears.map((b) => distanceToPath(TRAIL, b.x, b.z));
    assert.ok(trail[0] > 2.6 && trail[0] < 9, `${trail[0].toFixed(1)} m off the trail`);
    assert.ok(trail[1] > 17 && trail[2] > 17);
    bears.forEach((b, i) => {
      assert.equal(forest.around(b.x, b.z, 1.3).length, 0, 'nothing solid in the way of it');
      assert.ok(hypot(b.x - GENERATOR.x, b.z - GENERATOR.z) > 8.9 && hypot(b.x, b.z) > 15);
      assert.ok(hung.every((h) => hypot(h.at.x - b.x, h.at.z - b.z) > 1.6), 'nothing hangs in it');
      for (const o of bears.slice(i + 1)) assert.ok(hypot(o.x - b.x, o.z - b.z) > 39);
    });
    assert.ok(crates.length, 'and there are still crates');
  }
});

test('what a monster walks round covers the bear', () => {
  const blocks = [], level = { forest: { ...forest, add() {}, block: (x, z, r) => blocks.push({ x, z, r }) }, addCollider: (c) => c, gone: false };
  const { bears } = new Remains(level, 4, placeDead(layout, 4).hung, stakes), pos = shape('dead_bear').attributes.position;
  bears.forEach((b, i) => {
    const m = placeMatrix(b, new THREE.Matrix4()), round = blocks.slice(i * 3, i * 3 + 3), v = V(0, 0, 0);
    let out = 0;
    for (let k = 0; k < pos.count; k++) { v.fromBufferAttribute(pos, k).applyMatrix4(m); if (v.y > 0.03 && round.every((c) => hypot(c.x - v.x, c.z - v.z) > c.r)) out++; }
    assert.ok(out < pos.count * 0.02, `${out} of ${pos.count} corners stick out`);
  });
});

test('flies by day: you hear those of the nearest, and at night there are none', () => {
  const spots = [V(0, 1, 0), V(20, 1, 0)], heard = [], clock = { phase: { id: 'day' } }, headPos = V(5, 0.6, 0);
  const flies = new Flies({ group: new THREE.Group(), director: { clock }, ctx: { player: { headPos }, sfx: { loop: (name, volume, fade, at) => heard.push([name, volume, at]) } } }, spots);
  const run = (seconds) => { heard.length = 0; for (let t = 0; t < seconds; t += 0.02) flies.update(0.02); return heard; };
  assert.deepEqual(run(3).map(([n, v, at]) => [n, v > 0, at]), [['flies', true, spots[0]]]);
  assert.ok(!flies.points.visible);
  headPos.set(2, 0.6, 0);
  assert.equal(run(1).length, 0);
  assert.ok(flies.points.visible, 'from close by you see them');
  const p = flies.points.geometry.attributes.position;
  for (let i = 0; i < p.count; i++) assert.ok(V(p.getX(i), p.getY(i), p.getZ(i)).distanceTo(spots[0]) < 0.8);
  headPos.set(17, 0.6, 0);
  const [off, on] = run(3);
  assert.ok(off[1] === 0 && on[1] > 0 && on[2] === spots[1], 'they fall silent before others start');
  clock.phase.id = 'nightfall';
  assert.deepEqual(run(3).map((h) => h[1]), [0]);
  assert.ok(!flies.points.visible);
});
