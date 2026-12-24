// The night in the cabin, shared. The host's game runs it (clock, creatures, boards, doors,
// power, who is still alive) and sends a snapshot ten times a second; everyone else's cabin mirrors it.
// The mirror still handles what your own hands do (swinging, shoving and bolting a door, the switch beside
// it, hammering, starting the generator, the flashlights, the crates) and asks the host to make it real.
import * as THREE from 'three';
import { MM, packV } from './codec.js';
import { SampleBuffer, lerpAngle } from './interp.js';
import { cleanNight, PHASES } from '../game/round.js';

const SLOT_STATES = ['empty', 'loose', 'nailed'];
const CLOCK_STATES = ['running', 'won', 'lost'];
export const ANIMS = ['Idle', 'Walk', 'Peek', 'Strike', 'ClimbIn', 'Flinch', 'Stare',
  'RearUp', 'PickLock', 'Rattle', 'EaseDoor', 'Shut', 'BurstIn',
  'Dazzled', 'FallOut', 'Flee', 'Frenzy', 'Shocked']; // (new ones go at the end: a game from before them can still follow the rest)
export const CREATURE_STATES = ['away',
  // the Hollows'
  'sneak', 'sighting', 'approach', 'peek', 'attack', 'enter', 'climb', 'inside', 'hunt', 'flinch', 'leave',
  // the Stilt's
  'arrive', 'roam', 'lurk', 'rise', 'charge', 'backoff',
  // the crawler's
  'come', 'emerge', 'chase', 'toDoor', 'barge', 'claw', 'square', 'rear', 'pick', 'rattle', 'ease', 'force', 'shut', 'burst', 'landed', 'retreat',
  // the Hollows', once the big flashlight has got one
  'dazzled', 'flee',
  // the crawler's, shoved out of a door, and with the current in it
  'frenzy', 'shocked',
  // the Stilt's, once it has heard someone running
  'rage'];
const CUTS = new Set(['BurstIn', 'Dazzled', 'FallOut', 'Shocked'].map(n => ANIMS.indexOf(n))); // these carry the body some way themselves: it's put where that leaves it
const JUMP = 1, FASTEST = 6; // metres (or metres a second): two snapshots further apart than this are a jump, not a glide
const PREDICT_MS = 900; // a slot you just changed yourself is left alone this long, until the host catches up
const r = Math.round;

const idx = (list, v) => Math.max(0, list.indexOf(v));
const OWN = [['hm', 'hammer'], ['tc', 'torch']]; // what everyone has one of, and what the list of whose is whose is called

// ---------- host: what to send ----------

/** Everything about the night that other players need, as compact JSON (about 600 bytes). */
export function cabinSnapshot(level) {
  const d = level.director;
  const c = d.clock;
  const t = d.teammate;
  const lamp = level.flashlight, me = level.ctx.player.id;
  const whose = (list) => {
    const ids = list.map(it => (it.belongs === 'me' ? me : it.belongs) || '');
    while (ids.length && !ids[ids.length - 1]) ids.pop();
    return ids;
  };
  return {
    c: [c.index, r(c.timeInPhase * 1000), idx(CLOCK_STATES, c.state), c.lostReason || '', c.night],
    p: [d.powerOn ? 1 : 0, r((d.flicker || 0) * 100), r(d.endTimer * 1000), r((d.sunriseT || 0) * 1000), r(d.time * 1000)],
    en: level.entrances.map(e => [
      r(e.model.openness * 1000), e.model.breached ? 1 : 0, e.model.climb | 0, r((e.door?.rattle || 0) * 1000),
      e.model.slots.map((s, i) => [idx(SLOT_STATES, s.state), s.home | 0, s.hp | 0, e.boards[i] ? level.items.indexOf(e.boards[i]) : -1]),
      e.model.locked ? 1 : 0, r((e.door?.picked || 0) * 1000), r((e.shock?.charge ?? 0) * 100),
    ]),
    fl: [lamp.slot ? level.entrances.indexOf(lamp.slot.entrance) : -1, r(lamp.charge * 100)], // which sill, how charged up
    ...Object.fromEntries(OWN.map(([key, kind]) => [key, whose(level.own[kind])])),
    ct: level.crates.mask,   // which crates are open
    fi: level.fish.looks,    // what has been caught
    wk: level.workings.map(w => r(w.open * 100)), // how far open the stove's door is, the freezer's lid...
    pl: level.pulley.told,   // what's on the pulley's tray, and is it being taken
    sp: level.spiders.told,  // those in the attic: have they been fed, are they awake, and where
    out: [...d.out],         // who is dead until morning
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
    this.lampPredicted = this.lidsPredicted = 0; // until (ms): you just moved or fired the big flashlight, or opened a crate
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
  predictLamp() { this.lampPredicted = this.sync.now() + PREDICT_MS; }
  predictLids() { this.lidsPredicted = this.sync.now() + PREDICT_MS; }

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
    c.night = cleanNight(night ?? c.night, c.lengthScale);
    c.index = Math.max(0, Math.min(index | 0, PHASES.length - 1));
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
    if (Array.isArray(s.out)) d.out = new Set(s.out.filter(id => typeof id === 'string').slice(0, 16));

    // Entrances: board slots, nails, doors.
    const now = this.sync.now();
    s.en.forEach((row, ei) => {
      const e = level.entrances[ei];
      if (!e || !Array.isArray(row)) return;
      const [open, breached, climb, rattle, slots, locked, picked, charge] = row;
      this.doorTargets[ei] = open / 1000;
      e.model.breached = !!breached;
      if (e.door && (this.lockPredicted.get(ei) || 0) <= now) { e.model.locked = !!locked; e.door.picked = (picked | 0) / 1000; }
      if (e.shock?.since > 1) e.shock.charge = (charge | 0) / 100; // (it has only just gone off here, before the host heard)
      e.model.climb = climb | 0;
      if (e.door && rattle > 0) e.door.rattle = Math.max(e.door.rattle, rattle / 1000);
      if (!Array.isArray(slots)) return;
      slots.forEach(([state, home, hp, bi], si) => {
        const slot = e.model.slots[si];
        if (!slot || (this.predicted.get(`${e.id}:${si}`) || 0) > now) return;
        slot.state = SLOT_STATES[state] || 'empty';
        slot.home = home & 3;
        slot.nails = (slot.home & 1) + (slot.home >> 1);
        slot.hp = hp | 0;
        const want = bi >= 0 ? level.items[bi] || null : null;
        if (e.boards[si] !== want) {
          // (No sounds: the host's arrive separately.)
          if (e.boards[si]) level._takeDown(e, si);
          if (want) {
            if (want.slot) level._takeDown(want.slot.entrance, want.slot.index);
            want.heldBy = null;
            level._putUp(want, e, si);
          }
        } else if (want && want.home !== slot.home) want.setNails(slot.home);
      });
    });

    // The big flashlight on its sill, whose hammer and flashlight are whose, the crates, the stove's door and the like.
    const lamp = level.flashlight;
    if (Array.isArray(s.fl) && this.lampPredicted <= now && !lamp.mine) {
      const e = level.entrances[s.fl[0]];
      lamp.charge = (s.fl[1] | 0) / 100;
      if (e && lamp.slot?.entrance !== e) lamp.clampTo(e); else if (!e && lamp.slot) lamp.unclamp();
    }
    for (const [key, kind] of OWN) if (Array.isArray(s[key])) level.own[kind].forEach((it, i) => { it.belongs = typeof s[key][i] === 'string' && s[key][i] ? s[key][i] : null; });
    if (Number.isInteger(s.ct)) level.crates.mask = s.ct | (this.lidsPredicted > now ? level.crates.mask : 0);
    if (Array.isArray(s.fi)) level.fish.looks = s.fi;
    if (Array.isArray(s.wk)) level.workings.forEach((w, i) => { if (Number.isFinite(s.wk[i])) w.settle(s.wk[i] / 100); });
    if (Array.isArray(s.pl)) level.pulley.hears(s.pl);
    if (Array.isArray(s.sp)) level.spiders.hears(s.sp, t);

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
    const heads = d.living();
    level._watched();

    // Look and lights.
    d._applyLook();
    level.setLamps(d.powerOn && c.state !== 'won', d.flicker);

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
      const a = br.a, b = br.b, cur = br.k < 0.5 ? a : b;
      // Glide between the two snapshots only while it's visible in both (no sliding in from
      // where it last vanished), and not across a jump, or into or out of a clip that moves it.
      const glide = a[0] && b[0] && Math.hypot(b[1] - a[1], b[3] - a[3]) < Math.max(JUMP, FASTEST * br.gap / 1000) * MM
        && (a[5] === b[5] || !(CUTS.has(a[5]) || CUTS.has(b[5])));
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
      const name = ANIMS[cur[5]] || 'Idle', seq = cur[7] | 0;
      if (cr._wanted !== name || cr.seqSeen !== seq) cr.play(name, true); // a new clip, or the same one-shot again
      cr.seqSeen = seq;
      // It moves its own limbs, blending its clips by how fast it's seen to go here (so its feet
      // keep pace with the ground on your game too).
      cr.animate(dt, heads);
      // Footsteps and murmurs are worked out for your own ears.
      cr._sounds(dt, { ears: player.headPos });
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
    // Doors: handles, the bolt, and how hard you're pushing one shut (the host adds your push to its own).
    level._doorHands(dt);
    this.localDoors.length = 0;
    for (const e of level.entrances) {
      if (e.kind !== 'door') continue;
      if (e.door.shove > 0) this.localDoors.push([e.id, e.door.shove]);
      level._doorFrame(e, dt);
    }
    // The generator out in the woods (pulling its lever asks the host).
    level._electrics(dt);
    // Boards, hammers, the big flashlight: you feel and hear what you do at once; the host makes it count.
    level._handiwork(dt);
    level.spiders.update(dt);
    level._yourself(dt);
  }
}
