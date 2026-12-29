// The stone in the middle of the cabin, and the pulley over it that goes up to the attic. Lay a fish on the
// tray, take hold of the rope beside the post and pull it down, hand over hand: up goes the tray, through the
// trapdoor. Near the top it stops, and once you let go it sinks down again.
//
// But a fish never gets that far. Once the tray is up in the trapdoor, what lives behind it (game/spiders.js) takes it.
// The rope is torn out of your hands, the trapdoor falls shut behind it. For a while it's quiet. Then the tray comes
// back, and nothing is on it.
//
// The post has cleats nailed to it like the rungs of a ladder: that's the way up to the trapdoor. And somebody has
// nailed a sheet of paper to it, for whoever comes after them.
//
// It's a model (assets/props/pulley.json): origin on the floor under the middle of the stone, the front door
// towards +Z. The ropes are made here, because they move.
import * as THREE from 'three';
import { loadProp } from '../models.js';
import * as PS1 from '../ps1.js';
import { SkinCollider, Skin } from '../collision.js';
import { tex, textPanel, paintedPanel } from './common.js';
import { xform } from './build.js';
import { FLOOR, H, HATCH } from './cabin-build.js';
import { learned } from '../game/lessons.js';

/** What the model is like (the same numbers as in its builder), from the floor under the middle of the stone. */
export const AT = new THREE.Vector3(0, FLOOR, -0.05);
export const STONE = [[0.37, 0.5, 0, 0.09], [0.25, 0.38, 0.09, 0.34], [0.33, 0.47, 0.34, 0.42]]; // its base, its foot and its top: half x, half z, from, to
export const TOP = STONE[2][3];
export const MAST = { x: [0.67, 0.77], z: [-0.135, -0.035], deep: 0.09, thick: 0.04 };
export const CLEATS = [[0.61, -0.25, 0.08], [0.97, -0.25, 0.08], [1.33, -0.25, 0.08], [1.65, -0.25, -0.05], [2.01, -0.25, 0.08], [2.37, -0.25, 0.08]]; // their tops, and from where to where (z)
const TRAY = { x: 0.23, z: 0.42, rim: 0.035, floor: 0.008, ring: 0.52 };
const WHEEL = { x: 0.73, y: 1.812, r: 0.13 }, SHEAVES = [{ x: 0.13, y: 4.81, r: 0.13 }, { x: 0.73, y: 4.81, r: 0.13 }];
const ROPE = { x: 0.86, side: 0.013, thick: 0.012, sides: 5, period: 0.11 }; // where it comes down for you to pull, a little beside where it came in

export const GEAR = 1.35;   // metres the tray goes up for a metre of rope
export const LIFTS = 2.6;   // metres it goes up, as far as you can get it
export const TAKEN = H - AT.y - TOP - 0.04; // ...and a fish on it is taken from here on: the tray is up in the trapdoor
const GONE = 3.35;          // ...and right up in the dark, where it's out of anybody's sight
const REACH = 0.13, SLIPS = 0.5; // metres: a hand so near the rope takes hold of it, and so far from it has lost it
const HOLDS = [0.1, WHEEL.y - 0.1]; // how high up the rope you can take hold of it
const FAST = 3, SINKS = 1.5; // metres a second the tray goes at most: pulled up, and let down on the rope
const SLACK = 0.4;          // seconds after the last hand has let go of it that it starts to sink by itself...
const SLOW = 0.28;          // ...this fast
const KEYS = { reach: 1.9, speed: 0.75 }; // on a keyboard: how near you have to be, and how fast the tray goes
const NEAR = 0.45;          // an empty hand this near the rope: there's a note there

/** What happens once something up there has taken it, in seconds: up it's snatched; tugs at the rope; the trapdoor flies open; the tray comes down; the rope is yours again. */
export const SNATCH = { up: 0.28, eaten: 0.6, tugs: [1.4, 1.62, 2.3, 2.42, 2.6], opens: 4, falls: 4.07, over: 6.2 };
const FED = 10;             // rows of points into the coil over which the rope that has come down is lost in it
const G = 9.81, LANDS = SNATCH.falls + Math.sqrt(2 * GONE / G), HOPS = 0.9; // it hits the stone, and hops off it again this fast

const HINGE = H + HATCH.thick;
/** The outline of what's on the rope, from the ring down: [half as wide, how high over the tray's underside]. */
const OUTLINE = [[0.041, TRAY.ring + 0.04], [0.041, TRAY.ring - 0.03], [0.03, TRAY.ring - 0.03], [TRAY.x - 0.012, TRAY.rim], [TRAY.x, TRAY.rim], [TRAY.x, 0]];
const LEAF = Math.hypot(HATCH.x, HATCH.thick); // from the trapdoor's hinge to the end of a leaf

const _v = new THREE.Vector3(), _w = new THREE.Vector3();
const { min, max, sin, cos, asin, atan2, hypot, abs, floor, exp, PI } = Math;
const { clamp } = THREE.MathUtils;
const apart = (a, b) => hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** How far open what's on the rope holds the trapdoor, with the tray lifted this far (radians: it leans on that). */
export function leansAt(lift) {
  let most = 0, from = null;
  const leans = (out, y) => { const r = hypot(out, y); if (y > -HATCH.thick && r < LEAF + 1e-6) most = max(most, atan2(y, out) + asin(min(1, HATCH.thick / r))); };
  // A leaf lies against a corner of the outline, or with its own end against a side of it.
  for (const [half, up] of OUTLINE) {
    const to = [HATCH.x - half, AT.y + TOP + lift + up - HINGE];
    leans(...to);
    if (from) {
      const d = [to[0] - from[0], to[1] - from[1]], a = d[0] ** 2 + d[1] ** 2, b = from[0] * d[0] + from[1] * d[1], c = from[0] ** 2 + from[1] ** 2 - LEAF ** 2, root = Math.sqrt(b * b - a * c);
      for (const k of [(-b - root) / a, (-b + root) / a]) if (k > 0 && k < 1) leans(from[0] + d[0] * k, from[1] + d[1] * k);
    }
    from = to;
  }
  return most;
}

export class Pulley {
  constructor(level) {
    this.level = level;
    this.open = 0;        // metres it's lifted (called as the others of level.workings call theirs)
    this.pulled = 0;      // metres of rope that have come down, for the look of it
    this.time = 0;
    this.moved = -9;      // when somebody here last had hold of the rope
    this.touched = -9;    // ...or anybody
    this.sinks = 0;       // how fast it's sinking by itself
    this.auto = false;    // a keyboard player is pulling
    this.load = null;     // the fish that's on the tray
    this.own = false;     // did you have a hand in that: laid it there yourself, or pulled it up?
    this.loaded = -9;     // when it was put there
    this.taken = null;    // seconds since it was snatched, or null
    this.from = 0;        // how high it was then
    this.sway = { x: 0, z: 0, vx: 0, vz: 0 }; // how the rope swings, let go of: at its middle
    this.swings = { x: 0, z: 0, vx: 0, vz: 0 }; // ...and the tray on its own, off the stone
    this.bends = [];      // where hands have hold of it: [height, x, z] from where it hangs by itself
    this.middle = new THREE.Vector3(AT.x + ROPE.x, AT.y + 0.95, AT.z);
    /** For a fish (see Places in game/fish.js). */
    this.tray = { keeps: false, take: (fish, mine) => this._lay(fish, mine) };
    this._solid();
    this._ropes();
    this.label = textPanel(0.36, 0.055, { px: 460, bg: 'rgba(8,7,6,0.78)', fg: '#efe4cc', font: 'bold 28px system-ui, sans-serif' });
    this.label.visible = false;
    this.says = '';
    level.group.add(this.label);
    this._paper();
    this.parts = null;
    loadProp('pulley').then(({ root, parts }) => { if (!level.gone) this._dress(root, parts); });
  }

  /** What there is to bump into: the stone, the post and what's nailed to it, the wheel, and the tray while it stands there. */
  _solid() {
    const { level } = this, { x: [x0, x1], z: [z0, z1], deep, thick } = MAST, o = { owner: 'pulley', thin: true };
    const box = (a, b) => level.solidBox([b[0] - a[0], b[1] - a[1], b[2] - a[2]], xform([0, 1, 2].map((i) => (a[i] + b[i]) / 2 + AT.getComponent(i))), o);
    for (const [hx, hz, y0, y1] of STONE) box([-hx, y0, -hz], [hx, y1, hz]);
    box([x0, 0, z0], [x1, H - AT.y, z1]);
    for (const [y, a, b] of CLEATS) box([x0 - deep, y - thick, a], [x0, y, b]);
    level.solidPost([AT.x + WHEEL.x, AT.y + WHEEL.y, AT.z - 0.034], [AT.x + WHEEL.x, AT.y + WHEEL.y, AT.z + 0.034], 0.145, 0.145, o);
    // The tray: a plate and its rim.
    const { x, z, rim, floor: f } = TRAY, parts = [[2 * x, f, 2 * z, 0, f / 2, 0]];
    for (const s of [-1, 1]) parts.push([0.007, rim, 2 * z, s * (x - 0.0035), rim / 2, 0], [2 * x, rim, 0.007, 0, rim / 2, s * (z - 0.0035)]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(parts.flatMap(([w, h, d, ...at]) => [...new THREE.BoxGeometry(w, h, d).toNonIndexed().translate(...at).attributes.position.array]), 3));
    this.stands = level.addCollider(new SkinCollider(new Skin().setGeometry(g), xform([AT.x, AT.y + TOP, AT.z]), 'pulley'));
    this.stands.blocksSight = false;
  }

  /** What there is to know about it, between two of the cleats. */
  _paper() {
    const paper = paintedPanel(0.17, 0.235, (g, W, H) => {
      g.fillStyle = '#c9bd98'; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(80,50,25,0.28)'; g.fillRect(0, 0, W, H * 0.035); g.fillRect(0, H * 0.95, W, H * 0.05); g.fillRect(0, 0, W * 0.03, H);
      g.fillStyle = 'rgba(70,14,8,0.5)'; for (const [x, y, r] of [[0.87, 0.95, 0.06], [0.75, 0.93, 0.02], [0.94, 0.88, 0.016]]) { g.beginPath(); g.arc(W * x, H * y, W * r, 0, 7); g.fill(); }
      g.fillStyle = '#1d1712'; g.beginPath(); g.arc(W / 2, H * 0.055, W * 0.022, 0, 7); g.fill(); // the nail
      g.textAlign = 'center';
      const write = (text, size, y, ink = '#241a14') => { g.fillStyle = ink; g.font = `bold ${Math.round(H * size)}px "Segoe Print", "Comic Sans MS", cursive`; g.fillText(text, W / 2, H * y, W * 0.9); };
      write('ONE FISH A DAY', 0.105, 0.19, '#5e130c');
      write('from the first day on,', 0.08, 0.3);
      write('before midnight.', 0.08, 0.39);
      write('Lay it on the tray, pull', 0.08, 0.53);
      write('the rope till it is taken.', 0.08, 0.62);
      write('IF NOT, GET OUT', 0.1, 0.82, '#5e130c');
    }, { px: 340 });
    paper.position.set(AT.x + (MAST.x[0] + MAST.x[1]) / 2 - 0.005, AT.y + 1.13, AT.z + MAST.z[1] + 0.004);
    paper.rotation.z = 0.04;
    this.level.group.add(paper);
  }

  /** The model has arrived. What's of it in the attic goes with that. */
  _dress(root, parts) {
    root.position.copy(AT);
    this.level.group.add(root);
    root.updateMatrixWorld(true);
    for (const name of ['Hangers', 'SheaveA', 'SheaveB']) this.level.attic.group.attach(parts[name]);
    this.parts = parts;
    this._place();
  }

  // ---------- the ropes ----------

  /**
   * One mesh for all of it: from the ring up to the sheaves, over those and down through the ceiling, once
   * round the wheel, down the strand you pull at, and to the coil on the floor.
   */
  _ropes() {
    const path = [], { x, side } = ROPE, z = -side;
    const arc = ({ x: cx, y: cy, r }, a, b, n, at = () => z) => { for (let i = 0; i <= n; i++) { const t = a + (b - a) * i / n; path.push([cx + r * cos(t), cy + r * sin(t), at(i / n), 'up']); } };
    arc(SHEAVES[0], PI, PI / 2, 4);
    arc(SHEAVES[1], PI / 2, 0, 4);
    arc(WHEEL, 0, -2 * PI, 12, (k) => -side + 2 * side * k);
    this.strand = path.length;
    for (let i = 1; i <= 12; i++) path.push([x, WHEEL.y + (0.04 - WHEEL.y) * i / 12, side, 'hangs']);
    // The coil, two turns and a bit, over itself.
    const turns = 30;
    for (let i = 1; i <= turns; i++) {
      const t = 0.9 + i / turns * 2.35 * 2 * PI, r = 0.13 + 0.045 * sin(i * 0.61) + 0.03 * i / turns, on = i > turns * 0.43 ? 0.024 : 0;
      path.push([x + 0.1 + r * cos(t) * 1.05, 0.013 + on * min(1, (i / turns - 0.43) * 9), 0.05 + r * sin(t), 'lies']);
    }
    // And the end that's tied to the ring: a knot, and up it goes.
    this.path = path;
    this.lengths = [0];
    for (let i = 1; i < path.length; i++) this.lengths.push(this.lengths[i - 1] + apart(path[i], path[i - 1]));
    this.lead = [[0.03, -0.045, 0.012], [-0.028, -0.02, 0.012], [0.024, 0.004, -0.012], [-0.018, 0.026, 0.006], [0, 0.05, 0], [0, 1, 0]];
    const { sides } = ROPE, rows = path.length + this.lead.length, index = [], ring = sides + 1;
    for (let i = 0; i < rows - 1; i++) {
      if (i === path.length - 1) continue; // (from the end of the coil to the knot there's no rope)
      for (let j = 0; j < sides; j++) { const a = i * ring + j, b = a + ring; index.push(a, b, a + 1, a + 1, b, b + 1); }
    }
    const g = this.rope = new THREE.BufferGeometry(), n = rows * ring;
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3]]) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * size), size));
    g.setIndex(index);
    g.attributes.color.array.fill(0.62);
    for (const name of ['position', 'normal', 'uv']) g.attributes[name].setUsage(THREE.DynamicDrawUsage);
    const mesh = new THREE.Mesh(g, PS1.material({ map: tex('lake/Rope', 1, 1, 'Bark'), vertexColors: true }));
    mesh.position.copy(AT);
    mesh.frustumCulled = false;
    this.level.group.add(mesh);
    this._strand(0, path.length);
    this._lead();
    this.drawn = { open: 0, pulled: 0, still: false };
  }

  /** The rings of points round the rope where it runs through these: from one row of the mesh on. */
  _round(row, points, along) {
    const { position, normal, uv } = this.rope.attributes, { sides, thick, period } = ROPE;
    points.forEach((p, i) => {
      const a = points[max(0, i - 1)], b = points[min(points.length - 1, i + 1)];
      _v.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      // Two ways across it: one more or less towards +Z, which it never runs along for long.
      const nz = 1 - _v.z * _v.z > 0.05 ? _w.set(0, 0, 1) : _w.set(1, 0, 0);
      nz.addScaledVector(_v, -nz.dot(_v)).normalize();
      const nx = _v.cross(nz);
      for (let j = 0; j <= sides; j++) {
        const t = j / sides * 2 * PI, c = cos(t), s = sin(t), k = (row + i) * (sides + 1) + j;
        const x = nx.x * c + nz.x * s, y = nx.y * c + nz.y * s, z = nx.z * c + nz.z * s;
        position.setXYZ(k, p[0] + x * thick, p[1] + y * thick, p[2] + z * thick);
        normal.setXYZ(k, x, y, z);
        uv.setXY(k, j / sides * 0.6, along[i] / period);
      }
    });
    position.needsUpdate = normal.needsUpdate = uv.needsUpdate = true;
  }

  /** The long piece, from its row `a` to before `b`: where it is, and how far the rope has run along there. */
  _strand(a, b) {
    const { path } = this;
    const points = path.slice(a, b).map((p) => (p[3] === 'hangs' ? this._bent(p) : p));
    this._round(a, points, points.map((_, i) => this.lengths[a + i] - this.pulled * clamp(1 - (a + i - this.strand - 11) / FED, 0, 1)));
  }

  /** Where a bit of the strand is: it goes through the hands that have hold of it, and swings when they've let go. */
  _bent([x, y, z]) {
    const top = WHEEL.y, low = 0.04, { bends, sway } = this, k = sin(PI * (top - y) / (top - low));
    let dx = sway.x * k, dz = sway.z * k;
    if (bends.length) {
      const i = bends.findIndex((b) => b[0] <= y), over = i < 0 ? bends.at(-1) : i ? bends[i - 1] : [top, 0, 0], under = i < 0 ? [low, 0, 0] : bends[i];
      const f = over[0] - under[0] < 1e-4 ? 0 : clamp((over[0] - y) / (over[0] - under[0]), 0, 1);
      dx = over[1] + (under[1] - over[1]) * f;
      dz = over[2] + (under[2] - over[2]) * f;
    }
    return [x + dx, y, z + dz];
  }

  /** The piece from the tray's ring up to the first sheave. */
  _lead() {
    const y = TOP + this.open + TRAY.ring + 0.03, { x: sx, y: sy } = SHEAVES[0], top = sy;
    const points = this.lead.map(([x, dy, z], i) => (i === this.lead.length - 1 ? [sx - SHEAVES[0].r, top, -ROPE.side] : [x + this.swings.x, y + dy, z + this.swings.z]));
    let far = 0;
    this._round(this.path.length, points, points.map((p, i) => (i ? far += apart(p, points[i - 1]) : 0)));
  }

  // ---------- hands ----------

  /** How far from the strand this is, and is it somewhere you could take hold of it? */
  _off(p) { return p.y - AT.y > HOLDS[0] && p.y - AT.y < HOLDS[1] ? hypot(p.x - AT.x - ROPE.x, p.z - AT.z - ROPE.side) : Infinity; }

  /** Squeezing grip by the rope: take hold of it. */
  take(h) {
    if (this.taken !== null || this._off(h.position) > REACH) return false;
    h.fixture = { part: this, from: h.position.y, open: this.open };
    return true;
  }

  /** Let go of: it swings from where that hand had it. */
  letGo(h) {
    const [x, z] = [h.position.x - AT.x - ROPE.x, h.position.z - AT.z - ROPE.side], k = min(1, 0.3 / max(1e-3, hypot(x, z)));
    if (this._mine().length <= 1) Object.assign(this.sway, { x: x * k, z: z * k, vx: 0, vz: 0 });
  }

  _mine() { return this.level.ctx.player.hands.filter((h) => h.fixture?.part === this); }

  /** (The rope goes to your hand, not your hand to the rope.) */
  showHand() {}

  /** On a keyboard: F by the rope starts pulling, and again stops it. */
  use(from) {
    if (this.taken !== null || hypot(from.x - this.middle.x, from.z - this.middle.z) > KEYS.reach || from.y > H) return false;
    const to = _v.copy(this.middle).sub(from).setY(0).normalize(), { x, z } = this.level.ctx.player.headDir;
    if (!this.auto && to.x * x + to.z * z < 0.5 * hypot(x, z)) return false; // (you're looking at something else)
    this.auto = !this.auto;
    return true;
  }

  // ---------- a fish on the tray ----------

  /** The tray's underside just now, from the floor. */
  get high() { return TOP + this.open; }

  /** Is this right over the tray, and no higher than that? */
  _over(at, high) {
    const p = _v.copy(at).sub(AT);
    return abs(p.x) < STONE[2][0] && abs(p.z) < STONE[2][1] + 0.03 && p.y > TOP - 0.06 && p.y < TOP + high;
  }

  _lay(fish, mine) {
    const { ctx } = this.level, over = this._over(fish.object.position, 0.45);
    const { headPos, headDir } = ctx.player, keys = mine && !ctx.renderer?.xr?.isPresenting && headPos.distanceTo(AT) < 1.9 && _w.copy(AT).setY(AT.y + TOP).sub(headPos).normalize().dot(headDir) > 0.6;
    if (this.load || this.taken !== null || this.open > 0.02 || !(over || keys)) return false;
    const nose = _w.set(0, 0, -1).applyQuaternion(fish.object.quaternion).z;
    fish.layAt(_v.set(AT.x, AT.y + TOP + TRAY.floor, AT.z), nose > 0 ? PI : 0);
    this.load = fish;
    this.loaded = this.time;
    this.own = mine;
    return true;
  }

  /** One that comes down on it by itself, thrown or dropped from higher up, is on it too (the host's game). */
  _catches() {
    if (this.level.mirror || this.load || this.open > 0 || this.taken !== null) return;
    const f = this.level.fish.all.find((x) => x.caught && !x.heldBy && !x.place && this._over(x.object.position, 0.2));
    if (f && this._lay(f, false)) f.place = this.tray;
  }

  /** It goes where the tray goes, on everybody's game. (Called once more just before it's drawn: a guest has it from the host, a moment late.) */
  carries() {
    const { load } = this;
    if (!load) return;
    if (load.heldBy || !load.caught) { this.load = null; return; }
    load.object.position.set(AT.x + this.swings.x, AT.y + this.high + TRAY.floor + load.restHeight, AT.z + this.swings.z);
  }

  /** What lay on the tray or against it, but for the fish: off it goes when that lifts off. */
  _spill() {
    if (this.level.mirror) return;
    for (const it of this.level.items) {
      const p = _v.copy(it.object.position).sub(AT);
      if (it !== this.load && it.resting && !it.heldBy && !it.slot && it.object.visible && abs(p.x) < 0.45 && abs(p.z) < 0.6 && p.y > TOP && p.y < TOP + 0.3) it.resting = false;
    }
  }

  // ---------- every frame ----------

  /** others: how high somebody else has it just now, on their headset (null: nobody has hold of it). */
  update(dt, others = null) {
    this.time += dt;
    const was = this.open;
    if (this.taken !== null) this._snatched(dt); else this._hauled(dt, others);
    if (was === 0 && this.open > 0) this._spill();
    this._catches();
    this.stands.enabled = this.open === 0;
    this._run(was, dt);
    this._swing(dt);
    this._place();
    this.carries();
    this._hint();
  }

  /** The rope in your hands, or in somebody else's, or in nobody's. */
  _hauled(dt, others) {
    const { player } = this.level.ctx, mine = this._mine(), far = (h) => h.fixture.open + (h.fixture.from - h.position.y) * GEAR;
    for (const h of mine) if (hypot(h.position.x - AT.x - ROPE.x, h.position.z - AT.z - ROPE.side) > SLIPS) this.level.releaseFixture(h);
    const held = this._mine();
    if (this.auto && (player.watching || hypot(player.headPos.x - this.middle.x, player.headPos.z - this.middle.z) > KEYS.reach + 0.4)) this.auto = false;
    if (held.length || this.auto) {
      this.moved = this.touched = this.time;
      this.own ||= !!this.load;
      this.sinks = 0;
      const want = max(...held.map(far), this.auto ? this.open + KEYS.speed * dt : -Infinity, others ?? -Infinity);
      this.open = clamp(this.open + clamp(want - this.open, -SINKS * dt, FAST * dt), 0, LIFTS);
      // A hand going up along it while something else has it, or pulling on when it's as high as it goes, slides.
      for (const h of held) if (far(h) < want - 1e-6 || far(h) > LIFTS) Object.assign(h.fixture, { from: h.position.y, open: this.open });
    } else if (others !== null) {
      this.touched = this.time;
      this.sinks = 0;
      this.open += (min(others, LIFTS) - this.open) * (1 - exp(-16 * dt));
    } else if (this.open > 0 && this.time - this.touched > SLACK) {
      this.sinks = min(SLOW, this.sinks + 0.5 * dt);
      this.open = max(0, this.open - this.sinks * dt);
    }
    // High enough, with a fish on it: is there somebody who'd like that?
    if (!this.level.mirror && this.load && this.open > TAKEN && this.level.spiders.takes) this.snatch();
  }

  /** It's taken. at: how long ago already (on a guest's game, which has it from the host). */
  snatch(at = 0) {
    if (this.taken !== null) return;
    const { player, sfx } = this.level.ctx;
    this.taken = at;
    this.from = this.open;
    if (!this.level.mirror) this.level.spiders.fed = true; // (they have it: if it's midnight before it's all gone, that counts)
    if (this.own) learned('feed');
    this.own = false;
    this.auto = false;
    for (const h of this._mine()) { this.level.releaseFixture(h); player.buzz(h, 1, 180); }
    sfx.play('rope_run', this._wheel(), { volume: 0.6, rate: 1.5 });
  }

  /** What it does then, second by second. */
  _snatched(dt) {
    const { level } = this, { sfx } = level.ctx, { hatch } = level.attic, was = this.taken, t = this.taken += dt, passes = (at) => was < at && t >= at;
    const { up, eaten, tugs, opens, falls, over } = SNATCH;
    if (t < up) this.open = this.from + (GONE - this.from) * (t / up) ** 1.6;
    else if (t < falls) this.open = GONE - tugs.reduce((sum, at) => sum + (t > at && t < at + 0.16 ? 0.07 * sin(PI * (t - at) / 0.16) : 0), 0);
    else if (t < LANDS) this.open = max(0, GONE - G / 2 * (t - falls) ** 2);
    else this.open = max(0, HOPS * (t - LANDS) - G / 2 * (t - LANDS) ** 2);
    if (this.load && !level.mirror && t > eaten) level.spiders.eats(this.load);
    if (tugs.some(passes)) {
      sfx.play('rope_pull', this._wheel(), { volume: 0.5, rate: 1.1 });
      this.sway.vx += 0.5 * (Math.random() - 0.5);
      this.sway.vz += 0.35;
    }
    if (passes(opens)) hatch.fling();
    if (passes(falls)) sfx.play('rope_run', this._wheel(), { volume: 1.1 });
    if (passes(LANDS)) {
      sfx.play('tray_fall', _v.set(AT.x, AT.y + TOP, AT.z).clone(), { volume: 1.2 });
      this.sway.vx += 0.8;
      this.sway.vz -= 0.5;
    }
    if (t < over) return;
    this.taken = null;
    this.open = 0;
    this.moved = -9;
    this.touched = this.time;
    hatch.shuts = true;
  }

  /** The middle of the wheel: where it's heard. */
  _wheel() { return new THREE.Vector3(AT.x + WHEEL.x, AT.y + WHEEL.y, AT.z); }

  /** What you feel and hear of the rope running. */
  _run(was, dt) {
    const by = (this.open - was) / GEAR, before = this.pulled;
    this.pulled += by;
    if (this.taken !== null || !by) return;
    const { player, sfx } = this.level.ctx, step = (n) => floor(this.pulled / n) !== floor(before / n), fast = min(1, abs(by) / dt / 1.2);
    if (step(0.12)) for (const h of this._mine()) player.buzz(h, 0.12 + 0.25 * fast, 18);
    if (step(0.34)) sfx.play('rope_pull', this._wheel(), { volume: 0.3 + 0.5 * fast, rate: 0.92 + 0.16 * Math.random() });
    if (this.open === 0) sfx.play('tray_down', _v.set(AT.x, AT.y + TOP, AT.z).clone(), { volume: 0.25 + 0.4 * fast });
    if (this.open === LIFTS) for (const h of this._mine()) player.buzz(h, 0.7, 60); // that's as far as it goes
  }

  /** The strand and the tray hanging on theirs swing a little, and come to rest. */
  _swing(dt) {
    const { sway: s } = this, held = this._mine(), hangs = clamp(min(this.open * 3, (1.85 - this.open) * 4), 0, 1);
    this.bends = held.map((h) => {
      const x = h.position.x - AT.x - ROPE.x, z = h.position.z - AT.z - ROPE.side;
      return [clamp(h.position.y - AT.y, HOLDS[0], HOLDS[1]), x, z];
    }).sort((a, b) => b[0] - a[0]);
    const spring = (o, k, damp) => { for (const a of ['x', 'z']) { o[`v${a}`] += (-k * o[a] - damp * o[`v${a}`]) * dt; o[a] += o[`v${a}`] * dt; } };
    if (held.length) s.x = s.z = s.vx = s.vz = 0; else spring(s, 42, 1.7);
    // (Not on the stone, nor once it's on its way through the trapdoor: that's hardly wider.)
    const w = this.swings;
    if (!hangs || this.taken !== null) { w.x = w.z = w.vx = w.vz = 0; return; }
    const pull = held.length ? this.bends[0] : null;
    w.vx += (pull ? clamp(pull[1], -0.2, 0.2) * 0.35 : 0) * dt + 0.02 * dt * sin(this.time * 1.7);
    spring(w, 14, 1.1);
    w.x = clamp(w.x, -0.02, 0.02) * hangs;
    w.z = clamp(w.z, -0.02, 0.02) * hangs;
  }

  /** Everything of it to where it is now. */
  _place() {
    const { parts, drawn, sway } = this, moving = this.open !== drawn.open || this.pulled !== drawn.pulled;
    const swinging = this.bends.length > 0 || hypot(sway.x, sway.z) + hypot(sway.vx, sway.vz) * 0.1 > 5e-4;
    if (parts && (moving || !drawn.dressed)) {
      parts.Wheel.rotation.z = -this.pulled / WHEEL.r;
      parts.SheaveA.rotation.z = parts.SheaveB.rotation.z = -this.pulled / SHEAVES[0].r;
      drawn.dressed = true;
    }
    if (parts) parts.Tray.position.set(this.swings.x, this.high, this.swings.z);
    if (moving || this.open > 0 || !drawn.still) this._lead();
    if (moving) this._strand(0, this.strand + 12 + FED);
    else if (swinging || !drawn.still) this._strand(this.strand, this.strand + 12);
    drawn.open = this.open;
    drawn.pulled = this.pulled;
    drawn.still = !moving && !swinging && this.open === 0;
  }

  /** How far open the trapdoor is held by what's on the rope. */
  get leans() { return this.open > 1.75 && this.open < 2.95 ? leansAt(this.open) : 0; }

  /** A note by the rope while you have an empty hand near it, or one by the tray while there's a fish in it. */
  _hint() {
    const { player, renderer } = this.level.ctx, show = renderer?.xr?.isPresenting && !player.watching && this.taken === null;
    const empty = show ? player.hands.find((h) => !h.held && !h.fixture && this._off(h.position) < NEAR) : null;
    const fish = show && !empty && !this.load && this.open === 0 ? player.hands.find((h) => h.held?.kind === 'fish' && h.position.distanceTo(_v.set(AT.x, AT.y + TOP, AT.z)) < 0.7) : null;
    this.label.visible = !!(empty || fish);
    if (!this.label.visible) return;
    const text = fish ? 'Lay the fish on the tray' : 'Grip the rope and pull it down';
    if (text !== this.says) this.label.set([this.says = text]);
    if (fish) this.label.position.set(AT.x, AT.y + TOP + 0.3, AT.z); else this.label.position.set(this.middle.x, clamp(empty.position.y + 0.17, 0.4, AT.y + HOLDS[1]), this.middle.z + 0.06);
    this.label.rotation.y = atan2(player.headPos.x - this.label.position.x, player.headPos.z - this.label.position.z);
  }

  // ---------- the others ----------

  /** How high you have it, for them to see (null: you haven't got hold of the rope). */
  get mine() { return this.taken === null && this.time - this.moved < SLACK ? this.open : null; }

  /** What it is in the host's game: heeded only once it has been left alone here a while (it's for whoever joins later). */
  settle(open) { if (this.taken === null && this.time - this.touched > 2 && abs(open - this.open) > 0.15) this.open = clamp(open, 0, LIFTS); }

  /** The rest of it, as the host tells the others: which fish is on it (an item's number, or -1), and how long ago it was taken (-1: it wasn't), in thousandths of a second. */
  get told() { return [this.load ? this.level.items.indexOf(this.load) : -1, this.taken === null ? -1 : Math.round(this.taken * 1000)]; }

  /** ...and what a guest makes of that. (What you've only just laid on it the host may not know of yet.) */
  hears([fish, ms]) {
    if (this.time - this.loaded > 1) this.load = this.level.items[fish] ?? null;
    if (ms >= 0 && this.taken === null && ms < SNATCH.falls * 1000) this.snatch(ms / 1000);
  }
}
