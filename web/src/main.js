// Cabin Fever: boots the renderer, owns the levels, runs the frame loop.
import * as THREE from 'three';
import * as PS1 from './ps1.js';
import { CollisionWorld } from './collision.js';
import { Player } from './player.js';
import { Sfx } from './sfx.js';
import { LobbyLevel } from './levels/lobby.js';
import { CabinLevel } from './levels/cabin.js';
import { Multiplayer } from './net/multiplayer.js';

const $ = (id) => document.getElementById(id);

const renderer = new THREE.WebGLRenderer({ antialias: false });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation?.(1);
$('stage').appendChild(renderer.domElement);

const scene = new THREE.Scene();
PS1.setup(renderer, scene);

const ctx = { renderer, scene, world: new CollisionWorld(), level: null };
ctx.player = new Player(ctx);
ctx.sfx = new Sfx(ctx.player.camera);

// A flashlight on your head, used at night.
const torch = new THREE.SpotLight(0xffeedd, 0, 22, Math.PI / 6, 0.5, 1.4);
torch.position.set(0.15, -0.2, 0);
torch.target.position.set(0, -0.35, -1);
ctx.player.camera.add(torch, torch.target);
ctx.torch = torch;

// ---------- levels ----------

let switching = false;
function switchLevel(make) {
  if (switching) return;
  switching = true;
  ctx.player.fadeTo(1, 0.4);
  setTimeout(() => {
    ctx.level?.dispose(scene);
    ctx.world.clear();
    scene.background = new THREE.Color(PS1.settings.fogColor); // fresh fog and sky
    scene.fog = new THREE.Fog(PS1.settings.fogColor, PS1.settings.fogNear, PS1.settings.fogFar);
    ctx.level = make();
    ctx.player.teleport(ctx.level.spawn);
    ctx.player.fadeTo(0, 0.8);
    switching = false;
  }, 450);
}

ctx.startMatch = (lengthScale) => switchLevel(() => new CabinLevel(ctx, { lengthScale }));
ctx.goLobby = () => switchLevel(() => new LobbyLevel(ctx));
ctx.onBanner = (title, sub) => {
  $('banner').textContent = [title, sub].filter(Boolean).join(' · ');
  $('banner').classList.add('show');
  clearTimeout(ctx._bt);
  ctx._bt = setTimeout(() => $('banner').classList.remove('show'), 4000);
};

ctx.level = new LobbyLevel(ctx);
ctx.player.teleport(ctx.level.spawn);

// Testing shortcut: jump to the next phase of the night.
ctx.skipPhase = () => {
  const d = ctx.level?.director;
  if (!d || d.clock.state !== 'running') return;
  const next = ['nightfall', 'midnight', 'deepnight', 'sunrise'][['dusk', 'nightfall', 'midnight', 'deepnight'].indexOf(d.clock.phase.id)];
  if (next) { d.clock.skipTo(next); if (next === 'sunrise') d._win(); else { ctx.player.banner(d.clock.phase.name, d.clock.phase.hint); d._ambience(); } }
};

// Playing together: room codes, voice chat, keeping everyone's game in step (src/net/).
try { new Multiplayer(ctx); } catch (err) { console.warn('Multiplayer is off:', err); }

// ---------- menu ----------

async function enterVR() {
  await ctx.sfx.unlock();
  try {
    const session = await navigator.xr.requestSession('immersive-vr', {
      optionalFeatures: ['local-floor', 'bounded-floor'],
    });
    await renderer.xr.setSession(session);
    document.body.classList.add('playing', 'in-vr');
    session.addEventListener('end', () => document.body.classList.remove('playing', 'in-vr'));
  } catch (err) {
    $('vr-note').textContent = `The headset didn't start VR here (${err.message || err.name}). ` +
      'Try opening this page in its own browser tab, outside the Claude app.';
  }
}

function playDesktop() {
  ctx.sfx.unlock();
  document.body.classList.add('playing');
}

$('enter-vr').addEventListener('click', enterVR);
$('desktop').addEventListener('click', playDesktop);
$('menu-btn').addEventListener('click', () => document.body.classList.remove('playing'));
$('skip').addEventListener('click', () => ctx.skipPhase());

if (navigator.xr) {
  navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
    if (ok) { $('enter-vr').disabled = false; $('vr-note').textContent = ''; }
  }).catch(() => {});
}

addEventListener('resize', () => {
  ctx.player.camera.aspect = innerWidth / innerHeight;
  ctx.player.camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------- frame loop ----------

let last = performance.now();
const up = new THREE.Vector3(), upQ = new THREE.Quaternion();
let hudTimer = 0;
renderer.setAnimationLoop((t, frame) => {
  const now = performance.now();
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  ctx.net?.beforeUpdate(dt);
  ctx.player.update(dt, frame);
  if (!switching) ctx.level.update(dt);
  ctx.net?.afterUpdate(dt);
  PS1.update(renderer, ctx.player.camera);
  ctx.sfx.updateListener(ctx.player.headPos, ctx.player.headDir, up.set(0, 1, 0).applyQuaternion(ctx.player.camera.getWorldQuaternion(upQ)));
  renderer.render(scene, ctx.player.camera);

  hudTimer -= dt;
  if (hudTimer <= 0) {
    hudTimer = 0.25;
    const [a, b, c] = ctx.level.statusLines();
    $('hud-phase').textContent = a || '';
    $('hud-time').textContent = b || '';
    $('hud-hint').textContent = c || '';
    $('skip').hidden = !ctx.level.director;
  }
});

window.__ctx = ctx; // handy for poking at it from the console
