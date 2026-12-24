// The rules of a night: who comes to which entrance, who is dead until morning and when it's all over,
// what the big flashlight does to whom, and what breaks down.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Director } from '../src/game/director.js';
import { RoundClock } from '../src/game/round.js';
import { CreatureBrain } from '../src/game/brain.js';
import { Entrance } from '../src/game/barricade.js';
import { CollisionWorld, BoxCollider } from '../src/collision.js';
import { seeded } from '../src/levels/build.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** The cabin's five ways in. */
function entrances() {
  const at = (id, kind, x, z) => {
    const n = V(x, 0, z).normalize();
    return { id, name: id.replace('-', ' '), kind, model: new Entrance(id, kind, 3), boards: [null, null, null], center: V(x, 1.3, z), outside: V(x, 0, z).addScaledVector(n, 0.8), normal: n, bottom: 0.9, lastWatched: 0, door: kind === 'door' ? {} : null };
  };
  return [at('front-door', 'door', 0, 2.4), at('front-window', 'window', -1.6, 2.4), at('right-window', 'window', 2.9, 0), at('back-window', 'window', 1.4, -2.4), at('back-door', 'door', -1.4, -2.4)];
}

/** A director with nothing to draw: `heads` are the players, `said` everything anyone is told. */
function director({ night = 1, phase = 'midnight', players = ['me'], open = entrances(), spiders = {} } = {}) {
  const d = Object.create(Director.prototype), said = [], heard = [];
  const heads = players.map((id) => ({ id, pos: V(0, 0.7, 0), dir: V(0, 0, -1), me: id === 'me' }));
  const monster = (extra) => ({ say: (n) => heard.push(n), busy: false, state: 'away', entrance: null, root: { visible: false }, position: V(50, 0, 50), isAt: () => false, leave() { this.left = true; }, hide() {}, update() {}, animate() {}, facePos: (out) => out.copy(V(50, 1.8, 50)), ...extra });
  Object.assign(d, {
    clock: new RoundClock(1, night), brain: new CreatureBrain(seeded(5)), time: 100, powerOn: true, flicker: 0, endTimer: -1, dayTimer: -1, sunriseT: 0, out: new Set(),
    attackers: [monster(), monster()], stilt: monster({ arrive() {}, driveOff(p, s) { this.off = p; this.offFor = s; }, enrage() { this.enraged = (this.enraged || 0) + 1; } }), crawler: monster({ raid(e) { this.at = e; }, hunt(h) { this.after = h; } }),
    teammate: { group: { visible: false } }, knowledge: { doors: open.filter((e) => e.kind === 'door') },
    level: { entrances: open, isInside: (p) => Math.abs(p.x) < 2.8 && Math.abs(p.z) < 2.3, outside: (p) => Math.hypot(Math.max(0, Math.abs(p.x) - 3), Math.max(0, Math.abs(p.z) - 2.5)), breakers: { pos: V(2.5, 1.5, -2.2) }, generator: { pos: V(17, 0, -56) }, setLamps() {}, group: new THREE.Group(),
      spiders: { holds: false, out: false, hint: null, leave() { this.left = true; }, phaseBegan: () => null, ...spiders } },
    ctx: {
      world: new CollisionWorld(), player: { id: 'me', banner: (a, b) => said.push([null, a, b]), fadeTo() {} }, scene: { fog: { far: 30 } }, goLobby() { d.wentHome = true; },
      sfx: { play: (n) => heard.push(n), loop() {}, only() {} },
      net: players.length > 1 ? { allHeads: () => heads, nameOf: (id) => id[0].toUpperCase() + id.slice(1), bannerFor: (id, a, b) => said.push([id, a, b]) } : null,
    },
    _applyLook() {},
  });
  d._newNight();
  d.nextTeammate = d.nextVisit = d.nextFalseAlarm = 1e9;
  while (d.clock.phase.id !== phase) d.clock.skipTo(d.clock.next.id);
  if (!d.ctx.net) d._heads = () => heads;
  return { d, heads, said, heard, open };
}

test('they try all there are, not always the same one; weak and neglected ones more', () => {
  const { d, open } = director(), seen = new Map(open.map((e) => [e.id, 0]));
  for (let i = 0; i < 1000; i++) { const e = d._choose(open); seen.set(e.id, seen.get(e.id) + 1); }
  for (const [id, n] of seen) assert.ok(n > 120 && n < 280, `${id}: ${n} times in a thousand`);
  // One boarded up and nailed tight, one nobody has been near for two minutes.
  const [tight, neglected] = [open[2], open[3]];
  for (const i of [0, 1, 2]) { tight.model.placeBoard(i); tight.model.hammer(i); tight.model.hammer(i); }
  for (const e of open) e.lastWatched = d.time;
  neglected.lastWatched = d.time - 120;
  seen.forEach((n, id) => seen.set(id, 0));
  for (let i = 0; i < 1000; i++) { const e = d._choose(open); seen.set(e.id, seen.get(e.id) + 1); }
  assert.ok(seen.get(neglected.id) > 1.4 * seen.get(open[1].id) && seen.get(tight.id) < 0.6 * seen.get(open[1].id), JSON.stringify([...seen]));
});

test('the crawler goes for people outside, else for a door, never a window', () => {
  const { d, heads } = director({ night: 3 }), doors = new Set();
  for (let i = 0; i < 200; i++) { d.crawlerTimer = 0; d._crawlerTurn(1); doors.add(d.crawler.at.id); }
  assert.deepEqual([...doors].sort(), ['back-door', 'front-door']);
  assert.ok(!d.crawler.after);
  heads[0].pos.set(9, 0.7, 9);
  d.crawlerTimer = 0;
  d._crawlerTurn(1);
  assert.equal(d.crawler.after, heads[0]);
  // Not before the third night.
  const early = director({ night: 2 }).d;
  early.crawlerTimer = 0;
  early._crawlerTurn(1);
  assert.ok(!early.crawler.at && !early.crawler.after);
});

test('the Hollows only ever come to the windows, one each, whatever state the doors are in', () => {
  for (const phase of ['nightfall', 'midnight', 'deepnight']) {
    const { d, open } = director({ night: 4, phase }), at = new Set(), windows = ['back-window', 'front-window', 'right-window'];
    for (const e of open) if (e.kind === 'window') for (const i of [0, 1, 2]) { e.model.placeBoard(i); e.model.hammer(i); e.model.hammer(i); } // the doors are all there is that's easy
    for (const a of d.attackers) { a.sighting = () => {}; a.visit = (e) => { assert.ok(!d.attackers.some((o) => o.entrance === e), 'nobody else is at it'); a.entrance = e; a.busy = true; at.add(e.id); }; }
    for (let i = 0; i < 300; i++) {
      d.nextVisit = 0;
      d._schedule(1);
      if (d.attackers.every((a) => a.busy) || Math.random() < 0.4) for (const a of d.attackers) { a.busy = false; a.entrance = null; }
    }
    assert.deepEqual([...at].sort(), windows, phase);
  }
});

test('what goes bump at the doors when nothing is there only does so once the crawler is about', () => {
  for (const night of [2, 3]) {
    const { d, heard, open } = director({ night, phase: 'deepnight' }), doors = open.filter((e) => e.door);
    d.outages.update = () => false;
    for (let i = 0; i < 100; i++) { d.nextFalseAlarm = 0; d._power(0.1); }
    assert.equal(doors.some((e) => e.door.rattle), night >= 3);
    assert.equal(heard.includes('door_rattle'), night >= 3);
    assert.ok(heard.includes('knock'));
  }
});

test('playing with others, being caught puts only you out; the night is lost once everyone is dead', () => {
  const { d, heads, said } = director({ players: ['me', 'birch', 'cedar'] });
  d._caught(heads[1], d.attackers[0]);
  assert.deepEqual(d.living().map((h) => h.id), ['me', 'cedar']);
  assert.equal(d.clock.state, 'running');
  assert.deepEqual(said.splice(0), ['me', 'cedar'].map((id) => [id, '', 'A Hollow got Birch. 2 of you are still alive.']));
  d._caught(heads[1], d.attackers[0]); // (twice makes no difference)
  assert.equal(said.length, 0);
  d._caught(heads[0], d.crawler);
  assert.equal(d.clock.state, 'running');
  assert.deepEqual(said.splice(0), [['birch', '', 'The crawler got Me. One of you is still alive.'], ['cedar', '', 'The crawler got Me. You are the last one alive.']]);
  d._caught(heads[2], d.stilt);
  assert.equal(d.clock.state, 'lost');
  assert.equal(d.clock.lostReason, 'Everyone is dead. The Stilt got Cedar last.');
});

test('playing alone, being caught is the end of it, wherever it happens', () => {
  for (const [by, at, lights, reason] of [
    ['attackers', V(0, 0.7, 0), true, 'A Hollow got you in the cabin.'], ['attackers', V(0, 0.7, 0), false, 'A Hollow got you in the dark.'],
    ['crawler', V(6, 0.7, 6), true, 'The crawler got you outside the cabin.'], ['stilt', V(9, 0.7, -40), false, 'The Stilt got you in the woods.'],
  ]) {
    const { d, heads } = director();
    d.powerOn = lights;
    heads[0].pos.copy(at);
    d._caught(heads[0], [d[by]].flat()[0]);
    assert.deepEqual([d.clock.state, d.clock.lostReason], ['lost', reason]);
  }
});

test('one getting in loses nothing: you are told, and the night goes on', () => {
  const { d, said, open } = director();
  d._gotIn(open[3]);
  assert.equal(d.clock.state, 'running');
  assert.deepEqual(said, [[null, 'IT GOT IN', 'Through the back window. It will hunt you until sunrise.']]);
  d._gotIn(open[1]);
  assert.equal(said.length, 1, 'said once, not over and over');
});

test('at sunrise everyone is back', () => {
  const { d, heads } = director({ night: 2, phase: 'deepnight', players: ['me', 'birch'] });
  d._caught(heads[1], d.attackers[0]);
  assert.equal(d.living().length, 1);
  d.clock.skipTo('sunrise');
  d.clock.state = 'won';
  d._win();
  assert.equal(d.living().length, 2);
  assert.ok(d.attackers.every((a) => a.left) && d.crawler.left && d.stilt.left, 'and all of them go');
  assert.ok(d.dayTimer > 0 && !d.clock.lastNight);
});

test('whoever was left has gone from the room: a while, and then it is lost', () => {
  const { d, heads } = director({ players: ['me', 'birch'] });
  d._caught(heads[0], d.attackers[0]);
  heads.splice(1, 1); // the last living one leaves
  for (let t = 0; t < 9; t += 0.1) d.update(0.1);
  assert.equal(d.clock.state, 'running', 'they might be back');
  for (let t = 0; t < 2; t += 0.1) d.update(0.1);
  assert.deepEqual([d.clock.state, d.clock.lostReason], ['lost', 'Everyone is dead.']);
});

test('the big flashlight: Hollows at that window or in its beam run, boards do not hide them, walls do; the crawler just laughs', () => {
  const run = (setUp) => {
    const { d, heard, open } = director(), e = open[3], hit = []; // the back window looks towards -Z
    d.attackers.forEach((a, i) => { a.root.visible = true; a.dazzle = () => { hit.push(i); return true; }; });
    setUp(d, e);
    d.flashed(e);
    return { hit, heard };
  };
  const face = (a, x, z) => { a.facePos = (out) => out.set(x, 1.7, z); };
  assert.deepEqual(run((d, e) => { Object.assign(d.attackers[0], { entrance: e, state: 'attack' }); }).hit, [0], 'at the boards');
  assert.deepEqual(run((d, e) => { Object.assign(d.attackers[1], { entrance: e, state: 'climb' }); }).hit, [1], 'on its way in');
  assert.deepEqual(run((d) => { face(d.attackers[0], 2.5, -8); d.attackers[0].state = 'approach'; }).hit, [0], 'out there in front of it');
  assert.deepEqual(run((d) => { face(d.attackers[0], 8, -3); }).hit, [], 'off to the side');
  assert.deepEqual(run((d) => { face(d.attackers[0], 1.5, -20); }).hit, [], 'too far off');
  assert.deepEqual(run((d) => { face(d.attackers[0], 1.4, 0); }).hit, [], 'behind it, in the cabin');
  assert.deepEqual(run((d) => { face(d.attackers[0], 2, -8); d.attackers[0].state = 'leave'; }).hit, [], 'going already');
  const wall = (kind) => (d) => {
    face(d.attackers[0], 1.4, -8);
    d.ctx.world.add(new BoxCollider(V(1.4, 1.3, -4), V(2, 2, 0.1), null, kind ? { kind } : null));
  };
  assert.deepEqual(run(wall(null)).hit, [], 'behind something');
  assert.deepEqual(run(wall('board')).hit, [0], 'it shines between the boards');
  assert.deepEqual(run((d) => { d.crawler.root.visible = true; face(d.crawler, 1.5, -8); }), { hit: [], heard: ['crawler_laugh'] });
  assert.deepEqual(run((d) => { d.crawler.root.visible = true; face(d.crawler, 8, -3); }), { hit: [], heard: [] }, 'it can not see it from there');
});

test('it is the generator that breaks down, and starting it brings the lamps back', () => {
  const { d, said, heard } = director();
  d.stilt.position = V(20, 0, -50);
  d._breakDown();
  assert.equal(d.powerOn, false);
  assert.match(said[0].join(' '), /GENERATOR/);
  assert.doesNotMatch(said[0].join(' '), /breaker|fuse/i);
  assert.match(d.statusLines()[2], /generator/);
  d._breakDown();
  assert.equal(said.length, 1);
  d.restorePower();
  assert.equal(d.powerOn, true);
  assert.equal(d.stilt.off, d.level.generator.pos, 'the din of it drives the Stilt off');
  assert.ok(heard.includes('power_off') && heard.includes('power_on'));
});

/** Somebody moves off `way` from where they are, at so many metres a second for so many seconds. */
function goes(d, head, way, speed, seconds, each = () => false) {
  for (let t = 0; t < seconds; t += 1 / 72) {
    head.pos.addScaledVector(way, speed / 72);
    d._stiltTurn(1 / 72);
    if (each(t)) return t;
  }
  return seconds;
}

test('running in the woods while the generator is down sets the Stilt off, and nothing else does', () => {
  const trip = ({ out = true, speed = 4.5, from = V(4, 0.7, -14), way = V(0.2, 0, -1).normalize(), seconds = 6, phase = 'midnight' } = {}) => {
    const all = director({ phase, players: ['me', 'birch'] });
    if (out) all.d._breakDown();
    all.said.length = 0;
    all.heads[1].pos.copy(from);
    all.after = goes(all.d, all.heads[1], way, speed, seconds, () => all.d.raging);
    return all;
  };
  const { d, heads, said, after } = trip();
  assert.ok(after > 0.8 && after < 2, `running for ${after.toFixed(1)} s is enough`);
  assert.equal(d.stilt.enraged, 1);
  assert.equal(d.strayed, 'birch');
  assert.deepEqual(said, [['birch', 'IT HEARD YOU RUN', 'The Stilt is coming for you. Get out of the woods!'], ['me', '', 'Birch ran in the woods, and the Stilt heard it. It is after them.']]);
  assert.ok(d._knows(d.stilt).rage > 4.4 && d._knows(d.stilt).prey === heads[1]);
  assert.ok(!trip({ speed: 1.5 }).d.raging, 'walking on your hands');
  assert.ok(!trip({ speed: 3 }).d.raging, 'and jogging are all right');
  assert.ok(!trip({ out: false }).d.raging, 'and so is running, any other time');
  assert.equal(trip({ out: false }).d._knows(d.stilt).rage, 0);
  assert.ok(!trip({ from: V(-3, 0.7, 6), way: V(1, 0, 0), seconds: 1.8 }).d.raging, 'or round the cabin');
  assert.ok(!trip({ phase: 'day' }).d.raging, 'or by day');
  // Shaking the flashlight, looking about, being put back in the cabin by the unstuck button: none of that is running.
  const still = director();
  still.d._breakDown();
  still.heads[0].pos.set(10, 0.7, -30);
  for (let t = 0; t < 4; t += 1 / 72) { still.heads[0].pos.x = 10 + 0.12 * Math.sin(t * 30); still.d._stiltTurn(1 / 72); }
  assert.ok(!still.d.raging, 'on the spot');
  still.heads[0].pos.set(14, 0.7, -40);
  still.d._stiltTurn(1 / 72);
  assert.ok(!still.d.raging, 'and not on foot');
  // One leap.
  goes(still.d, still.heads[0], V(0, 0, -1), 5, 0.7);
  goes(still.d, still.heads[0], V(0, 0, -1), 0, 1);
  assert.ok(!still.d.raging, 'over a log');
});

test('it is after them until they are out of the woods, lights or no lights', () => {
  const { d, heads } = director({ players: ['me', 'birch'] }), [me, birch] = heads;
  d._breakDown();
  birch.pos.set(14, 0.7, -48);
  goes(d, birch, V(0, 0, 1), 4.5, 3, () => d.raging);
  assert.ok(d.raging);
  me.pos.set(0, 0.7, -60); // somebody else further out makes no difference
  goes(d, birch, V(0, 0, 1), 1, 3);
  assert.ok(d.raging && d.strayed === 'birch', 'walking is no use any more');
  d.stilt.position = V(16, 0, -52);
  d.restorePower();
  assert.ok(d.stilt.offFor <= 3, 'the generator holds it up for a moment');
  goes(d, birch, V(0, 0, 1), 0, 1);
  assert.ok(d.raging, 'and that is all');
  birch.pos.set(0, 0.7, 8.5);
  d._stiltTurn(1 / 72);
  assert.ok(!d.raging && d._knows(d.stilt).rage === 0, 'home');
  assert.equal(d.strayed, 'me', 'now it follows the other one, the old way');
  goes(d, me, V(0, 0, 1), 4.5, 3);
  assert.ok(!d.raging, 'who may run home: the power is on');
  // It ends with whoever it was after, too, and with the night.
  d.powerOn = true; d._breakDown();
  goes(d, me, V(1, 0, 0), 4.5, 3, () => d.raging);
  assert.ok(d.raging);
  d._caught(me, d.stilt);
  d._stiltTurn(1 / 72);
  assert.ok(!d.raging);
  d.raging = true;
  d._win();
  assert.equal(d.raging, false);
});

test('while those out of the attic have the cabin, the others go for whoever is out there, one at a time', () => {
  const { d, heads, open } = director({ night: 5, phase: 'deepnight', players: ['me', 'birch'], spiders: { holds: true, out: true } }), kinds = [], looks = [];
  heads[0].pos.set(0, 0.7, 8);  // out at the front
  heads[1].pos.set(1, 0.7, 9);
  for (const a of d.attackers) {
    a.sighting = (at) => { looks.push(at); a.busy = true; };
    a.visit = (e, kind) => { kinds.push([e.id, kind]); a.busy = true; };
  }
  for (let i = 0; i < 200; i++) {
    d.nextVisit = 0;
    d._schedule(1);
    assert.equal(d.attackers.filter((a) => a.busy).length, 1, 'never two at once, however late it is');
    d.nextVisit = 0;
    d._schedule(1);
    assert.equal(d.attackers.filter((a) => a.busy).length, 1);
    for (const a of d.attackers) a.busy = false;
  }
  assert.ok(kinds.length > 60 && looks.length > 40, `${kinds.length} visits, ${looks.length} times it only stood there`);
  assert.deepEqual([...new Set(kinds.map((k) => k.join()))], ['front-window,fakeout'], 'to the window nearest to them, and none of them tries to get in');
  assert.ok(looks.every((p) => heads.some((h) => h.pos === p)));
  assert.equal(d._knows(d.attackers[0]).powerOn, false, 'the lamps keep nothing off them');
  // The crawler hunts them too, but it leaves the doors alone.
  d.crawlerTimer = 0;
  d._crawlerTurn(1);
  assert.ok(heads.includes(d.crawler.after) && !d.crawler.at);
  heads[0].pos.set(0, 0.7, 0); heads[1].pos.set(0, 0.7, 0); // (somebody who has gone back in is theirs)
  d.crawler.after = null;
  d.crawlerTimer = 0;
  d._crawlerTurn(1);
  assert.ok(!d.crawler.after && !d.crawler.at);
  assert.ok(open.some((e) => e.kind === 'door'));
});

test('meanwhile the generator holds, nothing knocks, and nobody waves you outside', () => {
  const { d, heard } = director({ night: 5, phase: 'deepnight', spiders: { holds: true, out: true } });
  d._showTeammate = () => { d.shown = true; };
  d.outages.timer = 0.5;
  for (let i = 0; i < 100; i++) { d.nextFalseAlarm = d.nextTeammate = 0; d._power(0.1); d._updateTeammate(0.1); }
  assert.equal(d.powerOn, true);
  assert.equal(d.flicker, 0);
  assert.ok(!d.shown);
  assert.deepEqual(heard, []);
});

test('driven out, everybody has a while to find their feet', () => {
  const { d } = director({ night: 5, phase: 'midnight' });
  d.nextVisit = d.crawlerTimer = 1;
  d.driven();
  assert.ok(d.nextVisit >= 18 && d.crawlerTimer >= 35);
  d.nextVisit = d.crawlerTimer = 500;
  d.driven();
  assert.ok(d.nextVisit === 500 && d.crawlerTimer === 500, 'never sooner than it would have been');
});

test('from night 6 on they come in pairs as soon as it is midnight', () => {
  for (const [night, phase, most] of [[5, 'midnight', 1], [5, 'deepnight', 2], [6, 'nightfall', 1], [6, 'midnight', 2], [7, 'midnight', 2]]) {
    const { d } = director({ night, phase });
    for (const a of d.attackers) { a.sighting = () => { a.busy = true; }; a.visit = (e) => { a.entrance = e; a.busy = true; }; }
    for (let i = 0; i < 4; i++) { d.nextVisit = 0; d._schedule(1); }
    assert.equal(d.attackers.filter((a) => a.busy).length, most, `night ${night}, ${phase}`);
  }
});
