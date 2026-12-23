// How the monsters move over the ground. Shared by the Hollows, the Stilt and the crawler.
//  - Steer: turns ease in and out instead of snapping round, speed builds up and dies away, and
//    they only ever go the way they face, slowing for sharp corners: never sideways, never backwards.
//  - ClipBlend: every change of clip is a soft blend, and being on foot is a blend of Idle and
//    the walk (and a run, if the model has one) by how fast it's really going, each cycle played
//    exactly as fast as it covers the ground so planted feet and hands stay planted.
// ClipBlend runs on every player's game (guests feed it the speed they see the creature go);
// Steer only on the host, whose positions everyone else draws.
import * as THREE from 'three';

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const smoothstep = (t) => t * t * (3 - 2 * t);

/** Shortest signed turn from angle a to angle b, in -PI..PI. */
export function angleDiff(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  else if (d < -Math.PI) d += TAU;
  return d;
}

/**
 * Eases `cur` toward `target` like a critically damped spring: no overshoot and no sudden change
 * of rate, at most `maxRate` per second. `state.v` carries the rate between frames.
 * (The smoothing from Game Programming Gems 4.)
 */
export function smoothDamp(cur, target, state, time, maxRate, dt) {
  time = Math.max(1e-4, time);
  const omega = 2 / time;
  const x = omega * dt;
  const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = clamp(cur - target, -maxRate * time, maxRate * time);
  const temp = (state.v + omega * change) * dt;
  state.v = (state.v - omega * temp) * decay;
  let out = cur - change + (change + temp) * decay;
  if ((target - cur > 0) === (out > target)) { // got there: stop on it
    out = target;
    state.v = 0;
  }
  return out;
}

const _d = new THREE.Vector3();

/** Walks a creature's root (it faces -Z) about the ground. */
export class Steer {
  /**
   * @param root           the creature's root object
   * @param opts.turnTime  roughly how long a turn takes to settle, seconds
   * @param opts.maxTurn   fastest it turns, radians a second
   * @param opts.accelTime roughly how long it takes to get up to speed, seconds
   * @param opts.brakeTime roughly how long it takes to stop, seconds
   * @param opts.decel     how hard it slows to stop on a spot, metres per second per second
   * @param opts.keeps     how much of its speed it keeps however sharp the turn, 0..1 (then it goes round in a curve)
   */
  constructor(root, { turnTime = 0.3, maxTurn = 4, accelTime = 0.45, brakeTime = 0.25, decel = 3, keeps = 0 } = {}) {
    Object.assign(this, { root, turnTime, maxTurn, accelTime, brakeTime, decel, keeps });
    this.speed = 0;      // metres a second over the ground, right now
    this.yawGoal = null; // the way it's turning to face (null: leave it)
    this._turn = { v: 0 };
    this._acc = { v: 0 };
  }

  /** It just appeared (or was put somewhere): no speed or turn carried over. */
  reset() {
    this.speed = 0;
    this._acc.v = 0;
    this._turn.v = 0;
    this.yawGoal = this.root.rotation.y;
  }

  /** Turn to face a point: smoothly, or at once with `snap` (it has only just appeared). */
  face(p, snap = false) {
    const dx = p.x - this.root.position.x, dz = p.z - this.root.position.z;
    if (dx * dx + dz * dz < 1e-4) return;
    this.yawGoal = Math.atan2(-dx, -dz);
    if (snap) {
      this.root.rotation.y = this.yawGoal;
      this._turn.v = 0;
    }
  }

  /**
   * One frame of walking toward `to` at up to `speed`. It turns toward it and slows while it's
   * still turning (at a right angle or more it turns on the spot), and only ever goes the way it
   * faces. With `stop` it eases to a halt on the spot, otherwise it goes on through. Returns true
   * once within `reach`.
   */
  toward(dt, to, speed, { stop = true, reach = 0.08 } = {}) {
    const p = this.root.position;
    _d.set(to.x - p.x, 0, to.z - p.z);
    const dist = _d.length();
    if (dist < reach) {
      if (stop) this.halt(dt);
      else this.coast(dt); // on through, no hitch
      return true;
    }
    _d.divideScalar(dist);
    this.yawGoal = Math.atan2(-_d.x, -_d.z);
    const off = Math.abs(angleDiff(this.root.rotation.y, this.yawGoal));
    let want = speed * Math.max(this.keeps, smoothstep(clamp((Math.cos(off) - 0.1) / 0.8, 0, 1)));
    // To stop on the spot it slows steadily over the last stretch (no faster than it could stop from).
    const cap = stop ? Math.sqrt(2 * this.decel * Math.max(0, dist - reach)) + 0.12 : Infinity;
    want = Math.min(want, cap);
    this.speed = smoothDamp(this.speed, want, this._acc, want >= this.speed ? this.accelTime : this.brakeTime, Infinity, dt);
    if (this.speed > cap) {
      this.speed = cap;
      this._acc.v = Math.min(this._acc.v, 0);
    }
    this.coast(dt);
    return false;
  }

  /** Keep going the way it faces at the speed it has (passing a point on its way). */
  coast(dt) {
    const yaw = this.root.rotation.y;
    this.root.position.x -= Math.sin(yaw) * this.speed * dt;
    this.root.position.z -= Math.cos(yaw) * this.speed * dt;
  }

  /** Slow to a stand where it is (`quick`: caught in the open, it freezes). */
  halt(dt, quick = false) {
    this.speed = smoothDamp(this.speed, 0, this._acc, this.brakeTime * (quick ? 0.5 : 1), Infinity, dt);
    if (this.speed < 0.01) {
      this.speed = 0;
      this._acc.v = 0;
      return;
    }
    this.coast(dt);
  }

  /** Every frame, after its orders: turn toward the way it wants to face. */
  update(dt) {
    if (this.yawGoal === null) return;
    const r = this.root.rotation;
    const y = smoothDamp(r.y, r.y + angleDiff(r.y, this.yawGoal), this._turn, this.turnTime, this.maxTurn, dt);
    r.y = y > Math.PI ? y - TAU : y < -Math.PI ? y + TAU : y;
  }
}

const ON_FOOT = new Set(['Idle', 'Walk', 'Run']);

/**
 * A model's clips, blended. play(name) fades over to that clip; Idle, Walk and Run are one
 * on-foot blend, weighted by speed.
 */
export class ClipBlend {
  /**
   * @param mixer          THREE.AnimationMixer on the model
   * @param actions        {clip name: AnimationAction}
   * @param opts.gaits     {Walk: metres a second it covers at timeScale 1, Run: ...}; the ones
   *                       the model has are blended by speed, slowest first
   * @param opts.fades     {clip name: seconds to fade in}, 'foot' for standing and walking; 0 cuts in
   *                       and out (for clips with their travel baked in), [seconds, 0] only out
   * @param opts.once      clips that play once and hold their last frame
   * @param opts.pingPong  clips that play back and forth
   * @param opts.standIn   {clip it lacks: clip to play instead}
   * @param opts.stride    (speed) => metres a whole cycle covers, for a creature whose feet are put
   *                       down by Feet (feet.js): it takes longer strides to go faster, not just
   *                       quicker ones. Without it the clips are played to match the ground exactly.
   * @param opts.band      [down, up] (metres a second): Walk and Run are two gaits that don't mix
   *                       (a crawl and a gallop: half of each has neither's hands and feet on the
   *                       ground). It changes to Run once faster than `up` and back to Walk once
   *                       slower than `down`, crossfading over fades.gait seconds, and in between
   *                       plays one gait at that gait's own pace. Without it, Walk turns into Run
   *                       gradually between their two paces.
   * @param opts.paced     {clip name: metres a second it covers at timeScale 1}: loops that run along the
   *                       ground on hands and feet of their own. They go on exactly as far as the
   *                       creature does, so whatever they plant stays planted.
   */
  constructor(mixer, actions, { gaits = {}, fades = {}, once = [], pingPong = [], standIn = {}, stride = null, band = null, paced = {} } = {}) {
    this.mixer = mixer;
    this.actions = actions;
    this.gaits = Object.entries(gaits).filter(([n, v]) => actions[n] && v > 0).sort((a, b) => a[1] - b[1]).slice(0, 2);
    this.fades = { foot: 0.4, ...fades };
    this.standIn = standIn;
    this.layers = new Map(); // 'foot' or a clip name -> how far it has faded in, 0..1
    this.active = null;
    this.fadeTime = 0;
    this.stride = stride;
    this.band = band;
    this.paced = Object.entries(paced);
    this.running = false;    // with a band: in the Run gait (or going over to it)
    this.runShare = 0;       // with a band: how far over to Run, 0..1
    this.rate = 0;           // walk cycles a second, right now
    for (const [name, a] of Object.entries(actions)) {
      a.setLoop(once.includes(name) ? THREE.LoopOnce : pingPong.includes(name) ? THREE.LoopPingPong : THREE.LoopRepeat);
      a.clampWhenFinished = true;
    }
  }

  /** The clip that will actually play for `name` (its stand-in if the model lacks it), or null. */
  resolve(name) {
    if (ON_FOOT.has(name)) return this.actions.Idle || this.gaits.length ? 'foot' : null;
    if (this.actions[name]) return name;
    const alt = this.standIn[name];
    return alt ? this.resolve(alt) : null;
  }

  /** Fade over to a clip. `restart`: a one-shot that's already playing goes again from the top. */
  play(name, restart = false) {
    const key = this.resolve(name);
    if (!key) return;
    if (key === this.active) {
      if (restart && key !== 'foot') this.actions[key].reset().play();
      return;
    }
    const { fades } = this, cut = this.active === null || fades[key] === 0 || [fades[this.active]].flat().at(-1) === 0;
    this.fadeTime = cut ? 0 : [fades[key] ?? 0.3].flat()[0];
    this.active = key;
    if (key === 'foot') {
      for (const a of this._footActions()) if (!this.layers.has('foot') || !a.isRunning()) a.reset().play();
    } else this.actions[key].reset().play();
    if (!this.layers.has(key)) this.layers.set(key, 0);
    if (cut) {
      for (const k of [...this.layers.keys()]) if (k !== key) this._drop(k);
      this.layers.set(key, 1);
    }
  }

  /**
   * Every frame: fade, set the on-foot blend for `speed` (metres a second over the ground), animate.
   * `gone`: how many metres it really went since the last one, for the clips that go by that.
   */
  update(dt, speed = 0, gone = speed * dt) {
    if (this.band) {
      const s = Math.abs(speed);
      if (s > this.band[1]) this.running = true;
      else if (s < this.band[0]) this.running = false;
      this.runShare = clamp(this.runShare + (this.running ? dt : -dt) / (this.fades.gait ?? 0.3), 0, 1);
    }
    const step = this.fadeTime > 0 ? dt / this.fadeTime : 1;
    let total = 0;
    for (const [k, w] of this.layers) {
      const nw = k === this.active ? Math.min(1, w + step) : w - step;
      if (nw <= 0 && k !== this.active) { this._drop(k); continue; }
      this.layers.set(k, nw);
      total += smoothstep(nw);
    }
    // Weights always add up to one: less would sag the body toward its bind pose.
    for (const [k, w] of this.layers) {
      const weight = total > 0 ? smoothstep(w) / total : (k === this.active ? 1 : 0);
      if (k === 'foot') this._foot(weight, speed);
      else this.actions[k].setEffectiveWeight(weight);
    }
    if (dt > 0) for (const [k, pace] of this.paced) if (this.layers.has(k)) this.actions[k].timeScale = gone / (pace * dt);
    this.mixer.update(dt);
  }

  /** Where in the walk it is, 0..1, and how much of what's playing is the on-foot blend. */
  get phase() {
    const walk = this.gaits[0] && this.actions[this.gaits[0][0]];
    return walk ? walk.time / walk.getClip().duration : 0;
  }
  get onFoot() { return this.active === 'foot'; }

  /** Standing still: where in the walk to set off from. */
  cue(phase) {
    for (const [n] of this.gaits) this.actions[n].time = phase * this.actions[n].getClip().duration;
  }

  /** How far into the on-foot blend from standing to walking a speed is (0..1). */
  moving(speed) {
    const walk = this.gaits[0];
    return walk ? smoothstep(clamp(speed / (walk[1] * 0.3), 0, 1)) : 0;
  }

  _footActions() {
    const list = this.gaits.map(([n]) => this.actions[n]);
    if (this.actions.Idle) list.push(this.actions.Idle);
    return list;
  }

  _foot(weight, speed) {
    const idle = this.actions.Idle;
    const [walkG, runG] = this.gaits;
    if (!walkG) { idle?.setEffectiveWeight(weight); return; }
    const moving = idle ? this.moving(Math.abs(speed)) : 1;
    idle?.setEffectiveWeight(weight * (1 - moving));
    const walk = this.actions[walkG[0]], run = runG && this.actions[runG[0]];
    const wd = walk.getClip().duration, rd = run ? run.getClip().duration : 1;
    // Into the run between the two natural paces; one cycle rate for both so they stay in step.
    const r = !run ? 0 : this.band ? smoothstep(this.runShare) : smoothstep(clamp((speed - walkG[1]) / (runG[1] - walkG[1]), 0, 1));
    const perCycle = this.stride ? this.stride(Math.abs(speed)) : (1 - r) * walkG[1] * wd + (run ? r * runG[1] * rd : 0);
    const cycles = this.rate = speed / Math.max(perCycle, 1e-3); // (going backwards, it walks backwards)
    walk.timeScale = cycles * wd;
    walk.setEffectiveWeight(weight * moving * (1 - r));
    if (run) {
      run.timeScale = cycles * rd;
      run.time = (walk.time / wd) * rd;
      run.setEffectiveWeight(weight * moving * r);
    }
  }

  _drop(k) {
    this.layers.delete(k);
    if (k === 'foot') for (const a of this._footActions()) a.stop();
    else this.actions[k]?.stop();
  }
}

/**
 * Speed over the ground, measured from where something has been drawn, frame to frame,
 * smoothed (it's what the on-foot blend goes by, on the host and on guests alike). Given the way
 * it faces, it's the speed that way: less than nothing if it's being pushed backwards.
 */
export class SpeedGauge {
  constructor(smoothing = 0.08) {
    this.smoothing = smoothing;
    this.speed = 0;
    this.gone = 0; // metres since the last frame (not smoothed)
    this.last = null;
  }

  /** Forget the last spot (it appeared somewhere new). */
  reset() { this.last = null; this.speed = this.gone = 0; }

  update(dt, p, yaw = null) {
    this.gone = 0;
    if (this.last && dt > 0) {
      const dx = p.x - this.last.x, dz = p.z - this.last.z, d = Math.hypot(dx, dz);
      // Faster than anything runs: it was put somewhere (appeared, came through a window), not moving.
      if (d / dt < 12) {
        this.gone = yaw === null ? d : -(dx * Math.sin(yaw) + dz * Math.cos(yaw));
        this.speed += (this.gone / dt - this.speed) * (1 - Math.exp(-dt / this.smoothing));
      }
    } else this.last = new THREE.Vector3();
    this.last.copy(p);
    return this.speed;
  }
}
