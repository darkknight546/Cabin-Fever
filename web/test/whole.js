// The cabin (or the camp) just as the game makes it, for tests: everything that's in it, the models as they
// ship, the night running, and a player in a pretend headset whose own two hands do things. Nothing is drawn.
import fs from 'node:fs';
import * as THREE from 'three';

// A page with nothing on it: its pictures are blank, and files come straight out of the folder.
const pen = new Proxy({}, { get: (own, k) => (k in own ? own[k] : /Gradient/.test(k) ? () => ({ addColorStop() {} }) : k === 'measureText' ? () => ({ width: 9 }) : () => {}) });
const picture = () => { const on = {}; return { width: 4, height: 4, addEventListener(k, fn) { on[k] = fn; }, removeEventListener() {}, set src(_) { queueMicrotask(() => on.load?.()); } }; };
globalThis.document = { createElementNS: picture, createElement: () => ({ width: 0, height: 0, getContext: () => pen }) };
Object.assign(globalThis, { self: globalThis, window: globalThis, innerWidth: 800, innerHeight: 600, addEventListener() {} });
globalThis.location ??= { href: 'http://cabin.test/' };
THREE.FileLoader.prototype.load = function (url, ok, _, bad) {
  try {
    const raw = url.startsWith('data:') ? Buffer.from(url.slice(url.indexOf(',') + 1), 'base64') : fs.readFileSync(new URL(`../${url}`, import.meta.url));
    ok(this.responseType === 'arraybuffer' ? raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) : this.responseType === 'json' ? JSON.parse(raw) : raw.toString('utf8'));
  } catch (err) { bad?.(err); }
  return {};
};

const { CollisionWorld } = await import('../src/collision.js');
const { Player } = await import('../src/player.js');
const { PALM_IN_GRIP } = await import('../src/avatar.js');
const { BuildMenu } = await import('../src/buildmenu.js');
const { CabinLevel } = await import('../src/levels/cabin.js');
const { LobbyLevel } = await import('../src/levels/lobby.js');

export const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const DT = 1 / 72;
const UP = V(0, 1, 0), EYES = 0.6; // your eyes are this high over your own floor

export async function game({ night = 1, seed = 5, camp = false } = {}) {
  const heard = [], told = [], scene = new THREE.Scene();
  scene.background = new THREE.Color();
  scene.fog = new THREE.Fog(0, 1, 10);
  const ctx = {
    scene, world: new CollisionWorld(), torch: new THREE.SpotLight(),
    renderer: { xr: { isPresenting: true, getReferenceSpace: () => ({}) }, domElement: { addEventListener() {} } },
    sfx: new Proxy({ play: (name) => { heard.push(name); }, loops: new Map() }, { get: (own, k) => own[k] ?? (() => {}) }),
    onBanner: (...text) => { told.push(text.filter(Boolean).join(' ')); },
  };
  const player = ctx.player = new Player(ctx), bag = ctx.buildMenu = new BuildMenu(ctx);
  ctx.onBuildButton = () => bag.toggle();
  const level = ctx.level = camp ? new LobbyLevel(ctx) : new CabinLevel(ctx, { night, seed }), { director } = level;
  player.teleport(level.spawn);
  for (let i = 0; i < 200 && !camp && !(level.stove.parts && level.freezer.parts && level.pulley.parts && director.creatures.every((c) => c.blend)); i++) await new Promise((done) => setTimeout(done, 10));

  // The headset: a head and two controllers, somewhere in your own room.
  const head = { position: V(0, EYES, 0), orientation: new THREE.Quaternion() }, controllers = {};
  for (const [name, x] of [['left', -0.25], ['right', 0.25]]) {
    controllers[name] = { position: V(x, 0.35, -0.3), orientation: new THREE.Quaternion(), buttons: Array.from({ length: 6 }, () => ({ pressed: false, value: 0, touched: false })) };
  }
  const frame = {
    session: { inputSources: Object.entries(controllers).map(([name, c]) => ({ handedness: name, gripSpace: name, gamepad: { buttons: c.buttons, axes: [0, 0, 0, 0] } })) },
    getViewerPose: () => ({ transform: head }), getPose: (name) => ({ transform: controllers[name] }),
  };

  /** So many frames of the game; `each` is called after every one of them (true ends it). Returns how many it was. */
  const step = (n = 1, each = null) => {
    for (let i = 1; i <= n; i++) {
      ctx.net?.beforeUpdate?.();
      player.update(DT, frame);
      level.update(DT);
      ctx.net?.afterUpdate?.(DT);
      bag.update(DT);
      whole.meanwhile?.();
      if (each?.(i)) return i;
    }
    return n;
  };
  /** The middle of a hand's palm goes here in the world, with the controller turned like this. */
  const palm = (name, to, turn = null) => {
    const c = controllers[name];
    if (turn) c.orientation.copy(turn);
    c.position.copy(to).sub(player.loco.root).sub(PALM_IN_GRIP.clone().applyQuaternion(c.orientation));
  };
  const whole = {
    ctx, level, director, player, bag, heard, told, step, palm,
    /** What else goes on: called after every frame of this one (somebody else's game, say). */
    meanwhile: null,
    /** One of its doors or windows. */
    way: (id) => level.entrances.find((e) => e.id === id),
    /** It's this part of the night, and nothing comes by itself. */
    quiet(phase = null) {
      if (phase) director.clock.skipTo(phase);
      director.nextVisit = director.crawlerTimer = director.outages.timer = director.nextTeammate = director.nextFalseAlarm = 1e9;
    },
    /** Your eyes are here, looking along `yaw` (0: to the back of the cabin), your hands out in front of you. keep: with what's in them. */
    stand(at, yaw = 0, { keep = false } = {}) {
      const { loco } = player;
      if (!keep) player.teleport(V(at.x, 0, at.z));
      head.orientation.setFromAxisAngle(UP, yaw);
      loco.root.copy(at).y -= EYES;
      loco.velocity.set(0, 0, 0);
      loco._headInit = false;
      for (const [name, x] of [['left', -0.25], ['right', 0.25]]) {
        controllers[name].position.set(x, -0.25, -0.3).applyAxisAngle(UP, yaw).y += EYES;
        controllers[name].orientation.copy(head.orientation);
        loco[name].isTouching = false;
        loco[name].position.copy(loco.root).add(controllers[name].position);
      }
      step(1);
    },
    /** A hand goes there in a straight line, in so many frames. */
    reach(name, to, frames = 20, turn = null) {
      const from = player[name].position.clone(), was = controllers[name].orientation.clone(), at = V(0, 0, 0);
      step(frames, (i) => { palm(name, at.lerpVectors(from, to, i / frames), turn && was.clone().slerp(turn, i / frames)); });
      step(2);
    },
    squeeze(name, on = true) { Object.assign(controllers[name].buttons[1], { pressed: on, value: on ? 1 : 0 }); step(2); },
    /** Let go of what's in that hand, not throwing it. (How hard you throw something goes by the real clock.) */
    async putDown(name) {
      await new Promise((done) => setTimeout(done, 100));
      step(2);
      this.squeeze(name, false);
    },
    hold(name, on = true) { Object.assign(controllers[name].buttons[0], { pressed: on, value: on ? 1 : 0 }); step(1); },
    pull(name) { for (const on of [true, false]) { Object.assign(controllers[name].buttons[0], { pressed: on, value: on ? 1 : 0 }); step(2); } },
    press(name, button = 5) { for (const on of [true, false]) { controllers[name].buttons[button].pressed = on; step(1); } },
  };
  return whole;
}
