// Up on the roof you're no safer: what has been in the cabin crawls up the back wall after you, goes for you
// up there, and leaps down again when you do (climb.js, climber.js). In the real cabin, with the monsters as
// they ship, and again as somebody else in the match sees it.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { segmentBlocked } from '../src/collision.js';
import { CHIMNEY } from '../src/levels/cabin-build.js';
import { CabinMirror, cabinSnapshot } from '../src/net/cabin-sync.js';
import { game, V, DT } from './whole.js';

const EYES = 0.6, KINDS = ['hollow', 'crawler'];
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** The cabin in the middle of the night, with nothing about. Only the monsters are run: you are wherever `me` is put. */
async function night(opts = {}) {
  const g = await game({ night: 4, seed: 9, ...opts }), { level, director: d, player, heard } = g, me = player.headPos;
  g.quiet('midnight');
  const at = (x, z, y = 9) => V(x, level.groundAt(x, z, y), z); // (up on the roof, or with y = 1 down on the ground)
  const on = (p) => { const q = level.roof.spot(p, 0, { x: 0, z: 0 }); return q.x === p.x && q.z === p.z ? p.y > level.roof.top(p.z).y - 0.02 : null; }; // on it, or under it, or neither
  const { drops: [back, front] } = level.roof;
  const n = {
    ...g, d, me, at,
    behind: (m) => level.climbs[0].z - m,      // so far out behind the back wall
    beside: (m) => back.x + m,                 // and beyond the edge of the roof at one end
    yard: front.z + 2.9,                       // out in front of the porch
    porch: (front.z - back.z) / 2,             // on the porch's roof, in the middle
    ridge: 0, slope: 1.4,                      // up at the top, and on the way down from there to the front
    /** You're on the roof here, or (y = 1) on the ground. */
    be: (x, z, y = 9) => me.copy(at(x, z, y)).setY(me.y + EYES),
    /** One of them that has been in the cabin (the crawler has left the front door open behind it): here, and after you. */
    send(kind, x, z, y = 1) {
      for (const c of d.creatures) c.hide();
      d.clock.state = 'running'; d.powerOn = true;
      d.out.clear(); d.lingered.clear();
      heard.length = 0;
      g.way('front-door').model.openness = kind === 'crawler' ? 1 : 0;
      const cr = kind === 'crawler' ? d.crawler : d.attackers[0];
      cr._comeFrom({ x, z }, me);
      cr.root.position.copy(at(x, z, y));
      cr.root.updateMatrixWorld(true);
      cr.gotIn = true;
      if (kind === 'crawler') cr._chase(d.living()[0]); else { cr.strikeEvery = 2; cr._pursue(); }
      return cr;
    },
    /** So many seconds of it; `each` may end it by returning true. What it did, one after the other, and that it never jumped. */
    run(cr, seconds, each = () => false) {
      const did = [], was = cr.position.clone();
      for (let t = 0; t < seconds && d.clock.state === 'running' && cr.busy; t += DT) {
        d.time += DT;
        d._monsters(DT);
        if (did.at(-1) !== cr.state) did.push(cr.state);
        assert.ok(cr.position.distanceTo(was) < 0.12 || ['climb', 'burst'].includes(did.at(-1)) || did.at(-2) === 'burst', `it jumps ${cr.position.distanceTo(was).toFixed(2)} m (${did.slice(-2)})`); // (those are in the clip)
        assert.ok(cr.state !== 'leap' || !on(was) || on(cr.position) !== false, `it falls through the roof (${was.toArray().map((v) => v.toFixed(2))})`);
        was.copy(cr.position);
        if (each(t)) break;
      }
      return did;
    },
  };
  return n;
}

/** What goes wrong with how it's held on a wall, on its way onto and off that, and up on the roof: to be asked every frame, once it's been moved. */
function grips(cr, level) {
  const { x: X, z: Z, eave, pitch } = level.climbs[0], held = new Map(), v = V(0, 0, 0), worst = { short: 0, slips: 0, wall: -9, sinks: 0, jerk: 0, floats: 0 }, holds = [], trunk = [];
  let loose = 0;
  const note = (k, x) => { if (x > worst[k]) worst[k] = x; };
  return {
    worst, holds,
    look() {
      cr.root.updateMatrixWorld(true);
      // Its body never jerks: metres a second that it's faster or slower than the moment before, per second.
      trunk.push(cr.climb.spine[0].getWorldPosition(V(0, 0, 0)).lerp(cr.climb.spine.at(-1).getWorldPosition(v), 0.5));
      if (trunk.length > 3) trunk.shift();
      if (trunk.length === 3 && (cr._wanted === 'Clamber' || cr.climb.k > 0)) note('jerk', trunk[2].clone().add(trunk[0]).addScaledVector(trunk[1], -2).length() / DT ** 2);
      if (cr._wanted === 'Clamber') {
        if (!(cr.climb.k > 0)) return; // (it begins with the next frame)
        for (const l of cr.climb.limbs) {
          const was = held.get(l);
          if (!l.air) { // it has hold of something: its hand is there, and stays there
            note('short', l.end.getWorldPosition(v).distanceTo(l.at));
            if (was && !was.air) note('slips', l.at.distanceTo(was.at)); else holds.push(l.at.clone());
          }
          held.set(l, { air: l.air, at: l.at.clone() });
        }
        note('floats', loose = cr.climb.limbs.every((l) => l.air) ? loose + DT : 0);
        // None of the rest of it is in the wall, nor in the roof where that sticks out over it.
        for (const b of cr.climb.spine) {
          b.getWorldPosition(v);
          if (v.y < eave.low) note('wall', v.z - Z);
          else if (v.z > Z - eave.out) note('wall', eave.high + (v.z - Z + eave.out) * Math.tan(pitch) - v.y);
        }
      } else if (cr.aloft) {
        const flatly = Math.cos(Math.atan(level.roof.top(cr.position.z).up));
        for (const l of cr.climb.limbs) { // (its ankles and wrists are never under the shingles)
          l.end.getWorldPosition(v);
          note('sinks', (level.roof.on(v.z) - v.y) * flatly);
        }
      }
    },
  };
}

const well = ({ worst, holds }, who) => {
  assert.ok(holds.length > 12, `${who}: hand over hand (it took hold ${holds.length} times)`);
  assert.ok(worst.short < 0.06, `${who}: a hand or foot is ${worst.short.toFixed(3)} m from what it holds on to`);
  assert.ok(worst.slips < 1e-6, `${who}: one slips ${worst.slips.toFixed(3)} m`);
  assert.ok(worst.wall < 0, `${who}: its back is ${worst.wall.toFixed(3)} m into the wall`);
  assert.ok(worst.sinks < 0.02, `${who}: a hand or foot goes ${worst.sinks.toFixed(3)} m into the roof`);
  assert.ok(worst.jerk < 70, `${who}: its body jerks (${worst.jerk.toFixed(0)} m/s2)`);
  assert.ok(worst.floats < 0.2, `${who}: nothing of it has hold of anything for ${worst.floats.toFixed(2)} s`);
};

const here = await night();

test('the back wall can be climbed in five places, and nothing is in the way there', () => {
  const { level, ctx: { world } } = here, a = V(0, 0, 0), b = V(0, 0, 0);
  assert.equal(level.climbs.length, 5);
  for (const w of level.climbs) {
    for (const x of [-9, w.x, 9].map((x) => w.within(x))) {
      for (const u of [-0.35, 0, 0.35]) {
        for (let y = 0.35; y < w.eave.low - 0.1; y += 0.1) assert.ok(!segmentBlocked(world, w.place(1.2, y, x, u, a), w.place(0.06, y, x, u, b)), `something is in the way at ${a.x.toFixed(2)}, ${y.toFixed(2)}`);
        assert.ok(segmentBlocked(world, w.place(1.2, 1.3, x, u, a), w.place(-0.06, 1.3, x, u, b)), 'there is a wall to climb');
      }
    }
  }
});

test('the roof is where they take it to be, and whoever is up there is on it', () => {
  const { level, ctx: { world } } = here, { roof } = level, p = { x: 0, z: 0 }, [{ x: side, z: back }, { z: front }] = roof.drops;
  for (let z = back + 0.08; z < front - 0.03; z += 0.15) {
    if (z > -back && z < -back + 0.12) continue; // (the edge of the one over the other)
    for (const x of [-2.2, 0.4, 2.6]) {
      const { y } = roof.top(z), on = roof.on(z);
      if (Math.abs(on - y) < 0.001 || on - y > 0.079) assert.ok(!segmentBlocked(world, V(x, 7, z), V(x, on + 0.05, z)) && segmentBlocked(world, V(x, 7, z), V(x, on - 0.05, z)), `the shingles, or the tin, at ${x}, ${z.toFixed(2)}`);
      assert.ok(Math.abs(level.groundAt(x, z, 9) - y) < 0.02, `and what you stand on at ${x}, ${z.toFixed(2)}`);
      for (const up of [0.2, EYES, 1.6]) assert.ok(level.onRoof(V(x, y + up, z)) && !level.isInside(V(x, y + up, z)), `you, up there at ${x}, ${z.toFixed(2)}`);
    }
  }
  for (const [x, z] of [[9, 0], [0, -9], [-9, 9], [2, 1]]) { roof.spot({ x, z }, 0.3, p); assert.ok(level.onRoof(V(p.x, roof.top(p.z).y + EYES, p.z)), `the nearest place up there to ${x}, ${z}`); }
  assert.ok(level.onRoof(V(0, roof.top(back).y + 0.2, back - 0.3)), 'hanging on to the edge you are as good as up there');
  assert.ok(level.onRoof(V(CHIMNEY.x, CHIMNEY.top + EYES, CHIMNEY.z)), 'on top of the chimney too');
  for (const q of [V(0, 1.6, 0), V(0, 2.3, -2), V(2, 3.6, 0), V(0, 1.6, front - 1), V(0, 1.6, back - 0.3), V(side + 2, 3, 0), V(0, 0.6, front + 4)]) assert.ok(!level.onRoof(q), `not at ${q.toArray()}`);
});

for (const kind of KINDS) {
  test(`up the wall and over the edge, the ${kind} holds on with its hands and feet and has none of itself in the wall`, () => {
    const { level } = here;
    for (const [x, z] of [[0.6, 2.9], [-3.4, 2.4], [2.4, 2], [4.2, 1.2], [0.8, 0.6]].map(([x, out]) => [x, here.behind(out)])) {
      here.be(1.5, here.slope);
      const cr = here.send(kind, x, z), how = grips(cr, level), p = cr.position;
      let up = 0, highest = 0;
      const did = here.run(cr, 20, () => {
        how.look();
        if (cr.state === 'clamber') {
          up += DT;
          assert.ok(!level.isInside(p), 'it never counts as being in the cabin');
          assert.ok(p.y > highest - 0.02, 'it only ever goes up');
          highest = Math.max(highest, p.y);
        }
        return cr.aloft && cr.state !== 'clamber' && p.z > -1.5;
      });
      assert.deepEqual(did, [kind === 'crawler' ? 'chase' : 'hunt', 'clamber', kind === 'crawler' ? 'chase' : 'hunt']);
      assert.ok(up > 2 && up < 6, `it takes ${up.toFixed(1)} s`);
      well(how, `from ${x}, ${z}`);
    }
  });
}

test('everybody else in the match sees it climb the same wall just as well, and the night can go over to them half way up', async () => {
  const host = here, guest = await night();
  for (const kind of KINDS) {
    for (const until of ['up', 'clamber', 'leap']) {
      // Ten times a second the host says where it is; they see it a little later, gliding from one to the next.
      const clock = { t: 0 }, sync = { ctx: guest.ctx, now: () => clock.t, renderTime: () => clock.t - 130 }, mirror = new CabinMirror(guest.level, sync);
      host.be(1.5, until === 'leap' ? host.porch : host.slope);
      const cr = host.send(kind, ...(until === 'leap' ? [1, -1, 9] : [0.6, host.behind(2.9)])), it = kind === 'crawler' ? guest.d.crawler : guest.d.attackers[0], how = grips(it, guest.level), past = [], v = V(0, 0, 0);
      let next = 0, off = 0, held = 0, swung = 0;
      host.run(cr, 20, (t) => {
        if (until === 'leap' && t > 0.3) host.be(1.5, host.yard, 1); // you've jumped off
        clock.t = t * 1000;
        if (clock.t >= next) { mirror.apply(JSON.parse(JSON.stringify(cabinSnapshot(host.level))), clock.t); next += 100; }
        guest.me.copy(host.me);
        mirror.update(DT);
        how.look();
        cr.root.updateMatrixWorld(true);
        past.push({ t: clock.t, clip: cr._wanted, y: cr.position.y, hands: cr.climb.limbs.map((l) => ({ at: l.end.getWorldPosition(V(0, 0, 0)), air: l.air })) });
        const then = past.find((p) => p.t >= clock.t - 130);
        if (it.root.visible && it._wanted === then.clip) {
          off = Math.max(off, Math.abs(it.position.y - then.y));
          if (then.clip === 'Clamber' && it.climb.s > 1.6) it.climb.limbs.forEach((l, i) => {
            const { at, air } = then.hands[i], apart = l.end.getWorldPosition(v).distanceTo(at);
            if (l.air || air) swung = Math.max(swung, apart); else held = Math.max(held, apart);
          });
        }
        return until === 'up' ? it.aloft && it.position.z > -1.8 : it.state === until && it.position.y > 1.2 && it.position.y < 1.9;
      });
      assert.ok(off < 0.08, `it is where the host has it (${off.toFixed(3)} m off)`);
      if (until !== 'leap') {
        assert.ok(held < 0.13, `and once every hand and foot is off the ground they have hold of the same things (${held.toFixed(2)} m apart)`);
        assert.ok(swung < 0.45, `and get there at the same time: a foot swings round the edge in a fifth of a second (${swung.toFixed(2)} m apart)`);
      }
      if (until === 'up') { well(how, 'on their screen'); continue; }
      // The host has gone: this game runs the night from here.
      assert.ok(it.root.visible && it.state === until, `it is on its way (${it.state})`);
      const from = it.position.clone();
      guest.d.resume();
      guest.quiet();
      assert.ok(it.position.distanceTo(from) < 1e-6 && it.gotIn, 'it goes on from there');
      let there = false;
      const did = guest.run(it, 12, () => (there = until === 'leap' ? it.position.y < 0.05 && it.state !== 'leap' : it.aloft && it.state !== 'clamber'));
      assert.ok(there && did[0] === until, `${kind}, taken over in ${until}: ${did}`);
      it.hide();
    }
  }
});

test('from the yard and from inside the cabin, it comes and gets you up there', () => {
  const { level, d, heard } = here;
  for (const kind of KINDS) {
    for (const [x, z, where] of [[here.beside(2.5), here.yard, 'the yard'], [1.4, 0.8, 'inside']]) {
      here.be(0.5, here.porch); // out on the porch's roof: the far side of the cabin from where they climb up
      const cr = here.send(kind, x, z), inside = level.isInside(cr.position);
      assert.equal(inside, where === 'inside');
      let out = null;
      const did = here.run(cr, 60, () => { if (inside && !out && cr.state === 'climb') out = 'window'; if (inside && !out && !level.isInside(cr.position)) out = 'door'; });
      assert.equal(d.clock.state, 'lost', `${kind} from ${where}: ${did}`);
      assert.equal(d.clock.lostReason, `${kind === 'crawler' ? 'The crawler' : 'A Hollow'} got you up on the roof.`);
      assert.ok(did.includes('clamber') && heard.includes('wall_grip'), 'you hear that it is coming');
      if (inside) assert.equal(out, kind === 'crawler' ? 'door' : 'window', 'it goes out the way its kind does');
    }
  }
});

test('with one of you up there and one inside, it makes up its mind', () => {
  const { d, level } = here, heads = [{ id: 'up', pos: here.at(0.6, here.porch).setY(level.roof.top(here.porch).y + EYES), dir: V(0, 0, -1), me: true }, { id: 'in', pos: V(1.4, 0.65, 0.8), dir: V(0, 0, -1) }];
  d._heads = () => heads;
  for (const kind of KINDS) {
    for (const [x, z] of [[here.beside(1), 1.5], [1.2, here.behind(2.2)], [-here.beside(1.5), 2], [0, here.yard]]) {
      const cr = here.send(kind, x, z);
      let after = null, turns = -1;
      const did = here.run(cr, 40, () => { if (cr.after && cr.after !== after) { turns++; after = cr.after; } return d.out.size > 0; });
      assert.ok(d.out.size === 1 && turns <= 1, `${kind} from ${x}, ${z}: ${turns} times, ${did.length > 12 ? 'on and on' : did}`);
      cr.hide();
    }
  }
  delete d._heads;
});

test('one that has not been in leaves you be up there, and so does the Stilt', () => {
  const { d } = here;
  here.be(0.5, 1.6);
  const cr = here.send('hollow', 6, here.behind(4.4));
  Object.assign(cr, { gotIn: false, state: 'leave' });
  cr.visit(here.way('back-window'), 'fakeout');
  cr.path = [];
  cr.state = 'approach';
  d.stilt.arrive?.(d._knows(d.stilt));
  const did = here.run(cr, 40);
  assert.ok(!did.includes('clamber') && d.clock.state === 'running', `${did}`);
  d.stilt.hide();
});

test('get down from there and it leaps down after you; go in, and it comes in its own way', () => {
  const { level, d } = here;
  for (const kind of KINDS) {
    // Into the yard, and it runs you down.
    here.be(2.5, here.porch);
    let cr = here.send(kind, 0, -1, 9), air = 0;
    let did = here.run(cr, 40, (t) => {
      if (t > 0.6) here.be(2.5, here.yard, 1);
      if (cr.state === 'leap') air = Math.max(air, cr.position.y);
      assert.ok(cr.state !== 'leap' || cr.position.y >= level.groundAt(cr.position.x, cr.position.z, 1) - 0.01, 'never into the ground');
    });
    assert.ok(did.includes('leap') && air > 2, `${kind}: ${did}`);
    assert.equal(d.clock.state, 'lost', `${kind}, in the yard: ${did}`);
    // Back in by the front door.
    here.be(2.5, here.porch);
    cr = here.send(kind, 0, -1, 9);
    did = here.run(cr, 60, (t) => { if (t > 0.6) here.be(1.5, 0.4, 1); return level.isInside(cr.position) && cr.state !== 'climb'; });
    assert.ok(did.includes('leap') && level.isInside(cr.position) && did.includes(kind === 'crawler' ? 'toDoor' : 'climb'), `${kind}, in after you: ${did}`);
    cr.hide();
    d.level.entrances.forEach((e) => { e.model.breached = false; });
  }
});

test('it lets you go when you get down and off to the generator in the dark', () => {
  const { level, d } = here;
  for (const kind of KINDS) {
    here.be(0.5, -1.5);
    const cr = here.send(kind, 0, 2, 9);
    d.powerOn = false;
    let far = 0;
    here.run(cr, 40, (t) => {
      if (t > 0.4) here.be(1 + Math.min(t, 12) * 1.5, here.behind(3.4) - Math.min(t, 12) * 1.2, 1);
      if (cr.position.y < 1 && cr.state !== 'leap') far = Math.max(far, level.outside(cr.position));
    });
    assert.equal(d.clock.state, 'running', `${kind}: it caught you out there`);
    assert.ok(far < 6, `${kind}: it goes ${far.toFixed(1)} m from the cabin`);
    cr.hide();
  }
});

test('the hammer knocks it off the wall, or drives it off the roof, and it has had enough; the big flashlight does nothing there', () => {
  const { d, level: { climbs: [{ eave }] } } = here, z = here.behind(2.4);
  for (const kind of KINDS) {
    for (const [where, x, from, y, high = 0] of [['clamber', 0.6, z, 1, 0.8], ['clamber', 0.6, z, 1, eave.low - 0.2], ['clamber', 0.6, z, 1, eave.high + 0.25], ['clamber', 0.6, z, 1, eave.high + 0.55], [kind === 'crawler' ? 'chase' : 'hunt', 0.4, -1, 9]]) {
      here.be(2, 1.9);
      const cr = here.send(kind, x, from, y);
      let hit = 0;
      const did = here.run(cr, 60, () => {
        if (hit || cr.state !== where || cr.position.y < high) return;
        if (cr.dazzle) assert.equal(cr.dazzle(V(0, 2, 0)), false);
        hit = +cr.hit();
      });
      assert.equal(hit, 1);
      assert.ok(d.clock.state === 'running' && did.includes('leap') && did.includes(kind === 'crawler' ? 'retreat' : 'leave') && !cr.busy, `${kind}, hit in ${where}: ${did}`);
    }
  }
});

test('locked out on its way up, it lets go of the wall, and goes for nobody until it has got in again; unless the spiders have the cabin', () => {
  const { d, level, level: { spiders, climbs: [{ eave }] } } = here, [windows, doors] = ['window', 'door'].map((kind) => level.entrances.filter((e) => e.kind === kind));
  const lock = (kind) => { if (kind === 'crawler') for (const { model } of doors) model.openness = 0; else for (const { model } of windows) assert.ok(model.placeBoard(0)); };
  for (const kind of KINDS) {
    for (const [high, theirs] of [[0.02], [1.2], [eave.high - 0.2], [eave.high + 0.3], [1.2, true]]) {
      Object.assign(spiders, theirs ? { out: true, stage: 'hold' } : { out: false, stage: 'asleep' });
      here.be(2, 1.9);
      const cr = here.send(kind, 0.6, here.behind(2.4)), who = `${kind} at ${high.toFixed(2)} m${theirs ? ', the spiders in there' : ''}`;
      let since = -1, highest = 0;
      const did = here.run(cr, 60, (t) => {
        if (since < 0 && cr.state === 'clamber' && cr.position.y >= high) { lock(kind); since = t; }
        if (since >= 0) highest = Math.max(highest, cr.position.y);
        return since >= 0 && cr.position.y < 0.1 && ['toDoor', 'approach'].includes(cr.state); // (back on the ground, off to a door or a window)
      });
      windows.forEach(({ model }) => model.removeBoard(0));
      if (theirs) assert.equal(d.clock.lostReason, `${kind === 'crawler' ? 'The crawler' : 'A Hollow'} got you up on the roof.`, who);
      else {
        assert.ok(d.clock.state === 'running' && !cr.gotIn && did.at(-1) === (kind === 'crawler' ? 'toDoor' : 'approach'), `${who}: ${did}`);
        if (high < eave.high) assert.ok(did[did.indexOf('clamber') + 1] === 'leap' && highest < high + 0.15, `${who} it lets go there and then: ${did}, ${highest.toFixed(2)} m`);
        else assert.ok(did[did.indexOf('clamber') + 1] !== 'leap' && did.includes('leap'), `${who}, over the edge already, it gets up there and leaps down again: ${did}`);
      }
      cr.hide();
    }
  }
  Object.assign(spiders, { out: false, stage: 'asleep' });
});

test('coming off the wall it falls from where it hung, not up first, and away from that; also when the night goes over to somebody else', () => {
  const { level, level: { climbs: [wall] } } = here, v = V(0, 0, 0);
  for (const kind of KINDS) {
    for (const high of [0.3, 1.2, 1.9, 2.3, 2.6, 2.9, 3.3]) {
      here.be(2, 1.9);
      const cr = here.send(kind, 0.6, here.behind(2.4)), { climb: { spine }, position: p } = cr;
      const middle = () => { cr.root.updateMatrixWorld(true); return (spine[0].getWorldPosition(v).y + spine.at(-1).getWorldPosition(v).y) / 2; };
      let hung = null, up = 0, since = 0, down = false;
      here.run(cr, 20, (t) => {
        if (hung === null) { if (cr.state === 'clamber' && p.y >= high) { hung = middle(); since = t; cr.hit(); } return false; }
        up = Math.max(up, middle() - hung);
        if (since && t > since + 0.15) { since = 0; if (high < 2) { cr.fall = null; cr.resume(); } }
        return (down = cr.state !== 'leap');
      });
      assert.ok(down && up < 0.2, `${kind} from ${high} m: its body goes up ${up.toFixed(2)} m`);
      assert.ok(wall.outAt(p.z) > 0.6 && !level.isInside(p), `${kind} from ${high} m: it is ${wall.outAt(p.z).toFixed(2)} m from the wall`);
      cr.hide();
    }
  }
});

test('there is one of them to a stretch of wall: the next takes another, and with none left it stands and looks up at you', () => {
  const { d, level } = here;
  here.be(1.2, 1.5);
  here.send('hollow', 0.8, here.behind(2.4));
  const all = [d.attackers[0], d.attackers[1], d.crawler], [first, second, third] = all;
  for (const [cr, x] of [[second, -0.6], [third, -5]]) {
    cr._comeFrom({ x, z: here.behind(cr === third ? 3.4 : 2.6) }, here.me);
    cr.gotIn = true;
    if (cr === third) cr._chase(d.living()[0]); else { cr.strikeEvery = 2; cr._pursue(); }
  }
  here.way('front-door').model.openness = 1;
  let most = 0;
  here.run(first, 8, () => {
    const on = all.map((c) => c.wall).filter(Boolean);
    assert.equal(new Set(on).size, on.length, 'never two on the same');
    most = Math.max(most, all.filter((c) => c.state === 'clamber').length);
    return d.clock.state !== 'running';
  });
  assert.equal(most, 3, 'all three at a time');
  // With something on every one of them it stays down there, facing you.
  here.be(1.2, 1.5);
  const cr = here.send('hollow', 0.5, here.behind(3.4)), free = level.climbs.splice(2);
  second.wall = level.climbs[0]; d.crawler.wall = level.climbs[1];
  here.run(cr, 3);
  level.climbs.push(...free);
  const to = Math.atan2(cr.position.x - here.me.x, cr.position.z - here.me.z);
  assert.ok(cr.position.y < 0.2 && cr.state === 'hunt' && Math.abs(Math.sin(to - cr.root.rotation.y)) < 0.2, `it waits (${cr.state})`);
  second.wall = d.crawler.wall = null;
  cr.hide();
});
