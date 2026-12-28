// What's out there in the mist on the lake: that each of them comes, keeps off the dock and off you, and goes again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, V, DT } from './whole.js';
import { STEEPLE } from '../src/levels/haunts.js';
import { WATER, DOCK, onDock, toDock, fromBank, hasDock, bedAt } from '../src/levels/lake-layout.js';

const { hypot, abs, max } = Math;
const STEP = 1 / 30, ALL = ['watch', 'behind', 'crowd', 'march', 'row', 'heads', 'neck', 'stride', 'run', 'ring', 'hands'];

/** The real lake, with your eyes somewhere, looking somewhere, and only what haunts it running. */
async function lake(phase) {
  const g = await game({ seed: 5 }), { player } = g, { haunts } = g.level.lake;
  g.quiet(phase);
  const at = V(0, 1.7, 0);
  return {
    ...g, haunts, at,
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
        shown[name] = max(shown[name] || 0, h.figures.length, h.limbs.length, h.hands.length);
        for (const f of h.figures) {
          assert.ok([f.x, f.y, f.z, f.turn, f.head, f.k].every(Number.isFinite), name);
          if (name === 'behind') assert.ok(fromBank(f.x, f.z) < 0.5, 'on the bank');
          else if (f.k > 0.05) {
            assert.ok(fromBank(f.x, f.z) > -0.5 && !hasDock(f.x, f.z, 0.3), `${name}: on the water, and not on the dock`);
            assert.ok(hypot(f.x - g.at.x, f.z - g.at.z) > 3, `${name}: not in your face`);
          }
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
      assert.ok(!h.figures.length && !h.limbs.length && !h.lumps.length && !h.hands.length && !h.boat && !h.crane && !h.peep && h.quiet === 0, `${name}: nothing's left`);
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
    assert.ok(far() > 4, 'but never right up to you');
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

test('something is always about to happen on the dock, nothing in the cabin, and it goes when you do', async () => {
  const g = await lake('day'), { haunts: h } = g, loud = {}; // (as loud as each of them has been: it's hushed when there's something out there)
  g.ctx.sfx.loop = (name, v) => { loud[name] = Math.max(loud[name] ?? 0, v); };
  let loaded = 0; g.ctx.sfx.load = () => { loaded++; };
  g.at.set(0, 1.7, 0); g.look(0, 0);
  g.run(40);
  assert.ok(!h.act && !h.figures.length && !loaded && !loud.lake_water, 'you hear and see none of it in the cabin');
  g.stand(11.8, 0); g.look(30, 0);
  let began = 0, was = null;
  g.run(180, () => { if (h.act && h.act !== was) { began++; was = h.act; } }); // (some of them go on for 40 s)
  assert.ok(began >= 4, `${began} things in three minutes`);
  assert.ok(loaded === 1 && loud.lake_water > 0.6 && loud.lake_frogs > 0.05);
  assert.ok(g.heard.some((name) => /loon|lake_|dock_/.test(name)));
  h.start('crowd'); g.run(2);
  assert.ok(h.figures.length);
  g.stand(DOCK.from - 40, 0);
  g.run(0.2);
  assert.ok(!h.act && !h.figures.length);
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
