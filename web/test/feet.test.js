// Feet that stay where they are put (src/game/feet.js), on a plain pair of legs.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Feet, HeadTurn } from '../src/game/feet.js';

const HIP = 1.0, ANKLE = 0.08;

/** A monster that's only a pair of legs: hips 1 m up, knees a little forward, feet under them. */
function legs(opts) {
  const root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  const pairs = [-0.15, 0.15].map((x) => {
    const hip = new THREE.Object3D(), knee = new THREE.Object3D(), foot = new THREE.Object3D();
    hip.position.set(x, HIP, 0); knee.position.set(0, -0.47, -0.12); foot.position.set(0, -0.45, 0.12);
    body.add(hip); hip.add(knee); knee.add(foot);
    return { hip, knee, foot, toe: null };
  });
  const walk = [0, 0.5].map((front, i) => ({ front, x: i ? 0.15 : -0.15, z: 0, ankle: ANKLE, ahead: 0.14, below: 0.08, flat: new THREE.Quaternion(), toeFlat: null }));
  const feet = new Feet(root, body, pairs, walk, opts);
  /** One frame: the clips would pose the legs afresh, then the feet are placed. */
  const step = (dt, speed, rate, phase, ground) => {
    for (const l of pairs) for (const b of [l.hip, l.knee, l.foot]) b.quaternion.identity();
    feet.height = 0;
    feet.update(dt, { walk: phase, rate, speed, moving: speed > 0 ? 1 : 0, on: true, groundAt: () => 0, ...ground });
    root.updateMatrixWorld(true);
  };
  return { root, feet, step };
}
const at = (o) => o.getWorldPosition(new THREE.Vector3());

test('walking, a foot on the ground stays on its spot, and the leg reaches it', () => {
  for (const [speed, stride] of [[0.7, 1.1], [1.3, 1.5], [2.4, 1.9]]) {
    const { root, feet, step } = legs(), dt = 1 / 72;
    let v = 0, phase = feet.first, strides = 0, landings = 0, down = [0, 0], frames = 0;
    feet.onStep = () => { landings++; };
    const was = feet.feet.map(() => null);
    for (let i = 0; i < 20; i++) step(dt, 0, 0, 0); // it stands there first
    for (let t = 0; t < 6; t += dt) {
      v = Math.min(speed, v + 3 * dt); // it gets going like the monsters do
      const rate = v / stride;
      root.position.z -= v * dt; // the way it faces
      phase = (phase + rate * dt) % 1;
      strides += rate * dt;
      step(dt, v, rate, phase);
      frames++;
      feet.feet.forEach((f, i) => {
        if (!f.air) {
          down[i]++;
          if (was[i]) assert.ok(f.pos.distanceTo(was[i]) < 1e-9, 'it does not slide');
          assert.ok(at(f.foot).distanceTo(f.aim) < (t < 1 ? 0.03 : 0.012), `the leg reaches it at ${speed} m/s (${at(f.foot).distanceTo(f.aim).toFixed(3)} m off)`);
        }
        was[i] = f.air ? null : f.pos.clone();
      });
      assert.ok(feet.feet.some((f) => !f.air), 'there is always a foot on the ground');
    }
    assert.ok(Math.abs(landings - strides * 2) <= 2, `two steps a stride (${landings} in ${strides.toFixed(1)} strides)`);
    for (const n of down) assert.ok(n / frames > 0.45 && n / frames < 0.72, 'each foot is down about half the time and a bit');
  }
});

test('up a slope its feet lie on that, and stay where they are put', () => {
  const { root, feet, step } = legs(), dt = 1 / 72, steep = 0.45, normal = new THREE.Vector3(0, Math.cos(steep), Math.sin(steep)), up = new THREE.Vector3();
  const ground = { groundAt: (x, z) => -z * Math.tan(steep), lies: (x, z, q) => q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), steep) };
  const was = feet.feet.map(() => null);
  let phase = feet.first, flatly = 0;
  for (let i = 0; i < 20; i++) step(dt, 0, 0, 0, ground);
  for (let t = 0; t < 6; t += dt) {
    root.position.z -= 0.9 * dt;
    root.position.y = ground.groundAt(0, root.position.z);
    phase = (phase + 0.9 / 1.1 * dt) % 1;
    step(dt, 0.9, 0.9 / 1.1, phase, ground);
    feet.feet.forEach((f, i) => {
      if (!f.air) {
        if (was[i]) assert.ok(f.pos.distanceTo(was[i]) < 1e-9, 'it does not slide');
        assert.ok(at(f.foot).distanceTo(f.aim) < 0.02, `the leg reaches it (${at(f.foot).distanceTo(f.aim).toFixed(3)} m off)`);
        if (f.roll === 0) {
          flatly++;
          assert.ok(up.set(0, 1, 0).applyQuaternion(f.foot.getWorldQuaternion(new THREE.Quaternion())).angleTo(normal) < 0.02, 'flat on the slope');
          assert.ok(Math.abs(at(f.foot).dot(normal) - ANKLE) < 0.02, `its ankle ${at(f.foot).dot(normal).toFixed(3)} m off it`);
        }
      }
      was[i] = f.air ? null : f.pos.clone();
    });
  }
  assert.ok(flatly > 200, `${flatly} frames of it flat down`);
});

test('getting up onto its feet it goes on from where they had hold', () => {
  const { root, feet, step } = legs(), spots = [new THREE.Vector3(-0.3, 5, 0.1), new THREE.Vector3(0.25, 5, -0.2)];
  root.position.y = 2;
  feet.plant(spots, () => 2);
  step(1 / 72, 0, 0, 0, { groundAt: () => 2 });
  feet.feet.forEach((f, i) => assert.ok(f.air || Math.hypot(f.pos.x - spots[i].x, f.pos.z - spots[i].z) < 1e-9, 'there to begin with'));
  for (let i = 0; i < 150; i++) step(1 / 72, 0, 0, 0, { groundAt: () => 2 });
  for (const f of feet.feet) assert.ok(!f.air && f.pos.y === 2 && Math.hypot(f.pos.x - at(f.hip).x, f.pos.z - at(f.hip).z) < 0.25, 'and then it stands square');
});

test('the knees bend forward, never back', () => {
  const { root, feet, step } = legs(), dt = 1 / 72;
  let phase = feet.first;
  for (let t = 0; t < 4; t += dt) {
    root.position.z -= 1.5 * dt;
    phase = (phase + dt) % 1;
    step(dt, 1.5, 1, phase);
    for (const f of feet.feet) {
      const hip = at(f.hip), knee = at(f.knee), foot = at(f.foot), k = (hip.y - knee.y) / (hip.y - foot.y);
      assert.ok(knee.z < hip.z + (foot.z - hip.z) * k + 0.01, 'ahead of the line from hip to foot');
    }
  }
});

test('standing still its feet stay put, and turning round it takes steps, one foot at a time', () => {
  const { root, feet, step } = legs();
  for (let i = 0; i < 60; i++) step(1 / 72, 0, 0, 0);
  const before = feet.feet.map((f) => f.pos.clone());
  for (let i = 0; i < 60; i++) step(1 / 72, 0, 0, 0);
  feet.feet.forEach((f, i) => assert.ok(f.pos.distanceTo(before[i]) < 1e-9));
  let steps = 0;
  feet.onStep = () => { steps++; };
  for (let i = 0; i < 216; i++) {
    root.rotation.y = Math.min(Math.PI, root.rotation.y + 0.02);
    step(1 / 72, 0, 0, 0);
    assert.ok(feet.feet.filter((f) => f.air).length <= 1, 'one at a time');
  }
  assert.ok(steps >= 3, `${steps} steps to turn right round`);
  for (const f of feet.feet) assert.ok(Math.hypot(f.pos.x - at(f.hip).x, f.pos.z - at(f.hip).z) < 0.25, 'and ends up standing square');
});

test('a head turns toward someone, smoothly and only so far', () => {
  const root = new THREE.Group(), neck = new THREE.Object3D(), head = new THREE.Object3D();
  neck.position.y = 1.4; head.position.y = 0.2;
  root.add(neck); neck.add(head);
  const turn = new HeadTurn(root, [neck, head], { side: 1.0, up: 0.5, time: 0.3 });
  const facing = () => new THREE.Vector3(0, 0, -1).applyQuaternion(head.getWorldQuaternion(new THREE.Quaternion()));
  const look = (to, secs) => {
    let most = 0, last = facing();
    for (let t = 0; t < secs; t += 1 / 72) {
      neck.quaternion.identity(); head.quaternion.identity();
      turn.update(1 / 72, to);
      root.updateMatrixWorld(true);
      const now = facing();
      most = Math.max(most, now.angleTo(last) * 72);
      last = now;
    }
    return most;
  };
  root.updateMatrixWorld(true);
  const right = new THREE.Vector3(3, 1.6, -3);
  assert.ok(look(right, 2) < 6, 'no snapping round');
  const want = right.clone().sub(at(head)).normalize();
  assert.ok(facing().angleTo(want) < 0.12, `it looks at them (${facing().angleTo(want).toFixed(2)} rad off)`);
  look(new THREE.Vector3(0, 1.6, 5), 2);
  assert.ok(facing().angleTo(new THREE.Vector3(0, 0, -1)) < 1.25, 'someone right behind it: only as far as a neck goes');
});
