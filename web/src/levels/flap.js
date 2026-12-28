// Something flat on a hinge that you work with your own hands: the lid of the freezer, the trapdoor to the
// attic. Take hold of its edge with grip and lift it, or push it with the flat of your hand. Past a certain
// point it stays up by itself, below that it falls shut again, but never on your own hands or head.
//
// It can have more than one leaf, like the two halves of a trapdoor: those go up and down together.
import * as THREE from 'three';
import { Skin, SkinCollider } from '../collision.js';
import { textPanel } from './common.js';

const FAST = 7;       // radians a second it can be swung
const AIR = 0.007;    // how far it keeps off a hand that pushes it (right clear of it, or a hand drawing it shut from behind goes through it: _hooked in locomotion.js)
const SHOWS = 0.4;    // with an empty hand this near its edge there's a note there

const _v = new THREE.Vector3(), _w = new THREE.Vector3();
const { min, max, sin, cos, asin, atan2, hypot, abs, floor, PI } = Math;
const { clamp } = THREE.MathUtils;

export class Flap {
  /**
   * leaves: for each a matrix from its hinge's own space into the world. The hinge lies along X, up is Y,
   *   and shut it reaches out along Z.
   * shape: {
   *   long, deep       how long it is along the hinge, and how far it reaches out from it
   *   thick, under     how far it goes up from the hinge while it's shut, and down from it
   *   edge: [up, out]  where a hand has hold of it, and that far from there still takes hold (`reach`), or has lost it (`slips`)
   *   opens, stays     radians it goes up, and from where on it stays up by itself
   *   over             true: from there on it falls the rest of the way over instead
   *   heavy            how fast it falls: radians a second, every second
   *   sounds           {open, shut, creak: names of sounds, every: radians between creaks, over: right over}
   *   near             a keyboard player this near its middle can work it
   *   heads            true: your head lifts it too, not only your hands
   * }
   */
  constructor(level, leaves, shape) {
    this.level = level;
    this.shape = shape;
    this.leaves = leaves.map((frame) => ({ frame, inverse: frame.clone().invert(), node: null, collider: null }));
    this.open = 0;       // radians
    this.falls = 0;      // how fast it's coming down by itself, radians a second
    this.time = 0;
    this.moved = -9;     // when somebody here last moved it
    this.touched = -9;   // ...or anybody
    this.props = false;  // is it lying on you just now?
    this.wedge = 0;      // something in it keeps it at least so far open (radians)
    this.hung = false;   // is it there yet?
    this.label = textPanel(0.34, 0.055, { px: 430, bg: 'rgba(8,7,6,0.78)', fg: '#efe4cc', font: 'bold 30px system-ui, sans-serif' });
    this.says = '';
    this.label.visible = false;
    level.group.add(this.label);
  }

  /** What there is to see and feel of each leaf: {node, geometry}. A node stands on the hinge, unturned, in something that stays put. */
  hang(parts, owner) {
    parts.forEach(({ node, geometry }, i) => {
      const leaf = this.leaves[i];
      node.updateWorldMatrix(true, true);
      leaf.node = node;
      leaf.collider = this.level.addCollider(new SkinCollider(new Skin().setGeometry(geometry), node.matrixWorld, owner));
      leaf.collider.blocksSight = false;
      leaf.collider.yieldTo = (from, to, r, hand) => this._pushed(leaf, from, to, r, hand);
    });
    this.hung = true;
    this._place();
  }

  /** The leaf nearest to a point, and where the point is round its hinge: how far up (0: along the shut leaf), how far out from it, how far along it. */
  _polar(p, leaf = null) {
    if (!leaf) return this.leaves.map((l) => this._polar(p, l)).reduce((a, b) => (b.out < a.out ? b : a));
    const { x, y, z } = _v.copy(p).applyMatrix4(leaf.inverse), up = atan2(y, z);
    return { leaf, up: up < this.open - PI ? up + 2 * PI : up, out: hypot(y, z), x };
  }

  /** The spot on a leaf's edge that far along it, as open as it is now. */
  _edge(leaf, x, out = new THREE.Vector3()) {
    const { edge: [y, z], long } = this.shape, c = cos(this.open), s = sin(this.open), most = long / 2 - 0.08;
    return out.set(clamp(x, -most, most), y * c + z * s, z * c - y * s).applyMatrix4(leaf.frame);
  }

  _place() {
    if (!this.hung) return;
    for (const { node, collider } of this.leaves) {
      node.rotation.x = -this.open;
      node.updateWorldMatrix(false, true);
      collider.place(node.matrixWorld);
    }
  }

  /** The middle of its edge: where it's heard. */
  _middle(out = _w) { return this.leaves.reduce((sum, l) => sum.add(this._edge(l, 0, _v)), out.set(0, 0, 0)).divideScalar(this.leaves.length); }

  /** It goes to here. mine: it's your own doing (one of your hands, or it falling where you let go of it). */
  _swing(to, mine = true) {
    const { sfx } = this.level.ctx, { sounds, opens } = this.shape, was = this.open;
    to = clamp(to, 0, opens);
    if (mine) this.moved = this.time;
    this.touched = this.time;
    if (abs(to - was) < 1e-5) return;
    this.open = to;
    if (was === 0) sfx.play(sounds.open, this._middle(), { volume: 0.8 });
    else if (to === 0 || (to === opens && sounds.over)) sfx.play(to ? sounds.over : sounds.shut, this._middle(), { volume: clamp(0.45 + this.falls / 6, 0.45, 1) });
    else if (floor(to / sounds.every) !== floor(was / sounds.every)) sfx.play(sounds.creak, this._middle(), { volume: 0.35, rate: 0.9 + 0.2 * Math.random() });
    this._place();
  }

  /** As far as it can come down with your own hands (but for the one that has it) and your head in the way. */
  _least() {
    const { player } = this.level.ctx;
    let least = 0;
    for (const h of player.hands) if (h.fixture?.part !== this) least = max(least, this._propped(h.position, 0.05) ?? 0);
    if (!player.watching) least = max(least, this._propped(player.headPos, 0.15) ?? 0);
    return min(least, this.open);
  }

  /** How far a ball of this size keeps it up, or null if that isn't under it. */
  _propped(p, r) {
    const { long, deep, under } = this.shape, { up, out, x } = this._polar(p);
    return up > this.open + 0.2 || out > deep + r || abs(x) > long / 2 + r ? null : up + asin(min(1, (r + under + 0.004) / out));
  }

  /** It would go to here: does it get there, with you in the way, or something else? */
  _onto(to) {
    const least = this._least();
    this.props = least > 0 && least >= to;
    return max(least, min(this.wedge, this.open), to);
  }

  // ---------- hands ----------

  /** Squeezing grip at its edge: take hold of it. */
  take(h) {
    if (!this.hung) return false;
    const { leaf, x } = this._polar(h.position), at = this._edge(leaf, x);
    if (h.position.distanceTo(at) > this.shape.reach) return false;
    h.fixture = { part: this, leaf, x, from: null, off: h.position.clone().sub(at), frames: 0 };
    h.loco.through = leaf.collider; // the hand moving it mustn't also bump into it
    return true;
  }

  letGo(h) {
    const { collider } = h.fixture.leaf;
    if (h.loco.through === collider) h.loco.through = null;
    h.loco.leaving = collider; // nor on its way off it
  }

  _mine() { return this.level.ctx.player.hands.filter((h) => h.fixture?.part === this); }

  /** Where a hand that has hold of it is drawn: on the edge of it. */
  showHand(h) { this._edge(h.fixture.leaf, h.fixture.x, h.shown).add(h.fixture.off); }

  /** The flat of a hand against it: it swings away from that, as far as it goes. True if it did. */
  _pushed(leaf, from, p, r, hand) {
    const { long, deep, thick, under, opens, heads } = this.shape;
    if (!(hand || heads) || this.level.ctx.player.watching) return false;
    const { up, out, x } = this._polar(p, leaf), above = sin(this._polar(from, leaf).up - this.open) > 0; // (which side of it the hand is on)
    if (abs(x) > long / 2 + r || out < 0.08 || out > deep + r || abs(up - this.open) > PI / 2) return false;
    const clear = (off) => asin(min(1, (r + off + AIR) / out));
    const to = above ? min(this.open, up - clear(thick)) : max(this.open, up + clear(under));
    if (above && to < 0 && this.open === 0) return false; // shut: you can lean on it
    this.falls = 0;
    this._swing(to);
    return to >= 0 && to <= opens; // further than that it doesn't go: it stops your hand
  }

  /** On a keyboard: F beside it opens it, or shuts it. */
  use(from) {
    const { near, stays, opens } = this.shape;
    if (!this.hung || from.distanceTo(this._middle()) > near) return false;
    this._swing(this.open > stays ? stays - 0.05 : opens);
    return true;
  }

  // ---------- every frame ----------

  /** Your own hands on it, its weight, and what somebody else is doing with it: that far open they have it (null: nobody has it). */
  _work(dt, others) {
    this.time += dt;
    const { opens, slips } = this.shape, mine = this._mine();
    for (const h of mine) {
      const { fixture } = h;
      if (fixture.frames++ === 0) continue; // (it's only now off whatever it was up against)
      const { up } = this._polar(h.position, fixture.leaf);
      fixture.from ??= up - this.open;
      this._swing(this.open + clamp(clamp(up - fixture.from, 0, opens) - this.open, -FAST * dt, FAST * dt));
      fixture.off.multiplyScalar(Math.exp(-14 * dt)); // the hand closes round it
      if (h.position.distanceTo(this._edge(fixture.leaf, fixture.x, _w)) > slips) this.level.releaseFixture(h);
    }
    this.props = false;
    if (mine.length) this.falls = 0;
    else if (others !== null) {
      this.falls = 0;
      this._swing(this._onto(this.open + clamp(others - this.open, -FAST * dt, FAST * dt)), false);
    } else if (this.time - this.moved > 0.1 - (this.falls > 0 ? 1 : 0)) this._fall(dt);
  }

  /** Its own weight: shut from less than some way up, and right over from more than that, if it's one that does. */
  _fall(dt) {
    const { opens, stays, heavy, over } = this.shape, shuts = this.open < stays;
    if (this.open === 0 || this.open === opens || !(shuts || over)) return;
    this.falls += heavy * dt * (over ? max(0.2, abs(cos(this.open))) : 1);
    const falls = this.open - this.falls * dt, to = shuts ? this._onto(falls) : min(opens, this.open + this.falls * dt);
    if (shuts && to > max(0, falls)) this.falls = 0; // (something's in the way)
    this._swing(to, this.time - this.moved < 1);
    if (to === 0 || to === opens) this.falls = 0;
  }

  /** A note by its edge while you have an empty hand near it, what grip will do: says(shut). Returns the hand, for whoever puts it up. */
  _noted(says) {
    const { player, renderer } = this.level.ctx, shut = this.open === 0;
    const by = this.hung && renderer?.xr?.isPresenting && !player.watching && (shut || this.open > this.shape.stays)
      ? player.hands.find((h) => { const { leaf, x } = this._polar(h.position); return !h.held && !h.fixture && h.position.distanceTo(this._edge(leaf, x, _w)) < SHOWS; }) : null;
    this.label.visible = !!by;
    const text = says(shut);
    if (by && text !== this.says) this.label.set([this.says = text]);
    return by;
  }

  /** What it is in the host's game: heeded only once it has been left alone here a while (it's for whoever joins later). */
  settle(open) { if (this.time - this.touched > 2 && abs(open - this.open) > 0.02) this._swing(open, false); }

  /** How far open you have it, for the others to see (null: you aren't moving it, and it isn't lying on you). */
  get mine() { return this.props || this.time - this.moved < 0.4 ? this.open : null; }
}
