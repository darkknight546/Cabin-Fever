// The small ones out of the attic: plain black spiders, a hand across, and very many of them. All of them
// are drawn in one go; their legs run in the shader, by how far each has got, so its feet stay where they are.
//
// Nobody else has to know where every one of them is: each headset lets its own run about, from what all of them
// know (spiders.js): whether they're asleep, coming down, all over the house or going back, and who has them on them.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { FLOOR, H } from '../levels/cabin-build.js';
import { Climber, turnTo, inRooms } from './shell.js';

export const LOW = 0.018;       // metres from what they stand on to their middle
const STRIDE = 0.1;             // metres one gets on (one of size 1) with a step of every leg
const AIR = 0.42, LIFT = 0.02;  // the part of that for which a leg is in the air, and how high
const SIZES = [0.6, 1.5];       // how big they are, by their legs: 1 is 0.17 m across
const FALLS = 9.8;
const LANDS = LOW + 0.03;       // metres from the floor that a falling one is down
const ROUND = 0.17;             // metres from the middle of somebody they're on

const { min, max, sin, cos, ceil, PI, hypot, random } = Math;
const TAU = 2 * PI;
const V = () => new THREE.Vector3();
const _v = V(), _w = V(), _x = V(), _q = V(), _a = V(), _b = V(), _o = V(), _to = V();
const UP = new THREE.Vector3(0, 1, 0);

/** What one of them is made of: about 170 triangles. `aCurl` is where each corner is when it's curled up, `aLeg` how far down a leg it is, and when that swings. */
function shape() {
  const at = [], curl = [], leg = [], tri = (...corners) => { for (const c of corners) { at.push(...c.p); curl.push(...(c.q ?? c.p)); leg.push(c.w ?? 0, c.t ?? 0); } };
  // Its two halves: rough balls.
  const ball = (x, y, z, rx, ry, rz, n, m) => {
    const p = (i, j) => {
      const a = i / n * TAU, b = j / m * PI, o = [x + rx * sin(b) * cos(a), y + ry * sin(b) * sin(a), z - rz * cos(b)];
      return { p: o, q: [o[0], o[1] - 0.006, o[2]] };
    };
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
      if (j > 0) tri(p(i, j), p(i + 1, j), p(i, j + 1));
      if (j < m - 1) tri(p(i + 1, j), p(i + 1, j + 1), p(i, j + 1));
    }
  };
  ball(0, 0.007, -0.021, 0.015, 0.014, 0.02, 6, 4);
  ball(0, 0.002, 0.008, 0.01, 0.0075, 0.013, 6, 3);
  // Legs: out and up to the knee, down again, and a thin end to the foot.
  for (const s of [1, -1]) [30, 68, 108, 148].forEach((deg, i) => {
    const a = deg * PI / 180, d = [s * sin(a), cos(a)], out = [0.95, 0.88, 0.88, 1][i], t = ((i + (s < 0 ? 1 : 0)) % 2) / 2 + 0.04 * i;
    const joint = (o, y) => [d[0] * o * out, y, d[1] * o * out + 0.006], stands = [joint(0.007, 0.002), joint(0.036, 0.032), joint(0.068, 0.002), joint(0.087, -LOW)];
    const curled = [joint(0.007, 0), joint(0.026, 0.014), joint(0.023, -0.006), joint(0.008, -LOW + 0.004)], wide = [0.0036, 0.0032, 0.0022, 0], w = [0, 0.35, 0.8, 1];
    const side = [d[1], -d[0]]; // square to it, along the ground
    const ring = (k, j) => {
      const b = j / 3 * TAU + PI / 2, c = cos(b) * wide[k], u = sin(b) * wide[k];
      return { p: [stands[k][0] + side[0] * c, stands[k][1] + u, stands[k][2] + side[1] * c], q: [curled[k][0] + side[0] * c, curled[k][1] + u, curled[k][2] + side[1] * c], w: w[k], t };
    };
    for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) {
      const p = [ring(k, j), ring(k, j + 1), ring(k + 1, j), ring(k + 1, j + 1)];
      if (s < 0) { tri(p[0], p[1], p[2]); if (k < 2) tri(p[1], p[3], p[2]); } else { tri(p[1], p[0], p[2]); if (k < 2) tri(p[1], p[2], p[3]); }
    }
  });
  const g = new THREE.BufferGeometry();
  for (const [name, list, n] of [['position', at, 3], ['aCurl', curl, 3], ['aLeg', leg, 2]]) g.setAttribute(name, new THREE.Float32BufferAttribute(list, n));
  g.computeVertexNormals();
  return g;
}

const LEGS = [`
attribute vec3 aCurl;
attribute vec2 aLeg;  // how far down a leg this is, and when that swings
attribute vec2 aWalk; // how many strides it has gone, and how far it's curled up
`, `{
  float at = fract( aWalk.x + aLeg.y ), air = at / ${AIR.toFixed(2)};
  float on = air < 1.0 ? smoothstep( 0.0, 1.0, air ) * 2.0 - 1.0 : 1.0 - ( at - ${AIR.toFixed(2)} ) * ${(2 / (1 - AIR)).toFixed(4)};
  transformed += aLeg.x * vec3( 0.0, air < 1.0 ? sin( air * 3.1416 ) * ${LIFT.toFixed(3)} : 0.0, on * ${(STRIDE * (1 - AIR) / 2).toFixed(4)} );
  transformed = mix( transformed, aCurl, aWalk.y );
}
`];

/** What one is doing: curled up asleep, on its legs, falling, or on somebody. */
const IN = { sleep: 0, walk: 1, fall: 2, on: 3 };
const ROOM = 30; // as many as there's room for on one of you

export class Brood {
  /** nests: [{pos, up, ahead}], where each of them sleeps (and so how many there are). chance(): 0 to 1, the same for everybody. */
  constructor(group, net, nests, chance) {
    const n = nests.length, geo = shape();
    this.net = net;
    this.walks = new Float32Array(n * 2);
    geo.setAttribute('aWalk', new THREE.InstancedBufferAttribute(this.walks, 2).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.InstancedMesh(geo, PS1.material({ color: 0x050404, side: THREE.DoubleSide, more: { key: 'brood', vertex: LEGS } }), n);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; // (they're all over the house)
    this.mesh.name = 'brood';
    group.add(this.mesh);
    this.list = nests.map((nest, i) => {
      const k = chance() ** 1.6;
      return {
        nest, size: SIZES[0] + (SIZES[1] - SIZES[0]) * k, climber: new Climber(net, [12, 16]), is: IN.sleep, curl: 1, walked: chance(), speed: 1.25 + 0.6 * chance() - 0.2 * k,
        delay: chance(), aside: chance() * 2 - 1, runs: 0, rests: 0, scared: 0, v: V(), from: V(), who: null, limb: 0, along: 0, climbs: 1, round: 0, gets: 0, short: Infinity, lost: 0, still: false, i,
      };
    });
    this.sleep();
  }

  /** All of them back where they sleep, curled up. */
  sleep() {
    for (const m of this.list) {
      Object.assign(m, { is: IN.sleep, curl: 1, who: null, short: Infinity, lost: 0, scared: 0 });
      m.climber.pos.copy(m.nest.pos); m.climber.up.copy(m.nest.up); m.climber.ahead.copy(m.nest.ahead);
      m.climber.spot = -1;
      m.still = false;
    }
    this._draw();
  }

  /**
   * Every frame while they aren't asleep.
   * now: {
   *   stage: 'come', 'hold' or 'home', since: seconds it has been that
   *   trail: the ways to whoever is in the house, or null, home: the ways back to where they sleep
   *   bodies: [{id, head, hands, floor, cover}], those they can get at: cover: 0 to 1, how much they're all over that one
   * }
   */
  update(dt, now) {
    for (const b of now.bodies) { b.had = b.on; b.on = 0; }
    this.prey = now.bodies.filter((b) => b.reach);
    for (const m of this.list) this._one(m, dt, now);
    this._draw();
  }

  _one(m, dt, now) {
    const { climber } = m, { pos } = climber;
    if (m.is === IN.sleep) {
      // (They don't all set off at once: it's a stream that comes down through the trapdoor.)
      if (now.stage === 'home' || (now.stage === 'come' && now.since < (now.out ? 7 : 1.2) * m.delay)) return;
      m.is = IN.walk;
      climber.put(pos, m.nest.ahead);
      m.still = false;
    }
    m.scared = max(0, m.scared - dt);
    m.curl = max(0, m.curl - 4 * dt);
    if (m.is === IN.fall) { this._fall(m, dt, now); return; }
    if (m.is === IN.on) {
      if (now.bodies.includes(m.who) && ++m.who.on <= this._room(m.who)) this._on(m, dt); else this._drop(m, 0, 0, 0);
      return;
    }
    const b = m.scared > 0 ? null : now.bodies.find((o) => this._near(o, pos) < 0.55 && pos.y > o.floor - 0.3 && pos.y < o.head.y + 0.3 && max(o.had, o.on) < this._room(o));
    if (b) { // up onto somebody
      b.on++;
      Object.assign(m, { is: IN.on, who: b, limb: m.i % 5, along: 0, climbs: 1, round: random() * TAU, gets: 0 });
      m.from.copy(pos);
    } else {
      if (now.stage === 'home') this._home(m, dt, now); else this._about(m, dt, now);
      // (At the foot of something thin it can get in between that and the floor: not any further.)
      if (m.is === IN.walk && pos.y < FLOOR - 0.01 && !inRooms(pos.x, pos.y, pos.z, 0.05)) climber.put(pos.setY(FLOOR + LOW), _v.copy(climber.ahead));
    }
  }

  /** How many get onto somebody: more and more of them. */
  _room(b) { return b.cover > 0 ? 3 + b.cover * (ROOM - 3) : 0; }
  _near(b, pos) { return hypot(b.head.x - pos.x, b.head.z - pos.z); }

  /** Off it comes, with this much of a push. */
  _drop(m, x, y, z) { m.is = IN.fall; m.who = null; m.v.set(x, y, z); }

  _about(m, dt, now) {
    const { climber } = m, { pos, up } = climber, { prey } = this;
    if (m.scared > 0) { climber.roam(2.2 * dt, dt, random); this._ran(m, 2.2 * dt); return; }
    // Through the trapdoor some of them simply drop. And so do some from the ceiling, right over somebody.
    if (up.y < -0.8 && pos.y > 1.5 && random() < dt * (now.stage === 'come' ? 0.9 : prey.some((b) => this._near(b, pos) < 0.7) ? 1.5 : 0)) {
      this._drop(m, 0.4 * climber.ahead.x, 0, 0.4 * climber.ahead.z);
      return;
    }
    let far = m.speed * dt;
    if (prey.length && now.trail.known) {
      if (prey.some((b) => this._near(b, pos) < 0.5)) climber.roam(far *= 0.6, dt, random); // (round and round them)
      else climber.follow(now.trail, far, dt, 0.7 * m.aside * sin(now.since * 1.3 + m.i));
    } else {
      // Nobody here: they run, and stop, and run.
      if (m.rests > 0) { m.rests -= dt; return; }
      if ((m.runs -= dt) < 0) { m.runs = 0.6 + 2.4 * random(); if (now.stage === 'hold') m.rests = 0.4 + 5 * random() ** 2; climber.waits = 0; }
      far *= 0.8;
      if (now.out && pos.y > H + 0.01) climber.follow(now.down, far, dt, 0.5 * m.aside); else climber.roam(far, dt, random);
    }
    this._ran(m, far);
  }

  _home(m, dt, now) {
    if (now.since < 1.5 * m.delay) return;
    const { climber, nest } = m, { pos, up, ahead } = climber, far = 1.25 * m.speed * dt, d = _v.subVectors(nest.pos, pos), long = d.length();
    if (pos.y < H + 0.1) climber.follow(now.home, far, dt, 0.35 * m.aside);
    else if (long > 0.1 && m.lost < 0.6) { // (without getting any nearer for that long, it goes straight there)
      if (long < m.short - 0.02) { m.short = long; m.lost = 0; } else m.lost += dt;
      climber.go(d, min(far, long), dt);
    } else if (long > far) { pos.addScaledVector(d, far / long); turnTo(up, nest.up, 8 * dt); climber.straighten(); }
    else { pos.copy(nest.pos); up.copy(nest.up); ahead.copy(nest.ahead); m.is = IN.sleep; m.curl = 1; m.short = Infinity; m.lost = 0; return; }
    this._ran(m, far);
  }

  _ran(m, far) { m.walked = (m.walked + far / (STRIDE * m.size)) % 1; }

  _fall(m, dt, now) {
    const { climber } = m, { pos, up, ahead } = climber, { shell } = this.net;
    m.v.y -= FALLS * dt;
    turnTo(up, UP, 9 * dt);
    climber.straighten();
    this._ran(m, 1.2 * dt); // (its legs going all the way down)
    // (A little at a time: from the ceiling it gets so fast that it would be through the floor between two frames.)
    const steps = ceil(m.v.length() * dt / (LANDS - LOW));
    let lands = false;
    for (let i = 0; i < steps && !lands; i++) {
      pos.addScaledVector(m.v, dt / steps);
      const far = shell.at(pos, _w);
      lands = m.v.y < 0 && far < LANDS && (_w.y > 0.2 || far < LOW);
    }
    const inside = inRooms(pos.x, pos.y, pos.z);
    if (lands && inside) {
      climber.put(pos, _v.copy(ahead));
      m.is = IN.walk;
      m.short = Infinity; m.lost = 0;
    } else if (!inside && (lands || pos.y < FLOOR)) { // out of the house on somebody: that one is gone, and another comes out of the attic
      m.is = IN.sleep;
      m.curl = 1;
      pos.copy(m.nest.pos); up.copy(m.nest.up); ahead.copy(m.nest.ahead);
    }
  }

  /** On somebody: up them, round and round, or along an arm. */
  _on(m, dt) {
    const { climber, who } = m, { pos, up, ahead } = climber, far = 0.55 * m.speed * dt, arm = m.limb > 2, was = _q.copy(pos);
    const foot = _a, top = _b.copy(who.head);
    if (arm) { foot.copy(who.hands[m.limb - 3]); top.y -= 0.25; } else foot.set(who.head.x, max(who.floor, who.head.y - 1.5), who.head.z);
    const line = _w.subVectors(top, foot), long = max(0.2, line.length());
    line.divideScalar(long);
    m.along += m.climbs * far * 0.8 / long;
    if (m.along > 1) m.climbs = -1; else if (m.along < (arm ? 0.05 : 0.55)) m.climbs = 1; // (up and down, once it's up there)
    m.round += (m.aside > 0 ? 1 : -1) * far * 2.2;
    // Where that is: round the line from the one end to the other.
    const wide = arm ? 0.05 : ROUND * (0.75 + 0.4 * sin(PI * min(1, m.along * 1.1)));
    const side = _x.set(line.y, line.z, line.x).cross(line).normalize(), out = _o.crossVectors(line, side).multiplyScalar(sin(m.round)).addScaledVector(side, cos(m.round));
    _to.copy(foot).addScaledVector(line, long * m.along).addScaledVector(out, wide + LOW);
    m.gets = min(1, m.gets + 3 * dt);
    pos.lerpVectors(m.from, _to, m.gets);
    turnTo(up, out, 14 * dt);
    if (was.sub(pos).negate().lengthSq() > 1e-8) turnTo(ahead, was.normalize(), 14 * dt);
    climber.straighten();
    this._ran(m, far);
  }

  /** A blow here: those round it run for it. */
  scatter(p, wide) {
    for (const m of this.list) if (m.is !== IN.sleep && m.climber.pos.distanceTo(p) < wide) {
      m.scared = 1 + 2 * random();
      if (m.is === IN.on) this._drop(m, 2.5 * random() - 1.25, 1.5, 2.5 * random() - 1.25);
      else if (m.is === IN.walk) { m.climber.ahead.subVectors(m.climber.pos, p); m.climber.straighten(); m.climber.goal = -1; }
    }
  }

  /** Are they all back where they sleep? */
  get resting() { return this.list.every((m) => m.is === IN.sleep); }

  /** How many are within so far of a point. */
  near(p, far) { let n = 0; for (const m of this.list) if (m.is !== IN.sleep && m.climber.pos.distanceTo(p) < far) n++; return n; }

  _draw() {
    const { mesh, walks } = this, a = mesh.instanceMatrix.array;
    for (const m of this.list) {
      const at = m.i * 16, { pos, up, ahead } = m.climber, s = m.size, x = _x.crossVectors(up, ahead);
      if (m.still) continue;
      // (Their feet are on the same things, however big they are.)
      const off = LOW * (s - 1);
      a[at] = x.x * s; a[at + 1] = x.y * s; a[at + 2] = x.z * s; a[at + 3] = 0;
      a[at + 4] = up.x * s; a[at + 5] = up.y * s; a[at + 6] = up.z * s; a[at + 7] = 0;
      a[at + 8] = ahead.x * s; a[at + 9] = ahead.y * s; a[at + 10] = ahead.z * s; a[at + 11] = 0;
      a[at + 12] = pos.x + up.x * off; a[at + 13] = pos.y + up.y * off; a[at + 14] = pos.z + up.z * off; a[at + 15] = 1;
      walks[m.i * 2] = m.walked;
      walks[m.i * 2 + 1] = m.curl * m.curl * (3 - 2 * m.curl);
      m.still = m.is === IN.sleep;
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.geometry.attributes.aWalk.needsUpdate = true;
  }

  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh.dispose(); }
}
