// Compact encodings for network messages. Plain logic, no three.js, so it can be tested on
// its own and works with any transport (WebRTC data channels or Claude's room).
//
// Everything is sent as small JSON: positions in millimetres and quaternions times 10000,
// rounded to integers. A player's pose is about 200 bytes; the host's world snapshot about 1 KB.

import { MOODS } from './tone.js';

export const MM = 1000;   // metres -> millimetres
export const QS = 10000;  // quaternion component scale

const r = Math.round;

/** [x, y, z] in metres -> [mm, mm, mm] */
export const packV = (v) => [r(v.x * MM), r(v.y * MM), r(v.z * MM)];
/** [mm, mm, mm] -> {x, y, z} in metres (into `out` if given) */
export function unpackV(a, out = {}, i = 0) {
  out.x = a[i] / MM; out.y = a[i + 1] / MM; out.z = a[i + 2] / MM;
  return out;
}
export const packQ = (q) => [r(q.x * QS), r(q.y * QS), r(q.z * QS), r(q.w * QS)];
export function unpackQ(a, out = {}, i = 0) {
  let x = a[i] / QS, y = a[i + 1] / QS, z = a[i + 2] / QS, w = a[i + 3] / QS;
  const n = Math.hypot(x, y, z, w) || 1;
  out.x = x / n; out.y = y / n; out.z = z / n; out.w = w / n;
  return out;
}
/** Position and rotation together: 7 integers. */
export const packPQ = (p, q) => [...packV(p), ...packQ(q)];
export function unpackPQ(a, i = 0) {
  return { pos: unpackV(a, {}, i), quat: unpackQ(a, {}, i + 3) };
}

const clamp01 = (v) => Math.min(1, Math.max(0, v || 0));
const MAX_PUSH = 2.6; // both hands of one player on a door (SHOVE in levels/cabin.js)
const FARTHEST = 4;   // that any of the cabin's workings go (radians, or metres)

// ---------- player pose ----------

/**
 * A player's pose for one moment.
 * @param {object} p {t, lv: level key, head: {pos, quat}, left/right: {pos, quat, grip, trigger},
 *                    voice: 0..1, mood: one of MOODS (tone.js), strength: 0..1, tone: -1..1, vr: bool, held: [{i, a, pos, quat}], doors: [[entranceId, push]], torch: 0..1, lever: 0..1, workings: [[index, how far]], rods: [{rod, on, up, flying, x, y, z, strain, fish}]}
 *   held: items in their hands: item index, anchor (0 left hand, 1 right hand, 2 head) and
 *   the item's position and rotation relative to that anchor, so it moves exactly with it.
 *   doors: the ones they're pushing shut, and how hard. torch: how much is left in their own flashlight.
 *   lever: how far down they have the one on the generator. workings: how far they have moved what else there is to
 *   work by hand (level.workings: the stove's door, the freezer's lid...), while they're moving it.
 *   rods: the fishing rods in their hands with a line out (`mine` in game/rod.js): which one, whether something is on it, and
 *   up out of the water, or it's flying still, where the end of the line is, what pull there's on that (0..1), and which item is on it.
 */
export function packPose(p) {
  const hand = (h) => [...packPQ(h.pos, h.quat), r(clamp01(h.grip) * 100), r(clamp01(h.trigger) * 100)];
  const out = {
    t: r(p.t),
    lv: p.lv,
    h: packPQ(p.head.pos, p.head.quat),
    L: hand(p.left),
    R: hand(p.right),
    v: r(clamp01(p.voice) * 100),
  };
  const mood = Math.max(0, MOODS.indexOf(p.mood)), tone = r(Math.max(-1, Math.min(1, p.tone || 0)) * 100);
  if (mood || tone) out.x = [mood, r(clamp01(p.strength) * 100), tone];
  if (p.vr) out.vr = 1;
  if (p.held?.length) out.hi = p.held.map(it => [it.i, it.a | 0, ...packPQ(it.pos, it.quat)]);
  if (p.doors?.length) out.d = p.doors.map(([id, push]) => [id, r(push * 100)]);
  if (p.torch > 0) out.f = r(clamp01(p.torch) * 100);
  if (p.lever > 0) out.g = r(clamp01(p.lever) * 100);
  if (p.workings?.length) out.w = p.workings.map(([i, far]) => [i, r(far * 100)]);
  if (p.rods?.length) out.r = p.rods.map(o => [o.rod, (o.on ? 1 : 0) | (o.up ? 2 : 0) | (o.flying ? 4 : 0), ...packV(o), r(clamp01(o.strain) * 100), o.fish]);
  return out;
}

export function unpackPose(o) {
  if (!o || !Array.isArray(o.h) || !Array.isArray(o.L) || !Array.isArray(o.R)) return null;
  const hand = (a) => ({ ...unpackPQ(a), grip: (a[7] || 0) / 100, trigger: (a[8] || 0) / 100 });
  const x = Array.isArray(o.x) ? o.x : [];
  return {
    t: +o.t || 0,
    lv: typeof o.lv === 'string' ? o.lv : '',
    head: unpackPQ(o.h),
    left: hand(o.L),
    right: hand(o.R),
    voice: (o.v || 0) / 100,
    mood: MOODS[x[0]] ?? MOODS[0],
    strength: clamp01(x[1] / 100),
    tone: Math.max(-1, Math.min(1, x[2] / 100 || 0)),
    vr: !!o.vr,
    held: Array.isArray(o.hi) ? o.hi.filter(a => Array.isArray(a) && a.length >= 9)
      .map(a => ({ i: a[0] | 0, a: a[1] | 0, ...unpackPQ(a, 2) })) : [],
    doors: Array.isArray(o.d) ? o.d.filter(d => Array.isArray(d) && typeof d[0] === 'string').slice(0, 4)
      .map(([id, push]) => [id, Math.min(MAX_PUSH, Math.max(0, push / 100 || 0))]) : [],
    torch: clamp01(o.f / 100),
    lever: clamp01(o.g / 100),
    workings: Array.isArray(o.w) ? o.w.filter(w => Array.isArray(w) && Number.isInteger(w[0]) && Number.isFinite(w[1])).slice(0, 8)
      .map(([i, far]) => [i, Math.min(FARTHEST, Math.max(0, far / 100))]) : [],
    rods: Array.isArray(o.r) ? o.r.filter(a => Array.isArray(a) && a.length >= 7 && a.every(Number.isFinite)).slice(0, 2)
      .map(([rod, is, x, y, z, strain, fish]) => ({ rod, on: !!(is & 1), up: !!(is & 2), flying: !!(is & 4), ...unpackV([x, y, z]), strain: clamp01(strain / 100), fish })) : [],
  };
}

// ---------- level key ----------

/** Which level a player is in: kind plus the host's level counter, e.g. "cabin:3". */
export const levelKey = (kind, epoch) => `${kind}:${epoch}`;
export function parseLevelKey(k) {
  const [kind, e] = String(k || '').split(':');
  return { kind: kind || '', epoch: +e || 0 };
}

// ---------- room codes ----------

// Room codes are 4 digits: quick to read out over voice and to slap in on the keypad at the
// campfire (the store version of the game has no 2D menu to type into).
export const CODE_LENGTH = 4;
export function randomRoomCode(rng = Math.random) {
  return String(1000 + Math.floor(rng() * 9000)); // never starts with 0
}
/** Normalise what someone typed: digits only, exactly CODE_LENGTH long, or '' if not valid. */
export function cleanRoomCode(s) {
  const c = String(s ?? '').replace(/\D/g, '');
  return c.length === CODE_LENGTH ? c : '';
}
