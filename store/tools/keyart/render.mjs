#!/usr/bin/env node
// Renders the store key art (scene.js) at every cover size, without the title.
//
//   node store/tools/keyart/render.mjs [--kit <folder>] [--out <folder>] [--only name,name]
//   node store/tools/keyart/render.mjs --icon [--kit <folder>]
//
// --icon renders the app icon's picture instead (icon.js): the Stilt peeking out from behind a tree.
// It writes store/tools/icon/stilt.png, trunk-visible.png and trunk.png; then run
// store/tools/make-icons.py to make every icon size from them.
//
// --kit is the folder holding the art: assets/ (textures, props, models/hollow.json) and ps1.js,
// either beside assets/ (the PS1 style kit) or in src/ (the game). By default it is the game itself,
// web/, so the covers show the models and textures players see; point it at the style kit to try
// models before they are in the game. finish.py then adds the title and writes the store files.
// Needs `npm ci` in web/ (for three.js) and Playwright with Chromium.
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const kit = resolve(arg('kit', join(repo, 'web')));
const out = resolve(arg('out', join(tmpdir(), 'cabin-fever-keyart')));
const only = arg('only', '')?.split(',').filter(Boolean);
const three = join(repo, 'web/node_modules/three');
const ps1 = [join(kit, 'ps1.js'), join(kit, 'src/ps1.js')].find((f) => existsSync(f));
if (!ps1) throw new Error(`no ps1.js or src/ps1.js in ${kit}`);
const needs = process.argv.includes('--icon') ? ['textures/Bark.png', 'models/stilt.json']
  : ['textures/ForestAtlas.png', 'textures/cabin/LogWall.png', 'textures/camp/NightSky.png', 'models/hollow.json'];
for (const f of needs) {
  if (!existsSync(join(kit, 'assets', f))) throw new Error(`${kit} has no assets/${f}: pass --kit with the PS1 style kit's web-kit folder`);
}
if (!existsSync(three)) throw new Error('run npm ci in web/ first (three.js comes from web/node_modules)');

// ---------------------------------------------------------------- layout
// The cabin stands at the origin, front door facing +Z. Bearings are in degrees, measured from the
// camera's line to the cabin; negative is to the left.
const CAM = [-6.4, 1.6, 11.4];
const rad = (d) => (d * Math.PI) / 180;
const toCabin = Math.atan2(-CAM[0], -CAM[2]); // direction from camera to origin, as atan2(x, z)
function at(bearing, dist, y = 0) {
  const a = toCabin - rad(bearing); // atan2(x, z) grows to the left when looking down -Z... see below
  return [CAM[0] + Math.sin(a) * dist, y, CAM[2] + Math.cos(a) * dist];
}
// Looking from CAM towards the origin, "left" turns the direction counter-clockwise seen from above.
// The cabin (the game's, 10 m long since it grew): turned a little to the camera, set back and to the
// right so its long porch runs out of the right of the frame. onCabin() turns a spot in its own frame
// (front +Z, the middle of the room 0, 0) into one in the shot.
const CABIN = (() => { const rot = 0.18, x = 1.8, z = -1.7; return { rot, x: x * Math.cos(rot) + z * Math.sin(rot), z: -x * Math.sin(rot) + z * Math.cos(rot) }; })();
const onCabin = (x, z) => [CABIN.x + x * Math.cos(CABIN.rot) + z * Math.sin(CABIN.rot), CABIN.z - x * Math.sin(CABIN.rot) + z * Math.cos(CABIN.rot)];
const trunk = at(-20.5, 3.5);
const hollow = at(-12.5, 4.6);
const watcher = at(24, 19);
const porch = onCabin(-1.9, 4.7), porchFace = onCabin(-4.5, 9);
const layout = {
  cam: CAM,
  cabin: CABIN,
  extras: [
    ['fern_a', ...at(-8, 2.6).filter((_, i) => i !== 1), 1.1, 1.0],
    ['fern_b', ...at(14, 3.1).filter((_, i) => i !== 1), 1.0, 2.0],
    ['grass_tuft', ...at(-2, 2.2).filter((_, i) => i !== 1), 1.2, 0.3],
    ['log_fallen', ...at(-12, 9.5).filter((_, i) => i !== 1), 1.0, 0.9],
  ],
  trunks: [[trunk[0], trunk[2], 0.4]],
  hollows: [
    // x, z, face x, face z, clip, time, scale
    // Peeking out from behind the tree, mirrored so it leans out towards the cabin.
    [hollow[0], hollow[2], CAM[0], CAM[2], 'Peek', 1.6, -1.0],
    // At the front window, half turned towards you.
    [porch[0], porch[1], porchFace[0], porchFace[1], 'Idle', 2.0, 1.0],
    // Far off at the edge of the trees, watching.
    [watcher[0], watcher[2], CAM[0], CAM[2], 'Idle', 0.5, 1.0],
  ],
};
const torch = { from: [CAM[0] + 0.3, 1.25, CAM[2] - 0.2], at: 'head', intensity: 42, angle: rad(6.5), distance: 8 };

// --sheet: the Hollow's Peek and Idle poses in a row, floodlit, to choose poses.
if (process.argv.includes('--sheet')) {
  const clips = [['Peek', 0], ['Peek', 0.5], ['Peek', 1.0], ['Peek', 1.5], ['Peek', 2.0], ['Peek', 2.5], ['Idle', 1.0], ['Walk', 0.3]];
  layout.trunks = [];
  layout.extras = [];
  layout.hollows = clips.map(([c, t], i) => { const p = at(-28 + i * 8, 5.5); return [p[0], p[2], CAM[0], CAM[2], c, t, 1]; });
}

function shot(name, w, h, vfov, yaw, pitch, moonYaw, moonPitch) {
  const a = toCabin - rad(yaw);
  const p = rad(pitch);
  const look = [CAM[0] + Math.sin(a) * Math.cos(p) * 20, CAM[1] + Math.sin(p) * 20, CAM[2] + Math.cos(a) * Math.cos(p) * 20];
  const ma = toCabin - rad(moonYaw), mp = rad(moonPitch);
  const moon = [Math.sin(ma) * Math.cos(mp), Math.sin(mp), Math.cos(ma) * Math.cos(mp)];
  return { name, w, h, fov: vfov, cam: CAM, look, moon, torch, layout };
}

const SHOTS = [
  shot('cover-landscape', 2560, 1440, 50, -9, 6, 22, 24),
  shot('cover-square', 1440, 1440, 58, -9, 7, 17, 19),
  shot('cover-portrait', 1008, 1440, 66, -4, 9, 15, 19),
  shot('hero', 3000, 900, 28, -9, 1.5, 26, 11),
  shot('mini-landscape', 1080, 360, 30, -9, 1.5, 26, 12),
].filter((s) => !only?.length || only.includes(s.name));

// ---------------------------------------------------------------- server
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.glb': 'model/gltf-binary' };
const ROOTS = { '/three/': three, '/kit/': kit, '/keyart/': here };
const server = createServer(async (req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = url === '/' ? join(here, 'index.html') : url === '/kit/ps1.js' ? ps1 : null;
  for (const [prefix, dir] of Object.entries(ROOTS)) {
    if (file) break;
    if (url.startsWith(prefix)) file = join(dir, normalize(url.slice(prefix.length)).replace(/^(\.\.[/\\])+/, ''));
  }
  try {
    if (!file) throw new Error('not found');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

// ---------------------------------------------------------------- render
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
const problems = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(String(e)));
if (process.argv.includes('--icon')) {
  await page.goto(base + 'keyart/icon.html');
  await page.waitForFunction(() => window.iconReady === true, null, { timeout: 60000 });
  const dir = join(repo, 'store/tools/icon');
  await mkdir(dir, { recursive: true });
  for (const [name, url] of Object.entries(await page.evaluate(() => window.renderIcon()))) {
    await writeFile(join(dir, `${name}.png`), Buffer.from(url.split(',')[1], 'base64'));
    console.log(`wrote ${join(dir, name + '.png')}`);
  }
  if (problems.length) console.log('Browser said:\n  ' + [...new Set(problems)].slice(0, 20).join('\n  '));
  await browser.close();
  server.close();
  process.exit(0);
}
await page.goto(base);
await page.waitForFunction(() => window.keyartReady === true, null, { timeout: 60000 });
if (process.argv.includes('--debug')) await page.evaluate(() => window.debugLight(true));
await mkdir(out, { recursive: true });
for (const s of SHOTS) {
  const t = Date.now();
  const url = await page.evaluate((s) => window.renderShot(s), s);
  await writeFile(join(out, `${s.name}.png`), Buffer.from(url.split(',')[1], 'base64'));
  console.log(`${s.name}: ${s.w}x${s.h} in ${((Date.now() - t) / 1000).toFixed(1)} s`);
}
if (process.argv.includes('--debug')) console.log(JSON.stringify(await page.evaluate(() => window.debugInfo())));
if (problems.length) console.log('Browser said:\n  ' + [...new Set(problems)].slice(0, 20).join('\n  '));
await browser.close();
server.close();
