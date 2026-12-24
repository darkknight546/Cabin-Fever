// The wood stove in the cabin: a cast iron one from the last century, burning, on its brick hearth. The fire
// shows through the mica in its door. Take hold of the latch and pull the door open, and push it to again with
// the flat of your hand. When the power goes it's the only light left in there.
//
// It's a model (assets/props/stove.json), built round the top of the hearth, its door towards +X.
import * as THREE from 'three';
import { Skin, SkinCollider } from '../collision.js';
import { loadProp } from '../models.js';
import { Smoke } from '../game/smoke.js';
import { textPanel } from './common.js';

/** Where things are on the model (the same names in it): what the level is built round before it has loaded. */
export const PARTS = { Door: [0.245, 0.41, -0.185], Handle: [0.036, -0.0275, 0.343], FireLight: [0.32, 0.4, 0] };
const SPOUT = [0.165, 0.735, 0.33];   // the kettle's
export const OPENS = 1.9;             // radians its door swings
const FACE = 0.022, BACK = 0.016;     // how thick the door is, either side of its hinge line
const TALL = 0.13, WIDE = 0.355;      // half its height, and its width
const REACH = 0.12, SHOWS = 0.32;     // a hand this near the latch takes hold of it, and this near there's a note
const SLIPS = 0.26;                   // this far from it, it has lost it
const FAST = 9;                       // radians a second it can be swung
const LATCHES = 0.09;                 // let go of it nearly shut, and it falls shut

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _m = new THREE.Matrix4();
const { min, max, sin, cos, asin, atan2, hypot, abs, floor, PI } = Math;
const { clamp } = THREE.MathUtils;

export class Stove {
  /** at: the top of the hearth under its middle. chimney: where its smoke comes out. */
  constructor(level, at, chimney) {
    this.level = level;
    this.at = at;
    const place = (p) => new THREE.Vector3(...p).add(at), on = (p) => new THREE.Matrix4().setPosition(place(p));
    this.hinge = place(PARTS.Door);
    this.fire = place(PARTS.FireLight);
    this.open = 0;       // radians
    this.time = 0;
    this.moved = -9;     // when somebody here last moved the door
    this.touched = -9;   // ...or anybody
    this.loud = 0;
    this.parts = null;
    // About its size till the model is there. (The monsters' way round the furniture is worked out before that.)
    this.rough = [
      level.solidBox([0.48, 0.45, 0.61], on([0.015, 0.37, 0])),
      level.solidPost([at.x - 0.13, at.y + 0.6, at.z], [at.x - 0.13, at.y + 1.45, at.z], 0.065),
      level.solidPost([at.x + 0.46, at.y, at.z + 0.4], [at.x + 0.46, at.y + 0.25, at.z + 0.4], 0.12),
    ];
    this.steam = new Smoke(level.group, place(SPOUT), { color: 0xc8ccce, size: 0.16, rise: 0.26, drift: [0.03, 0.05], thick: 0.3, lasts: 1.7 });
    this.smoke = new Smoke(level.group, chimney, { color: 0x6e6c69, size: 1.5, rise: 0.85, drift: [0.45, 0.18], thick: 0.6, lasts: 5 });
    this.label = textPanel(0.34, 0.055, { px: 430, bg: 'rgba(8,7,6,0.78)', fg: '#efe4cc', font: 'bold 30px system-ui, sans-serif' });
    this.label.set(['Grip: open the stove']);
    this.label.position.copy(this.hinge).add(_v.set(0.1, 0.24, 0.17));
    this.label.rotation.y = PI / 2;
    this.label.visible = false;
    level.group.add(this.label);
    loadProp('stove').then(({ root, parts }) => { if (!level.gone) this._dress(root, parts); });
  }

  /** Its model has arrived. */
  _dress(root, parts) {
    const { level } = this;
    root.position.copy(this.at);
    level.group.add(root);
    root.updateMatrixWorld(true);
    for (const c of this.rough) level.removeCollider(c);
    level.solidGeometry(parts.Stove.geometry, { matrix: parts.Stove.matrixWorld, owner: 'stove' });
    this.collider = level.addCollider(new SkinCollider(new Skin().setGeometry(parts.Door.geometry), parts.Door.matrixWorld, 'stove'));
    this.collider.blocksSight = false;
    this.collider.yieldTo = (from, to, r, hand) => this._pushed(from, to, r, hand);
    this.parts = parts;
    this._place();
  }

  /** Where the latch is just now. */
  latch(out = new THREE.Vector3()) {
    const [x, y, z] = PARTS.Handle, c = cos(this.open), s = sin(this.open);
    return out.set(x * c + z * s, y, z * c - x * s).add(this.hinge);
  }

  /** Where a point is round the hinge: how far round (0: along the shut door), and how far from it. */
  _polar(p) {
    const x = p.x - this.hinge.x, z = p.z - this.hinge.z;
    return { round: atan2(x, z), out: hypot(x, z) };
  }

  _place() {
    if (!this.parts) return;
    const { Door } = this.parts;
    Door.rotation.y = this.open;
    Door.updateWorldMatrix(false, true);
    this.collider.place(Door.matrixWorld);
  }

  /** The door, to here. mine: one of your own hands did it. */
  _swing(to, mine = true) {
    const { sfx } = this.level.ctx, was = this.open;
    to = clamp(to, 0, OPENS);
    if (mine) this.moved = this.time;
    this.touched = this.time;
    if (abs(to - was) < 1e-5) return;
    this.open = to;
    if (floor(to / 0.55) !== floor(was / 0.55)) sfx.play('stove_creak', this.hinge, { volume: 0.3, rate: 1.5 + 0.3 * Math.random() });
    if (to === 0) sfx.play('stove_shut', this.latch(_v), { volume: 0.55 });
    this._place();
  }

  // ---------- hands ----------

  /** Squeezing grip by the latch: take hold of it. */
  take(h) {
    if (!this.parts || h.position.distanceTo(this.latch(_v)) > REACH) return false;
    h.fixture = { part: this, from: this._polar(h.position).round - this.open, off: h.position.clone().sub(_v) };
    h.loco.through = this.collider; // the hand moving it mustn't also bump into it
    if (this.open === 0) this.level.ctx.sfx.play('stove_shut', _v, { volume: 0.3, rate: 1.3 });
    return true;
  }

  letGo(h) {
    if (h.loco.through === this.collider) h.loco.through = null;
    h.loco.leaving = this.collider; // nor on its way off it
    if (this.open < LATCHES) this._swing(0);
  }

  _mine() { return this.level.ctx.player.hands.filter((h) => h.fixture?.part === this); }

  /** Where a hand that has hold of it is drawn: on the latch. */
  showHand(h) { this.latch(h.shown).add(h.fixture.off); }

  /** The flat of a hand against it: it swings away from that, as far as it goes. True if it did. */
  _pushed(from, p, r, hand) {
    if (!hand || this.level.ctx.player.watching || abs(p.y - this.hinge.y) > TALL + r) return false;
    const { round, out } = this._polar(p), outside = sin(this._polar(from).round - this.open) > 0; // (which side of it the hand is on)
    if (out < 0.06 || out > WIDE + r * 0.5 || abs(round - this.open) > PI / 2) return false;
    const clear = (thick) => asin(min(1, (r + thick) / out)) + 1e-3;
    const to = outside ? min(this.open, round - clear(FACE)) : max(this.open, round + clear(BACK));
    this._swing(to);
    return to >= 0 && to <= OPENS; // further than that it doesn't go: it stops your hand
  }

  /** On a keyboard: F beside it opens it, or shuts it. */
  use(from) {
    if (!this.parts || from.distanceTo(this.latch(_v)) > 1.5) return false;
    this._swing(this.open > 0 ? 0 : 1.5);
    return true;
  }

  // ---------- every frame ----------

  /** Whoever's game it is. others: how far open somebody else has it in their hand just now, on their headset (null: nobody). */
  update(dt, others = null) {
    this.time += dt;
    const { player, renderer, sfx } = this.level.ctx, mine = this._mine();
    for (const h of mine) {
      this._swing(this.open + clamp(clamp(this._polar(h.position).round - h.fixture.from, 0, OPENS) - this.open, -FAST * dt, FAST * dt));
      h.fixture.off.multiplyScalar(Math.exp(-14 * dt)); // the hand closes round it
      if (h.position.distanceTo(this.latch(_v)) > SLIPS) this.level.releaseFixture(h);
    }
    if (!mine.length && others !== null) this._swing(this.open + clamp(others - this.open, -FAST * dt, FAST * dt), false);

    const eye = player.headPos, ajar = this.open / OPENS, near = eye.distanceTo(this.at);
    const t = this.time;
    this.flicker = 0.82 + 0.07 * sin(t * 7.3) + 0.06 * sin(t * 13.1 + 1.3) + 0.04 * sin(t * 23.7) + 0.05 * (Math.random() - 0.5);
    if (this.parts) this.parts.Fire.material.emissiveIntensity = 1.15 * this.flicker;
    this.steam.update(dt, eye, near < 7 ? 1 : 0);
    this.smoke.update(dt, eye, near < 45 ? 1 : 0);
    const loud = 0.3 + 0.45 * min(1, ajar * 2.5);
    if (abs(loud - this.loud) > 0.04) { this.loud = loud; sfx.loop('stove', loud, 0.3, this.fire); }
    const xr = !!renderer?.xr?.isPresenting;
    this.label.visible = xr && !!this.parts && !player.watching && this.open === 0 && player.hands.some((h) => !h.held && h.position.distanceTo(this.latch(_w)) < SHOWS);
  }

  /** What it lights the room with, more of it with the door open: {at, k: 0 to 1}. */
  get glow() { return { at: this.fire, k: this.flicker * (0.55 + 0.45 * min(1, (this.open / OPENS) * 2.5)) }; }

  /** What it is in the host's game: heeded only once it has been left alone here a while (it's for whoever joins later). */
  settle(open) { if (this.time - this.touched > 2 && abs(open - this.open) > 0.02) this._swing(open, false); }

  /** How far open you have it in your own hand, for the others to see (null: you aren't moving it). */
  get mine() { return this.time - this.moved < 0.4 ? this.open : null; }
}
