// Fishing: the rods in the crates, casting them, what takes the hook, getting it in, and what floats. By a player in a pretend headset.
import test from 'node:test';
import assert from 'node:assert/strict'; // (never assert.equal on things out of the game: it would write all of it out)
import { game, V, DT } from './whole.js';
import { angler, at, OUT, only } from './angler.js';
import { LIVES, WAITS, HANG, Turns } from '../src/game/rod.js';
import { KINDS } from '../src/game/fish.js';
import { DOCK, WATER, onDock, toDock, fromBank, bedAt, hasDock } from '../src/levels/lake-layout.js';

const { abs, floor, hypot, PI } = Math;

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
  const g = await angler(), { rod, level, player } = g;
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
  g.step(120);
  assert.ok(fish.object.position.y > WATER + 0.3 && fish.object.position.distanceTo(rod.tip) < 0.9, 'there it hangs');
  assert.ok(g.unhook() === fish && player.left.held === fish, 'your other hand has it');
  assert.equal(fish.heldBy, 'left');
  g.step(3);
  assert.ok(rod.mode === 'in' && !rod.fish);
  // On the dock it stays; in the water it's gone.
  g.reach('left', at(11.2, -0.5, 1), 20);
  await g.putDown('left');
  g.step(240);
  assert.ok(fish.caught && fish.resting && abs(fish.object.position.y - DOCK.top - fish.restHeight) < 0.02, `it lies there (${fish.object.position.y})`);
  fish.object.position.copy(at(12, -3.4, 1));
  fish.resting = false;
  g.step(200);
  assert.ok(!fish.caught && !fish.object.visible, 'back where it came from');
});

test('what you hear of the reel is the reel: it ticks when it is wound slowly, whirrs when it is quick, and runs when something pulls the line off it', async () => {
  const g = await angler(), { rod, player, heard } = g, hums = new Map(), had = [], count = (name) => heard.filter((n) => n === name).length;
  g.ctx.sfx.loop = (name, loud, fade, from, { as, rate } = {}) => {
    if (!name.startsWith('reel')) return;
    assert.equal(as, `${name} ${rod.index}`);
    if (loud) { hums.set(name, { loud, rate, off: from.distanceTo(player.right.position) }); had.push(name); } else hums.delete(name);
  };
  g.cast();
  assert.ok(heard.includes('reel_click') && heard.includes('rod_cast') && heard.includes('plop'));
  assert.ok(had.includes('reel_run') && !had.includes('reel_wind'), 'off it runs');
  g.step(30);
  assert.equal(hums.size, 0, 'and then it is quiet');
  // Round and round with your other hand: slowly it ticks, quickly it whirrs, and quicker and quicker.
  rod.wait = 1e9;
  const knob = (a) => V(-0.05, -0.052 + 0.055 * Math.cos(a), -0.115 + 0.055 * Math.sin(a)).applyQuaternion(rod.object.quaternion).add(rod.object.position);
  let a = 0;
  const wind = (rounds, seconds) => { heard.length = had.length = 0; g.step(floor(seconds * 72), () => { g.palm('left', knob(a += 2 * PI * rounds * DT)); }); };
  g.reach('left', knob(0), 20);
  g.squeeze('left');
  assert.ok(player.left.fixture?.rod === rod);
  wind(0.24, 0.5);
  wind(0.24, 4);
  assert.ok(count('reel_click') >= 3 && count('reel_click') <= 6 && !had.length, `${count('reel_click')} ticks`);
  wind(0.9, 1.5);
  const slow = hums.get('reel_wind');
  wind(1.8, 1.5);
  const quick = hums.get('reel_wind');
  assert.ok(slow.loud > 0.3 && quick.loud > slow.loud && quick.rate > slow.rate + 0.1, `${slow.loud} ${quick.loud}`);
  assert.ok(quick.off < 0.25 && !had.includes('reel_run'), 'from the reel in your hand');
  assert.ok(count('reel_click') < 3, 'and it does not tick as well');
  g.squeeze('left', false);
  g.reach('left', at(11.6, -0.9, 1.2), 12);
  g.step(60);
  assert.equal(hums.size, 0);
  // Something takes it: the water where the float is, and the line running out as long as nobody holds it back.
  rod.wait = 0.3;
  g.bite();
  g.step(15);
  g.yank();
  assert.equal(rod.mode, 'on');
  assert.ok(count('fish_splash') >= 1);
  had.length = 0;
  g.step(200);
  assert.ok(had.includes('reel_run') && !had.includes('reel_wind'));
  g.squeeze('right', false);
  g.step(3);
  assert.equal(hums.size, 0, 'you have let go of it');
});

test('all you are told is how it is done, near the water, and each thing only until you have done it', async () => {
  const kept = new Map(), lines = (g) => g.told.filter((s) => !/^(There are planks|Feed the attic)/.test(s)); // (those are about the cabin)
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } };
  try {
    for (const all of [[/^Hold the trigger, swing the rod/, /^When the float goes under/, /^Turn the crank/, /^Take it off the hook/], []]) {
      const g = await angler(), { rod } = g;
      g.cast();
      rod.wait = 0.3;
      g.bite();
      g.step(15);
      g.yank();
      g.play();
      assert.equal(rod.mode, 'up');
      g.step(30);
      g.unhook();
      g.step(3);
      const said = lines(g);
      assert.equal(said.length, all.length, said.join(' | '));
      all.forEach((what, i) => assert.match(said[i], what));
    }
    kept.clear();
    const g = await game({ seed: 5 }), rod = g.level.fishing.rods[0];
    g.quiet('day');
    g.stand(V(0, 1.2, 9));
    rod.object.visible = true;
    rod.object.position.copy(g.player.right.position);
    g.squeeze('right');
    assert.ok(g.player.right.held === rod);
    g.step(100);
    assert.deepEqual(lines(g), [], 'nothing about it at the cabin');
  } finally { delete globalThis.localStorage; }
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

test('no kind of fish is rarer than another, not even those that get away', () => {
  assert.equal(LIVES.length, KINDS.length);
  // Somebody who gets everything out, and somebody who loses half of the strong ones.
  for (const keeps of [() => true, (kind) => Math.random() > LIVES[kind].power * 0.6]) {
    const turns = new Turns(), had = KINDS.map(() => 0), first = KINDS.map(() => 0);
    let was = -1;
    for (let i = 0; i < 6000; i++) {
      const kind = turns.bites();
      assert.ok(KINDS[kind] && kind !== was, 'never the same one twice running');
      was = kind;
      if (keeps(kind)) { turns.had(kind); had[kind]++; }
    }
    const all = had.reduce((a, b) => a + b, 0);
    had.forEach((n, i) => assert.ok(abs(n / all - 1 / KINDS.length) < 0.02, `${KINDS[i].id}: ${(100 * n / all).toFixed(1)}%`));
    // And the first one you get could be any of them.
    for (let i = 0; i < 3000; i++) first[new Turns().bites()]++;
    first.forEach((n, i) => assert.ok(abs(n / 3000 - 1 / KINDS.length) < 0.04, `${KINDS[i].id} first: ${n}`));
  }
  // The first ones you get out are one of each.
  for (let i = 0; i < 50; i++) { const turns = new Turns(), got = new Set(KINDS.map(() => { const kind = turns.bites(); turns.had(kind); return kind; })); assert.equal(got.size, KINDS.length); }
  // Whoever can't get one of them in isn't left with that one alone.
  const turns = new Turns(), others = new Set();
  for (let i = 0; i < 200; i++) { const kind = turns.bites(); if (kind !== 1) { turns.had(kind); if (i > 100) others.add(kind); } }
  assert.equal(others.size, KINDS.length - 1);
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
