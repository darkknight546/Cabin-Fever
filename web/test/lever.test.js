// The lever on the generator: it takes a hand, and a pull all the way down.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CollisionWorld, BoxCollider, PostCollider } from '../src/collision.js';
import { ArmLocomotion, defaultSettings } from '../src/locomotion.js';

const pen = new Proxy({}, { get: (own, k) => (k in own ? own[k] : /Gradient/.test(k) ? () => ({ addColorStop() {} }) : k === 'measureText' ? () => ({ width: 9 }) : () => {}) });
globalThis.document = {
  createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }),
  createElement: () => ({ width: 0, height: 0, getContext: () => pen }),
};
const { Lever, SWING } = await import('../src/levels/lever.js');

const V = (x, y, z) => new THREE.Vector3(x, y, z), DT = 1 / 72;

/** The lever at the right height, turned some way round, somebody sitting in front of it, and a power cut. */
function outThere({ guest = false, yaw = -0.24 } = {}) {
  const world = new CollisionWorld(), heard = [], buzzes = [];
  world.add(new BoxCollider(V(0, -0.5, 0), V(50, 0.5, 50)));
  const node = new THREE.Group(), pivot = V(3, 0.8, -7), out = V(Math.sin(yaw), 0, Math.cos(yaw)), along = V(Math.cos(yaw), 0, -Math.sin(yaw));
  node.rotation.order = 'YXZ';
  node.position.copy(pivot);
  node.rotation.y = yaw;
  const loco = new ArmLocomotion(world, defaultSettings(), V(0, 0, 0).copy(pivot).addScaledVector(out, 0.6).setY(0));
  const hand = (l) => ({ position: V(0, 0, 0), shown: V(0, 0, 0), quat: new THREE.Quaternion(), loco: l, fixture: null });
  const player = { hands: [hand(loco.left), hand(loco.right)], headPos: loco.head, watching: false, buzz: (h, k, ms) => buzzes.push([h, k, ms]) };
  const all = {
    on: true, started: 0, heard, buzzes, player, pivot, out, along, loco, others: 0,
    level: {
      ctx: { player, sfx: { play: (n) => heard.push(n) }, renderer: { xr: { isPresenting: true } } }, group: new THREE.Group(),
      solidPost(a, b, ra, rb, o) { const c = world.add(new PostCollider(V(...a), V(...b), ra, rb, o.owner)); return c; },
      director: { restorePower() { all.started++; if (!guest) all.on = true; } },
      releaseFixture(h) { h.fixture?.lever?.letGo(h); h.fixture = null; },
    },
  };
  const lever = all.lever = new Lever(all.level, node);
  // Where your controllers are in the room you play in. They go evenly to these spots in the world, as things stand when they set off.
  const at = [V(0, 0, 0), V(0, 0, 0)];
  const home = (i) => loco.head.clone().addScaledVector(along, i ? 0.25 : -0.25).add(V(0, 0.1, 0)).addScaledVector(out, -0.1).sub(loco.root);
  all.move = (seconds, to = [null, null], each = () => {}) => {
    const from = at.map((p) => p.clone()), n = Math.max(1, Math.round(seconds / DT)), goal = to.map((p, k) => p?.clone().sub(loco.root) ?? from[k]);
    for (let i = 1; i <= n; i++) {
      at.forEach((p, k) => p.lerpVectors(from[k], goal[k], i / n));
      loco.step(DT, V(0, 1.6, 0), ...at);
      player.hands.forEach((h, k) => { if (h.loco.isTouching) h.position.copy(h.loco.position); else h.position.copy(at[k]).add(loco.root); h.shown.copy(h.position); });
      for (const h of player.hands) if (h.fixture?.lever) lever.showHand(h);
      lever.update(DT, all.on, all.others);
      each(i * DT);
    }
  };
  loco.root.y = -1;
  for (let i = 0; i < 100; i++) loco.step(DT, V(0, 1.6, 0), V(-0.25, 1.7, 0), V(0.25, 1.7, 0));
  at.forEach((p, i) => p.copy(home(i)));
  all.move(0.5);
  assert.equal(lever.low, 1, 'it is down while the generator runs');
  all.on = false;
  all.move(0.5);
  return all;
}
const right = (all) => all.player.hands[1];
/** Put your right hand to the bar and squeeze. */
function hold(all) {
  all.move(0.3, [null, all.lever.grip.clone()]);
  assert.ok(all.lever.take(right(all)), 'you have hold of it');
}

test('when the generator breaks down the lever jumps up, and it is within reach', () => {
  const all = outThere(), { lever, pivot, loco, heard } = all;
  assert.equal(lever.low, 0);
  assert.ok(heard.includes('lever_back'), 'you hear it');
  const up = lever.grip.clone();
  assert.ok(up.y > pivot.y + 0.15, 'the bar is up');
  assert.ok(up.y - loco.head.y < 0.45 && loco.head.y < 0.65, `${(up.y - loco.head.y).toFixed(2)} m above your eyes`);
  assert.ok(lever.drop > 0.38, `and has ${lever.drop.toFixed(2)} m to come down`);
});

test('touching it, or squeezing it, does nothing: it has to come all the way down with your hand', () => {
  const all = outThere(), { lever } = all;
  hold(all);
  all.move(1);
  assert.ok(lever.low < 0.05 && !all.started, 'you have hold of it, and that is all');
  const from = lever.grip.clone();
  let last = 0, off = 0;
  all.move(0.7, [null, from.clone().add(V(0, -0.36, 0))], () => {
    assert.ok(lever.low >= last - 1e-9, 'it follows your hand down');
    last = lever.low;
    off = Math.max(off, right(all).shown.distanceTo(lever.grip));
  });
  assert.ok(lever.low > 0.8 && !all.started, `${lever.low.toFixed(2)} of the way is not enough`);
  assert.ok(off < 0.06, `your hand is drawn on the bar (${off.toFixed(3)} m off)`);
  all.move(0.2, [null, from.clone().add(V(0, -lever.drop, 0))]);
  assert.equal(all.started, 1, 'at the bottom it catches');
  assert.ok(all.buzzes.some(([h, k]) => h === right(all) && k === 1), 'and you feel it');
  assert.ok(all.buzzes.length > 8, 'as you did all the way down');
  assert.ok(all.heard.includes('lever_strain'));
  all.level.releaseFixture(right(all));
  all.move(1, [null, from]);
  assert.equal(lever.low, 1, 'there it stays');
  assert.equal(all.started, 1);
  assert.ok(!lever.take(right(all)), 'and there is nothing more to pull');
});

test('let go too early and it springs back up', () => {
  const all = outThere(), { lever } = all;
  hold(all);
  all.move(0.4, [null, lever.grip.clone().add(V(0, -0.25, 0))]);
  const low = lever.low;
  assert.ok(low > 0.5 && low < 0.75, low);
  all.level.releaseFixture(right(all));
  all.heard.length = 0;
  all.move(0.4);
  assert.equal(lever.low, 0);
  assert.deepEqual(all.heard, ['lever_back']);
  assert.equal(all.started, 0);
});

test('a hard yank does it; pulling your hand away sideways only loses it', () => {
  const quick = outThere();
  hold(quick);
  quick.move(0.15, [null, quick.lever.grip.clone().add(V(0, -0.55, 0))]);
  quick.move(0.3);
  assert.equal(quick.started, 1);
  const aside = outThere();
  hold(aside);
  aside.move(0.3, [null, aside.lever.grip.clone().addScaledVector(aside.along, 0.6)]);
  assert.equal(right(aside).fixture, null);
  aside.move(0.3, [null, right(aside).position.clone().add(V(0, -0.5, 0))]);
  assert.ok(aside.lever.low === 0 && !aside.started);
});

test('it will come for either hand, or both', () => {
  const all = outThere(), { lever, player, along } = all;
  all.move(0.3, [lever.grip.clone().addScaledVector(along, -0.04), lever.grip.clone().addScaledVector(along, 0.04)]);
  assert.ok(lever.take(player.hands[0]) && lever.take(player.hands[1]));
  all.level.releaseFixture(player.hands[1]); // one lets go
  const down = V(0, -lever.drop - 0.02, 0);
  all.move(0.6, [player.hands[0].position.clone().add(down), null]);
  assert.equal(all.started, 1);
});

test('leaning on it with the flat of your hand works as well, but it does not budge from below or from in front', () => {
  const all = outThere(), { lever } = all;
  all.move(0.3, [null, lever.grip.clone().add(V(0, 0.15, 0))]);
  all.move(0.1, [null, lever.grip.clone().add(V(0, 0.03, 0))]);
  assert.ok(!all.started, 'laying your hand on it is not enough');
  const was = all.loco.head.y;
  let rose = 0;
  all.move(0.8, [null, lever.grip.clone().add(V(0, -lever.drop - 0.05, 0))], () => { if (!all.started) rose = Math.max(rose, all.loco.head.y - was); });
  assert.equal(all.started, 1);
  assert.ok(rose < 0.06, `it goes down instead of you going up (${rose.toFixed(2)} m)`);
  for (const [name, from, to] of [['below', V(0, -0.2, 0), V(0, 0.15, 0)], ['in front', all.out.clone().multiplyScalar(0.25), all.out.clone().multiplyScalar(-0.1)]]) {
    const other = outThere(), up = other.lever.grip.clone();
    other.move(0.4, [null, up.clone().add(from).addScaledVector(other.out, 0.1)]);
    other.move(0.1, [null, up.clone().add(from)]);
    other.move(0.4, [null, up.clone().add(to)]);
    assert.ok(other.lever.low < 0.05 && !other.started, `${name}: ${other.lever.low.toFixed(2)}`);
  }
});

test('in somebody else\'s game it waits for the power to come on, and springs back if it never does', () => {
  const all = outThere({ guest: true }), { lever } = all;
  hold(all);
  all.move(0.6, [null, lever.grip.clone().add(V(0, -lever.drop - 0.03, 0))]);
  assert.equal(all.started, 1);
  all.level.releaseFixture(right(all));
  all.move(1);
  assert.equal(lever.low, 1);
  assert.equal(all.started, 1, 'it asks once');
  all.move(2);
  assert.equal(lever.low, 0);
  // The others see it going down, and it starts nothing on their headsets.
  const seen = outThere();
  seen.others = 0.6;
  seen.move(0.6);
  assert.ok(Math.abs(seen.lever.low - 0.6) < 0.01 && seen.lever.mine === 0 && !seen.started);
  seen.others = 1;
  seen.move(0.6);
  assert.ok(seen.lever.low > 0.99 && !seen.started);
  seen.others = 0;
  seen.move(0.6);
  assert.equal(seen.lever.low, 0);
});

test('on a keyboard you have to stay beside it while it comes down', () => {
  const all = outThere(), { lever, player } = all;
  all.level.ctx.renderer.xr.isPresenting = false;
  assert.ok(!lever.pull(V(0, 0.95, 0)), 'not from over there');
  assert.ok(lever.pull(player.headPos));
  all.move(0.4);
  assert.ok(lever.low > 0.3 && lever.low < 0.6 && lever.mine > 0 && !all.started);
  const was = player.headPos.clone();
  player.headPos = V(0, 0.95, 0); // off you go
  all.move(0.6);
  assert.ok(lever.low === 0 && !all.started);
  player.headPos = was;
  assert.ok(lever.pull(player.headPos));
  all.move(1);
  assert.equal(all.started, 1);
});

test('the dead can look on, but not lean on it', () => {
  const all = outThere(), { lever, player } = all;
  player.watching = true;
  all.move(0.3, [null, lever.grip.clone().add(V(0, 0.12, 0))]);
  all.move(0.8, [null, lever.grip.clone().add(V(0, -lever.drop, 0))]);
  assert.ok(lever.low === 0 && !all.started);
  assert.ok(SWING > 0.5);
});
