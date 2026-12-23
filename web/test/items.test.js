// Planks and the hammer: you hold what you touch, a plank is solid in exactly its own shape, and
// only a real blow of the hammer on a nail drives it in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CollisionWorld, BoxCollider } from '../src/collision.js';

// The textures are loaded through the page; there isn't one here.
globalThis.document ??= { createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }) };
const { Board, Hammer, BOARD_SIZE, GRAB_REACH } = await import('../src/game/items.js');
const { strawDoll, DOLL, DOLL_BOXES } = await import('../src/game/straw-doll.js');

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const half = V(BOARD_SIZE.w / 2, BOARD_SIZE.h / 2, BOARD_SIZE.d / 2);
const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) < eps, `${what ?? 'value'}: ${a}, wanted ${b}`);

/** A plank up on a wall whose room side is -Z, its middle at (0, 1.2, 0). */
function nailedUp(world, home = 0) {
  const b = new Board(new THREE.Group());
  b.object.position.set(0, 1.2, 0);
  b.slot = { index: 0 };
  b.setNails(home);
  world.add(b.hitbox);
  b.fit();
  return b;
}

/** Swing the hammer's head straight along `dir` to `at` (and past it), in small frames; the blows it lands. */
function swing(world, hammer, at, dir, speed = 4, dt = 1 / 72) {
  const blows = [], step = speed * dt, d = dir.clone().normalize();
  // Its face looks along +X: turn that to face the way it's swung, handle hanging down.
  hammer.object.quaternion.setFromUnitVectors(V(1, 0, 0), d);
  const head = V(0, 0.17, 0).applyQuaternion(hammer.object.quaternion);
  hammer.picked();
  for (let s = -0.4; s < 0.15; s += step) {
    hammer.object.position.copy(at).addScaledVector(d, s).sub(head);
    hammer.follow(world, dt);
    if (hammer.blow) blows.push({ ...hammer.blow, head: hammer.headPos.clone() });
  }
  return blows;
}

test('a plank on a window is solid in exactly the shape you see', () => {
  const world = new CollisionWorld(), b = nailedUp(world);
  assert.ok(b.hitbox.enabled && b.hitbox.blocksBody);
  assert.deepEqual(b.hitbox.half.toArray(), half.toArray());
  assert.deepEqual(b.hitbox.center.toArray(), [0, 1.2, 0]);
  // Hands sent at it from every side stop on the wood itself, 5 cm (a hand's size) off its surface...
  for (const [from, dir, face] of [
    [V(0.2, 1.2, -1), V(0, 0, 1), half.z], [V(-0.5, 1.2, 1), V(0, 0, -1), half.z],
    [V(0.3, 2, 0), V(0, -1, 0), half.y], [V(0.1, 0.4, 0), V(0, 1, 0), half.y], [V(-2, 1.2, 0), V(1, 0, 0), half.x],
  ]) {
    const hit = world.sphereCast(from, 0.05, dir, 5, true);
    assert.ok(hit, `nothing there from ${from.toArray()}`);
    const gap = Math.abs(from.clone().addScaledVector(dir, hit.distance).sub(b.object.position).dot(dir)) - face - 0.05;
    near(gap, 0, 0.002, 'gap');
  }
  // ...and pass right by just outside it.
  for (const [from, dir] of [
    [V(0, 1.2 + half.y + 0.06, -1), V(0, 0, 1)], [V(0, 1.2 - half.y - 0.06, -1), V(0, 0, 1)], [V(half.x + 0.06, 1.2, -1), V(0, 0, 1)],
    [V(-2, 1.2, half.z + 0.06), V(1, 0, 0)],
  ]) assert.equal(world.sphereCast(from, 0.05, dir, 4, true), null, `something invisible from ${from.toArray()}`);
});

test("a plank's hitbox goes where the plank goes, and isn't there while you hold it", () => {
  const world = new CollisionWorld(), b = nailedUp(world, 3);
  b.slot = null;
  b.resting = false;
  b.fit();
  assert.equal(b.hitbox.enabled, false, 'falling');
  b.object.position.set(3, 0.02, 4);
  b.object.rotation.set(0, 1, 0);
  b.layFlat();
  b.resting = true;
  b.fit();
  assert.ok(b.hitbox.enabled && b.hitbox.blocksHands && !b.hitbox.blocksBody, 'on the ground only hands feel it');
  assert.ok(world.sphereCast(V(3, 1, 4), 0.05, V(0, -1, 0), 2, true));
  assert.equal(world.sphereCast(V(0, 1.2, -1), 0.05, V(0, 0, 1), 2, true), null, 'nothing left at the window');
  b.heldBy = 'left';
  b.fit();
  assert.equal(b.hitbox.enabled, false, 'in your hand');
  b.heldBy = null;
  b.breakApart();
  b.fit();
  near(b.hitbox.half.x, half.x * 0.55, 1e-6, 'half a plank');
});

test('you take hold of a plank or the hammer by touching it', () => {
  const b = new Board(new THREE.Group()), h = new Hammer(new THREE.Group());
  b.object.position.set(1, 0.5, 1);
  near(b.distanceTo(V(1.5, 0.5, 1)), 0, 1e-6, 'on the plank, near its end');
  near(b.distanceTo(V(1, 0.5 + half.y + 0.05, 1)), 0.05, 1e-6, 'your palm on its edge');
  assert.ok(b.distanceTo(V(1, 0.5, 1 - half.z - 0.15)) > GRAB_REACH, '15 cm off its face');
  assert.ok(b.distanceTo(V(1 + half.x + 0.12, 0.5, 1)) > GRAB_REACH, '12 cm past its end');
  assert.ok(h.distanceTo(V(0, -0.15, 0.05)) < GRAB_REACH, 'at the end of the handle');
  assert.ok(h.distanceTo(V(0.05, 0.17, 0)) < 0.001, 'its head');
  assert.ok(h.distanceTo(V(0.15, 0, 0)) > GRAB_REACH, '15 cm beside the handle');
});

test('a blow of the hammer on a nail lands on it; beside it, too slow or from behind, not', () => {
  const world = new CollisionWorld(), b = nailedUp(world), h = new Hammer(new THREE.Group());
  const inward = V(0, 0, 1);
  const hit = (x, y = 1.2, dir = inward, speed = 4) => swing(world, h, V(x, y, dir.z > 0 ? -half.z : half.z), dir, speed);
  // From the room, at each end.
  for (const [x, nail] of [[-0.46, 0], [0.46, 1], [-0.52, 0], [0.38, 1]]) {
    const [blow, ...more] = hit(x);
    assert.ok(blow, `nothing felt at ${x}`);
    assert.equal(more.length, 0, 'one swing, one blow');
    assert.equal(blow.collider.owner, b);
    near(blow.point.z, -half.z, 0.004, 'where it landed, on the wood');
    near(blow.point.x, x, 0.004, 'and how far along');
    near(blow.speed, 4, 0.3, 'how hard');
    assert.equal(b.nailAt(blow.point, blow.normal), nail);
  }
  // The middle of the plank is only wood.
  const [mid] = hit(0);
  assert.equal(b.nailAt(mid.point, mid.normal), -1);
  // From outside: no nails on that side.
  const [out] = hit(0.46, 1.2, V(0, 0, -1));
  assert.equal(b.nailAt(out.point, out.normal), -1);
  // Past the plank: nothing at all.
  assert.equal(hit(0.46, 1.2 + half.y + 0.03).length, 0, 'over the top of it');
  assert.equal(hit(half.x + 0.03).length, 0, 'past its end');
  // Laid against it slowly.
  near(hit(0.46, 1.2, inward, 0.3)[0].speed, 0.3, 0.05, 'a touch');
});

test("the hammer stops at what it hits, slides along it, and comes free if you push on through", () => {
  const world = new CollisionWorld(), h = new Hammer(new THREE.Group());
  world.add(new BoxCollider(V(0, 1, 0.5), V(2, 2, 0.5)));     // a wall, its face at z = 0
  const place = (x, z) => { h.object.position.set(x, 1 - 0.17, z); return h.follow(world, 1 / 72).clone(); };
  h.object.quaternion.setFromUnitVectors(V(1, 0, 0), V(0, 0, 1)); // striking toward the wall
  h.picked();
  for (let z = -0.3; z < 0.1; z += 0.03) place(0, z);
  near(h.headPos.z, -0.052 - 0.021 - 0.002, 0.004, 'its face stopped at the wall');
  const back = place(0, 0.1);
  near(back.z, -0.175, 0.01, 'how far it holds your hand back');
  near(h.object.position.z, h.headPos.z, 1e-6, 'and it is drawn there');
  place(0.2, 0.1);
  near(h.headPos.x, 0.2, 0.005, 'it slides along the wall with your hand');
  place(0.2, 0.4);
  near(h.push.length(), 0, 1e-9, 'half a metre in: it lets go of the wall');
  place(0.2, -0.3);
  assert.equal(h.blow, null, 'coming back out is no blow');
});

test('a dropped plank lands flat on what is under it, and never sinks in', () => {
  const world = new CollisionWorld(), level = { world, groundAt: () => 0 };
  world.add(new BoxCollider(V(0, 0.4, 0), V(0.6, 0.4, 0.4)));  // a table, 0.8 m high
  const drop = (pos, rot, vel = V(0, 0, 0)) => {
    const b = new Board(new THREE.Group());
    b.object.position.copy(pos);
    b.object.rotation.set(...rot);
    b.velocity.copy(vel);
    b.resting = false;
    let t = 0, bump = 0;
    for (; !b.resting && t < 6; t += 1 / 72) { b.updateLoose(1 / 72, level); bump = Math.max(bump, b.bumped); }
    const up = V(0, 0, 1).applyQuaternion(b.object.quaternion).y;
    near(Math.abs(up), 1, 1e-6, 'lying flat');
    return { b, t, bump };
  };
  const on = drop(V(0, 1.6, 0), [0.3, 0.4, 0.2]);
  near(on.b.object.position.y, 0.8 + 0.02, 0.006, 'on the table');
  assert.ok(on.t < 2 && on.bump > 1.5, `settled in ${on.t} s, bumped at ${on.bump} m/s`);
  const off = drop(V(3, 1.2, 0), [1.2, 0, 0.8], V(1, 1, 0));
  near(off.b.object.position.y, 0.02, 0.006, 'on the ground');
  assert.ok(off.t < 3, `settled in ${off.t} s`);
  // Another one on top of the first.
  world.add(on.b.hitbox);
  on.b.fit();
  near(drop(V(0, 1.4, 0), [0, 0.4, 0]).b.object.position.y, 0.8 + 0.06, 0.008, 'one on another');
});

test('turned round, the hammer has its claw where its face was; a nail it has hooked keeps it there till you go too far', () => {
  const world = new CollisionWorld(), h = new Hammer(new THREE.Group()), o = h.object, tip = V(0, 0, 0), place = (x) => { o.position.set(x, 1, 0); return h.follow(world, 1 / 72).clone(); };
  h.picked();
  const faces = V(1, 0, 0).transformDirection(h.grip);
  h.turn();
  assert.ok(h.clawFirst && V(-1, 0, 0).transformDirection(h.grip).distanceTo(faces) < 1e-6);
  h.picked();
  assert.ok(!h.clawFirst, 'you always take it up face first');
  place(0);
  h.hooked = h.clawTip(tip).clone();
  for (const x of [0.05, 0.15, 0.28]) {
    near(place(x).x, -x, 1e-6, 'held back');
    near(h.clawTip(tip).distanceTo(h.hooked), 0, 1e-6, 'the claw stays under the nail');
    assert.equal(h.blow, null);
  }
  place(0.31);
  assert.equal(h.hooked, null, 'it slips off');
  near(o.position.x, 0.31, 1e-6, 'and is back in your hand');
});

test('a nail comes out of the plank bit by bit, and sits as it should the next time', () => {
  const b = nailedUp(new CollisionWorld(), 3), out = (i) => -half.z - b.nailPos(i).z;
  near(out(0), 0.005, 1e-6, 'driven home');
  let was = out(1);
  for (const k of [0.25, 0.5, 1]) { b.drawNail(1, k); assert.ok(out(1) > was + 0.008); was = out(1); }
  near(out(0), 0.005, 1e-6, 'the other one is as it was');
  b.setNails(1);
  assert.deepEqual(b.drawn, [0, 0]);
  near(out(1), 0.042, 1e-6, 'started in its hole, for the hammer');
});

test('the straw doll is the right way up: head, arms out, two legs, a red thread at its neck, and as big as it feels', () => {
  const g = strawDoll(), pos = g.attributes.position, col = g.attributes.color, ends = [Infinity, -Infinity], arms = [], thread = [];
  let between = 0, outside = 0;
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    ends[0] = Math.min(ends[0], x); ends[1] = Math.max(ends[1], x);
    if (Math.abs(z) > 0.15) arms.push(x);
    if (x < -0.15 && Math.abs(z) < 0.02) between++;
    if (col.getX(i) > 0.3 && col.getX(i) > 4 * col.getY(i)) thread.push(x);
    if (!DOLL_BOXES.some(([c, h]) => Math.abs(x - c[0]) < h[0] + 0.035 && Math.abs(y - c[1]) < h[1] + 0.035 && Math.abs(z - c[2]) < h[2] + 0.035)) outside++;
  }
  near(ends[1] - ends[0], DOLL.halfLength * 2, 0.07, 'its length');
  assert.ok(arms.length > 100 && Math.min(...arms) > -0.03 && Math.max(...arms) < 0.09, 'its arms are up below its head');
  assert.ok(between < 40, 'and its legs apart at the other end (a loose straw or two between them)');
  assert.ok(thread.length > 50 && thread.some((x) => x > 0.09 && x < 0.16), 'the thread is round its neck');
  assert.ok(outside < pos.count * 0.03, `${outside} of ${pos.count} corners stick out of what you can take hold of`);
});
