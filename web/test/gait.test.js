import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { angleDiff, smoothDamp, Steer, ClipBlend, SpeedGauge } from '../src/game/gait.js';

const DT = 1 / 72; // a Quest 3 frame

test('angles wrap the short way round', () => {
  assert.ok(Math.abs(angleDiff(3.0, -3.0) - (2 * Math.PI - 6)) < 1e-9);
  assert.ok(Math.abs(angleDiff(-3.0, 3.0) + (2 * Math.PI - 6)) < 1e-9);
  assert.ok(Math.abs(angleDiff(0.5, 1.0) - 0.5) < 1e-9);
});

test('smoothing eases in, never overshoots and settles', () => {
  const st = { v: 0 };
  let x = 0, prevStep = 0, max = 0;
  for (let i = 0; i < 300; i++) {
    const nx = smoothDamp(x, 1, st, 0.3, Infinity, DT);
    if (i < 3) assert.ok(nx - x >= prevStep, 'speeds up at first, no jump');
    prevStep = nx - x;
    x = nx;
    max = Math.max(max, x);
  }
  assert.ok(max <= 1 + 1e-9, 'no overshoot');
  assert.ok(Math.abs(x - 1) < 1e-3, 'settles');
});

/** A creature root facing -Z at the origin, walked toward a point frame by frame. */
function walk(to, speed, frames, opts) {
  const root = new THREE.Object3D();
  const steer = new Steer(root, opts);
  steer.reset();
  const log = [];
  let there = false;
  for (let i = 0; i < frames && !there; i++) {
    const before = root.position.clone();
    there = steer.toward(DT, to, speed);
    steer.update(DT);
    const moved = root.position.clone().sub(before);
    log.push({ pos: root.position.clone(), yaw: root.rotation.y, speed: moved.length() / DT, dir: moved });
  }
  return { root, steer, log, there };
}

test('a creature gets up to speed and slows to a stop on the spot', () => {
  const to = new THREE.Vector3(0, 0, -8);
  const { log, there, root } = walk(to, 2, 72 * 10, { accelTime: 0.45, brakeTime: 0.25, decel: 3 });
  assert.ok(there, 'it gets there');
  assert.ok(root.position.distanceTo(to) < 0.081, 'on the spot');
  assert.ok(log[4].speed < 0.6, `no standing start at full pace (${log[4].speed.toFixed(2)} m/s after 5 frames)`);
  const top = Math.max(...log.map(l => l.speed));
  assert.ok(top > 1.8 && top < 2.05, `reaches its pace (${top.toFixed(2)})`);
  const last = log.at(-1).speed;
  assert.ok(last < 0.9, `comes in slowly, not at full pace (${last.toFixed(2)} m/s)`);
  for (let i = 1; i < log.length; i++) {
    const dv = Math.abs(log[i].speed - log[i - 1].speed) / DT;
    assert.ok(dv < 12, `no jolts in speed (frame ${i}: ${dv.toFixed(1)} m/s²)`);
  }
});

test('it turns round before it sets off, and goes the way it faces', () => {
  // The spot is behind it: it should mostly turn on the spot first.
  const to = new THREE.Vector3(0, 0, 6);
  const { log, there } = walk(to, 2, 72 * 10, { turnTime: 0.28, maxTurn: 3.5 });
  assert.ok(there);
  const early = log[Math.round(0.3 / DT)].pos;
  assert.ok(Math.hypot(early.x, early.z) < 0.15, `hardly moves while turning (${Math.hypot(early.x, early.z).toFixed(2)} m)`);
  for (let i = 1; i < 6; i++) {
    const turn = Math.abs(angleDiff(log[i - 1].yaw, log[i].yaw)) / DT;
    assert.ok(turn < 4, `the turn eases in (${turn.toFixed(2)} rad/s on frame ${i})`);
  }
  for (const l of log) {
    if (l.speed < 0.05) continue;
    const facing = new THREE.Vector3(-Math.sin(l.yaw), 0, -Math.cos(l.yaw));
    const off = facing.angleTo(l.dir.clone().normalize());
    assert.ok(off < 0.08, `never sideways or backwards (${(off * 57.3).toFixed(0)} deg off at ${l.speed.toFixed(2)} m/s)`);
  }
});

test('it gets to a spot off to one side without circling it', () => {
  for (const [x, z] of [[0.5, 0], [-0.4, 0.3], [1.2, -0.4], [3, 2], [-6, 1]]) {
    const { there, log, steer } = walk(new THREE.Vector3(x, 0, z), 1.8, 72 * 12, { turnTime: 0.3, maxTurn: 3 });
    assert.ok(there, `to ${x}, ${z}`);
    const went = log.reduce((s, l) => s + l.dir.length(), 0);
    assert.ok(went < Math.hypot(x, z) * 1.25 + 0.3, `no great detour (${went.toFixed(2)} m for ${Math.hypot(x, z).toFixed(2)} m)`);
    assert.ok(steer.speed < 0.9, 'and it comes in slowly');
  }
});

test('a point on the way is passed through, not stopped at', () => {
  const root = new THREE.Object3D();
  const steer = new Steer(root);
  steer.reset();
  let speedAtPass = null;
  for (let i = 0; i < 72 * 6; i++) {
    const before = root.position.clone();
    if (steer.toward(DT, new THREE.Vector3(0, 0, -5), 1.6, { stop: false, reach: 0.3 })) {
      speedAtPass = before.distanceTo(root.position) / DT;
      break;
    }
    steer.update(DT);
  }
  assert.ok(speedAtPass > 1.4, `still going at pace (${speedAtPass?.toFixed(2)} m/s)`);
});

test('caught in the open it stops dead, quickly but without a jolt', () => {
  const root = new THREE.Object3D();
  const steer = new Steer(root, { brakeTime: 0.28 });
  steer.reset();
  for (let i = 0; i < 72 * 2; i++) { steer.toward(DT, new THREE.Vector3(0, 0, -30), 1.7); steer.update(DT); }
  const from = root.position.clone();
  let frames = 0;
  while (steer.speed > 0 && frames < 200) { steer.halt(DT, true); frames++; }
  assert.ok(frames * DT < 0.6, `stopped within ${(frames * DT).toFixed(2)} s`);
  assert.ok(root.position.distanceTo(from) < 0.3, `coasts only ${root.position.distanceTo(from).toFixed(2)} m`);
});

/** A one-bone rig with simple clips: Idle, Walk (1 s), Run (0.8 s), Peek, Strike, ClimbIn. */
function rig() {
  const root = new THREE.Object3D();
  const bone = new THREE.Object3D();
  bone.name = 'b';
  root.add(bone);
  const clip = (name, dur, x) => new THREE.AnimationClip(name, dur, [new THREE.NumberKeyframeTrack('b.position[x]', [0, dur], [x, x])]);
  const mixer = new THREE.AnimationMixer(root);
  const actions = {};
  for (const c of [clip('Idle', 4, 1), clip('Walk', 1, 2), clip('Run', 0.8, 3), clip('Peek', 3, 4), clip('Strike', 0.5, 5), clip('ClimbIn', 3.2, 6)]) {
    actions[c.name] = mixer.clipAction(c);
  }
  return { root, bone, mixer, actions };
}
// What the mixer actually blends: the actions it's running.
const total = (actions) => Object.values(actions).reduce((s, a) => s + (a.isScheduled() ? a.getEffectiveWeight() : 0), 0);

test('blends always add up to one (the body never sags toward its bind pose)', () => {
  const { mixer, actions } = rig();
  const blend = new ClipBlend(mixer, actions, { gaits: { Walk: 1.2 }, fades: { foot: 0.4, Peek: 0.45, Strike: 0.1, ClimbIn: 0 }, once: ['Strike', 'ClimbIn'], pingPong: ['Peek'] });
  blend.play('Idle');
  const seq = [['Walk', 0.3], ['Peek', 0.2], ['Strike', 0.05], ['Peek', 0.1], ['Idle', 0.2], ['Walk', 0.5]];
  for (const [name, secs] of seq) {
    blend.play(name);
    for (let t = 0; t < secs; t += DT) {
      blend.update(DT, name === 'Walk' ? 1.0 : 0);
      assert.ok(Math.abs(total(actions) - 1) < 1e-6, `weights add to ${total(actions).toFixed(3)} during ${name}`);
    }
  }
});

test('fades are gradual, and a climb cuts in and out', () => {
  const { mixer, actions, bone } = rig();
  const blend = new ClipBlend(mixer, actions, { gaits: { Walk: 1.2 }, fades: { foot: 0.4, Peek: 0.45, ClimbIn: 0 }, once: ['ClimbIn'], pingPong: ['Peek'] });
  blend.play('Idle');
  blend.update(DT, 0);
  assert.equal(bone.position.x, 1, 'standing');
  blend.play('Peek');
  blend.update(DT, 0);
  assert.ok(bone.position.x > 1 && bone.position.x < 1.2, `one frame in, only a little of the peek (${bone.position.x.toFixed(3)})`);
  for (let t = 0; t < 0.5; t += DT) blend.update(DT, 0);
  assert.ok(Math.abs(bone.position.x - 4) < 1e-6, 'all the way into the peek');
  blend.play('ClimbIn');
  blend.update(DT, 0);
  assert.ok(Math.abs(bone.position.x - 6) < 1e-6, 'the climb cuts straight in');
  blend.play('Idle');
  blend.update(DT, 0);
  assert.ok(Math.abs(bone.position.x - 1) < 1e-6, 'and straight out');
});

test('the walk plays exactly as fast as the ground goes by, and blends to standing as it stops', () => {
  const { mixer, actions } = rig();
  const blend = new ClipBlend(mixer, actions, { gaits: { Walk: 1.2 } });
  blend.play('Walk');
  for (let t = 0; t < 1; t += DT) blend.update(DT, 0.9);
  assert.ok(Math.abs(actions.Walk.timeScale - 0.75) < 1e-9, `0.9 m/s on a 1.2 m/s walk plays at 0.75 (${actions.Walk.timeScale})`);
  assert.ok(Math.abs(actions.Walk.getEffectiveWeight() - 1) < 1e-6, 'all walking');
  blend.update(DT, 0.1);
  const w = actions.Walk.getEffectiveWeight();
  assert.ok(w > 0 && w < 0.5, `nearly stopped: mostly standing (walk weight ${w.toFixed(2)})`);
  assert.ok(Math.abs(actions.Walk.getEffectiveWeight() + actions.Idle.getEffectiveWeight() - 1) < 1e-6);
});

test('with a run, the walk hands over to it by speed, the two in step', () => {
  const { mixer, actions } = rig();
  const blend = new ClipBlend(mixer, actions, { gaits: { Walk: 1.2, Run: 3.2 } });
  blend.play('Walk');
  for (let t = 0; t < 1.37; t += DT) blend.update(DT, 2.2);
  const wPhase = actions.Walk.time / 1, rPhase = actions.Run.time / 0.8;
  assert.ok(Math.abs(wPhase - rPhase) < 1e-6, `same point in the stride (${wPhase.toFixed(3)} vs ${rPhase.toFixed(3)})`);
  const ww = actions.Walk.getEffectiveWeight(), rw = actions.Run.getEffectiveWeight();
  assert.ok(ww > 0.2 && rw > 0.2, `half way between paces, half and half (${ww.toFixed(2)}, ${rw.toFixed(2)})`);
  for (let t = 0; t < 0.2; t += DT) blend.update(DT, 3.6);
  assert.ok(actions.Run.getEffectiveWeight() > 0.99, 'flat out: all run');
  assert.ok(Math.abs(actions.Run.timeScale - 3.6 / 3.2) < 1e-9, `run played to the ground (${actions.Run.timeScale.toFixed(3)})`);
});

test('with a band, it changes gait at one speed and back at a lower one, each gait at its own pace', () => {
  const { mixer, actions } = rig();
  const blend = new ClipBlend(mixer, actions, { gaits: { Walk: 1.2, Run: 3.2 }, band: [2.2, 2.6] });
  blend.play('Walk');
  for (let t = 0; t < 1; t += DT) blend.update(DT, 2.4);
  assert.equal(actions.Run.getEffectiveWeight(), 0, 'between the two, still walking: no half and half');
  assert.ok(Math.abs(actions.Walk.timeScale - 2.4 / 1.2) < 1e-9, `the walk played to the ground (${actions.Walk.timeScale.toFixed(3)})`);
  for (let t = 0; t < 0.5; t += DT) blend.update(DT, 2.8);
  assert.ok(actions.Run.getEffectiveWeight() > 0.99, 'past the top of the band: all run');
  for (let t = 0; t < 1; t += DT) blend.update(DT, 2.4);
  assert.ok(actions.Run.getEffectiveWeight() > 0.99, 'back in between: still running, no flicker');
  assert.ok(Math.abs(actions.Run.timeScale - 2.4 / 3.2) < 1e-9, `the run played to the ground (${actions.Run.timeScale.toFixed(3)})`);
  let mixed = 0;
  for (let t = 0; t < 1; t += DT) {
    blend.update(DT, 2.0);
    const r = actions.Run.getEffectiveWeight();
    if (r > 0.01 && r < 0.99) mixed += DT;
  }
  assert.ok(actions.Run.getEffectiveWeight() < 0.01, 'below the band: back to walking');
  assert.ok(mixed <= 0.35, `the change is a short crossfade (${mixed.toFixed(2)} s)`);
});

test('a gallop goes on exactly as far as the creature does, frame by frame', () => {
  const { mixer, actions } = rig(), g = new SpeedGauge(), p = new THREE.Vector3();
  actions.Flee = mixer.clipAction(actions.Run.getClip().clone());
  const blend = new ClipBlend(mixer, actions, { gaits: { Walk: 1.2 }, paced: { Flee: 4 } });
  blend.play('Peek');
  blend.play('Flee');
  g.update(DT, p, 0);
  let far = 0;
  for (let i = 0; i < 50; i++) {
    const step = 0.02 + 0.01 * ((i * 7) % 5); // now faster, now slower
    far += step; p.z -= step;
    blend.update(DT, g.update(DT, p, 0), g.gone);
    assert.ok(Math.abs(actions.Flee.time - (far / 4) % 0.8) < 1e-6, `${far.toFixed(2)} m on it is ${actions.Flee.time.toFixed(3)} s in`);
  }
  p.x += 3; // put somewhere else
  g.update(DT, p, 0);
  assert.equal(g.gone, 0);
});

test('a missing clip falls back to its stand-in, or is ignored', () => {
  const { mixer, actions } = rig();
  delete actions.Strike;
  const blend = new ClipBlend(mixer, actions, { standIn: { Scream: 'Strike', Stare: 'Peek' } });
  blend.play('Idle');
  blend.play('Stare');
  assert.equal(blend.active, 'Peek');
  blend.play('Scream'); // its stand-in is missing too
  assert.equal(blend.active, 'Peek');
});

test('pushed backwards, its walk runs backwards', () => {
  const { mixer, actions } = rig();
  const blend = new ClipBlend(mixer, actions, { gaits: { Walk: 1.2 } });
  const g = new SpeedGauge(0.08), p = new THREE.Vector3();
  blend.play('Walk');
  for (let i = 0; i < 72; i++) { p.z += 0.9 * DT; blend.update(DT, g.update(DT, p, 0)); } // it faces -Z and slides toward +Z
  assert.ok(Math.abs(g.speed + 0.9) < 0.05, `0.9 m/s the wrong way (${g.speed.toFixed(2)})`);
  assert.ok(actions.Walk.timeScale < -0.6, 'the walk is played in reverse');
  for (let i = 0; i < 72; i++) { p.x += 0.9 * DT; g.update(DT, p, 0); }
  assert.ok(Math.abs(g.speed) < 0.05, 'sideways is not walking');
});

test('speed is measured from where it is drawn, and a jump is not counted as speed', () => {
  const g = new SpeedGauge(0.08);
  const p = new THREE.Vector3();
  for (let i = 0; i < 72; i++) { p.x += 1.5 * DT; g.update(DT, p); }
  assert.ok(Math.abs(g.speed - 1.5) < 0.05, `about 1.5 m/s (${g.speed.toFixed(2)})`);
  p.x += 2.3; // through a window in one frame
  g.update(DT, p);
  assert.ok(g.speed < 1.6, `not a burst of speed (${g.speed.toFixed(2)})`);
});
