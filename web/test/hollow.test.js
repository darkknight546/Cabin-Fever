// The Hollow's own body, with the very model the game ships: what the game does with the clips that move
// it themselves has to fit them, or it would jump.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Walker } from '../src/game/creature.js';
import { Hollow, HOLLOW, REELS } from '../src/game/hollow.js';
import { shipped } from './shipped.js';

const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
const { scene, animations } = await new Promise((done, failed) => { new GLTFLoader().parse(shipped('hollow'), '', done, failed); });
const { clone } = await import('three/addons/utils/SkeletonUtils.js');
Walker.prototype._load = () => {};

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const DT = 1 / 72;
const clip = (name) => animations.find((a) => a.name === name);
const bones = [];
scene.traverse((o) => { if (o.isBone) bones.push(o); });
const mixer = new THREE.AnimationMixer(scene);

/** Where every bone is, so far into a clip. */
function pose(name, t) {
  mixer.stopAllAction();
  const action = mixer.clipAction(clip(name)).setLoop(THREE.LoopOnce);
  action.clampWhenFinished = true;
  action.reset().play();
  mixer.setTime(Math.min(t, clip(name).duration - 1e-5));
  scene.updateMatrixWorld(true);
  return new Map(bones.map((b) => [b.name, b.getWorldPosition(V(0, 0, 0))]));
}
const worst = (a, b) => { let most = [0, '']; for (const [name, p] of a) { const d = p.distanceTo(b.get(name)); if (d > most[0]) most = [d, name]; } return most; };
const cm = ([d, name]) => `${(d * 100).toFixed(1)} cm (${name})`;

test('it has every clip the game plays, and a jaw to screech with', () => {
  for (const name of ['Idle', 'Peek', 'Strike', 'Walk', 'Run', 'Dazzled', 'FallOut', 'Flee']) assert.ok(clip(name), name);
  assert.ok(scene.getObjectByName('jaw'));
});

test('reeling ends in the first moment of its run, turned right round, where the game puts it', () => {
  const run = pose('Flee', 0);
  for (const [name, { length, spins, round, back, cries }] of Object.entries(REELS)) {
    assert.ok(Math.abs(clip(name).duration - length) < 1e-3, `${name} is ${clip(name).duration} s long`);
    assert.ok(spins < round && round < length && cries.every(([at], i) => at < length && (!i || at > cries[i - 1][0])));
    const end = pose(name, length);
    for (const p of end.values()) p.set(-p.x, p.y, -p.z).add(V(0, 0, back)); // from the spot it runs from, facing that way
    const off = worst(end, run);
    assert.ok(off[0] < 0.01, `${name} ends ${cm(off)} from how the run begins`);
  }
});

test('running, a hand or foot that comes down stays where it is until it is lifted again', () => {
  const { duration } = clip('Flee'), pace = HOLLOW.paced.Flee, lands = HOLLOW.lands.Flee;
  assert.ok(worst(pose('Flee', 0), pose('Flee', duration))[0] < 0.01, 'round and round without a jerk');
  assert.ok(lands.every((t, i) => t < duration && (!i || t > lands[i - 1])));
  const tips = ['F12R', 'F12L', 'Toe1bL', 'Toe1bR']; // in the order in which they come down, every stride
  lands.forEach((t, i) => {
    const tip = tips[i % 4], down = pose('Flee', t + 0.05).get(tip), later = pose('Flee', t + 0.13).get(tip), v = (later.z - down.z) / 0.08;
    assert.ok(Math.abs(v - pace) < 0.2, `${tip}, down at ${t} s, goes back at ${v.toFixed(2)} m/s under it, not ${pace}`);
    assert.ok(down.y < 0.12 && Math.abs(later.y - down.y) < 0.04, `${tip} is ${down.y.toFixed(2)} m up`);
  });
});

/** A Hollow with its body on, outside a window that looks out along +Z, doing something. */
function hollowAt(what) {
  const level = {
    world: {}, group: new THREE.Group(), entrances: [], addCollider: (c) => c, groundAt: () => 0, isInside: () => false,
    forest: { trees: [{ x: 0, z: 40, r: 0.3, bare: true }], edgeAt: () => 110, around: (x, z, r, out = []) => { out.length = 0; return out; } },
  };
  const hollow = new Hollow(level, { play() {} }), { root } = hollow;
  const e = { kind: 'window', center: V(0, 1.26, 0), normal: V(0, 0, 1), along: V(1, 0, 0), outside: V(0, 0, 1), inside: V(0, 0, -1.3), bottom: 0.8, top: 1.72 };
  const ctx = { heads: [{ id: 'me', pos: V(0, 1, -1.8), dir: V(0, 0, 1) }], sight: 26, overSill() {}, gotIn() {}, ways: { offPorch: () => null, route: (from, to) => [to], land: (p) => p, close: () => false } };
  hollow.dress({ scene: clone(scene), animations });
  root.visible = true;
  root.position.copy(e.outside);
  hollow.play('Idle');
  const go = (seconds) => { for (let t = 0; t < seconds; t += DT) { if (hollow.state === 'climb') hollow._climb(DT, ctx); hollow.animate(DT, ctx.heads); } };
  go(0.5);
  if (typeof what === 'number') { hollow._mount(e, true); while (hollow.sill.t < what) go(DT / 2); }
  else { hollow.state = 'attack'; hollow.play('Peek'); go(1.7); hollow.play(what, true); go(0.2); }
  return { hollow, ctx, light: V(0.27, 1.1, 0.3) };
}

test('however it stands when the light hits it, it goes on from there', () => {
  for (const [what, clipName] of [['Peek', 'Dazzled'], ['Strike', 'Dazzled'], [0.15, 'Dazzled'], [0.33, 'Dazzled'], [0.36, 'FallOut'], [0.5, 'FallOut'], [0.59, 'FallOut']]) {
    const { hollow, ctx, light } = hollowAt(what), bodyOf = ['pelvis', 'spine4', 'head', 'HandL', 'HandR', 'FootL', 'FootR'].map((n) => hollow.body.getObjectByName(n));
    const now = () => { hollow.root.updateMatrixWorld(true); return bodyOf.map((b) => b.getWorldPosition(V(0, 0, 0))); };
    let was = now();
    assert.equal(hollow.dazzle(light), true);
    assert.equal(hollow._wanted, clipName, `${what} of the way over`);
    for (let t = 0; t < 0.5; t += DT) {
      hollow._reeling(ctx);
      hollow.animate(DT, ctx.heads);
      const is = now();
      is.forEach((p, i) => { const v = p.distanceTo(was[i]) / DT; assert.ok(v < (i ? 36 : 9), `from ${what}, ${t.toFixed(3)} s in, its ${bodyOf[i].name} jumps ${(v * DT * 100).toFixed(0)} cm`); });
      was = is;
    }
  }
});

test('from reeling into the run nothing jumps, and it is off at full speed', () => {
  for (const what of ['Peek', 0.5]) {
    const { hollow, ctx, light } = hollowAt(what), pelvis = hollow.body.getObjectByName('pelvis'), at = () => { hollow.root.updateMatrixWorld(true); return pelvis.getWorldPosition(V(0, 0, 0)); };
    let was = at(), ran = 0;
    ctx.ears = V(0, 1, -1.8);
    hollow.dazzle(light);
    for (let t = 0; t < 4; t += DT) {
      const { state } = hollow;
      hollow.update(DT, ctx);
      const is = at(), v = is.distanceTo(was) / DT;
      assert.ok(v < 9, `${t.toFixed(2)} s in (${state} to ${hollow.state}) it jumps ${(v * DT * 100).toFixed(0)} cm`);
      if (state === 'flee') { ran += DT; assert.ok(v > HOLLOW.paced.Flee / 2, `${ran.toFixed(2)} s into the run it slows to ${v.toFixed(1)} m/s`); }
      was = is;
    }
    assert.ok(ran > 1, `it ran for ${ran.toFixed(1)} s`);
    assert.ok(hollow.root.position.z > 5, 'away from the window');
  }
});
