// What stands and lies about at the lake: the signs, a rowing boat that went down at its rope, reeds and
// floating leaves. Built with the dock (lake.js).
import * as THREE from 'three';
import { paintedPanel } from './common.js';
import { log, xform, seeded } from './build.js';
import { WATER, fromBank, bankAt, bedAt, hasDock } from './lake-layout.js';

const { sin, cos, abs, min, PI } = Math;

// ---------- a rowing boat ----------

export const BOAT = { long: 3.1, wide: 1.16, deep: 0.46 };

/** The shell of it, planks inside and out, bow to -Z and its keel at y 0. Closed all round, so it can be solid as it's drawn. */
export function boatShell(stations = 9, sides = 8) {
  const { long, wide, deep } = BOAT, pos = [], uv = [], idx = [];
  // Half as wide as it is, how far its bottom comes up, and how high its side is, from the stern (0) to the bow (1).
  const at = (t) => ({ b: wide / 2 * (t < 0.45 ? 0.8 + 0.2 * sin(t / 0.45 * PI / 2) : Math.max(0.03, cos((t - 0.45) / 0.55 * PI / 2) ** 0.75)), k: 0.05 * (1 - min(1, t / 0.2)) + 0.3 * Math.max(0, (t - 0.72) / 0.28) ** 2, s: deep + 0.05 * (1 - t) + 0.17 * t ** 3 });
  const skin = (inside) => {
    const first = pos.length / 3, thin = inside ? 0.028 : 0;
    for (let i = 0; i <= stations; i++) {
      const t = i / stations, { b, k, s } = at(t);
      for (let j = 0; j <= sides; j++) {
        const u = j / sides * 2 - 1, a = abs(u), w = Math.max(0.005, b - thin);
        pos.push(Math.sign(u) * w * a ** 0.72, k + thin + (s - k - (j % sides ? thin : 0)) * a ** 2.4, (0.5 - t) * long + (inside ? (t < 0.5 ? -thin : thin) * (i % stations ? 0 : 1) : 0));
        uv.push(u * 0.62, t * long / 1.4);
      }
    }
    const w = sides + 1;
    for (let i = 0; i < stations; i++) for (let j = 0; j < sides; j++) { const a = first + i * w + j, q = [a, a + w, a + 1, a + 1, a + w, a + w + 1]; idx.push(...(inside ? q.reverse() : q)); }
    return first;
  };
  const o = skin(false), n = skin(true), w = sides + 1;
  // The rim, the flat stern and the stem.
  for (let i = 0; i < stations; i++) for (const j of [0, sides]) { const a = o + i * w + j, b = n + i * w + j, q = [a, b, a + w, a + w, b, b + w]; idx.push(...(j ? q.reverse() : q)); }
  for (const [i, turn] of [[0, 0], [stations, 1]]) for (let j = 0; j < sides; j++) { const a = o + i * w + j, b = n + i * w + j, q = [a, a + 1, b, b, a + 1, b + 1]; idx.push(...(turn ? q.reverse() : q)); }
  // The stern is a board: fill it in, outside and in.
  for (const [f, turn] of [[o, 0], [n, 1]]) for (let j = 1; j < sides; j++) { const q = [f, f + j, f + j + 1]; idx.push(...(turn ? q : q.reverse())); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const g = geo.toNonIndexed();
  g.computeVertexNormals();
  return g;
}

/** The boat where it went down: stern on the bottom, bow up out of the water, still tied to the dock. at: the matrix it lies by. */
export function sunkenBoat(b, S, level, at) {
  const shell = boatShell();
  b.add('plank', shell, at, [0.42, 0.44, 0.36]);
  level.solidGeometry(shell, { matrix: at, thin: true });
  for (const [z, w] of [[0.95, 0.96], [0.05, 1.1], [-0.85, 0.84]]) S.box('plank', [w, 0.03, 0.22], xform([0, 0.3, z]), [0.46, 0.46, 0.38]);
  return shell;
}

// ---------- signs ----------

/** Paint on weathered boards: letters that have run and flaked. */
function lettered(g, w, h, lines, { ground = '#6d6a5e', paint = '#d9d4c0' } = {}) {
  const rnd = seeded(lines.length * 7 + 3);
  g.fillStyle = ground; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 420; i++) { // the grain of the wood
    const y = rnd() * h, k = rnd();
    g.fillStyle = `rgba(${k < 0.5 ? '20,18,14' : '190,184,165'},${0.05 + rnd() * 0.1})`;
    g.fillRect(rnd() * w, y, 30 + rnd() * w * 0.5, 1 + rnd() * 1.5);
  }
  for (let i = 1; i < 3; i++) { g.fillStyle = 'rgba(10,9,7,0.75)'; g.fillRect(0, h * i / 3, w, 3); }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const { text, y, size, color = paint, font = 'Georgia, serif', tilt = 0, x = 0.5 } of lines) {
    g.save();
    g.translate(w * x, h * y); g.rotate(tilt);
    g.font = `bold ${Math.round(size * h)}px ${font}`;
    g.fillStyle = color; g.fillText(text, 0, 0, w * 0.92);
    g.restore();
  }
  for (let i = 0; i < 260; i++) { g.fillStyle = ground; g.globalAlpha = 0.5 + rnd() * 0.5; g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 7, 1 + rnd() * 3); } // flaked off
  g.globalAlpha = 1;
}

/** A board on a post. at: {x, z, yaw} (it reads from +Z before turning), high: its middle. */
export function signpost(b, level, group, at, { wide, tall, high, lines, lean = 0.05 }) {
  const m = xform([at.x, at.y ?? 0, at.z], [lean, at.yaw, lean * 0.7]), rnd = seeded(at.x * 3 + 11);
  const post = log(0.045, high + tall / 2 + 0.35, { tile: 0.5, radial: 6, rTop: 0.04 });
  b.addLog('firewood', 'logEnd', post, m.clone().multiply(xform([0, (high + tall / 2) / 2 - 0.12, 0])), 0.5);
  level.solidPost([0, -0.2, 0], [0, high + tall / 2 + 0.05, 0], 0.045, 0.04, { matrix: m, thin: true });
  for (let i = 0; i < 3; i++) b.add('plank', new THREE.BoxGeometry(wide + (rnd() - 0.5) * 0.05, tall / 3 - 0.006, 0.02), m.clone().multiply(xform([(rnd() - 0.5) * 0.02, high + (1 - i) * tall / 3, 0.055])), 0.5);
  level.solidBox([wide, tall, 0.022], m.clone().multiply(xform([0, high, 0.055])), { thin: true });
  const panel = paintedPanel(wide * 0.985, tall * 0.985, (g, w, h) => lettered(g, w, h, lines), { px: 256 });
  panel.applyMatrix4(m.clone().multiply(xform([0, high, 0.0675])));
  group.add(panel);
  return panel;
}

// ---------- at the water's edge ----------

/** Reeds in the shallows, and leaves that have drifted together: things of the woods, for layoutForest's `more`. */
export function atTheEdge(seed = 23) {
  const rnd = seeded(seed), reeds = [], leaves = [];
  for (let n = 0; n < 46; n++) {
    const a = rnd() * 2 * PI, many = 2 + Math.floor(rnd() * 5);
    for (let k = 0; k < many; k++) {
      const [x, z] = bankAt(a + (rnd() - 0.5) * 0.09, 0.955 + rnd() * 0.05), y = bedAt(x, z), v = 0.34 + rnd() * 0.24;
      if (y < -1.1 || hasDock(x, z, 1.2)) continue;
      reeds.push({ x, y: y - 0.04, z, yaw: rnd() * 6, sx: 1.1 + rnd() * 0.7, sy: 2.1 + rnd() * 1.6, tiltX: (rnd() - 0.5) * 0.2, tiltZ: (rnd() - 0.5) * 0.2, shade: [v * 1.05, v, v * 0.72] });
    }
  }
  for (let n = 0; n < 26; n++) {
    const [x, z] = bankAt(rnd() * 2 * PI, 0.88 + rnd() * 0.08), s = 0.5 + rnd() * 1.1;
    if (fromBank(x, z) < 1.6 || hasDock(x, z, 0.4)) continue;
    leaves.push({ x, y: WATER + 0.012, z, yaw: rnd() * 6, sx: s, sy: 1, sz: s * (0.5 + rnd() * 0.6), tiltX: 0, tiltZ: 0, shade: [0.5, 0.48, 0.42] });
  }
  return { grass_tuft: reeds, litter: leaves };
}
