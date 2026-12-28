// The other players: their cloaked figures, heads and hands, drawn slightly in the past so
// they move smoothly between network updates, and their voices placed at their heads. Someone who's
// dead until morning can't be seen or heard by anyone alive. The dead do see each other, crosses for
// eyes, and can talk among themselves wherever they are.
import * as THREE from 'three';
import { unpackPose } from './codec.js';
import { ClockSync, SampleBuffer, lerpV, slerpQ, lerp } from './interp.js';
import { PlayerAvatar } from '../avatar.js';
import { wallBetween } from './occlusion.js';

const DELAY_MS = 110;      // draw others this far in the past (two updates at 20 per second)
const HIDE_AFTER_MS = 3000; // no updates for this long: they've frozen or dropped, hide them
const LINGERS = 1.6;       // seconds you still see somebody where a monster has got them, crosses for eyes
const BESIDE = 2;          // metres: no further off than this one of the dead sounds to another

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
    mood: b.mood, strength: lerp(a.strength, b.strength, k), tone: lerp(a.tone, b.tone, k),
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
    this.dead = 0;         // seconds since a monster got them (0: alive)
  }
  get level() { return this.latest?.lv || ''; }
}

export class RemotePlayers {
  /**
   * @param {object} ctx  the game
   * @param {object} opts {voice, now, Avatar: what to draw them with (the tests have nothing to draw)}
   */
  constructor(ctx, { voice = null, Avatar = PlayerAvatar, now = () => performance.now() } = {}) {
    this.ctx = ctx;
    this.voice = voice;
    this.Avatar = Avatar;
    this.now = now;
    this.players = new Map();
    this.group = new THREE.Group();
    this.group.name = 'remote-players';
    ctx.scene.add(this.group);
    this._occludeTimer = 0;
  }

  get(id) { return this.players.get(id); }
  all() { return [...this.players.values()]; }

  ensure(id, name = '') {
    let p = this.players.get(id);
    if (!p) {
      p = new RemotePlayer(id, name, new this.Avatar(this.group));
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

  /** Whose figure something this big (a hammer's head) touched on its way from one point to another: their id, or null. */
  touchedBy(from, to, size) {
    for (const p of this.players.values()) if (p.present && !p.dead && p.avatar.hitTest(from, to, size)) return p.id;
    return null;
  }

  /**
   * @param {number} dt
   * @param {string} myLevel  level key of the local player; others elsewhere are hidden and muted
   * @param {Set} [out]  the ids of those who are dead until morning (you too, perhaps)
   */
  update(dt, myLevel, out = null) {
    const t = this.now(), gone = !!out?.has(this.ctx.player?.id);
    this._occludeTimer -= dt;
    const checkWalls = this._occludeTimer <= 0;
    if (checkWalls) this._occludeTimer = 0.15;
    const me = this.ctx.player?.headPos;

    for (const p of this.players.values()) {
      const fresh = t - p.lastHeard < HIDE_AFTER_MS;
      p.present = fresh && !!p.latest && p.latest.lv === myLevel;
      p.dead = out?.has(p.id) ? p.dead + dt : 0;
      p.avatar.dead = p.dead > 0;
      p.avatar.visible = p.present && (p.dead < LINGERS || gone);
      this.voice?.setCopied(p.id, !p.dead);
      if (!p.present || (p.dead && !gone)) this.voice?.setPeerAudible(p.id, false);
      if (!p.present) continue;

      const at = p.clock.offset === null ? p.latest.t : t - p.clock.offset - DELAY_MS;
      const br = p.buf.bracket(at);
      if (!br) continue;
      const pose = br.k > 0 && br.a !== br.b ? blendPose(br.a, br.b, br.k) : br.a;
      p.pose = pose;
      p.headPos.copy(pose.head.pos);
      p.headQuat.copy(pose.head.quat);
      p.headDir.set(0, 0, -1).applyQuaternion(p.headQuat);
      if (!p.dead || (gone && p.dead >= LINGERS)) p.avatar.setPose(pose); // (they walk on, but not their body: only the dead see where they've got to)
      const { mood, strength, tone } = pose;
      p.avatar.setVoice({ level: Math.max(pose.voice || 0, this.voice?.level(p.id) || 0), mood, strength, tone });
      p.avatar.update(dt);

      if (this.voice && me && (!p.dead || gone)) {
        const mouth = _a.copy(p.headPos).addScaledVector(p.headDir, 0.08);
        if (p.dead) { // neither walls nor distance between you
          const far = me.distanceTo(mouth), near = Math.min(far, BESIDE);
          this.voice.setPeerPosition(p.id, mouth.sub(me).multiplyScalar(near / (far || 1)).add(me), false, near);
          continue;
        }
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
