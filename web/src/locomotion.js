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
// Things that give way (an unlocked door) can say so: a collider with a `yieldTo(from, to,
// radius)` method is asked to move out of the way of a hand or head before it blocks it.
//
// Each frame you pass the head and controller positions in tracking space (relative to the
// rig). It works out where the rig should be and where each hand should be drawn.
// The rig never rotates: you turn by turning around for real.
import * as THREE from 'three';

export const defaultSettings = () => ({
  headRadius: 0.15,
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
    this.initialised = false;
  }
}

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _t = new THREE.Vector3();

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
    this._history = []; // [{v, dt}] how fast the body moved each recent frame, newest last
    this._gravityBias = 0;
  }

  get isGripping() { return this.left.isTouching || this.right.isTouching; }

  teleport(root) {
    this.root.copy(root);
    this.velocity.set(0, 0, 0);
    this._history.length = 0;
    this._headInit = false;
    for (const h of [this.left, this.right]) this.release(h, true);
  }

  /** Let go of whatever this hand holds (forget: as if it had never touched anything). */
  release(hand, forget = false) {
    hand.isTouching = false;
    hand.collider = null;
    if (forget) { hand.initialised = false; hand.freeFor = Infinity; }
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

    // 1. Your real head moving can't push your virtual head into a wall.
    this._resolveHead(headLocal);

    // 2. Airborne: fall and fly.
    if (!wasGripping) {
      this.velocity.addScaledVector(s.gravity, dt);
      this._moveRoot(_v.copy(this.velocity).multiplyScalar(dt), headLocal, true);
    }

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
      const stillThere = !c || (c.enabled && c.blocksHands !== false && this.world.colliders.includes(c));
      if (stillThere && this._holds(hand, target)) {
        // Something that gives way (an unlocked door) is pushed instead of you.
        const pressing = -_w.copy(target).sub(hand.position).dot(hand.surfaceNormal) > s.holdSlack;
        if (!(c?.yieldTo && pressing && c.yieldTo(hand.position, target, s.handRadius))) {
          hand.freeFor = 0;
          offset.add(_w.copy(hand.position).sub(target));
          return 1;
        }
      }
      this.release(hand);
    }

    // Free hand: sweep from where it was to where the controller is now. Meeting a floor, or a
    // wall more or less head-on, it stops there and holds; grazing a wall, it slides along it.
    const pos = _t.copy(hand.position);
    const rest = _v.copy(target).sub(pos);
    for (let i = 0; i < 3; i++) {
      const dist = rest.length();
      if (dist < 1e-6) break;
      const dir = rest.clone().divideScalar(dist);
      let hit = this.world.sphereCast(pos, s.handRadius, dir, dist + s.skinWidth, true);
      if (hit?.collider.yieldTo?.(pos, _w.copy(pos).add(rest), s.handRadius)) {
        hit = this.world.sphereCast(pos, s.handRadius, dir, dist + s.skinWidth, true);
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
    const { moved, normal } = this._sweepSlide(headWorld, delta, this.settings.headRadius);
    this.root.add(moved);
    if (clipVelocity && normal) {
      const into = this.velocity.dot(normal);
      if (into < 0) this.velocity.addScaledVector(normal, -into);
    }
  }

  // Collide-and-slide for the head sphere. Things that give way (an unlocked door) are asked to
  // move first.
  _sweepSlide(origin, delta, radius) {
    const pos = origin.clone();
    let remaining = delta.clone();
    let lastNormal = null;
    for (let i = 0; i < 3; i++) {
      const dist = remaining.length();
      if (dist < 1e-6) break;
      const dir = remaining.clone().divideScalar(dist);
      let hit = this.world.sphereCast(pos, radius, dir, dist + this.settings.skinWidth, false);
      if (hit?.collider.yieldTo?.(pos, _t.copy(pos).add(remaining), radius)) {
        hit = this.world.sphereCast(pos, radius, dir, dist + this.settings.skinWidth, false);
      }
      if (!hit) { pos.add(remaining); break; }
      const travel = Math.max(0, hit.distance - this.settings.skinWidth);
      pos.addScaledVector(dir, travel);
      lastNormal = hit.normal;
      const leftover = remaining.addScaledVector(dir, -travel);
      remaining = leftover.addScaledVector(hit.normal, -leftover.dot(hit.normal));
    }
    return { moved: pos.sub(origin), normal: lastNormal };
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
