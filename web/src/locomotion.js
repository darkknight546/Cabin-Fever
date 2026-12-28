// Arm-based ("gorilla") locomotion. No thumbsticks: your hands can't pass through the
// world, so a hand pressed against a surface holds there and moving the controller moves your
// body instead. Push down to rise, drag back to go forward, let go mid-push to launch.
//
// A hand holds only while you keep pressing it into what it touches (Gorilla Tag's rule).
// Floors and ledges get a little help from gravity, so a hand planted on the ground stays put
// while you drag it back; on a wall or a tree trunk, easing off or sliding along it lets go at
// once. A hand that only grazes a wall or a trunk on the way past slides along it instead of
// catching, so brushing things doesn't stop you dead.
//
// Hands don't get stuck on things. Once your real hand is out in the open, in plain sight of your eyes,
// the hand in the game goes there, whatever it was caught on. Drawing a hand back from behind something
// thin (a chair, a railing, a plank) or up from under a table brings it straight through, instead of
// hauling you along by it; round something slight, like a chair's leg, it just slides.
//
// Launches use how fast your body moved over the last moment, flying or touching, so you keep
// your speed through a quick touch and each push adds to the one before: swing after swing,
// like running on your hands.
//
// With no hand on anything you're a body on the ground: lying or sliding on it there's friction,
// so you scrape to a stop within a metre or so instead of gliding on for ever. In the air nothing
// slows you, so a run on your hands keeps its speed.
//
// In water (`water` says where its surface is) nearly all of your weight is gone, but not quite: you sink, slowly,
// unless your arms keep you up. A hand that goes through it fast pushes you the other way, best with the
// flat of it, so you swim the way you'd really swim: pull hard, reach out again gently. It's slow.
//
// You have a body: your head, and an upright torso under it. Its bottom is what comes to rest on the
// ground, so lying there your eyes are a torso's length up and your arms have the rest of their
// reach to push off with. It never tips over, and no part of it goes through anything.
//
// Things that give way (an unlocked door) can say so: a collider with a `yieldTo(from, to,
// radius, hand)` method is asked to move out of the way of a hand or head before it blocks it. A door
// that something is pushing at from the other side lets your hand go through it instead (hand.through):
// how far into it you reach is how hard you push back, and it doesn't push you over.
//
// Each frame you pass the head and controller positions in tracking space (relative to the
// rig). It works out where the rig should be and where each hand should be drawn.
// The rig never rotates: you turn by turning around for real.
import * as THREE from 'three';

export const defaultSettings = () => ({
  headRadius: 0.15,      // your head, and as far as your torso reaches out round it
  bodyLength: 0.6,       // from your eyes down to the bottom of your torso
  handRadius: 0.05,
  maxArmLength: 1.5,
  gravity: new THREE.Vector3(0, -9.81, 0),
  jumpMultiplier: 1.3,   // a launch is this much faster than the push that made it
  minJumpSpeed: 0.5,     // slower pushes than this just carry you, without the boost
  maxJumpSpeed: 8.5,
  velocityWindow: 0.09,  // seconds of body movement (flying or touching) a launch is taken from
  holdSlack: 0.0008,     // metres a frame a hand can ease off a surface (tracking jitter) and still hold
  wallGrip: 0.25,        // on a wall, press in at least this much for every metre you drag along it
  floorNormalY: 0.6,     // surfaces facing up this much are floors and ledges: dragging along them holds
  maxStretch: 0.45,      // controller this far from a holding hand and it lets go
  grazeAngle: 0.75,      // a free hand meeting a wall any more aslant than this slides along it (cosine)
  unstick: 0.08,         // a hand held up this far from the controller goes to it, if that's out in the open
  unstickLedge: 0.25,    // the same for a hand on top of something: you may be hanging from it
  hookDepth: 0.25,       // a hand comes back through what it would only have to go this far through
  freshTouchAfter: 0.15, // seconds off every surface before a touch counts as a new one (taps, buzzes)
  groundFriction: 8,     // sliding with no hand down slows you this much on the flat (m/s each second)...
  groundDrag: 2,         // ...and faster slides a bit more (this much of your speed each second)
  floats: 0.7,           // with this much of you under water it carries you as far as it's going to...
  lift: 0.962,           // ...which is this much of your weight
  waterDrag: [1.2, 0.5], // it slows you this much (m/s each second) for every m/s, and for every m/s squared
  strokeFrom: 0.45,      // a hand slower through the water than this does nothing (m/s)
  strokePush: 0.78,      // ...and a faster one pushes you this much, for its speed over that times its speed
  strokeEdge: 0.42,      // how much of that is left with your hand edge on
  maxSwimSpeed: 1.7,
  skinWidth: 0.005,
  maxDeltaTime: 1 / 30,
});

class Hand {
  constructor() {
    this.position = new THREE.Vector3();
    this.isTouching = false;
    this.surfaceNormal = new THREE.Vector3(0, 1, 0);
    this.touchedThisFrame = false;
    this.freshTouch = false; // touched this frame after being off every surface for a while
    this.freeFor = Infinity; // seconds since it last touched anything
    this.collider = null;    // what it's holding
    this.met = null;         // what it came up against this frame and wasn't against before: something it holds, or something slight that it only brushes
    this.brushes = new Map(); // the slight things it was up against a moment ago, and how many seconds ago
    this.leaving = null;     // something it just put down: it passes through that until it's clear of it
    this.through = null;     // something it goes right through for now: a door it has by the handle, or is pushing at
    this.initialised = false;
  }
}

const CLEAR = 0.12; // metres from something it put down that a hand is clear of it

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _t = new THREE.Vector3();
const _to = new THREE.Vector3();
const _in = [];
const _near = [];

export class ArmLocomotion {
  constructor(world, settings = defaultSettings(), startRoot = new THREE.Vector3()) {
    this.world = world;
    this.settings = settings;
    this.root = startRoot.clone();
    this.velocity = new THREE.Vector3();
    this.left = new Hand();
    this.right = new Hand();
    this.head = new THREE.Vector3();
    this._headInit = false;
    this._spheres = [];   // where each of the spheres that make up your body is, from your eyes
    this.passes = [];     // hitboxes that don't stop you (doors, once you're out for the night)
    this.water = null;    // the water you're in or over, if any: { y: how high it stands, heavy: how much of its lift is gone, 0 to 1, pull: metres a second each second that something is dragging you down }
    this.soaked = 0;      // how much of you is under it
    this.palms = [new THREE.Vector3(), new THREE.Vector3()]; // which way your palms face (or away from that)
    this.strokes = [0, 0]; // how hard each hand is pushing you through it just now (m/s each second)
    this._wasAt = [null, null]; // where your hands were a frame ago, from your real floor
    this._history = []; // [{v, dt}] how fast the body moved each recent frame, newest last
    this._gravityBias = 0;
    this.grounded = false; // your body is lying on something, with no hand holding you up
    this._groundNormal = new THREE.Vector3(0, 1, 0);
  }

  get isGripping() { return this.left.isTouching || this.right.isTouching; }

  teleport(root) {
    this.root.copy(root);
    this.velocity.set(0, 0, 0);
    this._history.length = 0;
    this._headInit = false;
    this.grounded = false;
    for (const h of [this.left, this.right]) this.release(h, true);
  }

  /** Let go of whatever this hand holds (forget: as if it had never touched anything). */
  release(hand, forget = false) {
    hand.isTouching = false;
    hand.collider = null;
    if (forget) { hand.initialised = false; hand.freeFor = Infinity; hand.through = null; }
  }

  step(dt, headLocal, leftLocal, rightLocal) {
    const s = this.settings;
    dt = Math.min(dt, s.maxDeltaTime);
    if (!(dt > 0)) return;
    // How far gravity would pull a hand in one frame: a hand on a floor pressing less than this
    // (or lifting slower) is still resting its weight there.
    this._gravityBias = 2 * s.gravity.length() * dt * dt;

    const rootAtStart = this.root.clone();
    const wasGripping = this.isGripping;
    for (const h of [this.left, this.right]) {
      h.touchedThisFrame = h.freshTouch = false;
      h.met = null;
      h.freeFor += dt;
      for (const [c, ago] of h.brushes) if (ago + dt > s.freshTouchAfter) h.brushes.delete(c); else h.brushes.set(c, ago + dt);
    }

    // 1. Your real head moving can't push your body into a wall, or down into the ground.
    this._resolveHead(headLocal);

    // 2. No hand holding on: fall and fly, swim, or scrape along the ground.
    const wet = this._soak(headLocal);
    this._stroke(dt, wet, leftLocal, rightLocal);
    if (!wasGripping) {
      this.velocity.addScaledVector(s.gravity, dt * (1 - s.lift * Math.min(1, wet / s.floats) * (1 - 0.05 * (this.water?.heavy ?? 0))));
      if (wet) this._drift(dt, wet);
      if (this.grounded) this._rub(dt * (1 - 0.7 * wet));
      this._moveRoot(_v.copy(this.velocity).multiplyScalar(dt), headLocal, true);
    } else this.grounded = false;

    // 3. Hands.
    const headWorld = this.root.clone().add(headLocal);
    const offset = new THREE.Vector3();
    let touching = 0;
    touching += this._updateHand(this.left, headWorld, this.root.clone().add(leftLocal), offset);
    touching += this._updateHand(this.right, headWorld, this.root.clone().add(rightLocal), offset);

    // 4. Move the body so the controllers line up with the holding hands.
    if (touching > 0) {
      this._moveRoot(offset.divideScalar(touching), headLocal, false);
      this.velocity.set(0, 0, 0);
    } else if (wasGripping) {
      // 5. Let go of everything: launch with the speed of the last moment (including any speed
      // you had before you touched down).
      this.velocity.copy(this._launchVelocity()).multiplyScalar(1 - 0.5 * wet);
    }
    this._remember(this.root.clone().sub(rootAtStart).divideScalar(dt), dt);

    this.head.copy(this.root).add(headLocal);
  }

  /**
   * Friction with the ground you're lying on. It works on the speed along the surface, before the
   * move, so you also lie still on a slope that isn't too steep instead of creeping down it.
   */
  _rub(dt) {
    const s = this.settings, n = this._groundNormal;
    const into = this.velocity.dot(n);
    if (into > 1e-3) return; // on its way up off the ground
    _t.copy(this.velocity).addScaledVector(n, -into);
    const speed = _t.length();
    if (speed < 1e-6) return;
    const slow = Math.min(speed, (s.groundFriction * n.y + s.groundDrag * speed) * dt);
    this.velocity.addScaledVector(_t, -slow / speed);
  }

  /** How much of your body is under water, 0 to 1. */
  _soak(headLocal) {
    const { water, settings: s } = this;
    this.soaked = !water ? 0 : THREE.MathUtils.clamp((water.y - (this.root.y + headLocal.y - s.bodyLength)) / (s.bodyLength + s.headRadius), 0, 1);
    return this.soaked;
  }

  /** What your hands do in the water: how fast each goes through it, and so how much it pushes you the other way. */
  _stroke(dt, wet, ...hands) {
    const s = this.settings;
    hands.forEach((at, i) => {
      const was = this._wasAt[i];
      this._wasAt[i] = (was ?? new THREE.Vector3()).copy(was ?? at);
      _v.copy(at).sub(this._wasAt[i]).divideScalar(dt);
      this._wasAt[i].copy(at);
      this.strokes[i] = 0;
      const speed = _v.length(), depth = wet ? this.water.y - (this.root.y + at.y) : 0;
      if (depth <= 0 || speed < s.strokeFrom || speed > 12 || (i ? this.right : this.left).isTouching) return;
      const flat = this.palms[i].lengthSq() ? s.strokeEdge + (1 - s.strokeEdge) * Math.abs(this.palms[i].dot(_v)) / speed : 0.7;
      this.strokes[i] = s.strokePush * (speed - s.strokeFrom) * speed * flat * Math.min(1, depth / 0.12);
      this.velocity.addScaledVector(_v, -this.strokes[i] * dt / speed);
    });
  }

  /** Water all round you: it slows you down, and there may be something pulling. */
  _drift(dt, wet) {
    const s = this.settings, [slow, slower] = s.waterDrag, v = this.velocity;
    v.y -= (this.water.pull || 0) * wet * dt;
    v.multiplyScalar(Math.max(0, 1 - (slow + slower * v.length()) * wet * dt));
    if (wet > 0.6 && v.length() > s.maxSwimSpeed && v.y > -s.maxSwimSpeed) v.multiplyScalar(Math.max(s.maxSwimSpeed / v.length(), 1 - 6 * dt));
  }

  /** Note how fast the body moved this frame; forget what's older than the launch window. */
  _remember(v, dt) {
    const h = this._history;
    h.push({ v, dt });
    let t = 0;
    for (let i = h.length - 1; i >= 0; i--) {
      t += h[i].dt;
      if (t >= this.settings.velocityWindow) { if (i > 0) h.splice(0, i); break; }
    }
  }

  /**
   * Does a hand at `hand.position` keep holding, with the controller now at `target`? Only
   * while it presses into the surface: on floors gravity's pull counts as pressing, on walls the
   * press has to keep up with any drag along it.
   */
  _holds(hand, target) {
    const s = this.settings;
    const pull = _w.copy(target).sub(hand.position);
    if (pull.length() > s.maxStretch) return false;
    const n = hand.surfaceNormal;
    const away = pull.dot(n);
    const press = -away + this._gravityBias * Math.max(0, n.y);
    if (n.y >= s.floorNormalY) return press >= -s.holdSlack;
    const drag = Math.sqrt(Math.max(0, pull.lengthSq() - away * away));
    return press >= s.wallGrip * drag - s.holdSlack;
  }

  _updateHand(hand, headWorld, controllerWorld, offset) {
    const s = this.settings;
    const target = this._clampArm(headWorld, controllerWorld);

    const starting = !hand.initialised;
    if (starting) { // out from your eyes, so that it can't start off behind something, or under the floor
      hand.position.copy(headWorld);
      hand.initialised = true;
      hand.isTouching = false;
    }

    if (hand.isTouching) {
      const c = hand.collider;
      const stillThere = !c || (c.enabled && c.blocksHands !== false && c !== hand.through && this.world.has(c));
      if (stillThere && this._holds(hand, target)) {
        // Something that gives way (an unlocked door) is pushed instead of you.
        const pressing = -_w.copy(target).sub(hand.position).dot(hand.surfaceNormal) > s.holdSlack;
        if (!(c?.yieldTo && pressing && c.yieldTo(hand.position, target, s.handRadius, hand))) {
          if (this._caught(hand, target, headWorld, this.passes)) return 0;
          hand.freeFor = 0;
          offset.add(_w.copy(hand.position).sub(target));
          return 1;
        }
      }
      this.release(hand);
    }

    // Something put up over your hand (a plank) doesn't hold it: out it comes.
    const through = this.world.around(hand.position, s.handRadius, 0.015, undefined, _in);
    through.push(...this.passes);
    if (hand.through) through.push(hand.through);
    if (hand.leaving?.penetration(hand.position, CLEAR, _w) > 0) through.push(hand.leaving); else hand.leaving = null;

    this._sweepHand(hand, target, headWorld, through, !starting);
    if (this._caught(hand, target, headWorld, through) || !hand.isTouching) return 0;
    offset.add(_w.copy(hand.position).sub(target));
    return 1;
  }

  /**
   * A free hand, from where it was to where the controller is now. Meeting a floor, or a wall more or
   * less head-on, it stops there and holds; grazing a wall, it slides along it.
   */
  _sweepHand(hand, target, headWorld, through, mayHold) {
    const s = this.settings, pos = _t.copy(hand.position);
    const rest = _v.copy(target).sub(pos);
    for (let i = 0; i < 4; i++) {
      const dist = rest.length();
      if (dist < 1e-6) break;
      const dir = rest.clone().divideScalar(dist);
      let hit = this.world.sphereCast(pos, s.handRadius, dir, dist + s.skinWidth, true, undefined, through);
      if (hit?.collider.yieldTo?.(pos, _w.copy(pos).add(rest), s.handRadius, hand)) {
        if (hand.through) through.push(hand.through);
        hit = this.world.sphereCast(pos, s.handRadius, dir, dist + s.skinWidth, true, undefined, through);
      }
      if (!hit) { pos.add(rest); break; }
      const travel = Math.max(0, hit.distance - s.skinWidth);
      pos.addScaledVector(dir, travel);
      rest.addScaledVector(dir, -travel);
      const ledge = hit.normal.y >= s.floorNormalY;
      if (!ledge && this._hooked(hit, pos, headWorld)) { through.push(hand.leaving = hit.collider); continue; }
      const c = hit.collider, meets = mayHold && (ledge || -dir.dot(hit.normal) > s.grazeAngle);
      if (meets && (ledge || !c.slight)) {
        hand.isTouching = true;
        hand.touchedThisFrame = true;
        hand.freshTouch = hand.freeFor > s.freshTouchAfter;
        hand.freeFor = 0;
        hand.surfaceNormal.copy(hit.normal);
        hand.collider = hand.met = c;
        break;
      }
      if (meets) { // it doesn't hold on to that, but it has touched it (a key, a switch)
        if (!hand.brushes.has(c)) hand.met = c;
        hand.brushes.set(c, 0);
      }
      rest.addScaledVector(hit.normal, -rest.dot(hit.normal)); // slide along it
    }
    hand.position.copy(pos);
  }

  /** Has a hand on its way back to you met the far side of something thin? */
  _hooked(hit, pos, headWorld) {
    const s = this.settings;
    if (_w.copy(headWorld).sub(pos).dot(hit.normal) >= 0) return false;
    for (let d = 0.05; d <= s.hookDepth + 1e-9; d += 0.05) {
      if (hit.collider.penetration(_w.copy(pos).addScaledVector(hit.normal, -d), s.handRadius, _to) <= 0) return true;
    }
    return false;
  }

  /**
   * Is a hand held up by something that your real hand has got past? It has if there's nothing where
   * the controller is, and nothing between it and your eyes. Then that's where the hand goes.
   */
  _caught(hand, target, headWorld, through) {
    const s = this.settings;
    const far = hand.isTouching && hand.surfaceNormal.y >= s.floorNormalY ? s.unstickLedge : s.unstick;
    if (hand.position.distanceToSquared(target) < far * far) return false;
    if (this.world.around(target, s.handRadius, 0, undefined, _near).some((c) => c.blocksHands && !through.includes(c))) return false;
    const dir = _to.copy(target).sub(headWorld), dist = dir.length();
    if (dist > 1e-3 && this.world.sphereCast(headWorld, s.handRadius * 0.6, dir.divideScalar(dist), dist, true, undefined, through)) return false;
    if (hand.isTouching) hand.met = null;
    this.release(hand);
    hand.position.copy(target);
    hand.touchedThisFrame = hand.freshTouch = false;
    return true;
  }

  _clampArm(head, hand) {
    const d = hand.clone().sub(head);
    const len = d.length();
    if (len <= this.settings.maxArmLength) return hand;
    return head.clone().addScaledVector(d, this.settings.maxArmLength / len);
  }

  _resolveHead(headLocal) {
    const target = this.root.clone().add(headLocal);
    if (!this._headInit) {
      this.head.copy(target);
      this._headInit = true;
      return;
    }
    const delta = target.clone().sub(this.head);
    const allowed = this._sweepSlide(this.head, delta, this.settings.headRadius).moved;
    this.root.add(allowed.sub(delta));
  }

  _moveRoot(delta, headLocal, clipVelocity) {
    const headWorld = this.root.clone().add(headLocal);
    const { moved, normals } = this._sweepSlide(headWorld, delta, this.settings.headRadius);
    this.root.add(moved);
    if (!clipVelocity) return;
    this.grounded = false;
    for (const n of normals) {
      const into = this.velocity.dot(n);
      if (into < 0) this.velocity.addScaledVector(n, -into);
      if (n.y >= this.settings.floorNormalY) { this.grounded = true; this._groundNormal.copy(n); }
    }
  }

  /** Your body, as spheres below your eyes: head, chest and hips, with no gap anything fits through. */
  _body(radius) {
    const low = Math.max(0, this.settings.bodyLength - radius), n = Math.ceil(low / (radius * 1.6)), list = this._spheres;
    list.length = n + 1;
    for (let i = 0; i <= n; i++) (list[i] ||= new THREE.Vector3()).y = n ? -low * i / n : 0;
    return list;
  }

  // Collide-and-slide for your body (origin: your eyes): how far it got, and the way every surface
  // it ran into was facing. Things that give way (an unlocked door) are asked to move first.
  _sweepSlide(origin, delta, radius) {
    const pos = origin.clone(), body = this._body(radius);
    let remaining = delta.clone();
    const normals = [];
    for (let i = 0; i < 3; i++) {
      const dist = remaining.length();
      if (dist < 1e-6) break;
      const dir = remaining.clone().divideScalar(dist);
      let hit = this.world.sphereCast(pos, radius, dir, dist + this.settings.skinWidth, false, body, this.passes);
      if (hit?.collider.yieldTo?.(pos, _t.copy(pos).add(remaining), radius)) {
        hit = this.world.sphereCast(pos, radius, dir, dist + this.settings.skinWidth, false, body, this.passes);
      }
      if (!hit) { pos.add(remaining); break; }
      const travel = Math.max(0, hit.distance - this.settings.skinWidth);
      pos.addScaledVector(dir, travel);
      normals.push(hit.normal);
      const leftover = remaining.addScaledVector(dir, -travel);
      remaining = leftover.addScaledVector(hit.normal, -leftover.dot(hit.normal));
    }
    return { moved: pos.sub(origin), normals };
  }

  /** Something that moves by itself has come up against your body: back it pushes you, at most this far. Returns how it moved you. */
  pushedBy(collider, most) {
    const r = this.settings.headRadius, out = new THREE.Vector3();
    let deepest = 0;
    for (const at of this._body(r)) {
      const deep = collider.penetration(_v.copy(this.head).add(at), r, _w);
      if (deep > deepest) { deepest = deep; out.copy(_w); }
    }
    if (!deepest) return out;
    out.copy(this._sweepSlide(this.head, out.multiplyScalar(Math.min(deepest, most)), r).moved);
    this.root.add(out);
    return out;
  }

  /** Average speed of the body over the launch window (into `out`). */
  _averageVelocity(out) {
    out.set(0, 0, 0);
    let time = 0;
    for (const { v, dt } of this._history) { out.addScaledVector(v, dt); time += dt; }
    return time > 0 ? out.divideScalar(time) : out;
  }

  _launchVelocity() {
    const s = this.settings;
    const avg = this._averageVelocity(new THREE.Vector3());
    if (avg.length() > s.minJumpSpeed) avg.multiplyScalar(s.jumpMultiplier);
    if (avg.length() > s.maxJumpSpeed) avg.setLength(s.maxJumpSpeed);
    return avg;
  }
}
