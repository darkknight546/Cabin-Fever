// What the monsters have in common (the Hollows in hollow.js, the Stilt in stilt.js, the crawler in
// crawler.js): the model and how its body moves, its hitbox, seeing and being seen, and getting from
// one place to another. (Up on the roof and down again: climber.js.)
//
// They only ever get about on foot. They come in out of the dark from far away, and they leave the
// same way: nothing appears near you, and nothing vanishes while you could be looking at it.
//
// The director decides when and where; hollow.js and stilt.js decide what they do about it. All of
// that runs on the host's game. animate() runs on everyone's.
import * as THREE from 'three';
import { loadModel } from '../models.js';
import * as PS1 from '../ps1.js';
import { PostCollider, segmentBlocked } from '../collision.js';
import { Steer, ClipBlend, SpeedGauge, smoothstep } from './gait.js';
import { Feet, HeadTurn, BonePose, measureWalk } from './feet.js';
import { dodge } from './nav.js';

const { clamp } = THREE.MathUtils;
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3();
const _say = new THREE.Vector3(), _from = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _to = { x: 0, z: 0 };
const canHide = (c) => c.blocksSight; // a railing or a window bar hides nothing
export const STRIDE = 0.6; // metres up or down that they take in one step

export const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const rand = (a, b) => a + Math.random() * (b - a);
export const pick = (list) => list[Math.floor(Math.random() * list.length)];
/** One of these trunks: a bare one if there is one, because a pine's branches hide a face that looks round it. */
export const pickTrunk = (list) => { const bare = list.filter((t) => t.bare); return pick(bare.length ? bare : list); };

/** The one of these entrances nearest a point. */
export const nearestOf = (entrances, p) => [...entrances].sort((a, b) => flat(a.center, p) - flat(b.center, p))[0];

/** The head nearest a point (null if there are none). */
export function nearest(heads, p) {
  let best = null, bd = Infinity;
  for (const h of heads) { const d = flat(h.pos, p); if (d < bd) { bd = d; best = h; } }
  return best;
}

/** Boxes round some triangles (their corners in a row), halved along the longest side until each is small. */
function boxesRound(corners, out = []) {
  const box = new THREE.Box3().setFromPoints(corners), size = box.getSize(_v);
  const along = size.x > size.y && size.x > size.z ? 'x' : size.y > size.z ? 'y' : 'z';
  if (size[along] > 0.18) {
    const middle = (box.min[along] + box.max[along]) / 2, halves = [[], []];
    for (let i = 0; i < corners.length; i += 3) {
      const three = corners.slice(i, i + 3);
      halves[three[0][along] + three[1][along] + three[2][along] < middle * 3 ? 0 : 1].push(...three);
    }
    if (halves[0].length && halves[1].length) { for (const h of halves) boxesRound(h, out); return out; }
  }
  out.push(box);
  return out;
}

const skins = new WeakMap(); // geometry -> what fleshOf made of it, for everyone who wears it

/**
 * What there is of a model to hit: small boxes all over its skin, in the space of the bone that
 * carries each bit, so they go where it goes. [{bone, boxes}, ...]
 */
function fleshOf(model) {
  const flesh = [];
  model.traverse((m) => {
    if (!m.isSkinnedMesh) return;
    const { bones, boneInverses } = m.skeleton;
    if (!skins.has(m.geometry)) {
      const { index, attributes: { position, skinIndex, skinWeight } } = m.geometry, held = new Map();
      for (let t = 0; t < index.count; t += 3) {
        const first = index.getX(t); // the triangle goes with the bone that has the most hold on its first corner
        let k = 0;
        for (let j = 1; j < 4; j++) if (skinWeight.getComponent(first, j) > skinWeight.getComponent(first, k)) k = j;
        const b = skinIndex.getComponent(first, k);
        if (!held.has(b)) held.set(b, []);
        for (let j = 0; j < 3; j++) held.get(b).push(new THREE.Vector3().fromBufferAttribute(position, index.getX(t + j)).applyMatrix4(m.bindMatrix).applyMatrix4(boneInverses[b]));
      }
      skins.set(m.geometry, [...held].map(([b, corners]) => [b, boxesRound(corners)]));
    }
    for (const [b, boxes] of skins.get(m.geometry)) flesh.push({ bone: bones[b], boxes });
  });
  return flesh;
}

export class Walker {
  /**
   * @param {object} level  {group, world, forest, addCollider, groundAt(x, z, y, walking), hemIn(p)}
   * @param {object} kind   what sort of monster (HOLLOW, STILT):
   *   name: which model it is (models.js), and which sounds it makes
   *   gaits: {Walk: metres a second its walk clip was made for, Run: ...}
   *   band: the speeds it changes from one to the other at, if they don't mix (gait.js)
   *   stride: (speed) => metres its two steps cover at that speed
   *   steer: how it turns and gets going (gait.js)      legs, neck: bone names (feet.js)
   *   face: where its face is, from the last of its neck bones (metres, in that bone's axes)
   *   feet: how it lifts its feet (feet.js)
   *   climb, leap: how it gets up a wall (climb.js), and down again (climber.js)
   *   paced: {clip: metres a second}, for a gallop on hands and feet that the clip puts down itself, and
   *   lands: {clip: when in it they come down, seconds}, to be heard
   *   lean, recoil, lunge: how much it leans into its walk, back from a blow and into its own (radians, metres)
   *   fades, once, pingPong, standIn: how its clips are played (gait.js)
   *   height, hips, girth: its size, metres             room: what it needs either side to walk
   *   stoop: how much further back it keeps behind a trunk, because its head hangs out ahead of it
   *   snapScale: its share of the PS1 vertex wobble (low, so its movement reads smooth)
   */
  constructor(level, sfx, kind) {
    this.level = level;
    this.sfx = sfx;
    this.kind = kind;
    this.woods = level.forest;
    this.trees = level.forest.trees; // [{x, z, r, bare}]
    this.root = new THREE.Group();   // where it stands, facing -Z
    this.root.visible = false;
    this.body = new THREE.Group();   // held, leaned and lowered over its feet
    this.root.add(this.body);
    level.group.add(this.root);
    this.state = 'away';
    this.timer = 0;
    this.seq = 0;                    // counts clip starts, so other players' games restart one-shots too
    this.after = undefined;          // the id of whoever it's after (null: you, playing alone)
    this.steer = new Steer(this.root, kind.steer);
    this.gauge = new SpeedGauge();
    this.actions = {};
    this.blend = this.feet = this.head = null;
    this._near = [];
    this._memo = { lump: null, side: 1 };
    this._held = { x: 0, z: 0, time: 0, squeeze: 0 };
    this._stood = { x: 0, y: NaN, z: 0, ground: 0 }; // where it was at the end of its last step, and how high the ground was there
    this._shown = null;
    this._speed = 0; this._lean = 0; this._bank = 0; this._yaw = 0;
    this.strides = 1;                // how much of its stride it takes
    this._since = { Flinch: 9, Strike: 9 }; // seconds since each began
    // Solid to your head (you can't walk through it), but your hands don't stick to it.
    this.hitbox = [0, 1].map(() => {
      const c = level.addCollider(new PostCollider(_v.set(0, 0, 0), _w.set(0, 1, 0), kind.girth, kind.girth, this));
      c.enabled = c.blocksHands = c.blocksSight = false;
      return c;
    });
    this._load();
  }

  _load() { loadModel(this.kind.name).then((model) => this.dress(model)); }

  /** Its body has arrived. (Until then there's nothing of it to see.) */
  dress({ scene: m, animations }) {
    const kind = this.kind;
    PS1.convert(m, { snapScale: kind.snapScale });
    m.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
    const bone = (n) => m.getObjectByName(n);
    const legs = kind.legs.map(([hip, knee, foot, toe]) => ({ hip: bone(hip), knee: bone(knee), foot: bone(foot), toe: [toe ?? []].flat().map(bone).filter(Boolean) }));
    const neck = kind.neck.map(bone).filter(Boolean);
    const clip = (n) => animations.find((a) => a.name === n);
    if (legs.length && clip('Walk') && legs.every((l) => l.hip && l.knee && l.foot)) {
      this.feet = new Feet(this.root, this.body, legs, measureWalk(m, legs, clip('Walk'), clip('Idle'), kind.feet.tiptoe), kind.feet);
      this.feet.onStep = (at) => this._footfall(at);
    }
    if (neck.length) this.head = new HeadTurn(this.root, neck, kind.look);
    this.face = neck[neck.length - 1] || null;
    this.flesh = fleshOf(m);
    this.body.add(m);
    const own = this._ownMoves(m, animations);
    this.pose = new BonePose([...new Set([...(this.feet ? legs.flatMap((l) => [l.hip, l.knee, l.foot, ...l.toe]).filter(Boolean) : []), ...neck, ...own.bones])]);
    const mixer = new THREE.AnimationMixer(m);
    for (const a of [...animations, ...own.clips]) this.actions[a.name] = mixer.clipAction(a);
    this.blend = new ClipBlend(mixer, this.actions, {
      gaits: kind.gaits, stride: this.feet ? (v) => kind.stride(v) * this.strides : null, band: kind.band, paced: kind.paced, fades: kind.fades,
      once: kind.once || ['Strike', 'Flinch', 'ClimbIn'], pingPong: kind.pingPong || ['Peek'],
      standIn: { Flinch: 'Idle', ClimbIn: 'Idle', Strike: 'Idle', ...kind.standIn },
    });
    this.blend.play(this._wanted || 'Idle');
  }

  /** Clips it has besides the model's own, and the bones that are bent by anything but its clips, legs and neck. */
  _ownMoves() { return { clips: [], bones: [] }; }

  // ---------- how it moves its body (everyone's game) ----------

  /** Blend over to a clip. Idle and Walk are one on-foot blend, by how fast it's going. `again`: from the top. */
  play(name, again = false) {
    if (name === this._wanted && !again) return;
    this._wanted = name;
    this.seq = (this.seq + 1) % 1000;
    if (name in this._since) this._since[name] = 0;
    this._start(name);
  }

  _start(name) { this.blend?.play(name, true); }

  /**
   * A clip that carried its body some way is over, and it has just been put where that left it: into the
   * next one here and now, or it would be drawn once in the wrong place.
   */
  _carryOn(name, heads) {
    this.play(name);
    this.gauge.reset();
    this.animate(0, heads);
  }

  /** @param heads  every player's head: {pos}. It looks at the nearest. */
  animate(dt, heads = []) {
    const shown = this.root.visible;
    if (shown !== this._shown) {
      this._shown = shown;
      for (const c of this.hitbox) c.enabled = shown;
      this.gauge.reset();
      this.feet?.reset();
      this._speed = this._lean = this._bank = 0;
      this._yaw = this.root.rotation.y;
    }
    if (!shown) return;
    const speed = this.gauge.update(dt, this.root.position, this.root.rotation.y);
    this.pose?.undo();
    if (this.feet && this.blend.moving(Math.abs(speed)) < 0.02) this.blend.cue(this.feet.first);
    const strides = this._along();
    this.blend?.update(dt, speed * strides, this.gauge.gone * strides);
    this.pose?.keep();
    for (const k in this._since) this._since[k] += dt;
    this._hold(dt, speed);
    this._carry(dt);
    if (this.feet) {
      this.feet.height = this.body.position.y;
      this.feet.update(dt, {
        walk: this.blend.phase, rate: this.blend.rate, speed, moving: this.blend.moving(speed),
        on: this.afoot, groundAt: (x, z) => this._floorAt(x, z), lies: this._lies,
      });
    }
    this._grip(dt);
    this._landings();
    this.head?.update(dt, this.gaze(heads));
    this._fitHitbox();
  }

  /** Is it standing or walking (its feet on the ground)? */
  get afoot() { return true; }

  /** How high the ground is that it would put a foot on, and (if that isn't flat) how it's tilted there. */
  _floorAt(x, z) { return this.level.groundAt(x, z, this.root.position.y + STRIDE); }
  get _lies() { return null; }

  /** Its whole body, once it's held as it should be, and then its hands and feet: on a wall, a roof, the stairs, or in the air (climber.js). */
  _carry() {}
  _grip() {}

  /** How far its hands and feet have to go for every metre that it gets on: up or down a slope that's more. */
  _along() { return 1; }

  /** How it holds its body: into its walk, into its turns, back from a blow, forward into its own. */
  _hold(dt, speed) {
    const k = 1 - Math.exp(-dt * 6), { lean = 1, recoil = 0.38, lunge = 0.2 } = this.kind;
    const push = dt > 0 ? clamp((speed - this._speed) / dt, -4, 4) : 0;
    this._speed = speed;
    let turn = this.root.rotation.y - this._yaw;
    if (turn > Math.PI) turn -= Math.PI * 2; else if (turn < -Math.PI) turn += Math.PI * 2;
    this._yaw = this.root.rotation.y;
    this._lean += ((speed * 0.028 + push * 0.018) * lean - this._lean) * k;
    this._bank += (clamp((dt > 0 ? turn / dt : 0) * speed * 0.03, -0.12, 0.12) * lean - this._bank) * k;
    const { Flinch, Strike } = this._since;
    const back = recoil * (Flinch < 0.14 ? smoothstep(Flinch / 0.14) : Math.exp(-(Flinch - 0.14) * 3.5));
    const out = lunge * (Strike < 0.7 ? Math.sin(Math.PI * smoothstep((Strike / 0.7) ** 0.7)) : 0);
    this.body.rotation.set(back - this._lean - out * 0.65, 0, this._bank);
    this.body.position.set(0, 0, back * 0.3 - out);
  }

  /** Who it's looking at (a point), or null to look straight ahead. */
  gaze() { return null; }

  _fitHitbox() {
    const p = this.root.position, { hips, height } = this.kind;
    const mid = _v.set(p.x, p.y + hips, p.z);
    if (this.face) this.face.getWorldPosition(_w);
    else _w.set(p.x, p.y + height, p.z);
    _w.y += 0.08;
    this.hitbox[0].setEnds(_u.set(p.x, p.y + 0.1, p.z), mid);
    this.hitbox[1].setEnds(mid, _w);
  }

  /** Where its face is, in the world. */
  facePos(out = new THREE.Vector3()) {
    if (this.face && this._shown) {
      this.face.updateWorldMatrix(true, false); // it may have moved since the last frame was drawn
      return this.face.localToWorld(out.fromArray(this.kind.face || [0, 0, 0]));
    }
    return out.copy(this.root.position).setY(this.root.position.y + this.kind.height);
  }

  /** Did something this big (a hammer's head) touch its body on the way from one point to another? */
  hitTest(from, to, size = 0.08) {
    if (!this.root.visible) return false;
    if (!this.flesh) return this.hitbox.some((c) => c.penetration(to, size, _v) > 0); // its body hasn't loaded yet
    if (flat(to, this.root.position) > 4) return false;
    const steps = Math.max(1, Math.ceil(from.distanceTo(to) / 0.04));
    return this.flesh.some(({ bone, boxes }) => {
      const s = _u.setFromMatrixColumn(bone.matrixWorld, 0).length();
      _m.copy(bone.matrixWorld).invert();
      _v.copy(from).applyMatrix4(_m);
      _w.copy(to).applyMatrix4(_m);
      for (let i = 0; i <= steps; i++) {
        _u.lerpVectors(_v, _w, i / steps);
        if (boxes.some((box) => box.distanceToPoint(_u) * s < size)) return true;
      }
      return false;
    });
  }

  // ---------- sounds ----------

  /** Is it about? What it has to say stops when it isn't (sfx.js). */
  get there() { return this.root.visible; }

  /** Where the noise it makes comes from: its mouth, or its feet. */
  soundFrom(out, low = false) {
    if (low) { const p = this.root.position; out.x = p.x; out.y = p.y; out.z = p.z; return out; }
    const f = this.facePos(_say);
    out.x = f.x; out.y = f.y; out.z = f.z;
    return out;
  }

  /** It makes a noise, out of its mouth (or `low`, down by its feet), and that goes wherever it goes. */
  say(name, { low = false, ...how } = {}) { this.sfx.play(name, this.soundFrom(_from, low), { ...how, low, of: this }); }

  // (Its steps and its muttering are worked out for your own ears, on everyone's game.)

  _footfall(at) {
    if (!this._ear || flat(this._ear, at) > 18) return;
    const { volume, rate } = this.kind.step;
    this.sfx.play(this.level.isInside(at) ? 'floor_step' : 'creature_step', at, { volume: volume * rand(0.85, 1.1), rate: rate * rand(0.93, 1.07) });
  }

  /** A gallop's own: each time the clip puts a hand or a foot down. */
  _landings() {
    const name = this.blend?.active, lands = this.kind.lands?.[name], action = lands && this.blend.actions[name];
    const was = this._beat;
    this._beat = action ? action.time : null;
    if (!action || was === null || was === undefined) return;
    const round = action.getClip().duration, since = (t) => (t - was + round) % round;
    for (const t of lands) if (since(t) > 0 && since(t) <= since(action.time)) this._footfall(this.root.position);
  }

  _sounds(dt, ctx) {
    this._ear = ctx.ears;
    if (!this.root.visible) return;
    const d = flat(ctx.ears, this.root.position);
    if (!this.feet) { // none that say when they come down: a step every so often
      this.stepTimer = (this.stepTimer ?? 0) - dt;
      if (this.gauge.speed > 0.3 && this.stepTimer <= 0) { this.stepTimer = 0.55; this._footfall(this.root.position); }
    }
    this.nearTimer = (this.nearTimer ?? 4) - dt;
    if (d < 13 && this.nearTimer <= 0) {
      this.nearTimer = rand(5, 10);
      this.say(`${this.kind.name}_near`, { volume: 0.8 });
    }
  }

  // ---------- seeing and being seen (the host's game) ----------
  // ctx.heads: every player's {id, pos, dir}; ctx.sight: how far you can see through the fog.

  /** Is anyone looking straight at it? */
  seen(ctx) {
    const top = this.facePos(_u);
    return ctx.heads.some(({ pos, dir }) => {
      _v.copy(top).sub(pos);
      const d = _v.length();
      if (d > ctx.sight || _v.dot(dir) < 0.82 * d) return false; // within about 35 degrees
      if (this.level.lake?.hides(pos, top)) return false; // (then nobody would know why it stands still)
      return !segmentBlocked(ctx.world, pos, top, canHide) || !segmentBlocked(ctx.world, pos, _w.copy(this.root.position).setY(this.root.position.y + this.kind.hips), canHide);
    });
  }

  /** Could anyone see it if it stood here, even out of the corner of an eye? */
  inView(ctx, x, z) {
    const { height, hips } = this.kind;
    return ctx.heads.some(({ pos, dir }) => {
      const d = Math.hypot(x - pos.x, z - pos.z);
      if (d > ctx.sight + 3) return false;
      if ((x - pos.x) * dir.x + (z - pos.z) * dir.z < 0.15 * d) return false; // behind you
      return !segmentBlocked(ctx.world, pos, _w.set(x, height, z), canHide) || !segmentBlocked(ctx.world, pos, _w.set(x, hips, z), canHide);
    });
  }

  /** How far the nearest player is from a spot. */
  apart(ctx, x, z) {
    let d = Infinity;
    for (const h of ctx.heads) d = Math.min(d, Math.hypot(h.pos.x - x, h.pos.z - z));
    return d;
  }

  // ---------- coming and going ----------

  get busy() { return this.state !== 'away'; }
  get position() { return this.root.position; }

  /** Out of the game for now. Only for somewhere nobody can see it (or when the night itself ends). */
  hide() {
    this.state = 'away';
    this.root.visible = false;
    for (const c of this.hitbox) c.enabled = false;
  }

  /** It starts out here, a long way from anyone. */
  _comeFrom(p, facing) {
    this.root.position.set(p.x, this.level.groundAt(p.x, p.z), p.z);
    this.steer.reset();
    this.steer.face(facing, true);
    this.root.visible = true;
    this._afresh();
  }

  _afresh() { this._way = null; this._memo.lump = null; this.noWay = this.hidden = this.stays = false; this.frozenFor = 0; }

  /** Far enough out in the dark that it can stop being there. */
  _lostToSight(ctx) {
    const p = this.root.position, d = this.apart(ctx, p.x, p.z);
    return d > ctx.sight + 8 || (d > 24 && !this.inView(ctx, p.x, p.z));
  }

  /** A trunk well out in the woods to make off to: ahead of it rather than back past anyone, or the way `along` points. */
  _treeAway(ctx, along = null) {
    const p = this.root.position, h = nearest(ctx.heads, p)?.pos ?? p;
    const ax = along ? along.x : p.x - h.x + p.x * 0.5, az = along ? along.z : p.z - h.z + p.z * 0.5, al = Math.hypot(ax, az) || 1;
    let best = null, bs = -Infinity;
    for (const t of this.trees) {
      const dx = t.x - p.x, dz = t.z - p.z, d = Math.hypot(dx, dz);
      if (d < 18 || d > 50) continue;
      const s = (dx * ax + dz * az) / (d * al) + Math.min(1, this.apart(ctx, t.x, t.z) / 60) + Math.random() * 0.3;
      if (s > bs) { bs = s; best = t; }
    }
    return best || this.trees[0];
  }

  /** The spot behind a trunk, on the far side from someone. `lean` metres out to one side of it. */
  behind(tree, from, lean = 0, out = new THREE.Vector3()) {
    const { girth, stoop = 0 } = this.kind;
    const dx = tree.x - from.x, dz = tree.z - from.z, d = Math.hypot(dx, dz) || 1, r = tree.r + girth + stoop + 0.08;
    return out.set(tree.x + dx / d * r - dz / d * lean, 0, tree.z + dz / d * r + dx / d * lean);
  }

  // ---------- getting about ----------

  /** The clip it gets about with. */
  get going() { return 'Walk'; }

  /** One frame of walking straight for a spot, but round any trunks, rocks and logs. True once there. */
  _step(dt, to, speed, { stop = true, reach } = {}) {
    const p = this.root.position, held = this._held;
    // Three seconds of getting nowhere, and it squeezes past whatever has it caught.
    if (flat(p, held) > 0.8) { held.x = p.x; held.z = p.z; held.time = 0; }
    else if ((held.time += dt) > 3) { held.time = 0; held.squeeze = 2; }
    held.squeeze -= dt;
    dodge(p, to, held.squeeze > 0 ? [] : this.woods.around(p.x, p.z, 7, this._near), this.kind.room, this._memo, _to);
    this.play(this.going);
    if (_to.x === to.x && _to.z === to.z) return this.steer.toward(dt, to, speed, { stop, reach: reach ?? (stop ? 0.1 : 0.3) });
    this.steer.toward(dt, _to, speed, { stop: false, reach: 0.05 });
    return false;
  }

  /**
   * One frame of walking to a spot, round the cabin and through its doors if need be. True once
   * there; noWay says there's no way through just now (a door in between is shut).
   */
  _travel(dt, goal, speed, ctx, opts = {}) {
    const p = this.root.position, land = ctx.ways.land(goal);
    if (land !== goal) { // it won't go in after you: it waits on the bank
      if (this._keepTo(dt, land, speed, ctx)) { this._stand(dt); this.steer.face(goal); }
      return false;
    }
    let next = this._way?.[0];
    const inDoorway = next?.door || next?.through;
    this._wayAge = (this._wayAge ?? 0) + dt;
    if (!this._way || (!inDoorway && (this._wayAge > 0.35 || flat(goal, this._wayTo) > 0.6))) {
      this._way = ctx.ways.route(p, goal);
      this._wayTo = { x: goal.x, z: goal.z };
      this._wayAge = 0;
    }
    this.noWay = !this._way;
    if (this.noWay) { this._stand(dt); return false; }
    while (this._way.length > 1 && !this._way[0].door && flat(p, this._way[0]) < 0.3) this._way.shift();
    next = this._way[0];
    if (next.door) {
      // Through a doorway: from inside it opens the door in front of it, from outside it has to be open.
      if (next.door.model.openness < 0.75) {
        if (!next.outward || !ctx.openDoor(next.door, dt)) { this._way = null; this.noWay = !next.outward; }
        this.steer.face(next);
        this._stand(dt);
        return false;
      }
      if (flat(p, next) < 0.25) { this._way.shift(); next = this._way[0]; }
    }
    if (this._way.length > 1) { this._step(dt, next, speed, { stop: false }); return false; }
    return this._step(dt, goal, speed, opts);
  }

  /**
   * On toward a spot, but dead still while anyone's looking (for up to `patience` seconds in all:
   * frozenFor). True once it's behind its trunk. It edges round that as you move, and it's for the
   * caller to say how it stands there: a clip played here as well would start both over every frame.
   */
  _creep(dt, to, seen, ctx, speed, patience = Infinity) {
    const p = this.root.position, d = flat(p, to);
    if (this.hidden && d < 0.75) {
      if (d > 0.02) { const s = Math.min(d, 0.4 * dt) / d; p.x += (to.x - p.x) * s; p.z += (to.z - p.z) * s; }
      this.steer.halt(dt);
      return true;
    }
    this.hidden = false;
    if (seen && this.frozenFor < patience) {
      this.frozenFor += dt;
      this._stand(dt, true);
      return false;
    }
    this.hidden = this._travel(dt, to, speed, ctx);
    return this.hidden;
  }

  /** Over to a spot and there it stays: true while it's there (it's for the caller to say how it stands). */
  _keepTo(dt, spot, speed, ctx) {
    if (!(this.stays && flat(this.root.position, spot) < 0.5)) this.stays = this._travel(dt, spot, speed, ctx, { reach: 0.15 });
    return this.stays;
  }

  /** Slow to a stand where it is. */
  _stand(dt, quick = false) {
    this.steer.halt(dt, quick);
    this.play('Idle');
  }

  /** The end of every update: turn the way it means to face, stop at a wall or an edge, and stand on whatever is underfoot. */
  _settle(dt) {
    this.steer.update(dt);
    const p = this.root.position, was = this._stood;
    this.level.hemIn?.(p);
    const ground = this.level.groundAt(p.x, p.z, p.y + STRIDE, true), rose = ground - was.ground;
    if (p.y === was.y && Math.abs(rose) < 1.2 * flat(p, was)) p.y += rose; // up and down a slope (the stairs) it goes right along with that
    p.y += (ground - p.y) * (1 - Math.exp(-dt * 12)); // up one step it takes a moment
    was.x = p.x; was.y = p.y; was.z = p.z; was.ground = ground;
  }
}
