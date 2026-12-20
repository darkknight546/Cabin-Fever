// Arm-based ("gorilla") locomotion. No thumbsticks: your hands can't pass through the
// world, so a hand on a surface sticks there and moving the controller moves your body
// instead. Push down to rise, drag back to go forward, let go mid-push to launch.
//
// Launches use how fast your body moved over the last moment, flying or touching, so you keep
// your speed through a quick touch and each push adds to the one before: swing after swing,
// like running on your hands.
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
  releaseDistance: 0.02, // pull this far off a surface and the hand lets go
  maxStretch: 0.6,       // controller this far from a stuck hand and it lets go
  skinWidth: 0.005,
  maxDeltaTime: 1 / 30,
});

class Hand {
  constructor() {
    this.position = new THREE.Vector3();
    this.isTouching = false;
    this.surfaceNormal = new THREE.Vector3(0, 1, 0);
    this.touchedThisFrame = false;
    this.collider = null; // what it's stuck to
    this.initialised = false;
  }
}

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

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
  }

  get isGripping() { return this.left.isTouching || this.right.isTouching; }

  teleport(root) {
    this.root.copy(root);
    this.velocity.set(0, 0, 0);
    this._history.length = 0;
    this._headInit = false;
    for (const h of [this.left, this.right]) {
      h.initialised = false; h.isTouching = false; h.collider = null;
    }
  }

  step(dt, headLocal, leftLocal, rightLocal) {
    const s = this.settings;
    dt = Math.min(dt, s.maxDeltaTime);
    if (!(dt > 0)) return;

    const rootAtStart = this.root.clone();
    const wasGripping = this.isGripping;
    this.left.touchedThisFrame = this.right.touchedThisFrame = false;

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

    // 4. Move the body so the controllers line up with the stuck hands.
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
      const pull = _w.copy(target).sub(hand.position);
      const pulledAway = pull.dot(hand.surfaceNormal) > s.releaseDistance;
      const overStretched = pull.length() > s.maxStretch;
      const stillThere = hand.collider ? hand.collider.enabled : true;
      if (!pulledAway && !overStretched && stillThere) {
        offset.add(_w.copy(hand.position).sub(target));
        return 1;
      }
      hand.isTouching = false;
      hand.collider = null;
    }

    // Free hand: sweep from where it was to where the controller is now.
    const delta = _w.copy(target).sub(hand.position);
    const dist = delta.length();
    if (dist > 1e-6) {
      const dir = delta.clone().divideScalar(dist);
      const hit = this.world.sphereCast(hand.position, s.handRadius, dir, dist + s.skinWidth, true);
      if (hit) {
        hand.position.addScaledVector(dir, Math.max(0, hit.distance - s.skinWidth));
        hand.isTouching = true;
        hand.touchedThisFrame = true;
        hand.surfaceNormal.copy(hit.normal);
        hand.collider = hit.collider;
        offset.add(_w.copy(hand.position).sub(target));
        return 1;
      }
    }
    hand.position.copy(target);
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

  // Collide-and-slide for the head sphere.
  _sweepSlide(origin, delta, radius) {
    const pos = origin.clone();
    let remaining = delta.clone();
    let lastNormal = null;
    for (let i = 0; i < 3; i++) {
      const dist = remaining.length();
      if (dist < 1e-6) break;
      const dir = remaining.clone().divideScalar(dist);
      const hit = this.world.sphereCast(pos, radius, dir, dist + this.settings.skinWidth, false);
      if (!hit) { pos.add(remaining); break; }
      const travel = Math.max(0, hit.distance - this.settings.skinWidth);
      pos.addScaledVector(dir, travel);
      lastNormal = hit.normal;
      const leftover = remaining.addScaledVector(dir, -travel);
      remaining = leftover.addScaledVector(hit.normal, -leftover.dot(hit.normal));
    }
    return { moved: pos.sub(origin), normal: lastNormal };
  }

  _launchVelocity() {
    const s = this.settings;
    const avg = new THREE.Vector3();
    let time = 0;
    for (const { v, dt } of this._history) { avg.addScaledVector(v, dt); time += dt; }
    if (!(time > 0)) return avg;
    avg.divideScalar(time);
    if (avg.length() > s.minJumpSpeed) avg.multiplyScalar(s.jumpMultiplier);
    if (avg.length() > s.maxJumpSpeed) avg.setLength(s.maxJumpSpeed);
    return avg;
  }
}
