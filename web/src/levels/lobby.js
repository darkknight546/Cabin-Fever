// The main area: a bright white grid where you warm up your arms before a match.
// Slap one of the two big buttons to head out to the cabin.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { Level, gridTexture, textPanel } from './common.js';
import { BoxCollider } from '../collision.js';

export class LobbyLevel extends Level {
  constructor(ctx) {
    super(ctx.world, ctx.scene);
    this.ctx = ctx;
    this.items = [];
    this.spawn = new THREE.Vector3(0, 0, 0);

    const grid = PS1.material({ map: gridTexture() });
    grid.map.repeat.set(40, 40);
    const block = PS1.material({ color: 0xdcdcdc });
    const dark = PS1.material({ color: 0x3a3d44 });

    // Lights and sky.
    ctx.scene.background.setHex(0xd9dde3);
    ctx.scene.fog.color.setHex(0xd9dde3);
    ctx.scene.fog.near = 25; ctx.scene.fog.far = 70;
    ctx.torch.intensity = 0;
    const hemi = new THREE.HemisphereLight(0xffffff, 0x9a9a9a, 1.6);
    const sun = new THREE.DirectionalLight(0xffffff, 1.2); sun.position.set(-6, 10, 4);
    this.group.add(hemi, sun);

    // Floor: a 40 m square platform.
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40, 40, 40).rotateX(-Math.PI / 2), grid);
    this.group.add(floor);
    this.addCollider(new BoxCollider(new THREE.Vector3(0, -0.5, 0), new THREE.Vector3(20, 0.5, 20)));

    // Practice course straight ahead.
    this.box({ pos: [0, 0.25, -4], size: [2, 0.5, 1.5], mat: block });
    this.box({ pos: [0, 0.5, -6], size: [2, 1, 1.5], mat: block });
    this.box({ pos: [0, 1, -8], size: [2, 2, 1.5], mat: block });
    this.box({ pos: [0, 2, -12], size: [6, 4, 1], mat: block });
    this.box({ pos: [0, 3.9, -14], size: [6, 0.2, 3], mat: block });
    for (let i = 0; i < 4; i++) {
      this.box({ pos: [i % 2 ? 5 : -5, 3, -3 - 5 * Math.floor(i / 2)], size: [0.6, 6, 0.6], mat: block });
    }
    this.box({ pos: [-9, 1, -8], size: [3, 0.3, 8], mat: block, rotX: -0.26 });
    // Low tunnel.
    this.box({ pos: [9, 1.2, -8], size: [3, 0.2, 6], mat: block });
    this.box({ pos: [7.6, 0.55, -8], size: [0.2, 1.1, 6], mat: block });
    this.box({ pos: [10.4, 0.55, -8], size: [0.2, 1.1, 6], mat: block });

    // Sign with how to play, behind you.
    const sign = textPanel(3.2, 1.9, { px: 640, bg: '#1d2027', fg: '#f2efe8', font: '26px system-ui, sans-serif' });
    sign.set([
      { text: 'CABIN FEVER', font: 'bold 64px system-ui, sans-serif' },
      'Move with your arms: push the ground, drag back to go forward.',
      'Let go mid-swing to jump. Grab walls and trees to climb.',
      'Squeeze grip to pick up boards and the hammer.',
      'Hold a board over a window or door and let go to place it,',
      'then hit it twice with the hammer to nail it.',
      'Put a hand on a door to hold it shut. Survive until sunrise.',
    ]);
    sign.position.set(0, 1.6, 4.5);
    sign.rotation.y = Math.PI;
    this.group.add(sign);
    this.box({ pos: [0, 0.4, 4.55], size: [0.15, 0.8, 0.1], mat: dark, collide: false });

    // Start buttons, to your left and right.
    this.buttons = [
      this._button(-2.4, 1.0, 'FULL NIGHT', 'about 8 minutes', 0x9a2a20),
      this._button(2.4, 0.5, 'SHORT NIGHT', 'about 4 minutes', 0x2a5a8a),
    ];
    this.cooldown = 1.5; // don't start a match by accident while arriving
    ctx.sfx.loop('music', 0.3, 3);
    ctx.sfx.only(['music'], 2);
  }

  _button(x, lengthScale, title, sub, color) {
    const mat = PS1.material({ color, emissive: color, emissiveIntensity: 0.25 });
    const post = this.box({ pos: [x, 0.45, 1.5], size: [0.5, 0.9, 0.5], mat: PS1.material({ color: 0x3a3d44 }) });
    const pad = this.box({ pos: [x, 0.95, 1.5], size: [0.45, 0.1, 0.45], mat, owner: 'start' });
    pad.userData.collider.lengthScale = lengthScale;
    const label = textPanel(1.1, 0.45, { px: 320, bg: '#1d2027' });
    label.set([{ text: title, font: 'bold 44px system-ui, sans-serif' }, sub]);
    label.position.set(x, 1.55, 1.5);
    label.rotation.y = Math.PI; // facing spawn... (spawn looks -Z by default, so labels face +Z)
    label.rotation.y = 0;
    this.group.add(label);
    return { pad, lengthScale, x };
  }

  desktopUse(player) {
    for (const b of this.buttons) {
      if (player.headPos.distanceTo(b.pad.position) < 2) { this.ctx.startMatch(b.lengthScale); return; }
    }
  }

  onRelease(item, velocity) { item.velocity.copy(velocity); item.resting = false; }

  update(dt) {
    this.cooldown -= dt;
    if (this.cooldown > 0) return;
    for (const h of this.ctx.player.hands) {
      const c = h.collider;
      if (c?.owner === 'start' && h.touchedThisFrame) {
        this.ctx.player.buzz(h, 1, 150);
        this.ctx.startMatch(c.lengthScale);
        this.cooldown = 5;
        return;
      }
    }
  }

  statusLines() { return ['Main area', 'Slap a button', 'to start a night']; }
}
