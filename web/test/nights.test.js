import test from 'node:test';
import assert from 'node:assert/strict';
import { RoundClock, Outages, PHASES, NIGHT_TUNING, nightsIn, cleanNight, tuning, crawlerActive, isNight, reached } from '../src/game/round.js';
import { loadProgress, noteNightStarted, noteRunWon } from '../src/game/progress.js';
import { planRoute, crossesBox, inBox } from '../src/game/nav.js';
import { CreatureBrain } from '../src/game/brain.js';

const runNight = (clock) => { while (clock.state === 'running') clock.update(1); };

test('a run is seven long nights in a row, or five short ones, each starting again with a day', () => {
  for (const [length, nights] of [[1, 7], [0.5, 5]]) {
    const clock = new RoundClock(length);
    assert.equal(clock.nights, nights);
    assert.equal(clock.night, 1);
    for (let n = 1; n <= nights; n++) {
      assert.equal(clock.night, n);
      assert.equal(clock.phase.id, 'day');
      runNight(clock);
      assert.equal(clock.state, 'won');
      if (n < nights) {
        assert.equal(clock.lastNight, false);
        assert.equal(clock.nextNight(), true);
        assert.equal(clock.state, 'running');
        assert.equal(clock.timeInPhase, 0);
      }
    }
    assert.equal(clock.lastNight, true);
    assert.equal(clock.nextNight(), false, 'and no more');
    assert.equal(clock.night, nights);
  }
});

test('a run can start on a later night', () => {
  assert.equal(new RoundClock(1, 3).night, 3);
  assert.equal(new RoundClock(1, 7).night, 7);
  assert.equal(new RoundClock(1, 99).night, 1, 'nonsense falls back to night 1');
  assert.equal(new RoundClock(0.5, 7).night, 1, 'and so does a night that the short game does not have');
});

test('night numbers from the network or storage are cleaned', () => {
  assert.equal(cleanNight(2), 2);
  assert.equal(cleanNight(7), 7);
  assert.equal(cleanNight(5, 0.5), 5);
  assert.equal(cleanNight(6, 0.5), 1, 'the short game has five');
  for (const bad of [0, 8, -1, 2.5, '3', null, undefined, NaN, {}]) assert.equal(cleanNight(bad), 1, String(bad));
});

test('each night is harder than the one before', () => {
  assert.equal(NIGHT_TUNING.length, nightsIn(1));
  for (let n = 2; n <= NIGHT_TUNING.length; n++) {
    const a = tuning(n - 1), b = tuning(n);
    assert.ok(b.visit < a.visit, `visits come sooner on night ${n}`);
    assert.ok(b.attack > a.attack, `more real attacks on night ${n}`);
    assert.ok(b.strike < a.strike, `faster strikes on night ${n}`);
    assert.ok(b.speed >= a.speed && b.picks <= a.picks, `the crawler is no slower on night ${n}`);
    assert.ok(reached(a.pairs, b.pairs) && reached(a.outage, b.outage), `no more peace on night ${n}`);
  }
});

test('the day is long: longer than any part of the night, and you have it to yourself', () => {
  const length = (id) => PHASES.find((p) => p.id === id).duration;
  assert.ok(length('day') >= 420, 'seven minutes at least');
  for (const p of PHASES) if (p.id !== 'day') assert.ok(length('day') >= p.duration * 2, `twice as long as ${p.id}`);
  assert.deepEqual(PHASES.filter((p) => isNight(p.id)).map((p) => p.id), ['nightfall', 'midnight', 'deepnight']);
});

test('the lights only fail once it is dark, stutter first, and stay on a while once they are back', () => {
  for (let night = 1; night <= nightsIn(1); night++) {
    const clock = new RoundClock(1, night), power = new Outages(clock, () => 0.5);
    for (const phase of ['day', 'dusk']) {
      clock.skipTo(phase);
      for (let i = 0; i < 200; i++) assert.equal(power.update(1), false, 'never by day');
    }
    assert.equal(power.stuttering, false);
    let t = 0, stuttered = false;
    clock.skipTo(tuning(night).outage);
    while (!power.update(0.5)) { t += 0.5; stuttered ||= power.stuttering; assert.ok(t < 60, `the lights go out on night ${night}`); }
    assert.ok(stuttered, 'with a warning');
    power.restored();
    for (let i = 0; i < 74; i++) assert.equal(power.update(1), false, 'the generator is good for more than a minute');
  }
  const [short, full] = [0.5, 1].map((length) => new Outages(new RoundClock(length), () => 0.5));
  assert.ok(short.timer < full.timer, 'sooner in a short night');
});

test('the generator gives up two or three times a night at most, however quick or slow you are with it', () => {
  let s = 3;
  const chance = () => (s = (s * 16807) % 2147483647) / 2147483647, DT = 0.25;
  for (const length of [1, 0.5]) for (let night = 1; night <= nightsIn(length); night++) {
    const usual = new Map(); // how often in a night, when it takes somebody a minute
    for (let go = 0; go < 240; go++) {
      const clock = new RoundClock(length, night), power = new Outages(clock, chance), takes = [2, 20, 60, 130][go % 4];
      clock.skipTo('nightfall');
      let times = 0, on = 0, off = 0; // seconds that it has been running, and until it does again
      while (clock.update(DT)?.id !== 'sunrise') {
        if (off > 0) { off -= DT; on = 0; if (off <= 0) power.restored(); continue; }
        on += DT;
        if (!power.update(DT)) continue;
        if (++times > 1) assert.ok(on >= 75, `night ${night}: again after ${on} s`);
        assert.ok(clock.nightLeft > 29, 'never when there is no time left to do anything about it');
        off = takes;
      }
      assert.ok(times >= 1 && times <= (night < 5 ? 2 : 3), `night ${night}: ${times} times, ${takes} s each`);
      if (off <= 0) assert.equal(power.stuttering, false, 'the last one is the last one');
      if (takes === 60) usual.set(times, (usual.get(times) ?? 0) + 1);
    }
    if (length === 1 && night >= 5) assert.ok(usual.get(2) > usual.get(3) && usual.get(3) > 5, `mostly twice, now and then three times: ${[...usual]}`);
  }
});

test('the crawler only comes from night 3, and never by day, at dusk or sunrise', () => {
  for (const n of [1, 2, 3, 4, 5, 6, 7]) assert.equal(crawlerActive(n, 'day'), false);
  for (const phase of ['dusk', 'nightfall', 'midnight', 'deepnight', 'sunrise']) {
    assert.equal(crawlerActive(1, phase), false);
    assert.equal(crawlerActive(2, phase), false);
  }
  assert.equal(crawlerActive(3, 'dusk'), false);
  assert.equal(crawlerActive(3, 'nightfall'), false);
  assert.equal(crawlerActive(3, 'midnight'), true);
  assert.equal(crawlerActive(3, 'deepnight'), true);
  assert.equal(crawlerActive(3, 'sunrise'), false);
  for (const n of [4, 5, 6, 7]) {
    assert.equal(crawlerActive(n, 'dusk'), false);
    assert.equal(crawlerActive(n, 'nightfall'), true);
    assert.equal(crawlerActive(n, 'sunrise'), false);
  }
});

test('later nights turn more of the creature\'s visits into real attacks', () => {
  const brain = new CreatureBrain(() => 0.3); // between the midnight fake-out chance with and without the bias
  assert.equal(brain.visitKind('midnight'), 'fakeout');
  assert.equal(brain.visitKind('midnight', 0.08), 'attack');
  assert.equal(brain.visitKind('nightfall', 0.5), 'fakeout', 'nightfall visits stay fake-outs');
});

// ---------- saved progress ----------

class MemoryStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
}

test('progress starts empty and remembers the night you reached', () => {
  const s = new MemoryStorage();
  assert.deepEqual(loadProgress(s), { night: 1, lengthScale: 1, best: 0, won: 0 });
  noteNightStarted(1, 0.5, s);
  noteNightStarted(2, 0.5, s);
  noteNightStarted(3, 0.5, s);
  assert.deepEqual(loadProgress(s), { night: 3, lengthScale: 0.5, best: 3, won: 0 });
  // A new run from night 1 keeps your best.
  noteNightStarted(1, 1, s);
  assert.deepEqual(loadProgress(s), { night: 1, lengthScale: 1, best: 3, won: 0 });
});

test('winning the run leaves nothing to carry on from', () => {
  const s = new MemoryStorage();
  noteNightStarted(5, 0.5, s);
  noteRunWon(s);
  assert.deepEqual(loadProgress(s), { night: 1, lengthScale: 0.5, best: 5, won: 1 });
  noteNightStarted(7, 1, s);
  assert.equal(loadProgress(s).night, 7);
  noteRunWon(s);
  assert.deepEqual(loadProgress(s), { night: 1, lengthScale: 1, best: 7, won: 2 });
});

test('a night that the short game does not have is nothing to carry on from', () => {
  const s = new MemoryStorage();
  s.setItem('cabinFever.progress.v1', JSON.stringify({ night: 6, lengthScale: 0.5, best: 6, won: 0 }));
  assert.equal(loadProgress(s).night, 1);
});

test('broken or missing storage never breaks the game', () => {
  const s = new MemoryStorage();
  s.setItem('cabinFever.progress.v1', '{not json');
  assert.equal(loadProgress(s).night, 1);
  s.setItem('cabinFever.progress.v1', JSON.stringify({ night: 42, lengthScale: 7, best: -3, won: 'x' }));
  assert.deepEqual(loadProgress(s), { night: 1, lengthScale: 1, best: 0, won: 0 });
  assert.equal(loadProgress(null).night, 1);
  const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.equal(loadProgress(throwing).night, 1);
  assert.doesNotThrow(() => noteNightStarted(2, 1, throwing));
});

// ---------- getting round the cabin ----------

// The cabin's numbers (src/levels/cabin.js): walls +-3.39 x +-2.89 with the eaves, porch in front.
const NAV = {
  box: [-3.82, 3.82, -3.32, 4.83],
  porch: [-3.38, 3.38, 2.63, 4.38],
  gate: { x: 0.8, z: 5.08 },
  porchIn: { x: 0.8, z: 3.88 },
};
const pathLength = (from, path) => {
  let d = 0, p = from;
  for (const q of path) { d += Math.hypot(q.x - p.x, q.z - p.z); p = q; }
  return d;
};
/** No leg of the route goes through the cabin, and the porch is only entered by the gap. */
function assertWalkable(from, path) {
  let p = from;
  for (const q of path) {
    const onA = inBox(NAV.porch, p), onB = inBox(NAV.porch, q);
    const gap = (a, b) => (a === NAV.gate && b === NAV.porchIn) || (a === NAV.porchIn && b === NAV.gate);
    if (!(onA && onB) && !gap(p, q)) {
      assert.ok(!(onA || onB) || inBox(NAV.box, q, 0) === inBox(NAV.box, p, 0) || gap(p, q),
        `steps over the railing from ${JSON.stringify(p)} to ${JSON.stringify(q)}`);
      if (!onA && !onB) assert.equal(crossesBox(NAV.box, p, q), false, `walks through the cabin from ${JSON.stringify(p)} to ${JSON.stringify(q)}`);
    }
    p = q;
  }
}

test('a straight way is taken when nothing is in it', () => {
  const from = { x: -10, z: -8 }, to = { x: 10, z: -8 };
  assert.deepEqual(planRoute(from, to, NAV), [to]);
});

test('the way round goes past the corners, never through the cabin', () => {
  const from = { x: 0, z: -9 }, to = { x: 0, z: 9 };
  const path = planRoute(from, to, NAV);
  assert.ok(path.length >= 3, 'it goes round');
  assert.deepEqual(path.at(-1), to);
  assertWalkable(from, path);
  assert.ok(pathLength(from, path) < 22, 'and takes a short way round');
});

test('to a window on the porch it goes through the gap in the railing', () => {
  const from = { x: -9, z: 9 }, frontWindowOutside = { x: -1.6, z: 3.5 };
  const path = planRoute(from, frontWindowOutside, NAV);
  const i = path.indexOf(NAV.gate), j = path.indexOf(NAV.porchIn);
  assert.ok(i >= 0 && j === i + 1, `through the gap: ${JSON.stringify(path)}`);
  assert.deepEqual(path.at(-1), frontWindowOutside);
  assertWalkable(from, path);
});

test('from the porch back out into the woods, through the gap', () => {
  const from = { x: -2.5, z: 3.4 }, to = { x: -8, z: -6 };
  const path = planRoute(from, to, NAV);
  assert.equal(path[0], NAV.porchIn);
  assert.equal(path[1], NAV.gate);
  assertWalkable(from, path);
});

test('round the back to a side window', () => {
  const from = { x: 6, z: -7 }, leftWindowOutside = { x: -4, z: 0 };
  const path = planRoute(from, leftWindowOutside, NAV);
  assert.deepEqual(path.at(-1), leftWindowOutside);
  assertWalkable(from, path);
});

test('a target pressed against the wall is reached from outside, not through the cabin', () => {
  const from = { x: 0, z: -9 }, to = { x: 3.5, z: 1.5 }; // right against the right-hand wall
  const path = planRoute(from, to, NAV);
  assert.deepEqual(path.at(-1), to);
  const beforeLast = path.at(-2);
  assert.ok(beforeLast && !inBox(NAV.box, beforeLast), 'gets beside it from outside first');
  assertWalkable(from, path.slice(0, -1));
});

test('somehow inside the box: out the nearest side first', () => {
  const from = { x: 3.6, z: 0 }, to = { x: 9, z: 0 };
  const path = planRoute(from, to, NAV);
  assert.ok(path[0].x > NAV.box[1], 'straight out to the right');
  assert.deepEqual(path.at(-1), to);
});
