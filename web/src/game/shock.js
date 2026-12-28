// The switches by the doors. A small grey one on the wall beside each, with the yellow sign for
// electricity over it. A cable feeds it from the breaker box, along the top of the walls, and two short
// wires run on to the plate the bolt slides into.
//
// Flick it, and the generator's current goes through the lock. If the crawler has its hands on that, it
// gets all of it (crawler.js, shock()): keep an ear on the doors, and don't be too early. It takes a while
// to charge up again, it does nothing without power, and with the door ajar the bolt touches nothing.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { textPanel, paintedPanel } from '../levels/common.js';
import { box, xform, between } from '../levels/build.js';
import { IN_X, IN_Z } from '../levels/cabin-build.js';
import { glowTexture } from './flashlight.js';
import { learned } from './lessons.js';

export const RECHARGE = 10;       // seconds till it can go off again
const CURRENT = 1.5, FIZZLE = 0.3; // seconds of current, through the crawler and with nothing in its way
const REACH = 0.13;               // a hand this near to it works it with the trigger (or just touch it)
const ASIDE = 0.2;                // metres from the edge of the doorway
const Y = 0.975;                  // how high its lever is
const TOP = 2.3;                  // and how high the cable runs
const BUZZES = [0, 0.74], SPARKS = [0, 0.42, 0.9, 1.3]; // when they're heard, seconds
const FLICK = 0.55;               // how far the lever goes each way (radians)
const NEON = new THREE.Color(0xff6a26), DARK = new THREE.Color(0x1c0d08);

const { clamp } = THREE.MathUtils;
const rand = (a, b) => a + Math.random() * (b - a);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Vector3();

/** The sign: a yellow triangle with a black bolt of lightning in it. */
function sign() {
  const p = paintedPanel(0.082, 0.073, (g, W, H) => {
    const line = (pts) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x * W, y * H) : g.moveTo(x * W, y * H))); g.closePath(); };
    g.lineJoin = 'round';
    line([[0.5, 0.07], [0.95, 0.93], [0.05, 0.93]]);
    g.fillStyle = '#d9a916'; g.strokeStyle = '#15130f'; g.lineWidth = W * 0.07;
    g.fill(); g.stroke();
    line([[0.55, 0.28], [0.37, 0.62], [0.5, 0.6], [0.42, 0.86], [0.64, 0.5], [0.51, 0.52], [0.6, 0.31]]);
    g.fillStyle = '#15130f'; g.fill();
  }, { px: 96, glow: 0.14 });
  p.material.transparent = true;
  p.material.alphaTest = 0.4;
  return p;
}

export class ShockSwitch {
  /**
   * @param level  the cabin: {group, ctx, mats, power, solidBox(), fireSwitch(e), tell(text)}
   * @param e      the door it's for
   * @param b      the level's batch, for everything on it that never moves
   * @param feed   where on top of the breaker box its cable comes out: [x, y, z]
   */
  constructor(level, e, b, feed) {
    this.level = level;
    this.e = e;
    this.charge = 1;      // 0 just gone off .. 1 ready
    this.since = 9;       // seconds since it went off
    this.lasts = 0;       // seconds the current runs this time
    this.caught = false;  // is it going through the crawler?
    this.wait = 0;        // seconds till a hand on it counts again
    this.near = false;
    this.text = '';
    this.sparks = [];

    const { dir } = e.door, nz = -e.normal.z, wall = nz * -IN_Z;           // nz: which way the room is
    const at = (u, y, out) => [u, y, wall + nz * out];                    // along the wall, up, and out from it into the room
    const edge = e.center.x + dir * e.width / 2, u = edge + dir * ASIDE;  // the latch side of the doorway, and the switch
    const plate = [edge + dir * 0.033, e.door.lock.y];
    const wood = (size, pos, shade) => b.add('trim', box(...size, 0.6), xform(pos), shade);
    const metal = (size, pos, hex, rot) => b.add('paint', box(...size, 1), xform(pos, rot), hex);
    const screw = (pos, r = 0.005) => b.add('paint', new THREE.CylinderGeometry(r, r, 0.004, 6), xform(pos, [Math.PI / 2, 0, 0]), 0x8d8574);

    // A bit of board across two logs, the box on it, and its cover.
    wood([0.15, 0.31, 0.024], at(u, 1.04, 0.01), 0.42);
    metal([0.078, 0.115, 0.04], at(u, Y, 0.041), 0x5d6264);
    metal([0.07, 0.107, 0.006], at(u, Y, 0.063), 0x747a7b);
    for (const y of [-0.045, 0.045]) screw(at(u, Y + y, 0.067));
    b.add('paint', new THREE.CylinderGeometry(0.0115, 0.0115, 0.008, 6), xform(at(u, Y - 0.008, 0.069), [Math.PI / 2, 0, 0]), 0x9a9688);
    level.solidBox([0.078, 0.115, 0.075], xform(at(u, Y, 0.058)), { owner: this, thin: true });
    // The plate on the door frame that the bolt slides in behind, and the pair of wires to it.
    metal([0.052, 0.085, 0.006], at(plate[0], plate[1], 0.038), 0x4a4540);
    const strand = (pts, r, hex, key = 'paint') => {
      for (let i = 0; i < pts.length - 1; i++) {
        const s = between(pts[i], pts[i + 1]);
        b.add(key, new THREE.CylinderGeometry(r, r, s.length + r, 5, 1, true), s.matrix, hex);
      }
    };
    for (const [k, hex] of [[-1, 0x7a1712], [1, 0x141414]]) {
      const side = u - dir * 0.039, on = 0.004 * k;
      screw(at(plate[0], plate[1] + k * 0.026, 0.043), 0.0065);
      strand([at(side, Y + 0.012 + 2 * on, 0.045), at(side - dir * 0.03, Y + 0.015 + 2 * on, 0.043), at(edge + dir * (0.074 + 2 * on), Y + 0.05, 0.041),
        at(edge + dir * (0.062 + 2 * on), Y + 0.15, 0.04), at(edge + dir * (0.058 + 2 * on), plate[1] + k * 0.026 - 0.02, 0.041), at(plate[0], plate[1] + k * 0.026, 0.045)], 0.0034, hex);
    }
    // Its feed: up the wall, along the top of the room and down to the breaker box.
    const corner = IN_X - 0.012, back = -IN_Z + 0.012, far = wall > 0, up = u + dir * 0.03;
    const way = [at(up, Y + 0.05, 0.036), at(up + dir * 0.012, 1.21, 0.026), at(up + dir * 0.012, TOP, 0.012),
      ...(far ? [at(corner, TOP, 0.012), [corner, TOP, back]] : []), [feed[0], TOP, back], [feed[0], feed[1] + 0.06, back + 0.02], feed];
    for (let i = 0; i < way.length - 1; i++) {
      const a = new THREE.Vector3(...way[i]), z = new THREE.Vector3(...way[i + 1]), level2 = Math.abs(a.y - z.y) < 0.01;
      const spans = Math.max(1, Math.round(a.distanceTo(z) / 0.7)), pts = [];
      for (let k = 0; k <= spans; k++) {
        const p = a.clone().lerp(z, k / spans);
        pts.push(p.toArray());
        if (level2 && k < spans) { p.lerp(z, 0.5 / (spans - k)); p.y -= 0.018; pts.push(p.toArray()); } // it hangs a little between its clips
        if (k && k < spans) metal([0.016, 0.016, 0.016], a.clone().lerp(z, k / spans).toArray(), 0x2a2a2a);
      }
      strand(pts, 0.0065, 0xe0661c, 'cable');
    }

    const g = level.group, flip = nz > 0 ? 0 : Math.PI;
    const s = sign();
    s.position.set(...at(u - dir * 0.024, 1.115, 0.0235));
    s.rotation.y = flip;
    g.add(s);
    this.lever = new THREE.Group();
    this.lever.position.set(...at(u, Y - 0.008, 0.07));
    const bat = new THREE.CylinderGeometry(0.0062, 0.0042, 0.034, 7).translate(0, 0.017, 0).rotateX(nz * Math.PI / 2);
    this.lever.add(new THREE.Mesh(bat, PS1.material({ color: 0xb9b5a8 })));
    this.neon = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 8, 6), new THREE.MeshBasicMaterial({ color: NEON }));
    this.neon.position.set(...at(u, Y + 0.03, 0.067));
    this.label = textPanel(0.27, 0.055, { px: 346, bg: 'rgba(8,7,6,0.78)', fg: '#efe4cc', font: 'bold 30px system-ui, sans-serif' });
    this.label.position.set(...at(u, 1.24, 0.06));
    this.label.rotation.y = flip;
    this.label.visible = false;
    g.add(this.lever, this.neon, this.label);
    this.pos = this.lever.position.clone();

    // What there is to see of the current, on both sides of the door.
    this.dir = dir;
    this.inside = new THREE.Vector3(...at(plate[0] - dir * 0.03, plate[1], 0.05));
    this.outside = e.door.lock.clone().addScaledVector(e.normal, 0.03);
    this.bolts = new Bolts(g);
    this.star = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xbcd4ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    this.star.visible = false;
    g.add(this.star);
  }

  get ready() { return this.charge >= 1; }

  /** Your own hands at it, every frame. (Touch it, or pull the trigger by it.) */
  hands(dt) {
    const { player, renderer } = this.level.ctx, xr = renderer?.xr?.isPresenting, on = !player.watching;
    this.wait -= dt;
    let near = false;
    for (const h of player.hands) {
      const d = h.position.distanceTo(this.pos);
      if (!xr || d > 0.3) continue;
      near = true;
      if (on && this.wait <= 0 && (h.met?.owner === this || (h.triggerDown && this.inReach(h.position)))) this.flick(h);
    }
    this.near = near && on;
  }

  inReach(p) { return p.distanceTo(this.pos) < REACH; }

  /** Flick it. h: the hand that did, if it was one. */
  flick(h = null) {
    const { level, e } = this, { sfx, player } = level.ctx;
    this.wait = 0.6;
    this.thrown = 1;
    if (level.power && this.ready) {
      if (h) player.buzz(h, 1, 160);
      if (level.fireSwitch(e)) learned('lock'); else level.tell(e.model.openness > 0.02 ? 'The bolt touches nothing with the door open. Shut it first.' : 'Nothing had hold of the lock. Wait until you hear it there.');
      return;
    }
    sfx.play('shock_dead', this.pos);
    if (h) player.buzz(h, 0.25, 30);
    if (!level.power) level.tell('No power. Follow the wire and start the generator.');
  }

  /** The current goes through the lock (caught: and the crawler). You may have heard of it already. */
  goOff(caught) {
    if (this.since < 0.6 && (this.caught || !caught)) return;
    const again = this.since < 0.6; // it has turned out to have caught it
    this.caught = caught;
    this.lasts = caught ? CURRENT : FIZZLE;
    this.thrown = 1;
    if (again) return;
    this.charge = this.since = 0;
    this.level.ctx.sfx.play('shock_switch', this.pos, { volume: 0.8 });
    this._crackle(-1, 0);
  }

  _crackle(from, to) {
    const { sfx } = this.level.ctx, due = (t) => t > from && t <= to && (this.caught || !t);
    if (BUZZES.some(due)) sfx.play('shock_buzz', this.inside, { volume: this.caught ? 1.3 : 0.6, rate: rand(0.95, 1.05) });
    if (!SPARKS.some(due)) return;
    sfx.play('shock_spark', this.inside, { volume: 1.1, rate: rand(0.95, 1.1) });
    for (let i = 0; i < (this.caught ? 26 : 12); i++) {
      const out = i % 2, p = out ? this.outside : this.inside, n = this.e.normal.z * (out ? 1 : -1);
      this.sparks.push({ p: p.clone(), v: new THREE.Vector3(rand(-1.4, 1.4), rand(-0.4, 2.2), n * rand(0.3, 2)), left: rand(0.25, 0.8) });
    }
  }

  /** Is there current in the lock? */
  get live() { return this.since < this.lasts; }

  /** How much of the cabin's power it's taking, 0 to 1. */
  get drain() { return this.live ? 0.4 + 0.5 * Math.random() : clamp(1 - (this.since - this.lasts) / 0.5, 0, 1) * 0.3; }

  /** The light it throws, for whichever lamp lends its own to it: where that comes from and how strong. null: it's dark. */
  shine(eye) {
    if (!this.live || eye.distanceTo(this.inside) > 30) return null;
    const inside = this.level.isInside(eye);
    return { at: _s.copy(inside ? this.inside : this.outside).addScaledVector(this.e.normal, inside ? -0.34 : 0.4), k: this.flash };
  }

  /** Every frame, whoever's game it is: how it looks and sounds. on: is there power? */
  update(dt, on) {
    const was = this.since;
    this.since += dt;
    if (this.live || was < this.lasts) this._crackle(was, this.since);
    if (on) this.charge = Math.min(1, this.charge + dt / RECHARGE);
    this.thrown = Math.max(0, (this.thrown ?? 0) - dt * (this.live ? 0 : 6)); // it springs back
    this.lever.rotation.x = -this.e.normal.z * FLICK * (1 - 2 * this.thrown) * -1;
    const glow = !on ? 0 : this.ready ? 1 : (Math.floor(this.since * 3) % 2 ? 0.55 : 0.12);
    this.neon.material.color.lerpColors(DARK, NEON, glow);
    this.label.visible = this.near;
    if (this.near) {
      const text = !on ? 'No power' : this.ready ? 'Flick: shock the lock' : 'Charging';
      if (text !== this.text) { this.text = text; this.label.set([text]); }
    }

    this.flash = this.live ? rand(0.35, 1) * (this.since < 0.12 ? 1.3 : 1) : 0;
    this.star.visible = this.live;
    for (const s of this.sparks) {
      s.left -= dt;
      s.v.y -= 9.8 * dt;
      s.p.addScaledVector(s.v, dt);
    }
    this.sparks = this.sparks.filter((s) => s.left > 0);
    this._draw();
  }

  _draw() {
    const { bolts, level, e } = this;
    if (!this.live && !this.sparks.length) { bolts.done(); return; }
    const eye = level.ctx.player.headPos, inside = level.isInside(eye), here = inside ? this.inside : this.outside;
    bolts.begin(eye);
    if (this.live) {
      this.star.position.copy(here);
      this.star.scale.setScalar(0.5 + 0.6 * this.flash);
      const { door } = e, handle = (inside ? door.handle : door.handleOut).getWorldPosition(_a), knob = door.knob.getWorldPosition(_b);
      const near = () => _c.copy(here).add(_e.set(rand(-0.14, 0.14), rand(-0.16, 0.16), 0));
      if (inside) { bolts.arc(here, knob); bolts.arc(here, handle); bolts.arc(here, near()); }
      else for (let i = 0; i < 2; i++) bolts.arc(here, near());
      const { crawler } = level.director;
      if (this.caught && crawler.root.visible) for (const p of crawler.alongIt()) bolts.arc(here, p, 0.09);
    }
    for (const s of this.sparks) bolts.streak(s.p, _a.copy(s.p).addScaledVector(s.v, -0.022), 0.0035, Math.min(1, s.left * 4), true);
    bolts.end();
  }
}

/** Lightning and sparks: thin streaks that always face you, all in one mesh. */
class Bolts {
  constructor(parent, most = 260) {
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(most * 18);
    this.col = new Float32Array(most * 18);
    this.most = most;
    this.n = 0;
    this.eye = new THREE.Vector3();
    for (const [name, array] of [['position', this.pos], ['color', this.col]]) this.geo.setAttribute(name, new THREE.BufferAttribute(array, 3).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    parent.add(this.mesh);
  }

  begin(eye) { this.n = 0; this.eye.copy(eye); }

  streak(a, b, width, bright = 1, hot = false) {
    if (this.n >= this.most) return;
    const side = _s.subVectors(b, a).cross(_e.subVectors(a, this.eye)).normalize().multiplyScalar(width / 2), i = this.n++ * 18;
    const put = (k, p, s) => { this.pos[i + k] = p.x + side.x * s; this.pos[i + k + 1] = p.y + side.y * s; this.pos[i + k + 2] = p.z + side.z * s; };
    put(0, a, -1); put(3, a, 1); put(6, b, 1); put(9, a, -1); put(12, b, 1); put(15, b, -1);
    const [r, g, bl] = hot ? [1, 0.7, 0.35] : [0.6, 0.76, 1];
    for (let k = 0; k < 18; k += 3) { this.col[i + k] = r * bright; this.col[i + k + 1] = g * bright; this.col[i + k + 2] = bl * bright; }
  }

  /** A jagged one from here to there, different every time: white hot, with a blue glow round it. */
  arc(from, to, wild = 0.03) {
    const bends = 7, a = _arc[0].copy(from), z = _arc[2].copy(to), b = _arc[1], w = rand(0.005, 0.009), bright = rand(0.6, 1);
    const last = _arc[3].copy(a);
    for (let i = 1; i <= bends; i++) {
      b.lerpVectors(a, z, i / bends);
      if (i < bends) { b.x += rand(-wild, wild); b.y += rand(-wild, wild); b.z += rand(-wild, wild) * 0.6; }
      this.streak(last, b, w * 4.5, bright * 0.3);
      this.streak(last, b, w, bright);
      last.copy(b);
    }
  }

  end() {
    this.mesh.visible = this.n > 0;
    this.geo.setDrawRange(0, this.n * 6);
    this.geo.attributes.position.needsUpdate = this.geo.attributes.color.needsUpdate = true;
  }

  done() { this.mesh.visible = false; }
}
const _arc = [0, 1, 2, 3].map(() => new THREE.Vector3());
