// The cellar under the cabin: down the stairs and up again, for you on your hands and for whatever is after you.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, V, DT } from './whole.js';
import { FLOOR, STAIRS } from '../src/levels/cabin-build.js';
import { CELLAR, FLIGHT, storeyOf } from '../src/levels/cellar.js';

const EYES = 0.6, BACK = Math.PI;
const [TOP, FOOT] = FLIGHT.map((p) => V(p.x, 0, p.z));

/** Along on your hands, one after the other, until `there`: each goes out in front of you, comes down on whatever is there, and pulls you on. */
function crawl(g, way, there, { strokes = 40, high = 0.35, frames = 30 } = {}) {
  const { player } = g, dir = way.clone().setY(0).normalize(), side = V(-dir.z, 0, dir.x), at = V(0, 0, 0);
  const put = (name, along, up) => {
    at.copy(player.loco.root).addScaledVector(dir, along).addScaledVector(side, name === 'left' ? -0.2 : 0.2).y += up;
    g.palm(name, at);
  };
  for (let s = 0; s < strokes; s++) {
    const [name, other] = s % 2 ? ['left', 'right'] : ['right', 'left'];
    const done = g.step(frames, (i) => {
      const k = i / frames, down = Math.min(1, k / 0.35), back = Math.max(0, (k - 0.35) / 0.65);
      put(name, 0.45 - 0.75 * back, high - (high + 0.12) * down);
      put(other, -0.3 + 0.75 * k, -0.12 + (high + 0.12) * Math.min(1, k * 4));
      return there(player.headPos);
    });
    if (done === frames) continue;
    g.step(50, () => { put('left', 0.2, high); put('right', 0.2, high); }); // (hands off, and down on your seat)
    return s + done / frames;
  }
  return Infinity;
}

test('down the stairs to the cellar and up again, on your own two hands', async () => {
  const g = await game(), { player } = g;
  g.quiet();
  g.stand(TOP.clone().setY(FLOOR + EYES), 0);
  g.step(20);
  assert.equal(storeyOf(player.headPos), 'upper');
  const down = crawl(g, V(0, 0, -1), (p) => p.z < CELLAR.z0 + 0.75 && p.y < CELLAR.floor + 1);
  assert.ok(down < 16, `down in ${down.toFixed(1)} strokes: ${player.headPos.toArray().map((v) => v.toFixed(2))}`);
  assert.ok(Math.abs(player.headPos.y - CELLAR.floor - EYES) < 0.1, `and there you are on its floor: ${player.headPos.y.toFixed(2)}`);
  g.stand(FOOT.clone().setY(CELLAR.floor + EYES + 0.02), BACK);
  g.step(20);
  const up = crawl(g, V(0, 0, 1), (p) => p.z > STAIRS.z1 + 0.25 && p.y > FLOOR + 0.35, { strokes: 60, high: 0.62 });
  assert.ok(up < 40, `up in ${up.toFixed(1)} strokes: ${player.headPos.toArray().map((v) => v.toFixed(2))}`);
});

test('a Hollow that is in comes down the stairs after you', async () => {
  const g = await game({ night: 2 }), { director, player, level } = g, hollow = director.creatures.find((c) => c.kind.name === 'hollow');
  g.quiet('midnight');
  g.stand(V(CELLAR.x1 - 0.6, CELLAR.floor + EYES, CELLAR.z0 + 0.6), 0);
  const e = g.way('right-window');
  hollow.visit(e, 'attack', {});
  hollow.root.visible = true;
  hollow.root.position.copy(e.inside);
  hollow.gotIn = true;
  hollow._pursue();
  let steepest = 0, was = hollow.root.position.y, lowest = 0;
  const caught = g.step(72 * 40, () => {
    const p = hollow.root.position;
    steepest = Math.max(steepest, Math.abs(p.y - was));
    was = p.y;
    lowest = Math.min(lowest, p.y);
    if (storeyOf(p) === 'stairs') assert.ok(p.x > STAIRS.x0 && p.x < STAIRS.x1);
    return director.out.has(player.id);
  });
  assert.ok(caught < 72 * 40, `it has you, ${(caught * DT).toFixed(1)} s later (it is at ${hollow.root.position.toArray().map((v) => v.toFixed(2))}, ${hollow.state})`);
  assert.ok(Math.abs(lowest - CELLAR.floor) < 0.15, `on the cellar floor: ${lowest.toFixed(2)}`);
  assert.ok(steepest < 0.08, `step by step, not in one drop: ${steepest.toFixed(3)} m in a frame`);
  assert.equal(level.groundAt(0, 0), FLOOR);
});

test('nothing that is after you down there gets into its walls, or pops up through the floor', async () => {
  const g = await game({ night: 6 }), { director } = g, you = { id: null, pos: V(0, 0, 0), dir: V(0, 0, -1), me: true };
  const spots = [[-2.3, -3.4], [0, 2], [-1.8, -1.8], [-3.3, -3.5], [2, -2], [-2.6, -2.6], [-1.7, -3.5], [-3.9, 0.4]], over = CELLAR.x1 + 0.2;
  let got = false;
  g.quiet('midnight');
  Object.assign(director, { _heads: () => [you], _caught() { got = true; } });
  for (const cr of [director.attackers[0], director.crawler]) {
    const p = cr.position;
    cr._comeFrom(V(0, 0, 1.5), you.pos);
    cr.gotIn = true;
    if (cr === director.crawler) cr.state = 'hunt'; else cr._pursue();
    for (const [x, z] of [...spots, ...spots.toReversed()]) {
      you.pos.set(x, (x < over && z < CELLAR.z1 ? CELLAR.floor : FLOOR) + EYES, z);
      got = false;
      for (let i = 0, was = p.y; i < 40 * 25 && !got; i++) {
        director.update(1 / 40);
        assert.ok(Math.abs(p.y - was) < 0.15, `${cr.kind.name} on its way to ${x}, ${z}: ${(p.y - was).toFixed(2)} m in one frame, at ${p.x.toFixed(2)}, ${p.z.toFixed(2)}`);
        if (storeyOf(p) === 'lower') assert.ok(p.z > CELLAR.z0 + 0.2 && p.x < CELLAR.x1 - 0.2 && p.x > STAIRS.x0 + 0.2, `${cr.kind.name} at ${p.x.toFixed(2)}, ${p.z.toFixed(2)}`);
        was = p.y;
      }
      assert.ok(got, `${cr.kind.name}: it gets to ${x}, ${z} (it is at ${p.toArray().map((v) => v.toFixed(2))})`);
    }
    cr.hide();
  }
});

test('the crawler lies along the stairs: down them head first and up them again, hands and feet on the steps', async () => {
  const g = await game({ night: 3 }), { director, level } = g, { crawler } = director, p = crawler.position, v = V(0, 0, 0);
  const you = { id: null, pos: V(0, 0, 0), dir: V(0, 0, -1), me: true }, [head, hips, ...ends] = ['head', 'pelvis', 'HandL', 'HandR', 'FootL', 'FootR'].map((b) => crawler.root.getObjectByName(b));
  const high = (bone) => bone.getWorldPosition(v).y;
  let got = false;
  g.quiet('midnight');
  Object.assign(director, { _heads: () => [you], _caught() { got = true; } });
  crawler._comeFrom(V(0, 0, 1.5), you.pos);
  crawler.gotIn = true;
  crawler.state = 'hunt';
  for (const [x, floor, z, up] of [[-2.3, CELLAR.floor, -3.4, false], [0, FLOOR, 2, true], [-1.8, CELLAR.floor, -1.8, false], [2, FLOOR, -2, true]]) {
    you.pos.set(x, floor + EYES, z);
    got = false;
    let off = 0, sunk = 0, hangs = 0, frames = 0;
    for (let i = 0; i < 72 * 25 && !got; i++) {
      director.update(DT);
      if (storeyOf(p) !== 'stairs') continue;
      off = Math.max(off, Math.abs(p.y - level.groundAt(p.x, p.z, p.y, true)));
      if (p.z < STAIRS.z0 + 0.6 || p.z > STAIRS.z1 - 0.6) continue;
      frames++;
      const tips = high(head) - high(hips);
      assert.ok(up ? tips > 0.25 : tips < -0.25, `on its way ${up ? 'up' : 'down'} its head is ${tips.toFixed(2)} m above its hips`);
      const over = ends.map((b) => high(b) - level.steps.on(v.z - 0.07 * Math.cos(crawler.root.rotation.y))); // (its palms)
      sunk = Math.min(sunk, ...over);
      hangs += over.sort((a, b) => a - b)[1];
    }
    assert.ok(got && frames > 10, `it gets to ${x}, ${z} by the stairs (${frames} frames)`);
    assert.ok(off < 0.12, `it keeps to them: ${off.toFixed(2)} m off`);
    assert.ok(sunk > -0.1, `a hand or a foot is ${sunk.toFixed(2)} m in a step`);
    assert.ok(hangs / frames < 0.25, `it has hold of them with two at a time: on average the second is ${(hangs / frames).toFixed(2)} m up`);
  }
});

test('the way across two floors goes by the stairs', async () => {
  const g = await game(), { floor } = g.level.ways, up = V(2, 0.05, 1), low = V(CELLAR.x1 - 0.7, CELLAR.floor, CELLAR.z0 + 0.7);
  const passes = (way, p) => way.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 0.01);
  for (const [a, b] of [[up, low], [low, up]]) {
    const way = floor.path(a, b);
    assert.ok(passes(way, TOP) && passes(way, FOOT), 'past the top and the foot of them');
    assert.ok(Math.hypot(way.at(-1).x - b.x, way.at(-1).z - b.z) < 0.5);
  }
  assert.ok(!passes(floor.path(up, V(-2, 0.05, 1)), TOP), 'but not for somewhere on the same floor');
  assert.ok(!floor.isOpen(FOOT.x, STAIRS.z0 + 1), 'nobody walks over the opening');
});

test('the big flashlight stays upstairs: its cable is only so long', async () => {
  const g = await game(), { level, player, told } = g, lamp = level.flashlight;
  g.quiet();
  lamp.unclamp();
  const over = V((STAIRS.x0 + STAIRS.x1) / 2, FLOOR + 0.5, STAIRS.z1 - 0.3), upstairs = () => lamp.object.position.y > FLOOR && !level.groundAt(lamp.object.position.x, lamp.object.position.z).toFixed(2).startsWith('-');
  // Down the stairs with it in your hand.
  g.stand(TOP.clone().setY(FLOOR + EYES), 0);
  lamp.object.position.copy(player.right.position);
  g.squeeze('right');
  assert.ok(player.right.held === lamp);
  g.reach('right', over, 20);
  g.reach('right', over.clone().add(V(0, -0.75, -0.2)), 20);
  assert.ok(!player.right.held, 'it is tugged out of your hand');
  assert.ok(told.some((t) => /cable/.test(t)));
  g.squeeze('right', false);
  g.step(150);
  assert.ok(upstairs() && lamp.resting, `it lies on the floor: ${lamp.object.position.toArray().map((v) => v.toFixed(2))}`);
  // Knocked down there.
  lamp.object.position.copy(over);
  lamp.velocity.set(0, -1, 0);
  lamp.resting = false;
  g.step(200);
  assert.ok(upstairs() && lamp.resting, `it comes to rest up here: ${lamp.object.position.toArray().map((v) => v.toFixed(2))}`);
});
