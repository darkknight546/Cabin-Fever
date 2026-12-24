// The chest freezer in the cellar, for the fish you don't need today: what's in it is still there in the
// morning. Take hold of its lid anywhere along the front edge and lift. Past a certain point it stays up by
// itself, below that it falls shut again (never on your hands). Then put a fish in and let go of it. As
// many go in as fit on top of each other.
//
// It's a model (assets/props/freezer.json): origin on the floor under the middle of its back, its front towards +Z.
import * as THREE from 'three';
import { Skin, SkinCollider } from '../collision.js';
import { loadProp } from '../models.js';
import { KINDS } from '../game/fish.js';
import { Smoke } from '../game/smoke.js';
import { textPanel, paintedPanel } from './common.js';

/** What the model is like (the same numbers as in its builder): the hollow in it, and its lid. */
export const CHEST = { long: 1.74, deep: 0.76, rim: 0.46, x: 0.815, z: [0.075, 0.7], floor: 0.1 };
export const HINGE = [0.46, 0.072];     // its lid's: how high, and how far out from the wall
const LID = { deep: 0.703, thick: 0.07, under: 0.016 };
const EDGE = [0.03, LID.deep + 0.025]; // where your hand has hold of it, from the hinge: up, and out
export const OPENS = 1.48;            // radians the lid goes up, till it's against the wall
export const STAYS = 1.0;             // from here on it stays up by itself
const REACH = 0.13, SHOWS = 0.4;      // a hand this near its front edge takes hold of it, and this near there's a note
const SLIPS = 0.3;                    // this far from it, it has lost it
const FAST = 7;                       // radians a second it can be swung
const HEAVY = 7;                      // how it falls: radians a second, every second
const AIR = 0.007;                    // ...and it keeps this far off a hand that pushes it
const FULL = CHEST.rim - 0.03;        // nothing sticks out higher than this
const LIT = 0.27;                     // its light comes from this far under the lid
const SETTLES = 1.6;                  // metres a second: what was on top comes down once you've taken out what was under it

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion();
const { min, max, sin, cos, asin, atan2, hypot, abs, floor, PI } = Math;
const { clamp, smoothstep } = THREE.MathUtils;

export class Freezer {
  /** at: on the floor against the wall behind it. yaw: which way its front is (0: +Z). */
  constructor(level, at, yaw) {
    this.level = level;
    this.at = at;
    this.yaw = yaw;
    this.frame = new THREE.Matrix4().makeRotationY(yaw).setPosition(at);
    this.inverse = this.frame.clone().invert();
    this.middle = this.world(0, CHEST.rim / 2, CHEST.deep / 2);
    this.inside = { keeps: true, take: (fish, mine) => this._lay(fish, mine) }; // (see Places in game/fish.js)
    this.open = 0;       // radians
    this.falls = 0;      // how fast it's coming down by itself, radians a second
    this.time = 0;
    this.loud = 0;
    this.glow = 0;       // how much of the light in it there is to see, 0 to 1
    this.lightPos = this.world(0, CHEST.rim, CHEST.deep / 2);
    this.moved = -9;     // when somebody here last moved the lid
    this.touched = -9;   // ...or anybody
    this.parts = null;
    // About its size till the model is there. (The monsters' way round the cellar is worked out before that.)
    this.rough = level.solidBox([CHEST.long, CHEST.rim + LID.thick, CHEST.deep], this.frame.clone().multiply(new THREE.Matrix4().makeTranslation(0, (CHEST.rim + LID.thick) / 2, CHEST.deep / 2)));
    this.cold = new Smoke(level.group, this.world(0, CHEST.rim - 0.06, CHEST.z[1] - 0.12), { color: 0xaebcc4, size: 0.55, rise: -0.09, drift: [0.17 * sin(yaw), 0.17 * cos(yaw)], thick: 0.2, lasts: 2.6 });
    this.label = textPanel(0.34, 0.055, { px: 430, bg: 'rgba(8,7,6,0.78)', fg: '#efe4cc', font: 'bold 30px system-ui, sans-serif' });
    this.label.rotation.y = yaw;
    this.says = '';
    this.label.visible = false;
    level.group.add(this.label);
    loadProp('freezer').then(({ root, parts }) => { if (!level.gone) this._dress(root, parts); });
  }

  /** From the model's own space into the world, and back. */
  world(x, y, z) { return new THREE.Vector3(x, y, z).applyMatrix4(this.frame); }
  local(p, out = _v) { return out.copy(p).applyMatrix4(this.inverse); }

  /** Its model has arrived. */
  _dress(root, parts) {
    const { level } = this, { Chest, Lid, Bulb, Pilot, NoteSpot } = parts;
    root.applyMatrix4(this.frame);
    level.group.add(root);
    root.updateMatrixWorld(true);
    level.removeCollider(this.rough);
    level.solidGeometry(Chest.geometry, { matrix: Chest.matrixWorld, owner: 'freezer', thin: true });
    this.collider = level.addCollider(new SkinCollider(new Skin().setGeometry(Lid.geometry), Lid.matrixWorld, 'freezer'));
    this.collider.blocksSight = false;
    this.collider.yieldTo = (from, to, r, hand) => this._pushed(from, to, r, hand);
    NoteSpot.add(this._note());
    this.bulb = Bulb.material;
    this.pilot = Pilot.material;
    this.parts = parts;
    this._place();
  }

  /** What whoever lived here had to remember, pinned to the front of it. */
  _note() {
    const note = paintedPanel(0.2, 0.17, (g, W, H) => {
      g.fillStyle = '#c4b88f'; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(70,45,20,0.28)'; g.fillRect(0, 0, W, H * 0.1); g.fillRect(0, H * 0.88, W, H * 0.12);
      g.fillStyle = '#23130f'; g.textAlign = 'center';
      const write = (text, size, y) => { g.font = `bold ${Math.round(H * size)}px "Segoe Print", "Comic Sans MS", cursive`; g.fillText(text, W / 2, H * y, W * 0.92); };
      write('ONE FISH A DAY', 0.15, 0.24);
      write('on the stone, up the rope.', 0.105, 0.42);
      write('If it comes back EMPTY', 0.105, 0.6);
      write('they sleep.', 0.15, 0.8);
    }, { px: 256 });
    note.rotation.z = 0.05;
    return note;
  }

  // ---------- the lid ----------

  /** Where a point is round the hinge, seen from its side: how far up (0: along the shut lid), and how far from it. */
  _polar(p) {
    const q = this.local(p), y = q.y - HINGE[0], z = q.z - HINGE[1];
    return { up: atan2(y, z), out: hypot(y, z), x: q.x };
  }

  /** The spot on its front edge that's nearest to a hand: that far along, as open as it is now. */
  _edge(x, out = new THREE.Vector3()) {
    const [y, z] = EDGE, c = cos(this.open), s = sin(this.open);
    return out.set(clamp(x, 0.08 - CHEST.long / 2, CHEST.long / 2 - 0.08), HINGE[0] + y * c + z * s, HINGE[1] + z * c - y * s).applyMatrix4(this.frame);
  }

  _place() {
    if (!this.parts) return;
    const { Lid } = this.parts;
    Lid.rotation.x = -this.open;
    Lid.updateWorldMatrix(false, true);
    this.collider.place(Lid.matrixWorld);
    this.lightPos.set(0, -LIT, LID.deep / 2).applyMatrix4(Lid.matrixWorld);
  }

  /** The lid, to here. mine: it's your own doing (one of your hands, or it falling where you let go of it). */
  _swing(to, mine = true) {
    const { sfx } = this.level.ctx, was = this.open;
    to = clamp(to, 0, OPENS);
    if (mine) this.moved = this.time;
    this.touched = this.time;
    if (abs(to - was) < 1e-5) return;
    this.open = to;
    if (was === 0) sfx.play('freezer_open', this._edge(0, _w), { volume: 0.8 });
    else if (to === 0) sfx.play('freezer_shut', this._edge(0, _w), { volume: clamp(0.45 + this.falls / 6, 0.45, 1) });
    else if (floor(to / 0.6) !== floor(was / 0.6)) sfx.play('freezer_creak', this._edge(0, _w), { volume: 0.35, rate: 0.9 + 0.2 * Math.random() });
    this._place();
  }

  /** As far as it can come down with your own hands (but for the one that has it) and your head in the way. */
  _least() {
    const { player } = this.level.ctx;
    let least = 0;
    const under = (p, r) => {
      const { x, y, z } = this.local(p);
      if (abs(x) > CHEST.long / 2 || z < HINGE[1] || z > CHEST.deep + r || y < CHEST.floor || y > HINGE[0] + 1) return;
      const out = hypot(y - HINGE[0], z - HINGE[1]), up = atan2(y - HINGE[0], z - HINGE[1]);
      if (up > this.open + 0.2) return; // it's over it
      least = max(least, 0.24, up + asin(min(1, (r + 0.02) / out))); // (your arm comes in over the edge)
    };
    for (const h of player.hands) if (h.fixture?.part !== this) under(h.position, 0.05);
    if (!player.watching) under(player.headPos, 0.15);
    return min(least, this.open);
  }

  // ---------- hands ----------

  /** Squeezing grip at its front edge: take hold of it. */
  take(h) {
    if (!this.parts) return false;
    const at = this._edge(this.local(h.position).x);
    if (h.position.distanceTo(at) > REACH) return false;
    h.fixture = { part: this, x: this.local(h.position).x, from: null, off: h.position.clone().sub(at), frames: 0 };
    h.loco.through = this.collider; // the hand moving it mustn't also bump into it
    return true;
  }

  letGo(h) {
    if (h.loco.through === this.collider) h.loco.through = null;
    h.loco.leaving = this.collider; // nor on its way off it
  }

  _mine() { return this.level.ctx.player.hands.filter((h) => h.fixture?.part === this); }

  /** Where a hand that has hold of it is drawn: on the edge of it. */
  showHand(h) { this._edge(h.fixture.x, h.shown).add(h.fixture.off); }

  /** The flat of a hand against it: it swings away from that, as far as it goes. True if it did. */
  _pushed(from, p, r, hand) {
    if (!hand || this.level.ctx.player.watching) return false;
    const { up, out, x } = this._polar(p), above = sin(this._polar(from).up - this.open) > 0; // (which side of it the hand is on)
    if (abs(x) > CHEST.long / 2 + r || out < 0.08 || out > LID.deep + r || abs(up - this.open) > PI / 2) return false;
    const clear = (thick) => asin(min(1, (r + thick + AIR) / out)); // (right clear of it, or a hand drawing it shut from behind goes through it: _hooked in locomotion.js)
    const to = above ? min(this.open, up - clear(LID.thick)) : max(this.open, up + clear(LID.under));
    if (above && to < 0 && this.open === 0) return false; // shut: you can lean on it
    this.falls = 0;
    this._swing(to);
    return to >= 0 && to <= OPENS; // further than that it doesn't go: it stops your hand
  }

  /** On a keyboard: F beside it opens it, or shuts it. */
  use(from) {
    if (!this.parts || from.distanceTo(this.middle) > 1.5) return false;
    this._swing(this.open > STAYS ? STAYS - 0.05 : OPENS);
    return true;
  }

  // ---------- fish ----------

  /** Is this in the hollow of it (or no more than `over` above that)? */
  holds(p, over = 0) {
    const { x, y, z } = this.local(p);
    return abs(x) < CHEST.x + 0.05 && z > CHEST.z[0] - 0.05 && z < CHEST.z[1] + 0.05 && y > CHEST.floor - 0.05 && y < CHEST.rim + over;
  }

  /** How much room a fish takes up in there, lying down along it: half its length, half its width, and how high it is. */
  _size(fish) {
    const { size: [w, h, l], flat } = KINDS[fish.species], k = fish.restHeight * 2 / (flat ? h : w);
    return { l: l * k / 2, w: (flat ? w : h) * k / 2, t: fish.restHeight * 2 };
  }

  /** How high the pile is where this would lie: [the top of what's under it]. among: what else is in there. */
  _under(x, z, { l, w }, among) {
    let top = CHEST.floor;
    for (const f of among) {
      const at = this.local(f.object.position, _w), s = this._size(f);
      if (abs(at.x - x) < (l + s.l) * 0.9 && abs(at.z - z) < (w + s.w) * 0.8) top = max(top, at.y + s.t / 2);
    }
    return top;
  }

  /** Somebody lets go of a fish. Over the open freezer? Then it goes in. */
  _lay(fish, mine) {
    const { ctx } = this.level, keys = mine && !ctx.renderer?.xr?.isPresenting && ctx.player.headPos.distanceTo(this.middle) < 1.6;
    if (this.open < 0.35 || !(this.holds(fish.object.position, 0.35) || keys)) return false;
    const s = this._size(fish), rest = this.level.fish.all.filter((f) => f !== fish && f.place === this.inside);
    const p = this.local(fish.object.position, new THREE.Vector3()), nose = _w.set(0, 0, -1).applyQuaternion(fish.object.quaternion).transformDirection(this.inverse);
    const X = max(0, CHEST.x - s.l), Z = [CHEST.z[0] + s.w, CHEST.z[1] - s.w].sort((a, b) => a - b), x = clamp(p.x, -X, X), z = clamp(p.z, ...Z);
    // Where it is, if there's room for it; else wherever it lies lowest, not too far from there.
    let best = null, least = Infinity;
    for (const tx of [x, -X, 0, X]) for (const tz of [z, Z[0], (Z[0] + Z[1]) / 2, Z[1]]) {
      const under = this._under(tx, tz, s, rest), cost = under * 4 + hypot(tx - x, tz - z);
      if (under + s.t <= FULL && cost < least) { best = { x: tx, z: tz, under }; least = cost; }
    }
    if (!best) { // full: it goes down in front of it
      fish.object.position.copy(this.world(clamp(p.x, -CHEST.x, CHEST.x), CHEST.rim, CHEST.deep + 0.25));
      return false;
    }
    fish.layAt(this.world(best.x, best.under, best.z), this.yaw + (nose.x < 0 ? PI / 2 : -PI / 2) + clamp(nose.z, -0.3, 0.3) * 0.5 * (nose.x < 0 ? 1 : -1));
    return true;
  }

  /** What's in it: out of sight and out of reach while it's shut, and piled up on what's under it. */
  _pile(dt) {
    const { level } = this, hosting = !level.mirror, inside = [];
    for (const f of level.fish.all) {
      const here = f.caught && !f.heldBy && this.holds(f.object.position);
      f.shut = here && this.open < 0.12;
      if (f.body) f.body.visible = !(here && this.open < 0.02);
      if (!here || !hosting) continue;
      if (f.resting) f.place ??= this.inside; // (it was somebody else's game when it was put in)
      if (f.place === this.inside) inside.push(f);
    }
    inside.sort((a, b) => a.object.position.y - b.object.position.y).forEach((f, i) => {
      const p = this.local(f.object.position, new THREE.Vector3()), s = this._size(f), y = this._under(p.x, p.z, s, inside.slice(0, i)) + s.t / 2;
      f.resting = true;
      f.velocity.set(0, 0, 0);
      if (p.y > y + 1e-4) f.object.position.y = max(p.y - SETTLES * dt, y) + this.at.y;
    });
  }

  // ---------- every frame ----------

  /** Whoever's game it is. others: how far open somebody else has it just now, on their headset (null: nobody). on: is there power? */
  update(dt, others = null, on = true) {
    this.time += dt;
    const { player, sfx } = this.level.ctx, mine = this._mine();
    for (const h of mine) {
      if (h.fixture.frames++ === 0) continue; // (it's only now off whatever it was up against)
      h.fixture.from ??= this._polar(h.position).up - this.open;
      this._swing(this.open + clamp(clamp(this._polar(h.position).up - h.fixture.from, 0, OPENS) - this.open, -FAST * dt, FAST * dt));
      h.fixture.off.multiplyScalar(Math.exp(-14 * dt)); // the hand closes round it
      if (h.position.distanceTo(this._edge(h.fixture.x, _w)) > SLIPS) this.level.releaseFixture(h);
    }
    if (mine.length) this.falls = 0;
    else if (others !== null) {
      this.falls = 0;
      this._swing(max(this._least(), this.open + clamp(others - this.open, -FAST * dt, FAST * dt)), false);
    } else if (this.open > 0 && this.open < STAYS && this.time - this.moved > 0.1 - (this.falls > 0 ? 1 : 0)) {
      this.falls += HEAVY * dt;
      const least = this._least(), to = max(least, this.open - this.falls * dt);
      if (to <= least) { if (least > 0) this.falls = 0; }
      this._swing(to, this.time - this.moved < 1);
      if (to === 0) this.falls = 0;
    }

    this._pile(dt);
    const eye = player.headPos, near = eye.distanceTo(this.middle), up = this.open / OPENS;
    this.glow = on ? smoothstep(this.open, 0.1, 0.6) : 0;
    if (this.parts) {
      this.bulb.emissive?.setRGB(0.8, 0.95, 1).multiplyScalar(on && this.open > 0.05 ? 0.9 : 0);
      this.pilot.emissiveIntensity = on ? 1 : 0;
    }
    this.cold.update(dt, eye, near < 6 ? smoothstep(up, 0.15, 0.6) : 0);
    // Its hum: from upstairs you only hear it through the floor.
    const loud = on ? (0.5 + 0.35 * up) * (eye.y < 0 ? 1 : 0.4) : 0;
    if (abs(loud - this.loud) > 0.04) { this.loud = loud; sfx.loop('freezer', loud, on ? 1.2 : 0.4, this.middle); }
    this._hint();
  }

  /** A note by the edge of the lid while you have an empty hand near it: what grip will do. */
  _hint() {
    const { player, renderer } = this.level.ctx, shut = this.open === 0, says = shut ? 'Grip: lift the lid' : 'Grip: pull it shut';
    const by = this.parts && renderer?.xr?.isPresenting && !player.watching && (shut || this.open > STAYS)
      ? player.hands.find((h) => !h.held && !h.fixture && h.position.distanceTo(this._edge(this.local(h.position).x, _w)) < SHOWS) : null;
    this.label.visible = !!by;
    if (!by) return;
    if (says !== this.says) this.label.set([this.says = says]);
    const { x } = this.local(by.position), at = this.local(this._edge(clamp(x, -0.6, 0.6), _w), this.label.position);
    at.y += shut ? 0.13 : -0.15;
    at.z += 0.05;
    at.applyMatrix4(this.frame);
  }

  /** What it is in the host's game: heeded only once it has been left alone here a while (it's for whoever joins later). */
  settle(open) { if (this.time - this.touched > 2 && abs(open - this.open) > 0.02) this._swing(open, false); }

  /** How far open you have it, for the others to see (null: you aren't moving it). */
  get mine() { return this.time - this.moved < 0.4 ? this.open : null; }
}
