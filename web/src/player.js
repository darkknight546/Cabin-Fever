// The player: headset and controllers (or mouse and keyboard), arm locomotion, hands,
// grabbing, and the bits of UI that live on your head and wrist.
import * as THREE from 'three';
import { ArmLocomotion, defaultSettings } from './locomotion.js';
import { textPanel } from './levels/common.js';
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
const ZERO = new THREE.Vector3();

// How a tool sits in your fist when the build menu hands it to you (relative to the palm, in
// WebXR grip space): you hold it near the end of its handle, which runs through the fist with the
// head up past your thumb (-Z), striking forward (-Y).
const TOOL_IN_HAND = new THREE.Matrix4()
  .makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0))
  .setPosition(0, 0.01, -0.1);

// Where the hand's collision sphere sits in WebXR grip space: a little in front of the fist, at the palm.
const VELOCITY_WINDOW = 0.08; // seconds of hand movement averaged into a throw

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
    this.fixture = null;           // something fixed you have hold of (a door handle): {door, handle, offset}
    this.heldOffset = new THREE.Matrix4();
    this.shown = new THREE.Vector3(); // where the hand is drawn: a hammer that hits something stops it too
    this.velocity = new THREE.Vector3();
    this.trail = [];               // recent {t, p}, for a steady throwing velocity
    this.source = null;
    this.loco = null; // the locomotion's hand
  }
  get collider() { return this.loco?.isTouching ? this.loco.collider : null; }
  get touchedThisFrame() { return !!this.loco?.touchedThisFrame; }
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
    this.fadeTarget = 0; this.fadeSpeed = 1;
    for (const o of [this.wrist, this.bannerPanel, this.loadingPanel, this.fade]) o.traverse((c) => c.layers.set(FIRST_PERSON_LAYER));

    // Paused (headset menu up, or the in-game menu open): no walking, no grabbing.
    this.frozen = false;
    this.hidden = false;      // the headset says the game isn't in view: hide the hands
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
    if (sub) lines.push({ text: sub, font: '30px system-ui, sans-serif' });
    this.bannerPanel.set(lines, { fg: color });
    this.bannerPanel.material.opacity = 1;
    this.bannerTime = 4.5;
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

  buzz(hand, strength = 0.5, ms = 50) {
    try { hand.source?.gamepad?.hapticActuators?.[0]?.pulse(strength, ms); } catch { /* not supported */ }
  }

  teleport(pos) {
    for (const h of this.hands) { this._drop(h, new THREE.Vector3()); this._letGoFixture(h); h.trail.length = 0; }
    if (this.desktopHeld) { this.desktopHeld.heldBy = null; this.desktopHeld = null; }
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
      if (e.code === 'KeyB') this.ctx.onBuildButton?.(null);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
  }

  _desktopGrab() {
    const level = this.ctx.level;
    if (this.desktopHeld) {
      const it = this.desktopHeld;
      this.desktopHeld = null;
      it.heldBy = null;
      level.onRelease(it, new THREE.Vector3());
      return;
    }
    let best = null, bd = 2.2;
    for (const it of level.items) {
      if (it.slot || it.heldBy || !it.object.visible) continue;
      const d = it.distanceTo(this.headPos);
      if (d < bd) { best = it; bd = d; }
    }
    if (best) { best.heldBy = 'desktop'; best.resting = true; this.desktopHeld = best; this.ctx.sfx.play('grab'); }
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
      move.normalize().multiplyScalar(3 * dt);
      const head = this.rig.position.clone().add(this.camera.position);
      this.rig.position.add(this.loco._sweepSlide(head, move, 0.25).moved);
    }
    this.rig.position.y = 0;
    this.loco.root.copy(this.rig.position);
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
      if (this.desktopHeld.kind === 'board') o.quaternion.multiply(_q.setFromEuler(new THREE.Euler(0, 0, 0)));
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
      // Left Y button: the in-game menu. Right B button: the build menu.
      const top = !!b?.[5]?.pressed;
      if (h === this.left) {
        if (top && !this._yWas) this.ctx.onMenuButton?.();
        this._yWas = top;
      } else {
        if (top && !this._bWas) this.ctx.onBuildButton?.(h);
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
    if (h.held) return;
    let best = null, bd = GRAB_REACH; // you take hold of what your hand is touching
    for (const it of this.ctx.level.items) {
      if (it.slot || it.heldBy || !it.object.visible) continue; // hidden things (a burnt offering) can't be grabbed
      const d = it.distanceTo(h.position);
      if (d < bd) { best = it; bd = d; }
    }
    if (!best) {
      // Nothing to pick up: something fixed to take hold of instead (a door handle)?
      if (this.ctx.level.grabFixture?.(h)) { this.buzz(h, 0.35, 30); }
      return;
    }
    best.heldBy = h.name;
    best.resting = true;
    best.picked?.();
    h.held = best;
    best.object.updateMatrixWorld();
    _m.compose(h.position, h.quat, _s);
    h.heldOffset.copy(_m).invert().multiply(best.object.matrixWorld);
    this.buzz(h, 0.4, 40);
    this.ctx.sfx.play('grab', h.position);
  }

  _letGoFixture(h) {
    if (!h.fixture) return;
    if (this.ctx.level?.releaseFixture) this.ctx.level.releaseFixture(h); else h.fixture = null;
  }

  /**
   * Put an item straight into a hand, held the way a tool is held (the build menu does this).
   * handName 'left' or 'right' (the other hand if that one's full), or 'desktop'.
   */
  putInHand(handName, item) {
    if (handName === 'desktop' || !this.ctx.renderer.xr.isPresenting) {
      if (this.desktopHeld === item) return true;
      if (this.desktopHeld) this._desktopGrab(); // put down what you had
      item.heldBy = 'desktop';
      item.resting = true;
      this.desktopHeld = item;
      this.ctx.sfx.play('grab');
      return true;
    }
    let h = handName === 'left' ? this.left : this.right;
    const other = h === this.left ? this.right : this.left;
    if (h.held && !other.held) h = other;
    this._drop(h, ZERO);
    this._letGoFixture(h);
    item.heldBy = h.name;
    item.resting = true;
    item.velocity?.set(0, 0, 0);
    item.picked?.();
    h.held = item;
    h.heldOffset.copy(TOOL_IN_HAND);
    this.buzz(h, 0.5, 50);
    this.ctx.sfx.play('grab', h.position);
    return true;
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
      if (h.held) {
        _m.compose(h.position, h.quat, _s).multiply(h.heldOffset);
        _m.decompose(h.held.object.position, h.held.object.quaternion, _v);
        if (h.held.follow) h.shown.add(h.held.follow(this.ctx.world, dt, h.loco.isTouching || this.frozen));
      }
    }
    this.left.mesh.visible = this.right.mesh.visible = !!xr && !this.hidden;
    this.bannerPanel.visible = !!xr; // on a screen the page shows banners itself
    this._updateAvatar(dt, !!xr);

    // Never stuck: fell off the world, or somehow out past the edge of it.
    const r = this.rig.position;
    if (r.y < -25 || Math.hypot(r.x, r.z) > (this.ctx.level?.bounds ?? 70) || !Number.isFinite(r.x + r.y + r.z)) this.teleport(this.ctx.level.spawn);

    // UI.
    const lines = this.ctx.level?.statusLines() || [];
    this.wrist.set([{ text: lines[0] || '', font: 'bold 34px system-ui, sans-serif' }, lines[1] || '']);
    if (this.bannerTime > 0) {
      this.bannerTime -= dt;
      this.bannerPanel.material.opacity = Math.min(1, this.bannerTime);
    }
    const f = this.fade.material;
    f.opacity += Math.sign(this.fadeTarget - f.opacity) * Math.min(Math.abs(this.fadeTarget - f.opacity), this.fadeSpeed * dt);
    this.fade.visible = f.opacity > 0.001;
  }
}
