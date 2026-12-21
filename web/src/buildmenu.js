// The build menu: press B on the right controller. A small board opens in front of you, a
// little to the right, listing what you can make or take out; touch an option with either hand
// to get it. For now there's only the hammer, which goes straight into your right hand (or your
// left, if the right one is full). The night goes on while it's open. B again, or walking away
// from it, puts it away.
import * as THREE from 'three';
import { textPanel } from './levels/common.js';

const _inv = new THREE.Matrix4();
const _p = new THREE.Vector3();
const IDLE = 0x3b2b1d, LIT = 0x8a5a2a, OFF = 0x221a14;

/** A little hammer drawn on an option, so it reads without the words. */
function hammerIcon() {
  const g = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.007, 0.075, 6), new THREE.MeshBasicMaterial({ color: 0x9a7650, fog: false }));
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.014, 0.014), new THREE.MeshBasicMaterial({ color: 0x8e9196, fog: false }));
  head.position.y = 0.036;
  g.add(handle, head);
  g.rotation.z = -0.5;
  return g;
}

export class BuildMenu {
  constructor(ctx) {
    this.ctx = ctx;
    this.isOpen = false;
    this.group = new THREE.Group();
    this.group.visible = false;
    ctx.scene.add(this.group);

    this.board = new THREE.Mesh(new THREE.BoxGeometry(0.44, 1, 0.02), new THREE.MeshBasicMaterial({ color: 0x14110e, fog: false }));
    this.group.add(this.board);
    this.title = textPanel(0.42, 0.075, { px: 448, bg: null, font: '40px Georgia, serif' });
    this.title.material.fog = false;
    this.title.set(['Build']);
    this.group.add(this.title);
    this.foot = textPanel(0.42, 0.045, { px: 448, bg: null, fg: '#a89a84', font: '26px system-ui, sans-serif' });
    this.foot.material.fog = false;
    this.foot.set(['B to put this away']);
    this.group.add(this.foot);
    this.buttons = [];
  }

  /** One option: a button with an icon and a label; touch it to choose it. */
  _button(opt) {
    const mat = new THREE.MeshBasicMaterial({ color: opt.disabled ? OFF : IDLE, fog: false });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.1, 0.04), mat);
    const text = textPanel(0.29, 0.09, { px: 384, bg: null, fg: opt.disabled ? '#8a7f70' : '#e8e6df', font: 'bold 34px system-ui, sans-serif' });
    text.material.fog = false;
    text.position.set(0.035, 0, 0.021);
    text.set(opt.note ? [opt.label, { text: opt.note, font: '24px system-ui, sans-serif' }] : [opt.label]);
    mesh.add(text);
    if (opt.id === 'hammer') {
      const icon = hammerIcon();
      icon.position.set(-0.145, 0, 0.03);
      mesh.add(icon);
    }
    this.group.add(mesh);
    return { mesh, mat, text, opt, half: new THREE.Vector3(0.19, 0.05, 0.02), flash: 0, inside: {} };
  }

  /** What this place offers. Nothing to build here: the hammer is shown, waiting at the cabin. */
  _options() {
    const level = this.ctx.level;
    const opts = level?.buildOptions?.() || [];
    return opts.length ? opts : [{ id: 'hammer', label: 'Hammer', note: 'at the cabin', disabled: true }];
  }

  _layout() {
    for (const b of this.buttons) { this.group.remove(b.mesh); b.mesh.traverse(o => { o.geometry?.dispose(); }); }
    this.buttons = this._options().map(o => this._button(o));
    const gap = 0.125;
    const height = 0.16 + this.buttons.length * gap;
    this.board.scale.y = height;
    const top = height / 2;
    this.title.position.set(0, top - 0.05, 0.012);
    this.buttons.forEach((b, i) => b.mesh.position.set(0, top - 0.155 - i * gap, 0.03));
    this.foot.position.set(0, -top + 0.03, 0.012);
  }

  toggle() { if (this.isOpen) this.close(); else this.open(); }

  open() {
    const p = this.ctx.player;
    if (!this.ctx.renderer.xr.isPresenting) return;
    this._layout();
    const fwd = p.headDir.clone().setY(0);
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    this.group.position.copy(p.headPos).addScaledVector(fwd, 0.45).addScaledVector(right, 0.12).add(_p.set(0, -0.32, 0));
    this.group.lookAt(p.headPos); // its face (+Z) toward you
    this.group.updateMatrixWorld(true);
    // A hand already inside a button when the menu opens doesn't press it.
    for (const b of this.buttons) for (const h of p.hands) b.inside[h.name] = this._inside(b, h.position);
    this.group.visible = true;
    this.isOpen = true;
    this.ctx.sfx.play('grab', this.group.position);
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.group.visible = false;
  }

  _inside(b, pos) {
    _inv.copy(b.mesh.matrixWorld).invert();
    _p.copy(pos).applyMatrix4(_inv);
    const r = 0.04; // about a palm
    return Math.abs(_p.x) < b.half.x + r && Math.abs(_p.y) < b.half.y + r && Math.abs(_p.z) < b.half.z + r;
  }

  update(dt) {
    if (!this.isOpen) return;
    const p = this.ctx.player;
    if (!this.ctx.renderer.xr.isPresenting || p.headPos.distanceTo(this.group.position) > 1.6) { this.close(); return; }
    let pressed = null, by = null;
    for (const b of this.buttons) {
      b.flash = Math.max(0, b.flash - dt);
      for (const h of p.hands) {
        const inside = this._inside(b, h.position);
        if (inside && !b.inside[h.name]) { b.flash = 0.25; p.buzz(h, 0.7, 40); pressed = b; by = h; }
        b.inside[h.name] = inside;
      }
      if (!b.opt.disabled) b.mat.color.setHex(b.flash > 0 || Object.values(b.inside).some(Boolean) ? LIT : IDLE);
    }
    if (!pressed) return;
    if (pressed.opt.disabled) { p.buzz(by, 0.2, 20); return; }
    // Into the right hand (B is on the right controller) unless that's the one that touched it
    // while holding something; the player decides which hand is free.
    if (this.ctx.level?.equip?.(pressed.opt.id, 'right')) this.close();
  }
}
