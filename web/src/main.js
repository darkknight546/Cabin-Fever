// Cabin Fever: boots the renderer, owns the levels, runs the frame loop.
import * as THREE from 'three';
import * as PS1 from './ps1.js';
import { CollisionWorld } from './collision.js';
import { Player } from './player.js';
import { Sfx } from './sfx.js';
import { LobbyLevel } from './levels/lobby.js';
import { CabinLevel } from './levels/cabin.js';
import { VRMenu } from './vrmenu.js';
import { BuildMenu } from './buildmenu.js';
import { Unstuck } from './unstuck.js';
import { DefeatScreen } from './defeat.js';
import { Multiplayer } from './net/multiplayer.js';
import { PlayerAvatar } from './avatar.js';
import { loadProgress } from './game/progress.js';
import { Version } from './version.js';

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

// What the players' small flashlights shine with: one light for all of them, wherever it's needed (levels/cabin.js).
// It's a poor thing: a yellow pool of light a few metres ahead, and nothing beyond that.
const torch = new THREE.SpotLight(0xffdc9e, 0, 12, 0.4, 1, 1.35);
scene.add(torch, torch.target);
ctx.torch = torch;

// ---------- loading ----------

// Textures and models still on their way (everything loads through three's default manager).
let pendingLoads = 0;
THREE.DefaultLoadingManager.onStart = (url, loaded, total) => { pendingLoads = total - loaded; };
THREE.DefaultLoadingManager.onProgress = (url, loaded, total) => { pendingLoads = total - loaded; };
THREE.DefaultLoadingManager.onLoad = () => { pendingLoads = 0; };

// ---------- levels ----------

let switching = false;
let levelStarted = performance.now();
let wasLoading = false;
let onTheWay = 'Lighting the campfire...'; // what it says while the next place loads
function switchLevel(make, saying) {
  if (switching) return;
  switching = true;
  onTheWay = saying;
  menu.close();
  build.close();
  ctx.player.fadeTo(1, 0.4);
  setTimeout(() => {
    ctx.level?.dispose(scene);
    ctx.world.clear();
    scene.background = new THREE.Color(PS1.settings.fogColor); // fresh fog and sky
    scene.fog = new THREE.Fog(PS1.settings.fogColor, PS1.settings.fogNear, PS1.settings.fogFar);
    ctx.level = make();
    ctx.player.teleport(ctx.level.spawn);
    levelStarted = performance.now();
    switching = false; // the frame loop fades back in once the level's textures and models are in
  }, 450);
}

/** Fade to black with a message in front of your eyes until the level is ready (at most 15 s). */
function updateLoading(now) {
  const loading = switching || (pendingLoads > 0 && now - levelStarted < 15000);
  if (loading && !wasLoading) ctx.player.fadeTo(1, 0.3);
  if (!loading && wasLoading) ctx.player.fadeTo(0, 0.8);
  wasLoading = loading;
  ctx.player.setLoading(loading && renderer.xr.isPresenting ? onTheWay : null);
}

const unstuck = new Unstuck(ctx);
const menu = new VRMenu(ctx, unstuck);
ctx.menu = menu;
const build = new BuildMenu(ctx);
ctx.buildMenu = build;
const defeat = new DefeatScreen(ctx);
ctx.onMenuButton = () => { if (switching || defeat.isOpen) return; build.close(); menu.toggle(); };
/** B on the right controller: your inventory. On the keyboard straight to one of the things on it, in the air in front of you. */
ctx.onBuildButton = (id = 'hammer') => {
  if (switching || menu.isOpen || defeat.isOpen || ctx.player.watching) return;
  if (renderer.xr.isPresenting) build.toggle();
  else ctx.level?.equip?.(id);
};
/** Start a run of nights at the cabin (night: carry on from a later night; seed: with the supply crates where someone else has them). */
ctx.startMatch = (lengthScale, night = 1, seed) => switchLevel(() => new CabinLevel(ctx, { lengthScale, night, seed }), 'Walking to the cabin...');
ctx.goLobby = () => { switchLevel(() => new LobbyLevel(ctx), 'Back to the campfire...'); lookForUpdate(3000); };
/** Pick up the run from the night you reached last time (saved on this device). */
ctx.carryOn = () => { const p = loadProgress(); ctx.startMatch(p.lengthScale, p.night); };
/** From the menu: in a match, end it; at the campfire, put you back by the fire (never stuck). */
ctx.backToCampfire = () => {
  if (ctx.level?.isLobby) { ctx.player.fadeTo(1, 0.2); ctx.player.teleport(ctx.level.spawn); setTimeout(() => ctx.player.fadeTo(0, 0.6), 250); }
  else ctx.goLobby();
};
ctx.onBanner = (title, sub) => {
  $('banner').textContent = [title, sub].filter(Boolean).join(' · ');
  $('banner').classList.add('show');
  clearTimeout(ctx._bt);
  ctx._bt = setTimeout(() => $('banner').classList.remove('show'), 4000 + 25 * (sub || '').length);
};

// Figures of players fold their robes onto whatever floor is under them.
PlayerAvatar.groundAt = (x, z, y) => ctx.level?.groundAt?.(x, z, y) ?? 0;

ctx.level = new LobbyLevel(ctx);
ctx.player.teleport(ctx.level.spawn);

// Testing shortcut: jump to the next part of the day or night.
ctx.skipPhase = () => {
  const d = ctx.level?.director;
  if (!d || d.clock.state !== 'running') return;
  d.clock.skipTo(d.clock.next.id);
  if (d.clock.state === 'won') d._win(); else d.phaseBegan();
};

// Playing together: room codes, voice chat, keeping everyone's game in step (src/net/).
try { new Multiplayer(ctx); } catch (err) { console.warn('Multiplayer is off:', err); } // sets ctx.multiplayer, ctx.net, ctx.voice

// ---------- a newer version of the game ----------

const version = new Version();
/**
 * Back at the page or in the headset after a while, or at the camp after a night: is this still the
 * newest version? On the start page we just get the new one. In the game a reload would throw you out
 * of VR, so it only says so, at the camp.
 */
async function lookForUpdate(wait = 0) {
  if (wait) await new Promise((done) => setTimeout(done, wait));
  if (!ctx.level?.isLobby || !await version.outdated()) return;
  if (!document.body.classList.contains('playing')) location.reload();
  else ctx.player.banner('THERE IS A NEW VERSION', 'Close the game and open it again to get it. Players only meet in the same version.');
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) lookForUpdate(); });

// ---------- menu ----------

/**
 * Start VR. The session is requested first, straight from the click (or the store app's launch),
 * because the browser only allows it while that click is fresh; sound is switched on after,
 * without waiting for it. Resolves true once you're in VR.
 */
function enterVR() {
  if (!navigator.xr) return Promise.resolve(false);
  if (renderer.xr.isPresenting) return Promise.resolve(true);
  let request;
  try {
    request = navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
  } catch (err) {
    request = Promise.reject(err);
  }
  ctx.sfx.unlock();
  return request.then(async (session) => {
    await renderer.xr.setSession(session);
    onSessionStarted(session);
    return true;
  }).catch((err) => {
    $('vr-note').textContent = `The headset didn't start VR here (${err.message || err.name}). ` +
      'Try opening this page in its own browser tab, outside the Claude app.';
    return false;
  });
}

function onSessionStarted(session) {
  document.body.classList.add('playing', 'in-vr');
  ctx.sfx.resume();
  // The headset's own menu (or a system dialog) over the game: pause, hide your hands, mute.
  session.addEventListener('visibilitychange', () => {
    if (session.visibilityState === 'visible') { ctx.sfx.resume(); lookForUpdate(); } else ctx.sfx.suspend();
  });
  // Recentring (hold the Meta button): keep your body where it is in the world.
  renderer.xr.getReferenceSpace()?.addEventListener?.('reset', () => ctx.player.recenter());
  session.addEventListener('end', () => {
    document.body.classList.remove('playing', 'in-vr');
    menu.close();
    build.close();
    ctx.player.setHidden(false);
    ctx.sfx.resume();
  });
}

// For the store app (store/site/pwa.js) and anything else that wants to start VR itself.
window.cabinFever = { enterVR, version: 1 };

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

/** Stuck, on a keyboard: hold U. */
function keyboardStuck(dt) {
  const was = Math.ceil(unstuck.left);
  if (unstuck.update(dt, ctx.player.keys.has('KeyU') && document.body.classList.contains('playing'))) return;
  const left = Math.ceil(unstuck.left);
  if (unstuck.holding && left !== was) ctx.onBanner('', `Stuck? Keep holding U: ${left}`);
}

// ---------- frame loop ----------

let last = performance.now();
const up = new THREE.Vector3(), upQ = new THREE.Quaternion();
let hudTimer = 0;
renderer.setAnimationLoop((t, frame) => {
  const now = performance.now();
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  // Out of view (the headset's menu is up): you stop moving and your hands are hidden, but keep
  // drawing. With the in-game menu open, only your hands move (to press its buttons). Playing
  // alone, the night waits for you (unless you're holding down the button for being stuck); with others
  // in the room it goes on (it's their night too).
  const session = renderer.xr.isPresenting ? renderer.xr.getSession() : null;
  const outOfView = !!session && session.visibilityState !== 'visible';
  const together = (ctx.multiplayer?.session?.peerCount || 0) > 0;
  ctx.player.setHidden(outOfView);
  ctx.net?.beforeUpdate(dt);
  if (!outOfView) ctx.player.update(dt, frame);
  if (!switching && (together || (!outOfView && (!menu.isOpen || menu.holding)))) ctx.level.update(dt);
  ctx.net?.afterUpdate(dt);
  menu.update(dt);
  if (!session) keyboardStuck(dt);
  build.update(dt);
  defeat.update(dt);
  updateLoading(now);
  PS1.update(renderer, ctx.player.camera);
  ctx.sfx.updateListener(ctx.player.headPos, ctx.player.headDir, up.set(0, 1, 0).applyQuaternion(ctx.player.camera.getWorldQuaternion(upQ)));
  // With the headset's menu up your head still turns but we aren't told where to, so draw all round.
  ctx.level.draw(ctx.player.headPos, outOfView ? null : ctx.player.headDir, scene.fog.far);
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
