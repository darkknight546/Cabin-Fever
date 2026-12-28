// You in the lake: swimming, your breath, what you hear down there, and what takes hold of you.
//
// Every headset sees to its own player, whoever's game it is. Nobody is meant to go in: your cloak drinks the
// water and drags you down, you're slow, and you've breath for less than half a minute. The longer you're in and
// the further out, the more there is to hear, and out where it's deep something gets you by the ankle and pulls.
// Kick free of it (hard strokes with your arms), and by day it lets go of you after a while by itself.
//
// Out of breath by day you wake up washed ashore. By night you're dead until sunrise.
//
// None of that is written out in front of you: you hear it, see it and feel it. All you're told is how to swim and
// how to kick, until you've done it once (lessons.js).
//
// Of the others in there you hear and see what your own headset makes of where their heads are.
import * as THREE from 'three';
import { WATER, DOCK, fromBank, bedAt, overLake, onDock } from '../levels/lake-layout.js';
import { isNight } from './round.js';
import { knows, learned } from './lessons.js';

const { min, max, hypot, random, PI, sin, cos } = Math;
const smooth = THREE.MathUtils.smoothstep, clamp = THREE.MathUtils.clamp;
const rand = (a, b) => a + random() * (b - a);

export const BREATH = 27;     // seconds your head can stay under
const BACK = 3;               // ...and how many it takes you to get all of that back
const SHORT = 0.5;            // with this much of it left you hear your own heart, and it starts to get dark
const SOAKS = [8, 70];        // seconds in the water till your cloak starts to get heavy, and till it's as heavy as it gets
const OUT = [4, 14];          // metres from the bank that it starts to get bad, and that it's as bad as it is anywhere
const DREAD = { day: 45, night: 16 }; // seconds of that until it's as bad as it gets
const DEEP = 2.4;             // metres of water that there have to be for something to pull you down in
// It has you by the ankle: how hard it pulls (metres a second, each second), after how long by day it lets go of you,
// how hard a hand has to push for a kick at it (m/s each second), how many of those it takes, and how long till it's back.
const GRIP = { pull: 3.2, days: 3.4, kick: 1.7, kicks: { day: 3, night: 7 }, back: [13, 24] };
const DROWNS = 1.6;           // seconds it takes to go black
const LATE = 3;               // ...and how long you wait for word from whoever runs the game that you're dead
const BUBBLES = 48, BUBBLE = 0x9fc4b4;
const PALE = '#9fd8c4';

const _v = new THREE.Vector3(), _w = new THREE.Vector3();

/** How much of somebody with their eyes at this height is in the water, 0 to 1; and is their head? */
const soaks = (eyes) => clamp((WATER - (eyes - 0.6)) / 0.75, 0, 1), dives = (eyes) => eyes < WATER - 0.03;

export class Swim {
  /** level: the cabin's. */
  constructor(level) {
    this.level = level;
    this.water = { y: WATER, heavy: 0, pull: 0 }; // (locomotion.js)
    this.air = 1;           // how much of your breath is left
    this.under = false;     // is your head?
    this.soaked = 0;        // how much of you is
    this.inIt = 0;          // seconds you've been in the water
    this.dread = 0;         // how bad it has got, 0 to 1
    this.held = null;       // what has you by the ankle: {t: for how long, kicks: how many more it takes, felt}
    this.next = { voice: 3, grab: 12, breath: 2, stroke: 0, cough: 0 }; // seconds till each of those
    this.drowning = 0;      // seconds since you ran out of breath
    this.late = 0;
    this.kicking = [false, false];
    this.loud = {};         // how loud each of the sounds that go on all the time is
    this.told = new Set();  // how to do what, this match
    this.swum = 0;          // seconds you've pulled yourself through it
    this.others = new Map(); // whoever else is in it, by their id: {at, soaked, under: for how long, next: seconds till you hear them again}
    this._bubbles();
  }

  get atNight() { const { clock } = this.level.director; return clock.state === 'running' && isNight(clock.phase.id); }

  update(dt) {
    const { player, sfx } = this.level.ctx, eye = player.headPos, over = this.level.director.clock.state === 'lost'; // (then it's the defeat screen's)
    const d = !over && overLake(eye.x, eye.z) ? fromBank(eye.x, eye.z) : -1, wet = d > 0, deep = wet ? WATER - bedAt(eye.x, eye.z) : 0, was = { soaked: this.soaked, under: this.under }, alive = !over && !player.watching;
    player.water = player.loco.water = wet ? this.water : null;
    this.soaked = wet ? soaks(eye.y) : 0;
    this.under = wet && dives(eye.y);
    sfx.submerge(this.under);

    this.inIt = this.soaked > 0.3 ? this.inIt + dt : max(0, this.inIt - 2 * dt);
    this.water.heavy = alive ? smooth(this.inIt, ...SOAKS) : 0;
    const bad = this.soaked > 0.3 ? smooth(d, ...OUT) * (this.under ? 1.6 : 1) : 0;
    this.dread = clamp(this.dread + dt * (bad ? bad / (this.atNight ? DREAD.night : DREAD.day) : -1 / 8), 0, 1);

    if (!over) this._splash(dt, was);
    this.water.pull = 0;
    if (alive) { this._breathe(dt); this._ankle(dt, deep); } else { this.air = 1; this.held = null; this.drowning = this.late = 0; }
    this._hear(dt, wet, deep);
    this._others(dt);
    this._show(dt);
    player.murk = alive && this.under ? smooth(SHORT - this.air, 0, SHORT) * 0.82 : max(0, player.murk - dt * 0.8);
  }

  /** How something is done, said to you alone: once a match, until you know. hands: in a headset, keys: at a keyboard. */
  _teach(what, hands, keys) {
    if (this.told.has(what) || knows(what)) return;
    this.told.add(what);
    const { player, renderer } = this.level.ctx;
    this.level.forYou(() => player.banner('', renderer?.xr?.isPresenting ? hands : keys, PALE));
  }

  // ---------- in and out of it ----------

  _splash(dt, was) {
    const { sfx, player } = this.level.ctx, eye = player.headPos, at = _w.copy(eye).setY(WATER), v = player.loco.velocity, { next, soaked } = this;
    if (soaked > 0.25 && was.soaked <= 0.25 && v.y < -1.2) {
      sfx.play('splash_in', at, { volume: min(1.2, 0.35 - v.y * 0.16) });
      this.level.lake.ring(at.x, at.z, 2);
      for (const h of player.hands) player.buzz(h, 0.6, 120);
      this._burst(eye, 22);
    }
    if (this.under && !was.under) next.breath = 1.2;
    if (!this.under && was.under) {
      sfx.play('splash_up', at, { volume: 0.8 });
      if (!player.watching && this.air < 0.72) {
        sfx.play('gasp', eye, { volume: this.air < 0.35 ? 0.9 : 0.6 });
        if (this.air < 0.35) next.cough = 1.5;
      }
    }
    if (next.cough > 0 && (next.cough -= dt) <= 0) sfx.play('cough', eye, { volume: 0.7 });
    const arms = player.loco.strokes.some((s) => s > 0.7), pace = hypot(v.x, v.z);
    if (!player.watching) {
      if (this.under) this._teach('swim', 'Pull the water back with your arms to swim. Push it down to come up.', 'WASD: swim. Space: come up.');
      if (soaked > 0.6 && (arms || player.keys.has('Space')) && (this.swum += dt) > 3) learned('swim');
    }
    // Wading along, and pulling yourself through it.
    if (soaked < 0.02 || this.under) return;
    next.stroke -= dt * (arms ? 1.1 : soaked < 0.6 ? min(2, pace * 0.9) : 0);
    if (next.stroke > 0) return;
    next.stroke = rand(0.7, 1.1);
    sfx.play(arms || soaked > 0.6 ? 'swim_stroke' : 'wade', at, { volume: arms ? 0.6 : 0.45, rate: rand(0.9, 1.1) });
    this.level.lake.ring(at.x, at.z, 0.8);
  }

  /** Whoever else is in it: what you hear of them, and see of them on the water. */
  _others(dt) {
    const { net, sfx } = this.level.ctx, { lake, director } = this.level;
    for (const { id, pos, me } of net?.allHeads?.() ?? []) {
      const in_ = !me && !director.out.has(id) && overLake(pos.x, pos.z) && fromBank(pos.x, pos.z) > 0, was = this.others.get(id);
      if (!in_ || !was || was.at.distanceTo(pos) > 2) { // (they've just come, or been put there)
        if (in_) this.others.set(id, { at: pos.clone(), soaked: soaks(pos.y), under: 0, next: 1 }); else this.others.delete(id);
        continue;
      }
      const at = _w.copy(pos).setY(WATER), soaked = soaks(pos.y), falls = (was.at.y - pos.y) / dt, pace = hypot(pos.x - was.at.x, pos.z - was.at.z) / dt;
      const hear = (name, volume, size, opts = {}) => { sfx.play(name, at, { volume, near: 2.5, rate: rand(0.9, 1.1), ...opts }); lake.ring(at.x, at.z, size); };
      if (dives(pos.y)) {
        if (!was.under && falls > 1.2) hear('splash_in', min(1.2, 0.3 + 0.16 * falls), 2);
        was.under += dt;
        if ((was.next -= dt) <= 0) { // their breath
          was.next = rand(2, 3.6);
          hear('bubbles', 0.4, 0.5, this.under ? { wet: true } : {});
          if (this.under) this._burst(pos, 6);
        }
      } else if (was.under) {
        hear('splash_up', 0.8, 1.4);
        if (was.under > 8) sfx.play('gasp', pos, { volume: 0.7 });
        was.under = 0;
      } else if (soaked > 0.25 && was.soaked <= 0.25 && falls > 1.2) hear('splash_in', min(1.2, 0.35 + 0.16 * falls), 2);
      else if (soaked > 0.02 && (was.next -= dt * min(2, pace * 0.9)) <= 0) { was.next = rand(0.7, 1.1); hear(soaked > 0.6 ? 'swim_stroke' : 'wade', 0.5, 0.8); }
      was.soaked = soaked;
      was.at.copy(pos);
    }
  }

  // ---------- your breath ----------

  _breathe(dt) {
    const { player, sfx } = this.level.ctx, { next } = this;
    if (this.late > 0 && (this.late -= dt) <= 0) this._ashore(); // (nobody said so: then you aren't)
    if (this.late > 0) return;
    if (this.drowning > 0) {
      if ((this.drowning += dt) > DROWNS) this._drowned();
      return;
    }
    if (!this.under) { this.air = min(1, this.air + dt / BACK); return; }
    this.air -= dt / BREATH;
    if ((next.breath -= dt) <= 0) { // what you let out of it goes up past your face
      const short = this.air < 0.3, mouth = _v.copy(player.headPos).addScaledVector(player.headDir, 0.14);
      next.breath = short ? rand(0.8, 1.4) : rand(2.4, 4);
      mouth.y -= 0.09;
      sfx.play('bubbles', mouth, { volume: 0.5, rate: rand(0.85, 1.15), wet: true });
      this._burst(mouth, short ? 10 : 6);
    }
    if (this.air > 0) return;
    this.air = 0;
    this.drowning = dt;
    this.held = null;
    this._burst(player.headPos, 26);
    sfx.play('under_drown', player.headPos, { wet: true, volume: 1.1 });
    for (const h of player.hands) player.buzz(h, 1, 400);
    this.level.forYou(() => player.fadeTo(1, DROWNS * 0.9));
  }

  _drowned() {
    this.drowning = this.dread = this.inIt = 0;
    this.air = 1;
    if (this.atNight) { this.late = LATE; this.level.drown(); } else this._ashore();
  }

  /** Washed up on the bank. */
  _ashore() {
    const { player, sfx } = this.level.ctx, [x, z] = onDock(DOCK.from - 1.3, -0.5);
    player.teleport(new THREE.Vector3(x, 0, z));
    this.level.forYou(() => player.fadeTo(0, 2.4));
    sfx.play('cough', player.headPos, { volume: 0.9 });
  }

  // ---------- what has you by the ankle ----------

  _ankle(dt, deep) {
    const { player, sfx } = this.level.ctx, { loco } = player, hold = this.held, { headPos: eye } = player;
    const feet = (down) => _v.copy(eye).setY(eye.y - down);
    if (!hold) {
      if (this.soaked < 0.5 || deep < DEEP || this.dread < 0.5 || this.drowning || this.late > 0) return;
      if ((this.next.grab -= dt * (0.5 + this.dread)) > 0) return;
      this.held = { t: 0, kicks: this.atNight ? GRIP.kicks.night : GRIP.kicks.day, felt: 0 };
      for (const h of player.hands) loco.release(h.loco);
      sfx.play('under_scream', feet(1.4), { wet: true, volume: 1.2 });
      sfx.play('splash_in', eye, { volume: 0.8 });
      this._burst(feet(0.8), 24);
      this._teach('kick', 'Kick free: hard strokes with your arms!', 'Hold Space to kick free!');
      return;
    }
    // Each time a hand gets going, hard, it's a kick. (On a keyboard: keep hold of Space.)
    let kicks = player.keys.has('Space') ? 2 * dt : 0;
    loco.strokes.forEach((push, i) => { const hard = push > GRIP.kick; if (hard && !this.kicking[i]) kicks++; this.kicking[i] = hard; });
    hold.t += dt;
    hold.kicks -= kicks;
    this.water.pull = GRIP.pull * min(1, hold.t * 3);
    if ((hold.felt -= dt) <= 0) { hold.felt = 0.12; for (const h of player.hands) player.buzz(h, 0.35 + 0.4 * random(), 60); }
    if (kicks >= 1) { sfx.play('under_chain', feet(1.5), { wet: true, volume: 0.9, rate: rand(1, 1.3) }); for (const h of player.hands) player.buzz(h, 1, 90); }
    if (hold.kicks > 0 && deep > DEEP * 0.6 && (this.atNight || hold.t < GRIP.days)) return;
    if (hold.kicks <= 0) learned('kick');
    this.held = null;
    this.next.grab = rand(...GRIP.back);
    this._burst(feet(1), 20);
  }

  // ---------- what there is to hear ----------

  _hear(dt, wet, deep) {
    const { player, sfx } = this.level.ctx, eye = player.headPos, { next, dread } = this;
    this._level('under_deep', wet ? 0.9 : 0);
    this._level('under_rumble', wet ? 0.35 + 0.65 * max(dread, smooth(WATER - eye.y, 1, 5)) : 0);
    this._level('under_heart', this.under && !player.watching ? 1.1 * smooth(max(1 - this.air, dread * 0.6), 0.4, 0.9) : 0);
    if (!this.under || (next.voice -= dt) > 0) return;
    next.voice = rand(2.6, 6.5) * (1 - 0.55 * dread);
    // Somewhere round you, and mostly below: further off at first, and then nearer and nearer.
    const a = random() * 2 * PI, r = rand(4, 11) * (1 - 0.6 * dread), p = random();
    const name = p < 0.26 ? 'under_moan' : p < 0.42 ? 'under_chain' : p < 0.56 ? 'under_groan' : p < 0.7 + 0.1 * dread ? 'under_voices'
      : dread < 0.35 ? 'under_moan' : random() < 0.7 ? 'under_scream' : 'under_drown';
    sfx.play(name, _v.set(eye.x + cos(a) * r, max(WATER - deep, eye.y - rand(0, 3)), eye.z + sin(a) * r), { wet: true, near: 3, volume: 0.65 + 0.5 * dread, rate: rand(0.82, 1.08) });
  }

  /** How loud a sound that goes on all the time is, down there. (Only told when it changes.) */
  _level(name, v) {
    const was = this.loud[name] ?? 0;
    if (v === was || (v && Math.abs(v - was) < 0.06)) return;
    this.level.ctx.sfx.loop(name, this.loud[name] = v, 0.8, null, { wet: true });
  }

  // ---------- bubbles ----------

  _bubbles() {
    this.bits = Array.from({ length: BUBBLES }, () => ({ p: new THREE.Vector3(0, -1e3, 0), v: 0, sway: 0 }));
    this.spots = new Float32Array(BUBBLES * 3).fill(-1e3);
    this.free = 0;
    // Air, seen from below: a thin skin with what light there is along the top of it.
    const c = document.createElement('canvas'), geo = new THREE.BufferGeometry();
    c.width = c.height = 16;
    const g = c.getContext('2d');
    g.beginPath(); g.ellipse(8, 8.5, 6.5, 5.5, 0, 0, 7); g.fillStyle = 'rgba(255,255,255,0.10)'; g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.28)'; g.stroke();
    g.beginPath(); g.ellipse(8, 8.5, 6.5, 5.5, 0, 3.4, 5.7); g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 1.5; g.stroke();
    const map = new THREE.CanvasTexture(c);
    map.magFilter = THREE.NearestFilter;
    geo.setAttribute('position', new THREE.BufferAttribute(this.spots, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(BUBBLES).map(() => 0.3 + 0.9 * random() ** 2), 1));
    const mat = new THREE.PointsMaterial({ map, color: BUBBLE, size: 0.034, transparent: true, opacity: 0.6, depthWrite: false, fog: false });
    mat.onBeforeCompile = (shader) => { shader.vertexShader = `attribute float aSize;\n${shader.vertexShader.replace('gl_PointSize = size;', 'gl_PointSize = size * aSize;')}`; };
    this.mesh = new THREE.Points(geo, mat);
    this.mesh.name = 'bubbles';
    this.mesh.frustumCulled = this.mesh.visible = false;
    this.mesh.renderOrder = 5;
    this.level.group.add(this.mesh);
  }

  /** So many bubbles from here (a great many: from all round it). */
  _burst(at, many) {
    const s = many > 12 ? 0.35 : 0.05;
    for (let i = 0; i < many; i++) {
      const b = this.bits[this.free++ % BUBBLES];
      b.p.set(at.x + rand(-s, s), min(WATER - 0.04, at.y + rand(-s, s)), at.z + rand(-s, s));
      b.v = rand(0.35, 0.8);
      b.sway = rand(0, 6);
    }
    this.mesh.visible = true;
  }

  _show(dt) {
    if (!this.mesh.visible) return;
    this.mesh.material.color.setHex(BUBBLE).multiplyScalar(1 - 0.8 * this.level.director.dark);
    let any = false;
    this.bits.forEach((b, i) => {
      if (b.p.y < -100) return;
      b.sway += dt * 7;
      b.p.x += sin(b.sway) * 0.12 * dt;
      b.p.z += cos(b.sway * 0.8) * 0.12 * dt;
      b.p.y += b.v * dt;
      if (b.p.y > WATER - 0.02) b.p.y = -1e3; else any = true;
      b.p.toArray(this.spots, i * 3);
    });
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.visible = any;
  }
}
