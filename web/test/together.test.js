// The lake with two of you, and what lives in the attic: two whole games of the same night, each with a headset of its
// own, and a network between them that's only in here. What one does with their hands is there on the other's game.
import test from 'node:test';
import assert from 'node:assert/strict'; // (never assert.equal on things out of the game: it would write all of it out)
import { game, V, DT } from './whole.js';
import { angler, at, OUT, only } from './angler.js';
import { GameSync, LOCAL_ONLY } from '../src/net/sync.js';
import { NetSession } from '../src/net/session.js';
import { LoopbackHub } from '../src/net/transport-loopback.js';
import { RemotePlayers } from '../src/net/remote-players.js';
import { LAKE_SOUNDS } from '../src/sfx.js';
import { STOCK } from '../src/game/fish.js';
import { DOCK, WATER } from '../src/levels/lake-layout.js';
import { FLOOR } from '../src/levels/cabin-build.js';
import { AT, TOP } from '../src/levels/pulley.js';

/** Everything sent arrives, that many frames of the game later. */
class Post extends LoopbackHub {
  constructor(late) { super(); Object.assign(this, { late, bag: [], frame: 0 }); }
  _later(fn) { this.bag.push({ due: this.frame + this.late, fn }); }
  deliver() { this.frame++; while (this.bag[0]?.due <= this.frame) this.bag.shift().fn(); }
}

/** Two players in the same night: the host's game, and a guest's. While one of them does something, the other's goes on as well. */
async function two({ phase = 'day', late = 4 } = {}) {
  const post = new Post(late), clock = { t: 1000 }, now = () => clock.t, games = [];
  for (const name of ['Ash', 'Birch']) {
    const g = await game({ seed: 5 }), session = new NetSession(post.transport(), { name, now }), { ctx, level } = g;
    ctx.net = new GameSync(ctx, session, { remotes: new RemotePlayers(ctx, { now }), now, load() { throw new Error('they are in the same night'); } });
    ctx.level = null; // (not there yet)
    games.push(Object.assign(g, { session, enter: () => { ctx.level = level; } }));
  }
  const [host, guest] = games;
  const pass = (n) => { for (let i = 0; i < n; i++) { clock.t += 1000 * DT; for (const g of games) g.ctx.net.beforeUpdate(); post.deliver(); } };
  await host.session.join('2468');
  clock.t += 3000;
  await guest.session.join('2468');
  pass(30);
  host.enter(); pass(20); guest.enter(); pass(20);
  assert.ok(guest.session.isClient && !host.session.isClient && guest.level.mirror && !host.level.mirror);
  host.meanwhile = () => { const { meanwhile } = guest; guest.meanwhile = null; clock.t += 1000 * DT; guest.step(1); post.deliver(); guest.meanwhile = meanwhile; };
  guest.meanwhile = () => { const { meanwhile } = host; host.meanwhile = null; clock.t += 1000 * DT; host.step(1); post.deliver(); host.meanwhile = meanwhile; };
  host.quiet(phase);
  host.stand(at(6, 0.4, 1.7), OUT);
  host.step(30);
  return { host, guest, post, clock, hostId: host.session.id, guestId: guest.session.id };
}

/** A rod that has come out of a crate, for this player: they're at the end of the dock with it. */
async function goesFishing(g, host, opts = {}) {
  const rod = host.level.fishing.rods[0];
  rod.object.visible = true;
  rod.object.position.copy(at(12.4, 0.25, 0.8));
  host.step(30);
  const a = await angler({ g, ...opts, phase: null });
  host.step(20);
  return a;
}

test('what a guest has on the line everyone sees: the float, the fish, and it in their hand', async () => {
  const { host, guest, guestId } = await two(), a = await goesFishing(guest, host), theirs = host.level.fishing.rods[0], { rod } = a;
  assert.ok(theirs.heldBy === 'remote' && theirs.object.position.distanceTo(rod.object.position) < 0.05, 'they have the rod');
  assert.ok(theirs.mode === 'in');
  host.heard.length = 0;
  a.cast();
  a.step(60);
  assert.ok(theirs.mode === 'out' && !theirs.flying && theirs.end.distanceTo(rod.end) < 0.1, `there is their float: ${theirs.end.distanceTo(rod.end)}`);
  assert.ok(host.heard.includes('rod_cast') && host.heard.includes('plop') && theirs.line.visible);
  rod.wait = 0.5;
  a.bite();
  a.step(15);
  a.yank();
  assert.equal(rod.mode, 'on');
  a.step(30); // (which one it is, the host says)
  const fish = rod.fish, i = guest.level.items.indexOf(fish), same = host.level.items[i];
  assert.ok(fish.caught && fish.heldBy === 'line' && fish.object.visible);
  assert.ok(same.caught && same.look === fish.look && same.heldBy === 'remote', 'it is one of the host\'s');
  assert.equal(host.level.fish.all.filter((f) => f.caught).length, 1);
  assert.ok(theirs.mode === 'on' && theirs.fish === same && !same.hooked);
  a.play();
  assert.equal(rod.mode, 'up');
  a.step(200); // (once it has been wound right up)
  assert.ok(theirs.mode === 'up' && same.hooked && theirs.bend.length() > 0.02);
  assert.ok(same.object.position.distanceTo(fish.object.position) < 0.25 && same.object.position.y > WATER + 0.2, 'there it hangs, on both');
  assert.ok(host.heard.includes('fish_wet') && host.heard.includes('fish_flop'));
  // Off the hook, and down on the dock.
  a.unhook();
  a.step(30);
  assert.ok(guest.player.left.held === fish && same.heldBy === 'remote' && !same.hooked && theirs.mode === 'in' && !theirs.fish);
  assert.ok(same.object.position.distanceTo(fish.object.position) < 0.05, 'in their hand');
  guest.reach('left', at(11.2, -0.5, 0.75), 20);
  await guest.putDown('left');
  a.step(260);
  for (const f of [fish, same]) assert.ok(f.caught && !f.heldBy && f.resting && Math.abs(f.object.position.y - DOCK.top - f.restHeight) < 0.03, 'there it lies');
  assert.ok(fish.object.position.distanceTo(same.object.position) < 0.02);
  assert.equal(host.ctx.net.items[i].owner, '');
  // And the host picks it up.
  host.stand(at(11.2, 0.4, 1.5), OUT);
  host.reach('left', same.object.position.clone(), 30);
  host.squeeze('left');
  host.step(30);
  assert.ok(host.player.left.held === same && fish.heldBy === 'remote' && fish.object.position.distanceTo(same.object.position) < 0.05);
  // Nobody is left holding what's been eaten.
  await host.putDown('left');
  host.step(120);
  guest.reach('left', fish.object.position.clone(), 30);
  guest.squeeze('left');
  guest.step(30);
  assert.ok(guest.player.left.held === fish && host.ctx.net.items[i].owner === guestId);
  host.level.fish.eat(same);
  host.step(30);
  assert.ok(!guest.player.left.held && !fish.heldBy && !fish.object.visible && !fish.caught);
});

test('anyone can take what hangs from your hook', async () => {
  const { host, guest } = await two(), a = await goesFishing(guest, host), theirs = host.level.fishing.rods[0], { rod } = a;
  a.cast();
  rod.wait = 0.5;
  a.bite();
  a.step(15);
  a.yank();
  a.play();
  a.step(90);
  const { fish } = rod, same = theirs.fish;
  assert.ok(fish && same && same.hooked);
  host.stand(at(11.6, -0.55, 1.7), OUT);
  host.step(2, () => { host.palm('left', same.object.position); });
  for (let i = 0; i < 25; i++) { host.palm('left', host.player.left.position.clone().lerp(same.object.position, 0.4)); host.step(1); }
  host.squeeze('left');
  assert.ok(host.player.left.held === same, 'the host has it');
  host.step(30);
  assert.ok(rod.mode === 'in' && !rod.fish && fish.heldBy === 'remote', 'the guest has not');
  assert.ok(host.player.left.held === same && theirs.mode === 'in' && fish.object.position.distanceTo(same.object.position) < 0.05);
  // The other way about: the host's own catch, and it's the guest who takes it.
  host.squeeze('left', false);
  a.squeeze('right', false);
  host.step(60);
  const b = await goesFishing(host, host), [mine, seen] = [b.rod, guest.level.fishing.rods[0]];
  guest.stand(at(11.6, -0.55, 1.7), OUT);
  b.cast();
  mine.wait = 0.5;
  b.bite();
  b.step(15);
  b.yank();
  b.play();
  b.step(90);
  const caught = mine.fish, shown = seen.fish;
  assert.ok(caught && shown && caught.look === shown.look && shown.hooked);
  for (let i = 0; i < 25; i++) { guest.palm('left', guest.player.left.position.clone().lerp(shown.object.position, 0.4)); guest.step(1); }
  guest.squeeze('left');
  assert.ok(guest.player.left.held === shown);
  let lost = false;
  guest.step(120, () => { lost ||= guest.player.left.held !== shown; });
  assert.ok(!lost && caught.heldBy === 'remote' && mine.mode === 'in' && !mine.fish, 'and keeps it');
});

test('if the line breaks before the host has said which one it was, that one is back in the lake', async () => {
  const { host, guest } = await two({ late: 20 }), a = await goesFishing(guest, host), { rod } = a;
  a.cast();
  rod.wait = 0.5;
  a.bite();
  a.step(15);
  a.yank();
  assert.ok(rod.mode === 'on' && !rod.fish);
  guest.level.fishing._snap(rod);
  a.step(25);
  assert.equal(host.level.fish.all.filter((f) => f.caught).length, 1, 'it had come out already');
  a.step(260);
  assert.equal(host.level.fish.all.filter((f) => f.caught).length, 0);
  assert.ok(guest.level.fish.all.every((f) => !f.caught && !f.heldBy && !f.object.visible) && rod.mode === 'in');
  // There are only so many: with every one of them in use, it gets away.
  host.level.fish.all.forEach((f, i) => { host.level.fish.land(i % 6, i % 16); f.heldBy = 'left'; });
  assert.equal(host.level.fish.all.filter((f) => f.caught).length, STOCK);
  a.step(60);
  a.cast();
  rod.wait = 0.5;
  a.bite();
  a.step(15);
  a.yank();
  assert.equal(rod.mode, 'on');
  a.step(72 * 6);
  assert.ok(rod.mode === 'in' && !rod.fish);
});

test('everyone hears you go in, and come up; and drowned at night you are dead on every game', async () => {
  const { host, guest, guestId } = await two({ phase: 'nightfall' }), { ctx } = guest;
  guest.stand(at(9, 3.2, 2.4), OUT);
  host.step(20);
  host.heard.length = 0;
  const { root, velocity } = guest.player.loco;
  let low = 9;
  host.step(150, () => { velocity.x = velocity.z = 0; low = Math.min(low, guest.player.headPos.y); });
  assert.ok(low < WATER - 0.2, `they are under (${low.toFixed(2)})`);
  assert.ok(host.heard.includes('splash_in'), 'a splash');
  host.heard.length = 0;
  host.step(300, () => { velocity.set(0, 0, 0); root.y = WATER - 0.6 - 0.5; });
  assert.ok(host.heard.filter((s) => s === 'bubbles').length >= 1 && !host.heard.includes('splash_in'), 'their breath comes up');
  host.step(30, () => { velocity.set(0, 0, 0); root.y = WATER - 0.6 + 0.25; });
  assert.ok(host.heard.includes('splash_up'));
  assert.ok(host.level.swim.others.get(guestId).soaked > 0.3);
  guest.level.swim.air = 0.001;
  host.step(72 * 4, () => { velocity.set(0, 0, 0); if (!host.director.out.size) root.y = WATER - 0.6 - 0.5; });
  assert.ok(host.director.out.has(guestId) && guest.director.out.has(guestId), 'dead');
  assert.ok(ctx.player.watching);
  host.step(200);
  assert.ok(!host.level.swim.others.has(guestId));
  const about = (g) => g.told.filter((s) => !/^There are planks/.test(s)).join(' | ');
  assert.ok(!about(host) && /^Pull the water back.*Until sunrise you can go about and look on/.test(about(guest)), `${about(host)} / ${about(guest)}`);
});

test('on the first day already they are fed by the two of you: one lays the fish on the stone, either pulls, and it is gone in both games', async () => {
  const { host, guest } = await two(), { fish, items, pulley, spiders } = host.level, theirs = guest.level, rope = (y) => V(AT.x + 0.86, y, AT.z + 0.013);
  for (const [kind, puller, other] of [[3, guest, host], [11, host, guest]]) {
    spiders.fed = false;
    host.step(10);
    assert.ok(host.director.clock.night === 1 && spiders.hungry && theirs.spiders.hungry, 'hungry, for both of you');
    // The guest picks one up beside the stone, and lets go of it over the tray.
    guest.stand(V(-0.75, FLOOR + 0.62, 0.35), -1.1);
    const one = fish.land(kind, 3), same = theirs.items[items.indexOf(one)];
    one.object.position.set(-0.95, FLOOR + 0.3, 0.05);
    one.resting = false;
    host.step(110);
    guest.reach('right', same.object.position.clone(), 24);
    guest.squeeze('right');
    assert.ok(guest.player.right.held === same);
    guest.step(20);
    const over = V(AT.x, AT.y + TOP + 0.2, AT.z);
    guest.step(50, () => { guest.palm('right', guest.player.right.position.clone().addScaledVector(over.clone().sub(same.object.position), 0.2)); });
    await guest.putDown('right');
    guest.step(20);
    assert.ok(pulley.load === one && theirs.pulley.load === same, 'there it lies, in both games');
    // Hand over hand, up it goes.
    guest.stand(V(-2.5, FLOOR + 0.62, 2.6), 0);
    puller.stand(V(1.3, FLOOR + 0.62, 0.42), 0.75);
    const gone = () => pulley.taken !== null;
    for (let i = 0; i < 6 && !gone(); i++) {
      const hand = i % 2 ? 'left' : 'right';
      puller.reach(hand, rope(1.35), 16);
      puller.squeeze(hand);
      puller.step(36, (j) => { puller.palm(hand, rope(1.35 - 0.95 * j / 36)); return gone(); });
      puller.squeeze(hand, false);
    }
    assert.ok(gone(), `it only got to ${pulley.open.toFixed(2)}`);
    host.step(20);
    assert.ok(theirs.pulley.taken !== null && !host.player.hands.concat(guest.player.hands).some((h) => h.fixture), 'torn out of the hands');
    host.step(72 * 8, () => pulley.taken === null && theirs.pulley.taken === null);
    assert.ok(!one.caught && !same.caught && !same.object.visible && pulley.open === 0 && theirs.pulley.open === 0, 'the tray is back, and nothing on it');
    assert.ok(spiders.fed && theirs.spiders.fed);
    other.stand(V(-2.5, FLOOR + 0.62, 2.6), 0);
  }
});

test('what there is to hear at the lake every headset works out for itself', () => {
  assert.ok(LAKE_SOUNDS.length > 30 && LAKE_SOUNDS.every((s) => LOCAL_ONLY.has(s)));
});
