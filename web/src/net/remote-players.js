// The other players: their cloaked figures, heads and hands, drawn slightly in the past so
// they move smoothly between network updates, and their voices placed at their heads.
import * as THREE from 'three';
import { unpackPose } from './codec.js';
import { ClockSync, SampleBuffer, lerpV, slerpQ, lerp } from './interp.js';
import { PlaceholderAvatar } from './placeholder-avatar.js';
import { wallBetween } from './occlusion.js';

const DELAY_MS = 110;      // draw others this far in the past (two updates at 20 per second)
const HIDE_AFTER_MS = 3000; // no updates for this long: they've frozen or dropped, hide them

const _a = new THREE.Vector3();

function blendPose(a, b, k) {
  const hand = (x, y) => ({
    pos: lerpV(x.pos, y.pos, k), quat: slerpQ(x.quat, y.quat, k),
    grip: lerp(x.grip, y.grip, k), trigger: lerp(x.trigger, y.trigger, k),
  });
  return {
    head: { pos: lerpV(a.head.pos, b.head.pos, k), quat: slerpQ(a.head.quat, b.head.quat, k) },
    left: hand(a.left, b.left),
    right: hand(a.right, b.right),
    voice: lerp(a.voice, b.voice, k),
  };
}

export class RemotePlayer {
  constructor(id, name, avatar) {
    this.id = id;
    this.name = name;
    this.avatar = avatar;
    this.clock = new ClockSync();
    this.buf = new SampleBuffer(30);
    this.latest = null;    // newest pose as sent (level, held items, doors)
    this.lastHeard = 0;
    this.pose = null;      // the smoothed pose drawn this frame
    this.headPos = new THREE.Vector3();
    this.headQuat = new THREE.Quaternion();
    this.headDir = new THREE.Vector3(0, 0, -1);
    this.present = false;  // in my level and recently heard from
  }
  get level() { return this.latest?.lv || ''; }
}

export class RemotePlayers {
  /**
   * @param {object} ctx  the game
   * @param {object} opts {voice, AvatarClass, now}
   */
  constructor(ctx, { voice = null, AvatarClass = null, now = () => performance.now() } = {}) {
    this.ctx = ctx;
    this.voice = voice;
    this.AvatarClass = AvatarClass || PlaceholderAvatar;
    this.now = now;
    this.players = new Map();
    this.group = new THREE.Group();
    this.group.name = 'remote-players';
    ctx.scene.add(this.group);
    this._occludeTimer = 0;
  }

  /** Swap in the real avatar once src/avatar.js has loaded. */
  setAvatarClass(Cls) {
    if (!Cls || Cls === this.AvatarClass) return;
    this.AvatarClass = Cls;
    for (const p of this.players.values()) {
      p.avatar.dispose();
      p.avatar = this._makeAvatar();
    }
  }

  _makeAvatar() {
    try { return new this.AvatarClass(this.group, { local: false }); }
    catch (err) { console.warn('[net] avatar failed, using the stand-in', err); return new PlaceholderAvatar(this.group, { local: false }); }
  }

  get(id) { return this.players.get(id); }
  all() { return [...this.players.values()]; }

  ensure(id, name = '') {
    let p = this.players.get(id);
    if (!p) {
      p = new RemotePlayer(id, name, this._makeAvatar());
      p.avatar.visible = false;
      this.players.set(id, p);
    }
    if (name) p.name = name;
    return p;
  }

  remove(id) {
    const p = this.players.get(id);
    if (!p) return;
    p.avatar.dispose();
    this.voice?.removePeer(id);
    this.players.delete(id);
  }

  /** A pose packet arrived. */
  onPose(id, packet) {
    const pose = unpackPose(packet);
    if (!pose) return;
    const p = this.ensure(id);
    const t = this.now();
    p.clock.note(pose.t, t);
    if (p.latest && pose.lv !== p.latest.lv) p.buf.clear(); // changed level: don't glide across
    p.buf.push(pose.t, pose);
    if (!p.latest || pose.t >= p.latest.t) p.latest = pose;
    p.lastHeard = t;
  }

  /**
   * Heads of the players in the same level as you, for the game's logic (who's looking at
   * the creature, who's near which window, who strayed into the woods).
   */
  heads() {
    const out = [];
    for (const p of this.players.values()) if (p.present) out.push({ id: p.id, pos: p.headPos, dir: p.headDir });
    return out;
  }

  /**
   * @param {number} dt
   * @param {string} myLevel  level key of the local player; others elsewhere are hidden and muted
   */
  update(dt, myLevel) {
    const t = this.now();
    this._occludeTimer -= dt;
    const checkWalls = this._occludeTimer <= 0;
    if (checkWalls) this._occludeTimer = 0.15;
    const me = this.ctx.player?.headPos;

    for (const p of this.players.values()) {
      const fresh = t - p.lastHeard < HIDE_AFTER_MS;
      p.present = fresh && !!p.latest && p.latest.lv === myLevel;
      p.avatar.visible = p.present;
      if (!p.present) { this.voice?.setPeerAudible(p.id, false); continue; }

      const at = p.clock.offset === null ? p.latest.t : t - p.clock.offset - DELAY_MS;
      const br = p.buf.bracket(at);
      if (!br) continue;
      const pose = br.k > 0 && br.a !== br.b ? blendPose(br.a, br.b, br.k) : br.a;
      p.pose = pose;
      p.headPos.copy(pose.head.pos);
      p.headQuat.copy(pose.head.quat);
      p.headDir.set(0, 0, -1).applyQuaternion(p.headQuat);
      p.avatar.setPose(pose);
      const level = Math.max(pose.voice || 0, this.voice?.level(p.id) || 0);
      p.avatar.setVoiceLevel(level);
      p.avatar.update(dt);

      if (this.voice && me) {
        const mouth = _a.copy(p.headPos).addScaledVector(p.headDir, 0.08);
        if (checkWalls) {
          // A wall between your head and theirs muffles them.
          p.dist = me.distanceTo(mouth);
          p.occluded = p.dist > 0.5 && wallBetween(this.ctx.world, me, mouth);
        }
        this.voice.setPeerPosition(p.id, mouth, !!p.occluded, p.dist ?? me.distanceTo(mouth));
      }
    }
  }

  dispose() {
    for (const id of [...this.players.keys()]) this.remove(id);
    this.ctx.scene.remove(this.group);
  }
}
