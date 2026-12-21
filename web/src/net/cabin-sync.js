// The night in the cabin, shared. The host's game runs it (clock, creatures, boards, doors,
// power) and sends a snapshot ten times a second; everyone else's cabin mirrors it.
// The mirror still handles what your own hands do (holding, swinging and bolting a door,
// hammering, slapping the breaker) and asks the host to make it real.
import * as THREE from 'three';
import { BoxCollider } from '../collision.js';
import { MM, packV } from './codec.js';
import { SampleBuffer, lerpAngle } from './interp.js';
import { cleanNight } from '../game/round.js';

const SLOT_STATES = ['empty', 'loose', 'nailed'];
const CLOCK_STATES = ['running', 'won', 'lost'];
const ANIMS = ['Idle', 'Walk', 'Peek', 'Strike', 'Scream', 'ClimbIn', 'Lunge', 'Flinch', 'Stare'];
const CREATURE_STATES = ['away', 'sighting', 'sneak', 'approach', 'peek', 'attack', 'lurk', 'leave', 'inside',
  // the crawler's
  'emerge', 'chase', 'toWindow', 'claw', 'climbIn', 'hunt', 'toExit', 'flinch', 'retreat', 'lunge'];
const JUMP = 1; // metres: two snapshots this far apart are a jump (the end of a climb), not a glide
const PREDICT_MS = 900; // a slot you just changed yourself is left alone this long, until the host catches up
const r = Math.round;

const idx = (list, v) => Math.max(0, list.indexOf(v));
const _v = new THREE.Vector3();

// ---------- host: what to send ----------

/** Everything about the night that other players need, as compact JSON (about 600 bytes). */
export function cabinSnapshot(level) {
  const d = level.director;
  const c = d.clock;
  const t = d.teammate;
  return {
    c: [c.index, r(c.timeInPhase * 1000), idx(CLOCK_STATES, c.state), c.lostReason || '', c.night],
    p: [d.powerOn ? 1 : 0, r((d.flicker || 0) * 100), r(d.endTimer * 1000), r((d.sunriseT || 0) * 1000), r(d.time * 1000)],
    en: level.entrances.map(e => [
      r(e.model.openness * 1000), e.model.breached ? 1 : 0, e.model.climb | 0, r((e.door?.rattle || 0) * 1000),
      e.model.slots.map((s, i) => [idx(SLOT_STATES, s.state), s.nails | 0, s.hp | 0, e.boards[i] ? level.items.indexOf(e.boards[i]) : -1]),
      (e.model.locked ? 1 : 0) | (e.model.boltBroken ? 2 : 0),
    ]),
    cr: d.creatures.map(cr => [
      cr.root.visible ? 1 : 0, ...packV(cr.root.position), r(cr.root.rotation.y * 1000),
      idx(ANIMS, cr._wanted), idx(CREATURE_STATES, cr.state), cr.seq | 0,
    ]),
    tm: t ? [t.group.visible ? 1 : 0, ...packV(t.group.position), r(t.group.rotation.y * 1000)] : null,
  };
}

// ---------- everyone else: mirror it ----------

export class CabinMirror {
  /** @param {GameSync} sync  for the player, the host's clock, and sending requests */
  constructor(level, sync) {
    this.level = level;
    this.sync = sync;
    this.snap = null;
    this.creatureBufs = level.director.creatures.map(() => new SampleBuffer(20));
    this.tmBuf = new SampleBuffer(20);
    this.doorTargets = level.entrances.map(e => e.model.openness);
    this.lastState = level.director.clock.state;
    this.localDoors = [];
    this.predicted = new Map(); // "entrance:slot" -> until (ms)
    this.doorPredicted = new Map(); // entrance index -> until (ms): you're swinging that door yourself
    this.lockPredicted = new Map(); // entrance index -> until (ms): you just worked that bolt
    // Hide the creatures until the host says where they are.
    for (const cr of level.director.creatures) cr.root.visible = false;
    if (level.director.teammate) level.director.teammate.group.visible = false;
  }

  /** You just changed this slot yourself (placed or nailed a board): trust that for a moment. */
  predict(e, si) {
    this.predicted.set(`${e.id}:${si}`, this.sync.now() + PREDICT_MS);
  }

  /** You're swinging this door, or just worked its bolt: your own headset leads for a moment. */
  predictDoor(ei) { this.doorPredicted.set(ei, this.sync.now() + PREDICT_MS); }
  predictLock(ei) { this.lockPredicted.set(ei, this.sync.now() + PREDICT_MS); }

  /** A snapshot arrived from the host. t: the host's clock (ms) when it was sent. */
  apply(s, t) {
    if (!s?.c || !Array.isArray(s.en)) return;
    const level = this.level;
    const d = level.director;
    const c = d.clock;
    this.snap = s;

    // Clock and power.
    const [index, tip, st, reason, night] = s.c;
    const phaseChanged = index !== c.index;
    c.night = cleanNight(night ?? c.night);
    c.index = Math.max(0, Math.min(index | 0, 4));
    c.timeInPhase = tip / 1000;
    c.state = CLOCK_STATES[st] || 'running';
    c.lostReason = String(reason || '').slice(0, 90);
    const [power, flicker, endTimer, sunriseT, time] = s.p;
    d.powerOn = !!power;
    d.flicker = flicker / 100;
    d.endTimer = endTimer / 1000;
    d.sunriseT = sunriseT / 1000;
    d.time = time / 1000;
    // Background loops follow the phase (banners, fades and one-off sounds come from the host).
    if (phaseChanged || c.state !== this.lastState) d._ambience();
    this.lastState = c.state;

    // Entrances: board slots, nails, doors.
    const now = this.sync.now();
    s.en.forEach((row, ei) => {
      const e = level.entrances[ei];
      if (!e || !Array.isArray(row)) return;
      const [open, breached, climb, rattle, slots, lock] = row;
      this.doorTargets[ei] = open / 1000;
      e.model.breached = !!breached;
      if (e.door) {
        if ((this.lockPredicted.get(ei) || 0) <= now) e.model.locked = !!(lock & 1);
        e.model.boltBroken = !!(lock & 2);
      }
      e.model.climb = climb | 0;
      if (e.door && rattle > 0) e.door.rattle = Math.max(e.door.rattle, rattle / 1000);
      if (!Array.isArray(slots)) return;
      slots.forEach(([state, nails, hp, bi], si) => {
        const slot = e.model.slots[si];
        if (!slot || (this.predicted.get(`${e.id}:${si}`) || 0) > now) return;
        slot.state = SLOT_STATES[state] || 'empty';
        slot.nails = nails | 0;
        slot.hp = hp | 0;
        const want = bi >= 0 ? level.items[bi] || null : null;
        if (e.boards[si] !== want) {
          if (e.boards[si]) unslot(level, e, si);
          if (want) {
            if (want.slot) unslot(level, want.slot.entrance, want.slot.index);
            slotBoard(level, want, e, si);
          }
        }
        if (want) syncNails(want, slot.nails);
      });
    });

    // Creatures and the thing pretending to be a teammate: buffered, drawn smoothly.
    if (Array.isArray(s.cr)) s.cr.forEach((row, i) => { if (Array.isArray(row)) this.creatureBufs[i]?.push(t, row); });
    if (Array.isArray(s.tm)) this.tmBuf.push(t, s.tm);
  }

  /** Runs in place of the cabin's own update on every player except the host. */
  update(dt) {
    const level = this.level;
    const d = level.director;
    const c = d.clock;
    const player = this.sync.ctx.player;
    const now = this.sync.now();
    if (c.state === 'running') c.timeInPhase += dt; // smooth between snapshots
    d.time += dt;
    if (c.state === 'won') d.sunriseT = Math.min(1, d.sunriseT + dt / 6);

    // Who is near which entrance (kept up to date in case this headset has to take over).
    const heads = this.sync.allHeads();
    for (const e of level.entrances) {
      if (heads.some(h => h.pos.distanceTo(e.center) < 3)) e.lastWatched = d.time;
    }

    // Look and lights.
    d._applyLook();
    level.setLamps(d.powerOn && c.state !== 'won', d.flicker);
    level.breaker.lever.rotation.z = d.powerOn ? 0 : 0.9;

    // Doors glide to where the host has them (except one you're swinging yourself).
    level.entrances.forEach((e, ei) => {
      if (!e.door) return;
      if ((this.doorPredicted.get(ei) || 0) <= now) e.model.openness += (this.doorTargets[ei] - e.model.openness) * Math.min(1, dt * 8);
      e.door.rattle = Math.max(0, e.door.rattle - dt);
    });

    // Creatures.
    const at = this.sync.renderTime();
    d.creatures.forEach((cr, i) => {
      const br = this.creatureBufs[i].bracket(at);
      if (!br) return;
      const a = br.a, b = br.b;
      // Glide between the two snapshots only while it's visible in both (no sliding in from
      // where it last vanished), and not across a jump.
      const glide = a[0] && b[0] && Math.hypot(b[1] - a[1], b[3] - a[3]) < JUMP * MM;
      const cur = glide || br.k < 0.5 ? a : b;
      _v.copy(cr.root.position);
      cr.root.visible = !!cur[0];
      cr.state = CREATURE_STATES[cur[6]] || 'away';
      if (glide) {
        cr.root.position.set(
          (a[1] + (b[1] - a[1]) * br.k) / MM, (a[2] + (b[2] - a[2]) * br.k) / MM, (a[3] + (b[3] - a[3]) * br.k) / MM);
        cr.root.rotation.y = lerpAngle(a[4] / 1000, b[4] / 1000, br.k);
      } else {
        cr.root.position.set(cur[1] / MM, cur[2] / MM, cur[3] / MM);
        cr.root.rotation.y = cur[4] / 1000;
      }
      const row = br.k > 0.5 ? b : a;
      const name = ANIMS[row[5]] || 'Idle';
      const seq = row[7] | 0;
      if (cr.seqSeen !== seq && cr._wanted === name) cr._wanted = null; // the same one-shot again
      cr.seqSeen = seq;
      if (cr._wanted !== name) cr.play(name);
      // How fast it's going here, so legs keep pace with the ground.
      if (glide) {
        const sp = Math.hypot(cr.root.position.x - _v.x, cr.root.position.z - _v.z) / Math.max(dt, 1e-3);
        cr.moving = (cr.moving || 0) + (Math.min(sp, 8) - (cr.moving || 0)) * Math.min(1, dt * 10);
      }
      if (cr.animate) cr.animate(dt); // the crawler moves its own limbs
      else if (cr.mixer && cr.root.visible) {
        const walk = name === 'Walk' && cr.kind?.stride && cr.actions?.Walk;
        if (walk) walk.timeScale = Math.max(0.5, (cr.moving || 0) / cr.kind.stride);
        cr.mixer.update(dt);
      }
      else if (cr.root.visible && cr.placeholder) {
        const moving = name === 'Walk';
        cr.placeholder.rotation.z = Math.sin(now * (moving ? 0.012 : 0.002)) * (moving ? 0.08 : 0.03);
      }
      // Footsteps and murmurs are worked out for your own ears.
      cr._sounds(dt, { headPos: player.headPos });
    });
    const t = d.teammate;
    if (t) {
      const br = this.tmBuf.bracket(at);
      if (br) {
        const [vis, x, y, z, ro] = br.k > 0.5 ? br.b : br.a;
        t.group.visible = !!vis;
        t.group.position.set(x / MM, y / MM, z / MM);
        t.group.rotation.y = ro / 1000;
        t.hand.position.y = 0.55 + Math.sin(d.time * 6) * 0.12;
      }
    }

    // Boards being hit shake.
    for (const it of level.items) {
      if (it.shake > 0 && it.slot) {
        it.shake -= dt;
        it.object.position.copy(it.slot.entrance.slots[it.slot.index].pos)
          .addScaledVector(it.slot.entrance.normal, -Math.sin(it.shake * 40) * 0.015);
      }
    }

    // ---- your own hands ----
    // Doors: handles, the bolt, a hand holding it shut (the host adds your hands to its own).
    level._doorHands();
    this.localDoors.length = 0;
    for (const e of level.entrances) {
      if (e.kind !== 'door') continue;
      if (e.door.heldLocal) this.localDoors.push(e.id);
      level._doorFrame(e, dt);
    }
    // Breaker.
    for (const h of player.hands) {
      if (h.collider?.owner === 'breaker' && h.touchedThisFrame) d.restorePower(); // asks the host
    }
    // Hammer: you feel and hear your own hits at once; the host makes them count.
    const hammer = level.hammer;
    if (hammer && (hammer.heldBy === 'left' || hammer.heldBy === 'right')) {
      hammer.track(dt);
      level._tryHammer(hammer);
    }
  }
}

// ---------- boards in slots, without sounds (the host's sounds arrive separately) ----------

export function slotBoard(level, board, e, si) {
  e.boards[si] = board;
  board.slot = { entrance: e, index: si };
  board.heldBy = null;
  board.object.position.copy(e.slots[si].pos);
  board.object.quaternion.copy(e.slots[si].quat);
  board.object.scale.x = e.kind === 'door' ? 1.0 : 0.95;
  board.resting = true;
  board.velocity.set(0, 0, 0);
  if (board.collider) level.removeCollider(board.collider);
  board.collider = level.addCollider(new BoxCollider(new THREE.Vector3(), new THREE.Vector3(), null, board).syncFromMesh(board.object));
}

export function unslot(level, e, si) {
  const b = e.boards[si];
  if (!b) return;
  e.boards[si] = null;
  b.slot = null;
  b.clearNails();
  if (b.collider) { level.removeCollider(b.collider); b.collider = null; }
  b.object.scale.x = b.broken ? 0.55 : 1;
}

function syncNails(board, n) {
  const want = Math.min(n, 2);
  if (board.nails.length === want) return;
  board.clearNails();
  for (let i = 0; i < want; i++) board.addNail(i);
}
