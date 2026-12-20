// The match: a log cabin in a clearing in the woods. Board up the windows, hold the doors,
// survive until sunrise.
//
// The scenery (log walls, roof, porch, yard, furniture) comes from cabin-build.js, merged into a
// handful of meshes. This file owns everything that plays: the wall colliders, the openings and
// their board slots, the doors, the lamps and the breaker.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { Level, tex } from './common.js';
import { BoxCollider } from '../collision.js';
import { Entrance } from '../game/barricade.js';
import { Board, Hammer, BOARD_SIZE } from '../game/items.js';
import { Director } from '../game/director.js';
import { buildForest } from './forest.js';
import { Batch, box, xform, seeded } from './build.js';
import {
  H, T, R, HALF_X, HALF_Z, IN_X, IN_Z, PORCH,
  cabinMaterials, buildWall, buildRoof, buildPorch, buildYard, buildInterior, curtains, paperProps,
} from './cabin-build.js';

const FLOOR = 0.05;     // top of the cabin floor
const WINDOW = { w: 0.9, bottom: 0.8, top: 1.72, slots: 3 };
const DOOR = { w: 1.0, bottom: 0, top: 2.0, slots: 2 };
// Boards go on the inside face, just clear of the casing trim around the opening.
const SLOT_DEPTH = R + 0.035 + BOARD_SIZE.d / 2 + 0.006;
// The yard around the cabin that the woods keep clear of: x0, x1, z0, z1.
const YARD = [-4.3, 5.3, -4.0, 4.9];

// Openings: which wall, position along it, kind. Doors hinge on one side (-1/+1 along the wall)
// and swing inward. `via`: where a creature walks through on its way in (the gap in the porch
// railing), so it doesn't walk through the rails.
const RAIL_GAP = [PORCH.stepX, PORCH.z1 + 0.7];
const OPENINGS = [
  { id: 'front-door', wall: 'front', u: 0.8, kind: 'door', name: 'front door', hinge: -1, via: [RAIL_GAP] },
  { id: 'front-window', wall: 'front', u: -1.6, kind: 'window', name: 'front window', via: [RAIL_GAP, [0.45, PORCH.z0 + 1.1]] },
  { id: 'back-window', wall: 'back', u: 1.4, kind: 'window', name: 'back window' },
  { id: 'back-door', wall: 'back', u: -1.2, kind: 'door', name: 'back door', hinge: 1 },
  { id: 'left-window', wall: 'left', u: 0, kind: 'window', name: 'left window' },
  { id: 'right-window', wall: 'right', u: 0, kind: 'window', name: 'right window' },
];

const WALLS = {
  // along: axis the wall runs along; fixed: its coordinate on the other axis; normal: outward
  front: { along: 'x', fixed: HALF_Z, normal: new THREE.Vector3(0, 0, 1), from: -HALF_X, to: HALF_X },
  back: { along: 'x', fixed: -HALF_Z, normal: new THREE.Vector3(0, 0, -1), from: -HALF_X, to: HALF_X },
  left: { along: 'z', fixed: -HALF_X, normal: new THREE.Vector3(-1, 0, 0), from: -HALF_Z, to: HALF_Z },
  right: { along: 'z', fixed: HALF_X, normal: new THREE.Vector3(1, 0, 0), from: -HALF_Z, to: HALF_Z },
};

const _v = new THREE.Vector3();

export class CabinLevel extends Level {
  constructor(ctx, { lengthScale = 1, night = 1 } = {}) {
    super(ctx.world, ctx.scene);
    this.ctx = ctx;
    this.items = [];
    this.entrances = [];
    this.spawn = new THREE.Vector3(0, FLOOR, 0.6);

    const mats = this.mats = cabinMaterials();
    Object.assign(mats, {
      lamp: new THREE.MeshBasicMaterial({ color: 0xffc070 }),
      lampOff: PS1.material({ color: 0x302820 }),
      lever: PS1.material({ color: 0xaa2a1a }),
      door: PS1.material({ map: tex('cabin/DoorWood', 1, 1, 'Planks'), vertexColors: true }),
      iron: PS1.material({ vertexColors: true }),
      glass: PS1.material({ color: 0xa8bcc6, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }),
    });

    const b = new Batch();
    buildYard(b, this);
    for (const [name, w] of Object.entries(WALLS)) this._wall(b, name, w);
    this._corners();
    buildRoof(b, this);
    const porch = buildPorch(b, this);
    buildInterior(b, this);
    this.addCollider(new BoxCollider(new THREE.Vector3(0, FLOOR / 2, 0), new THREE.Vector3(IN_X, FLOOR / 2, IN_Z)));
    for (const e of this.entrances) if (e.kind === 'window') { curtains(b, e); this._sash(b, e); }
    this._lamps(b);
    this._breaker(b);
    b.build(this.group, mats);
    paperProps(this.group);
    this.porchLamp = porch.lantern;
    this.group.add(porch.lantern);

    // The woods, kept off the yard and the path out to the trees from the porch step.
    const path = Array.from({ length: 8 }, (_, i) => [PORCH.stepX, PORCH.z1 + 1.2 + i * 1.5, 1.3]);
    this.treeline = buildForest(this, {
      seed: 7,
      exclude: (x, z, pad = 0.6) => x > YARD[0] - pad && x < YARD[1] + pad && z > YARD[2] - pad && z < YARD[3] + pad,
      reserve: path,
    });

    this._items();
    // How the crawler gets round: the cabin and porch are one solid box (plus a margin for its
    // body), with a way onto the deck through the gap in the railing.
    const M = 0.45, EXT = 0.24;
    this.nav = {
      box: [-(HALF_X + R + EXT) - M, HALF_X + R + EXT + M, -(HALF_Z + R + EXT) - M, PORCH.z1 + M],
      porch: [PORCH.x0, PORCH.x1, PORCH.z0, PORCH.z1],
      gate: { x: RAIL_GAP[0], z: RAIL_GAP[1] },
      porchIn: { x: PORCH.stepX, z: PORCH.z1 - 0.5 },
    };
    this.director = new Director(this, ctx, lengthScale, night);
  }

  // ---------- building ----------

  _wall(b, name, w) {
    const ops = OPENINGS.filter(o => o.wall === name).sort((a, c) => a.u - c.u)
      .map(o => ({ ...(o.kind === 'door' ? DOOR : WINDOW), ...o }));
    buildWall(b, name, w, ops);
    // Solid wall between and around the openings. Front and back walls run to the outer corners.
    const ext = w.along === 'x' ? R : 0;
    let cursor = w.from - ext;
    for (const o of ops) {
      const u0 = o.u - o.w / 2, u1 = o.u + o.w / 2;
      this._wallCollider(w, cursor, u0, 0, H);
      this._wallCollider(w, u0, u1, 0, o.bottom);
      this._wallCollider(w, u0, u1, o.top, H);
      cursor = u1;
      this._makeEntrance(b, o, w);
    }
    this._wallCollider(w, cursor, w.to + ext, 0, H);
  }

  _wallCollider(w, u0, u1, y0, y1) {
    if (u1 - u0 < 1e-3 || y1 - y0 < 1e-3) return;
    const mid = (u0 + u1) / 2, len = u1 - u0, ym = (y0 + y1) / 2, hh = (y1 - y0) / 2;
    const center = w.along === 'x' ? new THREE.Vector3(mid, ym, w.fixed) : new THREE.Vector3(w.fixed, ym, mid);
    const half = w.along === 'x' ? new THREE.Vector3(len / 2, hh, T / 2) : new THREE.Vector3(T / 2, hh, len / 2);
    this.addCollider(new BoxCollider(center, half));
  }

  /** The log ends crossing at each corner, outside the room. */
  _corners() {
    const ext = 0.24, half = R + ext / 2;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      this.addCollider(new BoxCollider(
        new THREE.Vector3(sx * (HALF_X + ext / 2), H / 2, sz * (HALF_Z + ext / 2)),
        new THREE.Vector3(half, H / 2, half)));
    }
  }

  _makeEntrance(b, o, w) {
    const along = w.along === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    const center = w.along === 'x'
      ? new THREE.Vector3(o.u, (o.bottom + o.top) / 2, w.fixed)
      : new THREE.Vector3(w.fixed, (o.bottom + o.top) / 2, o.u);
    const model = new Entrance(o.id, o.kind, o.slots);
    const e = {
      id: o.id, name: o.name, kind: o.kind, model, center, normal: w.normal.clone(), along,
      outside: center.clone().addScaledVector(w.normal, 1.0).setY(0),
      inside: center.clone().addScaledVector(w.normal, -1.3).setY(0),
      via: o.via ? o.via.map(([x, z]) => new THREE.Vector3(x, 0, z)) : null,
      width: o.w, top: o.top, bottom: o.bottom,
      boards: new Array(o.slots).fill(null), slots: [], lastWatched: 0,
    };
    // Where boards go: across the opening, on the inside face. Board faces point outward so
    // the nails show on the inside.
    const rotY = w.along === 'x' ? 0 : Math.PI / 2;
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0));
    if (w.normal.x + w.normal.z < 0) quat.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI, 0)));
    const heights = o.kind === 'door' ? [0.7, 1.4] :
      Array.from({ length: o.slots }, (_, i) => o.bottom + (o.top - o.bottom) * (i + 0.5) / o.slots);
    for (const y of heights) {
      e.slots.push({ pos: center.clone().setY(y).addScaledVector(w.normal, -SLOT_DEPTH), quat });
    }
    if (o.kind === 'door') this._makeDoor(b, e, o);
    this.entrances.push(e);
  }

  /** A plank door, hinged on one side, swinging inward. Doors only sit in the front and back walls. */
  _makeDoor(b, e, o) {
    const hinge = o.hinge ?? -1, dir = -hinge, w = o.w;
    const pivot = new THREE.Group();
    pivot.position.copy(e.center).addScaledVector(e.along, hinge * w / 2).addScaledVector(e.normal, -(R - 0.035)).setY(0);
    this.group.add(pivot);

    // The panel: the door texture once across each face, hinge side at u = 0.
    const y0 = FLOOR + 0.008, pw = w - 0.06, ph = o.top - 0.015 - y0, pd = 0.05;
    const geo = new THREE.BoxGeometry(pw, ph, pd, 2, 4, 1).translate(dir * (0.03 + pw / 2), y0 + ph / 2, 0);
    const pos = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      const u = Math.abs(pos.getX(i)) / w, v = (pos.getY(i) - y0) / ph;
      if (Math.abs(n.getX(i)) > 0.5) uv.setXY(i, 0.02 + (pos.getZ(i) + pd / 2) * 0.4, v);
      else if (Math.abs(n.getY(i)) > 0.5) uv.setXY(i, u, 0.97 + (pos.getZ(i) + pd / 2) * 0.4);
      else uv.setXY(i, u, v);
    }
    const db = new Batch();
    db.add('door', geo, null, 0.92);
    // Iron pull handles on both faces, by the latch edge.
    const hx = dir * (w - 0.13);
    for (const face of [1, -1]) {
      const z = face * e.normal.z;
      db.add('iron', box(0.022, 0.2, 0.022, 1), xform([hx, 1.0, z * (pd / 2 + 0.045)]), 0x2a2a2a);
      for (const dy of [-0.085, 0.085]) db.add('iron', box(0.018, 0.018, 0.05, 1), xform([hx, 1.0 + dy, z * (pd / 2 + 0.022)]), 0x2a2a2a);
    }
    db.add('iron', box(0.05, 0.03, 0.03, 1), xform([dir * (w - 0.06), 1.15, -e.normal.z * (pd / 2 + 0.015)]), 0x2a2a2a); // latch
    db.build(pivot, { door: this.mats.door, iron: this.mats.iron });

    // Collider stand-in (a unit box scaled to the panel) and the handle you grab to hold it shut.
    const panel = new THREE.Object3D();
    panel.position.set(dir * (0.03 + pw / 2), y0 + ph / 2, 0);
    panel.scale.set(pw, ph, pd + 0.02);
    const handle = new THREE.Object3D();
    handle.position.set(hx, 1.0, -e.normal.z * (pd / 2 + 0.045));
    pivot.add(panel, handle);
    const collider = this.addCollider(new BoxCollider(new THREE.Vector3(), new THREE.Vector3(), null, e));
    e.door = { pivot, panel, handle, collider, sign: -e.normal.z * hinge, rattle: 0 };
    this._syncDoor(e);

    // Threshold board across the bottom of the opening.
    const th = e.center.clone().setY(FLOOR / 2 + 0.005);
    b.add('trim', box(w, FLOOR + 0.01, T + 0.04, 0.6), xform(th.toArray()), 0.5);
    this.addCollider(new BoxCollider(th, new THREE.Vector3(w / 2, FLOOR / 2 + 0.005, T / 2 + 0.02)));
  }

  _syncDoor(e) {
    const d = e.door;
    const jitter = d.rattle > 0 ? Math.sin(performance.now() * 0.06) * 0.05 * Math.min(1, d.rattle) : 0;
    d.pivot.rotation.y = d.sign * (e.model.openness * THREE.MathUtils.degToRad(80) + jitter);
    d.collider.syncFromMesh(d.panel);
  }

  /** What's left of a window: the sash frame in the middle of the wall and a few shards of glass. */
  _sash(b, e) {
    const yaw = e.along.x ? 0 : Math.PI / 2;
    const at = (u, y) => e.center.clone().addScaledVector(e.along, u).setY(y).toArray();
    const w = e.width - 0.05, fw = 0.045, mid = (e.top + e.bottom) / 2;
    const lo = e.bottom + 0.012, hi = e.top - 0.012;
    b.add('trim', box(w, fw, 0.04, 0.6), xform(at(0, lo + fw / 2), [0, yaw, 0]), 0.72);
    b.add('trim', box(w, fw, 0.04, 0.6), xform(at(0, hi - fw / 2), [0, yaw, 0]), 0.72);
    b.add('trim', box(w, 0.04, 0.05, 0.6), xform(at(0, mid), [0, yaw, 0]), 0.72);
    for (const s of [-1, 1]) b.add('trim', box(fw, hi - lo, 0.04, 0.6), xform(at(s * (w / 2 - fw / 2), mid), [0, yaw, 0]), 0.72);

    // Shards still stuck in the corners of each pane.
    const rnd = seeded(e.id.length * 13 + e.center.x * 7 + e.center.z * 3);
    const iu = w / 2 - fw, panes = [[lo + fw, mid - 0.02], [mid + 0.02, hi - fw]];
    const pts = [];
    for (const [y0, y1] of panes) {
      for (const [cu, cy, su, sy] of [[-iu, y0, 1, 1], [iu, y0, -1, 1], [-iu, y1, 1, -1], [iu, y1, -1, -1]]) {
        if (rnd() < 0.3) continue;
        const a = 0.06 + rnd() * 0.22, c = 0.05 + rnd() * 0.18;
        pts.push([cu, cy], [cu + su * a, cy], [cu + su * a * 0.2 * rnd(), cy + sy * c]);
      }
    }
    if (!pts.length) return;
    const arr = new Float32Array(pts.length * 3);
    pts.forEach(([u, y], i) => {
      const p = e.center.clone().addScaledVector(e.along, u).setY(y).addScaledVector(e.normal, 0.004);
      p.toArray(arr, i * 3);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    b.add('glass', g, null, 1);
  }

  /** Two shaded lamps hanging from the beams, fed by the generator out back. */
  _lamps(b) {
    this.lamps = [];
    const beam = H - 0.2;
    for (const x of [-1.5, 1.5]) {
      const y = 2.04, z = 0.0;
      b.add('paint', new THREE.CylinderGeometry(0.005, 0.005, beam - (y + 0.13), 3), xform([x, (beam + y + 0.13) / 2, z]), 0x141414);
      b.add('paint', new THREE.CylinderGeometry(0.02, 0.02, 0.04, 6), xform([x, y + 0.13, z]), 0x1e1e1e);
      b.add('paint', new THREE.ConeGeometry(0.16, 0.1, 12), xform([x, y + 0.06, z]), 0x30443a); // enamel shade
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), this.mats.lamp);
      bulb.position.set(x, y, z);
      const light = new THREE.PointLight(0xffb060, 3, 9, 1.4);
      light.position.set(x, y - 0.12, z);
      this.group.add(bulb, light);
      this.lamps.push({ bulb, light, base: 3 });
    }
  }

  /** Breaker box by the back window: slap it to bring the power back. */
  _breaker(b) {
    const pos = new THREE.Vector3(2.5, 1.15, -IN_Z + 0.055);
    b.add('paint', box(0.32, 0.42, 0.09, 1), xform(pos.toArray()), 0x4a4d52);
    b.add('paint', box(0.34, 0.025, 0.11, 1), xform([pos.x, pos.y + 0.22, pos.z + 0.01]), 0x3a3c40);
    b.add('paint', box(0.03, H - 0.2 - (pos.y + 0.21), 0.03, 1), xform([pos.x + 0.11, (H - 0.2 + pos.y + 0.21) / 2, -IN_Z + 0.025]), 0x2a2a2a);
    const collider = this.addCollider(new BoxCollider(pos.clone(), new THREE.Vector3(0.16, 0.21, 0.05), null, 'breaker'));
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.06), this.mats.lever);
    lever.position.copy(pos).add(new THREE.Vector3(0, 0.05, 0.075));
    this.group.add(lever);
    this.breaker = { box: collider, lever, pos };
  }

  _items() {
    const hammer = new Hammer(this.group);
    hammer.object.position.set(-1.9, 0.77, -1.7);
    hammer.layFlat();
    this.items.push(hammer);
    this.hammer = hammer;

    // A stack of boards inside...
    for (let i = 0; i < 5; i++) {
      const b = new Board(this.group);
      b.object.position.set(1.9, FLOOR + 0.022 + i * 0.042, -1.7);
      b.object.rotation.set(0, 0.1 * (i % 2), 0);
      b.layFlat();
      this.items.push(b);
    }
    // ...and more out in the clearing for whoever goes to get them at dusk.
    const rnd = seeded(3);
    for (let i = 0, placed = 0; placed < 9 && i < 60; i++) {
      const a = placed / 9 * Math.PI * 2 + rnd() * 0.5, d = 5.2 + rnd() * 3.8;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      if (x > YARD[0] && x < YARD[1] && z > YARD[2] && z < YARD[3]) continue;
      const b = new Board(this.group);
      b.object.position.set(x, 0.03, z);
      b.object.rotation.set(0, rnd() * 3, 0);
      b.layFlat();
      this.items.push(b);
      placed++;
    }
  }

  // ---------- play ----------

  get power() { return this.director.powerOn; }

  /** Inside the cabin's four walls? */
  isInside(p) { return Math.abs(p.x) < IN_X && Math.abs(p.z) < IN_Z; }

  /** Height of what you'd stand on at (x, z): the cabin floor, the porch, or the ground. */
  groundAt(x, z) {
    if (Math.abs(x) < IN_X && Math.abs(z) < IN_Z) return FLOOR;
    if (x > PORCH.x0 && x < PORCH.x1 && z > PORCH.z0 && z < PORCH.z1) return PORCH.top;
    return 0;
  }

  setLamps(on, flicker = 0) {
    let lit = false;
    for (const l of this.lamps) {
      const f = on ? 1 - flicker * Math.random() : 0;
      l.light.intensity = l.base * f;
      l.bulb.material = f > 0.3 ? this.mats.lamp : this.mats.lampOff;
      lit ||= f > 0.3;
    }
    this.porchLamp.material = lit ? this.mats.lamp : this.mats.lampOff;
  }

  /** A board let go of: snap it into a free slot if it's held up to an entrance. */
  onRelease(item, velocity) {
    if (item.kind === 'board' && !item.broken) {
      const target = this._entranceForBoard(item.object.position, 0.75);
      if (target) { this._placeBoard(item, target); return; }
    }
    item.velocity.copy(velocity);
    item.resting = false;
  }

  _entranceForBoard(pos, maxDist) {
    let best = null, bestD = maxDist;
    for (const e of this.entrances) {
      if (e.model.freeSlot() < 0) continue;
      const d = pos.distanceTo(e.center);
      if (d < bestD) { best = e; bestD = d; }
    }
    return best;
  }

  _placeBoard(board, e) {
    const i = e.model.freeSlot();
    if (i < 0 || !e.model.placeBoard(i)) return false;
    e.boards[i] = board;
    board.slot = { entrance: e, index: i };
    board.object.position.copy(e.slots[i].pos);
    board.object.quaternion.copy(e.slots[i].quat);
    board.object.scale.x = 1.0;
    board.resting = true;
    board.collider = this.addCollider(new BoxCollider(new THREE.Vector3(), new THREE.Vector3(), null, board).syncFromMesh(board.object));
    this.ctx.sfx.play('board_place', board.object.position);
    return true;
  }

  /** Knock a board off its slot. Nailed boards that break are left as useless halves. */
  _dropBoard(e, i, broke) {
    const b = e.boards[i];
    if (!b) return;
    e.boards[i] = null;
    b.slot = null;
    b.clearNails();
    if (b.collider) { this.removeCollider(b.collider); b.collider = null; }
    if (broke) b.breakApart();
    b.object.scale.x = broke ? 0.55 : 1;
    b.velocity.copy(e.normal).multiplyScalar(-1.5).add(new THREE.Vector3(0, 1, 0));
    b.resting = false;
  }

  /** The creature hits an entrance. */
  strike(e) {
    const res = e.model.strike();
    this.ctx.sfx.play('hollow_strike', e.outside.clone().setY(1.6));
    this._struck(e, res);
    return res;
  }

  /**
   * The crawler claws at a window. Only its boards take the hits (it climbs in on its own once
   * they're gone). Returns true when there are none left in its way.
   */
  claw(e) {
    this.ctx.sfx.play('crawler_claw', e.center, { volume: 1.1 });
    if (e.model.boardCount === 0) return true;
    this._struck(e, e.model.strike());
    return e.model.boardCount === 0;
  }

  /** What a hit on an entrance does: boards crack or fall, the hands on it feel it. */
  _struck(e, res) {
    const sfx = this.ctx.sfx;
    if (res.type === 'boardOff') {
      const wasNailed = e.boards[res.slot]?.nails.length >= 2;
      this._dropBoard(e, res.slot, wasNailed);
      sfx.play('board_off', e.center);
      sfx.play(wasNailed ? 'board_break' : 'item_land', e.center);
    } else if (res.type === 'boardHit') {
      sfx.play('board_hit', e.center);
      sfx.play('board_crack', e.center, { volume: 0.8 });
      const b = e.boards[res.slot];
      if (b) b.shake = 0.3;
    } else if (res.type === 'reach') {
      sfx.play('reach', e.center);
      this.ctx.player.banner('', `Something is reaching in the ${e.name}!`, '#ff8a70');
    } else if (res.type === 'push') {
      sfx.play('door_push', e.center);
      sfx.play('door_creak', e.center, { volume: 0.9 });
    }
    // Feel it through your hands if you're touching that entrance.
    for (const h of this.ctx.player.hands) {
      const c = h.collider;
      if (c && (c.owner === e || e.boards.includes(c.owner))) this.ctx.player.buzz(h, 0.8, 120);
    }
  }

  /** Someone hit the crawler (with the hammer). */
  hitCrawler() {
    this.director.crawler.hit();
  }

  /** Dusk of a new night: broken boards are gone, and whole ones lie out in the clearing again. */
  restock() {
    const rnd = Math.random;
    for (const it of this.items) {
      if (it.kind !== 'board' || !it.broken || it.slot || it.heldBy) continue;
      it.repair();
      for (let i = 0; i < 30; i++) {
        const a = rnd() * Math.PI * 2, d = 5.2 + rnd() * 3.8;
        const x = Math.cos(a) * d, z = Math.sin(a) * d;
        if (x > YARD[0] && x < YARD[1] && z > YARD[2] && z < YARD[3]) continue;
        it.object.position.set(x, 0.03, z);
        break;
      }
      it.object.rotation.set(0, rnd() * 3, 0);
      it.layFlat();
      it.velocity.set(0, 0, 0);
      it.resting = true;
    }
  }

  _tryHammer(hammer) {
    if (hammer.cooldown > 0 || hammer.headVelocity.length() < 1.0) return;
    // A swing that connects with the crawler drives it off.
    const cr = this.director.crawler;
    if (hammer.headVelocity.length() > 1.6 && cr.hitTest(hammer.headPos)) {
      this.hitCrawler();
      hammer.cooldown = 0.5;
      const hand = this.ctx.player.hands.find(h => h.held === hammer);
      if (hand) this.ctx.player.buzz(hand, 1, 160);
      return;
    }
    for (const e of this.entrances) {
      for (let i = 0; i < e.boards.length; i++) {
        const b = e.boards[i];
        if (!b || e.model.slots[i].state !== 'loose') continue;
        if (b.collider.penetration(hammer.headPos, 0.07, _v) > 0) {
          this._nail(e, i);
          hammer.cooldown = 0.22;
          const hand = this.ctx.player.hands.find(h => h.held === hammer);
          if (hand) this.ctx.player.buzz(hand, 1, 60);
          return;
        }
      }
    }
  }

  _nail(e, i) {
    const b = e.boards[i];
    const done = e.model.hammer(i);
    b.addNail(b.nails.length);
    this.ctx.sfx.play(done ? 'board_nailed' : 'nail_hit', b.object.position);
  }

  /** Desktop stand-in for physical actions: place/nail what's in front of you. */
  desktopUse(player) {
    const held = player.desktopHeld;
    const head = player.headPos;
    if (held?.kind === 'board') {
      const e = this._entranceForBoard(head, 2.5);
      if (e && this._placeBoard(held, e)) { player.desktopHeld = null; held.heldBy = null; }
      return;
    }
    if (held?.kind === 'hammer') {
      const cr = this.director.crawler;
      if (cr.root.visible && cr.facePos().distanceTo(head) < 2.4) { this.hitCrawler(); return; }
      let best = null, bestD = 2.2;
      for (const e of this.entrances) e.boards.forEach((b, i) => {
        if (b && e.model.slots[i].state === 'loose') {
          const d = b.object.position.distanceTo(head);
          if (d < bestD) { best = [e, i]; bestD = d; }
        }
      });
      if (best) this._nail(...best);
      return;
    }
    if (head.distanceTo(this.breaker.pos) < 2) this.director.restorePower();
  }

  desktopHoldDoor(player, holding) {
    for (const e of this.entrances) {
      if (e.kind === 'door') e.desktopHeld = holding && player.headPos.distanceTo(e.center) < 2.2;
    }
  }

  update(dt) {
    // Multiplayer: on everyone but the host this cabin only mirrors the host's night.
    if (this.mirror) { this.mirror.update(dt); this.director.animateTeammate(dt); return; }
    const player = this.ctx.player;
    const heads = this.ctx.net?.allHeads() || [{ pos: player.headPos }];

    // Who is watching which entrance (the creature remembers the neglected ones).
    for (const e of this.entrances) {
      if (heads.some(h => h.pos.distanceTo(e.center) < 3)) e.lastWatched = this.director.time;
    }

    // Doors: held shut by any hand on them.
    for (const e of this.entrances) {
      if (e.kind !== 'door') continue;
      let held = !!e.desktopHeld;
      for (const h of player.hands) {
        if (h.collider === e.door.collider) held = true;
        if (h.gripping && h.position.distanceTo(e.door.handle.getWorldPosition(_v)) < 0.25) held = true;
      }
      e.model.held = held || !!this.ctx.net?.doorHeld(e.id); // other players' hands count too
      e.model.update(dt);
      if (e.door.rattle > 0 && e.door.rattle - dt <= 0.9 && e.door.rattle > 0.9) this.ctx.sfx.play('door_creak', e.center, { volume: 0.6 });
      e.door.rattle = Math.max(0, e.door.rattle - dt);
      this._syncDoor(e);
    }

    // Breaker: touch it to bring the power back.
    for (const h of player.hands) {
      if (h.collider?.owner === 'breaker' && h.touchedThisFrame) this.director.restorePower();
    }
    this.breaker.lever.rotation.z = this.director.powerOn ? 0 : 0.9;

    // Loose items fall; boards being hit shake.
    for (const it of this.items) {
      const p = it.object.position;
      it.updateLoose(dt, this.groundAt(p.x, p.z));
      if (it.shake > 0) {
        it.shake -= dt;
        p.copy(it.slot ? it.slot.entrance.slots[it.slot.index].pos : p)
          .addScaledVector(it.slot ? it.slot.entrance.normal : _v.set(0, 0, 0), -Math.sin(it.shake * 40) * 0.015);
      }
    }
    if (this.hammer.heldBy === 'left' || this.hammer.heldBy === 'right') { // your own hands only
      this.hammer.track(dt);
      this._tryHammer(this.hammer);
    }

    this.director.update(dt);
  }

  statusLines() { return this.director.statusLines(); }

  dispose(scene) {
    this.director.dispose();
    super.dispose(scene);
  }
}
