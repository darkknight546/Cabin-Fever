// The match: a cabin in a clearing in the woods. Board up the windows, hold the doors,
// survive until sunrise.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { Level, tex } from './common.js';
import { BoxCollider } from '../collision.js';
import { Entrance } from '../game/barricade.js';
import { Board, Hammer, BOARD_SIZE } from '../game/items.js';
import { Director } from '../game/director.js';

const H = 2.6;          // wall height
const T = 0.2;          // wall thickness
const HALF_X = 3, HALF_Z = 2.5;
const WINDOW = { w: 0.9, bottom: 0.55, top: 1.35, slots: 3 };
const DOOR = { w: 1.0, bottom: 0, top: 2.0, slots: 2 };

// Openings: which wall, position along it, kind.
const OPENINGS = [
  { id: 'front-door', wall: 'front', u: 0.8, kind: 'door', name: 'front door' },
  { id: 'front-window', wall: 'front', u: -1.6, kind: 'window', name: 'front window' },
  { id: 'back-window', wall: 'back', u: 1.4, kind: 'window', name: 'back window' },
  { id: 'back-door', wall: 'back', u: -1.2, kind: 'door', name: 'back door' },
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
const _q = new THREE.Quaternion();

export class CabinLevel extends Level {
  constructor(ctx, { lengthScale = 1 } = {}) {
    super(ctx.world, ctx.scene);
    this.ctx = ctx;
    this.items = [];
    this.entrances = [];
    this.spawn = new THREE.Vector3(0, 0, 0.6);

    this.mats = {
      ground: PS1.material({ map: tex('ForestFloor', 30) }),
      wall: PS1.material({ map: tex('Planks', 2, 1) }),
      floor: PS1.material({ map: tex('Planks', 3, 3), color: 0xb8a58a }),
      bark: PS1.material({ map: tex('Bark', 1, 4) }),
      pine: PS1.material({ color: 0x1d3322 }),
      frame: PS1.material({ map: tex('Planks', 0.5, 0.5), color: 0x8a7258 }),
      door: PS1.material({ map: tex('Planks', 1, 1), color: 0x9c7a56 }),
      metal: PS1.material({ color: 0x4a4d52 }),
      table: PS1.material({ map: tex('Planks', 1, 0.5), color: 0x7a5a3a }),
      lamp: new THREE.MeshBasicMaterial({ color: 0xffc070 }),
      lampOff: PS1.material({ color: 0x302820 }),
      lever: PS1.material({ color: 0xaa2a1a }),
    };

    this._buildGround();
    this._buildTrees();
    this._buildCabin();
    this._buildInterior();
    this._scatterBoards();

    this.director = new Director(this, ctx, lengthScale);
  }

  // ---------- building ----------

  _buildGround() {
    const g = new THREE.Mesh(new THREE.PlaneGeometry(120, 120, 60, 60).rotateX(-Math.PI / 2), this.mats.ground);
    this.group.add(g);
    this.addCollider(new BoxCollider(new THREE.Vector3(0, -0.5, 0), new THREE.Vector3(60, 0.5, 60)));
    // Cabin floor, a hair above the ground.
    const f = new THREE.Mesh(new THREE.PlaneGeometry(HALF_X * 2, HALF_Z * 2, 4, 4).rotateX(-Math.PI / 2), this.mats.floor);
    f.position.y = 0.05; // clear of the ground, even with the PS1 wobble
    this.group.add(f);
  }

  _buildTrees() {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.26, 14, 6, 4); trunkGeo.translate(0, 7, 0);
    const tierGeo = new THREE.ConeGeometry(1.6, 2.4, 6, 1);
    this.treeline = [];
    for (let i = 0; i < 90; i++) {
      // A few trees close in give the creature cover right up to the clearing's edge.
      const a = rnd() * Math.PI * 2, d = (i < 14 ? 8 : 11) + rnd() * (i < 14 ? 4 : 34);
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      const s = 0.7 + rnd() * 0.8;
      const t = new THREE.Mesh(trunkGeo, this.mats.bark);
      t.position.set(x, 0, z); t.scale.set(s, 0.8 + rnd() * 0.4, s); t.rotation.y = rnd() * 6;
      this.group.add(t);
      if (rnd() < 0.5) for (let k = 0; k < 3; k++) {
        const c = new THREE.Mesh(tierGeo, this.mats.pine);
        c.position.set(x, 6 + k * 1.6, z); c.scale.setScalar(1 - k * 0.25);
        this.group.add(c);
      }
      // Nearby trunks are climbable.
      if (d < 26) this.addCollider(new BoxCollider(new THREE.Vector3(x, 6, z), new THREE.Vector3(0.2 * s, 6, 0.2 * s)));
      if (d < 30) this.treeline.push({ x, z, r: 0.22 * s });
    }
  }

  _wallBox(wall, u0, u1, y0, y1) {
    if (u1 - u0 < 1e-3 || y1 - y0 < 1e-3) return;
    const w = WALLS[wall];
    const mid = (u0 + u1) / 2, len = u1 - u0;
    const pos = w.along === 'x' ? [mid, (y0 + y1) / 2, w.fixed] : [w.fixed, (y0 + y1) / 2, mid];
    const size = w.along === 'x' ? [len, y1 - y0, T] : [T, y1 - y0, len];
    this.box({ pos, size, mat: this.mats.wall });
  }

  _buildCabin() {
    for (const [name, w] of Object.entries(WALLS)) {
      const ops = OPENINGS.filter(o => o.wall === name).sort((a, b) => a.u - b.u);
      // Front/back walls overlap the corners so there are no gaps.
      let cursor = w.from - (w.along === 'x' ? T / 2 : 0);
      const end = w.to + (w.along === 'x' ? T / 2 : 0);
      for (const o of ops) {
        const spec = o.kind === 'door' ? DOOR : WINDOW;
        const u0 = o.u - spec.w / 2, u1 = o.u + spec.w / 2;
        this._wallBox(name, cursor, u0, 0, H);
        this._wallBox(name, u0, u1, 0, spec.bottom);
        this._wallBox(name, u0, u1, spec.top, H);
        cursor = u1;
        this._makeEntrance(o, w, spec);
      }
      this._wallBox(name, cursor, end, 0, H);
    }
    // Ceiling (solid, you can climb onto the roof) and a pitched roof on top.
    this.box({ pos: [0, H + 0.1, 0], size: [HALF_X * 2 + T, 0.2, HALF_Z * 2 + T], mat: this.mats.wall });
    const roof = new THREE.Mesh(new THREE.ConeGeometry(4.6, 1.6, 4), this.mats.wall);
    roof.position.set(0, H + 1.0, 0); roof.rotation.y = Math.PI / 4; roof.scale.set(1, 1, 0.85);
    this.group.add(roof);
  }

  _makeEntrance(o, w, spec) {
    const along = w.along === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    const center = w.along === 'x'
      ? new THREE.Vector3(o.u, (spec.bottom + spec.top) / 2, w.fixed)
      : new THREE.Vector3(w.fixed, (spec.bottom + spec.top) / 2, o.u);
    const model = new Entrance(o.id, o.kind, spec.slots);
    const e = {
      id: o.id, name: o.name, kind: o.kind, model, center, normal: w.normal.clone(), along,
      outside: center.clone().addScaledVector(w.normal, 1.0).setY(0),
      inside: center.clone().addScaledVector(w.normal, -1.3).setY(0),
      width: spec.w, boards: new Array(spec.slots).fill(null), slots: [], lastWatched: 0,
    };
    // Where boards go: across the opening, on the inside face.
    const rotY = w.along === 'x' ? 0 : Math.PI / 2;
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0));
    // Board faces point outward so nails show on the inside.
    if (w.normal.x + w.normal.z < 0) quat.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI, 0)));
    const heights = o.kind === 'door' ? [0.7, 1.4] :
      Array.from({ length: spec.slots }, (_, i) => spec.bottom + (spec.top - spec.bottom) * (i + 0.5) / spec.slots);
    for (const y of heights) {
      const pos = center.clone().setY(y).addScaledVector(w.normal, -(T / 2 + BOARD_SIZE.d / 2 + 0.01));
      e.slots.push({ pos, quat });
    }
    // Frame trim, so openings read clearly in the dark.
    const trim = (dx, dy, sx, sy) => {
      const p = center.clone().addScaledVector(along, dx).setY(center.y + dy).addScaledVector(w.normal, -T / 2 - 0.01);
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, 0.04), this.mats.frame);
      m.position.copy(p); m.quaternion.copy(quat);
      this.group.add(m);
    };
    const hgt = spec.top - spec.bottom;
    trim(-spec.w / 2 - 0.04, 0, 0.08, hgt + 0.08); trim(spec.w / 2 + 0.04, 0, 0.08, hgt + 0.08);
    trim(0, hgt / 2 + 0.04, spec.w + 0.16, 0.08);
    if (o.kind === 'window') trim(0, -hgt / 2 - 0.04, spec.w + 0.16, 0.08);

    if (o.kind === 'door') this._makeDoor(e, w, spec);
    this.entrances.push(e);
  }

  _makeDoor(e, w, spec) {
    // Hinged on one side, swings inward. Doors only sit on the front/back walls.
    const pivot = new THREE.Group();
    pivot.position.copy(e.center).addScaledVector(e.along, -spec.w / 2).setY(0);
    this.group.add(pivot);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1, 2, 3, 1), this.mats.door);
    panel.scale.set(spec.w - 0.04, spec.top - 0.02, 0.06);
    panel.position.set(spec.w / 2, spec.top / 2, 0);
    pivot.add(panel);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, 0.05), this.mats.metal);
    handle.position.set(spec.w - 0.12, 1.0, -e.normal.z * 0.06);
    pivot.add(handle);
    const collider = this.addCollider(new BoxCollider(new THREE.Vector3(), new THREE.Vector3(), null, e));
    e.door = { pivot, panel, handle, collider, sign: w.normal.z > 0 ? 1 : -1, rattle: 0 };
    this._syncDoor(e);
  }

  _syncDoor(e) {
    const d = e.door;
    const jitter = d.rattle > 0 ? Math.sin(performance.now() * 0.06) * 0.05 * Math.min(1, d.rattle) : 0;
    d.pivot.rotation.y = d.sign * (e.model.openness * THREE.MathUtils.degToRad(80) + jitter);
    d.collider.syncFromMesh(d.panel);
  }

  _buildInterior() {
    // Table with the hammer on it.
    this.box({ pos: [-1.9, 0.72, -1.75], size: [1.3, 0.06, 0.7], mat: this.mats.table });
    for (const [x, z] of [[-2.45, -2.0], [-1.35, -2.0], [-2.45, -1.5], [-1.35, -1.5]]) {
      this.box({ pos: [x, 0.35, z], size: [0.06, 0.7, 0.06], mat: this.mats.table, collide: false });
    }
    const hammer = new Hammer(this.group);
    hammer.object.position.set(-1.9, 0.77, -1.7);
    hammer.layFlat();
    this.items.push(hammer);
    this.hammer = hammer;

    // Two lanterns hanging from the ceiling.
    this.lamps = [];
    for (const x of [-1.5, 1.5]) {
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.2, 0.14), this.mats.lamp);
      bulb.position.set(x, H - 0.35, 0);
      const cord = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.25, 0.01), this.mats.metal);
      cord.position.set(x, H - 0.12, 0);
      const light = new THREE.PointLight(0xffb060, 3, 9, 1.4);
      light.position.set(x, H - 0.5, 0);
      this.group.add(bulb, cord, light);
      this.lamps.push({ bulb, light, base: 3 });
    }

    // Breaker box: slap it to bring the power back.
    const breakerPos = new THREE.Vector3(2.5, 1.0, -HALF_Z + T / 2 + 0.06);
    const box = this.box({ pos: breakerPos.toArray(), size: [0.32, 0.42, 0.1], mat: this.mats.metal, owner: 'breaker' });
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.06), this.mats.lever);
    lever.position.copy(breakerPos).add(new THREE.Vector3(0, 0.05, 0.08));
    this.group.add(lever);
    this.breaker = { box, lever, pos: breakerPos };
  }

  _scatterBoards() {
    // A stack inside...
    for (let i = 0; i < 5; i++) {
      const b = new Board(this.group);
      b.object.position.set(1.9, 0.03 + i * 0.045, -1.7);
      b.object.rotation.set(0, 0.1 * (i % 2), 0);
      b.layFlat();
      this.items.push(b);
    }
    // ...and more out in the clearing for whoever goes to get them at dusk.
    let seed = 3;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * Math.PI * 2 + rnd() * 0.4, d = 4.2 + rnd() * 4;
      const b = new Board(this.group);
      b.object.position.set(Math.cos(a) * d, 0.03, Math.sin(a) * d);
      b.object.rotation.set(0, rnd() * 3, 0);
      b.layFlat();
      this.items.push(b);
    }
  }

  // ---------- play ----------

  get power() { return this.director.powerOn; }

  setLamps(on, flicker = 0) {
    for (const l of this.lamps) {
      const f = on ? 1 - flicker * Math.random() : 0;
      l.light.intensity = l.base * f;
      l.bulb.material = f > 0.3 ? this.mats.lamp : this.mats.lampOff;
    }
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
    board.object.scale.x = e.kind === 'door' ? 1.0 : 0.95;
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
    if (res.type === 'boardOff') {
      const wasNailed = e.boards[res.slot]?.nails.length >= 2;
      this._dropBoard(e, res.slot, wasNailed);
      this.ctx.sfx.play('board_off', e.center);
    } else if (res.type === 'boardHit') {
      this.ctx.sfx.play('board_hit', e.center);
      const b = e.boards[res.slot];
      if (b) b.shake = 0.3;
    } else if (res.type === 'reach') {
      this.ctx.sfx.play('board_off', e.center);
      this.ctx.player.banner('', `Something is reaching in the ${e.name}!`, '#ff8a70');
    } else if (res.type === 'push') {
      this.ctx.sfx.play('door_push', e.center);
    }
    // Feel it through your hands if you're touching that entrance.
    for (const h of this.ctx.player.hands) {
      const c = h.collider;
      if (c && (c.owner === e || e.boards.includes(c.owner))) this.ctx.player.buzz(h, 0.8, 120);
    }
    return res;
  }

  _tryHammer(hammer) {
    if (hammer.cooldown > 0 || hammer.headVelocity.length() < 1.0) return;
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
    const player = this.ctx.player;
    const head = player.headPos;

    // Who is watching which entrance (the creature remembers the neglected ones).
    for (const e of this.entrances) {
      if (head.distanceTo(e.center) < 3) e.lastWatched = this.director.time;
    }

    // Doors: held shut by any hand on them.
    for (const e of this.entrances) {
      if (e.kind !== 'door') continue;
      let held = !!e.desktopHeld;
      for (const h of player.hands) {
        if (h.collider === e.door.collider) held = true;
        if (h.gripping && h.position.distanceTo(e.door.handle.getWorldPosition(_v)) < 0.25) held = true;
      }
      e.model.held = held;
      e.model.update(dt);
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
      it.updateLoose(dt, 0);
      if (it.shake > 0) {
        it.shake -= dt;
        it.object.position.copy(it.slot ? it.slot.entrance.slots[it.slot.index].pos : it.object.position)
          .addScaledVector(it.slot ? it.slot.entrance.normal : _v.set(0, 0, 0), -Math.sin(it.shake * 40) * 0.015);
      }
    }
    if (this.hammer.heldBy && this.hammer.heldBy !== 'desktop') {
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
