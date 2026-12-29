// Up the outside of the cabin and over the edge of its roof, hand over hand.
//
// Its body goes along a track like a train: up the wall, out round the edge of the roof and in over it, its
// hips following its shoulders. Its hands and feet take turns: the grooves between the logs, the edge, the
// shingles. What each of them holds on to, and from where to where, is worked out when it begins, from how far
// along the track it will be. So where it is says how it's held: every player's game is told no more than
// that, and sees the same.
//
// It's all in the upright plane across the wall: [o, y], metres out from the face of the wall, and up. Which way
// something goes there is an angle: 0 along the ground to the wall, a right angle straight up it.
import * as THREE from 'three';
import { smoothstep } from './gait.js';
import { turnBone } from './feet.js';

const { clamp, lerp } = THREE.MathUtils;
const smoother = (t) => t * t * t * (t * (t * 6 - 15) + 10); // still at both ends
const mod1 = (x) => x - Math.floor(x);
const UP = Math.PI / 2;
const STEP = 0.01;        // metres between two points of a track
const ROUND = 0.34;       // metres of it over which a corner is rounded off
const LEANS = 0.95;       // radians out from straight up that it goes to get round the edge
const FULL = 0.985;       // how much of an arm's length it reaches at the most
const HANGS = 0.85;       // how far its hair hangs straight down, whichever way up it is
const ARMS_WAY = 0.62;    // metres out that a hand goes on its way from under the edge to on top of it
// From standing up onto the wall. The left hand goes first, the other so many seconds after; a foot goes once its leg would have to
// be this many times as long, or at the latest by then. How long each of them takes, and how many metres up the track that is. What
// it has got hold of then it keeps for at least so many metres.
const ONTO = { after: 0.07, tiptoe: 1.03, latest: 0.45, arm: { takes: 0.32, on: 0.05 }, leg: { takes: 0.34, on: 0.15 }, keeps: 0.25 };
const FINE = 0.02;        // metres along the track: how closely it's worked out what can be reached from there
const ON = 0.6;           // metres that it's known for past its end: others see it let go of the roof a moment after it has crawled on

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _to = new THREE.Vector3(), _pole = new THREE.Vector3(), _side = new THREE.Vector3(), _knee = new THREE.Vector3();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _s = new THREE.Vector3();
const _q = new THREE.Quaternion(), _p = new THREE.Quaternion(), _r = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _other = { at: new THREE.Vector3(), lies: new THREE.Quaternion() };
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0), NOWHERE = new THREE.Vector3();

/** One way up: a stretch of wall under the edge of the roof, with nothing in the way. */
export class WayUp {
  /**
   * @param x       its middle, along the wall        @param wide    metres of free wall either side of that
   * @param z       the outer face of the wall        @param out     which way is out: 1 or -1, along z
   * @param eave    {out, low, high}: how far the edge of the roof sticks out, its underside and its top
   * @param pitch   how steep the roof is, radians    @param course  how high one log is: there's a hold between any two
   */
  constructor({ x, wide, z, out, eave, pitch, course }) {
    Object.assign(this, { x, wide, z, out, eave, pitch, course, tracks: new Map() });
    const holds = this.holds = [];
    for (let o = 1.6; o > 0.15; o -= 0.05) holds.push({ o, y: 0, a: 0 });
    for (let y = course; y < eave.low - 0.12; y += course) holds.push({ o: -0.015, y, a: UP });
    this.edge = holds.length; // from here on they're up on top
    for (let o = eave.out - 0.07; o > eave.out - 3.5; o -= 0.06) holds.push({ o, y: this.top(o), a: pitch });
  }

  /** How high the top of the roof is, so far out (or in). */
  top(o) { return this.eave.high + (this.eave.out - o) * Math.tan(this.pitch); }

  /** Into the world: o and y, and u metres to the right as you face the wall, on the way up at x. */
  place(o, y, x, u, out) { return out.set(x + this.out * u, y, this.z + this.out * o); }

  /** The same for a way to go rather than a place. */
  along(o, y, out) { return out.set(0, y, this.out * o); }

  /** How far out something in the world is. */
  outAt(z) { return (z - this.z) * this.out; }

  /** Which way it faces that goes up it, and where on it that is, for one that's at x. */
  get yaw() { return this.out > 0 ? 0 : Math.PI; }
  within(x) { return clamp(x, this.x - this.wide, this.x + this.wide); }

  /** Something that goes at this angle, in the world: ahead is -z, its back is y. */
  turn(a, q) { return q.setFromAxisAngle(Y, this.yaw).multiply(_p.setFromAxisAngle(X, a)); }

  track(how) {
    if (!this.tracks.has(how)) this.tracks.set(how, new Track(this, how));
    return this.tracks.get(how);
  }
}

/** The way something's body goes up there, and where it says that it is (its root) meanwhile. */
class Track {
  constructor(way, { stands, crawls, off, round, half, upright = false }) {
    const { eave, pitch } = way, up = upright ? 0.2 : stands[0], cos = Math.cos(LEANS), sin = Math.sin(LEANS);
    const low = [eave.out, eave.low], high = [eave.out, eave.high], along = [-Math.cos(pitch), Math.sin(pitch)], over = [Math.sin(pitch), Math.cos(pitch)];
    const past = (p, a) => [p[0] + round * Math.sin(a), p[1] + round * Math.cos(a)]; // round that corner at an arm's length
    const under = past(low, UP + LEANS);
    const line = [[3, up], [off, up], [off, under[1] - (under[0] - off) * cos / sin]];
    for (let a = UP + LEANS; a > UP; a -= 0.1) line.push(past(low, a));
    for (let a = UP; a > pitch; a -= 0.1) line.push(past(high, a));
    for (let d = 0; d < 4; d += 0.1) {
      const clear = lerp(round, crawls[0], smoothstep(clamp(d / 0.9, 0, 1)));
      line.push([high[0] + along[0] * d + over[0] * clear, high[1] + along[1] * d + over[1] * clear]);
    }
    this.p = rounded(line, ROUND);
    this.half = half;
    // Where its middle is, and its root from there: right underneath to begin with, and so again at the end, on the slope.
    const { p } = this, n = Math.round(half / STEP), mid = [];
    for (let i = n; i < p.length - n; i++) mid.push([(p[i - n][0] + p[i + n][0]) / 2, (p[i - n][1] + p[i + n][1]) / 2]);
    const first = mid.findIndex(([o, y]) => (upright ? y > stands[0] : o < off + 0.95));
    const last = mid.findIndex(([o]) => o < eave.out - 0.85);
    this.first = first + n;
    this.end = (last - first) * STEP;
    const wall = mid.findIndex(([o, y]) => o < off + 0.05 && y > 1), rim = mid.findIndex(([, y]) => y > eave.high);
    this.root = mid.slice(first, last + 1 + ON / STEP).map(([o, y], i) => {
      const k = smoothstep(clamp((first + i - wall) / (rim - wall), 0, 1)), down = Math.min(crawls[0], (y - way.top(o)) * Math.cos(pitch));
      return [o + lerp(stands[1], -crawls[1] * along[0] - down * over[0], k), y + lerp(-stands[0], -crawls[1] * along[1] - down * over[1], k)];
    });
  }

  /** So many metres along it: [o, y]. */
  at(s) {
    const i = clamp(this.first + s / STEP, 0, this.p.length - 1.001), k = Math.floor(i), f = i - k, a = this.p[k], b = this.p[k + 1];
    return [lerp(a[0], b[0], f), lerp(a[1], b[1], f)];
  }

  /** Which way it goes there. */
  way(s) { const a = this.at(s - 0.03), b = this.at(s + 0.03); return Math.atan2(b[1] - a[1], a[0] - b[0]); }

  /** Its middle there, and which way that's pointed: from its hips to its shoulders. */
  body(s) {
    const a = this.at(s - this.half), b = this.at(s + this.half);
    return { o: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, a: Math.atan2(b[1] - a[1], a[0] - b[0]) };
  }

  rootAt(s) {
    const i = clamp(s / STEP, 0, this.root.length - 1.001), k = Math.floor(i), f = i - k, a = this.root[k], b = this.root[k + 1];
    return [lerp(a[0], b[0], f), lerp(a[1], b[1], f)];
  }

  /** How far along it is, by where its root is (it was about at `near` before). */
  find(o, y, near = null) {
    const { root } = this, from = near === null ? 0 : Math.max(0, Math.floor(near / STEP) - 40), to = near === null ? root.length - 1 : Math.min(root.length - 1, from + 120);
    let best = Infinity, s = 0;
    for (let i = from; i < to; i++) {
      const [ao, ay] = root[i], bo = root[i + 1][0] - ao, by = root[i + 1][1] - ay;
      const f = clamp(((o - ao) * bo + (y - ay) * by) / (bo * bo + by * by || 1), 0, 1), d = (ao + bo * f - o) ** 2 + (ay + by * f - y) ** 2;
      if (d < best) { best = d; s = (i + f) * STEP; }
    }
    return s;
  }
}

/** A line through some points with its corners rounded off, as points STEP apart. */
function rounded(points, wide) {
  const walk = (pts) => {
    const out = [pts[0]];
    let left = STEP;
    for (let i = 1; i < pts.length; i++) {
      let [ao, ay] = pts[i - 1];
      const [bo, by] = pts[i];
      for (let d = Math.hypot(bo - ao, by - ay); d >= left; d = Math.hypot(bo - ao, by - ay)) {
        ao += (bo - ao) * left / d; ay += (by - ay) * left / d;
        out.push([ao, ay]);
        left = STEP;
      }
      left -= Math.hypot(bo - ao, by - ay);
    }
    return out;
  };
  const mean = (pts, n) => {
    const out = [], sum = [0, 0];
    for (let i = 0; i < pts.length; i++) {
      sum[0] += pts[i][0]; sum[1] += pts[i][1];
      if (i >= n) { sum[0] -= pts[i - n][0]; sum[1] -= pts[i - n][1]; }
      if (i >= n - 1) out.push([sum[0] / n, sum[1] / n]);
    }
    return out;
  };
  const n = Math.round(wide / STEP / 1.5);
  return walk(mean(mean(walk(points), n), Math.round(n / 2)));
}

/** Bend an arm (or a leg) so that its end is at `to`, with its elbow (or knee) out toward `pole`. */
export function reach({ upper, lower, end }, to, pole) {
  _a.setFromMatrixPosition(upper.matrixWorld); _b.setFromMatrixPosition(lower.matrixWorld); _c.setFromMatrixPosition(end.matrixWorld);
  const L = _a.distanceTo(_b), M = _b.distanceTo(_c), dir = _d.subVectors(to, _a), far = dir.length();
  const D = clamp(far, Math.abs(L - M) + 0.01, (L + M) * 0.998);
  dir.divideScalar(far || 1);
  _side.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
  const cos = clamp((L * L + D * D - M * M) / (2 * L * D), -1, 1);
  _knee.copy(dir).multiplyScalar(L * cos).addScaledVector(_side, L * Math.sqrt(1 - cos * cos)); // from the shoulder
  // The upper part turns so that the joint still bends the way it does.
  const basis = (along, on, out) => {
    _x.copy(along).normalize(); _z.crossVectors(_x, on).normalize(); _y.crossVectors(_z, _x);
    return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
  };
  _c.sub(_b); _b.sub(_a);
  basis(_b, _c, _q);
  _c.copy(dir).multiplyScalar(D).sub(_knee);
  basis(_knee, _c, _r);
  turnBone(upper, _r.multiply(_q.invert()));
  upper.updateWorldMatrix(false, true);
  _b.setFromMatrixPosition(lower.matrixWorld); _c.setFromMatrixPosition(end.matrixWorld).sub(_b).normalize();
  _d.copy(dir).multiplyScalar(D).add(_a).sub(_b).normalize();
  turnBone(lower, _r.setFromUnitVectors(_c, _d));
  lower.updateWorldMatrix(false, true);
}

/** Turn a bone the way it should face in the world. */
export function face(bone, q, k = 1) {
  bone.parent.matrixWorld.decompose(_s, _p, _z);
  if (k < 1) { bone.matrixWorld.decompose(_s, _r, _z); q = _r.slerp(q, k); }
  bone.quaternion.copy(_p.invert().multiply(q));
  bone.updateWorldMatrix(false, true);
}

/** One monster's climbing. */
export class Climb {
  /**
   * @param walker  the monster (creature.js)
   * @param how     its kind's `climb`:
   *   pose: [clip, seconds]: how it holds itself, out of one of its other clips
   *   spine: its bones from its hips to between its shoulders; hangs: what hangs down from it (hair)
   *   limbs: [{bones: [upper, lower, end], flat: [clip, seconds]: when that's flat on the ground, up: how high the
   *     end is then, u: how far to the side it takes hold, phase: when in the round it's its turn (0..1), ahead: how far
   *     ahead of its shoulder (or behind its hip) it had rather have it}], left before right, arms before legs
   *   stands: [up, ahead]: from its root to its middle when it begins     upright: it's on its feet then
   *   crawls: [up, ahead]: the same once it's on all fours
   *   from: metres from the wall that its root is when it begins
   *   half: metres from its middle to its hips and its shoulders     off: what its middle keeps from the wall
   *   round: ...and from the edge of the roof     stride: metres it gets on in one round of all four
   *   pace: metres a second     sway: radians it winds from side to side
   */
  constructor(walker, how) {
    Object.assign(this, { walker, how, way: null, track: null, s: 0, k: 0, limbs: null });
    // Its trunk: where its middle is, as its root sees it, and which way it lies (its hips to its shoulders is straight ahead).
    this.stood = { at: new THREE.Vector3(), lies: new THREE.Quaternion() };  // when it began
    this.trunk = { at: new THREE.Vector3(), lies: new THREE.Quaternion() };  // up there: the last of it, once it's let go
    this.on = false;
  }

  /** Its body has arrived: how it's held, and what its limbs are like. */
  rig(model, clips) {
    const { how } = this, find = (n) => model.getObjectByName(n), clip = (n) => clips.find((c) => c.name === n);
    const bones = [...how.spine, ...how.limbs.flatMap((l) => l.bones), ...(how.hangs ?? [])].map(find);
    if (!clip(how.pose[0]) || bones.some((b) => !b)) return null;
    const mixer = new THREE.AnimationMixer(model), at = (b, out) => model.parent.worldToLocal(b.getWorldPosition(out));
    const hold = ([name, t]) => { mixer.stopAllAction(); mixer.clipAction(clip(name)).play(); mixer.setTime(t); model.parent.updateWorldMatrix(true, true); };
    const inverse = model.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    this.spine = how.spine.map(find);
    this.hangs = (how.hangs ?? []).map((n) => { const top = find(n); let tip = top; while (tip.children[0]) tip = tip.children[0]; return { top, tip }; });
    this.limbs = how.limbs.map(({ bones: [upper, lower, end], flat, ...l }, i) => {
      hold(flat);
      return { ...l, arm: i < 2, side: i % 2 ? 1 : -1, upper: find(upper), lower: find(lower), end: find(end), flat: find(end).getWorldQuaternion(new THREE.Quaternion()).premultiply(inverse), spot: new THREE.Vector3(), held: new THREE.Quaternion(), at: new THREE.Vector3(), turn: new THREE.Quaternion(), off: 0 };
    });
    hold(how.pose);
    const { at: middle, tilt } = this._posed();
    const lying = (b) => at(b, new THREE.Vector3()).sub(middle).applyAxisAngle(X, -tilt); // straight ahead from its hips to its shoulders
    for (const l of this.limbs) {
      l.joints = [...(l.arm ? this.spine : this.spine.slice(0, 1)), l.upper].map(lying);
      l.long = at(l.upper, _a).distanceTo(at(l.lower, _b)) + _b.distanceTo(at(l.end, _c));
    }
    // It's held like that the whole time: a clip of its own.
    const pose = new THREE.AnimationClip('Clamber', 0.1, clip(how.pose[0]).tracks.map((t) => {
      const v = Array.from(t.createInterpolant().evaluate(how.pose[1]));
      return new t.constructor(t.name, [0, 0.1], [...v, ...v]);
    }));
    mixer.stopAllAction();
    mixer.uncacheRoot(model);
    this.bones = bones;
    return pose;
  }

  /** It begins to go up, from where it stands. */
  begin(ways) {
    const { position: p } = this.walker.root;
    this.way = ways.reduce((a, b) => (Math.abs(b.x - p.x) + Math.abs(b.outAt(p.z)) < Math.abs(a.x - p.x) + Math.abs(a.outAt(p.z)) ? b : a));
    this.track = this.way.track(this.how);
    this.s = this.track.find(this.way.outAt(p.z), p.y);
    this.x = this.way.within(p.x);
    this.on = true;
    if (!this.limbs) return;
    this._held(this.stood).at.y += this.walker.feet?.drop ?? 0; // (how far that lowers it over its feet comes off again after this: feet.js)
    this._plan();
  }

  /** It's up, or it has let go. */
  end() { this.on = false; }

  // ---------- what it holds on to ----------

  /** For every hand and foot: from where to where it's in the air, and what it takes hold of next. */
  _plan() {
    const { how, track, way, s: s0 } = this, end = track.end;
    this.t = 0;
    for (const l of this.limbs) {
      l.moves = [];
      let last = -1;
      l.end.updateWorldMatrix(true, false);
      l.end.matrixWorld.decompose(l.spot, l.held, _s); // (as it was drawn last: that's where it stays until its turn comes, or as long as it reaches)
      const turn = s0 + l.phase * how.stride, on = s0 + (l.arm ? ONTO.arm : ONTO.leg).on, stood = !!how.upright;
      const first = stood ? s0 : Math.min(turn, this._until(l, s0)), next = stood && turn > on + ONTO.keeps ? turn : turn + how.stride;
      l.left = l.arm ? (l.side < 0 ? 0 : ONTO.after) : null; // (from standing: when it goes)
      for (let n = 0; ; n++) {
        const off = next + n * how.stride, from = n ? off - how.stride : first, to = stood && !n ? on : from + how.stride * how.swing;
        if (from > end) break;
        const u = l.side * (l.u + 0.03 * Math.sin(n * 2.4 + l.phase * 9 + l.side)), m = this._hold(l, to, Math.min(off, end + 0.1), last, u);
        last = m.i;
        l.moves.push({ from, to: Math.max(to, m.from), until: m.to, i: m.i, hold: way.holds[m.i], u });
      }
      // It lets go as soon as it can't reach it any more, and the next is that much longer in the air.
      l.moves.forEach((m, n) => { if (n && l.moves[n - 1].until < m.from) m.from = Math.max(l.moves[n - 1].until, l.moves[n - 1].to); });
    }
  }

  /**
   * How its body is held so far along: its middle and which way that's pointed, how far it has wound round to one side,
   * and how much further each bone of its spine is bent than the one before, round whatever it's going over.
   */
  _shape(s) {
    const { track, how, spine } = this, { o, y, a } = track.body(s), hips = track.way(s - how.half) - a, chest = track.way(s + how.half) - a;
    return {
      o, y, a, winds: -how.sway * Math.cos((s / how.stride - how.swing) * Math.PI * 2), // (with whichever shoulder is reaching)
      bend: spine.map((_, i) => (i ? (chest - hips) / (spine.length - 1) : hips)),
    };
  }

  /** Where this one's shoulder (or hip) is then: o, y and u, and which way its body is pointed. */
  _root(l, s) {
    const { o, y, a, winds, bend } = this._shape(s), sin = Math.sin(winds), cos = Math.cos(winds), at = { o, y, u: 0, a };
    let turn = a, was = NOWHERE;
    l.joints.forEach((p, i) => {
      if (i) turn += bend[i - 1];
      const up = p.y - was.y, back = (p.z - was.z) * cos - (p.x - was.x) * sin;
      at.o += back * Math.cos(turn) + up * Math.sin(turn);
      at.y += up * Math.cos(turn) - back * Math.sin(turn);
      was = p;
    });
    at.u = was.x * cos + was.z * sin;
    return at;
  }

  /**
   * From standing, the first thing that each of them takes hold of goes by the clock: its hands reach for the wall,
   * and a foot stays on the ground for as long as it can. How much of the way there it has gone (0 to 1), or null
   * while it's still on the ground.
   */
  _onto(l) {
    if (l.left === null && (this.t > ONTO.latest || l.upper.getWorldPosition(_a).distanceTo(l.spot) > l.long * ONTO.tiptoe)) l.left = this.t;
    return l.left === null ? null : clamp((this.t - l.left) / (l.arm ? ONTO.arm : ONTO.leg).takes, 0, 1);
  }

  /** How far along it can go before this one is too far from where it stands now. */
  _until(l, s0) {
    const { way, track } = this, o = way.outAt(l.spot.z), u = (l.spot.x - this.x) * way.out;
    let s = s0;
    while (s < track.end) { const at = this._root(l, s + FINE); if (Math.hypot(o - at.o, l.spot.y - at.y, u - at.u) > l.long * FULL) break; s += FINE; }
    return s;
  }

  /** The best thing to hold on to from here to there, so far to the side: never far off, and further on than the last. */
  _hold(l, from, to, last, u) {
    const { holds } = this.way, N = 8, roots = Array.from({ length: N + 1 }, (_, j) => this._root(l, lerp(from, to, j / N)));
    const far = (h, at, ahead = 0) => Math.hypot(h.o + Math.sin(h.a) * l.up - at.o + Math.cos(at.a) * ahead, h.y + Math.cos(h.a) * l.up - at.y - Math.sin(at.a) * ahead, u - at.u);
    let best = Infinity, i = Math.max(0, last);
    for (let h = last + 1; h < holds.length; h++) {
      let worst = 0;
      for (const at of roots) { const long = far(holds[h], at); worst = Math.max(worst, far(holds[h], at, l.ahead), long > l.long * FULL ? 1 + long : 0); }
      if (worst < best) { best = worst; i = h; }
    }
    // As much of that as it can reach it for.
    const reaches = (s) => far(holds[i], this._root(l, s)) <= l.long * FULL;
    let a = from, b = to;
    while (a < to && !reaches(a)) a += FINE;
    while (b > from && !reaches(b)) b -= FINE;
    return a < b ? { i, from: a, to: b } : { i, from, to };
  }

  // ---------- every frame ----------

  /** Its trunk in its body, as its clips have it just now: where its middle is, and how much further up its shoulders are than its hips (radians). */
  _posed() {
    const { spine, walker: { body } } = this, at = (b, out) => body.worldToLocal(out.setFromMatrixPosition(b.matrixWorld));
    body.updateWorldMatrix(true, true);
    const hips = at(spine[0], new THREE.Vector3()), chest = at(spine.at(-1), _a);
    return { tilt: Math.atan2(chest.y - hips.y, hips.z - chest.z), at: hips.lerp(chest, 0.5) };
  }

  /** The same as its root sees it. */
  _held(out) {
    const { body } = this.walker, { at, tilt } = this._posed();
    out.at.copy(at).applyQuaternion(body.quaternion).add(body.position);
    out.lies.copy(body.quaternion).multiply(_q.setFromAxisAngle(X, tilt));
    return out;
  }

  /** After its clip has been played: along the wall with its body. */
  hold(dt) {
    const { walker: { root, body }, how, way, trunk } = this;
    this.k = clamp(this.k + (this.on ? dt / how.grips : -dt / how.lets), 0, 1);
    if (this.k <= 0) return;
    if (this.on) {
      this.t += dt;
      this.s = this.track.find(way.outAt(root.position.z), root.position.y, this.s);
      const { o, y, a, winds, bend } = this._shape(this.s);
      this.bend = bend;
      _p.copy(root.quaternion).invert();
      way.place(o, y, root.position.x, 0, trunk.at).sub(root.position).applyQuaternion(_p);
      way.turn(a, trunk.lies).premultiply(_p.copy(root.quaternion).invert()).multiply(_r.setFromAxisAngle(Y, winds));
    }
    // Its trunk goes straight there from how it stood, or from there to how it stands: whatever its clips do with it while one goes over into the other.
    const k = smoothstep(this.k), from = this.on ? this.stood : this._held(_other), { at, tilt } = this._posed();
    body.quaternion.copy(from.lies).slerp(trunk.lies, k).multiply(_q.setFromAxisAngle(X, -tilt));
    body.position.copy(from.at).lerp(trunk.at, k).sub(at.applyQuaternion(body.quaternion));
  }

  /** Then its spine round whatever it's going over, its hair hanging down, and its hands and feet to where they hold on. */
  grip() {
    const { limbs } = this;
    if (!limbs || this.k <= 0) return;
    const k = smoothstep(this.k);
    this.walker.body.updateWorldMatrix(true, true);
    _x.copy(X).applyQuaternion(this.walker.root.quaternion);
    this.spine.forEach((b, i) => { turnBone(b, _q.setFromAxisAngle(_x, this.bend[i] * k)); b.updateWorldMatrix(false, i === this.spine.length - 1); });
    this.spine[0].updateWorldMatrix(false, true);
    for (const { top, tip } of this.hangs) {
      _a.setFromMatrixPosition(tip.matrixWorld).sub(_b.setFromMatrixPosition(top.matrixWorld)).normalize();
      turnBone(top, _r.identity().slerp(_q.setFromUnitVectors(_a, DOWN), HANGS * k));
      top.updateWorldMatrix(false, true);
    }
    for (const l of limbs) {
      if (this.on) this._reach(l);
      l.end.getWorldPosition(_a);
      _to.copy(_a).lerp(l.at, this.on ? 1 : k);
      this._elbow(l, k);
      reach(l, _to, _pole);
      face(l.end, l.turn, this.on ? 1 : k);
    }
  }

  /** Which way its elbow (or knee) is bent: as its clip has it, and climbing, out to the side like a spider's. */
  _elbow(l, k) {
    l.upper.getWorldPosition(_a); l.lower.getWorldPosition(_b); l.end.getWorldPosition(_c);
    _pole.copy(_b).sub(_c.add(_a).multiplyScalar(0.5)).normalize();
    const { x, y, z } = l.arm ? this.how.elbows : this.how.knees;
    _c.set(x * l.side, y, z).normalize().applyQuaternion(this.walker.body.quaternion).applyQuaternion(this.walker.root.quaternion);
    _pole.lerp(_c, k);
  }

  /** Where this hand (or foot) is just now, and how it's turned: l.at, l.turn. */
  _reach(l) {
    const { s, way, x } = this;
    let n = -1;
    while (l.moves[n + 1]?.from <= s) n++;
    const m = l.moves[n], put = ({ hold: h, u }, at, q) => { // flat on that, a little toed out
      way.place(h.o + Math.sin(h.a) * l.up, h.y + Math.cos(h.a) * l.up, x, u, at);
      way.turn(h.a, q).multiply(_r.setFromAxisAngle(Y, -l.side * l.splay)).multiply(l.flat);
    };
    const u = !m ? null : !n && this.how.upright ? this._onto(l) : m.to > m.from ? clamp((s - m.from) / (m.to - m.from), 0, 1) : 1, was = l.moves[n - 1];
    if (u === null) { l.at.copy(l.spot); l.turn.copy(l.held); l.air = false; return; }
    put(m, l.at, l.turn);
    if (u >= 1) { if (l.air) this.onGrip?.(l, l.at, m.hold); l.air = false; return; }
    l.air = true;
    // Through the air from the last one: away from that, and down onto this from the front. Round the edge, if that's between them.
    if (was) put(was, _a, _q); else { _a.copy(l.spot); _q.copy(l.held); }
    const over = m.i >= way.edge && (!was || was.i < way.edge), high = over ? ARMS_WAY : l.lift, e = smoother(u), from = was?.hold.a ?? 0;
    _b.copy(_a).add(way.along(Math.sin(from) * high, Math.cos(from) * high, _d));
    _c.copy(l.at).add(way.along(Math.sin(m.hold.a) * high, Math.cos(m.hold.a) * high, _d));
    const i = 1 - e, w = [i * i * i, 3 * i * i * e, 3 * i * e * e, e * e * e];
    l.at.multiplyScalar(w[3]).addScaledVector(_a, w[0]).addScaledVector(_b, w[1]).addScaledVector(_c, w[2]);
    l.turn.copy(_q.slerp(l.turn, smoothstep(u)));
  }
}
