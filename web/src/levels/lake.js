// The lake in the woods, and the dock you can fish from.
//
// Where it all lies is worked out in lake-layout.js; this file draws it, makes it solid and puts the mist
// over it. The bed is a grid of heights that the drawing and the hitbox share, so your hands find exactly
// what you see. The mist and the murk in the water are in the material everything here is made of (ps1.js):
// what's told to it here, once a frame, is where they are and what colour, and the sky over your head goes
// the colour of whatever you're in.
//
// Nothing out here is drawn while you're too far off to see it.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { tex } from './common.js';
import { Batch, box, log, xform, seeded, solids, noiseColors, projectUV, between } from './build.js';
import { GroundCollider } from '../collision.js';
import {
  WATER, LAKE, CELL, HOLE, DOCK, DOCK_SIGN, DOCK_YAW, LADDER, PATH_WIDE,
  fromBank, bankAt, bedAt, onDock, hasDock, overLake, lakePath,
} from './lake-layout.js';
import { PORCH } from './cabin-build.js';
import { sunkenBoat, signpost } from './lake-things.js';
import { Drowned } from './drowned.js';
import { Haunts } from './haunts.js';

const { min, max, hypot, sin, cos, PI } = Math;
const smooth = THREE.MathUtils.smoothstep, lerp = THREE.MathUtils.lerp;

const TILE = 10;            // the bed is drawn in pieces this many squares wide
const MIST = { long: 8, short: 8, high: 8.5, thick: 0.8 }; // how far past the banks and how high it reaches (metres), and how thick it is in the middle (per metre)
const MURK = { lost: 0.31, dark: 0.16 }; // how fast things get lost in the water, and how fast the light goes, per metre
const NEAR = 30;            // from this near to the bank you can see into the water
const DEEP_SIGHT = 15;      // and under it nothing is to be seen any further off than this
const MIST_SIGHT = 24;      // nor in the thick of the mist than this
const HIDDEN = 0.12;        // less of something than this comes through the mist: you can't make it out
// The colours of it by day and in the dead of night, as they're seen on the screen: the mist, and the water just under the surface.
const COLOR = {
  mist: [new THREE.Color().setRGB(0.5, 0.545, 0.49), new THREE.Color().setRGB(0.062, 0.088, 0.078)],
  murk: [new THREE.Color().setRGB(0.185, 0.35, 0.235), new THREE.Color().setRGB(0.045, 0.105, 0.085)],
};
const LANTERN = [DOCK.to - 0.42, -DOCK.end.half + 0.26, 1.62]; // where it hangs: along the dock, across it, how high
const RINGS = 12;           // at one time, where things have gone in

const _c = new THREE.Color();

/** A round glow in the mist, seen from any side: `wide` metres across. */
function glow(wide) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d'), fall = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [at, k] of [[0, 1], [0.08, 0.62], [0.2, 0.3], [0.45, 0.09], [0.75, 0.02], [1, 0]]) fall.addColorStop(at, `rgba(255,255,255,${k})`);
  g.fillStyle = fall;
  g.fillRect(0, 0, 64, 64);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), color: 0xff9a48, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true }));
  s.scale.setScalar(wide);
  s.renderOrder = 4;
  return s;
}

export class Lake {
  /** b: the level's batch, for the path. */
  constructor(level, b) {
    this.level = level;
    this.group = new THREE.Group();
    this.group.name = 'lake';
    level.group.add(this.group);
    this.path = lakePath(PORCH);
    this.time = 0;
    this.burning = 1;     // how brightly the lantern does
    this.wet = false;     // your head is under water
    this.inMist = 0;      // how deep in the mist you are, 0 to 1
    this.thick = MIST.thick; // and how thick it is just now
    this._bed();
    this._way(b);
    this._dock();
    this._water();
    this.drowned = new Drowned(level, this.group, level.seed ?? 1);
    this.haunts = new Haunts(level, this);
    const { uMistAt, uMistTo } = PS1.uniforms, [ax, az] = LAKE.along, l = LAKE.long + MIST.long, s = LAKE.short + MIST.short;
    uMistAt.value.set(LAKE.x, WATER, LAKE.z);
    uMistTo.value.set(ax / l, 0, az / l, 0, 1 / MIST.high, 0, -az / s, 0, ax / s);
  }

  // ---------- its bed ----------

  _bed() {
    const [x0, x1, z0, z1] = HOLE, nx = Math.round((x1 - x0) / CELL), nz = Math.round((z1 - z0) / CELL), w = nx + 1;
    const heights = new Float32Array(w * (nz + 1)), at = (i, j) => [x0 + i * CELL, z0 + j * CELL];
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) heights[j * w + i] = bedAt(...at(i, j));
    this.bed = this.level.addCollider(new GroundCollider({ heights, nx, nz, x0, z0, cell: CELL }));

    const mat = PS1.material({ map: tex('ForestFloor', 1, 1, null, { anisotropy: 4 }), under: tex('lake/Silt', 1, 1, 'camp/Dirt', { anisotropy: 4 }), vertexColors: true, more: PS1.MEETS });
    this.tiles = [];
    for (let tj = 0; tj < nz; tj += TILE) for (let ti = 0; ti < nx; ti += TILE) {
      const ni = min(TILE, nx - ti), nj = min(TILE, nz - tj), pos = [], uv = [], idx = [], n = ni + 1;
      for (let j = 0; j <= nj; j++) for (let i = 0; i <= ni; i++) {
        const [x, z] = at(ti + i, tj + j);
        pos.push(x, heights[(tj + j) * w + ti + i], z);
        uv.push(x / 1.5, -z / 1.5);
        if (i < ni && j < nj) { const a = j * n + i; idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
      }
      let geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      // The same blotches as the ground round it, then darker where it's wet, and mud instead of leaves.
      geo = noiseColors(geo, { scale: 0.18, amount: 0.35, base: [0.95, 0.95, 0.95] });
      const p = geo.attributes.position, was = geo.attributes.color, col = new Float32Array(p.count * 4);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i), d = fromBank(x, z), wet = 1 - 0.5 * smooth(d, -0.9, 1.2) + 0.32 * smooth(d, 2, 7);
        for (let k = 0; k < 3; k++) col[i * 4 + k] = was.array[i * 3 + k] * wet;
        col[i * 4 + 3] = 1 - smooth(d, -1.5, 1.4);
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'lake bed';
      mesh.matrixAutoUpdate = false;
      geo.computeBoundingSphere();
      this.group.add(mesh);
      this.tiles.push(mesh);
    }
  }

  /** How high what you'd stand on is, anywhere in the hole in the ground that the lake fills (and on the dock). */
  groundAt(x, z, y) { return y > DOCK.top - 0.25 && hasDock(x, z) ? DOCK.top : this.bed.heightAt(x, z); }

  // ---------- the way there ----------

  _way(b) {
    const rnd = seeded(91), pts = this.path;
    // Trodden earth, in an uneven line, from the porch step to the dock.
    let left = 0, k = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1], len = hypot(bx - ax, bz - az), yaw = Math.atan2(bx - ax, bz - az);
      for (; left < len; left += 1.05) {
        const t = left / len, side = (rnd() - 0.5) * 0.4, x = ax + (bx - ax) * t + cos(yaw) * side, z = az + (bz - az) * t - sin(yaw) * side;
        const g = new THREE.CircleGeometry(PATH_WIDE * (0.26 + rnd() * 0.09), 9).rotateX(-PI / 2).scale(1, 1, 1.7);
        const p = g.attributes.position;
        for (let n = 1; n < p.count; n++) { const r = 0.85 + rnd() * 0.3; p.setXYZ(n, p.getX(n) * r, 0, p.getZ(n) * r); }
        g.rotateY(yaw + (rnd() - 0.5) * 0.4).translate(x, 0.002 + (k++ % 5) * 0.0006, z);
        b.add('dirt', projectUV(g, 1.5), null, 0.66 + rnd() * 0.12);
      }
      left -= len;
    }
  }

  // ---------- the dock ----------

  _dock() {
    const b = new Batch(), level = this.level, rnd = seeded(57), jit = (a) => (rnd() - 0.5) * 2 * a;
    const foot = onDock(0), D = xform([foot[0], 0, foot[1]], [0, DOCK_YAW, 0]); // in here -Z is out along it, +X to the right
    const S = solids(b, level, D), { from, to, half, end, top, thick } = DOCK;
    this.dockAt = D;
    const depth = (s, w) => bedAt(...onDock(s, w));

    // Boards across it, no two alike, and one solid slab under your hands.
    const boards = (s0, s1, wide) => {
      for (let s = s0; s < s1 - 0.03;) {
        const w = min(0.13 + rnd() * 0.07, s1 - s), off = jit(0.035), old = 0.5 + rnd() * 0.3;
        b.add('plank', box(wide * 2 + jit(0.06), thick, w - 0.007, 0.8), D.clone().multiply(xform([off, top - thick / 2 + jit(0.003), -(s + w / 2)], [jit(0.004), jit(0.008), jit(0.003)])), [old, old * 0.97, old * 0.9]);
        s += w;
      }
      level.solidBox([wide * 2, thick, s1 - s0], D.clone().multiply(xform([0, top - thick / 2, -(s0 + s1) / 2])));
    };
    boards(from, end.from, half);
    boards(end.from, to, end.half);
    // What they're nailed to.
    const beam = (s0, s1, w, y = top - thick - 0.07) => S.box('plank', [0.09, 0.14, s1 - s0], xform([w, y, -(s0 + s1) / 2]), 0.42);
    for (const w of [-0.72, 0.72]) beam(from + 0.05, to - 0.05, w);
    for (const w of [-2.05, 2.05]) beam(end.from + 0.03, to - 0.05, w);
    for (const s of [end.from + 0.12, to - 0.14]) S.box('plank', [end.half * 2 - 0.1, 0.14, 0.09], xform([0, top - thick - 0.2, -s]), 0.4);

    // Round posts down into the mud, black and slimy up to the water and pale above it. Some stand up past the boards.
    const post = (s, w, over) => {
      const down = min(-0.3, depth(s, w)) - 0.4, r = 0.085 + rnd() * 0.02, lean = [jit(0.025), rnd() * 6, jit(0.025)], h = over - down;
      const m = xform([w, down, -s], lean), wet = WATER + 0.12 - down;
      b.add('firewood', log(r * 1.08, wet, { tile: 0.5, radial: 7, rTop: r, caps: false, lenSeg: 3 }).side, D.clone().multiply(m).multiply(xform([0, wet / 2, 0])), 0.26);
      const dry = log(r, h - wet, { tile: 0.5, radial: 7, rTop: r * 0.94 });
      b.addLog('firewood', 'logEnd', dry, D.clone().multiply(m).multiply(xform([0, wet + (h - wet) / 2, 0])), 0.62, 0.5);
      level.solidPost([0, 0, 0], [0, h, 0], r * 1.08, r * 0.94, { matrix: D.clone().multiply(m), thin: true });
      return { s, w, top: over, r };
    };
    const posts = [];
    for (const s of [-1.2, 1.6, 4.3, 7.0]) for (const w of [-1, 1]) posts.push(post(s, w * (half + 0.09), rnd() < 0.55 ? 0.62 + rnd() * 0.3 : top - 0.02));
    for (const s of [end.from + 0.2, to - 0.2]) for (const w of [-1, 1]) posts.push(post(s, w * (end.half + 0.08), s > 11 && w < 0 ? 1.95 : 0.6 + rnd() * 0.25));
    this.clutter = posts.slice(); // {s, w}: what stands or lies about on the dock (haunts.js: nobody climbs up there)
    // Crossed planks between them, under the water.
    for (let i = 2; i + 1 < posts.length; i += 2) {
      const [p, q] = [posts[i], posts[i + 1]];
      for (const [a, c] of [[p, q], [q, p]]) {
        const lowA = max(depth(a.s, a.w) + 0.3, -2.4), t = between([a.w, lowA, -a.s - 0.12], [c.w, WATER - 0.02, -c.s - 0.12]);
        b.add('plank', box(0.1, t.length, 0.03, 0.8), D.clone().multiply(t.matrix), 0.2);
      }
    }

    // A ladder, for whoever is in it.
    const pole = (from_, to_, r, shade) => {
      const t = between(from_, to_);
      b.addLog('firewood', 'logEnd', log(r, t.length, { tile: 0.4, radial: 6 }), D.clone().multiply(t.matrix), shade, 0.4);
      level.solidPost(from_, to_, r, r, { matrix: D, thin: true });
    };
    for (const side of [-1, 1]) pole([LADDER.w + side * LADDER.half, LADDER.down, -(to + 0.1)], [LADDER.w + side * LADDER.half, top + 0.78, -(to + 0.045)], 0.03, 0.42);
    for (let y = top - 0.16; y > LADDER.down; y -= LADDER.step) pole([LADDER.w - LADDER.half - 0.03, y, -(to + 0.05)], [LADDER.w + LADDER.half + 0.03, y + jit(0.012), -(to + 0.05)], 0.021, y < WATER ? 0.24 : 0.5);

    this._things(b, S, D, rnd);
    b.build(this.group, { ...level.mats, rope: PS1.material({ map: tex('lake/Rope', 1, 1, 'Bark'), vertexColors: true }) });
  }

  /** What has been left lying about on it. */
  _things(b, S, D, rnd) {
    const { to, half, top } = DOCK, level = this.level;
    // The lantern, on an arm off the tall post at the far corner.
    const [ls, lw, lh] = LANTERN;
    S.box('plank', [0.045, 0.06, 0.62], xform([lw - 0.12, lh + 0.3, -(ls + 0.02)], [0, 0.95, 0]), 0.5);
    b.add('paint', new THREE.CylinderGeometry(0.004, 0.004, 0.14, 4), D.clone().multiply(xform([lw, lh + 0.21, -ls])), 0x24211d);
    const L = (y) => xform([lw, lh + y, -ls]);
    for (const [r0, r1, h, y, c] of [[0.066, 0.066, 0.035, -0.1, 0x3a2c20], [0.05, 0.03, 0.05, 0.1, 0x3a2c20], [0.07, 0.056, 0.02, 0.077, 0x2f251c], [0.022, 0.026, 0.03, 0.135, 0x2f251c]]) {
      b.add('iron', new THREE.CylinderGeometry(r1, r0, h, 9), D.clone().multiply(L(y)), c);
    }
    for (let i = 0; i < 4; i++) { const a = i * PI / 2 + 0.4; b.add('iron', box(0.005, 0.17, 0.005, 1), D.clone().multiply(L(0)).multiply(xform([cos(a) * 0.058, 0, sin(a) * 0.058])), 0x2f251c); }
    level.solidPost([0, -0.12, 0], [0, 0.15, 0], 0.068, 0.05, { matrix: D.clone().multiply(L(0)), thin: true });
    this.lamp = new THREE.Vector3(lw, lh, -ls).applyMatrix4(D);
    this.flame = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.046, 0.15, 8), new THREE.MeshBasicMaterial({ color: 0xffb45e, fog: false }));
    this.flame.position.copy(this.lamp);
    this.group.add(this.flame);
    this.halo = glow(4.2);
    this.halo.position.copy(this.lamp);
    this.group.add(this.halo);

    // A bucket, and a coil of rope by a post.
    const bs = to - 0.62, bw = 1.55;
    b.add('tin', new THREE.CylinderGeometry(0.15, 0.115, 0.26, 10, 1, true), D.clone().multiply(xform([bw, top + 0.13, -bs])), 0.7);
    b.add('tin', new THREE.CylinderGeometry(0.145, 0.11, 0.25, 10, 1, true).scale(-1, 1, 1), D.clone().multiply(xform([bw, top + 0.135, -bs])), 0.35);
    b.add('paint', new THREE.CircleGeometry(0.135, 10).rotateX(-PI / 2), D.clone().multiply(xform([bw, top + 0.17, -bs])), 0x150707);
    level.solidPost([0, 0, 0], [0, 0.26, 0], 0.115, 0.15, { matrix: D.clone().multiply(xform([bw, top, -bs])), thin: true });
    const coil = { s: 7.45, w: -(half - 0.28) };
    for (let i = 0; i < 4; i++) b.add('rope', new THREE.TorusGeometry(0.17 - i * 0.012, 0.017, 5, 14).rotateX(PI / 2), D.clone().multiply(xform([coil.w + rnd() * 0.03, top + 0.018 + i * 0.028, -coil.s + rnd() * 0.03])), 0.75);
    this.clutter.push({ s: bs, w: bw }, coil);

    // The rowing boat, hanging by its rope beside the walkway.
    const B = D.clone().multiply(xform([-2.15, -1.02, -5.4], [0.5, 0.32, 0.2]));
    sunkenBoat(b, solids(b, level, B), level, B);
    const from = new THREE.Vector3(0, 0.62, -1.5).applyMatrix4(B), to_ = new THREE.Vector3(-half - 0.09, top + 0.08, -7).applyMatrix4(D), pts = [];
    for (let i = 0; i <= 6; i++) { const t = i / 6; pts.push([lerp(from.x, to_.x, t), lerp(from.y, to_.y, t) - 0.35 * 4 * t * (1 - t) * 0.5, lerp(from.z, to_.z, t)]); }
    for (let i = 0; i < 6; i++) { const t = between(pts[i], pts[i + 1]); b.add('rope', new THREE.CylinderGeometry(0.014, 0.014, t.length + 0.01, 5, 1, true), t.matrix, 0.6); }

    // Signs: one where the path leaves the yard, one where the dock begins.
    const [px, pz] = this.path[9], [qx, qz] = this.path[13];
    signpost(b, level, this.group, { x: px - 1.75, z: pz + 0.3, yaw: Math.atan2(px - qx, pz - qz) + 0.25 }, {
      wide: 0.62, tall: 0.34, high: 0.82, lines: [{ text: '\u2190 LAKE', y: 0.33, size: 0.36 }, { text: 'be back before dark', y: 0.76, size: 0.2, color: '#a03a28', font: '"Comic Sans MS", "Chalkboard SE", cursive', tilt: -0.03 }],
    });
    signpost(b, level, this.group, { x: DOCK_SIGN[0], z: DOCK_SIGN[1], yaw: DOCK_YAW - 0.35 }, {
      wide: 0.78, tall: 0.5, high: 0.86, lean: 0.08, lines: [{ text: 'MERCY LAKE', y: 0.2, size: 0.21 }, { text: 'NO SWIMMING', y: 0.5, size: 0.22 }, { text: 'they are not asleep', y: 0.83, size: 0.15, color: '#a03a28', font: '"Comic Sans MS", "Chalkboard SE", cursive', tilt: 0.03 }],
    });
  }

  // ---------- the water ----------

  _water() {
    // The surface, out to under the bank all round.
    const rings = [0, 0.16, 0.32, 0.48, 0.62, 0.74, 0.84, 0.92, 1], around = 44, pos = [], idx = [];
    rings.forEach((q, k) => { for (let i = 0; i < around; i++) { const [x, z] = bankAt(i / around * 2 * PI, q); pos.push(x, WATER, z); if (k) { const a = (k - 1) * around + i, c = (k - 1) * around + (i + 1) % around, p = a + around, r = c + around; idx.push(a, c, p, c, r, p); } } });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
    geo.setIndex(idx);
    this.shine = { value: new THREE.Vector4(this.lamp.x, this.lamp.y, this.lamp.z, 1) }; // the lantern, and how brightly it burns
    const mat = PS1.material({
      map: tex('lake/Ripples', 1, 1, 'camp/Ash', { anisotropy: 4 }), transparent: true, side: THREE.DoubleSide, warpScale: 0, depthWrite: false,
      more: {
        key: 'water', uniforms: { uShine: this.shine },
        fragment: [/* glsl */`uniform vec4 uShine;\n`, /* glsl */`
          vec3 wLook = normalize( vPs1World - uHead );
          float wA = texture2D( map, vPs1World.xz * 0.31 + uTime * vec2( 0.013, 0.008 ) ).r, wB = texture2D( map, vPs1World.zx * 0.13 - uTime * vec2( 0.006, 0.011 ) ).r;
          float wRise = wA + wB - 1.0, wSteep = clamp( abs( wLook.y ) + wRise * 0.1, 0.0, 1.0 );
          vec3 wSky = pow( fogColor, vec3( 2.2 ) );
          if ( gl_FrontFacing ) {
            float glance = pow( 1.0 - wSteep, 4.0 );
            diffuseColor = vec4( vec3( 0.012, 0.02, 0.017 ), 0.62 + 0.36 * glance );
            totalEmissiveRadiance += wSky * ( glance * 0.8 + 0.05 + wRise * 0.12 * ( 0.3 + glance ) );
            // The lantern in it, broken up by the ripples.
            vec3 back = normalize( reflect( wLook, normalize( vec3( ( wA - 0.5 ) * 0.22, 1.0, ( wB - 0.5 ) * 0.22 ) ) ) ), to = uShine.xyz - vPs1World;
            totalEmissiveRadiance += vec3( 1.0, 0.45, 0.14 ) * uShine.w * pow( max( 0.0, dot( back, normalize( to ) ) ), 90.0 ) * 0.9;
          } else {
            // From below: overhead you see out through it, and further off it's a dark ceiling.
            float out_ = smoothstep( 0.55, 0.85, wSteep );
            diffuseColor = vec4( vec3( 0.0 ), mix( 0.94, 0.5, out_ ) );
            totalEmissiveRadiance += pow( uMurk, vec3( 2.2 ) ) * ( 0.8 + 1.6 * out_ + wRise * ( 0.7 + 1.5 * out_ ) );
          }
        `],
      },
    });
    const mesh = this.surface = new THREE.Mesh(geo, mat);
    mesh.name = 'water';
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = 1;
    this.group.add(mesh);
    this._rings();
  }

  /** Rings on it, spreading from wherever something touches it. */
  _rings() {
    const geo = new THREE.InstancedBufferGeometry(), sq = new THREE.PlaneGeometry(2, 2).rotateX(-PI / 2);
    geo.index = sq.index;
    geo.setAttribute('position', sq.attributes.position);
    this.ringAt = new THREE.InstancedBufferAttribute(new Float32Array(RINGS * 4).fill(-99), 4); // x, z, since when, how big
    geo.setAttribute('aAt', this.ringAt);
    geo.instanceCount = RINGS;
    this.ringFog = { value: new THREE.Color() };
    this.rings = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      name: 'rings', transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uHead: PS1.uniforms.uHead, uNow: this.ringNow = { value: 0 }, uFog: this.ringFog },
      vertexShader: /* glsl */`
        attribute vec4 aAt; uniform vec3 uHead; uniform float uNow; varying vec2 vP; varying float vAge; varying float vFar;
        void main() {
          vAge = ( uNow - aAt.z ) / ( 1.6 + aAt.w );
          vec3 at = vec3( aAt.x, ${(WATER + 0.004).toFixed(4)}, aAt.y ) + position * 1.15 * aAt.w * step( vAge, 1.0 );
          vP = position.xz; vFar = distance( at, uHead );
          gl_Position = projectionMatrix * viewMatrix * vec4( at, 1.0 );
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uFog; varying vec2 vP; varying float vAge; varying float vFar;
        void main() {
          float r = length( vP ), out_ = sqrt( vAge ) * 1.02, k = 0.0;
          for ( int i = 0; i < 3; i++ ) k += smoothstep( 0.055, 0.0, abs( r - out_ + float( i ) * 0.2 ) ) * step( float( i ) * 0.2, out_ ) * ( 1.0 - 0.28 * float( i ) );
          float a = floor( k * ( 1.0 - vAge ) * exp( - 0.2 * vFar ) * 5.0 + 0.5 ) / 5.0 * 0.62;
          if ( a <= 0.0 || r > 1.0 ) discard;
          gl_FragColor = vec4( uFog * 1.5 + 0.03, a );
        }`,
    }));
    this.rings.name = 'rings';
    this.rings.frustumCulled = this.rings.visible = false;
    this.rings.renderOrder = 2;
    this.group.add(this.rings);
    this.nextRing = this.ringsTill = 0;
  }

  /** Something has touched the water here. size: 1 is about as wide as you can reach. */
  ring(x, z, size = 1) {
    this.ringAt.setXYZW(this.nextRing++ % RINGS, x, z, this.time, size);
    this.ringAt.needsUpdate = true;
    this.ringsTill = max(this.ringsTill, this.time + 1.6 + size);
  }

  /** Every frame, whoever's game it is: what has just gone into the water, of all these things. */
  fallsIn(items) {
    for (const it of items) {
      const { position: p, visible } = it.object, in_ = visible && p.y < WATER && !it.heldBy && overLake(p.x, p.z) && fromBank(p.x, p.z) > 0;
      if (in_ && it.inWater === false) {
        this.level.ctx.sfx.play('plop', p, { near: 3, rate: it.kind === 'board' ? 0.7 : 1 });
        this.ring(p.x, p.z, 1.2);
      }
      it.inWater = in_;
    }
  }

  // ---------- every frame ----------

  /** Every frame, host or not. */
  update(dt) {
    this.time += dt;
    const flicker = (0.82 + 0.1 * sin(this.time * 9.1) * sin(this.time * 3.7) + 0.08 * Math.random()) * (1 - 0.55 * this.haunts.hush); // (it burns low when there's something out there)
    this.burning = flicker;
    this.shine.value.w = flicker * lerp(0.35, 1, this.level.director.dark);
    this.thick = MIST.thick * lerp(1, 1.15, this.level.director.dark) * (0.94 + 0.16 * sin(this.time * 0.05) * sin(this.time * 0.033 + 2)); // (it comes and goes)
    this.ringNow.value = this.time;
    this.rings.visible = this.time < this.ringsTill;
    this.flame.material.color.setRGB(1 * flicker, 0.5 * flicker, 0.16 * flicker);
    this.drowned.update(dt);
    this.haunts.update(dt);
  }

  /** The one light that's lent about (CabinLevel.setLamps) is the lantern's while you're near that. Is it? */
  lights(light, eye) {
    if (eye.distanceTo(this.lamp) > 22) return false;
    light.position.copy(this.lamp);
    light.color.setHex(0xff9440);
    light.distance = 11;
    light.decay = 1.2;
    light.intensity = 5 * this.burning;
    return true;
  }

  /** Does the mist hide what's there from somebody whose eyes are here? (Anybody's: it's the same mist for all of them.) */
  hides(eyes, at) { return PS1.throughMist(eyes, at, this.thick) < HIDDEN; }

  /** Just before each frame is drawn: what of it you could see, and what you see it through. dir: where you look (null: all round). Returns how far off you can still make anything out. */
  draw(eye, dir, fogFar) {
    const { uMist, uWater, uMurk } = PS1.uniforms, scene = this.level.ctx.scene, dark = this.level.director.dark;
    const out = hypot(eye.x - LAKE.x, eye.z - LAKE.z) - LAKE.long - MIST.long; // metres till the mist, or less
    const seen = out < fogFar;
    this.group.visible = seen;
    uMist.value = seen ? this.thick : 0;
    this.inMist = seen ? PS1.mistAt(eye) : 0;
    // Where you can look into the water, it's told how; anywhere else there could be a cellar at that depth.
    const d = seen ? fromBank(eye.x, eye.z) : -Infinity;
    this.halo.material.opacity = this.burning * (0.25 + 0.75 * PS1.throughMist(eye, this.lamp) ** 0.3) * lerp(0.35, 0.8, dark);
    uWater.value.set(d > -NEAR ? WATER : PS1.NO_WATER, MURK.lost, MURK.dark);
    this.wet = d > 0 && eye.y < WATER;
    if (!seen) return fogFar;
    this.drowned.draw(eye, dir, this.wet);
    fogFar = min(fogFar, this.wet ? DEEP_SIGHT : lerp(fogFar, MIST_SIGHT, smooth(this.inMist, 0.25, 0.6)));
    const bed = this.wet ? 26 : fogFar; // (its edge would show: it's darker down there than straight ahead)
    for (const t of this.tiles) { const { center, radius } = t.geometry.boundingSphere; t.visible = hypot(center.x - eye.x, center.z - eye.z) - radius < bed; }

    const sky = scene.background;
    uMurk.value.copy(COLOR.murk[0]).lerp(COLOR.murk[1], dark);
    if (this.wet) sky.setRGB(uMurk.value.r, uMurk.value.g, uMurk.value.b, THREE.SRGBColorSpace).multiplyScalar(Math.exp(2.2 * MURK.dark * (eye.y - WATER)));
    else sky.lerp(_c.setRGB(lerp(COLOR.mist[0].r, COLOR.mist[1].r, dark), lerp(COLOR.mist[0].g, COLOR.mist[1].g, dark), lerp(COLOR.mist[0].b, COLOR.mist[1].b, dark), THREE.SRGBColorSpace), smooth(this.inMist, 0, 0.6));
    scene.fog.color.copy(sky);
    this.ringFog.value.copy(sky).convertLinearToSRGB();
    this.haunts.draw(eye);
    return fogFar;
  }
}
