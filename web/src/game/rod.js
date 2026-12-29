// Fishing in the lake: the old rods out of the supply crates, and what goes on at the other end of their lines.
//
// Hold the trigger, swing the rod and let go of it: the float flies off as fast as the tip was going. There it lies.
// After a while something tries the hook (the float dips, the reel ticks), and then it takes it and the float goes
// under. Pull the rod up sharply, there and then, and it's on. Reel it in with your other hand on the crank, or with the
// trigger, but not while it's pulling: with too much strain on it the line snaps. When it hangs from the tip, take
// it off the hook with your other hand. On a keyboard F does all of that.
//
// Every headset sees to the rods in its own player's hands. It tells the others where the end of the line is, how far
// the rod bends and what's on it (net/sync.js), and they draw that. What's caught is one of level.fish (fish.js) from the
// moment it's hooked; it's the host's game that gives those out.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { loadProp } from '../models.js';
import { Grabbable } from './items.js';
import { LOOKS, voiceOf } from './fish.js';
import { fetchFish } from './fish-models.js';
import { WATER, fromBank, bedAt, hasDock } from '../levels/lake-layout.js';
import { isNight } from './round.js';
import { knows, learned } from './lessons.js';

export const RODS = 4;
const { min, max, abs, sin, cos, exp, sqrt, hypot, atan2, floor, PI } = Math, random = () => Math.random(); // (looked up each time: a test can load the dice)
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp, smooth = THREE.MathUtils.smoothstep;
const rand = (a, b) => a + random() * (b - a);
const near = (a, b) => ((a - b + PI) % (2 * PI) + 2 * PI) % (2 * PI) - PI;

// Where things are on it, in its own space: the ring at its tip, the middle of its reel (the crank turns round X there),
// how far out the crank's knobs are, and where the float and the hook are put away when nobody has it.
const TIP = new THREE.Vector3(-0.004, -0.0165, -1.002), REEL = new THREE.Vector3(0, -0.052, -0.115), KNOB = { r: 0.0405, x: 0.04 };
const STOWED = { float: new THREE.Vector3(0.016, -0.02, -0.29), hook: new THREE.Vector3(0.012, -0.03, -0.17) };
// How it sits in a fist: up through it, leaning forward a little.
const IN_HAND = new THREE.Matrix4().makeRotationX(-0.3).setPosition(0, 0.002, -0.015);

export const HANG = 0.3;     // metres of line out when it's reeled in, down to the float
const HOOK = 0.15;           // ...and from there to the hook
export const LINE = 21;      // how much of it there is
const THROW = { much: 1.2, most: 11.5, drops: 1.6, up: [0.28, 0.85], keys: 8.5 }; // as fast as the tip was going times this, but no faster than so much (metres a second; slower than `drops` it only drops), and between so many radians up; at a keyboard
const REELS = { trigger: 1, knob: 0.085 }; // metres a second with the trigger held, and metres for each radian that the crank goes round
const YANK = 1.5;            // metres a second that the tip has to go for a pull on the line
const DEEP = 0.9;            // metres of water there have to be for anything to come to the hook
export const WAITS = [6, 19];// seconds till something does
const BITES = 1.8;           // ...and how long it has it in its mouth before it lets go again
const STRAIN = { rate: 1.3, snaps: 0.25, creaks: 0.7 }; // how fast it builds up, how long the line stands too much of it, and from when you hear that
const HEAVY = { day: 0.09, night: 0.16, rest: 240, deep: 2.6 }; // now and then it isn't a fish: how often, at most once in so many seconds, and how deep it is there
const WHIRR = [0.15, 0.5];   // metres a second from which on its reel doesn't tick any more but whirrs, and from which on it does nothing else
const CRANK_REACH = 0.13, CRANK_SLIPS = 0.34;
const SEEN = [8.5, 15];      // metres off that you begin to lose sight of the red of the float in the mist, and that you have
const SPOTS = 15;            // points along the line that's drawn
const THICK = 0.0011, THIN = 0.0006; // half as wide as it is, and at least this much for each metre that it's away from you
const NEAR = 7;              // metres from the water that you're told how to cast it
const PALE = '#9fd8c4';

/**
 * What lives in the lake, in the order of KINDS (fish.js): how hard you feel it pull and how fast it runs, 0 to 1. Any of
 * them takes the hook anywhere, by day and by night. What the line has to stand (TUG) and how many seconds or so it takes
 * to tire it (TIRES) are the same with all of them: none is harder to get in than another.
 */
export const LIVES = [
  { power: 0.55 }, // the Mourner
  { power: 0.92 }, // the Gullet
  { power: 0.75 }, // the Veil
  { power: 0.65 }, // the Wick
  { power: 0.8 },  // the Choir
  { power: 0.35 }, // the Vessel
  { power: 0.6 },  // the Witness
  { power: 0.5 },  // the Beggar
  { power: 0.7 },  // the Listener
  { power: 0.85 }, // the Hermit
  { power: 0.8 },  // the Suture
  { power: 0.75 }, // the Pane
  { power: 0.4 },  // the Shiver
  { power: 0.7 },  // the Jailer
  { power: 0.9 },  // the Beckoner
];
const TUG = 0.55, TIRES = 10;
/**
 * Whose turn it is to take your hook. None of them is rarer than another: you get every kind once, in any order, before
 * one of them comes again. (One that got away hasn't had its turn.)
 */
export class Turns {
  constructor(kinds = LIVES.length) {
    this.kinds = kinds;
    this.due = [];           // the ones you haven't had, this time round
    this.last = -1;          // the one that was on the hook last: it isn't the next one as well
  }
  bites() {
    const others = () => this.due.filter((kind) => kind !== this.last);
    if (!others().length) this.due = Array.from({ length: this.kinds }, (_, kind) => kind);
    const who = others();
    return (this.last = who[floor(random() * who.length)]);
  }
  /** You've had that one: it's out of the water. */
  had(kind) { this.due = this.due.filter((k) => k !== kind); }
}

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3(), _q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

let picture = null;
/** A float in the mist: red over white, a few pixels of it. */
function glint() {
  if (picture) return picture;
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = c.height = 8;
  g.fillStyle = '#ff2a16'; g.fillRect(2, 1, 4, 4); g.fillRect(3, 0, 2, 6);
  g.fillStyle = 'rgba(255,42,22,0.45)'; g.fillRect(1, 2, 6, 2);
  g.fillStyle = 'rgba(240,226,205,0.7)'; g.fillRect(3, 5, 2, 2);
  picture = new THREE.CanvasTexture(c);
  picture.magFilter = THREE.NearestFilter;
  picture.colorSpace = THREE.SRGBColorSpace;
  return picture;
}

export class Rod extends Grabbable {
  constructor(level, index) {
    const g = new THREE.Group();
    super(g, 'rod', [[[0, 0, 0.08], [0.018, 0.018, 0.15]], [[0, -0.005, -0.53], [0.01, 0.012, 0.47]], [[0, -0.052, -0.115], [0.03, 0.036, 0.038]]],
      [[0, 0, 0.2], [0, 0, -0.1], [0, 0, -0.5], [0, 0, -0.98]]);
    this.index = index;
    this.side.set(1, 0, 0);
    this.restHeight = 0.03;
    this.floats = true;
    this.grip = IN_HAND;
    level.group.add(g);
    this.mode = 'in';        // in: reeled in. armed: ready to be cast. out: the line's out. on: something's on it. up: ...and out of the water
    this.end = new THREE.Vector3();  // the end of the line: the float, or the mouth of what's on it
    this.speed = new THREE.Vector3();
    this.out = HANG;         // metres of line that are out
    this.flying = false;
    this.wait = 0;           // seconds till something comes to the hook
    this.tries = null;       // it's there: [seconds till each time it nibbles, ...], and then it bites
    this.bite = 0;           // seconds it'll still keep the hook in its mouth
    this.dip = 0;            // how far down the float is pulled just now, metres
    this.catch = null;       // what's on it: {kind (or -1: something else), look, power, tired, pull, way, ...}
    this.fish = null;        // and which of level.fish that is
    this.strain = 0;         // on the line, 0 to 1: more than that and it snaps
    this.over = 0;           // seconds that it has been too much
    this.bend = new THREE.Vector2(); // how far its tip is pulled to one side and down, metres
    this.whip = new THREE.Vector2(); // ...and how fast that's changing
    this.turned = 0;         // radians the crank has gone round
    this.runs = 0;           // how fast the line runs off its reel, 0 to 1
    this.winds = 0;          // ...or is being wound onto it, metres a second
    this.pace = 0;           // ...and that without the jerks in it
    this.hums = {};          // what there is to be heard of that just now: {reel_run: how loud, reel_wind: how loud}
    this.tip = new THREE.Vector3();
    this.trail = [];         // how fast the tip has been going, just now: [{t, v}]
    this.was = null;         // where it was against your body a frame ago
    this.squeezed = false;
    this.snapped = 0;        // seconds till there's a new float on it
    this.told = null;        // what its angler's game says about it, if that's somebody else
    this._line(level.group);
    loadProp('fishing_rod').then(({ parts }) => { if (!level.gone) this._dress(level.group, parts); });
  }

  _line(parent) {
    // A strip as wide as the line, always turned to face you.
    const geo = new THREE.BufferGeometry(), idx = [];
    for (let i = 0; i < SPOTS - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    this.sides = new THREE.BufferAttribute(new Float32Array(SPOTS * 6), 3).setUsage(THREE.DynamicDrawUsage);
    this.fades = new THREE.BufferAttribute(new Float32Array(SPOTS * 8).fill(1), 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.sides);
    geo.setAttribute('color', this.fades);
    geo.setIndex(idx);
    this.spots = Array.from({ length: SPOTS }, () => new THREE.Vector3());
    this.line = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide }));
    this.line.frustumCulled = this.line.visible = false;
    this.line.name = 'fishing line';
    this.line.renderOrder = 2; // (over the water: that's 1, lake.js)
    parent.add(this.line);
    // The red of the float is the last you see of it in the mist.
    this.dot = new THREE.Sprite(new THREE.SpriteMaterial({ map: glint(), transparent: true, depthWrite: false, fog: false }));
    this.dot.visible = false;
    this.dot.renderOrder = 4; // (over the drifts of mist too)
    parent.add(this.dot);
  }

  _dress(parent, parts) {
    const map = parts.Rod.material.map, mat = PS1.material({ map, vertexColors: true });
    this.uBend = { value: this.bend };
    const pliant = PS1.material({
      map, vertexColors: true,
      more: { key: 'rod', uniforms: { uBend: this.uBend }, vertex: ['uniform vec2 uBend;\n', /* glsl */`
        { float t = clamp( ( - transformed.z - 0.05 ) / 0.95, 0.0, 1.0 ); t *= t; transformed.xy += uBend * t; transformed.z += dot( uBend, uBend ) * 0.55 * t; }`] },
    });
    this.shaft = new THREE.Mesh(parts.Rod.geometry, pliant);
    this.crank = new THREE.Mesh(parts.Crank.geometry, mat);
    this.crank.position.copy(REEL);
    this.float = new THREE.Mesh(parts.Float.geometry, mat);
    this.hook = new THREE.Mesh(parts.Hook.geometry, mat);
    this.object.add(this.shaft, this.crank);
    parent.add(this.float, this.hook);
    this.float.name = 'float';
    this.hook.name = 'hook';
  }

  /** Somebody has just taken hold of it. */
  picked() { this.trail.length = 0; this.was = null; this.mode = 'in'; this.out = HANG; this.speed.set(0, 0, 0); this.end.copy(this._tip(this.tip)).y -= HANG; }

  /** Where the ring at its tip is. */
  _tip(out) {
    out.copy(TIP);
    out.x += this.bend.x; out.y += this.bend.y; out.z += this.bend.lengthSq() * 0.55;
    return out.applyQuaternion(this.object.quaternion).add(this.object.position);
  }

  /** From the world to its own space. */
  into(p, out) { return out.copy(p).sub(this.object.position).applyQuaternion(_q.copy(this.object.quaternion).invert()); }

  get hasLineOut() { return this.mode === 'out' || this.mode === 'on' || this.mode === 'up'; }
}

/** All the rods, and yours in particular: level.fishing. */
export class Fishing {
  constructor(level) {
    this.level = level;
    this.rods = Array.from({ length: RODS }, (_, i) => new Rod(level, i));
    this.time = 0;
    this.said = new Set();   // how to do what, this match (lessons.js)
    this.turns = new Turns();
    this.heavy = 40;         // seconds till something else than a fish could be on the hook
  }

  get atNight() { const { clock } = this.level.director; return clock.state === 'running' && isNight(clock.phase.id); }

  /** The hand you have it in (or true at a keyboard, false if it isn't yours). */
  _in(rod) {
    const { player } = this.level.ctx;
    return rod.heldBy && (player.hands.find((h) => h.held === rod) || player.desktopHeld === rod);
  }

  // ---------- every frame ----------

  /** Whoever's game it is. */
  update(dt) {
    if (!(dt > 0)) return;
    this.time += dt;
    this.heavy = max(0, this.heavy - dt);
    const others = this.level.ctx.net?.rodsOut?.() ?? [];
    for (const h of this.level.ctx.player.hands) if (h.fixture?.part === this && !this._in(h.fixture.rod)) this.level.releaseFixture(h); // (the rod has gone from under it)
    for (const rod of this.rods) {
      const hand = this._in(rod);
      if (hand) this._mine(rod, hand === true ? null : hand, dt);
      else this._others(rod, rod.heldBy ? others.find((o) => o.rod === rod.index) : null, dt);
      this._bend(rod, dt);
      this._show(rod);
      this._whirr(rod, dt);
    }
    if (!this.fetched && this.rods.some((r) => r.heldBy)) { this.fetched = true; fetchFish(); } // somebody's going fishing
  }

  /** One in your own hands. */
  _mine(rod, hand, dt) {
    const { player } = this.level.ctx, held = player.frozen ? 0 : hand ? hand.trigger : player.keys.has('KeyF') ? 1 : 0, squeeze = held > 0.5, began = squeeze && !rod.squeezed, ended = !squeeze && rod.squeezed;
    if (rod.mode === 'in' && fromBank(player.headPos.x, player.headPos.z) > -NEAR) this._teach('cast', 'Hold the trigger, swing the rod, and let go to cast it.', 'F: cast it where you look.');
    rod.told = null;
    rod._tip(rod.tip);
    // How fast you're moving the tip about (not how fast you are).
    const rel = _v.copy(rod.tip).sub(player.rig.position);
    if (rod.was) { rod.trail.push({ t: this.time, v: rel.clone().sub(rod.was).divideScalar(dt) }); while (rod.trail[0].t < this.time - 0.13) rod.trail.shift(); }
    (rod.was ||= new THREE.Vector3()).copy(rel);
    rod.runs = rod.winds = 0;
    if (rod.snapped > 0) rod.snapped -= dt;
    // Whoever has taken it off the hook has it now.
    if (rod.fish && rod.fish.heldBy !== 'line') { if (player.hands.some((h) => h.held === rod.fish)) learned('unhook'); rod.fish = null; this._windIn(rod); this.level.ctx.sfx.play('fish_wet', rod.end, { volume: 0.7 }); }

    if (rod.mode === 'in' && hand && began && rod.snapped <= 0) { rod.mode = 'armed'; this._buzz(rod, 0.25, 30); this._tick(rod, 0.6); }
    if (rod.mode === 'armed' && ended) this._cast(rod);
    const turn = this._cranked(rod, dt), reeled = rod.hasLineOut && !rod.flying ? this._reel(rod, turn, squeeze ? held : 0, dt) : 0;
    if (rod.mode === 'out' && !rod.flying) this._wait(rod, reeled, dt);
    if (rod.mode === 'on') this._fight(rod, reeled, dt);
    this._move(rod, dt);
    if (rod.flying) rod.runs = 0.25 + 0.03 * rod.speed.length();
    rod.winds = reeled / dt;
    if (rod.mode === 'on' && rod.end.y > WATER + 0.04) this._landed(rod);
    if (rod.mode === 'up') this._dangle(rod, dt);
    rod.squeezed = squeeze;
  }

  /**
   * One that isn't: in somebody else's hands, or lying somewhere. told: what that one's game says about it (see `mine`),
   * and what there is to hear of it is worked out from that.
   */
  _others(rod, told, dt) {
    if (rod.mode !== 'in' && !rod.told) this._drop(rod); // you've just let go of it
    const was = rod.told, { end: p, tip } = rod;
    rod.told = told;
    rod.squeezed = false;
    rod.runs = rod.winds = 0;
    rod._tip(tip);
    if (!told) {
      if (was) { if (was.strain > 0.95) this._sfx('line_snap', tip, 1); this._windIn(rod); }
      rod.fish = null;
      if (rod.heldBy) this._move(rod, dt); else { p.copy(tip).y -= HANG; rod.speed.set(0, 0, 0); }
      return;
    }
    if (!was) { p.set(told.x, told.y, told.z); this._sfx('rod_cast', tip, 1.2); }
    const wet = p.y < WATER + 0.05;
    rod.mode = told.up ? 'up' : told.on ? 'on' : 'out';
    rod.flying = told.flying;
    p.lerp(_v.set(told.x, told.y, told.z), 1 - exp(-13 * dt));
    if (!wet && p.y < WATER + 0.05 && fromBank(p.x, p.z) > 0) { this._sfx('plop', p, 0.8, { near: 6 }); this.level.lake.ring(p.x, p.z, 1); }
    if (told.on && was && !was.on) this._sfx('fish_splash', p, 0.8, { near: 5 });
    if (told.up && was && !was.up) { this._sfx('fish_wet', p, 1); this._sfx('fish_splash', p, 0.6, { near: 2.5 }); this._sfx(voiceOf(this.level.items[told.fish]?.species), p, 0.8, { near: 1.5 }); this.level.lake.ring(p.x, p.z, 1); }
    if (told.strain > STRAIN.creaks && !(was?.strain > STRAIN.creaks)) this._sfx('rod_strain', tip, 1);
    rod.strain = told.strain;
    const far = p.distanceTo(tip);
    if (rod.flying) rod.runs = 0.5;
    else {
      const comes = was ? rod.out - far : 0; // (so much nearer than it was: it has been wound in, or the rod has only been moved about a little)
      rod.turned += comes / REELS.knob;
      rod.comes = (rod.comes ?? 0) * exp(-6 * dt) + comes / dt * (1 - exp(-6 * dt));
      if (rod.comes > 0.2) rod.winds = rod.comes; else if (rod.comes < -0.35 && told.on) rod.runs = min(1, -0.6 * rod.comes);
      if (comes > 0) this._ticks(rod, rod.out, far, 0.3);
    }
    rod.out = far;
    const fish = this.level.items[told.fish];
    rod.fish = fish?.kind === 'fish' && fish.caught && fish.heldBy === 'remote' ? fish : null;
    if (rod.fish) this._hang(rod, dt);
  }

  // ---------- casting ----------

  _cast(rod) {
    const { player } = this.level.ctx, v = rod.speed, hand = this._in(rod) !== true;
    if (hand) { v.set(0, 0, 0); for (const s of rod.trail) if (s.v.lengthSq() > v.lengthSq()) v.copy(s.v); } else v.copy(player.headDir).multiplyScalar(THROW.keys / THROW.much); // (the tip at its fastest, just now)
    const fast = min(THROW.most, v.length() * THROW.much), flat = hypot(v.x, v.z);
    if (fast > THROW.drops && flat > 0.2 * v.length()) { // it goes in an arc, however late you let go of it
      const up = clamp(atan2(v.y, flat), ...THROW.up);
      v.set(v.x / flat * cos(up), sin(up), v.z / flat * cos(up)).multiplyScalar(fast);
    }
    rod.mode = 'out';
    rod.flying = true;
    rod.dip = 0;
    this._buzz(rod, 0.3, 60);
    this._sfx('rod_cast', rod.tip, clamp(v.length() / 6.5, 0.35, 1.4));
  }

  /** The end of the line, on its way: through the air, on the water, over the ground, or hanging there. */
  _move(rod, dt) {
    const { level } = this, { end: p, speed: v, tip } = rod, from = _u.copy(p), on = rod.mode === 'on', most = rod.flying ? LINE : rod.out;
    let down = 9.81, slows = rod.mode === 'up' ? 0.5 : 0.9;
    const wet = fromBank(p.x, p.z) > 0.05 && !(p.y > 0 && hasDock(p.x, p.z));
    if (on) { // it swims: see _fight
      const c = rod.catch;
      if (p.y < WATER) { down = 0; slows = 4; v.addScaledVector(c.way, c.push * 4 * dt); v.y += (clamp(max(bedAt(p.x, p.z) + 0.25, WATER - c.deep), -9, WATER) - p.y) * 5 * dt; }
    } else if (wet && !rod.flying && p.y < WATER + 0.01) { // it floats
      down = 0; slows = 5;
      v.y += (WATER - rod.dip + 0.004 * sin(this.time * 1.9) - p.y) * 60 * dt - v.y * min(1, 9 * dt);
      if (rod.bite > 0) v.addScaledVector(rod.drag, 2.2 * dt);
    }
    v.y -= down * dt;
    v.multiplyScalar(exp(-(rod.flying ? 0.2 : slows) * dt));
    p.addScaledVector(v, dt);
    if (rod.flying) {
      const step = _w.copy(p).sub(from), far = step.length(), hit = far > 1e-5 && level.world.sphereCast(from, 0.02, step.divideScalar(far), far, true);
      if (hit) {
        p.copy(from).addScaledVector(step, max(0, hit.distance - 0.005));
        v.addScaledVector(hit.normal, -1.25 * min(0, v.dot(hit.normal))).multiplyScalar(0.45);
        if (hit.normal.y > 0.5 && v.length() < 1.6) this._down(rod, false);
      } else if (p.y <= WATER && fromBank(p.x, p.z) > 0) this._down(rod, true);
    }
    // It doesn't go into the ground, or further off than there's line.
    const ground = on ? bedAt(p.x, p.z) + 0.1 : level.groundAt(p.x, p.z, p.y) + (rod.mode === 'up' ? 0.12 : 0.02), far = p.distanceTo(tip);
    if (p.y < ground) { p.y = ground; if (rod.flying) this._down(rod, false); v.multiplyScalar(exp(-8 * dt)); }
    if (rod.flying) rod.out = clamp(far, HANG, LINE);
    const over = tip.y - p.y, flat = hypot(p.x - tip.x, p.z - tip.z);
    if (far > most && on && most > over + 0.02) { const k = sqrt(most * most - over * over) / flat; p.x = tip.x + (p.x - tip.x) * k; p.z = tip.z + (p.z - tip.z) * k; } // (it doesn't leave the water till it's right under the tip)
    else if (far > most) p.sub(tip).multiplyScalar(most / far).add(tip);
    v.copy(p).sub(from).divideScalar(dt).clampLength(0, 18);
  }

  /** The float has come down. */
  _down(rod, wet) {
    rod.flying = false;
    rod.out = max(HANG, rod.end.distanceTo(rod.tip)) + 0.15;
    if (!wet) return;
    rod.end.y = WATER;
    const hard = -rod.speed.y;
    rod.speed.multiplyScalar(0.15);
    this._sfx('plop', rod.end, clamp(0.4 + hard * 0.1, 0.5, 1.1), { near: 6 });
    this.level.lake.ring(rod.end.x, rod.end.z, 1);
    rod.wait = rand(...WAITS);
    learned('cast');
    this._teach('hook', 'When the float goes under, pull the rod up.', 'When the float goes under, F: pull the rod up.');
  }

  // ---------- reeling in ----------

  /** How much line came in this frame, metres. turn: how far round the crank went. */
  _reel(rod, turn, trigger, dt) {
    const was = rod.out;
    let speed = max(trigger * REELS.trigger, turn * REELS.knob / dt);
    if (rod.mode === 'on') speed *= 0.75 * (1 - 0.7 * rod.catch.pull * rod.catch.power) - (rod.catch.kind < 0 ? 0.3 : 0); // (it's fighting you)
    if (rod.mode === 'up') speed = max(speed, 1.6); // the last bit comes in by itself
    if (speed <= 0.01) return 0;
    const least = HANG + (rod.mode === 'up' ? 0.05 : 0);
    rod.out = max(least, min(rod.out, rod.end.distanceTo(rod.tip) + 0.02) - speed * dt);
    const reeled = max(0, was - rod.out);
    if (turn <= 0) rod.turned += reeled / REELS.knob;
    if (this._ticks(rod, was, rod.out, 0.35 + 0.3 * rod.strain)) this._buzz(rod, 0.08 + 0.25 * rod.strain, 12);
    if (rod.mode === 'out' && rod.out <= HANG + 0.01) this._windIn(rod);
    return reeled;
  }

  /** Your other hand on the crank: how far round it went this frame, in radians. */
  _cranked(rod, dt) {
    let round = 0;
    for (const h of this.level.ctx.player.hands) {
      if (h.fixture?.rod !== rod) continue;
      const p = rod.into(h.position, _v).sub(REEL), a = atan2(p.z, p.y);
      if (p.length() > CRANK_SLIPS) { this.level.releaseFixture(h); continue; }
      if (hypot(p.y, p.z) > 0.012) { const d = near(a, h.fixture.at); h.fixture.at = a; if (abs(d) < 1.6) { round += abs(d); rod.turned += d; } }
      if (round > 0.02 && random() < dt * 14) this.level.ctx.player.buzz(h, 0.12 + 0.3 * rod.strain, 15);
    }
    return round;
  }

  /** Squeezing grip by the reel of the rod in your other hand: take hold of its crank. */
  take(h) {
    const rod = this.rods.find((r) => { const by = this._in(r); return by && by !== true && by !== h && r.into(h.position, _v).distanceTo(REEL) < CRANK_REACH; });
    if (!rod) return false;
    const p = rod.into(h.position, _v), side = p.x < 0 ? -1 : 1;
    p.sub(REEL);
    h.fixture = { part: this, rod, side, at: atan2(p.z, p.y) };
    rod.turned = h.fixture.at - (side > 0 ? 0 : PI);
    return true;
  }
  letGo() {}
  /** Where that hand is drawn: on the knob, however wide you're turning. */
  showHand(h) {
    const { rod, side, at } = h.fixture;
    h.shown.set(side * (KNOB.x + 0.012), REEL.y + KNOB.r * cos(at), REEL.z + KNOB.r * sin(at)).applyQuaternion(rod.object.quaternion).add(rod.object.position);
  }

  /** All of it back on the reel. */
  _windIn(rod) {
    rod.mode = 'in';
    rod.out = HANG;
    rod.flying = false;
    rod.wait = rod.bite = rod.dip = rod.strain = rod.over = 0;
    rod.tries = rod.catch = null;
  }

  // ---------- waiting ----------

  _wait(rod, reeled, dt) {
    const { end: p } = rod, deep = fromBank(p.x, p.z) > 0 ? WATER - bedAt(p.x, p.z) : 0, v = this._pulled(rod);
    if (rod.bite > 0) { // it has it in its mouth
      rod.dip = min(0.42, rod.dip + 1.6 * dt);
      rod.runs = 0.7;
      if ((rod.felt = (rod.felt ?? 0) - dt) <= 0) { rod.felt = 0.09; this._buzz(rod, 0.75, 70); }
      if (v > YANK || reeled > 0.004) { this._hooked(rod, deep); return; }
      if ((rod.bite -= dt) <= 0) { rod.bite = 0; rod.wait = rand(WAITS[0] * 0.8, WAITS[1] * 0.7); this._sfx('plop', p, 0.5, { near: 5 }); this.level.lake.ring(p.x, p.z, 0.6); }
      return;
    }
    rod.dip *= exp(-2.5 * dt);
    if (deep < DEEP || p.y > WATER + 0.05) { rod.tries = null; rod.wait = max(rod.wait, 3); return; }
    if (reeled > 0.004 || v > YANK) { rod.tries = null; rod.wait = max(rod.wait, 2.2); return; } // it has gone again
    if (rod.tries) {
      if ((rod.tries[0] -= dt) > 0) return;
      rod.tries.shift();
      if (rod.tries.length) { // it only tries it
        rod.dip = rand(0.035, 0.06);
        this._buzz(rod, 0.3, 45);
        this._tick(rod, 0.6, 1.15);
        this.level.lake.ring(p.x, p.z, 0.35);
        return;
      }
      rod.tries = null;
      rod.bite = BITES;
      rod.felt = 0;
      const a = rand(0, 2 * PI);
      rod.drag = new THREE.Vector3(sin(a), 0, cos(a));
      this._sfx('plop', p, 1, { rate: 0.75, near: 6 });
      this._sfx('fish_splash', p, 0.35, { rate: 0.85, near: 5 });
      this.level.lake.ring(p.x, p.z, 1);
      return;
    }
    if ((rod.wait -= dt * (this.atNight ? 1.25 : 1)) > 0) return;
    rod.tries = [0, ...Array.from({ length: 1 + floor(random() * 3) }, () => rand(0.5, 1.7))];
  }

  /** How hard you've pulled on the line just now: the tip's speed, away from the other end of it. */
  _pulled(rod) {
    const s = rod.trail[rod.trail.length - 1];
    if (!s) return 0;
    const away = _w.copy(rod.tip).sub(rod.end).normalize().add(UP).normalize();
    return s.v.length() > YANK && s.v.dot(away) > 0.3 * s.v.length() ? s.v.length() : 0;
  }

  _hooked(rod, deep) {
    const night = this.atNight, odd = this.heavy <= 0 && deep > HEAVY.deep && random() < (night ? HEAVY.night : HEAVY.day), kind = odd ? -1 : this.turns.bites(), look = floor(random() * LOOKS);
    const away = _v.copy(rod.end).sub(rod.tip).setY(0).normalize();
    rod.mode = 'on';
    rod.bite = 0;
    rod.catch = { kind, look, power: LIVES[kind]?.power ?? 0.8, lasts: odd ? 60 : TIRES, tired: 0, pull: odd ? 0 : 1, goes: !odd, next: odd ? 1e9 : 1.3, way: away.clone(), push: 1, deep: odd ? 2.2 : rand(0.5, 1.3), felt: 0, creak: 0, lost: 0 };
    rod.strain = 0.35;
    if (odd) this.heavy = HEAVY.rest;
    else { rod.fish = this.level.hookFish(kind, look); if (rod.fish) rod.fish.heldBy = 'line'; else rod.catch.asked = kind * LOOKS + look; }
    this._buzz(rod, 1, 180);
    this._sfx('fish_splash', rod.end, odd ? 0.5 : 1, { rate: odd ? 0.55 : rand(0.85, 1.05), near: 3 });
    this.level.lake.ring(rod.end.x, rod.end.z, 1);
    learned('hook');
    this._teach('reel', 'Turn the crank with your other hand, or hold the trigger. When it pulls, let it run.', 'Hold F to reel it in. When it pulls, let it run.');
  }

  /** (A guest's game: here's the one the host has given you. Is there still a line it's on?) */
  gotIt(fish) {
    const rod = this.rods.find((r) => r.catch?.asked === fish.look && !r.fish && this._in(r));
    if (!rod) return false;
    rod.catch.asked = null;
    rod.fish = fish;
    fish.heldBy = 'line';
    return true;
  }

  // ---------- it's on ----------

  _fight(rod, reeled, dt) {
    const c = rod.catch, { end: p } = rod, odd = c.kind < 0, reeling = reeled > 0.001;
    // By turns it lets itself be pulled and tears away, more and more feebly.
    if ((c.next -= dt) <= 0) {
      c.goes = !c.goes && c.tired < 0.92;
      c.next = c.goes ? rand(0.8, 1.9) * (1.1 - 0.5 * c.tired) : rand(1.1, 2.6) * (1 + c.tired);
      if (c.goes) {
        const a = atan2(p.x - rod.tip.x, p.z - rod.tip.z) + rand(-1.3, 1.3);
        c.way.set(sin(a), 0, cos(a));
        if (p.y > WATER - 0.9) this._sfx('fish_splash', p, 0.25 + 0.4 * (1 - c.tired), { rate: rand(0.85, 1.15), near: 3 });
      }
    }
    c.pull += clamp((c.goes ? (1 - 0.6 * c.tired) : 0) - c.pull, -2.5 * dt, 3.5 * dt);
    c.tired = min(1, c.tired + dt * (reeling ? 1.3 : 0.7) / c.lasts);
    // Not up onto the bank, or in under the dock.
    if (fromBank(p.x + c.way.x, p.z + c.way.z) < 1 || hasDock(p.x + c.way.x, p.z + c.way.z, 0.4)) { const [bx, bz] = [p.x - rod.tip.x, p.z - rod.tip.z], l = hypot(bx, bz) || 1; c.way.set(bx / l, 0, bz / l); }
    c.push = 0.25 + 1.5 * c.pull;
    if (!reeling && c.pull > 0.35 && !odd) { // it runs, and takes line with it
      rod.out = min(LINE, rod.out + c.pull * (0.9 + c.power) * dt);
      rod.turned -= c.pull * (0.9 + c.power) * dt / REELS.knob;
      rod.runs = 0.35 + 0.65 * c.pull;
    }
    const strain = odd ? (reeling ? 0.62 : 0.3) : reeling ? 0.3 + 0.25 * TUG + (0.45 + 0.75 * TUG) * c.pull : 0.12 + 0.28 * TUG * c.pull;
    rod.strain += (strain - rod.strain) * (1 - exp(-STRAIN.rate * dt));
    if ((c.felt -= dt) <= 0) { c.felt = 0.08; const much = odd ? 0.18 : 0.1 + 0.5 * c.pull * c.power + 0.35 * max(0, rod.strain - 0.6); this._buzz(rod, min(1, much * rand(0.7, 1.2)), 55); }
    if (rod.strain > STRAIN.creaks && (c.creak -= dt) <= 0) { c.creak = rand(0.6, 0.9); this._sfx('rod_strain', rod.tip, 0.6 + 0.8 * smooth(rod.strain, 0.7, 1), { rate: 0.8 + 0.4 * rod.strain }); }
    rod.over = rod.strain > 1 ? rod.over + dt : 0;
    if (rod.over > STRAIN.snaps) { this._snap(rod); return; }
    if (odd) { this._heavy(rod); return; }
    // Nearly in, but the host hasn't said which one it is yet.
    if (!rod.fish) {
      rod.out = max(rod.out, rod.tip.y - WATER + 0.35);
      if ((c.lost += dt) > 5) { this._getsAway(rod); return; }
    }
    if (rod.fish) this._hang(rod, dt);
  }

  /** Not a fish. It comes along slowly, dead weight, and when it's right there it looks at you. */
  _heavy(rod) {
    const { end: p, tip } = rod, c = rod.catch, flat = hypot(p.x - tip.x, p.z - tip.z);
    c.deep = lerp(0.9, 2.4, smooth(flat, 1.5, 7));
    rod.out = max(rod.out, tip.y - WATER + 0.9);
    if (flat > 2.1 && rod.out > tip.y - WATER + 0.95) return;
    this.level.lake.haunts.start('caught', { x: p.x, z: p.z });
    this._buzz(rod, 1, 500);
    this._snap(rod);
  }

  _snap(rod) {
    this._sfx('line_snap', rod.tip, 1);
    this._buzz(rod, 1, 160);
    rod.whip.multiplyScalar(-2);
    if (rod.catch?.kind >= 0) this._teach('slack', 'Stop reeling while it pulls, or the line breaks.');
    this._letSlip(rod);
    this._windIn(rod);
    rod.snapped = 2.2; // (you tie on another)
    rod.end.copy(rod.tip).y -= HANG;
  }

  _getsAway(rod) { this._letSlip(rod); this._windIn(rod); rod.end.copy(rod.tip).y -= HANG; rod.speed.set(0, 0, 0); }

  /** What was on the hook isn't any more. */
  _letSlip(rod) {
    const { fish } = rod;
    rod.fish = null;
    if (!fish || fish.heldBy !== 'line') return;
    fish.heldBy = null;
    this.level.onRelease(fish, rod.speed.clone().clampLength(0, 3));
  }

  /** You've let go of the rod. */
  _drop(rod) { this._letSlip(rod); this._windIn(rod); }

  // ---------- it's up ----------

  _landed(rod) {
    const p = rod.end, c = rod.catch;
    rod.mode = 'up';
    this.turns.had(c.kind);
    rod.strain = 0.3 + 0.3 * c.power;
    this._sfx('fish_wet', p, 1);
    this._sfx('fish_splash', p, 0.8, { near: 2.5 });
    this._sfx(voiceOf(c.kind), p, 0.8, { near: 1.5 });
    this.level.lake.ring(p.x, p.z, 1);
    this._buzz(rod, 0.8, 150);
    learned('reel');
    if (this.said.has('slack')) learned('slack');
    this._teach('unhook', 'Take it off the hook with your other hand.', 'E: take it off the hook.');
  }

  /** It hangs there, and doesn't want to. */
  _dangle(rod, dt) {
    const c = rod.catch;
    if (!rod.fish) { this._windIn(rod); return; }
    if ((c.next -= dt) <= 0) {
      c.next = rand(0.5, 2.2);
      const hard = rand(0.5, 1.4);
      rod.speed.x += rand(-1, 1) * hard; rod.speed.z += rand(-1, 1) * hard; rod.speed.y += 0.6 * hard;
      this._sfx('fish_flop', rod.end, 0.6 + 0.4 * hard);
      this._buzz(rod, 0.35 * hard, 70);
      rod.whip.y -= 0.6 * hard;
      rod.spun = (rod.spun ?? 0) + rand(-1.6, 1.6) * hard;
      rod.fish.flop?.(hard);
    }
    this._hang(rod, dt);
  }

  /** Where the fish on it is: its mouth at the hook, the rest of it behind (or below) that. */
  _hang(rod, dt) {
    const { fish, end: p, tip } = rod, line = _v.copy(tip).sub(p).normalize();
    if (rod.mode !== 'up') { const c = rod.catch, a = 0.35 * sin(this.time * 11) * (0.3 + (c?.pull ?? 0.5)); line.y *= 0.3; line.applyAxisAngle(UP, a).normalize(); }
    // It turns on the line, this way and that, but always comes round to you again.
    rod.spin = (rod.spin ?? 0.9) + dt * ((rod.spun ?? 0) - 0.25 * (rod.spin ?? 0.9));
    rod.spun = (rod.spun ?? 0) * exp(-0.7 * dt) - 1.6 * rod.spin * dt + 0.5 * dt * sin(this.time * 0.6 + rod.index * 2);
    fish.hang(p, line, rod.spin, dt, rod.mode === 'up');
  }

  // ---------- at a keyboard ----------

  /** A click, or F: cast it, or strike. (Holding F reels: see _mine.) */
  desktopTap(rod) {
    if (rod.mode === 'in' && rod.snapped <= 0) this._cast(rod);
    else if (rod.mode === 'out' && rod.bite > 0) this._hooked(rod, max(DEEP, WATER - bedAt(rod.end.x, rod.end.z)));
  }

  /** Where it's held at a keyboard: in front of you, to the right, its tip up. right: which way that is. */
  desktopHold(rod, right, dt) {
    const { headPos, headDir, yaw } = this.level.ctx.player, o = rod.object, up = rod.mode === 'up' ? 0.62 : rod.hasLineOut ? 0.5 : 0.85;
    rod.raised = lerp(rod.raised ?? up, up + 0.3 * smooth(rod.strain, 0.4, 1), 1 - exp(-8 * dt));
    o.position.copy(headPos).addScaledVector(right, 0.2).add(_v.set(headDir.x, 0, headDir.z).normalize().multiplyScalar(0.36)).y -= 0.27;
    o.quaternion.setFromEuler(new THREE.Euler(rod.raised, yaw + 0.12, 0, 'YXZ'));
  }

  /** E: what hangs from it, into your hand instead of the rod. */
  desktopTake(player) {
    const rod = player.desktopHeld;
    if (rod?.kind !== 'rod' || rod.mode !== 'up' || !rod.fish) return false;
    const { fish } = rod;
    learned('unhook');
    rod.fish = null;
    this._windIn(rod);
    player.desktopHeld = fish;
    fish.heldBy = 'desktop';
    rod.heldBy = null;
    this.level.onRelease(rod, new THREE.Vector3());
    this.level.ctx.sfx.play('grab');
    return true;
  }

  // ---------- what you see of it ----------

  /** It's a whippy old thing: it bends towards whatever pulls at its tip, and swings after your hand. */
  _bend(rod, dt) {
    const pull = rod.hasLineOut && !rod.flying ? 0.02 + 0.34 * rod.strain : 0.012, to = rod.into(rod.end, _v).sub(TIP);
    to.normalize().multiplyScalar(pull);
    const k = 190, s = rod.trail[rod.trail.length - 1];
    let x = to.x, y = to.y;
    if (s && rod.heldBy && rod.heldBy !== 'remote') { const w = _w.copy(s.v).applyQuaternion(_q.copy(rod.object.quaternion).invert()); x -= clamp(w.x * 0.012, -0.12, 0.12); y -= clamp(w.y * 0.012, -0.12, 0.12); }
    for (let left = min(dt, 0.05); left > 1e-6; left -= 0.008) {
      const h = min(0.008, left);
      rod.whip.x += ((x - rod.bend.x) * k - rod.whip.x * 13) * h;
      rod.whip.y += ((y - rod.bend.y) * k - rod.whip.y * 13) * h;
      rod.bend.addScaledVector(rod.whip, h);
    }
    if (!rod.heldBy) { rod.bend.multiplyScalar(exp(-12 * dt)); rod.whip.set(0, 0); }
    rod.bend.clampLength(0, 0.42);
  }

  _show(rod) {
    const { line, float, hook, dot, object: o } = rod, eye = this.level.ctx.player.headPos, seen = o.visible && o.position.distanceTo(eye) < 26, gone = rod.snapped > 0;
    line.visible = seen && !gone;
    if (!float) return;
    float.visible = hook.visible = seen && !gone;
    dot.visible = false;
    float.scale.setScalar(1);
    rod.crank.rotation.x = rod.turned % (2 * PI);
    if (!seen || gone) return;
    const tip = rod._tip(rod.tip), at = rod.spots;
    if (!rod.heldBy) { // put away on the rod
      float.position.copy(STOWED.float).applyQuaternion(o.quaternion).add(o.position);
      float.quaternion.copy(o.quaternion).multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), 1.45));
      hook.position.copy(STOWED.hook).applyQuaternion(o.quaternion).add(o.position);
      hook.quaternion.copy(o.quaternion).multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), -1.75));
      at.forEach((p, i) => p.lerpVectors(tip, float.position, i / (SPOTS - 1)));
    } else {
      const { end } = rod, fish = rod.mode === 'on' || rod.mode === 'up', lies = rod.mode === 'out' && !rod.flying, way = _v.copy(tip).sub(end), far = way.length();
      way.divideScalar(far || 1);
      if (fish) { // the float is a little way up the line from what's on it
        hook.position.copy(end);
        float.position.copy(end).addScaledVector(way, min(0.24, far * 0.5));
        float.quaternion.setFromUnitVectors(UP, way);
        hook.quaternion.copy(float.quaternion);
      } else {
        float.position.copy(end);
        if (lies) float.quaternion.setFromAxisAngle(_w.set(way.z, 0, -way.x).normalize(), 0.12 + 0.1 * sin(this.time * 1.3) + min(0.5, rod.dip * 5));
        else float.quaternion.setFromUnitVectors(UP, way);
        hook.position.copy(end).addScaledVector(lies ? UP : way, -HOOK);
        hook.quaternion.copy(lies ? _q.identity() : float.quaternion);
      }
      // The line: straight when there's a pull on it, sagging when there isn't.
      const to = lies ? float.position : hook.position, slack = max(0, rod.out - far), taut = rod.flying ? 0.25 : fish ? 0 : 1, sag = rod.hasLineOut ? taut * min(far * 0.22, 0.04 * far + 0.61 * sqrt(slack * far)) : 0;
      at.forEach((p, i) => { const u = i / (SPOTS - 1); p.lerpVectors(tip, to, u); p.y -= 4 * sag * u * (1 - u); if (p.y < WATER && !fish && to.y > WATER - 0.1 && fromBank(p.x, p.z) > 0) p.y = WATER + 0.004; });
      if (rod.hasLineOut && !fish) {
        const lost = 1 - PS1.throughMist(eye, float.position), far = float.position.distanceTo(eye);
        dot.visible = lost > 0.3 && float.position.y > WATER - 0.08 && far < SEEN[1];
        dot.position.copy(float.position).y += 0.02 + 0.002 * far;
        dot.scale.setScalar(0.035 + 0.0075 * far);
        dot.material.opacity = 0.85 * smooth(lost, 0.3, 0.9) * (1 - smooth(far, ...SEEN));
        float.scale.setScalar(1 + 0.08 * min(8, far)); // (a little bigger than it is, out there)
      }
    }
    const shade = lerp(0.55, 0.16, this.level.director.dark);
    at.forEach((p, i) => {
      const away = _v.copy(eye).sub(p), wide = max(THICK, away.length() * THIN);
      _w.copy(at[min(SPOTS - 1, i + 1)]).sub(at[max(0, i - 1)]).cross(away).normalize().multiplyScalar(wide);
      const seen = p.y < WATER - 0.02 && fromBank(p.x, p.z) > 0 ? 0.15 : 0.85 * PS1.throughMist(eye, p) ** 0.6;
      for (const s of [0, 1]) { _u.copy(p).addScaledVector(_w, s ? 1 : -1).toArray(rod.sides.array, (i * 2 + s) * 3); rod.fades.setXYZW(i * 2 + s, shade, shade * 0.97, shade * 0.85, seen); }
    });
    rod.sides.needsUpdate = rod.fades.needsUpdate = true;
  }

  /** Only the ones near enough to be seen through the mist. */
  draw(eye, far) { for (const r of this.rods) if (r.shaft) r.shaft.visible = r.crank.visible = r.object.position.distanceTo(eye) < far + 1.5; }

  // ---------- what you're told, hear and feel ----------

  /** How something is done, said to you alone: once a match, until you've done it. hands: in a headset, keys: at a keyboard. */
  _teach(what, hands, keys = hands) {
    if (this.said.has(what) || knows(what)) return;
    this.said.add(what);
    const { player, renderer } = this.level.ctx;
    this.level.forYou(() => player.banner('', renderer?.xr?.isPresenting ? hands : keys, PALE));
  }
  _sfx(name, at, volume = 1, opts = {}) { this.level.ctx.sfx.play(name, at, { volume, ...opts }); }

  /** Its reel, and what comes from there: a tick of it... */
  _spool(rod) { return _v.copy(REEL).applyQuaternion(rod.object.quaternion).add(rod.object.position); }
  _tick(rod, volume, rate = 1) { this._sfx('reel_click', this._spool(rod), 1.7 * volume, { rate: rate * rand(0.92, 1.08) }); }
  /** ...one for every 11 cm of line that come in, as long as that's slow enough to tell them apart... */
  _ticks(rod, was, now, volume) {
    if (floor(was / 0.11) === floor(now / 0.11)) return false;
    if (rod.pace < WHIRR[1]) this._tick(rod, volume * (1 - smooth(rod.pace, ...WHIRR)));
    return true;
  }
  /** ...and the whirr of it when it's quicker than that, or when the line runs off it. */
  _whirr(rod, dt) {
    rod.pace += (rod.winds - rod.pace) * (1 - exp(-9 * dt)); // (nobody turns a crank evenly)
    this._hum(rod, 'reel_wind', 1.15 * smooth(rod.pace, ...WHIRR), clamp(0.6 + 0.45 * rod.pace, 0.65, 1.35));
    this._hum(rod, 'reel_run', 1.05 * rod.runs, 0.8 + 0.35 * rod.runs);
  }
  _hum(rod, name, loud, rate) {
    if (loud < 0.02) loud = 0;
    if (!loud && !rod.hums[name]) return;
    rod.hums[name] = loud;
    this.level.ctx.sfx.loop(name, loud, 0.12, this._spool(rod), { as: `${name} ${rod.index}`, rate });
  }

  _buzz(rod, strength, ms) { const h = this._in(rod); if (h && h !== true) this.level.ctx.player.buzz(h, strength, ms); }

  /** What the others have to know about the rods in your hands: which have a line out, is there something on that and is it up, where its end is, what pull there's on it, and which of level.items it is (-1: that isn't known yet). */
  get mine() {
    return this.rods.filter((r) => r.hasLineOut && this._in(r)).map((r) => ({
      rod: r.index, on: r.mode === 'on' || r.mode === 'up', up: r.mode === 'up', flying: r.flying, x: r.end.x, y: r.end.y, z: r.end.z, strain: r.strain, fish: r.fish ? this.level.items.indexOf(r.fish) : -1,
    }));
  }
}
