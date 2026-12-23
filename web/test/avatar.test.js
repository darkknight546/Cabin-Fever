// The cloaked figure everyone plays as, tried with the very model the game ships.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PlayerAvatar } from '../src/avatar.js';
import { shipped } from './shipped.js';

THREE.Cache.enabled = true;
THREE.Cache.add('file:assets/models/avatar.json', shipped('avatar'));

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const DT = 1 / 72;
const EYES = V(4, 0.8, -7); // out in the level, not at its middle

/** A figure with its eyes at EYES, looking along -Z, and its palms at these places from there. */
async function figure(opts, left, right) {
  const avatar = await new PlayerAvatar(new THREE.Group(), opts).ready;
  reach(avatar, left, right);
  return avatar;
}
function reach(avatar, left, right) {
  const hand = (at) => ({ pos: at.clone().add(EYES), quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(1.2, 0, 0)) });
  avatar.setPose({ head: { pos: EYES, quat: new THREE.Quaternion() }, left: hand(left), right: hand(right) });
  avatar.update(DT);
  avatar.root.updateMatrixWorld(true);
}
const place = (avatar, bone) => V().setFromMatrixPosition(avatar.bone(bone).matrixWorld);
/** The faces that are drawn, as the places their three corners have in the world. */
function skin(avatar) {
  const faces = [];
  avatar.root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const { index, attributes } = mesh.geometry;
    const at = (i) => mesh.localToWorld(mesh.applyBoneTransform(i, V().fromBufferAttribute(attributes.position, i)));
    for (let f = 0; f < index.count; f += 3) faces.push([0, 1, 2].map((k) => at(index.getX(f + k))));
  });
  return faces;
}
const toLine = (p, a, b) => new THREE.Line3(a, b).closestPointToPoint(p, true, V()).distanceTo(p);

test('your own arms are whole sleeves, closed at the shoulder, with nothing of the rest of the cloak', async () => {
  const avatar = await figure({ local: true }, V(-0.2, -0.2, -0.4), V(0.25, -0.3, -0.3));
  const faces = skin(avatar);
  for (const p of faces.flat()) {
    const [d, wide] = ['L', 'R'].flatMap((s) => {
      const [shoulder, elbow, finger] = ['UpperArm', 'LowerArm', 'Middle3'].map((b) => place(avatar, `${b}.${s}`));
      return [[toLine(p, shoulder, elbow), 0.1], [toLine(p, elbow, finger), 0.16]]; // it widens to a torn cuff
    }).sort((x, y) => x[0] - y[0])[0];
    assert.ok(d < wide, `${(d * 100).toFixed(1)} cm away from both arms`);
  }
  // An open edge is a side with a face on one side of it only: there's one round each cuff.
  const key = (p) => p.toArray().map((x) => Math.round(x * 1e4)).join();
  const sides = new Map();
  for (const face of faces) face.forEach((p, k) => sides.set(`${key(p)}|${key(face[(k + 1) % 3])}`, p));
  let open = 0;
  for (const [side, p] of sides) {
    const [a, b] = side.split('|');
    if (a === b || sides.has(`${b}|${a}`)) continue;
    open++;
    for (const s of ['L', 'R']) {
      const d = p.distanceTo(place(avatar, `UpperArm.${s}`));
      assert.ok(d > 0.2, `an open edge ${(d * 100).toFixed(1)} cm from the shoulder`);
    }
  }
  assert.ok(open > 0, 'the cuffs are open');
});

test('a hand further off than the arm is long stretches the arm, and the shoulder stays put', async () => {
  for (const opts of [{ local: true }, {}]) {
    const avatar = await figure(opts, V(-0.2, -0.3, -0.3), V(0.2, -0.3, -0.3));
    const shoulders = ['L', 'R'].map((s) => place(avatar, `UpperArm.${s}`));
    const { upper, lower } = avatar.dims;
    for (const far of [0.45, 0.55, 0.65]) {
      reach(avatar, V(-0.2, -0.2, -far), V(0.15, 0.1, -far));
      for (const [i, s] of ['L', 'R'].entries()) {
        const shoulder = place(avatar, `UpperArm.${s}`), elbow = place(avatar, `LowerArm.${s}`), wrist = place(avatar, `Hand.${s}`);
        assert.ok(shoulder.distanceTo(shoulders[i]) < 1e-3, `reaching ${far} m, the shoulder moved ${shoulder.distanceTo(shoulders[i])}`);
        const long = Math.max(1, shoulder.distanceTo(wrist) / (upper + lower)) + 0.05;
        assert.ok(shoulder.distanceTo(elbow) / upper < long && elbow.distanceTo(wrist) / lower < long, 'both halves stretch alike');
        const e = avatar.bone(`Hand.${s}`).matrixWorld.elements, [x, y, z] = [0, 4, 8].map((k) => V(e[k], e[k + 1], e[k + 2]));
        for (const axis of [x, y, z]) assert.ok(Math.abs(axis.length() - 1) < 1e-3, 'the hand keeps its size');
        assert.ok(Math.abs(x.dot(y)) + Math.abs(y.dot(z)) + Math.abs(z.dot(x)) < 1e-3, 'and its shape');
      }
    }
    // The palms are where the hands are, however far.
    reach(avatar, V(-0.2, -0.2, -1.4), V(0.1, 0.3, -0.7));
    const palm = (s) => place(avatar, `Hand.${s}`).lerp(place(avatar, `Middle1.${s}`), 0.9);
    assert.ok(palm('L').distanceTo(V(-0.2, -0.2, -1.4).add(EYES)) < 0.05, `off by ${palm('L').distanceTo(V(-0.2, -0.2, -1.4).add(EYES))}`);
    assert.ok(palm('R').distanceTo(V(0.1, 0.3, -0.7).add(EYES)) < 0.05, `off by ${palm('R').distanceTo(V(0.1, 0.3, -0.7).add(EYES))}`);
  }
});

test("a hammer's head finds somebody's hood, body and arms, and nothing beside them", async () => {
  const avatar = await figure({}, V(-0.35, -0.3, -0.35), V(0.45, -0.1, -0.3));
  const swing = (at, way = V(0, -0.3, 0)) => avatar.hitTest(at.clone().add(EYES).sub(way), at.clone().add(EYES).add(way));
  const elbow = place(avatar, 'LowerArm.R').sub(EYES), chest = place(avatar, 'Chest').sub(EYES);
  for (const [at, way, what] of [[V(0, 0.25, 0.06), V(0, -0.03, 0), 'the very top of the hood'], [V(0.2, 0.02, 0.08), V(-0.03, 0, 0), 'the side of it'], [V(0, 0.05, 0.3), V(0, 0, -0.04), 'the back of it'], [chest, V(0, 0, -0.4), 'the chest'], [elbow, V(0, -0.2, 0), 'an elbow']]) {
    assert.ok(swing(at, way), `${what} at ${at.toArray().map((x) => x.toFixed(2))}`);
  }
  for (const [at, way, what] of [[V(0, 0.31, 0.06), V(0.3, 0, 0), 'over the head'], [V(0, 0, -0.18), V(0.3, 0, 0), 'in front of the face'], [V(-0.6, -0.1, 0), V(0, -0.2, 0), 'beside it']]) {
    assert.ok(!swing(at, way), what);
  }
  avatar.visible = false;
  assert.ok(!swing(chest), 'nobody there');
});

test('an arm held up across your face stays out of your eyes', async () => {
  const avatar = await figure({ local: true }, V(-0.3, -0.4, -0.3), V(0.3, -0.4, -0.3));
  for (const [x, y, z] of [[-0.2, 0.32, -0.29], [-0.24, 0.3, -0.25], [-0.2, 0.2, -0.4], [0, 0.35, -0.35], [-0.3, 0.05, -0.35], [0.1, 0.4, -0.3]]) {
    for (const side of [1, -1]) {
      const across = V(x * side, y, z), down = V(-0.3 * side, -0.4, -0.3);
      reach(avatar, side > 0 ? down : across, side > 0 ? across : down);
      const near = Math.min(...skin(avatar).flat().map((p) => p.distanceTo(EYES)));
      assert.ok(near > 0.09, `a hand at ${x * side}, ${y}, ${z} brings the sleeve ${(near * 100).toFixed(1)} cm from your eyes`);
    }
  }
});

test('the elbow straightens without a snap as a hand goes out', async () => {
  const avatar = await figure({ local: true }, V(-0.2, -0.3, -0.3), V(0.2, -0.3, -0.2));
  let last = null, fastest = 0;
  for (let far = 0.2; far < 1.1; far += 0.005) {
    reach(avatar, V(-0.2, -0.3, -0.3), V(0.2, -0.3, -far));
    const elbow = place(avatar, 'LowerArm.R');
    if (last) fastest = Math.max(fastest, elbow.distanceTo(last) / 0.005);
    last = elbow;
  }
  assert.ok(fastest < 1.5, `it moved ${fastest.toFixed(1)} times as fast as the hand`);
});

test('reaching far, a sleeve still runs all the way from the shoulder to the hand', async () => {
  const avatar = await figure({ local: true }, V(-0.2, -0.2, -0.4), V(0.2, -0.1, -0.7));
  const arm = new THREE.Line3(place(avatar, 'UpperArm.R'), place(avatar, 'Hand.R'));
  // How far along the arm each face reaches: together they leave no gap.
  const spans = skin(avatar).map((f) => f.map((p) => arm.closestPointToPointParameter(p, false))).map((t) => [Math.min(...t), Math.max(...t)])
    .filter(([, to], i, all) => to > -0.3 && all[i]).sort((a, b) => a[0] - b[0]);
  assert.ok(spans[0][0] < -0.05 && spans[0][0] > -0.2, `it starts ${spans[0][0]} of the way along`);
  let to = spans[0][1];
  for (const [a, b] of spans) { assert.ok(a <= to + 1e-6, `there's a gap ${to} of the way along`); to = Math.max(to, b); }
  assert.ok(to > 1);
});
