// The player: headset and controllers (or mouse and keyboard), arm locomotion, hands,
// grabbing, and the bits of UI that live on your head and wrist.
import * as THREE from 'three';
import * as PS1 from './ps1.js';
import { ArmLocomotion, defaultSettings } from './locomotion.js';
import { textPanel } from './levels/common.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);

class HandState {
  constructor(name, mesh) {
    this.name = name;
    this.mesh = mesh;
    this.position = mesh.position; // world position (the rig never rotates)
    this.quat = new THREE.Quaternion();
    this.gripping = false;
    this.wasGripping = false;
    this.held = null;
    this.heldOffset = new THREE.Matrix4();
    this.velocity = new THREE.Vector3();
    this.lastPos = new THREE.Vector3();
    this.source = null;
    this.loco = null; // the locomotion's hand
  }
  get collider() { return this.loco?.isTouching ? this.loco.collider : null; }
  get touchedThisFrame() { return !!this.loco?.touchedThisFrame; }
}

export class Player {
  constructor(ctx) {
    this.ctx = ctx;
    this.rig = new THREE.Group();
    this.camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.03, 120);
    this.rig.add(this.camera);
    ctx.scene.add(this.rig);

    this.loco = new ArmLocomotion(ctx.world, defaultSettings(), new THREE.Vector3());
    this.headLocal = new THREE.Vector3(0, 1.6, 0);
    this.headQuat = new THREE.Quaternion();
    this.headPos = new THREE.Vector3();
    this.headDir = new THREE.Vector3(0, 0, -1);

    // Hands: plain spheres, darker while touching something. They live in the scene (world
    // space), not on the rig, because a stuck hand stays put while the rig moves.
    const handMat = PS1.material({ color: 0x5a5d63 });
    this.touchMat = PS1.material({ color: 0x2f7a4a });
    this.handMat = handMat;
    const mk = (n) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), handMat);
      ctx.scene.add(m);
      return new HandState(n, m);
    };
    this.left = mk('left');
    this.right = mk('right');
    this.left.loco = this.loco.left;
    this.right.loco = this.loco.right;
    this.hands = [this.left, this.right];

    // Wrist clock on the left hand.
    this.wrist = textPanel(0.17, 0.1, { px: 256, font: 'bold 30px system-ui, sans-serif' });
    this.wrist.position.set(0, 0.055, 0.05);
    this.wrist.rotation.x = -1.0;
    this.left.mesh.add(this.wrist);

    // Big message in front of your eyes.
    this.bannerPanel = textPanel(1.4, 0.42, { px: 640, bg: null, fg: '#f4efe6' });
    this.bannerPanel.position.set(0, 0.1, -1.6);
    this.bannerPanel.material.depthTest = false;
    this.bannerPanel.renderOrder = 999;
    this.camera.add(this.bannerPanel);
    this.bannerTime = 0;

    // Full-view fade (for losing, and level changes).
    this.fade = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false, fog: false }));
    this.fade.renderOrder = 1000;
    this.camera.add(this.fade);
    this.fadeTarget = 0; this.fadeSpeed = 1;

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

  buzz(hand, strength = 0.5, ms = 50) {
    try { hand.source?.gamepad?.hapticActuators?.[0]?.pulse(strength, ms); } catch { /* not supported */ }
  }

  teleport(pos) {
    for (const h of this.hands) this._drop(h, new THREE.Vector3());
    if (this.desktopHeld) { this.desktopHeld.heldBy = null; this.desktopHeld = null; }
    this.loco.teleport(pos);
    this.rig.position.copy(pos);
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
      if (it.slot || it.heldBy) continue;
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
    for (const src of frame.session.inputSources) {
      const h = src.handedness === 'left' ? this.left : src.handedness === 'right' ? this.right : null;
      if (!h || !src.gripSpace) continue;
      const gp = frame.getPose(src.gripSpace, ref);
      if (!gp) continue;
      const p = gp.transform.position, o = gp.transform.orientation;
      h.quat.set(o.x, o.y, o.z, o.w);
      // Centre the sphere a little in front of the grip, roughly at the palm.
      local[h.name] = new THREE.Vector3(p.x, p.y, p.z).add(_v.set(0, -0.01, -0.03).applyQuaternion(h.quat));
      h.source = src;
      const b = src.gamepad?.buttons;
      h.gripping = !!(b && b[1] && (b[1].pressed || b[1].value > 0.5));
    }
    // A controller that isn't tracked rests at your side.
    for (const h of this.hands) {
      if (!local[h.name]) local[h.name] = this.headLocal.clone().add(_v.set(h === this.left ? -0.25 : 0.25, -0.8, -0.1));
    }
    return local;
  }

  _updateXR(dt, frame) {
    const local = this._readXR(frame);
    this.loco.step(dt, this.headLocal, local.left, local.right);
    this.rig.position.copy(this.loco.root);
    this.headPos.copy(this.loco.head);
    this.headDir.set(0, 0, -1).applyQuaternion(this.headQuat);

    for (const h of this.hands) {
      // Show the hand where it really is: stuck to the surface while touching, otherwise
      // exactly on the controller (after this frame's body movement).
      if (h.loco.isTouching) h.position.copy(h.loco.position);
      else h.position.copy(this.loco.root).add(local[h.name]);
      h.mesh.material = h.loco.isTouching ? this.touchMat : this.handMat;
      if (h.loco.touchedThisFrame) this.buzz(h, 0.25, 30);
      // Grab / let go.
      if (h.gripping && !h.wasGripping) this._grab(h);
      if (!h.gripping && h.wasGripping) this._drop(h, h.velocity);
      h.wasGripping = h.gripping;
    }
  }

  _grab(h) {
    if (h.held) return;
    let best = null, bd = Infinity;
    for (const it of this.ctx.level.items) {
      if (it.slot || it.heldBy) continue;
      const d = it.distanceTo(h.position);
      if (d < it.grabRadius && d < bd) { best = it; bd = d; }
    }
    if (!best) return;
    best.heldBy = h.name;
    best.resting = true;
    h.held = best;
    best.object.updateMatrixWorld();
    _m.compose(h.position, h.quat, _s);
    h.heldOffset.copy(_m).invert().multiply(best.object.matrixWorld);
    this.buzz(h, 0.4, 40);
    this.ctx.sfx.play('grab', h.position);
  }

  _drop(h, velocity) {
    const it = h.held;
    if (!it) return;
    h.held = null;
    it.heldBy = null;
    this.ctx.level.onRelease(it, velocity.clone());
  }

  // ---------- every frame ----------

  update(dt, frame) {
    const xr = this.ctx.renderer.xr.isPresenting && frame;
    if (xr) this._updateXR(dt, frame); else this._updateDesktop(dt);

    for (const h of this.hands) {
      h.mesh.quaternion.copy(h.quat);
      if (dt > 0) h.velocity.copy(h.position).sub(h.lastPos).divideScalar(dt);
      h.lastPos.copy(h.position);
      if (h.held) {
        _m.compose(h.position, h.quat, _s).multiply(h.heldOffset);
        _m.decompose(h.held.object.position, h.held.object.quaternion, _v);
      }
    }
    this.left.mesh.visible = this.right.mesh.visible = !!xr;
    this.bannerPanel.visible = !!xr; // on a screen the page shows banners itself

    // Fell off the world.
    if (this.rig.position.y < -25) this.teleport(this.ctx.level.spawn);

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
