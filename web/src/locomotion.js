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
// Launches use how fast your body moved over the last moment, flying or touching, so you keep
// your speed through a quick touch and each push adds to the one before: swing after swing,
// like running on your hands.
//
// With no hand on anything you're a body on the ground: lying or sliding on it there's friction,
// so you scrape to a stop within a metre or so instead of gliding on for ever. In the air nothing
// slows you, so a run on your hands keeps its speed.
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
  wallGrip: 0.15,        // on a wall, press in at least this much for every metre you drag along it
  floorNormalY: 0.6,     // surfaces facing up this much are floors and ledges: dragging along them holds
  maxStretch: 0.45,      // controller this far from a holding hand and it lets go
  grazeAngle: 0.7,       // a free hand meeting a wall at 45 degrees or shallower slides along it (cosine)
  freshTouchAfter: 0.15, // seconds off every surface before a touch counts as a new one (taps, buzzes)
  groundFriction: 8,     // sliding with no hand down slows you this much on the flat (m/s each second)...
  groundDrag: 2,         // ...and faster slides a bit more (this much of your speed each second)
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
    this.leaving = null;     // something it just put down: it passes through that until it's clear of it
    this.through = null;     // something it goes right through for now: a door it has by the handle, or is pushing at
    this.initialised = false;
  }
}

const CLEAR = 0.12; // metres from something it put down that a hand is clear of it

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _t = new THREE.Vector3();
const _in = [];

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
      h.freeFor += dt;
    }

    // 1. Your real head moving can't push your body into a wall, or down into the ground.
    this._resolveHead(headLocal);

    // 2. No hand holding on: fall and fly, or scrape along the ground.
    if (!wasGripping) {
      this.velocity.addScaledVector(s.gravity, dt);
      if (this.grounded) this._rub(dt);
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
      this.velocity.copy(this._launchVelocity());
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

    if (!hand.initialised) {
      hand.position.copy(target);
      hand.initialised = true;
      hand.isTouching = false;
      return 0;
    }

    if (hand.isTouching) {
      const c = hand.collider;
      const stillThere = !c || (c.enabled && c.blocksHands !== false && c !== hand.through && this.world.has(c));
      if (stillThere && this._holds(hand, target)) {
        // Something that gives way (an unlocked door) is pushed instead of you.
        const pressing = -_w.copy(target).sub(hand.position).dot(hand.surfaceNormal) > s.holdSlack;
        if (!(c?.yieldTo && pressing && c.yieldTo(hand.position, target, s.handRadius, hand))) {
          hand.freeFor = 0;
          offset.add(_w.copy(hand.position).sub(target));
          return 1;
        }
      }
      this.release(hand);
    }

    // Free hand: sweep from where it was to where the controller is now. Meeting a floor, or a
    // wall more or less head-on, it stops there and holds; grazing a wall, it slides along it.
    // Something put up over your hand (a plank) doesn't hold it: out it comes.
    const pos = _t.copy(hand.position), through = this.world.around(pos, s.handRadius, 0.015, undefined, _in);
    through.push(...this.passes);
    if (hand.through) through.push(hand.through);
    if (hand.leaving?.penetration(pos, CLEAR, _w) > 0) through.push(hand.leaving); else hand.leaving = null;
    const rest = _v.copy(target).sub(pos);
    for (let i = 0; i < 3; i++) {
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
      if (hit.normal.y >= s.floorNormalY || -dir.dot(hit.normal) > s.grazeAngle) {
        hand.position.copy(pos);
        hand.isTouching = true;
        hand.touchedThisFrame = true;
        hand.freshTouch = hand.freeFor > s.freshTouchAfter;
        hand.freeFor = 0;
        hand.surfaceNormal.copy(hit.normal);
        hand.collider = hit.collider;
        offset.add(_w.copy(pos).sub(target));
        return 1;
      }
      rest.addScaledVector(hit.normal, -rest.dot(hit.normal)); // slide along it
    }
    hand.position.copy(pos);
    return 0;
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
