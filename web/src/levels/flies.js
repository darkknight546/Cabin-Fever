// Flies on the dead, by day. You hear them before you see what they're on: they buzz round whatever is lying
// or hanging nearest to you. After dark they're gone.
import * as THREE from 'three';
import { isNight } from '../game/round.js';

const HEARD = 8;      // metres: nearer than this to something dead, you hear its flies
const LOUD = 0.5;
const SEEN = 5;       // and nearer than this you see them
const FLIES = 9, WIDE = 0.42; // how many, and how far off they stray

const _w = new THREE.Vector3();
const { sin, cos, random } = Math;

export class Flies {
  /** spots: [Vector3], the middle of each thing that has some. */
  constructor(level, spots) {
    this.level = level;
    this.spots = spots;
    this.at = null;   // whose flies you hear just now
    this.loud = 0;
    this.wait = 0;    // seconds till it's worked out again
    this.time = 0;
    this.each = Array.from({ length: FLIES }, () => ({ out: 0.3 + 0.7 * random(), fast: (2.6 + 3 * random()) * (random() < 0.5 ? -1 : 1), up: random() * 6, at: random() * 6 }));
    const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(FLIES * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0x0a0907, size: 0.021 }));
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.points.name = 'flies';
    level.group.add(this.points);
  }

  /** The nearest spot within earshot. */
  _nearest(eye) {
    let best = null, near = HEARD;
    for (const s of this.spots) { const d = _w.copy(s).sub(eye).length(); if (d < near) { near = d; best = s; } }
    return best;
  }

  update(dt) {
    const { ctx, director } = this.level, eye = ctx.player.headPos;
    this.time += dt;
    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = 0.6;
      const best = isNight(director.clock.phase.id) ? null : this._nearest(eye);
      // From one to the next they fall silent first: it's one recording, and it can only be in one place.
      if (this.loud && best !== this.at) ctx.sfx.loop('flies', this.loud = 0, 0.8);
      else if (best && !this.loud) ctx.sfx.loop('flies', this.loud = LOUD, 0.8, this.at = best);
    }
    const { points, at } = this;
    points.visible = this.loud > 0 && at.distanceTo(eye) < SEEN;
    if (!points.visible) return;
    const p = points.geometry.attributes.position;
    this.each.forEach((f, i) => {
      const t = this.time * f.fast + f.at, r = WIDE * f.out * (0.65 + 0.35 * sin(t * 0.61 + f.up));
      p.setXYZ(i, at.x + r * cos(t) + 0.03 * sin(t * 5.3), at.y + 0.3 * f.out * sin(t * 0.43 + f.up) + 0.03 * sin(t * 6.1), at.z + r * sin(t * 1.07) + 0.03 * cos(t * 4.7));
    });
    p.needsUpdate = true;
  }

  dispose() { this.points.geometry.dispose(); this.points.material.dispose(); }
}
