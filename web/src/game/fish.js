// The fish out of the lake: things you can pick up, put down and store like any other.
//
// There are STOCK of them, the same ones the whole time. All but the ones somebody has caught are out of
// sight, in the lake. So every game in a room has the same list of things (level.items), and a catch is only
// one of them coming out of the water as one kind or another.
//
// Where a fish can be put (a freezer, the tray of a pulley) is up to those places: they join level.fish.places
// and are asked, whenever somebody lets go of a fish, whether they take it (see Places below).
//
// What they look like and how they move is fish-models.js's.
import * as THREE from 'three';
import { Grabbable } from './items.js';
import { FishBody, MODELS } from './fish-models.js';

const { random, exp } = Math;
const rand = (a, b) => a + (b - a) * random();

export const STOCK = 16;   // fish there can be out of the lake at one time
export const LOOKS = 16;   // how many ways there are to be one kind: a bit bigger or smaller, darker or paler

/**
 * The kinds there are. size: [how thick, how high, how long] in metres, nose to tail along Z, fins and all. flat: it
 * lies on its back or its belly (a ray), all the others lie on their side. voice: what there is to be heard of whoever is
 * in it (a name in sfx.js). clinks: something else that you hear when it throws itself about.
 */
export const KINDS = [
  { id: 'mourner', size: [0.14, 0.25, 0.53] },               // a carp with a weeping face, and hands for fins
  { id: 'gullet', size: [0.15, 0.23, 0.56] },                // all teeth, and somebody looking out of its throat
  { id: 'veil', size: [0.44, 0.12, 0.68], flat: true },      // a ray, and all of its belly a face
  { id: 'wick', size: [0.2, 0.24, 0.38] },                   // what glows in front of its mouth is a little person
  { id: 'choir', size: [0.12, 0.13, 0.79] },                 // an eel, blind, with mouths all along it
  { id: 'vessel', size: [0.14, 0.2, 0.34] },                 // swollen: there's somebody in there, and they're pushing
  { id: 'witness', size: [0.15, 0.43, 0.36], voice: 'fish_blink' },               // a sunfish, all of it eyes. The longer you look, the more of them do
  { id: 'beggar', size: [0.13, 0.14, 0.75], voice: 'fish_hunger' },               // starved to the bone, and it holds out its hands to you
  { id: 'listener', size: [0.45, 0.1, 0.65], flat: true, voice: 'fish_shush' },   // a skate, its wings two ears. When you speak, all the small ones prick up
  { id: 'hermit', size: [0.28, 0.25, 0.46], flat: true, voice: 'fish_choke' },    // what lives in the head of a drowned old man, and looks out of it
  { id: 'suture', size: [0.22, 0.25, 0.4], voice: 'fish_muffled' },               // somebody has sewn its mouth shut, and somebody behind that wants out
  { id: 'pane', size: [0.16, 0.17, 0.75], voice: 'fish_pray', clinks: 'fish_shards' }, // an eel that a church window has grown into. Its saint is still praying
  { id: 'shiver', size: [0.1, 0.21, 0.28], voice: 'fish_teeth' },                 // frozen through: it can't stop its teeth
  { id: 'jailer', size: [0.13, 0.16, 0.74], voice: 'fish_inmates' },              // there's a light on behind its ribs, and four people in there
  { id: 'beckoner', size: [0.19, 0.14, 0.55], voice: 'fish_knuckles' },           // a hand. It never was on your hook: it has hold of that
];
/** What there is to be heard of whoever is in one of them. often: how often it's its own voice, if that kind has one. */
export const voiceOf = (species, often = 1) => (KINDS[species]?.voice && random() < often ? KINDS[species].voice : 'fish_soul');

const LAST = 0.06;    // how much life there always is in one
const FADES = 40;     // seconds till there's a third left of what it had
const HEARS = 9;      // metres that you can hear one flop from
const SEEN = 16;      // metres from which it's worth moving one

const _q = new THREE.Quaternion(), _p = new THREE.Quaternion(), _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _a = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), LONG = new THREE.Vector3(0, 0, 1);

export class Fish extends Grabbable {
  constructor(level) {
    const g = new THREE.Group();
    super(g, 'fish', [[[0, 0, 0], [0.05, 0.05, 0.1]]]);
    g.visible = false;
    level.group.add(g);
    this.level = level;
    this.species = -1;   // which of KINDS it is, or -1 while it's still in the lake
    this.look = -1;      // that and which way of being one, in one number (what the others are told)
    this.scale = 1;      // how big it is for one of those
    this.place = null;   // what it has been put in or on (see Places), or null
    this.landed = 0;     // when it came out of the lake: the how-manieth one it was
    this.body = null;    // what you see of it (a FishBody)
    this.life = 0;       // 1 when it has just come out of the water, and then less and less
    this.next = 0;       // seconds till it does something
    this.hung = 0;       // is it on somebody's line this very frame? 1: under water, 2: out of it
    this.hooked = false; // does it hang from a hook, for anyone to take?
  }

  /** Is it out of the lake? */
  get caught() { return this.species >= 0; }

  /** Out of the water it comes, as this kind of fish (or back into it: -1). */
  become(look) {
    if (look === this.look) return;
    this.look = look;
    this.species = look < 0 ? -1 : Math.floor(look / LOOKS) % KINDS.length;
    this.body?.dispose();
    this.body = null;
    this.hung = 0;
    this.hooked = false;
    if (!this.caught) return;
    const { id, flat } = KINDS[this.species], own = look % LOOKS, { body: [mid, half] } = MODELS[id], scale = this.scale = 0.86 + 0.14 * (own / (LOOKS - 1));
    this.body = new FishBody(id, scale, (own * 5 % LOOKS) / (LOOKS - 1));
    this.object.add(this.body.object);
    this.life = 1;
    this.next = rand(0.2, 1);
    this.boxes = [[mid.map((x) => x * scale), half.map((x) => x * scale)]];
    this.feel = [-0.8, 0, 0.8].map((z) => [0, 0, (mid[2] + z * half[2]) * scale]);
    this.side.set(flat ? 0 : 1, flat ? 1 : 0, 0);
    this.restHeight = half[flat ? 1 : 0] * scale;
  }

  /** It throws itself about. hard: up to 1.4 or so. */
  flop(hard = 1) { this.body?.flop(hard); }

  /**
   * It hangs from a hook at `at`, the line going up from there along `line`. Whoever sees it: it's to you that it turns.
   * askew: how far it's turned away just now (radians). up: it's out of the water.
   */
  hang(at, line, askew, dt, up = true) {
    this.hung = up ? 2 : 1;
    const { level } = this, o = this.object, [tip, turned] = MODELS[KINDS[this.species].id].hung;
    _a.copy(level.ctx.player.headPos).sub(at).addScaledVector(line, -_a.dot(line));
    if (_a.lengthSq() < 1e-4) _a.set(0, 0, 1);
    _a.normalize().applyAxisAngle(line, askew);           // to you
    _z.copy(line).multiplyScalar(-Math.cos(tip)).addScaledVector(_a, -Math.sin(tip)); // its tail
    _y.copy(line).multiplyScalar(Math.sin(tip)).addScaledVector(_a, -Math.cos(tip));  // its back
    _q.setFromRotationMatrix(_m.makeBasis(_x.crossVectors(_y, _z), _y, _z)).multiply(_p.setFromAxisAngle(LONG, turned));
    o.quaternion.slerp(_q, 1 - exp(-9 * dt));
    o.position.copy(at).sub(this.body.mouthAt(_v).applyQuaternion(o.quaternion));
    this.resting = true;
  }

  /** Every frame, on everybody's own game: what's left of its life, and what you see and hear of it. */
  update(dt) {
    const { player, sfx } = this.level.ctx, o = this.object, at = o.position, hand = player.hands.find((h) => h.held === this);
    const on = this.hung ? 'line' : this.heldBy ? 'hand' : this.place ? 'place' : 'ground';
    this.hooked = this.hung > 1;
    this.hung = 0;
    this.life = LAST + (this.life - LAST) * exp(-dt / FADES * (on === 'place' ? 4 : 1));
    if (on !== this.on) { if (this.on === 'hand' || on === 'hand') { this.life = Math.min(1, this.life + 0.2); this.next = rand(0.1, 0.5); } this.on = on; }
    const { headPos: eye, headDir: dir } = player, off = eye ? at.distanceTo(eye) : Infinity;
    // On a line of yours it's the rod that says when (rod.js).
    if (this.heldBy !== 'line' && (this.next -= dt) <= 0) {
      const { life } = this, hard = rand(0.35, 1) * (0.45 + 0.65 * life);
      this.next = (on === 'place' ? rand(25, 90) : rand(0.35, 1.9) / life ** 1.3);
      this.flop(hard);
      if (off < HEARS && sfx) {
        if (on === 'hand') { sfx.play('fish_wet', at, { volume: 0.3 + 0.4 * hard }); if (hand) player.buzz?.(hand, 0.55 * hard, 60); }
        else sfx.play(on === 'place' ? 'fish_wet' : 'fish_flop', at, { volume: (on === 'place' ? 0.25 : 0.65) * hard, rate: rand(0.9, 1.1) });
        const { clinks } = KINDS[this.species];
        if (clinks) sfx.play(clinks, at, { volume: (on === 'place' ? 0.3 : 0.9) * hard, rate: rand(0.9, 1.15) });
      }
    }
    if (off < SEEN) this.body.update(dt, { o, life: this.life, eye, dir, on, loud: this.level.ctx.voice?.localLevel?.() ?? 0 });
    // What it does with all it has is heard as well: teeth, knuckles, an eye that opens.
    const { says } = this.body;
    this.body.says = null;
    if (says && off < HEARS && !this.shut) sfx?.play(says[0], at, { volume: says[1], rate: rand(0.93, 1.07), near: 0.6 });
  }

  /** Lay it down here the way it lies, its nose towards `yaw` (0: -Z). on: what's under its middle. */
  layAt(on, yaw = 0) {
    const o = this.object;
    o.quaternion.setFromAxisAngle(UP, yaw);
    const [x = 1, y = 0] = MODELS[KINDS[this.species]?.id]?.up || [1, 0]; // the side of it to see
    o.quaternion.multiply(_q.setFromAxisAngle(LONG, Math.atan2(x, y)));
    o.position.copy(on);
    o.position.y += this.restHeight;
    this.velocity.set(0, 0, 0);
    this.resting = true;
  }
}

/**
 * All of them: level.fish.
 *
 * Places. Anything in level.fish.places is an object with
 *   take(fish, mine)  somebody has just let go of this one. Is it at a free spot of yours? Then put it there
 *                (fish.layAt, or its object's position and quaternion, and resting = true) and return true.
 *                It's asked on the host's game, and on that of whoever let go of it (mine: it was in your own
 *                hands. On a keyboard it hangs in front of your face, so standing near is near enough).
 *   keeps        true: a fish in here is still there in the morning
 * and fish.place says where one is until somebody picks it up again. The host may move one that's in a place
 * about as it likes: everyone sees it go. It may also put one there that nobody has let go of just now
 * (levels/pulley.js: one that falls onto the tray).
 */
export class FishStock {
  constructor(level) {
    this.level = level;
    this.all = Array.from({ length: STOCK }, () => new Fish(level));
    this.places = [];
    this.count = 0;
    this.quiet = 6; // seconds till one of them is heard
  }

  /**
   * One comes out of the lake (the host's game). Which kind; or null if there are too many about already, and
   * somebody has a use for every one of them. (Of those just lying about, the oldest is gone then.)
   */
  land(species, look = Math.floor(Math.random() * LOOKS)) {
    if (this.all.every((f) => f.caught)) {
      const [old] = this.all.filter((f) => !f.heldBy && !f.place).sort((a, b) => a.landed - b.landed);
      if (old) this.eat(old);
    }
    const fish = this.all.find((f) => !f.caught);
    if (!fish) return null;
    fish.landed = ++this.count;
    fish.become(species * LOOKS + look % LOOKS);
    fish.object.visible = true;
    fish.velocity.set(0, 0, 0);
    fish.resting = true;
    fish.place = null;
    return fish;
  }

  /** Nothing is left of it: eaten, or rotted away, or gone back where it came from (the host's game). */
  eat(fish) {
    if (!fish.caught) return;
    const { player } = this.level.ctx;
    for (const h of player.hands) if (h.held === fish) h.held = null;
    if (player.desktopHeld === fish) player.desktopHeld = null;
    fish.heldBy = fish.place = null;
    fish.object.visible = false;
    fish.become(-1);
  }

  /** Somebody has let go of it: is there a place that takes it? If not, it drops. */
  putDown(fish, mine = true) {
    fish.place = this.places.find((p) => p.take(fish, mine)) ?? null;
    return !!fish.place;
  }

  /** Every frame, whoever's game it is. */
  update(dt = 0) {
    for (const f of this.all) {
      if (f.heldBy) f.place = null;
      if (f.caught && dt) f.update(dt);
    }
    this._voices(dt);
  }

  /** Now and then you hear that there's somebody in one of them. */
  _voices(dt) {
    if ((this.quiet -= dt) > 0) return;
    this.quiet = rand(9, 24);
    const { player, sfx } = this.level.ctx, eye = player.headPos;
    const [f] = this.all.filter((x) => x.caught && x.object.position.distanceTo(eye) < 5).sort((a, b) => a.object.position.distanceToSquared(eye) - b.object.position.distanceToSquared(eye));
    if (!f) return;
    // Hold one to your ear, and it's words.
    const close = f.heldBy && _v.copy(f.object.position).distanceTo(eye) < 0.45;
    sfx?.play(close ? 'lake_whisper' : voiceOf(f.species, 0.7), f.object.position, { volume: close ? 0.8 : f.place ? 0.3 : 0.55, near: close ? 0.25 : 0.8 });
    if (close) this.quiet = rand(4, 9);
  }

  /** A new day: what isn't in a place that keeps it has gone off. */
  morning() {
    for (const f of this.all) if (f.caught && !f.heldBy && !f.place?.keeps) this.eat(f);
  }

  /** What the others have to know: the look of each one that's been caught. */
  get looks() {
    const list = this.all.map((f) => f.look);
    while (list.length && list[list.length - 1] < 0) list.pop();
    return list;
  }
  set looks(list) { this.all.forEach((f, i) => f.become(Number.isInteger(list[i]) && list[i] >= 0 && list[i] < KINDS.length * LOOKS ? list[i] : -1)); }
}
