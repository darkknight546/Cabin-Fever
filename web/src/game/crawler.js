// The crawler, from night 3: a pale thing on all fours with long limbs, long black hair and a
// smile. It doesn't hide like the Hollows. Outdoors it runs you down: when you first see it, it
// stops and looks at you, and then it comes, fast. If everyone is inside, it goes for a window:
// straight in through an open one, or it claws at the boards until they give and then climbs in.
// One good hit with the hammer drives it off for a while.
//
// The director says when it comes out (hunt / raid); this file decides how it moves.
// The model (assets/models/crawler.json, from the art thread) faces -Z with its origin on the
// ground under its chest. Clips: Idle, Walk (the crawl, 1.2 m per cycle), Peek (at a window: hands
// on the sill and face in the lower pane by 1.0 s), Stare (craning round a tree trunk, no travel:
// in the woods and when it has just dropped in), Strike (claws, the hit lands at 0.45 s), ClimbIn
// (3.2 s, root motion baked in: from entrance.outside to entrance.inside), Lunge and Flinch.
// Strike and ClimbIn start from Peek's 1.0 s pose. Until the model loads, a stand-in built here
// crawls with procedural legs.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as PS1 from '../ps1.js';
import { planRoute } from './nav.js';
import { Steer, ClipBlend, SpeedGauge } from './gait.js';

// gaits: metres a second each on-foot clip covers at normal speed (its planted hands and feet slide
// back exactly that fast), so the game plays them to match the ground; a Run, when the model has
// one, is blended in by speed. steer: quick to turn and get going (see gait.js Steer).
export const CRAWLER = {
  name: 'crawler', models: ['assets/models/crawler.json', 'assets/models/crawler.glb'], snapScale: 0.35,
  gaits: { Walk: 1.2 }, steer: { turnTime: 0.16, maxTurn: 6.5, accelTime: 0.3, brakeTime: 0.2, decel: 6 },
};

const CATCH = 0.75;        // its face this close to your head (across the ground): caught
const CLIMB = 3.2;         // seconds through a window (the model's ClimbIn clip)
const CLIMB_DIST = 2.3;    // entrance.outside to entrance.inside
const STRIKE_LANDS = 0.45; // seconds into Strike that the claws hit
const INSIDE_SPEED = 1.8;  // m/s inside the cabin (at night 3), where there's room to swing at it
const LANDED_PAUSE = 0.9;  // seconds it crouches, looking for you, after it drops in
const HIT_RADIUS = 0.42;
const PEEK = 1.0;          // seconds it looks in over the sill (Strike and ClimbIn start from this pose)
// Where its face is, in the model's head bone (the bone sits where the skull meets the neck).
const FACE_IN_HEAD = new THREE.Vector3(0, 0.14, 0.13);
// Body points the hammer can hit (model bones), and how close counts.
const HIT_BONES = [['head', HIT_RADIUS], ['neck1', HIT_RADIUS], ['spine2', HIT_RADIUS], ['pelvis', HIT_RADIUS], ['HandL', 0.3], ['HandR', 0.3]];
// One-shot clips; the looks hold their ground and swing back and forth.
const ONCE = new Set(['Strike', 'ClimbIn', 'Lunge', 'Flinch']);
const PING_PONG = new Set(['Peek', 'Stare']);
// When a clip is missing: what to play instead.
const STAND_IN_FOR = { Flinch: 'Idle', Stare: 'Peek' };
// Seconds each clip takes to blend in ('foot': standing and crawling). The climb has its travel
// baked in, so it cuts in and out (a blend would slide it back).
const FADES = { foot: 0.3, Peek: 0.35, Stare: 0.4, Strike: 0.12, ClimbIn: 0, Lunge: 0.06, Flinch: 0.08 };

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);
const rand = (a, b) => a + Math.random() * (b - a);
const flatDist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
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

export class Crawler {
  constructor(parent, sfx, trees) {
    this.kind = CRAWLER;
    this.sfx = sfx;
    this.trees = trees;
    this.root = new THREE.Group();
    this.root.visible = false;
    parent.add(this.root);
    this.state = 'away';
    this.timer = 0;
    this.speed = 0;
    this.moving = 0;         // how fast it's actually going (for the legs)
    this.targetId = null;
    this.entrance = null;
    this.route = [];
    this.routeTimer = 0;
    this.chaseTime = 0;
    this.climbT = -1;        // 0..1 through a window, -1 when not climbing
    this.climbTime = CLIMB;
    this.climbOut = false;
    this.strikeAt = -1;
    this.actions = {};
    this.blend = null;
    this.steer = new Steer(this.root, CRAWLER.steer);
    this.gauge = new SpeedGauge(0.06);
    this.seq = 0;            // counts clip starts, so other players' games restart one-shots too
    this.mixer = null;
    this.gait = 0;
    this.bodyLift = 0;       // 0 on all fours .. 1 reared up (peeking or clawing at a window)
    const s = buildStandin();
    this.placeholder = s.group;
    this.parts = s.parts;
    this.root.add(this.placeholder);
    this._load();
  }

  _load(i = 0) {
    const url = this.kind.models[i];
    if (!url) return; // none loaded: keep the stand-in
    new GLTFLoader().load(url, (gltf) => {
      const m = gltf.scene;
      PS1.convert(m, { snapScale: this.kind.snapScale });
      m.traverse(o => { if (o.isMesh) o.frustumCulled = false; });
      this.root.remove(this.placeholder);
      this.root.add(m);
      this.model = m;
      this.mixer = new THREE.AnimationMixer(m);
      for (const clip of gltf.animations) this.actions[clip.name] = this.mixer.clipAction(clip);
      // Bones for where its face is and what the hammer can hit (glTF names lose their dots).
      const bone = (n) => m.getObjectByName(n) || m.getObjectByName(n.replace(/([LR])$/, '.$1'));
      this.headBone = bone('head');
      this.hitBones = HIT_BONES.map(([n, r]) => [bone(n), r]).filter(([b]) => b);
      this.blend = new ClipBlend(this.mixer, this.actions, {
        gaits: CRAWLER.gaits, fades: FADES, once: [...ONCE], pingPong: [...PING_PONG], standIn: STAND_IN_FOR,
      });
      const climb = this.actions.ClimbIn?.getClip().duration;
      if (climb > 0.5) this.climbTime = climb;
      this.blend.play(this._wanted || 'Idle');
    }, undefined, () => this._load(i + 1));
  }

  // ---------- animation ----------

  play(name) {
    const fresh = name !== this._wanted;
    this._wanted = name;
    if (fresh) this.seq = (this.seq + 1) % 1000;
    if (name !== 'ClimbIn') this.climbT = -1;
    else if (fresh) this.climbT = 0;
    if (fresh && name === 'Strike') this.strikeT = 0;
    // A fresh one-shot that's already playing (clawing again) starts over from the top: it ends
    // in the pose it starts from.
    this.blend?.play(name, fresh && ONCE.has(name));
  }

  /** Moves the model or the stand-in. Runs on every player's game (the host only sends where it is). */
  animate(dt) {
    if (!this.root.visible) { this.gauge.reset(); return; }
    if (this.climbT >= 0) this.climbT = Math.min(1, this.climbT + dt / this.climbTime);
    if (this.strikeT !== undefined) this.strikeT += dt;
    // How fast it's really crawling here: the hands and feet keep pace with that.
    this.moving = this.gauge.update(dt, this.root.position);
    if (this.blend) { this.blend.update(dt, this.moving); return; }
    this._animateStandin(dt, this._wanted === 'Walk');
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

  // ---------- where it is ----------

  get busy() { return this.state !== 'away'; }
  get position() { return this.root.position; }

  /** Where its face is, in the world (it leads with it). */
  facePos(out = new THREE.Vector3()) {
    if (this.headBone) {
      this.headBone.updateWorldMatrix(true, false); // it may have moved since the last frame was drawn
      return this.headBone.localToWorld(out.copy(FACE_IN_HEAD));
    }
    this.root.updateWorldMatrix(true, false);
    out.set(0, 0.95 + this.bodyLift * 0.6, -0.9);
    if (this.climbT >= 0 && this._wanted === 'ClimbIn') {
      const t = smooth(this.climbT);
      out.z -= t * CLIMB_DIST;
      out.y += Math.sin(t * Math.PI) * 0.6;
    }
    return this.root.localToWorld(out);
  }

  /** Is a point (the hammer's head) on its body? */
  hitTest(p) {
    if (!this.root.visible || this.state === 'away' || this.state === 'lunge') return false;
    if (this.hitBones?.length) {
      if (this.facePos(_v).distanceTo(p) < HIT_RADIUS) return true;
      for (const [b, r] of this.hitBones) if (b.getWorldPosition(_v).distanceTo(p) < r) return true;
      return false;
    }
    const climb = this.climbT >= 0 && this._wanted === 'ClimbIn' ? smooth(this.climbT) : 0;
    this.root.updateWorldMatrix(true, false);
    const pts = [[0, 0.95 + this.bodyLift * 0.6, -0.9], [0, 0.84 + this.bodyLift * 0.45, -0.32], [0, 0.74, 0.5]];
    if (this.bodyLift > 0.5) pts.push([-0.35, 1.1, -1.05], [0.35, 1.1, -1.05]); // hands at the boards
    for (const [x, y, z] of pts) {
      _v.set(x, y + Math.sin(climb * Math.PI) * 0.6, z - climb * CLIMB_DIST);
      this.root.localToWorld(_v);
      if (_v.distanceTo(p) < HIT_RADIUS) return true;
    }
    return false;
  }

  /** Turn to face a point: smoothly, or at once with `snap` (it has only just appeared). */
  faceTowards(p, snap = false) {
    this.steer.face(p, snap);
  }

  // ---------- orders ----------

  hide() {
    this.state = 'away';
    this.root.visible = false;
    this.entrance = null;
    this.targetId = null;
    this.climbT = -1;
    this.route = [];
  }

  /** Come out of the trees near a player who's outside, and run them down. */
  hunt(head) {
    const tree = this._treeNear(head.pos, 10, 16, head.dir);
    this._appear(this._behind(tree, head.pos));
    this.faceTowards(head.pos, true);
    this.targetId = head.id;
    this.state = 'emerge';
    this.timer = 3.2;     // gives up waiting to be noticed after this
    this.seenFor = 0;
    this.play('Stare');   // craning round the trunk at you
    this.sfx.play('crawler_laugh', this.root.position.clone().setY(1), { volume: 1.1 });
  }

  /** Everyone's inside: come out of the trees and go for this window. */
  raid(e) {
    const out = e.outside;
    const tree = this._treeNear(out, 11, 18, null, e.normal);
    this._appear(this._behind(tree, out));
    this.faceTowards(out, true);
    this._goWindow(e);
    this.sfx.play('crawler_rattle', this.root.position.clone().setY(0.6), { volume: 0.9 });
  }

  /** It caught someone: up into their face. */
  pounce(at, head) {
    this.state = 'lunge';
    this.root.position.copy(at);
    this.root.visible = true;
    this.climbT = -1;
    this.steer.reset();
    this.faceTowards(head, true);
    this.play(this.actions.Lunge ? 'Lunge' : 'Peek');
    this.sfx.play('crawler_scream', head);
    this.sfx.play('jumpscare');
  }

  /** Hit by the hammer. Returns true if that drove it off. */
  hit() {
    if (!['emerge', 'chase', 'toWindow', 'peek', 'claw', 'climbIn', 'hunt', 'toExit'].includes(this.state)) return false;
    // Caught in a window: nearly through, it lands; otherwise it drops back the way it came
    // (where the climb started, which is where it still stands).
    if (this.state === 'climbIn' && this.climbT >= 0.6) this._land();
    this.climbT = -1;
    this.state = 'flinch';
    this.timer = 0.7;
    this.play('Flinch');
    this.sfx.play('crawler_hurt', this.facePos(), { volume: 1.1 });
    return true;
  }

  /** Time's up (sunrise, or the night ended): back into the woods. */
  retreatNow() {
    if (this.state === 'away' || this.state === 'lunge' || this.state === 'retreat') return;
    this.climbT = -1;
    this._flee();
  }

  _appear(pos) {
    this.root.position.copy(pos);
    this.root.visible = true;
    this.climbT = -1;
    this.chaseTime = 0;
    this.route = [];
    this.steer.reset();
    this.gauge.reset();
    this.snapGround = true;
  }

  _goWindow(e) {
    this.entrance = e;
    this.state = 'toWindow';
    this.route = [];
    this.routeTimer = 0;
    this.play('Walk');
  }

  _treeNear(p, dMin, dMax, viewDir = null, outward = null) {
    let pool = this.trees.filter(t => { const d = Math.hypot(t.x - p.x, t.z - p.z); return d > dMin && d < dMax; });
    if (!pool.length) pool = this.trees;
    const score = (t) => {
      const dx = t.x - p.x, dz = t.z - p.z, d = Math.hypot(dx, dz) || 1;
      let s = Math.random();
      if (viewDir) s += Math.max(0, (dx * viewDir.x + dz * viewDir.z) / d) * 1.5;   // where you're looking
      if (outward) s += Math.max(0, (dx * outward.x + dz * outward.z) / d) * 2;     // out past the window
      return s;
    };
    let best = pool[0], bs = -Infinity;
    for (const t of pool) { const s = score(t); if (s > bs) { bs = s; best = t; } }
    return best;
  }

  /** Just behind a tree, on the far side from a point. */
  _behind(tree, from) {
    _v.set(tree.x - from.x, 0, tree.z - from.z).normalize();
    return new THREE.Vector3(tree.x, 0, tree.z).addScaledVector(_v, tree.r + 0.45);
  }

  // ---------- per frame ----------

  /**
   * @param ctx {heads: [{id, pos, dir}], listenerPos, groundAt(x, z), isInside(p), nav, windows,
   *             free(e): no Hollow at that window, clawAt(e) -> true once the window is clear,
   *             caught(head), speed: how fast it chases tonight, strikeEvery}
   */
  update(dt, ctx) {
    this.animate(dt);
    this._sounds(dt, ctx);
    if (this.state === 'away') return;
    const heads = ctx.heads;
    const outside = heads.filter(h => !ctx.isInside(h.pos));
    const inside = heads.filter(h => ctx.isInside(h.pos));
    let target = heads.find(h => h.id === this.targetId) || null;

    switch (this.state) {
      case 'emerge': {
        // It waits to be seen. Then it holds your eye a moment, and comes.
        this.timer -= dt;
        if (!target) target = this._nearest(outside) || this._nearest(heads);
        if (target) this.faceTowards(target.pos);
        if (this._seenBy(heads)) this.seenFor += dt;
        if (this.seenFor > 0.7 || this.timer <= 0) {
          this.state = 'chase';
          this.chaseTime = 0;
          this.play('Walk');
          this.sfx.play('crawler_rattle', this.root.position.clone().setY(0.6), { volume: 1.2 });
        }
        break;
      }

      case 'chase': {
        this.chaseTime += dt;
        if (!target || ctx.isInside(target.pos)) {
          // Lost them: another player still outside, or the window nearest the one who went in.
          target = this._nearest(outside);
          if (target) this.targetId = target.id;
          else {
            const e = this._windowNear(ctx, this._nearest(inside)?.pos || this.root.position);
            if (e) this._goWindow(e); else this._flee();
            break;
          }
        }
        if (this.chaseTime > 45) { this._flee(); break; }
        const goal = _u.copy(target.pos).setY(0);
        this._travel(dt, goal, ctx.speed, ctx);
        if (this._catches(target)) this._caught(target, ctx);
        break;
      }

      case 'toWindow': {
        const e = this.entrance;
        if (outside.length) { this._chase(this._nearest(outside)); break; } // someone came out
        if (this._travel(dt, e.outside, ctx.speed * 0.8, ctx)) {
          this.faceTowards(e.center);
          this.state = 'peek';
          this.timer = PEEK;
          this.play('Peek');
          this.sfx.play('crawler_laugh', e.outside.clone().setY(1.2), { volume: 0.9 });
        }
        break;
      }

      case 'peek': { // looking in over the sill
        this.timer -= dt;
        this.faceTowards(this.entrance.center);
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
        if (outside.length) { this._chase(this._nearest(outside)); break; }
        this.faceTowards(e.center);
        if (this._clawTick(dt, e, ctx)) { this._climb(false); break; }
        if (this.timer <= 0) this._flee();
        break;
      }

      case 'climbIn': {
        if (this.climbT >= 1) {
          this._land();
          if (this.climbOut && this.fleeing) { this.inside = false; this._flee(); }
          else if (this.climbOut) {
            this.state = 'chase';
            this.chaseTime = 0;
            this.play('Walk');
          } else {
            // In. It stays low a moment and finds you before it comes.
            this.state = 'hunt';
            this.timer = LANDED_PAUSE;
            this.play('Stare');
            this.sfx.play('crawler_laugh', this.root.position.clone().setY(0.8), { volume: 1.2 });
          }
        }
        break;
      }

      case 'hunt': { // inside the cabin
        target = this._nearest(inside, this.root.position);
        if (!target) {
          // Everyone got out: through the nearest window after them.
          const e = this._windowNear(ctx, this.root.position, true);
          if (e) this._leaveBy(e, false); else this._flee();
          break;
        }
        this.targetId = target.id;
        if (this.timer > 0) { this.timer -= dt; this.faceTowards(target.pos); break; }
        this._step(dt, _u.copy(target.pos).setY(0), INSIDE_SPEED * (ctx.speed / 3), ctx);
        if (this._catches(target)) this._caught(target, ctx);
        break;
      }

      case 'toExit': { // inside, heading for a window to get out
        const e = this.entrance;
        if (this._step(dt, e.inside, INSIDE_SPEED * 1.2, ctx)) {
          // Boarded up behind it: it tears its way out.
          this.faceTowards(e.center);
          if (e.model.boardCount === 0 || this._clawTick(dt, e, ctx)) this._climb(true);
        }
        break;
      }

      case 'flinch': {
        this.timer -= dt;
        // Knocked back a step (never through a wall).
        const back = _v.set(0, 0, 1).applyQuaternion(this.root.quaternion);
        const after = _w.copy(this.root.position).addScaledVector(back, 0.3);
        if (this.timer > 0.4 && ctx.isInside(after) === ctx.isInside(this.root.position)) {
          this.root.position.addScaledVector(back, dt * 1.6);
        }
        if (this.timer <= 0) this._flee(ctx);
        break;
      }

      case 'retreat': {
        if (this.inside) { // hit inside: out through a window first
          const e = this._windowNear(ctx, this.root.position, true);
          if (e) { this._leaveBy(e, true); break; }
          this.hide();
          break;
        }
        if (this._travel(dt, this.away, 3.4, ctx)) this.hide();
        break;
      }

      case 'lunge':
        break;
    }
    // Turn toward wherever it means to face (not mid-climb: the clip carries it square through the
    // window, or mid-lunge), then onto whatever is underfoot (the porch deck, the cabin floor),
    // stepping up and down rather than popping.
    if (this.state !== 'climbIn' && this.state !== 'lunge') this.steer.update(dt);
    if (this.root.visible && this.state !== 'climbIn') {
      const p = this.root.position, g = ctx.groundAt(p.x, p.z);
      p.y = this.snapGround ? g : p.y + (g - p.y) * (1 - Math.exp(-dt * 12));
      this.snapGround = false;
    }
    this.inside = ctx.isInside(this.root.position);
  }

  /** Clawing at a window's boards, a strike every so often. Returns true once they're all gone. */
  _clawTick(dt, e, ctx) {
    if (this.strikeAt >= 0) {
      this.strikeAt -= dt;
      return this.strikeAt < 0 && ctx.clawAt(e);
    }
    this.strikeWait = (this.strikeWait ?? 0) - dt;
    if (this.strikeWait <= 0) {
      this._wanted = null; // every strike starts the clip again
      this.play('Strike');
      this.strikeAt = STRIKE_LANDS;
      this.strikeWait = ctx.strikeEvery * rand(0.8, 1.2);
    }
    return false;
  }

  _chase(target) {
    if (!target) return;
    this.targetId = target.id;
    this.state = 'chase';
    this.chaseTime = 0;
    this.strikeAt = -1;
    this.play('Walk');
  }

  _flee(ctx) {
    this.state = 'retreat';
    this.strikeAt = -1;
    // Somewhere well out in the trees, away from the cabin.
    const p = this.root.position;
    const out = _v.set(p.x, 0, p.z);
    if (out.lengthSq() < 1) out.set(Math.random() - 0.5, 0, Math.random() - 0.5);
    out.normalize();
    const t = this._treeNear(p, 8, 20, null, out);
    this.away = this._behind(t, new THREE.Vector3(0, 0, 0));
    this.route = [];
    this.play('Walk');
    if (ctx && this.inside === undefined) this.inside = ctx.isInside(p);
  }

  _caught(target, ctx) {
    this.state = 'lunge';
    this.play(this.actions.Lunge ? 'Lunge' : 'Peek');
    ctx.caught(target);
  }

  _catches(target) {
    if (Math.abs(target.pos.y - this.root.position.y) > 2.3) return false;
    return flatDist(this.facePos(_v), target.pos) < CATCH;
  }

  /** Start through a window: in from outside, or (out = true) out from inside. */
  _climb(out) {
    const e = this.entrance;
    this.climbOut = out;
    this.root.position.copy(out ? e.inside : e.outside);
    this.root.position.y = out ? 0.05 : 0;
    this.steer.reset();
    this.faceTowards(out ? e.outside : e.inside, true); // square on: the clip's travel goes straight through
    this.state = 'climbIn';
    this.strikeAt = -1;
    this.climbT = 0;
    this._wanted = null;
    this.play('ClimbIn');
    this.sfx.play('crawler_rattle', e.center, { volume: 1.1 });
    this.sfx.play('board_crack', e.center, { volume: 0.5 });
  }

  /** Through: stand where the climb ends. */
  _land() {
    const e = this.entrance;
    this.root.position.copy(this.climbOut ? e.outside : e.inside);
    this.climbT = -1;
    this.steer.reset();
    this.play('Idle'); // cuts (the climb's travel is baked in)
  }

  /** Inside: make for a window and out. `fleeing`: then back to the woods (else after whoever got out). */
  _leaveBy(e, fleeing) {
    this.entrance = e;
    this.fleeing = fleeing;
    this.state = 'toExit';
    this.strikeAt = -1;
    this.play('Walk');
  }

  _nearest(list, from = this.root.position) {
    let best = null, bd = Infinity;
    for (const h of list) { const d = flatDist(h.pos, from); if (d < bd) { bd = d; best = h; } }
    return best;
  }

  /** The window nearest a point, skipping ones a Hollow is at. `open`: prefer ones without boards. */
  _windowNear(ctx, p, open = false) {
    let best = null, bd = Infinity;
    for (const e of ctx.windows) {
      if (!ctx.free(e)) continue;
      const d = flatDist(e.center, p) + (open && e.model.boardCount ? 6 : 0);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  _seenBy(heads) {
    const at = this.facePos(_w);
    return heads.some(h => {
      _v.copy(at).sub(h.pos);
      const d = _v.length();
      return d < 30 && _v.divideScalar(d).dot(h.dir) > 0.8;
    });
  }

  /** Outdoors: follow a route round the cabin to `goal`. Returns true on arrival. */
  _travel(dt, goal, speed, ctx) {
    if (this.inside) return this._step(dt, goal, speed, ctx);
    this.routeTimer -= dt;
    if (this.routeTimer <= 0 || !this.route.length) {
      this.routeTimer = 0.3;
      this.route = planRoute(this.root.position, goal, ctx.nav).map(p => new THREE.Vector3(p.x, 0, p.z));
    }
    while (this.route.length > 1 && flatDist(this.root.position, this.route[0]) < 0.25) this.route.shift();
    const next = this.route[0] || goal;
    const last = this.route.length <= 1;
    const there = this._step(dt, next, speed, ctx, !last);
    return last && there;
  }

  /** Toward a point, round tree trunks. Returns true once there. */
  _step(dt, to, speed, ctx, passing = false) {
    _v.copy(to).sub(this.root.position); _v.y = 0;
    const d = _v.length();
    if (d < (passing ? 0.25 : 0.08)) {
      if (passing) this.steer.coast(dt); // on through, no hitch
      else this.steer.halt(dt);
      return true;
    }
    _v.divideScalar(d);
    // Veer round trunks in the way.
    const p = this.root.position;
    let veered = false;
    for (const t of this.trees) {
      const dx = t.x - p.x, dz = t.z - p.z;
      const ahead = dx * _v.x + dz * _v.z;
      if (ahead < 0 || ahead > 1.6 || ahead > d) continue;
      const lx = -_v.z, lz = _v.x; // to its left
      const side = dx * lx + dz * lz;
      const clear = t.r + 0.45;
      if (Math.abs(side) < clear) {
        const push = (clear - Math.abs(side)) / clear * 1.5 * (side > 0 ? -1 : 1);
        _v.x += lx * push; _v.z += lz * push;
        _v.normalize();
        veered = true;
      }
    }
    // Skittering: it surges and eases off, surges again (a smooth swell, the same pace on average).
    this.surge = (this.surge ?? 0) + dt;
    const k = 0.86 + 0.16 * Math.sin(this.surge * 7.5);
    this.play('Walk');
    // Round a trunk: steer for a point out past it; otherwise straight for the spot.
    if (veered) _w.copy(p).addScaledVector(_v, Math.min(d, 1.6));
    const goal = veered ? _w : to;
    const there = this.steer.toward(dt, goal, speed * k, passing || veered ? { stop: false, reach: 0.02 } : {});
    return there && !veered;
  }

  /** Its bony knocking as it moves, and now and then a laugh while it's near (the claws are the cabin's: level.claw). */
  _sounds(dt, ctx) {
    if (!this.root.visible || this.state === 'lunge') return;
    const ear = ctx.listenerPos || ctx.headPos;
    const d = ear.distanceTo(this.root.position);
    this.stepTimer = (this.stepTimer ?? 0) - dt;
    if (this._wanted === 'Walk' && d < 18 && this.stepTimer <= 0) {
      this.stepTimer = rand(0.09, 0.17);
      this.sfx.play('crawler_step', this.root.position, { volume: 0.7, rate: rand(0.9, 1.25) });
    }
    this.nearTimer = (this.nearTimer ?? 3) - dt;
    if (d < 12 && this.nearTimer <= 0) {
      this.nearTimer = rand(5, 9);
      this.sfx.play('crawler_near', this.facePos(_w), { volume: 0.8 });
    }
  }
}

export const CRAWLER_TIMING = { CLIMB, CLIMB_DIST, STRIKE_LANDS, CATCH };
