// What can't be made out isn't drawn (levels/unseen.js), and all the planks are drawn in one go (game/items.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as PS1 from '../src/ps1.js';

// The textures are loaded through the page; there isn't one here.
globalThis.document ??= { createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }) };
const { Unseen } = await import('../src/levels/unseen.js');
const { Board, Planks } = await import('../src/game/items.js');

const HOUSE = [4.8, 3.8], DAY = 74, NIGHT = 28;

function world() {
  const root = new THREE.Group(), lit = new THREE.MeshLambertMaterial(), lamp = new THREE.MeshBasicMaterial({ fog: false });
  const unseen = new Unseen(root, HOUSE);
  return {
    root, unseen,
    ball: (r, at, material = lit) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 6, 4), material); m.position.set(...at); root.add(m); return m; },
    lamp,
    /** What's drawn from there. */
    from(at, fogFar = DAY) {
      root.updateMatrixWorld(true);
      for (let i = 0; i < 12; i++) unseen.draw(new THREE.Vector3(...at), fogFar);
      return (m) => m.layers.mask === 1;
    },
  };
}

test('specks far off are left out, but not a light', () => {
  const w = world(), nail = w.ball(0.03, [0, 1, 20]), crate = w.ball(0.7, [0, 0, 20]), light = w.ball(0.03, [0, 2, 20], w.lamp);
  let drawn = w.from([0, 1.7, 45]);
  assert.ok(!drawn(nail) && drawn(crate) && drawn(light));
  drawn = w.from([0, 1.7, 24]);
  assert.ok(drawn(nail), 'and it is there again once you come near');
});

test('it looks again once in a while, and at once if you are suddenly somewhere else', () => {
  const w = world(), nail = w.ball(0.03, [0, 1, 20]), { unseen } = w, eye = new THREE.Vector3(0, 1.7, 45), drawn = () => nail.layers.mask === 1;
  unseen.draw(eye, DAY); // (it's told where everything is by then, though nothing has been drawn yet)
  assert.ok(!drawn());
  let frames = 0;
  for (; !drawn() && frames < 200; frames++) unseen.draw(eye.setZ(eye.z - 0.12), DAY);
  assert.ok(eye.z < 30.2 && eye.z > 28, `coming closer it shows at ${(eye.z - 20).toFixed(1)} m`);
  unseen.draw(eye.setZ(60), DAY);
  assert.ok(!drawn());
  unseen.draw(eye.setZ(22), DAY);
  assert.ok(drawn());
});

test('what the fog hides is left out, but not a light, nor what begins this side of it', () => {
  const w = world(), tree = w.ball(2, [40, 2, 0]), cliff = w.ball(30, [50, 0, 0]), light = w.ball(0.1, [40, 2, 0], w.lamp);
  const drawn = w.from([-4, 1.7, 0], NIGHT);
  assert.ok(!drawn(tree) && drawn(cliff) && drawn(light));
  assert.ok(w.from([-4, 1.7, 0], DAY)(tree));
});

test('what the mist hides is left out', () => {
  const w = world(), boat = w.ball(1, [-48, 0, 59]);
  const lake = new THREE.Group(), dock = new THREE.Mesh(boat.geometry, boat.material);
  dock.position.copy(boat.position);
  w.root.add(lake.add(dock));
  w.unseen.lake = lake;
  const { uMist, uMistAt, uMistTo } = PS1.uniforms;
  uMistAt.value.set(-48, 0, 59); uMistTo.value.set(1 / 40, 0, 0, 0, 1 / 9, 0, 0, 0, 1 / 30);
  try {
    uMist.value = 0.8;
    assert.ok(!w.from([-48, 1.7, 40])(boat));
    assert.ok(w.from([-48, 1.7, 40])(dock), 'but not what is on the lake: that has a light on it');
    assert.ok(w.from([-48, 1.7, 56])(boat));
    uMist.value = 0;
    assert.ok(w.from([-48, 1.7, 40])(boat));
  } finally { uMist.value = 0; }
});

test('from out in the woods nothing in the house is drawn, and what is down in the cellar not from the yard either', () => {
  const w = world(), stove = w.ball(1, [-4, 1, 2]), freezer = w.ball(0.9, [-1.4, -2, -2.9]), walls = w.ball(7, [0, 1, 0]), porch = w.ball(0.5, [2, 2, 4.6]);
  let drawn = w.from([-24, 1.7, 30]);
  assert.ok(!drawn(stove) && !drawn(freezer) && drawn(walls) && drawn(porch));
  drawn = w.from([0, 1.7, 9]);
  assert.ok(drawn(stove) && !drawn(freezer));
  drawn = w.from([-1, 1.7, 0]);
  assert.ok(drawn(stove) && drawn(freezer));
});

test('it keeps its hands off what the game hides itself, and what only a mirror shows', () => {
  const w = world(), hidden = w.ball(0.01, [0, 1, 40]), mirrored = w.ball(0.01, [0, 1, 40]);
  hidden.visible = false;
  mirrored.layers.set(3);
  w.from([0, 1.7, 0]);
  assert.equal(hidden.layers.mask, 1);
  assert.equal(mirrored.layers.mask, 1 << 3);
});

test('planks: one mesh for all the whole ones, one for the broken ones and one for the nails', () => {
  const root = new THREE.Group(), boards = Array.from({ length: 6 }, () => new Board(root)), planks = new Planks(root, boards);
  const shown = () => { planks.draw(); return [planks.whole, planks.broken, planks.nails].map((m) => (m.visible ? m.count : 0)); };
  assert.deepEqual(shown(), [6, 0, 0]);
  boards[0].object.position.set(1, 2, 3);
  boards[0].setNails(1);
  boards[1].setNails(0);
  boards[2].breakApart();
  boards[3].object.visible = false;
  assert.deepEqual(shown(), [4, 1, 4]);
  const at = new THREE.Vector3(), m = new THREE.Matrix4();
  planks.whole.getMatrixAt(0, m);
  assert.deepEqual(at.setFromMatrixPosition(m).toArray(), [1, 2, 3]);
  planks.nails.getMatrixAt(1, m);
  assert.ok(at.setFromMatrixPosition(m).distanceTo(boards[0].nailPos(1)) < 1e-6, 'a nail is drawn where a hammer finds it');
  for (const b of boards) { b.setNails(null); b.repair(); b.object.visible = false; }
  assert.deepEqual(shown(), [0, 0, 0]);
});
