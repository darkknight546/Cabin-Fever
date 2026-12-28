// Everything in the house that something with eight legs can walk on: walls, floors, the ceiling, the
// furniture, up into the attic and down into the cellar, all as one skin.
//
// How far something is from that skin, and which way it's away from it, comes from the solid shapes themselves
// (collision.js), so feet stand exactly on what's drawn. The ways along it are kept as a net of spots, 0.2 m
// apart, that lie so close over the skin that going from one to the next is walking on it: round corners, over
// the edge of a table, upside down under the ceiling. Tying that net takes a while, so it's done a little
// every frame, long before anybody needs it.
import * as THREE from 'three';
import { ATTIC, FLOOR, H, HATCH, IN_X, IN_Z, STAIRS, underY } from '../levels/cabin-build.js';
import { CELLAR } from '../levels/cellar.js';

export const REACH = 0.45; // metres: further off than this it doesn't matter how far
const CELL = 0.3;          // what's near is looked up in cells of this size
const SPOT = 0.2;          // metres from one spot of the net to the next
const FROM = { x: -4.9, y: -2.3, z: -3.9 }; // its first corner (so that none of them is right in a wall)
const NX = 50, NY = 39, NZ = 40;            // ...and how many spots there are along x, y and z
const DOORS = 0.3;         // so near an opening in the walls they don't go
const GAP = 0.115;         // metres: what's further apart than twice this isn't one skin
const LOST = 0.45;         // ...and so far from the spot they were at, they aren't at it any more
const HOME = new THREE.Vector3(1.5, ATTIC.floor + 0.2, 1.5); // in the attic

const { floor, ceil, min, max, abs, round, hypot, sqrt } = Math;
const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _n = new THREE.Vector3(), _d = new THREE.Vector3(), _soft = new THREE.Vector3();

/** The rooms: [x0, x1, y0, y1, z0, z1]. (The attic's roof slopes, but that's solid.) */
const ROOMS = [
  [-IN_X, IN_X, FLOOR, H, -IN_Z, IN_Z],
  [-HATCH.x, HATCH.x, H, ATTIC.floor, HATCH.z0, HATCH.z1],
  [-ATTIC.x, ATTIC.x, H + HATCH.thick, underY(0), -ATTIC.z, ATTIC.z],
  [STAIRS.x0, STAIRS.x1, CELLAR.floor, FLOOR, STAIRS.z0, STAIRS.z1],
  [STAIRS.x0, CELLAR.x1, CELLAR.floor, FLOOR, CELLAR.z0, CELLAR.z1],
];
/** Is this in one of them, or no more than `spare` metres into a wall? */
export const inRooms = (x, y, z, spare = 0) => ROOMS.some(([x0, x1, y0, y1, z0, z1]) => x > x0 - spare && x < x1 + spare && y > y0 && y < y1 && z > z0 - spare && z < z1 + spare);

// The cells reach a little further than the rooms.
const CX = 36, CY = 28, CZ = 30, CORNER = { x: -5.4, y: -2.7, z: -4.5 };

export class Shell {
  /**
   * world: the CollisionWorld. solid(collider): does this one belong to the house, and stay where it is?
   * openings: [{center, normal, width, bottom, top}], the windows and doors.
   * more: other shapes that count too, in the world or not.
   */
  constructor(world, solid, openings, more = []) {
    this.world = world;
    this.solid = solid;
    this.openings = openings;
    this.more = more;
    this.near = new Array(CX * CY * CZ); // for each cell the solid shapes near it, once somebody has asked
    this.count = 0;                      // ...how many of what _look found count
    this.found = Array.from({ length: 48 }, () => ({ far: 0, normal: new THREE.Vector3(), weight: 0 }));
  }

  /** Something solid has come in since: look again what's near what. */
  forget() { this.near.fill(undefined); }

  /** What's solid near a point. */
  _around(p) {
    const i = floor((p.x - CORNER.x) / CELL), j = floor((p.y - CORNER.y) / CELL), k = floor((p.z - CORNER.z) / CELL);
    if (i < 0 || j < 0 || k < 0 || i >= CX || j >= CY || k >= CZ) return [];
    const at = (i * CY + j) * CZ + k;
    if (this.near[at]) return this.near[at];
    const mid = new THREE.Vector3(CORNER.x + (i + 0.5) * CELL, CORNER.y + (j + 0.5) * CELL, CORNER.z + (k + 0.5) * CELL), r = CELL * 0.8661 + REACH;
    return this.near[at] = [...this.world.gather(mid, mid, r).filter(this.solid), ...this.more].filter((c) => c.penetration(mid, r, _n) > 0);
  }

  /** How far each solid thing near a point is, into this.found. Returns the nearest of them, or null. */
  _look(p) {
    const list = this._around(p), { found } = this;
    let n = 0, best = null;
    for (let i = 0; i < list.length && n < 40; i++) {
      const it = found[n], deep = list[i].penetration(p, REACH, it.normal);
      if (deep <= 0) continue;
      it.far = REACH - deep;
      n++;
      if (!best || it.far < best.far) best = it;
    }
    // (An open window or door is shut as far as they're concerned: the walls go on across it.)
    if (p.y > FLOOR - 0.01 && p.y < H + 0.01) for (let s = 0; s < 2; s++) {
      const it = found[n], v = s ? p.z : p.x;
      it.far = (s ? IN_Z : IN_X) - abs(v);
      if (it.far >= REACH) continue;
      it.normal.set(s ? 0 : -Math.sign(v), 0, s ? -Math.sign(v) : 0);
      n++;
      if (!best || it.far < best.far) best = it;
    }
    this.count = n;
    return best;
  }

  /** How far this is from anything solid (metres; less than 0: in it; at most REACH), and into `out` which way it's away from the nearest of it. */
  at(p, out = null) {
    const best = this._look(p);
    if (out) if (best) out.copy(best.normal); else out.set(0, 0, 0);
    return best ? best.far : REACH;
  }

  /**
   * Moves a point off the nearest surface, or to it, until it's so high over it. Into `up`, which way is up for
   * somebody standing there: in a corner that's between its two walls, `wide` metres along both.
   */
  settle(p, high, up, wide) {
    const best = this._look(p), { found, count } = this;
    if (!best) return false;
    up.copy(best.normal);
    best.weight = 1;
    for (let i = 0; i < count; i++) {
      const it = found[i], k = 1 - (it.far - best.far) / wide;
      if (it === best) continue;
      it.weight = 0;
      if (k <= 0) continue;
      // (What's made of many pieces only counts once.)
      let had = max(0, it.normal.dot(best.normal));
      for (let j = 0; j < i; j++) if (found[j] !== best) had = max(had, found[j].weight * it.normal.dot(found[j].normal));
      it.weight = max(0, k * k - had);
      up.addScaledVector(it.normal, it.weight);
    }
    if (up.lengthSq() < 1e-4) up.copy(best.normal); else up.normalize();
    p.addScaledVector(best.normal, high - best.far);
    return true;
  }

  /** The spot on the skin nearest to a point, into out, and which way it faces there into normal. False: there's none near. */
  foot(p, out, normal) {
    const far = this.at(p, normal);
    if (far >= REACH) return false;
    out.copy(p).addScaledVector(normal, -far);
    return true;
  }

  /** Is there nothing solid on the straight line from a to b, with that much room round it? */
  clear(a, b, room = 0.003) {
    const long = _d.subVectors(b, a).length();
    _d.divideScalar(long || 1);
    for (let t = 0, i = 0; t < long && i < 40; i++) {
      const far = this.at(_q.copy(a).addScaledVector(_d, t));
      if (far < room) return false;
      t += max(0.01, far);
    }
    return true;
  }

  /** Is this right by a window or a door? */
  byOpening(p, spare = 0) {
    for (const { center, normal, width, bottom, top } of this.openings) {
      const x = p.x - center.x, z = p.z - center.z, out = x * normal.x + z * normal.z;
      if (out > -DOORS && abs(x * normal.z - z * normal.x) < width / 2 + spare && p.y > bottom - spare && p.y < top + spare) return true;
    }
    return false;
  }
}

// ---------- the ways along it ----------

const spot = (i, j, k) => (i * NY + j) * NZ + k, ALL = NX * NY * NZ;
/** From one spot to those beside it: straight on or slantwise. [di, dj, dk, how far (5: straight, 7: slantwise)] */
const STEPS = [];
for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
  const n = abs(i) + abs(j) + abs(k);
  if (n === 1 || n === 2) STEPS.push([i, j, k, n === 1 ? 5 : 7]);
}
const OFFSETS = STEPS.map(([i, j, k]) => spot(i, j, k) - spot(0, 0, 0));
const BACK = STEPS.map(([i, j, k]) => STEPS.findIndex(([a, b, c]) => a === -i && b === -j && c === -k));

/** The net for somebody whose middle is `high` metres from the skin: spots from `low` to `most` metres off it, with that much room round them. */
export class Net {
  /** long: legs so long that they step across whatever lies between two spots. (Others go where the skin itself goes.) */
  constructor(shell, { high, low, most, long = false }) {
    Object.assign(this, { shell, high, low, most, long });
    this.links = new Uint32Array(ALL);       // for each spot, a bit for each step there is from it (0: it's no spot)
    this.stands = new Float32Array(ALL * 3); // ...and where they stand who are there: on the skin, right by it
    this._far = new Float32Array(ALL);       // how far each is from the skin (0: it's no spot)
    this._next = 0;
    this.ready = false;
  }

  /** Where a spot is, and where to stand there. */
  place(w, out) { return out.set(FROM.x + floor(w / (NY * NZ)) * SPOT, FROM.y + (floor(w / NZ) % NY) * SPOT, FROM.z + (w % NZ) * SPOT); }
  stand(w, out) { return out.fromArray(this.stands, w * 3); }

  /** Ties a bit more of it, for so many milliseconds. True once it's all there. */
  work(ms = Infinity) {
    const until = performance.now() + ms;
    while (!this.ready) {
      if (this._next < ALL) this._try(this._next); else this._tie(this._next - ALL);
      if (++this._next === 2 * ALL) this._finish();
      if (this._next % 64 === 0 && performance.now() > until) break;
    }
    return this.ready;
  }

  /** Only what can be got to from the attic stays: what hangs in the air by itself (a lamp) is nowhere to go. */
  _finish() {
    const from = this.spotBy(HOME), reached = new Uint8Array(ALL), list = [from];
    reached[from] = 1;
    for (const w of list) for (let s = 0, l = this.links[w]; l; s++, l >>>= 1) {
      const to = w + OFFSETS[s];
      if ((l & 1) && !reached[to]) { reached[to] = 1; list.push(to); }
    }
    for (let w = 0; w < ALL; w++) if (!reached[w]) this.links[w] = 0;
    this.ready = true;
    this._far = null;
  }

  _try(w) {
    const { shell } = this;
    this.place(w, _p);
    if (!inRooms(_p.x, _p.y, _p.z) || shell.byOpening(_p)) return;
    const far = shell.at(_p, _n);
    if (far < this.low || far > this.most) return;
    this._far[w] = far;
    _p.addScaledVector(_n, this.high - far).toArray(this.stands, w * 3);
  }

  _tie(w) {
    const { shell, _far: far } = this;
    if (!far[w]) return;
    for (let s = 0; s < STEPS.length; s++) {
      const to = w + OFFSETS[s];
      if (BACK[s] < s || !far[to]) continue; // (each step once, for both ways)
      // It's walking if the skin goes on between them, and there's nothing solid in the way.
      if (!this.long && shell.at(this.stand(w, _p).add(this.stand(to, _n)).multiplyScalar(0.5)) > GAP) continue;
      if (!shell.clear(this.place(w, _p), this.place(to, _soft), this.low * 0.9)) continue;
      this.links[w] |= 1 << s;
      this.links[to] |= 1 << BACK[s];
    }
  }

  /** The nearest spot to a point, at most `reach` metres from it, or -1: there's none. */
  spotBy(p, reach = 0.8) {
    const i0 = round((p.x - FROM.x) / SPOT), j0 = round((p.y - FROM.y) / SPOT), k0 = round((p.z - FROM.z) / SPOT);
    let best = -1, bd = reach * reach;
    for (let r = 0; r <= ceil(reach / SPOT) && r * SPOT <= sqrt(bd) + SPOT; r++) {
      for (let i = max(0, i0 - r); i <= min(NX - 1, i0 + r); i++) for (let j = max(0, j0 - r); j <= min(NY - 1, j0 + r); j++) {
        const rim = abs(i - i0) === r || abs(j - j0) === r;
        for (let k = k0 - r; k <= k0 + r; k += rim ? 1 : 2 * r) {
          const w = spot(i, j, k);
          if (k < 0 || k >= NZ || !this.links[w]) continue;
          const dd = this.place(w, _q).distanceToSquared(p);
          if (dd < bd) { bd = dd; best = w; }
        }
      }
    }
    return best;
  }

  /** The spot beside this one that's worth most, or -1: there's none. */
  beside(w, worth) {
    let best = -1, most = -Infinity;
    for (let s = 0, l = this.links[w]; l; s++, l >>>= 1) {
      if (!(l & 1)) continue;
      const v = worth(w + OFFSETS[s]);
      if (v > most) { most = v; best = w + OFFSETS[s]; }
    }
    return best;
  }

  /** The spot that somebody is at who was at `w` a moment ago: that one, or one beside it that there's a way to. -1: they've lost it. */
  follow(w, p) {
    if (w >= 0) {
      let best = w, bd = this.stand(w, _q).distanceToSquared(p);
      for (let s = 0, l = this.links[w]; l; s++, l >>>= 1) {
        if (!(l & 1)) continue;
        const dd = this.stand(w + OFFSETS[s], _q).distanceToSquared(p);
        if (dd < bd) { bd = dd; best = w + OFFSETS[s]; }
      }
      if (bd < LOST * LOST) return best;
    }
    return this.spotBy(p);
  }
}

const NONE = 0xffff;

/** The shortest ways to some places from everywhere in the house, along a net. */
export class Trail {
  constructor(net) {
    const both = () => ({ far: new Uint16Array(ALL).fill(NONE), step: new Int8Array(ALL).fill(-1) });
    this.net = net;
    Object.assign(this, both()); // for each spot how far it is from there (25 to a metre), and which step to take from it (-1: none)
    this._next = both();
    this._rings = null;
    this.known = false;
  }

  /** Where to: points (the nearest spots to them). Then work() until it says it's done. */
  lead(points, reach = 0.8) {
    const { far, step } = this._next;
    far.fill(NONE);
    step.fill(-1);
    this._rings = [[]];
    this._at = 0;
    for (const p of points) {
      const w = this.net.spotBy(p, reach);
      if (w >= 0) { far[w] = 0; this._rings[0].push(w); }
    }
  }

  get busy() { return !!this._rings; }

  /** Goes on finding the ways, over so many spots. True when it's done: from then on those are the ones it knows. */
  work(spots = Infinity) {
    const rings = this._rings, { far, step } = this._next, { links } = this.net;
    if (!rings) return true;
    for (; this._at < rings.length; this._at++) {
      const ring = rings[this._at];
      while (ring?.length) {
        const w = ring.pop();
        if (far[w] < this._at) continue;
        for (let s = 0, l = links[w]; l; s++, l >>>= 1) {
          if (!(l & 1)) continue;
          const to = w + OFFSETS[s], f = this._at + STEPS[s][3];
          if (f >= far[to]) continue;
          far[to] = f;
          step[to] = BACK[s];
          (rings[f] ??= []).push(to);
        }
        if (--spots <= 0) return false;
      }
    }
    this._rings = null;
    const was = { far: this.far, step: this.step };
    Object.assign(this, this._next);
    this._next = was;
    this.known = true;
    return true;
  }

  /** The spot so many steps further on from this one (or the last there is). */
  ahead(w, steps) {
    while (steps-- > 0 && this.step[w] >= 0) w += OFFSETS[this.step[w]];
    return w;
  }

  /** How far it is from this spot, in metres along the way. Infinity: there's no way. */
  length(w) { return w < 0 || this.far[w] === NONE ? Infinity : this.far[w] * SPOT / 5; }
}

// ---------- somebody climbing about on it ----------

const TIRED = 0.45; // seconds without getting any nearer until it lets go of the skin and goes straight for the next spots
const LOOSE = 0.45; // ...for so many metres

/** Where somebody with that many legs is on the skin, which way up, and which way it's going. */
export class Climber {
  /** turns: radians a second it can turn, sideways and over an edge. */
  constructor(net, turns) {
    this.net = net;
    this.high = net.high;
    this.turns = turns;
    this.pos = new THREE.Vector3();
    this.up = new THREE.Vector3(0, 1, 0);
    this.ahead = new THREE.Vector3(0, 0, 1); // along the skin, one metre long
    this.spot = -1;                          // the spot of the net it's by
    this.nearest = Infinity;                 // the shortest way it has had yet, and for how long it hasn't had a shorter one
    this.waits = 0;
    this.loose = 0;                          // metres that it's still going through the air
    this.goal = -1;                          // the spot it's making for, when it's only roaming about
  }

  /** It's here now, facing about this way. */
  put(pos, ahead) {
    this.pos.copy(pos);
    this.net.shell.settle(this.pos, this.high, this.up, this.high * 2);
    this.ahead.copy(ahead);
    this.straighten();
    this.carryOn();
  }

  /** On from wherever it is, however it got there. */
  carryOn() {
    this.spot = this.net.spotBy(this.pos);
    this.afresh();
  }

  /** It's going somewhere else now. */
  afresh() { this.nearest = Infinity; this.waits = this.loose = 0; this.goal = -1; }

  /** Its way on, square to its way up again. */
  straighten() {
    const { ahead, up } = this;
    ahead.addScaledVector(up, -ahead.dot(up));
    if (ahead.lengthSq() < 1e-6) ahead.set(up.y, up.z, up.x).addScaledVector(up, -(up.y * up.x + up.z * up.y + up.x * up.z));
    ahead.normalize();
  }

  /**
   * Goes `far` metres along a trail, in dt seconds. aside: radians that it would rather go to one side.
   * Returns how long the way still is from here (Infinity: there's none).
   */
  follow(trail, far, dt, aside = 0) {
    const { net, pos } = this;
    if (this.loose <= 0) this.spot = net.follow(this.spot, pos);
    const left = trail.length(this.spot);
    if (left === Infinity) { this.go(this.ahead, 0, dt); return left; }
    if (left < this.nearest - 0.05) { this.nearest = left; this.waits = 0; }
    else if ((this.waits += dt) > TIRED && this.loose <= 0) { this.loose = LOOSE; this.waits = 0; this.nearest = Infinity; }
    if (this.loose > 0) { // from spot to spot, whatever is or isn't under it
      const on = trail.ahead(this.spot, 1), d = net.place(on, _p).sub(pos).length();
      if (d <= far) { pos.add(_p); this.spot = on; } else pos.addScaledVector(_p, far / d);
      this.loose -= far;
      this._turn(_p, dt);
      _q.copy(pos);
      if (net.shell.settle(_q, this.high, _soft, this.high * 2)) { turnTo(this.up, _soft, this.turns[1] * dt); this.straighten(); }
      return left;
    }
    let d = net.stand(trail.ahead(this.spot, 2), _p).sub(pos).length();
    if (_p.dot(this.up) < -0.4 * d) { // on the other side of what it's on: first round the edge of that
      d = net.stand(trail.ahead(this.spot, 1), _p).sub(pos).length();
      if (_p.dot(this.up) < -0.4 * d) d = net.place(trail.ahead(this.spot, 1), _p).sub(pos).length();
    } else if (net.long && d > 0.12 && _p.dot(this.up) > 0.7 * d && net.shell.at(_q.copy(pos).addScaledVector(_p, 0.5)) > 1.2 * this.high) this.loose = LOOSE; // (straight across to something else)
    if (aside && this.waits < TIRED / 2) _p.applyAxisAngle(this.up, aside);
    this.go(_p, far, dt);
    return left;
  }

  /** Goes `far` metres on, nowhere in particular. chance(): 0 to 1. */
  roam(far, dt, chance) {
    const { net, pos } = this;
    this.spot = net.follow(this.spot, pos);
    if (this.spot < 0) return;
    this.waits += dt;
    if (this.goal < 0 || this.waits > 1 || net.stand(this.goal, _p).distanceToSquared(pos) < 0.012) {
      // On to a spot beside this one, more or less straight ahead.
      this.goal = net.beside(this.spot, (to) => _d.subVectors(net.stand(to, _q), pos).normalize().dot(this.ahead) + 1.1 * chance());
      this.waits = 0;
    }
    if (this.goal >= 0) this.go(net.stand(this.goal, _p).sub(pos), far, dt);
  }

  /** Goes `far` metres about that way, along the skin (less than none: backwards, still facing it). */
  go(way, far, dt) {
    const { pos, up, ahead, high, net } = this;
    this._turn(way, dt);
    pos.addScaledVector(ahead, far);
    // Up or down to its proper height again, but never with a jump.
    _q.copy(pos);
    if (!net.shell.settle(_q, high, _soft, high * 2)) return;
    _q.sub(pos);
    const off = _q.length(), most = abs(far) + 1.2 * dt;
    pos.addScaledVector(_q, off > most ? most / off : 1);
    turnTo(up, _soft, this.turns[1] * dt);
    this.straighten();
  }

  /** Turns to face that way, as far as that's along the skin. */
  _turn(way, dt) {
    _d.copy(way).addScaledVector(this.up, -way.dot(this.up));
    if (_d.lengthSq() < 1e-6) return;
    turnTo(this.ahead, _d.normalize(), this.turns[0] * dt);
    this.straighten();
  }
}

const _axis = new THREE.Vector3();
/** Turns a direction towards another one, by at most so many radians. */
export function turnTo(from, to, most) {
  const a = Math.acos(max(-1, min(1, from.dot(to))));
  if (a <= most) return from.copy(to);
  _axis.crossVectors(from, to);
  if (_axis.lengthSq() < 1e-8) _axis.set(from.y, from.z, from.x).cross(from); // (right round: either way)
  return from.applyAxisAngle(_axis.normalize(), most);
}
