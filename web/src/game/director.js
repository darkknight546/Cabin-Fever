// Runs the nights: the clock, the sky, the power, and what the monsters do when. A run is seven days
// and nights in the same cabin (five in the short game): what you nail up stays up, the woods put new
// boards out each morning, and each night is harder. From night 3 the crawler comes too.
//
// The rules that matter:
//  - A monster getting into the cabin isn't the end. But once one is in, it's after you until it gets
//    light, whether the lights are on or not.
//  - Whoever it gets hold of is out until morning: they can go about and look on, but not touch
//    anything. When everyone is dead the night is lost, and there's the defeat screen (defeat.js). So
//    playing alone, being caught is the end of it.
//  - Now and then the generator out in the woods breaks down. Then there are no lamps and no big
//    flashlight, and the Hollows go for anyone they meet outside, until somebody follows the wire out
//    there and starts it again. The breaker box in the cabin never breaks.
//  - On that walk, and at no other time, the Stilt goes by ear. Whoever runs out there while the
//    generator is down has it after them, furious, until they're out of the woods.
//  - In the long game something in the attic wants feeding from day 3 on (spiders.js). On a night that
//    it hasn't been, the cabin is no place to be from midnight on, for anyone. Then everybody is
//    outside, and so the others leave the cabin alone and go for them out there, but not all at once.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { RoundClock, Outages, PHASES, tuning, crawlerActive, isNight, reached } from './round.js';
import { CreatureBrain } from './brain.js';
import { segmentBlocked } from '../collision.js';
import { flat, rand, pick } from './creature.js';
import { Hollow } from './hollow.js';
import { Stilt } from './stilt.js';
import { Crawler } from './crawler.js';
import { noteNightStarted, noteRunWon } from './progress.js';
import { PlayerAvatar } from '../avatar.js';
import { LAKE_SOUNDS } from '../sfx.js';

// Sky and light at the START of each phase. The look blends toward the next phase's values
// as the phase runs out. sun: the moon, at night. That only gets down to the ground round the cabin: `woods`
// is how much of all that light there is in among the trees, `indoors` how much in the cabin.
const LOOKS = {
  day: { sky: 0x98a4a3, hemi: 0xc6cfce, ground: 0x5a5546, hemiI: 1.45, sun: 0xe6e0cc, sunI: 0.95, near: 14, far: 74, woods: 1, indoors: 1 },
  dusk: { sky: 0xc77a4a, hemi: 0xffb27a, ground: 0x3a2618, hemiI: 1.0, sun: 0xffa060, sunI: 1.1, near: 14, far: 68, woods: 1, indoors: 1 },
  nightfall: { sky: 0x2b2140, hemi: 0x5a4a80, ground: 0x120c10, hemiI: 0.85, sun: 0x7a78b0, sunI: 1.0, near: 8, far: 45, woods: 0.012, indoors: 0.5 },
  midnight: { sky: 0x05070a, hemi: 0x2a3c54, ground: 0x07080a, hemiI: 0.95, sun: 0x8298d0, sunI: 1.5, near: 4, far: 28, woods: 0.012, indoors: 0.22 },
  deepnight: { sky: 0x020304, hemi: 0x202c3e, ground: 0x040506, hemiI: 0.85, sun: 0x7688bc, sunI: 1.2, near: 3, far: 22, woods: 0.01, indoors: 0.22 },
  sunrise: { sky: 0xe3a27e, hemi: 0xffd6aa, ground: 0x40301e, hemiI: 1.15, sun: 0xffc896, sunI: 1.3, near: 22, far: 90, woods: 1, indoors: 1 },
};
const BLACK = 0.015;        // how much of the sky's own colour is left when you look up from in among the trees at night
const WIRE = 2.6;           // how much brighter the cable out to the generator and the tape on its stakes glow then
const AMBIENCE = {
  day: { wind: 0.3 },
  dusk: { wind: 0.25, crickets: 0.5 },
  nightfall: { wind: 0.35, crickets: 0.3, drone: 0.08 },
  midnight: { wind: 0.4, drone: 0.18 },
  deepnight: { wind: 0.5, drone: 0.3 },
  sunrise: { wind: 0.25, crickets: 0.4 },
};
const idOf = (head) => head.id ?? 'me';
const ca = new THREE.Color(), cb = new THREE.Color(), cw = new THREE.Color(0xe8f0ff);
const _v = new THREE.Vector3(), _w = new THREE.Vector3();
const mixHex = (a, b, t, out) => out.copy(ca.setHex(a)).lerp(cb.setHex(b), t);
const RED = '#ff5040', WARM = '#ffd9a0';

const STRAYED = 9.2, HOME = 6.2; // metres from the walls of the cabin: out here the Stilt follows you, back here it lets you go
const RUNS = 3.3;             // metres a second across the ground for a second or two: that's faster than anyone jogs
const PUT = 1.5;              // metres in a single frame: nobody runs that, they've been put somewhere else
const VISIT_ENDS = 120;       // seconds one visit may take before the monster gives up and goes
const BEAM = 12;              // metres off that the big flashlight is still too much for a Hollow
const GOING = new Set(['leave', 'dazzled', 'flee']); // a Hollow on its way home
const EMPTY = 10;             // seconds with nobody left alive in the room before the night is lost

// The false teammate's pose, in its own space (it faces +Z, toward the cabin): head tilted a
// little too far, one hand hanging, the other raised, palm out, waving you outside.
const TM = {
  head: { pos: new THREE.Vector3(0, 1.6, 0), quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.06, Math.PI, 0.24, 'YXZ')) },
  wave: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -1, 0), new THREE.Vector3(-1, 0, 0))), // fingers up, palm out
  hang: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1))), // fingers down, palm in
};
const FWD = new THREE.Vector3(0, 0, 1);

export class Director {
  constructor(level, ctx, lengthScale, night = 1) {
    this.level = level;
    this.ctx = ctx;
    this.clock = new RoundClock(lengthScale, night);
    this.brain = new CreatureBrain();
    this.time = 0;
    this.powerOn = true;
    this.flicker = 0;
    this.endTimer = -1;
    this.dayTimer = -1;  // sunrise between two nights: counts down to the next day
    this.sunriseT = 0;
    this.out = new Set(); // the players who are dead until morning (their ids)
    this._newNight();

    // Lights for the outdoors.
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.position.set(-20, 12, -8);
    level.group.add(this.hemi, this.sun);

    // The Hollows come for the windows; the Stilt only follows people who stray into the woods; the
    // crawler (from night 3) runs you down outdoors and picks the locks on the doors.
    this.attackers = [new Hollow(level, ctx.sfx), new Hollow(level, ctx.sfx)];
    this.stilt = new Stilt(level, ctx.sfx);
    this.crawler = new Crawler(level, ctx.sfx);
    this.knowledge = this._makeKnowledge();

    this._makeTeammate();
    this._applyLook();
    this._ambience();
    noteNightStarted(this.clock.night, lengthScale);
    this._dayBanner();
  }

  /** What starts afresh with every new day. */
  _newNight() {
    this.outages = new Outages(this.clock.night, this.clock.lengthScale);
    this.nextVisit = 4;
    this.nextTeammate = rand(25, 40);
    this.nextFalseAlarm = rand(15, 25);
    this.crawlerTimer = rand(8, 16);
    this.strayed = null;            // which player the Stilt is following
    this.raging = false;            // ...and has it heard them run?
    this.paces = new Map();         // how fast everyone has been getting about lately, by id
    this.warned = new Set();        // players already told something is following them tonight
    this.alarmed = -Infinity;       // when everyone was last told that one got in
    this.empty = 0;                 // seconds there has been nobody left alive
  }

  /** This game has just taken over the night from the one that ran it: from how things stand, with plans of its own. */
  resume() {
    const c = this.clock;
    this.outages = new Outages(c.night, c.lengthScale);
    this.nextVisit = Math.max(this.nextVisit, 6);
    this.empty = 0;
    this.raging = false;
    if (c.state === 'won' && this.endTimer < 0) { if (c.lastNight) this.endTimer = 10; else this.dayTimer = 8; }
    for (const cr of this.creatures) cr.resume();
    this.level.spiders.resume();
    this.teammate.group.visible = false;
  }

  get night() { return this.clock.night; }
  get creatures() { return [...this.attackers, this.stilt, this.crawler]; }

  _dayBanner() {
    const { night: n, lastNight } = this.clock;
    const sub = n === 3 ? 'Something new comes tonight, for the doors. Learn where the bolts and switches are.'
      : lastNight ? 'The last day. Make every board count.'
      : n === 6 ? 'From tonight on they come two at a time as soon as it is midnight.'
      : this.clock.phase.hint;
    this.ctx.player.banner(`DAY ${n}`, sub);
  }

  // ---------- the false teammate ----------

  _makeTeammate() {
    // Looks just like another player, the same hooded figure with eyes in the dark of the hood,
    // out by the trees and waving you outside. It isn't one: its eyes never blink or stir, its head
    // hangs a little to one side, and it's a little too tall.
    const g = new THREE.Group();
    g.visible = false;
    this.level.group.add(g);
    const figure = new PlayerAvatar(g);
    figure.root.scale.setScalar(1.07);
    figure.steady = true;
    figure.setVoice({ level: 0.15 });
    const hand = new THREE.Object3D(); // its y runs the wave (the network mirrors just this)
    hand.position.y = 0.55;
    g.add(hand);
    this.teammate = {
      group: g, hand, figure, timer: 0, watched: 0,
      get there() { return g.visible; }, soundFrom: (out) => Object.assign(out, { x: g.position.x, y: 1.5, z: g.position.z }), // (as the monsters': creature.js)
    };
    this._tmPose = {
      head: TM.head,
      left: { pos: new THREE.Vector3(0.3, 0.86, 0.04), quat: TM.hang, grip: 0.3, trigger: 0.2 },
      right: { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), grip: 0, trigger: 0 },
    };
  }

  /** Pose the false teammate. Runs on everyone's game; the host only says where it stands. */
  animateTeammate(dt) {
    const t = this.teammate;
    if (!t?.group.visible) return;
    const s = THREE.MathUtils.clamp((t.hand.position.y - 0.55) / 0.12, -1, 1); // through the wave
    const r = this._tmPose.right;
    r.pos.set(-0.4 + s * 0.06, 1.5 - Math.abs(s) * 0.02, 0.16);
    r.quat.setFromAxisAngle(FWD, -s * 0.35).multiply(TM.wave);
    t.figure.setPose(this._tmPose);
    t.figure.update(dt);
  }

  _showTeammate() {
    const e = pick(this.level.entrances.filter((w) => w.kind === 'window'));
    const t = this.teammate;
    t.group.position.copy(e.center).addScaledVector(e.normal, rand(4.5, 6.5)).setY(0);
    t.group.lookAt(e.center.x, 0, e.center.z);
    t.group.visible = true;
    t.timer = rand(7, 10);
    t.watched = 0;
    this.ctx.sfx.play('teammate', t.soundFrom({}), { volume: 0.7, of: t });
  }

  _updateTeammate(dt) {
    const t = this.teammate;
    if (t.group.visible) {
      t.timer -= dt;
      t.hand.position.y = 0.55 + Math.sin(this.time * 6) * 0.12; // waving you out
      // It goes once anyone has looked straight at it for a while, or comes close.
      const heads = this.living();
      const to = new THREE.Vector3();
      if (heads.some(h => to.copy(t.group.position).setY(0.9).sub(h.pos).length() < 22 && to.normalize().dot(h.dir) > 0.9)) t.watched += dt;
      const near = heads.some(h => h.pos.distanceTo(t.group.position) < 3.5);
      if (t.timer <= 0 || t.watched > 2.5 || near) t.group.visible = false;
      this.animateTeammate(dt);
    } else if ((this.clock.is('midnight') || this.clock.is('deepnight')) && !this.level.spiders.holds) {
      this.nextTeammate -= dt;
      if (this.nextTeammate <= 0) { this._showTeammate(); this.nextTeammate = rand(30, 50); }
    }
  }

  // ---------- players ----------

  /** Every player's head in this match, yours first (just yours when playing alone). */
  _heads() {
    const heads = this.ctx.net?.allHeads();
    return heads?.length ? heads : [{ id: null, pos: this.ctx.player.headPos, dir: this.ctx.player.headDir, me: true }];
  }

  /** The ones who are still alive tonight. */
  living() { return this._heads().filter((h) => !this.out.has(idOf(h))); }

  /** A message for one player (in multiplayer the others don't see it). */
  _bannerFor(id, title, sub, color) {
    if (this.ctx.net && id) this.ctx.net.bannerFor(id, title, sub, color);
    else this.ctx.player.banner(title, sub, color);
  }

  statusLines() {
    const c = this.clock;
    if (c.state === 'won') return [`Night ${c.night}`, c.lastNight ? `You survived all ${c.nights}` : 'Sunrise', c.lastNight ? '' : `Day ${c.night + 1} is coming`];
    if (c.state === 'lost') return [`Night ${c.night}`, c.lostReason, ''];
    const s = Math.ceil(c.timeLeft), mm = Math.floor(s / 60), ss = String(s % 60).padStart(2, '0');
    const hint = this.out.has(this.ctx.player.id) ? 'You are dead until sunrise. Watch over the others.'
      : this.level.spiders.hint
      ?? (this.powerOn ? c.phase.hint : 'The generator is down. Shake your flashlight, follow the wire, and walk: the Stilt hears running.');
    return [c.is('day') ? `Day ${c.night}` : `Night ${c.night} · ${c.phase.name}`, `${mm}:${ss}`, hint];
  }

  // ---------- the power ----------

  /** Someone has pulled down the lever on the generator. */
  restorePower() {
    if (this.powerOn || this.clock.state === 'lost') return;
    this.powerOn = true;
    this.outages.restored();
    this.ctx.sfx.play('power_on', this.level.breakers.pos);
    this.ctx.player.banner('', 'The power is back on.', '#b8e0a8');
    // The din of it starting up drives off whatever followed you out there. Not for long, if you ran.
    const at = this.level.generator.pos;
    if (flat(this.stilt.position, at) < 24) this.stilt.driveOff(at, this.raging ? 3 : 12);
  }

  /** The generator has broken down. */
  _breakDown() {
    if (!this.powerOn) return;
    this.powerOn = false;
    this.flicker = 0;
    this.ctx.sfx.play('power_off', this.level.breakers.pos);
    this.ctx.player.banner('THE GENERATOR BROKE DOWN', 'No lamps, no shock switches. Take your own flashlight and follow the wire out back. Do not run out there: the Stilt will hear you.', RED);
  }

  _power(dt) {
    const phase = this.clock.phase.id, theirs = this.level.spiders.holds; // (with nobody in the cabin the generator is no use to anyone)
    if (this.powerOn) {
      if (!theirs && this.outages.update(dt, phase)) this._breakDown();
      this.flicker = this.powerOn && !theirs && this.outages.stuttering ? 1 : 0;
    }
    if (phase === 'deepnight' && !theirs) {
      // False alarms: something rattles a door or knocks, but nothing's there.
      this.nextFalseAlarm -= dt;
      if (this.nextFalseAlarm <= 0) {
        this.nextFalseAlarm = rand(16, 28);
        const doors = crawlerActive(this.clock.night, phase); // (before that nothing out there goes near those)
        const e = pick(this.level.entrances.filter((x) => (x.kind === 'window' || doors) && !this._taken(x)));
        if (e.door) { e.door.rattle = 1.2; this.ctx.sfx.play('door_rattle', e.center); }
        else { this.ctx.sfx.play('knock', e.center); for (const b of e.boards) if (b) b.shake = 0.3; }
      }
    }
    this.level.setLamps(this.powerOn, this.flicker);
  }

  // ---------- what the monsters are told ----------

  /** What a monster can always ask (see hollow.js, stilt.js and crawler.js); _knows() fills in the rest. */
  _makeKnowledge() {
    const level = this.level, windows = level.entrances.filter((e) => e.kind === 'window');
    const cost = (e, p) => e.model.boardCount * 5 + flat(e.inside, p);
    return {
      world: this.ctx.world,
      ears: this.ctx.player.headPos,       // steps and murmurs are for your own ears
      doors: level.entrances.filter((e) => e.kind === 'door'),
      isInside: (p) => level.isInside(p),
      // A Hollow at a window.
      strike: (e, by) => level.strike(e, by),
      wayOut: (p) => [...windows].sort((a, b) => cost(a, p) - cost(b, p))[0],
      windowNear: (p) => windows.filter((e) => !this._taken(e)).sort((a, b) => flat(a.center, p) - flat(b.center, p))[0],
      clawAt: (e) => level.claw(e),
      overSill: (e) => { if (level.flashlight.slot?.entrance === e) level.flashlight.knockOff(); },
      // The crawler at a lock.
      pickingAt: (e) => this._warn(`Something is picking the lock on the ${e.name}!${this.powerOn && e.shock.ready ? ' Flick the switch beside it.' : ''}`),
      unlocked: (e) => { if (e.model.locked) level.toggleLock(e, false); this._warn(`The ${e.name} is unlocked. Shove it shut and lock it!`); },
      moveDoor: (e, open) => level._setDoorOpen(e, open),
      shoveOn: (e) => level.shoveOn(e),
      shoved: (e) => this._warn(`You shut the ${e.name} on it! Bolt it, or shock it while it is at the lock.`),
      // From inside they work the bolt and pull the door open: true while it's coming open.
      openDoor: (e, dt) => {
        if (e.model.boardCount) return false;
        if (e.model.locked) level.toggleLock(e, false);
        level._setDoorOpen(e, e.model.openness + dt * 1.1);
        return true;
      },
      noteVisit: (e) => this.brain.noteVisit(e.id, this.time - e.lastWatched < 4),
      comingIn: (e) => { this.ctx.sfx.play('board_break', e.center); this._warn(`It's coming in through the ${e.name}!`); },
      gotIn: (e) => this._gotIn(e),
      near: (head) => this._followed(head),
    };
  }

  /** What this one knows this frame. Only the crawler knows its way through a door. */
  _knows(cr) {
    const k = this.knowledge, { night } = this.clock, t = tuning(night);
    k.ways = cr === this.crawler ? this.level.ways : this.level.shutWays;
    k.caught = (head) => this._caught(head, cr);
    k.heads = this.living();
    k.sight = Math.min(36, this.ctx.scene.fog.far * 0.92); // how far off anyone could make something out
    k.powerOn = this.powerOn && !this.level.spiders.holds; // (with everybody out there, the lamps are no help)
    k.pace = 1.5 + 0.1 * night;                           // how fast a Hollow comes for you indoors
    k.speed = t.speed;                                    // ...and the crawler, out of doors
    k.run = 3.4 + 0.2 * night;                            // ...and the Stilt, once it stops hiding
    k.rage = this.raging ? 4.4 + 0.15 * night : 0;        // ...or after somebody who ran
    k.strikeEvery = 2.0 * t.strike;                       // its claws: a little slower than the Hollows, time to answer with the hammer
    k.picks = t.picks;                                    // ...and how often it goes at a lock
    k.prey = this.strayed === null ? null : k.heads.find((h) => idOf(h) === this.strayed) || null;
    return k;
  }

  _taken(e) { return this.attackers.some((a) => a.entrance === e) || this.crawler.isAt(e); }

  _warn(text) { this.ctx.player.banner('', text, '#ff8a70'); }

  /** One of them is inside. That isn't the end of it. */
  _gotIn(e) {
    if (this.time - this.alarmed < 8) return;
    this.alarmed = this.time;
    this.ctx.player.banner('IT GOT IN', `Through the ${e.name}. It will hunt you until sunrise.`, RED);
  }

  /**
   * The big flashlight has gone off at this window. A Hollow that gets it in the eyes, there or a little
   * way out, reels and runs for its life. The crawler only laughs.
   */
  flashed(e) {
    const from = _v.copy(e.center).addScaledVector(e.normal, 0.3).setY(e.bottom + 0.3);
    const lit = (cr) => {
      if (!cr.root.visible) return false;
      const to = cr.facePos(_w).sub(from), d = to.length();
      return d < BEAM && to.dot(e.normal) > 0.75 * d
        && !segmentBlocked(this.ctx.world, from, to.add(from), (c) => c.blocksSight && c.owner?.kind !== 'board'); // it shines between those
    };
    for (const a of this.attackers) {
      if (!(a.entrance === e && ['peek', 'attack', 'climb'].includes(a.state)) && (a.state === 'flinch' || GOING.has(a.state) || !lit(a))) continue;
      if (a.dazzle(from)) this.nextVisit = Math.max(this.nextVisit, rand(8, 14));
    }
    if (lit(this.crawler)) this.crawler.say('crawler_laugh', { volume: 1.1 });
  }

  /** The first time each night the Stilt gets close behind someone, they feel it. */
  _followed(head) {
    if (this.warned.has(idOf(head))) return;
    this.warned.add(idOf(head));
    this.stilt.say('stilt_spotted', { volume: 0.8 });
    this._bannerFor(head.id, '', 'Something is following you.');
  }

  /**
   * It has got hold of somebody. While anyone else is alive they're only out until morning (each headset
   * sees to its own player: CabinLevel). When it was the last one, the night is lost. No scare, just the
   * dark and the defeat screen (defeat.js).
   */
  _caught(who, by) {
    const id = idOf(who), others = this._heads().filter((h) => idOf(h) !== id);
    if (this.clock.state !== 'running' || this.out.has(id)) return;
    const name = others.length ? this.ctx.net?.nameOf(id) ?? 'someone' : 'you';
    const { spiders } = this.level;
    const what = !by ? 'The lake' : by === this.crawler ? 'The crawler' : by === this.stilt ? 'The Stilt' : by === spiders ? 'The spiders' : 'A Hollow';
    this.out.add(id);
    const left = this.living().length;
    if (left) {
      for (const h of others) this._bannerFor(h.id, '', `${what} got ${name}. ${left > 1 ? `${left} of you are still alive.` : this.out.has(idOf(h)) ? 'One of you is still alive.' : 'You are the last one alive.'}`, RED);
      return;
    }
    const where = !by ? 'and it keeps what it gets' : by === this.stilt ? 'in the woods' : by === spiders && !spiders.out ? 'in the attic' : !this.level.isInside(who.pos) ? 'outside the cabin' : this.powerOn ? 'in the cabin' : 'in the dark';
    this._lose(others.length ? `Everyone is dead. ${what} got ${name} last.` : `${what} got you ${where}.`);
  }

  /** Somebody has drowned in the lake, by night. */
  drowned(id) {
    const who = this._heads().find((h) => idOf(h) === id || (h.me && id === this.ctx.player.id));
    if (who && isNight(this.clock.phase.id)) this._caught(who, null);
  }

  _lose(reason) {
    this.clock.lose(reason);
    this.teammate.group.visible = false;
    this._ambience();
  }

  /** Background loops for the current phase. (The generator hums on its own: see CabinLevel.) */
  _ambience() {
    const sfx = this.ctx.sfx;
    const mix = this.clock.state === 'lost' ? { drone: 0.3 } : AMBIENCE[this.clock.phase.id];
    for (const [name, v] of Object.entries(mix)) sfx.loop(name, v, 4);
    sfx.only([...Object.keys(mix), ...(this.clock.state === 'lost' ? [] : ['stove', 'freezer', 'flies', 'spider_swarm', 'spider_shrill', ...LAKE_SOUNDS, ...(this.powerOn ? ['generator'] : [])])], this.clock.state === 'lost' ? 1 : 4);
  }

  // ---------- sunrise, and the next day ----------

  _win() {
    this._ambience();
    this.out.clear(); // everyone is back
    this.raging = false;
    this.flicker = 0;
    for (const c of this.creatures) c.leave(); // back to wherever they came from, on foot
    this.level.spiders.leave();
    this.teammate.group.visible = false;
    const c = this.clock;
    if (c.lastNight) {
      noteRunWon();
      this.ctx.player.banner('SUNRISE', `You made it through all ${c.nights} nights.`);
      this.endTimer = 16;
    } else {
      this.ctx.player.banner('SUNRISE', `Night ${c.night} survived.`);
      this.dayTimer = 14;
    }
  }

  /** The next day, in the same cabin. (The view is faded out just now.) */
  _startNight() {
    const c = this.clock;
    if (!c.nextNight()) return;
    this.dayTimer = -1;
    this.sunriseT = 0;
    this.powerOn = true;
    this.flicker = 0;
    this.out.clear();
    this._newNight();
    for (const cr of this.creatures) cr.hide();
    this.level.restock?.();
    noteNightStarted(c.night, c.lengthScale);
    this._ambience();
    this._applyLook();
    this.ctx.player.fadeTo(0, 2);
    this.ctx.sfx.play('phase_change');
    this._dayBanner();
  }

  // ---------- every frame ----------

  update(dt) {
    this.time += dt;
    const ctx = this.ctx;
    const c = this.clock;
    if (c.state === 'lost') return; // the defeat screen is up

    if (this.endTimer >= 0 || this.dayTimer >= 0) {
      // Sunrise: the light comes up while they go. Then on to the next day, or back to camp.
      this.sunriseT = Math.min(1, this.sunriseT + dt / 6);
      this._applyLook();
      this.level.setLamps(this.powerOn); // (they're on by day as well: going out now, they'd leave the room darker than it was)
      this._monsters(dt);
      if (this.endTimer >= 0) {
        this.endTimer -= dt;
        if (this.endTimer < 0) ctx.goLobby();
        return;
      }
      const was = this.dayTimer;
      this.dayTimer -= dt;
      if (was > 1.6 && this.dayTimer <= 1.6) ctx.player.fadeTo(1, 1.4);
      if (this.dayTimer < 0) this._startNight();
      return;
    }

    const changed = c.update(dt);
    if (changed) {
      if (c.state === 'won') { ctx.sfx.play('phase_change'); this._win(); return; }
      this.phaseBegan();
    }
    if (this.living().length) {
      this.empty = 0;
      this._schedule(dt);
      this._stiltTurn(dt);
      this._crawlerTurn(dt);
    } else if ((this.empty += dt) > EMPTY) { this._lose('Everyone is dead.'); return; } // whoever was left has gone
    this._power(dt);
    this._updateTeammate(dt);
    this._monsters(dt);
    this._applyLook();
  }

  phaseBegan() {
    this.ctx.sfx.play('phase_change');
    const { id, name, hint } = this.clock.phase;
    this.ctx.player.banner(...(this.level.spiders.phaseBegan(id) ?? [name, hint]));
    this._ambience();
  }

  /** Those out of the attic have taken the cabin: everybody has to get out first, and find their feet out there. */
  driven() {
    this.nextVisit = Math.max(this.nextVisit, rand(18, 28));
    this.crawlerTimer = Math.max(this.crawlerTimer, rand(35, 50));
  }

  _monsters(dt) {
    for (const cr of this.creatures) {
      const knows = this._knows(cr); // (somebody may just have been caught)
      if (knows.heads.length) cr.update(dt, knows); else cr.animate(dt);
    }
  }

  // ---------- who comes when ----------

  _schedule(dt) {
    const c = this.clock, phase = c.phase.id, t = tuning(c.night), { holds } = this.level.spiders;
    if (!isNight(phase)) return;
    for (const a of this.attackers) {
      // No visit drags on for ever (staring one down, say): it goes home.
      a.busyFor = a.busy && !a.gotIn ? (a.busyFor || 0) + dt : 0;
      if (a.busyFor > VISIT_ENDS && ['sneak', 'approach', 'sighting'].includes(a.state)) a.leave();
    }
    // One at a time, until late in the night, when two can come at once. (One on its way home doesn't count.)
    const at = this.attackers.filter((a) => a.busy && !GOING.has(a.state));
    const cr = this.attackers.find((a) => !a.busy);
    if (!cr || at.length >= (reached(phase, t.pairs) && !holds ? 2 : 1)) return;
    this.nextVisit -= dt;
    if (this.nextVisit > 0) return;

    const scale = Math.sqrt(c.lengthScale); // a short night is a busier one
    if (holds) { // it's them it comes for, wherever they are, and it takes its time
      const who = pick(this.living()).pos, near = this.level.entrances.filter((e) => e.kind === 'window' && !this._taken(e)).sort((a, b) => flat(a.outside, who) - flat(b.outside, who))[0];
      if (Math.random() < 0.4) cr.sighting(who, rand(4, 8)); else cr.visit(near, 'fakeout', { speed: 1.6 });
      this.nextVisit = rand(9, 18) * t.visit * scale;
      return;
    }
    const open = this.level.entrances.filter((e) => e.kind === 'window' && !this._taken(e)); // (doors are the crawler's)
    const look = (chance, seconds) => {
      if (Math.random() >= chance) return false;
      cr.sighting(pick(this.living()).pos, seconds);
      return true;
    };
    const visit = (kind, opts) => cr.visit(this._choose(open), kind, opts);
    if (phase === 'nightfall') {
      if (!look(0.55, rand(5, 9))) visit('fakeout', { speed: 1.5 });
      this.nextVisit = rand(6, 14) * t.visit * scale;
    } else if (phase === 'midnight') {
      if (!look(0.18, rand(4, 7))) visit(this.brain.visitKind(phase, t.attack), { attackSeconds: rand(11, 15), strikeEvery: 2.6 * t.strike, speed: 1.75 });
      this.nextVisit = rand(2, 7) * t.visit * scale;
    } else {
      visit(this.brain.visitKind(phase, t.attack), { attackSeconds: rand(14, 18), strikeEvery: 1.8 * t.strike, speed: 2.1 });
      this.nextVisit = rand(2, 6) * t.visit * scale;
    }
  }

  /**
   * Once it's dark the Stilt is somewhere out in the woods. Anyone who goes out past the clearing it
   * follows, whoever has gone furthest, until they're back near the cabin. Anyone who runs out there
   * while the generator is down it goes for at once, and nothing but getting out of the woods stops it
   * (not even the power coming back).
   */
  _stiltTurn(dt) {
    if (!isNight(this.clock.phase.id)) return;
    this.stilt.arrive();
    const heads = this.living(), out = (h) => this.level.outside(h.pos);
    const runners = heads.filter((h) => this._pace(h, dt) > RUNS && out(h) > STRAYED);
    const followed = this.strayed !== null && heads.find((h) => idOf(h) === this.strayed);
    const stillOut = !!followed && out(followed) > HOME;
    if (!stillOut) this.raging = false;
    if (runners.length && !this.powerOn && !this.raging) { this._heard(runners.includes(followed) ? followed : runners[0]); return; }
    if (stillOut) return;
    this.strayed = null;
    const far = heads.reduce((a, b) => (out(b) > out(a) ? b : a));
    if (out(far) > STRAYED) this.strayed = idOf(far);
  }

  /**
   * How fast somebody has been getting about, metres a second across the ground, over the last second
   * or so. Shaking a flashlight or looking about on the spot comes to nothing, and nor is one leap a run.
   */
  _pace(head, dt) {
    const id = idOf(head), { x, z } = head.pos, p = this.paces.get(id);
    if (!p || Math.hypot(x - p.x, z - p.z) > PUT) { this.paces.set(id, { x, z, vx: 0, vz: 0 }); return 0; }
    const k = dt > 0 ? (1 - Math.exp(-dt)) / dt : 0, fade = Math.exp(-dt);
    p.vx = p.vx * fade + (x - p.x) * k;
    p.vz = p.vz * fade + (z - p.z) * k;
    p.x = x; p.z = z;
    return Math.hypot(p.vx, p.vz);
  }

  /** The Stilt has heard this one run. */
  _heard(head) {
    this.strayed = idOf(head);
    this.raging = true;
    this.stilt.enrage();
    this._bannerFor(head.id, 'IT HEARD YOU RUN', 'The Stilt is coming for you. Get out of the woods!', RED);
    const name = this.ctx.net?.nameOf(this.strayed) ?? 'someone';
    for (const h of this._heads()) if (idOf(h) !== this.strayed) this._bannerFor(h.id, '', `${name} ran in the woods, and the Stilt heard it. It is after them.`, RED);
  }

  /**
   * The crawler's nights: it comes out every so often. Anyone outside, it hunts. Everyone inside, it
   * goes for a door, the weak and neglected one rather than the other.
   */
  _crawlerTurn(dt) {
    const cr = this.crawler, c = this.clock;
    if (cr.busy) { this.crawlerWasOut = true; return; }
    if (!crawlerActive(c.night, c.phase.id)) return;
    const { holds } = this.level.spiders;
    if (this.crawlerWasOut) { // it's gone back into the woods: a while before it comes again
      this.crawlerWasOut = false;
      this.crawlerTimer = (cr.scared ? rand(35, 60) : rand(22, 45)) * tuning(c.night).visit * (holds ? 1.4 : 1);
    }
    this.crawlerTimer -= dt;
    if (this.crawlerTimer > 0) return;
    const out = this.living().filter((h) => !this.level.isInside(h.pos));
    if (out.length) { cr.hunt(pick(out)); return; }
    if (!holds) cr.raid(this._choose(this.knowledge.doors)); // (it wants nothing to do with those)
  }

  /** Which of these entrances one of them goes for: a weak one rather, one nobody has been near for a while. */
  _choose(entrances) {
    const model = this.brain.chooseEntrance(entrances.map((e) => e.model), (id) => this.time - (entrances.find((e) => e.id === id)?.lastWatched ?? 0));
    return entrances.find((e) => e.model === model);
  }

  // ---------- the look of it ----------

  _applyLook() {
    const c = this.clock;
    if (c.state === 'lost') return;
    let a, b, t;
    if (c.state === 'won' || c.phase.id === 'sunrise') { a = LOOKS.deepnight; b = LOOKS.sunrise; t = this.sunriseT; }
    else {
      a = LOOKS[c.phase.id]; b = LOOKS[c.next.id]; t = c.progress;
      if (c.next.id === 'sunrise') this.sunriseT = t; // (it's getting light already, and goes on from there once the sun is up)
    }
    // Hold each phase's look for most of it, then blend in the last third.
    t = THREE.MathUtils.smoothstep(t, 0.66, 1);
    const scene = this.ctx.scene;
    mixHex(a.sky, b.sky, t, scene.background);
    scene.fog.near = THREE.MathUtils.lerp(a.near, b.near, t);
    scene.fog.far = THREE.MathUtils.lerp(a.far, b.far, t);
    mixHex(a.hemi, b.hemi, t, this.hemi.color);
    mixHex(a.ground, b.ground, t, this.hemi.groundColor);
    this.hemi.intensity = THREE.MathUtils.lerp(a.hemiI, b.hemiI, t);
    mixHex(a.sun, b.sun, t, this.sun.color);
    this.sun.intensity = THREE.MathUtils.lerp(a.sunI, b.sunI, t) * (this.powerOn ? 1 : 0.8);
    // The big flashlight going off lights up the night like lightning, woods and all.
    const eye = this.ctx.player.headPos, glow = this.level.flashlight.glowAt(eye);
    const woods = THREE.MathUtils.lerp(a.woods, b.woods, t);
    this.dark = 1 - woods; // 0 by day .. nearly 1 at night
    PS1.uniforms.uShade.value.set(THREE.MathUtils.lerp(a.indoors, b.indoors, t), woods + (1 - woods) * glow);
    // Out in among the trees there's hardly any sky.
    const under = this.dark * THREE.MathUtils.smoothstep(this.level.outside(eye), ...PS1.EDGE);
    scene.background.multiplyScalar(1 - (1 - BLACK) * under);
    for (const m of [this.level.mats.cable, this.level.mats.tape]) m.emissiveIntensity = 1 + (WIRE - 1) * this.dark;
    if (glow >= 0.01) {
      scene.background.lerp(cw, glow * 0.3);
      this.hemi.color.lerp(cw, glow * 0.8);
      this.hemi.intensity += 2 * glow;
    }
    scene.fog.color.copy(scene.background);
  }

  dispose() {
    for (const c of this.creatures) c.hide();
  }
}
