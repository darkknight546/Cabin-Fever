// The main area: a campsite in a clearing at night. You warm up your arms here (logs, stumps
// and a boulder to climb), then choose by throwing an offering into the fire: the big log for
// a run of seven full nights, the bundle of sticks for five short ones, and, once you've got past the
// first night, the black straw doll to carry on from the night you reached.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { Level, tex, paintedPanel, wrapText } from './common.js';
import { Batch, box, log, rock, projectUV, between, xform, seeded } from './build.js';
import { buildForest } from './forest.js';
import { buildTent } from './tent.js';
import { Campfire } from '../game/fire.js';
import { Offering } from '../game/offering.js';
import { Mirror } from '../mirror.js';
import { nightsIn, nightMinutes } from '../game/round.js';
import { loadProgress } from '../game/progress.js';

export const OPTIONS = {
  full: { lengthScale: 1.0, title: 'FULL NIGHTS', sub: `${nightsIn(1)} nights, about ${nightMinutes(1)} minutes each`, shape: 'log', how: 'throw the log into the fire' },
  short: { lengthScale: 0.5, title: 'SHORT NIGHTS', sub: `${nightsIn(0.5)} nights, about ${nightMinutes(0.5)} minutes each`, shape: 'sticks', how: 'throw the sticks into the fire' },
  carry: { carry: true, title: 'CARRY ON', sub: 'from the night you reached', shape: 'doll', how: 'throw the doll into the fire' },
};

const FIRE = new THREE.Vector3(0, 0, 0);
// The tents, their doors turned to the fire.
const TENTS = [
  { x: 2.95, z: -2.9, yaw: Math.atan2(-2.95, 2.9), color: 0x7d7a52, bag: 0x5a2f2a, seed: 4 },
  { x: -1.35, z: -4.35, yaw: Math.atan2(1.35, 4.35) + 0.12, width: 1.9, height: 1.32, depth: 2.2, color: 0x8a5c3a, bag: 0x35465c, seed: 9 },
];
const _v = new THREE.Vector3();
const _c = new THREE.Color();

/** Somebody has drawn a spider in the corner of that sheet, on its thread. */
function hangingSpider(g, W, H) {
  const x = W * 0.86, y = H * 0.17, r = H * 0.03;
  g.lineWidth = Math.max(1, H * 0.006);
  g.beginPath();
  g.moveTo(x + r * 0.3, 0); g.lineTo(x, y - r);
  for (const side of [-1, 1]) {
    for (const [knee, foot, up] of [[1.9, 2.5, -2.3], [2.2, 3.3, -1.1], [2.2, 3.2, 0.5], [1.8, 2.4, 1.7]]) {
      g.moveTo(x, y); g.lineTo(x + side * r * knee, y + r * (up * 0.5 - 0.7)); g.lineTo(x + side * r * foot, y + r * (up + 1.1));
    }
  }
  g.stroke();
  g.beginPath(); g.arc(x, y + r * 0.7, r, 0, Math.PI * 2); g.arc(x, y - r * 0.5, r * 0.62, 0, Math.PI * 2); g.fill();
}

export class LobbyLevel extends Level {
  constructor(ctx) {
    super(ctx.world, ctx.scene);
    this.ctx = ctx;
    this.items = [];
    this.isLobby = true;
    this.spawn = new THREE.Vector3(0, 0, 2.6); // facing -Z, straight at the fire
    this.firePos = FIRE.clone();
    // Where the multiplayer room board stands (right of spawn, facing it). Kept clear of props.
    this.roomBoardSpot = new THREE.Vector3(2.8, 0, 2.3);
    this.chosen = null;
    this.rnd = seeded(5);

    const charred = tex('camp/CharredWood', 1, 1, '#2a2420');
    const mats = this.mats = {
      dirt: PS1.material({ map: tex('camp/Dirt', 1, 1, 'ForestFloor', { anisotropy: 4 }), vertexColors: true, lift: 0.0045, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
      ash: PS1.material({ map: tex('camp/Ash', 1, 1, '#5a5652'), vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
      stone: PS1.material({ map: tex('camp/FireStone', 1, 1, '#77736c'), vertexColors: true }),
      // The fire's logs: their cracks glow (the texture is its own glow map).
      charred: PS1.material({ map: charred, emissiveMap: charred, emissive: 0xff5a14, emissiveIntensity: 0.9, vertexColors: true }),
      bark: PS1.material({ map: tex('camp/Firewood', 1, 1, 'Bark'), vertexColors: true }),
      end: PS1.material({ map: tex('cabin/LogEnd', 1, 1, 'Planks'), vertexColors: true }),
      wood: PS1.material({ map: tex('cabin/WindowFrame', 1, 1, 'Planks'), vertexColors: true }),
      canvas: PS1.material({ map: tex('cabin/Curtain', 1, 1, '#c8c4b0'), vertexColors: true, side: THREE.DoubleSide }),
      metal: PS1.material({ color: 0xffffff, vertexColors: true }),
      glow: new THREE.MeshBasicMaterial({ color: 0xffc27a, vertexColors: true }),
      dark: new THREE.MeshBasicMaterial({ color: 0x000000, vertexColors: true }),
    };
    this.batch = new Batch();

    this._sky();
    this._ground();
    this._firePit();
    this._seats();
    this._campsite();
    this._offerings();
    this._signs();
    this._mirror();
    this.batch.build(this.group, mats);

    this.forest = buildForest(this, {
      radius: 72, clearing: 8.5, seed: 21, allRound: true, drawTo: 44,
      exclude: (x, z, pad = 0) => Math.hypot(x, z) < 4.6 + pad,
      reserve: [[-5.2, -3.4, 1.8], [4.9, 3.1, 2.6], [2.8, 2.3, 1.0], ...TENTS.map((t) => [t.x, t.z, 2.1])],
    });

    // Sound: the fire crackles from the fire itself; crickets and a breath of wind all around.
    const sfx = ctx.sfx;
    sfx.loop('campfire', 0.9, 2, new THREE.Vector3(FIRE.x, 0.5, FIRE.z));
    sfx.loop('crickets', 0.32, 3);
    sfx.loop('wind', 0.12, 3);
    sfx.loop('music', 0.1, 4);
    sfx.only(['campfire', 'crickets', 'wind', 'music'], 2);
    ctx.torch.intensity = 0;
  }

  // ---------- building ----------

  _sky() {
    const scene = this.ctx.scene;
    scene.background.setHex(0x0d1424);
    scene.fog.color.setHex(0x0d1424);
    scene.fog.near = 9; scene.fog.far = 44;
    const hemi = new THREE.HemisphereLight(0x50618a, 0x0d0b08, 0.6);
    const moon = new THREE.DirectionalLight(0xa4b8e6, 0.38);
    moon.position.set(-18, 30, -22);
    this.group.add(hemi, moon);

    // Sky: a dark gradient dome (navy at the horizon, black overhead) with the star photo added on top.
    const dome = new THREE.SphereGeometry(100, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.62);
    const dc = new Float32Array(dome.attributes.position.count * 3), lo = new THREE.Color(0x1a2640), hi = new THREE.Color(0x04060b);
    for (let i = 0; i < dome.attributes.position.count; i++) {
      const t = Math.min(1, Math.max(0, dome.attributes.position.getY(i) / 100)) ** 0.6;
      _c.copy(lo).lerp(hi, t).toArray(dc, i * 3);
    }
    dome.setAttribute('color', new THREE.BufferAttribute(dc, 3));
    const skyMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false });
    const starTex = tex('camp/NightSky', 3, 1.5, '#000000');
    const starMat = new THREE.MeshBasicMaterial({ map: starTex, side: THREE.BackSide, fog: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true });
    const sky = new THREE.Mesh(dome, skyMat), stars = new THREE.Mesh(dome, starMat);
    sky.renderOrder = -2; stars.renderOrder = -1;
    for (const m of [sky, stars]) { m.frustumCulled = false; this.group.add(m); }
    this.sky = sky; this.stars = stars;

    // The moon, low over the trees, with a faint halo.
    const halo = new THREE.Mesh(new THREE.CircleGeometry(9, 24), new THREE.MeshBasicMaterial({ color: 0x1c2638, fog: false, transparent: true, opacity: 0.55, depthWrite: false }));
    const disc = new THREE.Mesh(new THREE.CircleGeometry(3.2, 20), new THREE.MeshBasicMaterial({ color: 0xdfe4ea, fog: false }));
    for (const m of [halo, disc]) { m.position.set(-38, 44, -70); m.lookAt(0, 1.6, 0); this.group.add(m); }
    disc.position.addScaledVector(disc.getWorldDirection(_v), 0.5);
  }

  _ground() {
    const b = this.batch, rnd = this.rnd;
    // Trampled dirt around the fire, with a ragged edge.
    const dirt = new THREE.CircleGeometry(3.6, 28).rotateX(-Math.PI / 2);
    const p = dirt.attributes.position;
    for (let i = 1; i < p.count; i++) {
      const k = 0.78 + rnd() * 0.3;
      p.setXYZ(i, p.getX(i) * k, 0, p.getZ(i) * k);
    }
    dirt.translate(FIRE.x, 0.003, FIRE.z);
    b.add('dirt', projectUV(dirt, 2.2), null, 0.95);
    // A worn path out toward the trees behind spawn.
    for (let i = 0; i < 6; i++) {
      const g = new THREE.CircleGeometry(0.9 + rnd() * 0.4, 9).rotateX(-Math.PI / 2).scale(1, 1, 1.6);
      g.rotateY((rnd() - 0.5) * 0.6).translate((rnd() - 0.5) * 0.6, 0.002, 4.2 + i * 1.6);
      b.add('dirt', projectUV(g, 2.2), null, 0.85 + rnd() * 0.1);
    }
  }

  _firePit() {
    const b = this.batch, rnd = this.rnd;
    // Ring of fire-blackened stones.
    const n = 13;
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2 + rnd() * 0.15, r = 0.66 + rnd() * 0.05;
      const g = rock(0.15 + rnd() * 0.05, { detail: 0, rough: 0.3, seed: i + 3, squash: 0.62 + rnd() * 0.2 });
      g.applyMatrix4(xform([FIRE.x + Math.cos(a) * r, 0, FIRE.z + Math.sin(a) * r], [0, rnd() * 6.28, 0], [1.25, 1, 1]));
      this.solidGeometry(g, { owner: 'fire-ring' }); // an offering may roll in over them
      b.add('stone', projectUV(g, 0.45), null, 1.2 + rnd() * 0.3);
    }
    // Ash bed.
    const ash = new THREE.CircleGeometry(0.62, 16).rotateX(-Math.PI / 2).translate(FIRE.x, 0.04, FIRE.z);
    b.add('ash', projectUV(ash, 0.8));
    // Charred logs: a teepee and two lying across the base.
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * Math.PI * 2 + 0.4;
      const { matrix, length } = between([FIRE.x + Math.cos(a) * 0.36, 0.05, FIRE.z + Math.sin(a) * 0.36], [FIRE.x + Math.cos(a) * 0.05, 0.5, FIRE.z + Math.sin(a) * 0.05]);
      const r = 0.045 + rnd() * 0.015, l = log(r, length, { tile: 0.6, radial: 6 });
      b.addLog('charred', 'charred', l, matrix, 0.9 + rnd() * 0.2);
      this.solidPost([0, -length / 2, 0], [0, length / 2, 0], r, r, { matrix, owner: 'fire-ring', thin: true });
    }
    for (const yaw of [0.3, 1.9]) {
      const l = log(0.06, 0.8, { tile: 0.6, radial: 6 });
      const m = xform([FIRE.x, 0.07, FIRE.z], [0, yaw, Math.PI / 2]);
      b.addLog('charred', 'charred', l, m, 0.8);
      this.solidPost([0, -0.4, 0], [0, 0.4, 0], 0.06, 0.06, { matrix: m, owner: 'fire-ring', thin: true });
    }
    this.fire = new Campfire(this.group, FIRE);

    // A dented kettle warming on a flat stone.
    const flat = rock(0.22, { detail: 0, rough: 0.15, seed: 40, squash: 0.35 });
    flat.applyMatrix4(xform([0.72, 0, -0.78]));
    this.solidGeometry(flat);
    b.add('stone', projectUV(flat, 0.45), null, 1.3);
    this.solidPost([0.72, 0.07, -0.78], [0.72, 0.2, -0.78], 0.105, 0.07);
    this.solidPost([0.75, 0.13, -0.78], [0.85, 0.18, -0.78], 0.02, 0.012, { thin: true });
    const kettle = new THREE.LatheGeometry([[0.001, 0], [0.09, 0.005], [0.105, 0.05], [0.095, 0.11], [0.05, 0.15], [0.03, 0.16], [0.001, 0.165]].map(([x, y]) => new THREE.Vector2(x, y)), 10);
    b.add('metal', kettle, xform([0.72, 0.07, -0.78]), 0x2c2e30);
    b.add('metal', new THREE.TorusGeometry(0.07, 0.008, 4, 10, Math.PI), xform([0.72, 0.23, -0.78], [0, 0.4, 0]), 0x232426);
    b.add('metal', new THREE.CylinderGeometry(0.012, 0.02, 0.12, 5), xform([0.8, 0.15, -0.78], [0, 0, -1.0]), 0x2c2e30);
  }

  _seats() {
    const b = this.batch, rnd = this.rnd;
    // Three big logs to sit on, around the far side of the fire.
    const seats = [[-1.85, 0, Math.PI / 2], [0, -1.85, 0], [1.85, 0, Math.PI / 2]];
    for (const [x, z, yaw] of seats) {
      const r = 0.19 + rnd() * 0.03, len = 1.6 + rnd() * 0.3;
      const l = log(r, len, { tile: 0.9, radial: 10, rTop: r * 0.92 });
      const m = xform([x, r * 0.9, z], [0, yaw + (rnd() - 0.5) * 0.2, Math.PI / 2]);
      b.addLog('bark', 'end', l, m, 0.85 + rnd() * 0.15);
      this.solidPost([0, -len / 2, 0], [0, len / 2, 0], r, r * 0.92, { matrix: m });
    }
    // A huge fallen trunk and a boulder for climbing practice.
    const big = log(0.34, 4.4, { tile: 1.2, radial: 11, rTop: 0.27 });
    const yaw = 0.5;
    const lying = xform([4.9, 0.31, 3.1], [0, yaw, Math.PI / 2]);
    b.addLog('bark', 'end', big, lying, 0.75);
    this.solidPost([0, -2.2, 0], [0, 2.2, 0], 0.34, 0.27, { matrix: lying });
    const boulder = rock(1.35, { detail: 1, rough: 0.2, seed: 9, squash: 0.72 });
    boulder.applyMatrix4(xform([-5.2, 0, -3.4], [0, 0.7, 0], [1.1, 1, 0.95]));
    this.solidGeometry(boulder);
    b.add('stone', projectUV(boulder, 1.4), null, 1.25);
  }

  _campsite() {
    const b = this.batch, rnd = this.rnd;
    // Two tents facing the fire. Nobody has come back to them.
    for (const t of TENTS) buildTent(b, this, t);
    // A backpack slumped by the nearer one.
    b.add('canvas', box(0.34, 0.5, 0.2, 0.5), xform([1.3, 0.24, -2.75], [0.25, 0.9, 0.05]), new THREE.Color(0x5a2a24).multiplyScalar(5));
    b.add('canvas', box(0.3, 0.16, 0.14, 0.5), xform([1.25, 0.1, -2.65], [0.2, 0.9, 0]), new THREE.Color(0x4a231e).multiplyScalar(5));
    this.solidBox([0.34, 0.5, 0.2], xform([1.3, 0.24, -2.75], [0.25, 0.9, 0.05]));
    this.solidBox([0.3, 0.16, 0.14], xform([1.25, 0.1, -2.65], [0.2, 0.9, 0]));

    // Firewood stacked between two stakes.
    const wx = 3.75, wz = -0.4;
    for (let row = 0; row < 4; row++) {
      for (let i = 0; i < 6 - row; i++) {
        const r = 0.07 + rnd() * 0.02;
        const len = 0.5 + rnd() * 0.08, l = log(r, len, { tile: 0.5, radial: 7 });
        const m = xform([wx + (rnd() - 0.5) * 0.06, 0.075 + row * 0.13, wz - 0.4 + (i + row * 0.5) * 0.16], [0, Math.PI / 2 + (rnd() - 0.5) * 0.2, Math.PI / 2]);
        b.addLog('bark', 'end', l, m, 0.8 + rnd() * 0.25, 0.85 + rnd() * 0.2);
        this.solidPost([0, -len / 2, 0], [0, len / 2, 0], r, r, { matrix: m });
      }
    }
    for (const z of [wz - 0.55, wz + 0.55]) {
      b.add('wood', box(0.05, 0.7, 0.05, 0.5), xform([wx, 0.35, z]), 0.6);
      this.solidBox([0.05, 0.7, 0.05], xform([wx, 0.35, z]), { thin: true });
    }

    // Chopping block with an axe left in it.
    const block = log(0.26, 0.5, { tile: 0.6, radial: 10, rTop: 0.24 });
    b.addLog('bark', 'end', block, xform([3.95, 0.25, 0.75]), 0.8);
    this.solidPost([3.95, 0, 0.75], [3.95, 0.5, 0.75], 0.26, 0.24);
    this.solidPost([3.92, 0.52, 0.78], [4.12, 1.02, 0.95], 0.022, 0.018, { thin: true });
    this.solidBox([0.03, 0.12, 0.17], xform([3.92, 0.52, 0.76], [0.6, 0.2, 0.3]), { thin: true });
    const handle = between([3.92, 0.52, 0.78], [4.12, 1.02, 0.95]);
    b.add('wood', new THREE.CylinderGeometry(0.018, 0.022, handle.length, 6), handle.matrix, 0.75);
    b.add('metal', box(0.03, 0.12, 0.17, 0.2), xform([3.92, 0.52, 0.76], [0.6, 0.2, 0.3]), 0x3a3c3e);

    // Lantern on a crooked pole: a warm glow that throws no light (the fire does that).
    b.add('wood', new THREE.CylinderGeometry(0.025, 0.035, 1.75, 6), xform([-2.65, 0.87, -2.2], [0.04, 0, 0.03]), 0.6);
    b.add('wood', new THREE.CylinderGeometry(0.018, 0.018, 0.45, 5), xform([-2.48, 1.7, -2.2], [0, 0, -1.2]), 0.6);
    this.solidPost([0, -0.875, 0], [0, 0.875, 0], 0.035, 0.025, { matrix: xform([-2.65, 0.87, -2.2], [0.04, 0, 0.03]), thin: true });
    this.solidPost([0, -0.225, 0], [0, 0.225, 0], 0.018, 0.018, { matrix: xform([-2.48, 1.7, -2.2], [0, 0, -1.2]), thin: true });
    this.solidBox([0.15, 0.24, 0.15], xform([-2.3, 1.39, -2.2]), { thin: true });
    b.add('metal', new THREE.CylinderGeometry(0.003, 0.003, 0.16, 3), xform([-2.3, 1.58, -2.2]), 0x202020);
    b.add('metal', box(0.13, 0.03, 0.13, 0.2), xform([-2.3, 1.49, -2.2]), 0x2b2b2b);
    b.add('metal', box(0.15, 0.03, 0.15, 0.2), xform([-2.3, 1.29, -2.2]), 0x2b2b2b);
    b.add('glow', new THREE.CylinderGeometry(0.045, 0.05, 0.17, 8), xform([-2.3, 1.39, -2.2]), 0xffd08a);
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.add('metal', box(0.008, 0.2, 0.008, 0.2), xform([-2.3 + dx * 0.06, 1.39, -2.2 + dz * 0.06]), 0x202020);
  }

  _offerings() {
    const b = this.batch;
    // Two stumps just in front of you, an offering on each.
    for (const [id, x] of [['full', 1.15], ['short', -1.15]]) {
      const z = 1.45, h = 0.42;
      const stump = log(0.27, h, { tile: 0.7, radial: 10, rTop: 0.23 });
      b.addLog('bark', 'end', stump, xform([x, h / 2, z]), 0.8);
      // Roots splaying out at the base.
      for (let i = 0; i < 4; i++) {
        const a = i / 4 * Math.PI * 2 + 0.6;
        const root = between([x + Math.cos(a) * 0.2, 0.07, z + Math.sin(a) * 0.2], [x + Math.cos(a) * 0.4, -0.04, z + Math.sin(a) * 0.4]);
        b.add('bark', new THREE.CylinderGeometry(0.025, 0.06, root.length, 5), root.matrix, 0.65);
      }
      this.solidPost([x, 0, z], [x, h, z], 0.27, 0.23);
      const opt = OPTIONS[id];
      const it = new Offering(this.group, id, opt.shape);
      it.setHome(new THREE.Vector3(x, h + it.radius + 0.005, z), 0.25 * Math.sign(x));
      this.items.push(it);

      // A sign behind each stump: a plank nailed to a stake, turned to face you, with burnt lettering.
      const sx = x * 1.02, sz = z - 0.42, face = Math.atan2(-sx, this.spawn.z - sz);
      const S = (m) => xform([sx, 0, sz], [0, face, 0]).multiply(m);
      b.add('wood', box(0.05, 1.0, 0.04, 0.5), S(xform([0, 0.5, 0], [0, 0, 0.02 * Math.sign(x)])), 0.7);
      this.solidBox([0.05, 1.0, 0.04], S(xform([0, 0.5, 0])), { thin: true });
      b.add('wood', box(0.64, 0.38, 0.022, 0.5), S(xform([0, 0.86, 0.031])), 0.55);
      this.solidBox([0.64, 0.38, 0.03], S(xform([0, 0.86, 0.031])));
      const sign = paintedPanel(0.62, 0.36, (g, W, H) => {
        g.fillStyle = '#4a3624'; g.fillRect(0, 0, W, H);
        for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(20,12,6,${0.05 + Math.random() * 0.1})`; g.fillRect(0, Math.random() * H, W, 1 + Math.random() * 2); }
        g.textAlign = 'center';
        const fit = (text, px, y, color, bold = '') => {
          g.font = `${bold}${px}px Georgia, serif`;
          const w = g.measureText(text).width;
          if (w > W * 0.92) g.font = `${bold}${Math.floor(px * W * 0.92 / w)}px Georgia, serif`;
          g.fillStyle = color; g.fillText(text, W / 2, y);
        };
        fit(opt.title, Math.round(H * 0.3), H * 0.36, '#f3e6c8', 'bold ');
        fit(opt.sub, Math.round(H * 0.17), H * 0.6, '#e0d0ae');
        fit(opt.how, Math.round(H * 0.15), H * 0.84, '#e0d0ae');
      }, { px: 480, glow: 0.22 });
      sign.applyMatrix4(S(xform([0, 0.86, 0.046])));
      this.group.add(sign);
    }
    this._carryOn();
  }

  /**
   * A low stump between the other two with a black straw doll standing on it: burn it to pick up from the
   * night you reached. The doll is always made (so everyone's list of things matches), but only shows
   * once there's a night to carry on from (in a shared game: the host's).
   */
  _carryOn() {
    const b = this.batch;
    const x = 0, z = 1.6, h = 0.3;
    const stump = log(0.24, h, { tile: 0.7, radial: 10, rTop: 0.21 });
    b.addLog('bark', 'end', stump, xform([x, h / 2, z], [0, 0.8, 0]), 0.72);
    for (let i = 0; i < 3; i++) {
      const a = i / 3 * Math.PI * 2 + 1.1;
      const root = between([x + Math.cos(a) * 0.18, 0.06, z + Math.sin(a) * 0.18], [x + Math.cos(a) * 0.36, -0.04, z + Math.sin(a) * 0.36]);
      b.add('bark', new THREE.CylinderGeometry(0.022, 0.05, root.length, 5), root.matrix, 0.6);
    }
    this.solidPost([x, 0, z], [x, h, z], 0.24, 0.21);
    const opt = OPTIONS.carry;
    const doll = this.doll = new Offering(this.group, 'carry', opt.shape);
    doll.setHome(new THREE.Vector3(x, h + doll.halfLength - 0.004, z), 0.35, true); // looking at you, if it could
    this.items.push(doll);
    // A scrap of board nailed to the stump's front, lettered in soot.
    const sign = this.carrySign = paintedPanel(0.46, 0.25, (g, W, H) => {
      g.fillStyle = '#6a5438'; g.fillRect(0, 0, W, H);
      for (let i = 0; i < 24; i++) { g.fillStyle = `rgba(20,12,6,${0.04 + Math.random() * 0.08})`; g.fillRect(0, Math.random() * H, W, 1 + Math.random() * 2); }
      g.textAlign = 'center';
      const fit = (text, px, y, color, bold = '') => {
        g.font = `${bold}${px}px Georgia, serif`;
        const w = g.measureText(text).width;
        if (w > W * 0.92) g.font = `${bold}${Math.floor(px * W * 0.92 / w)}px Georgia, serif`;
        g.fillStyle = color; g.fillText(text, W / 2, y);
      };
      fit(opt.title, Math.round(H * 0.3), H * 0.34, '#fff3d8', 'bold ');
      fit(opt.sub, Math.round(H * 0.19), H * 0.62, '#f6e8c8');
      fit(opt.how, Math.round(H * 0.17), H * 0.87, '#f6e8c8');
    }, { px: 420, glow: 0.16 });
    sign.position.set(x, 0.16, z + 0.27);
    sign.rotation.x = -0.35; // leaning back, up toward your eyes
    this.group.add(sign);
    doll.object.visible = loadProgress().night >= 2;
    sign.visible = doll.object.visible;
  }

  _signs() {
    const b = this.batch;
    // The notice boards on the left, facing spawn (the room board mirrors them on the right): how to play, and
    // under it a board with two more sheets, about the lake and the attic.
    const x = -2.8, z = 2.3, yaw = Math.atan2(2.8, 0.3);
    const grp = new THREE.Group();
    grp.position.set(x, 0, z); grp.rotation.y = yaw;
    grp.updateMatrixWorld();
    const T = (m) => new THREE.Matrix4().multiplyMatrices(grp.matrixWorld, m);
    const plank = (size, m, tint) => { b.add('wood', box(...size, tint), m, tint === 0.6 ? 0.65 : tint - 0.1); this.solidBox(size, m); };
    for (const s of [-1, 1]) plank([0.09, 2.0, 0.09], T(xform([s * 0.68, 1.0, -0.03])), 0.6);
    plank([1.5, 1.05, 0.04], T(xform([0, 1.38, -0.05])), 0.8);
    plank([1.5, 0.555, 0.04], T(xform([0, 0.5775, -0.05])), 0.74);
    plank([1.62, 0.07, 0.16], T(xform([0, 1.95, -0.03])), 0.8); // little roof
    const pin = (px, py) => b.add('metal', new THREE.CylinderGeometry(0.008, 0.008, 0.02, 5), T(xform([px, py, -0.015], [Math.PI / 2, 0, 0])), 0x3a3a3a);
    /** A sheet of old paper with writing on it, nailed up here by its corners. */
    const sheet = (px, py, w, h, title, lines, { tilt = 0, head = 0.085, ink = '#2a1d14', extra = null, edge = 0.05, corners = [[-1, 1], [1, 1], [-1, -1], [1, -1]] } = {}) => {
      const paper = paintedPanel(w, h, (g, W, H) => {
        g.fillStyle = '#d9d0b8'; g.fillRect(0, 0, W, H);
        for (let i = 0; i < 300; i++) { g.fillStyle = `rgba(90,70,40,${Math.random() * 0.06})`; g.fillRect(Math.random() * W, Math.random() * H, 3 + Math.random() * 20, 1 + Math.random() * 3); }
        const grad = g.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, W * 0.7);
        grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(70,45,15,0.35)');
        g.fillStyle = grad; g.fillRect(0, 0, W, H);
        g.fillStyle = g.strokeStyle = ink; g.textAlign = 'left';
        g.font = `bold ${Math.round(H * head)}px Georgia, serif`;
        g.fillText(title, W * 0.06, H * (0.035 + head));
        // The biggest writing that still fits on it.
        const top = 0.035 + head * 2.1;
        let size = head * 0.6, wrapped;
        for (;; size -= 0.001) {
          g.font = `${Math.round(H * size)}px Georgia, serif`;
          wrapped = lines.map((line) => wrapText(g, line, W * 0.86));
          const height = wrapped.reduce((sum, ls) => sum + ls.length * size * 1.3 + size * 0.45, 0);
          if (top + height < 0.985 || size <= 0.02) break;
        }
        let y = H * (top + size * 0.35);
        for (const ls of wrapped) {
          for (const l of ls) { g.fillText(l, W * 0.07, y); y += H * size * 1.3; }
          y += H * size * 0.45;
        }
        extra?.(g, W, H);
      }, { px: Math.round(850 * w), glow: 0.2 }); // (the fire is behind you when you read it)
      paper.position.set(px, py, -0.025);
      paper.rotation.z = tilt;
      grp.add(paper);
      for (const [cx, cy] of corners) pin(px + cx * (w / 2 - edge), py + cy * (h / 2 - edge));
    };
    sheet(0, 1.38, 1.3, 0.9, 'HOW TO LAST THE NIGHT', [
      'Move with your arms: push the ground and drag your hands back to go forward. Let go mid-swing to jump, and push off trees and walls to climb.',
      'Touch something and squeeze grip to pick it up. Let go mid-swing to throw. B opens your inventory: your own hammer and flashlight.',
      'Hold a board to a window or door, let go, and hit the nail at each end. More are in the orange crates in the woods. The claw of the hammer pulls nails out of boards on doors.',
      'Doors push open, or pull by the handle. To bolt one: hand on the bolt inside, and trigger.',
      'Hollows come through the windows. The big flashlight clamps onto any sill: pull its trigger, and the flash sends them running.',
      'From night 3 the crawler picks the locks on the doors. Throw the bolt again, or flick the switch by the door while it has hold of the lock. If the door gives, shove it shut.',
      'If the lights die, follow the glowing wire from behind the cabin to the generator, take hold of its lever and pull it all the way down. The woods are pitch dark: shake your flashlight to power it. And never run for long: in the end the Stilt hears it, and then nothing stops it.',
      `A run is ${nightsIn(1)} long nights or ${nightsIn(0.5)} short ones in the same cabin. If one gets in it hunts you until sunrise, up on the roof too, but never down the path. Whoever it catches is dead until then, and only the dead can hear them. When everyone is dead, the night is lost.`,
      'To begin, throw the log or the sticks into the fire.',
    ]);
    sheet(-0.318, 0.578, 0.595, 0.48, 'THE LAKE', [
      'Stay out of the water.',
      'There is a rod in every second crate. The path leads to the dock. Hold the trigger, swing the rod and let go: that is a cast.',
      'When the float goes under, pull up at once. Then turn the crank, but not while it pulls, or the line snaps.',
      'Fish keep in the freezer down in the cellar.',
    ], { head: 0.115, tilt: 0.015, edge: 0.02 });
    sheet(0.312, 0.572, 0.59, 0.49, 'THE ATTIC', [
      'It is quiet up there. Leave it quiet.',
      'In the long game they want one fish a day, from day 3 on. Lay it on the stone in the middle of the cabin and pull it up with the rope, hand over hand.',
      'If they had nothing, be out of the cabin at midnight, and stay out until sunrise.',
    ], { head: 0.115, tilt: -0.03, ink: '#2b0f0b', edge: 0.02, corners: [[-1, 1], [1, 1], [1, -1]], extra: hangingSpider });
    this.group.add(grp);
  }

  /**
   * An old standing mirror at the edge of the camp, turned toward the fire: walk up to it and you
   * see yourself as the others see you, with the fire behind you.
   */
  _mirror() {
    const b = this.batch;
    const x = -3.35, z = 0.2;
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);
    grp.rotation.y = Math.atan2(0.4 - x, 1.2 - z); // faces a spot between the fire and spawn
    grp.updateMatrixWorld();
    const W = 0.7, GH = 1.45, y0 = 0.3;      // the glass: width, height, bottom edge
    const fw = 0.075, fd = 0.05;             // frame: width of the moulding, depth
    const pivotY = y0 + GH * 0.55, lean = -0.05;
    const place = (m) => new THREE.Matrix4().multiplyMatrices(grp.matrixWorld, m);
    // The mirror hangs between two posts on pins, leaning back a little.
    const tilt = new THREE.Matrix4().makeTranslation(0, pivotY, 0)
      .multiply(new THREE.Matrix4().makeRotationX(lean))
      .multiply(new THREE.Matrix4().makeTranslation(0, -pivotY, 0));
    const onPanel = (m) => place(tilt.clone().multiply(m));
    b.add('wood', box(W + fw * 2, fw, fd, 0.5), onPanel(xform([0, y0 - fw / 2, -fd / 2])), 0.5);
    b.add('wood', box(W + fw * 2, fw * 1.4, fd, 0.5), onPanel(xform([0, y0 + GH + fw * 0.7, -fd / 2])), 0.5);
    b.add('wood', box(W * 0.5, fw * 0.8, fd * 0.8, 0.5), onPanel(xform([0, y0 + GH + fw * 1.75, -fd / 2])), 0.46); // crest
    for (const s of [-1, 1]) b.add('wood', box(fw, GH, fd, 0.5), onPanel(xform([s * (W / 2 + fw / 2), y0 + GH / 2, -fd / 2])), 0.5);
    b.add('wood', box(W, GH, 0.012, 0.5), onPanel(xform([0, y0 + GH / 2, -fd + 0.006])), 0.32); // backing
    for (const s of [-1, 1]) {
      const px = s * (W / 2 + fw + 0.03);
      b.add('wood', box(0.045, pivotY + 0.14, 0.045, 0.5), place(xform([px, (pivotY + 0.14) / 2, -fd / 2])), 0.45);
      b.add('wood', box(0.055, 0.05, 0.46, 0.5), place(xform([px, 0.025, -fd / 2])), 0.4); // foot
      b.add('metal', new THREE.CylinderGeometry(0.017, 0.017, 0.05, 6), place(xform([px - s * 0.03, pivotY, -fd / 2], [0, 0, Math.PI / 2])), 0x2a2622);
    }
    this.solidBox([W + fw * 2, GH + fw * 2.4, fd], onPanel(xform([0, y0 + GH / 2 + fw * 0.2, -fd / 2])));
    for (const s of [-1, 1]) {
      const px = s * (W / 2 + fw + 0.03);
      this.solidBox([0.045, pivotY + 0.14, 0.045], place(xform([px, (pivotY + 0.14) / 2, -fd / 2])), { thin: true });
      this.solidBox([0.055, 0.05, 0.46], place(xform([px, 0.025, -fd / 2])), { thin: true });
    }
    this.glass = new Mirror(this.ctx, this.group, { matrix: onPanel(xform([0, y0 + GH / 2, 0.001])), width: W, height: GH });
  }

  // ---------- play ----------

  /** Start the nights chosen by `id` ('full', 'short' or 'carry'). Returns false if one's already chosen. */
  chooseOption(id) {
    const opt = OPTIONS[id];
    if (!opt || this.chosen) return false;
    this.chosen = { id, timer: 2.8 };
    this.fire.flare(1.3);
    const at = new THREE.Vector3(FIRE.x, 0.5, FIRE.z);
    this.ctx.sfx.play('fire_catch', at, { volume: 1 });
    this.ctx.sfx.play('fire_crackle', at, { volume: 0.9 });
    const sub = opt.carry ? `Night ${loadProgress().night}. The fire takes it.` : 'The fire takes it. Night is coming.';
    this.ctx.player.banner(opt.title, sub, '#ffd9a8');
    return true;
  }

  onRelease(item, velocity) {
    if (item.kind !== 'offering') { item.velocity.copy(velocity); item.resting = false; return; }
    // A little extra on throws (hand tracking underestimates a flick), then gentle aim help.
    const v = velocity.clone().multiplyScalar(velocity.length() > 1 ? 1.25 : 1);
    item.release(this._aimAssist(item.object.position, v));
  }

  /** Nudge a throw roughly toward the fire so it lands in the pit. */
  _aimAssist(p, v) {
    const dx = FIRE.x - p.x, dz = FIRE.z - p.z, D = Math.hypot(dx, dz);
    const vh = Math.hypot(v.x, v.z);
    if (vh < 0.8 || D < 0.3 || D > 10) return v;
    if ((v.x * dx + v.z * dz) / (vh * D) < Math.cos(THREE.MathUtils.degToRad(30))) return v;
    const h0 = p.y - 0.25, disc = v.y * v.y + 2 * 9.81 * h0;
    if (disc < 0) return v;
    const t = (v.y + Math.sqrt(disc)) / 9.81;
    if (t < 0.05) return v;
    const need = THREE.MathUtils.clamp(D / t, vh * 0.55, vh * 1.8);
    return new THREE.Vector3(dx / D * need, v.y, dz / D * need);
  }

  /** Desktop: click throws whatever you're holding toward where you look. */
  desktopUse(player) {
    const it = player.desktopHeld;
    if (!it || it.kind !== 'offering') return;
    player.desktopHeld = null;
    it.heldBy = null;
    const f = _v.copy(player.headDir).setY(0).normalize();
    this.onRelease(it, new THREE.Vector3(f.x * 4.2, 2.6, f.z * 4.2));
  }

  update(dt) {
    this.sky.position.copy(this.ctx.player.headPos).setY(0);
    this.stars.position.copy(this.sky.position);
    this.fire.update(dt);
    this.glass.update(dt);
    const fire = { position: FIRE, radius: 0.6, height: 0.95 };
    for (const it of this.items) {
      if (it.kind !== 'offering') { it.updateLoose(dt, this); continue; }
      const res = it.step(dt, this.world, fire, this.ctx.sfx);
      if (res === 'burn') {
        this.ctx.sfx.play('fire_catch', FIRE.clone().setY(0.4), { volume: 0.8 });
        if (!this.chooseOption(it.option)) this.fire.flare(0.5);
      }
    }
    this.carrySign.visible = this.doll.object.visible; // follows the doll (the host's, in a shared game)
    if (this.chosen) {
      this.chosen.timer -= dt;
      if (this.chosen.timer <= 0 && !this.chosen.started) {
        this.chosen.started = true;
        const opt = OPTIONS[this.chosen.id];
        if (opt.carry) this.ctx.carryOn?.(); else this.ctx.startMatch(opt.lengthScale);
      }
    }
  }

  statusLines() {
    if (this.chosen) return ['Campfire', OPTIONS[this.chosen.id].title, 'Night is coming...'];
    return ['Campfire', 'Throw the log into the fire', `for ${nightsIn(1)} long nights, or the sticks for ${nightsIn(0.5)} short ones`];
  }

  dispose(scene) {
    this.fire.dispose();
    this.glass.dispose();
    super.dispose(scene);
  }
}
