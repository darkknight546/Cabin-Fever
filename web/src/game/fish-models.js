// What the fish out of the lake look like, and how they move: their models (made by source/lake/fish in the
// project's files), one body for each one that's been caught.
//
// Every one of them has somebody in it. So a body gasps, writhes and slaps about, less and less, like any fish out
// of water; but its eyes go on following you when the rest of it has long given up, and so does whoever is inside.
//
// It's all done in the vertex shader. Each point says how much it goes with every movement (aBend: breath, jaw, how
// loose it is, and a mark: 1, 0.9, 0.8, 0.7 for its eyes, up to 0.5 for what somebody inside pushes about), and
// FishBody works out how far each of those is, once a frame.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { loadShape } from '../levels/forest.js';

const { sin, cos, abs, min, max, exp, hypot, random } = Math;
const clamp = (x, a, b) => min(b, max(a, x)), lerp = (a, b, t) => a + (b - a) * t, rand = (a, b) => a + (b - a) * random();
const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

/**
 * What has to be known about each model, in metres in its own space: nose towards -Z, back +Y, its middle at the
 * origin.
 *   picture        [wide, high] in pixels
 *   body           [middle, half its size], without fins (and without what hangs off it)
 *   mouth          where a hook goes in
 *   hinge, jaw     what its lower jaw turns about, and how far: [shut, wide open], in radians
 *   sings          one with many mouths: how far their lower lips drop (metres)
 *   breath         how far its sides go in and out
 *   eyes           [[where, which way it looks, its up], ...]; the first two are the fish's, the others somebody else's
 *   shut, span     in the picture: from an eye to its shut lid, and how far an eye can look aside
 *   up             the side of it that's meant to be seen, when it's laid down somewhere (null: either)
 *   hung           on a hook: how far its nose tips forward to you, and how far it's turned about that (radians)
 */
export const MODELS = {
  mourner: {
    picture: [512, 384], body: [[0, -0.018, -0.03], [0.066, 0.112, 0.232]], mouth: [0, -0.053, -0.239], hinge: [0, -0.038, -0.177], jaw: [0.1, -0.2], breath: 0.006, up: null, hung: [0.75, 0],
    eyes: [[[0.034, 0.014, -0.212], [0.697, 0.114, -0.708], [-0.028, 0.991, 0.133]], [[-0.034, 0.014, -0.212], [-0.697, 0.114, -0.708], [0.028, 0.991, 0.133]]],
    shut: [-0.06836, 0], span: [0.01367, 0.01823],
  },
  gullet: {
    picture: [512, 384], body: [[0, 0, -0.03], [0.072, 0.112, 0.248]], mouth: [0, 0.041, -0.264], hinge: [0, -0.011, -0.079], jaw: [0.42, -0.06], breath: 0.007, up: null, hung: [0.85, 0.25],
    eyes: [[[0.054, 0.069, -0.171], [0.9, 0.12, -0.42], [-0.109, 0.993, 0.051]], [[-0.054, 0.069, -0.171], [-0.9, 0.12, -0.42], [0.109, 0.993, 0.051]],
      [[0.015, -0.006, -0.095], [0.06, -0.017, -0.998], [0, 1, -0.017]], [[-0.015, -0.006, -0.095], [-0.06, -0.017, -0.998], [0, 1, -0.017]]],
    shut: [-0.06836, 0], span: [0.01367, 0.01823],
  },
  veil: {
    picture: [512, 512], body: [[0, 0, -0.08], [0.205, 0.056, 0.255]], mouth: [-0.025, -0.027, -0.055], hinge: [0, 0.044, -0.099], jaw: [0.08, -0.14], breath: 0, up: [0, -1, 0], hung: [0.1, 0],
    eyes: [[[0.038, -0.004, -0.142], [0.05, -0.997, 0.052], [0, -0.052, -0.999]], [[-0.038, -0.004, -0.142], [-0.05, -0.997, 0.052], [0, -0.052, -0.999]]],
    shut: [-0.06836, 0], span: [0.01367, 0.01367],
  },
  wick: {
    picture: [448, 384], body: [[0, -0.011, -0.012], [0.09, 0.108, 0.13]], mouth: [0, 0.019, -0.106], hinge: [0, -0.009, -0.044], jaw: [0.26, -0.1], breath: 0.007, up: null, hung: [0.8, 0.45],
    eyes: [[[0.058, 0.031, -0.068], [0.704, 0.059, -0.708], [-0.041, 0.998, 0.042]], [[-0.058, 0.031, -0.068], [-0.704, 0.059, -0.708], [0.041, 0.998, 0.042]]],
    shut: [-0.07812, 0], span: [0.01562, 0.01823],
    bait: [[0, 0.086, -0.167], 0.027], // what it hangs from, and how far below that its middle is
  },
  choir: { picture: [512, 320], body: [[0, 0.003, -0.026], [0.056, 0.05, 0.36]], mouth: [0.007, -0.011, -0.383], sings: 0.011, breath: 0, up: null, hung: [0.3, 1.2], eyes: [] },
  vessel: {
    picture: [448, 320], body: [[-0.008, -0.007, -0.027], [0.068, 0.086, 0.142]], mouth: [0, -0.005, -0.165], breath: 0.005, up: [-1, 0, 0], hung: [0.35, 1.45],
    eyes: [[[0.029, 0.015, -0.132], [0.882, 0.1, -0.461], [-0.089, 0.995, 0.046]], [[-0.029, 0.015, -0.132], [-0.882, 0.1, -0.461], [0.089, 0.995, 0.046]]],
    shut: [-0.07812, 0], span: [0.01562, 0.02187],
  },
};

const VERTEX = [/* glsl */`
attribute vec4 aBend;
uniform float uTime;
uniform vec3 uHinge;
uniform vec4 uMove;      // its jaw (radians), its breath (metres), and how far it's bent to the side and upwards (1 / metres)
uniform vec4 uLoose;     // how far what's loose is swept to the side and up (metres), and where in that it is; how far its mouths are open (metres)
uniform vec2 uWave;      // how far it writhes (metres), and where in that it is
uniform vec4 uPush;      // where whoever is inside goes (metres), and how far they push its sides out
uniform vec3 uPivot;     // what hangs from it hangs from here...
uniform mat3 uSwing;     // ...this way
uniform vec3 uGaze[ 4 ]; // each of its eyes: how far to its right it looks, how far up (-1 to 1), and whether it's shut
uniform vec2 uSpan;
uniform vec2 uShut;
uniform vec2 uGlow;      // how bright what hangs from it is, and its eyes
varying float vGlow;
void bend( inout vec3 p, inout vec3 n, float k, vec3 side ) {
  // About an arc: its middle stays where it is, its tail goes all the way, its head not quite.
  k *= p.z > 0.0 ? 1.0 : 0.55;
  if ( abs( k ) < 0.01 ) return;
  float b = k * p.z, c = cos( b ), s = sin( b ), across = dot( p, side ), up = dot( n, side );
  p.z = s / k - across * s;
  p += side * ( ( 1.0 - c ) / k + across * c - across );
  n += side * ( up * c + n.z * s - up );
  n.z = n.z * c - up * s;
}
`, /* glsl */`
{
  vec3 p = transformed, n = normal;
  float mark = aBend.w, push = mark > 0.6 ? 0.0 : mark * 2.0;
  vGlow = push * uGlow.x;
  if ( mark > 0.6 ) {
    int eye = int( ( 1.0 - mark ) * 10.0 + 0.5 );
    vec3 gaze = uGaze[ eye ];
    #ifdef USE_MAP
    vMapUv += gaze.z > 0.5 ? uShut : vec2( - gaze.x, gaze.y ) * uSpan;
    #endif
    push = eye > 1 ? 1.0 : 0.0; // (whoever's inside takes their eyes along)
    vGlow = gaze.z > 0.5 ? 0.0 : uGlow.y;
  }
  else if ( uGlow.x > 0.0 ) {
    vec3 q = p - uPivot;
    q.x += 0.05 * q.y * sin( uTime * 7.0 + p.x * 160.0 ) * step( q.y, -0.03 ); // it kicks
    p = mix( p, uPivot + uSwing * q, push );
  }
  p += push * ( uPush.xyz + vec3( sign( p.x ) * uPush.w * ( 0.62 + 0.38 * sin( uTime * 1.9 + p.z * 24.0 + p.y * 9.0 ) ), 0.0, 0.0 ) );
  float a = uMove.x * aBend.y, c = cos( a ), s = sin( a );
  vec2 q = p.yz - uHinge.yz;
  p.yz = uHinge.yz + vec2( q.x * c - q.y * s, q.x * s + q.y * c );
  p.y -= uLoose.w * aBend.y * ( 0.2 + 0.8 * sin( uTime * 2.3 + p.z * 13.0 + sign( p.x ) * 1.4 ) );
  p += normal * uMove.y * aBend.x;
  p.x += aBend.z * uLoose.x * sin( uLoose.z + p.z * 22.0 + p.y * 15.0 ) + uWave.x * sin( p.z * 8.0 - uWave.y ) * ( 0.35 + smoothstep( - 0.35, 0.3, p.z ) );
  p.y += aBend.z * uLoose.y * sin( uLoose.z * 0.4 - abs( p.x ) * 9.0 + p.z * 4.0 );
  bend( p, n, uMove.z, vec3( 1.0, 0.0, 0.0 ) );
  bend( p, n, uMove.w, vec3( 0.0, 1.0, 0.0 ) );
  transformed = p;
  vNormal = normalize( normalMatrix * n );
}`];
const FRAGMENT = ['varying float vGlow;\n', 'totalEmissiveRadiance += diffuseColor.rgb * vGlow;\n'];

const pictures = {}, shapes = {};
const inside = (fn) => typeof document === 'undefined' ? null : fn(); // (there's nothing to see in a test)
function picture(kind) {
  return pictures[kind] ||= inside(() => {
    const t = PS1.texture(new THREE.TextureLoader().load(`assets/textures/lake/fish/${kind[0].toUpperCase()}${kind.slice(1)}.png`));
    t.flipY = false; // glTF UVs
    return t;
  });
}
function shape(kind, done) {
  if (shapes[kind]) { done(shapes[kind]); return; }
  loadShape(`fish_${kind}`, (geo) => {
    if (!shapes[kind]) {
      const g = shapes[kind] = geo.clone();
      g.setAttribute('aBend', g.getAttribute('_bend'));
      g.deleteAttribute('_bend');
      g.computeBoundingSphere();
      g.boundingSphere.radius *= 1.25; // it moves
    }
    done(shapes[kind]);
  });
}
/** Have them all ready, before the first one comes out of the water. */
export function fetchFish() { for (const kind of Object.keys(MODELS)) inside(() => { picture(kind); shape(kind, () => {}); }); }

let glow = null;
/** The light round what hangs from the Wick. */
function halo() {
  return glow ||= inside(() => {
    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = c.height = 64;
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,232,170,0.75)'); r.addColorStop(0.18, 'rgba(255,205,125,0.34)'); r.addColorStop(0.5, 'rgba(255,170,80,0.08)'); r.addColorStop(1, 'rgba(255,150,60,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
}

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3(), _q = new THREE.Quaternion(), _p = new THREE.Quaternion(), _m = new THREE.Matrix4(), _c = new THREE.Color();
const DOWN = new THREE.Vector3(0, -1, 0);
const vec = (a) => new THREE.Vector3(...a);

export class FishBody {
  /** kind: which of MODELS. scale: how big, for one of those. tone: 0 to 1, how pale it is and what sort of water it's from. */
  constructor(kind, scale = 1, tone = 0.5) {
    const m = this.model = MODELS[kind];
    this.kind = kind;
    this.scale = scale;
    this.object = new THREE.Group();
    this.object.name = `fish:${kind}`;
    this.object.scale.setScalar(scale);
    this.eyes = m.eyes.map(([at, look, up]) => ({ at: vec(at), look: vec(look), up: vec(up), right: vec(up).cross(vec(look)).normalize(), x: 0, y: 0, dart: 0, dx: 0, dy: 0, blink: rand(0.5, 6), shut: 0 }));
    this.gaze = [0, 1, 2, 3].map(() => new THREE.Vector3());
    this.u = {
      uHinge: { value: vec(m.hinge || [0, 0, 0]) }, uMove: { value: new THREE.Vector4(0, 0, 0, 0) }, uLoose: { value: new THREE.Vector4(0, 0, 0, 0) }, uWave: { value: new THREE.Vector2() }, uPush: { value: new THREE.Vector4(0, 0, 0, 0) },
      uPivot: { value: vec(m.bait?.[0] || [0, 0, 0]) }, uSwing: { value: new THREE.Matrix3() }, uGaze: { value: this.gaze }, uSpan: { value: new THREE.Vector2(...(m.span || [0, 0])) }, uShut: { value: new THREE.Vector2(...(m.shut || [0, 0])) },
      uGlow: { value: new THREE.Vector2(0, 0.1) },
    };
    this.material = PS1.material({
      map: picture(kind), vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.5, color: _c.setHSL(lerp(0.12, 0.3, (tone * 7) % 1), 0.10, lerp(0.70, 0.93, tone)),
      more: { key: 'fish', uniforms: this.u, vertex: VERTEX, fragment: FRAGMENT },
    });
    this.time = rand(0, 50);
    this.gasp = random();       // where in a gasp it is (0 to 1), and how far its mouth is open
    this.open = 0;
    this.slaps = [];            // the ones it's in the middle of: { t, hard, side }
    this.lift = 0;              // how far off the ground that has it (metres, straight up)
    this.droop = 0;             // how far its tail hangs down, on a hook (1 / metres)
    this.near = 0;              // how near whoever's inside has come, to see you
    this.shove = 0; this.next = rand(1, 5);
    this.snap = 0;
    this.hang = DOWN.clone(); this.swing = new THREE.Vector3(); this.was = null; // the way its bait hangs, how fast that changes, and where it was
    inside(() => shape(kind, (geo) => {
      if (this.gone) return;
      this.mesh = new THREE.Mesh(geo, this.material);
      this.object.add(this.mesh);
    }));
    if (m.bait && halo()) {
      this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      this.halo.renderOrder = 4;
      this.object.add(this.halo);
    }
  }

  /** Can you see it just now? (Not in a freezer that's shut.) */
  get visible() { return this.object.visible; }
  set visible(on) { this.object.visible = on; }

  /** A jerk that goes right through it. hard: 1 is as hard as it can. */
  flop(hard = 1) {
    if (this.slaps.length < 4) this.slaps.push({ t: 0, hard, side: random() < 0.5 ? -1 : 1, beat: rand(23, 31) });
  }

  /**
   * Every frame that you're near enough to see it.
   * o: what it's in (its position and quaternion are the fish's). life: 1 when it has just come out of the water, going
   * down to 0. eye, dir: your head. on: 'ground', 'hand', 'line' or 'place'.
   */
  update(dt, { o, life, eye, dir, on }) {
    const { u, model: m, eyes } = this, inv = _q.copy(o.quaternion).invert();
    this.time += dt;
    const t = this.time, flat = !!m.up && m.up[1] !== 0;

    // Gasping: quick at first, and then as if it had only just remembered to.
    const pace = lerp(0.3, 1.35, life) * (on === 'place' ? 0.6 : 1);
    this.gasp = (this.gasp + dt * pace) % 1;
    const g = this.gasp < 0.32 ? ease(this.gasp / 0.32) : 1 - ease((this.gasp - 0.32) / 0.68), wide = 0.35 + 0.65 * life;
    this.open += (g * wide - this.open) * min(1, dt * 14);

    // Slapping about. What comes of all the slaps together is an arc, one way and the other.
    let arc = 0;
    for (const s of this.slaps) { s.t += dt; arc += s.side * s.hard * sin(s.t * s.beat) * exp(-s.t * 3.4); }
    this.slaps = this.slaps.filter((s) => s.t < 1.3);
    const half = m.body[1][2], most = (this.kind === 'choir' ? 1.7 : flat ? 0.8 : 1.15) / half; // radians, from its middle to its tail, over metres
    const writhe = (on === 'place' ? 0.05 : 0.12) * (0.25 + life) * sin(t * (0.9 + life) + sin(t * 0.37) * 2);
    const k = clamp(arc + writhe, -1.25, 1.25) * most;
    this.droop += ((on === 'line' && !m.sings ? m.hung[0] * 1.15 / half : 0) - this.droop) * min(1, dt * 5);
    u.uMove.value.z = flat ? k * 0.12 : k;
    u.uMove.value.w = (flat ? k : 0) - this.droop;
    // On the ground it can't bend down into it: then it's its middle that comes up.
    const up = _v.set(flat ? 0 : 1, flat ? 1 : 0, 0).applyQuaternion(o.quaternion).y, sag = max(0, -k * up) * half * half * 0.5 * abs(up) * this.scale;
    this.lift += ((on === 'ground' ? sag + max(0, abs(arc) - 0.35) * 0.07 : 0) - this.lift) * min(1, dt * 24);
    this.object.position.set(0, this.lift, 0).applyQuaternion(inv);

    u.uWave.value.set((this.kind === 'choir' ? 0.022 : 0.004) * (0.3 + life + abs(arc)), t * (1.6 + 3 * life));
    const sweep = 0.3 + 0.7 * life + abs(arc) * 1.6;
    u.uLoose.value.set(flat ? 0.004 : 0.011 * sweep, flat ? 0.03 * sweep : 0, t * (4 + 5 * life), m.sings ? m.sings * (0.35 + 0.65 * life) : 0);
    u.uMove.value.y = m.breath * (this.open - 0.35);

    // You: where your head is, for a fish.
    const at = _u.copy(eye).sub(o.position).applyQuaternion(inv).divideScalar(this.scale), mouth = _w.set(...m.mouth), off = hypot(at.x - mouth.x, at.y - mouth.y, at.z - mouth.z) * this.scale;
    const facing = -_v.copy(at).sub(mouth).normalize().z; // 1: right in front of its nose

    // The Gullet: shuts on whatever comes too near, and whoever is in its throat comes nearer to see you.
    if (m.jaw) {
      if (this.kind === 'gullet') {
        this.snap = max(0, this.snap - dt);
        if (off < 0.3 && facing > 0.5 && this.snap <= 0 && life > 0.05) { this.snap = rand(5, 9); this.shuts = 0.34; }
        this.shuts = max(0, (this.shuts || 0) - dt);
      }
      const jaw = lerp(m.jaw[0] * (this.kind === 'gullet' ? 0.45 : 1), m.jaw[1], this.open);
      u.uMove.value.x += ((this.shuts > 0 ? m.jaw[0] * 1.5 : jaw) - u.uMove.value.x) * min(1, dt * (this.shuts > 0 ? 34 : 13));
    }
    const watched = dir && off < 1.3 && facing > 0.45 && dir.dot(_v.copy(o.position).sub(eye).normalize()) > 0.8;
    this.near += clamp((watched ? 1 : 0) - this.near, -dt * 0.9, dt * 0.35);
    // The Vessel: somebody leans on it from inside, and now and then with all they have.
    if ((this.next -= dt) <= 0) { this.next = rand(2.2, 8) / (0.5 + life); this.shove = 1; }
    this.shove *= exp(-1.5 * dt);
    if (this.kind === 'gullet') u.uPush.value.set(0, 0.004 * ease(this.near), -0.042 * ease(this.near) - 0.004 * sin(t * 1.3), 0);
    else if (this.kind === 'vessel') u.uPush.value.set(0, 0, 0, 0.002 + 0.0035 * (0.5 + 0.5 * sin(t * 0.8)) + 0.010 * this.shove + 0.007 * ease(this.near));

    if (m.bait) this._dangle(dt, o, inv);
    this._look(dt, at, life);
  }

  /** Where its mouth is just now, in the fish's space. */
  mouthAt(to) {
    const { x: a, y: b, z } = to.set(...this.model.mouth), { z: k, w: j } = this.u.uMove.value;
    // (What the shader does, about those two arcs.)
    const arc = (across, along, bend) => { bend *= along > 0 ? 1 : 0.55; if (abs(bend) < 0.01) return [across, along]; const t = bend * along; return [(1 - cos(t)) / bend + across * cos(t), sin(t) / bend - across * sin(t)]; };
    const [x, z1] = arc(a, z, k), [y, z2] = arc(b, z1, j);
    return to.set(x, y, z2).multiplyScalar(this.scale).add(this.object.position);
  }

  /** Its eyes: on you, each for itself, in little jumps. */
  _look(dt, at, life) {
    this.eyes.forEach((e, i) => {
      const d = _v.copy(at).sub(e.at), ahead = max(0.25, d.dot(e.look));
      if ((e.dart -= dt) <= 0) { e.dart = rand(0.25, 2.4); e.dx = rand(-0.16, 0.16); e.dy = rand(-0.12, 0.12); }
      const x = clamp(d.dot(e.right) / ahead * 0.8 + e.dx, -0.85, 0.85), y = clamp(d.dot(e.up) / ahead * 0.8 + e.dy, -0.5, 0.6); // (or it would be behind its lids)
      e.x += (x - e.x) * min(1, dt * 16); e.y += (y - e.y) * min(1, dt * 16);
      if ((e.blink -= dt) <= 0) { if (e.shut) { e.shut = 0; e.blink = rand(1.5, 9) * (i > 1 ? 0.6 : 1); } else { e.shut = 1; e.blink = rand(0.09, 0.2) + 0.25 * (1 - life); } }
      this.gaze[i].set(e.x, e.y, e.shut);
    });
  }

  /** What hangs in front of the Wick hangs down, whichever way up that is, and swings. */
  _dangle(dt, o, inv) {
    const [from, below] = this.model.bait, at = _v.set(...from).multiplyScalar(this.scale).applyQuaternion(o.quaternion).add(o.position), h = min(dt, 0.04);
    if (this.was && h > 0) {
      const push = _w.copy(at).sub(this.was).divideScalar(dt); // how fast that end of it goes
      this.swing.addScaledVector(DOWN, 34 * h).addScaledVector(push.sub(this.went || push).clampLength(0, 3), -5);
      this.went = (this.went || new THREE.Vector3()).copy(at).sub(this.was).divideScalar(dt);
      this.swing.addScaledVector(this.hang, -this.swing.dot(this.hang)).multiplyScalar(exp(-1.6 * h)).clampLength(0, 9);
      this.hang.addScaledVector(this.swing, h).normalize();
    }
    this.was = (this.was || new THREE.Vector3()).copy(at);
    const way = _w.copy(this.hang).applyQuaternion(inv);
    this.u.uSwing.value.setFromMatrix4(_m.makeRotationFromQuaternion(_p.setFromUnitVectors(DOWN, way)));
    const beat = 0.62 + 0.24 * sin(this.time * 1.9) + 0.14 * sin(this.time * 4.7) * sin(this.time * 0.7);
    this.u.uGlow.value.x = 1.5 * beat;
    if (this.halo) {
      this.halo.position.set(...from).addScaledVector(way, below);
      this.halo.scale.setScalar(0.2 + 0.06 * beat);
      this.halo.material.opacity = 0.75 * beat;
    }
  }

  dispose() {
    this.gone = true;
    this.material.dispose();
    this.halo?.material.dispose();
    this.object.removeFromParent();
  }
}
