// The main switch on the generator: a heavy lever on a spring. It rests up, at OFF. Take hold of the bar
// across its end and pull it down; it follows your hand, and only at the very bottom does it catch, at ON.
// Let go of it before that and it springs back up. Leaning on it with the flat of your hand does it too.
//
// Everyone sees it go down while somebody pulls at it. Whoever it catches for tells the game.
import * as THREE from 'three';
import { textPanel } from './common.js';
import { learned } from '../game/lessons.js';

export const SWING = 0.9;     // radians from level: up this far at OFF, down as far at ON
export const CATCHES = 0.95;  // how far down it has to come, 0 (up) to 1 (down)
const REACH = 0.13;           // metres: a hand so near the bar takes hold of it...
const SLIPS = 0.42;           // ...and so far from where the bar is it has lost it again
const HEAVY = 3.2, SPRINGS = 5, CLAPS = 10; // the most of its way it goes in a second: pulled, let go of, and caught
const WAITS = 2;              // seconds it stays down for the power to come on (when it's somebody else's game)
const KEYS = { reach: 2.2, speed: 1.2 }; // on a keyboard: how near you have to be, and how fast you pull

const _v = new THREE.Vector3(), _w = new THREE.Vector3();
const { min, max, sin, cos, asin, atan2, hypot, abs, floor } = Math;
const { clamp } = THREE.MathUtils;

export class Lever {
  /**
   * @param level  what it stands in: {ctx, group, solidPost(), director, releaseFixture(h)}
   * @param node   what turns, about its own X. Its arm goes out along +Z, `arm` metres to the middle of the bar
   * @param o.bar  how far the bar goes to either side of that, and o.thick: its radius
   */
  constructor(level, node, { arm = 0.26, bar = 0.065, thick = 0.02 } = {}) {
    this.level = level;
    this.node = node;
    this.arm = arm;
    this.bar = bar;
    this.thick = thick;
    this.drop = 2 * arm * sin(SWING); // metres the bar comes down, all the way
    this.low = 0;       // where it is: 0 up .. 1 down
    this.high = 0;      // the furthest down it has been since it was last right up
    this.on = null;     // is the power on?
    this.waits = 0;     // seconds left to wait for that, once it has caught
    this.auto = false;  // a keyboard player is pulling it
    this.leaning = 0;   // seconds since a flat hand pressed it down, counting from a little up
    this.budget = 0;    // how much a flat hand can still shift it this frame

    node.updateWorldMatrix(true, false);
    this.pivot = new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);
    this.along = new THREE.Vector3().setFromMatrixColumn(node.matrixWorld, 0).normalize();
    this.out = new THREE.Vector3().setFromMatrixColumn(node.matrixWorld, 2).setY(0).normalize();
    this.grip = new THREE.Vector3(); // the middle of the bar

    const o = { owner: 'generator', thin: true };
    this.rod = level.solidPost([0, 0, 0], [0, 1, 0], 0.013, 0.013, o);
    this.handle = level.solidPost([0, 0, 0], [0, 1, 0], thick, thick, o);
    this.rod.yieldTo = this.handle.yieldTo = (from, to, r, hand) => this._leanedOn(from, to, r, hand);

    this.label = textPanel(0.34, 0.055, { px: 430, bg: 'rgba(8,7,6,0.78)', fg: '#efe4cc', font: 'bold 30px system-ui, sans-serif' });
    this.label.position.copy(this.pivot).addScaledVector(this.out, 0.1).setY(this.pivot.y + 0.44);
    this.label.rotation.y = atan2(this.out.x, this.out.z);
    this.label.visible = false;
    this.label.updateMatrix();
    level.group.add(this.label);
    this.text = '';
    this._place();
  }

  /** How it's turned, for how far down it is. (The bar comes down evenly, as the hand on it does.) */
  get angle() { return asin((2 * this.low - 1) * sin(SWING)); }

  _place() {
    const a = this.angle;
    this.node.rotation.x = a;
    this.node.updateMatrix();
    this.grip.copy(this.pivot).addScaledVector(this.out, this.arm * cos(a));
    this.grip.y -= this.arm * sin(a);
    this.rod.setEnds(this.pivot, this.grip);
    this.handle.setEnds(_v.copy(this.grip).addScaledVector(this.along, -this.bar), _w.copy(this.grip).addScaledVector(this.along, this.bar));
  }

  // ---------- hands ----------

  /** Metres from here to the bar. */
  distanceTo(p) {
    const u = clamp(_v.copy(p).sub(this.grip).dot(this.along), -this.bar, this.bar);
    return _v.addScaledVector(this.along, -u).length();
  }

  /** Squeezing grip by the bar: take hold of it. */
  take(h) {
    if (this.on || this.waits > 0 || this.distanceTo(h.position) > REACH) return false;
    const off = h.position.clone().sub(this.grip), side = clamp(off.dot(this.along), 0.045 - this.bar, this.bar - 0.045);
    h.fixture = { part: this, from: h.position.y + this.low * this.drop, side, off: off.addScaledVector(this.along, -side) };
    h.loco.through = this.handle; // the hand moving it mustn't also bump into it
    return true;
  }

  letGo(h) {
    if (h.loco.through === this.handle) h.loco.through = null;
    h.loco.leaving = this.handle; // nor on its way off it
  }

  /** The hands on it, on this headset. */
  _mine() { return this.level.ctx.player.hands.filter((h) => h.fixture?.part === this); }

  /** Where one of those is drawn: round the bar, however far on you're reaching. */
  showHand(h) {
    const { side, off } = h.fixture;
    h.shown.copy(this.grip).addScaledVector(this.along, side).add(off);
  }

  /** The flat of a hand coming down on it: it gives, no faster than it can be pulled. True if it did. */
  _leanedOn(from, to, r, hand) {
    if (!hand || this.on || this.waits > 0 || this.budget <= 0 || this.level.ctx.player.watching) return false;
    // Seen from the side: `z` metres out from the pivot, `y` up from it.
    const side = (p) => { _v.copy(p).sub(this.pivot); return { z: max(0.02, _v.dot(this.out)), y: _v.y }; };
    const a = side(from), b = side(to), now = this.angle, d = hypot(b.z, b.y);
    if (d < 0.1 || atan2(-a.y, a.z) > now) return false; // right at the pivot, or from underneath: it doesn't budge
    const dz = b.z - a.z, dy = b.y - a.y;
    if (-dz * sin(now) - dy * cos(now) < 0.35 * hypot(dz, dy)) return false; // it's not being pushed the way it goes
    const want = (sin(min(SWING, atan2(-b.y, b.z) + asin(min(1, (r + this.thick) / d)))) / sin(SWING) + 1) / 2;
    const low = min(1, want, this.low + this.budget);
    if (low <= this.low + 1e-4) return false;
    this.budget -= low - this.low;
    this._creak(low);
    this.low = low;
    this.leaning = 0.12;
    this.leaner = hand;
    this._place();
    return true;
  }

  /** On a keyboard: F beside it pulls it down, if you stay there. True if there's anything to pull. */
  pull(from) {
    if (this.on || this.waits > 0 || from.distanceTo(this.grip) > KEYS.reach) return false;
    this.auto = true;
    return true;
  }

  // ---------- every frame ----------

  /** Whoever's game it is. on: is the power on? others: how far down somebody else has it, on their headset. */
  update(dt, on, others = 0) {
    const { player, sfx, renderer } = this.level.ctx, was = this.low, xr = !!renderer?.xr?.isPresenting;
    if (this.on === null) this.low = on ? 1 : 0;
    if (on !== this.on) { this.on = on; this.waits = 0; }
    this.waits = max(0, this.waits - dt);
    this.leaning = max(0, this.leaning - dt);
    this.budget = HEAVY * dt;
    if (this.auto && (on || player.watching || player.headPos.distanceTo(this.grip) > KEYS.reach + 0.3)) this.auto = false;

    const mine = this._mine(), stays = on || this.waits > 0;
    let want = stays || this.auto ? 1 : max(others, this.leaning > 0 ? this.low : 0);
    for (const h of mine) want = max(want, (h.fixture.from - h.position.y) / this.drop);
    const fast = stays ? CLAPS : this.auto ? KEYS.speed : HEAVY;
    const low = clamp(this.low + clamp(want - this.low, -SPRINGS * dt, fast * dt), 0, 1);
    const pulled = !stays && (mine.length > 0 || this.auto || this.leaning > 0);
    if (pulled) this._creak(low);
    this.low = low;
    if (low !== was) this._place();
    if (pulled && low >= CATCHES) this._catch();
    if (low === 0 && this.high > 0.12) sfx.play('lever_back', this.grip, { volume: 0.7 }); // up against its stop again
    this.high = low > 0 ? max(this.high, low) : 0;

    for (const h of mine) {
      h.fixture.off.multiplyScalar(Math.exp(-14 * dt)); // the hand closes round it
      if (h.position.distanceTo(this.grip) > SLIPS) this.level.releaseFixture(h);
    }
    this._says(!on && !player.watching && (xr ? player.hands.some((h) => h.position.distanceTo(this.grip) < 0.5) : player.headPos.distanceTo(this.grip) < KEYS.reach), mine.length, xr);
  }

  /** What you feel and hear of it going down to here. */
  _creak(low) {
    const { player, sfx } = this.level.ctx, step = (n) => floor(low * n) > floor(this.low * n);
    if (step(12)) for (const h of player.hands) if (h.fixture?.part === this || (this.leaning > 0 && h.loco === this.leaner)) player.buzz(h, 0.15 + 0.4 * low, 25);
    if (step(2.2)) sfx.play('lever_strain', this.grip, { volume: 0.4, rate: 0.75 }); // about half way
  }

  /** All the way down, and it has caught. */
  _catch() {
    const { player } = this.level.ctx;
    for (const h of player.hands) if (h.fixture?.part === this || (this.leaning > 0 && h.loco === this.leaner)) player.buzz(h, 1, 220);
    this.auto = false;
    this.leaning = 0;
    this.waits = WAITS;
    learned('generator');
    this.level.director.restorePower();
  }

  _says(near, held, xr) {
    this.label.visible = near && !(this.waits > 0);
    if (!near) return;
    const text = !xr ? 'F: pull it down' : held ? 'All the way down' : 'Grip it and pull it down';
    if (text !== this.text) { this.text = text; this.label.set([text]); }
  }

  /** How far down you have it yourself, for the others to see (0: you haven't got hold of it). */
  get mine() { return !this.on && (this.auto || this.leaning > 0 || this._mine().length) ? this.low : 0; }
}
