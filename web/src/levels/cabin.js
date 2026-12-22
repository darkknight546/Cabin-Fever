// The match: a log cabin in a clearing in the woods. Board up the windows, hold the doors,
// survive until sunrise.
//
// The scenery (log walls, roof, porch, yard, furniture) comes from cabin-build.js, merged into a
// handful of meshes. This file owns everything that plays: the wall colliders, the openings and
// their board slots, the doors, the lamps and the fuse box. Their power comes from the generator out
// in the woods (generator.js).
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { Level, tex, textPanel, paintedPanel } from './common.js';
import { BoxCollider } from '../collision.js';
import { Entrance } from '../game/barricade.js';
import { Board, Hammer, BOARD_SIZE } from '../game/items.js';
import { Director } from '../game/director.js';
import { FloorMap, Ways } from '../game/nav.js';
import { buildForest } from './forest.js';
import { Generator, buildWire, GENERATOR, TRAIL } from './generator.js';
import { Batch, box, xform, seeded } from './build.js';
import {
  H, T, R, HALF_X, HALF_Z, IN_X, IN_Z, PORCH, TABLE,
  cabinMaterials, buildWall, buildRoof, buildPorch, buildYard, buildInterior, curtains, paperProps,
} from './cabin-build.js';

const FLOOR = 0.05;     // top of the cabin floor
const WINDOW = { w: 0.9, bottom: 0.8, top: 1.72 };
const DOOR = { w: 1.0, bottom: 0, top: 2.0 };
const DOOR_SWING = THREE.MathUtils.degToRad(95); // a door wide open (it swings into the cabin)
const BOLT_TRAVEL = 0.05;  // how far the bolt slides across into its keeper
const BOLT_REACH = 0.13;   // a hand this close to the bolt's knob works it with the trigger
const HANDLE_REACH = 0.12; // ...and this close to a handle can take hold of it
// Boards go on the inside face, just clear of the casing trim around the opening, at these heights.
const SLOT_DEPTH = R + 0.035 + BOARD_SIZE.d / 2 + 0.006;
const SLOT_HEIGHTS = { window: [0.93, 1.2, 1.47], door: [0.66, 1.38] }; // a door's keep clear of its handle and bolt
// A board you're holding goes up if its middle is this near to a free place for one.
const UP_TO = { along: 0.5, up: 0.4, into: 0.4, out: 0.15 };
const BLOW = 1.1;       // the hammer drives a nail coming down on it at least this fast (metres a second)
const SWING = 1.6;      // ...and hurts a monster
// The yard around the cabin that the woods keep clear of: x0, x1, z0, z1.
const YARD = [-4.3, 5.3, -4.0, 4.9];

// Openings: which wall, position along it, kind. Doors hinge on one side (-1/+1 along the wall)
// and swing inward.
const OPENINGS = [
  { id: 'front-door', wall: 'front', u: 0.8, kind: 'door', name: 'front door', hinge: -1 },
  { id: 'front-window', wall: 'front', u: -1.6, kind: 'window', name: 'front window' },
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
const _k = new THREE.Vector3();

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
      door: PS1.material({ map: tex('cabin/DoorWood', 1, 1, 'Planks'), vertexColors: true }),
      iron: PS1.material({ vertexColors: true }),
      bolt: PS1.material({ color: 0x3c3a38 }),
      glass: PS1.material({ color: 0xa8bcc6, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }),
      cable: PS1.material({ vertexColors: true, emissive: 0x2c1204 }), // just bright enough to pick out in the dark
      tape: PS1.material({ vertexColors: true, emissive: 0x7a4210 }),
      pilotOn: new THREE.MeshBasicMaterial({ color: 0x3fae4a }),
      pilotOff: new THREE.MeshBasicMaterial({ color: 0xff2a14 }),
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
    this._fuseBox(b);
    buildWire(b, this);
    this.generator = new Generator(this, b);
    b.build(this.group, mats);
    paperProps(this.group);
    this.porchLamp = porch.lantern;
    this.group.add(porch.lantern);

    // The woods, kept off the yard, the path out to the trees from the porch step, and the trail to
    // the generator.
    const path = Array.from({ length: 8 }, (_, i) => [PORCH.stepX, PORCH.z1 + 1.2 + i * 1.5, 1.3]);
    this.forest = buildForest(this, {
      radius: 120, seed: 7,
      exclude: (x, z, pad = 0.6) => x > YARD[0] - pad && x < YARD[1] + pad && z > YARD[2] - pad && z < YARD[3] + pad,
      reserve: [...path, [GENERATOR.x, GENERATOR.z, GENERATOR.clearing]],
      paths: [{ points: TRAIL, width: 2.6 }],
    });
    this.generator.block(this.forest);
    for (const [x, z, r] of [[4.6, 1.3, 0.27], [3.55, -3.03, 0.31], [-3.5, 1.35, 0.45]]) this.forest.block(x, z, r); // chopping block, rain barrel, chimney

    this._ways();
    this._items();
    this.director = new Director(this, ctx, lengthScale, night);
  }

  /**
   * How the monsters get about. Outside, the cabin and porch are one solid box (plus a margin for
   * a body), with a way onto the deck through the gap in the railing. Inside, round the furniture.
   */
  _ways() {
    const M = 0.45, EXT = 0.24, inside = (p) => this.isInside(p);
    const nav = {
      box: [-(HALF_X + R + EXT) - M, HALF_X + R + EXT + M, -(HALF_Z + R + EXT) - M, PORCH.z1 + M],
      porch: [PORCH.x0, PORCH.x1, PORCH.z0, PORCH.z1],
      gate: { x: PORCH.stepX, z: PORCH.z1 + 0.7 },
      porchIn: { x: PORCH.stepX, z: PORCH.z1 - 0.5 },
    };
    const body = 0.24, near = [];
    const floor = new FloorMap([-IN_X, IN_X, -IN_Z, IN_Z], (x, z) => {
      for (const y of [0.36, 0.7, 1.05, 1.4]) {
        _v.set(x, y, z);
        for (const c of this.world.gather(_v, _v, body, near)) if (!c.owner?.door && c.penetration(_v, body, _k) > 0) return true;
      }
      return false;
    });
    const doors = this.entrances.filter((e) => e.kind === 'door').map((e) => ({
      door: e, inside: floor.nearest(e.center.clone().addScaledVector(e.normal, -0.75)), middle: e.center, outside: e.outside,
      // Going out they open it themselves (unless it's boarded). Coming in, it has to be open.
      passable: (goingOut) => (goingOut ? e.model.boardCount === 0 : e.model.openness > 0.75),
    }));
    this.ways = new Ways({ nav, floor, doors, inside });
    this.fuseSpot = new THREE.Vector3().copy({ y: 0, ...floor.nearest({ x: this.fuseBox.pos.x - 0.15, z: this.fuseBox.pos.z + 0.6 }) });
    // Where one coming through a window ends up has to be clear floor too.
    for (const e of this.entrances) if (!floor.isOpen(e.inside.x, e.inside.z)) { const p = floor.nearest(e.inside); e.inside.set(p.x, 0, p.z); }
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
    const model = new Entrance(o.id, o.kind, SLOT_HEIGHTS[o.kind].length);
    const e = {
      id: o.id, name: o.name, kind: o.kind, model, center, normal: w.normal.clone(), along,
      outside: center.clone().addScaledVector(w.normal, 1.0).setY(0),
      inside: center.clone().addScaledVector(w.normal, -1.3).setY(0),
      width: o.w, top: o.top, bottom: o.bottom,
      boards: SLOT_HEIGHTS[o.kind].map(() => null), slots: [], lastWatched: 0,
    };
    // Where boards go: across the opening, on the inside face. Board faces point outward so
    // the nails show on the inside.
    const rotY = w.along === 'x' ? 0 : Math.PI / 2;
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0));
    if (w.normal.x + w.normal.z < 0) quat.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI, 0)));
    for (const y of SLOT_HEIGHTS[o.kind]) {
      e.slots.push({ pos: center.clone().setY(y).addScaledVector(w.normal, -SLOT_DEPTH), quat });
    }
    if (o.kind === 'door') this._makeDoor(b, e, o);
    this.entrances.push(e);
  }

  /**
   * A plank door, hinged on one side, swinging into the cabin. Doors only sit in the front and
   * back walls. Push it open from outside (or wider from inside once it's ajar), push it shut
   * from inside, or squeeze grip on a handle and pull. A slide bolt on the inside face, above the
   * handle: pull the trigger with your hand at its knob to throw it across or draw it back.
   */
  _makeDoor(b, e, o) {
    const hinge = o.hinge ?? -1, dir = -hinge, w = o.w;
    const pivot = new THREE.Group();
    pivot.position.copy(e.center).addScaledVector(e.along, hinge * w / 2).addScaledVector(e.normal, -(R - 0.035)).setY(0);
    this.group.add(pivot);
    const inSide = -e.normal.z; // the inside face is on this side of the panel (local z)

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
    // The bolt's back plate and the two staples it slides through.
    const by = 1.26, bx = dir * (w - 0.03 - 0.1);
    db.add('iron', box(0.16, 0.052, 0.008, 1), xform([bx, by, inSide * (pd / 2 + 0.004)]), 0x262626);
    for (const sx of [-0.055, 0.035]) db.add('iron', box(0.022, 0.036, 0.026, 1), xform([bx + dir * sx, by, inSide * (pd / 2 + 0.017)]), 0x1e1e1e);
    db.build(pivot, { door: this.mats.door, iron: this.mats.iron });

    // The bolt itself slides: a square rod with a knob to flick it by.
    const bolt = new THREE.Group();
    const knobMat = PS1.material({ color: 0x7a5a2a, emissive: 0x000000 });
    const rod = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.016, 0.016), this.mats.bolt);
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.05, 6), knobMat);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(dir * -0.025, 0, inSide * 0.03);
    bolt.add(rod, knob);
    const boltX = dir * (w - 0.03 - 0.075); // drawn back: its tip just short of the latch edge
    bolt.position.set(boltX, by, inSide * (pd / 2 + 0.017));
    pivot.add(bolt);
    // The keeper it slides into, fixed to the log by the latch side of the doorway.
    const keeper = pivot.position.clone().add(new THREE.Vector3(dir * (w + 0.016), by, inSide * (pd / 2 + 0.017)));
    b.add('iron', box(0.034, 0.05, 0.03, 1), xform(keeper.toArray()), 0x1e1e1e);

    // A note by the bolt while your hand is near it: what the trigger will do.
    const label = textPanel(0.25, 0.055, { px: 320, bg: 'rgba(8,7,6,0.78)', fg: '#efe4cc', font: 'bold 30px system-ui, sans-serif' });
    label.position.set(bx, by + 0.085, inSide * (pd / 2 + 0.035));
    if (inSide < 0) label.rotation.y = Math.PI;
    label.visible = false;
    pivot.add(label);

    // Collider stand-in (a unit box scaled to the panel), and the handles you take hold of.
    const panel = new THREE.Object3D();
    panel.position.set(dir * (0.03 + pw / 2), y0 + ph / 2, 0);
    panel.scale.set(pw, ph, pd + 0.02);
    const handle = new THREE.Object3D();
    handle.position.set(hx, 1.0, inSide * (pd / 2 + 0.045));
    const handleOut = new THREE.Object3D();
    handleOut.position.set(hx, 1.0, -inSide * (pd / 2 + 0.045));
    pivot.add(panel, handle, handleOut);
    const collider = this.addCollider(new BoxCollider(new THREE.Vector3(), new THREE.Vector3(), null, e));
    collider.yieldTo = (from, to, r) => this._yieldDoor(e, from, to, r);
    e.door = {
      pivot, panel, handle, handleOut, collider, bolt, boltX, knob, knobMat, label, dir,
      sign: -e.normal.z * hinge, rattle: 0,
      hinge: pivot.position.clone(), u0: e.along.clone().multiplyScalar(dir), w: e.normal.clone().negate(),
      y0, y1: y0 + ph, reach: w - 0.03,
      boltT: 0, moved: 0, creak: 0, jiggle: 0, refused: 0, near: false, heldLocal: false, labelText: '', ajar: false,
    };
    this._syncDoor(e);

    // Threshold board across the bottom of the opening.
    const th = e.center.clone().setY(FLOOR / 2 + 0.005);
    b.add('trim', box(w, FLOOR + 0.01, T + 0.04, 0.6), xform(th.toArray()), 0.5);
    this.addCollider(new BoxCollider(th, new THREE.Vector3(w / 2, FLOOR / 2 + 0.005, T / 2 + 0.02)));
  }

  _syncDoor(e) {
    const d = e.door;
    const jitter = d.rattle > 0 ? Math.sin(performance.now() * 0.06) * 0.05 * Math.min(1, d.rattle) : 0;
    d.pivot.rotation.y = d.sign * (e.model.openness * DOOR_SWING + Math.max(0, jitter));
    d.bolt.position.x = d.boltX + d.dir * BOLT_TRAVEL * d.boltT;
    d.collider.syncFromMesh(d.panel);
  }

  // ---------- doors: your hands, the bolt, the swing ----------

  /** Where a point is around a door's hinge: angle from the shut panel (into the cabin positive), and distance. */
  _doorPolar(e, p) {
    const d = e.door;
    const dx = p.x - d.hinge.x, dz = p.z - d.hinge.z;
    const px = dx * d.u0.x + dz * d.u0.z, pw = dx * d.w.x + dz * d.w.z;
    return { phi: Math.atan2(pw, px), rho: Math.hypot(px, pw) };
  }

  /**
   * A hand or head pushes on a door (the collision world asks before it blocks): swing it out
   * of the way, if it can go that way. From outside it swings in, unless it's bolted or
   * boarded; from inside it swings back toward shut, and stops there.
   */
  _yieldDoor(e, from, to, r) {
    const d = e.door, m = e.model;
    if (to.y < d.y0 - r || to.y > d.y1 + r) return false;
    const pt = this._doorPolar(e, to);
    if (pt.rho < 0.06 || pt.rho > d.reach + r * 0.5) return false;
    const a = m.openness * DOOR_SWING;
    const gap = Math.asin(Math.min(1, (r + 0.045) / Math.max(pt.rho, r + 0.045)));
    let want;
    if (this._doorPolar(e, from).phi < a) {
      if (!m.canOpen) { d.refused = 0.25; return false; }
      want = Math.min(DOOR_SWING, Math.max(a, pt.phi + gap));
    } else {
      want = Math.max(0, Math.min(a, pt.phi - gap));
    }
    if (Math.abs(want - a) < 1e-4) return false;
    this._setDoorOpen(e, want / DOOR_SWING, true);
    return true;
  }

  /**
   * Swing a door to `open` (0 shut .. 1 wide). `local`: your own hands did it (on a guest's
   * headset that's sent to the host).
   */
  _setDoorOpen(e, open, local = false) {
    const before = e.model.openness;
    e.model.openness = THREE.MathUtils.clamp(open, 0, 1);
    if (e.model.openness === before) return;
    this._syncDoor(e);
    this._doorMoved(e, before);
    if (local) this.onDoorMoved?.(e);
  }

  /** The latch giving and catching, and a creak now and then while it swings. */
  _doorMoved(e, before) {
    const d = e.door, now = e.model.openness;
    const at = d.handle.getWorldPosition(_k);
    if (before < 0.012 && now >= 0.012) this.ctx.sfx.play('door_open', at, { volume: 0.9 });
    // The latch catches once it's back in the frame, however slowly it was pushed there.
    if (now > 0.04) d.ajar = true;
    else if (d.ajar && now < 0.012) { d.ajar = false; this.ctx.sfx.play('door_shut', at); }
    d.moved += Math.abs(now - before);
    if (d.moved > 0.12 && d.creak <= 0 && now > 0.05) {
      this.ctx.sfx.play('door_swing', at, { volume: 0.5 });
      d.creak = 1.2;
      d.moved = 0;
    }
  }

  /** Throw the bolt across, or draw it back. `local`: your own hand did it. */
  toggleLock(e, local = true) {
    const m = e.model, d = e.door;
    const on = !m.locked;
    if (!m.setLocked(on)) {
      if (local && m.boltBroken) this.ctx.player.banner('', 'The bolt has been torn out of the frame.', '#ffb070');
      return false;
    }
    this.ctx.sfx.play(on ? 'door_lock' : 'door_unlock', d.knob.getWorldPosition(_k));
    if (local) this.onLockToggled?.(e, on);
    return true;
  }

  /** Is this point a hand flat against the inside face of the door? */
  _againstInside(e, p) {
    const d = e.door;
    if (p.y < d.y0 || p.y > d.y1) return false;
    const pp = this._doorPolar(e, p);
    const a = e.model.openness * DOOR_SWING;
    if (pp.phi <= a || pp.rho > d.reach || pp.rho < 0.1) return false;
    return pp.rho * Math.sin(Math.min(Math.PI / 2, pp.phi - a)) < 0.12;
  }

  /** Squeezing grip by a door handle (nothing else to pick up there): take hold of it. */
  grabFixture(h) {
    for (const e of this.entrances) {
      if (e.kind !== 'door') continue;
      const d = e.door;
      for (const handle of [d.handle, d.handleOut]) {
        if (h.position.distanceTo(handle.getWorldPosition(_k)) > HANDLE_REACH) continue;
        h.fixture = { door: e, handle, offset: this._doorPolar(e, h.position).phi - e.model.openness * DOOR_SWING };
        d.collider.blocksHands = false; // the hand moving it mustn't also bump into it
        return true;
      }
    }
    return false;
  }

  releaseFixture(h) {
    const e = h.fixture?.door;
    h.fixture = null;
    if (e && !this.ctx.player.hands.some(o => o.fixture?.door === e)) e.door.collider.blocksHands = true;
  }

  /**
   * Your own hands on the doors, every frame (the host's game and everyone else's): a handle in
   * your grip swings the door with your hand, the trigger at the bolt's knob works the bolt, a
   * hand against the inside holds it.
   */
  _doorHands() {
    const player = this.ctx.player;
    const xr = this.ctx.renderer?.xr?.isPresenting;
    for (const e of this.entrances) {
      if (e.kind !== 'door') continue;
      const d = e.door, m = e.model;
      let held = !!e.desktopHeld, near = false;
      const knob = d.knob.getWorldPosition(_k).clone();
      for (const h of player.hands) {
        if (h.fixture?.door === e) {
          held = true;
          const a = m.openness * DOOR_SWING;
          const want = THREE.MathUtils.clamp(this._doorPolar(e, h.position).phi - h.fixture.offset, 0, DOOR_SWING);
          if (want > a + 0.01 && !m.canOpen) {
            if (d.jiggle <= 0) { this.ctx.sfx.play('door_locked', knob); player.buzz(h, 0.6, 80); d.jiggle = 1.1; }
          } else if (Math.abs(want - a) > 1e-4) this._setDoorOpen(e, want / DOOR_SWING, true);
          if (h.position.distanceTo(h.fixture.handle.getWorldPosition(_v)) > 0.3) this.releaseFixture(h);
        }
        if (!xr) continue;
        if (h.collider === d.collider || this._againstInside(e, h.position)) held = true;
        const inside = this._doorPolar(e, h.position).phi > m.openness * DOOR_SWING;
        const dk = h.position.distanceTo(knob);
        if (inside && dk < 0.25) near = true;
        if (h.triggerDown && inside && dk < BOLT_REACH) {
          if (this.toggleLock(e)) player.buzz(h, 0.7, 60);
          else player.buzz(h, 0.3, 30);
        }
      }
      // Pushing on a bolted or boarded door from outside: it won't give.
      if (d.refused > 0 && d.jiggle <= 0) { this.ctx.sfx.play('door_locked', knob, { volume: 0.8 }); d.jiggle = 1.4; }
      d.near = near;
      d.heldLocal = held;
    }
  }

  /** Every frame, host or not: the bolt sliding, the note by it, timers. */
  _doorFrame(e, dt) {
    const d = e.door, m = e.model;
    d.jiggle = Math.max(0, d.jiggle - dt);
    d.creak = Math.max(0, d.creak - dt);
    d.refused = Math.max(0, d.refused - dt);
    d.moved = Math.max(0, d.moved - dt * 0.2);
    d.boltT += ((m.locked ? 1 : 0) - d.boltT) * Math.min(1, dt * 18);
    d.knobMat.emissive.setHex(d.near ? 0x5a3c12 : 0x000000);
    d.label.visible = d.near;
    if (d.near) {
      const text = m.boltBroken ? 'Bolt torn out' : m.locked ? 'Trigger: unlock' : m.openness > 0.02 ? 'Shut it to bolt it' : 'Trigger: lock';
      if (text !== d.labelText) { d.labelText = text; d.label.set([text]); }
    }
    this._syncDoor(e);
  }

  /** Keyboard players: L by a door, from inside, works the bolt. */
  desktopLock(player) {
    const e = this._nearestDoor(player.headPos, 1.8);
    if (!e) return;
    if (!this.isInside(player.headPos)) { this.ctx.sfx.play('door_locked', e.center, { volume: 0.8 }); return; }
    this.toggleLock(e);
  }

  _nearestDoor(p, max) {
    let best = null, bd = max;
    for (const e of this.entrances) {
      if (e.kind !== 'door') continue;
      const dist = Math.hypot(p.x - e.center.x, p.z - e.center.z);
      if (dist < bd) { best = e; bd = dist; }
    }
    return best;
  }

  /** What's left of a window: the sash frame in the middle of the wall and a few shards of glass. */
  _sash(b, e) {
    const yaw = e.along.x ? 0 : Math.PI / 2;
    const at = (u, y) => e.center.clone().addScaledVector(e.along, u).setY(y).toArray();
    const w = e.width - 0.05, fw = 0.045, mid = (e.top + e.bottom) / 2;
    const lo = e.bottom + 0.012, hi = e.top - 0.012;
    const bar = (bw, bh, bd, u, y) => {
      b.add('trim', box(bw, bh, bd, 0.6), xform(at(u, y), [0, yaw, 0]), 0.72);
      this.solidBox([bw, bh, bd], xform(at(u, y), [0, yaw, 0]), { thin: true });
    };
    bar(w, fw, 0.04, 0, lo + fw / 2);
    bar(w, fw, 0.04, 0, hi - fw / 2);
    bar(w, 0.04, 0.05, 0, mid);
    for (const s of [-1, 1]) bar(fw, hi - lo, 0.04, s * (w / 2 - fw / 2), mid);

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

  /** Two shaded lamps hanging from the beams, fed by the generator out in the woods. */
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
      this.lamps.push({ bulb, light, base: 3, home: light.position.clone() });
      this.solidPost([x, y + 0.01, z], [x, y + 0.11, z], 0.16, 0.02, { thin: true });
    }
  }

  /**
   * The fuse box by the back window. There's no switch here: the power is made out in the woods,
   * and its cable goes out through the wall behind the box. A note on it says where to look.
   */
  _fuseBox(b) {
    const pos = new THREE.Vector3(2.5, 1.15, -IN_Z + 0.055);
    b.add('paint', box(0.32, 0.42, 0.09, 1), xform(pos.toArray()), 0x4a4d52);
    b.add('paint', box(0.34, 0.025, 0.11, 1), xform([pos.x, pos.y + 0.22, pos.z + 0.01]), 0x3a3c40);
    b.add('paint', box(0.03, H - 0.2 - (pos.y + 0.21), 0.03, 1), xform([pos.x + 0.11, (H - 0.2 + pos.y + 0.21) / 2, -IN_Z + 0.025]), 0x2a2a2a);
    this.solidBox([0.33, 0.44, 0.1], xform(pos.toArray()), { owner: 'fusebox' });
    const note = paintedPanel(0.24, 0.2, (g, W, H) => {
      g.fillStyle = '#cbbf98'; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(90,60,30,0.25)'; g.fillRect(0, 0, W, H * 0.12); g.fillRect(0, H * 0.9, W, H * 0.1);
      g.fillStyle = '#2a1812'; g.textAlign = 'center';
      g.font = `bold ${Math.round(H * 0.19)}px "Segoe Print", "Comic Sans MS", cursive`;
      g.fillText('LIGHTS OUT?', W / 2, H * 0.34);
      g.font = `bold ${Math.round(H * 0.15)}px "Segoe Print", "Comic Sans MS", cursive`;
      g.fillText('Follow the wire', W / 2, H * 0.58);
      g.fillText('to the generator', W / 2, H * 0.79);
    }, { px: 256 });
    note.position.copy(pos).add(new THREE.Vector3(0, -0.06, 0.047));
    note.rotation.z = 0.03;
    const pilot = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), this.mats.pilotOn);
    pilot.position.copy(pos).add(new THREE.Vector3(0.1, 0.135, 0.048));
    this.group.add(note, pilot);
    this.fuseBox = { pos, pilot, told: 0 };
  }

  _items() {
    const hammer = new Hammer(this.group);
    hammer.object.position.set(TABLE.x - 0.1, TABLE.y + hammer.restHeight, TABLE.z - 0.05);
    hammer.layFlat();
    this.items.push(hammer);
    this.hammer = hammer;

    const lay = (x, y, z, yaw) => {
      const b = new Board(this.group);
      b.object.position.set(x, y, z);
      b.object.rotation.set(0, yaw, 0);
      b.layFlat();
      this.addCollider(b.hitbox);
      this.items.push(b);
    };
    // A stack of boards inside, along the left wall...
    for (let i = 0; i < 5; i++) lay(-2.66, FLOOR + 0.021 + i * 0.042, -1.4, Math.PI / 2 + 0.1 * (i % 2));
    // ...and more out in the clearing for whoever goes to get them at dusk.
    const rnd = seeded(3);
    for (let i = 0, placed = 0; placed < 9 && i < 60; i++) {
      const a = placed / 9 * Math.PI * 2 + rnd() * 0.5, d = 5.2 + rnd() * 3.8;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      if (x > YARD[0] && x < YARD[1] && z > YARD[2] && z < YARD[3]) continue;
      lay(x, 0.021, z, rnd() * 3);
      placed++;
    }
    // Hold a board up to a window or door and this shows where it'll go.
    this.place = new THREE.Mesh(new THREE.BoxGeometry(BOARD_SIZE.w, BOARD_SIZE.h, BOARD_SIZE.d),
      new THREE.MeshBasicMaterial({ color: 0xffd8a0, transparent: true, opacity: 0.22, depthWrite: false }));
    this.place.visible = false;
    this.group.add(this.place);
    this._fitBoards();
  }

  /** Every board's hitbox to where the board is now. */
  _fitBoards() { for (const it of this.items) it.fit?.(); }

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

  /**
   * Every frame, host or not: the generator out in the woods, whether its power gets here, and your
   * hands on its lever (or on the fuse box, which can't help you).
   */
  _electrics(dt) {
    const on = this.director.powerOn, gen = this.generator, sfx = this.ctx.sfx, player = this.ctx.player;
    if (on !== gen.on) {
      if (gen.on !== null) {
        if (on) { sfx.play('generator_lever', gen.leverPos, { volume: 1.2 }); sfx.play('generator_start', gen.pos, { volume: 1.3 }); }
        else sfx.play('generator_stop', gen.pos, { volume: 1.2 });
      }
      sfx.loop('generator', on ? 1 : 0, on ? 2 : 0.5, gen.pos);
    }
    gen.update(dt, on);
    this.fuseBox.pilot.material = on ? this.mats.pilotOn : this.mats.pilotOff;
    this.fuseBox.told = Math.max(0, this.fuseBox.told - dt);

    // You're never near both the cabin and the generator, so its work lamp borrows a cabin lamp's
    // light instead of costing the headset another one.
    const l = this.lamps[1];
    l.light.position.copy(player.headPos.distanceTo(gen.lampPos) < 32 ? gen.lampPos : l.home);

    for (const h of player.hands) {
      if (!h.touchedThisFrame) continue;
      if (h.collider?.owner === 'generator' && !on) { this.director.restorePower(); player.buzz(h, 1, 180); }
      if (h.collider?.owner === 'fusebox' && !on) this._fusesAreFine();
    }
  }

  _fusesAreFine() {
    if (this.fuseBox.told > 0) return;
    this.fuseBox.told = 4;
    this.ctx.sfx.play('fuse_dead', this.fuseBox.pos);
    this._tellYou('Nothing here works without power. Follow the wire out back to the generator.');
  }

  /** A board let go of: up it goes if you were holding it to a free place on a window or door. */
  onRelease(item, velocity) {
    if (item.kind === 'board' && !item.broken) {
      const at = this._placeFor(item.object.position);
      if (at && this._placeBoard(item, at.e, at.i)) return;
    }
    item.velocity.copy(velocity);
    item.resting = false;
  }

  /** The free place a board with its middle here is being held up to: {e, i}, or null. */
  _placeFor(pos) {
    let best = null, bestD = Infinity;
    for (const e of this.entrances) e.slots.forEach((slot, i) => {
      if (e.model.slots[i].state !== 'empty') return;
      _v.copy(pos).sub(slot.pos);
      const along = Math.abs(_v.dot(e.along)), up = Math.abs(_v.y), into = -_v.dot(e.normal); // into the room
      if (along > UP_TO.along || up > UP_TO.up || into > UP_TO.into || into < -UP_TO.out) return;
      const d = up + (along + Math.abs(into)) / 2;
      if (d < bestD) { best = { e, i }; bestD = d; }
    });
    return best;
  }

  /** Someone took this: whatever was lying on it comes down. */
  _unsettle(item) {
    const p = item.object.position;
    for (const it of this.items) {
      const o = it.object.position;
      if (it !== item && it.resting && !it.slot && !it.heldBy && o.y > p.y - 0.05 && Math.hypot(o.x - p.x, o.z - p.z) < 1.2) it.resting = false;
    }
  }

  /** The nearest window or door with room for a board (keyboard players stand by it). */
  _entranceForBoard(pos, maxDist) {
    let best = null, bestD = maxDist;
    for (const e of this.entrances) {
      if (e.model.freeSlot() < 0) continue;
      const d = pos.distanceTo(e.center);
      if (d < bestD) { best = e; bestD = d; }
    }
    return best;
  }

  /** While you hold a board up to a free place: a faint outline of it there. */
  _showPlace() {
    const { left, right, desktopHeld, headPos } = this.ctx.player;
    let at = null, by = null;
    for (const h of [left, right]) if (h.held?.kind === 'board' && !h.held.broken && (at = this._placeFor(h.held.object.position))) { by = h; break; }
    if (!at && desktopHeld?.kind === 'board') { const e = this._entranceForBoard(headPos, 2.5); at = e && { e, i: e.model.freeSlot() }; }
    if (at && !this.place.visible && by) this.ctx.player.buzz(by, 0.2, 20);
    this.place.visible = !!at;
    if (!at) return;
    this.place.position.copy(at.e.slots[at.i].pos);
    this.place.quaternion.copy(at.e.slots[at.i].quat);
  }

  _placeBoard(board, e, i = e.model.freeSlot()) {
    if (i < 0 || !e.model.placeBoard(i)) return false;
    this._putUp(board, e, i);
    this.ctx.sfx.play('board_place', board.object.position);
    return true;
  }

  /** The board itself, up in its place with a nail started in each end. */
  _putUp(board, e, i) {
    e.boards[i] = board;
    board.slot = { entrance: e, index: i };
    board.object.position.copy(e.slots[i].pos);
    board.object.quaternion.copy(e.slots[i].quat);
    board.object.scale.x = 1;
    board.velocity.set(0, 0, 0);
    board.resting = true;
    board.setNails(e.model.slots[i].home);
    board.fit();
  }

  /** And off again (whatever happens to it next). */
  _takeDown(e, i) {
    const b = e.boards[i];
    if (!b) return null;
    e.boards[i] = null;
    b.slot = null;
    b.setNails(null);
    b.fit();
    return b;
  }

  /** Knock a board off its slot. Nailed boards that break are left as useless halves. */
  _dropBoard(e, i, broke) {
    const b = this._takeDown(e, i);
    if (!b) return;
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
      const wasNailed = e.boards[res.slot]?.home === 3;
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
    } else if (res.type === 'lockHit') {
      sfx.play('door_push', e.center);
      sfx.play('door_locked', e.center, { volume: 1.2 });
      if (e.door) e.door.rattle = Math.max(e.door.rattle, 0.7);
    } else if (res.type === 'lockBreak') {
      sfx.play('board_break', e.center);
      sfx.play('door_slam', e.center);
      if (e.door) e.door.rattle = 1.2;
      this.ctx.player.banner('', `The bolt on the ${e.name} tore loose!`, '#ff8a70');
    }
    // Feel it through your hands if you're touching that entrance.
    for (const h of this.ctx.player.hands) {
      const c = h.collider;
      if (c && (c.owner === e || e.boards.includes(c.owner))) this.ctx.player.buzz(h, 0.8, 120);
    }
  }

  /** Someone hit a monster with the hammer. i: which of the director's creatures. */
  hitMonster(i) {
    this.director.creatures[i]?.hit();
  }

  /** A new day: broken boards are gone, whole ones lie out in the clearing again, bolts are mended. */
  restock() {
    for (const e of this.entrances) if (e.kind === 'door') e.model.mendBolt();
    const rnd = Math.random;
    for (const it of this.items) {
      if (it.kind !== 'board' || !it.broken || it.slot || it.heldBy) continue;
      it.repair();
      for (let i = 0; i < 30; i++) {
        const a = rnd() * Math.PI * 2, d = 5.2 + rnd() * 3.8;
        const x = Math.cos(a) * d, z = Math.sin(a) * d;
        if (x > YARD[0] && x < YARD[1] && z > YARD[2] && z < YARD[3]) continue;
        it.object.position.set(x, 0.021, z);
        break;
      }
      it.object.rotation.set(0, rnd() * 3, 0);
      it.layFlat();
      it.velocity.set(0, 0, 0);
      it.resting = true;
    }
  }

  /** The hammer in your hand, every frame: what its head came down on, if anything. */
  _hammering(dt) {
    const hammer = this.hammer, player = this.ctx.player, hand = player.hands.find((h) => h.held === hammer);
    if (!hand) return;
    // A swing that connects with a monster staggers it, or drives it off.
    if (hammer.cooldown <= 0 && hammer.headVelocity.length() > SWING) {
      const hit = this.director.creatures.findIndex((c) => c.hitTest(hammer.lastHeadPos, hammer.headPos));
      if (hit >= 0) {
        this.hitMonster(hit);
        hammer.cooldown = 0.5;
        player.buzz(hand, 1, 160);
        return;
      }
    }
    this.hinted = Math.max(0, (this.hinted ?? 0) - dt);
    const { blow } = hammer;
    if (!blow) return;
    if (blow.speed < BLOW) { player.buzz(hand, 0.15, 15); return; } // only resting it there
    const board = blow.collider.owner?.kind === 'board' ? blow.collider.owner : null;
    if (board?.slot) {
      const { entrance: e, index: i } = board.slot, nail = board.nailAt(blow.point, blow.normal);
      if (nail >= 0 && !(board.home & (1 << nail))) {
        this._nail(e, i, nail);
        player.buzz(hand, 1, 60);
        return;
      }
      if (e.model.slots[i].state === 'loose' && this.hinted <= 0) {
        this.hinted = 20;
        this._tellYou('Hit the ends of the board, where a nail is still sticking out.');
      }
    }
    this.ctx.sfx.play('hammer_knock', blow.point, { volume: Math.min(1, 0.25 + blow.speed / 8) });
    player.buzz(hand, Math.min(0.7, 0.2 + blow.speed / 10), 35);
  }

  /** A hammer blow on a nail of a board (0 the left one, 1 the right one). */
  _nail(e, i, nail) {
    const b = e.boards[i], done = e.model.hammer(i, nail);
    b.setNails(e.model.slots[i].home);
    this.ctx.sfx.play(done ? 'board_nailed' : 'nail_hit', b.nailPos(nail));
  }

  /** A word for you alone. */
  _tellYou(text) {
    const say = ['', text, '#ffd9a0'];
    if (this.ctx.net) this.ctx.net.bannerFor(null, ...say); else this.ctx.player.banner(...say);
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
      const hit = this.director.creatures.findIndex((c) => c.root.visible && c.facePos().distanceTo(head) < 2.4);
      if (hit >= 0) { this.hitMonster(hit); return; }
      let best = null, bestD = 2.2;
      for (const e of this.entrances) e.boards.forEach((b, i) => {
        if (b && e.model.slots[i].state === 'loose') {
          const d = b.object.position.distanceTo(head);
          if (d < bestD) { best = [e, i]; bestD = d; }
        }
      });
      if (best) this._nail(...best, best[0].model.nailOut(best[1]));
      return;
    }
    if (head.distanceTo(this.generator.leverPos) < 2.2) { this.director.restorePower(); return; }
    if (!this.power && head.distanceTo(this.fuseBox.pos) < 1.8) { this._fusesAreFine(); return; }
    // By a door with your hands free: open it, or shut it.
    const e = this._nearestDoor(head, 1.8);
    if (!e) return;
    if (e.model.openness > 0.3) this._setDoorOpen(e, 0, true);
    else if (e.model.canOpen) this._setDoorOpen(e, 0.85, true);
    else this.ctx.sfx.play('door_locked', e.center, { volume: 0.9 });
  }

  desktopHoldDoor(player, holding) {
    for (const e of this.entrances) {
      if (e.kind === 'door') e.desktopHeld = holding && player.headPos.distanceTo(e.center) < 2.2;
    }
  }

  // ---------- the build menu ----------

  /** What the build menu offers here. */
  buildOptions() { return [{ id: 'hammer', label: 'Hammer', note: 'into your hand' }]; }

  /** From the build menu: put a tool in your hand. Returns true if it's there. */
  equip(id, handName = 'right') {
    if (id !== 'hammer') return false;
    const p = this.ctx.player, hm = this.hammer;
    if (hm.heldBy === 'left' || hm.heldBy === 'right') return true; // you have it already
    if (hm.heldBy) { p.banner('', 'Someone else has the hammer.', '#ffd9a0'); return false; }
    return p.putInHand(handName, hm);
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

    // Doors: your hands on them (handles, the bolt), then the creature's side of them.
    this._doorHands();
    for (const e of this.entrances) {
      if (e.kind !== 'door') continue;
      const d = e.door, m = e.model;
      m.held = d.heldLocal || !!this.ctx.net?.doorHeld(e.id); // other players' hands count too
      m.closing = !!e.desktopHeld;
      const before = m.openness;
      m.update(dt);
      if (m.openness !== before) this._doorMoved(e, before);
      if (d.rattle > 0 && d.rattle - dt <= 0.9 && d.rattle > 0.9) this.ctx.sfx.play('door_creak', e.center, { volume: 0.6 });
      d.rattle = Math.max(0, d.rattle - dt);
      this._doorFrame(e, dt);
    }

    this._electrics(dt);

    // Loose items fall; boards being hit shake.
    for (const it of this.items) {
      const p = it.object.position;
      if (it.heldBy && !it.wasHeld) this._unsettle(it);
      it.wasHeld = !!it.heldBy;
      it.updateLoose(dt, this);
      if (it.bumped > 1.2) this.ctx.sfx.play('item_land', p, { volume: Math.min(0.9, it.bumped / 6) });
      if (it.shake > 0) {
        it.shake -= dt;
        p.copy(it.slot ? it.slot.entrance.slots[it.slot.index].pos : p)
          .addScaledVector(it.slot ? it.slot.entrance.normal : _v.set(0, 0, 0), -Math.sin(it.shake * 40) * 0.015);
      }
    }
    this._handiwork(dt);

    this.director.update(dt);
  }

  /** Boards and the hammer in your own hands, every frame, host or not. */
  _handiwork(dt) {
    this._fitBoards();
    this._showPlace();
    this._hammering(dt);
  }

  statusLines() { return this.director.statusLines(); }

  dispose(scene) {
    this.director.dispose();
    super.dispose(scene);
  }
}
