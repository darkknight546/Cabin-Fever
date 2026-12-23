// Same behaviours as the Unity tests, against the box collision world.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ArmLocomotion, defaultSettings } from '../src/locomotion.js';
import { CollisionWorld, BoxCollider, PostCollider } from '../src/collision.js';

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

test('with no hands down you land on the bottom of your torso, your eyes a body length up', () => {
  const loco = new ArmLocomotion(floorWorld(), defaultSettings(), V(0, 3, 0));
  const up = V(0, 2.1, 0);
  for (let i = 0; i < 300; i++) loco.step(DT, HEAD, up, up);
  near(loco.head.y, defaultSettings().bodyLength, 0.02);
  assert.ok(loco.grounded, 'lying on the ground');
});

test('crouching for real lowers your eyes no further than your torso allows', () => {
  const loco = new ArmLocomotion(floorWorld(), defaultSettings(), V(0, 0, 0));
  const up = V(0, 2.1, 0);
  for (let i = 0; i < 200; i++) loco.step(DT, HEAD, up, up);
  for (let i = 1; i <= 72; i++) { loco.step(DT, V(0, 1.6 - 0.7 * i / 72, 0), up, up); assert.ok(loco.head.y > 0.58, `eyes at ${loco.head.y}`); }
});

test('from lying on the ground, a quick push with both arms still throws you well up', () => {
  const loco = new ArmLocomotion(floorWorld(), defaultSettings(), V(0, 0, 0));
  for (let i = 0; i < 200; i++) loco.step(DT, HEAD, UP, UP);
  near(loco.head.y, 0.605, 0.01);
  // Both hands from chest height down to arms' length (0.8 m below the eyes) in a fifth of a second.
  for (let i = 1; i <= 14; i++) { const y = 1.35 - 0.55 * i / 14; loco.step(DT, HEAD, L(y, 0.25), R(y, 0.25)); }
  let peak = 0;
  for (let i = 0; i < 200; i++) { loco.step(DT, HEAD, UP, UP); peak = Math.max(peak, loco.head.y); }
  assert.ok(peak > 1.2, `up to ${peak.toFixed(2)} m`);
  near(loco.head.y, 0.605, 0.02);
});

test('your body has no gaps: a rail at any height stops it, and a low log has to be hopped over', () => {
  for (let y = 0.08; y < 0.75; y += 0.07) {
    const w = floorWorld();
    w.add(new BoxCollider(V(0, y, 1), V(5, 0.02, 0.02))); // a thin rail across the way
    const loco = new ArmLocomotion(w, defaultSettings(), V(0, 0, 0));
    for (let i = 0; i < 100; i++) loco.step(DT, HEAD, UP, UP);
    for (let i = 0; i < 40; i++) { loco.velocity.z = 2; loco.step(DT, HEAD, UP, UP); }
    if (y > 0.1) assert.ok(loco.head.z < 0.95, `the rail at ${y.toFixed(2)} m stopped it (${loco.head.z.toFixed(2)})`);
  }
  const w = floorWorld();
  w.add(new BoxCollider(V(0, 0.25, 1.4), V(5, 0.25, 0.25))); // half a metre high
  const loco = new ArmLocomotion(w, defaultSettings(), V(0, 0, 0));
  for (let i = 0; i < 100; i++) loco.step(DT, HEAD, UP, UP);
  loco.velocity.set(0, 4.4, 2.6);
  for (let i = 0; i < 200; i++) loco.step(DT, HEAD, UP, UP);
  assert.ok(loco.head.z > 1.6, `over it (${loco.head.z.toFixed(2)})`);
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
  near(loco.head.y, defaultSettings().bodyLength, 0.02);
});

test('walking your real head into a wall is blocked', () => {
  const w = new CollisionWorld();
  w.add(new BoxCollider(V(0, 1.5, 1.5), V(5, 2, 0.5))); // face at z = 1
  const s = defaultSettings(); s.gravity.set(0, 0, 0);
  const loco = new ArmLocomotion(w, s, V(0, 0, 0));
  for (let i = 0; i <= 100; i++) loco.step(DT, V(0, 1.6, 2 * i / 100), UP, UP);
  assert.ok(loco.head.z <= 1 - 0.15 + 0.01, `head at ${loco.head.z}`);
});

test('a hand pressed against a wall holds you up while it stays there', () => {
  const w = new CollisionWorld();
  const wall = w.add(new BoxCollider(V(0, 5, 1.1), V(5, 6, 0.5), null, 'wall')); // face at z = 0.6
  const loco = new ArmLocomotion(w, defaultSettings(), V(0, 5, 0));
  loco.step(DT, HEAD, V(-0.3, 1.6, 0.545), UP); // hand just off the wall
  const press = V(-0.3, 1.6, 0.56);
  for (let i = 0; i < 144; i++) loco.step(DT, HEAD, press, UP);
  assert.ok(loco.left.isTouching);
  assert.equal(loco.left.collider, wall);
  const y = loco.root.y;
  for (let i = 0; i < 72; i++) loco.step(DT, HEAD, press, UP);
  near(loco.root.y, y, 0.001);
  // Disabling what you hold (a board breaking) drops you.
  wall.enabled = false;
  for (let i = 0; i < 10; i++) loco.step(DT, HEAD, press, UP);
  assert.ok(!loco.left.isTouching);
});

/** Gravity off, left hand resting against a wall whose face is at z = 0.6. */
function onWall() {
  const w = new CollisionWorld();
  w.add(new BoxCollider(V(0, 1, 1.1), V(5, 3, 0.5)));
  const s = defaultSettings(); s.gravity.set(0, 0, 0);
  const loco = new ArmLocomotion(w, s, V(0, 0, 0));
  loco.step(DT, HEAD, V(-0.3, 1.2, 0.5), UP);
  for (let i = 0; i < 10; i++) loco.step(DT, HEAD, V(-0.3, 1.2, 0.5 + 0.01 * (i + 1)), UP);
  assert.ok(loco.left.isTouching, 'the hand should be on the wall');
  return loco;
}

test('sliding a hand along a wall lets go instead of dragging you', () => {
  const loco = onWall();
  const root = loco.root.clone();
  const at = loco.root.clone().add(V(-0.3, 1.2, 0.6)).sub(loco.root); // where the controller is now
  for (let i = 1; i <= 10; i++) loco.step(DT, HEAD, V(at.x - 0.02 * i, at.y, loco.left.position.z - loco.root.z), UP);
  assert.ok(!loco.left.isTouching, 'it should have slid off');
  assert.ok(Math.abs(loco.root.x - root.x) < 0.01, `dragged ${(loco.root.x - root.x).toFixed(3)} m`);
});

test('easing a hand off a wall lets go instead of pulling you in', () => {
  const loco = onWall();
  const z0 = loco.root.z;
  const local = loco.left.position.clone().sub(loco.root);
  for (let i = 1; i <= 20; i++) loco.step(DT, HEAD, V(local.x, local.y, local.z - 0.003 * i), UP);
  assert.ok(!loco.left.isTouching);
  assert.ok(loco.root.z - z0 < 0.002, `pulled in ${(loco.root.z - z0).toFixed(4)} m`);
});

test('brushing a tree on the way past keeps your speed', () => {
  const w = new CollisionWorld();
  w.add(new BoxCollider(V(1.5, 1, -0.45), V(0.15, 3, 0.15))); // a trunk, its near side at z = -0.3
  const s = defaultSettings(); s.gravity.set(0, 0, 0);
  const loco = new ArmLocomotion(w, s, V(0, 0, 0));
  const hand = V(0.3, 1.2, -0.258); // right hand out to the side: clips the trunk by 8 mm
  loco.step(DT, HEAD, UP, hand);
  loco.velocity.set(4, 0, 0);
  let grazed = false;
  for (let i = 0; i < 60; i++) {
    loco.step(DT, HEAD, UP, hand);
    grazed ||= loco.right.position.z > loco.root.z + hand.z + 0.004; // pushed out by the bark
    assert.ok(!loco.right.isTouching, `caught on the trunk at step ${i}`);
  }
  assert.ok(grazed, 'the hand should have slid along the trunk');
  assert.ok(loco.root.x > 3, `only got to x = ${loco.root.x.toFixed(2)}`);
  near(loco.velocity.x, 4, 0.001);
});

test('a hand swung into a trunk head-on still stops there', () => {
  const w = new CollisionWorld();
  w.add(new BoxCollider(V(1.5, 1, -0.3), V(0.15, 3, 0.15)));
  const s = defaultSettings(); s.gravity.set(0, 0, 0);
  const loco = new ArmLocomotion(w, s, V(0, 0, 0));
  const hand = V(0.3, 1.2, -0.3);
  loco.step(DT, HEAD, UP, hand);
  loco.velocity.set(4, 0, 0);
  for (let i = 0; i < 60; i++) loco.step(DT, HEAD, UP, hand);
  assert.ok(loco.root.x < 1.35 - 0.3 + 0.01, `went through to x = ${loco.root.x.toFixed(2)}`);
});

test('something that gives way is pushed instead of you', () => {
  const w = new CollisionWorld();
  const door = w.add(new BoxCollider(V(0, 1, 0.65), V(0.5, 1, 0.025)));
  let pushes = 0;
  door.yieldTo = (from, to, r) => { pushes++; door.center.z = to.z + r + door.half.z + 0.01; return true; };
  const s = defaultSettings(); s.gravity.set(0, 0, 0);
  const loco = new ArmLocomotion(w, s, V(0, 0, 0));
  loco.step(DT, HEAD, V(-0.3, 1.2, 0.4), UP);
  for (let i = 1; i <= 30; i++) loco.step(DT, HEAD, V(-0.3, 1.2, 0.4 + 0.01 * i), UP);
  assert.ok(pushes > 0);
  near(loco.root.z, 0, 0.001);
  assert.ok(door.center.z > 0.7 + 0.05, `door at ${door.center.z.toFixed(3)}`);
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
  // Brush the floor, then lift off again.
  loco.step(DT, HEAD, ...air(0.88));
  assert.ok(loco.left.touchedThisFrame && loco.right.touchedThisFrame, 'the hands should have touched the floor');
  loco.step(DT, HEAD, ...air(0.88));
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

// ---------- friction ----------

/** Lying on the floor (or whatever is under you) with both hands up in the air. */
function lying(world = floorWorld(), start = V(0, -0.9, 0)) {
  const loco = new ArmLocomotion(world, defaultSettings(), start);
  const up = V(0, 2.1, 0);
  for (let i = 0; i < 72; i++) loco.step(DT, HEAD, up, up);
  return { loco, up };
}

test('sliding along the ground with no hand down, friction brings you to a stop', () => {
  const { loco, up } = lying();
  assert.ok(loco.grounded, 'you should be lying on the floor');
  const x0 = loco.root.x;
  loco.velocity.set(5, 0, 0);
  let stopped = null;
  for (let i = 0; i < 144; i++) {
    loco.step(DT, HEAD, up, up);
    if (stopped === null && loco.velocity.length() < 0.02) stopped = i * DT;
  }
  assert.ok(stopped !== null && stopped < 0.8, `took ${stopped} s to stop from 5 m/s`);
  const slid = loco.root.x - x0;
  assert.ok(slid > 0.4 && slid < 1.5, `slid ${slid.toFixed(2)} m`);
  const rest = loco.root.x;
  for (let i = 0; i < 720; i++) loco.step(DT, HEAD, up, up);
  near(loco.root.x, rest, 1e-6); // and stays put
});

test('a jump keeps its speed in the air and only scrapes to a stop once you land', () => {
  const { loco, up } = lying();
  loco.velocity.set(4, 3, 0);
  let flying = 0;
  for (let i = 0; i < 40; i++) {
    loco.step(DT, HEAD, up, up);
    if (!loco.grounded) { flying++; near(loco.velocity.x, 4, 0.001); }
  }
  assert.ok(flying > 30, `in the air for ${flying} steps`);
  for (let i = 0; i < 144; i++) loco.step(DT, HEAD, up, up);
  assert.ok(loco.grounded && Math.abs(loco.velocity.x) < 0.01, `still doing ${loco.velocity.x.toFixed(2)} m/s`);
});

test('pushing along with your hands is not slowed by friction', () => {
  const run = (friction) => {
    const s = defaultSettings();
    if (!friction) { s.groundFriction = 0; s.groundDrag = 0; }
    const loco = new ArmLocomotion(floorWorld(), s, V(0, 0.5, 0));
    for (let i = 0; i < 200; i++) loco.step(DT, HEAD, L(REST, 0.3), R(REST, 0.3));
    for (let k = 0; k < 4; k++) { // four strokes: reach forward through the air, drag back along the ground
      for (let i = 0; i < 8; i++) loco.step(DT, HEAD, L(REST + 0.12, -0.2 + 0.075 * i), R(REST + 0.12, -0.2 + 0.075 * i));
      for (let i = 0; i < 12; i++) loco.step(DT, HEAD, L(REST - 0.04, 0.3 - 0.05 * i), R(REST - 0.04, 0.3 - 0.05 * i));
    }
    return loco.root.z;
  };
  const z = run(true);
  assert.ok(z > 1.5, `only got ${z.toFixed(2)} m`);
  near(z, run(false), 0.001);
});

test('you lie still on a gentle slope and slide off a steep one', () => {
  const slope = (deg) => {
    const w = new CollisionWorld();
    const q = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), -THREE.MathUtils.degToRad(deg)); // falls away toward +X
    w.add(new BoxCollider(V(0, -0.5, 0).applyQuaternion(q), V(30, 0.5, 30), q));
    const { loco, up } = lying(w, V(0, -1.3, 0));
    const x0 = loco.root.x;
    for (let i = 0; i < 144; i++) loco.step(DT, HEAD, up, up);
    return loco.root.x - x0;
  };
  assert.ok(Math.abs(slope(25)) < 0.02, `crept ${slope(25).toFixed(3)} m down a 25 degree slope`);
  assert.ok(slope(58) > 2, `only slid ${slope(58).toFixed(2)} m down a 58 degree slope`);
});

// ---------- hands don't get stuck ----------

/** Lying on the floor, eyes 0.6 m up, moving the right hand from place to place (seen from your eyes) at an ordinary speed. */
function reaching(world, ...places) {
  const s = defaultSettings(), loco = new ArmLocomotion(world, s, V(0, -1, 0)), rest = V(-0.3, 1.3, 0.1);
  let at = HEAD.clone().add(places[0]);
  for (let i = 0; i < 72; i++) loco.step(DT, HEAD, rest, at);
  const start = loco.root.clone();
  let most = 0;
  for (const p of places.slice(1)) {
    const from = at, to = HEAD.clone().add(p), n = Math.max(2, Math.round(from.distanceTo(to) / 1.5 / DT));
    for (let i = 1; i <= n; i++) { at = from.clone().lerp(to, i / n); loco.step(DT, HEAD, rest, at); most = Math.max(most, loco.root.distanceTo(start)); }
    at = to;
  }
  for (let i = 0; i < 15; i++) { loco.step(DT, HEAD, rest, at); most = Math.max(most, loco.root.distanceTo(start)); }
  return { loco, moved: most, off: loco.right.position.distanceTo(loco.root.clone().add(at)) };
}

test('a hand comes back up from under a table', () => {
  const w = floorWorld();
  w.add(new BoxCollider(V(0.3, 0.42, 0.75), V(0.5, 0.02, 0.35))); // a low table top
  const { loco, off } = reaching(w, V(0.25, -0.1, 0.2), V(0.25, -0.35, 0.3), V(0.25, -0.4, 0.6), V(0.25, 0.1, 0.5));
  assert.ok(off < 0.01 && !loco.right.isTouching, `${off.toFixed(2)} m behind the controller`);
});

test('a hand comes back over a chair, or from behind it, without hauling you along', () => {
  const w = floorWorld();
  w.add(new BoxCollider(V(0.3, 0.45, 0.5), V(0.22, 0.25, 0.015))); // its back
  const { loco, moved, off } = reaching(w, V(0.25, 0.25, 0.2), V(0.25, 0.25, 0.65), V(0.25, -0.1, 0.7), V(0.25, -0.1, 0.2));
  assert.ok(moved < 0.02, `dragged ${moved.toFixed(3)} m`);
  assert.ok(off < 0.01 && !loco.right.isTouching, `${off.toFixed(2)} m behind the controller`);
});

test('a hand goes round something slight instead of pushing off it, but still stands on top of it', () => {
  const leg = (at) => { const w = floorWorld(); w.add(new PostCollider(V(at, 0, 0.45), V(at, 0.4, 0.45), 0.03)); return w; };
  for (const at of [0.24, 0.25, 0.26, 0.3]) {
    const { loco, moved, off } = reaching(leg(at), V(0.25, -0.35, 0.2), V(0.25, -0.35, 0.7));
    assert.ok(moved < 0.01, `pushed ${moved.toFixed(3)} m by a leg at ${at}`);
    if (at !== 0.25) assert.ok(off < 0.01 && !loco.right.isTouching);
  }
  const { loco, moved } = reaching(leg(0.25), V(0.25, 0, 0.45), V(0.25, -0.35, 0.45));
  assert.ok(loco.right.isTouching && moved > 0.1, 'leaning on the end of it lifts you');
});

test('it feels something slight all the same: once each time it touches that, however long it stays there', () => {
  const w = floorWorld(), keys = [0, 0.16].map((x) => w.add(new BoxCollider(V(x, 1, 0.5), V(0.07, 0.055, 0.025)))), loco = new ArmLocomotion(w, defaultSettings(), V(0, -0.6, 0));
  loco.settings.gravity.set(0, 0, 0);
  const met = [], go = (from, to, frames) => { for (let i = 1; i <= frames; i++) { loco.step(DT, V(0, 1.6, 0), V(-0.3, 1.2, 0.1), from.clone().lerp(to, i / frames)); if (loco.right.met) met.push(keys.indexOf(loco.right.met)); } };
  const off = V(0, 1.6, 0.3), on = V(0.01, 1.61, 0.46), over = V(0.17, 1.61, 0.46);
  go(off, off, 5);
  go(off, on, 10);
  go(on, on, 60);
  assert.deepEqual(met, [0]);
  assert.ok(!loco.right.isTouching && loco.right.position.z < 0.43, 'without holding on to it, or going through it');
  go(on, off, 10);
  go(off, off, 15);
  go(off, on, 10);
  assert.deepEqual(met, [0, 0], 'again');
  go(on, over, 20);
  assert.deepEqual(met, [0, 0, 1], 'and the one beside it, sliding across');
});

test('but you can still pull yourself along by the far side of a wall, and hang from a sill', () => {
  const w = floorWorld();
  w.add(new BoxCollider(V(1.0, 0.6, 0.5), V(0.6, 0.6, 0.13))); // a wall that ends beside you
  const { loco, moved } = reaching(w, V(0.2, 0, 0.2), V(0.2, 0, 0.8), V(0.5, 0, 0.75), V(0.5, 0, 0.35));
  assert.ok(moved > 0.1 && loco.head.z > 0.1, `pulled ${moved.toFixed(2)} m`);

  const sill = floorWorld();
  sill.add(new BoxCollider(V(0, 0.4, 0.6), V(1, 0.4, 0.13)));
  const hang = new ArmLocomotion(sill, defaultSettings(), V(0, -1, 0)), up = V(-0.3, 2.1, 0);
  for (let i = 0; i < 72; i++) hang.step(DT, HEAD, up, V(0.2, 2.0, 0.5));
  for (let i = 1; i <= 72; i++) hang.step(DT, HEAD, up, V(0.2, 2.0 - 0.75 * i / 72, 0.55)); // down onto it, and pull
  assert.ok(hang.right.isTouching && hang.head.y > 1.1, `eyes ${hang.head.y.toFixed(2)} m up`);
  for (let i = 0; i < 144; i++) hang.step(DT, HEAD, up, V(0.2, 1.25, 0.55));
  assert.ok(hang.right.isTouching && hang.head.y > 1.1, 'and stays there');
});

test('put down somewhere with a hand low, it starts on top of the floor and not under it', () => {
  const w = new CollisionWorld();
  w.add(new BoxCollider(V(0, 0, 0), V(5, 0.05, 5))); // boards with nothing under them
  const loco = new ArmLocomotion(w, defaultSettings(), V(0, 0, 0));
  loco.teleport(V(0, -0.95, 0)); // eyes 0.65 m up, the right controller 15 cm under the boards
  const low = V(0.25, 0.85, 0.2), rest = V(-0.3, 1.4, 0.1);
  loco.step(DT, HEAD, rest, low);
  assert.ok(loco.right.position.y > 0.09, `the hand is at ${loco.right.position.y.toFixed(2)}`);
  for (let i = 0; i < 40; i++) loco.step(DT, HEAD, rest, low);
  assert.ok(loco.right.position.y > 0.09 && loco.right.isTouching);
});
