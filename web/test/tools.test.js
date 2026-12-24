// What you have against the dark and against the crawler: your own small flashlight that runs on being shaken,
// and the switches by the doors that send the generator's current through the lock. And the way out if you're stuck.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

// No page here: nothing to draw on.
const pen = new Proxy({}, { get: (own, k) => (k in own ? own[k] : /Gradient/.test(k) ? () => ({ addColorStop() {} }) : k === 'measureText' ? () => ({ width: 9 }) : () => {}) });
globalThis.document = {
  createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }),
  createElement: () => ({ width: 0, height: 0, getContext: () => pen }),
};
const { Torch, brightness, LASTS, STROKE } = await import('../src/game/torch.js');
const { ShockSwitch, RECHARGE } = await import('../src/game/shock.js');
const { Unstuck, HOLD } = await import('../src/unstuck.js');
const { wrapped } = await import('../src/levels/common.js');
const { HALF_Z } = await import('../src/levels/cabin-build.js');

const V = (x, y, z) => new THREE.Vector3(x, y, z), DT = 1 / 72;

// ---------- the small flashlight ----------

/** A flashlight in a hand that moves as `at(t)` says: {pos, pitch}. Returns how many strokes that was. */
function shake(seconds, at, { still = () => false, dt = DT } = {}) {
  const torch = new Torch(new THREE.Group()), head = V(0, 1.6, 0);
  let strokes = 0;
  for (let t = 0; t < seconds; t += dt) {
    const { pos, pitch = 0 } = at(t);
    torch.object.position.copy(pos);
    torch.object.rotation.set(pitch, 0, 0);
    if (torch.shaken(dt, head, still(t))) strokes++;
  }
  return strokes;
}
const wave = (t, perSecond, size) => size * Math.sin(2 * Math.PI * perSecond * t);

test('shaking it for a second fills it, from the arm or from the wrist', () => {
  const needed = Math.ceil(1 / STROKE);
  const arm = shake(1, (t) => ({ pos: V(0.2, 1.2 + wave(t, 4, 0.05), -0.4) }));
  assert.ok(arm >= needed, `from the arm: ${arm} strokes, ${needed} fill it`);
  const wrist = shake(1, (t) => { const a = wave(t, 4, 0.35); return { pos: V(0.2, 1.2 + 0.08 * Math.sin(a), -0.4), pitch: a }; });
  assert.ok(wrist >= needed, `from the wrist: ${wrist} strokes`);
  for (const dt of [1 / 60, 1 / 90, 1 / 120]) assert.ok(shake(1, (t) => ({ pos: V(0.2, 1.2 + wave(t, 4, 0.05), -0.4) }), { dt }) >= needed, `at ${(1 / dt).toFixed(0)} pictures a second`);
});

test('swinging along on your hands does not power it, nor does looking about with it', () => {
  assert.equal(shake(6, (t) => ({ pos: V(0.25, 0.7 + 0.2 * Math.max(0, Math.sin(2 * Math.PI * t)), -0.1 + wave(t, 1, 0.35)) })), 0, 'the swing of an arm');
  assert.equal(shake(6, (t) => ({ pos: V(0.2 + wave(t, 0.6, 0.15), 1.2, -0.4), pitch: wave(t, 0.5, 0.4) })), 0, 'shining it round');
  const quick = (t) => ({ pos: V(0.2, 1.2 + wave(t, 4, 0.05), -0.4) });
  assert.equal(shake(2, quick, { still: () => true }), 0, 'and a hand that pushes you along on something is not shaking anything');
});

test('it shines for some seconds, goes dim, flickers and dies; the others say for themselves how theirs is', () => {
  const torch = new Torch(new THREE.Group()), eye = V(0, 1.6, 0);
  torch.object.position.set(0.2, 1.2, -0.4);
  for (let i = 0; i < 9; i++) torch.stroke();
  assert.equal(torch.power, 1, 'it only holds so much');
  torch.update(0, true, eye);
  assert.ok(torch.lit > 0.95 && torch.beam.visible);
  const seen = [];
  let t = 0;
  while (torch.lit > 0.01 || torch.power > 0) { torch.update(1 / 60, true, eye); seen.push(torch.lit); t += 1 / 60; assert.ok(t < 30); }
  assert.ok(Math.abs(t - LASTS) < 0.1, `${t.toFixed(1)} s`);
  assert.ok(seen[Math.round(seen.length / 2)] > 0.8, 'half way through it is still good to see by');
  assert.ok(!torch.beam.visible && !torch.star.visible, 'and then it is dark');
  const last = seen.slice(-80);
  assert.ok(last.some((v, i) => i && v > last[i - 1] + 0.01), 'it flickers at the end');
  torch.power = 1;
  for (let i = 0; i < 300; i++) torch.update(1 / 60, false, eye);
  assert.equal(torch.power, 1, 'somebody else\'s does not run down here');
  torch.object.visible = false;
  torch.update(1 / 60, false, eye);
  assert.equal(torch.lit, 0, 'one that is put away does not shine');
  assert.equal(brightness(0), 0);
});

// ---------- the switches by the doors ----------

/** A front door with its switch, in a cabin that says what happens to it. */
function wired({ grips = false, power = true } = {}) {
  const at = (x, y, z) => { const o = new THREE.Object3D(); o.position.set(x, y, z); o.updateMatrixWorld(); return o; };
  const e = {
    id: 'front-door', center: V(0.8, 1.05, HALF_Z), normal: V(0, 0, 1), width: 1, model: { openness: 0 },
    door: { dir: 1, lock: V(1.17, 1.26, HALF_Z - 0.07), handle: at(1.17, 1.0, HALF_Z - 0.14), handleOut: at(1.17, 1.0, HALF_Z + 0.03), knob: at(1.17, 1.26, HALF_Z - 0.12) },
  };
  const heard = [], told = [], fired = [], hand = { position: V(0, 1, 0), triggerDown: false, met: null };
  const level = {
    group: new THREE.Group(), mats: {}, power, director: { crawler: { root: { visible: true }, alongIt: () => [V(1, 1, HALF_Z + 0.5), V(1, 1.3, HALF_Z + 0.6)] } },
    solidBox: (size, m, o) => Object.assign(new THREE.Object3D(), o), tell: (text) => told.push(text), isInside: (p) => Math.abs(p.z) < HALF_Z,
    fireSwitch(door) { fired.push(door.id); s.goOff(grips); return grips; },
    ctx: { player: { hands: [hand], headPos: V(0, 1.2, 0), watching: false, buzz() {} }, sfx: { play: (n) => heard.push(n) }, renderer: { xr: { isPresenting: true } } },
  };
  const s = new ShockSwitch(level, e, { add() {} }, [2.6, 1.46, 0.04 - HALF_Z]);
  const run = (seconds) => { for (let t = 0; t < seconds; t += 1 / 60) { s.hands(1 / 60); s.update(1 / 60, level.power); } };
  return { level, e, s, hand, heard, told, fired, run };
}

test('it sits small beside the door, within reach, off the opening', () => {
  const { s, e } = wired();
  assert.ok(Math.abs(s.pos.x - e.center.x) > e.width / 2 + 0.1 && Math.abs(s.pos.x - e.center.x) < e.width / 2 + 0.4, 'beside the opening');
  assert.ok(s.pos.y > 0.8 && s.pos.y < 1.2, 'you reach it from the floor');
  assert.ok(s.pos.z < e.center.z - 0.05, 'on the inside of the wall');
});

test('touch it, or pull the trigger by it, and the current goes through the lock; then it has to charge up', () => {
  const { s, hand, heard, told, fired, run } = wired();
  hand.position.copy(s.pos);
  run(1);
  assert.equal(fired.length, 0, 'being near is not enough');
  hand.triggerDown = true;
  run(1 / 60);
  hand.triggerDown = false;
  assert.deepEqual(fired, ['front-door']);
  assert.ok(!s.ready && s.live);
  assert.match(told.at(-1), /Nothing had hold/);
  run(0.5);
  assert.ok(!s.live, 'with nothing in its way it fizzles out');
  run(0.5);
  assert.equal(s.drain, 0, 'and the lamps are back up');
  hand.met = { owner: s };
  run(1 / 60);
  assert.equal(fired.length, 1, 'too soon');
  assert.equal(heard.at(-1), 'shock_dead');
  hand.met = null;
  run(RECHARGE);
  assert.ok(s.ready);
  hand.met = { owner: s };
  run(1 / 60);
  assert.equal(fired.length, 2, 'touching it does it as well');
});

test('through the crawler it runs on, with sparks and lightning, and drags the lamps down', () => {
  const { s, heard, run } = wired({ grips: true });
  s.flick();
  run(0.1);
  assert.ok(s.live && s.bolts.mesh.visible && s.star.visible && s.drain > 0.3);
  assert.ok(s.shine(V(0, 1.2, 0)), 'it lights up the room');
  assert.equal(s.shine(V(0, 1.2, -60)), null, 'not the whole forest');
  run(1.2);
  assert.ok(s.live);
  assert.deepEqual([...new Set(heard)].sort(), ['shock_buzz', 'shock_spark', 'shock_switch']);
  run(0.3);
  assert.ok(!s.live && !s.star.visible);
  run(2);
  assert.ok(!s.bolts.mesh.visible, 'the last spark is out');
});

test('without power it does nothing and does not charge; with the door ajar the bolt touches nothing', () => {
  const { level, e, s, hand, heard, told, fired, run } = wired({ power: false });
  hand.position.copy(s.pos);
  s.flick(hand);
  assert.equal(fired.length, 0);
  assert.equal(heard.at(-1), 'shock_dead');
  assert.match(told.at(-1), /No power/);
  s.charge = 0.2;
  run(5);
  assert.equal(s.charge, 0.2);
  level.power = true;
  run(RECHARGE);
  e.model.openness = 0.2;
  s.flick(hand);
  assert.match(told.at(-1), /Shut it first/);
  // Out for the night you can look, but not touch.
  level.ctx.player.watching = true;
  run(RECHARGE);
  hand.triggerDown = true;
  run(1);
  assert.equal(fired.length, 1);
});

// ---------- stuck? ----------

test('held for twenty seconds, the button puts you in the middle of the cabin; let go of it and it starts over', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const went = [], level = { middle: V(0, 0.05, 0) }, ctx = { level, player: { fadeTo() {}, teleport: (p) => went.push(p) } }, u = new Unstuck(ctx);
  const hold = (seconds, on = true) => { for (let s = 0; s < seconds; s += 0.1) if (u.update(0.1, on)) return true; return false; };
  assert.ok(HOLD >= 20);
  assert.ok(u.offered && !hold(HOLD - 1) && u.holding && u.left < 1.2);
  hold(1, false);
  assert.ok(!u.holding, 'you let go');
  assert.ok(!hold(HOLD - 1), 'from the start again');
  hold(0.2, false);
  assert.ok(u.holding, 'but a hand that slips for a moment does not spoil it');
  assert.ok(hold(1.3));
  t.mock.timers.tick(1000);
  assert.deepEqual(went, [level.middle]);
  assert.ok(!u.holding, 'once is once');
  // The night has ended in the meantime: nobody is put anywhere.
  assert.ok(hold(HOLD + 0.2));
  ctx.level = {};
  t.mock.timers.tick(1000);
  assert.equal(went.length, 1);
  assert.ok(!u.offered && !hold(HOLD + 1), 'by the campfire there is no such button');
});

test('a long message comes in lines that fit in front of your eyes, with no word lost or cut', () => {
  for (const text of ['Boards on a window stay up. The claw is for the doors.', 'That one is in. To get it out again, turn the hammer round (trigger) and pull with the claw.',
    'Something is picking the lock on the front door! Flick the switch beside it.', 'You are dead until sunrise. Watch over the others.', 'Short.']) {
    const lines = wrapped(text), longest = Math.max(...lines.map((l) => l.length));
    assert.equal(lines.join(' '), text);
    assert.ok(longest <= 54, `${longest} characters`);
    assert.ok(longest - Math.min(...lines.map((l) => l.length)) < 18, 'about the same length');
  }
});
