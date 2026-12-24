// The woods: the same for everyone, big, closed in all round, and open along the wire to the generator.
import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutForest, walkingRound, distanceToPath, cutOut } from '../src/levels/forest-layout.js';
import { GENERATOR, TRAIL, STAKES, WIRE_START, WOODS } from '../src/levels/generator.js';

const HARD = ['pine_tall', 'pine_medium', 'pine_scraggly', 'dead_tree_a', 'dead_tree_b', 'dead_birch', 'stump', 'log_fallen', 'rock_small', 'rock_medium', 'boulder'];
const TREES = HARD.slice(0, 6);
const woods = layoutForest(WOODS);
const all = (names) => names.flatMap((n) => woods.kinds[n] || []);
const angle = (it) => (Math.atan2(it.z, it.x) + Math.PI * 2) % (Math.PI * 2);

test('everyone in a room gets the same woods', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(layoutForest(WOODS))), JSON.parse(JSON.stringify(woods)));
  assert.notDeepEqual(layoutForest({ ...WOODS, seed: 8 }).kinds.pine_tall, woods.kinds.pine_tall);
});

test('the woods are big, and full of trees', () => {
  const standing = all(TREES).filter((t) => t.y === 0 && !t.drowned);
  assert.ok(standing.length > 900, `${standing.length} trees to walk between`);
  assert.ok(standing.some((t) => Math.hypot(t.x, t.z) > 105), 'all the way out');
});

test('cliffs close the woods in, with no gaps and nothing outside them', () => {
  const { columns, footAt } = woods.cliffs;
  columns.forEach((c, i) => {
    const next = columns[(i + 1) % columns.length];
    assert.ok(c.foot > 110, 'a long way out');
    assert.ok(Math.hypot(c.face[0][0] - next.face[0][0], c.face[0][2] - next.face[0][2]) < 7, 'no gap to slip through');
    assert.ok(c.face[c.face.length - 1][1] > 4.5, 'too high to climb');
  });
  for (const it of all(HARD)) if (it.y === 0) assert.ok(Math.hypot(it.x, it.z) < footAt(angle(it)) + 0.5, 'inside the ring');
});

test('the wire leads from the cabin to the generator, and the way beside it is clear', () => {
  const near = (a, b, d) => Math.hypot(a[0] - b[0], a[1] - b[1]) < d;
  assert.ok(near(STAKES[0], [WIRE_START[0], WIRE_START[2]], 3.5), 'it starts at the back wall');
  assert.ok(near(STAKES[STAKES.length - 1], [GENERATOR.x, GENERATOR.z], 6), 'and ends at the lean-to');
  for (let i = 1; i < STAKES.length; i++) assert.ok(near(STAKES[i], STAKES[i - 1], 6.5), 'from each stake you can make out the next');
  assert.ok(Math.hypot(GENERATOR.x, GENERATOR.z) > 45, 'well out in the woods');
  for (const it of all(HARD)) {
    assert.ok(distanceToPath(TRAIL, it.x, it.z) > 1.3, 'nothing hard stands on the trail');
    if (it.y === 0) assert.ok(Math.hypot(it.x - GENERATOR.x, it.z - GENERATOR.z) > 5, 'or by the generator');
  }
});

test('nothing grows through the cabin, and nothing lives in the lake', () => {
  for (const it of all(HARD)) if (!it.drowned) assert.ok(!WOODS.exclude(it.x, it.z, 0), `${it.x}, ${it.z}`);
});

test('what is put in by hand comes besides all the rest, and nobody walks round what stands in the water', () => {
  const tree = { x: -40, y: -2, z: 40, yaw: 0, sx: 1, sy: 1, drowned: true }, by = layoutForest({ ...WOODS, more: { dead_birch: [tree] } }), bare = layoutForest({ ...WOODS, more: {} });
  for (const [kind, list] of Object.entries(bare.kinds)) assert.deepEqual(by.kinds[kind], kind === 'dead_birch' ? [...list, tree] : list, kind);
  assert.equal(walkingRound(by).trees.length, walkingRound(bare).trees.length);
});

test('the ground goes all the way round a hole in it, and nowhere over it', () => {
  const holes = [[-90, -10, 20, 95], [1, 2, -3, 3]], left = cutOut([-100, 100, -100, 100], holes);
  const over = (list, x, z) => list.filter(([x0, x1, z0, z1]) => x > x0 && x < x1 && z > z0 && z < z1).length;
  for (let x = -99.7; x < 100; x += 0.9) for (let z = -99.7; z < 100; z += 0.9) assert.equal(over(left, x, z), over(holes, x, z) ? 0 : 1, `${x}, ${z}`);
  assert.deepEqual(cutOut([0, 1, 0, 1]), [[0, 1, 0, 1]]);
});
