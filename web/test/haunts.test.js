// What's out there in the mist on the lake: that each of them comes, keeps a long way off, and goes again; and how the
// giant walks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, V, DT } from './whole.js';
import { STEEPLE } from '../src/levels/haunts.js';
import { SIZE } from '../src/levels/giant.js';
import { WATER, DOCK, onDock, toDock, fromBank, hasDock, bedAt } from '../src/levels/lake-layout.js';

const { hypot, abs, max } = Math;
const STEP = 1 / 30, ALL = ['watch', 'behind', 'crowd', 'march', 'row', 'heads', 'neck', 'stride', 'run', 'ring', 'hands'];

/** The real lake, with your eyes somewhere, looking somewhere, and only what haunts it running. */
async function lake(phase) {
  const g = await game({ seed: 5 }), { player } = g, { haunts } = g.level.lake;
  const hour = (name) => { g.quiet(name); g.level.director._applyLook(); }; // (with the light of it: at night it's dark)
  hour(phase);
  haunts.giant.fetch();
  for (let i = 0; i < 200 && !haunts.giant.ready; i++) await new Promise((done) => setTimeout(done, 10));
  assert.ok(haunts.giant.ready, 'the giant is there');
  const at = V(0, 1.7, 0);
  return {
    ...g, haunts, at, hour,
    stand(s, w, y = 1.7) { const [x, z] = onDock(s, w); at.set(x, y, z); },
    look(s, w) { const [x, z] = onDock(s, w); player.headDir.set(x - at.x, 0, z - at.z).normalize(); },
    run(seconds, each = null) {
      for (let t = 0; t < seconds; t += STEP) {
        player.headPos.copy(at);
        g.level.lake.draw(at, player.headDir, 28);
        haunts.update(STEP);
        if (each?.(t)) return t;
      }
      return seconds;
    },
  };
}

test('everything that can happen out there happens, by day and by night, and is over again', async () => {
  for (const phase of ['day', 'midnight']) {
    const g = await lake(phase), { haunts: h } = g, shown = {};
    for (const [s, w, ls, lw] of [[11.8, 0.3, 30, 0], [12.4, -1, 20, -14], [7, 0, 20, 9]]) for (const name of ALL) {
      g.stand(s, w); g.look(ls, lw);
      h.clear(); h.next = h.sound = 1e9;
      g.run(0.2);
      h.start(name);
      const took = g.run(60, () => {
        shown[name] = max(shown[name] || 0, h.figures.length, h.limbs.length, h.hands.length, h.giant.k);
        const { at } = h.giant;
        if (name === 'stride' && h.giant.here) assert.ok(fromBank(at.x, at.z) > 2 && hypot(at.x - g.at.x, at.z - g.at.z) > 33, `the giant: over the water, a long way out (${hypot(at.x - g.at.x, at.z - g.at.z).toFixed(1)} m)`);
        for (const f of h.figures) {
          assert.ok([f.x, f.y, f.z, f.turn, f.head, f.k].every(Number.isFinite), name);
          if (name === 'behind') assert.ok(fromBank(f.x, f.z) < 0.5, 'on the bank');
          else if (f.k > 0.05) {
            assert.ok(fromBank(f.x, f.z) > -0.5 && !hasDock(f.x, f.z, 0.3), `${name}: on the water, and not on the dock`);
          }
          assert.ok(hypot(f.x - g.at.x, f.z - g.at.z) > (name === 'heads' ? 13 : 14), `${name}: a long way off (${hypot(f.x - g.at.x, f.z - g.at.z).toFixed(1)} m)`);
        }
        for (const p of h.hands) {
          const [s, w] = toDock(p.x, p.z);
          assert.ok(abs(w) < DOCK.end.half + 0.3 && hypot(p.x - g.at.x, p.z - g.at.z) < 3.4, 'on the edge of the boards');
          assert.ok(g.level.lake.clutter.every((c) => hypot(c.s - s, c.w - w) > 0.25), 'and not through a post or a coil of rope');
        }
        return !h.act;
      });
      assert.ok(took < 45, `${name} goes on for ${took.toFixed(0)} s`);
      g.run(0.1);
      assert.ok(!h.figures.length && !h.limbs.length && !h.hands.length && !h.boat && !h.crane && !h.peep && !h.giant.here && h.quiet === 0, `${name}: nothing's left`);
    }
    for (const name of ALL) assert.ok(shown[name] > 0, `${name} never showed, by ${phase}`);
  }
});

test('one of them sinks when you look at it, and is nearer when you look away', async () => {
  const g = await lake('day'), { haunts: h } = g;
  let came = 0, sank = 0;
  for (let i = 0; i < 12; i++) {
    g.stand(11.8, 0.3); g.look(30, 0);
    h.clear(); h.next = h.sound = 1e9;
    g.run(0.2);
    h.start('watch'); g.run(0.1);
    const f = h.figures[0], far = () => hypot(f.x - g.at.x, f.z - g.at.z), was = far();
    // Your back to it.
    g.player.headDir.set(g.at.x - f.x, 0, g.at.z - f.z).normalize();
    g.run(8);
    if (far() < was - 0.4) came++;
    assert.ok(far() > 15, 'but never anywhere near you');
    // Now you look.
    g.player.headDir.set(f.x - g.at.x, 0, f.z - g.at.z).normalize();
    const y = f.y;
    g.run(5);
    if (f.y < y - 0.3 || !h.figures.length) sank++;
  }
  assert.ok(came >= 8 && sank === 12, `${came} came, ${sank} sank`);
});

test('the hands on the dock are where you are not looking; look, and they are gone', async () => {
  const g = await lake('midnight'), { haunts: h } = g;
  g.stand(7, 0); g.look(20, 0);
  g.run(0.2);
  h.next = h.sound = 1e9;
  h.start('hands'); g.run(6.5);
  assert.equal(h.hands.length, 2);
  assert.ok(h.hands.every((p) => p.out === 1) && h.peep.out > 0.5, 'both of them, and somebody between');
  assert.ok(g.heard.filter((name) => name === 'dock_creak').length === 2);
  const to = V(h.hands[0].x - g.at.x, 0, h.hands[0].z - g.at.z).normalize();
  assert.ok(to.dot(g.player.headDir) < 0.75, 'not in front of you');
  g.player.headDir.copy(to);
  assert.ok(g.run(3, () => !h.hands.length) < 2, 'gone');
});

test('it is a rare thing to see or hear anything out there; nothing in the cabin, and it goes when you do', async () => {
  const g = await lake('day'), { haunts: h } = g, loud = {}; // (as loud as each of them has been: it's hushed when there's something out there)
  g.ctx.sfx.loop = (name, v) => { loud[name] = Math.max(loud[name] ?? 0, v); };
  let loaded = 0; g.ctx.sfx.load = () => { loaded++; };
  g.at.set(0, 1.7, 0); g.look(0, 0);
  g.run(60);
  assert.ok(!h.act && !h.figures.length && !loaded && !loud.lake_water, 'you hear and see none of it in the cabin');
  // Two hours at the end of the dock, by day and by night.
  const strange = [];
  { const listen = h._listen; let listening = false; const say = h._sfx; h._listen = function (...a) { listening = true; listen.apply(this, a); listening = false; }; h._sfx = function (name, ...a) { if (listening && !/loon|dock_/.test(name)) strange.push({ name, act: h.act }); return say.call(this, name, ...a); }; }
  for (const [phase, least] of [['day', 220], ['midnight', 176]]) {
    g.hour(phase);
    assert.equal(h.atNight, phase === 'midnight');
    g.stand(11.8, 0); g.look(30, 0);
    const began = [], ended = [], names = [];
    let was = null;
    strange.length = 0;
    g.run(7200, (t) => {
      if (h.act && h.act !== was) { began.push(t); names.push(h.last); }
      if (was && h.act !== was) ended.push(t);
      was = h.act;
    });
    if (phase === 'day') assert.ok(began[0] > 100, `nothing for the first ${began[0].toFixed(0)} s`);
    for (let i = 1; i < began.length; i++) assert.ok(began[i] - ended[i - 1] > least - 1, `${(began[i] - ended[i - 1]).toFixed(0)} s of nothing in between`);
    assert.ok(began.length >= 16 && began.length <= 32, `${began.length} things in two hours, by ${phase}`);
    assert.ok(names.filter((n) => n === 'stride').length >= 2, `and some of them are the giant (${names})`);
    assert.ok(strange.length > 30 && strange.length < 110, `${strange.length} sounds that aren't a loon or the boards, by ${phase}`);
    assert.ok(strange.every((e) => !e.act), 'and none over what there is to see');
  }
  assert.ok(loaded === 1 && loud.lake_water > 0.6 && loud.lake_frogs > 0.05);
  assert.ok(g.heard.some((name) => /loon|lake_|dock_/.test(name)));
  h.act = null;
  h.start('crowd'); g.run(2);
  assert.ok(h.figures.length);
  g.stand(DOCK.from - 40, 0);
  g.run(0.2);
  assert.ok(!h.act && !h.figures.length);
  assert.ok(h.next > 170, 'and it was one of them, even though you missed most of it');
  assert.ok(h.next > 20, 'nor is there something waiting for you when you come back');
});

test('the giant walks like a man: his knees bend forward, and a foot that is down stays where it is', async () => {
  const g = await lake('day'), { haunts: h } = g, { giant } = h, at = (name) => V(0, 0, 0).setFromMatrixPosition(giant.bones[name].matrixWorld);
  for (const [s, w, ls, lw] of [[12.4, 0, 30, 0], [-1, 0, 30, 4], [6, 0, 20, -16]]) {
    g.stand(s, w); g.look(ls, lw);
    h.clear(); h.next = h.sound = 1e9;
    g.run(0.2);
    h.start('stride');
    const was = {}, stood = [null, null], bent = [0, 0], from = V(0, 0, 0), looks = [];
    let steps = 0, waited = 0, longest = 0;
    g.run(60, (t) => {
      if (!giant.here) return !h.act;
      const front = V(Math.sin(giant.yaw), 0, Math.cos(giant.yaw)), k = giant.k;
      giant.group.updateMatrixWorld(true);
      if (!steps && !from.lengthSq()) from.copy(giant.at);
      for (const [i, side] of ['L', 'R'].entries()) {
        const [hip, knee, foot, toes] = ['leg', 'knee', 'foot', 'toes'].map((n) => at(n + side)), leg = giant.legs[i];
        // The knee is out in front of the line from his hip to his foot, and the foot points the same way.
        assert.ok(knee.clone().sub(hip.clone().add(foot).multiplyScalar(0.5)).dot(front) > 0, `${side} knee forward at stride ${giant.phase.toFixed(2)}`);
        assert.ok(V(0, 0, 1).transformDirection(giant.bones[`foot${side}`].matrixWorld).dot(front) > 0.15, 'and so do his feet');
        const straight = hip.distanceTo(foot) / (hip.distanceTo(knee) + knee.distanceTo(foot));
        assert.ok(straight > 0.5 && straight < 0.9999, `neither folded up nor stretched (${straight.toFixed(3)})`);
        bent[i] = max(bent[i], leg.bend);
        if (leg.down && leg.pitch >= 0) { stood[i] ||= toes.clone(); assert.ok(stood[i].distanceTo(toes) < 0.06 * SIZE, `it stays there (${stood[i].distanceTo(toes).toFixed(2)} m)`); } else if (!leg.down) { if (stood[i]) steps++; stood[i] = null; }
      }
      // Nothing of him jumps from one picture to the next.
      for (const name of Object.keys(giant.bones)) { const p = at(name); if (was[name]) assert.ok(p.distanceTo(was[name]) < 14 * STEP, `${name}: ${(p.distanceTo(was[name]) / STEP).toFixed(1)} m/s`); was[name] = p; }
      waited = giant.pace === 0 ? waited + STEP : 0;
      longest = max(longest, waited);
      if (waited > 3.6 && k === 1) { // which way his face is, and where you are
        const face = V(0, 0, 1).transformDirection(giant.bones.skull.matrixWorld), you = g.at.clone().sub(at('skull')).normalize();
        looks.push(face.dot(you));
      }
      return !h.act;
    });
    assert.ok(steps >= 3 && steps <= 9, `${steps} steps`);
    assert.ok(bent.every((b) => b > 1.2 && b < 2.2), `his knees bend ${bent.map((b) => (b * 57.3).toFixed(0))} degrees`);
    assert.ok(longest > 3.6 && looks.length && looks.at(-1) > 0.88, `he stops for ${longest.toFixed(1)} s and looks at you (${looks.at(-1)?.toFixed(2)})`);
    assert.ok(giant.at.distanceTo(from) > 20, 'and goes on his way');
  }
  assert.ok(g.heard.filter((n) => n === 'giant_step').length > 8 && g.heard.includes('wade') && g.heard.includes('lake_huge'), 'you hear him');
});

test('what is left of the church stands in deep water, off the dock, and you can hold on to it', async () => {
  const g = await game({ seed: 5 });
  assert.ok(fromBank(STEEPLE.x, STEEPLE.z) > 5 && bedAt(STEEPLE.x, STEEPLE.z) < WATER - 3 && !hasDock(STEEPLE.x, STEEPLE.z, 8));
  assert.ok(g.level.solidBox && g.level.solidPost);
  const hit = g.ctx.world.sphereCast(V(STEEPLE.x - 5, WATER + 0.3, STEEPLE.z), 0.05, V(1, 0, 0), 10);
  assert.ok(hit, 'it is solid');
});

test('for somebody out in the water the Stilt waits on the bank, and there it stands still', async () => {
  const g = await game({ night: 2, seed: 5 }), { director } = g, { stilt } = director, p = stilt.root.position, [x, z] = onDock(20, 14), [bx, bz] = onDock(-6, 9), you = V(x, WATER + 0.1, z);
  g.quiet('midnight');
  director._heads = () => [{ id: 'me', pos: you, dir: V(0, 0, -1), me: true }];
  stilt._comeFrom(V(bx, 0, bz), you);
  stilt._roam();
  const run = (seconds) => { for (let i = 0; i < seconds * 40; i++) director.update(1 / 40); };
  run(26);
  const at = p.clone(), { seq } = stilt;
  run(8);
  assert.ok(p.distanceTo(at) < 0.1 && hypot(p.x - x, p.z - z) < 20, `it has come as near as it can, and stays there (${p.distanceTo(at).toFixed(2)} m on)`);
  assert.ok(fromBank(p.x, p.z) < 0 && fromBank(p.x, p.z) > -3, `right by the water (${fromBank(p.x, p.z).toFixed(1)})`);
  assert.equal(stilt.seq, seq, 'its clip runs on, and does not start over every frame');
});

test('what the mist hides from you nobody looks at: the Stilt comes on through it, till you can make it out', async () => {
  const g = await game({ night: 2, seed: 5 }), { level, player, director: { stilt } } = g, yaw = Math.atan2(onDock(12)[0] - onDock(0)[0], onDock(12)[1] - onDock(0)[1]); // (back to the bank)
  g.quiet('midnight');
  const seen = (x, y, z) => {
    stilt.root.visible = true;
    stilt.root.position.set(x, y, z);
    stilt.root.updateMatrixWorld(true);
    return stilt.seen({ heads: [{ id: 'me', pos: player.headPos, dir: player.headDir }], sight: 30, world: g.ctx.world });
  };
  const [x, z] = onDock(12.2);
  g.stand(V(x, DOCK.top + 1.5, z), yaw);
  assert.ok(player.headDir.dot(V(onDock(0)[0] - x, 0, onDock(0)[1] - z).normalize()) > 0.99, 'you look back along the dock');
  const along = (d) => { const [sx, sz] = onDock(12.2 - d); return seen(sx, DOCK.top, sz); };
  assert.deepEqual([2, 2.6, 5, 7, 11].map(along), [true, true, false, false, false]);
  // The mist is the same for everybody, wherever whoever runs the game is; and in the yard there's none.
  g.stand(V(0, 1.5, 20), 0);
  assert.ok(seen(0, 0, 12) && seen(1, 0, 9), 'in the yard');
});
