// Cabin Fever: PS1-era look for three.js (tested with r187), WebXR / Quest 3 friendly.
//
//   import * as PS1 from './ps1.js';
//   PS1.setup(renderer, scene);                 // fog colour, background, render scale
//   const mat = PS1.material({ map: PS1.texture(loader.load('Bark.png')) });
//   PS1.convert(gltf.scene);                    // swap a loaded model's materials to PS1 ones
//   // every frame, before renderer.render:
//   PS1.update(renderer, camera);
//
// What it does (all inside a patched MeshLambertMaterial, so lights, fog and skinning still work):
//  - Vertex wobble: positions snap to a grid in WORLD space around the head. The PS1 snapped to
//    screen pixels; doing that per eye in VR makes the eyes disagree and shimmer, so we don't.
//    The grid grows with distance, so far things wobble more.
//  - Affine texture warp: the PS1's un-corrected texture mapping, blendable (full strength is
//    very strong on big floor polygons in VR).
//  - 15-bit colour (32 levels per channel) with 4x4 ordered (Bayer) dithering.
//  - Pixelated textures: PS1.texture() sets nearest filtering.
//  - Linear fog to a flat colour, using three's own scene.fog.
import * as THREE from 'three';

// Shared by every PS1 material; change these live (e.g. PS1.uniforms.uSnap.value = 0).
export const uniforms = {
  uHead: { value: new THREE.Vector3() },   // centre of the head, world space
  uSnap: { value: 0.012 },                 // wobble grid in metres at 1 m (0 = off). GUESS: tune in headset
  uAffine: { value: 0.6 },                 // 0 = correct textures, 1 = full PS1 warp
  uSteps: { value: 31.0 },                 // colour levels per channel - 1 (31 = PS1 15-bit; 0 = off)
  uDither: { value: 1.0 },                 // 0..1 dither strength
};

export const settings = {
  fogColor: 0x05070a,
  fogNear: 4,
  fogFar: 28,
  // Lower = chunkier and faster. In a headset this reads as softer, not blocky: the browser
  // scales the eye image up smoothly. GUESS: 0.6 looks PS1-ish and frees GPU time on Quest 3.
  xrFramebufferScale: 0.6,
};

export function setup(renderer, scene, opts = {}) {
  Object.assign(settings, opts);
  scene.background = new THREE.Color(settings.fogColor);
  scene.fog = new THREE.Fog(settings.fogColor, settings.fogNear, settings.fogFar);
  renderer.antialias = false;
  if (renderer.xr && renderer.xr.setFramebufferScaleFactor) {
    renderer.xr.setFramebufferScaleFactor(settings.xrFramebufferScale); // must be before entering VR
  }
}

const _head = new THREE.Vector3();
export function update(renderer, camera) {
  // In VR, the XR camera's position is the centre between the eyes: both eyes share one grid.
  const cam = renderer.xr && renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
  cam.getWorldPosition(_head);
  uniforms.uHead.value.copy(_head);
}

export function texture(tex) {
  tex.magFilter = THREE.NearestFilter;
  // Mipmaps stay on: PS1 had none, but without them far textures sparkle badly in a headset.
  tex.minFilter = THREE.NearestMipmapNearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

const VERT_HEAD = /* glsl */`
uniform vec3 uHead;
uniform float uSnap;
uniform float uSnapScale;
varying vec3 vAffineUv;
`;
const VERT_PROJECT = /* glsl */`
vec4 ps1World = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  ps1World = batchingMatrix * ps1World;
#endif
#ifdef USE_INSTANCING
  ps1World = instanceMatrix * ps1World;
#endif
ps1World = modelMatrix * ps1World;
float ps1Grid = uSnap * uSnapScale;
if ( ps1Grid > 0.0 ) {
  vec3 rel = ps1World.xyz - uHead;
  ps1Grid *= max( 1.0, length( rel ) );
  ps1World.xyz = uHead + floor( rel / ps1Grid + 0.5 ) * ps1Grid;
}
vec4 mvPosition = viewMatrix * ps1World;
gl_Position = projectionMatrix * mvPosition;
#ifdef USE_MAP
  vAffineUv = vec3( vMapUv * gl_Position.w, gl_Position.w );
#else
  vAffineUv = vec3( 0.0, 0.0, 1.0 );
#endif
`;
const FRAG_HEAD = /* glsl */`
uniform float uAffine;
uniform float uSteps;
uniform float uDither;
varying vec3 vAffineUv;
float ps1Bayer( vec2 p ) {
  // 4x4 ordered dither, returns -0.5..0.5
  ivec2 q = ivec2( mod( p, 4.0 ) );
  int i = q.x + q.y * 4;
  float m[16] = float[16]( 0.,8.,2.,10., 12.,4.,14.,6., 3.,11.,1.,9., 15.,7.,13.,5. );
  return ( m[i] + 0.5 ) / 16.0 - 0.5;
}
`;
const FRAG_MAP = /* glsl */`
#ifdef USE_MAP
  // uv*w / w after perspective-correct interpolation undoes the correction: PS1 affine mapping.
  vec2 ps1Uv = mix( vMapUv, vAffineUv.xy / vAffineUv.z, uAffine );
  diffuseColor *= texture2D( map, ps1Uv );
#endif
`;
const FRAG_END = /* glsl */`
#include <dithering_fragment>
if ( uSteps > 0.0 ) {
  vec3 c = gl_FragColor.rgb + ps1Bayer( gl_FragCoord.xy ) * uDither / uSteps;
  gl_FragColor.rgb = floor( c * uSteps + 0.5 ) / uSteps;
}
`;

/**
 * A PS1 material. Options are MeshLambertMaterial's (map, color, emissive, vertexColors,
 * transparent, alphaTest, side...) plus: snapScale (multiplies the global wobble, default 1).
 */
export function material(opts = {}) {
  const { snapScale = 1, ...rest } = opts;
  const mat = new THREE.MeshLambertMaterial(rest);
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { uSnapScale: { value: snapScale } });
    shader.vertexShader = VERT_HEAD + shader.vertexShader.replace('#include <project_vertex>', VERT_PROJECT);
    shader.fragmentShader = FRAG_HEAD + shader.fragmentShader
      .replace('#include <map_fragment>', FRAG_MAP)
      .replace('#include <dithering_fragment>', FRAG_END);
  };
  mat.customProgramCacheKey = () => 'ps1-' + snapScale;
  return mat;
}

/** Swap every mesh material under root for a PS1 one, keeping its texture, colour and vertex colours. */
export function convert(root, opts = {}) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    const old = o.material;
    if (old && old.map) texture(old.map);
    o.material = material({
      map: old ? old.map : null,
      color: old && old.color ? old.color.clone() : 0xffffff,
      vertexColors: !!(o.geometry.attributes.color),
      side: old ? old.side : THREE.FrontSide,
      alphaTest: old ? old.alphaTest : 0,
      ...opts,
    });
    if (old) old.dispose();
  });
  return root;
}
