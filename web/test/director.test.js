// The rules of a night: who comes to which entrance, who may go for whom and where, who is dead until morning
// and when it's all over, what the big flashlight does to whom, and what breaks down.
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
    return { id, name: id.replace('-', ' '), kind, model: new Entrance(id, kind, 3), boards: [null, null, null], center: V(x, 1.3, z), outside: V(x, 0, z).addScaledVector(n, 0.8), inside: V(x, 0, z).addScaledVector(n, -0.8), normal: n, bottom: 0.9, lastWatched: 0, door: kind === 'door' ? {} : null };
  };
  return [at('front-door', 'door', 0, 2.4), at('front-window', 'window', -1.6, 2.4), at('right-window', 'window', 2.9, 0), at('back-window', 'window', 1.4, -2.4), at('back-door', 'door', -1.4, -2.4)];
}

/** A director with nothing to draw: `heads` are the players, `said` whatever is written out in front of anyone, `taught` who is told how to do what. */
function director({ night = 1, phase = 'midnight', players = ['me'], open = entrances(), spiders = {} } = {}) {
  const d = Object.create(Director.prototype), said = [], taught = [], heard = [];
  const heads = players.map((id) => ({ id, pos: V(0, 0.7, 0), dir: V(0, 0, -1), me: id === 'me' }));
  const monster = (extra) => ({ say: (n) => heard.push(n), busy: false, state: 'away', entrance: null, root: { visible: false }, position: V(50, 0, 50), isAt: () => false, leave() { this.left = true; }, hide() {}, resume() {}, update() {}, animate() {}, facePos: (out) => out.copy(V(50, 1.8, 50)), ...extra });
  Object.assign(d, {
    clock: new RoundClock(1, night), brain: new CreatureBrain(seeded(5)), time: 100, powerOn: true, flicker: 0, endTimer: -1, dayTimer: -1, sunriseT: 0, out: new Set(),
    attackers: [monster(), monster()], stilt: monster({ arrive() {}, driveOff(p, s) { this.off = p; this.offFor = s; }, enrage() { this.enraged = (this.enraged || 0) + 1; } }), crawler: monster({ raid(e) { this.at = e; }, hunt(h) { this.after = h; } }),
    knowledge: { doors: open.filter((e) => e.kind === 'door') },
    level: { entrances: open, isInside: (p) => Math.abs(p.x) < 2.8 && Math.abs(p.z) < 2.3 && p.y < 2.6, onRoof: (p) => Math.abs(p.x) < 3.5 && Math.abs(p.z) < 3 && p.y > 2.6, outside: (p) => Math.hypot(Math.max(0, Math.abs(p.x) - 3), Math.max(0, Math.abs(p.z) - 2.5)), breakers: { pos: V(2.5, 1.5, -2.2) }, generator: { pos: V(17, 0, -56) }, setLamps() {}, group: new THREE.Group(),
      spiders: { holds: false, out: false, hint: null, leave() { this.left = true; }, resume() {}, phaseBegan() {}, ...spiders },
      teach: (lesson) => taught.push(['me', lesson]) },
    ctx: {
      world: new CollisionWorld(), player: { id: 'me', banner: (a, b) => said.push([null, a, b]), fadeTo() {} }, scene: { fog: { far: 30 } }, goLobby() { d.wentHome = true; },
      sfx: { play: (n) => heard.push(n), loop() {}, only() {} },
      net: players.length > 1 ? { allHeads: () => heads, nameOf: (id) => id[0].toUpperCase() + id.slice(1), teach: (id, lesson) => taught.push([id, lesson]) } : null,
    },
    _applyLook() {},
  });
  d._newNight();
  d.nextVoice = d.nextVisit = d.nextFalseAlarm = 1e9;
  while (d.clock.phase.id !== phase) d.clock.skipTo(d.clock.next.id);
  if (!d.ctx.net) d._heads = () => heads;
  return { d, heads, said, taught, heard, open };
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

test('the crawler goes for a door, never a window, wherever everybody is', () => {
  for (const at of [V(0, 0.7, 0), V(6, 0.7, 5), V(16, 0.7, -50)]) for (const lights of [true, false]) {
    const { d, heads } = director({ night: 3 }), doors = new Set();
    heads[0].pos.copy(at);
    d.powerOn = lights;
    for (let i = 0; i < 200; i++) { d.crawlerTimer = 0; d._crawlerTurn(1); doors.add(d.crawler.at.id); }
    assert.deepEqual([...doors].sort(), ['back-door', 'front-door']);
    assert.ok(!d.crawler.after, 'and not for whoever is outside');
  }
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
  const { d, heads, said, heard } = director({ players: ['me', 'birch', 'cedar'] });
  d._caught(heads[1], d.attackers[0]);
  assert.deepEqual(d.living().map((h) => h.id), ['me', 'cedar']);
  assert.equal(d.clock.state, 'running');
  assert.deepEqual(heard.splice(0), ['hollow_falls'], 'the others hear a body fall');
  d._caught(heads[1], d.attackers[0]); // (twice makes no difference)
  assert.equal(heard.length, 0);
  d._caught(heads[0], d.crawler);
  assert.equal(d.clock.state, 'running');
  d._caught(heads[2], d.stilt);
  assert.equal(d.clock.state, 'lost');
  assert.equal(d.clock.lostReason, 'Everyone is dead. The Stilt got Cedar last.');
  assert.deepEqual(said, [], 'and nobody is told in so many words');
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

test('how something is done is said to whoever it concerns: everybody alive, or those who are in there with that door', () => {
  const { d, heads, taught, said, open } = director({ night: 3, players: ['me', 'birch', 'cedar', 'alder'] }), { crawler, attackers } = d;
  heads[1].pos.set(4, 0.7, 6); // one is out in the yard
  d._caught(heads[3], attackers[0]); // and one is dead
  d.knowledge = d._makeKnowledge();
  const at = d._knows(crawler);
  at.pickingAt(open[0]);
  assert.deepEqual(taught.splice(0), [['me', 'lock'], ['cedar', 'lock']]);
  at.easing(open[0]);
  assert.deepEqual(taught.splice(0), [['me', 'shove'], ['cedar', 'shove']]);
  d._breakDown();
  assert.deepEqual(taught.splice(0), [['me', 'generator'], ['birch', 'generator'], ['cedar', 'generator']]);
  d.restorePower();
  at.unlocked(open[0]);
  d._knows(attackers[0]).comingIn(open[3]);
  for (const id of ['deepnight', 'sunrise']) { d.clock.skipTo(id); d.phaseBegan(); }
  d._win();
  d._startNight();
  assert.deepEqual(taught.splice(0), ['me', 'birch', 'cedar', 'alder'].map((id) => [id, 'boards']), 'and every morning where the planks are');
  assert.deepEqual(said, [], 'what happens nobody is told');
  // Only after the very last night there is something to read.
  const last = director({ night: 7, phase: 'sunrise' });
  last.d._win();
  assert.deepEqual(last.said, [[null, 'SUNRISE', 'You made it through all 7 nights.']]);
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
  const { d, said, taught, heard } = director();
  d.stilt.position = V(20, 0, -50);
  d._breakDown();
  assert.equal(d.powerOn, false);
  assert.deepEqual([said, taught], [[], [['me', 'generator']]]);
  assert.match(d.statusLines()[2], /generator/);
  assert.doesNotMatch(d.statusLines()[2], /breaker|fuse/i);
  d._breakDown();
  assert.equal(taught.length, 1);
  d.restorePower();
  assert.equal(d.powerOn, true);
  assert.equal(d.stilt.off, d.level.generator.pos, 'the din of it drives the Stilt off');
  assert.ok(heard.includes('power_off') && heard.includes('power_on'));
});

test('only what has been in the cabin goes for anybody, and it never follows them down the path', () => {
  const { d, heads: [me] } = director({ night: 3 }), away = V(16, 0.7, -50);
  const may = (cr, x, y, z) => { me.pos.set(x, y, z); return d.mayChase(cr, me); };
  for (const cr of [d.attackers[0], d.crawler]) for (const lights of [true, false]) {
    d.powerOn = lights;
    cr.after = undefined;
    cr.gotIn = false;
    for (const at of [[0, 0.7, 0], [0, 3, 0], [0, 0.7, 4], [5, 0.7, -5], [16, 0.7, -50]]) assert.equal(may(cr, ...at), false, 'it has not been in');
    cr.gotIn = true;
    assert.ok(may(cr, 0, 0.7, 0) && may(cr, 1, 3.2, -2.8), 'nobody is safe from it in there, or up on the roof');
    assert.equal(may(cr, 0, 0.7, 4.5), lights, 'nor just outside, while the lights are on');
    assert.equal(may(cr, 0, 0.7, -8.8), lights, 'as far as the trees');
    for (const at of [[0, 0.7, -9.6], [4, 0.7, -14], [16, 0.7, -50], [12, 0.7, 12]]) assert.equal(may(cr, ...at), false, 'but not into the woods');
    // One that's after you already takes a step or two more before it lets you go.
    cr.after = 'me';
    assert.equal(may(cr, 0, 0.7, -9.6), lights);
    assert.equal(may(cr, 0, 0.7, -10.8), false);
  }
});

test('on their way to the generator nobody is chased from the cabin; hanging about out there in the dark is something else', () => {
  const { d, heads: [me] } = director({ night: 3 }), hollow = d.attackers[0];
  hollow.gotIn = true;
  d.powerOn = false;
  // Out by the back door, down the path and home again: a walk of 60 m either way, then in by the door.
  let out = 0;
  for (let z = 0; z > -60; z -= 1.8 / 72) { me.pos.set(0, 0.7, z); d._lingering(1 / 72); if (d.mayChase(hollow, me)) out = Math.min(out, z); }
  assert.ok(out > -2.4, 'it lets you go at the door');
  for (let z = -60; z < -2.6; z += 1.8 / 72) { me.pos.z = z; d._lingering(1 / 72); assert.ok(!d.mayChase(hollow, me), `${z.toFixed(1)}: it lets you come home`); }
  // But stay near the cabin.
  me.pos.set(0, 0.7, 6);
  let safe = 0;
  for (; safe < 60 && !d.mayChase(hollow, me); safe += 1 / 72) d._lingering(1 / 72);
  assert.ok(safe > 12 && safe < 25, `${safe.toFixed(0)} s`);
  me.pos.set(0, 0.7, -13);
  assert.ok(!d.mayChase(hollow, me), 'and it stays near the cabin even then');
  me.pos.set(0, 0.7, 0);
  d._lingering(1 / 72);
  me.pos.set(0, 0.7, 6);
  assert.ok(!d.mayChase(hollow, me), 'going in makes a fresh start');
  // By day it doesn't count.
  const day = director({ night: 3, phase: 'dusk' });
  day.heads[0].pos.set(0, 0.7, 6);
  for (let i = 0; i < 100; i++) day.d._lingering(1);
  assert.ok(!(day.d.lingered.get('me') > 0));
});

test('late at night there are voices round the cabin, and nothing there to see', () => {
  const spots = [], { d, heads, heard, open } = director({ phase: 'midnight', players: ['me', 'birch'] });
  Object.assign(d.ctx.net, { mimic: (at) => { spots.push(at); return true; } });
  d.outages.update = () => false;
  d.nextVoice = 1;
  let quiet = 0;
  const pauses = [];
  for (let t = 0; t < 6000; t += 0.1) {
    d.clock.timeInPhase = 1;
    const n = spots.length;
    d.update(0.1);
    quiet += 0.1;
    if (spots.length > n) { pauses.push(quiet); quiet = 0; }
  }
  // (Conner: "make the mimic copy you less". There are five minutes to a long night in which it does.)
  assert.ok(spots.length > 55 && spots.length < 105, `${spots.length} times in twenty nights`);
  const soon = pauses.slice(1).filter((s) => s < 9).length;
  assert.ok(soon > 3 && soon < spots.length / 2, `${soon} times it says something else soon after`);
  assert.ok(pauses.slice(1).every((s) => s < 9 || (s > 59 && s < 131)), 'and otherwise it is quiet for a minute or two');
  for (let i = 0; i < 400; i++) spots.push(d.voiceSpot());
  for (const p of spots) {
    assert.ok(!d.level.isInside(p) && p.y > 0.6 && p.y < 1.5, 'out there, as high up as one of you');
    const off = d.level.outside(p);
    assert.ok(off < 9, `${off.toFixed(1)} m from the walls`);
  }
  const by = (e) => spots.filter((p) => Math.hypot(p.x - e.center.x, p.z - e.center.z) < 2.2).length;
  for (const e of open) assert.ok(by(e) > 20, `often right outside: the ${e.name}`);
  assert.ok(spots.some((p) => d.level.outside(p) > 4), 'and now and then from further out');
  assert.ok(!heard.includes('voice_outside'));
  // Not beside somebody who is out there and would see that nobody is.
  heads[1].pos.set(-1.6, 0.7, 4);
  for (let i = 0; i < 200; i++) { const p = d.voiceSpot(); assert.ok(Math.hypot(p.x + 1.6, p.z - 4) > 3.5); }
  // Nobody to copy: it mutters, no more often than that.
  d.ctx.net.mimic = () => false;
  d.nextVoice = 1;
  for (let t = 0; t < 300; t += 0.1) { d.clock.timeInPhase = 1; d.update(0.1); }
  const n = heard.filter((x) => x === 'voice_outside').length;
  assert.ok(n >= 3 && n <= 5, `${n} times in five minutes`);
  // And at nightfall not at all.
  const early = director({ phase: 'nightfall' });
  early.d.nextVoice = 0.1;
  early.d.outages.update = () => false;
  for (let i = 0; i < 100; i++) { early.d.clock.timeInPhase = 1; early.d.update(0.1); }
  assert.ok(!early.heard.includes('voice_outside'));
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
  const trip = ({ out = true, speed = 4.5, from = V(4, 0.7, -14), way = V(0.2, 0, -1).normalize(), seconds = 14, phase = 'midnight' } = {}) => {
    const all = director({ phase, players: ['me', 'birch'] });
    if (out) all.d._breakDown();
    all.heads[1].pos.copy(from);
    all.after = goes(all.d, all.heads[1], way, speed, seconds, () => all.d.raging);
    return all;
  };
  const { d, heads, said, heard, after } = trip();
  assert.ok(after > 8 && after < 10, `it takes ${after.toFixed(1)} s of running`);
  assert.equal(d.stilt.enraged, 1);
  assert.equal(d.strayed, 'birch');
  assert.equal(heard.filter((n) => n === 'stilt_listens').length, 1, 'and you hear it stop and listen first');
  assert.deepEqual(said, []);
  assert.ok(d._knows(d.stilt).rage > 4.4 && d._knows(d.stilt).prey === heads[1]);
  assert.ok(!trip({ speed: 1.5 }).d.raging, 'walking on your hands');
  assert.ok(!trip({ speed: 3 }).d.raging, 'and jogging are all right');
  assert.ok(!trip({ out: false }).d.raging, 'and so is running, any other time');
  assert.equal(trip({ out: false }).d._knows(d.stilt).rage, 0);
  assert.ok(!trip({ from: V(-3, 0.7, 6), way: V(1, 0, 0), seconds: 1.8 }).d.raging, 'or round the cabin');
  // Running for a bit and then going quietly for a while is all right, all the way there and back.
  const mixed = director();
  mixed.d._breakDown();
  mixed.heads[0].pos.set(4, 0.7, -14);
  for (let i = 0; i < 6; i++) { goes(mixed.d, mixed.heads[0], V(0, 0, -1), 4.5, 3); goes(mixed.d, mixed.heads[0], V(0, 0, -1), 1.5, 5.5); }
  assert.ok(!mixed.d.raging, 'runs with walks between them');
  assert.ok(mixed.heard.filter((n) => n === 'stilt_listens').length <= 1, 'warned once, not every time');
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
  birch.pos.set(14, 0.7, -75);
  goes(d, birch, V(0, 0, 1), 4.5, 10, () => d.raging);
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
  assert.ok(!d.raging, 'they have all that time again');
  goes(d, me, V(1, 0, 0), 4.5, 7, () => d.raging);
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
  assert.equal(d._knows(d.attackers[0]).infested, true, 'and every one of them knows whose house it is');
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

test('then nobody is safe from them in the yard or up on the roof, whether they have been in the cabin or not; out in the woods they let you be', () => {
  const { d, heads: [me] } = director({ night: 5, phase: 'deepnight', spiders: { holds: true, out: true } });
  const may = (cr, x, y, z) => { me.pos.set(x, y, z); return d.mayChase(cr, me); };
  for (const cr of [d.attackers[0], d.crawler]) for (const been of [false, true]) {
    Object.assign(cr, { gotIn: been, after: undefined });
    for (const at of [[0, 0.7, 4.5], [6, 0.7, -5], [0, 0.7, -8.8], [1, 3.2, -2.8], [0, 3, 0]]) assert.ok(may(cr, ...at), `at ${at}`);
    assert.equal(may(cr, 0, 0.7, 0), false, 'in there somebody is the spiders\'');
    for (const at of [[0, 0.7, -9.6], [4, 0.7, -14], [16, 0.7, -50], [12, 0.7, 12]]) assert.equal(may(cr, ...at), false, 'not down the path, nor in the woods');
  }
});

test('meanwhile the generator holds, nothing knocks, and what calls out to you does it from the edge of the woods', () => {
  const { d, heard } = director({ night: 5, phase: 'deepnight', spiders: { holds: true, out: true } });
  d.outages.timer = 0.5;
  for (let i = 0; i < 100; i++) { d.nextFalseAlarm = 0; d._power(0.1); }
  assert.equal(d.powerOn, true);
  assert.equal(d.flicker, 0);
  assert.deepEqual(heard, []);
  for (let i = 0; i < 300; i++) { const off = d.level.outside(d.voiceSpot()); assert.ok(off > 5 && off < 16, `${off.toFixed(1)} m from the walls`); }
});

test('whoever has to run the night from here on knows how often the generator has failed already', () => {
  const { d } = director({ night: 6, phase: 'nightfall' }), heir = director({ night: 1 }).d; // (it joined them on the first night)
  const fails = () => { for (let i = 0; i < 4000; i++) { d.clock.timeInPhase = 0; d._power(0.05); if (!d.powerOn) return true; } return false; };
  d.outages.left = 3;
  for (const left of [2, 1]) {
    assert.ok(fails());
    d.restorePower();
    assert.equal(d.outages.left, left);
  }
  d.outages.timer = 50;
  heir.clock.night = 6;
  heir.outages.hears(JSON.parse(JSON.stringify(d.outages.told)));
  heir.resume();
  assert.deepEqual([heir.outages.left, heir.outages.timer], [1, 50]);
  for (const rubbish of [[], [null, null], [-1, 'x'], [2.5, NaN], [99]]) heir.outages.hears(rubbish);
  assert.deepEqual([heir.outages.left, heir.outages.timer], [1, 50], 'and is not told nonsense');
  // It fails that once, and then never again.
  Object.assign(d, { outages: heir.outages });
  heir.outages.clock = d.clock;
  assert.ok(fails());
  d.restorePower();
  assert.equal(fails(), false);
  assert.equal(d.flicker, 0);
});

test('driven out, everybody has a while to find their feet', () => {
  const { d } = director({ night: 5, phase: 'midnight' });
  d.nextVisit = d.crawlerTimer = 1;
  d.driven();
  assert.ok([...d.attackers, d.crawler].every((cr) => cr.left), 'whatever else was about has gone');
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
