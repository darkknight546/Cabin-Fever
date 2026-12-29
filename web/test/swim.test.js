// In the lake, with your own two hands: falling in, keeping afloat, getting out again, and what happens if you don't.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Quaternion } from 'three';
import { game, V, DT } from './whole.js';
import { WATER, DOCK, LADDER, onDock, bedAt, fromBank, hasDock } from '../src/levels/lake-layout.js';
import { BREATH } from '../src/game/swim.js';

const { sin, cos, PI, max, hypot } = Math;
const seconds = (s) => Math.round(s / DT);
/** A place over the lake: s metres out along the dock's line, w to the right of it. */
const out = (s, w = 0, y = WATER) => { const [x, z] = onDock(s, w); return V(x, y, z); };
const YAW = Math.atan2(-(onDock(1)[0] - onDock(0)[0]), -(onDock(1)[1] - onDock(0)[1])); // looking out over it

/** Breast stroke, so many seconds of it: your hands out in front edge on, then back hard, with the flat of them. flat: or edge on all the time. */
function swim(g, secs, { flat = true } = {}) {
  const f = V(-sin(YAW), 0, -cos(YAW)), r = V(-f.z, 0, f.x), beat = 1.3, at = V(0, 0, 0), UP = V(0, 1, 0);
  const edge = new Quaternion().setFromAxisAngle(UP, YAW), back = new Quaternion().setFromAxisAngle(UP, YAW + PI / 2);
  g.step(seconds(secs), (i) => {
    const t = (i * DT % beat) / beat, pull = t > 0.66, k = pull ? (t - 0.66) / 0.34 : 1 - t / 0.66; // 0 stretched out .. 1 at your sides
    for (const [name, side] of [['left', -1], ['right', 1]]) {
      at.copy(g.player.loco.root).addScaledVector(f, 0.68 - 0.8 * k).addScaledVector(r, side * (0.14 + 0.25 * sin(k * PI)));
      at.y += 0.55 - 0.45 * k;
      g.palm(name, at, pull && flat ? back : edge);
    }
  });
}

test('you sink slowly, and swimming with your arms keeps you up and gets you along, slower than anyone walks', async () => {
  const g = await game({ seed: 5 });
  g.quiet('day');
  g.stand(out(17, 6, WATER + 0.02), YAW);
  g.step(seconds(3));
  const { player } = g, sunk = WATER - player.headPos.y;
  assert.ok(sunk > 0.35 && sunk < 1.6, `with your hands still you go down slowly: ${sunk.toFixed(2)} m in 3 s`);
  assert.ok(g.level.swim.under);

  g.stand(out(17, 6, WATER - 0.1), YAW);
  const pace = (how) => {
    swim(g, 2.6, how);
    const from = player.headPos.clone(), ways = [];
    for (let i = 0; i < 5; i++) { swim(g, 1.3, how); ways.push(player.headPos.y - WATER); }
    return { pace: hypot(player.headPos.x - from.x, player.headPos.z - from.z) / 6.5, ways };
  };
  const good = pace(), poor = pace({ flat: false });
  assert.ok(good.pace > 0.5 && good.pace < 1.3, `${good.pace.toFixed(2)} m/s`);
  assert.ok(poor.pace > 0.25 && poor.pace < good.pace - 0.05, `with your hands edge on ${poor.pace.toFixed(2)} m/s`);
  assert.ok(max(...good.ways) > -0.3, `you keep near the top: ${good.ways.map((y) => y.toFixed(2))}`);
});

test('falling off the dock is a splash, and you can climb back up on to it', async () => {
  const g = await game({ seed: 5 });
  g.quiet('day');
  g.stand(out(DOCK.to + 0.6, LADDER.w, DOCK.top + 1.4), YAW + PI);
  g.step(seconds(1.2));
  assert.ok(g.heard.includes('splash_in'));
  assert.ok(g.player.headPos.y < WATER + 0.3 && g.player.headPos.y > WATER - 1.6, `${g.player.headPos.y}`);
  // Up the ladder, hand over hand: take a rung, pull down on it past your middle, reach for a higher one.
  const { player } = g, rung = (k) => DOCK.top - 0.16 - k * LADDER.step;
  g.stand(out(DOCK.to + 0.42, LADDER.w, WATER - 0.05), YAW + PI);
  const places = [rung(1), rung(0), DOCK.top, DOCK.top];
  places.forEach((y, k) => {
    const name = k % 2 ? 'right' : 'left', side = k % 2 ? -0.1 : 0.1, onTop = y === DOCK.top;
    const at = out(DOCK.to + (onTop ? -0.3 : 0.05), LADDER.w + side, y);
    g.reach(name, at.clone().setY(y + 0.16), 14);
    g.reach(name, at.clone().setY(y + 0.02), 6);
    const root = player.loco.root.clone(), c = at.clone().setY(y + 0.02);
    // ...and pull: the hand comes down towards your side, and you go up.
    g.step(26, (i) => { g.palm(name, c.clone().setY(c.y - 0.62 * i / 26).add(player.loco.root.clone().sub(root).multiplyScalar(0)).add(player.loco.root).sub(root)); });
  });
  assert.ok(player.headPos.y > DOCK.top + 0.35, `your eyes are ${(player.headPos.y - DOCK.top).toFixed(2)} m over the boards`);
});

test('out of breath by day: it goes black, and you wake up on the bank', async () => {
  const g = await game({ seed: 5 }), { player, level } = g;
  g.quiet('day');
  g.stand(out(20, 0, -2.4), YAW);
  const from = player.headPos.clone();
  level.swim.next.grab = 1e9;
  const n = g.step(seconds(BREATH + 6), () => player.headPos.y > 0.3);
  assert.ok(n * DT > BREATH - 1 && n * DT < BREATH + 4, `${(n * DT).toFixed(1)} s`);
  assert.ok(fromBank(player.headPos.x, player.headPos.z) < -0.5, 'on dry land');
  assert.ok(player.headPos.distanceTo(from) > 10);
  assert.equal(level.director.clock.state, 'running');
  g.step(seconds(3));
  assert.ok(player.fade.material.opacity < 0.05, 'you can see again');
  assert.ok(level.swim.air > 0.99);
});

test('out of breath by night you are dead: alone, that is the end of it', async () => {
  const g = await game({ seed: 5 }), { level } = g;
  g.quiet('midnight');
  g.stand(out(20, 0, -2.4), YAW);
  level.swim.next.grab = 1e9;
  g.step(seconds(BREATH + 4), () => level.director.clock.state === 'lost');
  assert.equal(level.director.clock.state, 'lost');
  assert.match(level.director.clock.lostReason, /lake/);
  g.step(seconds(8)); // ...and nothing about it wakes you up again
  assert.ok(!level.swim.under);
});

test('out where it is deep something has you by the ankle, until you kick free of it', async () => {
  const g = await game({ seed: 5 }), { player, level } = g, { swim: s } = level;
  g.quiet('midnight');
  const at = out(21, 2);
  assert.ok(WATER - bedAt(at.x, at.z) > 3.5, 'deep enough');
  g.stand(at.clone().setY(WATER - 0.05), YAW);
  s.dread = 0.9; s.next.grab = 0.2;
  g.step(seconds(0.6));
  assert.ok(s.held && level.swim.water.pull > 1);
  const y = player.headPos.y;
  g.step(seconds(1));
  assert.ok(player.headPos.y < y - 0.5, `down you go: ${(y - player.headPos.y).toFixed(2)} m in a second`);
  assert.ok(s.held, 'it does not let go of you by itself, at night');
  const pulls = g.step(seconds(12), (i) => {
    const k = 0.5 + 0.5 * cos(i * DT * 2 * PI * 1.6);
    for (const [name, side] of [['left', -0.3], ['right', 0.3]]) g.palm(name, player.loco.root.clone().add(V(side, 0.05 + 0.75 * k, -0.25)));
    return !s.held;
  });
  assert.ok(!s.held && pulls * DT < 9, `free after ${(pulls * DT).toFixed(1)} s of it`);
});

test('all you are told is how to swim and how to kick free, until you have done it once', async () => {
  const kept = new Map([['cabinFever.learned.v1', '["boards"]']]);
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } };
  try {
    for (const all of [[/^Pull the water back with your arms/, /^Kick free/], []]) {
      const g = await game({ seed: 5 }), { player, told, level: { swim: s } } = g;
      g.quiet('midnight');
      told.length = 0;
      g.stand(out(21, 2, WATER - 0.3), YAW);
      s.next.grab = 1e9;
      swim(g, 9);
      s.dread = 0.9; s.next.grab = 0.2;
      g.step(seconds(0.6));
      assert.ok(s.held);
      g.step(seconds(12), (i) => {
        const k = 0.5 + 0.5 * cos(i * DT * 2 * PI * 1.6);
        for (const [name, side] of [['left', -0.3], ['right', 0.3]]) g.palm(name, player.loco.root.clone().add(V(side, 0.05 + 0.75 * k, -0.25)));
        return !s.held;
      });
      assert.ok(!s.held);
      s.next.grab = 1e9;
      g.step(seconds(BREATH - 2), () => s.air < 0.1); // (nor that you're out of breath)
      assert.ok(s.air < 0.1);
      assert.equal(told.length, all.length, told.join(' | '));
      all.forEach((what, i) => assert.match(told[i], what));
    }
  } finally { delete globalThis.localStorage; }
});

test('nothing gets you in the shallows, and the dread goes again on land', async () => {
  const g = await game({ seed: 5 }), { level } = g;
  g.quiet('day');
  let at = null;
  for (let s = 0; s < 8 && !at; s += 0.1) { const p = out(s, 6); if (WATER - bedAt(p.x, p.z) > 0.5 && !hasDock(p.x, p.z, 1)) at = p; }
  g.stand(at.setY(bedAt(at.x, at.z) + 0.62), YAW);
  level.swim.dread = 1;
  level.swim.next.grab = 0;
  g.step(seconds(2));
  assert.equal(level.swim.held, null);
  assert.ok(level.swim.soaked > 0.1 && level.swim.soaked < 0.99);
  g.stand(V(0, 1, 9));
  g.step(seconds(9));
  assert.equal(level.swim.dread, 0);
  assert.equal(level.ctx.player.loco.water, null);
});

test('out on the dock the Stilt never steps off it: not to get at you in a corner of it, nor when it turns back because you have jumped in', async () => {
  const g = await game({ night: 2, seed: 5 }), { director } = g, { stilt } = director, p = stilt.root.position, you = out(0);
  let got = 0;
  g.quiet('midnight');
  Object.assign(director, { _heads: () => [{ id: 'me', pos: you, dir: V(0, 0, -1), me: true }], _caught() { got++; } });
  for (const [s, w] of [[12.6, 0], [12.8, 1.9], [12.8, -1.9], [10, 2], [11, 0.6]]) for (const jumps of [0, 3, 5]) { // (when it's as near as that)
    you.copy(out(s, w, DOCK.top + 0.6));
    stilt._comeFrom(out(0.5, 0, 0), you);
    Object.assign(director, { strayed: 'me' });
    Object.assign(stilt, { state: 'charge', timer: 9 });
    let jumped = got = 0;
    for (let i = 0; i < 40 * 12 && !got; i++) {
      if (!jumped && hypot(p.x - you.x, p.z - you.z) < jumps) jumped = you.copy(out(16, 3 * w, WATER)).x;
      director.update(1 / 40);
      assert.ok(p.y > -0.3, `for somebody at ${s}, ${w}${jumped ? ' who has jumped' : ''}: it is at ${p.y.toFixed(1)} m`);
    }
    assert.ok(jumps ? jumped && !got : got, `${s}, ${w}: ${jumps ? 'you got away' : 'it got you'}`);
  }
});

test('the Stilt comes to the water for you and no further, but it does come out along the dock', async () => {
  const g = await game({ seed: 5 }), { player, level, director } = g, { stilt } = director;
  g.quiet('midnight');
  level.swim.next.grab = 1e9;
  const wet = () => { const p = stilt.root.position; return fromBank(p.x, p.z) > 0.3 && !hasDock(p.x, p.z, 0.5); };
  const hunt = (at, secs) => {
    player.teleport(at.clone().setY(at.y - 0.6));
    g.step(3); // (it's about, somewhere)
    const [x, z] = onDock(-9, 4);
    stilt._comeFrom({ x, z }, at);
    director.strayed = player.id;
    director.raging = true; // (somebody has been running)
    stilt._rage();
    let closest = Infinity;
    g.step(seconds(secs), () => {
      if (director.clock.state === 'lost') return true;
      level.swim.air = 1;
      closest = Math.min(closest, hypot(stilt.root.position.x - player.headPos.x, stilt.root.position.z - player.headPos.z));
      assert.ok(!wet(), 'it stays out of the water');
      return false;
    });
    return closest;
  };
  const near = hunt(out(9, -11, WATER - 0.1), 12);
  assert.ok(near > 3 && near < 12, `it gets as near as ${near.toFixed(1)} m`);
  assert.equal(director.clock.state, 'running');
  hunt(out(12, 0.4, DOCK.top + 0.62), 14);
  assert.equal(director.clock.state, 'lost', 'on the dock it gets you');
  assert.match(director.clock.lostReason, /Stilt/);
});
