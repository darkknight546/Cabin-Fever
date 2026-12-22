// Multiplayer logic, without a browser: message encoding, smoothing, choosing the host, and
// two games kept in step over an in-memory network.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { packPose, unpackPose, cleanRoomCode, randomRoomCode, levelKey, parseLevelKey } from '../src/net/codec.js';
import { ClockSync, SampleBuffer, slerpQ, lerpAngle } from '../src/net/interp.js';
import { NetSession, PROTOCOL } from '../src/net/session.js';
import { LoopbackHub } from '../src/net/transport-loopback.js';
import { GameSync } from '../src/net/sync.js';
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
    voice: 0.42, vr: true,
    held: [{ i: 3, a: 1, pos: { x: 0, y: 0.05, z: -0.1 }, quat: { x: 0, y: 0, z: 0, w: 1 } }],
    doors: ['front-door'],
  };
  const out = unpackPose(JSON.parse(JSON.stringify(packPose(pose))));
  assert.equal(out.lv, 'cabin:7');
  assert.ok(near(out.head.pos.x, 1.2345, 1e-3));
  assert.ok(near(out.head.quat.y, q.y, 2e-4));
  assert.equal(out.left.grip, 1);
  assert.equal(out.left.trigger, 0.5);
  assert.equal(out.voice, 0.42);
  assert.equal(out.vr, true);
  assert.deepEqual(out.doors, ['front-door']);
  assert.equal(out.held.length, 1);
  assert.equal(out.held[0].i, 3);
  assert.equal(out.held[0].a, 1);
  assert.ok(near(out.held[0].pos.y, 0.05));
});

test('a broken pose is rejected', () => {
  assert.equal(unpackPose(null), null);
  assert.equal(unpackPose({ h: [1, 2] }), null);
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
  assert.deepEqual(b.bracket(50), { a: 'a', b: 'a', k: 0 });
  const mid = b.bracket(250);
  assert.equal(mid.a, 'b'); assert.equal(mid.b, 'c'); assert.ok(near(mid.k, 0.5));
  assert.deepEqual(b.bracket(999), { a: 'c', b: 'c', k: 0 });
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
}

/** Nothing is drawn here, so the other players' figures do nothing. */
class NoFigure {
  setPose() {}
  setVoiceLevel() {}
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
  return { host, guest, clock, step };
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
  assert.deepEqual(guest.loads, [['cabin', { ls: 1, n: 1 }]]);
});

test('asking to start a night goes through the host', async () => {
  const { host, guest, step } = await twoGames();
  guest.sync.requestLevel('cabin', { ls: 0.5 });
  await step(1);
  assert.deepEqual(host.loads, [['cabin', { ls: 0.5, n: 1 }]]);
  assert.equal(guest.loads.length, 0);
});

test('starting from a later night: the night goes through the host too, cleaned', async () => {
  const { host, guest, clock, step } = await twoGames();
  guest.sync.requestLevel('cabin', { ls: 1, n: 3 });
  await step(1);
  assert.deepEqual(host.loads, [['cabin', { ls: 1, n: 3 }]]);
  clock.t += 2000; // past the host's guard against double starts
  guest.sync.requestLevel('cabin', { ls: 1, n: 77 });
  await step(1);
  assert.deepEqual(host.loads[1], ['cabin', { ls: 1, n: 1 }]);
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
