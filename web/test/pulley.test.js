// The stone in the middle of the cabin and the pulley over it: the rope in your hands, the tray through the
// trapdoor, and what becomes of a fish that you send up to them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { game, V, DT } from './whole.js';
import { ATTIC, FLOOR, HATCH, H } from '../src/levels/cabin-build.js';
import { AT, TOP, STONE, MAST, CLEATS, GEAR, LIFTS, SNATCH, leansAt } from '../src/levels/pulley.js';
import { overHatch } from '../src/levels/attic.js';
import { packPose, unpackPose } from '../src/net/codec.js';
import { cabinSnapshot, CabinMirror } from '../src/net/cabin-sync.js';

const ROPE = V(AT.x + 0.86, 0, AT.z + 0.013), BY_IT = V(1.3, FLOOR + 0.62, 0.42), TO_IT = 0.75; // the strand you pull, where you stand for it, and which way you look there
const { abs, max } = Math;

/** In the cabin, beside the rope. */
async function cabin(opts) {
  const g = await game(opts), { level, player } = g, { pulley } = level, { hatch } = level.attic;
  g.quiet();
  const beside = () => { g.stand(BY_IT, TO_IT); g.step(10); };
  beside();
  const rope = (y) => V(ROPE.x, y, ROPE.z);
  /** One hand takes the rope up there, pulls it down to here, and lets go. */
  const haul = (name = 'right', { from = 1.35, to = 0.4, frames = 36, keep = false, until = null } = {}) => {
    g.reach(name, rope(from), 16);
    g.squeeze(name);
    const held = player[name].fixture?.part === pulley;
    g.step(frames, (i) => { g.palm(name, rope(from + (to - from) * i / frames)); return until?.(); });
    if (!keep) g.squeeze(name, false);
    return held;
  };
  /** One of the fish, on the tray. */
  const lay = (species = 0) => {
    const f = level.fish.land(species, 15);
    f.object.position.set(AT.x, AT.y + TOP + 0.12, AT.z);
    f.heldBy = null;
    assert.ok(level.fish.putDown(f), 'the tray takes it');
    return f;
  };
  return { ...g, pulley, hatch, beside, rope, haul, lay };
}
/** Up it goes, hand over hand, till that has happened. */
const hoist = (g, done, most = 12) => {
  for (let i = 0; i < most && !done(); i++) g.haul(i % 2 ? 'left' : 'right', { until: done });
  return done();
};
/** Around noon on that day of the long game. */
const noon = (g) => { g.director.clock.skipTo('day'); g.director.clock.timeInPhase = 100; };

test('hand over hand you pull the tray up, and let go it sinks down again', async () => {
  const g = await cabin(), { pulley, haul, step, heard, player } = g;
  step(30);
  assert.equal(pulley.open, 0);
  assert.ok(haul('right'), 'you have hold of the rope');
  const once = pulley.open;
  assert.ok(abs(once - 0.95 * GEAR) < 0.12, `up it goes as far as the rope came down: ${once.toFixed(2)}`);
  assert.ok(haul('left'));
  assert.ok(pulley.open > once + 0.8 && pulley.open < LIFTS, `and on, from where it was: ${pulley.open.toFixed(2)}`);
  assert.ok(heard.filter((s) => s === 'rope_pull').length > 3);
  assert.ok(!player.hands.some((h) => h.fixture || h.loco.isTouching));
  // Let go of, it hangs a moment, then it goes down by itself, slowly.
  const high = pulley.open;
  step(20);
  assert.ok(pulley.open > high - 0.1);
  const n = step(72 * 20, () => pulley.open === 0);
  assert.ok(n * DT > high / 0.3 && n * DT < high / 0.2, `down after ${(n * DT).toFixed(1)} s`);
  assert.ok(heard.includes('tray_down'));
});

test('it goes as high as the attic, pushes the trapdoor open, and that shuts behind it', async () => {
  const g = await cabin(), { pulley, hatch, step, player, level } = g;
  assert.ok(hoist(g, () => pulley.open === LIFTS), `it only got to ${pulley.open.toFixed(2)}`);
  assert.ok(AT.y + TOP + pulley.open > ATTIC.floor - 0.02, 'the tray is up there');
  assert.ok(hatch.open > 0.9 && hatch.open < Math.PI / 2, `the trapdoor leans on it: ${hatch.open.toFixed(2)}`);
  assert.ok(level.attic.group.visible);
  // One hand keeps it there.
  g.haul('right', { from: 1.3, to: 0.9, keep: true });
  step(200);
  assert.equal(pulley.open, LIFTS);
  assert.ok(player.right.fixture?.part === pulley);
  // Up with that hand, and it comes down on the rope.
  step(60, (i) => { g.palm('right', g.rope(0.9 + 0.5 * i / 60)); });
  assert.ok(pulley.open < LIFTS - 0.5 * GEAR + 0.1 && pulley.open > 1.6, `let down: ${pulley.open.toFixed(2)}`);
  g.squeeze('right', false);
  step(72 * 20, () => pulley.open === 0);
  assert.equal(pulley.open, 0);
  assert.equal(hatch.open, 0, 'shut again');
  assert.ok(level.pulley.stands.enabled);
});

test('nothing on the rope goes through the trapdoor or the ceiling', async () => {
  // Every spot of the tray, its chains and its ring, against the leaf as far open as they hold it.
  const HINGE = H + HATCH.thick, { cos, sin } = Math;
  for (let lift = 1.7; lift < 2.7; lift += 0.01) {
    const open = leansAt(lift), up = AT.y + TOP + lift;
    const chain = Array.from({ length: 40 }, (_, i) => [0.03 + 0.188 * i / 39, up + 0.49 - 0.455 * i / 39]);
    for (const [half, y] of [[0.23, up], [0.23, up + 0.035], ...chain, [0.041, up + 0.56]]) {
      if (y < H - 0.001 || HATCH.x - half <= 0) continue;
      // The leaf is a plate from its hinge at (HATCH.x, HINGE) inwards, HATCH.thick thick on the side below.
      const dx = HATCH.x - half, dy = y - HINGE, along = dx * cos(open) + dy * sin(open), off = dy * cos(open) - dx * sin(open);
      assert.ok(along > HATCH.x || off < -HATCH.thick + 1e-3 || off > 0.013, `lifted ${lift.toFixed(2)}, open ${open.toFixed(2)}: a point ${half} out is ${off.toFixed(3)} from it`);
    }
  }
  // And the opening is wide and long enough for the tray.
  for (const x of [-0.23, -0.1, 0.1, 0.23]) for (const z of [-0.42, 0, 0.42]) assert.ok(overHatch(AT.x + x, AT.z + z), `${x}, ${z}`);
});

test('a fish goes up with the tray and comes down with it, while nobody up there is hungry', async () => {
  for (const [night, scale, phase] of [[2, 1, 'day'], [3, 0.5, 'day'], [3, 1, 'midnight']]) {
    const g = await cabin({ night }), { pulley, lay, step, director, level } = g, what = `night ${night}, ${scale === 1 ? 'long' : 'short'}, ${phase}`;
    director.clock.lengthScale = scale;
    director.clock.skipTo(phase);
    g.quiet();
    director.clock.timeInPhase = 1;
    assert.ok(!level.spiders.hungry, what);
    const fish = lay();
    assert.ok(pulley.load === fish);
    pulley.open = LIFTS - 0.3;
    pulley.touched = pulley.time;
    g.haul('right', { from: 1.3, to: 0.6, keep: true });
    assert.equal(pulley.open, LIFTS);
    assert.ok(abs(fish.object.position.y - (AT.y + TOP + LIFTS + 0.008 + fish.restHeight)) < 1e-6, 'it lies on the tray');
    step(72);
    assert.ok(pulley.taken === null && fish.caught, `${what}: nothing takes it`);
    g.squeeze('right', false);
    step(72 * 12, () => pulley.open === 0);
    assert.equal(pulley.open, 0);
    assert.ok(fish.caught && fish.object.visible && fish.object.position.y < AT.y + TOP + 0.2, `${what}: it's back`);
  }
});

test('from day 3 of the long game it is taken: the rope is torn from your hands, and the tray comes back empty', async () => {
  const g = await cabin({ night: 3 }), { pulley, hatch, lay, step, player, level, heard, told } = g;
  noon(g);
  assert.ok(level.spiders.hungry);
  const fish = lay(2);
  step(1);
  told.length = 0;
  assert.ok(hoist(g, () => pulley.taken !== null), 'it is taken');
  // (That happened with a hand on the rope, which it let go of.)
  assert.ok(!player.hands.some((h) => h.fixture));
  assert.ok(pulley.open <= LIFTS + 0.1);
  // Up and out of sight, and the trapdoor shuts under it.
  step(Math.ceil((SNATCH.eaten + 0.1) / DT) - Math.floor(pulley.taken / DT));
  assert.ok(pulley.open > 3, `${pulley.open.toFixed(2)} m up`);
  assert.ok(!fish.caught && !fish.object.visible, 'nothing is left of the fish');
  assert.ok(pulley.load === null && level.spiders.fed && !level.spiders.hungry);
  step(72, () => hatch.open === 0);
  assert.equal(hatch.open, 0, 'the trapdoor is shut');
  assert.ok(!g.haul('right') && pulley.open > 3, 'the rope is not yours just now');
  // A while later it flies open and the tray comes down.
  const before = heard.length;
  step(72 * 6, () => pulley.taken !== null && pulley.taken > SNATCH.falls);
  assert.ok(hatch.open > 1.6, `open ${hatch.open.toFixed(2)}`);
  step(72 * 6, () => pulley.taken === null);
  assert.equal(pulley.open, 0);
  assert.ok(heard.slice(before).includes('tray_fall'));
  assert.ok(level.fish.all.every((f) => !f.caught));
  step(72 * 8, () => hatch.open === 0);
  assert.equal(hatch.open, 0, 'and it creaks shut');
  assert.deepEqual(told, [], 'nobody has to tell you that they have had it');
  // That's enough for today: the next one comes back.
  const second = lay();
  assert.ok(hoist(g, () => pulley.open === LIFTS));
  step(60);
  assert.ok(pulley.taken === null && second.caught);
  // Tomorrow they want another.
  level.restock();
  assert.ok(!level.spiders.fed);
});

test('the tray falls through the open trapdoor, not through its leaves', async () => {
  const g = await cabin({ night: 3 }), { pulley, hatch, lay, step } = g;
  noon(g);
  lay();
  pulley.open = LIFTS;
  pulley.snatch();
  let through = 0;
  step(72 * 7, () => {
    const y = AT.y + TOP + pulley.open;
    if (pulley.taken > SNATCH.opens && y < H + 0.6 && y > H - 0.5) { through++; assert.ok(hatch.open > 1.6, `at ${y.toFixed(2)} it's open ${hatch.open.toFixed(2)}`); }
    return pulley.taken === null;
  });
  assert.ok(through > 0);
});

test('the cleats on the post are the way up to the trapdoor, and nothing here holds on to your hands', async () => {
  const g = await cabin(), { player, level, step, palm } = g;
  // Every top of a cleat, from the side you climb: room for a hand on it.
  for (const [y, z0, z1] of CLEATS) {
    const on = V(AT.x + MAST.x[0] - 0.045, AT.y + y, AT.z + (max(z0, -0.25) + MAST.z[0]) / 2);
    const hit = level.world.sphereCast(V(on.x, on.y + 0.2, on.z), 0.05, V(0, -1, 0), 0.4, true);
    assert.ok(hit && abs(hit.distance - 0.15) < 0.01 && hit.normal.y > 0.95, `the cleat at ${y}: ${hit?.distance}`);
  }
  // A hand ball that's put anywhere round it can always get out again, in the end, by going away from it.
  const { world } = level, p = V(), out = V();
  for (let x = -0.6; x <= 1.1; x += 0.05) for (let y = 0.1; y < H - 0.1; y += 0.07) for (let z = -0.75; z <= 0.65; z += 0.05) {
    p.set(AT.x + x, y, AT.z + z);
    if (level.world.sphereCast(p, 0.05, V(0, 1, 0), 0.0001, true)) continue;
    const stuck = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]].every(([dx, dz]) => world.sphereCast(p, 0.05, out.set(dx, 0, dz), 0.5, true));
    assert.ok(!stuck || world.sphereCast(p, 0.05, V(0, 1, 0), 0.5, true) === null, `a hand at ${p.toArray().map((v) => v.toFixed(2))} is shut in`);
  }
  assert.ok(!player.right.loco.isTouching);
  step(1); palm('right', BY_IT);
});

test('everyone else sees the rope pulled and the fish ride up, and the host tells them when it is taken', async () => {
  const host = await cabin({ night: 3 }), { pulley, lay, step, level } = host;
  noon(host);
  assert.equal(pulley.mine, null);
  host.haul('right', { keep: true });
  const still = { pos: V(), quat: new THREE.Quaternion(), grip: 0, trigger: 0 };
  const sent = (open) => unpackPose(packPose({ t: 1, lv: 'cabin:1', head: still, left: still, right: still, voice: 0, workings: [[3, open]] })).workings[0][1];
  assert.ok(pulley.mine > 1 && abs(sent(pulley.mine) - pulley.open) < 0.006 && abs(sent(LIFTS) - LIFTS) < 0.006, 'as high as it goes');
  host.squeeze('right', false);
  assert.equal(level.workings[3], pulley);
  // Somebody else pulls: here it goes as high as they have it.
  const guest = await cabin({ night: 3 }), clock = { t: 1000 };
  for (let i = 0; i < 60; i++) guest.pulley.update(DT, 1.2);
  assert.ok(abs(guest.pulley.open - 1.2) < 0.01 && guest.pulley.mine === null);
  guest.pulley.open = 0;
  // The host tells what's on it, and that it was taken.
  const mirror = guest.level.mirror = new CabinMirror(guest.level, { ctx: guest.ctx, now: () => clock.t, renderTime: () => clock.t });
  const hear = () => { mirror.apply(JSON.parse(JSON.stringify(cabinSnapshot(level))), clock.t); };
  const both = (n, done = null) => step(n, (i) => { clock.t += 1000 * DT; if (i % 6 === 0) hear(); guest.level.update(DT); return done?.(); });
  step(72 * 8, () => pulley.open === 0);
  const fish = lay(), i = level.items.indexOf(fish), copy = guest.level.items[i];
  both(100);
  assert.ok(guest.pulley.load === copy && copy.look === fish.look, 'they see which fish is on it');
  pulley.open = pulley.touched = guest.pulley.open = LIFTS;
  pulley.touched = pulley.time;
  assert.equal(guest.pulley.taken, null);
  pulley.snatch();
  both(72 * 2);
  assert.ok(guest.pulley.taken !== null && guest.pulley.open > 3 && !copy.caught, 'and that it was taken');
  assert.ok(abs(guest.pulley.taken - pulley.taken) < 0.2, `at the same time: ${guest.pulley.taken} and ${pulley.taken}`);
  assert.ok(guest.level.spiders.fed && guest.hatch.open === 0);
  both(72 * 6, () => pulley.taken === null && guest.pulley.taken === null);
  assert.ok(guest.pulley.open === 0 && pulley.open === 0 && guest.pulley.load === null);
  assert.ok(guest.heard.includes('tray_fall'));
});

test('the model is as the game takes it to be', () => {
  const { nodes, meshes, accessors } = JSON.parse(fs.readFileSync(new URL('../assets/props/pulley.json', import.meta.url)));
  const named = Object.fromEntries(nodes.map((n) => [n.name, n])), near = (a, b) => assert.ok(a.every((v, i) => abs(v - b[i]) < 1e-3), `${a} is not ${b}`);
  near(named.Tray.translation, [0, TOP, 0]);
  const size = (name) => meshes[named[name].mesh].primitives.map((p) => accessors[p.attributes.POSITION]).reduce((b, a) => ({ min: b.min.map((v, i) => Math.min(v, a.min[i])), max: b.max.map((v, i) => max(v, a.max[i])) }), { min: [9, 9, 9], max: [-9, -9, -9] });
  const stone = size('Stone'), mast = size('Mast');
  assert.ok(stone.max.every((v, i) => abs(v - [STONE[0][0], TOP, STONE[0][1]][i]) < 6e-3), `the stone: ${stone.max}`);
  assert.ok(mast.min[0] >= MAST.x[0] - MAST.deep - 0.01, 'the cleats');
  for (const name of ['Wheel', 'Chains', 'Hangers', 'SheaveA', 'SheaveB']) assert.ok(named[name], name);
  assert.ok(THREE.REVISION);
});
