// The lake: where it lies, how you get there, what's solid in it, and the mist over it.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as PS1 from '../src/ps1.js';
import { GroundCollider } from '../src/collision.js';
import { layoutForest, distanceToPath } from '../src/levels/forest-layout.js';
import { WOODS } from '../src/levels/generator.js';
import { PORCH, inYard } from '../src/levels/cabin-build.js';
import * as L from '../src/levels/lake-layout.js';
import { seeded } from '../src/levels/build.js';

const { hypot, PI, abs } = Math;
const banks = Array.from({ length: 360 }, (_, i) => L.bankAt(i / 180 * PI));

test('the lake is big, out in the woods, and lies in the hole in the ground made for it', () => {
  const far = banks.map(([x, z]) => hypot(x, z));
  assert.ok(Math.min(...far) > 40, `its nearest bank is ${Math.min(...far)} m from the cabin`);
  assert.ok(Math.max(...far) < 108, 'and it stays inside the cliffs');
  for (const [x, z] of banks) {
    assert.ok(abs(L.fromBank(x, z)) < 0.01 && abs(L.bedAt(x, z)) < 0.001, 'its bank is where the ground is');
    assert.ok(L.overLake(x, z) && x - L.HOLE[0] > 1 && L.HOLE[1] - x > 1 && z - L.HOLE[2] > 1 && L.HOLE[3] - z > 1, 'and there is ground to spare round it in the hole');
  }
  for (const v of L.HOLE) assert.ok(abs(v / L.CELL - Math.round(v / L.CELL)) < 1e-9, 'which is a whole number of squares');
  const span = (a) => hypot(...[0, 1].map((k) => L.bankAt(a)[k] - L.bankAt(a + PI)[k]));
  assert.ok(span(0) > 70 && span(PI / 2) > 45, 'it takes a while to swim across');
});

test('it gets deep quickly, but you can wade in and climb out anywhere', () => {
  assert.ok(L.bedAt(L.LAKE.x, L.LAKE.z) < -5, 'far over your head in the middle');
  assert.ok(L.bedAt(...L.onDock(L.DOCK.to)) < -3.5, 'and at the end of the dock');
  for (let i = 0; i < 60; i++) {
    const a = i / 30 * PI;
    for (let q = 1; q > 0.7; q -= 0.01) {
      const [x, z] = L.bankAt(a, q), [u, v] = L.bankAt(a, q - 0.01), run = hypot(x - u, z - v);
      assert.ok(abs(L.bedAt(x, z) - L.bedAt(u, v)) / run < 0.85, 'no bank is too steep to get up');
    }
  }
});

test('the dock starts on land and ends over deep water, and it is all one floor', () => {
  assert.ok(L.fromBank(...L.onDock(L.DOCK.from)) < -0.5);
  assert.ok(L.fromBank(...L.onDock(L.DOCK.to)) > 9);
  for (const [s, w] of [[0, 0], [5, 0.9], [12, -2.2], [9.7, 2.2]]) {
    assert.ok(L.hasDock(...L.onDock(s, w)));
    const [s2, w2] = L.toDock(...L.onDock(s, w));
    assert.ok(abs(s2 - s) < 1e-9 && abs(w2 - w) < 1e-9);
  }
  for (const [s, w] of [[5, 1.1], [12, 2.4], [13.3, 0], [-1.8, 0]]) assert.ok(!L.hasDock(...L.onDock(s, w)));
});

test('a path leads from the porch to the dock, winding, and nothing stands in it', () => {
  const path = L.lakePath(PORCH), woods = layoutForest(WOODS);
  assert.ok(hypot(path[0][0] - PORCH.stepX, path[0][1] - PORCH.z1) < 1, 'it starts at the step');
  assert.ok(L.hasDock(...path.at(-1)), 'it ends on the dock');
  let long = 0;
  for (let i = 1; i < path.length; i++) { const d = hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]); assert.ok(d < 2.5); long += d; }
  assert.ok(long > 44 && long < 70, `${long} m of it`);
  assert.ok(long > 1.06 * hypot(path.at(-1)[0] - path[0][0], path.at(-1)[1] - path[0][1]), 'not straight there');
  for (const kind of ['pine_tall', 'pine_medium', 'pine_scraggly', 'dead_tree_a', 'dead_tree_b', 'dead_birch', 'stump', 'log_fallen', 'rock_medium', 'boulder']) {
    for (const it of woods.kinds[kind] || []) assert.ok(distanceToPath(path, it.x, it.z) > 1, `a ${kind} at ${it.x}, ${it.z}`);
  }
});

test('the only trees in the water are the drowned ones, and none is in the way of the dock', () => {
  const woods = layoutForest(WOODS), kinds = Object.values(L.drownedTrees());
  assert.ok(kinds.flat().length > 24);
  for (const t of kinds.flat()) {
    assert.ok(t.drowned && L.bedAt(t.x, t.z) < -0.6 && !L.hasDock(t.x, t.z, 3), 'they stand in the water');
    assert.ok(t.y < L.bedAt(t.x, t.z), 'with their feet in the mud');
  }
  for (const kind of Object.keys(L.drownedTrees())) for (const t of woods.kinds[kind]) assert.ok(t.drowned || !L.inTheLake(t.x, t.z), 'and the others keep out');
  assert.ok(!inYard(...L.bankAt(-PI / 2), 5));
});

test('ground made of heights is solid just where it is drawn', () => {
  const heights = (x, z) => -1 + 0.4 * Math.sin(x * 1.3) + 0.3 * Math.cos(z * 1.7), n = 10, cell = 0.5, h = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) h.push(heights(3 + i * cell, -2 + j * cell));
  const g = new GroundCollider({ heights: Float32Array.from(h), nx: n, nz: n, x0: 3, z0: -2, cell }), up = new THREE.Vector3();
  for (let i = 0; i < n; i++) assert.ok(abs(g.heightAt(3 + i * cell, -2 + i * cell) - heights(3 + i * cell, -2 + i * cell)) < 1e-6);
  for (let k = 0; k < 400; k++) {
    const x = 3.1 + abs(Math.sin(k * 12.9)) * 4.8, z = -1.9 + abs(Math.sin(k * 78.2)) * 4.8, y = g.heightAt(x, z), at = (h) => new THREE.Vector3(x, y + h, z);
    assert.equal(g.penetration(at(0.2), 0.08, up), -1, 'nothing over it');
    const deep = g.penetration(at(0), 0.08, up);
    assert.ok(abs(deep - 0.08) < 1e-6 && up.y > 0.3, 'a hand on it is in as far as it is thick, and gets pushed up');
    assert.ok(g.penetration(at(-3), 0.08, up) > 1, 'and there is no way through underneath');
    assert.ok(g.blocksLine(at(1), new THREE.Vector3(0, -1, 0), 2) && !g.blocksLine(at(1), new THREE.Vector3(0, 1, 0), 2));
  }
  assert.equal(g.penetration(new THREE.Vector3(0, -3, 0), 0.08, up), -1, 'there is none of it outside its own square');
});

test('the mist hides what is a few metres off out on the lake, and nothing on land', () => {
  const { uMist, uMistAt, uMistTo } = PS1.uniforms, [ax, az] = L.LAKE.along, l = L.LAKE.long + 8, s = L.LAKE.short + 8;
  uMist.value = 0.8; uMistAt.value.set(L.LAKE.x, L.WATER, L.LAKE.z); uMistTo.value.set(ax / l, 0, az / l, 0, 1 / 8.5, 0, -az / s, 0, ax / s);
  const at = (x, z, y = 1) => new THREE.Vector3(x, y, z), mid = at(L.LAKE.x, L.LAKE.z);
  const see = (a, d) => PS1.throughMist(a, a.clone().add(new THREE.Vector3(d, 0, 0)));
  assert.ok(see(mid, 1) > 0.4 && see(mid, 3) < 0.12 && see(mid, 6) < 0.02, `${see(mid, 1)}, ${see(mid, 3)}, ${see(mid, 6)}`);
  assert.equal(PS1.throughMist(at(0, 0), at(20, -10)), 1, 'by the cabin there is none');
  assert.ok(PS1.mistAt(mid) > 0.9 && PS1.mistAt(at(0, 0)) === 0);
  // The sum in one go agrees with adding it up bit by bit.
  for (const [a, b] of [[at(0, 0), mid], [at(-30, 37), at(-40, 48)], [at(-100, 100), at(0, 10)], [mid, at(-48, 59, 30)]]) {
    let lost = 0; const n = 4000, p = new THREE.Vector3();
    for (let i = 0; i < n; i++) lost += PS1.mistAt(p.lerpVectors(a, b, (i + 0.5) / n)) * a.distanceTo(b) / n * 0.8;
    assert.ok(abs(PS1.throughMist(a, b) - Math.exp(-lost)) < 1e-3, `${PS1.throughMist(a, b)} and ${Math.exp(-lost)}`);
  }
  PS1.openSky();
  assert.equal(PS1.throughMist(mid, at(0, 0)), 1);
});

test('whoever will not go in the water gets round it, by the shorter side, and out along the dock', () => {
  const rnd = seeded(4), wet = (p, q) => { for (let i = 0; i <= 200; i++) { const x = p.x + (q.x - p.x) * i / 200, z = p.z + (q.z - p.z) * i / 200; if (L.fromBank(x, z) > 0.05 && !L.hasDock(x, z)) return true; } return false; };
  let round = 0;
  for (let i = 0; i < 400; i++) {
    const spot = () => { for (;;) { const a = rnd() * 2 * Math.PI, d = Math.sqrt(rnd()) * 105, x = Math.cos(a) * d, z = Math.sin(a) * d; if (L.fromBank(x, z) < -1) return { x, z }; } };
    const a = spot(), b = spot(), way = L.roundTheLake(a, b);
    assert.equal(way.at(-1), b);
    let p = a, long = 0;
    for (const q of way) { assert.ok(!wet(p, q), `${JSON.stringify([a, b])}: dry all the way`); long += Math.hypot(q.x - p.x, q.z - p.z); p = q; }
    const straight = Math.hypot(a.x - b.x, a.z - b.z);
    if (way.length > 1) round++; else assert.ok(!wet(a, b));
    assert.ok(long < straight * 1.75 + 14, `${long.toFixed(0)} m for ${straight.toFixed(0)}`);
  }
  assert.ok(round > 15, `${round} of them had to go round`);
  const [x, z] = L.onDock(8), end = { x, z }, out = L.roundTheLake({ x: 2, z: 12 }, end);
  assert.equal(out.at(-1), end);
  assert.ok(Math.abs(L.toDock(out.at(-2).x, out.at(-2).z)[1]) < 0.01, 'on to it where it begins');
  assert.equal(L.roundTheLake(end, { x: 2, z: 12 }).length, 2);
  // At the end it's wider: to a corner of that, and back from there, nobody cuts across the water.
  const at = (s, w) => { const [px, pz] = L.onDock(s, w); return { x: px, z: pz }; };
  for (const s of [9.8, 11, 13]) for (const w of [-2.1, -1.2, 0, 1.2, 2.1]) for (const other of [{ x: 2, z: 12 }, at(1, 0.6), at(9, -0.8), at(12.9, -2)]) {
    for (const [a, b] of [[other, at(s, w)], [at(s, w), other]]) {
      let p = a;
      for (const q of L.roundTheLake(a, b)) { assert.ok(!wet(p, q), `${L.toDock(a.x, a.z).map((v) => v.toFixed(1))} to ${L.toDock(b.x, b.z).map((v) => v.toFixed(1))}`); p = q; }
      assert.equal(p, b);
    }
  }
});

test('one step off the edge of the dock, and they are back on it; in the water, on it or on land they are let be', () => {
  const go = (s, w, y) => { const [x, z] = L.onDock(s, w), p = { x, y, z }; L.keepOnDock(p); return { on: L.hasDock(p.x, p.z), moved: Math.hypot(p.x - x, p.z - z) }; };
  for (const [s, w] of [[4, 1.1], [4, -1.1], [8, 1.3], [9.5, 1.2], [9.5, 2.1], [9.4, -2.2], [11, 2.4], [11, -2.5], [13.3, 0], [13.4, 2.4], [13.3, -2.4]]) {
    const { on, moved } = go(s, w, L.DOCK.top);
    assert.ok(on && moved < 0.75, `from ${s}, ${w}: ${moved.toFixed(2)} m`);
    assert.equal(go(s, w, -1.5).moved, 0, 'one that walks along the bottom goes on');
  }
  for (const [s, w] of [[4, 0.9], [12, 2.2], [0.2, 1.3], [-1.6, 1.4], [8, 6]]) assert.equal(go(s, w, L.DOCK.top).moved, 0, `${s}, ${w}`);
});

test('somebody in the water is waited for on the bank beside them', () => {
  for (let a = 0; a < 6.2; a += 0.3) for (const q of [0.2, 0.6, 0.98]) {
    const [x, z] = L.bankAt(a, q), p = { x, y: -0.5, z }, at = L.dryLand(p);
    assert.ok(L.fromBank(at.x, at.z) < -0.3 && L.fromBank(at.x, at.z) > -2.5);
    if (q > 0.9) assert.ok(Math.hypot(at.x - x, at.z - z) < 4);
  }
  const [x, z] = L.onDock(9), on = { x, y: 0.9, z }, under = { x, y: -1.2, z };
  assert.equal(L.dryLand(on), on, 'on the dock it can get at you');
  assert.notEqual(L.dryLand(under), under);
  const home = { x: 1, y: 1, z: 2 };
  assert.equal(L.dryLand(home), home);
});

test('the ground and the bed of the lake are one piece, with the same corners all along the edge between them', async () => {
  // (The wobble moves every corner for itself. One that only the ground had, or only the bed, would open a crack to the void there.)
  const { game } = await import('./whole.js'), { CELLAR_HOLE } = await import('../src/levels/cellar.js');
  const { level } = await game(), sides = new Set(), R = level.forest.radius + 22;
  level.group.traverse(({ name, geometry }) => {
    if (name !== 'ground' && name !== 'lake bed') return;
    const p = geometry.attributes.position, { index } = geometry, corner = (i) => { const k = index ? index.getX(i) : i; return `${p.getX(k)} ${p.getY(k)} ${p.getZ(k)}`; };
    for (let i = 0; i < (index ?? p).count; i += 3) for (let k = 0; k < 3; k++) sides.add(`${corner(i + k)}>${corner(i + (k + 1) % 3)}`);
  });
  const ends = [...sides].map((side) => side.split('>')).filter(([a, b]) => !sides.has(`${b}>${a}`)); // sides of a triangle that no other one joins on to
  const on = (list) => ([x, , z]) => list.some(([x0, x1, z0, z1]) => (abs(x - x0) < 1e-4 || abs(x - x1) < 1e-4 || abs(z - z0) < 1e-4 || abs(z - z1) < 1e-4) && x > x0 - 1e-4 && x < x1 + 1e-4 && z > z0 - 1e-4 && z < z1 + 1e-4);
  for (const side of ends) assert.ok(side.map((c) => c.split(' ').map(Number)).every(on([CELLAR_HOLE, [-R, R, -R, R]])), `it ends at ${side.join(' to ')}`);
  assert.ok(sides.size > 30000 && ends.length > 100, 'and only over the cellar and at the end of the world');
});
