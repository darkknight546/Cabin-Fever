// An old mirror: you see your own character in it, the same figure the other players see,
// moving with your head and hands.
//
// The figure exists only for the mirror. It sits on MIRROR_LAYER, which your own eyes never
// draw, and the camera that draws the reflection leaves out FIRST_PERSON_LAYER (your
// first-person arms and the panels in front of your face), so you never see two sets of arms.
// The reflection costs a second pass over the scene for each eye, so it's only drawn while
// you're near the mirror and in front of it; from farther off it's dark old glass.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import * as PS1 from './ps1.js';
import { PlayerAvatar } from './avatar.js';
import { FIRST_PERSON_LAYER, MIRROR_LAYER } from './player.js';

const DRAW_WITHIN = 7; // metres from the glass

// Reflector's own shader, plus age: silvering worn through in spots and dark round the edges,
// and a slightly dim, warm glass. The scene is drawn into the reflection without the PS1 colour
// steps (in a linear render target they'd crush the darks into a grid of dots); the mirror puts
// them back on screen, the same 32 levels and dither as everything else.
const OLD_MIRROR = {
  name: 'OldMirror',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    tWear: { value: null },
    uSteps: PS1.uniforms.uSteps,
    uDither: PS1.uniforms.uDither,
  },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec2 vPlane;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    void main() {
      vUv = textureMatrix * vec4( position, 1.0 );
      vPlane = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: /* glsl */`
    uniform vec3 color;
    uniform sampler2D tDiffuse;
    uniform sampler2D tWear;
    uniform float uSteps;
    uniform float uDither;
    varying vec4 vUv;
    varying vec2 vPlane;
    #include <logdepthbuf_pars_fragment>
    float bayer4( vec2 p ) {
      ivec2 q = ivec2( mod( p, 4.0 ) );
      int i = q.x + q.y * 4;
      float m[16] = float[16]( 0.,8.,2.,10., 12.,4.,14.,6., 3.,11.,1.,9., 15.,7.,13.,5. );
      return ( m[i] + 0.5 ) / 16.0 - 0.5;
    }
    void main() {
      #include <logdepthbuf_fragment>
      vec3 base = texture2DProj( tDiffuse, vUv ).rgb;
      float wear = texture2D( tWear, vPlane ).r; // 1 = good silver, 0 = worn through to black
      gl_FragColor = vec4( base * color * wear, 1.0 );
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      if ( uSteps > 0.0 ) {
        vec3 c = gl_FragColor.rgb + bayer4( gl_FragCoord.xy ) * uDither / uSteps;
        gl_FragColor.rgb = floor( c * uSteps + 0.5 ) / uSteps;
      }
    }`,
};

/** Where the silvering has worn away: dark specks and blotches, thickest round the edges. */
function wearTexture(seed = 7) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  // Darker toward the frame.
  const edge = (x0, y0, x1, y1) => {
    const grad = g.createLinearGradient(x0, y0, x1, y1);
    grad.addColorStop(0, 'rgba(0,0,0,0.55)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    return grad;
  };
  const W = c.width, H = c.height, e = 18;
  g.fillStyle = edge(0, 0, e, 0); g.fillRect(0, 0, e, H);
  g.fillStyle = edge(W, 0, W - e, 0); g.fillRect(W - e, 0, e, H);
  g.fillStyle = edge(0, H, 0, H - e * 1.6); g.fillRect(0, H - e * 1.6, W, e * 1.6);
  g.fillStyle = edge(0, 0, 0, e); g.fillRect(0, 0, W, e);
  // Soft blotches where the backing has lifted, mostly low down and in the corners.
  for (let i = 0; i < 9; i++) {
    const corner = rnd() < 0.7;
    const x = corner ? (rnd() < 0.5 ? rnd() * 30 : W - rnd() * 30) : rnd() * W;
    const y = corner ? (rnd() < 0.65 ? H - rnd() * 60 : rnd() * 40) : rnd() * H;
    const r = 6 + rnd() * 22;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(0,0,0,${0.35 + rnd() * 0.35})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Specks, denser near the edges.
  for (let i = 0; i < 700; i++) {
    let x = rnd() * W, y = rnd() * H;
    const toEdge = Math.min(x, W - x, y, H - y) / (W / 2);
    if (rnd() < toEdge * 0.85) continue;
    g.fillStyle = `rgba(0,0,0,${0.25 + rnd() * 0.6})`;
    const r = 0.4 + rnd() * (rnd() < 0.1 ? 2.2 : 0.9);
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  // A couple of long scratches.
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.lineWidth = 0.7;
  for (let i = 0; i < 3; i++) {
    const x = rnd() * W, y = rnd() * H, a = rnd() * Math.PI, l = 20 + rnd() * 50;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

const _v = new THREE.Vector3();

export class Mirror {
  /**
   * @param {object} ctx     the game (player, voice)
   * @param {THREE.Object3D} parent  where it goes: a level's group (it sits at the world origin)
   * @param {object} opts
   * @param {THREE.Matrix4} opts.matrix  the glass's centre and facing (+Z comes out of the glass)
   * @param {number} opts.width
   * @param {number} opts.height
   */
  constructor(ctx, parent, { matrix, width, height, res = 512 }) {
    this.ctx = ctx;
    const glass = this.glass = new Reflector(new THREE.PlaneGeometry(width, height), {
      textureWidth: res, textureHeight: res, clipBias: 0.003, multisample: 0,
      color: 0xf0ece2, shader: OLD_MIRROR,
    });
    const u = glass.material.uniforms; // (Reflector copies the shader's uniforms: link the live ones back)
    u.tWear.value = this.wear = wearTexture();
    u.uSteps = PS1.uniforms.uSteps;
    u.uDither = PS1.uniforms.uDither;
    matrix.decompose(glass.position, glass.quaternion, glass.scale);
    // The camera that draws the reflection sees what your eyes see, plus your figure, minus your
    // first-person arms.
    const reflectionCamera = glass.getReflectionCamera;
    glass.getReflectionCamera = function (camera) {
      const c = reflectionCamera.call(this, camera);
      c.layers.mask = (camera.layers.mask & ~(1 << FIRST_PERSON_LAYER)) | (1 << MIRROR_LAYER);
      return c;
    };
    // Draw the reflection without the PS1 colour steps (see OLD_MIRROR).
    const draw = glass.onBeforeRender;
    glass.onBeforeRender = function (...args) {
      const steps = PS1.uniforms.uSteps.value;
      PS1.uniforms.uSteps.value = 0;
      try { draw.apply(this, args); } finally { PS1.uniforms.uSteps.value = steps; }
    };
    parent.add(glass);

    // The glass as it looks when the reflection isn't being drawn.
    this.dull = new THREE.Mesh(new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({ color: 0x0c0d0e }));
    this.dull.position.copy(glass.position);
    this.dull.quaternion.copy(glass.quaternion);
    this.dull.translateZ(-0.002);
    parent.add(this.dull);

    this.center = glass.position.clone();
    this.normal = new THREE.Vector3(0, 0, 1).applyQuaternion(glass.quaternion);

    this.figure = new PlayerAvatar(parent, { layer: MIRROR_LAYER });
    this.figure.visible = false;
  }

  update(dt) {
    const p = this.ctx.player;
    _v.copy(p.headPos).sub(this.center);
    const near = _v.length() < DRAW_WITHIN && _v.dot(this.normal) > 0.02;
    this.glass.visible = near;
    this.figure.visible = near && !p.hidden;
    if (!this.figure.visible) return;
    this.figure.setPose(p.bodyPose);
    this.figure.setVoice(this.ctx.voice?.localVoice() ?? { level: 0 });
    this.figure.update(dt);
  }

  dispose() {
    this.glass.dispose();
    this.wear.dispose();
    this.dull.material.dispose();
    this.figure.dispose();
  }
}
