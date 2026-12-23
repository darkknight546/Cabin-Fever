// The match: a log cabin in a clearing in the woods. Board up the windows, hold the doors,
// survive until sunrise.
//
// The scenery (log walls, roof, porch, yard, furniture) comes from cabin-build.js, merged into a
// handful of meshes. This file owns everything that plays: the wall colliders, the openings and
// their board slots, the doors, the lamps, the breaker box and the big flashlight that plugs into it
// (flashlight.js). Their power comes from the generator out in the woods (generator.js). And each headset
// sees to its own player here once they're dead (_yourself).
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { Level, tex, textPanel, paintedPanel } from './common.js';
import { BoxCollider } from '../collision.js';
import { Entrance } from '../game/barricade.js';
import { Board, Hammer, BOARD_SIZE } from '../game/items.js';
import { Flashlight } from '../game/flashlight.js';
import { Director } from '../game/director.js';
import { loadProp } from '../models.js';
import { FloorMap, Ways } from '../game/nav.js';
import { buildForest } from './forest.js';
import { Generator, buildWire, GENERATOR, TRAIL } from './generator.js';
import { Crates } from './crates.js';
import { Batch, box, xform, seeded, solids } from './build.js';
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
const LOCK = { along: 0.87, y: 1.26 }; // the keyhole in the outside of a door: this far from its hinge, and how high
// Boards go on the inside face, just clear of the casing trim around the opening, at these heights.
const SLOT_DEPTH = R + 0.035 + BOARD_SIZE.d / 2 + 0.006;
const SLOT_HEIGHTS = { window: [0.93, 1.2, 1.47], door: [0.66, 1.38] }; // a door's keep clear of its handle and bolt
// A board you're holding goes up if its middle is this near to a free place for one.
const UP_TO = { along: 0.5, up: 0.4, into: 0.4, out: 0.15 };
const BLOW = 1.1;       // the hammer drives a nail coming down on it at least this fast (metres a second)
const SWING = 1.6;      // ...and hurts a monster
// The yard around the cabin that the woods keep clear of: x0, x1, z0, z1.
const YARD = [-4.3, 5.3, -4.0, 4.9];
const PLAYERS = 8;      // as many as fit in a room: each has a hammer of their own
const DARK = 1.7;       // seconds it stays black when you die, or come back
const BREAKERS = new THREE.Vector3(2.5, 1.17, -IN_Z); // the middle of the breaker box's back, on the back wall
// Furniture the flashlight's cable lies over (or under): x0, x1, y0, y1, z0, z1. The table, the bed, the stove.
const FURNITURE = [[2.1, 2.84, 0.68, 0.76, -1.92, -0.58], [1.95, 2.87, 0.43, 0.6, 0.66, 2.42], [-2.75, -2.15, 0, 0.76, 1.03, 1.67]];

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

const FLASH = new THREE.Color(0xf2f6ff);
const _v = new THREE.Vector3();
const _k = new THREE.Vector3();

export class CabinLevel extends Level {
  /** seed: where the supply crates are this time (everyone in a room has the same one). */
  constructor(ctx, { lengthScale = 1, night = 1, seed = Math.floor(Math.random() * 1e6) } = {}) {
    super(ctx.world, ctx.scene);
    this.ctx = ctx;
    this.seed = seed;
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
      pilotOff: PS1.material({ color: 0x24110c }),
    });

    const b = new Batch();
    buildYard(b, this);
    for (const [name, w] of Object.entries(WALLS)) this._wall(b, name, w);
    this._corners();
    buildRoof(b, this);
    const porch = buildPorch(b, this);
    buildInterior(b, this);
    this.addCollider(new BoxCollider(new THREE.Vector3(0, FLOOR / 2, 0), new THREE.Vector3(IN_X, FLOOR / 2, IN_Z)));
    for (const e of this.entrances) if (e.kind === 'window') { curtains(b, this, e); this._sash(b, e); }
    this._lamps(b);
    this._breakerBox();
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
      gap: [PORCH.posts[1], PORCH.posts[2], PORCH.postZ],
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
    // Where one coming through a window ends up has to be clear floor too.
    for (const e of this.entrances) if (!floor.isOpen(e.inside.x, e.inside.z)) { const p = floor.nearest(e.inside); e.inside.set(p.x, 0, p.z); }
  }

  // ---------- building ----------

  _wall(b, name, w) {
    const ops = OPENINGS.filter(o => o.wall === name).sort((a, c) => a.u - c.u)
      .map(o => ({ ...(o.kind === 'door' ? DOOR : WINDOW), ...o }));
    buildWall(b, this, w, ops);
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

  /** The ends of the logs, sticking out past each corner of the cabin: a stack along each wall. */
  _corners() {
    const ext = 0.24, out = R + ext / 2;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      this.addCollider(new BoxCollider(new THREE.Vector3(sx * (HALF_X + out), H / 2, sz * HALF_Z), new THREE.Vector3(ext / 2, H / 2, R)));
      this.addCollider(new BoxCollider(new THREE.Vector3(sx * HALF_X, (H + R) / 2, sz * (HALF_Z + out)), new THREE.Vector3(R, (H + R) / 2, ext / 2)));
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
   * handle: pull the trigger with your hand at its knob to throw it across or draw it back. The
   * keyhole it's worked by from outside is where the crawler picks at it.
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
    // An iron plate with a keyhole on the outside.
    const lx = dir * LOCK.along, out = (z) => -inSide * (pd / 2 + z);
    db.add('iron', box(0.075, 0.13, 0.01, 1), xform([lx, LOCK.y, out(0.004)]), 0x3a3633);
    for (const s of [-1, 1]) db.add('iron', new THREE.CylinderGeometry(0.006, 0.006, 0.006, 6), xform([lx, LOCK.y + s * 0.05, out(0.01)], [Math.PI / 2, 0, 0]), 0x57514b);
    db.add('iron', new THREE.CylinderGeometry(0.011, 0.011, 0.003, 9), xform([lx, LOCK.y + 0.008, out(0.0095)], [Math.PI / 2, 0, 0]), 0x030303);
    db.add('iron', box(0.01, 0.03, 0.003, 1), xform([lx, LOCK.y - 0.01, out(0.0095)]), 0x030303);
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
      picked: 0, pickedTo: 0, jerk: 0, // how far the crawler has got with the bolt: 0 it's home, 1 it's drawn back
      lock: pivot.position.clone().addScaledVector(e.along, dir * LOCK.along).addScaledVector(e.normal, pd / 2).setY(LOCK.y),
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

  /** A monster throws it open (on every player's game: the others' are only shown it, and hear it from the host). */
  forceDoor(e, open) {
    if (this.mirror) e.model.openness = open; else this._setDoorOpen(e, open);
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

  /**
   * Somebody works the bolt by its knob (you, if `local`). While it's being picked it's still across,
   * only just: that throws it home again, and whatever is out there has to start over.
   */
  workBolt(e, local = true) {
    const d = e.door;
    if (!e.model.locked || !(d.picked > 0)) return this.toggleLock(e, local);
    d.picked = 0;
    this.ctx.sfx.play('door_lock', d.knob.getWorldPosition(_k));
    if (!this.mirror) this.director.crawler.shutOut(e);
    if (local) this.onLockToggled?.(e, true);
    return true;
  }

  /** Throw the bolt across, or draw it back. `local`: your own hand did it. */
  toggleLock(e, local = true) {
    const m = e.model, d = e.door;
    const on = !m.locked;
    if (!m.setLocked(on)) {
      if (local && m.boltBroken) this.ctx.player.banner('', 'The bolt has been torn out of the frame.', '#ffb070');
      return false;
    }
    d.picked = 0;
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

  /** Squeezing grip by the flashlight on its sill, a crate's lid or a door handle (nothing else to pick up there): take hold of it. */
  grabFixture(h) {
    if (this.flashlight.takeHold(h)) return true;
    const crate = this.crates.lidAt(h.position);
    if (crate >= 0) { this.openCrate(crate); return true; }
    for (const e of this.entrances) {
      if (e.kind !== 'door') continue;
      const d = e.door;
      for (const handle of [d.handle, d.handleOut]) {
        if (h.position.distanceTo(handle.getWorldPosition(_k)) > HANDLE_REACH || this.director.crawler.breaksIn(e)) continue;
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
        if (h.fixture?.door === e && this.director.crawler.breaksIn(e)) { this.releaseFixture(h); player.buzz(h, 1, 250); } // torn out of your hand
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
        if (h.triggerDown && inside && dk < BOLT_REACH && !player.watching) {
          if (this.workBolt(e)) player.buzz(h, 0.7, 60);
          else player.buzz(h, 0.3, 30);
        }
      }
      // Pushing on a bolted or boarded door from outside: it won't give.
      if (d.refused > 0 && d.jiggle <= 0) { this.ctx.sfx.play('door_locked', knob, { volume: 0.8 }); d.jiggle = 1.4; }
      d.near = near;
      d.heldLocal = held && !player.watching;
    }
  }

  /** Every frame, host or not: the bolt sliding, the note by it, timers. */
  _doorFrame(e, dt) {
    const d = e.door, m = e.model;
    d.jiggle = Math.max(0, d.jiggle - dt);
    d.creak = Math.max(0, d.creak - dt);
    d.refused = Math.max(0, d.refused - dt);
    d.moved = Math.max(0, d.moved - dt * 0.2);
    // While it's being picked the bolt creeps back out of its keeper: a jerk with every scrape, and it slips forward a little again.
    const picking = m.locked && d.picked > 0;
    if (picking && d.picked > d.pickedTo) d.jerk = 1;
    d.pickedTo = picking ? d.picked : 0;
    d.jerk *= Math.exp(-7 * dt);
    d.pickT = picking ? (d.pickT ?? 0) + dt : 0;
    const across = picking ? 1 - 0.75 * d.picked - 0.09 * d.jerk : m.locked ? 1 : 0;
    d.boltT += (across - d.boltT) * Math.min(1, dt * 25);
    d.knobMat.emissive.setHex(picking ? (d.pickT % 0.6 < 0.3 ? 0x8a2a10 : 0x3a1408) : d.near ? 0x5a3c12 : 0x000000);
    d.label.visible = d.near;
    if (d.near) {
      const text = m.boltBroken ? 'Bolt torn out' : picking ? 'Trigger: LOCK IT AGAIN' : m.locked ? 'Trigger: unlock' : m.openness > 0.02 ? 'Shut it to bolt it' : 'Trigger: lock';
      if (text !== d.labelText) { d.labelText = text; d.label.set([text]); }
    }
    this._syncDoor(e);
  }

  /** Keyboard players: L by a door, from inside, works the bolt. */
  desktopLock(player) {
    const e = this._nearestDoor(player.headPos, 1.8);
    if (!e) return;
    if (player.watching) return;
    if (!this.isInside(player.headPos)) { this.ctx.sfx.play('door_locked', e.center, { volume: 0.8 }); return; }
    this.workBolt(e);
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

  /** What's left of a window: the frame round the edge of it, open right across, and slivers of glass in its corners. */
  _sash(b, e) {
    const yaw = e.along.x ? 0 : Math.PI / 2;
    const at = (u, y) => e.center.clone().addScaledVector(e.along, u).setY(y).toArray();
    const w = e.width - 0.05, fw = 0.045, lo = e.bottom + 0.012, hi = e.top - 0.012;
    const S = solids(b, this), bar = (bw, bh, bd, u, y) => S.box('trim', [bw, bh, bd], xform(at(u, y), [0, yaw, 0]), 0.72);
    for (const y of [lo + fw / 2, hi - fw / 2]) bar(w, fw, 0.04, 0, y);
    for (const s of [-1, 1]) bar(fw, hi - lo, 0.04, s * (w / 2 - fw / 2), (lo + hi) / 2);

    const rnd = seeded(e.id.length * 13 + e.center.x * 7 + e.center.z * 3), iu = w / 2 - fw, pts = [];
    for (const su of [1, -1]) for (const sy of [1, -1]) {
      const cu = -su * iu, cy = sy > 0 ? lo + fw : hi - fw, a = 0.03 + rnd() * 0.06, c = 0.03 + rnd() * 0.07;
      pts.push([cu, cy], [cu + su * a, cy], [cu + su * a * 0.2 * rnd(), cy + sy * c]);
    }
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
    const beam = H - 0.2, S = solids(b, this);
    for (const x of [-1.5, 1.5]) {
      const y = 2.04, z = 0.0;
      b.add('paint', new THREE.CylinderGeometry(0.005, 0.005, beam - (y + 0.13), 3), xform([x, (beam + y + 0.13) / 2, z]), 0x141414);
      S.round('paint', 0.02, 0.02, 0.04, xform([x, y + 0.13, z]), 0x1e1e1e, 6);
      S.round('paint', 0.16, 0, 0.1, xform([x, y + 0.06, z]), 0x30443a, 12); // enamel shade
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), this.mats.lamp);
      bulb.position.set(x, y, z);
      const light = new THREE.PointLight(0xffb060, 3, 9, 1.4);
      light.position.set(x, y - 0.12, z);
      this.group.add(bulb, light);
      this.lamps.push({ bulb, light, base: 3, home: light.position.clone() });
    }
  }

  /**
   * The breaker box by the back window, its door hanging open: the lamps and the big flashlight run off
   * it. Nothing in it ever breaks. When its little lamp is dark, the generator out in the woods has
   * stopped (its orange cable comes in through the wall behind the box), and the note inside the door
   * says what to do.
   */
  _breakerBox() {
    this.breakers = { pilot: null, told: 0 };
    loadProp('breaker_box').then(({ root, parts }) => {
      if (this.gone) return;
      root.position.copy(BREAKERS);
      parts.NoteSpot.add(this._note());
      this.group.add(root);
      root.updateMatrixWorld(true);
      for (const { geometry, matrixWorld } of [parts.Body, parts.Door]) this.solidGeometry(geometry, { matrix: matrixWorld, owner: 'breakers', thin: true });
      this.mats.pilotOn = parts.Pilot.material;
      this.breakers.pilot = parts.Pilot;
      parts.LampSocket.getWorldPosition(this.flashlight.cable.socket);
    });
  }

  /** What to do when the lights go out, pinned up where you'll see it. */
  _note() {
    return paintedPanel(0.24, 0.2, (g, W, H) => {
      g.fillStyle = '#cbbf98'; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(90,60,30,0.25)'; g.fillRect(0, 0, W, H * 0.12); g.fillRect(0, H * 0.9, W, H * 0.1);
      g.fillStyle = '#2a1812'; g.textAlign = 'center';
      g.font = `bold ${Math.round(H * 0.155)}px "Segoe Print", "Comic Sans MS", cursive`;
      g.fillText('LIGHTS OUT?', W / 2, H * 0.34);
      g.font = `bold ${Math.round(H * 0.125)}px "Segoe Print", "Comic Sans MS", cursive`;
      g.fillText('Follow the wire', W / 2, H * 0.58);
      g.fillText('to the generator', W / 2, H * 0.79);
    }, { px: 256 });
  }

  _items() {
    // A hammer on the table, for anyone. (Everybody has one of their own as well: see below.)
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
    // Still more in the crates out in the woods.
    this.crates = new Crates(this, this.seed, this.items);
    // Each player's own hammer, put away until they call for it from the build menu.
    this.hammers = Array.from({ length: PLAYERS }, () => new Hammer(this.group));
    for (const hm of this.hammers) hm.object.visible = false;
    this.items.push(...this.hammers);
    // The big flashlight, plugged in at the breaker box and clamped to the sill beside it.
    this.flashlight = new Flashlight(this, new THREE.Vector3(BREAKERS.x - 0.09, BREAKERS.y - 0.306, BREAKERS.z + 0.05),
      { floor: FLOOR, walls: [IN_X - 0.02, IN_Z - 0.02], blocks: FURNITURE });
    this.items.push(this.flashlight);
    for (const c of [this.flashlight.hitbox, this.flashlight.rim]) this.addCollider(c);
    this.flashlight.clampTo(this.entrances.find((e) => e.id === 'back-window'));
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

  /** Inside the cabin's four walls? (Or no more than `spare` metres into them.) */
  isInside(p, spare = 0) { return Math.abs(p.x) < IN_X + spare && Math.abs(p.z) < IN_Z + spare; }

  /** Height of what you'd stand on at (x, z): the cabin floor, the porch, or the ground. */
  groundAt(x, z) {
    if (Math.abs(x) < IN_X && Math.abs(z) < IN_Z) return FLOOR;
    if (x > PORCH.x0 && x < PORCH.x1 && z > PORCH.z0 && z < PORCH.z1) return PORCH.top;
    return 0;
  }

  /** Every frame, host or not: how bright the cabin's lamps are. */
  setLamps(on, flicker = 0) {
    const eye = this.ctx.player.headPos, lent = this.lamps[1];
    const dim = 1 - 0.6 * this.flashlight.drain; // the big flashlight takes it out of them for a moment
    let lit = false;
    for (const l of this.lamps) {
      const f = on ? (1 - flicker * Math.random()) * dim : 0;
      l.light.intensity = l.base * f;
      l.bulb.material = f > 0.3 ? this.mats.lamp : this.mats.lampOff;
      lit ||= f > 0.3;
    }
    this.porchLamp.material = lit ? this.mats.lamp : this.mats.lampOff;
    // Another light would cost the headset a good deal, so one of these is lent out: to the flash of the
    // big flashlight while it lasts, and to the generator's work lamp, which is never near both.
    const { light } = lent, flash = this.flashlight.shine(eye), away = eye.distanceTo(this.generator.lampPos) < 32;
    light.position.copy(flash ? flash.at : away ? this.generator.lampPos : lent.home);
    light.color.setHex(0xffb060);
    light.distance = flash ? 36 : 9;
    light.decay = flash ? 1.1 : 1.4;
    if (flash) {
      light.color.lerp(FLASH, flash.white);
      light.intensity = (this.isInside(eye) ? 38 : 95) * flash.k; // (it's pointing the other way, if you're in here)
    } else light.intensity *= this.flashlight.returned;
  }

  /**
   * Every frame, host or not: the generator out in the woods, whether its power gets here, and your
   * hands on its lever (or on the breaker box, which can't help you).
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
    this.flashlight.update(dt, on);
    if (this.breakers.pilot) this.breakers.pilot.material = on ? this.mats.pilotOn : this.mats.pilotOff;
    this.breakers.told = Math.max(0, this.breakers.told - dt);

    for (const h of player.hands) {
      if (!h.touchedThisFrame || on || player.watching) continue;
      if (h.collider?.owner === 'generator') { this.director.restorePower(); player.buzz(h, 1, 180); }
      if (h.collider?.owner === 'breakers') this._breakersAreFine();
    }
  }

  _breakersAreFine() {
    if (this.breakers.told > 0) return;
    this.breakers.told = 4;
    this.ctx.sfx.play('breaker_dead', BREAKERS);
    this.tell('The breakers are fine. It is the generator: follow the wire out back.');
  }

  /**
   * You, on this headset, whoever's game it is. While somebody else is still alive, being caught isn't the
   * end: it goes black, and then you're in the cabin again, dead until morning. You can go about (doors
   * don't stop you) and look on, but not touch anything, and nobody can see you. At sunrise you're back.
   */
  _yourself(dt) {
    const { player, sfx } = this.ctx, { clock, out } = this.director;
    const dead = clock.state === 'running' && out.has(player.id);
    if (dead !== player.watching) {
      player.setWatching(dead, dead ? this._letsBy() : []);
      this.passing = clock.state === 'lost' ? 0 : DARK; // (the defeat screen has it from here)
      if (!this.passing) return;
      this.forYou(() => {
        player.fadeTo(1, 0.6);
        if (dead) sfx.play('defeat', null, { volume: 0.5 });
      });
      return;
    }
    if (!(this.passing > 0) || (this.passing -= dt) > 0) return;
    if (!dead || !this.isInside(player.headPos)) player.teleport(this.spawn);
    this.forYou(() => {
      player.fadeTo(0, 1);
      if (dead) player.banner('YOU ARE DEAD', 'You can go about and look on. You are back at sunrise, if somebody lives.', '#ff8a70');
    });
  }

  /** What doesn't stop you while you're dead: doors, whatever is nailed across them, and the monsters. */
  _letsBy() {
    return [...this.entrances.map((e) => e.door?.collider), ...this.items.flatMap((it) => [it.hitbox, it.rim]),
      ...this.director.creatures.flatMap((c) => c.hitbox)].filter(Boolean);
  }

  /**
   * Something let go of. A board goes up if it was being held to a free place on a window or door, the big
   * flashlight onto a sill. mine: it was in your own hands (another player's headset says itself where
   * they clamped the flashlight).
   */
  onRelease(item, velocity, mine = true) {
    if (item.kind === 'board' && !item.broken) {
      const at = this._placeFor(item.object.position);
      if (at && this._placeBoard(item, at.e, at.i)) return;
    }
    if (item === this.flashlight) {
      // (On a keyboard it goes to the window you're standing by.)
      const e = !mine ? null : this.ctx.renderer?.xr?.isPresenting ? item.sillFor(item.object.position) : item.sillBy(this.ctx.player.headPos);
      if (e) { this._clampLamp(e); return; }
      item.comeBack();
    }
    item.velocity.copy(velocity);
    item.resting = false;
  }

  /** The big flashlight, onto a window's sill. */
  _clampLamp(e) {
    this.flashlight.clampTo(e);
    this.ctx.sfx.play('lamp_clamp', this.flashlight.object.position);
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
      if (it !== item && it.resting && it.object.visible && !it.slot && !it.heldBy && !(it.hover > 0) && o.y > p.y - 0.05 && Math.hypot(o.x - p.x, o.z - p.z) < 1.2) it.resting = false;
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
   * The crawler claws at a door. Only the boards across it take the hits (the lock it has to pick).
   * Returns true when there are none left in its way.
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

  // ---------- the big flashlight, and the crates ----------

  /** The trigger, with the flashlight on a sill and all charged up. */
  fireFlash() {
    this.showFlash();
    this.director.flashed(this.flashlight.slot.entrance);
  }

  /** What there is to see and hear of that. */
  showFlash() {
    const { sfx } = this.ctx, at = this.flashlight.object.position;
    sfx.play('lamp_flash', at, { volume: 1.4 });
    sfx.play('lamp_charge', at, { volume: 0.5, rate: 0.34 }); // (a camera's flash charging up, slowed to the size of this one)
    this.flashlight.goOff();
  }

  /** Somebody lifts the lid of a crate. */
  openCrate(i) { this.crates.open(i); }

  /** A new day: broken boards are gone, whole ones lie out in the clearing again, bolts are mended. */
  restock() {
    for (const e of this.entrances) if (e.kind === 'door') e.model.mendBolt();
    const rnd = Math.random;
    this.crates.morning();
    for (const it of this.items) {
      if (it.kind !== 'board' || !it.broken || it.crate || it.slot || it.heldBy) continue;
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

  /** A hammer in your hand, every frame: what its head came down on, if anything. */
  _hammering(dt) {
    this.hinted = Math.max(0, (this.hinted ?? 0) - dt);
    for (const h of this.ctx.player.hands) if (h.held?.kind === 'hammer') this._swing(h, h.held);
  }

  _swing(hand, hammer) {
    const { player } = this.ctx;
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
    const { blow } = hammer;
    if (!blow) return;
    if (blow.speed < BLOW) { player.buzz(hand, 0.15, 15); return; } // only resting it there
    const crate = this.crates.list.indexOf(blow.collider.owner);
    if (crate >= 0) this.openCrate(crate);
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
        this.tell('Hit the ends of the board, where a nail is still sticking out.');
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

  /** A word for you alone (the others don't see it). */
  tell(text) {
    const say = ['', text, '#ffd9a0'];
    if (this.ctx.net) this.ctx.net.bannerFor(null, ...say); else this.ctx.player.banner(...say);
  }

  /** Something that's for this headset alone: nobody else sees or hears it. */
  forYou(fn) { if (this.ctx.net) this.ctx.net.privately(fn); else fn(); }

  /** Desktop stand-in for physical actions: place/nail what's in front of you. */
  desktopUse(player) {
    if (player.watching) return;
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
      if (best) { this._nail(...best, best[0].model.nailOut(best[1])); return; }
    }
    if (held === this.flashlight && held.sillBy(head)) { player._desktopGrab(); return; } // onto the sill
    if (head.distanceTo(this.flashlight.object.position) < 1.7) { this.flashlight.pull(); return; }
    const crate = this.crates.lidAt(head, 2);
    if (crate >= 0) { this.openCrate(crate); return; }
    if (held) return;
    if (head.distanceTo(this.generator.leverPos) < 2.2) { this.director.restorePower(); return; }
    if (!this.power && head.distanceTo(BREAKERS) < 1.8) { this._breakersAreFine(); return; }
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
  buildOptions() { return [{ id: 'hammer', label: 'Your hammer', note: 'in front of you' }]; }

  /**
   * From the build menu: your own hammer, hanging in the air for you to take. at: where (in front of you
   * if it doesn't say). Returns whether it's on its way.
   */
  equip(id, at = null) {
    const p = this.ctx.player;
    if (id !== 'hammer' || p.watching) return false;
    if ([...p.hands.map((h) => h.held), p.desktopHeld].some((it) => this.hammers.includes(it))) {
      this.tell('You have your hammer in your hand.');
      return true;
    }
    const yaw = Math.atan2(-p.headDir.x, -p.headDir.z);
    const to = at ? _k.copy(at) : _k.set(-Math.sin(yaw), -0.3, -Math.cos(yaw)).multiplyScalar(0.55).add(p.headPos);
    // Never in a wall, or behind one.
    const way = _v.copy(to).sub(p.headPos), far = way.length(), hit = this.world.sphereCast(p.headPos, 0.06, way.divideScalar(far), far + 0.1, true);
    if (hit) to.copy(p.headPos).addScaledVector(way, Math.max(0.15, hit.distance - 0.1));
    this.summonHammer(p.id, to.clone(), yaw);
    return true;
  }

  /** A player's own hammer: out of the air in front of them, from wherever it was left. */
  summonHammer(id, pos, yaw) {
    const own = (h) => h.belongs === id || (h.belongs === 'me' && id === this.ctx.player.id);
    const hm = this.hammers.find(own) ?? this.hammers.find((h) => !h.belongs);
    if (!hm || hm.heldBy) return;
    hm.belongs = id;
    hm.hang(pos, yaw);
    this.ctx.sfx.play('hammer_out', pos, { volume: 0.5 });
  }

  /** They've left the room, and their hammer with them. */
  putAwayHammer(id) {
    for (const hm of this.hammers) if (hm.belongs === id) { hm.belongs = hm.heldBy = null; hm.object.visible = false; hm.resting = true; hm.hover = 0; }
  }

  /** You reached for a hammer that's someone else's own. */
  notYours(it) {
    const name = this.ctx.net?.nameOf(it.belongs);
    this.tell(`That is ${name ? `${name}'s` : "someone else's"} hammer. ${this.ctx.renderer?.xr?.isPresenting ? 'Press B' : 'Press B on the keyboard'} for your own.`);
  }

  update(dt) {
    // Multiplayer: on everyone but the host this cabin only mirrors the host's night.
    if (this.mirror) { this.mirror.update(dt); this.director.animateTeammate(dt); return; }
    this._watched();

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
    this._yourself(dt);
  }

  /** Who is near which window and door (the monsters remember the neglected ones). */
  _watched() {
    const heads = this.director.living();
    for (const e of this.entrances) if (heads.some((h) => h.pos.distanceTo(e.center) < 3)) e.lastWatched = this.director.time;
  }

  /** What's in your own hands, every frame, host or not: boards, hammers, the big flashlight, a crate's lid. */
  _handiwork(dt) {
    this._fitBoards();
    this._showPlace();
    this._hammering(dt);
    this.flashlight.hands();
    this.crates.update(dt);
  }

  draw(eye, dir, fogFar) {
    super.draw(eye, dir, fogFar);
    this.crates.draw(eye, fogFar);
  }

  statusLines() { return this.director.statusLines(); }

  dispose(scene) {
    this.gone = true;
    this.ctx.player.setWatching(false);
    this.director.dispose();
    super.dispose(scene);
  }
}
