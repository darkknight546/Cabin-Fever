// The fish out of the lake: the same things on every headset, one of them out of the water at a time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { FishStock, KINDS, LOOKS, STOCK } from '../src/game/fish.js';
import { FishBody, MODELS } from '../src/game/fish-models.js';
import { CollisionWorld } from '../src/collision.js';

const heard = [];
const lake = () => {
  heard.length = 0;
  const level = { group: new THREE.Group(), world: new CollisionWorld(), groundAt: () => 0, ctx: { player: { hands: [{ held: null }, { held: null }], desktopHeld: null, headPos: new THREE.Vector3(0, 1.7, 0), headDir: new THREE.Vector3(0, 0, -1) }, sfx: { play(name) { heard.push(name); } } } };
  return { level, stock: new FishStock(level) };
};

test('fish are in the lake until somebody catches one, and there are only so many', () => {
  const { stock } = lake();
  assert.equal(stock.all.length, STOCK);
  assert.ok(stock.all.every((f) => !f.object.visible && f.kind === 'fish' && f.species === -1));
  const one = stock.land(2, 5);
  assert.equal(one, stock.all[0]);
  assert.ok(one.object.visible && one.caught && one.species === 2);
  assert.ok(one.distanceTo(new THREE.Vector3()) === 0, 'and can be taken hold of');
  for (let i = 1; i < STOCK; i++) { assert.ok(stock.land(i % KINDS.length)); if (i !== 5) stock.all[i].heldBy = 'remote'; }
  one.place = { keeps: true };
  assert.equal(stock.land(3, 2), stock.all[5], 'no more than that: of those just lying about, the oldest is gone');
  assert.equal(stock.all[5].species, 3);
  stock.all[5].heldBy = 'remote';
  assert.equal(stock.land(0), null, 'and if somebody has a use for every one of them, there is no other');
  stock.eat(one);
  assert.ok(!one.object.visible && !one.caught);
  assert.equal(stock.land(1), one, 'that one can be caught again');
});

test('every kind fits where fish are kept', () => {
  for (const { size: [w, h, l], id } of KINDS) assert.ok(l <= 0.8 && Math.min(w, h) <= 0.25 && Math.max(w, h) <= 0.45, id);
});

test('let go of by a place, that takes it: there it stays, and in the morning only what is in a place that keeps it', () => {
  const { level, stock } = lake();
  const spot = new THREE.Vector3(1, 0.5, 0), place = (keeps) => ({
    keeps, take(fish) { if (fish.object.position.distanceTo(spot) > 0.3) return false; fish.layAt(spot, 1); return true; },
  });
  const freezer = place(true), tray = place(false);
  const a = stock.land(0), b = stock.land(1), c = stock.land(3);
  stock.places.push(freezer);
  a.object.position.set(1.1, 0.6, 0);
  a.resting = false;
  assert.ok(stock.putDown(a));
  assert.equal(a.place, freezer);
  assert.ok(a.resting && Math.abs(a.object.position.y - 0.5 - a.restHeight) < 1e-6, 'on its side, on top of it');
  b.object.position.set(3, 0.6, 0);
  assert.ok(!stock.putDown(b), 'too far off');
  assert.equal(b.place, null);
  stock.places[0] = tray;
  c.object.position.copy(spot);
  stock.putDown(c);
  // Somebody has one in their hand.
  const held = stock.land(4);
  held.heldBy = 'left';
  stock.morning();
  assert.deepEqual([a, b, c, held].map((f) => f.caught), [true, false, false, true]);
  // Picked up out of its place, it isn't there any more.
  a.heldBy = 'right';
  stock.update(0.01);
  assert.equal(a.place, null);
  assert.ok(level);
});

test('eaten out of somebody\'s hand, the hand is empty', () => {
  const { level, stock } = lake(), fish = stock.land(5), [hand] = level.ctx.player.hands;
  hand.held = fish;
  fish.heldBy = 'left';
  stock.eat(fish);
  assert.equal(hand.held, null);
  assert.equal(fish.heldBy, null);
});

test('the others are told which kinds are out, and nothing else is believed', () => {
  const host = lake().stock, guest = lake().stock;
  assert.deepEqual(host.looks, []);
  host.land(2, 7); host.land(5, 1); host.eat(host.all[0]);
  assert.deepEqual(host.looks, [-1, 81]);
  guest.looks = host.looks;
  assert.deepEqual(guest.all.slice(0, 3).map((f) => f.species), [-1, 5, -1]);
  guest.looks = ['x', 9999, 2.5, null];
  assert.ok(guest.all.every((f) => !f.caught));
});

test('the models are what the code says they are', () => {
  const file = (path) => new URL(`../assets/${path}`, import.meta.url);
  for (const { id, size, flat } of KINDS) {
    const m = MODELS[id], gltf = JSON.parse(readFileSync(file(`props/fish_${id}.json`))), { attributes, indices } = gltf.meshes[0].primitives[0], at = gltf.accessors[attributes.POSITION];
    assert.ok(existsSync(file(`props/fish_${id}.glb`)), id);
    assert.ok(attributes.COLOR_0 !== undefined && gltf.accessors[attributes._BEND].count === at.count);
    assert.ok(gltf.accessors[indices].count / 3 < 1650, 'few enough triangles');
    size.forEach((l, i) => assert.ok(Math.abs(at.max[i] - at.min[i] - l) < 0.045, `${id}: ${at.max[i] - at.min[i]} for ${l}`));
    for (const p of [m.mouth, m.hinge || [0, 0, 0]]) p.forEach((x, i) => assert.ok(x > at.min[i] && x < at.max[i], id));
    m.body[0].forEach((x, i) => assert.ok(x - m.body[1][i] > at.min[i] - 0.006 && x + m.body[1][i] < at.max[i] + 0.006, `${id}: its middle is part of it`));
    assert.equal(!!m.up?.[1], !!flat);
    // Its eyes are where their little discs are.
    const view = (a) => { const v = gltf.bufferViews[gltf.accessors[a].bufferView], b = Buffer.from(gltf.buffers[0].uri.split(',')[1], 'base64'); return b.subarray(v.byteOffset, v.byteOffset + v.byteLength); };
    const bend = view(attributes._BEND), pos = view(attributes.POSITION), seen = [0, 0, 0, 0];
    for (let i = 0; i < at.count; i++) {
      const mark = bend[i * 4 + 3] / 255;
      if (mark < 0.6) continue;
      const k = Math.round((1 - mark) * 10), [e] = m.eyes[k];
      seen[k]++;
      assert.ok(Math.hypot(...e.map((x, j) => x - pos.readFloatLE(i * 12 + j * 4))) < 0.022, `${id}: eye ${k}`);
    }
    assert.deepEqual(seen.map((n) => n > 0), [0, 1, 2, 3].map((k) => k < m.eyes.length), id);
    const png = readFileSync(file(`textures/lake/fish/${id[0].toUpperCase()}${id.slice(1)}.png`));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], m.picture);
  }
});

test('out of the water it gasps and thrashes, less and less, but its eyes stay on you', () => {
  const { level, stock } = lake(), { player } = level.ctx, fish = stock.land(0, 15), { body } = fish;
  fish.object.position.set(0, 0.07, -1.5);
  const run = (seconds, each) => { for (let i = 0; i < seconds * 60; i++) { stock.update(1 / 60); each?.(); } };
  const thrash = (seconds) => { let far = 0, n = heard.length; run(seconds, () => { far += Math.abs(body.u.uMove.value.z); }); return [far / seconds, heard.slice(n).filter((x) => x === 'fish_flop').length / seconds]; };
  const [fresh, slaps] = thrash(12);
  assert.ok(slaps > 0.3, `you hear it slap about: ${slaps}`);
  run(200);
  const [spent, few] = thrash(12);
  assert.ok(spent < fresh / 2 && few < slaps / 2, `${spent} of ${fresh}, ${few} of ${slaps}`);
  assert.ok(fish.life > 0.03, 'but never quite');
  // Its nose is towards -Z, and you're on this side of it and then on that.
  const look = (x, y) => { player.headPos.set(x, y, -3.5); let sum = 0, up = 0; run(3); run(4, () => { sum += body.gaze[0].x + body.gaze[1].x; up += body.gaze[0].y + body.gaze[1].y; }); return [sum / 480, up / 480]; };
  const [left] = look(-2, 0.4), [right] = look(2, 0.4), [, high] = look(0, 2.5), [, low] = look(0, 0.05);
  assert.ok(left > right + 0.4, `its eyes go with you: ${left} ${right}`);
  assert.ok(high > low + 0.2, `and up and down: ${high} ${low}`);
  assert.ok(heard.includes('fish_soul'), 'and there is somebody in there');
  // Up at your ear it whispers.
  fish.heldBy = 'remote';
  player.headPos.copy(fish.object.position).x += 0.3;
  heard.length = 0;
  run(40);
  assert.ok(heard.includes('lake_whisper') && heard.includes('fish_wet') && !heard.includes('fish_flop'));
});

test('a face is never put down on its face, and one on a hook hangs by its mouth and looks at you', () => {
  const { level, stock } = lake(), on = new THREE.Vector3(1, 0.5, 2), v = new THREE.Vector3();
  KINDS.forEach(({ id }, kind) => {
    const fish = stock.land(kind, 7), m = MODELS[id];
    fish.layAt(on, 0.8);
    if (m.up) assert.ok(v.set(...m.up).applyQuaternion(fish.object.quaternion).y > 0.999, id);
    assert.ok(Math.abs(v.set(0, 0, -1).applyQuaternion(fish.object.quaternion).y) < 1e-6 && Math.abs(v.x + Math.sin(0.8)) < 1e-6, 'its nose the way it was told');
    const hook = new THREE.Vector3(-3, 1.4, 1), line = new THREE.Vector3(0.05, 1, 0).normalize();
    level.ctx.player.headPos.set(-3, 1.7, 3);
    fish.heldBy = 'line';
    for (let i = 0; i < 240; i++) { fish.update(1 / 60); fish.hang(hook, line, 0, 1 / 60); if (i === 200) fish.flop(1); assert.ok(fish.object.position.distanceTo(hook) < 0.5); }
    assert.ok(fish.object.localToWorld(fish.body.mouthAt(v)).distanceTo(hook) < 0.02, `${id}: ${v.distanceTo(hook)}`);
    // What there is to see of it is on your side: its face, its belly or its flank.
    const way = v.set(...(m.up || (id === 'choir' ? [-1, 0, 0] : [0, 0, -1]))).applyQuaternion(fish.object.quaternion);
    assert.ok(way.z > 0.55, `${id} ${way.toArray()}`);
    stock.eat(fish);
  });
});

test('each look of a kind is one of its own size', () => {
  const { stock } = lake(), sizes = new Set();
  for (let look = 0; look < LOOKS; look++) { const f = stock.land(1, look); sizes.add(f.scale); assert.ok(f.scale > 0.85 && f.scale <= 1); stock.eat(f); }
  assert.equal(sizes.size, LOOKS);
  const b = new FishBody('wick', 1, 0.5);
  b.dispose();
  assert.ok(b.gone);
});
