// Cabin Fever: low-poly PS1-era horror look for three.js (tested with r187), WebXR / Quest 3 friendly.
// Aimed at the feel of Chilla's Art and Puppet Combo games: photo-sourced, slightly crunchy textures,
// heavy dark fog, 15-bit colour with ordered dither, a little vertex wobble and texture warp.
//
//   import * as PS1 from './ps1.js';
//   PS1.setup(renderer, scene);                 // fog colour, background, render scale
//   const mat = PS1.material({ map: PS1.texture(loader.load('Bark.png')) });
//   PS1.convert(gltf.scene);                    // swap a loaded model's materials to PS1 ones
//   // every frame, before renderer.render:
//   PS1.update(renderer, camera);
//
// What it does (all inside a patched MeshLambertMaterial, so lights, fog, skinning, instancing and
// normal maps still work):
//  - Vertex wobble: positions snap to a grid in WORLD space around the head. The PS1 snapped to
//    screen pixels; doing that per eye in VR makes the eyes disagree and shimmer, so we don't.
//    The grid grows with distance, so the wobble is the same size on screen near and far.
//  - Affine texture warp: the PS1's un-corrected texture mapping, blended in and capped at a couple of
//    texels, so big floor polygons can't swim (uncapped, it slides the ground around as you look).
//  - 15-bit colour (32 levels per channel) with 4x4 ordered (Bayer) dithering, optional film grain.
//  - Crunchy textures up close (nearest), smooth at a distance (trilinear mipmaps), so far
//    textures don't sparkle when you move your head.
//  - Linear fog to a flat colour, using three's own scene.fog.
//  - One house in the middle of the map: less of the sky's light gets inside it, hardly any gets in among
//    the trees at night, and some of its own falls out onto what's round it (uHouse, uShade, uSpill). It has
//    a cellar and an attic, and no light gets through its floor or its ceiling but where there's a hole
//    in them (uStairs, uHatch).
//  - One lake: a bank of mist lies over it, and you can see less and less far into its water, and less light
//    comes down to you, the deeper it is (uMist, uWater).
import * as THREE from 'three';

/** How high the water stands where there isn't any. */
export const NO_WATER = -1e4;

// Shared by every PS1 material; change these live (e.g. PS1.uniforms.uSnap.value = 0).
export const uniforms = {
  uHead: { value: new THREE.Vector3() },   // centre of the head, world space (set by update())
  uTime: { value: 0 },                     // seconds (set by update()), drives the grain
  // Wobble grid at 1 m from the head, in metres (0 = off). 2026-12-20: cut from 0.012 to 0.002 at
  // Conner's request ("tone it down a bunch but keep a little"). 2026-12-23: up to 0.0035 ("just a little
  // bit more wobbliness to everything"): a pixel and a bit of wobble in the headset.
  uSnap: { value: 0.0035 },
  // Texture warp: how much of the PS1 affine error to apply (0 = none, 1 = full), and the most it
  // may move a texture, in texels. Was 0.6 with no cap, which made the ground swim.
  uAffine: { value: 0.45 },
  uWarpTexels: { value: 2 },
  uSteps: { value: 31.0 },                 // colour levels per channel - 1 (31 = PS1 15-bit; 0 = off)
  uDither: { value: 1.0 },                 // 0..1 ordered-dither strength
  uGrain: { value: 0.0 },                  // 0..0.1 animated film grain (try 0.035 on desktop; subtle in VR)
  // The house: half its width, half its depth, how high its ceiling is. How much of the light of the sky (the
  // hemisphere and directional lights) there is inside it, and out in the woods. And what shines out of it.
  uHouse: { value: new THREE.Vector3() },
  uShade: { value: new THREE.Vector2(1, 1) },
  uSpill: { value: new THREE.Color(0, 0, 0) },
  // The holes in its floor (which is at 0) and its ceiling: x0, x1, z0, z1.
  uStairs: { value: new THREE.Vector4() },
  uHatch: { value: new THREE.Vector4() },
  // The mist on the lake: a flat egg of it, thickest in the middle and gone at its skin. How thick (per metre, 0:
  // there's none), its middle, and what turns a line in the world into its own terms (1 long: from the middle to the skin).
  uMist: { value: 0 },
  uMistAt: { value: new THREE.Vector3() },
  uMistTo: { value: new THREE.Matrix3() },
  // The water: how high it stands, how fast things get lost in it (per metre), how fast it gets dark
  // going down (per metre), and what colour it is just under the surface (as it's seen on the screen).
  uWater: { value: new THREE.Vector3(NO_WATER, 0.4, 0.2) },
  uMurk: { value: new THREE.Color(0, 0, 0) },
};

/** No house, no woods and no lake: as light everywhere as the lights say. */
export function openSky() {
  uniforms.uHouse.value.set(0, 0, 0);
  uniforms.uShade.value.set(1, 1);
  uniforms.uSpill.value.setRGB(0, 0, 0);
  uniforms.uStairs.value.set(0, 0, 0, 0);
  uniforms.uHatch.value.set(0, 0, 0, 0);
  uniforms.uMist.value = 0;
  uniforms.uWater.value.x = NO_WATER;
}

const _e = new THREE.Vector3(), _d = new THREE.Vector3();
/** How much of what's at b you'd see from a, through the mist between them: 1 all of it, 0 nothing. (The same sum as in the shader.) thick: how thick it is, if not as it's drawn. */
export function throughMist(a, b, thick = uniforms.uMist.value) {
  if (!(thick > 0)) return 1;
  const e = _e.copy(a).sub(uniforms.uMistAt.value).applyMatrix3(uniforms.uMistTo.value), d = _d.copy(b).sub(a), far = d.length();
  d.applyMatrix3(uniforms.uMistTo.value);
  const A = d.dot(d), B = e.dot(d), C = e.dot(e) - 1, D = B * B - A * C;
  if (D <= 0 || A < 1e-12) return A < 1e-12 && far > 0 ? Math.exp(thick * Math.min(0, C) * far) : 1;
  const clamp = (t) => Math.min(1, Math.max(0, t)), t0 = clamp((-B - Math.sqrt(D)) / A), t1 = clamp((-B + Math.sqrt(D)) / A);
  return Math.exp(-thick * far * (-C * (t1 - t0) - B * (t1 * t1 - t0 * t0) - A * (t1 ** 3 - t0 ** 3) / 3));
}
/** How thick the mist is right here: 0 none, 1 as in the middle of the lake. */
export function mistAt(p) {
  if (!(uniforms.uMist.value > 0)) return 0;
  return Math.max(0, 1 - _e.copy(p).sub(uniforms.uMistAt.value).applyMatrix3(uniforms.uMistTo.value).lengthSq());
}
/** Metres out from the house that it starts to get dark, and that it's as dark as it gets. */
export const EDGE = [4, 10];
const SPILLS = 9; // and how far the light from inside reaches
const PITCH = Math.tan(Math.PI / 6); // how steep the house's roof is (its ridge goes from left to right)
const DEEP = 0.1; // how much of the light of the sky that there is in the house gets into its attic and down its cellar

export const settings = {
  fogColor: 0x05070a,
  fogNear: 4,
  fogFar: 28,
  // Lower = chunkier and faster. In a headset this reads as softer, not blocky: the browser
  // scales the eye image up smoothly. 0.6 looks PS1-ish and frees GPU time on Quest 3.
  xrFramebufferScale: 0.6,
  // true: far textures are smoothed (no sparkle in VR). false: PS1-accurate nearest mipmaps.
  smoothFar: true,
  maxAnisotropy: 1,                        // filled in by setup() from the GPU
};

export function setup(renderer, scene, opts = {}) {
  Object.assign(settings, opts);
  scene.background = new THREE.Color(settings.fogColor);
  scene.fog = new THREE.Fog(settings.fogColor, settings.fogNear, settings.fogFar);
  renderer.antialias = false;
  settings.maxAnisotropy = renderer.capabilities?.getMaxAnisotropy?.() || 1;
  if (renderer.xr && renderer.xr.setFramebufferScaleFactor) {
    renderer.xr.setFramebufferScaleFactor(settings.xrFramebufferScale); // must be before entering VR
  }
}

const _head = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _t0 = performance.now();
export function update(renderer, camera) {
  uniforms.uHead.value.copy(headPosition(renderer, camera, _head));
  uniforms.uTime.value = (performance.now() - _t0) / 1000;
}

/**
 * The viewer's head in world space. In VR it's the point between the eyes, so both eyes share
 * one wobble grid.
 *
 * Don't ask three's XR camera for this. It has no parent, so its getWorldPosition() answers in
 * the headset's tracking space, which is the player's rig, not the world. That put the wobble's
 * centre back at the middle of the map in VR, and the grid grew with your distance from there:
 * 35 m out, everything near you snapped to 7 cm blocks, and other players turned to pixel
 * mush. So the eyes' tracked poses go through the rig here, the way three does when it draws.
 */
export function headPosition(renderer, camera, out = new THREE.Vector3()) {
  const xr = renderer.xr;
  if (!xr || !xr.isPresenting) return camera.getWorldPosition(out);
  const xrCam = xr.getCamera();
  const eyes = xrCam.cameras || [];
  if (eyes.length >= 2) {
    out.setFromMatrixPosition(eyes[0].matrix).add(_eye.setFromMatrixPosition(eyes[1].matrix)).multiplyScalar(0.5);
  } else {
    out.setFromMatrixPosition((eyes[0] || xrCam).matrix);
  }
  const rig = camera.parent;
  if (rig) {
    rig.updateWorldMatrix(true, false);
    out.applyMatrix4(rig.matrixWorld);
  }
  return out;
}

/**
 * Set a texture up the PS1 way: tiling, sRGB, crunchy up close.
 * opts.anisotropy (e.g. 4 for ground and floors seen at a slant), opts.data (true for normal maps:
 * keeps them linear).
 */
export function texture(tex, opts = {}) {
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = settings.smoothFar ? THREE.LinearMipmapLinearFilter : THREE.NearestMipmapNearestFilter;
  tex.colorSpace = opts.data ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  if (opts.anisotropy) tex.anisotropy = Math.min(opts.anisotropy, settings.maxAnisotropy);
  return tex;
}

const VERT_HEAD = /* glsl */`
uniform vec3 uHead;
uniform float uSnap;
uniform float uSnapScale;
uniform float uLift;
uniform float uFront;
varying vec3 vAffineUv;
varying vec3 vPs1World;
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
vPs1World = ps1World.xyz;
if ( uLift > 0.0 ) ps1World.y += min( 0.045, uLift * length( ps1World.xyz - uHead ) );
float ps1Grid = uSnap * uSnapScale;
if ( ps1Grid > 0.0 ) {
  vec3 rel = ps1World.xyz - uHead;
  ps1Grid *= max( 0.6, length( rel ) ); // (what's in your hands doesn't rattle in them)
  ps1World.xyz = uHead + floor( rel / ps1Grid + 0.5 ) * ps1Grid - normalize( rel ) * ps1Grid * uFront;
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
uniform float uWarpTexels;
uniform float uSteps;
uniform float uDither;
uniform float uGrain;
uniform float uTime;
uniform float uWarpScale;
uniform vec3 uHouse;
uniform vec2 uShade;
uniform vec3 uSpill;
uniform vec4 uStairs;
uniform vec4 uHatch;
uniform vec3 uHead;
uniform float uMist;
uniform vec3 uMistAt;
uniform mat3 uMistTo;
uniform vec3 uWater;
uniform vec3 uMurk;
varying vec3 vAffineUv;
varying vec3 vPs1World;
vec3 ps1Faces = vec3( 0.0 ); // which way this bit of surface faces, in the world
// Metres out from the house (0 in it).
float ps1Out() { return length( max( abs( vPs1World.xz ) - uHouse.xy, 0.0 ) ); }
// How much it's in the house. What's just inside a wall but faces out (the front of a door that's being pushed
// in) still has the outdoors on it.
float ps1In() {
  vec2 q = abs( vPs1World.xz ) - uHouse.xy;
  float deep = -max( q.x, q.y );
  if ( deep <= 0.0 || vPs1World.y >= uHouse.z + 0.21 - q.y * ${PITCH.toFixed(4)} ) return 0.0; // (on the roof)
  vec2 f = ps1Faces.xz * sign( vPs1World.xz );
  return 1.0 - smoothstep( 0.1, 0.6, q.x > q.y ? f.x : f.y ) * smoothstep( 1.1, 0.2, deep );
}
float ps1Sky() {
  float down = min( 0.0, vPs1World.y - uWater.x ); // it has to get down through the water too
  float away = vPs1World.y > uHouse.z ? 1.0 : smoothstep( 0.1, -1.6, vPs1World.y );
  return exp( uWater.z * down ) * mix( mix( 1.0, uShade.y, smoothstep( ${EDGE[0].toFixed(1)}, ${EDGE[1].toFixed(1)}, ps1Out() ) ), uShade.x * mix( 1.0, ${DEEP.toFixed(2)}, away ), ps1In() );
}
// Is this bit of surface, so high over some boards of the house, on the other side of them from a light that
// far from it, and not in line with it through the hole in them?
bool ps1Under( float high, vec3 to, vec4 hole ) {
  if ( high * ( high + to.y ) >= 0.0 ) return false;
  vec2 p = vPs1World.xz - to.xz * ( high / to.y );
  return all( lessThan( abs( p ), uHouse.xy ) ) && ( any( lessThan( p, hole.xz ) ) || any( greaterThan( p, hole.yw ) ) );
}
bool ps1Hidden( vec3 toLight ) {
  vec3 to = ( vec4( toLight, 0.0 ) * viewMatrix ).xyz;
  return ps1Under( vPs1World.y, to, uStairs ) || ps1Under( vPs1World.y - uHouse.z, to, uHatch );
}
vec3 ps1Spill() {
  float near = max( 0.0, 1.0 - ps1Out() / ${SPILLS.toFixed(1)} );
  return uSpill * near * near * smoothstep( 3.4, 1.2, vPs1World.y ) * ( 1.0 - ps1In() );
}
// How much gets through the mist between two points.
float ps1Clear( vec3 a, vec3 b ) {
  vec3 e = uMistTo * ( a - uMistAt ), d = uMistTo * ( b - a );
  float A = max( dot( d, d ), 1e-9 ), B = dot( e, d ), C = dot( e, e ) - 1.0, D = B * B - A * C;
  if ( D <= 0.0 ) return 1.0;
  D = sqrt( D );
  float s = clamp( ( -B - D ) / A, 0.0, 1.0 ), t = clamp( ( -B + D ) / A, 0.0, 1.0 );
  return exp( -uMist * distance( a, b ) * ( -C * ( t - s ) - B * ( t * t - s * s ) - A * ( t * t * t - s * s * s ) / 3.0 ) );
}
// What a colour at b looks like from a, with only water between them. Red goes first, and light comes down from above.
vec3 ps1Murky( vec3 color, vec3 a, vec3 b ) {
  float far = distance( a, b ), up = ( b.y - a.y ) / max( far, 1e-4 ), fade = uWater.y - uWater.z * up;
  vec3 glow = uMurk * exp( uWater.z * min( 0.0, a.y - uWater.x ) ) * uWater.y / fade * ( 1.0 - exp( -fade * far ) );
  return color * exp( -uWater.y * vec3( 1.5, 1.0, 1.08 ) * far ) + glow;
}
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
  // The difference from the correct uv is scaled, then capped to uWarpTexels so it stays a wobble.
  vec2 ps1Size = vec2( textureSize( map, 0 ) );
  vec2 ps1Warp = ( vAffineUv.xy / vAffineUv.z - vMapUv ) * uAffine * uWarpScale * ps1Size;
  ps1Warp = clamp( ps1Warp, -uWarpTexels, uWarpTexels ) / ps1Size;
  vec4 ps1Texel = texture2D( map, vMapUv + ps1Warp );
  #ifdef DECODE_VIDEO_TEXTURE
    ps1Texel = sRGBTransferEOTF( ps1Texel );
  #endif
  diffuseColor *= ps1Texel;
#endif
`;
const FRAG_UNDER = /* glsl */`{
    vec4 below = texture2D( uUnder, vMapUv + ps1Warp );
    float high = dot( ps1Texel.rgb, vec3( 1.2 ) ) - dot( below.rgb, vec3( 0.6 ) );
    diffuseColor *= mix( below, ps1Texel, smoothstep( 0.35, 0.65, vColor.a + ( high - 0.3 ) * 0.5 * ( 1.0 - abs( vColor.a * 2.0 - 1.0 ) ) ) );
  }`;
/** three's own lights, with what the house, the woods and the water do to them. */
export const LIGHTS = THREE.ShaderChunk.lights_pars_begin
  .replace('light.color = directionalLight.color;', 'light.color = directionalLight.color * ps1Sky();')
  .replaceAll('light.visible = ( light.color != vec3( 0.0 ) );', 'if ( light.color != vec3( 0.0 ) && ps1Hidden( lVector ) ) light.color = vec3( 0.0 );\n$&')
  .replace(/(hemiDiffuseWeight \);\s*)return irradiance;/, '$1return irradiance * ps1Sky() + ps1Spill();');
const FRAG_NORMAL = /* glsl */`
#include <normal_fragment_maps>
ps1Faces = ( vec4( normal, 0.0 ) * viewMatrix ).xyz;
`;
const FRAG_FOG = /* glsl */`
#ifdef USE_FOG
  // From here to your eye: through the water, then the mist, then the water your head is in.
  bool ps1Wet = vPs1World.y < uWater.x, ps1Dived = uHead.y < uWater.x;
  if ( uMist > 0.0 || ps1Wet || ps1Dived ) {
    vec3 at = ps1Wet == ps1Dived ? vPs1World : mix( uHead, vPs1World, ( uWater.x - uHead.y ) / ( vPs1World.y - uHead.y ) );
    if ( ps1Wet ) gl_FragColor.rgb = ps1Murky( gl_FragColor.rgb, ps1Dived ? uHead : at, vPs1World );
    if ( uMist > 0.0 && ! ( ps1Wet && ps1Dived ) ) gl_FragColor.rgb = mix( fogColor, gl_FragColor.rgb, ps1Clear( ps1Dived ? at : uHead, ps1Wet ? at : vPs1World ) );
    if ( ps1Dived && ! ps1Wet ) gl_FragColor.rgb = ps1Murky( gl_FragColor.rgb, uHead, at );
  }
#endif
#include <fog_fragment>
`;
const FRAG_END = /* glsl */`
#include <dithering_fragment>
if ( uGrain > 0.0 ) {
  vec2 gp = floor( gl_FragCoord.xy ) + floor( uTime * 24.0 ) * vec2( 37.0, 17.0 );
  gl_FragColor.rgb += ( fract( sin( dot( gp, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5 ) * uGrain;
}
if ( uSteps > 0.0 ) {
  vec3 c = gl_FragColor.rgb + ps1Bayer( gl_FragCoord.xy ) * uDither / uSteps;
  gl_FragColor.rgb = floor( c * uSteps + 0.5 ) / uSteps;
}
`;

/**
 * A PS1 material. Options are MeshLambertMaterial's (map, normalMap, color, emissive, vertexColors,
 * transparent, alphaTest, side...) plus:
 *   snapScale: multiplies the global wobble (default 1; 0 = rock steady, e.g. for UI and hands)
 *   warpScale: multiplies the global texture warp (default 1; 0 = none)
 *   lift: for a thin layer lying on something else (dirt on the ground): how far it's raised for
 *     each metre away it is, so the wobble never pushes it under, and up close it's still flat
 *     to the ground your hands are on (default 0; 0.0045 is enough)
 *   front: for one that hangs on something upright (a paper on a wall): how many steps of the wobble
 *     nearer to you it's drawn, for the same reason (default 0; 1 is enough)
 *   under: a second texture, which shows through as the vertex colours' alpha goes from 1 to 0, first in the
 *     dark parts of the one on top (mud between the leaves)
 *   more: GLSL of its own, for what sways, ripples or gasps: { key: a name for it, uniforms, vertex: [declarations,
 *     code that moves `transformed`], fragment: [declarations, code that changes `diffuseColor`] }
 */
export function material(opts = {}) {
  const { snapScale = 1, warpScale = 1, lift = 0, front = 0, under = null, more = null, ...rest } = opts;
  const mat = new THREE.MeshLambertMaterial(rest), [vHead = '', vMove = ''] = more?.vertex || [], [fHead = '', fColor = ''] = more?.fragment || [];
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { uSnapScale: { value: snapScale }, uWarpScale: { value: warpScale }, uLift: { value: lift }, uFront: { value: front } }, more?.uniforms);
    if (under) shader.uniforms.uUnder = { value: under };
    shader.vertexShader = VERT_HEAD + vHead + shader.vertexShader.replace('#include <project_vertex>', vMove + VERT_PROJECT);
    shader.fragmentShader = FRAG_HEAD + (under ? 'uniform sampler2D uUnder;\n' : '') + fHead + shader.fragmentShader
      .replace('#include <map_fragment>', under ? FRAG_MAP.replace('diffuseColor *= ps1Texel;', FRAG_UNDER) : FRAG_MAP)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + fColor)
      .replace('#include <normal_fragment_maps>', FRAG_NORMAL)
      .replace('#include <lights_pars_begin>', LIGHTS)
      .replace('#include <fog_fragment>', FRAG_FOG)
      .replace('#include <dithering_fragment>', FRAG_END);
  };
  mat.customProgramCacheKey = () => ['ps1e', snapScale, warpScale, lift, front, under ? 'under' : '', more?.key ?? ''].join('-');
  return mat;
}

/**
 * `more` for two materials whose meshes share an edge (the ground, and the bed of the lake that goes on from it): each
 * is a program of its own, and with this both have to work out the very same spot for a corner that's in the same place.
 */
export const MEETS = { key: 'meets', vertex: ['invariant gl_Position;\n'] };

/** Swap every mesh material under root for a PS1 one, keeping its textures, colour and vertex colours. */
export function convert(root, opts = {}) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    const old = o.material;
    if (old && old.map) texture(old.map);
    if (old && old.normalMap) texture(old.normalMap, { data: true });
    o.material = material({
      map: old ? old.map : null,
      normalMap: old && old.normalMap ? old.normalMap : null,
      color: old && old.color ? old.color.clone() : 0xffffff,
      emissive: old && old.emissive ? old.emissive.clone() : 0x000000,
      emissiveMap: old && old.emissiveMap ? old.emissiveMap : null,
      emissiveIntensity: old && old.emissiveIntensity !== undefined ? old.emissiveIntensity : 1,
      vertexColors: !!(o.geometry.attributes.color),
      side: old ? old.side : THREE.FrontSide,
      alphaTest: old ? old.alphaTest : 0,
      transparent: old ? old.transparent : false,
      ...opts,
    });
    o.material.name = old ? old.name : '';
    if (old) old.dispose();
  });
  return root;
}
