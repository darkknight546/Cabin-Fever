// What the monsters do, run without any drawing: they come and go on foot, keep still while you look
// at them, leave you alone until one has been let in, and then it's after everybody it may go for (the
// director's rule) until it gets light. The Hollows only ever come by the windows, the crawler by the
// doors: there you can push back, shut them in its face, and send a current through it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { CollisionWorld } from '../src/collision.js';
import { Walker } from '../src/game/creature.js';
import { Hollow, HOLLOW, REELS } from '../src/game/hollow.js';
import { Stilt } from '../src/game/stilt.js';
import { Crawler, CRAWLER, easedOpen, easedFor } from '../src/game/crawler.js';
import { Director } from '../src/game/director.js';
import { Entrance } from '../src/game/barricade.js';
import { FloorMap, Ways, inBox } from '../src/game/nav.js';
import { NIGHT_TUNING } from '../src/game/round.js';
import { ANIMS, CREATURE_STATES } from '../src/net/cabin-sync.js';
import { seeded } from '../src/levels/build.js';

Walker.prototype._load = () => {}; // nothing is drawn here, so they need no models

const DT = 1 / 60;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** A clearing with a cabin 6 m square in the middle of it (a window on the left, a door at the back and one at the front), in some woods (one tree in three is bare). */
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
  const opening = (id, kind, slots, n, more) => ({
    id, name: id.replace('-', ' '), kind, model: new Entrance(id, kind, slots), boards: Array(slots).fill(null), lastWatched: 0,
    center: n.clone().multiplyScalar(3).setY(1.2), normal: n, along: V(-n.z, 0, n.x), outside: n.clone().multiplyScalar(4), ...more,
  });
  const doorway = (id, n) => opening(id, 'door', 2, n, { inside: n.clone().multiplyScalar(2.2), door: { lock: n.clone().multiplyScalar(3.1).add(V(-n.z * 0.37, 1.22, n.x * 0.37)), picked: 0, rattle: 0 } });
  const e = opening('left-window', 'window', 3, V(-1, 0, 0), { inside: V(-1.7, 0, 0) }), doors = [doorway('back-door', V(0, 0, -1)), doorway('front-door', V(0, 0, 1))];
  const isInside = (p) => Math.abs(p.x) < 3 && Math.abs(p.z) < 3;
  const level = { world, forest, group: new THREE.Group(), entrances: [e, ...doors], addCollider: (c) => world.add(c), groundAt: () => 0, isInside, onRoof: () => false, spiders: { holds: false }, outside: (p) => Math.hypot(Math.max(0, Math.abs(p.x) - 3), Math.max(0, Math.abs(p.z) - 3)), forceDoor: (d, open) => { d.model.openness = open; } };
  const heard = [], sfx = { play: (name, at) => { heard.push(name); heard.at = at?.clone?.(); } };
  const me = { id: 'me', pos: V(0, 0.7, 0), dir: V(0, 0, -1) };
  const rule = Object.assign(Object.create(Director.prototype), { level, lingered: new Map() }); // who may go for whom
  const ctx = {
    heads: [me], sight: 26, world, ears: me.pos, powerOn: true, prey: null, isInside, onRoof: level.onRoof, doors, den: e.inside,
    mayChase: (cr, h) => { rule.powerOn = ctx.powerOn; return rule.mayChase(cr, h); },
    run: 3.6, rage: 0, pace: 1.6, speed: 3.2, strikeEvery: 2, picks: 2,
    strike: () => { e.model.breached = true; }, clawAt: (d) => { d.model.removeBoard(d.model.slots.findIndex((x) => x.state !== 'empty')); return !d.model.boardCount; },
    wayOut: () => e, windowNear: () => e, boardedUp: () => e.model.boardCount > 0,
    openDoor: (d, dt) => { d.model.openness = Math.min(1, d.model.openness + dt); return true; },
    moveDoor: (d, open) => { assert.ok(d.model.canOpen); d.model.openness = Math.min(1, Math.max(0, open)); },
    shove: 0, shoveOn: () => ctx.shove, // (how hard whoever is in there pushes at the door)
    taught: [], pickingAt: () => { ctx.taught.push('lock'); }, easing: () => { ctx.taught.push('shove'); }, unlocked: (d) => { d.model.locked = false; },
    noteVisit() {}, comingIn() {}, overSill() { ctx.crossed = true; }, near() { ctx.followed = true; },
    caught: (head) => { ctx.dead ||= head; (ctx.out ||= []).push(head); ctx.heads = ctx.heads.filter((h) => h !== head); }, // (they're out until morning)
  };
  const none = { x: 999, z: 999 };
  ctx.ways = new Ways({
    nav: { box: [-3.5, 3.5, -3.5, 3.5], porch: [999, 999, 999, 999], gate: none, porchIn: none },
    floor: new FloorMap([-3, 3, -3, 3], () => false), inside: isInside,
    doors: doors.map((d) => ({ door: d, inside: d.inside, middle: d.center, outside: d.outside, passable: (goingOut) => (goingOut ? !d.model.boardCount : d.model.openness > 0.75) })),
  });
  ctx.shutWays = new Ways({ ...ctx.ways, doors: [] }); // what a Hollow knows: no way through a door
  return { level, sfx, heard, ctx, me, e, doors };
}

/**
 * Run a monster for a while. Fails if it ever turns up near someone, jumps, goes any way but the way it
 * faces (slow steps aside behind a trunk are fine), or keeps starting a clip over. `each` may end it by
 * returning true.
 */
function run(cr, ctx, seconds, each = () => false, { fastest = 4.6 } = {}) {
  const carried = (at) => ['climb', 'burst', 'dazzled', 'shocked', 'clamber', 'leap'].includes(at); // over a sill, through a door, reeling, thrown off a lock, up a wall, in the air: the clip does the moving
  const p = cr.root.position, was = V(0, 0, 0);
  let shown = cr.root.visible, state = cr.state, far = 0, wrong = 0, seq = cr.seq, over = 0;
  was.copy(p);
  for (let t = 0; t < seconds && ctx.heads.length; t += DT) {
    cr.update(DT, cr instanceof Crawler ? ctx : { ...ctx, ways: ctx.shutWays }); // (as Director._knows)
    const step = Math.hypot(p.x - was.x, p.z - was.z), away = Math.min(Infinity, ...ctx.heads.map((h) => Math.hypot(h.pos.x - p.x, h.pos.z - p.z)));
    if (cr.root.visible !== shown) assert.ok(away > 20, `it ${shown ? 'vanishes' : 'appears'} ${away.toFixed(1)} m away`);
    else if (shown && !carried(cr.state) && !carried(state)) {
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
  cr.gotIn = true;
  if (cr instanceof Crawler) cr._look(1); else cr._indoors();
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

test('whoever runs has it after them howling, faster than ever, and it never tires', () => {
  const { level, sfx, heard, ctx, me } = night(), stilt = new Stilt(level, sfx);
  me.pos.set(20, 0.7, 60);
  stilt._comeFrom({ x: 24, z: 82 }, me.pos);
  stilt.state = 'lurk';
  Object.assign(ctx, { prey: me, rage: 4.8 });
  me.dir.set(4, 0, 22).normalize(); // staring it down is no use now
  stilt.enrage();
  assert.equal(heard.filter((n) => n === 'stilt_howl').length, 1, 'you hear it');
  let still = 0, top = 0, raged = 0;
  run(stilt, ctx, 9, (t) => {
    me.pos.z -= 4.2 * DT; // you run for it: any other time that would have tired it out
    if (stilt.gauge.speed < 0.2 && t < 2) still += DT;
    top = Math.max(top, stilt.gauge.speed);
    raged += stilt.state === 'rage' ? DT : 0;
  }, { fastest: 5 });
  assert.ok(still > 0.6 && still < 1.5, `it stands and howls for ${still.toFixed(1)} s`);
  assert.ok(top > 4.5, `then it comes at ${top.toFixed(1)} m/s`);
  assert.ok(raged > 8.9 && !ctx.dead, `and after ${raged.toFixed(0)} s it is still coming`);
  assert.ok(heard.includes('stilt_rage'), 'howling as it goes');
  run(stilt, ctx, 40, () => { me.pos.z -= 1.5 * DT; return ctx.dead; }, { fastest: 5 }); // you can't keep it up
  assert.equal(ctx.dead, me);
});

test('the hammer and the generator only hold up a furious Stilt, and getting out of the woods is the end of it', () => {
  const { level, sfx, ctx, me } = night(), stilt = new Stilt(level, sfx);
  me.pos.set(20, 0.7, 40);
  stilt._comeFrom({ x: 20, z: 46 }, me.pos);
  stilt.state = 'lurk';
  Object.assign(ctx, { prey: me, rage: 4.8 });
  run(stilt, ctx, 0.1, undefined, { fastest: 5 });
  assert.equal(stilt.state, 'rage', 'it needs no telling, if it only just got here');
  stilt.hit();
  run(stilt, ctx, 1, undefined, { fastest: 5 });
  assert.equal(stilt.state, 'rage', 'a blow stops it for a second');
  stilt.driveOff(me.pos, 3);
  run(stilt, ctx, 2.8, undefined, { fastest: 5 });
  assert.equal(stilt.state, 'backoff');
  run(stilt, ctx, 0.4, undefined, { fastest: 5 });
  assert.equal(stilt.state, 'rage', 'the generator starting up for three');
  Object.assign(ctx, { prey: null, rage: 0 }); // you're out of the woods (Director._stiltTurn)
  me.pos.set(0, 0.7, 0);
  run(stilt, ctx, 30, undefined, { fastest: 5 });
  assert.equal(stilt.state, 'roam');
  assert.ok(!ctx.dead && Math.hypot(stilt.root.position.x, stilt.root.position.z) > 15, 'it keeps to the woods');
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

test('a Hollow walks in from out of sight and breaks in, and then it is after you, lights or no lights', () => {
  const { level, sfx, ctx, me, e } = night(), hollow = new Hollow(level, sfx);
  me.pos.set(2, 0.7, 2);
  me.dir.set(0, -1, 0); // looking at the floor: stared at for long enough, it goes away again
  hollow.visit(e, 'attack', { attackSeconds: 40, strikeEvery: 1.5, speed: 1.8 });
  run(hollow, ctx, 1, () => hollow.root.visible);
  assert.ok(apart(hollow, me) > 26, `out of sight, ${apart(hollow, me).toFixed(0)} m away`);
  run(hollow, ctx, 90, () => hollow.state === 'hunt');
  assert.ok(hollow.gotIn, 'it gets in');
  assert.ok(ctx.crossed, 'over the sill');
  assert.equal(hollow.state, 'hunt');
  assert.ok(!ctx.dead, 'which is not the end of it');
  run(hollow, ctx, 30, () => ctx.dead);
  assert.equal(ctx.dead, me, 'it comes for you, and the lights are on');
});

test('one that has not been in leaves you alone outside, lights or no lights', () => {
  const { level, sfx, ctx, me, e } = night(), hollow = new Hollow(level, sfx);
  me.pos.set(-6, 0.7, 4);
  me.dir.set(1, 0, 0);
  e.model.placeBoard(0);
  ctx.strike = () => {}; // it's well nailed up
  hollow._comeFrom({ x: -4, z: 0 }, e.center);
  Object.assign(hollow, { state: 'attack', entrance: e, visitKind: 'attack', timer: 60, attackSeconds: 60, strikeEvery: 2, strikeWait: 1, hits: 0 });
  for (const lights of [true, false]) {
    ctx.powerOn = lights;
    run(hollow, ctx, 15);
    assert.equal(hollow.state, 'attack', 'you are close by, and it has only eyes for the window');
    assert.ok(!ctx.dead);
  }
});

test('a Hollow never goes near a door, not even one that stands wide open', () => {
  const { level, sfx, ctx, me, e, doors } = night(), hollow = new Hollow(level, sfx);
  for (const d of doors) d.model.openness = 1;
  me.pos.set(0, 0.7, 6);
  hollow._comeFrom({ x: 6, z: 10 }, me.pos);
  hollow.gotIn = true; // it was in there with you, and followed you out
  hollow._pursue();
  let near = Infinity;
  run(hollow, ctx, 1.5);
  assert.equal(hollow.state, 'hunt', 'it goes after you');
  me.pos.set(0, 0.7, 1.5); // you run in by the front door
  run(hollow, ctx, 90, () => {
    assert.ok(hollow.state !== 'climb' || hollow.sill.entrance === e, 'in by the window');
    for (const d of doors) near = Math.min(near, Math.hypot(hollow.root.position.x - d.center.x, hollow.root.position.z - d.center.z));
    return ctx.isInside(hollow.root.position);
  });
  assert.ok(ctx.isInside(hollow.root.position), `it got in by the window (${hollow.state})`);
  assert.ok(near > 1, `${near.toFixed(1)} m from a door at the nearest`);
});

test('it never follows you down the path: it goes back in, looks out at you, and there it is when you come home', () => {
  for (const Kind of [Hollow, Crawler]) for (const lights of [true, false]) {
    const { level, sfx, ctx, me, e, doors } = night(), cr = new Kind(level, sfx), p = cr.root.position, out = V(0, 0.7, -7);
    const furthest = (seconds) => { let far = 0; run(cr, ctx, seconds, () => { far = Math.max(far, level.outside(p)); return false; }, { fastest: 5 }); return far; };
    for (const d of doors) d.model.openness = 1;
    ctx.powerOn = lights;
    inside(cr, ctx, 0, 0);
    // You make for the generator by the back door, as fast as you can go.
    me.pos.set(0, 0.7, -2);
    me.dir.set(0, 0, -1);
    let away = 0;
    run(cr, ctx, 14, () => { me.pos.z -= 4 * DT; away = Math.max(away, level.outside(p)); }, { fastest: 5 });
    assert.ok(!ctx.dead);
    assert.ok(lights ? away < 8.5 : !away, `${Kind.name}: it goes ${away.toFixed(1)} m from the cabin (lights ${lights})`);
    // It's in there, and stays there, while you're gone.
    furthest(40);
    assert.ok(ctx.isInside(p), `${Kind.name}: back inside (${cr.state})`);
    assert.equal(furthest(30), 0);
    if (Kind === Hollow) assert.ok(Math.hypot(p.x - e.inside.x, p.z - e.inside.z) < 0.6, 'at the window');
    const turned = Math.atan2(p.x - me.pos.x, p.z - me.pos.z) - cr.root.rotation.y;
    assert.ok(Math.cos(turned) > 0.95, 'looking out towards you');
    // Home again, up the path and in: it's still after you.
    me.pos.copy(out);
    ctx.powerOn = false;
    assert.equal(furthest(5), 0, 'it lets you come');
    me.pos.set(1.5, 0.7, -1.5);
    run(cr, ctx, 20, () => ctx.dead);
    assert.equal(ctx.dead, me, `${Kind.name} (${cr.state})`);
  }
});

test('the lights go out while it is after you in the yard: it lets you go', () => {
  for (const Kind of [Hollow, Crawler]) {
    const { level, sfx, ctx, me, doors } = night(), cr = new Kind(level, sfx), p = cr.root.position;
    for (const d of doors) d.model.openness = 1;
    me.pos.set(0, 0.7, 5);
    inside(cr, ctx, -1.5, -1.5);
    run(cr, ctx, 40, () => level.outside(p) > 0 && !['climb', 'burst'].includes(cr.state) && apart(cr, me) < 3);
    assert.ok(level.outside(p) > 0 && !ctx.dead, 'out it came');
    ctx.powerOn = false;
    run(cr, ctx, 40, () => ctx.isInside(p) && cr.state !== 'climb');
    assert.ok(!ctx.dead && ctx.isInside(p), `${Kind.name}: ${cr.state}`);
  }
});

test('once it is in, it takes one of you and then the next', () => {
  for (const Kind of [Hollow, Crawler]) {
    const { level, sfx, ctx, me } = night(), cr = new Kind(level, sfx), you = { id: 'you', pos: V(2.2, 0.7, 2.2), dir: V(0, 0, -1) };
    me.pos.set(-1, 0.7, -1);
    ctx.heads.push(you);
    inside(cr, ctx, -2.2, -2.2);
    let first = 0;
    run(cr, ctx, 60, (t) => { if (!first && ctx.dead) first = t; return !ctx.heads.length; });
    assert.deepEqual(ctx.out, [me, you], `${Kind.name}: the nearer one first`);
    assert.ok(first > 0.8, `with a moment to do something about it (${first.toFixed(1)} s)`);
  }
});

test('out after whoever runs for it: a Hollow over a sill, the crawler by the door', () => {
  for (const Kind of [Hollow, Crawler]) {
    const { level, sfx, ctx, me } = night(), cr = new Kind(level, sfx);
    let climbed = false;
    me.pos.set(0, 0.7, 7);
    inside(cr, ctx, 0, -1);
    run(cr, ctx, 40, () => { climbed ||= cr.state === 'climb'; return ctx.dead; });
    assert.equal(ctx.dead, me, `${Kind.name} follows you out`);
    assert.equal(climbed, Kind === Hollow);
  }
});

test('the hammer: one blow outside, two inside', () => {
  const { level, sfx, ctx, me, e } = night(), hollow = new Hollow(level, sfx);
  me.pos.set(2, 0.7, 2);
  hollow._comeFrom({ x: -9, z: 0 }, me.pos);
  hollow.state = 'approach'; hollow.entrance = e; hollow.speed = 1.6; hollow.visitKind = 'attack';
  assert.equal(hollow.hit(), true);
  run(hollow, ctx, 1.5);
  assert.equal(hollow.state, 'leave');

  const second = new Hollow(level, sfx);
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

/** A Hollow pulling at the boards of the window, somebody in there with the big flashlight on its sill. */
function atTheWindow() {
  const all = night(), { level, sfx, ctx, me, e } = all, hollow = new Hollow(level, sfx);
  me.pos.set(-1.5, 0.7, 0);
  hollow._comeFrom({ x: -4, z: 0 }, e.center);
  Object.assign(hollow, { state: 'attack', entrance: e, visitKind: 'attack', timer: 20, attackSeconds: 20, strikeEvery: 2, strikeWait: 1, hits: 0 });
  run(hollow, ctx, 1);
  all.heard.length = 0;
  return { ...all, hollow, light: V(-3.3, 1.1, 0), cries: () => all.heard.filter((n) => /screech|yelp|falls/.test(n)) };
}

test('the big flashlight in its face: a Hollow reels, screeching, and runs for its life on all fours', () => {
  const { hollow, ctx, light, heard, cries } = atTheWindow(), p = hollow.root.position, { length, back } = REELS.Dazzled;
  const from = p.clone();
  assert.equal(hollow.dazzle(light), true);
  assert.equal(hollow._wanted, 'Dazzled');
  assert.equal(hollow.dazzle(light), false, 'it has had it already');
  hollow.leave();
  assert.equal(hollow.hit(), false);
  assert.ok(heard.includes('hollow_hurt'), 'a hammer still hurts it');
  run(hollow, ctx, length - 0.1, () => { assert.ok(p.distanceTo(from) < 1e-6, 'it reels on the spot'); });
  assert.equal(hollow.state, 'dazzled', 'whatever else happens');
  assert.deepEqual(cries(), ['hollow_screech', 'hollow_yelp']);
  assert.ok(!hollow.isAt(ctx.wayOut()), 'the window is free');

  let t0 = 0;
  run(hollow, ctx, 0.3, () => hollow.state === 'flee');
  assert.equal(hollow._wanted, 'Flee');
  assert.ok(Math.abs(p.distanceTo(from) - back) < 1e-6 && p.x < from.x, 'off from where the clip puts it down');
  assert.ok(Math.sin(hollow.root.rotation.y) > 0.2, 'with its back to the window');
  const far = run(hollow, ctx, 12, (t) => { t0 = t; return !hollow.busy; }, { fastest: HOLLOW.paced.Flee + 0.1 });
  assert.equal(hollow.state, 'away', 'and is gone');
  assert.ok(far > 20 && far / t0 > 4, `at a run: ${far.toFixed(0)} m in ${t0.toFixed(1)} s`);
  assert.equal(cries().filter((n) => n === 'hollow_yelp').length, 3, 'yelping as it goes');
  assert.ok(!hollow.gotIn && !ctx.dead);
  assert.equal(hollow.steer.maxTurn, HOLLOW.steer.maxTurn, 'and next time it walks as it always did');
});

test('caught half way over the sill it falls back out of the window, unless it is nearly in', () => {
  for (const [through, clip] of [[0.1, 'Dazzled'], [0.4, 'FallOut'], [0.9, null]]) {
    const { hollow, ctx, e, light, cries } = atTheWindow(), { outside } = e;
    hollow._mount(e, true);
    hollow.gotIn = true;
    run(hollow, ctx, 10, () => hollow.sill.t > through);
    assert.equal(hollow.dazzle(light), !!clip, `${through * 100}% of the way over`);
    if (clip) {
      assert.equal(hollow._wanted, clip);
      assert.ok(hollow.root.position.distanceTo(outside) < 1e-6 && Math.abs(hollow.root.rotation.y + Math.PI / 2) < 1e-6, 'from outside, square to the window');
      assert.equal(ctx.isInside(hollow.root.position), false);
    }
    run(hollow, ctx, 4, () => ['flee', 'hunt'].includes(hollow.state));
    assert.equal(hollow.state, clip ? 'flee' : 'hunt');
    if (clip) assert.deepEqual(cries(), REELS[clip].cries.map(([, name]) => name));
    run(hollow, ctx, 12, () => !hollow.busy, { fastest: 5 });
    if (clip) assert.equal(hollow.state, 'away');
  }
});

test('hit by the beam further out, it turns to the light first, and then away from it', () => {
  const { level, sfx, ctx, me, e } = night(), hollow = new Hollow(level, sfx), light = V(-3.3, 1.1, 0);
  me.pos.set(-1.5, 0.7, 0);
  hollow._comeFrom({ x: -8, z: 1.5 }, { x: -8, z: -20 });
  Object.assign(hollow, { state: 'sneak', path: [], entrance: e });
  assert.equal(hollow.dazzle(light), true);
  const faces = (p) => { const r = hollow.root, d = Math.hypot(p.x - r.position.x, p.z - r.position.z); return -((p.x - r.position.x) * Math.sin(r.rotation.y) + (p.z - r.position.z) * Math.cos(r.rotation.y)) / d; };
  run(hollow, ctx, 1);
  assert.ok(faces(light) > 0.95, `it faces the light (${faces(light).toFixed(2)})`);
  run(hollow, ctx, 3, () => hollow.state === 'flee');
  run(hollow, ctx, 1, undefined, { fastest: 5 });
  assert.ok(faces(light) < -0.5 && hollow.root.position.x < -10, 'and runs from it');
});

test('from the front window it goes along the porch and out by the gap in the railing, clear of the posts', () => {
  for (const [x, side] of [[-1.6, 1], [0.4, 0], [2.9, -1]]) for (let i = 0; i < 12; i++) {
    const { level, sfx, ctx, me, e } = night(), hollow = new Hollow(level, sfx), p = hollow.root.position;
    // (As the cabin in the game has it.)
    const nav = { box: [-3.82, 3.82, -3.32, 4.83], porch: [-3.38, 3.38, 2.63, 4.38], gate: { x: 0.8, z: 5.08 }, porchIn: { x: 0.8, z: 3.88 }, gap: [-0.38, 1.98, 4.23] };
    ctx.shutWays = new Ways({ nav, floor: ctx.ways.floor, doors: [], inside: (q) => Math.abs(q.x) < 2.87 && Math.abs(q.z) < 2.37 });
    me.pos.set(x, 0.7, 1.2);
    const front = { ...e, id: 'front-window', center: V(x, 1.26, 2.5), normal: V(0, 0, 1), outside: V(x, 0, 3.5) };
    hollow._comeFrom({ x, z: 3.5 }, front.center);
    Object.assign(hollow, { state: 'attack', entrance: front, visitKind: 'attack', timer: 20, attackSeconds: 20, strikeEvery: 2, strikeWait: 1, hits: 0 });
    hollow.dazzle(V(x, 1.1, 2.8));
    let nearest = Infinity, crossed = null;
    const was = p.clone();
    run(hollow, ctx, 12, () => {
      for (const post of [-0.38, 1.98]) nearest = Math.min(nearest, Math.hypot(p.x - post, p.z - 4.23));
      if (was.z < 4.23 && p.z >= 4.23) crossed ??= p.x;
      if (p.z < 4.2 && inBox(nav.porch, p)) assert.ok(p.z > 3.3, `not into the wall (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`);
      was.copy(p);
      return !hollow.busy;
    }, { fastest: 5 });
    assert.equal(hollow.state, 'away');
    assert.ok(crossed > -0.38 && crossed < 1.98, `out by the gap (at x ${crossed?.toFixed(2)}, from the ${['right', 'middle', 'left'][side + 1]})`);
    assert.ok(nearest > 0.3, `${nearest.toFixed(2)} m from a post`);
  }
});

test('a game that takes over the night goes on with it, reeling or running', () => {
  for (const after of [1, 2.1, 3]) {
    const { hollow, level, sfx, ctx, light } = atTheWindow(), heir = new Hollow(level, sfx);
    hollow.dazzle(light);
    heir.root.visible = true;
    // (What it has been seeing of it until now.)
    run(hollow, ctx, after, () => { heir.root.position.copy(hollow.root.position); heir.root.rotation.y = hollow.root.rotation.y; heir.state = hollow.state; heir.play(hollow._wanted); heir.animate(DT); }, { fastest: 5 });
    heir.resume();
    assert.equal(heir.state, after > REELS.Dazzled.length ? 'flee' : 'dazzled');
    const yaw = heir.root.rotation.y;
    heir.update(DT, ctx);
    assert.ok(Math.abs(Math.sin((heir.root.rotation.y - yaw) / 2)) < 0.05 || heir.state === 'flee', 'no jerk');
    run(heir, ctx, 14, () => !heir.busy, { fastest: 5 });
    assert.equal(heir.state, 'away');
  }
});

test('sent after somebody, the crawler is nowhere near when it sets out, and lets you see it before it comes', () => {
  const { level, sfx, ctx, me } = night(), crawler = new Crawler(level, sfx);
  ctx.mayChase = () => true;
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

test('driven off, the crawler is faster than it ever was when it came', () => {
  for (const { speed } of NIGHT_TUNING) {
    const { level, sfx, ctx, me } = night(), crawler = new Crawler(level, sfx), fast = {};
    ctx.mayChase = () => true;
    ctx.speed = speed;
    me.pos.set(0, 0.7, 9);
    crawler._comeFrom({ x: 0, z: 34 }, me.pos);
    crawler._chase(me);
    run(crawler, ctx, 40, () => {
      fast[crawler.state] = Math.max(fast[crawler.state] ?? 0, crawler.steer.speed);
      if (crawler.state === 'chase' && apart(crawler, me) < 3) assert.ok(crawler.hit());
      return !crawler.busy;
    }, { fastest: 4.8 });
    assert.equal(crawler.state, 'away');
    assert.ok(fast.retreat > fast.chase, `it comes at ${fast.chase.toFixed(1)} m/s and goes at ${fast.retreat.toFixed(1)}`);
  }
});

/** Send the crawler to a door, from near by, and put `each` to what it does. The states it goes through, in order. */
function raid({ level, sfx, ctx, me }, door, seconds, each, limits) {
  const crawler = new Crawler(level, sfx), states = [];
  me.pos.set(-1.5, 0.7, 0);
  crawler.raid(door);
  run(crawler, ctx, seconds, () => {
    if (states[states.length - 1] !== crawler.state) states.push(crawler.state);
    assert.ok(!crawler.entrance || crawler.entrance.kind === 'door', 'it never tries a window');
    return each(crawler, states) || ctx.dead;
  }, limits);
  return { crawler, states };
}

test('the crawler goes to a door, picks the lock, eases it open a little way, and bursts in', () => {
  const n = night(), { ctx, me, doors: [, front] } = n, times = {}, opened = [], bolt = [];
  front.model.locked = true;
  let t = 0, stood = null;
  const { crawler, states } = raid(n, front, 120, (c) => {
    t += DT;
    times[c.state] ??= t;
    if (c.state === 'pick') { stood ??= c.root.position.clone(); if (front.model.locked && front.door.picked !== bolt.at(-1)) bolt.push(front.door.picked); }
    if (c.state === 'ease') opened.push(front.model.openness);
    if (c.state === 'landed') front.model.openness = 1;
    return false;
  });
  assert.deepEqual(states, ['toDoor', 'square', 'rear', 'pick', 'ease', 'burst', 'landed', 'hunt', 'landed']); // (and done with somebody)
  assert.ok(Math.abs(stood.x - (front.door.lock.x - 0.2)) < 0.01 && Math.abs(stood.z - (front.door.lock.z + 0.75)) < 0.01, `its hand is at the lock (${stood.x.toFixed(2)}, ${stood.z.toFixed(2)})`);
  assert.deepEqual(ctx.taught, ['lock', 'shove'], 'first you can learn about the lock, and then about the door');
  assert.ok(Math.abs(times.ease - times.pick - 4 * ctx.picks) < 0.05, `the lock takes it ${(times.ease - times.pick).toFixed(1)} s`);
  assert.equal(bolt.length, 7 * ctx.picks, 'and the bolt gives a little with every scrape');
  for (let i = 1; i < bolt.length; i++) assert.ok(bolt[i] > bolt[i - 1] && bolt[i] < 1);
  assert.equal(n.heard.filter((s) => s === 'lock_pick').length, 7 * ctx.picks);
  assert.equal(front.model.locked, false);
  assert.ok(times.burst - times.ease > 4, `then slowly, ${(times.burst - times.ease).toFixed(1)} s of it`);
  for (let i = 1; i < opened.length; i++) assert.ok(opened[i] >= opened[i - 1] && opened[i] - opened[i - 1] < 0.004, 'smoothly');
  assert.ok(opened.at(-1) > 0.28 && opened.at(-1) < 0.31, `only a little way (${opened.at(-1).toFixed(2)})`);
  assert.ok(crawler.gotIn);
  assert.equal(ctx.dead, me, 'and then it gets you');
});

test('throw the bolt home while it picks and it has to start over; four times and it goes', () => {
  const n = night(), { ctx, doors } = n, tried = [];
  for (const d of doors) d.model.locked = true;
  let home = 0, longest = 0;
  const { crawler, states } = raid(n, doors[1], 240, (c) => {
    if (c.state === 'pick' && tried.at(-1) !== c.entrance.id) tried.push(c.entrance.id);
    const d = c.entrance?.door;
    if (c.state !== 'pick' || d.picked < 0.8) return !c.busy;
    longest = Math.max(longest, d.picked);
    d.picked = 0; // as CabinLevel.workBolt does it
    c.shutOut(c.entrance);
    home++;
    assert.equal(c.state, 'rattle', 'it rattles the door');
    return false;
  });
  assert.equal(home, 4);
  assert.deepEqual(tried, ['front-door', 'back-door'], 'two at this door, two at the other');
  assert.ok(!states.includes('ease') && !crawler.gotIn && !ctx.dead);
  assert.equal(crawler.state, 'away', 'then it has gone back into the woods');
});

test('a door that is not bolted it just eases open; both hands on it shut it in its face, and then it goes wild', () => {
  const n = night(), { ctx, heard, doors: [, front] } = n, m = front.model, went = [];
  const { states } = raid(n, front, 90, (c) => {
    if (c.state === 'ease' && m.openness > 0.2 && !c.shoved) ctx.shove = 2.6;
    else if (c.state !== 'ease') ctx.shove = 0;
    if (ctx.shove) went.push(m.openness);
    if (c.state === 'burst') assert.ok(m.openness > 0.29, 'it pushes it as far as it would have, before it comes through');
    assert.equal(c.breaksIn(front), c.state === 'burst');
    return c.state === 'landed';
  });
  assert.deepEqual(states, ['toDoor', 'square', 'rear', 'ease', 'shut', 'frenzy', 'ease', 'burst', 'landed']);
  assert.ok(went.length * DT < 1.5, `shut in ${(went.length * DT).toFixed(1)} s`);
  for (let i = 1; i < went.length; i++) assert.ok(went[i] <= went[i - 1] && went[i - 1] - went[i] < 0.01, 'smoothly');
  assert.ok(heard.includes('crawler_hiss') && !ctx.taught.includes('lock'), 'it hisses, and there is no lock to pick');
});

test('one hand is hardly more than it can push, and less than that only slows it down', () => {
  const race = (shove) => {
    const n = night(), { ctx, doors: [, front] } = n;
    let t = 0, from = 0;
    const { crawler } = raid(n, front, 200, (c) => { t += DT; if (c.state === 'ease' && !from) from = t; if (c.state === 'ease' && front.model.openness > 0.1) ctx.shove = shove; return c.state === 'burst' || c.shoved; });
    return { shut: crawler.shoved > 0, t: t - from };
  };
  const [none, some, one, both] = [0, 0.6, 1.3, 2.6].map(race);
  assert.deepEqual([none, some, one, both].map((r) => r.shut), [false, false, true, true]);
  assert.ok(some.t > none.t * 1.2, `${none.t.toFixed(1)} s, or ${some.t.toFixed(1)} s with somebody half trying`);
  assert.ok(one.t > both.t * 1.15, `${one.t.toFixed(1)} s with one hand, ${both.t.toFixed(1)} s with two`);
});

test('held shut it cannot get it open at all, throws itself at it, and goes wild in the end', () => {
  const n = night(), { ctx, heard, doors: [, front] } = n;
  ctx.shove = 2.6;
  let held = 0;
  const { states } = raid(n, front, 90, (c) => { if (c.state === 'ease') held += DT; assert.ok(front.model.openness < 0.02); return c.state === 'frenzy'; });
  assert.deepEqual(states, ['toDoor', 'square', 'rear', 'ease', 'shut', 'frenzy']);
  assert.ok(held > 4 && held < 6, `${held.toFixed(1)} s`);
  assert.ok(heard.filter((x) => x === 'door_slap').length > 0, 'it slams against it');
});

test('wild, it goes at a bolt twice as fast, and can be locked out all the same', () => {
  const n = night(), { ctx, doors } = n, [, front] = doors, m = front.model, took = [];
  let t = 0, began = 0;
  const { states } = raid(n, front, 200, (c) => {
    t += DT;
    ctx.shove = c.state === 'ease' && !c.shoved ? 2.6 : 0; // shut in its face once...
    if (c.state === 'frenzy' && !m.locked) { // ...and bolted under its hands, and again as soon as it has got it
      if (began) took.push(t - began); else began = t;
      m.locked = true;
    }
    return took.length && c.state === 'rattle';
  });
  assert.equal(states.at(-1), 'rattle', states.join());
  assert.equal(ctx.taught.filter((what) => what === 'lock').length, 1);
  assert.ok(took[0] > 1.4 * ctx.picks && took[0] < 3 * ctx.picks, `the bolt lasts ${took[0].toFixed(1)} s, not ${4 * ctx.picks}`);
});

test('the current, through the lock: it hangs there, is thrown off, and runs for its life', () => {
  const n = night(), { ctx, heard, doors: [back, front] } = n, { lock } = front.door, times = {};
  front.model.locked = true;
  let t = 0, at = null, fast = 0;
  const { crawler, states } = raid(n, front, 120, (c) => {
    const p = c.root.position;
    t += DT;
    times[c.state] ??= t;
    if (['toDoor', 'square'].includes(c.state)) assert.equal(c.holds(front) || c.shock(front), false, 'it has not got its hands on it yet');
    if (c.state === 'pick' && front.door.picked > 0.3) {
      assert.equal(c.shock(back), false, 'that is the other door');
      at = p.clone();
      heard.length = 0;
      assert.equal(c.shock(front), true);
      assert.equal(front.door.picked, 0, 'the bolt drops back');
      assert.equal(c.shock(front) || c.hit(), false, 'it has got it already');
      c.leave();
      assert.equal(c.state, 'shocked', 'and nothing else matters to it now');
    } else if (c.state === 'shocked') assert.ok(p.distanceTo(at) < 1e-6, 'the clip does the moving');
    if (c.state === 'retreat') {
      if (times.retreat === t) {
        assert.ok(Math.abs(p.x - at.x) < 0.01 && Math.abs(p.z - at.z - 1) < 0.06, `thrown off, straight out (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`);
        assert.ok(Math.cos(c.root.rotation.y) < -0.95, 'with its back to the door');
        assert.equal(c._wanted, 'Walk'); // (which is Run at that speed)
        assert.equal(c.scared, front);
      }
      fast = Math.max(fast, c.gauge.speed);
    }
    return !c.busy;
  }, { fastest: 5.8 });
  assert.deepEqual(states, ['toDoor', 'square', 'rear', 'pick', 'shocked', 'retreat', 'away']);
  assert.ok(Math.abs(at.x - (lock.x - 0.2)) < 0.01);
  assert.ok(fast > Math.max(...NIGHT_TUNING.map((k) => k.speed)), `at ${fast.toFixed(1)} m/s`);
  assert.equal(heard[0], 'crawler_screech');
  assert.ok(heard.includes('crawler_shriek'), 'screeching as it goes');
  assert.ok(!crawler.gotIn && !ctx.dead && front.model.locked);
  assert.ok(!crawler.entrance);
});

test('the current gets it as it rears up, pushes, goes wild, and before it is over a door shut in its face', () => {
  for (const [state, from] of [['rear', 1.5], ['ease', 0], ['shut', 1.1], ['frenzy', 0]]) { // (from so many seconds into each)
    const n = night(), { ctx, doors: [, front] } = n;
    let caught = null;
    const { states } = raid(n, front, 120, (c) => {
      ctx.shove = c.state === 'ease' ? 2.6 : 0;
      if (c.state !== state) return c.state === 'retreat';
      const { clipT } = c;
      if (c.shock(front)) caught = clipT;
      return false;
    });
    assert.deepEqual(states.slice(-3), [state, 'shocked', 'retreat']);
    assert.ok(caught >= from && caught < from + 0.05, `${state}: ${caught?.toFixed(2)} s into it`);
  }
});

test('a game that takes over the night while the current is in it lets it run', () => {
  const n = night(), { level, sfx, ctx, doors: [, front] } = n, { crawler } = raid(n, front, 90, (c) => c.state === 'rear' && c.shock(front)), heir = new Crawler(level, sfx);
  assert.equal(crawler.state, 'shocked');
  heir.root.visible = true;
  heir.root.position.copy(crawler.root.position);
  heir.root.rotation.y = crawler.root.rotation.y;
  heir.state = 'shocked';
  heir.play('Shocked');
  heir.resume();
  assert.equal(heir.state, 'retreat');
  assert.equal(heir.scared, front);
  run(heir, ctx, 40, () => !heir.busy, { fastest: 5.8 });
  assert.equal(heir.state, 'away');
});

test('the bolt thrown again before the door has moved locks it out as well', () => {
  const n = night(), { doors: [, front] } = n;
  front.model.locked = true;
  let done = false;
  const { states } = raid(n, front, 60, (c) => {
    if (c.state === 'ease' && !done) { front.model.locked = true; done = true; }
    return done && c.state === 'pick';
  });
  assert.deepEqual(states, ['toDoor', 'square', 'rear', 'pick', 'ease', 'rattle', 'pick']);
});

test('what is nailed across a door it has to claw off first', () => {
  const n = night(), { doors: [, front] } = n;
  front.model.placeBoard(0); front.model.placeBoard(1);
  let boards = 2;
  const { states } = raid(n, front, 60, (c) => {
    if (c.state === 'claw') boards = front.model.boardCount;
    else if (c.state !== 'toDoor') assert.equal(front.model.boardCount, 0);
    return c.state === 'ease';
  });
  assert.deepEqual(states, ['toDoor', 'claw', 'square', 'rear', 'ease']);
  assert.ok(boards <= 1);
});

test('it pays no heed to somebody outside, right beside it, whether it has been in there before or not', () => {
  for (const been of [false, true]) {
    const n = night(), { ctx, me, doors: [, front] } = n;
    front.model.locked = true;
    const { crawler, states } = raid(n, front, 60, (c) => {
      if (c.state === 'pick' && front.door.picked > 0.4 && me.pos.z < 3) { me.pos.set(3, 0.7, 6); c.gotIn = been; }
      return c.state === 'burst';
    });
    assert.deepEqual(states, ['toDoor', 'square', 'rear', 'pick', 'ease', 'burst']);
    assert.ok(!ctx.dead, crawler.state);
  }
});

test('one that has broken in comes after you outside; locked out again it lets you go there and then, till it has broken in once more', () => {
  for (const Kind of [Hollow, Crawler]) {
    const { level, sfx, heard, ctx, me, e, doors } = night(), cr = new Kind(level, sfx), p = cr.root.position;
    ctx.strike = () => { if (e.model.boardCount) e.model.removeBoard(0); else e.model.breached = true; };
    inside(cr, ctx, 0, 0);
    // You're out in the yard: it comes for you.
    me.pos.set(-5, 0.7, 7);
    run(cr, ctx, 40, () => apart(cr, me) < 3 && !ctx.isInside(p), { fastest: 5 });
    assert.ok(!ctx.isInside(p) && cr.after === 'me' && apart(cr, me) < 3 && !ctx.dead, `${Kind.name}: ${cr.state}`);
    // Somebody in there shuts it out: the Hollow by nailing up the window, the crawler by bolting both doors.
    if (Kind === Hollow) e.model.placeBoard(0); else for (const d of doors) Object.assign(d.model, { openness: 0, locked: true });
    heard.length = 0;
    cr.update(DT, ctx);
    assert.ok(!cr.gotIn && !ctx.mayChase(cr, me), 'it starts all over');
    if (Kind === Crawler) assert.ok(heard.includes('crawler_hiss'));
    let near = 0, back = 0;
    run(cr, ctx, 60, () => {
      if (cr.gotIn) return true;
      me.pos.set(p.x * 1.25, 0.7, p.z * 1.25); // You stay right behind it, all the way back to the cabin and while it's at work there.
      near += DT;
      assert.ok(['approach', 'attack', 'climb', 'toDoor', 'square', 'rear', 'pick', 'ease', 'burst'].includes(cr.state), cr.state);
      return false;
    }, { fastest: 5 });
    assert.ok(near > 4 && cr.gotIn && !ctx.dead, `${near.toFixed(1)} s beside it, ${cr.state}`);
    // It has broken in again: now it's after you as before.
    me.pos.set(-5, 0.7, 6);
    run(cr, ctx, 60, () => { back += DT; return false; }, { fastest: 5 });
    assert.equal(ctx.dead, me, `${Kind.name}: ${back.toFixed(1)} s, ${cr.state}`);
  }
});

test('boarded in with you outside, it tears its way out', () => {
  for (const Kind of [Hollow, Crawler]) {
    const { level, sfx, heard, ctx, me, e, doors } = night(), cr = new Kind(level, sfx), blows = [];
    for (const i of [0, 1, 2]) e.model.placeBoard(i);
    for (const d of doors) for (const i of [0, 1]) d.model.placeBoard(i);
    ctx.strike = (at) => { blows.push(at); at.model.removeBoard(at.model.slots.findIndex((x) => x.state !== 'empty')); };
    inside(cr, ctx, 0, 0);
    me.pos.set(-5, 0.7, 7);
    run(cr, ctx, 40, () => !ctx.isInside(cr.root.position) && cr.state !== 'climb', { fastest: 5 });
    assert.ok(!ctx.isInside(cr.root.position) && !ctx.dead, `${Kind.name}: ${cr.state}`);
    if (Kind === Hollow) assert.deepEqual(blows, [e, e, e], 'board by board'); else assert.ok(doors.some((d) => !d.model.boardCount) && e.model.boardCount === 3);
    run(cr, ctx, 40, undefined, { fastest: 5 });
    assert.equal(ctx.dead, me);
    assert.ok(heard.length);
  }
});

test('whoever a Hollow was after has got in: then it has to break in again too, and till then you can go out by the other door', () => {
  const { level, sfx, ctx, me, e, doors } = night(), hollow = new Hollow(level, sfx), p = hollow.root.position;
  doors[0].model.openness = doors[1].model.openness = 1;
  e.model.breached = false;
  me.pos.set(0, 0.7, 7);
  hollow._comeFrom({ x: 1, z: 11 }, me.pos);
  hollow.gotIn = true;
  hollow._pursue();
  run(hollow, ctx, 0.5);
  assert.ok(hollow.state === 'hunt' && hollow.gotIn);
  me.pos.set(0, 0.7, 1.5); // in by the front door...
  run(hollow, ctx, 1);
  assert.ok(hollow.state === 'approach' && hollow.entrance === e && !hollow.gotIn, hollow.state);
  let beside = 0;
  run(hollow, ctx, 40, () => {
    if (!hollow.gotIn) { me.pos.set(p.x - 0.9, 0.7, p.z); beside += DT; } // ...and out again, right beside it
    return ctx.isInside(p) && hollow.state === 'hunt';
  });
  assert.ok(beside > 3 && hollow.gotIn && ctx.isInside(p) && !ctx.dead, `it lets you be until it has climbed in (${beside.toFixed(1)} s, ${hollow.state})`);
  me.pos.set(-6, 0.7, 2);
  run(hollow, ctx, 40);
  assert.equal(ctx.dead, me, 'and then it comes out for you');
});

test('the bolt drawn back, and thrown again before its hands are off the lock', () => {
  const n = night(), { doors: [, front] } = n;
  front.model.locked = true;
  let done = false;
  const { states } = raid(n, front, 60, (c) => {
    if (c.state === 'pick' && !front.model.locked) { front.model.locked = done = true; }
    return done && c.state === 'pick' && c.clipT < 1;
  });
  assert.deepEqual(states, ['toDoor', 'square', 'rear', 'pick', 'rattle', 'pick']);
});

test('with its ear to the door it gets its hands back to the lock before it does anything else', () => {
  const begun = [], { level, sfx } = night(), crawler = new Crawler(level, sfx), clip = (duration) => ({ timeScale: 1, time: 0, getClip: () => ({ duration }) });
  crawler.actions = { PickLock: clip(4), Rattle: clip(1.2), Flinch: clip(0.5) };
  crawler.blend = { active: 'foot', play(name) { this.active = name; begun.push([name, +t.toFixed(2)]); }, update() {}, moving: () => 0 };
  crawler.root.visible = true;
  let t = 0;
  const wait = (seconds) => { for (const to = t + seconds; t < to; t += DT) crawler.animate(DT); };
  for (const [after, hurries, name] of [[0.8, false, 'Rattle'], [2, true, 'Rattle'], [2, false, 'Flinch'], [3.4, false, 'Rattle']]) {
    begun.length = t = 0;
    crawler.play('PickLock', true);
    wait(after);
    crawler.play(name, true);
    assert.equal(crawler.actions.PickLock.timeScale > 1, hurries);
    wait(0.5);
    assert.equal(begun[1][0], name);
    assert.ok(hurries ? begun[1][1] > after + 0.1 && begun[1][1] < after + 0.35 : begun[1][1] < after + 0.03, `${name} after ${after} s: it begins at ${begun[1][1]} s`);
    assert.equal(crawler.actions.PickLock.timeScale, 1);
  }
});

test('how far a door has been eased tells how long that took, and the other way round', () => {
  assert.equal(easedOpen(0), 0);
  assert.ok(Math.abs(easedOpen(99) - 28 / 95) < 1e-9);
  for (let t = 0; t <= 3.6; t += 0.2) assert.ok(Math.abs(easedFor(easedOpen(t)) - t) < 1e-3, `${t.toFixed(1)} s`);
});

test('everything the monsters do has a name the network knows', () => {
  for (const file of ['creature', 'hollow', 'stilt', 'crawler']) {
    const code = fs.readFileSync(new URL(`../src/game/${file}.js`, import.meta.url), 'utf8');
    for (const [, state] of code.matchAll(/this\.state = (?:[^;'\n]*\? )?'(\w+)'/g)) assert.ok(CREATURE_STATES.includes(state), `${file}: state ${state}`);
    for (const [, clip] of code.matchAll(/this\.play\('(\w+)'/g)) assert.ok(ANIMS.includes(clip), `${file}: clip ${clip}`);
    for (const [, state, clip] of code.matchAll(/this\._clip\('(\w+)', '(\w+)'/g)) assert.ok(CREATURE_STATES.includes(state) && ANIMS.includes(clip), `${file}: ${state}, ${clip}`);
  }
});
