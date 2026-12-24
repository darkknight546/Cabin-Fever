// One of the big ones with a doll's head: where it goes and what it does there (the host's game), and how it holds
// itself while it does (everybody's). Its body and its legs are in dolls.js, all of them together in spiders.js.
//
// Awake, it's after whoever is in the house, over floor, walls and ceiling, by the shortest way there is. Near
// enough, it rears up for a moment, legs in the air, and then it's on you. A blow with the hammer throws it back,
// but it doesn't stay back for long. With nobody in the house it sits by a window, that doll's face at the edge of it,
// and looks out after whoever is there.
import * as THREE from 'three';
import { SampleBuffer } from '../net/interp.js';
import { packV, MM } from '../net/codec.js';
import { Doll } from './dolls.js';
import { Climber, turnTo } from './shell.js';

export const STATES = ['asleep', 'stir', 'go', 'rear', 'lunge', 'hurt', 'home'];

const SPEED = 1.6;                 // metres a second it comes after you...
const FLEES = 2.3;                 // ...and gets away from the hammer, or home
const NEAR = 0.85;                 // metres: near enough to go for you
const REARS = 0.55, LUNGES = 0.5;  // seconds it takes over that: up on its hind legs, and then onto you
const LANDS = 0.17;                // ...and that long into the second it has you, if you're still there
const REACH = 0.62;                // metres from its face to yours: then it has
const HURT = 1.7;                  // seconds a blow keeps it off
const TIRES = 3;                   // blows after which it has had enough for a while
const AWAY = 9;                    // seconds
const APART = 0.85;                // metres they keep from one another
const SEES = 11;                   // metres off that its head turns after somebody

const { min, max, sin, hypot, random, exp } = Math;
const V = () => new THREE.Vector3();
const _v = V(), _w = V(), _u = V();
const DIRS = 100; // a direction goes over the network in hundredths
const rand = (a, b) => a + (b - a) * random();

export class Spider {
  /** nest: {pos, up, ahead}, where it sleeps. */
  constructor(all, i, nest, size) {
    Object.assign(this, { all, i, nest });
    this.doll = new Doll(all.shell, i % 2, size);
    this.climber = new Climber(all.nets.big, [4.5, 5]);
    this.buf = new SampleBuffer(20);
    this.soundFrom = (out, low) => { const p = low ? this.doll.pos : this.doll.head; return Object.assign(out, { x: p.x, y: p.y, z: p.z }); }; // (as the monsters': creature.js)
    this.sleep();
  }

  get awake() { return this.state !== 'asleep'; }
  get there() { return this.awake; }

  /** In its place in the attic, curled up. */
  sleep() {
    const { doll, nest } = this;
    this.state = 'asleep';
    this.t = 0;
    this.blows = 0;
    this.keepsOff = 0;    // seconds it still keeps well away from the hammer
    this.prey = null;     // the id of who it's going for
    this.sits = 0;        // seconds it still stays by its window
    this.goes = rand(2, 6); // ...and that it still goes about before it looks for one
    this.nods = rand(1, 4);
    this.buf.clear();
    doll.look = null; doll.folds = doll.fold = 1; doll.rears = doll.rear = 0; doll.tilts = doll.tilt = 0; doll.thrust.set(0, 0, 0); doll.shaken = 0;
    doll.place(nest.pos, nest.up, nest.ahead);
    for (let k = 0; k < 40; k++) doll.move(0.05); // (till everything about it hangs still)
  }

  _to(state) { this.state = state; this.t = 0; }

  /** Something woke them. */
  stir() {
    if (this.awake) return;
    this.climber.put(this.nest.pos, this.nest.ahead);
    this._to('stir');
  }

  // ---------- the host's game ----------

  /**
   * now: {
   *   stage, since: what all of them are at (spiders.js), and for how long
   *   prey: [{id, head}], whoever they can get at
   *   hunt: the ways to them, home: to the attic, seats: to the windows (each a Trail)
   *   got(id): this one has somebody
   * }
   */
  think(dt, now) {
    this.t += dt;
    const { climber } = this;
    this.keepsOff = max(0, this.keepsOff - dt);
    switch (this.state) {
      case 'stir':
        if (now.stage !== 'stir' && this.t > 1.9 + 0.18 * this.i && now.since > (now.out ? 3 : 0) + 0.9 * this.i) this._to('go'); // (the small ones come first)
        break;
      case 'go': this._go(dt, now); break;
      case 'rear': {
        const who = this._after(now);
        if (who) climber.go(_v.subVectors(who.head, climber.pos), 0, dt);
        if (this.t > REARS) this._to('lunge');
        break;
      }
      case 'lunge': {
        const who = this._after(now), was = this.t - dt;
        if (who && this.t < 0.22) climber.go(_v.subVectors(who.head, climber.pos), 2.2 * dt, dt);
        if (was < LANDS && this.t >= LANDS && who && this.doll.head.distanceTo(who.head) < REACH) { now.got(who.id); this.goes = 2; }
        if (this.t > LUNGES) this._to('go');
        break;
      }
      case 'hurt':
        if (this.t < 0.28) this._back(3 * dt * (1 - this.t / 0.28), dt);
        if (this.t > HURT) this._to('go');
        break;
      case 'home': if (now.stage === 'home') this._home(dt, now); else this._to('go'); break;
      case 'asleep': if (now.stage === 'come' || now.stage === 'hold') this.stir(); break; // (it had only just got back)
    }
    if (this.awake) this._stand();
  }

  _stand() { const { doll, climber } = this; doll.pos.copy(climber.pos); doll.up.copy(climber.up); doll.ahead.copy(climber.ahead); }

  _after(now) { return now.prey.find((p) => p.id === this.prey) ?? null; }

  _go(dt, now) {
    if (now.stage === 'home') { this._to('home'); this.climber.afresh(); return; }
    const { climber } = this;
    let who = null, near = Infinity;
    for (const p of now.prey) { const d = climber.pos.distanceTo(p.head); if (d < near) { near = d; who = p; } }
    if (this.keepsOff > 0) { climber.roam(FLEES * dt, dt, random); return; } // (that hammer!)
    if (who && near < NEAR && this.all.shell.clear(climber.pos, _u.copy(who.head), 0.04)) { this.prey = who.id; this._to('rear'); return; }
    if (who && now.hunt.known) {
      this.sits = 0;
      if (climber.follow(now.hunt, this._pace() * dt, dt, this._round()) < Infinity) return;
    }
    if (!now.out) { climber.go(who ? _v.subVectors(who.head, climber.pos) : climber.ahead, 0, dt); return; } // it's only the attic they mind about: it waits there
    // Nobody to be had: it goes about, and sits by a window.
    if (this.sits > 0) {
      this.sits -= dt;
      climber.go(_v.subVectors(this.window, climber.pos), 0, dt); // (looking round the frame)
      if (this.sits <= 0) { this.goes = rand(5, 12); climber.afresh(); }
      return;
    }
    if ((this.goes -= dt) > 0) { climber.roam(0.75 * SPEED * dt, dt, random); return; }
    const left = climber.follow(now.seats, 0.75 * SPEED * dt, dt, this._round());
    if (left < 0.25) {
      this.sits = this._crowded() ? 0 : rand(10, 28);
      this.window = this.all.windows.reduce((a, b) => (a.distanceTo(climber.pos) < b.distanceTo(climber.pos) ? a : b));
    }
    if (left < 0.25 && this.sits === 0 || left === Infinity) { this.goes = rand(5, 12); climber.afresh(); }
  }

  /** How fast just now: not all the same, and slower with one of the others right in front of it. */
  _pace() {
    let k = 1 + 0.08 * ((this.i * 5) % 4 - 1.5);
    for (const o of this.all.bigs) if (o.i < this.i && o.awake && o.climber.pos.distanceTo(this.climber.pos) < 0.55 * APART) k *= 0.45;
    return SPEED * k;
  }

  /** Radians it bears off to one side, round the others. */
  _round() {
    const { pos, ahead, up } = this.climber;
    let aside = 0.12 * sin(this.t * 1.1 + this.i * 2);
    for (const o of this.all.bigs) {
      if (o === this || !o.awake) continue;
      const d = _v.subVectors(o.climber.pos, pos), far = d.length();
      if (far > APART || d.dot(ahead) < 0) continue;
      const side = _w.crossVectors(up, ahead).dot(d);
      aside -= (side > 0 || (side === 0 && this.i % 2) ? 1 : -1) * 1.4 * (1 - far / APART);
    }
    return max(-1.1, min(1.1, aside));
  }

  _crowded() { return this.all.bigs.some((o) => o !== this && o.awake && o.sits > 0 && o.climber.pos.distanceTo(this.climber.pos) < 1.1); }

  /** Thrown back, as far as there's something under it. */
  _back(far, dt) {
    const { climber } = this;
    _u.copy(climber.ahead);
    climber.go(_u, -far, dt);
  }

  _home(dt, now) {
    const { climber, nest } = this, far = FLEES * dt, d = _v.subVectors(nest.pos, climber.pos), long = d.length();
    if (!now.up(climber.pos) && now.home.known) {
      if (climber.follow(now.home, far, dt, this._round()) < Infinity) return;
    } else if (long > 0.35 && this.t < 12 && !(climber.waits > 1.2)) { // up there: along whatever is in between
      const was = this.short ?? Infinity;
      if (long < was - 0.03) { this.short = long; climber.waits = 0; } else climber.waits += dt;
      climber.go(d, min(far, long), dt);
      return;
    }
    // Right by it: into its place, and it curls up there.
    if (long > 0.02) { climber.pos.addScaledVector(d, min(1, 1.2 * dt / long)); turnTo(climber.up, nest.up, 4 * dt); turnTo(climber.ahead, nest.ahead, 4 * dt); climber.straighten(); return; }
    climber.pos.copy(nest.pos); climber.up.copy(nest.up); climber.ahead.copy(nest.ahead);
    this._stand();
    this.short = Infinity;
    this._to('asleep');
  }

  /** Hit by the hammer. */
  hit() {
    if (this.state === 'hurt' && this.t < 0.4) return false;
    if (!this.awake) return false;
    this._to('hurt');
    this.doll.shaken = 1;
    if (++this.blows >= TIRES) { this.blows = 0; this.keepsOff = HURT + AWAY; }
    return true;
  }

  // ---------- everybody's game ----------

  /** How it holds itself. heads: everybody who's alive. */
  hold(dt, heads) {
    const { doll, state, t } = this;
    if (state === 'asleep' && doll.still) return;
    let look = null, near = SEES;
    if (this.awake) for (const h of heads) { const d = h.pos.distanceTo(doll.pos); if (d < near) { near = d; look = h.pos; } }
    doll.look = look;
    doll.folds = state === 'asleep' || (state === 'stir' && t < 0.18 * this.i) ? 1 : 0;
    doll.rears = state === 'rear' ? 1 : state === 'lunge' && t < LANDS ? 0.5 : 0;
    // Onto somebody: it throws its body forward, its feet still where they were.
    const k = state === 'lunge' && look ? (t < LANDS ? t / LANDS : max(0, 1 - (t - LANDS) / (LUNGES - LANDS))) : 0;
    if (k > 0) {
      _u.subVectors(look, doll.head);
      const far = _u.length();
      _u.multiplyScalar(k * min(0.42, max(0, far - 0.16)) / (far || 1));
    } else _u.set(0, 0, 0);
    doll.thrust.lerp(_u, 1 - exp(-24 * dt));
    // Now and then its head tips over to one side, all at once.
    if (this.awake && (this.nods -= dt) < 0) { this.nods = rand(0.6, 4.5); doll.tilts = random() < 0.4 ? 0 : rand(0.2, 0.75) * (random() < 0.5 ? 1 : -1); }
    if (state === 'asleep') doll.tilts = 0;
    doll.move(dt);
  }

  // ---------- over the network ----------

  /** Where it is, for the others. */
  get row() {
    const { pos, up, ahead } = this.climber, dir = (v) => [v.x, v.y, v.z].map((x) => Math.round(x * DIRS));
    return [STATES.indexOf(this.state), ...packV(pos), ...dir(up), ...dir(ahead), Math.round(this.t * 1000)];
  }

  /** On a guest's game: to where the host has it. at: which moment is being drawn (the host's clock). */
  mirror(dt, at) {
    const br = this.buf.bracket(at);
    this.t += dt;
    if (!br) return;
    const { a, b, k } = br, cur = k < 0.5 ? a : b, { climber } = this, state = STATES[cur[0]] ?? 'asleep';
    const mix = (i, out, unit) => out.set(a[i] + (b[i] - a[i]) * k, a[i + 1] + (b[i + 1] - a[i + 1]) * k, a[i + 2] + (b[i + 2] - a[i + 2]) * k).divideScalar(unit);
    if (state !== this.state) {
      if (state === 'hurt') this.doll.shaken = 1;
      this.state = state;
      this.t = (cur[10] | 0) / 1000;
    }
    if (hypot(b[1] - a[1], b[2] - a[2], b[3] - a[3]) < 1.2 * MM) mix(1, climber.pos, MM); else climber.pos.set(cur[1], cur[2], cur[3]).divideScalar(MM);
    mix(4, _v, DIRS); if (_v.lengthSq() > 0.01) climber.up.copy(_v.normalize());
    mix(7, _v, DIRS); if (_v.lengthSq() > 0.01) climber.ahead.copy(_v);
    climber.straighten();
    this._stand();
  }

  /** This game has just taken over the night: carry on from where it was last seen. */
  resume() {
    this.buf.clear();
    if (!this.awake) return;
    _v.copy(this.climber.ahead);
    this.climber.put(_u.copy(this.climber.pos), _v);
    if (this.state !== 'stir' && this.state !== 'home') this._to('go');
  }
}
