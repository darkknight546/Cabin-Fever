// The crawler, from night 3: a dead-grey woman slung low between her own long arms and legs like a spider, with
// long black hair, far too wide a smile and nothing but two black holes where her eyes were. It doesn't hide
// like the Hollows: it comes scuttling in out of the dark and goes for a door,
// never a window, and pays no heed to anybody it passes on the way there. It claws off whatever is nailed across it,
// rears up against it and picks the lock: scrape, scrape, and now and then its ear to the wood. The bolt
// creeps back with every scrape: throw it home again and it has to start over. Once the bolt is back (or
// if it never was across) it eases the door open, slowly, just a little way, and looks in. Then it bursts
// in. Till then you can put your hands to the door and shove: it pushes back, and heaves at it now and
// then, and whoever is stronger has it their way. Shut in its face it goes wild, tearing at the lock and
// the handle, and then it tries again.
//
// While it has its hands on the lock of a shut door, the switch beside that sends the generator's current
// through it (shock.js, by way of shock()): it hangs there jerking and screeching, is thrown off, and
// runs for its life. Once it has been in, it's after you, lights or no lights, until it gets light. Out of
// doors it runs you down, and it crawls up on the roof after you (climber.js), but who it may go for out
// there is up to the director (mayChase): it won't follow you down the path to the generator. With nobody
// left it goes back in, crouches as far from the doors as it can get and stares at whoever is nearest. But
// once it's outside with every door shut on it, it starts all over: till it's in once more it goes for nobody.
// One good hit with the hammer drives it off for a while. The big flashlight doesn't bother it.
//
// On a night that the spiders have the cabin (spiders.js) it comes out of the woods after somebody who's outside
// instead: hunt. Then it stops when it's near enough for you to see it looking at you, and comes.
//
// The director says when it comes out (hunt / raid); this file decides how it moves.
// The model (assets/models/crawler.json, from the art thread) faces -Z with its origin on the
// ground under its chest. Clips: Idle, Walk (the crawl, 1.2 m per cycle), Run (a scuttle, 1.7 m), Stare (it
// rises on its arms and its head goes over until it hangs upside down, no travel), Strike (claws, the hit lands
// at 0.45 s), Flinch, Bound (what it leaps with: coiled, off, stretched out, down, and on at Run's speed). And at a
// door, from where its right hand is at the lock (AT_LOCK): RearUp, PickLock (a loop), Rattle (the lock
// has shut on it), EaseDoor (pushing it open), Shut (it was shoved shut in its face), Frenzy (a loop,
// after that), BurstIn (through it: its travel is baked in) and Shocked (thrown off it and away: the same).
// They run into each other: RearUp, Rattle and Shut end the way PickLock begins, Rattle, EaseDoor, Frenzy
// and Shocked begin there, BurstIn begins where EaseDoor ends and ends in Idle, and Shocked ends in Run.
// They turn its head themselves.
import * as THREE from 'three';
import { segmentBlocked } from '../collision.js';
import { smoothstep } from './gait.js';
import { flat, rand, pick, nearest, nearestOf } from './creature.js';
import { Climber } from './climber.js';

// gaits: metres a second its crawl and its scuttle cover at normal speed (planted hands and feet slide
// back exactly that fast), so the game plays them to match the ground. band: it goes over to the
// scuttle faster than the second speed and back to the crawl slower than the first, because half of
// each has neither's hands and feet on the ground. steer: quick to turn and get going (gait.js Steer).
export const CRAWLER = {
  name: 'crawler', snapScale: 0.4,
  gaits: { Walk: 1.2, Run: 3.4 }, band: [2.2, 2.6],
  steer: { turnTime: 0.2, maxTurn: 5.5, accelTime: 0.35, brakeTime: 0.22, decel: 6 },
  // Seconds each clip takes to blend in ('foot': standing and crawling). BurstIn and Shocked have their
  // travel baked in, so it cuts out of those (a blend would slide it back).
  fades: { foot: 0.35, Stare: 0.45, Strike: 0.12, Flinch: 0.08, RearUp: 0.2, PickLock: 0.1, Rattle: 0.1, EaseDoor: 0.18, Shut: 0.12, Frenzy: 0.12, BurstIn: [0.08, 0], Shocked: [0.08, 0], Clamber: 0.2, Leap: 0.12 },
  once: ['Strike', 'Flinch', 'RearUp', 'Rattle', 'EaseDoor', 'Shut', 'BurstIn', 'Shocked'], pingPong: ['Stare'],
  legs: [], neck: ['neck1', 'head'], look: { side: 0.6, up: 0.8, time: 0.3 }, // (its face hangs low: it has to look up at you)
  lean: 0.15, recoil: 0, lunge: 0,
  height: 0.62, hips: 0.5, girth: 0.22, room: 0.42,
  climb: {
    pose: ['Idle', 0], spine: ['pelvis', 'spine1', 'spine2', 'spine3', 'spine4'],
    hangs: ['HairB0_1', 'HairB1_1', 'HairB2_1', 'HairB3_1', 'HairL1', 'HairR1', 'ShawlL_1', 'ShawlR_1'],
    limbs: [
      { bones: ['UpperArmL', 'ForearmL', 'HandL'], flat: ['Walk', 0.56], up: 0.07, u: 0.3, phase: 0, ahead: 0.12, splay: 0.2, lift: 0.14 },
      { bones: ['UpperArmR', 'ForearmR', 'HandR'], flat: ['Walk', 0.06], up: 0.07, u: 0.3, phase: 0.5, ahead: 0.12, splay: 0.2, lift: 0.14 },
      { bones: ['ThighL', 'ShinL', 'FootL'], flat: ['Walk', 0.18], up: 0.11, u: 0.24, phase: 0.57, ahead: -0.2, splay: 0.3, lift: 0.12 },
      { bones: ['ThighR', 'ShinR', 'FootR'], flat: ['Walk', 0.68], up: 0.11, u: 0.24, phase: 0.07, ahead: -0.2, splay: 0.3, lift: 0.12 },
    ],
    elbows: { x: 1, y: 0.6, z: 0.35 }, knees: { x: 1, y: 0.4, z: -0.5 },
    stands: [0.485, -0.134], crawls: [0.485, -0.134], from: 0.85, half: 0.216, off: 0.36, round: 0.3,
    stride: 0.8, swing: 0.36, sway: 0.12, pace: 1.3, grips: 0.2, lets: 0.25, sound: { volume: 0.6, rate: 1 },
  },
  leap: { clip: 'Bound', gather: 0, spring: [0.1, 0.38], lands: 0.5, crouch: 0.2, pace: 3.4 },
};

const CATCH = 0.6;         // its face this close to your head (across the ground): caught
const UNDER = 0.55;        // or you're right underneath it
const REACH = 1.85;        // and your head no more than this above its face (which is down by your knees), or below it
const LANDS = 0.45;        // seconds into Strike that the claws hit
const INSIDE = 0.6;        // indoors, and up on the roof, it goes this much of its speed: there's room to swing at it
const COMES = 0.68;        // ...and on its way in from the dark, or to a door, before it's after anybody
const LANDED_PAUSE = 1.4;  // seconds it crouches, looking for you, once it's in
const AFTER = 2.6;         // ...and with somebody it has caught
const GIVES_UP = 45;       // seconds it chases someone outdoors for, if it hasn't been in yet

// At a door. Lengths are the clips' (seconds), for as long as its model is on the way.
const AT_LOCK = { side: 0.2, back: 0.75 };        // where it stands: the lock is this far to its right and this far ahead
const THROUGH = { side: -0.17, on: 2.0 };         // where BurstIn puts it down, from there
const THROWN = 1.0;        // and Shocked: metres straight out from there, turned right round
const CLAWS = 0.15;        // metres further back it stands to claw at what's nailed across it
const LENGTHS = { RearUp: 2.0, PickLock: 4.0, Rattle: 1.2, EaseDoor: 4.0, Shut: 1.5, Frenzy: 2.4, BurstIn: 1.1, Shocked: 3.8 };
const LOOPS = new Set(['PickLock', 'Frenzy']);
const CARRIED = new Set(['BurstIn', 'Shocked', 'Clamber', 'Leap']); // these take its body along themselves
const UP_THERE = new Set(['chase', 'landed', 'flinch']); // what it's up to on the roof; for anything else it comes down first
const RAKES = [0.3, 0.62, 0.95, 1.27, 3.22, 3.5, 3.78]; // when, in PickLock, it rakes at the lock: the bolt gives a little each time
const WILD = [0.08, 0.2, 0.32, 0.44, 1.7, 1.82, 1.94, 2.06, 2.18]; // ...and in Frenzy
const LISTENS = [1.4, 3.1]; // in PickLock it has both hands flat on the door and its ear to it: it can't go straight from that to something else
const HURRY = 5;           // so it gets back to the lock this many times as fast
const EASED = 28 / 95;     // how far it eases the door open (0 shut .. 1 wide)
const EASES = 3.6;         // seconds of EaseDoor that takes...
const GENTLY = 0.45;       // ...and how much of its speed it plays at: it's in no hurry
const LOOKS_IN = 0.9;      // seconds it looks in at you, before it comes
const SHUT_BY = 0.2;       // when, in Shut, the door is shut
const SWING = [0.1, 0.3];  // and when, in BurstIn, it flies open the rest of the way
const TRIES = 2;           // times you can lock it out before it tries the other door, and as many again before it goes
// Pushing against you at a door, where 1 is its own steady push (yours: cabin.js, SHOVE).
const HEAVE = { by: 0.8, lasts: 0.45, every: [1.6, 2.4] }; // now and then it throws itself at it as well
const TOUGHER = { second: 0.04, shoved: 0.2 };             // and it pushes harder the longer you hold it off, and each time you've shut it out
const GIVES = 0.22;        // how fast a door goes back (openness a second) for each 1 you push harder than it does
const KEPT = 4;            // seconds you can hold it shut before it goes wild
const FRENZY = 2;          // times through Frenzy, at a door nobody has bolted, before it pushes again
const CURRENT = 1.5;       // seconds of Shocked that it hangs there
const TEARS = 3.4;         // metres a second it's going when that's over
const SCARED = 5.6;        // ...and once it has got into its stride
const RUNS_OFF = 4.6;      // running away from anything else: always faster than it ever came for you (round.js, speed)
const GETS_OUT = 1.5;      // ...and indoors, times what it goes in there otherwise

// What goes with its clips at a door, and when: at the lock, at the handle, a hand on the wood.
const scrape = (c, d) => { c.raked++; c.sfx.play('lock_pick', d.lock, { rate: rand(0.94, 1.08) }); };
const tug = (c, d) => { d.rattle = Math.max(d.rattle, 0.22); c.sfx.play('lock_tug', d.lock, { volume: 0.4, rate: rand(0.95, 1.1) }); };
const yank = (c, d) => { d.rattle = Math.max(d.rattle, 0.5); c.sfx.play('lock_tug', d.lock, { volume: 0.9, rate: rand(1, 1.2) }); };
const pat = (c, d) => c.sfx.play('door_pat', d.lock, { volume: 0.9, rate: rand(0.75, 0.9) });
const slap = (c, d) => { d.rattle = Math.max(d.rattle, 0.6); c.sfx.play('door_slap', d.lock); };
const hiss = (c) => c.say('crawler_hiss', { rate: rand(0.95, 1.05) });
/** Is this door open far enough for it to come straight in? */
const standsOpen = ({ model: m }) => m.openness > EASED && !m.boardCount;
const knock = (c) => c.say('crawler_knock', { low: true, volume: 1.1, rate: rand(0.75, 0.9) });
const CUES = {
  RearUp: [[0.55, pat], [0.76, pat], [1.5, pat]],
  PickLock: [...RAKES.map((t) => [t, scrape]), [0.48, tug], [1.1, tug], [1.9, pat], [3.4, tug]],
  Rattle: [[0.16, (c, d) => { d.rattle = 0.8; c.sfx.play('lock_rattle', d.lock, { volume: 1.2 }); }], [0.3, slap]],
  Shut: [[0.52, hiss], [1.1, pat], [1.3, pat]],
  Frenzy: [...WILD.map((t) => [t, scrape]), ...[0.26, 0.56, 0.74, 1.45, 2].map((t) => [t, yank]), [0.92, slap], [1.16, slap], [1.38, hiss]],
  BurstIn: [[SWING[0], (c, d) => c.sfx.play('door_slam', d.lock, { volume: 1.3 })]],
  Shocked: [
    [0.1, (c) => c.say('crawler_screech', { volume: 1.3 })],
    [1.84, (c) => c.say('hollow_falls', { low: true, volume: 1.2 })], [1.92, knock], [3, knock], [3.06, knock],
    [3.1, (c) => c.say('crawler_shriek', { volume: 1.2 })],
  ],
};
// What it's up to at a door with its hands on the lock, from so many seconds into that: then the current gets it.
const HOLDS = { rear: 1.5, pick: 0, frenzy: 0, rattle: -9, ease: -9, shut: 1.1 };
// Where its face is, in the model's head bone (the bone sits where the skull meets the neck).
const FACE_IN_HEAD = new THREE.Vector3(0, 0.149, 0.09);
const AT_DOOR = new Set(['toDoor', 'barge', 'claw', 'square', 'rear', 'pick', 'rattle', 'ease', 'shut', 'frenzy', 'burst']);
const UPRIGHT = new Set(['rear', 'pick', 'rattle', 'ease', 'shut', 'frenzy']); // up against the door
const LOOKS_AT_YOU = new Set(['emerge', 'chase', 'landed', 'hunt']);
const HUNTS = new Set(['chase', 'landed', 'hunt']); // it has been in there, then
const RAVING = new Set(['shut', 'frenzy', 'shocked', 'retreat']); // no quiet chuckling to itself

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3();

/** How far open (0..1) a door it's easing open is after so many seconds, and the other way round. */
export const easedOpen = (t) => EASED * smoothstep(THREE.MathUtils.clamp(t / EASES, 0, 1));
export const easedFor = (open) => EASES * (0.5 - Math.sin(Math.asin(1 - 2 * THREE.MathUtils.clamp(open / EASED, 0, 1)) / 3));

export class Crawler extends Climber {
  constructor(level, sfx) {
    super(level, sfx, CRAWLER);
    this.doors = level.entrances.filter((e) => e.kind === 'door');
    this.entrance = null;    // the door it's at, or making for
    this.gotIn = false;      // it has been inside: now it hunts, until it gets light or it's locked out again
    this.burstT = -1;        // 0..1 through BurstIn, -1 when it isn't in it
    this.burstFrom = 0;      // how far open the door was when that began
    this.clipT = 0;          // seconds into the clip it's in (less than nothing: it hasn't quite begun)
    this.then = null;        // the clip that begins once it has its hands back at the lock
    this.strikeIn = -1;
    this.tries = 0;          // times it has been locked out again
    this.raked = 0;          // times it has raked at this bolt since it went home
    this.shoved = 0;         // times the door has been shoved shut in its face: from the first on it's wild
    this.scared = null;      // the door it got the current at, while it's running from there
  }

  dress(model) {
    super.dress(model);
    const bone = (n) => model.scene.getObjectByName(n);
    this.headBone = bone('head');
    this.spine = [bone('pelvis'), bone('spine2')];
    this.wired = ['HandR', 'HandL', 'ForearmR', 'head', 'spine3'].map(bone).filter(Boolean);
    this.skin = [];
    model.scene.traverse((o) => { // (not its hair, and nothing shines in the holes where its eyes were)
      const m = o.isMesh ? o.material : null;
      if (m?.emissive && !m.alphaTest && m.name !== 'CrawlerEyes') this.skin.push(m);
    });
  }

  /** Where the current runs along it, from its hands up: spots on its body, in the world. */
  alongIt() {
    if (!this.wired) return [this.facePos()];
    return this.wired.map((b) => { b.updateWorldMatrix(true, false); return new THREE.Vector3().setFromMatrixPosition(b.matrixWorld); });
  }

  /** It lights up from inside while the current is in it. */
  _glow() {
    const on = this._wanted === 'Shocked' && this.clipT > 0 && this.clipT < CURRENT, k = on ? rand(0, 0.07) : 0;
    if (!on && !this.lit) return;
    this.lit = on;
    for (const m of this.skin ?? []) m.emissive.setRGB(0.35 * k, 0.5 * k, k);
  }

  /** How long one of its clips is. */
  _length(name) { return this.actions[name]?.getClip().duration ?? LENGTHS[name]; }

  // ---------- its body (everyone's game) ----------

  play(name, again = false) {
    const up = this._wanted === 'Shocked' && name === 'Walk'; // Shocked leaves it in the middle of its run
    if (name !== this._wanted || again) {
      this.burstT = name === 'BurstIn' ? 0 : -1;
      if (name === 'BurstIn') this.burstFrom = this._doorHere().model.openness;
      const lock = this._wanted === 'PickLock' && (name === 'Rattle' || name === 'EaseDoor') ? this.clipT % this._length('PickLock') : 0;
      this.clipT = lock > LISTENS[0] && lock < LISTENS[1] ? -(LISTENS[1] - lock) / HURRY : name === 'Shut' ? SHUT_BY : 0;
    }
    super.play(name, again);
    if (!up) return;
    if (this.blend) this.blend.running = this.blend.runShare = 1;
    this.gauge.reset();
    this.gauge.speed = TEARS;
  }

  /** Its next clip begins, once it has its hands back at the lock (see play). */
  _start(name) {
    const { PickLock, Shut } = this.actions;
    this.then = this.clipT < 0 && this.blend?.active === 'PickLock' ? name : null;
    if (PickLock) PickLock.timeScale = this.then ? HURRY : 1;
    if (this.then) return;
    super._start(name);
    if (name === 'Shut' && Shut) Shut.time = SHUT_BY; // (the door already is)
  }

  /** Its body goes with the clip that takes it along. */
  _hold(dt, speed) {
    super._hold(dt, speed);
    if (this.burstT >= 0) this.burstT = Math.min(1, this.burstT + dt / this._length('BurstIn'));
    if (CARRIED.has(this._wanted)) this.body.rotation.set(0, 0, 0);
  }

  animate(dt, heads) {
    this.clipT += dt;
    if (this.then && this.clipT >= 0) this._start(this.then);
    // Its hand is on the door, so where it is in EaseDoor is wherever the door has got to.
    const ease = this._wanted === 'EaseDoor' && !this.then && this.actions.EaseDoor;
    if (ease) {
      const t = easedFor(this._doorHere().model.openness), end = this._length('EaseDoor');
      ease.timeScale = 0;
      ease.time = t < EASES - 0.05 ? Math.max(0, t + 0.04 * Math.sin(this.clipT * 5)) : Math.min(end, Math.max(t, ease.time + dt)); // open as far as it goes: it holds it there
    }
    super.animate(dt, heads);
    this._glow();
    if (this.burstT >= 0) this._swing();
  }

  /** The door it's up against (guests are only told where it is). */
  _doorHere() { return this.entrance?.door ? this.entrance : nearestOf(this.doors, this.root.position); }

  /** The door flies open in front of it. */
  _swing() {
    const t = this.burstT * this._length('BurstIn'), k = THREE.MathUtils.clamp((t - SWING[0]) / (SWING[1] - SWING[0]), 0, 1);
    const e = this._doorHere(), open = this.burstFrom + (1 - this.burstFrom) * smoothstep(k);
    if (k > 0 && t < SWING[1] + 0.2 && open > e.model.openness) this.level.forceDoor(e, open);
  }

  gaze(heads) {
    if (!LOOKS_AT_YOU.has(this.state)) return null;
    const h = nearest(heads, this.root.position);
    return h && flat(h.pos, this.root.position) < 20 ? h.pos : null;
  }

  /** Where its face is, in the world (it leads with it). */
  facePos(out = new THREE.Vector3()) {
    if (this.headBone) {
      this.headBone.updateWorldMatrix(true, false); // it may have moved since the last frame was drawn
      return this.headBone.localToWorld(out.copy(FACE_IN_HEAD));
    }
    this.root.updateWorldMatrix(true, false);
    return this.root.localToWorld(out.set(0, 0.42, -0.42));
  }

  _fitHitbox() {
    const face = this.facePos(_w), [pelvis, chest] = this.spine || [];
    if (pelvis) pelvis.getWorldPosition(_v); else this.root.localToWorld(_v.set(0, 0.47, 0.35));
    if (chest) chest.getWorldPosition(_u); else _u.lerpVectors(_v, face, 0.6);
    this.hitbox[0].setEnds(_v, _u);
    this.hitbox[1].setEnds(_u, face);
  }

  /** Its bony knocking as it moves, and now and then a laugh while it's near (the claws are the cabin's: level.claw). */
  _sounds(dt, ctx) {
    this._ear = ctx.ears;
    if (!this.root.visible) return;
    const d = ctx.ears.distanceTo(this.root.position);
    this.stepTimer = (this.stepTimer ?? 0) - dt;
    if (this.gauge.speed > 0.3 && d < 18 && this.stepTimer <= 0) {
      this.stepTimer = rand(0.09, 0.17);
      this.say('crawler_step', { low: true, volume: this.aloft ? 1.2 : 0.7, rate: rand(0.9, 1.25) * (this.aloft ? 0.75 : 1) }); // (hollow, on the shingles)
    }
    this.nearTimer = (this.nearTimer ?? 3) - dt;
    if (d < 12 && this.nearTimer <= 0) {
      this.nearTimer = rand(5, 9);
      if (!RAVING.has(this.state)) this.say('crawler_near', { volume: 0.8 });
    }
  }

  // ---------- orders ----------

  hide() {
    this._letGo();
    super.hide();
    this.entrance = null;
    this.after = undefined;
    this.burstT = -1;
    this.strikeIn = -1;
  }

  /** Has it its hands on this door's lock just now? */
  holds(e) { return this.clipT >= (HOLDS[this.state] ?? Infinity) && this._doorHere() === e; }

  /** The generator's current, through the lock. If it has hold of that, that's it for a good while. */
  shock(e) {
    if (!this.holds(e)) return false;
    this._letGo();
    this.next = null;
    this.giveUp = false;
    this.steer.reset();
    this._clip('shocked', 'Shocked');
    return true;
  }

  /** Out of the woods after someone who's outside. */
  hunt(head) {
    this.after = head.id;
    this.entrance = null;
    this.state = 'come';
  }

  /** Everyone's inside: out of the woods to this door. */
  raid(e) {
    this.entrance = e;
    this.state = 'toDoor';
  }

  /** Hit by the hammer. Returns true if that drove it off. */
  hit() {
    if (!this.root.visible || ['flinch', 'shocked', 'retreat'].includes(this.state)) return false;
    // Caught in the doorway: nearly through, it lands; otherwise it drops back where it stood.
    if (this.state === 'burst' && this.burstT >= 0.5) this._land();
    if (this.state === 'clamber' || this.state === 'leap') { // off the wall, and it has had enough
      this.say('crawler_hurt', { volume: 1.1 });
      this._comeOff(() => this._flee());
      return true;
    }
    this._letGo();
    this.state = 'flinch';
    this.timer = 0.7;
    this.strikeIn = -1;
    this.play('Flinch', true);
    this.say('crawler_hurt', { volume: 1.1 });
    return true;
  }

  /** Time's up (it's getting light): off into the woods, and out of the cabin first if it's inside. */
  leave() {
    if (!this.busy || ['flinch', 'shocked', 'retreat'].includes(this.state)) return;
    if (!this.root.visible) { this.hide(); return; }
    if (this.state === 'burst') { this.fleeing = true; return; } // once it's down
    if (this.state === 'clamber' || this.state === 'leap') { this._comeOff(() => this._flee()); return; }
    this._flee();
  }

  /** This game has just taken over the night: carry on from where it was last seen. */
  resume() {
    if (!this.root.visible) { this.hide(); return; }
    this.steer.reset();
    this.fleeing = false;
    this.tries = this.shoved = 0;
    const p = this.root.position, atDoor = AT_DOOR.has(this.state);
    if (this.state === 'shocked') { this.entrance = nearestOf(this.doors, p); this._bolt(); return; }
    if (this.state === 'burst') { this.entrance = nearestOf(this.doors, p); this._land(); }
    if (this._midway(() => this._goIn()) || this.aloft) { this.gotIn = true; if (this.aloft) this._look(LANDED_PAUSE); return; }
    if (this.level.isInside(p)) { this.gotIn = true; this._look(LANDED_PAUSE); }
    else if (atDoor) this._toDoor(nearestOf(this.doors, p));
    else if (HUNTS.has(this.state)) { this.gotIn = true; this._goIn(); }
    else this._flee();
  }

  /** Is it at this door, or on its way there? */
  isAt(e) { return this.entrance === e && AT_DOOR.has(this.state); }

  /** Is it pushing this door open? Then the door goes whichever way the stronger of you wants it. */
  leansOn(e) { return this.state === 'ease' && this._doorHere() === e; }

  /** Somebody has thrown the bolt home again while it was at the lock (or before it had the door moving). */
  shutOut(e) {
    if (this.entrance !== e || !['pick', 'frenzy', 'ease'].includes(this.state)) return;
    this._lockedOut();
    this._clip('rattle', 'Rattle');
  }

  /** Locked out: after so many times it has had enough of this door, and in the end of both. */
  _lockedOut() {
    if (++this.tries % TRIES) return;
    if (this.tries < TRIES * 2) this.next = this.doors.find((d) => d !== this.entrance); else this.giveUp = true;
  }

  /** It takes its hands off the lock: the bolt drops back where it was. */
  _letGo() { if (this.entrance?.door) this.entrance.door.picked = 0; }

  // ---------- every frame (the host's game) ----------

  /**
   * @param ctx {heads, sight, world, ears (see creature.js), isInside(p), mayChase(this, head): may it go for
   *   them?, ways, doors, den: where in there it's furthest from the doors, clawAt(e) -> true once nothing
   *   is nailed across it, pickingAt(e): it has begun on that lock, unlocked(e): and got it, easing(e): and
   *   now it's opening it, moveDoor(e, open), shoveOn(e): how hard everyone in there is pushing back,
   *   caught(head), speed: how fast it chases tonight, strikeEvery, picks: times it
   *   goes through PickLock to pick a lock tonight, onRoof(p), wayUp(this): the wall it could climb to get up
   *   there, infested: it won't go in there tonight, the spiders have it (spiders.js)}
   */
  update(dt, ctx) {
    this.animate(dt, ctx.heads);
    this._sounds(dt, ctx);
    if (!this.busy) return;
    this._cues(dt);
    if (this.gotIn && !ctx.isInside(this.root.position) && !ctx.doors.some(standsOpen)) { // locked out
      this.gotIn = false;
      hiss(this);
      if (!ctx.infested) this._letsGo(() => { this.state = 'chase'; }); // (while the spiders have the cabin, it may go for whoever is up there all the same)
    }
    const heads = ctx.heads, p = this.root.position, prey = heads.filter((h) => ctx.mayChase(this, h));
    const outside = prey.filter((h) => !ctx.isInside(h.pos)), inside = prey.filter((h) => ctx.isInside(h.pos));
    const target = prey.find((h) => h.id === this.after) || null;
    if (!this.root.visible && !this._setOut(ctx, this.entrance?.outside || target?.pos || heads[0].pos)) { this.hide(); return; }
    // At a door, it drops everything for somebody it may go for who's out here with it.
    if (AT_DOOR.has(this.state) && this.state !== 'burst') {
      const near = nearest(outside, p);
      if (near && flat(near.pos, p) < (UPRIGHT.has(this.state) ? 9 : 24)) { this._chase(near); return; }
    }

    if (this.aloft && !UP_THERE.has(this.state)) { // wherever it's off to, it isn't up there
      this._goDown(dt, this.entrance?.outside ?? this.awayTo ?? p, ctx.speed * INSIDE, ctx);
      if (this.state !== 'leap') this._settle(dt);
      return;
    }
    switch (this.state) {
      case 'clamber': this._clambering(dt, () => { this.state = 'chase'; }); break;
      case 'leap': this._falling(dt); return;
      case 'come': this._come(dt, ctx, target, outside, inside); break;
      case 'emerge': this._emerge(dt, ctx, target || nearest(outside, p) || nearest(heads, p)); break;
      case 'chase': this._chasing(dt, ctx, target, outside, inside); break;
      case 'toDoor': this._goToDoor(dt, ctx); break;
      case 'barge': this._barge(dt, ctx); break;
      case 'claw': this._claw(dt, ctx); break;
      case 'square': this._square(dt); break;
      case 'rear': case 'rattle': case 'shut': // up against the door: whatever it's doing, then back to the lock
        this.steer.halt(dt);
        if ((this.timer -= dt) <= 0) this._atLock(ctx);
        break;
      case 'pick': case 'frenzy': this._pick(dt, ctx); break;
      case 'ease': this._ease(dt, ctx); break;
      case 'shocked':
        if ((this.timer -= dt) <= 0) this._bolt(ctx.heads);
        break;
      case 'burst':
        if (this.burstT < 1) break;
        this._land(ctx.heads);
        this.gotIn = true;
        if (this.fleeing) this._flee(); else this._look(LANDED_PAUSE);
        break;
      case 'landed':
        this.timer -= dt;
        this.steer.halt(dt);
        this.steer.face(nearest(inside.length ? inside : heads, p).pos);
        this.play(this.timer > this.looksFrom ? 'Idle' : 'Stare');
        if (this.timer > 0) break;
        if (this.aloft) this.state = 'chase'; else this._goIn();
        break;
      case 'hunt': this._hunting(dt, ctx, outside, inside); break;
      case 'flinch': this._flinch(dt, ctx); break;
      case 'retreat':
        if (!this.awayTo) this.awayTo = this._treeAway(ctx, this.scared ? this.scared.normal : null);
        if (ctx.isInside(p)) { this._getOut(dt, ctx, this.awayTo, ctx.speed * INSIDE * GETS_OUT); break; }
        if (this._lostToSight(ctx)) { this.hide(); break; }
        if (this.scared && (this.wail -= dt) <= 0) { this.wail = rand(2.4, 3.6); this.say('crawler_shriek', { rate: rand(0.95, 1.08) }); }
        if (this._run(dt, this.awayTo, this.scared ? SCARED : RUNS_OFF, ctx)) this.awayTo = this._treeAway(ctx);
        break;
    }
    // Bursting in, and thrown off the door, the clip carries it: square to the doorway.
    if (this.busy && !CARRIED.has(this._wanted)) this._settle(dt);
  }

  // ---------- after someone outdoors ----------

  /** Where it comes from: well out of sight, on the far side of wherever it's going from the cabin. */
  _setOut(ctx, goal) {
    const far = Math.max(28, ctx.sight + 6), out = Math.hypot(goal.x, goal.z) || 1;
    const at = this.trees.filter((t) => {
      const d = flat(t, goal);
      return d > far && d < far + 20 && this.apart(ctx, t.x, t.z) > far && Math.hypot(t.x, t.z) < this.woods.edgeAt(t.x, t.z) - 6;
    });
    if (!at.length) return false;
    const beyond = at.filter((t) => ((t.x - goal.x) * goal.x + (t.z - goal.z) * goal.z) / (flat(t, goal) * out) > 0.3);
    this._comeFrom(this.behind(pick(beyond.length ? beyond : at), goal), goal);
    this.fleeing = this.giveUp = this.gotIn = false;
    this.next = this.exit = this.scared = null;
    this.tries = this.shoved = 0;
    if (this.entrance) this.say('crawler_rattle', { low: true, volume: 0.9 });
    return true;
  }

  /** On its way in from the dark. */
  _come(dt, ctx, target, outside, inside) {
    const p = this.root.position;
    if (!target || ctx.isInside(target.pos)) { this._lost(ctx, outside, inside); return; }
    if (flat(p, target.pos) >= 15) { this._run(dt, target.pos, ctx.speed * COMES, ctx); return; }
    this.state = 'emerge';
    this.timer = 3.2; // gives up waiting to be noticed after this
    this.seenFor = 0;
    this.say('crawler_laugh', { volume: 1.1 });
  }

  /** It waits to be seen. Then it holds your eye a moment, and comes. */
  _emerge(dt, ctx, target) {
    this.timer -= dt;
    this.steer.halt(dt);
    this.steer.face(target.pos);
    this.play('Stare');
    if (this.seen(ctx)) this.seenFor += dt;
    if (this.seenFor <= 0.7 && this.timer > 0) return;
    this._chase(target);
    this.say('crawler_rattle', { low: true, volume: 1.2 });
  }

  _chasing(dt, ctx, target, outside, inside) {
    this.chaseTime += dt;
    if (!target || ctx.isInside(target.pos)) { this._lost(ctx, outside, inside); return; }
    if (this.chaseTime > GIVES_UP && !this.gotIn) { this._flee(); return; }
    if (this._catches(target, ctx)) { this._catch(target, ctx); return; }
    const above = ctx.onRoof(target.pos), slower = ctx.speed * INSIDE;
    if (this._changeLevel(dt, target.pos, above, this.aloft ? slower : ctx.speed, ctx)) return;
    if (above) this._prowl(dt, target.pos, slower, { stop: false, reach: 0.3 }); else this._run(dt, target.pos, ctx.speed, ctx);
  }

  _chase(target) {
    if (!target) { this._flee(); return; }
    this._letGo();
    this.after = target.id;
    this.entrance = null;
    this.state = 'chase';
    this.chaseTime = 0;
    this.strikeIn = -1;
    this._afresh();
  }

  /** Whoever it was after has got inside, or gone: someone else out here (or up there with it), or in after them by the nearest door that stands open, or else the nearest. */
  _lost(ctx, outside, inside) {
    const p = this.root.position, { aloft } = this, here = outside.filter((h) => ctx.onRoof(h.pos) === aloft), next = nearest(here.length ? here : outside, p);
    if (next) { this.after = next.id; this.chaseTime = 0; return; }
    if (ctx.infested) { this._flee(); return; }
    const open = ctx.doors.filter(standsOpen);
    this.after = undefined;
    this._toDoor(nearestOf(open.length ? open : ctx.doors, nearest(inside, p)?.pos || p));
  }

  /** Skittering: it surges and eases off, surges again (a smooth swell, the same pace on average). True once there. */
  _run(dt, goal, speed, ctx, opts = { stop: false, reach: 0.3 }) {
    this.surge = (this.surge ?? 0) + dt;
    return this._travel(dt, goal, speed * (0.9 + 0.12 * Math.sin(this.surge * 6)), ctx, opts);
  }

  _catches(target, ctx) {
    const face = this.facePos(_v);
    if (Math.abs(target.pos.y - face.y) > REACH || (flat(face, target.pos) > CATCH && flat(this.root.position, target.pos) > UNDER)) return false;
    return !segmentBlocked(ctx.world, target.pos, face, (c) => c.blocksSight);
  }

  /** Got them. It stays with them a moment, before it goes for anybody else. */
  _catch(target, ctx) {
    this._look(AFTER);
    ctx.caught(target);
  }

  // ---------- at a door ----------

  /** Where it stands at a door, its hand on the lock (`back`: metres further off). */
  _spot(e, back = 0, out = new THREE.Vector3()) {
    const n = e.normal, d = AT_LOCK.back + back;
    return out.set(e.door.lock.x + n.x * d - n.z * AT_LOCK.side, 0, e.door.lock.z + n.z * d + n.x * AT_LOCK.side);
  }

  _toDoor(e) {
    this._letGo();
    if (e !== this.entrance) this.shoved = 0;
    this.entrance = e;
    this.state = 'toDoor';
    this.strikeIn = -1;
    this._afresh();
  }

  _goToDoor(dt, ctx) {
    const e = this.entrance, m = e.model;
    if (m.openness > 0.8 && !m.boardCount) { this._goIn(); return; } // it's standing wide open
    if (!this._run(dt, this._spot(e, 0.6, _v), ctx.speed * COMES, ctx, { stop: true, reach: 0.12 })) return;
    this.steer.face(this._spot(e, 0, _v));
    if (standsOpen(e)) { this.state = 'barge'; return; } // or half open
    this.say('crawler_laugh', { volume: 0.9 });
    if (!m.boardCount) { this.state = 'square'; return; }
    this.state = 'claw';
    this.timer = 50;
    this.strikeWait = 0.3;
  }

  /** The door isn't shut: straight in, throwing it wide. */
  _barge(dt, ctx) {
    const e = this.entrance, m = e.model, p = this.root.position;
    if (m.openness < EASED && flat(p, e.center) > 0.6) { this._toDoor(e); return; } // shut in its face
    if (flat(p, e.center) < 1.5) ctx.moveDoor(e, m.openness + dt * 4);
    if (this._step(dt, e.center, ctx.speed * COMES, { stop: false, reach: 0.3 })) this._goIn();
  }

  /** Tearing off what's nailed across it. */
  _claw(dt, ctx) {
    const e = this.entrance;
    this.timer -= dt;
    if (flat(this.root.position, this._spot(e, CLAWS, _v)) > 0.06 && this.strikeIn < 0) { this.steer.toward(dt, _v, 0.8, { reach: 0.05 }); this.play('Walk'); return; }
    this.steer.halt(dt);
    this.steer.face(this._spot(e, -1, _v));
    let clear = false;
    this._claws(dt, ctx.strikeEvery, () => { clear = ctx.clawAt(e); });
    if (clear) this.state = 'square';
    else if (this.timer <= 0) this._flee();
  }

  /** Clawing: a strike every so often, and `land` is what each one does. */
  _claws(dt, every, land) {
    if (this.strikeIn >= 0) {
      this.strikeIn -= dt;
      if (this.strikeIn < 0) land();
      return;
    }
    if (this._since.Strike > 0.9) this.play('Idle');
    this.strikeWait -= dt;
    if (this.strikeWait > 0) return;
    this.play('Strike', true);
    this.strikeIn = LANDS;
    this.strikeWait = every * rand(0.8, 1.2);
  }

  /** The last step up to the door, and square to it: then up it goes. */
  _square(dt) {
    const e = this.entrance, p = this.root.position, to = this._spot(e, 0, _v), far = flat(p, to);
    if (this._since.Strike < 0.8) { this.steer.halt(dt); return; }
    this.play('Walk');
    if (far > 0.05) { this.steer.toward(dt, to, 0.8, { reach: 0.04 }); return; }
    this.steer.reset();
    p.x = to.x; p.z = to.z;
    this.steer.face(_w.copy(to).sub(e.normal), true);
    this._clip('rear', 'RearUp');
    this.say('crawler_rattle', { low: true, volume: 0.9 });
  }

  /** One of its clips, from the start, and this state until it's over. */
  _clip(state, name) {
    this.state = state;
    this.play(name, true);
    this.timer = this._length(name) - this.clipT;
  }

  /** The sounds its hands make at the door, and the door shaking under them. (The other players' games hear of them from the host's.) */
  _cues(dt) {
    const cues = CUES[this._wanted], door = this.entrance?.door;
    if (!cues || !door) return;
    const to = this.clipT, from = to - dt, loop = LOOPS.has(this._wanted) ? this._length(this._wanted) : Infinity;
    const base = loop < Infinity ? Math.floor(Math.max(0, to) / loop) * loop : 0;
    for (const [t, does] of cues) if (t > from - base && t <= to - base) does(this, door);
  }

  /** Up against the door: what now? */
  _atLock(ctx) {
    const e = this.entrance, m = e.model;
    const { next } = this;
    this.next = null;
    if (this.giveUp) { this._flee(); return; }
    if (next) { this._toDoor(next); return; }
    if (m.boardCount) { this._toDoor(e); return; } // somebody has put one up
    const wild = this.shoved > 0;
    if (!m.locked && !wild) { this._startEasing(ctx); return; }
    this.state = wild ? 'frenzy' : 'pick';
    this.clicked = this.enough = false;
    this.raked = 0;
    this.unbolted = !m.locked;
    this.play(wild ? 'Frenzy' : 'PickLock', true);
    if (m.locked) this._begin(ctx);
  }

  /** At the bolt, from the start. */
  _begin(ctx) {
    this.raked = 0;
    this.entrance.door.picked = 0.001;
    ctx.pickingAt(this.entrance);
  }

  /**
   * Working at the lock: the bolt gives a little with every rake. (Throw it home again and it has to start
   * over: shutOut.) Wild, it goes at it whether it's bolted or not, and then tries the door.
   */
  _pick(dt, ctx) {
    const e = this.entrance, { door, model: m } = e, wild = this.state === 'frenzy';
    const round = Math.floor(this.clipT / this._length(this._wanted));
    this.steer.halt(dt);
    if (m.boardCount) { this._letGo(); this._toDoor(e); return; }
    if (this.clicked) { // that was the last one: its hands come back, and then the door
      if (m.locked) this.shutOut(e); else if (wild ? (this.timer -= dt) <= 0 : round >= ctx.picks) this._startEasing(ctx);
      return;
    }
    if (!m.locked) {
      this._letGo();
      this.unbolted = true;
      if (!wild || round >= FRENZY) this._startEasing(ctx);
      return;
    }
    if (this.unbolted) { // it has just been bolted, right under its hands
      this.unbolted = false;
      this._lockedOut();
      this.enough = this.next || this.giveUp ? round + FRENZY : false;
      this._begin(ctx);
    }
    if (this.enough && round >= this.enough) { this._letGo(); this._atLock(ctx); return; }
    const got = this.raked / (ctx.picks * RAKES.length);
    door.picked = Math.max(door.picked, Math.min(this.enough ? 0.8 : 1, got));
    if (got < 1 || this.enough) return;
    this.clicked = true;
    this.timer = 0.6;
    ctx.unlocked(e);
  }

  _startEasing(ctx) {
    this.state = 'ease';
    this.wait = 0.7;                 // seconds: a moment, after the click
    this.stood = this.kept = 0;      // ...it has looked in at you, and been kept out with the door shut
    this.strain = TOUGHER.shoved * this.shoved;
    this.heave = -rand(...HEAVE.every);
    this.reached = this.entrance.model.openness;
    this.play('EaseDoor', true);
    ctx.easing(this.entrance);
  }

  /** Easing it open, slowly, a little way, against whoever is pushing at it from in there. Then in it comes. */
  _ease(dt, ctx) {
    const e = this.entrance, m = e.model;
    this.steer.halt(dt);
    if (m.boardCount) { this._toDoor(e); return; }
    if (m.locked) { this.shutOut(e); return; }
    if (m.openness > EASED + 0.05) { this._burst(); return; } // somebody has opened it the rest of the way for it
    this.reached = Math.max(this.reached, m.openness);
    if ((this.reached > 0.03 && m.openness < 0.012) || this.kept > KEPT) { // shoved shut in its face, or held shut
      this.shoved++;
      this._clip('shut', 'Shut');
      return;
    }
    if (this.wait > 0) {
      if ((this.wait -= dt) <= 0) this.sfx.play('door_creak', e.center, { volume: 1.1, rate: 0.8 });
      return;
    }
    const shove = ctx.shoveOn(e), net = this._push(dt, shove, e) - shove;
    this.kept = shove && m.openness < 0.012 ? this.kept + dt : 0;
    if (net < 0) {
      this.stood = 0;
      if (m.openness > 0) ctx.moveDoor(e, m.openness + net * GIVES * dt);
    } else if (this._further(dt * GENTLY * Math.min(1, net), ctx)) this.stood = 0;
    else if ((this.stood += dt) >= LOOKS_IN) this._burst();
  }

  /** How hard it's pushing at the door: steadily, but it throws itself at it every so often if somebody won't let it in. */
  _push(dt, shove, e) {
    const held = shove > 0.05;
    if (held) this.strain += TOUGHER.second * dt;
    if ((this.heave += dt) > HEAVE.lasts) this.heave = -rand(...HEAVE.every);
    const now = this.heave > 0;
    if (now && held && this.heave <= dt) {
      slap(this, e.door);
      e.door.rattle = 0.9;
      if (Math.random() < 0.5) hiss(this);
    }
    return 1 + this.strain + (now ? HEAVE.by : 0);
  }

  /** The door a little further open. False once it's as far as it eases it. */
  _further(dt, ctx) {
    const e = this.entrance, { openness } = e.model, t = easedFor(openness) + dt;
    if (t >= EASES) return false;
    ctx.moveDoor(e, Math.max(easedOpen(t), openness + 1e-4));
    return true;
  }

  /** Is it throwing this door open, whoever has hold of it? */
  breaksIn(e) { return this.state === 'burst' && this._doorHere() === e; }

  _burst() {
    const e = this.entrance;
    this.state = 'burst';
    this.steer.reset();
    this.play('BurstIn', true);
    this.say('crawler_laugh', { volume: 1.2 });
  }

  /** Through: it stands where BurstIn put it down. */
  _land(heads) {
    const e = this.entrance, p = this.root.position, n = e.normal;
    this._spot(e, 0, p);
    p.x += -n.x * THROUGH.on + n.z * THROUGH.side;
    p.z += -n.z * THROUGH.on - n.x * THROUGH.side;
    p.y = this.level.groundAt(p.x, p.z);
    this.entrance = null;
    this.steer.reset();
    this._carryOn('Idle', heads); // cuts (the travel is baked in)
  }

  /** The current let go of it, and the clip has it up and running already: off into the dark. */
  _bolt(heads) {
    const e = this.entrance, p = this.root.position, n = e.normal;
    this._spot(e, 0, p).addScaledVector(n, THROWN);
    p.y = this.level.groundAt(p.x, p.z);
    this.root.rotation.y = Math.atan2(-n.x, -n.z);
    this.steer.reset();
    this._flee();
    this.scared = e;
    this.wail = rand(1.6, 2.4);
    this.play('Walk'); // cuts too
    this.steer.speed = TEARS;
    this.animate(0, heads);
  }

  // ---------- once it's in ----------

  /** It stays low a moment and looks about before it does anything. */
  _look(seconds) {
    this.state = 'landed';
    this.timer = seconds;
    this.looksFrom = seconds - 0.3;
    this.entrance = null;
  }

  _goIn() {
    this._letGo();
    this.state = 'hunt';
    this.entrance = this.exit = null;
    this._afresh();
  }

  /** After whoever is nearest: in here with it first, else out after them. */
  _hunting(dt, ctx, outside, inside) {
    const p = this.root.position, within = ctx.isInside(p);
    if (within && !this.gotIn) { this.gotIn = true; this.say('crawler_laugh', { volume: 1.2 }); return; }
    if (!within && outside.length) { this._chase(nearest(outside, p)); return; } // it's out after someone
    if (!within && this.noWay) { this._lost(ctx, outside, inside); return; }
    const target = nearest(inside.length ? inside : outside, p);
    if (!target) { if (ctx.infested) this._flee(); else this._waits(dt, ctx, within); return; }
    if (within && !inside.length) { // (if they're up on the roof: to where it can get up there)
      this._getOut(dt, ctx, (ctx.onRoof(target.pos) && this._below(ctx)) || target.pos, ctx.speed * INSIDE * 1.2);
      return;
    }
    this.after = target.id;
    this._run(dt, target.pos, ctx.speed * INSIDE, ctx);
    if (this._catches(target, ctx)) this._catch(target, ctx);
  }

  /** Nobody it may go for: in with it, away from the doors, and there it stays and stares at whoever is nearest. */
  _waits(dt, ctx, within) {
    this.exit = null;
    this.after = undefined;
    if (!within) { this._run(dt, ctx.den, ctx.speed * COMES, ctx); return; }
    if (!this._keepTo(dt, ctx.den, ctx.speed * INSIDE, ctx)) return;
    this.steer.halt(dt);
    this.steer.face(nearest(ctx.heads, this.root.position).pos);
    this.play('Stare');
  }

  /** From inside, on its way somewhere out there: by a door that will open, else it tears the boards off one. */
  _getOut(dt, ctx, goal, speed) {
    if (!this.exit) {
      this._run(dt, goal, speed, ctx);
      if (!this.noWay) return;
      this.exit = nearestOf(ctx.doors, this.root.position);
      this.strikeWait = 0.3;
      this._afresh();
    }
    const e = this.exit;
    if (!this._keepTo(dt, e.inside, speed, ctx)) return;
    this.steer.halt(dt);
    this.steer.face(e.center);
    if (e.model.boardCount) { this._claws(dt, ctx.strikeEvery, () => ctx.clawAt(e)); return; }
    this.exit = null;
    this._afresh();
  }

  // ---------- going ----------

  _flee() {
    this._letGo();
    this.state = 'retreat';
    this.strikeIn = -1;
    this.gotIn = false;
    this.entrance = this.awayTo = this.exit = null;
    this._afresh();
  }

  _flinch(dt, ctx) {
    const p = this.root.position, yaw = this.root.rotation.y, bx = Math.sin(yaw), bz = Math.cos(yaw);
    this.timer -= dt;
    // Knocked back a step (never through a wall, or off the roof).
    if (this.timer > 0.4 && this._roomAt(_v.set(p.x + bx * 0.35, p.y, p.z + bz * 0.35), ctx)) {
      p.x += bx * dt * 1.6; p.z += bz * dt * 1.6;
    }
    if (this.timer <= 0) this._flee();
  }
}
