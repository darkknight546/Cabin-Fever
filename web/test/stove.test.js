// The stove in the cabin: its door, by hand and on somebody else's screen, and that the model is as the game takes it to be.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';

const pen = new Proxy({}, { get: (own, k) => (k in own ? own[k] : /Gradient/.test(k) ? () => ({ addColorStop() {} }) : k === 'measureText' ? () => ({ width: 9 }) : () => {}) });
globalThis.document = {
  createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }),
  createElement: () => ({ width: 0, height: 0, getContext: () => pen }),
};
THREE.FileLoader.prototype.load = () => {}; // (the tests make one of boxes)
const { Stove, PARTS, OPENS } = await import('../src/levels/stove.js');
const { packPose, unpackPose } = await import('../src/net/codec.js');

const V = (x, y, z) => new THREE.Vector3(x, y, z), DT = 1 / 72;

function room() {
  const heard = [], loops = [];
  const hand = () => ({ position: V(0, 1, 0), shown: V(0, 1, 0), held: null, fixture: null, loco: { through: null, leaving: null } });
  const player = { hands: [hand(), hand()], headPos: V(1, 0.6, 1.3), watching: false };
  const level = {
    group: new THREE.Group(), gone: false, solidBox: () => ({}), solidPost: () => ({}), removeCollider() {}, solidGeometry() {}, addCollider: (c) => c,
    ctx: { player, renderer: { xr: { isPresenting: true } }, sfx: { play: (n) => heard.push(n), loop: (n, v) => loops.push([n, v]) } },
    releaseFixture(h) { h.fixture?.part?.letGo(h); h.fixture = null; },
  };
  const stove = new Stove(level, V(-2.45, 0.1, 1.35), V(-3.4, 4.7, 1.35)), root = new THREE.Group(), part = (geo, at = [0, 0, 0]) => { const m = new THREE.Mesh(geo); m.position.set(...at); root.add(m); return m; };
  const Door = part(new THREE.BoxGeometry(0.036, 0.26, 0.355).translate(0.003, 0, 0.172), PARTS.Door);
  stove._dress(root, { Door, Stove: part(new THREE.BoxGeometry(0.4, 0.4, 0.6)), Fire: part(new THREE.BoxGeometry(0.2, 0.2, 0.2)) });
  const run = (seconds, each = () => {}, others = null) => { for (let i = 1; i <= seconds / DT; i++) { each(i * DT / seconds); stove.update(DT, others); for (const h of player.hands) { h.shown.copy(h.position); if (h.fixture) stove.showHand(h); } } };
  /** A spot in front of the door as it stands at `round` radians: that far from the hinge along it, and off its face. */
  const by = (round, out, off = 0) => V(out * Math.sin(round) + off * Math.cos(round), 0, out * Math.cos(round) - off * Math.sin(round)).add(stove.hinge);
  return { stove, level, player, h: player.hands[0], heard, loops, run, by, Door };
}

test('you take the latch and pull the door round, and it stays where you leave it', () => {
  const { stove, level, h, heard, run, by, loops } = room();
  h.position.copy(stove.latch()).x += 0.3;
  assert.ok(!stove.take(h), 'not from over there');
  h.position.copy(stove.latch()).x += 0.05;
  assert.ok(stove.take(h) && h.fixture && h.loco.through === stove.collider);
  let last = 0;
  run(1, (t) => { h.position.copy(by(1.4 * t + 0.1, 0.35, 0.05)); assert.ok(stove.open >= last - 1e-6); last = stove.open; });
  assert.ok(Math.abs(stove.open - 1.4) < 0.12, `open ${stove.open.toFixed(2)}`);
  assert.ok(h.shown.distanceTo(stove.latch()) < 0.03, 'your hand is on the latch');
  assert.ok(heard.includes('stove_creak'));
  level.releaseFixture(h);
  assert.ok(!h.loco.through && h.loco.leaving === stove.collider);
  h.position.set(0, 1, 0);
  const at = stove.open;
  run(1);
  assert.equal(stove.open, at);
  assert.ok(loops.at(-1)[1] > loops[0][1] + 0.3, 'you hear more of the fire');
  assert.ok(stove.glow.k > 0.65, 'and it throws more light');
});

test('it opens no further than its hinges go, and yanked at it slips out of your hand', () => {
  const { stove, h, run, by } = room();
  h.position.copy(stove.latch());
  stove.take(h);
  run(1, (t) => h.position.copy(by(OPENS * t, 0.34)));
  assert.ok(stove.open <= OPENS && stove.open > OPENS - 0.15);
  run(0.1, () => h.position.copy(by(OPENS, 0.34)).y += 0.5);
  assert.equal(h.fixture, null);
});

test('the flat of a hand pushes it shut, and then it stops your hand', () => {
  const { stove, h, heard, by } = room(), r = 0.05;
  stove._swing(1.5);
  heard.length = 0;
  const push = (from, to, hand = h.loco) => stove.collider.yieldTo(from, to, r, hand);
  for (let a = 1.6; a > 0.25; a -= 0.02) assert.ok(push(by(a + 0.35, 0.25), by(a, 0.25, r)) || stove.open === 0, `at ${a.toFixed(2)}`);
  for (let off = 0.08; off > 0.01; off -= 0.01) push(by(0, 0.25, off + 0.01), by(0, 0.25, off));
  assert.equal(stove.open, 0);
  assert.ok(heard.includes('stove_shut'));
  for (let off = 0.06; off > -0.2; off -= 0.02) assert.ok(!push(by(0, 0.25, 0.07), by(0, 0.25, off)), 'shut is shut, however hard you lean on it');
  assert.equal(stove.open, 0);
  assert.ok(!push(by(0, 0.25, -0.07), by(0, 0.25, -0.03), null), 'a head does not move it');
  assert.ok(push(by(0, 0.25, -0.07), by(0, 0.25, -0.03)) && stove.open > 0.1, 'from inside a hand pushes it open');
});

test('let go of nearly shut, it falls shut', () => {
  const { stove, level, h, run, by } = room();
  h.position.copy(stove.latch());
  stove.take(h);
  run(0.3, (t) => h.position.copy(by(0.05 * t + 0.1, 0.34)));
  assert.ok(stove.open > 0 && stove.open < 0.09);
  level.releaseFixture(h);
  assert.equal(stove.open, 0);
});

test('everyone else sees it move', () => {
  const a = room(), b = room(), pose = (stove) => unpackPose(packPose({
    t: 1, lv: 'cabin:1', head: { pos: V(0, 1, 0), quat: { x: 0, y: 0, z: 0, w: 1 } }, voice: 0, workings: stove.mine === null ? [] : [[0, stove.mine]],
    left: { pos: V(0, 1, 0), quat: { x: 0, y: 0, z: 0, w: 1 }, grip: 0, trigger: 0 }, right: { pos: V(0, 1, 0), quat: { x: 0, y: 0, z: 0, w: 1 }, grip: 0, trigger: 0 },
  })).workings[0]?.[1] ?? null;
  assert.equal(pose(a.stove), null, 'nobody is at it');
  a.h.position.copy(a.stove.latch());
  a.stove.take(a.h);
  a.run(1, (t) => { a.h.position.copy(a.by(1.2 * t + 0.1, 0.34)); b.stove.update(DT, pose(a.stove)); });
  assert.ok(Math.abs(b.stove.open - a.stove.open) < 0.05);
  a.level.releaseFixture(a.h);
  a.h.position.set(0, 1, 0);
  a.run(1);
  assert.equal(pose(a.stove), null);
  b.run(1);
  assert.ok(Math.abs(b.stove.open - a.stove.open) < 0.05, 'and it stays there');
  assert.equal(b.stove.mine, null, 'without sending it back');
  // Somebody who comes in later gets it from the host's game, which never moves one that's in your hand.
  const c = room();
  c.run(0.1);
  c.stove.settle(b.stove.open);
  assert.equal(c.stove.open, b.stove.open);
  a.h.position.copy(a.stove.latch());
  a.stove.take(a.h);
  a.stove._swing(1.6);
  a.stove.settle(0.3);
  assert.equal(a.stove.open, 1.6);
});

test('the model is as the game takes it to be', () => {
  const { nodes, materials } = JSON.parse(fs.readFileSync(new URL('../assets/props/stove.json', import.meta.url), 'utf8')), set = new Map(nodes.map((n) => [n.name, n]));
  for (const name of ['Stove', 'SoftStove', 'Door', 'Fire']) assert.ok(set.has(name), name);
  for (const [name, at] of Object.entries(PARTS)) set.get(name).translation.forEach((v, i) => assert.ok(Math.abs(v - at[i]) < 0.002, `${name} is at ${set.get(name).translation}`));
  assert.ok(materials.some((m) => m.name === 'Fire' && m.emissiveTexture), 'the fire glows by itself');
});
