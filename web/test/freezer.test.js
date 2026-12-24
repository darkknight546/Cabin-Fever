// The freezer in the cellar: its lid, in your hand and on somebody else's screen, and the fish in it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { game, V, DT } from './whole.js';
import { CELLAR } from '../src/levels/cellar.js';
import { CHEST, HINGE, OPENS, STAYS } from '../src/levels/freezer.js';
import { KINDS } from '../src/game/fish.js';
import { packPose, unpackPose } from '../src/net/codec.js';

const AT_IT = -Math.PI / 2; // facing it
const { sin, cos, abs, max, PI } = Math;

/** In the cellar, in front of the freezer. */
async function cellar(opts) {
  const g = await game(opts), { level } = g, fz = level.freezer;
  g.quiet();
  const front = () => { g.stand(V(CELLAR.x1 - 1.15, CELLAR.floor + 0.62, -2.88), AT_IT); g.step(20); };
  front();
  /** A spot round its hinge: that far up, and that far out, a bit along it. */
  const arc = (up, out = 0.72, x = 0) => fz.world(x, HINGE[0] + out * sin(up), HINGE[1] + out * cos(up));
  /** One hand takes hold of the edge, moves it up to here, and lets go. */
  const lift = (to, { x = 0, name = 'right', frames = 60, keep = false } = {}) => {
    g.reach(name, arc(fz.open + 0.04, 0.73, x), 24);
    g.squeeze(name);
    const from = fz.open, held = !!g.player[name].fixture;
    g.step(frames, (i) => { g.palm(name, arc(from + (to - from) * i / frames + 0.04, 0.73, x)); });
    if (!keep) g.squeeze(name, false);
    return held;
  };
  /** That hand up, out from over the freezer, and down in front of you: is it free, and where you have it? */
  const away = (name) => {
    const p = fz.local(g.player[name].position, V());
    for (const at of [[p.x, 1, max(p.z, 0.3)], [p.x, 1, 1], [p.x, 0.35, 1]]) g.reach(name, fz.world(...at), 16);
    return !g.player[name].loco.isTouching && g.player[name].position.distanceTo(fz.world(p.x, 0.35, 1)) < 0.03;
  };
  /** One of the fish, in that hand. */
  const fish = (name, species, look = 15) => {
    const f = level.fish.land(species, look), h = g.player[name];
    f.object.position.copy(h.position);
    f.object.quaternion.setFromAxisAngle(V(0, 1, 0), AT_IT + PI / 2);
    g.squeeze(name);
    assert.ok(h.held === f, 'it is in your hand');
    return f;
  };
  return { ...g, fz, front, arc, lift, away, fish };
}

test('you lift its lid by the edge with your own hand, and high enough it stays up', async () => {
  const { fz, level, player, step, lift, heard } = await cellar(), cold = level.lamps[0].light;
  step(30);
  assert.equal(fz.open, 0);
  assert.ok(cold.position.y > 1, 'its light is off');
  assert.ok(lift(1.35), 'you have hold of it');
  assert.ok(abs(fz.open - 1.35) < 0.12, `as far as you lifted it: ${fz.open.toFixed(2)}`);
  step(144);
  assert.ok(fz.open > STAYS && fz.open >= 1.29, 'and there it stays');
  assert.ok(heard.includes('freezer_open') && !heard.includes('freezer_shut'));
  assert.ok(cold.position.y < CELLAR.floor + 1.2 && cold.intensity > 0.3, 'light comes out of it');
  level.director.powerOn = false;
  step(2);
  assert.ok(cold.position.y > 1 || cold.intensity === 0, 'but not without power');
  assert.ok(!player.right.fixture);
});

test('not high enough and it falls shut, but never on your hands', async () => {
  const g = await cellar(), { fz, player, step, lift, reach, away, heard } = g;
  lift(0.7);
  step(30);
  assert.ok(fz.open > 0.6, 'it lies on the hand you had it with');
  away('right');
  const fell = step(144, () => fz.open === 0);
  assert.ok(fell < 72, `then it falls shut, in ${(fell * DT).toFixed(2)} s`);
  assert.ok(heard.includes('freezer_shut'));
  // Held up with one hand while the other is in it. And then you let go.
  const spot = fz.world(-0.3, 0.3, 0.4);
  lift(0.8, { x: 0.2, keep: true });
  for (const at of [[-0.3, 0.65, 0.85], [-0.3, 0.62, 0.5]]) reach('left', fz.world(...at), 16);
  reach('left', spot, 14);
  assert.ok(player.left.position.distanceTo(spot) < 0.03, 'your hand is in it');
  g.squeeze('right', false);
  away('right');
  step(144);
  assert.ok(fz.open > 0.2 && fz.open < 0.8, `it lies on your arm: ${fz.open.toFixed(2)}`);
  assert.ok(player.left.position.distanceTo(spot) < 0.03, 'and your hand is where you have it');
  reach('left', fz.world(-0.3, 0.6, 0.6), 20);
  away('left');
  step(144, () => fz.open === 0);
  assert.equal(fz.open, 0);
});

test('the flat of a hand shuts it, and shut you can lean on it', async () => {
  const { fz, player, step, lift, reach, arc } = await cellar();
  lift(1.1);
  reach('right', arc(1.5, 0.66), 30);
  reach('right', arc(0.1, 0.66), 50);
  step(100);
  assert.equal(fz.open, 0);
  const y = player.right.position.y;
  reach('right', fz.world(0, 0.3, 0.45), 20);
  assert.ok(player.right.position.y > CELLAR.floor + CHEST.rim + 0.1 && player.right.position.y <= y + 0.05, 'your hand stops on the lid');
});

test('a fish you put in is still there in the morning, one on the floor is not', async () => {
  const { fz, level, player, step, lift, away, fish, reach, squeeze, front, quiet } = await cellar();
  lift(1.4);
  const kept = fish('right', 0);
  reach('right', fz.world(0.1, 0.62, 0.8), 20);
  reach('right', fz.world(0.1, 0.4, 0.42), 16);
  squeeze('right', false);
  step(30);
  assert.ok(kept.place === fz.inside, 'it is in the freezer');
  assert.ok(fz.holds(kept.object.position), `it lies in there: ${fz.local(kept.object.position).toArray().map((v) => v.toFixed(2))}`);
  assert.ok(abs(fz.local(kept.object.position).y - CHEST.floor - kept.restHeight) < 0.01, 'on the ice');
  reach('right', fz.world(0.1, 0.62, 0.95), 20);
  const left = fish('left', 3);
  reach('left', fz.world(-0.3, 0.3, 1.1), 10);
  squeeze('left', false);
  step(100);
  assert.ok(!left.place);
  assert.ok(left.object.position.y < CELLAR.floor + 0.2, 'that one is on the floor');
  // Shut: out of sight, and out of your reach through the lid.
  away('right');
  lift(0.2);
  away('right');
  step(60);
  assert.equal(fz.open, 0);
  assert.ok(kept.shut && !kept.body.visible);
  player.right.position.copy(kept.object.position);
  player._grab(player.right);
  assert.ok(!player.right.held, 'nobody takes it through the lid');
  level.restock();
  step(5);
  assert.ok(kept.caught && !left.caught, 'overnight');
  // And you can have it out again.
  front();
  quiet();
  lift(1.4);
  assert.ok(!kept.shut && kept.body.visible);
  reach('right', fz.world(0.1, 0.75, 0.5), 20);
  reach('right', V(0, 0.06, 0).add(kept.object.position), 20);
  squeeze('right');
  assert.ok(player.right.held === kept, 'it is in your hand again');
  step(3);
  assert.ok(!kept.place);
});

test('as many go in as there is room for, piled up, and what was under them comes out from under them', async () => {
  const { fz, level, step } = await cellar(), rnd = ((s) => () => (s = (s * 16807) % 2147483647) / 2147483647)(7), all = [];
  fz._swing(OPENS);
  for (let i = 0; i < level.fish.all.length; i++) {
    const f = level.fish.land(Math.floor(rnd() * KINDS.length), Math.floor(rnd() * 16));
    f.object.position.copy(fz.world((rnd() - 0.5) * 1.5, 0.45, 0.1 + 0.55 * rnd()));
    f.object.rotation.set(0, rnd() * 6, 0);
    all.push([f, level.fish.putDown(f, false)]);
  }
  const inside = all.filter(([, ok]) => ok).map(([f]) => f), out = all.filter(([, ok]) => !ok);
  assert.ok(inside.length >= 8, `${inside.length} of them`);
  const check = (when) => {
    for (const f of inside) {
      const p = fz.local(f.object.position, V()), s = fz._size(f);
      assert.ok(p.y - s.t / 2 > CHEST.floor - 0.01 && p.y + s.t / 2 < CHEST.rim, `${when}: ${KINDS[f.species].id} at ${p.y.toFixed(2)}`);
      assert.ok(abs(p.x) + s.l < CHEST.x + 0.06 && p.z - s.w > 0 && p.z + s.w < CHEST.deep, `${when}: ${KINDS[f.species].id} is inside its walls`);
    }
  };
  check('put in');
  for (const [f] of out) assert.ok(!f.place && fz.local(f.object.position, V()).z > CHEST.deep, 'the rest are in front of it');
  step(72);
  check('a second later');
  const low = inside.reduce((a, f) => (f.object.position.y < a.object.position.y ? f : a)), high = () => inside.filter((f) => f !== low).map((f) => f.object.position.y).sort().at(-1), was = high();
  low.heldBy = 'left';
  low.object.position.y += 1;
  level.fish.update();
  inside.splice(inside.indexOf(low), 1);
  step(100);
  assert.ok(high() <= was + 1e-6);
  check('one taken out from under them');
  for (const f of inside) assert.ok(f.place === fz.inside);
});

test('nothing in the cellar holds on to your hands', async () => {
  const { fz, player, reach, away, front } = await cellar(), rnd = ((s) => () => (s = (s * 16807) % 2147483647) / 2147483647)(11);
  for (const open of [0, 0.4, 1.2, OPENS]) for (let k = 0; k < 14; k++) {
    front();
    fz.open = open;
    fz.moved = open ? fz.time : -9;
    fz._place();
    // Somewhere about the freezer or into it, and back.
    const h = player.right, to = fz.world((rnd() - 0.5) * 1.9, rnd() * 1.1, 0.05 + rnd() * 0.8);
    reach('right', to, 40);
    assert.ok(away('right'), `lid at ${open}, out to ${fz.local(to, V()).toArray().map((v) => v.toFixed(2))}: your hand is at ${fz.local(h.position, V()).toArray().map((v) => v.toFixed(2))}`);
  }
});

test('everyone else sees the lid move', async () => {
  const a = await cellar(), b = await cellar(), still = { pos: V(), quat: new THREE.Quaternion(), grip: 0, trigger: 0 };
  const pose = ({ level }) => unpackPose(packPose({ t: 1, lv: 'cabin:1', head: still, left: still, right: still, voice: 0, workings: level.workings.flatMap((w, i) => (w.mine === null ? [] : [[i, w.mine]])) })).workings;
  const i = a.level.workings.indexOf(a.fz);
  assert.deepEqual(pose(a), [], 'nobody is at it');
  b.ctx.net = { working: (k) => pose(a).find(([n]) => n === k)?.[1] ?? null, leverPull: () => 0, doorShove: () => 0, torchOf: () => 0, remotes: { touchedBy: () => null }, allHeads: () => [{ id: b.player.id, pos: b.player.headPos, dir: b.player.headDir, me: true }], privately: (fn) => fn(), bannerFor() {} };
  a.reach('right', a.arc(0.04, 0.73), 24);
  a.squeeze('right');
  a.step(60, (k) => { a.palm('right', a.arc(1.3 * k / 60 + 0.04, 0.73)); b.step(1); });
  assert.equal(pose(a)[0]?.[0], i);
  assert.ok(abs(a.fz.open - b.fz.open) < 0.08, `${a.fz.open.toFixed(2)} and ${b.fz.open.toFixed(2)}`);
  a.squeeze('right', false);
  a.step(72);
  b.step(72);
  assert.deepEqual(pose(a), []);
  assert.ok(abs(a.fz.open - b.fz.open) < 0.08, 'and it stays there');
  assert.equal(b.fz.mine, null, 'without sending it back');
  // Whoever comes later has it from the host's game.
  b.step(72 * 3);
  b.fz.settle(0.5);
  assert.equal(b.fz.open, 0.5);
});

test('the model is as the game takes it to be', () => {
  const { nodes, materials } = JSON.parse(fs.readFileSync(new URL('../assets/props/freezer.json', import.meta.url), 'utf8')), set = new Map(nodes.map((n) => [n.name, n]));
  for (const name of ['Chest', 'SoftChest', 'Lid', 'Handle', 'Bulb', 'Pilot', 'NoteSpot']) assert.ok(set.has(name), name);
  set.get('Lid').translation.forEach((v, i) => assert.ok(abs(v - [0, ...HINGE][i]) < 0.002, `the hinge is at ${set.get('Lid').translation}`));
  assert.ok(materials.some((m) => m.name === 'pilot'));
});
