import test from 'node:test';
import assert from 'node:assert/strict';
import { RoundClock, PHASES } from '../src/game/round.js';
import { Entrance, NAILS_NEEDED, NAILED_HP } from '../src/game/barricade.js';
import { CreatureBrain } from '../src/game/brain.js';

const seq = (...vals) => { let i = 0; return () => vals[i++ % vals.length]; };

test('round goes through every phase in order and is won at sunrise', () => {
  const clock = new RoundClock(1);
  const seen = [clock.phase.id];
  for (let t = 0; t < 1000 && clock.state === 'running'; t += 0.5) {
    const changed = clock.update(0.5);
    if (changed) seen.push(changed.id);
  }
  assert.deepEqual(seen, PHASES.map(p => p.id));
  assert.equal(clock.state, 'won');
});

test('short round is half as long', () => {
  const full = PHASES.reduce((s, p) => s + p.duration, 0);
  const clock = new RoundClock(0.5);
  let t = 0;
  while (clock.state === 'running') { clock.update(1); t++; }
  assert.equal(t, full / 2);
});

test('losing stops the clock', () => {
  const clock = new RoundClock();
  clock.lose('It got in');
  assert.equal(clock.update(500), null);
  assert.equal(clock.state, 'lost');
});

test('boards need nailing before they are strong', () => {
  const w = new Entrance('w1', 'window', 3);
  assert.ok(w.placeBoard(0));
  assert.equal(w.slots[0].state, 'loose');
  for (let i = 1; i < NAILS_NEEDED; i++) assert.equal(w.hammer(0), false);
  assert.equal(w.hammer(0), true);
  assert.equal(w.slots[0].hp, NAILED_HP);
  assert.equal(w.placeBoard(0), false, 'slot is taken');
});

test('a loose board falls off in one hit, a nailed one takes several', () => {
  const w = new Entrance('w1', 'window', 2);
  w.placeBoard(0); w.placeBoard(1);
  for (let i = 0; i < NAILS_NEEDED; i++) w.hammer(1);
  assert.deepEqual(w.strike(() => 0), { type: 'boardOff', slot: 0 }); // loose goes first
  for (let i = 1; i < NAILED_HP; i++) assert.equal(w.strike(() => 0).type, 'boardHit');
  assert.deepEqual(w.strike(() => 0), { type: 'boardOff', slot: 1 });
  assert.deepEqual(w.strike(() => 0), { type: 'reach' }, 'one last chance');
  assert.ok(!w.breached);
  assert.deepEqual(w.strike(() => 0), { type: 'breach' });
  assert.ok(w.breached);
});

test('a door opens unless it is bolted or boarded up, and no blow opens it', () => {
  const d = new Entrance('d1', 'door', 2);
  assert.ok(d.canOpen);
  assert.ok(d.setLocked(true));
  assert.ok(!d.canOpen);
  d.setLocked(false);
  d.placeBoard(0);
  assert.ok(!d.canOpen);
  assert.deepEqual(d.strike(() => 0), { type: 'boardOff', slot: 0 });
  assert.ok(d.canOpen);
  for (let i = 0; i < 9; i++) assert.deepEqual(d.strike(() => 0), { type: 'nothing' });
  assert.ok(!d.breached && d.openness === 0);
  assert.ok(!new Entrance('w1', 'window', 3).canOpen, 'windows never do');
});

test('the claw pulls the nails out one by one, and what is left of it can be nailed up again', () => {
  const d = new Entrance('d1', 'door', 2);
  d.placeBoard(1);
  for (const nail of [0, 1]) d.hammer(1, nail);
  assert.equal(d.slots[1].state, 'nailed');
  assert.equal(d.pry(1, 0), 1, 'one is still in');
  assert.deepEqual(d.slots[1], { state: 'loose', nails: 1, home: 2, hp: 0 });
  assert.equal(d.pry(1, 0), -1, 'that one is out');
  assert.ok(d.hammer(1, 0), 'back in with it');
  assert.equal(d.slots[1].hp, NAILED_HP);
  assert.deepEqual([d.pry(1, 1), d.pry(1, 0)], [1, 0]);
  assert.ok(d.removeBoard(1) && d.canOpen);
  assert.equal(d.pry(1, 0), -1, 'there is no board');
  assert.equal(d.pry(0, 0), -1);
});

test('a door only bolts when it is shut', () => {
  const d = new Entrance('d1', 'door', 2);
  d.openness = 0.3;
  assert.ok(!d.setLocked(true));
  d.openness = 0;
  assert.ok(d.setLocked(true));
  assert.ok(d.setLocked(false));
  assert.ok(!new Entrance('w', 'window', 3).setLocked(true));
});

test('creature favours entrances it has found unwatched before', () => {
  const a = new Entrance('a', 'window', 3), b = new Entrance('b', 'window', 3);
  const brain = new CreatureBrain();
  for (let i = 0; i < 4; i++) brain.noteVisit('b', false);
  brain.noteVisit('a', true);
  assert.ok(brain.weight(b, 0) >= brain.weight(a, 0) * 1.9);
  let picksB = 0;
  const rngs = Array.from({ length: 200 }, (_, i) => (i + 0.5) / 200);
  for (const r of rngs) { brain.rng = () => r; if (brain.chooseEntrance([a, b]) === b) picksB++; }
  assert.ok(picksB > 125, `picked b ${picksB}/200`);
});

test('creature favours weak entrances', () => {
  const strong = new Entrance('s', 'window', 2), weak = new Entrance('w', 'window', 2);
  for (const i of [0, 1]) { strong.placeBoard(i); strong.hammer(i); strong.hammer(i); }
  const brain = new CreatureBrain();
  assert.ok(brain.weight(weak, 0) > brain.weight(strong, 0));
});

test('nightfall visits are always fake-outs', () => {
  const brain = new CreatureBrain(seq(0.99));
  assert.equal(brain.visitKind('nightfall'), 'fakeout');
  assert.equal(brain.visitKind('deepnight'), 'attack');
});
