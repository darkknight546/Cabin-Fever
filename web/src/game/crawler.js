// The crawler, from night 3: a pale thing on all fours with long limbs, long black hair and a
// smile. It doesn't hide like the Hollows. Outdoors it runs you down: it comes in out of the dark,
// stops when it's near enough for you to see it looking at you, and then it comes, fast. If everyone
// is inside, it goes for a window: straight in through an open one, or it claws at the boards until
// they give and then climbs in. In the cabin the lights stop it, so it goes for the fuse box first;
// in the dark, it comes for you. One good hit with the hammer drives it off for a while.
//
// The director says when it comes out (hunt / raid); this file decides how it moves.
// The model (assets/models/crawler.json, from the art thread) faces -Z with its origin on the
// ground under its chest. Clips: Idle, Walk (the crawl, 1.2 m per cycle), Peek (at a window: hands
// on the sill and face in the lower pane by 1.0 s), Stare (craning round a tree trunk, no travel:
// in the woods and when it has just dropped in), Strike (claws, the hit lands at 0.45 s), ClimbIn
// (3.2 s, root motion baked in: from entrance.outside to entrance.inside) and Flinch.
// Strike and ClimbIn start from Peek's 1.0 s pose. Until the model loads, a stand-in built here
// crawls with procedural legs.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { segmentBlocked } from '../collision.js';
import { Walker, flat, rand, pick, nearest } from './creature.js';

// gaits: metres a second its crawl covers at normal speed (its planted hands and feet slide back
// exactly that fast), so the game plays it to match the ground; a Run, when the model has one, is
// blended in by speed. steer: quick to turn and get going (see gait.js Steer).
export const CRAWLER = {
  name: 'crawler', models: ['assets/models/crawler.json', 'assets/models/crawler.glb'], snapScale: 0.15,
  gaits: { Walk: 1.2 }, steer: { turnTime: 0.2, maxTurn: 5.5, accelTime: 0.35, brakeTime: 0.22, decel: 6 },
  // Seconds each clip takes to blend in ('foot': standing and crawling). The climb has its travel
  // baked in, so it cuts in and out (a blend would slide it back).
  fades: { foot: 0.35, Peek: 0.4, Stare: 0.45, Strike: 0.12, ClimbIn: 0, Flinch: 0.08 },
  once: ['Strike', 'ClimbIn', 'Flinch'], pingPong: ['Peek', 'Stare'], standIn: { Flinch: 'Idle', Stare: 'Peek' },
  legs: [], neck: ['neck1', 'head'], look: { side: 0.6, up: 0.4, time: 0.3 },
  lean: 0.5, recoil: 0, lunge: 0,
  height: 0.95, hips: 0.74, girth: 0.22, room: 0.42,
};

const CATCH = 0.75;        // its face this close to your head (across the ground): caught
const UNDER = 0.55;        // or you're right underneath it
const CLIMB = 3.2;         // seconds through a window (the model's ClimbIn clip)
const CLIMB_DIST = 2.3;    // entrance.outside to entrance.inside
const LANDS = 0.45;        // seconds into Strike that the claws hit
const INSIDE = 0.6;        // indoors it goes this much of its speed: there's room to swing at it
const LANDED_PAUSE = 1.4;  // seconds it crouches, looking for you, after it drops in
const HIT_RADIUS = 0.42;
const PEEK = 1.0;          // seconds it looks in over the sill (Strike and ClimbIn start from this pose)
const FUSE_BLOWS = 3;      // this many and the fuse box is dead
// Where its face is, in the model's head bone (the bone sits where the skull meets the neck).
const FACE_IN_HEAD = new THREE.Vector3(0, 0.14, 0.13);
// Body points the hammer can hit (model bones), and how close counts.
const HIT_BONES = [['head', HIT_RADIUS], ['neck1', HIT_RADIUS], ['spine2', HIT_RADIUS], ['pelvis', HIT_RADIUS], ['HandL', 0.3], ['HandR', 0.3]];
const AT_WINDOW = new Set(['toWindow', 'peek', 'claw', 'climbIn', 'toExit']);
const LOOKS_AT_YOU = new Set(['emerge', 'chase', 'hunt']);

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const smooth = (t) => t * t * (3 - 2 * t);

// ---------- the stand-in ----------

/** A pale face with dark, sunken eyes and a smile that's too wide. */
function faceTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 80;
  const g = c.getContext('2d');
  g.fillStyle = '#0b0a09'; g.fillRect(0, 0, 64, 80);
  const skin = g.createRadialGradient(32, 38, 6, 32, 40, 34);
  skin.addColorStop(0, '#e6dfd3'); skin.addColorStop(0.75, '#cfc6b8'); skin.addColorStop(1, '#8e8679');
  g.fillStyle = skin;
  g.beginPath(); g.ellipse(32, 40, 25, 34, 0, 0, Math.PI * 2); g.fill();
  for (const x of [21, 43]) { // eyes: hollow and dark, a pinprick of light in each
    const eye = g.createRadialGradient(x, 33, 1, x, 33, 9);
    eye.addColorStop(0, '#050404'); eye.addColorStop(0.55, '#1a1512'); eye.addColorStop(1, 'rgba(60,50,45,0)');
    g.fillStyle = eye; g.beginPath(); g.ellipse(x, 33, 9, 7, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#9a948c'; g.fillRect(x - 1, 32, 1, 1);
  }
  g.strokeStyle = '#2a1714'; g.lineWidth = 2.2; // the smile, cheek to cheek
  g.beginPath(); g.moveTo(12, 52); g.quadraticCurveTo(32, 68, 52, 52); g.stroke();
  g.strokeStyle = 'rgba(42,23,20,0.5)'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(15, 54); g.quadraticCurveTo(32, 64, 49, 54); g.stroke();
  g.fillStyle = 'rgba(70,40,35,0.35)';
  for (let i = 0; i < 7; i++) g.fillRect(17 + i * 4.6, 55 + Math.sin(i / 6 * Math.PI) * 5, 2, 2); // teeth
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  return t;
}

/** Points of the stand-in's body in its own space (faces -Z, origin on the ground under the chest). */
const BODY = {
  hips: new THREE.Vector3(0, 0.74, 0.55),
  chest: new THREE.Vector3(0, 0.84, -0.32),
  head: new THREE.Vector3(0, 0.98, -0.9),
};
const LIMBS = [
  // root: shoulder or hip; foot: where it plants at rest; pole: which way the joint bends
  { name: 'armL', root: new THREE.Vector3(-0.2, 0.86, -0.45), foot: new THREE.Vector3(-0.42, 0, -1.05), lens: [0.55, 0.62], pole: new THREE.Vector3(-1, 0.5, 0.35), phase: 0 },
  { name: 'armR', root: new THREE.Vector3(0.2, 0.86, -0.45), foot: new THREE.Vector3(0.42, 0, -1.05), lens: [0.55, 0.62], pole: new THREE.Vector3(1, 0.5, 0.35), phase: 0.5 },
  { name: 'legL', root: new THREE.Vector3(-0.16, 0.74, 0.55), foot: new THREE.Vector3(-0.5, 0, 1.0), lens: [0.62, 0.72], pole: new THREE.Vector3(-0.8, 1.2, -0.1), phase: 0.5 },
  { name: 'legR', root: new THREE.Vector3(0.16, 0.74, 0.55), foot: new THREE.Vector3(0.5, 0, 1.0), lens: [0.62, 0.72], pole: new THREE.Vector3(0.8, 1.2, -0.1), phase: 0 },
];

function buildStandin() {
  const g = new THREE.Group();
  const skin = PS1.material({ color: 0xcdc6ba });
  const dark = PS1.material({ color: 0x0c0b0b, side: THREE.DoubleSide });
  const seg = (r0, r1) => new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, 1, 6).translate(0, 0.5, 0), skin);
  const parts = { limbs: [] };
  // Torso: a thin, bent back from hips to shoulders, ribs showing.
  parts.torso = seg(0.15, 0.13); g.add(parts.torso);
  parts.neck = seg(0.06, 0.05); g.add(parts.neck);
  // Head: the face, and long hair hanging down to the ground around it.
  const head = new THREE.Group();
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), dark);
  skull.scale.set(1, 1.15, 1.05);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.25),
    PS1.material({ map: faceTexture(), snapScale: 0.3 }));
  face.position.set(0, -0.01, -0.125);
  face.rotation.y = Math.PI; // faces -Z, out of the front of the skull
  head.add(skull, face);
  const hair = [];
  for (let i = 0; i < 44; i++) {
    const a = (i / 44) * Math.PI * 2 + Math.random() * 0.1;
    const front = Math.cos(a) < -0.6; // parted in front, over the face
    if (front && i % 4) continue;
    const len = (front ? 0.45 : 0.6) + Math.random() * 0.55;
    const strand = new THREE.Mesh(new THREE.BoxGeometry(0.012 + Math.random() * 0.016, len, 0.008).translate(0, -len / 2, 0), dark);
    strand.position.set(Math.sin(a) * 0.12, 0.09 - Math.random() * 0.03, Math.cos(a) * 0.12);
    strand.rotation.set(Math.cos(a) * 0.18, a, -Math.sin(a) * 0.14);
    head.add(strand);
    hair.push(strand);
  }
  parts.hair = hair;
  parts.head = head;
  g.add(head);
  for (const L of LIMBS) {
    const upper = seg(L.name.startsWith('arm') ? 0.05 : 0.065, 0.04);
    const lower = seg(0.04, 0.03);
    g.add(upper, lower);
    // Long fingers (or toes) splayed on the ground.
    const hand = new THREE.Group();
    for (let f = -2; f <= 2; f++) {
      const len = L.name.startsWith('arm') ? 0.16 + (2 - Math.abs(f)) * 0.03 : 0.1;
      const finger = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.012, len).translate(0, 0, -len / 2), skin);
      finger.rotation.y = f * 0.28;
      hand.add(finger);
    }
    g.add(hand);
    parts.limbs.push({ L, upper, lower, hand, foot: L.foot.clone(), lift: 0 });
  }
  g.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  return { group: g, parts };
}

/** Stretch a segment (a unit cylinder along +Y) from a to b. */
function placeSeg(mesh, a, b) {
  _v.copy(b).sub(a);
  const len = _v.length();
  mesh.position.copy(a);
  mesh.quaternion.setFromUnitVectors(UP, len > 1e-6 ? _v.divideScalar(len) : UP);
  mesh.scale.set(1, Math.max(1e-3, len), 1);
}

/** Two-bone reach from `root` to `target` with lengths [a, b], bending toward `pole`. Returns the joint. */
function twoBone(root, target, [a, b], pole, out) {
  const d = _w.copy(target).sub(root);
  let c = d.length();
  c = THREE.MathUtils.clamp(c, Math.abs(a - b) + 1e-3, a + b - 1e-3);
  d.normalize();
  const cosA = THREE.MathUtils.clamp((a * a + c * c - b * b) / (2 * a * c), -1, 1);
  const perp = _u.copy(pole).addScaledVector(d, -pole.dot(d));
  if (perp.lengthSq() < 1e-8) perp.set(0, 1, 0);
  perp.normalize();
  return out.copy(root).addScaledVector(d, a * cosA).addScaledVector(perp, a * Math.sqrt(1 - cosA * cosA));
}

// ---------- the crawler ----------

export class Crawler extends Walker {
  constructor(level, sfx) {
    const stand = buildStandin();
    super(level, sfx, { ...CRAWLER, placeholder: () => stand.group });
    this.parts = stand.parts;
    this.gait = 0;
    this.moving = 0;         // how fast it's actually going (for the stand-in's legs)
    this.bodyLift = 0;       // 0 on all fours .. 1 reared up (peeking or clawing at a window)
    this.targetId = null;
    this.entrance = null;
    this.climbT = -1;        // 0..1 through a window, -1 when not climbing
    this.climbTime = CLIMB;
    this.climbOut = false;
    this.strikeIn = -1;
  }

  dress(gltf) {
    super.dress(gltf);
    const bone = (n) => gltf.scene.getObjectByName(n);
    this.headBone = bone('head');
    this.spine = [bone('pelvis'), bone('spine2')];
    this.hitBones = HIT_BONES.map(([n, r]) => [bone(n), r]).filter(([b]) => b);
    const climb = this.actions.ClimbIn?.getClip().duration;
    if (climb > 0.5) this.climbTime = climb;
  }

  // ---------- its body (everyone's game) ----------

  play(name, again = false) {
    if (name !== this._wanted || again) {
      this.climbT = name === 'ClimbIn' ? 0 : -1;
      if (name === 'Strike') this.strikeT = 0;
    }
    super.play(name, again);
  }

  gaze(heads) {
    if (!LOOKS_AT_YOU.has(this.state)) return null;
    const h = nearest(heads, this.root.position);
    return h && flat(h.pos, this.root.position) < 20 ? h.pos : null;
  }

  _hold(dt, speed) {
    super._hold(dt, speed);
    if (this.climbT >= 0) { // the climb's travel is in the clip
      this.climbT = Math.min(1, this.climbT + dt / this.climbTime);
      this.body.rotation.set(0, 0, 0);
    }
    if (this.strikeT !== undefined) this.strikeT += dt;
    this.moving = speed;
    if (!this.blend) this._animateStandin(dt, this._wanted === 'Walk');
  }

  _animateStandin(dt, walking) {
    const P = this.parts;
    const rear = this._wanted === 'Peek' || this._wanted === 'Stare' || this._wanted === 'Strike' ? 1 : 0;
    this.bodyLift += (rear - this.bodyLift) * Math.min(1, dt * 6);
    const lift = this.bodyLift;
    // Through a window: the body travels over the sill (the model's clip does this itself).
    const g = this.placeholder;
    if (this.climbT >= 0 && this._wanted === 'ClimbIn') {
      const t = smooth(this.climbT);
      g.position.set(0, Math.sin(t * Math.PI) * 0.62 + t * 0.05, -t * CLIMB_DIST);
      g.rotation.x = Math.cos(t * Math.PI) * 0.35;
    } else {
      g.position.set(0, 0, 0);
      g.rotation.x = 0;
    }
    // Gait: diagonal pairs, fast and twitchy, faster the faster it goes.
    const speed = walking ? Math.max(0.8, this.moving) : 0;
    const stride = Math.min(0.95, 0.25 + speed * 0.22);
    const period = speed > 0 ? Math.max(0.26, stride / speed) : 1;
    if (speed > 0 || this.climbT >= 0) this.gait = (this.gait + dt / (this.climbT >= 0 ? 0.35 : period)) % 1;
    const now = performance.now() / 1000;
    const bob = speed > 0 ? Math.abs(Math.sin(this.gait * Math.PI * 2)) * 0.05 : Math.sin(now * 1.7) * 0.015;
    const chest = _v.copy(BODY.chest); chest.y += bob + lift * 0.5; chest.z -= lift * 0.12;
    const hips = _w.copy(BODY.hips); hips.y += bob * 0.6 + lift * 0.12;
    placeSeg(P.torso, hips, chest);
    const neckTop = new THREE.Vector3().copy(BODY.head);
    neckTop.y += bob + lift * 0.62; neckTop.z -= lift * 0.05;
    placeSeg(P.neck, chest, neckTop);
    P.head.position.copy(neckTop);
    // Head held at a wrong angle; it snaps now and then.
    this.twitch = (this.twitch ?? 0) - dt;
    if (this.twitch <= 0) { this.twitch = rand(0.4, 2.2); this.tilt = rand(-0.75, 0.75); }
    const tilt = this.tilt ?? 0.5;
    P.head.rotation.set(-0.15 - lift * 0.1, 0, tilt);
    for (const h of P.hair) h.rotation.x = Math.cos(h.rotation.y) * 0.15 + (speed > 0 ? Math.sin(now * 9 + h.position.x * 20) * 0.08 : 0);
    // Limbs.
    const knee = new THREE.Vector3();
    const root = new THREE.Vector3();
    for (const limb of P.limbs) {
      const L = limb.L, arm = L.name.startsWith('arm');
      root.copy(L.root);
      root.y += bob + (arm ? lift * 0.5 : lift * 0.12);
      root.z -= arm ? lift * 0.12 : 0;
      const target = new THREE.Vector3().copy(L.foot);
      if (arm && lift > 0.01) {
        // Reared up: hands on the sill, or clawing at the boards in turn.
        const clawing = this._wanted === 'Strike';
        const reach = clawing ? Math.max(0, Math.sin(((this.strikeT ?? 0) / 0.8 + (L.name === 'armR' ? 0.5 : 0)) * Math.PI * 2)) : 0;
        const sill = new THREE.Vector3(L.foot.x * 0.85, 0.82 + reach * 0.5, -0.82 - reach * 0.3);
        target.lerp(sill, lift);
      } else if (speed > 0 || this.climbT >= 0) {
        const p = (this.gait + L.phase) % 1;
        const stance = 0.62;
        if (p < stance) target.z += (p / stance - 0.5) * stride;
        else {
          const s = (p - stance) / (1 - stance);
          target.z += (0.5 - s) * stride;
          target.y += Math.sin(s * Math.PI) * (arm ? 0.22 : 0.16);
        }
      }
      twoBone(root, target, L.lens, L.pole, knee);
      placeSeg(limb.upper, root, knee);
      placeSeg(limb.lower, knee, target);
      limb.hand.position.copy(target);
      limb.hand.rotation.set(0, Math.sign(L.foot.x) * 0.25, 0);
    }
  }

  /** Where its face is, in the world (it leads with it). */
  facePos(out = new THREE.Vector3()) {
    if (this.headBone) {
      this.headBone.updateWorldMatrix(true, false); // it may have moved since the last frame was drawn
      return this.headBone.localToWorld(out.copy(FACE_IN_HEAD));
    }
    this.root.updateWorldMatrix(true, false);
    out.set(0, 0.95 + this.bodyLift * 0.6, -0.9);
    if (this.climbT >= 0) {
      const t = smooth(this.climbT);
      out.z -= t * CLIMB_DIST;
      out.y += Math.sin(t * Math.PI) * 0.6;
    }
    return this.root.localToWorld(out);
  }

  _fitHitbox() {
    const face = this.facePos(_w), [pelvis, chest] = this.spine || [];
    if (pelvis) pelvis.getWorldPosition(_v); else this.root.localToWorld(_v.set(0, 0.74, 0.5));
    if (chest) chest.getWorldPosition(_u); else _u.lerpVectors(_v, face, 0.6);
    this.hitbox[0].setEnds(_v, _u);
    this.hitbox[1].setEnds(_u, face);
  }

  /** Is a point (the hammer's head) on its body? */
  hitTest(p) {
    if (!this.root.visible) return false;
    if (this.facePos(_v).distanceTo(p) < HIT_RADIUS) return true;
    if (this.hitBones) return this.hitBones.some(([b, r]) => b.getWorldPosition(_v).distanceTo(p) < r);
    return super.hitTest(p);
  }

  /** Its bony knocking as it moves, and now and then a laugh while it's near (the claws are the cabin's: level.claw). */
  _sounds(dt, ctx) {
    if (!this.root.visible) return;
    const d = ctx.ears.distanceTo(this.root.position);
    this.stepTimer = (this.stepTimer ?? 0) - dt;
    if (this.gauge.speed > 0.3 && d < 18 && this.stepTimer <= 0) {
      this.stepTimer = rand(0.09, 0.17);
      this.sfx.play('crawler_step', this.root.position, { volume: 0.7, rate: rand(0.9, 1.25) });
    }
    this.nearTimer = (this.nearTimer ?? 3) - dt;
    if (d < 12 && this.nearTimer <= 0) {
      this.nearTimer = rand(5, 9);
      this.sfx.play('crawler_near', this.facePos(_w), { volume: 0.8 });
    }
  }

  // ---------- orders ----------

  hide() {
    super.hide();
    this.entrance = null;
    this.targetId = null;
    this.climbT = -1;
    this.strikeIn = -1;
  }

  /** Out of the woods after someone who's outside. */
  hunt(head) {
    this.targetId = head.id;
    this.entrance = null;
    this.state = 'come';
  }

  /** Everyone's inside: out of the woods to this window. */
  raid(e) {
    this.entrance = e;
    this.state = 'toWindow';
  }

  /** Hit by the hammer. Returns true if that drove it off. */
  hit() {
    if (!this.root.visible || this.state === 'flinch' || this.state === 'retreat') return false;
    // Caught in a window: nearly through, it lands; otherwise it drops back the way it came
    // (where the climb started, which is where it still stands).
    if (this.state === 'climbIn' && this.climbT >= 0.6) this._land();
    this.state = 'flinch';
    this.timer = 0.7;
    this.strikeIn = -1;
    this.play('Flinch', true);
    this.sfx.play('crawler_hurt', this.facePos(), { volume: 1.1 });
    return true;
  }

  /** Time's up (sunrise, or the lights are back): off into the woods, out by a window first if it's inside. */
  leave() {
    if (!this.busy || this.state === 'retreat' || this.state === 'flinch') return;
    if (!this.root.visible) { this.hide(); return; }
    if (this.state === 'climbIn') { this.fleeing = true; return; } // once it's down
    this._flee();
  }

  /** This game has just taken over the night: carry on from where it was last seen. */
  resume() {
    if (!this.root.visible) { this.hide(); return; }
    this.steer.reset();
    this._flee();
  }

  /** Is it at this window, or on its way there? */
  isAt(e) { return this.entrance === e && AT_WINDOW.has(this.state); }

  // ---------- every frame (the host's game) ----------

  /**
   * @param ctx {heads, sight, world, ears (see creature.js), isInside(p), ways, windows, powerOn,
   *   fuseSpot, fusePos, smash(last), free(e): no Hollow at that window, clawAt(e) -> true once the
   *   window is clear, caught(head), speed: how fast it chases tonight, strikeEvery}
   */
  update(dt, ctx) {
    this.animate(dt, ctx.heads);
    this._sounds(dt, ctx);
    if (!this.busy) return;
    const heads = ctx.heads, p = this.root.position;
    const outside = heads.filter((h) => !ctx.isInside(h.pos)), inside = heads.filter((h) => ctx.isInside(h.pos));
    let target = heads.find((h) => h.id === this.targetId) || null;
    if (!this.root.visible && !this._setOut(ctx, this.entrance?.outside || target?.pos || heads[0].pos)) { this.hide(); return; }

    switch (this.state) {
      case 'come': { // on its way in from the dark
        if (!target || ctx.isInside(target.pos)) { this._lost(ctx, outside, inside); break; }
        if (flat(p, target.pos) < 15) {
          this.state = 'emerge';
          this.timer = 3.2; // gives up waiting to be noticed after this
          this.seenFor = 0;
          this.sfx.play('crawler_laugh', p.clone().setY(1), { volume: 1.1 });
          break;
        }
        this._run(dt, target.pos, ctx.speed * 0.8, ctx);
        break;
      }

      case 'emerge': {
        // It waits to be seen. Then it holds your eye a moment, and comes.
        this.timer -= dt;
        this.steer.halt(dt);
        target ||= nearest(outside, p) || nearest(heads, p);
        this.steer.face(target.pos);
        this.play('Stare');
        if (this.seen(ctx)) this.seenFor += dt;
        if (this.seenFor > 0.7 || this.timer <= 0) {
          this._chase(target);
          this.sfx.play('crawler_rattle', p.clone().setY(0.6), { volume: 1.2 });
        }
        break;
      }

      case 'chase': {
        this.chaseTime += dt;
        if (!target || ctx.isInside(target.pos)) { this._lost(ctx, outside, inside); break; }
        if (this.chaseTime > 45) { this._flee(); break; }
        this._run(dt, target.pos, ctx.speed, ctx);
        if (this._catches(target, ctx)) ctx.caught(target);
        break;
      }

      case 'toWindow': {
        const e = this.entrance;
        if (outside.length && flat(nearest(outside, p).pos, p) < 24) { this._chase(nearest(outside, p)); break; } // someone's out here
        if (this._run(dt, e.outside, ctx.speed * 0.8, ctx, { stop: true, reach: 0.1 })) {
          this.steer.face(e.center);
          this.state = 'peek';
          this.timer = PEEK;
          this.play('Peek');
          this.sfx.play('crawler_laugh', e.outside.clone().setY(1.2), { volume: 0.9 });
        }
        break;
      }

      case 'peek': { // looking in over the sill
        this.timer -= dt;
        this.steer.halt(dt);
        this.steer.face(this.entrance.center);
        if (this.timer > 0) break;
        if (this.entrance.model.boardCount > 0) {
          this.state = 'claw';
          this.timer = 50;
          this.strikeWait = 0.3;
        } else this._climb(false);
        break;
      }

      case 'claw': {
        const e = this.entrance;
        this.timer -= dt;
        if (outside.length && flat(nearest(outside, p).pos, p) < 24) { this._chase(nearest(outside, p)); break; }
        this.steer.face(e.center);
        let clear = false;
        this._claws(dt, ctx.strikeEvery, () => { clear = ctx.clawAt(e); });
        if (clear) this._climb(false);
        else if (this.timer <= 0) this._flee();
        break;
      }

      case 'climbIn': {
        if (this.climbT < 1) break;
        this._land();
        if (this.fleeing) this._flee();
        else if (this.climbOut) this._chase(nearest(outside, p) || target);
        else {
          // In. It stays low a moment and looks about before it does anything.
          this.state = 'landed';
          this.timer = LANDED_PAUSE;
          this.play('Stare');
          this.sfx.play('crawler_laugh', p.clone().setY(0.8), { volume: 1.2 });
        }
        break;
      }

      case 'landed': {
        this.timer -= dt;
        if (inside.length) this.steer.face(nearest(inside, p).pos);
        if (this.timer > 0) break;
        this.state = ctx.powerOn ? 'toPower' : 'hunt';
        this._afresh();
        break;
      }

      case 'toPower': { // the lights stop it: put them out
        if (!ctx.powerOn) { this.state = 'hunt'; this._afresh(); break; }
        if (!this._run(dt, ctx.fuseSpot, ctx.speed * INSIDE * 0.8, ctx, { stop: true, reach: 0.2 })) break;
        this.state = 'smash';
        this.strikeWait = 0.4;
        this.blows = 0;
        break;
      }

      case 'smash': {
        this.steer.halt(dt);
        this.steer.face(ctx.fusePos);
        this._claws(dt, 1.3, () => ctx.smash(++this.blows >= FUSE_BLOWS));
        if (!ctx.powerOn && this._since.Strike > 0.9) { this.state = 'hunt'; this._afresh(); }
        break;
      }

      case 'hunt': { // inside the cabin, in the dark
        if (ctx.powerOn) { this._flee(); break; }
        target = nearest(inside, p);
        if (!target) { this._leaveBy(this._windowNear(ctx, p, true), false); break; } // everyone got out: after them
        this.targetId = target.id;
        this._run(dt, target.pos, ctx.speed * INSIDE, ctx);
        if (this._catches(target, ctx)) ctx.caught(target);
        break;
      }

      case 'toExit': { // inside, heading for a window to get out
        const e = this.entrance;
        if (!ctx.isInside(p)) { this._flee(); break; }
        if (!this._run(dt, e.inside, ctx.speed * INSIDE * 1.2, ctx, { stop: true, reach: 0.15 })) break;
        // Boarded up behind it: it tears its way out.
        this.steer.face(e.center);
        if (e.model.boardCount === 0) this._climb(true);
        else this._claws(dt, ctx.strikeEvery, () => ctx.clawAt(e));
        break;
      }

      case 'flinch': {
        this.timer -= dt;
        // Knocked back a step (never through a wall).
        const yaw = this.root.rotation.y, bx = Math.sin(yaw), bz = Math.cos(yaw);
        if (this.timer > 0.4 && ctx.isInside(_v.set(p.x + bx * 0.35, 0, p.z + bz * 0.35)) === ctx.isInside(p)) {
          p.x += bx * dt * 1.6; p.z += bz * dt * 1.6;
        }
        if (this.timer <= 0) this._flee();
        break;
      }

      case 'retreat': {
        if (ctx.isInside(p)) { this._leaveBy(this._windowNear(ctx, p, true), true); break; } // out through a window first
        if (this._lostToSight(ctx)) { this.hide(); break; }
        if (!this.awayTo) this.awayTo = this._treeAway(ctx);
        if (this._run(dt, this.awayTo, 3.4, ctx)) this.awayTo = this._treeAway(ctx);
        break;
      }
    }
    // Mid-climb the clip carries it, square through the window.
    if (this.busy && this.state !== 'climbIn') this._settle(dt);
  }

  /** Where it comes from: well out of sight, on the far side of wherever it's going from the cabin. */
  _setOut(ctx, goal) {
    const far = Math.max(28, ctx.sight + 6), out = Math.hypot(goal.x, goal.z) || 1;
    const at = this.trees.filter((t) => {
      const d = flat(t, goal);
      return d > far && d < far + 20 && this.apart(ctx, t.x, t.z) > far && Math.hypot(t.x, t.z) < this.woods.edgeAt(t.x, t.z) - 6;
    });
    if (!at.length) return false;
    const beyond = at.filter((t) => ((t.x - goal.x) * goal.x + (t.z - goal.z) * goal.z) / (flat(t, goal) * out) > 0.3);
    this._comeFrom(this.behind(pick(beyond.length ? beyond : at), goal), goal);
    this.fleeing = false;
    if (this.entrance) this.sfx.play('crawler_rattle', this.root.position.clone().setY(0.6), { volume: 0.9 });
    return true;
  }

  /** Skittering: it surges and eases off, surges again (a smooth swell, the same pace on average). True once there. */
  _run(dt, goal, speed, ctx, opts = { stop: false, reach: 0.3 }) {
    this.surge = (this.surge ?? 0) + dt;
    return this._travel(dt, goal, speed * (0.9 + 0.12 * Math.sin(this.surge * 6)), ctx, opts);
  }

  /** Whoever it was after has got inside, or gone: someone else out here, or the window nearest the one who went in. */
  _lost(ctx, outside, inside) {
    const p = this.root.position, next = nearest(outside, p);
    if (next) { this.targetId = next.id; return; }
    const e = this._windowNear(ctx, nearest(inside, p)?.pos || p);
    if (!e) { this._flee(); return; }
    this.entrance = e;
    this.state = 'toWindow';
    this._afresh();
  }

  /** Clawing: a strike every so often, and `land` is what each one does. */
  _claws(dt, every, land) {
    if (this.strikeIn >= 0) {
      this.strikeIn -= dt;
      if (this.strikeIn < 0) land();
      return;
    }
    this.strikeWait -= dt;
    if (this.strikeWait > 0) return;
    this.play('Strike', true);
    this.strikeIn = LANDS;
    this.strikeWait = every * rand(0.8, 1.2);
  }

  _chase(target) {
    if (!target) { this._flee(); return; }
    this.targetId = target.id;
    this.entrance = null;
    this.state = 'chase';
    this.chaseTime = 0;
    this.strikeIn = -1;
    this._afresh();
  }

  _flee() {
    this.state = 'retreat';
    this.strikeIn = -1;
    this.entrance = this.awayTo = null;
    this._afresh();
  }

  _catches(target, ctx) {
    const face = this.facePos(_v);
    if (Math.abs(target.pos.y - face.y) > 1.5 || (flat(face, target.pos) > CATCH && flat(this.root.position, target.pos) > UNDER)) return false;
    return !segmentBlocked(ctx.world, target.pos, face, (c) => c.blocksSight);
  }

  /** Start through a window: in from outside, or (out = true) out from inside. */
  _climb(out) {
    const e = this.entrance;
    this.climbOut = out;
    this.root.position.copy(out ? e.inside : e.outside);
    this.root.position.y = this.level.groundAt(this.root.position.x, this.root.position.z);
    this.steer.reset();
    this.steer.face(out ? e.outside : e.inside, true); // square on: the clip's travel goes straight through
    this.state = 'climbIn';
    this.strikeIn = -1;
    this.play('ClimbIn', true);
    this.sfx.play('crawler_rattle', e.center, { volume: 1.1 });
    this.sfx.play('board_crack', e.center, { volume: 0.5 });
  }

  /** Through: stand where the climb ends. */
  _land() {
    const e = this.entrance, p = this.root.position;
    p.copy(this.climbOut ? e.outside : e.inside);
    p.y = this.level.groundAt(p.x, p.z);
    this.steer.reset();
    this.play('Idle'); // cuts (the climb's travel is baked in)
  }

  /** Inside: make for a window and out. `fleeing`: then back to the woods (else after whoever got out). */
  _leaveBy(e, fleeing) {
    this.entrance = e;
    this.fleeing = fleeing;
    this.state = 'toExit';
    this.strikeIn = -1;
    this.strikeWait = 0.3;
    this._afresh();
  }

  /** The window nearest a point, not one a Hollow is at if it can help it. `open`: prefer ones without boards. */
  _windowNear(ctx, p, open = false) {
    const cost = (e) => flat(e.center, p) + (open && e.model.boardCount ? 6 : 0) + (ctx.free(e) ? 0 : 50);
    const best = [...ctx.windows].sort((a, b) => cost(a) - cost(b))[0];
    return best && (open || ctx.free(best)) ? best : null;
  }
}
