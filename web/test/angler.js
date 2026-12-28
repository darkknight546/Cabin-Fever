// Somebody who can fish, for tests: at the end of the dock with a rod in their hand, and all it takes to work that.
import assert from 'node:assert/strict'; // (never assert.equal on things out of the game: it would write all of it out)
import * as THREE from 'three';
import { game, V, DT } from './whole.js';
import { LIVES } from '../src/game/rod.js';
import { onDock, toDock } from '../src/levels/lake-layout.js';

/** The same dice every time. */
export const dice = (seed) => { Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; };
const [ax, az] = onDock(12), [bx, bz] = onDock(20);
export const OUT = Math.atan2(-(bx - ax), -(bz - az)); // looking out along the dock
/** That far out along the dock's line, so far to the right of it, and that high. */
export const at = (s, w, y) => { const [x, z] = onDock(s, w); return V(x, y, z); };
const turned = (pitch) => new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, OUT, 0, 'YXZ'));

/** You, at the end of the dock with a rod in your right hand. g: the game, if there is one already. which: of the rods. */
export async function angler({ seed = 5, phase = 'day', luck = 11, g = null, which = 0 } = {}) {
  g ??= await game({ seed });
  const { level, player } = g, rod = level.fishing.rods[which];
  g.quiet(phase);
  dice(luck);
  level.lake.haunts.next = level.lake.haunts.sound = level.fishing.heavy = 1e9;
  g.stand(at(12.2, 0, 1.7), OUT);
  rod.object.visible = true;
  rod.object.position.copy(player.right.position);
  g.squeeze('right');
  assert.ok(player.right.held === rod);
  g.step(30);
  const own = {
    rod,
    /** Back with it, and forward; let go of the trigger on the way. rad: how far, in so many frames. */
    cast(rad = 1.4, frames = 14, letGo = 11) {
      g.stand(at(12.2, 0, 1.7), OUT, { keep: true });
      g.reach('right', at(12.4, 0.25, 1.35), 10, turned(1.9));
      g.hold('right');
      for (let i = 1; i <= frames; i++) {
        g.palm('right', at(12.4 + 0.25 * i / frames, 0.25, 1.35 - 0.1 * i / frames), turned(1.9 - rad * i / frames));
        if (i === letGo) g.hold('right', false); else g.step(1);
      }
      for (let t = 0; rod.flying && t < 4; t += DT) g.step(1);
      return toDock(rod.end.x, rod.end.z);
    },
    bite() { let t = 0; for (; !(rod.bite > 0) && t < 90; t += DT) g.step(1); return t; },
    yank() { for (let i = 0; i < 12; i++) { g.palm('right', at(12.5, 0.25, 1.3 + 0.02 * i), turned(0.5 + 0.06 * i)); g.step(1); } },
    /** Reel it in. careful: only while it doesn't pull too hard (and it takes you a third of a second to notice). */
    play(careful = true, most = 90) {
      const felt = [];
      let on = false, t = 0;
      for (; rod.mode === 'on' && t < most; t += DT) {
        felt.push(rod.strain);
        const s = felt[felt.length - 22] ?? 0, want = !careful || (on ? s < 0.7 : s < 0.45);
        if (want !== on) g.hold('right', on = want); else g.step(1);
      }
      g.hold('right', false);
      return t;
    },
    /** Your left hand goes to it and takes hold. */
    unhook() {
      const f = rod.fish;
      for (let i = 0; i < 25; i++) { g.palm('left', player.left.position.clone().lerp(f.object.position, 0.3)); g.step(1); }
      g.squeeze('left');
      return f;
    },
  };
  return { ...g, ...own };
}
/** Only this kind takes the hook. */
export async function only(kind, fn) {
  const was = LIVES.map((l) => ({ ...l }));
  LIVES.forEach((l, i) => { l.day = l.night = i === kind ? 1 : 0; });
  try { await fn(); } finally { LIVES.forEach((l, i) => Object.assign(l, was[i])); }
}
