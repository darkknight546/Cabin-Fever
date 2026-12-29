// What lives in the attic: asleep there's nothing to hear of it, fed it stays that way, and on a night that it
// hasn't been, the cabin is no place for anyone from midnight until the sun is up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, V, DT } from './whole.js';
import { ATTIC, FLOOR, H, IN_X, IN_Z, PITCH, STAIRS, underY } from '../src/levels/cabin-build.js';
import { CELLAR } from '../src/levels/cellar.js';
import { Trail } from '../src/game/shell.js';
import { cabinSnapshot, CabinMirror } from '../src/net/cabin-sync.js';
import { WAKES } from '../src/game/spiders.js';

const { abs, max, min } = Math;
const BY_THE_DOOR = V(1.2, FLOOR + 0.6, 3), OUTSIDE = V(1.2, 0.6, 7.6), UP_THERE = V(1.2, ATTIC.floor + 0.6, 0.3);
const OURS = /^spider_/;

/** The cabin on that night of the long game (or the short one), nobody has fed them yet, and they know their way about it. */
async function cabin({ night = 3, long = true, at = BY_THE_DOOR } = {}) {
  const g = await game({ night, seed: 5 }), { level, director, step, heard, told, ctx } = g, { spiders } = level, loops = new Map();
  Object.assign(ctx.sfx, {
    loop(name, volume) { loops.set(name, volume); },
    only(names) { for (const name of loops.keys()) if (!names.includes(name)) loops.set(name, 0); },
  });
  if (!long) director.clock.lengthScale = 0.5;
  g.quiet();
  g.stand(at);
  step(2);
  await spiders.dolls.loaded;
  while (!spiders.ready) spiders.prepare(1e9);
  heard.length = told.length = 0;
  /** So many seconds, or until that. How many it took. */
  const run = (seconds, until = null) => step(Math.round(seconds / DT), until && (() => until())) * DT;
  /** It turns that part of the night, just now. */
  const turns = (phase) => {
    const { clock } = director;
    while (clock.next.id !== phase) { clock.skipTo(clock.next.id); }
    clock.timeInPhase = clock.duration - DT / 2;
    step(1);
    assert.equal(clock.phase.id, phase);
    g.quiet();
  };
  const all = () => [...spiders.bigs.map((b) => b.doll.pos), ...spiders.brood.list.map((m) => m.climber.pos)];
  return { ...g, spiders, loops, run, turns, all, sounds: () => heard.filter((name) => OURS.test(name)), loud: () => [...loops].some(([name, volume]) => OURS.test(name) && volume > 0) };
}
const poses = (points) => points.map((p) => p.toArray().join());
/** Is that somewhere in the house, attic and cellar and all? */
const inTheHouse = (p) => {
  const down = p.x > STAIRS.x0 - 0.1 && p.x < CELLAR.x1 + 0.1 && p.z > CELLAR.z0 - 0.1 && p.z < CELLAR.z1 + 0.1;
  return abs(p.x) < IN_X + 0.1 && abs(p.z) < IN_Z + 0.1 && p.y < max(H, underY(p.z)) + 0.05 && p.y > (down || p.z < STAIRS.z1 + 0.05 ? CELLAR.floor : FLOOR) - 0.05;
};

test('asleep they are dead still and make no sound at all, however long you look at them', async () => {
  const { spiders, step, all, sounds, loud, player, level } = await cabin({ night: 6, at: UP_THERE });
  assert.equal(spiders.stage, 'asleep');
  assert.equal(spiders.bigs.length, 8);
  assert.ok(spiders.brood.list.length > 170, `${spiders.brood.list.length} small ones`);
  for (const p of all()) assert.ok(p.y > ATTIC.floor - 0.25 && p.y < underY(p.z) && abs(p.x) < ATTIC.x + 0.05 && abs(p.z) < ATTIC.z + 0.05, `one sleeps at ${p.toArray().map((v) => v.toFixed(2))}`);
  assert.ok(level.attic.holds(player.headPos));
  const was = poses(all());
  step(72 * 20);
  assert.deepEqual(poses(all()), was);
  assert.deepEqual(sounds(), []);
  assert.ok(!loud());
  // They're solid: your hand stops at one.
  assert.ok(spiders.solid.every((c) => c.enabled));
});

test('from anywhere in the house there is a way for them to anywhere else', async () => {
  const { spiders, level } = await cabin(), { ways, nets, brood, bigs } = spiders;
  const left = (trail, p) => trail.length(trail.net.spotBy(p, 0.6));
  for (const m of brood.list) assert.ok(left(ways.down, m.nest.pos) < 9, `a small one at ${m.nest.pos.toArray().map((v) => v.toFixed(2))} gets down`);
  for (const b of bigs) assert.ok(left(ways.seats, b.nest.pos) < 16, `big one ${b.i} gets to a window`);
  // Heads in every corner, under the table, down in the cellar and on the stairs.
  const spots = [V(-4.4, FLOOR, 3.4), V(4.4, FLOOR, 3.4), V(4.4, FLOOR, -3.4), V(0, FLOOR, -3.2), V(-3.4, FLOOR, 0.2), V(0, FLOOR, 1.5), V(-2.2, CELLAR.floor, -3), V(-4.3, -1.1, -2), V(1, ATTIC.floor, 1)];
  for (const [name, net] of Object.entries(nets)) for (const at of spots) {
    const trail = new Trail(net);
    trail.lead([at.clone().setY(at.y + 0.3), at.clone().setY(at.y + 0.12)]);
    while (trail.busy) trail.work(1e6);
    for (const b of bigs) assert.ok(left(trail, b.nest.pos) < 22, `a ${name} one from ${b.nest.pos.toArray()} to ${at.toArray()}: ${left(trail, b.nest.pos)}`);
  }
  assert.ok(level.entrances.filter((e) => e.kind === 'window').every((e) => [-1, 1].some((s) => left(ways.home, e.center.clone().addScaledVector(e.along, s * (e.width / 2 + 0.22)).addScaledVector(e.normal, -0.35)) < 25)));
});

test('fed they sleep through the night, and nobody hears of them', async () => {
  const { spiders, turns, run, told, sounds, loud, all, director } = await cabin();
  assert.ok(spiders.hungry);
  spiders.fed = true;
  const was = poses(all());
  for (const phase of ['dusk', 'nightfall', 'midnight', 'deepnight']) { turns(phase); run(3); }
  assert.equal(spiders.stage, 'asleep');
  assert.equal(director.clock.state, 'running');
  assert.deepEqual(poses(all()), was);
  assert.deepEqual(sounds(), []);
  assert.ok(!loud());
  assert.ok(!told.some((t) => /fed|attic|theirs/i.test(t)), told.join(' | '));
});

test('every day they want one, from the very first one on, in the short game and in the long one', async () => {
  const { spiders, director: { clock }, level } = await cabin({ night: 1 });
  for (const [long, nights] of [[true, 7], [false, 5]]) {
    clock.lengthScale = long ? 1 : 0.5;
    for (clock.night = 1; clock.night <= nights; clock.night++) {
      for (const phase of ['day', 'dusk', 'nightfall']) { clock.skipTo(phase); assert.ok(spiders.hungry && spiders.takes, `${long ? 'long' : 'short'} game, day ${clock.night}, ${phase}`); }
      spiders.fed = true;
      assert.ok(!spiders.hungry && spiders.takes, 'one is enough, but they would take another');
      level.restock();
    }
  }
});

test('not fed on day 1 of the short game, they have the cabin that same night already, and the next day they are hungry again', async () => {
  const { spiders, director, turns, run, stand, told } = await cabin({ night: 1, long: false, at: OUTSIDE }), { clock } = director;
  for (const phase of ['dusk', 'nightfall']) { turns(phase); run(3); }
  assert.ok(run(10, () => spiders.stage === 'restless') < 10, 'you hear them wake');
  turns('midnight');
  assert.ok(spiders.holds && !spiders.takes);
  assert.ok(run(20, () => spiders.stage === 'hold') < 20 && clock.is('midnight'), 'and it is theirs long before midnight is over');
  turns('sunrise');
  assert.ok(run(20, () => clock.night === 2) < 20);
  assert.ok(clock.state === 'running' && spiders.stage === 'asleep' && spiders.hungry && spiders.takes);
  // Whoever stays in there that first night is dead.
  for (const phase of ['dusk', 'nightfall']) turns(phase);
  stand(BY_THE_DOOR);
  told.length = 0;
  turns('midnight');
  run(40, () => clock.state === 'lost');
  assert.equal(clock.lostReason, 'The spiders got you in the cabin.');
});

test('a fish that somebody has left lying about up there does as well, once there is nobody to see it go', async () => {
  const { spiders, level, run, stand, sounds } = await cabin({ night: 1, at: UP_THERE }), { fish, attic } = level;
  const lay = (x, z) => { const f = fish.land(9, 4); f.object.position.set(x, ATTIC.floor + 0.3, z); level.onRelease(f, V(0, 0, 0)); return f; };
  const one = lay(0.8, 1.1);
  run(10);
  assert.ok(one.caught && one.resting && one.object.position.y > ATTIC.floor && !spiders.fed, 'not while you are up there');
  stand(BY_THE_DOOR);
  attic.hatch.fling();
  run(1);
  assert.ok(attic.hatch.open > 0 && one.caught, 'nor while the trapdoor is open');
  stand(OUTSIDE);
  assert.ok(run(30, () => !one.caught) < 30);
  assert.ok(attic.hatch.open === 0 && !one.object.visible && spiders.fed && !spiders.hungry, 'gone, and that is it for today');
  assert.deepEqual(sounds(), [], 'without a sound');
  // Down in the cabin nobody touches yours.
  const other = fish.land(9, 4);
  other.object.position.set(0.9, FLOOR + 0.3, 1.1);
  level.onRelease(other, V(0, 0, 0));
  run(10);
  assert.ok(other.caught);
});

test('they take one again the next day, also if whoever ran the game left at sunrise', async () => {
  const { spiders, director, turns, run, level } = await cabin({ night: 1, at: OUTSIDE });
  turns('midnight');
  run(20);
  turns('sunrise');
  run(1);
  assert.ok(spiders.stage === 'home' && spiders.out);
  director.dayTimer = 0.1; // (for the one who has it from here on the next day may begin before they're all back)
  run(0.5);
  assert.ok(director.clock.night === 2 && spiders.hungry && spiders.takes && !spiders.holds);
  assert.ok(level.spiders === spiders);
});

const OF_THEM = /attic|fish|fed|hungry|theirs|coming down|awake/i;

test('you are told how to feed them, in the morning, and never what they are up to', async () => {
  const { spiders, director, turns, run, told, player } = await cabin({ at: OUTSIDE }), { clock } = director;
  clock.timeInPhase = 0;
  run(12);
  assert.deepEqual(told.filter((t) => OF_THEM.test(t)), ['Feed the attic every day before midnight: lay a fish on the stone in the middle of the cabin, and pull down the rope until something takes it. Rods are in the orange crates.']);
  assert.match(director.statusLines()[2], /fishing rods are in the orange crates.*The attic wants a fish/, 'and the menu says so all day');
  told.length = 0;
  for (const phase of ['dusk', 'nightfall']) { turns(phase); run(3); }
  clock.timeInPhase = clock.duration - 50;
  run(49);
  turns('midnight');
  run(30);
  assert.match(director.statusLines()[2], /Keep out/);
  assert.ok(spiders.holds && !player.watching);
  assert.ok(!told.some((t) => OF_THEM.test(t)), told.join(' | '));
});

test('with the menu open there is that to read, and how to feed them after it', async () => {
  const { director, run, told, ctx, player } = await cabin({ at: BY_THE_DOOR });
  const { VRMenu } = await import('../src/vrmenu.js'), { Unstuck } = await import('../src/unstuck.js'), menu = new VRMenu(ctx, new Unstuck(ctx)), { hint } = menu;
  let lines = [];
  hint.set = (what) => { lines = what; };
  run(12, () => told.some((t) => /^Feed the attic/.test(t)));
  const left = player.bannerTime;
  assert.ok(left > 4 && player.bannerPanel.visible);
  menu.open();
  run(4);
  assert.ok(!player.bannerPanel.visible && player.bannerTime === left, 'that line waits meanwhile');
  assert.ok(hint.visible && lines.join(' ') === director.statusLines()[2]);
  menu.close();
  run(0.1);
  assert.ok(player.bannerPanel.visible && player.bannerPanel.material.opacity === 1);
  run(left);
  assert.ok(player.bannerTime <= 0);
  // However much there is to say there, it all fits.
  const { height } = hint.geometry.parameters;
  for (const on of [true, false]) for (const phase of ['day', 'dusk', 'nightfall']) {
    director.powerOn = on;
    director.clock.skipTo(phase);
    menu.open();
    assert.ok(lines.length <= 5 && lines.length * 0.032 < height, `${phase}: ${lines.length} lines`);
    menu.close();
  }
});

test('once you have fed them yourself you are not told how any more', async () => {
  const kept = new Map(), was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) } });
  try {
    for (const [mine, again] of [[false, true], [true, false]]) { // (somebody else does it, and then you)
      const { level, director, run, told, step } = await cabin({ at: OUTSIDE }), { pulley } = level, fish = level.fish.land(0);
      director.clock.timeInPhase = 0;
      fish.object.position.set(0, 0.6, -0.05);
      assert.ok(pulley.tray.take(fish, mine));
      pulley.open = 2.6;
      step(1);
      assert.ok(pulley.taken !== null, 'it is taken');
      director.clock.night = 4;
      level.restock();
      run(12);
      assert.equal(told.filter((t) => OF_THEM.test(t)).length, again ? 1 : 0, mine ? 'you did it' : 'you only saw it');
    }
  } finally { if (was) Object.defineProperty(globalThis, 'localStorage', was); else delete globalThis.localStorage; }
});

test('without a fish they wake up one by one before midnight, louder and louder; with one they go back to sleep', async () => {
  const { spiders, director, turns, run, all, loops, sounds, heard, stand, level } = await cabin(), { clock } = director, { bigs } = spiders;
  const loud = () => loops.get('spider_swarm') ?? 0, awake = () => bigs.filter((b) => b.awake).length, asleep = poses(all());
  turns('nightfall');
  clock.timeInPhase = clock.duration - WAKES - 2;
  run(1.8);
  assert.ok(spiders.stage === 'asleep' && !sounds().length && !loud(), 'not a sound until then');
  const at = [];
  for (let i = 0; i < 3; i++) { run(11); at.push([loud(), awake()]); }
  assert.ok(at.every(([l, n], i) => l > (at[i - 1]?.[0] ?? 0.05) && n > (at[i - 1]?.[1] ?? 0)), JSON.stringify(at));
  assert.ok(!spiders.holds && !spiders.awake && spiders.hungry && level.attic.hatch.open === 0);
  assert.ok(sounds().includes('spider_hiss') && sounds().includes('spider_scurry'));
  assert.ok(all().every((p) => p.y > H), 'they are all still up there');
  // Fed at the last moment...
  spiders.fed = true;
  run(0.2);
  assert.ok(run(12, () => spiders.stage === 'asleep') < 12);
  assert.deepEqual(poses(all()), asleep);
  assert.ok(!loud());
  heard.length = 0;
  turns('midnight');
  run(20);
  assert.ok(spiders.stage === 'asleep' && !sounds().length, 'they sleep through the night');
  // ...or not at all.
  spiders.fed = false;
  clock.skipTo('nightfall');
  clock.timeInPhase = clock.duration - 3;
  stand(OUTSIDE);
  run(2.5);
  assert.equal(spiders.stage, 'restless');
  turns('midnight');
  assert.ok(spiders.stage === 'stir' && spiders.holds && bigs.every((b) => b.awake));
});

test('not fed, they come down at midnight, and whoever stays inside is dead', async () => {
  const { spiders, director, turns, run, sounds, loud, level, heard } = await cabin();
  turns('midnight');
  assert.ok(spiders.holds);
  // There's time to get out, by the door.
  const took = run(40, () => director.clock.state === 'lost');
  assert.equal(director.clock.lostReason, 'The spiders got you in the cabin.');
  assert.ok(took > 7 && took < 25, `after ${took.toFixed(1)} s`);
  assert.ok(level.attic.hatch.open > 2.5, 'the trapdoor is wide open');
  assert.ok(heard.includes('hatch_slam'));
  for (const name of ['spider_hiss', 'spider_tap', 'spider_scurry']) assert.ok(sounds().includes(name), name);
  // And then it's quiet, for the defeat screen.
  heard.length = 0;
  run(3);
  assert.deepEqual(sounds(), []);
  assert.ok(!loud());
});

test('even in the cellar, and in the corner behind the bed', async () => {
  for (const at of [V(-2.2, CELLAR.floor + 0.6, -3), V(-4.4, FLOOR + 0.6, 2.4)]) {
    const { director, turns, run } = await cabin({ at });
    turns('midnight');
    const took = run(45, () => director.clock.state === 'lost');
    assert.equal(director.clock.lostReason, 'The spiders got you in the cabin.', `at ${at.toArray()}`);
    assert.ok(took < 32, `after ${took.toFixed(1)} s`);
  }
});

test('outside they let you be. The house is theirs until the sun is up, and then they go home and sleep', async () => {
  const { spiders, director, turns, run, all, level, loops, sounds, heard, told, step } = await cabin({ at: OUTSIDE }), { brood, bigs } = spiders, asleep = poses(all());
  turns('midnight');
  run(45);
  assert.equal(spiders.stage, 'hold');
  assert.equal(director.clock.state, 'running');
  assert.ok(director.living().length === 1, 'nobody out here is hurt');
  const down = brood.list.filter((m) => m.climber.pos.y < H + 0.02).length;
  assert.ok(down > 0.95 * brood.list.length, `${down} of the ${brood.list.length} small ones are all over the house`);
  let astray = null;
  step(72 * 4, () => { astray ??= all().find((p) => !inTheHouse(p))?.toArray(); });
  assert.equal(astray ?? null, null, 'not one of them outside');
  assert.ok(bigs.every((b) => b.doll.pos.y < H), 'the big ones are down');
  // And in the end some of them sit at the windows, looking out.
  assert.ok(run(40, () => bigs.filter((b) => b.sits > 0).length > 1) < 40, 'at the windows');
  turns('deepnight');
  run(5);
  assert.equal(spiders.stage, 'hold');
  assert.ok(level.attic.hatch.open > 2.5, 'nobody shuts it on them');
  // The sun comes up.
  turns('sunrise');
  assert.equal(spiders.stage, 'home');
  assert.ok(run(13.5, () => spiders.stage === 'asleep') < 13.5, 'home before the day begins');
  assert.equal(director.clock.night, 3, 'still that morning');
  assert.deepEqual(poses(all()), asleep, 'every one where it was');
  step(2);
  heard.length = 0;
  assert.ok(run(30, () => director.clock.night === 4) < 30);
  run(12);
  assert.deepEqual(sounds(), []);
  assert.ok(![...loops].some(([name, volume]) => OURS.test(name) && volume > 0));
  assert.equal(level.attic.hatch.open, 0, 'and it is shut');
  assert.ok(spiders.hungry && /^Feed the attic/.test(told.at(-1)), 'and hungry again');
});

test('stay about up there after dark, any night, and you wake them; but only up there', async () => {
  const { spiders, director, turns, run, stand, told, level } = await cabin({ night: 1, at: UP_THERE });
  run(15);
  assert.equal(spiders.stage, 'asleep', 'by day they sleep on');
  told.length = 0; // (how to feed them)
  turns('nightfall');
  run(4);
  assert.equal(spiders.stage, 'asleep');
  assert.ok(run(6, () => spiders.awake) < 6);
  assert.ok(!told.some((t) => OF_THEM.test(t)), told.join(' | '));
  assert.ok(!spiders.holds, 'it is not the house they are after');
  run(2);
  // Down again in time, and they settle.
  stand(BY_THE_DOOR);
  assert.ok(run(30, () => spiders.stage === 'asleep') < 30);
  assert.equal(director.clock.state, 'running');
  assert.ok([...spiders.bigs.map((b) => b.doll.pos), ...spiders.brood.list.map((m) => m.climber.pos)].every((p) => p.y > H), 'not one of them came down');
  // But not whoever stays.
  stand(UP_THERE);
  assert.ok(run(40, () => director.clock.state === 'lost') < 25);
  assert.equal(director.clock.lostReason, 'The spiders got you in the attic.');
  assert.ok(level.attic.holds(UP_THERE));
});

test('on the roof you are out of the house, also right over them', async () => {
  const top = (x, z) => V(x, underY(z) + 0.16 / Math.cos(PITCH) + 0.6, z), over = top(0.3, 0.9);
  const { spiders, director, turns, step, level, loud, player } = await cabin({ at: over });
  const stay = () => { player.loco.root.copy(over).y -= 0.6; player.loco.velocity.set(0, 0, 0); };
  assert.ok(!level.attic.holds(over));
  // Steps on the roof don't wake them...
  turns('nightfall');
  step(72 * 12, stay);
  assert.equal(spiders.stage, 'asleep');
  assert.ok(!loud());
  // ...and when they come down they don't get anybody through it.
  turns('midnight');
  step(72 * 30, stay);
  assert.equal(spiders.stage, 'hold');
  assert.equal(director.living().length, 1);
  assert.ok([...spiders.bodies.values()].every((b) => !b.reach && !(b.cover > 0)));
});

test('the others keep out of the house that night: what was in there goes, and they come for you in the yard, or climb up after you', async () => {
  const c = await cabin({ night: 4, at: OUTSIDE }), { spiders, director, turns, step, level, player } = c, [hollow] = director.attackers, all = [...director.attackers, director.crawler];
  let at = OUTSIDE;
  const stay = () => { player.loco.root.copy(at).y -= 0.6; player.loco.velocity.set(0, 0, 0); }, go = (to) => { at = to; c.stand(at); };
  // One has got in, and stands at a window looking out at you.
  turns('nightfall');
  hollow._comeFrom({ x: 3, z: 1 }, at);
  hollow.gotIn = true;
  hollow._pursue();
  go(V(1.2, 0.6, 14)); // (too far out for it to come)
  step(72 * 4, stay);
  assert.ok(level.isInside(hollow.position) && hollow.state === 'hunt', hollow.state);
  turns('midnight');
  assert.ok(step(72 * 30, () => { stay(); return !level.isInside(hollow.position); }) < 72 * 30, 'it gets out of there');
  assert.ok(!hollow.gotIn);
  for (const cr of all) cr.hide();
  // Whatever comes by from now on goes for you, in the yard or on the roof, and never sets foot in there.
  const over = V(1.4, level.roof.top(1.6).y + 0.6, 1.6);
  for (const [where, spot, reason] of [['in the yard', V(-4, 0.6, 7.4), 'outside the cabin'], ['on the roof', over, 'up on the roof']]) {
    for (const [who, comes] of [['A Hollow', (cr) => cr.visit(c.way('front-window'), 'fakeout', { speed: 1.6 })], ['The crawler', () => { director.crawlerTimer = 0; }]]) {
      go(spot);
      director.clock.state = 'running';
      director.out.clear();
      let been = false, climbed = false;
      comes(hollow);
      const took = step(72 * 120, () => {
        stay();
        director.clock.timeInPhase = 5;
        been ||= all.some((cr) => cr.root.visible && level.isInside(cr.position));
        climbed ||= all.some((cr) => cr.state === 'clamber');
        return director.clock.state === 'lost';
      }) * DT;
      assert.equal(director.clock.lostReason, `${who} got you ${reason}.`, `${where}, after ${took.toFixed(0)} s`);
      assert.ok(!been && climbed === (spot === over), `${who} ${where}: ${been ? 'it was in the house' : 'how it got to you'}`);
      for (const cr of all) cr.hide();
      c.quiet();
    }
  }
  assert.ok(spiders.holds);
  // Out in the woods you are nobody's but the Stilt's.
  director.clock.state = 'running';
  director.out.clear();
  go(V(-4, 0.6, 22));
  director.stilt.update = () => {};
  hollow.visit(c.way('front-window'), 'fakeout', { speed: 1.6 });
  director.crawlerTimer = 0;
  step(72 * 60, () => { stay(); director.clock.timeInPhase = 5; assert.ok(!all.some((cr) => ['hunt', 'chase'].includes(cr.state)), 'nothing goes for you out there'); });
  assert.equal(director.clock.state, 'running');
});

test('from the ceiling they drop onto the floor, not into it; and off somebody out of doors they are gone', async () => {
  const { spiders, turns, run, step } = await cabin({ at: OUTSIDE }), { brood } = spiders;
  turns('midnight');
  run(24);
  const some = brood.list.filter((m) => m.is === 1).slice(0, 90), drop = (m, x, y, z, v) => { m.climber.pos.set(x, y, z); brood._drop(m, 0, v, 0); };
  assert.equal(some.length, 90, 'most of them are about');
  some.forEach((m, i) => drop(m, -1 + (i % 10) * 0.2, 2.7, 1 + Math.floor(i / 10) * 0.2, -0.02 * i));
  let low = Infinity;
  step(72 * 2, () => { for (const m of some) low = min(low, m.climber.pos.y); });
  assert.ok(some.every((m) => m.is === 1), 'all of them are down');
  assert.ok(low > FLOOR, `one got to ${(low - FLOOR).toFixed(3)} m over the floor`);
  some.slice(0, 20).forEach((m, i) => drop(m, -1 + i * 0.1, 1, IN_Z + 0.2, 0));
  step(36);
  for (const m of some.slice(0, 20)) assert.ok(m.climber.pos.y > H, `one is at ${m.climber.pos.toArray().map((v) => v.toFixed(2))}`); // (another one comes out of the attic)
});

test('a blow with the hammer throws a big one back, and three of them keep it off for a while', async () => {
  const { spiders, director, turns, run, level, sounds, step, player } = await cabin({ at: OUTSIDE });
  turns('midnight');
  run(30);
  const [one] = spiders.bigs, i = director.creatures.length, head = () => one.doll.head;
  one.climber.put(V(2, FLOOR + 0.2, 1.6), V(1, 0, 0));
  Object.assign(one, { state: 'go', sits: 0, goes: 60 });
  run(0.5);
  assert.equal(level.monsterBetween(head().clone().add(V(0.2, 0.2, 0)), head()), i, 'a hammer finds it');
  assert.equal(level.monsterBetween(head().clone().add(V(0, 1, 0)), head().clone().add(V(0, 0.6, 0))), -1);
  const from = one.doll.pos.clone(), ahead = one.climber.ahead.clone();
  level.hitMonster(i);
  assert.equal(one.state, 'hurt');
  run(0.3);
  assert.ok(one.doll.pos.clone().sub(from).dot(ahead) < -0.1, 'back it goes');
  assert.ok(sounds().includes('spider_hiss'));
  for (let k = 0; k < 2; k++) { run(2); level.hitMonster(i); }
  assert.ok(one.keepsOff > 8);
  run(1.8);
  assert.equal(one.state, 'go');
  // And a swing through the small ones scatters them.
  const spot = spiders.brood.list.find((m) => m.is === 1 && m.climber.pos.y < 2).climber.pos.clone();
  level.swat(spot);
  assert.ok(spiders.brood.list.some((m) => m.scared > 0));
  const { id } = player;
  spiders.bodies.set(id ?? 'me', { id: id ?? 'me', head: spot.clone(), hands: [V(), V()], cover: 0.5, on: 0, floor: 0, reach: true });
  level.swat(spot);
  assert.ok(spiders.bodies.get(id ?? 'me').cover < 0.45, 'fewer of them on whoever stands there');
  step(1);
});

test('everybody sees the same: a guest has the big ones where the host has them, and hears who is overrun', async () => {
  const host = await cabin({ at: OUTSIDE }), guest = await cabin({ at: OUTSIDE }), clock = { t: 1e5 };
  const mirror = guest.level.mirror = new CabinMirror(guest.level, { ctx: guest.ctx, now: () => clock.t, renderTime: () => clock.t - 140 });
  let bytes = 0;
  const both = (seconds, until) => {
    for (let i = 0; i < seconds * 72; i++) {
      host.step(1);
      clock.t += 1000 * DT;
      if (i % 7 === 0) { const s = JSON.stringify(cabinSnapshot(host.level)); bytes = max(bytes, s.length); mirror.apply(JSON.parse(s), clock.t); }
      guest.step(1);
      if (until?.()) return i / 72;
    }
    return seconds;
  };
  both(0.5);
  assert.equal(guest.spiders.stage, 'asleep');
  host.turns('midnight');
  both(28);
  assert.equal(guest.spiders.stage, 'hold');
  assert.ok(guest.level.attic.hatch.open > 2.5);
  assert.ok(bytes < 12000, `a snapshot is ${bytes} bytes`);
  const off = host.spiders.bigs.map((b, i) => b.doll.pos.distanceTo(guest.spiders.bigs[i].doll.pos));
  assert.ok(max(...off) < 0.5, `where the host has them, or had them just now: ${off.map((d) => d.toFixed(2))}`);
  assert.deepEqual(guest.spiders.bigs.map((b) => b.awake), host.spiders.bigs.map((b) => b.awake));
  assert.ok(guest.spiders.brood.list.filter((m) => m.climber.pos.y < H).length > 150, 'its own small ones are all over its house too');
  // The host has gone: the guest carries on from there.
  guest.level.mirror = null;
  guest.director.resume();
  guest.quiet();
  const was = guest.spiders.bigs.map((b) => b.doll.pos.clone());
  guest.step(1);
  guest.spiders.bigs.forEach((b, i) => assert.ok(b.doll.pos.distanceTo(was[i]) < 0.1));
  guest.run(5);
  assert.equal(guest.spiders.stage, 'hold');
  assert.ok(guest.spiders.bigs.some((b, i) => b.doll.pos.distanceTo(was[i]) > 0.3), 'and they go on');
  guest.turns('sunrise');
  assert.ok(guest.run(13.5, () => guest.spiders.stage === 'asleep') < 13.5);
});
