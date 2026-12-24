// What there is to defend yourself with: the big flashlight on its cable, a hammer of your own, and the
// planks in the supply crates out in the woods.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { CollisionWorld } from '../src/collision.js';

// No page here: no textures, and nothing to write notes on.
const pen = new Proxy({}, { get: (own, k) => (k in own ? own[k] : /Gradient/.test(k) ? () => ({ addColorStop() {} }) : k === 'measureText' ? () => ({ width: 9 }) : () => {}) });
globalThis.document = {
  createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }),
  createElement: () => ({ width: 0, height: 0, getContext: () => pen }),
};
const { Hammer } = await import('../src/game/items.js');
const { Flashlight, Cable, RECHARGE } = await import('../src/game/flashlight.js');
const { Player } = await import('../src/player.js');
const { placeCrates, CRATES, PLANKS } = await import('../src/levels/crates.js');
const { layoutForest, walkingRound, distanceToPath } = await import('../src/levels/forest-layout.js');
const { GENERATOR, TRAIL, PLACES } = await import('../src/levels/generator.js');

const V = (x, y, z) => new THREE.Vector3(x, y, z), DT = 1 / 60;
const model = (name) => JSON.parse(fs.readFileSync(new URL(`../assets/props/${name}.json`, import.meta.url), 'utf8'));

// ---------- the big flashlight ----------

/** A room 5.6 by 4.6 m with a window at the back and one on the left, a player in it and the flashlight on the floor. */
function room() {
  const window = (id, n, half) => ({ id, name: id, kind: 'window', center: n.clone().multiplyScalar(half).setY(1.4), normal: n, along: V(-n.z, 0, n.x), bottom: 0.95 });
  const hand = (name) => ({ name, position: V(0, 1, 0), held: null, fixture: null, triggerDown: false });
  const told = [], heard = [], hands = [hand('left'), hand('right')];
  const player = {
    hands, headPos: V(0, 1.5, 0), desktopHeld: null, watching: false, glare: null, buzz() {},
    take(h, it) { h.held = it; it.heldBy = h.name; }, _drop(h) { h.held.heldBy = null; h.held = null; },
  };
  const level = {
    group: new THREE.Group(), power: true, flashes: 0, world: new CollisionWorld(), groundAt: () => 0.05,
    entrances: [window('back', V(0, 0, -1), 2.4), window('left', V(-1, 0, 0), 2.9), { kind: 'door', center: V(0, 1, 2.4), normal: V(0, 0, 1) }],
    isInside: (p, spare = 0) => Math.abs(p.x) < 2.8 + spare && Math.abs(p.z) < 2.3 + spare,
    fireFlash() { this.flashes++; lamp.goOff(); }, tell: (text) => told.push(text),
    ctx: { player, sfx: { play: (n) => heard.push(n) }, renderer: { xr: { isPresenting: true } } },
  };
  const lamp = new Flashlight(level, V(2.4, 1.2, -2.2), { floor: 0.05 });
  lamp.object.position.set(1.5, 0.2, -1.5);
  const frame = (n = 1) => { for (let i = 0; i < n; i++) { lamp.hands(); lamp.updateLoose(DT, level); lamp.fit(); lamp.update(DT, level.power); } };
  return { level, lamp, hands, told, heard, frame, back: level.entrances[0], left: level.entrances[1] };
}

test('the flashlight clamps on to a window sill, looking out through it', () => {
  const { lamp, back, left } = room();
  for (const e of [back, left]) {
    lamp.clampTo(e);
    const p = lamp.object.position, looks = V(0, 0, -1).applyQuaternion(lamp.object.quaternion), out = p.clone().sub(e.center).dot(e.normal);
    assert.ok(looks.dot(e.normal) > 0.97 && looks.y > 0.1, `out and a little up: ${looks.toArray().map((v) => v.toFixed(2))}`);
    assert.ok(out < -0.2 && out > -0.6 && p.y > e.bottom + 0.1 && p.y < e.bottom + 0.4, 'just inside, over the sill');
    const right = V(-e.normal.z, 0, e.normal.x), aside = p.clone().sub(e.center).dot(right);
    assert.ok(aside > 0.2 && aside + 0.104 < 0.45, `to the right of it as you look out, clear of the frame (${aside.toFixed(2)})`);
    assert.ok(lamp.hitbox.enabled && lamp.hitbox.blocksBody);
    lamp.unclamp();
  }
});

test('held up near a sill it finds the right one; let go in the middle of the room, none', () => {
  const { lamp, back, left } = room();
  assert.equal(lamp.sillFor(V(0.2, 1.1, -1.8)), back);
  assert.equal(lamp.sillFor(V(-2.4, 1.2, 0.2)), left);
  assert.equal(lamp.sillFor(V(0, 1.1, 0)), null);
  assert.equal(lamp.sillFor(V(0, 0.2, -1.9)), null, 'not from down on the floor');
  assert.equal(lamp.sillFor(V(1.4, 1.1, -1.8)), null, 'not beside the window');
});

test('the trigger only does something on a sill, with the power on, once it has charged up', () => {
  const { level, lamp, hands, told, heard, frame, back } = room(), h = hands[1];
  h.held = lamp; lamp.heldBy = 'right';
  h.triggerDown = true;
  frame();
  assert.equal(level.flashes, 0);
  assert.match(told.pop(), /window sill/);
  h.held = null;
  lamp.clampTo(back);
  h.position.copy(lamp.object.position);
  frame();
  h.triggerDown = false;
  assert.equal(level.flashes, 1);
  assert.ok(!lamp.ready);
  frame(4);
  assert.equal(lamp.burst, 1, 'as bright as it gets');
  let t = 5 * DT;
  while (!lamp.ready && t < 60) { frame(); t += DT; }
  assert.ok(Math.abs(t - RECHARGE) < 0.1, `ready again after ${t.toFixed(1)} s`);
  assert.ok(lamp.burst < 0.01, 'and long dark by then');
  // No power: not a spark, and it doesn't charge either.
  level.power = false;
  heard.length = 0;
  h.triggerDown = true;
  frame();
  assert.equal(level.flashes, 1);
  assert.match(told.pop(), /generator/);
  assert.deepEqual(heard, ['lamp_dead']);
  lamp.charge = 0.5;
  h.triggerDown = false;
  frame(120);
  assert.equal(lamp.charge, 0.5);
});

test('a flash, then a warm glow that dies away, and the lamp that lent it its light comes back up', () => {
  const { lamp, frame, back } = room(), eye = V(0, 1.4, -1), outside = V(0, 1.4, -9);
  assert.equal(lamp.shine(eye), null, 'on the floor');
  lamp.clampTo(back);
  assert.equal(lamp.shine(eye), null, 'not fired');
  assert.equal(lamp.returned, 1);
  lamp.goOff();
  frame(6);
  assert.deepEqual([lamp.shine(eye).k, lamp.shine(eye).white, lamp.returned], [1, 1, 0]);
  assert.ok(lamp.shine(eye).at.z < back.center.z - 0.2, 'from just outside');
  let was = 1, glowing = 0;
  for (let t = 0.1; t < 5.5; t += DT) {
    frame();
    for (const at of [eye, outside]) {
      const { k, white } = lamp.shine(at) ?? { k: 0, white: 0 };
      assert.ok(k <= was + 1e-9 && was - k < 0.15, `it dies away (${was.toFixed(3)} to ${k.toFixed(3)})`);
      if (at === outside) was = k;
      if (at === eye && k > 0.02 && white < 0.2) glowing += DT;
    }
    if (lamp.shine(eye)) assert.equal(lamp.returned, 0, 'not both at once');
  }
  assert.ok(glowing > 2.8 && glowing < 4, `warm for ${glowing.toFixed(1)} s, for as long as there's a Hollow to be seen reeling and running`);
  assert.equal(lamp.shine(eye), null);
  assert.equal(lamp.returned, 1);
  lamp.goOff();
  lamp.unclamp();
  frame(6);
  assert.equal(lamp.returned, 1, 'taken off its sill it is dark, and lends nothing');
});

test('it takes a real pull to get it off its sill, and only a hand that has hold of it', () => {
  const { lamp, hands, frame, back } = room(), h = hands[0];
  lamp.clampTo(back);
  h.position.copy(lamp.object.position).add(V(0.3, 0.3, 0));
  assert.equal(lamp.takeHold(h), false, 'too far off');
  h.position.copy(lamp.object.position);
  assert.equal(lamp.takeHold(h), true);
  frame(5);
  h.position.z += 0.1;
  frame(5);
  assert.ok(lamp.slot && !h.held, 'a nudge leaves it where it is');
  h.position.z += 0.1;
  frame(1);
  assert.ok(!lamp.slot && h.held === lamp && !h.fixture, 'now it comes away in your hand');
});

test('something coming in over the sill knocks it into the room', () => {
  const { lamp, frame, back } = room();
  lamp.clampTo(back);
  const from = lamp.object.position.clone();
  lamp.knockOff();
  assert.ok(!lamp.slot);
  frame(180);
  const p = lamp.object.position;
  assert.ok(lamp.resting && p.y < 0.2, `on the floor (${p.y.toFixed(2)})`);
  assert.ok(p.z > from.z + 0.3 && p.z < 2, 'inside');
});

test('its cable runs from the breaker box to it, hangs down in between, and comes to rest', () => {
  const socket = V(2.4, 1.2, -2.2), end = V(0.4, 1.1, -1.9), floor = 0.05;
  const cable = new Cable(new THREE.Group(), socket, { floor, walls: [2.7, 2.25], blocks: [] });
  const out = V(0, 0, 1), given = end.clone(), way = out.clone();
  cable.update(DT, given, way);
  given.set(9, 9, 9); way.set(0, 1, 0); // what it was given may be used for something else after
  const check = (what) => {
    assert.ok(cable.at[0].equals(socket), `${what}: plugged in`);
    assert.ok(cable.at.at(-1).distanceTo(end) < 1e-6, `${what}: at the flashlight`);
    const ys = cable.at.map((p) => p.y);
    assert.ok(Math.max(...ys) <= 1.2 + 1e-6, `${what}: never higher than its ends`);
    assert.ok(Math.min(...ys) < 0.9 && Math.min(...ys) >= floor, `${what}: it hangs to ${Math.min(...ys).toFixed(2)} m, and not through the floor`);
    for (const p of cable.at) assert.ok(Math.abs(p.x) <= 2.7 && Math.abs(p.z) <= 2.25, `${what}: inside the walls`);
  };
  check('at once');
  let moved = 0;
  for (let i = 0; i < 180; i++) { const was = cable.at[9].clone(); cable.update(DT, end, out); if (i > 120) moved = Math.max(moved, was.distanceTo(cable.at[9])); }
  check('later');
  assert.ok(moved < 0.001, `still by then (${(moved * 1000).toFixed(2)} mm)`);
  // Carried about, it goes along.
  for (let i = 0; i < 90; i++) { end.x -= 0.02; end.y = 1.3; cable.update(DT, end, out); assert.ok(cable.at.at(-1).distanceTo(end) < 1e-6); }
  for (const p of cable.at) assert.ok(p.toArray().every(Number.isFinite) && p.y >= floor);
});

// ---------- a hammer of your own ----------

test('a hammer you call for hangs in front of you to be taken, and drops if you leave it there', () => {
  const hammer = new Hammer(new THREE.Group()), level = { world: new CollisionWorld(), groundAt: () => 0.05 };
  hammer.object.visible = false;
  hammer.hang(V(0.2, 1.1, -0.5), 0.3);
  assert.ok(hammer.object.visible && !hammer.heldBy, 'it is in nobody\'s hand');
  assert.ok(hammer.distanceTo(V(0.2, 1.1, -0.5)) < 0.03, 'your fingers go round it there');
  const at = hammer.object.position.clone();
  for (let t = 0; t < 19; t += DT) hammer.updateLoose(DT, level);
  assert.ok(hammer.object.position.equals(at), 'it waits');
  for (let t = 0; t < 4; t += DT) hammer.updateLoose(DT, level);
  assert.ok(hammer.resting && hammer.object.position.y < 0.1, 'then it drops to the floor');
});

test("nobody else can take somebody's own hammer", () => {
  const may = (id, belongs) => Player.prototype.mayTake.call({ id }, { belongs });
  assert.equal(may('birch', null), true, 'the old one on the table is anyone\'s');
  assert.equal(may('birch', 'birch'), true);
  assert.equal(may('birch', 'cedar'), false);
  assert.equal(may('cedar', 'me'), true, 'from before there was a room');
});

// ---------- supply crates ----------

const layout = layoutForest({
  radius: 120, seed: 7,
  exclude: (x, z, pad = 0.6) => x > -6 - pad && x < 6 + pad && z > -6 - pad && z < 8 + pad,
  reserve: [[GENERATOR.x, GENERATOR.z, GENERATOR.clearing]],
  paths: [{ points: TRAIL, width: 2.6 }],
});
const { solid, trees } = walkingRound(layout);
const forest = { layout, trees, around: (x, z, r) => solid.filter((s) => Math.hypot(s.x - x, s.z - z) < r + s.r) };

test('the crates stand all round the cabin, in the open, somewhere else each time but the same for everyone', () => {
  const places = new Set();
  for (let seed = 0; seed < 25; seed++) {
    const crates = placeCrates(forest, seed), far = crates.map((c) => Math.hypot(c.x, c.z));
    assert.deepEqual(placeCrates(forest, seed), crates);
    assert.equal(crates.length, CRATES);
    crates.forEach((c, i) => {
      places.add(`${c.x.toFixed(1)},${c.z.toFixed(1)}`);
      assert.ok(far[i] > 18 && far[i] < 65, `${far[i].toFixed(0)} m out`);
      assert.equal(forest.around(c.x, c.z, 1.1).length, 0, 'nothing solid in the way');
      assert.ok(distanceToPath(TRAIL, c.x, c.z) >= 4, 'not on the trail');
      assert.ok(Math.hypot(c.x - GENERATOR.x, c.z - GENERATOR.z) >= 7, 'not at the generator');
      for (const o of crates.slice(i + 1)) assert.ok(Math.hypot(o.x - c.x, o.z - c.z) > 5, 'apart from each other');
      // Its front (-Z, turned by its yaw) looks towards the cabin.
      assert.ok((-Math.sin(c.yaw) * -c.x + -Math.cos(c.yaw) * -c.z) / far[i] > 0.7, 'facing you as you come');
    });
    assert.ok(Math.min(...far) < 34 && Math.max(...far) > 40, 'some near, some a real walk');
  }
  assert.ok(places.size > CRATES * 15, `${places.size} different places`);
});

test('the models have the parts the game looks for', () => {
  const crate = model('supply_crate').nodes.map((n) => n.name), box = model('breaker_box').nodes.map((n) => n.name);
  for (const name of ['Body', 'Lid', ...Array.from({ length: PLANKS }, (_, k) => `Slot${k}`)]) assert.ok(crate.includes(name), `crate: ${name}`);
  for (const name of ['Body', 'Door', 'Pilot', 'NoteSpot', 'LampSocket']) assert.ok(box.includes(name), `breaker box: ${name}`);
  const { nodes } = model('generator'), set = new Map(nodes.map((n) => [n.name, n]));
  for (const name of ['Set', 'Flywheel', 'Fan', 'Rest', 'Needle0', 'Needle1', 'Pilot']) assert.ok(set.has(name), `generator: ${name}`);
  // The level is built round it before it has loaded: what's written down there has to be where it is on the model.
  for (const [name, at] of Object.entries(PLACES)) set.get(name).translation.forEach((v, i) => assert.ok(Math.abs(v - at[i]) < 0.002, `generator: ${name} is at ${set.get(name).translation}`));
  const clips = JSON.parse(fs.readFileSync(new URL('../assets/models/crawler.json', import.meta.url), 'utf8')).animations.map((a) => a.name);
  for (const name of ['Idle', 'Walk', 'Run', 'Stare', 'Strike', 'Flinch', 'RearUp', 'PickLock', 'Rattle', 'EaseDoor', 'Shut', 'BurstIn']) assert.ok(clips.includes(name), `crawler: ${name}`);
});
