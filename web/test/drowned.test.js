// The drowned on the bed of the lake: where they are, and what they do when you swim among them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { game, V, DT } from './whole.js';
import { KINDS, placeDrowned } from '../src/levels/drowned.js';
import { WATER, DOCK, onDock, bedAt, fromBank, hasDock } from '../src/levels/lake-layout.js';

const { hypot, atan2, abs, PI } = Math;
const seconds = (s) => Math.round(s / DT);
const off = (a, b) => abs(((a - b + PI) % (2 * PI) + 2 * PI) % (2 * PI) - PI);

test('they stand all along the bottom, thickest off the end of the dock, and never out of the water', () => {
  for (const seed of [1, 5, 77, 4242]) {
    const all = placeDrowned(seed), [dx, dz] = onDock(DOCK.to);
    assert.deepEqual(all, placeDrowned(seed), 'the same ones for everybody in a match');
    assert.equal(all.length, 74);
    for (const o of all) {
      assert.ok(fromBank(o.x, o.z) > 1 && !hasDock(o.x, o.z, 0.5) && abs(o.y - bedAt(o.x, o.z)) < 1e-9);
      assert.ok(o.chain > 0.2 && o.y + 0.2 + o.chain + KINDS[o.kind].tall * o.size < WATER - 0.4, 'their heads are under it');
    }
    for (let i = 0; i < all.length; i++) for (let k = 0; k < i; k++) assert.ok(hypot(all[i].x - all[k].x, all[i].z - all[k].z) > 2.2, 'no two in each other');
    assert.ok(all.filter((o) => hypot(o.x - dx, o.z - dz) < 12).length > 8, 'plenty of them where you would fall in');
    for (const kind of Object.keys(KINDS)) assert.ok(all.some((o) => o.kind === kind));
    assert.ok(all.some((o) => WATER - (o.y + 0.2 + o.chain + KINDS[o.kind].tall) < 1.4), 'and some just under your feet');
  }
});

test('the models are what the code says they are', () => {
  for (const [kind, one] of Object.entries(KINDS)) {
    const gltf = JSON.parse(readFileSync(new URL(`../assets/props/drowned_${kind}.json`, import.meta.url))), { attributes, indices } = gltf.meshes[0].primitives[0], at = gltf.accessors[attributes.POSITION];
    assert.ok(attributes._BEND !== undefined && attributes.COLOR_0 !== undefined && gltf.accessors[attributes._BEND].count === at.count);
    assert.ok(gltf.accessors[indices].count / 3 < 1800, 'few enough triangles');
    assert.ok(at.max[1] >= one.tall - 0.03 && (kind === 'bride' || at.max[1] < one.tall + 0.03) && at.min[1] > -0.2, `${kind}: ${at.max[1]}`);
    assert.ok(one.neck[1] < one.head[1] && one.head[1] < one.tall);
  }
});

test('one you do not look at turns to face you, and the head of one you do look at comes round', async () => {
  const g = await game({ seed: 5 });
  g.quiet('midnight');
  const { drowned } = g.level.lake, one = drowned.all.filter((o) => o.dist).sort((a, b) => a.y - b.y)[0], eye = V(one.at.x + 2.6, one.at.y + 1.4, one.at.z);
  g.level.swim.update = () => {}; // (you'd be out of breath)
  const look = (away) => { g.player.headPos.copy(eye); g.player.headDir.set(away ? 1 : -1, 0, 0); };
  const face = atan2(eye.x - one.at.x, eye.z - one.at.z);
  one.turn = face + 2.5;
  for (let i = 0; i < seconds(5); i++) { look(true); drowned.update(DT); }
  assert.ok(off(one.turn, atan2(eye.x - one.at.x, eye.z - one.at.z)) < 0.1, 'it has turned round while your back was to it');
  one.turn = face + 1; one.head = 0; one.seen = 0;
  for (let i = 0; i < seconds(0.8); i++) { look(false); drowned.update(DT); }
  assert.ok(abs(one.head) < 0.01, 'it hangs there while you look at it');
  for (let i = 0; i < seconds(5); i++) { look(false); drowned.update(DT); }
  assert.ok(off(one.turn, face + 1) < 0.01 && one.head < -0.8, `and then its head is turned to you: ${one.head}`);
  // Brush against it, and it swings away and rattles.
  g.heard.length = 0;
  for (let i = 0; i < seconds(0.6); i++) { look(false); g.player.hands[0].position.set(one.at.x + 0.2, one.at.y + 1, one.at.z); drowned.update(DT); }
  assert.ok(one.push.x < -0.02 && g.heard.includes('under_chain'), `${one.push.x}`);
  g.player.hands[0].position.set(0, 0, 0);
  for (let i = 0; i < seconds(9); i++) { look(false); drowned.update(DT); }
  assert.ok(one.push.length() < 0.06, 'and comes to rest again');
});

test('what has you by the ankle is the nearest of them, and it goes back where it was when you are free', async () => {
  const g = await game({ seed: 5 });
  g.quiet('day');
  const { lake: { drowned }, swim } = g.level, [x, z] = onDock(17, 1), eye = V(x, WATER - 0.5, z);
  swim.update = () => {};
  const go = (s) => { for (let i = 0; i < seconds(s); i++) { g.player.headPos.copy(eye); g.player.headDir.set(0, 0, 1); drowned.update(DT); } };
  go(0.2);
  assert.equal(drowned.holds, null);
  const one = drowned.close[0], was = one.at.clone();
  swim.held = { t: 0, kicks: 3, felt: 0 };
  go(1);
  assert.equal(drowned.holds, one);
  const top = one.at.y + one.tall;
  assert.ok(hypot(one.at.x - x, one.at.z - z) < 0.6 && eye.y - top > 0.6 && eye.y - top < 1.1, 'it is right under you, and looks up');
  assert.ok(one.nod > 0.5);
  swim.held = null;
  go(4);
  assert.ok(drowned.holds === null && one.at.distanceTo(was) < 0.6, 'then it sinks back');
  // Far from the water nobody minds them.
  g.player.headPos.set(0, 1.6, 0);
  drowned.update(DT);
  assert.equal(drowned.close.length, 0);
});
