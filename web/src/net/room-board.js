// The room board at the camp. It shows your room code and who's here, and lets you join a
// friend's room, open a new one, turn your mic on and off and mute other players, all by
// slapping its keys in VR. (The store version of the game has no 2D menu.)
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { textPanel } from '../levels/common.js';
import { CODE_LENGTH } from './codec.js';

const COOLDOWN = 0.3; // seconds before the same key works again

let mats = null;
function materials() {
  if (mats) return mats;
  // No vertex wobble on the board (snapScale 0): it would push the keys through their labels.
  const m = (o) => PS1.material({ snapScale: 0, ...o });
  mats = {
    wood: m({ color: 0x5a4632 }),
    post: m({ color: 0x3a2d22 }),
    key: m({ color: 0xcfc6b4 }),
    lit: m({ color: 0xffd27a, emissive: 0xffb040, emissiveIntensity: 0.6 }),
    join: m({ color: 0x6f8f5a }),
    red: m({ color: 0x9a3a2a }),
  };
  return mats;
}

/** Where the board stands if the level doesn't say: beside the spawn point, facing it. */
function defaultSpot(level) {
  return (level.spawn || new THREE.Vector3()).clone().add(new THREE.Vector3(2.2, 0, -1.6));
}

export function addRoomBoard(level, mp) {
  return new RoomBoard(level, mp);
}

export class RoomBoard {
  constructor(level, mp) {
    const m = materials();
    this.level = level;
    this.mp = mp;
    this.typed = '';
    this.note = '';
    this.noteTime = 0;
    this.refreshTimer = 0;
    this.keys = [];

    // Stand it up facing the spawn point.
    const spot = level.roomBoardSpot?.clone?.() || defaultSpot(level);
    const look = (level.spawn || new THREE.Vector3()).clone().sub(spot);
    this.group = new THREE.Group();
    this.group.position.copy(spot).setY(spot.y || 0);
    this.group.rotation.y = Math.atan2(look.x, look.z); // the board's front (+Z) faces the spawn
    level.group.add(this.group);
    this.group.updateMatrixWorld(true);

    const box = (pos, size, mat, owner) => level.box({ parent: this.group, pos, size, mat, owner, seg: 1 });
    box([0, 0.38, -0.06], [0.1, 0.76, 0.1], m.post);
    box([0, 1.27, -0.05], [0.98, 1.06, 0.05], m.wood);

    this.display = textPanel(0.9, 0.36, { px: 512, bg: '#12100e', fg: '#efe7d6', font: '26px system-ui, sans-serif' });
    this.display.position.set(0, 1.6, -0.015);
    this.group.add(this.display);

    if (!mp.available) {
      // The preview inside Claude can't connect to other players: say where it can.
      this.display.set([
        { text: 'PLAY TOGETHER', font: 'bold 44px system-ui, sans-serif' },
        'Rooms and voice chat work on the',
        "game's own website:",
        { text: 'darkknight546.github.io/Cabin-Fever', font: 'bold 26px system-ui, sans-serif' },
      ]);
      return;
    }

    // Mute keys for up to three other players, under the display.
    this.muteKeys = [-0.3, 0, 0.3].map((x, i) => this._key(`mute${i}`, '', [x, 1.36], [0.28, 0.08], m.key, '20px'));
    // Number pad.
    const pad = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['⌫', '0', '']];
    pad.forEach((row, r) => row.forEach((label, c) => {
      if (!label) return;
      const id = label === '⌫' ? 'del' : label;
      this._key(id, label, [-0.36 + c * 0.16, 1.2 - r * 0.13], [0.14, 0.11], label === '⌫' ? m.red : m.key, 'bold 40px');
    }));
    this.joinKey = this._key('join', 'JOIN', [0.27, 1.2], [0.36, 0.11], m.join, 'bold 30px');
    this.newKey = this._key('new', 'NEW ROOM', [0.27, 1.07], [0.36, 0.11], m.key, 'bold 26px');
    this.micKey = this._key('mic', 'MIC', [0.27, 0.875], [0.36, 0.2], m.key, 'bold 26px');
    this._refresh();
  }

  _key(id, label, [x, y], [w, h], mat, font) {
    const owner = { roomKey: id, board: this };
    const d = 0.05;
    const mesh = this.level.box({ parent: this.group, pos: [x, y, d / 2 - 0.025], size: [w, h, d], mat, owner, seg: 1 });
    const face = textPanel(w * 0.95, h * 0.9, { px: Math.round(512 * w), bg: null, fg: '#1a1612', font: `${font} system-ui, sans-serif` });
    face.position.set(x, y, d + 0.003 - 0.025);
    this.group.add(face);
    if (label) face.set([label]);
    const key = { id, mesh, face, mat, base: mesh.position.z, faceBase: face.position.z, pressT: 0, cool: 0, collider: mesh.userData.collider };
    this.keys.push(key);
    return key;
  }

  /** Every frame while this level is up. */
  update(dt) {
    if (!this.mp.available) return;
    for (const h of this.mp.ctx.player.hands) {
      const o = h.collider?.owner;
      if (o?.board === this && h.touchedThisFrame) this._press(o.roomKey, h);
    }
    for (const k of this.keys) {
      k.cool = Math.max(0, k.cool - dt);
      if (k.pressT > 0) {
        k.pressT -= dt;
        if (k.pressT <= 0) k.mesh.material = k.mat;
      }
      const sink = k.pressT > 0 ? 0.015 : 0; // pushed in while pressed
      k.mesh.position.z = k.base - sink;
      k.face.position.z = k.faceBase - sink;
    }
    if (this.noteTime > 0) { this.noteTime -= dt; if (this.noteTime <= 0) this.note = ''; }
    this.refreshTimer -= dt;
    if (this.refreshTimer <= 0) { this.refreshTimer = 0.25; this._refresh(); }
  }

  _press(id, hand) {
    const k = this.keys.find(x => x.id === id);
    if (!k || k.cool > 0) return;
    k.cool = COOLDOWN;
    k.pressT = 0.15;
    k.mesh.material = materials().lit;
    this.mp.ctx.player.buzz(hand, 0.5, 40);
    const mp = this.mp;
    if (/^\d$/.test(id)) {
      if (this.typed.length < CODE_LENGTH) this.typed += id;
    } else if (id === 'del') {
      this.typed = this.typed.slice(0, -1);
    } else if (id === 'join') {
      if (this.typed.length === CODE_LENGTH) {
        if (this.typed === mp.session.room) this._say('You are already in that room.');
        else { mp.joinRoom(this.typed); this._say(`Joining room ${this.typed}...`); }
        this.typed = '';
      } else this._say(`Type a ${CODE_LENGTH}-digit room code first.`);
    } else if (id === 'new') {
      mp.newRoom();
      this.typed = '';
      this._say('Opening a new room...');
    } else if (id === 'mic') {
      mp.toggleMic().then(() => this._refresh());
    } else if (id.startsWith('mute')) {
      const p = this.players?.[+id.slice(4)];
      if (p) {
        mp.sync.setMuted(p.id, !mp.sync.muted.has(p.id));
        this._say(mp.sync.muted.has(p.id) ? `${p.name} is muted for you.` : `${p.name} is unmuted.`);
      }
    }
    this._refresh();
  }

  _say(text) { this.note = text; this.noteTime = 4; }

  _refresh() {
    if (!this.mp.available) return;
    const mp = this.mp;
    const s = mp.session;
    const online = s.state === 'online';
    this.players = online ? s.activePeers().slice(0, 3) : [];

    const lines = [{ text: s.room ? `ROOM ${s.room}` : 'NO ROOM', font: 'bold 54px system-ui, sans-serif' }];
    lines.push(mp.statusText());
    if (this.typed) lines.push({ text: `Join a friend: ${this.typed.padEnd(CODE_LENGTH, '_')}`, font: 'bold 30px system-ui, sans-serif' });
    else lines.push(this.note || "Friends join by typing this code. Or type theirs, then JOIN.");
    this.display.set(lines);

    this.muteKeys.forEach((k, i) => {
      const p = this.players[i];
      k.mesh.visible = k.face.visible = !!p;
      k.collider.enabled = !!p;
      if (p) k.face.set([mp.sync.muted.has(p.id) ? `${p.name}: muted` : `Mute ${p.name}`]);
    });
    const v = mp.voice;
    const mic = v.state === 'on' ? (v.muted ? 'MIC MUTED' : 'MIC ON') : v.state === 'asking' ? 'ASKING...' :
      v.state === 'blocked' ? 'MIC BLOCKED' : v.state === 'unsupported' ? 'NO MIC' : 'TURN ON MIC';
    this.micKey.face.set([mic]);
  }
}
