// The Stilt: pale, far too tall, all joints. It never comes to the cabin. Once it's dark it walks in
// from the far end of the woods and wanders among the trees round the clearing, and when someone
// goes out past the clearing it follows them.
//
// It follows on foot, the whole way. Far behind you in the dark it simply walks after you. Nearer,
// it goes from trunk to trunk while you're not looking and stands dead still while you are. Within
// a few metres it stops hiding, rises to its full height, and then it runs at you. It can't keep
// that up for long: run, and it has to fall back and start again. Get back to the clearing and it
// lets you go. The generator starting up right beside it, or a blow from the hammer, drives it off
// for a while.
//
// But when the generator is down it listens. Whoever runs out there then, faster than a jog, for longer than
// a moment here and there, sets it off: it howls and comes straight for them, wherever it was, faster than
// ever and without tiring. Nothing but getting out of the woods ends that. The hammer and the generator only
// hold it up for a moment.
import * as THREE from 'three';
import { Walker, flat, rand, pick, pickTrunk, nearest } from './creature.js';

export const STILT = {
  name: 'stilt', snapScale: 0.4,
  gaits: { Walk: 1.6, Run: 4.0 }, stride: (v) => 2.15 * (Math.max(v, 0.4) / 1.6) ** 0.45,
  steer: { turnTime: 0.38, maxTurn: 2.6, accelTime: 0.7, brakeTime: 0.35, decel: 2.6 },
  fades: { foot: 0.55, Peek: 0.8, Flinch: 0.15 },
  legs: [['hipL', 'kneeL', 'ankleL', 'toeL'], ['hipR', 'kneeR', 'ankleR', 'toeR']],
  neck: ['n1', 'n2', 'headbase'], look: { side: 1.3, up: 0.7, time: 0.55 }, face: [0, 0.103, 0.1],
  feet: { lift: 0.24, speed: 1.6, slack: 0.22, heel: 0, tiptoe: true }, lean: 0.8,
  height: 2.8, hips: 1.7, girth: 0.22, room: 0.45, step: { volume: 1.2, rate: 0.8 },
};

const ARRIVES = 45;      // metres from everyone: it never appears nearer than this
const NEAR = 22, FAR = 42; // how far from the middle of the cabin it wanders
const CATCH = 1.2;       // metres
const COMES = 6;         // this near, it stops hiding
const RISES = 1.8;       // seconds it stands over you before it runs
const TIRES = 6.5;       // seconds it can run for
const HOWLS = 0.9;       // seconds it stands and howls before it comes for a runner
const CALM = new Set(['roam', 'lurk', 'rise', 'charge']); // what it leaves at once for somebody who runs
const PEEK_SIDE = -0.1;  // metres off the middle of a trunk it hides behind (minus: to its right, the side it peeks round)

const _v = new THREE.Vector3();

export class Stilt extends Walker {
  constructor(level, sfx) {
    super(level, sfx, STILT);
    this.tree = null;       // the trunk it's making for, or standing behind
    this._spot = new THREE.Vector3();
  }

  gaze(heads) {
    if (this.state === 'leave' || this.state === 'backoff') return null;
    const h = nearest(heads, this.root.position);
    return h && flat(h.pos, this.root.position) < 30 ? h.pos : null;
  }

  // ---------- orders ----------

  /** It's dark: out of the far end of the woods, as soon as there's somewhere nobody is near. */
  arrive() { if (!this.busy) { this.state = 'arrive'; this.timer = 0; } }

  /** It's getting light: away into the trees. */
  leave() {
    if (!this.busy) return;
    if (this.state === 'arrive') { this.hide(); return; }
    this.state = 'leave';
    this.awayTo = null;
    this._afresh();
  }

  /** It has heard someone run. (The director says who, the one it's following, and how fast it comes: ctx.rage.) */
  enrage() {
    if (!this.root.visible || this.state === 'leave' || this.state === 'flinch') return; // (it comes as soon as it can: see update)
    this._rage(HOWLS);
    this.say('stilt_howl', { volume: 1.3 });
  }

  _rage(wait = 0) {
    this.state = 'rage';
    this.timer = wait;
    this.breath = rand(2.5, 4);
    this.tree = null;
    this._afresh();
  }

  /** Away from a noise, or a blow, for a while. */
  driveOff(from, seconds) {
    if (!this.root.visible || this.state === 'leave') return;
    this.state = 'backoff';
    this.scare = { x: from.x, z: from.z };
    this.timer = seconds;
    this.awayTo = null;
    this._afresh();
  }

  hit() {
    if (!this.root.visible || this.state === 'flinch') return false;
    this.state = 'flinch';
    this.timer = 0.9;
    this.steer.reset();
    this.play('Flinch', true);
    this.say('stilt_hurt', { volume: 1.4, rate: 1.25 });
    return true;
  }

  /** This game has just taken over the night: carry on from where it was last seen. */
  resume() {
    if (!this.root.visible) { this.hide(); return; }
    this.steer.reset();
    this._roam();
  }

  // ---------- every frame (the host's game) ----------

  /**
   * @param ctx  heads, sight, world, ears (see creature.js), ways, prey: the head it's following (or
   *   null), run: how fast it runs tonight, rage: how fast it comes for a runner (0: nobody has set it off),
   *   caught(head), near(head): it's close behind them
   */
  update(dt, ctx) {
    this.animate(dt, ctx.heads);
    this._sounds(dt, ctx);
    if (!this.busy) return;
    if (this.state === 'arrive') { this._arrive(dt, ctx); return; }
    if (ctx.rage && ctx.prey && CALM.has(this.state)) this.enrage(); // it wasn't here yet when they ran
    const seen = this.seen(ctx);
    switch (this.state) {
      case 'roam': this._wander(dt, ctx, seen); break;
      case 'lurk': this._follow(dt, ctx, seen); break;
      case 'rise': this._rise(dt, ctx); break;
      case 'charge': this._charge(dt, ctx); break;
      case 'rage': this._raging(dt, ctx); break;
      case 'backoff': this._backoff(dt, ctx); break;
      case 'flinch':
        this.timer -= dt;
        this.steer.halt(dt);
        if (this.timer > 0) break;
        this.play('Idle');
        if (ctx.rage) this._rage(0.4); else this.driveOff(nearest(ctx.heads, this.root.position).pos, 14);
        break;
      case 'leave': this._leave(dt, ctx); break;
    }
    if (this.busy) this._settle(dt);
  }

  _arrive(dt, ctx) {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 2; // nowhere just now: look again shortly
    const far = Math.max(ARRIVES, ctx.sight + 10);
    const spots = this.trees.filter((t) => {
      const d = Math.hypot(t.x, t.z);
      return d > 40 && d < this.woods.edgeAt(t.x, t.z) - 8 && this.apart(ctx, t.x, t.z) > far;
    });
    if (!spots.length) return;
    // From the nearer of them, so it isn't half the night getting here.
    spots.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
    const t = pick(spots.slice(0, Math.max(6, Math.ceil(spots.length * 0.25))));
    this._comeFrom(this.behind(t, nearest(ctx.heads, t).pos, 0, this._spot), { x: 0, z: 0 });
    this._roam();
  }

  // ---------- wandering ----------

  _roam() {
    this.state = 'roam';
    this.tree = null;
    this.hidden = false;
    this._afresh();
  }

  _wander(dt, ctx, seen) {
    if (ctx.prey) { this.state = 'lurk'; this.tree = null; this.hidden = false; this._afresh(); return; }
    const p = this.root.position, eye = nearest(ctx.heads, p).pos;
    if (!this.tree) {
      // Another trunk not far off, still round the clearing, rather on ahead than back, and rather
      // one you'd see its face at.
      const yaw = this.root.rotation.y, out = Math.hypot(p.x, p.z);
      const near = this.trees.filter((t) => {
        const d = flat(t, p), r = Math.hypot(t.x, t.z);
        return d > 5 && d < 15 && r > NEAR && (r < FAR || r < out - 3);
      });
      const ahead = (t) => (-(t.x - p.x) * Math.sin(yaw) - (t.z - p.z) * Math.cos(yaw)) / flat(t, p) + Math.random() + (t.bare ? 0.7 : 0);
      this.tree = near.sort((a, b) => ahead(b) - ahead(a))[0] || pick(this.trees);
      this.hidden = false;
    }
    if (!this._creep(dt, this.behind(this.tree, eye, PEEK_SIDE, this._spot), seen, ctx, 1.5, 5)) return;
    if (!this.waited) { this.waited = true; this.timer = rand(2, 7); }
    this.steer.face(eye);
    this._lookRound(2.5);
    this.timer -= dt;
    if (this.timer <= 0) { this.tree = null; this.waited = false; this.frozenFor = 0; }
  }

  // ---------- following someone ----------

  _follow(dt, ctx, seen) {
    const prey = ctx.prey, p = this.root.position;
    if (!prey) { this._roam(); return; }
    const d = flat(prey.pos, p);
    if (d < 26) ctx.near(prey);
    if (d < COMES) {
      this.state = 'rise';
      this.timer = RISES;
      this._afresh();
      this.say('stilt_spotted');
      return;
    }
    if (d > Math.max(24, ctx.sight + 3)) {
      // A long way behind, in the dark: it just walks, in long strides.
      this.tree = null;
      this.hidden = false;
      this._travel(dt, prey.pos, 3.2, ctx, { stop: false, reach: 1 });
      return;
    }
    if (!this.tree) this.tree = this._cover(p, prey.pos);
    if (!this._creep(dt, this.behind(this.tree, prey.pos, PEEK_SIDE, this._spot), seen, ctx, 2.6)) return;
    if (!this.waited) { this.waited = true; this.timer = this.tree.bare ? rand(1.8, 3.2) : rand(0.8, 2.3); }
    this.steer.face(prey.pos);
    this._lookRound(2);
    this.timer -= dt;
    if (this.timer <= 0 && !seen) { this.tree = this._cover(this.tree, prey.pos); this.waited = false; }
  }

  /** Behind its trunk: for the last so many seconds there it looks round it (not round a pine: you'd never see its face). */
  _lookRound(seconds) { this.play(this.tree.bare && this.timer < seconds ? 'Peek' : 'Idle'); }

  /** The next trunk toward someone: nearer to them, and not far off. None left? Straight at them. */
  _cover(from, to) {
    const here = flat(from, to);
    const next = this.trees.filter((t) => t !== from && flat(t, to) < here - 1 && flat(t, to) > 2 && flat(t, from) < 9);
    return next.length ? pickTrunk(next) : { x: to.x, z: to.z, r: 3 };
  }

  /** Out in the open, at its full height, looking down at you. */
  _rise(dt, ctx) {
    const prey = ctx.prey;
    if (!prey) { this._roam(); return; }
    this._stand(dt);
    this.steer.face(prey.pos);
    this.timer -= dt;
    if (this.timer > 0) return;
    this.state = 'charge';
    this.timer = TIRES;
    this._afresh();
  }

  _charge(dt, ctx) {
    const prey = ctx.prey, p = this.root.position;
    if (!prey) { this._roam(); return; }
    const d = flat(prey.pos, p);
    if (d < CATCH) { ctx.caught(prey); return; }
    this.timer -= dt;
    if (this.timer <= 0 || d > 14) { this.driveOff(prey.pos, rand(8, 13)); return; }
    this._travel(dt, _v.copy(prey.pos).setY(0), ctx.run, ctx, { stop: false, reach: 0.3 });
  }

  /** After someone who ran: straight for them, howling, until it has them or they're out of the woods. */
  _raging(dt, ctx) {
    const prey = ctx.prey, p = this.root.position;
    if (!ctx.rage || !prey) { // they've got away
      this.say('stilt_spotted');
      this.driveOff(prey?.pos ?? _v.set(0, 0, 0), rand(8, 13));
      return;
    }
    if (flat(prey.pos, p) < CATCH) { ctx.caught(prey); return; }
    this.timer -= dt;
    if (this.timer > 0) { this._stand(dt); this.steer.face(prey.pos); return; }
    this.breath -= dt;
    if (this.breath <= 0) { this.breath = rand(3, 5); this.say('stilt_rage', { volume: 1.2, rate: rand(0.92, 1.06) }); }
    this._travel(dt, _v.copy(prey.pos).setY(0), ctx.rage, ctx, { stop: false, reach: 0.3 });
  }

  // ---------- going ----------

  _backoff(dt, ctx) {
    this.timer -= dt;
    if (this.timer <= 0) { if (ctx.rage && ctx.prey) this._rage(); else this._roam(); return; }
    const p = this.root.position;
    if (!this.awayTo) {
      const dx = p.x - this.scare.x, dz = p.z - this.scare.z, d = Math.hypot(dx, dz) || 1;
      const out = this.trees.filter((t) => { const r = flat(t, p); return r > 10 && r < 26 && ((t.x - p.x) * dx + (t.z - p.z) * dz) / (r * d) > 0.5; });
      this.awayTo = out.length ? pick(out) : this._treeAway(ctx);
    }
    if (this._travel(dt, this.awayTo, 2.8, ctx, { reach: 0.8 })) this.steer.face(this.scare);
  }

  _leave(dt, ctx) {
    if (this._lostToSight(ctx)) { this.hide(); return; }
    if (!this.awayTo) this.awayTo = this._treeAway(ctx);
    if (this._travel(dt, this.awayTo, 2, ctx, { stop: false, reach: 1 })) this.awayTo = this._treeAway(ctx);
  }
}
