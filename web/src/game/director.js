// Runs the night: the clock, the sky, and what the creature does when.
import * as THREE from 'three';
import { RoundClock, PHASES } from './round.js';
import { CreatureBrain } from './brain.js';
import { Creature, HOLLOW, STILT } from './creature.js';
import { PlayerAvatar } from '../avatar.js';

// Sky and light at the START of each phase. The look blends toward the next phase's values
// as the phase runs out.
const LOOKS = {
  dusk: { sky: 0xc77a4a, hemi: 0xffb27a, ground: 0x3a2618, hemiI: 1.0, sun: 0xffa060, sunI: 1.1, near: 16, far: 75, torch: 0 },
  nightfall: { sky: 0x2b2140, hemi: 0x5a4a80, ground: 0x120c10, hemiI: 0.55, sun: 0x705a90, sunI: 0.35, near: 8, far: 45, torch: 10 },
  midnight: { sky: 0x05070a, hemi: 0x223344, ground: 0x050505, hemiI: 0.32, sun: 0x6677aa, sunI: 0.22, near: 4, far: 28, torch: 22 },
  deepnight: { sky: 0x020304, hemi: 0x18202c, ground: 0x030303, hemiI: 0.22, sun: 0x55608a, sunI: 0.12, near: 3, far: 22, torch: 26 },
  sunrise: { sky: 0xe3a27e, hemi: 0xffd6aa, ground: 0x40301e, hemiI: 1.15, sun: 0xffc896, sunI: 1.3, near: 22, far: 95, torch: 0 },
};
const ca = new THREE.Color(), cb = new THREE.Color();
const mixHex = (a, b, t, out) => out.copy(ca.setHex(a)).lerp(cb.setHex(b), t);
const rand = (a, b) => a + Math.random() * (b - a);

// The false teammate's pose, in its own space (it faces +Z, toward the cabin): head tilted a
// little too far, one hand hanging, the other raised, palm out, waving you outside.
const TM = {
  head: { pos: new THREE.Vector3(0, 1.6, 0), quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.06, Math.PI, 0.24, 'YXZ')) },
  wave: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -1, 0), new THREE.Vector3(-1, 0, 0))), // fingers up, palm out
  hang: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1))), // fingers down, palm in
};
const FWD = new THREE.Vector3(0, 0, 1);

export class Director {
  constructor(level, ctx, lengthScale) {
    this.level = level;
    this.ctx = ctx;
    this.clock = new RoundClock(lengthScale);
    this.brain = new CreatureBrain();
    this.time = 0;
    this.powerOn = true;
    this.powerTimer = rand(30, 45);
    this.flicker = 0;
    this.nextVisit = 12;
    this.nextTeammate = rand(25, 40);
    this.nextFalseAlarm = rand(15, 25);
    this.busyFor = 0;
    this.endTimer = -1;
    this.sunriseT = 0;

    // Lights for the outdoors.
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.position.set(-20, 12, -8);
    level.group.add(this.hemi, this.sun);

    // The Hollows attack the cabin; the Stilt only hunts people who stray into the woods.
    this.attackers = [0, 1].map(() => {
      const c = new Creature(level.group, ctx.sfx, level.treeline, HOLLOW);
      c.onStrike = (e) => {
        const res = level.strike(e);
        if (res.type === 'breach') this._lose(e, c);
      };
      c.busyFor = 0;
      return c;
    });
    this.stilt = new Creature(level.group, ctx.sfx, level.treeline, STILT);
    this.lurkTarget = null; // which player the Stilt is hunting
    this.warned = new Set(); // players already told something is following them

    this._makeTeammate();
    this._applyLook();
    this._ambience();
    ctx.player.banner(this.clock.phase.name, this.clock.phase.hint);
  }

  _makeTeammate() {
    // Looks just like another player, the same hooded figure with eyes in the dark of the hood,
    // out by the trees and waving you outside. It isn't one: it never blinks, its head hangs
    // a little to one side, and it's a little too tall.
    const g = new THREE.Group();
    g.visible = false;
    this.level.group.add(g);
    const figure = new PlayerAvatar(g);
    figure.root.scale.setScalar(1.07);
    figure.nextBlink = Infinity;
    figure.setVoiceLevel(0.15);
    const hand = new THREE.Object3D(); // its y runs the wave (the network mirrors just this)
    hand.position.y = 0.55;
    g.add(hand);
    this.teammate = { group: g, hand, figure, timer: 0, watched: 0 };
    this._tmPose = {
      head: TM.head,
      left: { pos: new THREE.Vector3(0.3, 0.86, 0.04), quat: TM.hang, grip: 0.3, trigger: 0.2 },
      right: { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), grip: 0, trigger: 0 },
    };
  }

  /** Pose the false teammate. Runs on everyone's game; the host only says where it stands. */
  animateTeammate(dt) {
    const t = this.teammate;
    if (!t?.group.visible) return;
    const s = THREE.MathUtils.clamp((t.hand.position.y - 0.55) / 0.12, -1, 1); // through the wave
    const r = this._tmPose.right;
    r.pos.set(-0.4 + s * 0.06, 1.5 - Math.abs(s) * 0.02, 0.16);
    r.quat.setFromAxisAngle(FWD, -s * 0.35).multiply(TM.wave);
    t.figure.setPose(this._tmPose);
    t.figure.update(dt);
  }

  _showTeammate() {
    const windows = this.level.entrances.filter(e => e.kind === 'window');
    const e = windows[Math.floor(Math.random() * windows.length)];
    const t = this.teammate;
    t.group.position.copy(e.center).addScaledVector(e.normal, rand(4.5, 6.5)).setY(0);
    t.group.lookAt(e.center.x, 0, e.center.z);
    t.group.visible = true;
    t.timer = rand(7, 10);
    t.watched = 0;
    this.ctx.sfx.play('teammate', t.group.position.clone().setY(1), { volume: 0.7 });
  }

  get headPos() { return this.ctx.player.headPos; }

  /** Every player's head in this match, yours first (just yours when playing alone). */
  _heads() {
    const heads = this.ctx.net?.allHeads();
    return heads?.length ? heads : [{ id: null, pos: this.ctx.player.headPos, dir: this.ctx.player.headDir, me: true }];
  }

  _someHead() {
    const heads = this._heads();
    return heads[Math.floor(Math.random() * heads.length)];
  }

  /** A message for one player (in multiplayer the others don't see it). */
  _bannerFor(id, title, sub, color) {
    if (this.ctx.net && id) this.ctx.net.bannerFor(id, title, sub, color);
    else this.ctx.player.banner(title, sub, color);
  }

  statusLines() {
    const c = this.clock;
    if (c.state === 'won') return ['Sunrise', 'You survived', ''];
    if (c.state === 'lost') return ['It got in', c.lostReason, ''];
    const s = Math.ceil(c.timeLeft), mm = Math.floor(s / 60), ss = String(s % 60).padStart(2, '0');
    return [c.phase.name, `${mm}:${ss}`, this.powerOn ? c.phase.hint : 'Power is out. Hit the breaker.'];
  }

  restorePower() {
    if (this.powerOn) return;
    this.powerOn = true;
    this.powerTimer = rand(35, 55);
    this.ctx.sfx.play('power_on', this.level.breaker.pos);
  }

  get creatures() { return [...this.attackers, this.stilt]; }

  _lose(entrance, who) {
    if (this.clock.state !== 'running') return;
    this.clock.lose(`Through the ${entrance.name}.`);
    (who || this.attackers[0]).enter(entrance.inside, this.headPos);
    this.ctx.player.banner('IT GOT IN', `Through the ${entrance.name}.`, '#ff5040');
    this.ctx.player.fadeTo(0.85, 3.5, 0x400000);
    this.ctx.sfx.play('lose');
    this.ctx.sfx.only([], 1);
    this.endTimer = 7;
  }

  /** @param {object} who  the head of the player it caught ({id, pos, dir}) */
  _caught(who) {
    if (this.clock.state !== 'running') return;
    const p = this.ctx.player;
    const head = who?.pos || p.headPos, dir = who?.dir || p.headDir;
    // With other players around, everyone is told who it got.
    const name = this._heads().length > 1 && who?.id ? this.ctx.net?.nameOf(who.id) : null;
    this.clock.lose(name ? `The Stilt caught ${name} in the woods.` : 'The Stilt caught you in the woods.');
    const front = head.clone().addScaledVector(dir.clone().setY(0).normalize(), 1.3).setY(0);
    this.stilt.enter(front, head);
    p.banner('CAUGHT', name ? `The Stilt got ${name} in the woods.` : 'Never stray far from the cabin at night.', '#ff5040');
    p.fadeTo(0.9, 3, 0x200000);
    this.ctx.sfx.play('lose');
    this.ctx.sfx.only([], 1);
    this.endTimer = 7;
  }

  /** Background loops for the current phase. */
  _ambience() {
    const sfx = this.ctx.sfx;
    const mix = {
      dusk: { wind: 0.25, crickets: 0.5 },
      nightfall: { wind: 0.35, crickets: 0.3, drone: 0.15 },
      midnight: { wind: 0.4, drone: 0.35 },
      deepnight: { wind: 0.5, drone: 0.6 },
      sunrise: { wind: 0.25, crickets: 0.4 },
    }[this.clock.state === 'lost' ? 'none' : this.clock.phase.id] || {};
    for (const [name, v] of Object.entries(mix)) sfx.loop(name, v, 4);
    sfx.only(Object.keys(mix), 4);
  }

  _win() {
    this._ambience();
    for (const c of this.creatures) c.hide();
    this.teammate.group.visible = false;
    this.ctx.player.banner('SUNRISE', 'You made it through the night.');
    this.ctx.sfx.play('win');
    this.endTimer = 14;
  }

  update(dt) {
    this.time += dt;
    const ctx = this.ctx;
    const c = this.clock;

    if (this.endTimer >= 0) {
      this.endTimer -= dt;
      if (c.state === 'won') this.sunriseT = Math.min(1, this.sunriseT + dt / 6);
      this._applyLook();
      for (const cr of this.creatures) cr.update(dt, this._creatureCtx(cr));
      if (this.endTimer < 0) ctx.goLobby();
      return;
    }

    const changed = c.update(dt);
    if (changed) {
      ctx.sfx.play('phase_change');
      if (c.state === 'won') { this._win(); return; }
      ctx.player.banner(changed.name, changed.hint);
      this._ambience();
    }

    // Door forced open?
    for (const e of this.level.entrances) if (e.model.breached) {
      this._lose(e, this.attackers.find(a => a.entrance === e)); return;
    }

    this._schedule(dt);
    this._lurker();
    this._power(dt);
    this._updateTeammate(dt);
    for (const cr of this.creatures) cr.update(dt, this._creatureCtx(cr));
    this._applyLook();
  }

  /**
   * Stray more than ~12 m from the cabin after dusk and the Stilt starts hunting you. With
   * several players it goes after whoever has strayed farthest, until they're back near the cabin.
   */
  _lurker() {
    if (this.clock.is('dusk')) return;
    const heads = this._heads();
    const out = (h) => Math.hypot(h.pos.x, h.pos.z);
    if (this.stilt.state === 'lurk') {
      const hunted = heads.find(h => h.id === this.lurkTarget);
      if (!hunted || out(hunted) < 9) this.stilt.callOff();
      return;
    }
    if (this.stilt.busy) return;
    let far = heads[0];
    for (const h of heads) if (out(h) > out(far)) far = h;
    if (out(far) > 12) {
      this.lurkTarget = far.id;
      this.stilt.lurk(far.pos);
      if (!this.warned.has(far.id)) {
        this.warned.add(far.id);
        this._bannerFor(far.id, '', 'Something is following you. Get back to the cabin.');
      }
    }
  }

  /** What a creature knows about the players. Each reacts to the nearest; the Stilt to its prey. */
  _creatureCtx(cr) {
    const p = this.ctx.player;
    const heads = this._heads();
    let head = heads[0];
    if (heads.length > 1 && cr) {
      const hunted = cr === this.stilt && heads.find(h => h.id === this.lurkTarget);
      if (hunted) head = hunted;
      else {
        const at = cr.root.position;
        for (const h of heads) if (h.pos.distanceToSquared(at) < head.pos.distanceToSquared(at)) head = h;
      }
    }
    return {
      headPos: head.pos,
      headDir: head.dir,
      listenerPos: p.headPos,                 // footsteps and murmurs are for your own ears
      heads: heads.length > 1 ? heads : null, // anyone looking at it freezes it
      world: this.ctx.world,
      noteVisit: (e) => this.brain.noteVisit(e.id, this.time - e.lastWatched < 4),
      caught: () => this._caught(head),
      groundAt: (x, z) => this.level.groundAt?.(x, z) ?? 0,
    };
  }

  _schedule(dt) {
    const c = this.clock;
    const phase = c.phase.id;
    if (phase === 'dusk') return;

    for (const a of this.attackers) {
      // Never let one visit drag on forever (e.g. if you stare it down).
      a.busyFor = a.busy ? a.busyFor + dt : 0;
      if (a.busyFor > 75 && a.state !== 'attack') a.hide();
    }
    // One at a time, until deep night, when two can come at once.
    const maxBusy = phase === 'deepnight' ? 2 : 1;
    const busy = this.attackers.filter(a => a.busy);
    const cr = this.attackers.find(a => !a.busy);
    if (!cr || busy.length >= maxBusy) return;

    this.nextVisit -= dt;
    if (this.nextVisit > 0) return;
    // Two at once never pick the same entrance.
    const taken = new Set(busy.map(a => a.entrance).filter(Boolean));
    const open = this.level.entrances.filter(e => !taken.has(e));

    const unwatched = (id) => this.time - (this.level.entrances.find(e => e.id === id)?.lastWatched ?? 0);
    if (phase === 'nightfall') {
      if (Math.random() < 0.55) cr.sighting(this._someHead().pos, rand(5, 9));
      else cr.visit(this.brain.chooseEntrance(open, unwatched), 'fakeout', { speed: 1.4 });
      this.nextVisit = rand(14, 24);
    } else if (phase === 'midnight') {
      if (Math.random() < 0.2) cr.sighting(this._someHead().pos, rand(4, 7));
      else {
        const e = this.brain.chooseEntrance(open, unwatched);
        cr.visit(e, this.brain.visitKind(phase), { attackSeconds: rand(10, 14), strikeEvery: 2.6, speed: 1.7 });
      }
      this.nextVisit = rand(6, 12);
    } else if (phase === 'deepnight') {
      const e = this.brain.chooseEntrance(open, unwatched);
      cr.visit(e, this.brain.visitKind(phase), { attackSeconds: rand(14, 18), strikeEvery: 1.8, speed: 2.1 });
      this.nextVisit = rand(4, 9);
    }
  }

  _power(dt) {
    const phase = this.clock.phase.id;
    if (phase === 'deepnight') {
      if (this.powerOn) {
        this.powerTimer -= dt;
        if (this.powerTimer < 1.2) this.flicker = 1; // stutters before it dies
        if (this.powerTimer <= 0) {
          this.powerOn = false;
          this.flicker = 0;
          this.ctx.sfx.play('power_off', this.level.breaker.pos);
          this.ctx.player.banner('', 'The power is out. Find the breaker.');
        }
      }
      // False alarms: something rattles a door or knocks, but nothing's there.
      this.nextFalseAlarm -= dt;
      if (this.nextFalseAlarm <= 0) {
        this.nextFalseAlarm = rand(16, 28);
        const quiet = this.level.entrances.filter(e => !this.attackers.some(a => a.entrance === e));
        const e = quiet[Math.floor(Math.random() * quiet.length)];
        if (e.door) { e.door.rattle = 1.2; this.ctx.sfx.play('door_rattle', e.center); }
        else { this.ctx.sfx.play('knock', e.center); for (const b of e.boards) if (b) b.shake = 0.3; }
      }
    }
    this.level.setLamps(this.powerOn && this.clock.state !== 'won', this.flicker);
  }

  _updateTeammate(dt) {
    const t = this.teammate;
    const phase = this.clock.phase.id;
    if (t.group.visible) {
      t.timer -= dt;
      t.hand.position.y = 0.55 + Math.sin(this.time * 6) * 0.12; // waving you out
      // It goes once anyone has looked straight at it for a while, or comes close.
      const heads = this._heads();
      const to = new THREE.Vector3();
      if (heads.some(h => to.copy(t.group.position).setY(0.9).sub(h.pos).length() < 22 && to.normalize().dot(h.dir) > 0.9)) t.watched += dt;
      const near = heads.some(h => h.pos.distanceTo(t.group.position) < 3.5);
      if (t.timer <= 0 || t.watched > 2.5 || near) t.group.visible = false;
      this.animateTeammate(dt);
    } else if (phase === 'midnight' || phase === 'deepnight') {
      this.nextTeammate -= dt;
      if (this.nextTeammate <= 0) { this._showTeammate(); this.nextTeammate = rand(30, 50); }
    }
  }

  _applyLook() {
    const c = this.clock;
    const i = c.index;
    let a, b, t;
    if (c.state === 'won' || c.phase.id === 'sunrise') { a = LOOKS.deepnight; b = LOOKS.sunrise; t = this.sunriseT; }
    else if (c.state === 'lost') { a = b = LOOKS.deepnight; t = 0; }
    else { a = LOOKS[PHASES[i].id]; b = LOOKS[PHASES[i + 1].id]; t = c.progress; }
    // Hold each phase's look for most of it, then blend in the last third.
    t = THREE.MathUtils.smoothstep(t, 0.66, 1);
    const scene = this.ctx.scene;
    mixHex(a.sky, b.sky, t, scene.background);
    scene.fog.color.copy(scene.background);
    scene.fog.near = THREE.MathUtils.lerp(a.near, b.near, t);
    scene.fog.far = THREE.MathUtils.lerp(a.far, b.far, t);
    mixHex(a.hemi, b.hemi, t, this.hemi.color);
    mixHex(a.ground, b.ground, t, this.hemi.groundColor);
    this.hemi.intensity = THREE.MathUtils.lerp(a.hemiI, b.hemiI, t);
    mixHex(a.sun, b.sun, t, this.sun.color);
    this.sun.intensity = THREE.MathUtils.lerp(a.sunI, b.sunI, t) * (this.powerOn ? 1 : 0.8);
    this.ctx.torch.intensity = THREE.MathUtils.lerp(a.torch, b.torch, t);
  }

  dispose() {
    for (const c of this.creatures) c.hide();
  }
}
