// The chest freezer in the cellar, for the fish you don't need today: what's in it is still there in the
// morning. Lift its lid by the front edge (flap.js), put a fish in and let go of it. As many go in as fit on
// top of each other.
//
// It's a model (assets/props/freezer.json): origin on the floor under the middle of its back, its front towards +Z.
import * as THREE from 'three';
import { loadProp } from '../models.js';
import { KINDS } from '../game/fish.js';
import { Smoke } from '../game/smoke.js';
import { paintedPanel } from './common.js';
import { Flap } from './flap.js';

/** What the model is like (the same numbers as in its builder): the hollow in it, and its lid. */
export const CHEST = { long: 1.74, deep: 0.76, rim: 0.46, x: 0.815, z: [0.075, 0.7], floor: 0.1 };
export const HINGE = [0.46, 0.072];     // its lid's: how high, and how far out from the wall
export const OPENS = 1.48;            // radians the lid goes up, till it's against the wall
export const STAYS = 1.0;             // from here on it stays up by itself
const LID = {
  long: CHEST.long, deep: 0.703, thick: 0.07, under: 0.016, edge: [0.03, 0.728], reach: 0.13, slips: 0.3, opens: OPENS, stays: STAYS, heavy: 7, near: 1.6,
  sounds: { open: 'freezer_open', shut: 'freezer_shut', creak: 'freezer_creak', every: 0.6 },
};
const FULL = CHEST.rim - 0.03;        // nothing sticks out higher than this
const LIT = 0.27;                     // its light comes from this far under the lid
const SETTLES = 1.6;                  // metres a second: what was on top comes down once you've taken out what was under it

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion();
const { max, sin, cos, hypot, abs, PI } = Math;
const { clamp, smoothstep } = THREE.MathUtils;

export class Freezer extends Flap {
  /** at: on the floor against the wall behind it. yaw: which way its front is (0: +Z). */
  constructor(level, at, yaw) {
    const frame = new THREE.Matrix4().makeRotationY(yaw).setPosition(at);
    super(level, [frame.clone().multiply(new THREE.Matrix4().makeTranslation(0, ...HINGE))], LID);
    this.at = at;
    this.yaw = yaw;
    this.frame = frame;
    this.inverse = frame.clone().invert();
    this.middle = this.world(0, CHEST.rim / 2, CHEST.deep / 2);
    this.inside = { keeps: true, take: (fish, mine) => this._lay(fish, mine) }; // (see Places in game/fish.js)
    this.loud = 0;
    this.glow = 0;       // how much of the light in it there is to see, 0 to 1
    this.lightPos = this.world(0, CHEST.rim, CHEST.deep / 2);
    this.parts = null;
    // About its size till the model is there. (The monsters' way round the cellar is worked out before that.)
    this.rough = level.solidBox([CHEST.long, CHEST.rim + LID.thick, CHEST.deep], this.frame.clone().multiply(new THREE.Matrix4().makeTranslation(0, (CHEST.rim + LID.thick) / 2, CHEST.deep / 2)));
    this.cold = new Smoke(level.group, this.world(0, CHEST.rim - 0.06, CHEST.z[1] - 0.12), { color: 0xaebcc4, size: 0.55, rise: -0.09, drift: [0.17 * sin(yaw), 0.17 * cos(yaw)], thick: 0.2, lasts: 2.6 });
    this.label.rotation.y = yaw;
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
    NoteSpot.add(this._note());
    this.bulb = Bulb.material;
    this.pilot = Pilot.material;
    this.parts = parts;
    this.hang([{ node: Lid, geometry: Lid.geometry }], 'freezer');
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

  _place() {
    super._place();
    if (this.parts) this.lightPos.set(0, -LIT, LID.deep / 2).applyMatrix4(this.parts.Lid.matrixWorld);
  }

  _propped(p, r) {
    const { x, y, z } = this.local(p);
    if (abs(x) > CHEST.long / 2 || z < HINGE[1] || z > CHEST.deep + r || y < CHEST.floor || y > HINGE[0] + 1) return null;
    const up = super._propped(p, r);
    return up === null ? null : max(0.24, up); // (your arm comes in over the edge)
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
    const { player, sfx } = this.level.ctx;
    this._work(dt, others);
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

  /** A note by the edge of the lid while you have an empty hand near it. */
  _hint() {
    const by = this._noted((shut) => (shut ? 'Grip: lift the lid' : 'Grip: pull it shut'));
    if (!by) return;
    const { leaf, x } = this._polar(by.position), at = this.local(this._edge(leaf, clamp(x, -0.6, 0.6), _w), this.label.position);
    at.y += this.open === 0 ? 0.13 : -0.15;
    at.z += 0.05;
    at.applyMatrix4(this.frame);
  }
}
