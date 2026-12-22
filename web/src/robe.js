// Cloth for the cloak's lower robe: strands of particles hanging from the waist that swing, trail
// behind the figure as it moves, swing back when it stops, and drag, fold and pile up on the ground
// instead of going through it.
//
// The model carries the strands as bone chains: Robe00_0 .. Robe00_4, Robe01_0 .., one chain per
// strand, evenly round the robe, from the waist (_0, held by the body) down to the hem (the last bone
// marks the tip and has no skin on it). Each bone sits on a particle and points at the next one; the
// robe and its torn skirt are skinned to the two nearest strands, so the cloth between them follows.
//
//   const robe = RobeCloth.fromModel((name) => bones[name]);   // null for a model without strands
//   robe.update(dt, body);   // after the trunk is posed, every frame
//
// body: { target(restPos, out) where the rest pose puts a point now (the body carrying it),
//         groundY(p) ground height under p, frame(bone, pos, dir, side, restDir, restSide) }.
// Positions are in avatar space (the bones' rest space), metres, y up.
import * as THREE from 'three';

const STEP = 1 / 72;                        // tuned per 1/72 s; other steps are scaled to match
const GRAVITY = 9.8;
const STIFF = [1, 0.18, 0.09, 0.04, 0.025];  // pull toward the rest shape per step, by row (0 = waist)
const DAMP = 0.968;                          // velocity kept per step (air drag: the hem trails, then settles)
const FRICTION = 0.5;                        // horizontal velocity lost per step on the ground
// How far a particle's centre stays above the ground: enough to clear thin layers laid on top of the
// ground that the ground height doesn't know about, such as the trampled dirt round the campfire (2.5 cm).
export const LIFT = 0.03;
const SPREAD = 0.5;                          // rest shape under the ground spreads out this much per metre
// Neighbouring strands may drift apart to 1.12x their rest gap (no tearing) while hanging. Where the
// rest shape is deep under the ground (sitting low, the waist near the ground), the cloth pools round
// the figure instead, so the allowed gap grows: up to 1.12 + POOL times, at POOL_DEPTH or deeper.
export const POOL = 0.5;
const POOL_DEPTH = 0.5;
const ITER = 3;

const _d = new THREE.Vector3(), _e = new THREE.Vector3(), _t = new THREE.Vector3();

export class RobeCloth {
  /** The strands the model carries, or null if it has none. bone(name) looks a bone up. */
  static fromModel(bone) {
    const chains = [];
    for (let j = 0; j < 64; j++) {
      const id = String(j).padStart(2, '0');
      const c = [];
      for (let k = 0; k < 16; k++) {
        const b = bone(`Robe${id}_${k}`);
        if (!b) break;
        c.push(b);
      }
      if (c.length < 3) break;
      chains.push(c);
    }
    if (chains.length < 3 || chains.some((c) => c.length !== chains[0].length)) return null;
    return new RobeCloth(chains);
  }

  constructor(chains) {
    this.chains = chains;
    const N = (this.N = chains.length), K = (this.K = chains[0].length);
    const V = () => new THREE.Vector3();
    this.rest = chains.map((c) => c.map((b) => b.userData.restPos.clone()));
    this.len = this.rest.map((r) => r.map((p, k) => (k ? p.distanceTo(r[k - 1]) : 0)));
    this.gap = [];                           // rest distance to the next strand, by row
    this.restCentre = [];
    this.minR = [];                          // the body's column under the waist, by row
    for (let k = 0; k < K; k++) {
      this.gap.push(this.rest.map((r, j) => r[k].distanceTo(this.rest[(j + 1) % N][k])));
      const c = V();
      for (const r of this.rest) c.add(r[k]);
      c.divideScalar(N);
      this.restCentre.push(c);
      const mean = this.rest.reduce((s, r) => s + Math.hypot(r[k].x - c.x, r[k].z - c.z), 0) / N;
      this.minR.push(mean * 0.55);
    }
    // each bone's rest direction (down its strand) and rest side (along the hem, to its neighbours)
    this.restDir = this.rest.map((r) => r.map((p, k) => (k < K - 1 ? r[k + 1].clone().sub(p) : p.clone().sub(r[k - 1])).normalize()));
    this.restSide = this.rest.map((r, j) => r.map((p, k) => this._side(this.rest, j, k, V(), this.restDir[j][k], this.restCentre[k])));
    this.p = this.rest.map((r) => r.map((v) => v.clone()));   // particles now
    this.q = this.rest.map((r) => r.map((v) => v.clone()));   // particles a step ago
    this.t = this.rest.map((r) => r.map(() => V()));           // where the rest shape puts them now
    this.g = this.rest.map((r) => r.map(() => 0));             // ground height under each particle
    this.pool = this.rest.map((r) => r.map(() => 0));          // how far each one's rest place is under the ground (0..1)
    this.centre = this.restCentre.map(() => V());
    this.lastWaist = V();
    this.hPrev = STEP;
    this.started = false;
  }

  /** Start over from the rest shape (a jump or a teleport). */
  reset() { this.started = false; }

  update(dt, body) {
    const { N, K } = this;
    for (let k = 0; k < K; k++) body.target(this.restCentre[k], this.centre[k]);
    for (let j = 0; j < N; j++) for (let k = 0; k < K; k++) body.target(this.rest[j][k], this.t[j][k]);
    // the waist stays above the ground even when the head is very low
    for (let j = 0; j < N; j++) {
      const w = this.t[j][0], gy = body.groundY(w) + LIFT * 2;
      if (w.y < gy) w.y = gy;
    }
    const waist = this.centre[0];
    if (!this.started || waist.distanceTo(this.lastWaist) > 1.5) {   // first frame or a teleport: start in the rest shape
      for (let j = 0; j < N; j++) for (let k = 0; k < K; k++) { this.p[j][k].copy(this.t[j][k]); this.q[j][k].copy(this.t[j][k]); }
      this.started = true;
      this.hPrev = STEP;
    } else if (dt > 0) {                                            // a paused frame (dt 0) keeps the cloth as it was
      const n = Math.min(4, Math.ceil(dt / STEP - 1e-6));
      const h = Math.min(dt, 4 * STEP) / n;
      for (let i = 0; i < n; i++) this._step(h, body);
    }
    this.lastWaist.copy(waist);
    this._pose(body);
  }

  _step(h, body) {
    const { N, K, p, q, t, g } = this;
    const f = h / STEP;
    const damp = Math.pow(DAMP, f) * (h / this.hPrev);
    const fric = 1 - Math.pow(1 - FRICTION, f);
    const fall = GRAVITY * h * h;
    this.hPrev = h;
    // move: the waist row is carried by the body, the rest keep their momentum and fall
    for (let j = 0; j < N; j++) {
      p[j][0].copy(t[j][0]); q[j][0].copy(t[j][0]);
      for (let k = 1; k < K; k++) {
        const a = p[j][k], b = q[j][k];
        _d.subVectors(a, b).multiplyScalar(damp);
        b.copy(a);
        a.add(_d); a.y -= fall;
        g[j][k] = body.groundY(a);
      }
    }
    // keep the robe's shape: a pull toward the rest pose; where that would be under the ground,
    // toward the ground instead, spread outward the deeper it was (the hem pools round the figure)
    for (let k = 1; k < K; k++) {
      const s = 1 - Math.pow(1 - STIFF[k], f), c = this.centre[k];
      for (let j = 0; j < N; j++) {
        _t.copy(t[j][k]);
        const under = g[j][k] + LIFT - _t.y;
        this.pool[j][k] = Math.min(1, Math.max(0, under) / POOL_DEPTH);
        if (under > 0) {
          _e.set(_t.x - c.x, 0, _t.z - c.z);
          const r = _e.length();
          if (r > 1e-5) _t.addScaledVector(_e, (under * SPREAD) / r);
          _t.y = g[j][k] + LIFT;
        }
        p[j][k].lerp(_t, s);
      }
    }
    for (let it = 0; it < ITER; it++) {
      // strands keep their length (the waist end doesn't move)
      for (let j = 0; j < N; j++) {
        const P = p[j], L = this.len[j];
        for (let k = 1; k < K; k++) {
          _d.subVectors(P[k], P[k - 1]);
          const d = _d.length();
          if (d < 1e-7) continue;
          const e = (d - L[k]) / d;
          if (k === 1) P[k].addScaledVector(_d, -e);
          else { P[k - 1].addScaledVector(_d, e * 0.5); P[k].addScaledVector(_d, -e * 0.5); }
        }
      }
      // neighbouring strands neither drift apart (no tearing) nor cross (bunching is fine); sitting
      // low, they may part further where they lie on the ground, so the robe pools out round the figure
      for (let k = 1; k < K; k++) {
        for (let j = 0; j < N; j++) {
          const n = (j + 1) % N, a = p[j][k], b = p[n][k];
          _d.subVectors(b, a);
          const d = _d.length(), r = this.gap[k][j];
          const far = r * (1.12 + POOL * 0.5 * (this.pool[j][k] + this.pool[n][k]));
          let e = 0;
          if (d > far) e = (d - far) / d;
          else if (d < r * 0.45 && d > 1e-7) e = (d - r * 0.45) / d;
          if (e) { a.addScaledVector(_d, e * 0.5); b.addScaledVector(_d, -e * 0.5); }
        }
      }
      // out of the body's column, and on top of the ground (where it drags)
      for (let k = 1; k < K; k++) {
        const c = this.centre[k], rmin = this.minR[k];
        for (let j = 0; j < N; j++) {
          const a = p[j][k];
          const dx = a.x - c.x, dz = a.z - c.z, d = Math.hypot(dx, dz);
          if (d < rmin) {
            if (d > 1e-6) { a.x = c.x + (dx / d) * rmin; a.z = c.z + (dz / d) * rmin; }
            else { _e.subVectors(t[j][k], c); _e.y = 0; _e.setLength(rmin); a.x = c.x + _e.x; a.z = c.z + _e.z; }
          }
          const floor = g[j][k] + LIFT;
          if (a.y < floor) {
            a.y = floor;
            const b = q[j][k];
            b.x += (a.x - b.x) * fric; b.z += (a.z - b.z) * fric;
            if (b.y < a.y) b.y = a.y;
          }
        }
      }
    }
    // exact lengths from the waist down, so the skin never stretches; then the ground once more
    for (let j = 0; j < N; j++) {
      const P = p[j], L = this.len[j];
      for (let k = 1; k < K; k++) {
        _d.subVectors(P[k], P[k - 1]);
        const d = _d.length();
        if (d > 1e-7) P[k].copy(P[k - 1]).addScaledVector(_d, L[k] / d);
        const floor = g[j][k] + LIFT;
        if (P[k].y < floor) P[k].y = floor;
      }
    }
  }

  /** Sideways direction at particle (j, k): toward the next strand from the previous one. */
  _side(P, j, k, out, dir, centre) {
    const N = this.N;
    out.subVectors(P[(j + 1) % N][k], P[(j + N - 1) % N][k]);
    out.addScaledVector(dir, -out.dot(dir));
    if (out.lengthSq() < 1e-10) {
      // folded flat onto its neighbours: fall back to the hem's direction round the body
      _e.subVectors(P[j][k], centre); _e.y = 0;
      out.set(-_e.z, 0, _e.x).addScaledVector(dir, -_e.dot(dir));
      if (out.lengthSq() < 1e-10) out.set(1, 0, 0).addScaledVector(dir, -dir.x);
    }
    return out.normalize();
  }

  _pose(body) {
    const { N, K, p } = this;
    for (let j = 0; j < N; j++) {
      const P = p[j];
      for (let k = 0; k < K; k++) {
        const dir = (k < K - 1 ? _d.subVectors(P[k + 1], P[k]) : _d.subVectors(P[k], P[k - 1])).normalize();
        const side = this._side(p, j, k, _t, dir, this.centre[k]);
        body.frame(this.chains[j][k], P[k], dir, side, this.restDir[j][k], this.restSide[j][k]);
      }
    }
  }
}
