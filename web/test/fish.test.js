// The fish out of the lake: the same things on every headset, one of them out of the water at a time.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { FishStock, KINDS, STOCK } from '../src/game/fish.js';
import { CollisionWorld } from '../src/collision.js';

const lake = () => {
  const level = { group: new THREE.Group(), world: new CollisionWorld(), groundAt: () => 0, ctx: { player: { hands: [{ held: null }, { held: null }], desktopHeld: null } } };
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
