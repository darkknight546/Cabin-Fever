// The defeat screen. When something gets hold of you, everything goes dark and quiet, and a plain
// board hangs in front of you: how far you got, what it was, and two buttons to slap: try that night
// again, or go back to the campfire. Nothing jumps out. On a screen the page shows the same.
//
// The host's game says when the night is lost, so in a room everyone gets this together, and either
// button takes everyone along.
import * as THREE from 'three';
import { textPanel } from './levels/common.js';

const FADE = 0.9;      // seconds for the night to go dark
const IDLE = 0x33201a, LIT = 0x8a3a24;
const WIDTH = 0.66, HEIGHT = 0.52;
const _inv = new THREE.Matrix4(), _p = new THREE.Vector3(), _fwd = new THREE.Vector3();

export class DefeatScreen {
  constructor(ctx) {
    this.ctx = ctx;
    this.isOpen = false;
    this.wait = 0;       // seconds until the board shows
    this.group = new THREE.Group();
    this.group.visible = false;
    ctx.scene.add(this.group);
    this.group.add(new THREE.HemisphereLight(0xb8a8a0, 0x2a1a18, 1.1)); // just enough to see your hands by

    this.board = new THREE.Mesh(new THREE.BoxGeometry(WIDTH, HEIGHT, 0.02), new THREE.MeshBasicMaterial({ color: 0x0b0807, fog: false }));
    const edge = new THREE.Mesh(new THREE.BoxGeometry(WIDTH + 0.012, HEIGHT + 0.012, 0.016), new THREE.MeshBasicMaterial({ color: 0x3a120c, fog: false }));
    this.group.add(edge, this.board);
    const panel = (w, h, y, opts) => {
      const t = textPanel(w, h, { px: 640, bg: null, ...opts });
      t.material.fog = false;
      t.position.set(0, y, 0.013);
      this.group.add(t);
      return t;
    };
    this.title = panel(0.6, 0.12, 0.175, { fg: '#c8402c', font: 'bold 88px Georgia, serif' });
    this.title.set(['DEFEATED']);
    this.reason = panel(0.62, 0.1, 0.07, { fg: '#e4dccb', font: '30px Georgia, serif' });
    this.buttons = [
      this._button('', -0.055, () => this._again()),
      this._button('Back to the campfire', -0.18, () => this._camp()),
    ];

    this.page = document.getElementById('defeat');
    if (this.page) {
      this.page.querySelector('[data-again]').addEventListener('click', () => this._again());
      this.page.querySelector('[data-camp]').addEventListener('click', () => this._camp());
    }
  }

  _button(label, y, action) {
    const mat = new THREE.MeshBasicMaterial({ color: IDLE, fog: false });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.105, 0.04), mat);
    mesh.position.set(0, y, 0.03);
    const text = textPanel(0.5, 0.095, { px: 512, bg: null, font: 'bold 42px system-ui, sans-serif' });
    text.position.z = 0.021;
    text.material.fog = false;
    text.set([label]);
    mesh.add(text);
    this.group.add(mesh);
    return { mesh, mat, text, action, flash: 0, inside: {} };
  }

  // ---------- the buttons ----------

  /** The same night again, from its morning. */
  _again() {
    const c = this.ctx.level?.director?.clock;
    if (this.isOpen && c) this.ctx.startMatch(c.lengthScale, c.night);
  }

  _camp() { if (this.isOpen) this.ctx.goLobby(); }

  // ---------- opening and closing ----------

  _open(clock) {
    const { player, sfx, menu, buildMenu } = this.ctx;
    this.isOpen = true;
    this.wait = FADE;
    menu?.close();
    buildMenu?.close();
    player.setFrozen(true);
    player.bannerTime = 0;
    player.bannerPanel.material.opacity = 0;
    player.fadeTo(1, FADE);
    sfx.play('defeat', null, { volume: 0.7 });
    const night = `Night ${clock.night}, ${clock.phase.name.toLowerCase()}`, again = `Try night ${clock.night} again`;
    this.reason.set([clock.lostReason, { text: night, font: '26px system-ui, sans-serif' }]);
    this.buttons[0].text.set([again]);
    if (!this.page) return;
    this.page.querySelector('[data-reason]').textContent = clock.lostReason;
    this.page.querySelector('[data-night]').textContent = night;
    this.page.querySelector('[data-again]').textContent = again;
    document.body.classList.add('defeated');
  }

  /** It's gone dark: the board, and nothing else but your hands. */
  _show() {
    const { player, level, scene } = this.ctx;
    this.level = level;
    level.group.visible = false;
    scene.background = new THREE.Color(0x000000);
    scene.fog = new THREE.Fog(0x000000, 1, 30);
    this.ctx.torch.intensity = 0;
    _fwd.copy(player.headDir).setY(0);
    if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, -1);
    this.group.position.copy(player.headPos).addScaledVector(_fwd.normalize(), 0.52).add(_p.set(0, -0.12, 0));
    this.group.lookAt(player.headPos);
    this.group.updateMatrixWorld(true);
    // A hand already inside a button when the board appears doesn't press it.
    for (const b of this.buttons) for (const h of player.hands) b.inside[h.name] = this._inside(b, h.position);
    this.group.visible = this.ctx.renderer.xr.isPresenting;
    player.fadeTo(0, 0.5);
  }

  _close() {
    this.isOpen = false;
    this.group.visible = false;
    if (this.level) this.level.group.visible = true;
    this.level = null;
    this.ctx.player.setFrozen(false);
    document.body.classList.remove('defeated');
  }

  // ---------- every frame ----------

  _inside(b, pos) {
    _inv.copy(b.mesh.matrixWorld).invert();
    _p.copy(pos).applyMatrix4(_inv);
    const r = 0.04; // about a palm
    return Math.abs(_p.x) < 0.26 + r && Math.abs(_p.y) < 0.0525 + r && Math.abs(_p.z) < 0.02 + r;
  }

  update(dt) {
    const clock = this.ctx.level?.director?.clock, lost = clock?.state === 'lost';
    if (lost && !this.isOpen) this._open(clock);
    if (!this.isOpen) return;
    if (!lost || (this.level && this.level !== this.ctx.level)) { this._close(); return; }
    if (this.wait > 0) {
      this.wait -= dt;
      if (this.wait <= 0) this._show();
      return;
    }
    const { player, sfx } = this.ctx;
    this.group.visible = this.ctx.renderer.xr.isPresenting;
    if (!this.group.visible) return;
    let pressed = null;
    for (const b of this.buttons) {
      b.flash = Math.max(0, b.flash - dt);
      for (const h of player.hands) {
        const inside = this._inside(b, h.position);
        if (inside && !b.inside[h.name]) { b.flash = 0.25; player.buzz(h, 0.7, 40); pressed = b; }
        b.inside[h.name] = inside;
      }
      b.mat.color.setHex(b.flash > 0 || Object.values(b.inside).some(Boolean) ? LIT : IDLE);
    }
    if (pressed) {
      sfx.play('grab', pressed.mesh.getWorldPosition(_p).clone());
      pressed.action();
    }
  }
}
