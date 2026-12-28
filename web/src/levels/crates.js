// Supply crates out in the woods: four planks in each, for whoever goes looking by day, and a fishing rod in every
// second one.
//
// They stand somewhere else every time you set out for the cabin, each with a rag on a stick to show
// where it is. Take hold of a lid by its front edge (or give it a knock with the hammer) and it swings
// open, and stays that way. In the morning whatever broke of its planks in the night lies in there
// again, whole, under a shut lid.
import * as THREE from 'three';
import { Skin, SkinCollider } from '../collision.js';
import { loadProp } from '../models.js';
import { Board } from '../game/items.js';
import { textPanel } from './common.js';
import { seeded } from './build.js';
import { distanceToPath } from './forest-layout.js';
import { GENERATOR, WOODS } from './generator.js';
import { inTheLake } from './lake-layout.js';

export const CRATES = 8, PLANKS = 4;
const LONG = 1.34, LIP = 0.41, FRONT = -0.26; // the front edge of a shut lid: how long, how high, and where (a crate's front is -Z)
const OPEN = 1.9;      // radians a lid swings back
const GLADES = 40;     // spots looked at for each crate, to find an open one
const SWINGS = 0.8;    // seconds that takes
const REACH = 0.15;    // a hand this near to a lid's front edge can lift it
const SHOWS = 0.45;    // ...and this near, there's a note that says so
const TAU = Math.PI * 2;

// A rod in a crate lies along it on its side, on the planks: the handle at the left end or at the right one.
const ON_TOP = Object.fromEntries([-1, 1].map((way) => [way, new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, way), new THREE.Vector3(way, 0, 0)).setPosition(way * 0.386, 0.256, 0)]));

const _v = new THREE.Vector3();
const _line = new THREE.Line3();

/**
 * Where the crates stand: [{x, z, yaw}, ...], one in each direction from the cabin, by turns nearer
 * and further out, and off the trails. Each is in the most open spot found thereabouts (no pine hangs
 * over it) and turned roughly towards the cabin, so its rag and its orange front show from a way off.
 * The same seed always gives the same places, so everyone in a room finds the same ones.
 */
export function placeCrates(forest, seed) {
  const rnd = seeded(seed + 0.61), { kinds } = forest.layout, out = [];
  const bushes = [...kinds.bush_a || [], ...kinds.bush_b || []], low = [...kinds.grass_tuft || [], ...kinds.fern_a || [], ...kinds.fern_b || []];
  const near = (list, { x, z }, r) => list.some((o) => Math.abs(o.x - x) < r && Math.hypot(o.x - x, o.z - z) < r);
  for (let i = 0; i < CRATES; i++) {
    const spots = [];
    for (let k = 0; k < GLADES; k++) {
      const a = (i + 0.12 + rnd() * 0.76) / CRATES * TAU, d = i % 2 ? 38 + rnd() * 26 : 19 + rnd() * 15;
      const x = Math.cos(a) * d, z = Math.sin(a) * d, yaw = Math.atan2(x, z) + (rnd() - 0.5) * 1.4;
      if (forest.around(x, z, 1.15).length || inTheLake(x, z, 2) || WOODS.paths.some((p) => distanceToPath(p.points, x, z) < p.width + 1.4) || Math.hypot(x - GENERATOR.x, z - GENERATOR.z) < 7) continue;
      let room = 6;
      for (const t of forest.trees) if (Math.abs(t.x - x) < room) room = Math.min(room, Math.hypot(t.x - x, t.z - z));
      spots.push({ x, z, yaw, room });
    }
    spots.sort((p, q) => q.room - p.room);
    const at = spots.find((s) => !near(bushes, s, 1.7) && !near(low, s, 0.9)) || spots.find((s) => !near(bushes, s, 1.7)) || spots[0];
    if (at) out.push({ x: at.x, z: at.z, yaw: at.yaw });
  }
  return out;
}

export class Crates {
  /** level: {group, forest, ctx, addCollider}. Its planks go into `items`, like all the others. (The rods: see hold.) */
  constructor(level, seed, items) {
    this.level = level;
    this.list = placeCrates(level.forest, seed).map(({ x, z, yaw }) => {
      for (const u of [-0.33, 0.33]) level.forest.block(x + Math.cos(yaw) * u, z - Math.sin(yaw) * u, 0.38);
      const group = new THREE.Group();
      group.position.set(x, 0, z);
      group.rotation.y = yaw;
      group.updateMatrixWorld();
      level.group.add(group);
      const crate = { group, isOpen: false, swing: 0, shown: null, planks: [], rod: null, lid: null, slots: null, flap: null };
      crate.edge = [-0.5, 0.5].map((s) => new THREE.Vector3(s * LONG, LIP, FRONT).applyMatrix4(group.matrixWorld));
      for (let k = 0; k < PLANKS; k++) {
        const b = new Board(level.group);
        b.crate = crate;
        level.addCollider(b.hitbox);
        items.push(b);
        crate.planks.push(b);
        this._stow(b);
      }
      return crate;
    });
    this.label = textPanel(0.34, 0.06, { px: 384, bg: 'rgba(8,7,6,0.78)', fg: '#efe4cc', font: 'bold 32px system-ui, sans-serif' });
    this.label.set(['Grip: open the crate']);
    this.label.visible = false;
    level.group.add(this.label);
    loadProp('supply_crate').then((prop) => { if (!level.gone) for (const c of this.list) this._dress(c, prop); });
  }

  /** Their model has arrived. */
  _dress(crate, { root, parts }) {
    const { group } = crate, own = root.clone(), part = (name) => own.getObjectByName(name);
    group.add(own);
    group.updateMatrixWorld(true);
    crate.lid = part('Lid');
    crate.slots = Array.from({ length: PLANKS }, (_, k) => part(`Slot${k}`));
    for (const b of crate.planks) if (!b.object.visible) this._stow(b);
    // Solid as it's drawn, but for the rag, and for flat patches on the wood (hinges, corner irons).
    const hard = ({ triangles, box }) => triangles > 2 && box.min.y < 0.5;
    this.skins ||= ['Body', 'Lid'].map((name) => new Skin().setGeometry(parts[name].geometry, hard));
    const [, flap] = ['Body', 'Lid'].map((name, i) => this.level.addCollider(new SkinCollider(this.skins[i], part(name).matrixWorld, crate)));
    crate.flap = flap; // goes wherever the lid swings
    crate.shown = null;
  }

  /** Fishing rods, one in every two crates: lying on top of the planks. */
  hold(rods, seed) {
    const rnd = seeded(seed + 0.17);
    rods.forEach((rod, i) => {
      const crate = this.list[i * 2 + (rnd() < 0.5 ? 0 : 1)] ?? this.list[i % this.list.length];
      if (crate.rod) return;
      crate.rod = rod;
      rod.crate = crate;
      rod.way = rnd() < 0.5 ? -1 : 1; // which end of it its handle is at
      this._stow(rod);
    });
  }

  /** Everything that belongs in a crate. */
  _in(crate) { return crate.rod ? [...crate.planks, crate.rod] : crate.planks; }

  /** Back into its crate, out of sight until somebody lifts the lid. */
  _stow(it) {
    const { crate } = it, k = crate.planks.indexOf(it), slot = crate.slots?.[k], o = it.object;
    if (it === crate.rod) crate.group.matrixWorld.clone().multiply(ON_TOP[it.way]).decompose(o.position, o.quaternion, _v);
    else if (slot) slot.matrixWorld.decompose(o.position, o.quaternion, _v);
    else o.position.copy(crate.group.position).setY(0.16 + 0.042 * (k >> 1));
    it.velocity.set(0, 0, 0);
    it.resting = true;
    o.visible = false;
  }

  /** Somebody lifts the lid. Returns whether that was news. */
  open(i) {
    const crate = this.list[i];
    if (!crate || crate.isOpen) return false;
    crate.isOpen = true;
    if (!this.level.mirror) for (const it of this._in(crate)) it.object.visible = true;
    this.level.ctx.sfx.play('crate_open', _v.copy(crate.group.position).setY(LIP).clone());
    return true;
  }

  /** A new day: what broke of their planks is back, and what nobody took. */
  morning() {
    for (const crate of this.list) {
      for (const it of this._in(crate)) {
        if (!it.object.visible || it.heldBy || it.slot) continue;
        if (!it.broken && it.object.position.distanceTo(crate.group.position) > 1.2) continue;
        if (it.broken) it.repair();
        this._stow(it);
      }
      if (this._in(crate).some((it) => !it.object.visible)) crate.isOpen = false;
    }
  }

  /** Everything still packed away, where it goes. (A guest's game is only told that it's out of sight.) */
  tidy() { for (const c of this.list) for (const it of this._in(c)) if (!it.object.visible) this._stow(it); }

  /** Which are open, as one number (for the other players' games). */
  get mask() { return this.list.reduce((m, c, i) => m | (c.isOpen ? 1 << i : 0), 0); }
  set mask(m) { this.list.forEach((c, i) => { c.isOpen = !!(m & (1 << i)); }); }

  /** The crate whose lid a hand here could lift: its number, or -1. */
  lidAt(p, reach = REACH) {
    return this.list.findIndex((c) => !c.isOpen && c.lid && Math.abs(c.group.position.x - p.x) < 2 && Math.abs(c.group.position.z - p.z) < 2
      && _line.set(...c.edge).closestPointToPoint(p, true, _v).distanceTo(p) < reach);
  }

  /** Every frame, whoever's game it is: the lids swinging, and the note by your hand. */
  update(dt) {
    const { player, renderer } = this.level.ctx;
    for (const c of this.list) {
      if (!c.lid) continue;
      c.swing = THREE.MathUtils.clamp(c.swing + (c.isOpen ? dt : -dt) / SWINGS, 0, 1);
      if (c.swing === c.shown) continue;
      c.shown = c.swing;
      const t = c.swing, over = t < 0.7 ? (t / 0.7) ** 2 : 1 - 0.09 * Math.sin((t - 0.7) / 0.3 * Math.PI); // up and over, and a bounce
      c.lid.rotation.x = OPEN * over;
      c.lid.updateMatrixWorld();
      c.flap.place(c.lid.matrixWorld);
    }
    let by = -1;
    if (renderer?.xr?.isPresenting && !player.watching) for (const h of player.hands) if (!h.held && by < 0) by = this.lidAt(h.position, SHOWS);
    this.label.visible = by >= 0;
    if (by < 0) return;
    this.label.position.copy(this.list[by].edge[0]).add(this.list[by].edge[1]).multiplyScalar(0.5).setY(LIP + 0.14);
    this.label.lookAt(player.headPos);
  }

  /** Only the ones near enough to be seen through the fog are drawn. */
  draw(eye, far) {
    for (const c of this.list) c.group.visible = Math.hypot(c.group.position.x - eye.x, c.group.position.z - eye.z) < far + 1;
  }
}
