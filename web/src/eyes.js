// The eyes in the dark of a hood: two little fireflies. They hang there glowing, drift a hair's breadth,
// flutter their wings, flicker, and shed a few sparks. They swell and brighten with the voice, change colour
// with how high or low it is, and take the shape of whatever mood is in it (net/tone.js listens for that on
// the speaker's own headset; everyone else is told). A blow from somebody's hammer screws them up, and
// that's all it does.
//
// The model brings the shapes: a mesh "Eyes" that rests as two round lights and has a morph for every
// expression, each whole on its own (Wide, Narrow, Happy, Angry, Sad, Scared, Sly, Curious, HurtL, HurtR,
// Out), painted in greys: the lights themselves on the left half of its texture, their glow on the right.
// And a mesh "Wings", four faint blades spread flat behind each of them.
import * as THREE from 'three';
import * as PS1 from './ps1.js';

const SHAPES = { happy: ['Happy'], angry: ['Angry'], sad: ['Sad'], scared: ['Scared'], sly: ['Sly'], curious: ['Curious'], hurt: ['HurtL', 'HurtR'], out: ['Out'] };
const WHOLE = ['Happy', 'Angry', 'Sad', 'Scared', 'Sly', 'Curious', 'HurtL', 'HurtR', 'Out'];
export const HURTS = 2.1;                       // seconds a blow lasts
const OPENS = { HurtL: 0.95, HurtR: 1.45 };     // one eye dares to look before the other does
const SPARKS = 9;
const APART = 0.034, HIGH = 1.642;              // where the eyes are in the model: this far either side of the middle, and up

const { sin, cos, min, max, exp, PI, floor } = Math;
const clamp = (v, a = 0, b = 1) => min(b, max(a, v));
const toward = (v, to, rate, dt) => v + (to - v) * (1 - exp(-rate * dt));
const _c = new THREE.Color(), _d = new THREE.Color();
const shade = (c, h, s, l) => c.setHSL(((h % 1) + 1) % 1, s, l, THREE.SRGBColorSpace);

/**
 * What colour a mood is just now: hue, saturation and lightness of the glow, and how bright it burns.
 * `t`: seconds, `eye`: 0 or 1, `tone`: how high the voice is, -1 to 1, `loud`: 0 to 1
 */
export function moodColour(mood, t, eye = 0, tone = 0, loud = 0) {
  const t2 = t + eye * 2.3;
  switch (mood) {
    // Yellow, one laugh pink, the next orange.
    case 'happy': return { h: 0.98 + 0.12 * sin(t * 6.5 + eye * 1.2), s: 1, l: 0.62, k: 1.1 + 0.2 * sin(t * 17 + eye) };
    case 'angry': return { h: 0.012 + 0.012 * sin(t * 21), s: 1, l: 0.5, k: 1.15 + 0.3 * sin(t * 31 + eye * 2) };
    case 'sad': return { h: 0.61 + 0.015 * sin(t2), s: 0.95, l: 0.56, k: 0.72 + 0.08 * sin(t2 * 1.4) };
    case 'scared': return { h: 0.73, s: 0.75, l: 0.8, k: 0.95 + 0.35 * sin(t * 47 + eye * 3) * sin(t * 13) };
    case 'sly': return { h: 0.36 + 0.02 * sin(t2 * 1.7), s: 0.9, l: 0.46, k: 0.6 + 0.08 * sin(t2 * 2.3) };
    case 'curious': return { h: 0.485 + 0.02 * sin(t2 * 2), s: 1, l: 0.55, k: 1.05 };
    // Seeing stars: every which colour.
    case 'hurt': return { h: [0.09, 0.93, 0.15, 0.5, 0.04, 0.8][(floor(t * 11) + eye * 2) % 6], s: 1, l: 0.6, k: 1.2 };
    case 'out': return { h: 0.58, s: 0.12, l: 0.7, k: 0.8 };
    default: {
      // A warm gold that wanders off toward green or amber by itself; a low voice reddens it, a high one turns it green.
      const own = 0.135 + 0.032 * sin(t2 * 0.37) + 0.02 * sin(t2 * 0.9 + 1);
      return { h: own + tone * (tone > 0 ? 0.2 : 0.11) * min(1, loud * 4), s: 1, l: 0.55, k: 0.82 + 0.1 * sin(t2 * 1.9) * sin(t2 * 0.7 + 2) + 0.55 * loud };
    }
  }
}

let sparkShape = null;
/** Little lights that wander about the eyes. Each turns to face whoever's looking. */
function sparkGeometry() {
  if (sparkShape) return sparkShape;
  const g = new THREE.BufferGeometry(), corner = [], seed = [], index = [];
  for (let i = 0; i < SPARKS; i++) {
    const r = (k) => { const x = sin((i + 1) * 127.1 + k * 311.7) * 43758.5453; return x - floor(x); };
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { corner.push(x, y, i % 2 ? 1 : -1); seed.push(r(1), r(2), r(3), i / SPARKS); }
    index.push(...[0, 1, 2, 0, 2, 3].map((k) => k + i * 4));
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(corner, 3)); // x, y: its corner, z: whose spark it is
  g.setAttribute('seed', new THREE.Float32BufferAttribute(seed, 4));
  g.setIndex(index);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.3);
  return (sparkShape = g);
}

const SPARK_VERT = /* glsl */`
uniform float uClock, uWake, uDizzy;
attribute vec4 seed;
varying vec2 vAt;
varying float vLit;
#include <common>
#include <fog_pars_vertex>
void main() {
  float t = uClock * ( 0.7 + 0.6 * seed.x ), own = seed.y * 6.2831853;
  // Round its own eye, a finger's breadth off, further when there's a lot of noise...
  float r = mix( 0.02, 0.048, uWake ) * ( 0.6 + 0.6 * seed.z );
  vec3 p = vec3( position.z * ${APART} + r * sin( t * 1.7 + own ), r * cos( t * 2.3 + own * 2.0 ), -0.012 - 0.6 * r * ( 1.0 + sin( t * 1.1 + own * 3.0 ) ) );
  // ...or in a ring over the head, like stars.
  float a = uClock * 5.0 + seed.w * 6.2831853;
  p = mix( p, vec3( 0.085 * cos( a ), 0.06 + 0.012 * sin( a * 2.0 ), 0.055 * sin( a ) - 0.05 ), uDizzy );
  float twinkle = pow( max( 0.0, sin( uClock * ( 1.3 + 2.0 * seed.z ) + own * 4.0 ) ), 2.0 );
  vLit = mix( ( 0.12 + 0.88 * twinkle ) * ( 0.35 + 0.65 * uWake ), 1.0, uDizzy );
  vec4 mvPosition = modelViewMatrix * vec4( p, 1.0 );
  float size = mix( 0.0042 + 0.003 * seed.x, 0.0085, uDizzy );
  mvPosition.xy += position.xy * max( size, -mvPosition.z * 0.0011 ); // (never less than a dot)
  vAt = position.xy;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const SPARK_FRAG = /* glsl */`
uniform vec3 uGlow;
uniform float uLit;
varying vec2 vAt;
varying float vLit;
#include <common>
#include <fog_pars_fragment>
void main() {
  float d = length( vAt ), g = max( 0.0, 1.0 - d );
  gl_FragColor = vec4( mix( uGlow, vec3( 1.0 ), g * g * g * vLit ) * g * g * 1.6 * vLit * uLit, 1.0 );
  #include <colorspace_fragment>
  #ifdef USE_FOG
    gl_FragColor.rgb *= 1.0 - smoothstep( fogNear, fogFar, vFogDepth );
  #endif
}`;

// The two lights and their glow, or their wings: added to whatever's behind them, so there's no edge to
// them. In the model's own space, where the figure looks along -Z.
const MOVES = {
  Eyes: 'transformed.xy = middle.xy + ( transformed.xy - middle.xy ) * uSwell;',
  // Every blade folds forward about its eye and back again, the upper two against the lower two.
  Wings: `vec2 o = ( transformed.xy - middle.xy ) * uFold.w;
      float fold = uFold.x + uFold.y * sin( uFold.z + ( o.y > 0.0 ? 0.0 : 2.6 ) + vEye * 0.8 );
      transformed = vec3( middle.xy + o * cos( fold ), transformed.z - length( o ) * sin( fold ) );`,
};
const PAINTS = {
  Eyes: `vMapUv.x < 0.5
        ? mix( glow, vec3( 1.0 ), 0.12 + 0.75 * smoothstep( 0.62, 1.0, grey ) ) * min( 1.0, 0.55 + 0.45 * lit ) * step( 0.3, grey )
        : glow * grey * grey * 2.6 * lit`,
  Wings: 'glow * grey * lit * uSheen',
};
function firefly(kind, map, uniforms) {
  if (map) Object.assign(map, { colorSpace: THREE.NoColorSpace, magFilter: THREE.LinearFilter, needsUpdate: true });
  const mat = new THREE.MeshBasicMaterial({ map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: kind === 'Wings' ? THREE.DoubleSide : THREE.FrontSide });
  mat.name = kind;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { uSteps: PS1.uniforms.uSteps, uDither: PS1.uniforms.uDither });
    shader.vertexShader = `uniform vec3 uDrift[2];\nuniform vec4 uFold;\nuniform float uSwell;\nvarying float vEye;\n${shader.vertexShader.replace('#include <morphtarget_vertex>', `#include <morphtarget_vertex>
      vEye = step( 0.0, position.x );
      vec3 middle = vec3( ( vEye * 2.0 - 1.0 ) * ${APART}, ${HIGH}, 0.0 );
      ${MOVES[kind]}
      transformed += vEye > 0.5 ? uDrift[1] : uDrift[0];`)}`;
    shader.fragmentShader = `uniform vec3 uHalo[2];\nuniform vec2 uLit;\nuniform float uSteps, uDither, uSheen;\nvarying float vEye;
float bayer( vec2 p ) { ivec2 q = ivec2( mod( p, 4.0 ) ); float m[16] = float[16]( 0.,8.,2.,10., 12.,4.,14.,6., 3.,11.,1.,9., 15.,7.,13.,5. ); return ( m[q.x + q.y * 4] + 0.5 ) / 16.0 - 0.5; }
${shader.fragmentShader
    .replace('#include <map_fragment>', `
      float grey = texture2D( map, vMapUv ).r, lit = vEye > 0.5 ? uLit.y : uLit.x;
      vec3 glow = vEye > 0.5 ? uHalo[1] : uHalo[0];
      diffuseColor.rgb = ${PAINTS[kind]};`)
    .replace('#include <fog_fragment>', '') // it fades with the fog, but doesn't take its colour
    .replace('#include <dithering_fragment>', `#include <dithering_fragment>
      #ifdef USE_FOG
        gl_FragColor.rgb *= 1.0 - smoothstep( fogNear, fogFar, vFogDepth );
      #endif
      if ( uSteps > 0.0 ${kind === 'Eyes' ? '&& vMapUv.x >= 0.5 ' : ''}) gl_FragColor.rgb = max( vec3( 0.0 ), floor( ( gl_FragColor.rgb + bayer( gl_FragCoord.xy ) * uDither / uSteps ) * uSteps + 0.5 ) / uSteps );`)}`;
  };
  mat.customProgramCacheKey = () => `firefly-${kind}`;
  return mat;
}

export class Eyes {
  /**
   * @param mesh   the model's "Eyes"
   * @param at     an Object3D at the point between them that goes with the head, for the sparks
   * @param wings  its "Wings", if it has any
   */
  constructor(mesh, at, wings = null) {
    this.mesh = mesh;
    this.at = at;
    const dict = mesh.morphTargetDictionary || {};
    this.uniforms = {
      uDrift: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uSwell: { value: 1 }, uFold: { value: new THREE.Vector4() },
      uHalo: { value: [new THREE.Color(), new THREE.Color()] }, uLit: { value: new THREE.Vector2(1, 1) }, uSheen: { value: 1 },
    };
    for (const [kind, m] of [['Eyes', mesh], ['Wings', wings]]) {
      if (!m) continue;
      const old = m.material;
      m.material = firefly(kind, old.emissiveMap ?? old.map, this.uniforms);
      m.renderOrder = kind === 'Eyes' ? 3 : 2;
      old.dispose();
    }
    this.morph = (name, v) => { if (dict[name] !== undefined) mesh.morphTargetInfluences[dict[name]] = v; };
    this.weights = Object.fromEntries(WHOLE.map((n) => [n, 0]));
    const u = this.sparkUniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uClock: { value: 0 }, uWake: { value: 0 }, uDizzy: { value: 0 }, uGlow: { value: new THREE.Color() }, uLit: { value: 1 } }]);
    this.sparks = new THREE.Mesh(sparkGeometry(), new THREE.ShaderMaterial({ uniforms: u, vertexShader: SPARK_VERT, fragmentShader: SPARK_FRAG, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: true }));
    this.sparks.frustumCulled = false;
    this.sparks.renderOrder = 3;
    at.add(this.sparks);
    this.t = Math.random() * 60;  // each pair to its own time
    this.loud = 0;
    this.tone = 0;
    this.sore = 0;                // seconds a blow still hurts
    this.blink = 0;
    this.nextBlink = 2 + Math.random() * 3;
    this.steady = false;          // (the false teammate: these don't live)
    this.beat = 0;                // the wings, how far they are through a beat
    this.flit = 0; this.nextFlit = 1; // ...which they do in bursts
    this.colours = [new THREE.Color(), new THREE.Color()];
  }

  /** Somebody's hammer. */
  hurt() { this.sore = HURTS; }

  /**
   * Every frame. voice: {level: 0..1, mood: one of MOODS (net/tone.js), strength: 0..1, tone: -1..1}
   * out: has this one been caught?
   */
  update(dt, { level = 0, mood = 'neutral', strength = 0, tone = 0 } = {}, out = false) {
    this.t += dt;
    const t = this.t, u = this.uniforms, still = this.steady;
    this.loud = toward(this.loud, clamp(level), level > this.loud ? 25 : 6, dt);
    this.tone = toward(this.tone, clamp(tone, -1, 1), 7, dt);
    this.sore = max(0, this.sore - dt);
    const since = HURTS - this.sore, hurts = this.sore > 0, now = out ? 'out' : hurts ? 'hurt' : strength > 0.05 && SHAPES[mood] ? mood : 'neutral';

    // A blink now and then: quickly shut, a little slower open. Coming to after a blow, a few of them.
    this.nextBlink -= dt;
    if (this.nextBlink <= 0 && !still) { this.blink = 0.19; this.nextBlink = 2.4 + Math.random() * 4; }
    if (hurts && since > OPENS.HurtR + 0.12) this.nextBlink = min(this.nextBlink, 0.24);
    this.blink = max(0, this.blink - dt);
    const lids = out || (hurts && since < OPENS.HurtR) ? 0 : this.blink > 0.12 ? (0.19 - this.blink) / 0.07 : min(1, this.blink / 0.12);

    // The shape: from whatever it was to the one that goes with the mood.
    let most = 0;
    for (const n of WHOLE) {
      let to = SHAPES[now]?.includes(n) ? 1 : 0;
      if (hurts && !out && OPENS[n] && since > OPENS[n]) to = 0;
      this.weights[n] = toward(this.weights[n], to, n.startsWith('Hurt') ? (to ? 45 : 13) : 13, dt);
      most = max(most, this.weights[n]);
    }
    for (const n of WHOLE) this.morph(n, this.weights[n] * (1 - lids));
    this.morph('Wide', this.loud * (1 - most) * (1 - lids));
    this.morph('Narrow', lids);
    const pop = hurts ? 1 + 0.35 * exp(-since * 9) * cos(since * 30) : 1;
    u.uSwell.value = pop * (1 + 0.1 * this.loud * most);

    // Each drifts about its place like a fly in the air. It trembles when it's scared, or hurt.
    const jitter = hurts ? 0.004 * exp(-since * 1.6) : now === 'scared' ? 0.0011 : now === 'angry' ? 0.0006 : 0;
    u.uDrift.value.forEach((d, i) => {
      if (still) { d.set(0, 0, 0); return; }
      const p = t + i * 7.7, k = 0.0016 + 0.0016 * this.loud;
      d.set(k * sin(p * 1.3) + k * 0.6 * sin(p * 2.9 + 1), k * 1.4 * sin(p * 1.7 + 2) + k * 0.5 * cos(p * 3.7), 0);
      if (jitter) { d.x += jitter * sin(t * 83 + i * 2); d.y += jitter * sin(t * 97 + i); }
    });

    // And the colour.
    const lit = [0, 0];
    this.colours.forEach((shown, i) => {
      const c = still ? { h: 0.13, s: 0.55, l: 0.6, k: 0.8 } : moodColour(now, t, i, this.tone, this.loud);
      shade(_c, c.h, c.s, c.l);
      if (now !== 'neutral' && now !== 'hurt' && now !== 'out' && strength < 1) { // a mood that's only half there
        const n = moodColour('neutral', t, i, this.tone, this.loud);
        _c.lerp(shade(_d, n.h, n.s, n.l), 1 - clamp(0.35 + strength * 0.65));
        c.k += (n.k - c.k) * (1 - clamp(strength));
      }
      shown.lerp(_c, 1 - exp(-(now === 'hurt' ? 60 : 9) * dt));
      u.uHalo.value[i].copy(shown);
      lit[i] = c.k + 0.35 * this.loud;
    });
    u.uLit.value.set(...lit);

    // The wings: folded half forward and hardly stirring, then a burst of beats. When it talks they never stop.
    if ((this.nextFlit -= dt) <= 0) { this.nextFlit = 1.2 + Math.random() * 2.6; this.flit = 0.5 + Math.random() * 0.7; }
    this.flit = max(0, this.flit - dt);
    const busy = still ? 0 : hurts ? 1 : max(min(1, this.flit * 5), min(1, this.loud * 4)), sheen = out ? 0 : lids > 0.3 || most > 0.5 ? (now === 'happy' || now === 'curious' ? 0.75 : 0.32) : 1 - 0.35 * this.loud;
    this.beat = (this.beat + dt * (3 + busy * 72)) % (2 * PI);
    u.uFold.value.set(0.42, still ? 0 : 0.1 + 0.42 * busy, this.beat, 1 + 0.3 * this.loud * (1 - most)); // (wider when the eyes are, so they still show)
    u.uSheen.value = toward(u.uSheen.value, sheen, 14, dt);

    const s = this.sparkUniforms;
    this.sparks.visible = !still && !out;
    s.uClock.value = t % 1000;
    s.uWake.value = toward(s.uWake.value, clamp(this.loud * 1.3 + (now === 'neutral' ? 0 : 0.5)), 5, dt);
    s.uDizzy.value = toward(s.uDizzy.value, hurts && !out ? 1 : 0, hurts ? 16 : 4, dt);
    s.uGlow.value.copy(this.colours[0]).lerp(this.colours[1], 0.5);
    s.uLit.value = 0.9 * (lit[0] + lit[1]) / 2;
  }
}
