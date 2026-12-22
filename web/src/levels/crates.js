// Supply crates out in the woods: four planks in each, for whoever goes looking by day.
//
// They stand somewhere else every time you set out for the cabin. Take hold of a lid by its front edge
// (or give it a knock with the hammer) and it swings open, and stays that way. In the morning whatever
// broke of its planks in the night lies in there again, whole, under a shut lid.
import * as THREE from 'three';
import { BoxCollider, Skin, SkinCollider } from '../collision.js';
import { loadProp } from '../models.js';
import { Board } from '../game/items.js';
import { textPanel } from './common.js';
import { seeded } from './build.js';
import { distanceToPath } from './forest-layout.js';
import { GENERATOR, TRAIL } from './generator.js';

export const CRATES = 8, PLANKS = 4;
const LONG = 1.3, HIGH = 0.42, WIDE = 0.5;    // its size, metres
const OPEN = 1.9;      // radians a lid swings back
const SWINGS = 0.8;    // seconds that takes
const REACH = 0.15;    // a hand this near to a lid's front edge can lift it
const SHOWS = 0.45;    // ...and this near, there's a note that says so
const TAU = Math.PI * 2;

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion();
const _line = new THREE.Line3();

/**
 * Where the crates stand: [{x, z, yaw}, ...], one in each direction from the cabin, by turns nearer
 * and further out, on open ground and off the trail. The same seed always gives the same places, so
 * everyone in a room finds the same ones.
 */
export function placeCrates(forest, seed) {
  const rnd = seeded(seed + 0.61), bushes = [...forest.layout.kinds.bush_a || [], ...forest.layout.kinds.bush_b || []], out = [];
  for (let i = 0; i < CRATES; i++) for (let tries = 0; tries < 200; tries++) {
    const a = (i + 0.12 + rnd() * 0.76) / CRATES * TAU, d = i % 2 ? 38 + rnd() * 26 : 19 + rnd() * 15;
    const x = Math.cos(a) * d, z = Math.sin(a) * d, yaw = rnd() * TAU;
    if (forest.around(x, z, 1.15).length || distanceToPath(TRAIL, x, z) < 4 || Math.hypot(x - GENERATOR.x, z - GENERATOR.z) < 7) continue;
    if (bushes.some((b) => Math.hypot(b.x - x, b.z - z) < 1.7)) continue;
    out.push({ x, z, yaw });
    break;
  }
  return out;
}

export class Crates {
  /** level: {group, forest, ctx, addCollider}. Its planks go into `items`, like all the others. */
  constructor(level, seed, items) {
    this.level = level;
    this.list = placeCrates(level.forest, seed).map(({ x, z, yaw }) => {
      level.forest.block(x, z, 0.6);
      const group = new THREE.Group();
      group.position.set(x, 0, z);
      group.rotation.y = yaw;
      group.updateMatrixWorld();
      level.group.add(group);
      const crate = { group, isOpen: false, swing: 0, shown: null, planks: [], lid: null, slots: null, lift: null };
      crate.edge = [-0.5, 0.5].map((s) => new THREE.Vector3(s * LONG, HIGH, WIDE / 2).applyMatrix4(group.matrixWorld));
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
    this.skin ||= new Skin().setGeometry(parts.Body.geometry);
    this.level.addCollider(new SkinCollider(this.skin, part('Body').matrixWorld, crate)).blocksSight = false;
    // The lid is one flat box, wherever it has swung to.
    const box = new THREE.Box3().setFromBufferAttribute(parts.Lid.geometry.attributes.position);
    crate.lift = { middle: box.getCenter(new THREE.Vector3()), box: this.level.addCollider(new BoxCollider(new THREE.Vector3(), box.getSize(new THREE.Vector3()).multiplyScalar(0.5), null, crate)) };
    crate.lift.box.blocksSight = false;
    crate.shown = null;
  }

  /** Back into its crate, out of sight until somebody lifts the lid. */
  _stow(board) {
    const { crate } = board, k = crate.planks.indexOf(board), slot = crate.slots?.[k], o = board.object;
    if (slot) slot.matrixWorld.decompose(o.position, o.quaternion, _v);
    else o.position.copy(crate.group.position).setY(0.16 + 0.042 * (k >> 1));
    board.velocity.set(0, 0, 0);
    board.resting = true;
    o.visible = false;
  }

  /** Somebody lifts the lid. Returns whether that was news. */
  open(i) {
    const crate = this.list[i];
    if (!crate || crate.isOpen) return false;
    crate.isOpen = true;
    if (!this.level.mirror) for (const b of crate.planks) b.object.visible = true;
    this.level.ctx.sfx.play('crate_open', _v.copy(crate.group.position).setY(HIGH).clone());
    return true;
  }

  /** A new day: what broke of their planks is back, and what nobody took. */
  morning() {
    for (const crate of this.list) {
      for (const b of crate.planks) {
        if (!b.object.visible || b.heldBy || b.slot) continue;
        if (!b.broken && b.object.position.distanceTo(crate.group.position) > 1.2) continue;
        if (b.broken) b.repair();
        this._stow(b);
      }
      if (crate.planks.some((b) => !b.object.visible)) crate.isOpen = false;
    }
  }

  /** Everything still packed away, where it goes. (A guest's game is only told that it's out of sight.) */
  tidy() { for (const c of this.list) for (const b of c.planks) if (!b.object.visible) this._stow(b); }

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
      c.lid.rotation.x = -OPEN * over;
      c.lid.updateMatrixWorld();
      const { middle, box } = c.lift;
      c.lid.matrixWorld.decompose(_w, _q, _v);
      box.center.copy(middle).applyMatrix4(c.lid.matrixWorld);
      box.quat.copy(_q);
      box.world?.moved(box);
    }
    let by = -1;
    if (renderer?.xr?.isPresenting && !player.watching) for (const h of player.hands) if (!h.held && by < 0) by = this.lidAt(h.position, SHOWS);
    this.label.visible = by >= 0;
    if (by < 0) return;
    this.label.position.copy(this.list[by].edge[0]).add(this.list[by].edge[1]).multiplyScalar(0.5).setY(HIGH + 0.13);
    this.label.lookAt(player.headPos);
  }

  /** Only the ones near enough to be seen through the fog are drawn. */
  draw(eye, far) {
    for (const c of this.list) c.group.visible = Math.hypot(c.group.position.x - eye.x, c.group.position.z - eye.z) < far + 1;
  }
}
