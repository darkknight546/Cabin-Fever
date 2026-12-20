// Same behaviours as the Unity tests, against the box collision world.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ArmLocomotion, defaultSettings } from '../src/locomotion.js';
import { CollisionWorld, BoxCollider } from '../src/collision.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const DT = 1 / 72;
const HEAD = V(0, 1.6, 0);
const UP = V(0, 2.0, 0.2);
const REST = 0.7;
const L = (y, z) => V(-0.3, y, z);
const R = (y, z) => V(0.3, y, z);
const near = (a, e, tol = 0.01) => assert.ok(Math.abs(a - e) <= tol, `${a} not within ${tol} of ${e}`);

function floorWorld() {
  const w = new CollisionWorld();
  w.add(new BoxCollider(V(0, -0.5, 0), V(50, 0.5, 50)));
  return w;
}
function standing(world = floorWorld()) {
  const loco = new ArmLocomotion(world, defaultSettings(), V(0, 0.5, 0));
  for (let i = 0; i < 200; i++) loco.step(DT, HEAD, L(REST, 0.3), R(REST, 0.3));
  assert.ok(loco.left.isTouching && loco.right.isTouching, 'should be standing on both hands');
  return loco;
}

test('falls under gravity with nothing to touch', () => {
  const loco = new ArmLocomotion(new CollisionWorld(), defaultSettings(), V(0, 10, 0));
  for (let i = 0; i < 72; i++) loco.step(DT, HEAD, UP, UP);
  assert.ok(loco.root.y < 6 && loco.root.y > 4.5);
});

test('landing on your head does not fall through the floor', () => {
  const loco = new ArmLocomotion(floorWorld(), defaultSettings(), V(0, 3, 0));
  const up = V(0, 2.1, 0);
  for (let i = 0; i < 300; i++) loco.step(DT, HEAD, up, up);
  near(loco.head.y, 0.15, 0.03);
});

test('hands catch the floor and hold you up', () => {
  const loco = standing();
  near(loco.root.y, 0.05 - REST, 0.015);
});

test('pushing down raises the body', () => {
  const loco = standing();
  const before = loco.root.y;
  for (let i = 1; i <= 60; i++) { const y = REST - 0.3 * i / 60; loco.step(DT, HEAD, L(y, 0.3), R(y, 0.3)); }
  near(loco.root.y, before + 0.3);
  assert.ok(loco.isGripping);
});

test('dragging hands back moves you forward', () => {
  const loco = standing();
  const z0 = loco.root.z;
  for (let i = 1; i <= 30; i++) { const z = 0.3 - 0.5 * i / 30; loco.step(DT, HEAD, L(REST - 0.01, z), R(REST - 0.01, z)); }
  near(loco.root.z, z0 + 0.5);
});

test('lifting hands lets go', () => {
  const loco = standing();
  loco.step(DT, HEAD, L(REST + 0.1, 0.3), R(REST + 0.1, 0.3));
  assert.ok(!loco.isGripping);
});

test('a fast push then release launches you up and you land again', () => {
  const loco = standing();
  const ground = loco.root.y;
  for (let i = 1; i <= 7; i++) { const y = REST - 0.4 * i / 7; loco.step(DT, HEAD, L(y, 0.3), R(y, 0.3)); }
  loco.step(DT, HEAD, UP, UP);
  assert.ok(loco.velocity.y > 3, `launch ${loco.velocity.y}`);
  let peak = loco.root.y;
  for (let i = 0; i < 300; i++) { loco.step(DT, HEAD, UP, UP); peak = Math.max(peak, loco.root.y); }
  assert.ok(peak > ground + 0.8);
  assert.ok(loco.head.y < 0.25);
});

test('walking your real head into a wall is blocked', () => {
  const w = new CollisionWorld();
  w.add(new BoxCollider(V(0, 1.5, 1.5), V(5, 2, 0.5))); // face at z = 1
  const s = defaultSettings(); s.gravity.set(0, 0, 0);
  const loco = new ArmLocomotion(w, s, V(0, 0, 0));
  for (let i = 0; i <= 100; i++) loco.step(DT, V(0, 1.6, 2 * i / 100), UP, UP);
  assert.ok(loco.head.z <= 1 - 0.15 + 0.01, `head at ${loco.head.z}`);
});

test('you can hang on a wall with one hand, and know what you are holding', () => {
  const w = new CollisionWorld();
  const wall = w.add(new BoxCollider(V(0, 5, 1.1), V(5, 6, 0.5), null, 'wall')); // face at z = 0.6
  const loco = new ArmLocomotion(w, defaultSettings(), V(0, 5, 0));
  loco.step(DT, HEAD, V(-0.3, 1.6, 0.3), UP);
  const reach = V(-0.3, 1.6, 0.7);
  for (let i = 0; i < 144; i++) loco.step(DT, HEAD, reach, UP);
  assert.ok(loco.left.isTouching);
  assert.equal(loco.left.collider, wall);
  const y = loco.root.y;
  for (let i = 0; i < 72; i++) loco.step(DT, HEAD, reach, UP);
  near(loco.root.y, y, 0.001);
  // Disabling what you hold (a board breaking) drops you.
  wall.enabled = false;
  for (let i = 0; i < 10; i++) loco.step(DT, HEAD, reach, UP);
  assert.ok(!loco.left.isTouching);
});

test('a rotated box still blocks hands', () => {
  const w = new CollisionWorld();
  const q = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI / 4);
  w.add(new BoxCollider(V(0, 1, 2), V(1, 1, 0.1), q));
  const hit = w.sphereCast(V(0, 1, 0), 0.05, V(0, 0, 1), 5, true);
  assert.ok(hit);
  near(hit.distance, 2 - 0.15 * Math.SQRT2, 0.01);
});

test('a quick touch while flying keeps most of your speed', () => {
  const s = defaultSettings(); s.gravity.set(0, 0, 0);
  const loco = new ArmLocomotion(floorWorld(), s, V(0, -0.9, 0)); // head at 0.7, hands just above the floor
  const air = (y) => [L(y, 0.2), R(y, 0.2)];
  loco.step(DT, HEAD, ...air(1.0));
  loco.velocity.set(0, 0, 5);
  for (let i = 0; i < 20; i++) loco.step(DT, HEAD, ...air(1.0));
  near(loco.velocity.z, 5, 0.001);
  // Brush the floor for two frames, then lift off again.
  for (let i = 0; i < 2; i++) loco.step(DT, HEAD, ...air(0.88));
  assert.ok(loco.isGripping, 'the hands should have touched the floor');
  loco.step(DT, HEAD, ...air(1.0));
  assert.ok(!loco.isGripping);
  assert.ok(loco.velocity.z > 3, `kept ${loco.velocity.z.toFixed(2)} m/s of 5`);
});

test('launches are capped', () => {
  const loco = standing();
  for (let i = 1; i <= 4; i++) { const y = REST - 1.2 * i / 4; loco.step(DT, HEAD, L(y, 0.3), R(y, 0.3)); }
  loco.step(DT, HEAD, UP, UP);
  assert.ok(loco.velocity.length() <= defaultSettings().maxJumpSpeed + 1e-6);
  assert.ok(loco.velocity.y > 6, `launch ${loco.velocity.y}`);
});
