// The hidden attic: its trapdoor, that you'd take for the ceiling, and getting up there.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { game, V, DT } from './whole.js';
import { ATTIC, HATCH, H } from '../src/levels/cabin-build.js';
import { overHatch } from '../src/levels/attic.js';
import { xform } from '../src/levels/build.js';
import * as PS1 from '../src/ps1.js';
import { packPose, unpackPose } from '../src/net/codec.js';

const HINGE = H + HATCH.thick, UPRIGHT = Math.PI / 2, OPEN = 3.1;
const { sin, cos, abs, PI } = Math;
const gap = () => PS1.uniforms.uHatch.value.toArray();

/** Standing on something under the trapdoor, your eyes 0.45 m below the ceiling. */
async function under(opts) {
  const g = await game(opts), { level } = g, { hatch } = level.attic;
  g.quiet();
  const perch = level.solidBox([0.5, 0.1, 0.5], xform([0, H - 1.1, 0.8]));
  const stand = (at = V(0, H - 0.45, 0.8)) => { g.stand(at); g.step(10); };
  stand();
  /** A spot on that side of it, `up` round its hinge and `out` from it. */
  const arc = (side, up, out = 0.3, z = -0.1) => V(side * (HATCH.x - out * cos(up)), HINGE + out * sin(up), z);
  /** That hand pushes one leaf up from below, that far round. */
  const push = (to, { side = 1, name = 'right', frames = 60 } = {}) => {
    g.reach(name, V(side * 0.15, H - 0.12, -0.1), 20);
    g.step(frames, (i) => { g.palm(name, arc(side, -0.3 + (to + 0.3) * i / frames)); });
  };
  /** And back down, out of its way. */
  const back = (name = 'right', side = 1) => { g.reach(name, V(side * 0.05, H - 0.35, 0.3), 24); g.reach(name, V(side * 0.3, H - 0.8, 0.5), 16); };
  return { ...g, hatch, perch, stand, arc, push, back };
}

test('shut, the trapdoor is just some of the ceiling', async () => {
  const { level, hatch, player, step, stand } = await under(), boards = HATCH.leaves.flat(), [px0, px1, pz0, pz1] = HATCH.pit;
  step(30);
  assert.equal(hatch.open, 0);
  assert.deepEqual(gap(), [0, 0, 0, 0], 'no light comes through');
  assert.ok(!level.attic.group.visible, 'and nothing of the attic can be seen');
  // Its boards are as wide as those of the ceiling, begin where those begin, and lie in the same plane.
  for (const [x0, x1, z0, z1] of boards) {
    assert.ok(abs(x1 - x0 - 0.2) < 1e-9 && abs(x0 / 0.2 - Math.round(x0 / 0.2)) < 1e-9, `a board from ${x0} to ${x1}`);
    assert.ok(x0 >= px0 && x1 <= px1 && z0 > pz0 && z1 < pz1);
  }
  // Wherever you put a hand up, there's ceiling, at the same height, with no gap in it.
  const at = V();
  for (let x = px0 + 0.03; x < px1; x += 0.045) for (let z = pz0 + 0.03; z < pz1; z += 0.045) {
    if ([-1, 1].some((k) => abs(x - k) < 0.14)) continue; // (a beam)
    const hit = level.world.sphereCast(at.set(x, H - 0.3, z), 0.01, V(0, 1, 0), 1, true);
    assert.ok(hit && abs(hit.distance - 0.29) < 2e-3, `at ${x.toFixed(2)}, ${z.toFixed(2)}: ${hit?.distance}`);
  }
  // And there's nothing to tell you but a note, when you have an empty hand on it.
  assert.ok(!hatch.label.visible);
  stand(V(2, H - 0.45, 2));
  assert.ok(!hatch.label.visible && !player.hands.some((h) => h.fixture));
});

test('you push it up with your hand, and more than upright it falls open', async () => {
  const { level, hatch, player, push, back, step, heard } = await under();
  push(1);
  assert.ok(hatch.open > 1 && hatch.open < 1.45, `it goes up with your hand: ${hatch.open.toFixed(2)}`);
  assert.ok(heard.includes('hatch_open') && !heard.includes('hatch_slam'));
  assert.ok(gap()[1] > 0.1 && gap()[0] === -gap()[1], 'light falls through the gap');
  assert.ok(level.attic.group.visible);
  assert.ok(!player.right.loco.isTouching, 'nothing holds your hand');
  // Out from under it: shut it falls.
  back();
  const n = step(200, () => hatch.open === 0);
  assert.ok(n < 100, `it falls shut in ${(n * DT).toFixed(2)} s`);
  assert.ok(heard.includes('hatch_shut'));
  assert.deepEqual(gap(), [0, 0, 0, 0]);
  // All the way.
  push(1.75, { frames: 70 });
  step(100, () => hatch.open === OPEN);
  assert.equal(hatch.open, OPEN);
  assert.ok(heard.includes('hatch_slam'));
  back();
  step(72);
  assert.equal(hatch.open, OPEN, 'and it stays open');
});

test('it never shuts on your hands, your arm or your head', async () => {
  const { hatch, player, push, back, step, stand } = await under();
  // A hand left under it.
  push(0.9);
  step(100);
  assert.ok(hatch.open > 0.7, `it lies on your hand: ${hatch.open.toFixed(2)}`);
  // Up through it: open, then with your head in the attic and nobody holding it.
  push(1.8, { frames: 70 });
  step(100);
  assert.equal(hatch.open, OPEN);
  back();
  const eyes = V(0, HINGE + 0.25, 0.3);
  stand(eyes);
  // (Your body is through the opening, standing on what's under it.)
  player.loco.root.y += eyes.y - player.headPos.y;
  assert.ok(player.headPos.y > HINGE, 'your head is up in it');
  hatch.open = 1.2;
  hatch.moved = -9;
  hatch._place();
  let least = 9;
  step(20, () => { player.loco.velocity.set(0, 0, 0); player.loco.root.y += eyes.y - player.headPos.y; least = Math.min(least, hatch.open); });
  assert.ok(least > 0.5, `it leans on you: ${least.toFixed(2)}`);
  assert.ok(hatch.props && hatch.mine > 0.5, 'and everybody hears of that');
});

test('its edge can be taken hold of, from above, and pulled shut', async () => {
  const { level, hatch, player, step, stand, reach, squeeze, palm, heard } = await under();
  hatch._swing(OPEN);
  hatch.moved = -9;
  // Lying in the attic beside it.
  const eyes = V(1.45, ATTIC.floor + 0.62, -0.1);
  stand(eyes);
  step(60);
  assert.ok(level.attic.holds(player.headPos), `you are up there: ${player.headPos.toArray().map((v) => v.toFixed(2))}`);
  assert.ok(abs(player.headPos.y - ATTIC.floor - 0.6) < 0.05, 'on its floor');
  const leaf = hatch.leaves[1], edge = hatch._edge(leaf, 0.1);
  reach('left', V(edge.x, edge.y + 0.12, edge.z), 20);
  reach('left', V(edge.x, edge.y + 0.055, edge.z), 10);
  squeeze('left');
  assert.ok(player.left.fixture?.part === hatch, `you have hold of it: ${player.left.position.distanceTo(hatch._edge(leaf, 0.1)).toFixed(3)}`);
  const from = V().copy(player.left.position);
  step(70, (i) => {
    const up = OPEN - (OPEN - 1.2) * i / 70, out = 0.42;
    palm('left', V(HATCH.x - out * cos(up), HINGE + out * sin(up), from.z));
  });
  assert.ok(hatch.open < UPRIGHT, `past upright: ${hatch.open.toFixed(2)}`);
  squeeze('left', false);
  reach('left', V(0.9, HINGE + 0.55, 0), 20);
  step(150, () => hatch.open === 0);
  assert.equal(hatch.open, 0);
  assert.ok(heard.includes('hatch_shut'));
  assert.ok(player.headPos.y > ATTIC.floor + 0.4, 'and you are still up there');
  // Shut you can lie on it.
  stand(V(0, HINGE + 0.75, 0));
  step(72);
  assert.ok(player.headPos.y > HINGE + 0.5, `it bears you: ${player.headPos.y.toFixed(2)}`);
});

test('left open it shuts itself, once nobody is near', async () => {
  const { hatch, step, stand, player } = await under();
  hatch._swing(OPEN);
  step(72 * 12);
  assert.equal(hatch.open, OPEN, 'not with you under it');
  stand(V(3.4, 0.7, 2));
  assert.ok(player.headPos.y < 1);
  step(72 * 8);
  assert.equal(hatch.open, OPEN);
  const n = step(72 * 8, () => hatch.open === 0);
  assert.ok(n < 72 * 6, 'slowly, by itself');
});

test('the attic has a floor of its own, and what lies on the trapdoor falls when it opens', async () => {
  const { level, hatch, step } = await under();
  assert.equal(level.groundAt(1.4, 1.5, 3.6), ATTIC.floor);
  assert.equal(level.groundAt(0.1, 0, 3.6), HINGE);
  assert.ok(level.groundAt(1.4, 1.5, 1) < 0.2, 'but the room under it has its own');
  const it = level.items.find((i) => i.kind === 'board' && !i.slot && i.resting) ?? level.items[0];
  it.object.position.set(0.1, HINGE + 0.03, -0.1);
  it.object.quaternion.setFromAxisAngle(V(0, 1, 0), PI / 2); // (across it, it would stay lying there)
  it.resting = false;
  it.velocity?.set(0, 0, 0);
  step(60);
  assert.ok(it.object.position.y > H, 'it lies on it');
  hatch._swing(1.7); // (it falls open)
  step(90);
  assert.ok(it.object.position.y < 1, `down it comes: ${it.object.position.y.toFixed(2)}`);
  assert.ok(overHatch(0.1, 0) && !overHatch(1, 0));
});

test('everyone else sees it move', async () => {
  const a = await under(), b = await under(), still = { pos: V(), quat: new THREE.Quaternion(), grip: 0, trigger: 0 };
  const pose = ({ level }) => unpackPose(packPose({ t: 1, lv: 'cabin:1', head: still, left: still, right: still, voice: 0, workings: level.workings.flatMap((w, i) => (w.mine === null ? [] : [[i, w.mine]])) })).workings;
  const i = a.level.workings.indexOf(a.hatch);
  b.ctx.net = { working: (k) => pose(a).find(([n]) => n === k)?.[1] ?? null, leverPull: () => 0, doorShove: () => 0, torchOf: () => 0, remotes: { touchedBy: () => null }, allHeads: () => [{ id: b.player.id, pos: b.player.headPos, dir: b.player.headDir, me: true }], privately: (fn) => fn(), bannerFor() {} };
  a.reach('right', V(0.15, H - 0.12, -0.1), 20);
  a.step(70, (k) => { a.palm('right', a.arc(1, -0.3 + 2.1 * k / 70)); b.step(1); });
  assert.equal(pose(a)[0]?.[0], i);
  a.step(100, () => { b.step(1); });
  assert.equal(a.hatch.open, OPEN);
  assert.ok(abs(b.hatch.open - OPEN) < 0.02, `theirs falls open too: ${b.hatch.open.toFixed(2)}`);
  assert.ok(b.heard.includes('hatch_open') && b.heard.includes('hatch_slam'), 'and they hear it');
  assert.equal(b.hatch.mine, null);
});
