// The in-headset menu: press Y on the left controller. It opens in front of you at chest height
// with what to do about now written at the top (nothing out there tells you), and under it
// big buttons you slap with either hand: Resume, your mic and how loud other players'
// voices are (when voice chat is available), one to hold down if you're stuck (unstuck.js), and Back to
// the campfire. Playing alone, the night is paused while it's open (but not while you hold that one);
// with others in the room it goes on without you, and leaving the night takes everyone back to camp (the
// night is shared), so the button says so.
import * as THREE from 'three';
import { textPanel, wrapped } from './levels/common.js';
import { HOLD } from './unstuck.js';

const _inv = new THREE.Matrix4();
const _p = new THREE.Vector3();
const IDLE = 0x3b2b1d, LIT = 0x8a5a2a;
const PALM = 0.04, DRIFT = 0.13; // metres a hand can be off a button and still be on it, and once it's holding one down
const LINE = 0.032;              // how high a line of that writing at the top is

export class VRMenu {
  /** unstuck: what the button to hold down is for (unstuck.js) */
  constructor(ctx, unstuck) {
    this.ctx = ctx;
    this.unstuck = unstuck;
    this.isOpen = false;
    this.group = new THREE.Group();
    this.group.visible = false;
    ctx.scene.add(this.group);

    this.board = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1, 0.02), new THREE.MeshBasicMaterial({ color: 0x14110e, fog: false }));
    this.group.add(this.board);
    this.title = textPanel(0.56, 0.09, { px: 512, bg: null, font: '46px Georgia, serif' });
    this.hint = textPanel(0.56, 3.5 * LINE, { px: 640, bg: null, fg: '#d8c8a8', font: '25px system-ui, sans-serif', line: LINE });
    this.title.material.fog = this.hint.material.fog = false;
    this.group.add(this.title, this.hint);
    this.buttons = [];
    this.resume = this._button('Resume', () => this.close());
    this.mic = this._button('Turn on voice chat', () => this._toggleMic());
    this.voices = this._button('Voices: normal', () => this._nextVoices());
    this.stuck = this._button('Stuck? Hold this');
    // How far you've got with that: it fills up from the left.
    this.bar = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.105).translate(0.5, 0, 0), new THREE.MeshBasicMaterial({ color: LIT, fog: false }));
    this.bar.position.set(-0.25, 0, 0.0204);
    this.stuck.mesh.add(this.bar);
    this.back = this._button('Back to the campfire', () => { this.close(); ctx.backToCampfire(); });
  }

  _button(label, action = () => {}) {
    const mat = new THREE.MeshBasicMaterial({ color: IDLE, fog: false });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.105, 0.04), mat);
    const text = textPanel(0.48, 0.095, { px: 512, bg: null, font: 'bold 42px system-ui, sans-serif' });
    text.position.z = 0.021;
    text.material.fog = false;
    text.set([label]);
    mesh.add(text);
    this.group.add(mesh);
    const b = { mesh, mat, text, label, action, half: new THREE.Vector3(0.25, 0.0525, 0.02), flash: 0, inside: {} };
    this.buttons.push(b);
    return b;
  }

  _label(b, label) {
    if (b.label === label) return;
    b.label = label;
    b.text.set([label]);
  }

  /** Voice chat (src/net/): only on the game's website, where it can reach other players. */
  get _voice() {
    const mp = this.ctx.multiplayer;
    return mp?.available ? mp : null;
  }

  _toggleMic() {
    const mp = this._voice;
    if (!mp) return;
    mp.toggleMic().then(() => this._label(this.mic, mp.micText()));
    this._label(this.mic, mp.micText());
  }

  /** Louder or quieter voices (the headset's own volume buttons can stop working in VR during voice chat). */
  _nextVoices() {
    const mp = this._voice;
    if (mp) this._label(this.voices, mp.nextVoiceVolume());
  }

  /** Is the one for being stuck being held down? */
  get holding() { return this.isOpen && this.unstuck.holding; }

  /** Others are in the room with you right now. */
  get _together() { return (this.ctx.multiplayer?.session?.peerCount || 0) > 0; }

  /** Stack the buttons that apply under the title and that many lines, and size the board to fit. */
  _layout(lines) {
    this._label(this.back, this._together && !this.ctx.level?.isLobby ? 'Everyone back to camp' : 'Back to the campfire');
    const { offered } = this.unstuck;
    const shown = [this.resume, ...(this._voice ? [this.mic, this.voices] : []), ...(offered ? [this.stuck] : []), this.back];
    this.mic.mesh.visible = this.voices.mesh.visible = !!this._voice;
    this.stuck.mesh.visible = offered;
    const gap = 0.14, says = lines ? lines * LINE + 0.015 : 0;
    const height = 0.12 + says + shown.length * gap;
    this.board.scale.y = height;
    const top = height / 2;
    this.title.position.set(0, top - 0.065, 0.012);
    this.hint.position.set(0, top - 0.097 - says / 2, 0.012);
    shown.forEach((b, i) => b.mesh.position.set(0, top - 0.17 - says - i * gap, 0.03));
    if (this._voice) {
      this._label(this.mic, this._voice.micText());
      this._label(this.voices, this._voice.voiceVolumeText());
    }
  }

  toggle() { if (this.isOpen) this.close(); else this.open(); }

  open() {
    const p = this.ctx.player;
    if (!this.ctx.renderer.xr.isPresenting) return;
    this.unstuck.reset();
    const [now, , todo] = this.ctx.level?.statusLines?.() ?? [], lines = todo ? wrapped(todo, 48) : [];
    const word = this._together ? 'Menu' : 'Paused';
    this.title.set([this.ctx.level?.isLobby || !now ? word : `${word} · ${now}`]);
    this.hint.set(lines);
    this.hint.visible = lines.length > 0;
    this._layout(lines.length);
    const fwd = p.headDir.clone().setY(0);
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    this.group.position.copy(p.headPos).addScaledVector(fwd, 0.48).add(_p.set(0, -0.3, 0));
    this.group.lookAt(p.headPos); // its face (+Z) toward you, tilted up
    this.group.updateMatrixWorld(true);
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
    this.unstuck.reset();
    this.ctx.player.setFrozen(false);
  }

  _inside(b, pos, r = PALM) {
    if (!b.mesh.visible) return false;
    _inv.copy(b.mesh.matrixWorld).invert();
    _p.copy(pos).applyMatrix4(_inv);
    return Math.abs(_p.x) < b.half.x + r && Math.abs(_p.y) < b.half.y + r && Math.abs(_p.z) < b.half.z + r;
  }

  update(dt) {
    if (!this.isOpen) return;
    if (!this.ctx.renderer.xr.isPresenting) { this.close(); return; }
    const p = this.ctx.player, { holding } = this; // (then a hand that strays doesn't press anything else)
    let pressed = null;
    for (const b of this.buttons) {
      b.flash = Math.max(0, b.flash - dt);
      for (const h of p.hands) {
        const inside = this._inside(b, h.position);
        if (inside && !b.inside[h.name] && !holding) { b.flash = 0.25; p.buzz(h, 0.7, 40); pressed = b; }
        b.inside[h.name] = inside;
      }
      b.mat.color.setHex(b !== this.stuck && !holding && (b.flash > 0 || Object.values(b.inside).some(Boolean)) ? LIT : IDLE);
    }
    if (this._stuck(dt)) return;
    if (this._voice) this._label(this.mic, this._voice.micText()); // "Allow the mic..." -> "Mute mic"
    if (pressed) {
      this.ctx.sfx.play('grab', pressed.mesh.getWorldPosition(_p)); // a local-only sound: others don't hear your menu
      pressed.action();
    }
  }

  /** Your hand on the one for being stuck. True once that has taken you away. */
  _stuck(dt) {
    const { unstuck, stuck: b, bar } = this, p = this.ctx.player, was = Math.ceil(unstuck.left);
    const hand = p.hands.find((h) => this._inside(b, h.position, unstuck.holding ? DRIFT : PALM));
    if (unstuck.update(dt, !!hand)) { this.close(); return true; }
    const left = Math.ceil(unstuck.left);
    if (hand && left !== was) p.buzz(hand, 0.3, 30);
    this._label(b, unstuck.holding ? `Keep holding: ${left}` : 'Stuck? Hold this');
    bar.scale.x = Math.max(1e-3, 0.5 * (1 - unstuck.left / HOLD));
    return false;
  }
}
