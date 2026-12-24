// Fishing: the rods in the crates, casting them, what takes the hook, getting it in, and what floats. By a player in a pretend headset.
import test from 'node:test';
import assert from 'node:assert/strict'; // (never assert.equal on things out of the game: it would write all of it out)
import * as THREE from 'three';
import { game, V, DT } from './whole.js';
import { LIVES, WAITS, HANG, whatBites } from '../src/game/rod.js';
import { KINDS } from '../src/game/fish.js';
import { DOCK, WATER, onDock, toDock, fromBank, bedAt, hasDock } from '../src/levels/lake-layout.js';

const { abs, hypot, PI } = Math;
/** The same dice every time. */
const dice = (seed) => { Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; };
const [ax, az] = onDock(12), [bx, bz] = onDock(20), OUT = Math.atan2(-(bx - ax), -(bz - az)); // looking out along the dock
const at = (s, w, y) => { const [x, z] = onDock(s, w); return V(x, y, z); };
const turned = (pitch) => new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, OUT, 0, 'YXZ'));

/** You, at the end of the dock with a rod in your right hand. */
async function angler({ seed = 5, phase = 'day', luck = 11 } = {}) {
  const g = await game({ seed }), { level, player } = g, rod = level.fishing.rods[0];
  g.quiet(phase);
  dice(luck);
  level.lake.haunts.next = level.lake.haunts.sound = level.fishing.heavy = 1e9;
  g.stand(at(12.2, 0, 1.7), OUT);
  rod.object.visible = true;
  rod.object.position.copy(player.right.position);
  g.squeeze('right');
  assert.ok(player.right.held === rod);
  g.step(30);
  const own = {
    rod,
    /** Back with it, and forward; let go of the trigger on the way. rad: how far, in so many frames. */
    cast(rad = 1.4, frames = 14, letGo = 11) {
      g.stand(at(12.2, 0, 1.7), OUT, { keep: true });
      g.reach('right', at(12.4, 0.25, 1.35), 10, turned(1.9));
      g.hold('right');
      for (let i = 1; i <= frames; i++) {
        g.palm('right', at(12.4 + 0.25 * i / frames, 0.25, 1.35 - 0.1 * i / frames), turned(1.9 - rad * i / frames));
        if (i === letGo) g.hold('right', false); else g.step(1);
      }
      for (let t = 0; rod.flying && t < 4; t += DT) g.step(1);
      return toDock(rod.end.x, rod.end.z);
    },
    bite() { let t = 0; for (; !(rod.bite > 0) && t < 90; t += DT) g.step(1); return t; },
    yank() { for (let i = 0; i < 12; i++) { g.palm('right', at(12.5, 0.25, 1.3 + 0.02 * i), turned(0.5 + 0.06 * i)); g.step(1); } },
    /** Reel it in. careful: only while it doesn't pull too hard (and it takes you a third of a second to notice). */
    play(careful = true, most = 90) {
      const felt = [];
      let on = false, t = 0;
      for (; rod.mode === 'on' && t < most; t += DT) {
        felt.push(rod.strain);
        const s = felt[felt.length - 22] ?? 0, want = !careful || (on ? s < 0.7 : s < 0.45);
        if (want !== on) g.hold('right', on = want); else g.step(1);
      }
      g.hold('right', false);
      return t;
    },
    /** Your left hand goes to it and takes hold. */
    unhook() {
      const f = rod.fish;
      for (let i = 0; i < 25; i++) { g.palm('left', player.left.position.clone().lerp(f.object.position, 0.3)); g.step(1); }
      g.squeeze('left');
      return f;
    },
  };
  return { ...g, ...own };
}
/** Only this kind takes the hook. */
async function only(kind, fn) {
  const was = LIVES.map((l) => ({ ...l }));
  LIVES.forEach((l, i) => { l.day = l.night = i === kind ? 1 : 0; });
  try { await fn(); } finally { LIVES.forEach((l, i) => Object.assign(l, was[i])); }
}

test('there is a fishing rod in every second crate, four of them, and you find it when you lift the lid', async () => {
  const { level, player, ...g } = await game({ seed: 8 }), { crates, fishing } = level;
  assert.equal(level.items.filter((it) => it.kind === 'rod').length, 4);
  for (let i = 0; i < 8; i += 2) assert.equal([crates.list[i], crates.list[i + 1]].filter((c) => c.rod).length, 1, 'one in every two');
  assert.ok(fishing.rods.every((r) => !r.object.visible), 'out of sight under a shut lid');
  g.quiet('day');
  const i = crates.list.findIndex((c) => c.rod), { rod, group } = crates.list[i];
  level.openCrate(i);
  assert.ok(rod.object.visible);
  g.step(80);
  for (const z of [0.22, 0, -0.5, -1]) { // all of it is in there
    const p = group.worldToLocal(V(0, 0, z).applyQuaternion(rod.object.quaternion).add(rod.object.position));
    assert.ok(abs(p.x) < 0.65 && abs(p.z) < 0.2 && p.y > 0.22 && p.y < 0.4, `${p.toArray()}`);
  }
  const p = rod.object.position, side = V(0, 0, -0.75).applyQuaternion(group.quaternion);
  g.stand(p.clone().add(side).setY(1.1), Math.atan2(side.x, side.z));
  g.reach('right', p.clone().add(V(0, 0.02, 0)), 25);
  g.squeeze('right');
  assert.ok(player.right.held === rod);
  // The others, that nobody has taken, are back under their lids in the morning; yours isn't.
  const other = crates.list.findIndex((c) => c.rod && c.rod !== rod);
  level.openCrate(other);
  assert.ok(crates.list[other].rod.object.visible);
  level.restock();
  assert.ok(!crates.list[other].rod.object.visible && !crates.list[other].isOpen);
  assert.ok(rod.object.visible && player.right.held === rod);
});

test('the float goes where you swing the rod to: out into the mist, not out of sight', async () => {
  const g = await angler(), { rod } = g;
  for (const [rad, frames, letGo, least, most] of [[1.4, 14, 11, 6, 12], [1.4, 8, 6, 8, 13], [1, 16, 12, 3, 8], [1.6, 12, 12, 6, 13]]) {
    const [s, w] = g.cast(rad, frames, letGo);
    assert.ok(s - 12.4 > least && s - 12.4 < most, `${(s - 12.4).toFixed(1)} m out`);
    assert.ok(abs(w) < 1.2, 'straight ahead');
    assert.equal(rod.mode, 'out');
    g.step(60);
    assert.ok(abs(rod.end.y - WATER) < 0.02, 'there it floats');
    rod.wait = 1e9;
    g.hold('right');
    let t = 0;
    for (; rod.mode !== 'in' && t < 30; t += DT) g.step(1);
    g.hold('right', false);
    assert.ok(t > 2 && t < 14, `reeled in again in ${t.toFixed(1)} s`);
    g.step(300);
    const hangs = rod.end.distanceTo(rod.tip);
    assert.ok(abs(hangs - HANG) < 0.03 && rod.end.y < rod.tip.y - 0.2, 'and hangs from the tip');
  }
});

test('something tries the hook, takes it, and is on if you pull up then and there', async () => {
  const g = await angler(), { rod, level, player, told } = g;
  g.cast();
  const t = g.bite();
  assert.ok(t > WAITS[0] - 1 && t < WAITS[1] + 9, `after ${t.toFixed(0)} s`);
  g.step(25);
  assert.ok(rod.end.y < WATER - 0.08, 'the float has gone under');
  // Too late: it lets go, and the float comes up again.
  g.step(220);
  assert.ok(rod.mode === 'out' && !rod.bite && abs(rod.end.y - WATER) < 0.06);
  g.bite();
  g.step(20);
  g.yank();
  assert.equal(rod.mode, 'on');
  const fish = rod.fish;
  assert.ok(fish.caught && fish.heldBy === 'line' && fish.object.visible && level.fish.all.includes(fish));
  assert.ok(g.play() < 40);
  assert.equal(rod.mode, 'up', 'out of the water it comes');
  assert.ok(told.some((s) => s.includes(KINDS[fish.species].name)), 'and you are told what it is');
  g.step(120);
  assert.ok(fish.object.position.y > WATER + 0.3 && fish.object.position.distanceTo(rod.tip) < 0.9, 'there it hangs');
  assert.ok(g.unhook() === fish && player.left.held === fish, 'your other hand has it');
  assert.equal(fish.heldBy, 'left');
  g.step(3);
  assert.ok(rod.mode === 'in' && !rod.fish);
  // On the dock it stays; in the water it's gone.
  g.reach('left', at(11.2, -0.5, 1), 20);
  await new Promise((done) => setTimeout(done, 100)); // (how hard you throw something goes by the real clock)
  g.step(2);
  g.squeeze('left', false);
  g.step(240);
  assert.ok(fish.caught && fish.resting && abs(fish.object.position.y - DOCK.top - fish.restHeight) < 0.02, `it lies there (${fish.object.position.y})`);
  fish.object.position.copy(at(12, -3.4, 1));
  fish.resting = false;
  g.step(200);
  assert.ok(!fish.caught && !fish.object.visible, 'back where it came from');
});

test('a strong one breaks the line if you just go on reeling, and not if you let it run', async () => {
  await only(1, async () => {
    const g = await angler({ luck: 5 }), { rod, level } = g, went = { careless: 0, careful: 0 };
    for (const how of ['careless', 'careful']) for (let i = 0; i < 5; i++) {
      g.step(200);
      g.cast();
      rod.wait = 0.5;
      g.bite();
      g.step(15);
      g.yank();
      assert.equal(rod.mode, 'on');
      const { fish } = rod;
      g.play(how === 'careful');
      if (rod.mode === 'up') { went[how]++; g.step(20); g.unhook(); level.fish.eat(fish); g.squeeze('left', false); } else {
        assert.ok(rod.snapped > 0 && !rod.fish);
        g.step(10);
        assert.ok(!fish.caught, 'and that is the last you see of it');
      }
    }
    assert.ok(went.careless <= 1 && went.careful >= 4, JSON.stringify(went));
  });
});

test('your other hand turns the crank, and that brings the line in', async () => {
  const g = await angler(), { rod, player } = g;
  g.cast();
  rod.wait = 1e9;
  const { out } = rod, knob = (a) => V(-0.05, -0.052 + 0.055 * Math.cos(a), -0.115 + 0.055 * Math.sin(a)).applyQuaternion(rod.object.quaternion).add(rod.object.position);
  g.reach('left', knob(0), 20);
  g.squeeze('left');
  assert.ok(player.left.fixture?.rod === rod);
  let a = 0;
  g.step(3 * 72, () => { g.palm('left', knob(a += 2 * PI * 1.6 * DT)); });
  assert.ok(out - rod.out > 2 && out - rod.out < 3.4, `${(out - rod.out).toFixed(1)} m in three seconds`);
  const at_ = rod.into(player.left.shown, V(0, 0, 0));
  assert.ok(abs(hypot(at_.y + 0.052, at_.z + 0.115) - 0.0405) < 0.002, 'your hand is drawn on the knob');
  assert.ok(abs(Math.cos(rod.turned - a + PI) - 1) < 0.05, 'and the crank is where that is');
  g.reach('left', at(11.6, -0.9, 1.2), 12);
  assert.ok(!player.left.fixture, 'it slips off when you go too far');
  // Let go of the rod: the crank goes with it.
  g.squeeze('left', false);
  g.reach('left', knob(0), 20);
  g.squeeze('left');
  assert.ok(player.left.fixture);
  g.squeeze('right', false);
  g.step(2);
  assert.ok(!player.left.fixture);
  assert.equal(rod.mode, 'in');
});

test('sometimes it is not a fish', async () => {
  const g = await angler({ luck: 3 }), { rod, level } = g, { haunts } = level.lake;
  g.cast();
  rod.wait = 0.3;
  g.bite();
  g.step(10);
  level.lake.draw(g.player.headPos, null, 28);
  level.fishing.heavy = 0;
  const roll = Math.random;
  Math.random = () => 0.02;
  g.yank();
  Math.random = roll;
  assert.equal(rod.mode, 'on');
  assert.ok(rod.catch.kind < 0 && !rod.fish);
  g.play(false);
  assert.ok(rod.mode === 'in' && rod.snapped > 0, 'the line does not hold it');
  assert.equal(haunts.last, 'caught');
  g.step(2);
  const f = haunts.figures[0], y = f.y;
  assert.ok(hypot(f.x - g.player.headPos.x, f.z - g.player.headPos.z) < 4.5 && !hasDock(f.x, f.z, 0.2), 'right there');
  g.step(200);
  assert.ok(f.y > y + 0.4, 'it comes up');
  g.step(700);
  assert.ok(!haunts.figures.includes(f), 'and goes again');
  assert.ok(level.fishing.heavy > 100, 'not twice in a row');
});

test('with a fish on the line and nobody holding the rod, the fish is gone', async () => {
  const g = await angler(), { rod, level } = g;
  g.cast();
  rod.wait = 0.3;
  g.bite();
  g.step(15);
  g.yank();
  const { fish } = rod;
  assert.ok(fish);
  g.squeeze('right', false);
  g.step(30);
  assert.ok(rod.mode === 'in' && !rod.fish && !fish.caught && level.fishing.mine.length === 0);
});

test('at a keyboard: F casts, strikes and reels, E takes it off', async () => {
  const g = await angler(), { rod, level, player, ctx } = g;
  g.squeeze('right', false);
  ctx.renderer.xr.isPresenting = false;
  const [x, z] = onDock(12.4);
  player.rig.position.set(x, DOCK.top, z);
  player.yaw = OUT; player.pitch = 0;
  g.step(80);
  rod.object.position.copy(player.headPos);
  player._desktopGrab();
  assert.ok(player.desktopHeld === rod);
  g.step(30);
  level.desktopUse(player);
  for (let i = 0; rod.flying && i < 300; i++) g.step(1);
  const [s] = toDock(rod.end.x, rod.end.z);
  assert.ok(s > 16 && s < 25 && rod.mode === 'out', `${s}`);
  rod.wait = 0.4;
  g.bite();
  level.desktopUse(player);
  assert.equal(rod.mode, 'on');
  for (let t = 0; rod.mode === 'on' && t < 90; t += DT) { if (rod.strain < 0.6) player.keys.add('KeyF'); else player.keys.delete('KeyF'); g.step(1); }
  player.keys.clear();
  assert.equal(rod.mode, 'up');
  const { fish } = rod;
  player._desktopGrab();
  assert.ok(player.desktopHeld === fish);
  assert.ok(!rod.heldBy && rod.mode === 'in');
  g.step(200);
  assert.ok(rod.resting && rod.object.position.y < 0.4);
});

test('which one it is depends on how deep it is there, and the hour', () => {
  const many = (deep, night) => { const n = KINDS.map(() => 0); for (let i = 0; i < 2000; i++) n[whatBites(deep, night, (i + 0.5) / 2000)]++; return n; };
  const shallow = many(1, false), day = many(5, false), night = many(5, true);
  LIVES.forEach((l, i) => { assert.equal(shallow[i] > 0, l.deep <= 1, KINDS[i].id); assert.ok(day[i] > 0 && night[i] > 0); });
  assert.ok(night[3] > day[3] * 3, 'the Wick comes up at night');
  assert.ok(Math.max(...day) < 1400, 'no kind is nearly all of them');
});

test('wood floats, and washes up; a hammer goes to the bottom, and stays there', async () => {
  const { level, step, quiet } = await game({ seed: 5 });
  quiet('day');
  const rod = level.fishing.rods[1], plank = level.items.find((it) => it.kind === 'board' && !it.crate), { hammer } = level;
  for (const [it, s, w] of [[rod, 14.6, 3.4], [plank, 4, 4.5], [hammer, 15, 1.5]]) {
    it.object.visible = true;
    it.object.position.copy(at(s, w, 0.8));
    it.resting = false;
    it.velocity.set(0, 0, 0);
  }
  const from = [rod, plank].map((it) => fromBank(it.object.position.x, it.object.position.z));
  step(72 * 8);
  for (const it of [rod, plank]) assert.ok(abs(it.object.position.y - WATER) < 0.05 && !it.resting, `${it.kind} floats (${it.object.position.y})`);
  const { x, y, z } = hammer.object.position;
  assert.ok(hammer.resting && abs(y - bedAt(x, z)) < 0.1, 'the hammer lies on the bed');
  for (let i = 0; i < 100 && !(rod.resting && plank.resting); i++) step(72);
  [rod, plank].forEach((it, i) => {
    const d = fromBank(it.object.position.x, it.object.position.z);
    assert.ok(it.resting && d < from[i] - 1.5, `${it.kind}: from ${from[i].toFixed(1)} to ${d.toFixed(1)} m off the bank`);
  });
});
