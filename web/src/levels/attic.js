// The attic: a small, low room in the middle under the ridge, boarded off from the rest of the roof. The way up
// into it is a trapdoor over the stone in the middle of the cabin that you wouldn't notice: its two leaves are
// boards of the ceiling, cut where those end anyway, and the rope of the pulley goes up between them (pulley.js).
//
// From below you push it up, with your hands or your head: more than upright, it falls open. It's never left open for long.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { Batch, box, projectUV, xform, solids } from './build.js';
import { ATTIC, HATCH, CEILING, H, PITCH, plate, underY } from './cabin-build.js';
import { Flap } from './flap.js';

const HINGE = H + HATCH.thick;       // how high its hinges are: the leaves lie down flat on the boards beside them
const MIDDLE = (HATCH.z0 + HATCH.z1) / 2;
const LEAF = {
  long: 1.46, deep: HATCH.x, thick: 0.012, under: HATCH.thick, edge: [-0.02, HATCH.x], reach: 0.13, slips: 0.3, opens: 3.1, stays: Math.PI / 2, over: true, heavy: 9, near: 0, heads: true,
  sounds: { open: 'hatch_open', shut: 'hatch_shut', creak: 'hatch_creak', every: 0.7, over: 'hatch_slam' },
};
const BODY = 0.6;       // from your eyes down to where you end
const LEFT = 9;         // seconds it stays open with nobody near
const NEAR = 3;         // metres from it that you're near
const CREEPS = 0.9;     // radians a second that it shuts at then
const FLUNG = 24;       // ...and that it goes up at, thrown open from above

const _v = new THREE.Vector3(), _w = new THREE.Vector3();
const { min, max, cos, acos, atan2, abs, PI } = Math;

/** Is this in the attic (or `spare` metres round it), seen from above? */
const under = (x, z, spare = 0) => abs(x) < ATTIC.x + spare && abs(z) < ATTIC.z + spare;
const inPit = (x, z) => x > HATCH.pit[0] && x < HATCH.pit[1] && z > HATCH.pit[2] && z < HATCH.pit[3];
/** Is it right over the opening? */
export const overHatch = (x, z) => HATCH.leaves.flat().some(([x0, x1, z0, z1]) => x > x0 && x < x1 && z > z0 && z < z1);

export class Attic {
  constructor(level) {
    this.level = level;
    this.group = new THREE.Group(); // everything in it: there's no seeing any of it from outside
    this.group.visible = false;
    level.group.add(this.group);
    const b = new Batch();
    this._room(b);
    this.hatch = new Hatch(this);
    b.build(this.group, level.mats);
  }

  /** How high its floor is here for something that's this high up, or null: that isn't in the attic, or it's over the open trapdoor. */
  groundAt(x, z, y) {
    if (y < H || !under(x, z)) return null;
    if (!inPit(x, z)) return ATTIC.floor;
    return this.hatch.open > 0.9 && overHatch(x, z) ? null : HINGE;
  }

  /** Is somebody with their eyes here up in it? */
  holds(eye) { return eye.y > HINGE && under(eye.x, eye.z, 0.1); }

  /** Every frame, whoever's game it is. */
  update() {
    const { hatch } = this, eye = this.level.ctx.player.headPos;
    this.group.visible = hatch.open > 0 || eye.y > HINGE - 0.2;
  }

  _room(b) {
    const { level } = this, { x, z, floor } = ATTIC, S = solids(b, level), low = underY(z), top = underY(0);
    // Boards upright all round: a gable at each end, and a low wall on either side where the roof comes down.
    for (const s of [-1, 1]) {
      const end = new THREE.Shape([[-z, floor], [z, floor], [z, low], [0, top], [-z, low]].map(([u, y]) => new THREE.Vector2(u, y)));
      const g = new THREE.ExtrudeGeometry(end, { depth: 0.03, bevelEnabled: false }).rotateY(PI / 2).translate(s > 0 ? x : -x - 0.03, 0, 0);
      b.add('boards', projectUV(g, 1.2), null, 0.42);
      level.solidBox([0.06, top - floor, 2 * z], xform([s * (x + 0.03), (top + floor) / 2, 0]));
      b.add('boards', projectUV(box(2 * x, low - floor, 0.03, 1.2).translate(0, (low + floor) / 2, s * (z + 0.015)), 1.2), null, 0.4);
      level.solidBox([2 * x, low - floor + 0.1, 0.06], xform([0, (low + floor) / 2 + 0.05, s * (z + 0.03)]));
    }
    // The rafters under the roof, up to a beam along the ridge.
    const wood = { thin: true };
    for (const s of [-1, 1]) for (const rx of [-1.62, -0.86, 0.1, 0.86, 1.62]) {
      const long = z / cos(PITCH), at = [rx, (low + top) / 2 - 0.06 * cos(PITCH), s * (z / 2 - 0.06 * Math.sin(PITCH))];
      S.box('log', [0.07, 0.12, long], xform(at, [s * PITCH, 0, 0]), 0.45, 1, wood);
    }
    S.box('log', [2 * x, 0.16, 0.09], xform([0, top - 0.1, 0]), 0.42, 1, wood);
  }
}

/** The trapdoor itself. */
class Hatch extends Flap {
  constructor(attic) {
    const { level } = attic;
    super(level, [-1, 1].map((s) => new THREE.Matrix4().makeRotationY(-s * PI / 2).setPosition(s * HATCH.x, HINGE, MIDDLE)), LEAF);
    this.attic = attic;
    this.left = 0;       // seconds that nobody has been near it
    this.shuts = false;  // it's shutting by itself
    this.flung = false;  // something up there is throwing it open
    this.was = 0;        // how far open it was a frame ago
    this.hang(HATCH.leaves.map((boards, i) => {
      const { inverse } = this.leaves[i], pivot = new THREE.Group(), node = new THREE.Group(), b = new Batch(), iron = new Batch(), solid = [];
      for (const at of boards) {
        const g = plate(at, H, HINGE);
        b.add('boards', g, inverse, CEILING);
        solid.push(g.clone().applyMatrix4(inverse));
      }
      // On top two iron straps hold its boards together, on a pin each at the hinge.
      for (const x of [-0.36, 0.3]) {
        iron.add('paint', box(0.045, 0.006, 0.34, 1), xform([x, 0.003, 0.19]), 0x2b2623);
        iron.add('paint', new THREE.CylinderGeometry(0.009, 0.009, 0.075, 6).rotateZ(PI / 2), xform([x, 0.004, 0.008]), 0x1d1a18);
        for (const z of [0.09, 0.31]) iron.add('paint', new THREE.CylinderGeometry(0.008, 0.009, 0.005, 6), xform([x, 0.008, z]), 0x46403b);
      }
      b.build(node, level.mats);
      iron.build(node, level.mats);
      this.leaves[i].iron = node.children.at(-1);
      pivot.applyMatrix4(this.leaves[i].frame);
      pivot.add(node);
      level.group.add(pivot);
      return { node, geometry: merged(solid) };
    }), 'hatch');
  }

  _place() {
    super._place();
    const gap = HATCH.x * (1 - max(0, cos(this.open)));
    PS1.uniforms.uHatch.value.set(...(gap > 0.004 ? [-gap, gap, HATCH.z0, HATCH.z1] : [0, 0, 0, 0]));
    for (const { iron } of this.leaves) iron.visible = this.open > 0 || this.level.ctx.player.headPos.y > H;
  }

  /** What's through it keeps it from falling right shut: you, or an arm of yours. */
  _least() {
    const { player } = this.level.ctx, head = player.headPos, { deep } = LEAF;
    let least = super._least();
    // Something upright in the opening, so thick, that comes up this far past the hinges.
    const through = (p, r, up) => {
      const out = deep - abs(p.x) - r;
      if (out > deep || abs(p.x) > deep + r || p.z < HATCH.z0 - r || p.z > HATCH.z1 + r) return;
      least = max(least, out <= 0 ? PI / 2 : min(acos(min(1, out / deep)), atan2(up, out)));
    };
    if (player.watching) return least;
    if (head.y > HINGE && head.y - BODY < HINGE) through(head, 0.15, head.y - HINGE + 0.15);
    for (const h of player.hands) {
      const high = h.position.y - HINGE, k = (head.y - HINGE) / (head.y - h.position.y);
      if (h.fixture?.part !== this && high * (head.y - HINGE) < 0) through(_v.copy(head).lerp(h.position, k), 0.045, max(high, head.y - HINGE));
    }
    return min(least, this.open);
  }

  /** On a keyboard: F under it, looking up, opens it and then takes you up; F over it, looking down, down again. */
  use(from) {
    const { player } = this.level.ctx, up = from.y > HINGE, over = abs(from.x) < 1.1 && abs(from.z - MIDDLE) < 1.2;
    if (!over || (up ? player.headDir.y > -0.5 : player.headDir.y < 0.5)) return false;
    if (this.open < LEAF.stays) this._swing(LEAF.opens);
    else player.teleport(up ? _w.set(0.55, 0.05, 0.75) : _w.set(1.3, ATTIC.floor, 0));
    return true;
  }

  /** Something up there throws it open. (Everybody's game does that by itself.) */
  fling() { this.flung = true; this.shuts = false; }

  /** others: how far open somebody else has it just now (null: nobody has). */
  update(dt, others = null) {
    const { level } = this;
    this.wedge = level.pulley?.leans ?? 0; // (what's on the rope pushes it up, and keeps it up: pulley.js)
    if (this.wedge > this.open) { this.falls = 0; this._swing(this.wedge, false); }
    if (this.flung) {
      this.time += dt;
      this._swing(this.open + FLUNG * dt, false);
      this.flung = this.open < LEAF.opens;
    } else if (this.shuts) {
      this.time += dt;
      this._swing(this._onto(this.open - CREEPS * dt), false);
      if (this.open === 0 || this.props || this.wedge || others !== null || this._mine().length) this.shuts = false;
    } else this._work(dt, others);
    // With nobody near, after a while it goes back to how it was.
    const heads = level.ctx.net?.allHeads() ?? [{ pos: level.ctx.player.headPos }];
    this.left = this.open > 0 && !level.spiders.holds && !heads.some(({ pos }) => Math.hypot(pos.x, pos.z - MIDDLE) < NEAR) ? this.left + dt : 0; // (while they're down here it stays open)
    if (this.left > LEFT) { this.shuts = true; this.left = 0; }
    if (this.open !== this.was) this._drop();
    this.was = this.open;
    this._hint();
    this.attic.update();
  }

  /** What lay on it goes down with it. (Not a fish on its way up through it: that has its place on the tray.) */
  _drop() {
    if (this.level.mirror) return;
    for (const it of this.level.items) {
      const p = it.object.position;
      if (it.resting && !it.heldBy && !it.slot && !it.place && p.y > H && p.y < HINGE + 0.3 && overHatch(p.x, p.z)) it.resting = false;
    }
  }

  /** A note under it (or over it) while you have an empty hand right by it. */
  _hint() {
    const by = this._noted((shut) => (shut ? (this.level.ctx.player.headPos.y > HINGE ? 'Grip: lift it' : 'It gives: push it up') : 'Grip: pull it shut'));
    if (!by) return;
    const { player } = this.level.ctx, { leaf, x } = this._polar(by.position), at = this._edge(leaf, x, this.label.position);
    at.y += player.headPos.y > HINGE ? 0.16 : -0.12;
    this.label.rotation.y = atan2(player.headPos.x - at.x, player.headPos.z - at.z);
  }
}

/** Shapes that are solid together. */
function merged(shapes) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(shapes.flatMap((s) => [...s.attributes.position.array]), 3));
  return g;
}
