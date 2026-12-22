// What the monsters do, run without any drawing: they come and go on foot, keep still while you look
// at them, and can only get you when the lights are out (or out in the woods).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { CollisionWorld } from '../src/collision.js';
import { Walker } from '../src/game/creature.js';
import { Hollow } from '../src/game/hollow.js';
import { Stilt } from '../src/game/stilt.js';
import { Crawler } from '../src/game/crawler.js';
import { Entrance } from '../src/game/barricade.js';
import { FloorMap, Ways } from '../src/game/nav.js';
import { ANIMS, CREATURE_STATES } from '../src/net/cabin-sync.js';
import { seeded } from '../src/levels/build.js';

Walker.prototype._load = () => {}; // nothing is drawn here, so they need no models

const DT = 1 / 60;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** A clearing with a cabin 6 m square in the middle of it (a window on the left, a door at the back), in some woods (one tree in three is bare). */
function night() {
  const world = new CollisionWorld(), rnd = seeded(3), trees = [];
  for (let x = -100; x <= 100; x += 6) for (let z = -100; z <= 100; z += 6) {
    const t = { x: x + rnd() * 3, z: z + rnd() * 3, r: 0.3 }, d = Math.hypot(t.x, t.z);
    if (d > 8 && d < 100) trees.push({ ...t, bare: trees.length % 3 === 0 });
  }
  const forest = {
    trees, edgeAt: () => 110,
    around(x, z, r, out = []) { out.length = 0; for (const t of trees) if (Math.hypot(t.x - x, t.z - z) < r + t.r) out.push(t); return out; },
  };
  const level = { world, forest, group: new THREE.Group(), addCollider: (c) => world.add(c), groundAt: () => 0 };
  const e = {
    id: 'left-window', name: 'left window', kind: 'window', model: new Entrance('left-window', 'window', 3), boards: [null, null, null],
    center: V(-3, 1.4, 0), normal: V(-1, 0, 0), along: V(0, 0, 1), outside: V(-4, 0, 0), inside: V(-1.7, 0, 0), lastWatched: 0,
  };
  const door = { id: 'back-door', kind: 'door', model: new Entrance('back-door', 'door', 2), center: V(0, 1, -3), inside: V(0, 0, -2.2), outside: V(0, 0, -4) };
  const heard = [], sfx = { play: (name) => heard.push(name) };
  const me = { id: 'me', pos: V(0, 0.7, 0), dir: V(0, 0, -1) };
  const ctx = {
    heads: [me], sight: 26, world, ears: me.pos, powerOn: true, prey: null, windows: [e],
    run: 3.6, pace: 1.6, speed: 3.2, strikeEvery: 2, fuseSpot: V(1.5, 0, -1.5), fusePos: V(1.5, 1.4, -2.5),
    isInside: (p) => Math.abs(p.x) < 3 && Math.abs(p.z) < 3,
    strike: () => { e.model.breached = true; }, clawAt: () => true, wayOut: () => e, entranceNear: () => e, free: () => true,
    openDoor: (d, dt) => { d.model.openness = Math.min(1, d.model.openness + dt); return true; },
    noteVisit() {}, gotIn() { ctx.got = (ctx.got || 0) + 1; }, near() { ctx.followed = true; },
    smash: (last) => { ctx.blows = (ctx.blows || 0) + 1; if (last) ctx.powerOn = false; },
    caught: (head) => { ctx.dead ||= head; },
  };
  const none = { x: 999, z: 999 };
  ctx.ways = new Ways({
    nav: { box: [-3.5, 3.5, -3.5, 3.5], porch: [999, 999, 999, 999], gate: none, porchIn: none },
    floor: new FloorMap([-3, 3, -3, 3], () => false), inside: ctx.isInside,
    doors: [{ door, inside: door.inside, middle: door.center, outside: door.outside, passable: (goingOut) => goingOut || door.model.openness > 0.75 }],
  });
  return { level, sfx, heard, ctx, me, e };
}

/**
 * Run a monster for a while. Fails if it ever turns up near someone, jumps, goes any way but the way it
 * faces (slow steps aside behind a trunk are fine), or keeps starting a clip over. `each` may end it by
 * returning true.
 */
function run(cr, ctx, seconds, each = () => false, { fastest = 4.6 } = {}) {
  const p = cr.root.position, was = V(0, 0, 0);
  let shown = cr.root.visible, state = cr.state, far = 0, wrong = 0, seq = cr.seq, over = 0;
  was.copy(p);
  for (let t = 0; t < seconds; t += DT) {
    cr.update(DT, ctx);
    const step = Math.hypot(p.x - was.x, p.z - was.z), away = Math.min(...ctx.heads.map((h) => Math.hypot(h.pos.x - p.x, h.pos.z - p.z)));
    if (cr.root.visible !== shown) assert.ok(away > 20, `it ${shown ? 'vanishes' : 'appears'} ${away.toFixed(1)} m away`);
    else if (shown && !['climb', 'climbIn'].includes(cr.state) && !['climb', 'climbIn'].includes(state)) {
      assert.ok(step < fastest * DT + 1e-6, `it goes ${(step / DT).toFixed(1)} m/s (${state} to ${cr.state})`);
      far += step;
      if (step > 1e-5 && !(cr.hidden && step < 0.5 * DT)) {
        const ahead = -((p.x - was.x) * Math.sin(cr.root.rotation.y) + (p.z - was.z) * Math.cos(cr.root.rotation.y)) / step;
        if (ahead < 0.5) wrong += step;
      }
    }
    over = cr.seq === seq ? 0 : over + 1;
    assert.ok(over < 4, `it plays ${cr._wanted} from the top every frame (${state} to ${cr.state})`);
    was.copy(p); shown = cr.root.visible; state = cr.state; seq = cr.seq;
    if (each(t)) break;
  }
  assert.ok(wrong < 1.5 + far * 0.02, `it goes the way it faces (${wrong.toFixed(2)} of ${far.toFixed(0)} m it did not)`);
  return far;
}
const apart = (cr, h) => Math.hypot(cr.root.position.x - h.pos.x, cr.root.position.z - h.pos.z);
/** Put one straight inside. */
function inside(cr, ctx, x, z) {
  cr._comeFrom({ x, z }, { x: 0, z: 0 });
  if (cr instanceof Crawler) { cr.state = 'landed'; cr.timer = 1; } else cr._indoors(ctx);
}

test('the Stilt starts far off in the dark and follows you on foot, every step of the way', () => {
  for (let i = 0; i < 4; i++) {
    const { level, sfx, ctx, me } = night(), stilt = new Stilt(level, sfx);
    me.pos.set(20, 0.7, 12);
    ctx.prey = me;
    stilt.arrive();
    run(stilt, ctx, 1, () => stilt.root.visible);
    assert.ok(apart(stilt, me) > 44, `it starts ${apart(stilt, me).toFixed(0)} m away`);
    const from = apart(stilt, me);
    // You stand with your back to it.
    const gone = run(stilt, ctx, 120, () => { me.dir.set(me.pos.x - stilt.root.position.x, 0, me.pos.z - stilt.root.position.z).normalize(); return ctx.dead; });
    assert.equal(ctx.dead, me, 'in the end it gets you');
    assert.ok(gone > from - 3, `having walked all ${from.toFixed(0)} m (${gone.toFixed(0)} m)`);
    assert.ok(ctx.followed, 'and you were told something was behind you');
  }
});

test('the Stilt stands still while you look at it', () => {
  const { level, sfx, ctx, me } = night(), stilt = new Stilt(level, sfx);
  me.pos.set(20, 0.7, 12);
  ctx.prey = me;
  stilt.arrive();
  const look = (at) => me.dir.set(stilt.root.position.x - me.pos.x, 0, stilt.root.position.z - me.pos.z).normalize().multiplyScalar(at ? 1 : -1);
  run(stilt, ctx, 90, () => { look(false); return stilt.root.visible && apart(stilt, me) < 12 && stilt.gauge.speed > 1; });
  run(stilt, ctx, 0.7, () => { look(true); });
  const was = stilt.root.position.clone();
  run(stilt, ctx, 8, () => { look(true); });
  assert.ok(stilt.root.position.distanceTo(was) < 0.05, 'not a step in eight seconds');
  assert.ok(!ctx.dead);
  run(stilt, ctx, 60, () => { look(false); return ctx.dead; });
  assert.ok(ctx.dead, 'then you turn your back');
});

test('it hides behind a bare trunk if there is one, where its face shows when it peeks', () => {
  const { level, sfx, ctx, me } = night(), stilt = new Stilt(level, sfx), from = { x: 40, z: 24 };
  me.pos.set(20, 0.7, 12);
  me.dir.set(-1, 0, 0);
  ctx.prey = me;
  const way = (t) => Math.hypot(t.x - from.x, t.z - from.z), left = (t) => Math.hypot(t.x - me.pos.x, t.z - me.pos.z);
  const near = level.forest.trees.filter((t) => way(t) < 8.5 && left(t) < left(from) - 2);
  assert.ok(near.length > 2, `${near.length} trunks to choose from`);
  for (const t of near) t.bare = false;
  const bare = near[near.length - 1];
  bare.bare = true;
  stilt._comeFrom(from, me.pos);
  stilt.state = 'lurk';
  run(stilt, ctx, 20, () => stilt.hidden);
  assert.equal(stilt.tree, bare);
  assert.ok(stilt.hidden && Math.hypot(stilt.root.position.x - bare.x, stilt.root.position.z - bare.z) < 1);
});

test('from behind a bare trunk they really look round it, and behind a pine they keep still', () => {
  for (const kind of [Stilt, Hollow]) {
    let longest = 0;
    for (let i = 0; i < 8 && longest < 1.3; i++) { // now and then there isn't a bare one on its way
      const { level, sfx, ctx, me, e } = night(), cr = new kind(level, sfx);
      me.pos.set(...(kind === Stilt ? [20, 0.7, 12] : [2, 0.7, 2]));
      me.dir.set(0, -1, 0); // looking at the floor
      if (kind === Stilt) { ctx.prey = me; cr.arrive(); } else cr.visit(e, 'attack', { attackSeconds: 5 });
      let looks = 0, seq = -1, at = null;
      run(cr, ctx, 120, () => {
        const tree = kind === Stilt ? cr.tree : cr.path?.[cr.leg];
        looks = cr.hidden && cr._wanted === 'Peek' && cr.seq === seq && tree === at ? looks + DT : 0;
        if (looks) assert.ok(tree.bare, 'its face would be lost in the needles');
        longest = Math.max(longest, looks);
        seq = cr.seq; at = tree;
        return ctx.dead || !['arrive', 'roam', 'lurk', 'sneak'].includes(cr.state);
      });
    }
    assert.ok(longest > 1.3, `${kind.name}: it looks for ${longest.toFixed(1)} s`);
  }
});

test('close behind you it rises up before it runs, and it cannot run for long', () => {
  const { level, sfx, heard, ctx, me } = night(), stilt = new Stilt(level, sfx);
  me.pos.set(20, 0.7, 12);
  ctx.prey = me;
  stilt._comeFrom({ x: 20, z: 17.5 }, me.pos);
  stilt.state = 'lurk';
  let rose = 0, ran = 0;
  run(stilt, ctx, 1.5, () => { rose += stilt.state === 'rise' ? DT : 0; return stilt.state === 'charge'; });
  assert.ok(rose > 0.9, `${rose.toFixed(1)} s to get away`);
  assert.ok(heard.includes('stilt_spotted'), 'and you hear it');
  // You run for it.
  run(stilt, ctx, 12, () => { me.pos.z -= 3.2 * DT; ran += stilt.state === 'charge' ? DT : 0; return stilt.state === 'backoff'; });
  assert.equal(stilt.state, 'backoff');
  assert.ok(ran < 7 && !ctx.dead, `it gives up after ${ran.toFixed(1)} s`);
});

test('when you get back to the clearing the Stilt lets you go', () => {
  const { level, sfx, ctx, me } = night(), stilt = new Stilt(level, sfx);
  me.pos.set(20, 0.7, 12);
  ctx.prey = me;
  stilt._comeFrom({ x: 30, z: 20 }, me.pos);
  stilt.state = 'lurk';
  run(stilt, ctx, 3);
  ctx.prey = null; // the director's say: see _stiltTurn
  me.pos.set(0, 0.7, 0);
  run(stilt, ctx, 40);
  assert.equal(stilt.state, 'roam');
  assert.ok(Math.hypot(stilt.root.position.x, stilt.root.position.z) > 15, 'it keeps to the woods');
});

test('a Hollow walks in from out of sight, breaks in, and its getting in is not the end', () => {
  const { level, sfx, ctx, me, e } = night(), hollow = new Hollow(level, sfx);
  me.pos.set(2, 0.7, 2);
  me.dir.set(0, -1, 0); // looking at the floor: stared at for long enough, it goes away again
  hollow.visit(e, 'attack', { attackSeconds: 40, strikeEvery: 1.5, speed: 1.8 });
  run(hollow, ctx, 1, () => hollow.root.visible);
  assert.ok(apart(hollow, me) > 26, `out of sight, ${apart(hollow, me).toFixed(0)} m away`);
  run(hollow, ctx, 90, () => hollow.state === 'toPower');
  assert.equal(ctx.got, 1, 'it gets in');
  assert.equal(hollow.state, 'toPower', 'and goes for the lights');
  assert.ok(!ctx.dead);
});

test('with the lights on nothing in the cabin can touch you; once they are out, it can', () => {
  for (const Kind of [Hollow, Crawler]) {
    const { level, sfx, ctx, me } = night(), cr = new Kind(level, sfx);
    me.pos.set(1.3, 0.7, -1.2); // right beside the fuse box
    inside(cr, ctx, -2, 1);
    let lit = 0;
    run(cr, ctx, 40, () => { if (ctx.powerOn) { lit += DT; assert.ok(!ctx.dead, 'not while the lights are on'); } return !ctx.powerOn; });
    assert.equal(ctx.blows, 3, `${Kind.name} beats the fuse box dead`);
    assert.ok(lit > 5, `which takes it a while (${lit.toFixed(1)} s)`);
    run(cr, ctx, 12, () => ctx.dead);
    assert.equal(ctx.dead, me, `then ${Kind.name} gets you in the dark`);
  }
});

test('the lights coming back drives them out', () => {
  for (const Kind of [Hollow, Crawler]) {
    const { level, sfx, ctx, me } = night(), cr = new Kind(level, sfx);
    ctx.powerOn = false;
    me.pos.set(2.5, 0.7, 2.5);
    inside(cr, ctx, -2, -2);
    run(cr, ctx, 5, () => cr.state === 'hunt' && cr.timer <= 0);
    assert.equal(cr.state, 'hunt', `${Kind.name} comes for you in the dark`);
    ctx.powerOn = true; // someone has got to the generator
    run(cr, ctx, 60, () => !cr.busy);
    assert.equal(cr.state, 'away', `${Kind.name} is gone`);
  }
});

test('the hammer: one blow outside, two inside', () => {
  const { level, sfx, ctx, me } = night(), hollow = new Hollow(level, sfx);
  me.pos.set(2, 0.7, 2);
  hollow._comeFrom({ x: -9, z: 0 }, me.pos);
  hollow.state = 'approach'; hollow.entrance = ctx.windows[0]; hollow.speed = 1.6; hollow.visitKind = 'attack';
  assert.equal(hollow.hit(), true);
  run(hollow, ctx, 1.5);
  assert.equal(hollow.state, 'leave');

  const second = new Hollow(level, sfx);
  ctx.powerOn = false;
  second.hits = 0;
  inside(second, ctx, -2, -2);
  second.hit();
  assert.equal(second.hit(), false, 'one blow at a time');
  run(second, ctx, 1.1);
  assert.equal(second.state, 'hunt', 'the first only staggers it');
  second.hit();
  run(second, ctx, 1.1);
  assert.equal(second.state, 'leave', 'the second drives it out');
});

test('the crawler is nowhere near when it sets out, and lets you see it before it comes', () => {
  const { level, sfx, ctx, me } = night(), crawler = new Crawler(level, sfx);
  me.pos.set(0, 0.7, 9);
  crawler.hunt(me);
  run(crawler, ctx, 1, () => crawler.root.visible);
  assert.ok(apart(crawler, me) > 26, `${apart(crawler, me).toFixed(0)} m away`);
  let stared = 0;
  run(crawler, ctx, 60, () => {
    me.dir.set(crawler.root.position.x - me.pos.x, 0, crawler.root.position.z - me.pos.z).normalize();
    stared += crawler.state === 'emerge' ? DT : 0;
    return ctx.dead;
  });
  assert.ok(stared > 0.6, `it holds your eye for ${stared.toFixed(1)} s`);
  assert.equal(ctx.dead, me);
});

test('everything the monsters do has a name the network knows', () => {
  for (const file of ['creature', 'hollow', 'stilt', 'crawler']) {
    const code = fs.readFileSync(new URL(`../src/game/${file}.js`, import.meta.url), 'utf8');
    for (const [, state] of code.matchAll(/this\.state = (?:[^;'\n]*\? )?'(\w+)'/g)) assert.ok(CREATURE_STATES.includes(state), `${file}: state ${state}`);
    for (const [, clip] of code.matchAll(/this\.play\('(\w+)'/g)) assert.ok(ANIMS.includes(clip), `${file}: clip ${clip}`);
  }
});
