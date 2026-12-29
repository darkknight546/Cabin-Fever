// The player: headset and controllers (or mouse and keyboard), arm locomotion, hands,
// grabbing, and the bits of UI that live on your head and wrist.
import * as THREE from 'three';
import { ArmLocomotion, defaultSettings } from './locomotion.js';
import { textPanel, wrapped } from './levels/common.js';
import { GRAB_REACH } from './game/items.js';
import { PlayerAvatar, PALM_IN_GRIP } from './avatar.js';

// Render layers. Your own first-person arms and the panels on your head are drawn for your eyes
// only, never in a mirror; your full figure (MIRROR_LAYER) is drawn only in mirrors.
export const FIRST_PERSON_LAYER = 4;
export const MIRROR_LAYER = 3;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _u = new THREE.Vector3(), _t = new THREE.Vector3(), _r = new THREE.Quaternion();
const GLOOM = 0.4;         // how dark it stays round you once you're out for the night
const STEP = 0.5;          // metres up that a keyboard player takes in one stride
const SWIMS = { pace: 1.1, up: 0.75, down: 0.9, sinks: 0.28, over: 0.06 }; // how fast they swim, go up (Space), down (C) and sink, metres a second, and how high their eyes stay over the water

// Where the hand's collision sphere sits in WebXR grip space: a little in front of the fist, at the palm.
const VELOCITY_WINDOW = 0.08; // seconds of hand movement averaged into a throw
const SWINGS = 0.1;           // what's on your fishing line doesn't hang still: a hand this much further off can still take hold of it (metres)

class HandState {
  constructor(name, anchor) {
    this.name = name;
    this.mesh = anchor;            // an empty object at the hand (things like the wrist clock hang on it)
    this.position = anchor.position; // world position of the palm (the rig never rotates)
    this.quat = new THREE.Quaternion();
    this.gripping = false;
    this.wasGripping = false;
    this.grip = 0; this.trigger = 0; this.thumb = 0; // controller inputs, for the fingers
    this.triggerDown = false;      // the trigger went down this frame
    this._triggerWas = false;
    this.held = null;
    this.fixture = null;           // something fixed you have hold of: a door handle {door, handle, offset}, the flashlight on its sill {lamp, from}
    this.heldOffset = new THREE.Matrix4();
    this.shown = new THREE.Vector3(); // where the hand is drawn: a hammer that hits something stops it too
    this.velocity = new THREE.Vector3();
    this.trail = [];               // recent {t, p}, for a steady throwing velocity
    this.source = null;
    this.loco = null; // the locomotion's hand
    this.strain = 0;  // seconds till you feel the door you're pushing at again (cabin.js)
  }
  get collider() { return this.loco?.isTouching ? this.loco.collider : null; }
  /** What it has just come up against, if anything, whether that holds it or not. */
  get met() { return this.loco?.met ?? null; }
  /** Touched something after being off every surface for a moment (not a hand sliding along). */
  get freshTouch() { return !!this.loco?.freshTouch; }
}

export class Player {
  constructor(ctx) {
    this.ctx = ctx;
    this.rig = new THREE.Group();
    this.camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.03, 160);
    this.rig.add(this.camera);
    ctx.scene.add(this.rig);

    this.loco = new ArmLocomotion(ctx.world, defaultSettings(), new THREE.Vector3());
    this.headLocal = new THREE.Vector3(0, 1.6, 0);
    this.headQuat = new THREE.Quaternion();
    this.headPos = new THREE.Vector3();
    this.headDir = new THREE.Vector3(0, 0, -1);

    // Hands live in the scene (world space), not on the rig, because a stuck hand stays put
    // while the rig moves. What you see is the avatar's arms and hands, posed from them.
    const mk = (n) => {
      const m = new THREE.Object3D();
      ctx.scene.add(m);
      return new HandState(n, m);
    };
    this.left = mk('left');
    this.right = mk('right');
    this.left.loco = this.loco.left;
    this.right.loco = this.loco.right;
    this.hands = [this.left, this.right];

    // Your own arms and hands: the cloaked figure's sleeves and bare hands.
    this.avatar = new PlayerAvatar(ctx.scene, { local: true, layer: FIRST_PERSON_LAYER });
    this.avatar.visible = false;
    this.camera.layers.enable(FIRST_PERSON_LAYER);
    // Where your head and hands are, with grip and fingers: what a figure of you is posed from
    // (your arms, and you in the mirror). Filled every frame.
    this.bodyPose = { head: { pos: this.headPos, quat: this.headQuat }, left: {}, right: {} };

    // Wrist clock on the back of the left wrist, readable when you turn it toward you.
    this.wrist = textPanel(0.15, 0.088, { px: 256, font: 'bold 30px system-ui, sans-serif' });
    this.wrist.position.set(-0.068, 0.1, 0.03); // grip space, minus the palm offset
    this.wrist.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
      new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0)));
    this.left.mesh.add(this.wrist);

    // Big message in front of your eyes.
    this.bannerPanel = textPanel(1.4, 0.42, { px: 640, bg: null, fg: '#f4efe6' });
    this.bannerPanel.position.set(0, 0.1, -1.6);
    this.bannerPanel.material.depthTest = false;
    this.bannerPanel.renderOrder = 999;
    this.camera.add(this.bannerPanel);
    this.bannerTime = 0;

    // Head-locked message while a level loads (in front of the fade).
    this.loadingPanel = textPanel(1.2, 0.3, { px: 600, bg: null, fg: '#e9e4d8', font: '40px Georgia, serif' });
    this.loadingPanel.position.set(0, 0, -1.4);
    this.loadingPanel.material.depthTest = false;
    this.loadingPanel.renderOrder = 1001;
    this.loadingPanel.visible = false;
    this.camera.add(this.loadingPanel);

    // Full-view fade (for losing, and level changes).
    this.fade = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false, fog: false }));
    this.fade.renderOrder = 1000;
    this.camera.add(this.fade);
    this.fadeTarget = 0; this.fadeSpeed = 1; this.gloom = 0;
    this.murk = 0;            // ...and how dark it has got for you under water (game/swim.js)
    this.water = null;        // the lake, while you're in it or over it: { y: how high it stands, pull: ... }
    // The glare of something very bright, over everything for a moment.
    this.glare = new THREE.Mesh(this.fade.geometry,
      new THREE.MeshBasicMaterial({ color: 0xf6f9ff, side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false, fog: false }));
    this.glare.renderOrder = 998;
    this.glare.visible = false;
    this.camera.add(this.glare);
    for (const o of [this.wrist, this.bannerPanel, this.loadingPanel, this.fade, this.glare]) o.traverse((c) => c.layers.set(FIRST_PERSON_LAYER));

    // Paused (headset menu up, or the in-game menu open): no walking, no grabbing.
    this.frozen = false;
    this.hidden = false;      // the headset says the game isn't in view: hide the hands
    this.watching = false;    // out for the night: you can go about and look, but not touch anything
    this._recenter = false;

    // Desktop controls (for trying it without a headset).
    this.yaw = 0; this.pitch = 0;
    this.keys = new Set();
    this.desktopHeld = null;
    this._bindDesktop();
  }

  // ---------- UI ----------

  banner(title, sub = '', color = '#f4efe6') {
    const lines = [];
    if (title) lines.push({ text: title, font: 'bold 72px Georgia, serif' });
    if (sub) lines.push(...wrapped(sub).map((text) => ({ text, font: '30px system-ui, sans-serif' })));
    this.bannerPanel.set(lines, { fg: color, line: title ? Infinity : 0.088 }); // (without one it's a sentence or two, close together)
    this.bannerPanel.material.opacity = 1;
    this.bannerTime = 4 + Math.max(0.5, sub.length / 40);
    this.ctx.onBanner?.(title, sub);
  }

  fadeTo(opacity, seconds = 0.6, color = 0x000000) {
    this.fade.material.color.setHex(color);
    this.fadeTarget = opacity;
    this.fadeSpeed = 1 / Math.max(0.01, seconds);
  }

  /** Show (text) or hide (null) the head-locked loading message. */
  setLoading(text) {
    this.loadingPanel.visible = !!text;
    if (text) this.loadingPanel.set([text]);
  }

  /** The headset recentred the view: keep your body where it is, let go of every surface. */
  recenter() { this._recenter = true; }

  /** Something that moves (a door) has come up against you: back you go, at most this far (metres). */
  pushedBy(collider, most) {
    const moved = this.loco.pushedBy(collider, most);
    if (!this.ctx.renderer.xr.isPresenting) this.rig.position.add(moved);
  }

  /** Pause or unpause your body (the in-game menu). Unpausing lets go of every surface. */
  setFrozen(frozen) {
    if (this.frozen && !frozen) {
      const L = this.loco;
      L.velocity.set(0, 0, 0);
      L._history.length = 0;
      for (const h of [L.left, L.right]) L.release(h, true);
    }
    this.frozen = frozen;
  }

  /**
   * Out for the night (or back again): you let go of everything, and it stays dim round you.
   * passes: hitboxes that don't stop you while you are (doors, and planks across them).
   */
  setWatching(on, passes = []) {
    if (on === this.watching) return;
    if (on) this._letGoOfAll();
    this.watching = on;
    this.gloom = on ? GLOOM : 0;
    this.loco.passes = on ? passes : [];
    for (const h of [this.loco.left, this.loco.right]) this.loco.release(h, true);
  }

  /** Who you are to the others in the room. */
  get id() { return this.ctx.net?.myId ?? 'me'; }

  /** Can you take this? (Somebody's own hammer is theirs. 'me' is whoever runs the game, from before there was a room.) */
  mayTake(it) { return !it.belongs || it.belongs === this.id || it.belongs === 'me'; }

  buzz(hand, strength = 0.5, ms = 50) {
    try { hand.source?.gamepad?.hapticActuators?.[0]?.pulse(strength, ms); } catch { /* not supported */ }
  }

  _letGoOfAll() {
    for (const h of this.hands) { this._drop(h, new THREE.Vector3()); h.trail.length = 0; }
    if (this.desktopHeld) this._desktopGrab();
  }

  teleport(pos) {
    this._letGoOfAll();
    this.loco.teleport(pos);
    this.rig.position.copy(pos);
    this.avatar.bodyYaw = null;
  }

  // ---------- desktop ----------

  _bindDesktop() {
    const el = this.ctx.renderer.domElement;
    let drag = false;
    el.addEventListener('pointerdown', (e) => { drag = true; this._down = [e.clientX, e.clientY]; });
    addEventListener('pointerup', (e) => {
      drag = false;
      // A click (not a drag) uses what you're holding.
      if (this._down && Math.hypot(e.clientX - this._down[0], e.clientY - this._down[1]) < 5 && !this.ctx.renderer.xr.isPresenting) {
        this.ctx.level?.desktopUse(this);
      }
      this._down = null;
    });
    addEventListener('pointermove', (e) => {
      if (!drag) return;
      this.yaw -= e.movementX * 0.005;
      this.pitch = Math.max(-1.3, Math.min(1.3, this.pitch - e.movementY * 0.005));
    });
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'KeyE') this._desktopGrab();
      if (e.code === 'KeyF') this.ctx.level?.desktopUse(this);
      if (e.code === 'KeyL') this.ctx.level?.desktopLock?.(this);
      if (e.code === 'KeyB') this.ctx.onBuildButton?.('hammer');
      if (e.code === 'KeyT') this.ctx.onBuildButton?.('torch');
      if (e.code === 'KeyR') this.ctx.level?.desktopPry?.(this);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
  }

  _desktopGrab() {
    const level = this.ctx.level;
    if (level.fishing?.desktopTake(this)) return; // what hangs from your rod
    if (this.desktopHeld) {
      const it = this.desktopHeld;
      this.desktopHeld = null;
      it.heldBy = null;
      level.onRelease(it, new THREE.Vector3());
      return;
    }
    if (this.watching) return;
    let best = null, bd = 2.2;
    for (const it of level.items) {
      if ((it.slot && !it.clamps) || (it.heldBy && !it.hooked) || !it.object.visible || !this.mayTake(it)) continue;
      const d = it.distanceTo(this.headPos);
      if (d < bd) { best = it; bd = d; }
    }
    if (!best) return;
    if (best.slot) best.unclamp();
    best.heldBy = 'desktop';
    best.resting = true;
    this.desktopHeld = best;
    this.ctx.sfx.play('grab');
  }

  _updateDesktop(dt) {
    this.camera.position.set(0, 0.95, 0); // gorilla height
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    const f = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const r = new THREE.Vector3(-f.z, 0, f.x);
    const move = new THREE.Vector3();
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) move.add(f);
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) move.sub(f);
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) move.add(r);
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) move.sub(r);
    if (move.lengthSq()) {
      move.normalize().multiplyScalar((this._afloat ? SWIMS.pace : this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 4.6 : 3) * dt); // (run, or walk)
      const head = this.rig.position.clone().add(this.camera.position);
      this.rig.position.add(this.loco._sweepSlide(head, move, 0.25).moved);
    }
    // Your feet are on whatever is under them, and take a moment to get up or down to it.
    const p = this.rig.position, { water, ctx: { level } } = this, top = water ? water.y + SWIMS.over - 0.95 : -Infinity; // (their eyes are 0.95 up)
    let ground = level?.groundAt?.(p.x, p.z, p.y + STEP) ?? 0;
    if (water) ground = Math.max(ground, level?.climbAt?.(p.x, p.z) ?? ground);
    this._afloat = ground < top - 0.05;
    if (this._afloat) { // in over their head: Space up, C down, and otherwise they sink
      const v = (this.keys.has('Space') ? SWIMS.up : this.keys.has('KeyC') ? -SWIMS.down : -SWIMS.sinks) - (water.pull || 0) * 0.42;
      p.y = p.y > top ? Math.max(top, p.y - 3 * dt) : Math.max(ground, Math.min(top, p.y + v * dt));
    } else p.y += Math.max(-6 * dt, Math.min(4 * dt, ground - p.y));
    this.loco.root.copy(p);
    this.ctx.level?.desktopHoldDoor?.(this, this.keys.has('Space'));

    this.headPos.copy(this.rig.position).add(this.camera.position);
    this.headDir.set(0, 0, -1).applyEuler(this.camera.rotation);
    this.loco.head.copy(this.headPos);
    // Hands float in front of you.
    this.left.position.copy(this.headPos).addScaledVector(r, -0.25).addScaledVector(f, 0.35).add(_v.set(0, -0.35, 0));
    this.right.position.copy(this.headPos).addScaledVector(r, 0.25).addScaledVector(f, 0.35).add(_v.set(0, -0.35, 0));
    for (const h of this.hands) h.quat.copy(this.camera.quaternion);
    if (this.desktopHeld) {
      const o = this.desktopHeld.object;
      o.position.copy(this.headPos).addScaledVector(this.headDir, 0.7).add(_v.set(0, -0.25, 0));
      o.quaternion.setFromEuler(new THREE.Euler(0, this.yaw, 0, 'YXZ'));
      if (this.desktopHeld.kind === 'torch') { // it shines where you look
        o.position.copy(this.headPos).addScaledVector(this.headDir, 0.45).addScaledVector(r, 0.2).add(_v.set(0, -0.2, 0));
        o.quaternion.copy(this.camera.quaternion);
      } else if (this.desktopHeld.kind === 'rod') this.ctx.level.fishing.desktopHold(this.desktopHeld, r, dt);
    }
  }

  // ---------- headset ----------

  _readXR(frame) {
    const ref = this.ctx.renderer.xr.getReferenceSpace();
    const pose = frame.getViewerPose(ref);
    if (pose) {
      const p = pose.transform.position, o = pose.transform.orientation;
      this.headLocal.set(p.x, p.y, p.z);
      this.headQuat.set(o.x, o.y, o.z, o.w);
    }
    const local = { left: null, right: null };
    for (const h of this.hands) h.triggerDown = false;
    for (const src of frame.session.inputSources) {
      const h = src.handedness === 'left' ? this.left : src.handedness === 'right' ? this.right : null;
      if (!h || !src.gripSpace) continue;
      const gp = frame.getPose(src.gripSpace, ref);
      if (!gp) continue;
      const p = gp.transform.position, o = gp.transform.orientation;
      h.quat.set(o.x, o.y, o.z, o.w);
      // The hand's collision sphere sits a little in front of the grip, roughly at the palm.
      local[h.name] = new THREE.Vector3(p.x, p.y, p.z).add(_v.copy(PALM_IN_GRIP).applyQuaternion(h.quat));
      h.source = src;
      const b = src.gamepad?.buttons;
      h.gripping = !!(b && b[1] && (b[1].pressed || b[1].value > 0.5));
      h.grip = b?.[1]?.value ?? 0;
      h.trigger = b?.[0]?.value ?? 0;
      h.thumb = [3, 4, 5, 6].some(i => b?.[i]?.touched) ? 1 : 0;
      const trig = !!(b?.[0]?.pressed || (b?.[0]?.value ?? 0) > 0.6);
      h.triggerDown = trig && !h._triggerWas && !this.frozen;
      h._triggerWas = trig;
      // Left Y button: the in-game menu. Right B button: your inventory.
      const top = !!b?.[5]?.pressed;
      if (h === this.left) {
        if (top && !this._yWas) this.ctx.onMenuButton?.();
        this._yWas = top;
      } else {
        if (top && !this._bWas) this.ctx.onBuildButton?.();
        this._bWas = top;
      }
    }
    // A controller that isn't tracked rests at your side.
    for (const h of this.hands) {
      if (!local[h.name]) local[h.name] = this.headLocal.clone().add(_v.set(h === this.left ? -0.25 : 0.25, -0.8, -0.1));
    }
    return local;
  }

  _updateXR(dt, frame) {
    const local = this._readXR(frame);
    if (this._recenter) {
      // Recentred: the tracking origin jumped. Keep your head where it was in the world.
      this._recenter = false;
      const L = this.loco;
      L.root.copy(L.head).sub(this.headLocal);
      L.velocity.set(0, 0, 0);
      L._history.length = 0;
      L._headInit = false;
      for (const h of [L.left, L.right]) L.release(h, true);
      for (const h of this.hands) h.trail.length = 0;
    }
    if (this.frozen) {
      // Paused: the body stays put; hands just follow the controllers (to press menu buttons).
      this.loco.head.copy(this.loco.root).add(this.headLocal);
    } else {
      this.hands.forEach((h, i) => this.loco.palms[i].set(1, 0, 0).applyQuaternion(h.quat)); // (a grip's X goes straight through your palm)
      this.loco.step(dt, this.headLocal, local.left, local.right);
    }
    this.rig.position.copy(this.loco.root);
    this.headPos.copy(this.loco.head);
    this.headDir.set(0, 0, -1).applyQuaternion(this.headQuat);

    for (const h of this.hands) {
      // Show the hand where it really is: stuck to the surface while touching, otherwise
      // exactly on the controller (after this frame's body movement).
      if (h.loco.isTouching && !this.frozen) h.position.copy(h.loco.position);
      else h.position.copy(this.loco.root).add(local[h.name]);
      if (this.frozen) { h.wasGripping = h.gripping; continue; }
      if (h.loco.freshTouch) this.buzz(h, 0.25, 30);
      // Grab / let go.
      if (h.gripping && !h.wasGripping) this._grab(h);
      if (!h.gripping && h.wasGripping) this._drop(h, h.velocity);
      h.wasGripping = h.gripping;
    }
  }

  _updateAvatar(dt, xr) {
    const pose = this.bodyPose;
    for (const h of this.hands) {
      const p = pose[h.name];
      p.pos = h.shown;
      p.quat = h.quat;
      p.grip = h.held || h.fixture ? Math.max(h.grip, 0.85) : h.grip;
      p.trigger = h.held ? Math.max(h.trigger, 0.6) : h.trigger;
      p.thumb = h.thumb || (h.held ? 1 : 0);
      p.touching = h.loco.isTouching && !this.frozen;
    }
    const av = this.avatar;
    av.visible = xr && !this.hidden;
    if (!av.visible) return;
    av.setPose(pose);
    av.update(dt);
  }

  /** Hide or show your hands and arms (the headset's own menu is up). */
  setHidden(hidden) {
    this.hidden = hidden;
    if (hidden) this.avatar.visible = false;
  }

  _grab(h) {
    if (h.held || this.watching) return;
    let best = null, bd = GRAB_REACH, theirs = null; // you take hold of what your hand is touching
    for (const it of this.ctx.level.items) {
      if (it.slot || it.shut || (it.heldBy && it.heldBy !== 'line' && !it.hooked) || !it.object.visible) continue; // hidden things (a burnt offering) can't be grabbed (but what's on a fishing line can: your own, or anybody's once it hangs from that)
      const d = it.distanceTo(h.position) - (it.heldBy ? SWINGS : 0);
      if (d >= bd) continue;
      if (!this.mayTake(it)) { theirs = it; continue; }
      best = it; bd = d;
    }
    if (best) { this.take(h, best); return; }
    // Nothing to pick up: something fixed to take hold of instead (a door handle)?
    if (this.ctx.level.grabFixture?.(h)) this.buzz(h, 0.35, 30);
    else if (theirs) this.ctx.level.notYours?.(theirs);
  }

  /** Close a hand round something, just as it lies. */
  take(h, it) {
    it.heldBy = h.name;
    it.resting = true;
    it.picked?.();
    h.held = it;
    it.object.updateMatrixWorld();
    _m.compose(h.position, h.quat, _s);
    h.heldOffset.copy(_m).invert().multiply(it.object.matrixWorld);
    this.buzz(h, 0.4, 40);
    this.ctx.sfx.play('grab', h.position);
  }

  /** A tool you've just taken hold of turns in your hand until it sits right. */
  _settleGrip(h, dt) {
    const k = 1 - Math.exp(-dt * 12);
    h.heldOffset.decompose(_v, _q, _t);
    h.held.grip.decompose(_u, _r, _t);
    h.heldOffset.compose(_v.lerp(_u, k), _q.slerp(_r, k), _s);
  }

  _letGoFixture(h) {
    if (!h.fixture) return;
    if (this.ctx.level?.releaseFixture) this.ctx.level.releaseFixture(h); else h.fixture = null;
  }

  _drop(h, velocity) {
    this._letGoFixture(h);
    const it = h.held;
    if (!it) return;
    h.held = null;
    it.heldBy = null;
    this.ctx.level.onRelease(it, velocity.clone());
    h.loco.leaving = it.hitbox ?? null;
  }

  // ---------- every frame ----------

  update(dt, frame) {
    const xr = this.ctx.renderer.xr.isPresenting && frame;
    if (xr) this._updateXR(dt, frame); else this._updateDesktop(dt);

    const now = performance.now() / 1000;
    for (const h of this.hands) {
      h.mesh.quaternion.copy(h.quat);
      // Throwing speed: averaged over the last few frames, so one jittery frame can't spoil it.
      h.trail.push({ t: now, p: h.position.clone() });
      while (h.trail.length > 2 && now - h.trail[1].t > VELOCITY_WINDOW) h.trail.shift();
      const a = h.trail[0], z = h.trail[h.trail.length - 1];
      if (z.t - a.t > 1e-3) h.velocity.copy(z.p).sub(a.p).divideScalar(z.t - a.t); else h.velocity.set(0, 0, 0);
      h.shown.copy(h.position);
      if (!h.held) this.ctx.level?.showHand?.(h);
      else {
        if (h.held.grip) this._settleGrip(h, dt);
        _m.compose(h.position, h.quat, _s).multiply(h.heldOffset);
        _m.decompose(h.held.object.position, h.held.object.quaternion, _v);
        if (h.held.follow) h.shown.add(h.held.follow(this.ctx.world, dt, h.loco.isTouching || this.frozen));
      }
    }
    this.left.mesh.visible = this.right.mesh.visible = !!xr && !this.hidden;
    this.bannerPanel.visible = !!xr && !this.frozen; // on a screen the page shows banners itself, and with the menu open there's that to read first
    this._updateAvatar(dt, !!xr);

    // Never stuck: fell off the world, or somehow out past the edge of it.
    const r = this.rig.position;
    if (r.y < -25 || Math.hypot(r.x, r.z) > (this.ctx.level?.bounds ?? 70) || !Number.isFinite(r.x + r.y + r.z)) this.teleport(this.ctx.level.spawn);

    // UI.
    const lines = this.ctx.level?.statusLines() || [];
    this.wrist.set([{ text: lines[0] || '', font: 'bold 34px system-ui, sans-serif' }, lines[1] || '']);
    if (this.bannerTime > 0 && !this.frozen) {
      this.bannerTime -= dt;
      this.bannerPanel.material.opacity = Math.min(1, this.bannerTime);
    }
    const f = this.fade.material, to = Math.max(this.fadeTarget, this.gloom, this.murk);
    f.opacity += Math.sign(to - f.opacity) * Math.min(Math.abs(to - f.opacity), this.fadeSpeed * dt);
    this.fade.visible = f.opacity > 0.001;
    this.glare.visible = this.glare.material.opacity > 0.004;
  }
}
