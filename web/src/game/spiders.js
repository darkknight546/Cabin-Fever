// What lives in the attic: eight big spiders with the heads of old dolls (spider.js, dolls.js), and very many small
// ones (brood.js). Dormant, they hang there curled up, and there's nothing at all to hear of them.
//
// Every day before midnight they want a fish out of the lake, from the very first day on, in the long game and in the
// short one. levels/pulley.js takes it up to them, but one that somebody has left lying about up there does as well. They
// never let one go, however many they've had. A day without, and at midnight they come down, all of them, through the
// trapdoor. They're after everybody in the cabin, they can go wherever there's something to walk on, and there's no
// driving them out: the house is theirs until the sun is up. Outside they don't go. Then they go back up, and sleep.
//
// Nothing tells you that but themselves. In the last moments before midnight they wake, one after the other, and
// you hear it over your head, more and more of it. A fish still puts them to sleep then.
//
// And whoever stays about up there after dark wakes them too, any night. Then it's only that one they're after, and
// only up there.
//
// The host's game says what they're all at, where the big ones are and who has got the small ones on them. Everything
// else (where every small one runs, every leg, every sound) each headset works out for itself.
import * as THREE from 'three';
import { PostCollider } from '../collision.js';
import { ATTIC, H, HATCH, underY } from '../levels/cabin-build.js';
import { overHatch } from '../levels/attic.js';
import { seeded } from '../levels/build.js';
import { isNight } from './round.js';
import { knows } from './lessons.js';
import { Shell, Net, Trail } from './shell.js';
import { Dolls, HIGH } from './dolls.js';
import { Spider } from './spider.js';
import { Brood, LOW } from './brood.js';

const BEFORE = ['day', 'dusk', 'nightfall'];
/** What they're at, all of them together: they stir, come down (or are after somebody in the attic), have the house, go home. Restless, they're only just waking up, each in its place. */
export const STAGES = ['asleep', 'stir', 'come', 'hold', 'home', 'restless'];
const STIRS = 3.2, COMES = 16, GOES = 13; // seconds those take: stirring, until the house is theirs, until they're all back at the most
const STARTLED = 6;   // seconds somebody can stay about up there after dark
const EMPTY = 4;      // ...and seconds after that one is gone (or dead) that they settle down again

export const WAKES = 40; // seconds before midnight that the first of them wakes, if they've had nothing: the last one does with a few to go
const FINDS = 3;      // seconds till a fish that's lying about up there is gone, with nobody there to see it
const TEACHES = 9;    // seconds into a day until you're told how to feed them
const HOW = 'Feed the attic every day before midnight: lay a fish on the stone in the middle of the cabin, and pull down the rope until something takes it. Rods are in the orange crates.';

const SMALL = 180;    // how many small ones there are
const MANY = 11;      // so many of them right by you, and in this many seconds they're all over you: that's the end of you
const OVERRUN = 3.4;
const NEARBY = 0.62;  // metres
const SHED = 1.1;     // seconds until you're rid of them again

// Where the big ones sleep: on the gables, under the roof, in the corners. x, y, z, the way they face, and how big.
const NESTS = [
  [1.8, 4.35, 0.5, 0.1, -1, -0.2, 1.06], [-1.8, 3.95, -0.55, 0, -1, 0.3, 0.98], [-0.42, 4.95, 0.3, 0.9, 0, 0.4, 1.1], [0.46, 4.4, -1.3, -0.3, -0.5, 1, 0.94],
  [1.42, 3.3, -1.72, -1, 0, 0.8, 1.02], [-1.42, 3.3, 1.66, 1, 0, -0.7, 0.9], [-0.42, 4.3, -1.5, 0.6, -0.5, 1, 1], [1.22, 4.35, 1.4, 0.2, -0.6, -1, 0.92],
];

const CARRY = { small: 7, big: 9 }; // metres off that there's something to hear of them
const CEILING = 2.4;                // how loud all the small ones together are over your head, before they come down
const HISSES = ['stir', 'rear', 'hurt']; // when a big one lets you hear what it thinks of you
const TIE = 1.2, HURRY = 6;         // milliseconds a frame spent on the ways through the house, with nobody waiting for them, and once they're awake
const LOOK_AGAIN = 0.45;            // seconds until the ways to everybody are worked out afresh

const { min, max, floor, hypot, random } = Math;
const V = () => new THREE.Vector3();
const _v = V(), _w = V();
const idOf = (head) => head.id ?? 'me';
const WARM = '#ffb070';
const rand = (a, b) => a + (b - a) * random();

export class Spiders {
  constructor(level) {
    this.level = level;
    this.fed = false;       // have they had their fish today?
    this.stage = 'asleep';
    this.since = 0;         // seconds it has been that
    this.out = false;       // it's the whole house they're after, not only somebody up there
    this.startled = 0;      // seconds somebody has been about up there
    this.quiet = 0;         // seconds there has been nobody left up there
    this.found = 0;         // seconds there has been a fish lying about up there, and nobody to see it
    this.taught = 0;        // the last day that you've been told how to feed them
    this.rustles = V(); this.shrills = V(); // where that's heard from
    this.bodies = new Map(); // whoever they can get at, by id: {id, head, hands, floor, cover: 0 to 1, how much the small ones are all over them}
    this.bigs = null;
  }

  get clock() { return this.level.director.clock; }

  // ---------- feeding them ----------

  /** Do they still want their fish for today? */
  get hungry() { return !this.fed && this.clock.state === 'running' && BEFORE.includes(this.clock.phase.id); }

  /** Would they take a fish now? Always, had theirs or not, while they aren't after the whole house. */
  get takes() { return !this.out && this.clock.state === 'running'; }

  /** That's what they have had (the host's game). Nothing is left of it. */
  eats(fish) {
    this.level.fish.eat(fish);
    this.fed = true;
  }

  /** Left lying about up there, a fish is gone as soon as nobody is looking (the host's game). alone: there's nobody up there. */
  _finds(dt, alone) {
    const { fish, attic } = this.level;
    const left = alone && this.takes && attic.hatch.open === 0 ? fish.all.find((f) => f.caught && !f.heldBy && !f.place && attic.holds(f.object.position)) : null;
    this.found = left ? this.found + dt : 0;
    if (this.found > FINDS) { this.found = 0; this.eats(left); }
  }

  /** Every morning, until you've done it once: as soon as there's nothing else to read. (Each headset sees to its own player.) */
  _teach() {
    const { clock, level } = this, { player } = level.ctx;
    if (this.taught === clock.night || !clock.is('day') || clock.timeInPhase < TEACHES || player.bannerTime > 0) return;
    this.taught = clock.night;
    if (this.hungry && !knows('feed')) level.forYou(() => player.banner('', HOW, WARM));
  }

  // ---------- the night (the host's game) ----------

  /** A new day: they're asleep, and hungry again. */
  morning() {
    this.fed = this.out = false;
    this._to('asleep');
  }

  /** Another part of the night has begun. */
  phaseBegan(phase) { if (phase === 'midnight' && !this.fed) this.wake(true); }

  /** Something woke them. out: they want the whole house. */
  wake(out) {
    if (this.awake && (this.out || !out)) return;
    const up = this.stage === 'come'; // (some of them are after somebody up there already)
    this.out = out;
    if (out) this.level.director.driven();
    this._to(up ? 'come' : 'stir');
  }

  /** The sun is up: home. */
  leave() { if (this.awake) this._to('home'); }

  /** What whoever asks how things stand ought to know about them, if anything. */
  get hint() {
    if (this.holds) return 'The cabin is theirs until sunrise. Keep out of it.';
    return this.hungry ? 'The attic wants a fish before midnight: on the stone, and up the rope.' : null;
  }

  /** Up and about? (Not while they're only waking.) */
  get awake() { return this.stage !== 'asleep' && this.stage !== 'restless'; }

  /** Is the house theirs just now, or about to be? */
  get holds() { return this.out && (this.stage === 'stir' || this.stage === 'come' || this.stage === 'hold'); }

  _to(stage) {
    this.stage = stage;
    this.since = 0;
    this._began(stage);
  }

  _turn(dt, living) {
    const { clock, level } = this, { attic } = level, up = living.filter((h) => attic.holds(h.pos)), restless = this.stage === 'restless';
    switch (this.stage) {
      case 'asleep':
      case 'restless': {
        this._finds(dt, !up.length);
        const waking = this.hungry && clock.is('nightfall') && clock.timeLeft < WAKES;
        this.startled = up.length && isNight(clock.phase.id) && clock.state === 'running' ? this.startled + dt : 0;
        if (this.startled > STARTLED) { this.startled = 0; this.wake(false); }
        else if (waking !== restless) { this._to(waking ? 'restless' : 'home'); if (waking) this.since = WAKES - clock.timeLeft; }
        break;
      }
      case 'stir': if (this.since > STIRS && this.ready) this._to('come'); break;
      case 'come':
        this.quiet = up.length ? 0 : this.quiet + dt;
        if (this.out) { if (this.since > COMES) this._to('hold'); } else if (this.quiet > EMPTY) this._to('home');
        break;
      case 'home': if (this.since > GOES || (this.since > 3 && this.bigs.every((b) => !b.awake) && this.brood.resting)) { this.out = false; this._to('asleep'); } break;
    }
  }

  /** They have got somebody. */
  _got(id) {
    const { director } = this.level, who = director.living().find((h) => idOf(h) === id);
    if (who) director._caught(who, this);
  }

  /** The hammer has come down on one of the big ones. */
  hit(i) {
    const b = this.bigs?.[i];
    if (!b) return;
    if (this.awake) b.hit(); else this.wake(false); // (that wakes the lot)
  }

  /** The hammer swung through the small ones here: those round it run for it, and so do some of those on somebody near. */
  swat(p) {
    if (!this.awake) return;
    this.brood.scatter(p, 0.55);
    if (!this.level.mirror) for (const b of this.bodies.values()) if (b.head.distanceTo(p) < 1.6) b.cover = max(0, b.cover - 0.1);
  }

  /** How much the small ones are all over everybody. */
  _overrun(dt) {
    for (const b of this.bodies.values()) {
      const n = b.reach && this.stage !== 'home' ? this.brood.near(_v.copy(b.head).setY(b.head.y - 0.3), NEARBY) : 0;
      b.cover = max(0, min(1, b.cover + (n > 2 ? min(1, n / MANY) * dt / OVERRUN : -dt / SHED)));
      if (b.cover >= 1) { b.cover = 0; this._got(b.id); }
    }
  }

  // ---------- everybody's game ----------

  /** They have begun on that. */
  _began(stage) {
    if (!this.bigs) this._settleIn();
    const { hatch } = this.level.attic;
    for (const c of this.solid) c.enabled = !this.awake;
    if (stage === 'stir') for (const b of this.bigs) b.stir();
    if (stage === 'come' && this.out) hatch.fling();
    if (stage === 'asleep') {
      for (const b of this.bigs) if (b.awake || !this.level.attic.group.visible) b.sleep();
      this.brood.sleep();
      this.bodies.clear();
      for (const name of ['spider_swarm', 'spider_shrill']) this.level.ctx.sfx.loop(name, 0, 0.6); // not a sound of them any more
      if (hatch.open > 0) hatch.shuts = true;
    }
  }

  /** Where each of them sleeps, and everything they need to get about. */
  _settleIn() {
    const { level } = this, rnd = seeded(level.seed * 7 + 3), chance = () => rnd();
    // (What moves isn't theirs to walk on: doors, what's nailed to them, the trapdoor, the tray.)
    const theirs = new Set([null, 'breakers', 'freezer', 'stove', 'pulley']);
    this.shell = new Shell(level.world, (c) => theirs.has(c.owner) && c !== level.pulley.stands, level.entrances);
    this.windows = level.entrances.filter((e) => e.kind === 'window').map((e) => e.center);
    this.nets = { big: new Net(this.shell, { high: HIGH, low: 0.17, most: 0.4, long: true }), small: new Net(this.shell, { high: LOW, low: 0.004, most: 0.21 }) };
    this.ways = null;
    this.again = 0;
    this.whole = false; // is everything that's solid in the house there yet?
    this.dolls = new Dolls(level.group, NESTS.length);
    this.dolls.loaded.then(() => { if (!level.gone) level.attic.strew(this.dolls.parts); });
    this.bigs = NESTS.map(([x, y, z, ax, ay, az, size], i) => {
      const at = { pos: new THREE.Vector3(x, y, z), up: V(), ahead: new THREE.Vector3(ax, ay, az).normalize() };
      for (let k = 0; k < 4; k++) this.shell.settle(at.pos, HIGH, at.up, 0.12);
      at.ahead.addScaledVector(at.up, -at.ahead.dot(at.up)).normalize();
      return new Spider(this, i, at, size);
    });
    this.brood = new Brood(level.group, this.nets.small, this._nests(chance), chance);
    // (Asleep they're solid. Awake they get out of the way by themselves, or they don't want to.)
    this.solid = this.bigs.map(({ doll }) => level.addCollider(new PostCollider(doll.head.clone(), doll.tip.clone(), 0.12 * doll.size, 0.13 * doll.size, 'spider')));
    this.drawn = false;
  }

  /** The small ones sleep in clusters: on the roof, in the corners, down among what lies about. */
  _nests(rnd) {
    const { x, z } = ATTIC, list = [], hubs = Array.from({ length: 15 }, () => new THREE.Vector3((rnd() * 2 - 1) * x, 3.1 + rnd() * 2, (rnd() < 0.5 ? -1 : 1) * (0.5 + 0.5 * rnd()) * z));
    const near = () => (rnd() + rnd() + rnd() - 1.5) * 0.75;
    for (let tries = 0; list.length < SMALL && tries < SMALL * 12; tries++) {
      const hub = hubs[floor(rnd() * hubs.length)], pos = new THREE.Vector3(hub.x + near(), hub.y + near(), hub.z + near()), up = V();
      for (let k = 0; k < 3; k++) this.shell.settle(pos, LOW, up, 0.05);
      const far = this.shell.at(pos), pit = pos.y < ATTIC.floor && pos.x > HATCH.pit[0] && pos.x < HATCH.pit[1] && pos.z > HATCH.pit[2] && pos.z < HATCH.pit[3];
      if (Math.abs(far - LOW) > 0.01 || pit || overHatch(pos.x, pos.z) || Math.abs(pos.x) > x || Math.abs(pos.z) > z || pos.y < H + 0.1 || pos.y > underY(pos.z)) continue;
      const a = rnd() * 6.283, ahead = new THREE.Vector3(up.y, up.z, up.x).cross(up).normalize().applyAxisAngle(up, a);
      list.push({ pos, up, ahead });
    }
    return list;
  }

  get ready() { return !!this.ways?.home.known; }

  /** All the ways through the house, a bit at a time. ms: how long it may take (a test has all the time it wants). */
  prepare(ms) {
    const { level, nets } = this;
    if (this.ready) return;
    if (!this.whole) {
      if (!(level.pulley.parts && level.freezer.parts && level.stove.parts && level.breakers.pilot) && this.time < 25) return;
      this.shell.forget();
      this.whole = true;
    }
    if (!nets.small.work(ms) || !nets.big.work(ms)) return;
    // The ways that are always the same: home, down through the trapdoor, and to a place beside every window.
    if (!this.ways) {
      const trail = (net, points, reach) => { const t = new Trail(net); t.lead(points, reach); return t; };
      const rim = [-1, 1].flatMap((s) => [new THREE.Vector3(s * 0.75, ATTIC.floor, 0.95), new THREE.Vector3(s * 0.75, ATTIC.floor, -1.15)]);
      const seats = level.entrances.filter((e) => e.kind === 'window').flatMap((e) => [-1, 1].map((s) => _v.copy(e.center).addScaledVector(e.along, s * (e.width / 2 + 0.22)).addScaledVector(e.normal, -0.35).clone()));
      this.ways = { home: trail(nets.big, rim), seats: trail(nets.big, seats), hunt: new Trail(nets.big), up: trail(nets.small, rim), down: trail(nets.small, [new THREE.Vector3(1.3, H - 0.05, 0), new THREE.Vector3(-1.3, H - 0.05, 0)]), chase: new Trail(nets.small) };
    }
    const { seats, up, down, home } = this.ways;
    for (const t of [seats, up, down, home]) if (!t.known && !t.work(ms * 900)) return;
  }

  /** The ways to whoever they can get at, afresh every so often. */
  _chase(dt, prey) {
    if (!this.ready) return;
    const { hunt, chase } = this.ways;
    this.again -= dt;
    if (!hunt.busy && !chase.busy && this.again <= 0 && prey.length) {
      this.again = LOOK_AGAIN;
      const at = prey.flatMap((p) => [_v.copy(p.head).setY(p.head.y - 0.3).clone(), new THREE.Vector3(p.head.x, p.floor + 0.12, p.head.z)]);
      hunt.lead(at);
      chase.lead(at);
    }
    if (hunt.busy) hunt.work(900); else if (chase.busy) chase.work(1100);
  }

  /** Whoever they can get at, and whoever still has some on them. */
  _bodies(living) {
    const { level, bodies } = this, { net, player } = level.ctx;
    for (const b of bodies.values()) b.reach = false;
    for (const h of living) {
      const id = idOf(h), reach = this.awake && level.isInside(h.pos) && (this.out || level.attic.holds(h.pos));
      let b = bodies.get(id);
      if (!b) { if (!reach) continue; bodies.set(id, b = { id, head: h.pos, hands: [V(), V()], cover: 0, on: 0 }); }
      b.reach = reach;
      b.head = h.pos;
      b.floor = level.groundAt(h.pos.x, h.pos.z, h.pos.y);
      const hands = h.me || h.id === null ? player.hands.map((x) => x.position) : ['left', 'right'].map((s) => net?.remotes.get(h.id)?.pose?.[s].pos);
      b.hands.forEach((v, i) => { if (hands[i]) v.copy(hands[i]); else v.copy(h.pos).y -= 0.5; });
    }
    for (const [id, b] of bodies) if (!b.reach && !(b.cover > 0)) bodies.delete(id);
    return [...bodies.values()];
  }

  /** Every frame, host or not. */
  update(dt) {
    const { level } = this, { mirror, director } = level;
    if (this.clock.state === 'lost') return; // the defeat screen is up
    this.time = (this.time ?? 0) + dt;
    if (!this.bigs) this._settleIn();
    this.since += dt;
    this.prepare(this.awake || this.stage === 'restless' ? HURRY : TIE);
    this._teach();
    const living = director.living();
    if (!mirror) this._turn(dt, living);
    if (!this.awake) {
      if (this.stage === 'restless') this._wakens(dt);
      for (const b of this.bigs) b.hold(dt, living);
      return;
    }

    const bodies = this._bodies(living), prey = bodies.filter((b) => b.reach);
    this._chase(dt, prey);
    const { ways, stage, since, out } = this, up = (p) => p.y > H + 0.12;
    if (mirror) { const at = mirror.sync.renderTime(); for (const b of this.bigs) b.mirror(dt, at); } else if (this.ready) {
      const now = { stage, since, out, prey, up, hunt: ways.hunt, home: ways.home, seats: ways.seats, got: (id) => this._got(id) };
      for (const b of this.bigs) b.think(dt, now);
    }
    for (const b of this.bigs) b.hold(dt, living);
    if (this.ready && stage !== 'stir') this.brood.update(dt, { stage, since, out, trail: ways.chase, home: ways.up, down: ways.down, bodies });
    if (!mirror) this._overrun(dt);
    if (this.clock.state === 'lost') return; // (that was the last one)
    this._heard(dt);
    this._felt();
  }

  /** One after the other they uncurl. None of them goes anywhere yet. (Each headset knows when.) */
  _wakens(dt) {
    for (const b of this.bigs) if (b.awake) b.t += dt; else if (this.since > WAKES * b.i / this.bigs.length) b.stir();
    this._heard(dt);
  }

  /** This game has just taken over the night from the one that ran it. */
  resume() { for (const b of this.bigs ?? []) b.resume(); }

  /** The big one nearest to here, if that's no further than so many metres, or -1. */
  nearest(p, far) {
    let best = -1;
    this.bigs?.forEach((b, i) => { const d = b.doll.head.distanceTo(p); if (b.awake && d < far) { far = d; best = i; } });
    return best;
  }

  /** Which of the big ones a hammer going from a to b meets, or -1. */
  touchedBy(a, b) { return this.bigs && (this.awake || this.level.attic.holds(b)) ? this.bigs.findIndex((s) => s.doll.hitTest(a, b)) : -1; }

  // ---------- what there is to hear and feel of them ----------

  /** How much the small ones rustle that are still in their places, 0 to 1: it swells evenly, until they set off. */
  get rustle() {
    const { stage, since } = this;
    return stage === 'restless' ? 0.1 * 10 ** min(1, since / WAKES) : stage === 'stir' ? 1 : stage === 'come' ? max(0, 1 - since / 4) : 0;
  }

  _heard(dt) {
    const { sfx, player } = this.level.ctx, ear = player.headPos, { list } = this.brood, { rustle } = this, waking = this.stage === 'restless' ? min(1, this.since / WAKES) : 1;
    this.ticks = (this.ticks ?? 0) - dt;
    this.runs = (this.runs ?? 0) - dt;
    this.laughs = (this.laughs ?? rand(6, 14)) - dt;
    if (this.ticks <= 0) {
      this.ticks = 0.12;
      // The rustle of all the small ones near you comes from the middle of them, the nearest counting for most.
      let all = 0, about = 0, abed = 0;
      const mid = _v.set(0, 0, 0);
      for (const m of list) {
        const stirs = m.is ? 1 : rustle, d = m.climber.pos.distanceTo(ear);
        if (!stirs || d > CARRY.small) continue;
        const k = stirs / (0.4 + d * d);
        mid.addScaledVector(m.climber.pos, k); all += k;
        if (m.is) about++; else abed++;
      }
      if (all) this.rustles.copy(mid.divideScalar(all));
      sfx.loop('spider_swarm', min(1, about / 45) + CEILING * rustle * abed / list.length, 0.5, this.rustles);
      this.close = this.bigs.filter((b) => b.awake).map((b) => ({ b, d: b.doll.pos.distanceTo(ear) })).sort((x, y) => x.d - y.d).slice(0, 2); // the two you hear most of
      const { b: near, d: far } = this.close[0] ?? { b: null, d: CARRY.big };
      if (near) this.shrills.copy(near.doll.head);
      sfx.loop('spider_shrill', 0.45 * waking * max(0, 1 - far / CARRY.big), 0.6, this.shrills);
    }
    if (this.runs <= 0) {
      this.runs = rand(0.12, 0.4);
      const m = list[floor(random() * list.length)];
      if ((m.is || random() < rustle) && m.climber.pos.distanceTo(ear) < 4) sfx.play('spider_scurry', m.climber.pos, { volume: 0.5, rate: rand(0.95, 1.25) });
    }
    for (const { b, d } of this.close ?? []) { // their feet
      b.quiet = (b.quiet ?? 0) - dt;
      if (!b.doll.landed || !b.awake || d > CARRY.big || b.quiet > 0) continue;
      b.quiet = 0.09;
      sfx.play('spider_tap', null, { of: b, low: true, volume: 0.55, rate: rand(0.8, 1.15) });
    }
    for (const b of this.bigs) {
      if (b.state === b.said) continue;
      b.said = b.state;
      if (HISSES.includes(b.state)) sfx.play('spider_hiss', null, { of: b, volume: b.state === 'stir' ? 0.3 + 0.3 * waking : 1, rate: rand(0.75, 0.95) });
    }
    if (this.laughs <= 0) {
      this.laughs = rand(9, 22);
      const near = this.bigs.filter((b) => b.awake && b.state !== 'hurt' && b.doll.pos.distanceTo(ear) < CARRY.big);
      if (near.length) sfx.play('spider_doll', null, { of: near[floor(random() * near.length)], volume: 0.7, rate: rand(0.5, 0.62) });
    }
  }

  /** You feel them on your hands and your arms. */
  _felt() {
    const { player } = this.level.ctx, own = this.bodies.get(player.id ?? 'me');
    if (!own?.cover || random() > 0.1 + 0.3 * own.cover) return;
    player.buzz(player.hands[random() < 0.5 ? 0 : 1], 0.15 + 0.5 * own.cover * random(), 22);
  }

  // ---------- what the others have to know ----------

  get told() {
    const at = [(this.fed ? 1 : 0) + (this.out ? 2 : 0), STAGES.indexOf(this.stage), Math.round(this.since * 1000)];
    if (!this.awake) return at;
    return [...at, [...this.bodies.values()].filter((b) => b.cover > 0).map((b) => [b.id, Math.round(b.cover * 100)]), this.bigs.map((b) => b.row)];
  }

  /** t: the host's clock when it was sent. */
  hears([flags, stage, since, covers, rows], t) {
    if (!this.bigs) this._settleIn();
    this.fed = !!(flags & 1);
    this.out = !!(flags & 2);
    const now = STAGES[stage] ?? 'asleep';
    if (now !== this.stage) { this.stage = now; this._began(now); }
    this.since = (since | 0) / 1000;
    if (!this.awake) return;
    for (const b of this.bodies.values()) b.told = 0;
    if (Array.isArray(covers)) for (const [id, cover] of covers) { const b = this.bodies.get(id); if (b) b.told = min(1, (cover | 0) / 100); }
    for (const b of this.bodies.values()) b.cover = b.told;
    if (Array.isArray(rows)) rows.forEach((row, i) => { if (Array.isArray(row) && row.every(Number.isFinite)) this.bigs[i]?.buf.push(t, row); });
  }

  // ---------- drawing them ----------

  draw() {
    if (!this.bigs) return;
    const seen = this.awake || this.level.attic.group.visible, { mesh } = this.brood;
    mesh.visible = seen;
    if (!seen) { if (this.drawn !== 'none') { this.dolls.draw([]); this.drawn = 'none'; } return; }
    // (Asleep, nothing about them changes from one frame to the next.)
    const still = !this.awake && this.bigs.every((b) => b.doll.still);
    if (still && this.drawn === 'still') return;
    this.dolls.draw(this.bigs.map((b) => b.doll));
    this.drawn = this.dolls.meshes ? (still ? 'still' : 'moving') : 'none';
  }

  dispose() { this.brood?.dispose(); }
}
