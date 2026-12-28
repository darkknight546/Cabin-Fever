// The big flashlight: a searchlight on a cable that plugs into the breaker box.
//
// Carry it to a window, hold it up to the sill and let go: it clamps on, at the right hand side, looking
// out between the boards. Take hold of it there (or only put your hand to it) and pull the trigger, and it
// flashes, very, very bright. A Hollow at that window, pulling at the boards or on its way in, can't stand
// it and runs. The crawler doesn't care. Then it glows for a bit, and has to charge up again.
//
// It only flashes clamped to a sill, and only while the breaker box has power. To take it down, get
// a grip on it and pull it away.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { textPanel } from '../levels/common.js';
import { PostCollider } from '../collision.js';
import { Grabbable, GRAB_REACH, coloured } from './items.js';

export const RECHARGE = 6;   // seconds from one flash to the next
const PULL = 0.14;           // metres you pull it from where it's clamped before it comes away
const TRIGGER_REACH = 0.14;  // a hand this near to it can work its trigger
const UP_TO = { along: 0.5, up: 0.45, into: 0.55, out: 0.3 }; // let go within this of its place on a sill, and it clamps on
const LENS = 0.19, TILT = 0.17; // its glass, metres ahead of its middle; how far up it looks from a sill (radians)
const ASIDE = 0.27;          // metres from the middle of a sill, so you can see past it to what it's pointed at
const EMBER = { bright: 0.36, fades: 2, out: 4 }; // once it has flashed, it glows: how bright next to the flash itself, and for how long (seconds)
const CABLE_OUT = new THREE.Vector3(0, -0.03, 0.17);

/** From where it goes on a sill (its top edge, in the middle of the wall; -Z out of the window) to the flashlight clamped there. */
const ON_SILL = new THREE.Matrix4().compose(
  new THREE.Vector3(0, 0.265 - Math.sin(TILT) * LENS, 0.24 + Math.cos(TILT) * LENS),
  new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), TILT), new THREE.Vector3(1, 1, 1));

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3(), _n = new THREE.Vector3();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
const _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

/** It looks along -Z, its carrying handle on top, a big red button at the back. */
function shape() {
  const drum = (front, back, length, z, hex, sides = 14) => [new THREE.CylinderGeometry(back, front, length, sides).rotateX(Math.PI / 2).translate(0, 0, z), hex];
  const block = (w, h, d, x, y, z, hex) => [new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex];
  const yellow = 0xa5812a, black = 0x17181a, steel = 0x5b5f62;
  const parts = [
    drum(0.1, 0.056, 0.1, -0.11, yellow), drum(0.104, 0.104, 0.03, -0.174, black, 16), // the reflector and its rim
    drum(0.054, 0.054, 0.2, 0.04, yellow, 12), drum(0.058, 0.058, 0.03, 0.155, black, 12),
    ...[0, 0.03, 0.06].map((z) => drum(0.06, 0.06, 0.008, z, black, 12)),
    drum(0.024, 0.024, 0.02, 0.18, 0xb8301a, 10),
    block(0.024, 0.022, 0.17, 0, 0.122, 0.03, black),
    block(0.018, 0.07, 0.018, 0, 0.083, -0.042, black), block(0.018, 0.07, 0.018, 0, 0.083, 0.102, black),
    drum(0.012, 0.016, 0.04, CABLE_OUT.z, black, 7),
  ];
  parts[parts.length - 1][0].translate(0, CABLE_OUT.y, 0);
  // The clamp, made level on the sill's edge and then turned with the rest; a post up to the body.
  const back = ON_SILL.clone().invert(), jaw = (w, h, d, y, z) => { const p = block(w, h, d, 0, y, z, steel); p[0].applyMatrix4(back); parts.push(p); };
  jaw(0.06, 0.085, 0.014, -0.018, 0.278);
  jaw(0.06, 0.012, 0.06, 0.007, 0.25);
  jaw(0.06, 0.012, 0.06, -0.055, 0.25);
  const a = new THREE.Vector3(0, 0.02, 0.278).applyMatrix4(back), b = new THREE.Vector3(0, -0.045, 0), l = a.distanceTo(b);
  parts.push([new THREE.CylinderGeometry(0.013, 0.013, l, 7).applyQuaternion(_q.setFromUnitVectors(UP, _v.subVectors(b, a).divideScalar(l))).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), steel]);
  return coloured(parts);
}

/** The beam of the flash: a wide cone that fades out as it goes. */
function beam() {
  const parts = [];
  for (const [near, far, length, bright] of [[0.1, 1.6, 8, 0.5], [0.1, 3.4, 9, 0.22]]) {
    const g = new THREE.CylinderGeometry(near, far, length, 18, 1, true).rotateX(Math.PI / 2).translate(0, 0, -LENS - length / 2).toNonIndexed();
    const p = g.attributes.position, col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) col.fill(p.getZ(i) > -LENS - length / 2 ? bright : 0, i * 3, i * 3 + 3);
    parts.push(g.setAttribute('color', new THREE.BufferAttribute(col, 3)));
  }
  return parts;
}

/** Makes a beam soft at its edges, brightest where you look straight through it, as far as uHaze says (0 to 1). */
export function hazy(shader, uHaze) {
  shader.uniforms.uHaze = uHaze;
  const add = (code, at, more) => code.replace(`#include <${at}>`, more);
  shader.vertexShader = add(add(shader.vertexShader, 'common', '#include <common>\nvarying vec3 vSide, vRay;'),
    'project_vertex', '#include <project_vertex>\nvSide = normalMatrix * normal; vRay = mvPosition.xyz;');
  shader.fragmentShader = add(add(shader.fragmentShader, 'common', '#include <common>\nvarying vec3 vSide, vRay;\nuniform float uHaze;'),
    'opaque_fragment', 'outgoingLight *= mix(1.0, smoothstep(0.0, 0.75, abs(dot(normalize(vSide), normalize(vRay)))), uHaze);\n#include <opaque_fragment>');
}

/** A soft round glow. */
export function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [at, a] of [[0, 1], [0.12, 0.85], [0.35, 0.25], [1, 0]]) r.addColorStop(at, `rgba(255,255,255,${a})`);
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export class Flashlight extends Grabbable {
  /**
   * @param level   the cabin: {group, ctx, entrances, power, isInside(p, spare), fireFlash(), tell(text)}
   * @param socket  where its cable comes out of the breaker box
   * @param blocks  furniture the cable lies over: [[x0, x1, y0, y1, z0, z1], ...]
   * @param o       floor, ceiling: how high they are. walls: half the room, along x and z. stairs: the opening of
   *                them in the floor, {x0, x1, z0, z1}. It stays in the room, whoever has it.
   */
  constructor(level, socket, { floor = 0, ceiling = Infinity, walls = [2.8, 2.3], stairs = null, blocks = [] } = {}) {
    const g = new THREE.Group();
    level.group.add(g);
    super(g, 'flashlight',
      [[[0, 0, 0.055], [0.058, 0.058, 0.135]], [[0, 0, -0.13], [0.1, 0.1, 0.06]], [[0, 0.11, 0.03], [0.014, 0.025, 0.085]]],
      [[0, 0, -0.17], [0, 0, -0.05], [0, 0, 0.15], [0, 0.12, 0.03]]);
    this.level = level;
    this.room = { floor, ceiling, walls, stairs };
    this.clamps = true;
    this.side.set(1, 0, 0);
    this.restHeight = 0.1;
    this.charge = 1;       // 0 just flashed .. 1 ready
    this.sinceFlash = 9;   // seconds
    this.dazzled = 0;      // how much of the last flash you got in the eyes
    this.text = '';

    g.add(new THREE.Mesh(shape(), PS1.material({ vertexColors: true })));
    this.glass = new THREE.MeshBasicMaterial({ color: 0x16150f, polygonOffset: true, polygonOffsetUnits: -60 }); // (seen from afar the rim's own front would flicker through it)
    g.add(new THREE.Mesh(new THREE.CircleGeometry(0.094, 18).rotateY(Math.PI).translate(0, 0, -LENS - 0.003), this.glass));
    this.pilot = new THREE.MeshBasicMaterial({ color: 0x000000 });
    g.add(new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 6).translate(0.034, 0.03, 0.172), this.pilot));

    const add = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false };
    this.haze = { value: 0 };
    this.beams = beam().map((geo) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ ...add, vertexColors: true, side: THREE.DoubleSide }));
      m.material.onBeforeCompile = (shader) => hazy(shader, this.haze);
      m.visible = false;
      g.add(m);
      return m;
    });
    this.star = new THREE.Sprite(new THREE.SpriteMaterial({ ...add, map: glowTexture(), depthTest: false }));
    this.star.position.z = -LENS - 0.02;
    this.star.visible = false;
    g.add(this.star);
    // A note over it while your hand is near: what the trigger will do.
    this.label = textPanel(0.3, 0.075, { px: 384, bg: 'rgba(8,7,6,0.78)', fg: '#efe4cc', font: 'bold 34px system-ui, sans-serif' });
    this.label.position.set(0, 0.2, 0.1);
    this.label.visible = false;
    g.add(this.label);

    // Where it would go, while you hold it up to a sill.
    this.ghost = new THREE.Mesh(g.children[0].geometry, new THREE.MeshBasicMaterial({ color: 0xffd8a0, transparent: true, opacity: 0.22, depthWrite: false }));
    this.ghost.visible = false;
    level.group.add(this.ghost);

    /** Solid in its own shape: the body and the wide front of it. */
    this.hitbox = new PostCollider(_v.set(0, 0, 0), _w.set(0, 0, 1), 0.06, 0.06, this);
    this.hitbox.enabled = this.hitbox.blocksSight = false;
    this.rim = new PostCollider(_v.set(0, 0, 0), _w.set(0, 0, 1), 0.056, 0.104, this);
    this.rim.enabled = this.rim.blocksSight = false;

    this.cable = new Cable(level.group, socket, { floor, walls, blocks });
  }

  // ---------- on a sill ----------

  /** Where it goes on a window's sill. */
  place(e, out = _m) {
    const n = e.normal;
    out.compose(_v.set(e.center.x - n.z * ASIDE, e.bottom, e.center.z + n.x * ASIDE), _q.setFromAxisAngle(UP, Math.atan2(-n.x, -n.z)), _s.set(1, 1, 1));
    return out.multiply(ON_SILL);
  }

  /** The window whose sill something here is being held up to, or null. */
  sillFor(pos) {
    let best = null, bestD = Infinity;
    for (const e of this.level.entrances) {
      if (e.kind !== 'window') continue;
      _w.copy(pos).sub(_v.setFromMatrixPosition(this.place(e)));
      const along = Math.abs(_w.dot(e.along)), up = Math.abs(_w.y), into = -_w.dot(e.normal);
      if (along > UP_TO.along || up > UP_TO.up || into > UP_TO.into || into < -UP_TO.out) continue;
      const d = along + up + Math.abs(into);
      if (d < bestD) { best = e; bestD = d; }
    }
    return best;
  }

  /** Onto a window's sill, looking out. */
  clampTo(e) {
    this.slot = { entrance: e, index: -1 };
    this.heldBy = null;
    this.place(e).decompose(this.object.position, this.object.quaternion, _s);
    this.velocity.set(0, 0, 0);
    this.resting = true;
    this.fit();
  }

  /** And off it (whatever happens to it next). */
  unclamp() {
    this.slot = null;
    this.fit();
  }

  /** Something is coming in over the sill it's on: into the room with it. */
  knockOff() {
    const e = this.slot?.entrance;
    if (!e) return;
    this.unclamp();
    this.velocity.copy(e.normal).multiplyScalar(-1.7).add(_v.set(0, 0.9, 0));
    this.resting = false;
  }

  /** Bring what's solid of it to where it is. In someone's hand or in the air it isn't there. */
  fit() {
    const o = this.object, on = o.visible && !this.heldBy && (!!this.slot || this.resting);
    const held = this.level.ctx.player?.hands.some((h) => h.fixture?.lamp === this);
    for (const [c, a, b] of [[this.hitbox, 0.17, -0.06], [this.rim, -0.06, -LENS]]) {
      c.enabled = on;
      c.blocksBody = !!this.slot;
      c.blocksHands = !held; // the hand that has hold of it mustn't also bump into it
      if (on) {
        _v.set(0, 0, a).applyQuaternion(o.quaternion).add(o.position);
        _w.set(0, 0, b).applyQuaternion(o.quaternion).add(o.position);
        _u.addVectors(_v, _w).multiplyScalar(0.5);
        if (!c.center.equals(_u)) c.setEnds(_v, _w);
      }
    }
  }

  // ---------- your hands ----------

  /** Squeezing grip on it where it's clamped: you have hold of it, and it stays put until you pull. */
  takeHold(h) {
    if (!this.slot || this.distanceTo(h.position) > GRAB_REACH) return false;
    h.fixture = { lamp: this, from: h.position.clone(), fresh: 2 };
    return true;
  }

  /** The trigger. */
  pull(h = null) {
    const { level } = this, { sfx, player } = level.ctx;
    const no = (why) => { sfx.play('lamp_dead', this.object.position); if (h) player.buzz(h, 0.2, 30); if (why) level.tell(why); };
    if (!this.slot) no('It only flashes when it is clamped to a window sill.');
    else if (!level.power) no('No power. Follow the wire and start the generator.');
    else if (this.charge < 1) no();
    else {
      level.fireFlash();
      if (h) player.buzz(h, 1, 220);
    }
  }

  /** Every frame, whoever's game it is: your own hands on it. */
  hands() {
    const { level } = this, { player, renderer } = level.ctx, xr = renderer?.xr?.isPresenting, on = !player.watching;
    let near = false, to = null;
    for (const h of player.hands) {
      if (h.fixture?.lamp === this) {
        if (!this.slot) { h.fixture = null; continue; }
        near = true;
        if (h.fixture.fresh-- > 0) h.fixture.from.copy(h.position); // it was stopping your hand till now
        else if (h.position.distanceTo(h.fixture.from) > PULL) {
          h.fixture = null;
          this.unclamp();
          player.take(h, this);
        }
      }
      if (h.held === this) to = this.sillFor(this.object.position);
      if (!xr || !on) continue;
      const close = h.held === this || h.fixture?.lamp === this || (this.slot && !h.held && this.distanceTo(h.position) < TRIGGER_REACH);
      if (this.slot && this.distanceTo(h.position) < 0.3) near = true;
      if (close && h.triggerDown) this.pull(h);
    }
    if (player.desktopHeld === this) to = this.sillBy(player.headPos);
    // The cable only goes so far: not out of the cabin, nor down to the cellar or up under the roof.
    const { y } = this.object.position, { floor, ceiling } = this.room;
    if (this.mine && (!level.isInside(this.object.position, 0.3) || y < floor - 0.05 || y > ceiling)) this._tugged();

    if (to && !this.ghost.visible) for (const h of player.hands) if (h.held === this) player.buzz(h, 0.2, 20);
    this.ghost.visible = !!to;
    if (to) this.place(to).decompose(this.ghost.position, this.ghost.quaternion, _s);

    this.label.visible = near && on && this.sinceFlash > EMBER.out; // (not in front of what it has just done)
    const text = !level.power ? 'No power' : this.charge < 1 ? 'Charging' : 'Trigger: flash';
    if (near && text !== this.text) { this.text = text; this.label.set([text, { text: 'Pull it off to move it', font: '26px system-ui, sans-serif' }]); }
  }

  /** Is it in your own hands? */
  get mine() { return this.heldBy === 'left' || this.heldBy === 'right' || this.heldBy === 'desktop'; }

  /** The window you're standing by (keyboard players). */
  sillBy(head, max = 2.3) {
    let best = null, bd = max;
    for (const e of this.level.entrances) {
      const d = e.kind === 'window' ? head.distanceTo(e.center) : Infinity;
      if (d < bd) { best = e; bd = d; }
    }
    return best;
  }

  /** At the end of its cable: out of your hand. */
  _tugged() {
    const { level } = this, { player } = level.ctx;
    this.comeBack();
    for (const h of player.hands) if (h.held === this) { player.buzz(h, 0.8, 120); player._drop(h, _v.set(0, 0, 0)); }
    if (player.desktopHeld === this) player._desktopGrab();
    level.tell("The cable won't reach that far.");
  }

  /** Back inside the walls and between the floor and the ceiling, and not over the stairs, wherever it got to. */
  comeBack() {
    const p = this.object.position, { floor, ceiling, walls: [x, z], stairs } = this.room, { clamp } = THREE.MathUtils;
    p.set(clamp(p.x, -x + 0.1, x - 0.1), clamp(p.y, floor + this.restHeight, ceiling - 0.2), clamp(p.z, -z + 0.1, z - 0.1));
    if (stairs && p.x > stairs.x0 - ASIDE && p.x < stairs.x1 + ASIDE && p.z > stairs.z0 - ASIDE && p.z < stairs.z1 + ASIDE) p.x = stairs.x1 + ASIDE;
  }

  // ---------- the flash ----------

  get ready() { return this.charge >= 1; }

  /** It goes off. (level.fireFlash sees to what that does to anything out there.) */
  goOff() {
    this.charge = this.sinceFlash = 0;
    const { player } = this.level.ctx, e = this.slot?.entrance;
    this.dazzled = 0;
    if (!e) return;
    // How much of it you get in the eyes: all of it out in front, a little in the room with it.
    _v.copy(player.headPos).sub(e.center);
    const out = _v.dot(e.normal), d = _v.length(), inside = this.level.isInside(player.headPos);
    const front = !inside && out > 0 && out > d * 0.6 && d < 24 && player.headDir.dot(_v) < 0;
    this.dazzled = front ? 0.75 : inside ? 0.16 : 0;
  }

  /** How bright the flash is just now, 0 to 1: at once, a moment, and gone again. */
  get burst() {
    const t = this.sinceFlash;
    return t < 0.04 ? t / 0.04 : t < 0.2 ? 1 : t < 1.4 ? Math.exp((0.2 - t) / 0.17) : 0;
  }

  /** How much it still glows after that, 0 to 1. */
  get ember() {
    const t = this.sinceFlash;
    return t < 0.2 || t > EMBER.out ? 0 : Math.exp((0.2 - t) / EMBER.fades) * Math.min(1, (EMBER.out - t) / 0.6);
  }

  /** How much of the cabin's power it's taking, 0 to 1. */
  get drain() { return Math.max(0, 1 - this.sinceFlash / 1.1); }

  /** How much it lights up everything round someone here, 0 to 1: like lightning, out of doors. */
  glowAt(p) {
    const e = this.slot?.entrance;
    return e ? this.burst * Math.max(0, 1 - p.distanceTo(e.center) / 45) * (this.level.isInside(p) ? 0.35 : 1) : 0;
  }

  /**
   * The light it throws outside, for whichever lamp lends its own to it: where that comes from, how strong
   * (k), and how much of that is the flash rather than its warm glow after it. null: it's dark.
   */
  shine(eye) {
    const e = this.slot?.entrance, flash = this.burst, k = Math.max(flash, EMBER.bright * this.ember);
    if (!e || k < 0.001 || eye.distanceTo(e.center) > 45) return null;
    return { at: _u.copy(e.center).addScaledVector(e.normal, 0.3).setY(e.bottom + 0.4), k, white: flash / k };
  }

  /** How far the lamp that lent it has come back up since, 0 to 1. */
  get returned() { return this.slot ? THREE.MathUtils.clamp((this.sinceFlash - EMBER.out) / 0.8, 0, 1) : 1; }

  /** Every frame, whoever's game it is: how it looks. on: is there power? */
  update(dt, on) {
    this.sinceFlash += dt;
    if (!this.slot && !this.heldBy && this.object.position.y < this.room.floor) { this.comeBack(); this.velocity.set(0, 0, 0); } // down the stairs: no
    if (on) this.charge = Math.min(1, this.charge + dt / RECHARGE);
    const k = this.slot ? this.burst : 0, warm = on ? 0.1 + 0.55 * this.charge ** 2 : 0.05;
    const ember = this.slot ? this.ember : 0;
    this.glass.color.setRGB(warm, warm * 0.78, warm * 0.4).lerp(_c.setRGB(1, 0.62, 0.24), ember).lerp(_c.setHex(0xffffff), k);
    this.pilot.color.setHex(!on ? 0x0c0503 : this.ready ? 0x35d04c : 0xe0301a);
    for (const b of this.beams) b.visible = k > 0.01;
    this.star.visible = false;
    if (k > 0.01) {
      // The glare of it, if there's nothing but boards between it and you.
      const { headPos } = this.level.ctx.player, e = this.slot.entrance, inside = this.level.isInside(headPos);
      this.haze.value = inside ? 0 : 1; // (from in here you look along it, and it's gone sooner)
      for (const b of this.beams) b.material.color.setScalar(inside ? k * k : k);
      if (inside || _v.copy(headPos).sub(e.center).dot(e.normal) > 0.3) {
        this.star.visible = true;
        this.star.scale.setScalar((inside ? 0.7 : 2.8) * (0.5 + k / 2));
        this.star.material.opacity = k * (inside ? 0.6 : 1);
      }
    }
    const { glare } = this.level.ctx.player;
    if (glare && (this.dazzled || glare.material.opacity > 0)) {
      glare.material.opacity = this.burst * (this.dazzled || 0);
      if (this.sinceFlash > 1.4) this.dazzled = glare.material.opacity = 0;
    }
    this.object.updateMatrixWorld();
    this.cable.update(dt, _v.copy(CABLE_OUT).applyMatrix4(this.object.matrixWorld), _n.set(0, 0, 1).transformDirection(this.object.matrixWorld));
  }
}

// ---------- its cable ----------

const POINTS = 20, SIDES = 5, THICK = 0.011;

/**
 * A slack cable from a socket in the wall to something that moves. It hangs and drags along the floor,
 * and there's always a little more of it than it needs. Nothing bumps into it.
 */
export class Cable {
  /** socket: where it's plugged in. walls: [x, z], as far as it may go either way. blocks: see Flashlight. */
  constructor(parent, socket, { floor = 0, walls = [Infinity, Infinity], blocks = [] } = {}) {
    Object.assign(this, { socket: socket.clone(), floor: floor + THICK, walls, blocks });
    this.at = Array.from({ length: POINTS }, () => new THREE.Vector3());
    this.was = this.at.map((p) => p.clone());
    this.end = new THREE.Vector3(Infinity, 0, 0);
    this.out = new THREE.Vector3();
    this.still = 0; // seconds nothing has moved
    const geo = this.geometry = new THREE.BufferGeometry(), index = [];
    for (let i = 0; i < POINTS - 1; i++) for (let k = 0; k < SIDES; k++) {
      const a = i * SIDES + k, b = i * SIDES + (k + 1) % SIDES;
      index.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
    }
    geo.setIndex(index);
    for (const name of ['position', 'normal']) geo.setAttribute(name, new THREE.BufferAttribute(new Float32Array(POINTS * SIDES * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 8);
    this.mesh = new THREE.Mesh(geo, PS1.material({ color: 0x3a3b3e, emissive: 0x060606 }));
    this.mesh.name = 'flashlight-cable';
    parent.add(this.mesh);
  }

  /** end: where it comes out of the other thing, going along `out`. */
  update(dt, end, out) {
    const first = !Number.isFinite(this.end.x);
    if (this.end.distanceToSquared(end) > 1e-6) this.still = 0;
    this.end.copy(end);
    this.out.copy(out);
    if (first) { // laid out for the first time: straight between the two, and let hang till it's quiet
      this.at.forEach((p, i) => { p.lerpVectors(this.socket, this.end, i / (POINTS - 1)); this.was[i].copy(p); });
      for (let i = 0; i < 150; i++) this._step(1 / 60);
    }
    if (this.still > 0.5) return;
    this.still = this._step(Math.min(dt, 1 / 45)) < 0.0006 ? this.still + dt : 0;
    this._skin();
  }

  /** One step of falling, dragging and being pulled along. Returns the most any of it moved. */
  _step(dt) {
    const { at, was, end, out, floor, walls: [wx, wz] } = this, n = POINTS - 1;
    const slack = (this.socket.distanceTo(end) * 1.1 + 0.4) / n;
    let most = 0;
    for (let i = 2; i < n - 1; i++) {
      const p = at[i], q = was[i], drag = p.y <= floor + 0.002 ? 0.55 : 0.97;
      const vx = (p.x - q.x) * drag, vy = (p.y - q.y) * 0.97, vz = (p.z - q.z) * drag;
      q.copy(p);
      p.x += vx; p.y += vy - 9.81 * dt * dt; p.z += vz;
    }
    at[0].copy(this.socket);
    at[1].copy(this.socket).y -= 0.07;
    at[n].copy(end);
    at[n - 1].copy(end).addScaledVector(out, 0.06);
    for (let k = 0; k < 10; k++) {
      for (let i = 1; i < n - 1; i++) {
        const a = at[i], b = at[i + 1], d = a.distanceTo(b);
        if (d < slack || d < 1e-6) continue; // it only pulls, it doesn't push
        const s = (d - slack) / d, wa = i === 1 ? 0 : i + 1 === n - 1 ? 1 : 0.5, wb = i + 1 === n - 1 ? 0 : i === 1 ? 1 : 0.5;
        _w.subVectors(b, a);
        a.addScaledVector(_w, s * wa);
        b.addScaledVector(_w, -s * wb);
      }
      for (let i = 2; i < n - 1; i++) {
        const p = at[i];
        if (p.y < floor) p.y = floor;
        p.x = Math.min(wx, Math.max(-wx, p.x));
        p.z = Math.min(wz, Math.max(-wz, p.z));
        for (const [x0, x1, y0, y1, z0, z1] of this.blocks) {
          if (p.x < x0 || p.x > x1 || p.z < z0 || p.z > z1 || p.y < y0 || p.y > y1) continue;
          if (p.y > (y0 + y1) / 2) p.y = y1; else p.y = y0;
        }
      }
    }
    for (let i = 2; i < n - 1; i++) most = Math.max(most, at[i].distanceTo(was[i]));
    return most;
  }

  /** Wrap the tube round it. */
  _skin() {
    const { at } = this, pos = this.geometry.attributes.position, nrm = this.geometry.attributes.normal;
    const side = _u.set(1, 0, 0);
    for (let i = 0; i < POINTS; i++) {
      const along = _v.subVectors(at[Math.min(POINTS - 1, i + 1)], at[Math.max(0, i - 1)]);
      if (along.lengthSq() < 1e-10) along.set(0, -1, 0); else along.normalize();
      side.addScaledVector(along, -side.dot(along)); // carried on from the last one, so it doesn't twist
      if (side.lengthSq() < 1e-6) side.set(along.y, along.z, along.x).addScaledVector(along, -(along.y * along.x + along.z * along.y + along.x * along.z));
      side.normalize();
      const up = _w.crossVectors(along, side);
      for (let k = 0; k < SIDES; k++) {
        const a = k / SIDES * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), j = i * SIDES + k;
        const x = side.x * c + up.x * s, y = side.y * c + up.y * s, z = side.z * c + up.z * s;
        nrm.setXYZ(j, x, y, z);
        pos.setXYZ(j, at[i].x + x * THICK, at[i].y + y * THICK, at[i].z + z * THICK);
      }
    }
    pos.needsUpdate = nrm.needsUpdate = true;
  }
}
