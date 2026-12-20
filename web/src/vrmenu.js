// The in-headset menu: press Y on the left controller. It opens in front of you at chest height
// with two big buttons you slap with either hand: Resume, and Back to the campfire. The night is
// paused while it's open.
import * as THREE from 'three';
import { textPanel } from './levels/common.js';

const _inv = new THREE.Matrix4();
const _p = new THREE.Vector3();

export class VRMenu {
  constructor(ctx) {
    this.ctx = ctx;
    this.isOpen = false;
    this.group = new THREE.Group();
    this.group.visible = false;
    ctx.scene.add(this.group);

    const board = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.48, 0.02),
      new THREE.MeshBasicMaterial({ color: 0x14110e, transparent: true, opacity: 0.94, fog: false }));
    this.group.add(board);
    this.title = textPanel(0.58, 0.1, { px: 512, bg: null, font: '46px Georgia, serif' });
    this.title.position.set(0, 0.165, 0.012);
    this.title.material.fog = false;
    this.group.add(this.title);
    this.buttons = [];
    this._button('Resume', 0.035, () => this.close());
    this._button('Back to the campfire', -0.13, () => { this.close(); ctx.backToCampfire(); });
  }

  _button(label, y, action) {
    const mat = new THREE.MeshBasicMaterial({ color: 0x3b2b1d, fog: false });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.12, 0.04), mat);
    mesh.position.set(0, y, 0.03);
    const text = textPanel(0.5, 0.11, { px: 512, bg: null, font: 'bold 42px system-ui, sans-serif' });
    text.position.z = 0.021;
    text.material.fog = false;
    text.set([label]);
    mesh.add(text);
    this.group.add(mesh);
    this.buttons.push({ mesh, mat, action, half: new THREE.Vector3(0.26, 0.06, 0.02), flash: 0, inside: {} });
  }

  toggle() { if (this.isOpen) this.close(); else this.open(); }

  open() {
    const p = this.ctx.player;
    if (!this.ctx.renderer.xr.isPresenting) return;
    const fwd = p.headDir.clone().setY(0);
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    this.group.position.copy(p.headPos).addScaledVector(fwd, 0.48).add(_p.set(0, -0.32, 0));
    this.group.lookAt(p.headPos); // its face (+Z) toward you, tilted up
    this.group.updateMatrixWorld(true);
    const lines = this.ctx.level?.statusLines?.() || [];
    this.title.set([this.ctx.level?.isLobby ? 'Paused' : `Paused · ${lines[0] || ''}`]);
    // A hand already inside a button when the menu opens doesn't press it.
    for (const b of this.buttons) for (const h of p.hands) b.inside[h.name] = this._inside(b, h.position);
    this.group.visible = true;
    this.isOpen = true;
    p.setFrozen(true);
    this.ctx.sfx.play('grab', this.group.position);
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.group.visible = false;
    this.ctx.player.setFrozen(false);
  }

  _inside(b, pos) {
    _inv.copy(b.mesh.matrixWorld).invert();
    _p.copy(pos).applyMatrix4(_inv);
    const r = 0.04; // about a palm
    return Math.abs(_p.x) < b.half.x + r && Math.abs(_p.y) < b.half.y + r && Math.abs(_p.z) < b.half.z + r;
  }

  update(dt) {
    if (!this.isOpen) return;
    if (!this.ctx.renderer.xr.isPresenting) { this.close(); return; }
    const p = this.ctx.player;
    let pressed = null;
    for (const b of this.buttons) {
      b.flash = Math.max(0, b.flash - dt);
      for (const h of p.hands) {
        const inside = this._inside(b, h.position);
        if (inside && !b.inside[h.name]) { b.flash = 0.25; p.buzz(h, 0.7, 40); pressed = b; }
        b.inside[h.name] = inside;
      }
      b.mat.color.setHex(b.flash > 0 || Object.values(b.inside).some(Boolean) ? 0x8a5a2a : 0x3b2b1d);
    }
    if (pressed) {
      this.ctx.sfx.play('board_place', pressed.mesh.getWorldPosition(_p), { volume: 0.6 });
      pressed.action();
    }
  }
}
