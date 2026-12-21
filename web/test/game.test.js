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

test('a door bursts open if nobody holds it; a hand on it stops it, pushing it shuts it', () => {
  const d = new Entrance('d1', 'door', 2);
  d.pushing = true;
  for (let i = 0; i < 40; i++) d.update(0.1);
  assert.ok(d.openness > 0.4 && !d.breached);
  const open = d.openness;
  d.held = true;
  for (let i = 0; i < 20; i++) d.update(0.1);
  assert.equal(d.openness, open);
  d.closing = true;
  for (let i = 0; i < 20; i++) d.update(0.1);
  assert.equal(d.openness, 0);
  d.held = d.closing = false;
  for (let i = 0; i < 100; i++) d.update(0.1);
  assert.ok(d.breached);
});

test('a bolted door takes the shoves until the bolt tears out', () => {
  const d = new Entrance('d1', 'door', 2);
  assert.ok(d.setLocked(true));
  assert.ok(!d.canOpen);
  const hits = [];
  for (let i = 0; i < 5; i++) hits.push(d.strike().type);
  assert.deepEqual(hits, ['lockHit', 'lockHit', 'lockHit', 'lockHit', 'lockBreak']);
  assert.ok(!d.locked && d.boltBroken && d.canOpen);
  assert.equal(d.strike().type, 'push');
  assert.ok(!d.setLocked(true), 'a torn-out bolt does not bolt');
  d.mendBolt();
  assert.ok(d.setLocked(true));
  d.pushing = true;
  for (let i = 0; i < 100; i++) d.update(0.1);
  assert.equal(d.openness, 0);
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

test('opening a door wide yourself is not a breach; the creature finding it open is', () => {
  const d = new Entrance('d1', 'door', 2);
  d.openness = 1;
  for (let i = 0; i < 10; i++) d.update(0.1);
  assert.ok(!d.breached);
  assert.equal(d.openness, 1, 'a door stays where it was left');
  d.pushing = true;
  d.update(0.1);
  assert.ok(d.breached);
});

test('boards on a door stop it being pushed open', () => {
  const d = new Entrance('d1', 'door', 2);
  d.placeBoard(0);
  d.pushing = true;
  for (let i = 0; i < 100; i++) d.update(0.1);
  assert.equal(d.openness, 0);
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
