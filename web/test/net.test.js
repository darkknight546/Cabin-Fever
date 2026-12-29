// Multiplayer logic, without a browser: message encoding, smoothing, choosing the host, and
// two games kept in step over an in-memory network.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { packPose, unpackPose, cleanRoomCode, randomRoomCode, levelKey, parseLevelKey } from '../src/net/codec.js';
import { ClockSync, SampleBuffer, slerpQ, lerpAngle } from '../src/net/interp.js';
import { CabinMirror, ANIMS, CREATURE_STATES } from '../src/net/cabin-sync.js';
import { NetSession, PROTOCOL } from '../src/net/session.js';
import { KINDS } from '../src/game/fish.js';
import { LoopbackHub } from '../src/net/transport-loopback.js';
import { GameSync, cleanSeed } from '../src/net/sync.js';
import { Outages } from '../src/game/round.js';
import { RemotePlayers } from '../src/net/remote-players.js';
import { CollisionWorld, BoxCollider, segmentBlocked } from '../src/collision.js';
import { wallBetween } from '../src/net/occlusion.js';

const flush = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };
const near = (a, b, eps = 1e-3) => Math.abs(a - b) < eps;

// ---------- encoding ----------

test('a pose survives packing to millimetres and back', () => {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 1.2, -0.4));
  const pose = {
    t: 1234.6, lv: 'cabin:7',
    head: { pos: { x: 1.2345, y: 1.6, z: -2.5 }, quat: q },
    left: { pos: { x: 0.1, y: 1, z: 0.2 }, quat: q, grip: 1, trigger: 0.5 },
    right: { pos: { x: -0.1, y: 0.9, z: 0.3 }, quat: q, grip: 0, trigger: 0 },
    voice: 0.42, mood: 'scared', strength: 0.875, tone: -0.3, vr: true,
    held: [{ i: 3, a: 1, pos: { x: 0, y: 0.05, z: -0.1 }, quat: { x: 0, y: 0, z: 0, w: 1 } }],
    doors: [['front-door', 1.234], ['back-door', 99]], torch: 0.456,
    rods: [{ rod: 2, on: true, up: false, flying: false, x: -40.1234, y: -0.34, z: 60.25, strain: 1.31, fish: 117 }],
  };
  const out = unpackPose(JSON.parse(JSON.stringify(packPose(pose))));
  assert.equal(out.lv, 'cabin:7');
  assert.ok(near(out.head.pos.x, 1.2345, 1e-3));
  assert.ok(near(out.head.quat.y, q.y, 2e-4));
  assert.equal(out.left.grip, 1);
  assert.equal(out.left.trigger, 0.5);
  assert.equal(out.voice, 0.42);
  assert.deepEqual([out.mood, out.strength, out.tone], ['scared', 0.88, -0.3]);
  assert.equal(out.vr, true);
  assert.deepEqual(out.doors, [['front-door', 1.23], ['back-door', 2.6]], 'nobody pushes harder than with both hands');
  assert.equal(out.torch, 0.46);
  assert.deepEqual(out.rods, [{ rod: 2, on: true, up: false, flying: false, x: -40.123, y: -0.34, z: 60.25, strain: 1, fish: 117 }]);
  assert.equal(out.held.length, 1);
  assert.equal(out.held[0].i, 3);
  assert.equal(out.held[0].a, 1);
  assert.ok(near(out.held[0].pos.y, 0.05));
});

test('a broken pose is rejected', () => {
  assert.equal(unpackPose(null), null);
  assert.equal(unpackPose({ h: [1, 2] }), null);
  const whole = JSON.parse(JSON.stringify(packPose({ t: 1, lv: 'x', head: { pos: {}, quat: {} }, left: { pos: {}, quat: {} }, right: { pos: {}, quat: {} } })));
  for (const [d, f] of [['front-door', 'x'], [['front-door', [3]], null], [[['a', 'b'], ['c'], [1, 50], null], -5], [undefined, undefined]]) {
    const out = unpackPose({ ...whole, d, f });
    for (const [id, push] of out.doors) assert.ok(typeof id === 'string' && push >= 0 && push <= 2.6, JSON.stringify(out.doors));
    assert.equal(out.torch, 0);
  }
  for (const r of ['x', 5, null, [7], [null], [[1, 2, 3]], [[0, 1, 'a', 0, 0, 0, 0]], [[0, 1, null, 0, 0, 0, 0]], undefined]) assert.deepEqual(unpackPose({ ...whole, r }).rods, [], JSON.stringify(r));
  for (const x of ['x', [99, 'a', {}], [-1, -5, 900], [null], 3, undefined]) {
    const { mood, strength, tone } = unpackPose({ ...whole, x });
    assert.ok(mood === 'neutral' && strength === 0 && tone >= -1 && tone <= 1, `${JSON.stringify(x)}: ${mood}, ${strength}, ${tone}`);
  }
});

test('room codes are 4 digits', () => {
  assert.equal(cleanRoomCode(' 12-34 '), '1234');
  assert.equal(cleanRoomCode('123'), '');
  assert.equal(cleanRoomCode('12345'), '');
  for (let i = 0; i < 200; i++) assert.match(randomRoomCode(), /^[1-9]\d{3}$/);
  assert.deepEqual(parseLevelKey(levelKey('cabin', 12)), { kind: 'cabin', epoch: 12 });
});

// ---------- smoothing ----------

test('samples are found either side of a moment, even out of order', () => {
  const b = new SampleBuffer(10);
  b.push(100, 'a'); b.push(300, 'c'); b.push(200, 'b'); b.push(200, 'dup');
  assert.deepEqual(b.bracket(50), { a: 'a', b: 'a', k: 0, gap: 0 });
  const mid = b.bracket(250);
  assert.equal(mid.a, 'b'); assert.equal(mid.b, 'c'); assert.ok(near(mid.k, 0.5)); assert.equal(mid.gap, 100);
  assert.deepEqual(b.bracket(999), { a: 'c', b: 'c', k: 0, gap: 0 });
});

test('clock sync settles on the least-delayed message', () => {
  const c = new ClockSync();
  c.note(1000, 5080); // 80 ms late
  assert.equal(c.offset, 4080);
  for (let i = 1; i < 60; i++) c.note(1000 + i * 50, 5000 + i * 50 + (i % 2 ? 50 : 120)); // 50 ms at best
  assert.ok(near(c.offset, 4050, 1), String(c.offset));
});

test('rotations and angles blend the short way round', () => {
  const a = new THREE.Quaternion();
  const b = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
  const m = slerpQ(a, b, 0.5);
  const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(m.x, m.y, m.z, m.w));
  assert.ok(near(e.y, Math.PI / 4));
  assert.ok(near(lerpAngle(3.0, -3.0, 0.5), Math.PI, 0.01) || near(lerpAngle(3.0, -3.0, 0.5), -Math.PI, 0.01));
});

// ---------- walls between players ----------

test('a wall between two players muffles them; a post does not', () => {
  const world = new CollisionWorld();
  world.add(new BoxCollider(new THREE.Vector3(0, 1.3, 0), new THREE.Vector3(3, 1.3, 0.1))); // wall
  world.add(new BoxCollider(new THREE.Vector3(5, 1, 0), new THREE.Vector3(0.1, 1, 0.1)));  // thin post
  const inside = new THREE.Vector3(0, 1.6, -2), outside = new THREE.Vector3(0, 1.6, 2);
  assert.equal(wallBetween(world, inside, outside), true);
  assert.equal(wallBetween(world, new THREE.Vector3(5, 1, -2), new THREE.Vector3(5, 1, 2)), false); // post isn't a wall
  assert.equal(segmentBlocked(world, new THREE.Vector3(5, 1, -2), new THREE.Vector3(5, 1, 2)), true); // but it blocks sight
  assert.equal(wallBetween(world, inside, new THREE.Vector3(1, 1.6, -1)), false);
  assert.equal(segmentBlocked(world, new THREE.Vector3(0, 1.3, 0), outside), false); // starting inside a box
});

// ---------- who's the host ----------

function sessions(hub, ...clocks) {
  return clocks.map((now, i) => new NetSession(hub.transport(), { name: `P${i}`, now }));
}

test('whoever joined first is the host, even with clocks that disagree', async () => {
  const hub = new LoopbackHub();
  let t = 0;
  const [a, b] = sessions(hub, () => t, () => t + 9_000_000); // B's clock is far ahead
  await a.join('1234');
  t = 5000;
  await b.join('1234');
  await flush();
  assert.equal(a.hostId, a.id);
  assert.equal(b.hostId, a.id);
  assert.equal(b.isClient, true);
  assert.equal(a.peerCount, 1);
  await a.leave();
  await flush();
  assert.equal(b.hostId, b.id);
});

test('players who join at almost the same moment agree on one host', async () => {
  const hub = new LoopbackHub();
  let t = 0;
  const [a, b, c] = sessions(hub, () => t, () => t, () => t);
  await Promise.all([a.join('5555'), b.join('5555'), c.join('5555')]);
  await flush();
  const hosts = new Set([a.hostId, b.hostId, c.hostId]);
  assert.equal(hosts.size, 1);
  assert.equal([...hosts][0], [a.id, b.id, c.id].sort()[0]);
});

test('a host whose game froze steps back', async () => {
  const hub = new LoopbackHub();
  let t = 0;
  const [a, b] = sessions(hub, () => t, () => t);
  await a.join('4321');
  t = 3000;
  await b.join('4321');
  await flush();
  a.tick(); b.tick();
  assert.equal(b.hostId, a.id);
  // A's headset sleeps for 5 seconds; B keeps playing, hears nothing and takes over.
  for (let i = 0; i < 50; i++) { t += 100; b.tick(); }
  assert.equal(b.hostId, b.id);
  // A wakes up: it notices the gap, rejoins the queue as the newest player and agrees.
  a.tick();
  await flush();
  a.tick(); b.tick();
  assert.equal(a.hostId, b.id);
  assert.equal(b.hostId, b.id);
});

test('a different version of the game is ignored', async () => {
  const hub = new LoopbackHub();
  const [a] = sessions(hub, () => 0);
  await a.join('1111');
  const stranger = hub.transport();
  await stranger.join('1111', { message() {}, peerJoin() {}, peerLeave() {} });
  stranger.send('hi', { n: 'Old', a: 999999, p: PROTOCOL + 1 });
  await flush();
  assert.equal(a.peerCount, 0);
  assert.equal(a.hostId, a.id);
});

// ---------- two games in step ----------

class FakeItem {
  constructor(kind, x) {
    this.kind = kind;
    this.object = new THREE.Object3D();
    this.object.position.set(x, 0.02, 0);
    this.heldBy = null;
    this.resting = true;
    this.velocity = new THREE.Vector3();
  }
  updateLoose() {}
  setNails(home) { this.home = home; }
}

/** Nothing is drawn here, so the other players' figures do nothing. */
class NoFigure {
  setPose() {}
  setVoice() {}
  hitTest() { return false; }
  hurt() { this.hurts = (this.hurts ?? 0) + 1; }
  update() {}
  dispose() {}
}

class FakeLevel {
  constructor(kind, log) {
    this.netKind = kind;
    this.log = log;
    this.items = [new FakeItem('board', 1), new FakeItem('board', 2), new FakeItem('hammer', 3)];
    this.spawn = new THREE.Vector3();
    this.sounds = []; // what update() should play this frame
  }
  update() { for (const s of this.sounds.splice(0)) this.ctx.sfx.play(s); }
  onRelease(it, v) { it.velocity.copy(v); it.resting = false; this.log.push(['release', this.items.indexOf(it), v.x]); }
}

const EVERY_FRAME = ['_watched', 'setLamps', '_doorHands', '_doorFrame', '_electrics', '_handiwork', '_yourself'];

/** A night in the cabin, as far as the other players' games are concerned: it notes what's asked of it. */
class FakeCabin extends FakeLevel {
  constructor(log, { seed = 1, night = 1 } = {}) {
    super('cabin', log);
    this.seed = seed;
    this.asked = [];
    const does = (name) => (...a) => { this.asked.push([name, ...a]); };
    for (const name of ['strike', 'claw', 'hitMonster', 'swat', '_nail', 'fireFlash', 'showFlash', 'openCrate', 'toggleLock', 'workBolt', '_setDoorOpen', '_clampLamp', 'hookFish', 'drown', ...EVERY_FRAME]) this[name] = does(name);
    this._pry = (e, i, n) => { does('_pry')(e, i, n); return true; };
    this.fireSwitch = (e) => { does('fireSwitch')(e); e.shock.goOff(this.caught); return this.caught; };
    this.caught = false; // has the crawler got hold of the lock?
    const slots = () => [0, 1].map(() => ({ state: 'empty', home: 0, hp: 0 }));
    this.entrances = [
      { id: 'back-window', kind: 'window', name: 'back window', boards: [null, null], door: null, model: { openness: 0, breached: false, climb: 0, locked: false, slots: slots() } },
      { id: 'front-door', kind: 'door', name: 'front door', boards: [null, null], door: { rattle: 0, picked: 0, shove: 0 }, shock: { charge: 1, since: 9, goOff: does('goes off') }, model: { openness: 0, breached: false, climb: 0, locked: true, canOpen: true, slots: slots() } },
    ];
    // Two of the players' own hammers and flashlights, put away until somebody calls for one.
    this.own = Object.fromEntries(['hammer', 'torch'].map((kind) => [kind, [0, 1].map(() => {
      const it = Object.assign(new FakeItem(kind, 0), { belongs: null, power: 0 });
      it.object.visible = false;
      this.items.push(it);
      return it;
    })]));
    this.crates = { mask: 0, tidy: does('tidy') };
    this.fish = { looks: [] };
    this.workings = [0, 1].map(() => ({ open: 0, mine: null, settle(open) { this.open = open; } })); // (the stove's door, the freezer's lid)
    this.pulley = { told: [-1, -1], hears(told) { this.told = told; } };
    this.spiders = { told: [0], hears(told) { this.told = told; }, update() {} };
    this.flashlight = { slot: null, charge: 1, mine: false, clampTo(e) { this.slot = { entrance: e }; }, unclamp() { this.slot = null; }, goOff: does('goOff') };
    this.power = true;
    const clock = { index: 3, timeInPhase: 1, state: 'running', lostReason: '', night, lengthScale: 1, phase: { id: 'midnight' } };
    this.director = {
      clock, outages: new Outages(clock),
      powerOn: true, flicker: 0, endTimer: -1, sunriseT: 0, time: 0, out: new Set(), creatures: [], crawler: { holds: () => this.caught, leansOn: () => false, breaksIn: () => false },
      restorePower: does('restorePower'), drowned: does('drowned'), flashed: does('flashed'), resume: does('resume'), living: () => [], _applyLook() {}, _ambience() {},
    };
  }
  summon(kind, id, pos, yaw) {
    this.asked.push(['summon', kind, id, yaw]);
    const it = this.own[kind].find((x) => x.belongs === id) ?? this.own[kind].find((x) => !x.belongs);
    it.belongs = id;
    it.object.position.copy(pos);
    it.object.visible = true;
  }
  putAway(id) { for (const it of Object.values(this.own).flat()) if (it.belongs === id) { it.belongs = it.heldBy = null; it.object.visible = false; } }
  _putUp(b, entrance, index) { entrance.boards[index] = b; b.slot = { entrance, index }; }
  _takeDown(e, i) { e.boards[i].slot = null; e.boards[i] = null; }
  update(dt) { super.update(dt); this.mirror?.update(dt); }
  /** What was asked of it, the housekeeping of every frame left out. */
  get news() { return this.asked.filter(([n]) => !EVERY_FRAME.includes(n)); }
}

/** This game goes into the cabin. */
function startNight(game, opts) {
  const level = game.ctx.level = new FakeCabin(game.log, opts);
  level.ctx = game.ctx;
  return level;
}

function fakeGame(name, hub, clock) {
  const log = [];
  const hand = (n) => {
    const position = new THREE.Vector3();
    return { name: n, position, shown: position, quat: new THREE.Quaternion(), held: null, gripping: false, collider: null };
  };
  const player = {
    left: hand('left'), right: hand('right'), desktopHeld: null,
    headPos: new THREE.Vector3(0, 1.6, 0), headDir: new THREE.Vector3(0, 0, -1), camera: new THREE.Object3D(),
    banner: (a, b) => log.push(['banner', a, b]), fadeTo: () => {}, buzz: () => {},
  };
  player.hands = [player.left, player.right];
  const ctx = {
    scene: new THREE.Scene(), world: new CollisionWorld(), renderer: { xr: { isPresenting: false } },
    sfx: { play: (n) => log.push(['sound', n]) }, player,
  };
  const session = new NetSession(hub.transport(), { name, now: () => clock.t });
  const remotes = new RemotePlayers(ctx, { now: () => clock.t, Avatar: NoFigure });
  const loads = [];
  const sync = new GameSync(ctx, session, { remotes, now: () => clock.t, load: (kind, o) => loads.push([kind, o]) });
  ctx.net = sync;
  ctx.level = new FakeLevel('lobby', log);
  ctx.level.ctx = ctx;
  const frame = (dt = 0.05) => {
    sync.beforeUpdate(dt);
    ctx.level.update(dt);
    sync.afterUpdate(dt);
  };
  return { ctx, session, sync, log, loads, frame, player };
}

/** Two players in the same night. */
async function twoInTheCabin(opts) {
  const games = await twoGames();
  const h = startNight(games.host, opts);
  await games.step(2);
  const g = startNight(games.guest, opts);
  await games.step(3);
  assert.equal(games.guest.sync.levelKey, games.host.sync.levelKey);
  assert.ok(g.mirror, 'the guest only mirrors the host');
  h.asked.length = g.asked.length = 0;
  return { ...games, h, g, myId: games.guest.session.id };
}

async function twoGames() {
  const hub = new LoopbackHub();
  const clock = { t: 1000 };
  const host = fakeGame('Host', hub, clock);
  const guest = fakeGame('Guest', hub, clock);
  host.frame(); guest.frame();
  await host.session.join('2468');
  clock.t += 3000;
  await guest.session.join('2468');
  await flush();
  const step = async (n = 1) => {
    for (let i = 0; i < n; i++) {
      clock.t += 50;
      host.frame(); guest.frame();
      await flush();
    }
  };
  await step(3);
  return { host, guest, hub, clock, step };
}

test('the guest follows the host into the same place', async () => {
  const { host, guest, step } = await twoGames();
  assert.equal(guest.session.hostId, host.session.id);
  assert.equal(guest.sync.levelKey, host.sync.levelKey); // same camp, no reload
  assert.equal(guest.loads.length, 0);
  // The host starts a night: the guest is told to load it too.
  host.ctx.level = new FakeLevel('cabin', host.log);
  host.ctx.level.ctx = host.ctx;
  await step(2);
  assert.deepEqual(guest.loads, [['cabin', { ls: 1, n: 1, s: undefined }]]);
});

test('everyone gets the crates in the same places: the host says which', async () => {
  const { host, guest, clock, step } = await twoGames();
  startNight(host, { seed: 4711, night: 2 });
  await step(2);
  assert.deepEqual(guest.loads, [['cabin', { ls: 1, n: 2, s: 4711 }]]);
  // Nonsense isn't believed.
  for (const [s, want] of [[-1, undefined], [2.5, undefined], ['7', undefined], [1e12, undefined], [null, undefined], [0, 0], [999, 999]]) assert.equal(cleanSeed(s), want, String(s));
  // The guest has their level too now: nothing more to load.
  startNight(guest, { seed: 4711, night: 2 });
  clock.t += 5000;
  await step(4);
  assert.equal(guest.loads.length, 1);
  assert.equal(guest.sync.levelKey, host.sync.levelKey);
});

test('asking to start a night goes through the host', async () => {
  const { host, guest, step } = await twoGames();
  guest.sync.requestLevel('cabin', { ls: 0.5 });
  await step(1);
  assert.deepEqual(host.loads, [['cabin', { ls: 0.5, n: 1, s: undefined }]]);
  assert.equal(guest.loads.length, 0);
});

test('starting from a later night: the night goes through the host too, cleaned', async () => {
  const { host, guest, clock, step } = await twoGames();
  guest.sync.requestLevel('cabin', { ls: 1, n: 3 });
  await step(1);
  assert.deepEqual(host.loads, [['cabin', { ls: 1, n: 3, s: undefined }]]);
  clock.t += 2000; // past the host's guard against double starts
  guest.sync.requestLevel('cabin', { ls: 1, n: 77 });
  await step(1);
  assert.deepEqual(host.loads[1], ['cabin', { ls: 1, n: 1, s: undefined }]);
});

test('carrying on at the camp asks the host, whose saved night counts', async () => {
  const { host, guest, step } = await twoGames();
  let carried = 0;
  host.ctx.carryOn = () => carried++;
  guest.ctx.carryOn = () => assert.fail('the guest decides nothing');
  guest.sync.request({ carry: 1 });
  await step(1);
  assert.equal(carried, 1);
});

test('picking something up and throwing it: the host decides', async () => {
  const { host, guest, step } = await twoGames();
  const it = guest.ctx.level.items[1];
  // The guest grabs board 1.
  it.heldBy = 'left';
  guest.player.left.held = it;
  await step(2);
  const hostItem = host.ctx.level.items[1];
  assert.equal(hostItem.heldBy, 'remote');
  assert.equal(host.sync.items[1].owner, guest.session.id);
  // The host can't grab it now.
  // The guest throws it.
  guest.player.left.held = null;
  it.heldBy = null;
  it.velocity.set(2, 1, 0);
  it.object.position.set(0.5, 1.2, -0.3);
  await step(1);
  assert.equal(hostItem.heldBy, null);
  assert.equal(host.sync.items[1].owner, '');
  assert.ok(near(hostItem.object.position.y, 1.2));
  assert.deepEqual(host.log.find(e => e[0] === 'release'), ['release', 1, 2]);
});

test('two players grab the same thing: the host gets it, the guest lets go', async () => {
  const { host, guest, step } = await twoGames();
  const h = host.ctx.level.items[2], g = guest.ctx.level.items[2];
  h.heldBy = 'right'; host.player.right.held = h;
  g.heldBy = 'left'; guest.player.left.held = g;
  await step(4);
  assert.equal(h.heldBy, 'right');
  assert.equal(guest.player.left.held, null);
  assert.equal(g.heldBy, 'remote');
});

test("the host's sounds reach the guest; the guest's own copies stay quiet", async () => {
  const { host, guest, step } = await twoGames();
  host.ctx.level.sounds.push('phase_change', 'creature_step');
  guest.ctx.level.sounds.push('phase_change', 'board_place');
  await step(2);
  await new Promise(r => setTimeout(r, 250)); // sounds wait to line up with the (slightly delayed) world
  const guestSounds = guest.log.filter(e => e[0] === 'sound').map(e => e[1]);
  // phase_change: once, from the host. creature_step: worked out locally, never sent.
  // board_place: the guest's own hands did it, so it plays at once.
  assert.deepEqual(guestSounds.sort(), ['board_place', 'phase_change']);
});

test('when the host leaves, the guest carries on as host', async () => {
  const { host, guest, step } = await twoGames();
  const it = host.ctx.level.items[0];
  it.heldBy = 'left'; host.player.left.held = it;
  await step(2);
  assert.equal(guest.sync.items[0].owner, host.session.id);
  await host.session.leave();
  await step(1);
  assert.equal(guest.session.hostId, guest.session.id);
  assert.equal(guest.ctx.level.items[0].heldBy, null); // dropped where they left it
});

// ---------- the night in the cabin, with others ----------

test('what a guest does in the cabin is asked of the host; someone who is dead can only let go', async () => {
  const { host, guest, h, step, myId } = await twoInTheCabin();
  h.flashlight.slot = { entrance: h.entrances[0] };
  const board = h.items[0];
  h.entrances[1].boards[0] = h.items[1];
  const all = () => {
    guest.sync.request({ g: 0 });                       // take a plank
    guest.sync.request({ b: 1 });                       // the lever on the generator
    guest.sync.request({ hm: 2 });                      // a blow at a monster
    guest.sync.request({ sw: [500, 40, -1250] });       // ...and one through the small spiders
    guest.sync.request({ ct: 5 });                      // lift the lid of a crate
    guest.sync.request({ fl: 1 });                      // the big flashlight
    guest.sync.request({ lk: [1, 0] });                 // draw back a bolt
    guest.sync.request({ dm: [[1, 400]] });             // swing a door
    guest.sync.request({ sm: ['torch', 100, 1200, -300, 1571] }); // call for their own flashlight
    guest.sync.request({ pr: [1, 0, 1] });              // pull a nail
    guest.sync.request({ zp: 1 });                      // flick the switch by a door
    guest.sync.request({ fh: [2, 9] });                 // a fish has taken their hook
    guest.sync.request({ dr: 1 });                      // they have drowned
  };
  h.director.out.add(myId);
  all();
  await step(1);
  assert.deepEqual(h.news, [], 'the dead change nothing');
  assert.equal(board.heldBy, null);
  // Morning: they're back.
  h.director.out.clear();
  all();
  await step(1);
  assert.equal(board.heldBy, 'remote');
  assert.deepEqual(h.news.map(([n]) => n).sort(), ['_pry', '_setDoorOpen', 'drowned', 'fireSwitch', 'flashed', 'goes off', 'hitMonster', 'hookFish', 'openCrate', 'restorePower', 'showFlash', 'summon', 'swat', 'toggleLock']);
  assert.deepEqual(h.news.find(([n]) => n === 'swat')[1], { x: 0.5, y: 0.04, z: -1.25 });
  assert.deepEqual(h.news.find(([n]) => n === 'summon'), ['summon', 'torch', myId, 1.571]);
  assert.deepEqual(h.news.find(([n]) => n === '_pry'), ['_pry', h.entrances[1], 0, 1]);
  assert.equal(h.news.find(([n]) => n === 'flashed')[1], h.entrances[0]);
  assert.deepEqual(h.news.filter(([n]) => /drowned|hookFish/.test(n)), [['hookFish', 2, 9], ['drowned', myId]]);
  // There are no such fish as these.
  h.asked.length = 0;
  for (const fh of [[KINDS.length, 0], [-1, 3], [1, 16], [1, -1], [1, 2.5], ['1', 2], [], [null, null]]) guest.sync.request({ fh });
  await step(1);
  assert.deepEqual(h.news, []);
  // Caught with a plank in their hands: they let go of it, and the host hears that.
  h.director.out.add(myId);
  guest.sync.request({ r: [0, 1000, 500, 0, 0, 0, 0, 10000, 0, 0, 0, null] });
  await step(1);
  assert.equal(board.heldBy, null);
  assert.equal(host.sync.items[0].owner, '');
});

test('the big flashlight only flashes on a sill, with the power on and charged up, whoever asks', async () => {
  const { guest, h, step } = await twoInTheCabin();
  const asks = async () => { h.asked.length = 0; guest.sync.request({ fl: 1 }); await step(1); return h.news.length; };
  assert.equal(await asks(), 0, 'in nobody\'s window');
  h.flashlight.slot = { entrance: h.entrances[0] };
  assert.equal(await asks(), 2, 'clamped on');
  h.flashlight.charge = 0.4;
  assert.equal(await asks(), 0, 'still charging');
  h.flashlight.charge = 1;
  h.power = false;
  assert.equal(await asks(), 0, 'no power');
});

test("throwing the bolt home again while the lock is being picked isn't the same as drawing it back", async () => {
  const { guest, h, step } = await twoInTheCabin();
  const door = h.entrances[1];
  const asks = async (on) => { h.asked.length = 0; guest.sync.request({ lk: [1, on] }); await step(1); return h.news.map(([n]) => n); };
  assert.deepEqual(await asks(1), [], 'bolted already, and nobody at it');
  door.door.picked = 0.6;
  assert.deepEqual(await asks(1), ['workBolt']);
  assert.deepEqual(await asks(0), ['toggleLock']);
  door.model.locked = false;
  assert.deepEqual(await asks(1), ['toggleLock']);
  assert.deepEqual(await asks(0), []);
});

test('everyone has a hammer and a flashlight of their own: only its owner can take it, and it goes when they do', async () => {
  const { host, guest, h, g, clock, step, myId } = await twoInTheCabin();
  for (const kind of ['hammer', 'torch']) g.summon(kind, myId, new THREE.Vector3(0.1, 1.2, -0.3), 0.5); // a guest's own game doesn't do it, it asks
  assert.equal(g.news.length, 0);
  await step(6);
  for (const kind of ['hammer', 'torch']) {
    const own = h.own[kind][0], i = h.items.indexOf(own), seen = g.own[kind][0];
    assert.equal(own.belongs, myId);
    assert.equal(seen.belongs, myId, 'the guest hears whose it is');
    assert.ok(seen.object.visible);
    assert.ok(near(seen.object.position.y, 1.2, 0.01), 'and where');
    // One that's somebody else's stays where it is.
    own.belongs = 'someone-else';
    guest.sync.request({ g: i });
    await step(1);
    assert.equal(own.heldBy, null);
    own.belongs = myId;
    guest.sync.request({ g: i });
    await step(1);
    assert.equal(own.heldBy, 'remote');
  }
  // Out of reach, or nothing there is: not believed.
  h.asked.length = 0;
  for (const sm of [['hammer', 9000, 1200, 9000, 0], ['crowbar', 0, 1200, 0, 0], ['torch', 0, 1200, 0], ['torch', 'a', 'b', 'c', 'd'], [], 'torch']) guest.sync.request({ sm });
  await step(1);
  assert.deepEqual(h.news, []);
  // They leave the room: both are put away, and free for the next one who needs them.
  await guest.session.leave();
  for (let k = 0; k < 60; k++) { clock.t += 50; host.frame(); await flush(1); }
  for (const { belongs, heldBy, object } of [h.own.hammer[0], h.own.torch[0]]) assert.deepEqual([belongs, heldBy, object.visible], [null, null, false]);
});

test("how much is left in somebody's flashlight, and how hard they push at a door, everyone knows", async () => {
  const { host, guest, h, g, step, myId } = await twoInTheCabin();
  assert.equal(host.sync.torchOf(myId), 0);
  assert.equal(host.sync.doorShove('front-door'), 0);
  Object.assign(g.own.torch[1], { belongs: myId, power: 0.8 });
  Object.assign(h.own.torch[1], { belongs: myId });
  g.entrances[1].door.shove = 1.5;
  await step(3);
  assert.ok(near(host.sync.torchOf(myId), 0.8, 0.011));
  assert.ok(near(host.sync.doorShove('front-door'), 1.5, 0.011));
  assert.equal(host.sync.doorShove('back-window'), 0);
  assert.equal(guest.sync.torchOf(host.session.id), 0);
  assert.equal(host.sync.torchOf('nobody'), 0);
  g.entrances[1].door.shove = 0;
  await step(3);
  assert.equal(host.sync.doorShove('front-door'), 0);
});

test('while the crawler leans on a door or comes through it, nobody else says how far it is open', async () => {
  const { guest, h, step } = await twoInTheCabin(), { crawler } = h.director;
  const asks = async () => { h.asked.length = 0; guest.sync.request({ dm: [[1, 100]] }); await step(1); return h.news.length; };
  assert.equal(await asks(), 1);
  for (const what of ['leansOn', 'breaksIn']) {
    crawler[what] = (e) => e === h.entrances[1];
    assert.equal(await asks(), 0, what);
    crawler[what] = () => false;
  }
});

test('the switch by a door: whoever flicks it sees at once what comes of it, and the host tells everybody', async () => {
  const { guest, h, g, step } = await twoInTheCabin(), off = (level) => level.news.filter(([n]) => n === 'goes off').map(([, caught]) => caught);
  const flick = async () => { h.asked.length = g.asked.length = 0; const saw = g.fireSwitch(g.entrances[1]); await step(1); const at = off(g).length; await step(2); await new Promise((r) => setTimeout(r, 200)); return [saw, at, off(g), off(h)]; };
  assert.deepEqual(await flick(), [false, 1, [false, false], [false]], 'nothing had hold of the lock');
  h.caught = g.caught = true;
  assert.deepEqual(await flick(), [true, 1, [true, true], [true]]);
  g.caught = false; // it had just let go here, or so it looked
  assert.deepEqual(await flick(), [false, 1, [false, true], [true]], 'the host has the last word');
  h.power = false;
  assert.deepEqual((await flick())[3], [], 'no power');
  h.power = true;
  h.entrances[1].shock.charge = 0.5;
  assert.deepEqual((await flick())[3], [], 'still charging');
  for (const zp of [0, 7, -1, 1.5, 'x', [1]]) { h.asked.length = 0; guest.sync.request({ zp }); await step(1); assert.deepEqual(h.news, [], `there is no switch ${zp}`); }
  // And how far it has charged up again comes with everything else.
  g.entrances[1].shock.since = 9;
  await step(3);
  assert.equal(g.entrances[1].shock.charge, 0.5);
  h.entrances[1].shock.charge = 1;
  g.entrances[1].shock.since = 0.2; // (but not when it has only just gone off here)
  await step(3);
  assert.equal(g.entrances[1].shock.charge, 0.5);
});

test('a hammer on somebody else does nothing, but on every headset their eyes say it hurt', async () => {
  const { host, guest, h, g, hub, clock, step, myId } = await twoInTheCabin(), hostId = host.session.id;
  const third = fakeGame('Third', hub, clock);
  third.frame();
  await third.session.join('2468');
  startNight(third, {});
  const all = async (n) => { for (let i = 0; i < n; i++) { third.frame(); await step(1); } await new Promise((r) => setTimeout(r, 200)); };
  await all(6);
  const hurts = (game, id) => game.sync.remotes.get(id)?.avatar.hurts ?? 0, bonks = (game) => game.log.filter(([k, n]) => k === 'sound' && n === 'bonk').length;
  h.asked.length = 0;
  // The guest catches the host.
  guest.sync.bonk(hostId);
  assert.deepEqual([hurts(guest, hostId), bonks(guest)], [1, 1], 'at once, for the one who did it');
  await all(4);
  assert.deepEqual([hurts(third, hostId), bonks(third)], [1, 1], 'the others see it');
  assert.equal(bonks(host), 1, 'the one it was hears it');
  assert.deepEqual([hurts(guest, hostId), bonks(guest)], [1, 1], 'and only once');
  // The host catches the guest.
  host.sync.bonk(myId);
  await all(4);
  assert.deepEqual([hurts(host, myId), hurts(third, myId), bonks(guest)], [1, 1, 2]);
  assert.deepEqual(h.news, [], 'the game goes on as if nothing had happened');
  // Not from the other end of the woods, nor yourself, nor the dead, nor somebody who isn't there.
  guest.player.headPos.set(30, 1, -40);
  await all(8);
  guest.sync.request({ hp: hostId });
  await all(2);
  guest.player.headPos.set(0, 1.6, 0);
  await all(8);
  guest.sync.request({ hp: myId });
  guest.sync.request({ hp: 'nobody' });
  guest.sync.request({ hp: 7 });
  h.director.out.add(third.session.id);
  guest.sync.request({ hp: third.session.id });
  await all(3);
  assert.deepEqual([bonks(host), bonks(third)], [2, 2]);
});

test('somebody a monster has got stays there for a moment, crosses for eyes, and is gone', async () => {
  const { guest, g, step, host } = await twoInTheCabin(), id = host.session.id, seen = guest.sync.remotes.get(id), poses = [];
  await step(4);
  seen.avatar.setPose = (p) => poses.push(p);
  assert.ok(seen.avatar.visible && !seen.avatar.dead);
  g.director.out.add(id);
  g.mirror.apply = () => {};
  await step(4);
  assert.ok(seen.avatar.visible && seen.avatar.dead, 'crosses');
  assert.deepEqual(poses, [], 'where it was caught');
  await step(40);
  assert.equal(seen.avatar.visible, false);
  g.director.out.clear();
  await step(2);
  assert.ok(seen.avatar.visible && !seen.avatar.dead, 'back in the morning');
});

test('nobody alive hears the dead; they hear each other close by, wherever they are, and see each other too', async () => {
  const { guest, g, host, step } = await twoInTheCabin(), id = host.session.id, seen = guest.sync.remotes.get(id), poses = [];
  const now = {}, voice = guest.sync.remotes.voice = {
    setPeerPosition: (who, { x, y, z }, occluded, dist) => Object.assign(now, { on: true, x, y, z, occluded, dist }),
    setPeerAudible: (who, on) => { if (!on) now.on = false; }, setCopied: (who, on) => { now.copied = on; }, level: () => 0, removePeer() {},
  };
  assert.ok(voice);
  g.mirror.apply = () => {};
  guest.player.id = guest.session.id;
  guest.player.headPos.set(0, 1.6, 0);
  host.player.headPos.set(12, 1.6, 0);
  seen.avatar.setPose = (p) => poses.push(p);
  await step(10);
  assert.ok(now.on && now.copied && Math.abs(now.dist - 12) < 0.2, 'both of you alive: from where they are');
  const out = g.director.out;
  out.add(id);
  await step(1);
  assert.deepEqual([now.on, now.copied], [false, false], 'they are dead, and nothing of it is kept to be copied');
  await step(40);
  assert.ok(!now.on && !seen.avatar.visible);
  out.add(guest.session.id);
  poses.length = 0;
  await step(2);
  assert.ok(now.on && !now.copied, 'now you both are');
  assert.ok(now.dist <= 2 && !now.occluded && now.x > 1.5 && Math.hypot(now.x, now.z) < 2.01, 'beside you, and the way they are');
  assert.ok(seen.avatar.visible && seen.avatar.dead && poses.length > 0, 'and you see them');
  assert.ok(Math.abs(poses.at(-1).head.pos.x - 12) < 0.1, 'where they really are');
  out.delete(id);
  await step(1);
  assert.ok(now.on && now.copied && now.dist > 11, 'the living you hear as ever');
  out.clear();
});

test('something in the dark copies any of you, the dead too, but only what they said while they were alive', async () => {
  const { host, guest, h, step } = await twoInTheCabin(), id = guest.session.id, played = [];
  const talks = new Set(), copied = {};
  host.sync.voice = {
    attach() {}, update() {}, muted: false, tone: { now: {} }, localLevel: () => 0, level: (who) => (talks.has(who) ? 0.8 : 0), setCopied: (who, on) => { copied[who] = on; },
    playMimic: (who, at) => { played.push([who, at.x]); return true; }, setPeerBlocked() {},
  };
  const at = new THREE.Vector3(5, 1, 0);
  assert.equal(host.sync.mimic(at), false, 'nobody has said anything');
  h.director.out.add(id);
  talks.add(id);
  await step(3);
  assert.equal(host.sync.mimic(at), false, 'the dead do not count');
  h.director.out.clear();
  await step(2);
  h.director.out.add(id);
  h.director.out.add(host.session.id);
  await step(2);
  assert.equal(copied.self, false);
  assert.equal(host.sync.mimic(at), true, 'but it remembers what they said before');
  assert.deepEqual(played, [[id, 5]]);
  assert.equal(guest.sync.mimic(at), false, 'only the host says when');
});

test("a nail comes out for the one who pulls it at once, and only ever out of a door's boards", async () => {
  const { guest, h, g, step } = await twoInTheCabin();
  for (const level of [h, g]) for (const e of level.entrances) e.boards[0] = level.items[1];
  assert.equal(g._pry(g.entrances[1], 0, 1), true);
  assert.deepEqual(g.news.map(([n]) => n), ['_pry']);
  await step(1);
  assert.deepEqual(h.news, [['_pry', h.entrances[1], 0, 1]]);
  h.asked.length = 0;
  for (const pr of [[0, 0, 0], [1, 1, 0], [1, 0, 2], [1, 0], [9, 0, 0], []]) guest.sync.request({ pr });
  await step(1);
  assert.deepEqual(h.news, []);
});

test("a monster's noise says whose it is, so that it stays with it on every headset", async () => {
  const { host, guest, h, g, step } = await twoInTheCabin(), heard = [];
  for (const level of [h, g]) {
    const monster = () => ({ root: new THREE.Group(), state: 'away', _wanted: 'Idle', seq: 0, play() {}, animate() {}, _sounds() {} });
    level.director.creatures = [monster(), monster()];
  }
  g.mirror.creatureBufs = []; // (nothing of them is drawn here)
  g.mirror.update = () => {};
  guest.sync._play = (name, pos, { of, low }) => heard.push([name, of, low]);
  const { creatures } = h.director, at = new THREE.Vector3(1, 1, 1);
  host.ctx.sfx.play('hollow_strike', at, { of: creatures[1] });
  host.ctx.sfx.play('hollow_falls', at, { of: creatures[0], low: true });
  host.ctx.sfx.play('board_hit', at);
  await step(1);
  await new Promise((r) => setTimeout(r, 250));
  const theirs = g.director;
  assert.deepEqual(heard.map(([name]) => name), ['hollow_strike', 'hollow_falls', 'board_hit']);
  assert.deepEqual(heard.map(([, of]) => of), [theirs.creatures[1], theirs.creatures[0], null]);
  assert.deepEqual(heard.map(([,, low]) => low), [false, true, false]);
});

test("what's packed away isn't there on any headset, and turns up where it is when it's taken out", async () => {
  const { h, g, clock, step } = await twoInTheCabin();
  const [mine, theirs] = [h.items[1], g.items[1]];
  mine.object.visible = false;
  mine.object.position.set(30, 0.2, -40);
  clock.t += 1000;
  await step(4);
  assert.equal(theirs.object.visible, false);
  assert.ok(theirs.object.position.length() < 5, "nobody is told where it's hidden");
  mine.object.visible = true;
  await step(8);
  assert.equal(theirs.object.visible, true);
  assert.ok(near(theirs.object.position.x, 30, 0.01) && near(theirs.object.position.z, -40, 0.01), `${theirs.object.position.toArray()}`);
});

test('the crates, the stove, the freezer, the flashlight, who is dead and how the generator is doing: every headset has them as the host does', async () => {
  const { h, g, clock, step } = await twoInTheCabin();
  h.crates.mask = 0b100101;
  h.fish.looks = [-1, 37];
  h.workings[0].open = 1.23;
  h.workings[1].open = 0.4;
  h.pulley.told = [1, 250]; // (a fish on the tray, taken a quarter of a second ago)
  h.spiders.told = [1];
  h.flashlight.slot = { entrance: h.entrances[0] };
  h.flashlight.charge = 0.25;
  h.entrances[1].door.picked = 0.5;
  h.director.out.add('birch');
  Object.assign(h.director.outages, { left: 3, timer: 42.5 }); // (three times more tonight, the next in 42.5 s)
  await step(4);
  assert.equal(g.crates.mask, 0b100101);
  assert.deepEqual(g.fish.looks, [-1, 37]);
  assert.deepEqual(g.workings.map((w) => w.open), [1.23, 0.4]);
  assert.deepEqual([g.pulley.told, g.spiders.told], [[1, 250], [1]]);
  assert.equal(g.flashlight.slot.entrance, g.entrances[0]);
  assert.equal(g.flashlight.charge, 0.25);
  assert.equal(g.entrances[1].door.picked, 0.5);
  assert.deepEqual([...g.director.out], ['birch']);
  assert.deepEqual(g.director.outages.told, [3, 42500]);
  h.flashlight.slot = null;
  h.director.out.clear();
  clock.t += 2000;
  await step(4);
  assert.equal(g.flashlight.slot, null);
  assert.equal(g.director.out.size, 0);
});

test('what a guest puts somewhere between two frames stays there, though the host is a moment behind', async () => {
  const { host, guest, h, g, clock, step } = await twoInTheCabin();
  for (const c of [h, g]) c.items.push(c.flashlight = Object.assign(new FakeItem('flashlight', 4), c.flashlight, { clamps: true }));
  const lamp = guest.player.desktopHeld = g.flashlight;
  lamp.heldBy = 'desktop';
  await step(2);
  assert.equal(h.flashlight.heldBy, 'remote');
  // On a keyboard you let go when the key is pressed, not in the middle of a frame.
  guest.player.desktopHeld = lamp.heldBy = null;
  lamp.slot = { entrance: g.entrances[0] };
  // The first thing to arrive is the host's picture of the moment before, with it still in your hands.
  for (let i = 0; i < 4; i++) { clock.t += 50; host.frame(); await flush(); }
  assert.equal(lamp.slot?.entrance, g.entrances[0]);
  await step(1);
  assert.deepEqual(h.news, [['_clampLamp', h.entrances[0]]]);
});

test('who is told how something is done, the host says; whether they need to be, their own game', async () => {
  const { host, guest, h, g, step } = await twoInTheCabin(), taught = [];
  h.teach = (lesson) => taught.push(['host', lesson]);
  g.teach = (lesson) => taught.push(['guest', lesson]);
  h.update = () => {
    h.update = () => {};
    h.ctx.net.teach(guest.session.id, 'lock');
    h.ctx.net.teach(host.session.id, 'shove');
  };
  await step(2);
  await new Promise((r) => setTimeout(r, 250));
  assert.deepEqual(taught, [['host', 'shove'], ['guest', 'lock']]);
});

test("what's said to one headset alone goes no further, and gets through on a guest's too", async () => {
  const { host, guest, h, g, step } = await twoInTheCabin();
  const said = (game) => game.log.filter((e) => e[0] === 'banner').map((e) => e[1]);
  h.update = () => {
    h.update = () => {};
    h.ctx.net.privately(() => { h.ctx.player.banner('FOR YOU ALONE'); h.ctx.sfx.play('defeat_soft'); });
    h.ctx.player.banner('EVERYONE');
  };
  await step(2);
  await new Promise((r) => setTimeout(r, 250));
  assert.deepEqual(said(host), ['FOR YOU ALONE', 'EVERYONE']);
  assert.deepEqual(said(guest), ['EVERYONE']);
  assert.ok(!guest.log.some((e) => e[1] === 'defeat_soft'));
  // On a guest the level's own messages are kept back (the host sends those), but not the private ones.
  guest.sync.inLevelUpdate = true;
  g.ctx.player.banner('FROM ITS OWN NIGHT');
  g.ctx.net.privately(() => g.ctx.player.banner('FOR YOU ALONE'));
  guest.sync.inLevelUpdate = false;
  assert.deepEqual(said(guest), ['EVERYONE', 'FOR YOU ALONE']);
  assert.deepEqual(said(host), ['FOR YOU ALONE', 'EVERYONE']);
});

test('a monster glides from one place to the next, but is put where a clip that carries it ends', () => {
  const root = new THREE.Group(), cr = { root, state: 'away', _wanted: '', play(name) { this._wanted = name; }, animate() {}, _sounds() {} };
  const level = new FakeCabin([]), clock = { t: 0 }, player = { headPos: new THREE.Vector3() };
  level.director.creatures = [cr];
  const mirror = new CabinMirror(level, { ctx: { player }, now: () => clock.t, renderTime: () => clock.t });
  const buf = mirror.creatureBufs[0], row = (x, yaw, clip, state) => [1, x * 1000, 0, 0, yaw * 1000, ANIMS.indexOf(clip), CREATURE_STATES.indexOf(state), 0];
  const at = (t) => { clock.t = t; mirror.update(0.01); return { x: root.position.x, yaw: root.rotation.y, clip: cr._wanted, state: cr.state }; };
  buf.push(1000, row(4, 0, 'Dazzled', 'dazzled'));
  buf.push(1100, row(4, 0.4, 'Dazzled', 'dazzled'));
  buf.push(1200, row(4.3, 3.5, 'Flee', 'flee'));
  buf.push(1300, row(4.78, 3.5, 'Flee', 'flee'));
  buf.push(1700, row(6.7, 3.5, 'Flee', 'flee')); // (a gap in the line)
  buf.push(1800, row(16, 3.5, 'Flee', 'flee'));
  assert.ok(near(at(1050).yaw, 0.2), 'it turns as it reels');
  assert.deepEqual(at(1140), { x: 4, yaw: 0.4, clip: 'Dazzled', state: 'dazzled' }, 'no turning round on the spot');
  assert.deepEqual(at(1160), { x: 4.3, yaw: 3.5, clip: 'Flee', state: 'flee' }, 'clip and place change together');
  assert.ok(near(at(1250).x, 4.54) && near(at(1500).x, 5.74), 'it runs, and goes on running over a gap');
  assert.equal(at(1740).x, 6.7, 'but that was a jump');
  assert.equal(at(1760).x, 16);
});
