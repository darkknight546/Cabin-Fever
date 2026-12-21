// The creatures. Two kinds share this code:
//  - Hollows (pale mask, moss body) attack the cabin. They move tree to tree, hiding behind
//    trunks on the side away from you, and only move while you're not looking. Caught in the
//    open, they freeze. Then they test an entrance (or just peek in and leave).
//  - The Stilt lurks in the woods. It leaves the cabin alone, but if you stray too far out it
//    stalks you from tree to tree, and if it reaches you, you're done.
// The director decides when and where; this file decides how they move.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as PS1 from '../ps1.js';
import { segmentBlocked } from '../collision.js';
import { Steer, ClipBlend, SpeedGauge } from './gait.js';

// ---------- the two kinds ----------

/** Pale mask on a hunched, shaggy moss body (stand-in until the real model arrives). */
function hollowPlaceholder() {
  const g = new THREE.Group();
  const moss = PS1.material({ color: 0x2c3a22 });
  const moss2 = PS1.material({ color: 0x3b4a2a });
  const mask = PS1.material({ color: 0xd8d4c8 });
  const hole = new THREE.MeshBasicMaterial({ color: 0x050505 });
  const body = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.7, 7, 3), moss); body.position.y = 0.85;
  g.add(body);
  // Hanging strands of moss and roots.
  for (let i = 0; i < 14; i++) {
    const a = i / 14 * Math.PI * 2;
    const s = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.9, 3), i % 2 ? moss : moss2);
    s.position.set(Math.cos(a) * 0.38, 0.75 + (i % 3) * 0.2, Math.sin(a) * 0.38);
    s.rotation.set(Math.PI + Math.sin(a) * 0.3, 0, Math.cos(a) * 0.3);
    g.add(s);
  }
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), mask);
  face.scale.set(0.85, 1.15, 0.75); face.position.set(0, 1.62, -0.12);
  const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.035, 5, 4), hole); eyeL.position.set(-0.07, 1.68, -0.26);
  const eyeR = eyeL.clone(); eyeR.position.x = 0.07;
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.015, 0.02), hole); mouth.position.set(0, 1.5, -0.26);
  g.add(face, eyeL, eyeR, mouth);
  return g;
}

function stiltPlaceholder() {
  const m = PS1.material({ color: 0x1a1a1a });
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 2.4, 6), m); body.position.y = 1.2;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 4), m); head.position.y = 2.6;
  g.add(body, head);
  return g;
}

// Each model is tried as embedded glTF JSON first (a text file the artifact host serves),
// then as the original .glb.
// gaits: metres a second each on-foot clip covers at normal speed (the art thread's figures). The
//   game plays them exactly that much faster or slower than the creature goes, so feet stay planted;
//   a Run, when a model has one, is blended in by speed.
// steer: how it turns and gets going (see gait.js Steer). snapScale: its share of the PS1 vertex
//   wobble (kept low on the monsters so their movement reads smooth).
export const HOLLOW = {
  name: 'hollow', models: ['assets/models/hollow.json', 'assets/models/hollow.glb'], snapScale: 0.35, placeholder: hollowPlaceholder,
  gaits: { Walk: 1.3 }, steer: { turnTime: 0.28, maxTurn: 3.5, accelTime: 0.5, brakeTime: 0.28, decel: 2.5 },
};
export const STILT = {
  name: 'stilt', models: ['assets/models/stilt.json', 'assets/models/stilt.glb'], snapScale: 0.35, placeholder: stiltPlaceholder,
  gaits: { Walk: 1.0 }, steer: { turnTime: 0.32, maxTurn: 3, accelTime: 0.6, brakeTime: 0.3, decel: 3 },
};

// Seconds each clip takes to blend in ('foot': standing and walking). Quick for blows, slow for looks.
const FADES = { foot: 0.4, Peek: 0.45, Strike: 0.1, Scream: 0.15 };

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

export class Creature {
  /**
   * @param {object} kind  {name, model: url, snapScale, placeholder: () => THREE.Object3D}
   */
  constructor(parent, sfx, trees, kind) {
    this.kind = kind;
    this.sfx = sfx;
    this.trees = trees; // [{x, z, r}]
    this.root = new THREE.Group();
    this.root.visible = false;
    parent.add(this.root);
    this.state = 'away';
    this.timer = 0;
    this.speed = 1.4;
    this.target = new THREE.Vector3();
    this.entrance = null;
    this.onStrike = null;
    this.actions = {};
    this.mixer = null;
    this.path = [];
    this.watchedFor = 0;
    this.frozenFor = 0;
    this.steer = new Steer(this.root, kind.steer);
    this.gauge = new SpeedGauge();
    this.blend = null;
    this.placeholder = kind.placeholder();
    this.root.add(this.placeholder);
    this._load();
  }

  _load(i = 0) {
    const url = this.kind.models[i];
    if (!url) return; // none loaded: keep the placeholder
    new GLTFLoader().load(url, (gltf) => {
      const m = gltf.scene;
      PS1.convert(m, { snapScale: this.kind.snapScale ?? 0.6 });
      m.traverse(o => { if (o.isMesh) o.frustumCulled = false; });
      this.root.remove(this.placeholder);
      this.root.add(m);
      this.mixer = new THREE.AnimationMixer(m);
      for (const clip of gltf.animations) this.actions[clip.name] = this.mixer.clipAction(clip);
      this.blend = new ClipBlend(this.mixer, this.actions, {
        gaits: this.kind.gaits, fades: FADES, once: ['Scream', 'Strike'], pingPong: ['Peek'], standIn: { Scream: 'Strike' },
      });
      this.blend.play(this._wanted || 'Idle');
      const walk = this.actions.Walk?.getClip().duration;
      if (walk && this.kind.gaits?.Walk) this.stepLength = this.kind.gaits.Walk * walk / 2;
    }, undefined, () => this._load(i + 1));
  }

  /** Blend over to a clip. Idle and Walk are one on-foot blend, by how fast it's going. */
  play(name) {
    this._wanted = name;
    this.blend?.play(name, name === 'Strike');
  }

  /** Moves its body: the clips, or the placeholder's sway. Runs on every player's game. */
  animate(dt) {
    if (!this.root.visible) { this.gauge.reset(); return; }
    const speed = this.gauge.update(dt, this.root.position);
    if (this.blend) { this.blend.update(dt, speed); return; }
    // Placeholder: a little sway so it doesn't look like a statue.
    const moving = Math.min(1, speed / 0.6);
    this.placeholder.rotation.z = Math.sin(performance.now() * (0.002 + 0.01 * moving)) * (0.03 + 0.05 * moving);
  }

  /** Put somewhere new, out of sight: no speed or turn carried over, feet straight onto the ground. */
  _placed() {
    this.steer.reset();
    this.gauge.reset();
    this.settled = false;
    this.snapGround = true;
  }

  get busy() { return this.state !== 'away'; }
  get position() { return this.root.position; }

  hide() {
    if (this.entrance?.model.kind === 'door') this.entrance.model.pushing = false;
    this.state = 'away';
    this.root.visible = false;
    this.entrance = null;
  }

  /** Turn to face a point: smoothly, or at once with `snap` (it has only just appeared). */
  faceTowards(p, snap = false) {
    this.steer.face(p, snap);
  }

  // ---------- trees and being seen ----------

  /** Spot behind a tree, on the far side from the player. `lean` shifts it sideways to peek. */
  hideSpot(tree, head, lean = 0, out = new THREE.Vector3()) {
    _w.set(tree.x - head.x, 0, tree.z - head.z).normalize();
    out.set(tree.x, 0, tree.z).addScaledVector(_w, tree.r + 0.3);
    if (lean) out.add(_v.set(-_w.z, 0, _w.x).multiplyScalar(lean));
    return out;
  }

  /** Is the player looking roughly at the creature? With several players: is anyone? */
  seen(ctx) {
    if (ctx.heads) return ctx.heads.some(h => this._seenFrom(h.pos, h.dir, ctx.world, true));
    return this._seenFrom(ctx.headPos, ctx.headDir, ctx.world, false);
  }

  _seenFrom(head, dir, world, quick) {
    _v.copy(this.root.position).setY(1.8).sub(head);
    const d = _v.length();
    if (d > 28) return false;
    if (_v.divideScalar(d).dot(dir) < 0.82) return false; // outside a ~35 degree cone
    // Walls and tree trunks block the view. (With several players, a cheaper straight-line test.)
    if (quick) return !segmentBlocked(world, head, _w.copy(head).addScaledVector(_v, d - 0.6));
    return !world?.sphereCast(head, 0.02, _v.clone(), d - 0.6, false);
  }

  /** Trees leading from far away to the entrance, each one closer than the last. */
  _planPath(entrance) {
    const goal = entrance.outside;
    const dir = Math.atan2(entrance.normal.z, entrance.normal.x);
    const angDiff = (t) => Math.abs(Math.atan2(Math.sin(Math.atan2(t.z, t.x) - dir), Math.cos(Math.atan2(t.z, t.x) - dir)));
    const dist = (t, p) => Math.hypot(t.x - p.x, t.z - p.z);
    const starts = this.trees.filter(t => { const d = Math.hypot(t.x, t.z); return d > 16 && d < 26 && angDiff(t) < 1.2; });
    const pool = starts.length ? starts : this.trees;
    let cur = pool[Math.floor(Math.random() * pool.length)];
    const path = [cur];
    for (let i = 0; i < 5; i++) {
      const here = dist(cur, goal);
      const next = this.trees.filter(t => t !== cur && dist(t, goal) < here - 1.5 && dist(t, cur) < 9);
      if (!next.length) break;
      next.sort((a, b) => dist(a, goal) - dist(b, goal));
      cur = next[Math.floor(Math.random() * Math.min(3, next.length))];
      path.push(cur);
    }
    return path;
  }

  _nearestTree(p) {
    let best = this.trees[0], bd = Infinity;
    for (const t of this.trees) { const d = Math.hypot(t.x - p.x, t.z - p.z); if (d < bd) { bd = d; best = t; } }
    return best;
  }

  // ---------- orders from the director ----------

  /** Peek out from behind a tree for a while. Vanishes once you've looked at it too long. */
  sighting(head, seconds) {
    const near = this.trees.filter(t => { const d = Math.hypot(t.x - head.x, t.z - head.z); return d > 9 && d < 22; });
    const tree = (near.length ? near : this.trees)[Math.floor(Math.random() * (near.length || this.trees.length))];
    this.sightTree = tree;
    this.lean = (Math.random() < 0.5 ? -1 : 1) * 0.45;
    this.hideSpot(tree, head, this.lean, this.root.position);
    this._placed();
    this.faceTowards(head, true);
    this.root.visible = true;
    this.state = 'sighting';
    this.timer = seconds;
    this.watchedFor = 0;
    this.play('Peek');
  }

  /** Sneak tree to tree to an entrance, then attack it or just peek in and leave. */
  visit(entrance, kind, { attackSeconds = 12, strikeEvery = 2.5, speed = 1.6 }) {
    this.entrance = entrance;
    this.visitKind = kind;
    this.attackSeconds = attackSeconds;
    this.strikeEvery = strikeEvery;
    this.speed = speed;
    this.path = this._planPath(entrance);
    this.pathIndex = 0;
    this.viaIndex = 0;
    this.leaveVia = null;
    this.root.position.set(this.path[0].x, 0, this.path[0].z);
    this._placed();
    this.atFirstTree = true; // put behind its trunk on the first frame (that needs where you are)
    this.root.visible = true;
    this.state = 'sneak';
    this.timer = 0;
    this.frozenFor = 0;
    this.play('Walk');
  }

  /** Go inside: the round is lost. */
  enter(position, lookAt) {
    this.state = 'inside';
    this.root.position.copy(position);
    this._placed();
    this.faceTowards(lookAt, true);
    this.root.visible = true;
    this.play(this.actions.Scream ? 'Scream' : 'Strike');
    this.sfx.play(`${this.kind.name}_scream`, position);
    this.sfx.play('jumpscare');
  }

  /** Stilt only: start stalking a player who has strayed into the woods. */
  lurk(head) {
    // Appear behind a tree somewhere behind them.
    const far = this.trees.filter(t => { const d = Math.hypot(t.x - head.x, t.z - head.z); return d > 10 && d < 18; });
    const pool = far.length ? far : this.trees;
    this.lurkTree = pool[Math.floor(Math.random() * pool.length)];
    this.hideSpot(this.lurkTree, head, 0, this.root.position);
    this._placed();
    this.faceTowards(head, true);
    this.root.visible = true;
    this.state = 'lurk';
    this.timer = 1.5;
    this.speed = 2.6;
    this.play('Idle');
    this.sfx.play('stilt_spotted', this.root.position, { volume: 1.4 });
  }

  /** Stilt only: give up the hunt and fade back into the trees. */
  callOff() {
    if (this.state !== 'lurk') return;
    this.leaveVia = null;
    this.leaveTree = this._nearestTree(this.root.position);
    this.state = 'leave';
    this.play('Walk');
  }

  // ---------- per frame ----------

  /** Footsteps while walking, and murmurs or creaks while it's near and hiding. */
  _sounds(dt, ctx) {
    if (!this.root.visible || this.state === 'inside') return;
    const d = (ctx.listenerPos || ctx.headPos).distanceTo(this.root.position); // your ears, in multiplayer
    const stilt = this.kind.name === 'stilt';
    // A footfall a step's length apart, at whatever pace it's really going.
    const speed = this.gauge.speed;
    this.stepTimer = (this.stepTimer ?? 0) - dt;
    if (this._wanted === 'Walk' && speed > 0.3 && d < 16 && this.stepTimer <= 0) {
      this.stepTimer = Math.min(1.2, (this.stepLength || (stilt ? 0.8 : 0.75)) / speed);
      this.sfx.play('creature_step', this.root.position, { volume: stilt ? 1 : 0.6, rate: stilt ? 0.8 : 1.1 });
    }
    this.nearTimer = (this.nearTimer ?? 4) - dt;
    if (d < 13 && this.nearTimer <= 0) {
      this.nearTimer = 5 + Math.random() * 5;
      this.sfx.play(stilt ? 'stilt_near' : 'hollow_near', this.root.position, { volume: 0.8 });
    }
  }

  update(dt, ctx) {
    this.animate(dt);
    this._sounds(dt, ctx);
    const seen = this.root.visible && this.seen(ctx);

    switch (this.state) {
      case 'sighting': {
        this.timer -= dt;
        if (seen) this.watchedFor += dt;
        // Keep the trunk between you as you move around (edging round it, not jumping).
        this.hideSpot(this.sightTree, ctx.headPos, this.lean, this.target);
        this.root.position.lerp(this.target, 1 - Math.exp(-dt * 4));
        this.faceTowards(ctx.headPos);
        const close = ctx.headPos.distanceTo(this.root.position) < 7;
        if (this.timer <= 0 || this.watchedFor > 1.5 || close) this.hide();
        break;
      }

      case 'sneak': {
        const tree = this.path[this.pathIndex];
        const spot = this.hideSpot(tree, ctx.headPos, 0, this.target);
        if (this.atFirstTree) {
          // It starts out already behind the first trunk, facing the cabin.
          this.atFirstTree = false;
          this.root.position.copy(spot);
          this.faceTowards(this.entrance.center, true);
        }
        if (this._atOrMove(dt, spot, seen, 'Walk')) {
          // Behind cover: wait, sometimes leaning out to look.
          if (this.timer <= 0) this.timer = 1 + Math.random() * 2.5;
          this.timer -= dt;
          this.faceTowards(this.entrance.center);
          this.play(this.timer < 1 ? 'Peek' : 'Idle'); // leans out before moving on
          if (this.timer <= 0 && !seen) {
            this.timer = 0;
            this.pathIndex++;
            if (this.pathIndex >= this.path.length) { this.state = 'approach'; this.frozenFor = 0; }
          }
        }
        break;
      }

      case 'approach': {
        // Round obstacles first (the gap in the porch railing), then up to the entrance.
        const via = this.entrance.via;
        if (via && this.viaIndex < via.length) {
          if (this._atOrMove(dt, via[this.viaIndex], seen, 'Walk', 2.5, 1, true)) this.viaIndex++;
          break;
        }
        if (this._atOrMove(dt, this.entrance.outside, seen, 'Walk', 2.5)) {
          this.faceTowards(this.entrance.center);
          ctx.noteVisit(this.entrance);
          this.state = this.visitKind === 'attack' ? 'attack' : 'peek';
          this.timer = this.visitKind === 'attack' ? this.attackSeconds : 2.5 + Math.random() * 2;
          this.strikeTimer = 0.8;
          this.play('Peek');
        }
        break;
      }

      case 'peek':
        this.timer -= dt;
        if (this.timer <= 0) this._leave(ctx);
        break;

      case 'attack':
        this.timer -= dt;
        this.strikeTimer -= dt;
        if (this.entrance.model.kind === 'door') this.entrance.model.pushing = true;
        if (this.strikeTimer <= 0) {
          this.strikeTimer = this.strikeEvery * (0.7 + Math.random() * 0.6);
          this.onStrike?.(this.entrance);
          if (this.state !== 'attack') break; // it got in
          this.lunge = 0.25;
          (this.lungeFrom ??= new THREE.Vector3()).copy(this.root.position); // lunges from where it stands
          if (this.actions.Strike) this.play('Strike');
        }
        if (this.lunge > 0) {
          this.lunge -= dt;
          if (this.lunge <= 0 && this.actions.Strike) this.play('Peek');
          // In and back out, easing from a standstill and back to one.
          const k = Math.sin((1 - Math.max(0, this.lunge) / 0.25) * Math.PI) ** 2 * 0.25;
          this.root.position.copy(this.lungeFrom).addScaledVector(this.entrance.normal, -k);
        }
        if (this.timer <= 0 && this.state === 'attack') this._leave(ctx);
        break;

      case 'lurk': {
        const toPlayer = Math.hypot(ctx.headPos.x - this.root.position.x, ctx.headPos.z - this.root.position.z);
        // Close enough: it stops hiding and comes for you.
        if (toPlayer < 5) {
          this.speed = 4.0;
          this._atOrMove(dt, ctx.headPos.clone().setY(0), false, 'Walk', 0, 1, true);
          if (toPlayer < 1.2) ctx.caught?.(this);
          break;
        }
        const spot = this.hideSpot(this.lurkTree, ctx.headPos, 0, this.target);
        if (this._atOrMove(dt, spot, seen, 'Walk')) {
          this.faceTowards(ctx.headPos);
          this.timer -= dt;
          this.play(this.timer < 0.8 ? 'Peek' : 'Idle');
          if (this.timer <= 0 && !seen) {
            // Next tree: one closer to the player.
            const here = Math.hypot(this.lurkTree.x - ctx.headPos.x, this.lurkTree.z - ctx.headPos.z);
            const next = this.trees.filter(t => {
              const d = Math.hypot(t.x - ctx.headPos.x, t.z - ctx.headPos.z);
              return t !== this.lurkTree && d < here - 1 && Math.hypot(t.x - this.lurkTree.x, t.z - this.lurkTree.z) < 8;
            });
            if (next.length) this.lurkTree = next[Math.floor(Math.random() * next.length)];
            else this.lurkTree = { x: ctx.headPos.x, z: ctx.headPos.z, r: 3 }; // no cover left: straight at you
            this.timer = 0.8 + Math.random() * 1.5;
          }
        }
        break;
      }

      case 'leave': {
        // Back out the way it came, then to the nearest cover, then gone.
        if (this.leaveVia && this.leaveIndex < this.leaveVia.length) {
          if (this._atOrMove(dt, this.leaveVia[this.leaveIndex], false, 'Walk', 0, 1.6, true)) this.leaveIndex++;
          break;
        }
        const spot = this.hideSpot(this.leaveTree, ctx.headPos, 0, this.target);
        if (this._atOrMove(dt, spot, false, 'Walk', 0, 1.6)) this.hide();
        break;
      }
    }
    // Turn toward wherever it means to face, then stand on whatever is underfoot (the porch
    // deck, the cabin floor), stepping up and down rather than popping.
    this.steer.update(dt);
    if (this.root.visible && ctx.groundAt) {
      const p = this.root.position, g = ctx.groundAt(p.x, p.z);
      p.y = this.snapGround ? g : p.y + (g - p.y) * (1 - Math.exp(-dt * 12));
      this.snapGround = false;
    }
  }

  _leave(ctx) {
    if (this.entrance?.model.kind === 'door') this.entrance.model.pushing = false;
    this.leaveVia = this.entrance?.via ? [...this.entrance.via].reverse() : null;
    this.leaveIndex = 0;
    this.leaveTree = this._nearestTree(this.root.position);
    this.state = 'leave';
    this.play('Walk');
  }

  /**
   * Walk toward `to` unless being watched (then it stops dead, for at most `maxFreeze` seconds).
   * It eases to a halt on the spot, or with `pass` goes on through it (a point on the way).
   * Returns true once there.
   */
  _atOrMove(dt, to, seen, anim, maxFreeze = Infinity, speedScale = 1, pass = false) {
    _v.copy(to).sub(this.root.position); _v.y = 0;
    const d = _v.length();
    // Settled at a spot that has only crept since (you moved): edge over to it, no turning round.
    if (this.settled && !pass && d < 0.5) {
      if (d > 1e-3) this.root.position.addScaledVector(_v.divideScalar(d), Math.min(d, 0.4 * dt));
      this.steer.halt(dt);
      return true;
    }
    this.settled = false;
    if (seen && this.frozenFor < maxFreeze) {
      this.frozenFor += dt;
      this.steer.halt(dt, true);
      this.play('Idle');
      return false;
    }
    this.play(anim);
    const there = this.steer.toward(dt, to, this.speed * speedScale, pass ? { stop: false, reach: 0.3 } : {});
    if (there && !pass) this.settled = true;
    return there;
  }
}
