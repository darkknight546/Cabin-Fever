// How the monsters find their way: round trunks, round the furniture, and through doors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dodge, FloorMap, Ways } from '../src/game/nav.js';
import { layoutForest, walkingRound } from '../src/levels/forest-layout.js';
import { seeded } from '../src/levels/build.js';
import { game, V } from './whole.js';

/**
 * Walk a point from a to b the way a monster would, steering by dodge(). Returns the closest it came to
 * each thing. near(p): the things round about, if there are too many to look at them all. memo: from its last walk.
 */
function walk(from, to, things, body = 0.4, near = () => things, memo = {}) {
  const p = { ...from }, out = { x: 0, z: 0 }, closest = things.map(() => Infinity), trail = [];
  let steps = 0, gone = 0;
  while (Math.hypot(to.x - p.x, to.z - p.z) > 0.1 && steps++ < 5000) {
    dodge(p, to, near(p), body, memo, out);
    const d = Math.hypot(out.x - p.x, out.z - p.z), s = Math.min(d, 0.04) / d;
    p.x += (out.x - p.x) * s; p.z += (out.z - p.z) * s;
    gone += Math.min(d, 0.04);
    trail.push({ ...p });
    things.forEach((o, i) => { closest[i] = Math.min(closest[i], Math.hypot(o.x - p.x, o.z - p.z) - o.r); });
  }
  return { arrived: steps < 5000, closest, gone, end: p, trail };
}

test('it goes round a trunk in its way, not through it, and not far out of its way', () => {
  for (const aside of [0, 0.1, -0.3, 0.5]) {
    const { arrived, closest, gone } = walk({ x: 0, z: 0 }, { x: 12, z: 0 }, [{ x: 6, z: aside, r: 0.3 }]);
    assert.ok(arrived);
    assert.ok(closest[0] > 0.35, `room to spare: ${closest[0].toFixed(2)} m`);
    assert.ok(gone < 13, `${gone.toFixed(1)} m for a 12 m walk`);
  }
});

test('past something that stands against a wall, and back again: always by the side that is open', () => {
  const chimney = { x: 0, z: 0, r: 0.45 }; // (and the wall runs along behind it, at x 0.3)
  for (const x of [-0.35, -0.6]) {
    const memo = {};
    for (const z of [3, -3, 3, -3]) {
      const { arrived, trail } = walk({ x, z: -z }, { x, z }, [chimney], 0.4, undefined, memo);
      assert.ok(arrived);
      assert.ok(trail.every((p) => p.x < 0), `on its way to z ${z} it keeps this side of it`);
    }
  }
  // And when it comes by again later on, it has forgotten which side that was.
  const memo = {};
  walk({ x: -3, z: -0.3 }, { x: 3, z: -0.3 }, [chimney], 0.4, undefined, memo);
  walk({ x: 3, z: -4 }, { x: -3, z: -4 }, [chimney], 0.4, undefined, memo);
  assert.ok(walk({ x: -3, z: 0.3 }, { x: 3, z: 0.3 }, [chimney], 0.4, undefined, memo).trail.every((p) => p.z > 0), 'the shorter way round');
});

test('after somebody who runs to and fro past the chimney of the cabin, nothing comes through its wall', async () => {
  const g = await game({ night: 3 }), { level, director } = g, you = { id: null, pos: V(0, 0.65, 0), dir: V(0, 0, -1), me: true };
  g.quiet('midnight');
  Object.assign(director, { _heads: () => [you], _caught() {} });
  level._setDoorOpen(g.way('front-door'), 1); // (it hasn't been locked out)
  for (const cr of [director.attackers[0], director.crawler]) {
    const ends = [V(-6.2, 0.65, 5.6), V(-6.2, 0.65, -2.5)], p = cr.position;
    let turns = 0;
    you.pos.copy(ends[0]);
    cr._comeFrom(V(-6.2, 0, -2.5), you.pos);
    cr.gotIn = true;
    if (cr === director.crawler) cr._chase(you); else cr._pursue();
    for (let i = 0; i < 24 * 40; i++) {
      director.update(1 / 40);
      if (Math.hypot(p.x - you.pos.x, p.z - you.pos.z) < 1.5) you.pos.copy(ends[++turns % 2]);
      assert.ok(level.outside(p) > 0.5, `${cr.state} at ${p.x.toFixed(2)}, ${p.z.toFixed(2)}, after ${turns} turns`);
    }
    assert.ok(turns >= 4, `it has turned round ${turns} times`);
    cr.hide();
  }
});

test('it finds its way through a thick stand of trees', () => {
  const things = [];
  for (let i = 0; i < 8; i++) for (let k = -4; k <= 4; k++) things.push({ x: 3 + i * 2.2, z: k * 2.2 + (i % 2) * 1.1, r: 0.3 });
  const { arrived, closest } = walk({ x: 0, z: 0.4 }, { x: 24, z: -0.3 }, things);
  assert.ok(arrived);
  assert.ok(Math.min(...closest) > 0.2, `never squeezes through a trunk (${Math.min(...closest).toFixed(2)} m)`);
});

/** A fallen log, 4.4 m from end to end: a row of round things. */
const log = (x, z, yaw) => Array.from({ length: 9 }, (_, i) => ({ x: x + Math.cos(yaw) * (i - 4) * 0.55, z: z + Math.sin(yaw) * (i - 4) * 0.55, r: 0.35 }));

test('it goes round the end of a fallen log, whichever way it lies', () => {
  for (let yaw = 0; yaw < Math.PI; yaw += 0.2) for (const aside of [0, 0.7, -1.4]) {
    const { arrived, closest, gone } = walk({ x: 0, z: 0 }, { x: 12, z: 0 }, log(6, aside, yaw));
    assert.ok(arrived, `log at ${yaw.toFixed(1)}, ${aside}`);
    assert.ok(Math.min(...closest) > 0.3, `${Math.min(...closest).toFixed(2)} m from it`);
    assert.ok(gone < 14.5, `${gone.toFixed(1)} m for a 12 m walk`);
  }
});

test('it gets out of a nook between a log, a stump and a tree', () => {
  const things = [...log(6, 0, Math.PI / 2), { x: 5.1, z: 2.4, r: 0.5 }, { x: 4.9, z: -2.3, r: 0.33 }, { x: 4.1, z: -2.6, r: 0.33 }];
  for (const z of [0, 1, -1]) {
    const { arrived, gone } = walk({ x: 5.1, z }, { x: 12, z: 0 }, things);
    assert.ok(arrived && gone < 16, `${gone.toFixed(1)} m`);
  }
});

test('nothing in the real woods ever stops it', () => {
  const { solid, trees } = walkingRound(layoutForest({ radius: 120, seed: 7 })), rnd = seeded(5), squares = new Map(), id = (x, z) => Math.floor(x / 8) * 8192 + Math.floor(z / 8);
  for (const o of solid) { const k = id(o.x, o.z); if (squares.has(k)) squares.get(k).push(o); else squares.set(k, [o]); }
  const near = (p) => { const l = []; for (const dx of [-8, 0, 8]) for (const dz of [-8, 0, 8]) l.push(...(squares.get(id(p.x + dx, p.z + dz)) || [])); return l.filter((o) => Math.hypot(o.x - p.x, o.z - p.z) < 7 + o.r); };
  const inner = trees.filter((t) => Math.hypot(t.x, t.z) < 105), by = () => { const t = inner[Math.floor(rnd() * inner.length)]; return { x: t.x + 0.62, z: t.z }; };
  let far = 0, gone = 0;
  for (let i = 0; i < 150; i++) {
    const a = by(), b = by(), w = walk(a, b, [], 0.45, near);
    assert.ok(w.arrived, `from ${a.x.toFixed(1)}, ${a.z.toFixed(1)} to ${b.x.toFixed(1)}, ${b.z.toFixed(1)} it gets as far as ${w.end.x.toFixed(1)}, ${w.end.z.toFixed(1)}`);
    far += Math.hypot(b.x - a.x, b.z - a.z);
    gone += w.gone;
  }
  assert.ok(gone < far * 1.12, `${(gone / far).toFixed(2)} times as far as the crow flies`);
});

test('it can stand right behind the trunk it hides behind', () => {
  const { arrived } = walk({ x: 0, z: 0 }, { x: 6.62, z: 0 }, [{ x: 6, z: 0, r: 0.3 }]);
  assert.ok(arrived);
});

// A room 6 x 4 with a table across the middle, open at one end.
const table = (x, z) => Math.abs(x) < 0.5 && z > -1.2;
const floor = new FloorMap([-3, 3, -2, 2], table, 0.2);

test('indoors it goes round the furniture', () => {
  const from = { x: -2, z: 1 }, to = { x: 2, z: 1 }, path = floor.path(from, to);
  assert.deepEqual(path.at(-1), to);
  let p = from;
  for (const q of path) {
    assert.ok(floor.clear(p, q), `clear floor from ${JSON.stringify(p)} to ${JSON.stringify(q)}`);
    p = q;
  }
  assert.deepEqual(floor.path({ x: -2, z: 1 }, { x: -1, z: 0 }), [{ x: -1, z: 0 }], 'straight there when nothing is in the way');
});

test('someone standing on the table is reached from beside it', () => {
  const path = floor.path({ x: -2, z: 1 }, { x: 0, z: 1 }), end = path.at(-1);
  assert.ok(floor.isOpen(end.x, end.z));
  assert.ok(Math.hypot(end.x, end.z - 1) < 0.9);
});

test('in and out by a door: open from outside, any unboarded one from inside, and no way through a shut one', () => {
  const door = { boarded: false, open: false };
  const ways = new Ways({
    nav: { box: [-3.5, 3.5, -2.5, 2.5], porch: [9, 9, 9, 9], gate: { x: 99, z: 99 }, porchIn: { x: 99, z: 99 } },
    floor, inside: (p) => Math.abs(p.x) < 3 && Math.abs(p.z) < 2,
    doors: [{ door, inside: { x: 1, z: 1.5 }, middle: { x: 1, z: 2.2 }, outside: { x: 1, z: 3 }, passable: (goingOut) => (goingOut ? !door.boarded : door.open) }],
  });
  const out = { x: 1, z: 8 }, inn = { x: 2, z: 0 };
  assert.equal(ways.route(out, inn), null, 'shut: no way in');
  door.open = true;
  const way = ways.route(out, inn);
  assert.deepEqual(way.at(-1), inn);
  const mid = way.findIndex((p) => p.door === door);
  assert.ok(mid > 0 && way[mid].outward === false && way[mid + 1].through);
  door.open = false;
  assert.equal(ways.route(inn, out).find((p) => p.door).outward, true, 'from inside it can open it');
  door.boarded = true;
  assert.equal(ways.route(inn, out), null, 'but not if it is nailed shut');
  // What doesn't use doors is told of none.
  const other = new Ways({ ...ways, doors: [] });
  Object.assign(door, { boarded: false, open: true });
  assert.ok(ways.route(out, inn) && !other.route(out, inn) && !other.route(inn, out), 'not even by one that stands wide open');
});
