// The whole cabin with a player in it: what your own hands do at its doors and windows, and with what's
// yours. And at the camp, at the board that your friends' rooms are on.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as PS1 from '../src/ps1.js';
import { game, V, DT } from './whole.js';
import { RoomBoard } from '../src/net/room-board.js';
import { IN_X, IN_Z } from '../src/levels/cabin-build.js';

const BACK = Math.PI; // turned round, to the front wall
const turned = (yaw, up) => new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), yaw).multiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), up));

/** Until the end of this test the device keeps what you've learned (and it knows these already). Returns what it knows by now. */
function device(t, ...known) {
  const kept = new Map([['cabinFever.learned.v1', JSON.stringify(known)]]);
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } };
  t.after(() => { delete globalThis.localStorage; });
  return () => JSON.parse(kept.get('cabinFever.learned.v1'));
}

/** A plank up at a door or window, both its nails in. */
function nailed(g, e) {
  const board = g.level.items.find((i) => i.kind === 'board' && !i.slot && !i.heldBy);
  assert.ok(g.level._placeBoard(board, e));
  const i = e.boards.indexOf(board);
  for (const nail of [0, 1]) g.level._nail(e, i, nail);
  return board;
}

/** Your own hammer or flashlight out of your inventory: B, touch it on the board, and take it out of the air. */
function out(g, id, name = 'right') {
  const aside = V(-g.player.headDir.z, 0, g.player.headDir.x).multiplyScalar(0.45);
  g.step(60); // (till you've come down on the floor)
  g.reach(name, g.player.headPos.clone().add(aside).add(V(0, -0.2, 0)));
  g.press('right');
  assert.ok(g.bag.isOpen, 'the board is there');
  const button = g.bag.buttons.find((b) => b.opt.id === id), at = button.mesh.getWorldPosition(V(0, 0, 0)), off = g.bag.group.getWorldDirection(V(0, 0, 0));
  g.reach(name, at.clone().addScaledVector(off, 0.2), 10);
  g.reach(name, at.clone().addScaledVector(off, 0.02), 10);
  assert.ok(!g.bag.isOpen, 'touching one of the things on it puts it away');
  const it = g.level.own[id].find((x) => x.belongs);
  assert.ok(it?.object.visible && !it.heldBy && it.object.position.distanceTo(g.player.headPos) < 0.9, 'and there that hangs, in front of you');
  g.reach(name, id === 'hammer' ? V(0, -0.1, 0).applyQuaternion(it.object.quaternion).add(it.object.position) : it.object.position.clone(), 14);
  g.squeeze(name);
  assert.equal(g.player[name].held, it);
  g.step(20);
  return it;
}

test('the claw of your hammer pulls the nails out of a board on a door, one by one, by pulling on them', async () => {
  const g = await game(), door = g.way('front-door'), board = nailed(g, door), right = g.player.right;
  g.quiet();
  assert.ok(!door.model.canOpen);
  const [a, b] = [board.nailPos(0), board.nailPos(1)];
  g.stand(V((a.x + b.x) / 2, 1, a.z - 0.62), BACK);
  g.step(10);
  const hammer = out(g, 'hammer');
  assert.ok(!hammer.clawFirst);
  g.pull('right');
  assert.ok(hammer.clawFirst, 'the trigger turns it round');
  g.reach('right', g.player.headPos.clone().add(V(-0.15, -0.15, 0.25)), 20, turned(BACK, 1.35));
  const toClaw = () => right.position.clone().sub(hammer.clawTip(V(0, 0, 0)));
  for (const nail of [0, 1]) {
    g.reach('right', board.nailPos(nail).add(V(0, 0, -0.12)).add(toClaw()));
    assert.equal(hammer.hooked, null, 'near it is not enough');
    g.reach('right', board.nailPos(nail).add(toClaw()));
    assert.ok(hammer.hooked, 'it has the nail');
    assert.ok(board.drawn[nail] < 0.05, 'which stays in as long as you do nothing');
    const was = board.nailPos(nail).z;
    g.reach('right', right.position.clone().add(V(0, 0, -0.06)), 40);
    assert.ok(hammer.hooked && board.drawn[nail] > 0.1 && board.drawn[nail] < 0.9 && board.nailPos(nail).z < was - 0.005, `it comes: ${board.drawn[nail].toFixed(2)}`);
    assert.ok(hammer.clawTip(V(0, 0, 0)).distanceTo(board.nailPos(nail)) < 0.01, 'under the claw');
    g.reach('right', right.position.clone().add(V(0, 0, -0.16)), 40);
    assert.equal(g.heard.filter((s) => s === 'nail_out').length, nail + 1);
  }
  assert.equal(board.slot, null, 'with the last of them the board comes off');
  assert.ok(door.model.canOpen);
});

test('on a window the boards stay up, whatever the claw does', async () => {
  const g = await game(), window = g.way('front-window'), board = nailed(g, window), right = g.player.right;
  g.quiet();
  const nail = board.nailPos(1);
  g.stand(V(nail.x, 1, nail.z - 0.6), BACK);
  g.step(10);
  const hammer = out(g, 'hammer');
  g.pull('right');
  g.reach('right', g.player.headPos.clone().add(V(-0.15, -0.15, 0.25)), 20, turned(BACK, 1.35));
  g.reach('right', nail.clone().add(right.position).sub(hammer.clawTip(V(0, 0, 0))));
  assert.ok(hammer.clawTip(V(0, 0, 0)).distanceTo(nail) < 0.03, 'it is at the nail');
  assert.equal(hammer.hooked, null);
  g.reach('right', right.position.clone().add(V(0, 0, -0.25)), 40);
  assert.ok(board.slot && board.home === 3 && board.drawn[1] === 0);
  assert.match(g.told.join(), /stay up/, 'and you are told why');
});

test('your flashlight gives no light until you shake it, and only while it lasts', async () => {
  const g = await game(), { torch } = g.ctx;
  g.quiet('midnight');
  g.stand(V(-1.2, 0.8, 0.9), 0.3);
  g.step(10);
  const mine = out(g, 'torch');
  g.step(30);
  assert.ok(torch.intensity < 0.01, 'dead');
  const base = g.player.headPos.clone().add(V(0.12, -0.22, -0.36));
  g.reach('right', base, 12);
  g.step(72, (i) => { g.palm('right', base.clone().add(V(0, 0.09 * Math.sin(i * DT * 3 * Math.PI * 2), 0))); });
  assert.ok(mine.power > 0.8 && torch.intensity > 5, `a second of shaking: ${mine.power.toFixed(2)}, light ${torch.intensity.toFixed(1)}`);
  g.palm('right', base);
  const lasts = g.step(72 * 40, () => torch.intensity < 0.01) * DT;
  assert.ok(lasts > 4 && lasts < 30, `dark again after ${lasts.toFixed(1)} s`);
});

test('your shoulder and hands against the crawler at the door: shut out, it goes wild at the lock, and the switch beside it sends the current through', async (t) => {
  const knows = device(t, 'boards'), g = await game({ night: 3 }), { director, level, player } = g, { crawler } = director, door = g.way('front-door'), { door: d, model } = door;
  g.quiet('midnight');
  g.stand(door.inside.clone().setY(0.85).add(V(0, 0, -0.4)), BACK);
  assert.ok(!model.locked);
  crawler.raid(door);
  assert.ok(g.step(72 * 90, () => crawler.state === 'ease') < 72 * 90, 'it comes to the door');
  assert.ok(g.told.length === 1 && /^Put both hands on the door/.test(g.told[0]), `and that's when you're told what to do: ${g.told}`);
  g.step(72 * 5, () => model.openness > 0.12);
  assert.ok(model.openness > 0.12, 'and opens it bit by bit');
  // Both your hands flat on the door, well out from the hinge, and push.
  const spot = (y, more) => { const a = model.openness * 1.75; return d.hinge.clone().addScaledVector(d.u0, 0.72 * Math.cos(a)).addScaledVector(d.w, 0.72 * Math.sin(a) + 0.06 - more).setY(y); };
  g.stand(spot(0, 0).add(V(-0.1, 1.1, -0.45)), BACK);
  g.reach('left', spot(1.0, 0), 8);
  g.reach('right', spot(0.8, 0), 8);
  const both = g.step(72 * 4, () => { g.palm('left', spot(1.0, 0.16)); g.palm('right', spot(0.8, 0.16)); return crawler.state !== 'ease'; });
  assert.equal(crawler.state, 'shut', `shut in its face after ${(both * DT).toFixed(1)} s`);
  assert.ok(model.openness < 0.02 && player.hands.every((h) => h.position.z < door.center.z), 'with your hands still on this side of it');
  g.step(1);
  assert.deepEqual(knows(), ['boards', 'shove'], 'you know how that goes now');
  g.stand(door.inside.clone().setY(0.85), BACK);
  assert.ok(g.step(72 * 4, () => crawler.state === 'frenzy') < 72 * 4, 'then it goes wild');
  // The switch, with a finger.
  assert.ok(door.shock.ready);
  const at = door.shock.pos.clone();
  g.stand(at.clone().add(V(0.05, 0, -0.6)).setY(1.1), BACK);
  g.reach('right', at.clone().add(V(0, 0, -0.15)), 10);
  g.reach('right', at.clone().add(V(0, 0, -0.01)), 10);
  assert.equal(crawler.state, 'shocked');
  assert.ok(g.heard.includes('shock_buzz') && knows().includes('lock'));
  assert.ok(g.step(72 * 6, () => crawler.state === 'retreat') < 72 * 6, 'it runs');
  assert.ok(g.step(72 * 20, () => !crawler.root.visible || crawler.root.position.distanceTo(door.outside) > 8) < 72 * 20, 'and is gone');
  assert.ok(model.openness < 0.02 && !model.breached, 'the door held');
});

test('the crawler has two black holes for eyes, whatever goes through it; low as it is it gets you standing up, but not through the floor', async () => {
  const { director: { crawler }, ctx: { world } } = await game({ night: 3 }), named = {};
  crawler.root.traverse((o) => { if (o.isMesh) named[o.material.name] = o.material; });
  const { CrawlerEyes: holes, CrawlerFace: face, CrawlerMat: body } = named;
  assert.deepEqual(crawler.skin, [body, face], 'the current lights up its skin');
  assert.ok(holes && !holes.emissiveMap && holes.emissive.getHex() === 0, 'and nothing in there');
  crawler._comeFrom(V(-2.5, 0, -2.5), V(-2.5, 0, 0)); // right over the cellar
  crawler.root.visible = true;
  crawler.play('Idle');
  for (let i = 0; i < 30; i++) crawler.animate(DT, []);
  const at = crawler.facePos(V(0, 0, 0)), gets = (y) => crawler._catches({ pos: V(at.x, y, at.z + 0.3) }, { world });
  assert.ok(at.y > 0.25 && at.y < 0.7, `its face is ${at.y.toFixed(2)} m up`);
  assert.ok(gets(1.75) && gets(0.3), 'on your feet or on the floor');
  assert.ok(!gets(-0.6), 'but not down in the cellar');
});

test('at night the woods are all but black, except for the cable to follow; round the cabin there is light', async () => {
  const g = await game({ night: 2 }), { level, director, player, ctx } = g, sky = () => ctx.scene.background.r + ctx.scene.background.g + ctx.scene.background.b;
  const woods = V(12, 0.9, -24), yard = V(0, 1.3, 6.8), look = (at) => { player.headPos.copy(at); director._applyLook(); return sky(); };
  const shade = PS1.uniforms.uShade.value;
  g.quiet();
  const day = look(woods);
  assert.equal(shade.y, 1, 'by day the woods are as light as anywhere');
  assert.equal(level.mats.cable.emissiveIntensity, 1);
  for (const phase of ['nightfall', 'midnight', 'deepnight']) {
    g.quiet(phase);
    const out = look(woods), home = look(yard);
    assert.ok(shade.y < 0.02, `${phase}: a hundredth of the light is left (${shade.y})`);
    assert.ok(out < home * 0.05 && out < day * 0.05, `${phase}: nor is there any sky among the trees`);
    assert.ok(level.mats.cable.emissiveIntensity > 2.5, 'but the cable shows');
  }
  assert.equal(level.outside(V(0, 1, 0)), 0);
  assert.ok(level.outside(yard) < PS1.EDGE[0], 'the yard is not the woods');
  assert.ok(level.outside(woods) > PS1.EDGE[1]);
});

test('once it begins to get light it only gets lighter, the lamps stay on, and then it is day', async () => {
  const g = await game(), { level, director: d, ctx: { scene } } = g, seen = [];
  g.quiet('deepnight');
  g.stand(V(0, 0.65, 1));
  d.clock.timeInPhase = d.clock.duration * 0.96;
  let was = null;
  g.step(72 * 15, () => {
    const now = { 'how far you can see': scene.fog.far, 'the light of the sky': d.hemi.intensity, 'the light in the woods': PS1.uniforms.uShade.value.y, 'the lamps': level.lamps[0].light.intensity };
    if (was) for (const k in now) assert.ok(now[k] > was[k] - 1e-6, `${k}: ${was[k]} and then ${now[k]} (${d.clock.phase.id})`);
    if (seen.at(-1) !== d.clock.phase.id) seen.push(d.clock.phase.id);
    was = now;
  });
  assert.deepEqual(seen, ['deepnight', 'sunrise']);
  assert.ok(was['the light in the woods'] > 0.9 && was['the lamps'] > 0);
});

test('nothing in the cabin holds on to your hands', async () => {
  // Reaching about all over the place, a hand is where you have it again as soon as there is a free way to it.
  const g = await game(), { player, ctx } = g, { world } = ctx;
  g.quiet();
  let r = 11;
  const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647, between = (a, b) => a + (b - a) * rnd();
  const free = (p, size, of) => world.around(p, size, 0.001, undefined, []).every((c) => !c.enabled || !c[of]);
  const clear = (a, b) => { const way = b.clone().sub(a), far = way.length(); return !world.sphereCast(a, 0.03, way.divideScalar(far), far, true); };
  let stuck = 0, all = 0, worst = 0, reaches = 0;
  while (reaches < 100) {
    const at = V(between(-IN_X, IN_X), 0.67, between(-IN_Z, IN_Z)).multiplyScalar(0.9).setY(0.67);
    if (![0, -0.225, -0.45].every((y) => free(at.clone().add(V(0, y, 0)), 0.15, 'blocksBody'))) continue;
    const yaw = between(-Math.PI, Math.PI), local = V(between(-0.1, 0.6), between(-0.5, 0.4), -between(0.3, 0.7)), goal = local.applyAxisAngle(V(0, 1, 0), yaw).add(at);
    if (!free(goal, 0.05, 'blocksHands') || !clear(at, goal)) continue;
    reaches++;
    g.stand(at, yaw);
    g.step(2);
    const from = player.right.position.clone(), root = player.loco.root.clone(), side = V(between(-0.12, 0.12), between(-0.12, 0.12), between(-0.12, 0.12));
    let held = 0;
    g.step(72, (i) => {
      const k = Math.sin(Math.min(1, i / 60) * Math.PI), to = from.clone().lerp(goal, k).addScaledVector(side, Math.sin(i / 60 * Math.PI * 2)).sub(root).add(player.loco.root);
      const gap = player.right.position.distanceTo(to);
      g.palm('right', to);
      all++;
      if (gap > 0.1 && free(to, 0.05, 'blocksHands') && clear(player.loco.head, to)) { stuck++; held++; } else held = 0;
      worst = Math.max(worst, held);
    });
  }
  assert.ok(stuck / all < 0.02, `${stuck} of ${all} frames`);
  assert.ok(worst * DT < 0.25, `never for long: ${(worst * DT).toFixed(2)} s`);
});

test('at the camp you type the code of a room with your finger', async () => {
  const g = await game({ camp: true }), joined = [];
  const board = new RoomBoard(g.level, {
    available: true, ctx: g.ctx, session: { state: 'online', room: '1234', activePeers: () => [] }, sync: { muted: new Set() }, voice: { state: 'off' },
    statusText: () => '', joinRoom: (code) => { joined.push(code); },
  });
  const key = (id) => board.keys.find((k) => k.id === id).mesh, out = V(0, 0, 1).applyQuaternion(key('1').getWorldQuaternion(new THREE.Quaternion()));
  const pad = key('5').getWorldPosition(V(0, 0, 0)), { update } = g.level;
  g.level.update = (dt) => { update.call(g.level, dt); board.update(dt); };
  g.player.loco.settings.gravity.set(0, 0, 0); // (you'd be up on your other hand)
  g.stand(pad.clone().addScaledVector(out, 0.6).setY(pad.y + 0.25), Math.atan2(out.x, out.z));
  const eyes = g.player.headPos.clone();
  for (const id of ['4', '0', '7', 'del', '7', '7', 'join']) {
    const at = key(id).getWorldPosition(V(0, 0, 0));
    g.reach('right', at.clone().addScaledVector(out, 0.16), 14);
    g.reach('right', at.clone().addScaledVector(out, 0.02), 8);
    g.step(12); // (and rests there for a moment)
    if (id === '7') assert.ok(board.typed.endsWith('7'));
    g.reach('right', at.clone().addScaledVector(out, 0.16), 8);
  }
  assert.deepEqual(joined, ['4077'], 'every touch counts, and counts once');
  assert.ok(g.player.headPos.distanceTo(eyes) < 0.05, 'and none pushes you about');
});

test('an evening by hand: a plank up at a window, both nails driven home, a door opened, shut and bolted, the lamp moved to another sill', async (t) => {
  const knows = device(t), g = await game(), { level, player } = g, { right } = player, LEFT = Math.PI / 2;
  g.quiet('nightfall');
  player.loco.settings.gravity.set(0, 0, 0); // (you're up on your other hand all the while)

  // The top plank of the pile, by one end, over to the window next to it.
  const window = g.way('left-window'), board = level.items.filter((i) => i.kind === 'board' && level.isInside(i.object.position)).sort((a, b) => b.object.position.y - a.object.position.y)[0];
  const end = board.object.position.clone().add(V(0, 0.06, 0.4));
  g.stand(end.clone().add(V(0.5, 0.5, 0)), LEFT);
  g.reach('right', end.clone().add(V(0, 0.1, 0)));
  g.reach('right', end);
  g.squeeze('right');
  assert.equal(right.held, board);
  g.stand(window.center.clone().add(V(0.9, 0, 0)).setY(1.3), LEFT, { keep: true });
  g.reach('right', window.slots[1].pos.clone().add(V(0.15, 0.05, 0.1)).add(right.position).sub(board.object.position), 30);
  g.squeeze('right', false);
  assert.ok(board.slot?.entrance === window && board.slot.index === 1, 'let go of there, it is up');
  assert.equal(window.model.slots[1].state, 'loose');

  // Your hammer, and a swing at each end of it.
  const hammer = out(g, 'hammer');
  for (const nail of [0, 1]) {
    const at = board.nailPos(nail);
    g.stand(V(window.center.x + 0.9, 1.3, at.z), LEFT, { keep: true });
    g.reach('right', player.headPos.clone().add(V(-0.05, -0.25, 0.1)), 20, turned(LEFT, 1.35));
    const face = right.position.clone().sub(hammer.headPos).add(V(0.073, 0, 0)); // from the front of its head to your hand
    g.reach('right', at.clone().add(face).add(V(0.35, 0, 0)));
    assert.equal(board.home, nail, 'the nail sticks out');
    g.reach('right', at.clone().add(face).add(V(-0.08, 0, 0)), 9);
    assert.equal(board.home, nail ? 3 : 1, 'one good swing and it is in');
    g.reach('right', at.clone().add(face).add(V(0.35, 0, 0)), 12);
  }
  assert.equal(window.model.slots[1].state, 'nailed');
  assert.match(g.told[0], /^There are planks/);
  assert.deepEqual(knows(), ['boards'], 'you know how that goes now');
  g.squeeze('right', false);

  // The front door, by its handle.
  const door = g.way('front-door'), handle = door.door.handle.getWorldPosition(V(0, 0, 0));
  g.stand(handle.clone().add(V(-0.1, 0.2, -0.65)), BACK);
  g.reach('right', handle.clone().add(V(0, 0, -0.03)));
  g.squeeze('right');
  assert.equal(right.fixture?.door, door);
  g.reach('right', handle.clone().add(V(-0.12, 0, -0.42)), 30);
  assert.ok(door.model.openness > 0.2, `pulled open: ${door.model.openness.toFixed(2)}`);
  g.reach('right', handle.clone().add(V(0, 0, 0.02)), 30);
  assert.ok(door.model.openness < 0.02, 'and pushed shut');
  g.squeeze('right', false);
  const knob = door.door.knob.getWorldPosition(V(0, 0, 0));
  g.reach('right', knob.clone().add(V(0, 0, -0.06)));
  g.pull('right');
  assert.ok(door.model.locked, 'the trigger at the bolt throws it');

  // The big flashlight: a good pull and it's off its sill, then up on the one at the side.
  const lamp = level.flashlight, there = g.way('right-window');
  assert.equal(lamp.slot.entrance, g.way('back-window'));
  g.stand(lamp.object.position.clone().add(V(-0.1, 0.25, 0.6)), 0);
  g.reach('right', lamp.object.position.clone().add(V(0, 0, 0.06)));
  g.squeeze('right');
  g.reach('right', player.headPos.clone().add(V(0.1, -0.25, -0.15)), 30);
  assert.equal(right.held, lamp, 'in your hand');
  g.stand(there.center.clone().add(V(-0.9, 0, 0)).setY(1.35), -LEFT, { keep: true });
  g.reach('right', there.center.clone().add(V(-0.55, 0, 0)).setY(1.15).add(right.position).sub(lamp.object.position), 30);
  g.squeeze('right', false);
  assert.equal(lamp.slot?.entrance, there);
  lamp.charge = 1;
  g.reach('right', lamp.object.position.clone().add(V(-0.05, 0.02, 0)));
  g.pull('right');
  assert.ok(lamp.charge < 1 && g.heard.includes('lamp_flash'), 'and there it goes off');
});

test('whatever happens in a night, all there is to read is how something is done, and that only until you have done it', async (t) => {
  const HOW = [/^There are planks/, /^Follow the wire/, /^When you hear scraping/, /^Until sunrise you can go about/, /^Feed the attic every day/];
  for (const known of [[], ['boards', 'generator', 'lock', 'shove', 'dead', 'feed']]) {
    const knows = device(t, ...known), g = await game({ night: 3 }), { director: d, level, player, told } = g, { crawler, attackers: [hollow] } = d, front = g.way('front-door');
    const birch = { id: 'birch', pos: V(1, 0.65, 0.5), dir: V(0, 0, -1) }, heads = d._heads(); // (somebody else, so that the night goes on)
    d._heads = () => [...heads, birch];
    g.quiet();
    g.step(72 * 12); // the morning
    level.spiders.fed = true;
    for (const phase of ['dusk', 'nightfall', 'midnight']) { g.quiet(phase); d.phaseBegan(); g.step(5); }
    // The lights go, and come back.
    d._breakDown();
    g.step(30);
    d.restorePower();
    // The crawler at the lock, till it's in; a Hollow in by a window.
    level.toggleLock(front, false);
    g.stand(V(-1.6, 0.8, -0.6), 0);
    crawler.raid(front);
    g.step(72 * 120, () => crawler.state === 'pick');
    assert.equal(crawler.state, 'pick');
    g.step(20);
    crawler.shock(front);
    hollow.visit(g.way('left-window'), 'attack', { attackSeconds: 60, strikeEvery: 1 });
    g.step(72 * 90, () => hollow.gotIn && hollow.state === 'hunt');
    assert.ok(hollow.gotIn, hollow.state);
    // It gets you, and then you're there again to look on.
    const me = d.living().find((h) => h.me);
    d._caught(me, hollow);
    for (const c of d.creatures) c.hide();
    g.step(72 * 4);
    assert.ok(player.watching);
    // And the morning after.
    d.clock.skipTo('sunrise');
    d._win();
    g.step(72 * 5);
    assert.ok(!player.watching);
    if (known.length) assert.deepEqual(told, []); else {
      for (const line of told) assert.ok(HOW.some((how) => how.test(line)), line);
      for (const how of HOW) assert.equal(told.filter((line) => how.test(line)).length, 1, `${how}: ${told.join(' | ')}`);
      assert.deepEqual(knows(), ['dead'], 'being dead is all you have been through yourself');
    }
  }
});
