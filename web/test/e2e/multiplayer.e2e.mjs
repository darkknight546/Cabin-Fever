// Multiplayer in real browsers: three players on this machine connect through a relay running
// here (instead of the public ones), with fake microphones, and play a night together.
//
//   npm run e2e        (needs Playwright with Chromium: npm i -g playwright && npx playwright install chromium)
//
// It checks: players find each other by room code, see each other, follow the host from the
// camp into the cabin, a guest's board and nails count for everyone, everyone has a hammer and a
// flashlight of their own, a guest's supply crate is open for everyone and their flash drives a Hollow
// off, creatures move the same for everyone, voices arrive and come out loud (with a volume setting),
// the creature can replay a player's voice, a late joiner gets the night as it is, a hammer on another
// player shows in their eyes for a third, when the host leaves the next player carries the night on, a
// guest can lock the crawler out, shove the door shut on it, send the current through it and get the
// generator going, a Hollow climbs up on the roof after a guest, and being caught puts only that player
// out: the dead hear each other and nobody alive hears them, and the night is lost for everyone once
// everyone is dead, until someone tries it again; a guest can go fishing, and everyone sees what comes
// up; and a guest can feed what lives in the attic, which on a day that nobody does comes down at
// midnight, on everyone's game at once. And all that while nobody is told anything but how something is done.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createWsRelayServer } from '@trystero-p2p/ws-relay/server';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const THREE_DIR = path.join(WEB, 'node_modules/three');
const SHOTS = process.env.E2E_SHOTS || '';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ogg': 'audio/ogg', '.glb': 'model/gltf-binary', '.css': 'text/css', '.md': 'text/plain' };

function serve(dir) {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(dir, url === '/' ? 'index.html' : url);
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

/** A test signal for the fake microphones: bursts of a buzzy tone, like someone talking. */
function writeTalkWav(file) {
  const rate = 48000, secs = 8, n = rate * secs;
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const on = (t % 2) < 1.2; // 1.2 s "words", 0.8 s quiet
    const env = on ? 0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * t) : 0;
    const v = env * (0.5 * Math.sin(2 * Math.PI * 180 * t) + 0.25 * Math.sin(2 * Math.PI * 360 * t) + 0.12 * Math.sin(2 * Math.PI * 720 * t));
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 20000), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([head, data]));
}

let failures = 0;
function check(ok, what) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures++;
}

async function waitFor(page, fn, arg, what, timeout = 15000) {
  try {
    await page.waitForFunction(fn, arg, { timeout, polling: 100 });
    check(true, what);
    return true;
  } catch {
    check(false, `${what} (timed out)`);
    return false;
  }
}

const wav = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-e2e-')), 'talk.wav');
writeTalkWav(wav);
const site = await serve(WEB);
const relay = createWsRelayServer({ host: '127.0.0.1', port: 0 });
await relay.ready;
const relayUrl = `ws://127.0.0.1:${relay.address().port}`;
const base = `http://127.0.0.1:${site.address().port}/index.html?relay=${encodeURIComponent(relayUrl)}&ice=none`;

const browser = await chromium.launch({
  args: [
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`,
    '--disable-features=WebRtcHideLocalIpsWithMdns', '--autoplay-policy=no-user-gesture-required',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
  ],
});

/** All there is to read in front of you while you play: how something is done, and why what you've just tried didn't work. */
const HOW = [/^There are planks/, /^Follow the wire/, /^When you hear scraping/, /^Put both hands on the door/, /^Until sunrise you can go about/, /^Feed the attic every day/, /^F: cast/, /^When the float goes/, /^Hold F to reel/, /^Stop reeling/, /^E: take it/,
  /^WASD: swim/, /^Hold Space to kick/, /^Hit the ends/, /^That one is in/, /^That is .* on the keyboard for your own/, /^Nothing had hold/, /^The bolt touches/, /^No power/, /^The breakers are fine/, /^You have /];
const shown = [];

const pages = [];
async function player(name, query = '', savedRoom = '') {
  const context = await browser.newContext({ viewport: { width: 480, height: 320 }, permissions: ['microphone'] });
  if (savedRoom) await context.addInitScript((c) => localStorage.setItem('cf-room', c), savedRoom);
  await context.route('https://cdn.jsdelivr.net/npm/three@0.187.0/**', (route) => {
    const rel = new URL(route.request().url()).pathname.replace('/npm/three@0.187.0/', '');
    route.fulfill({ path: path.join(THREE_DIR, rel), contentType: 'text/javascript' });
  });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, body: '', contentType: 'text/css' }));
  const page = await context.newPage();
  page.on('pageerror', (err) => console.log(`  [${name} page error] ${err.message}`));
  page.on('console', (msg) => { if (/^\[shown\] /.test(msg.text())) shown.push(`${name}: ${msg.text().slice(8)}`); });
  page.on('console', (msg) => { if (msg.type() === 'error' && !/avatar\.js|Failed to load resource/.test(msg.text())) console.log(`  [${name}] ${msg.text()}`); });
  await page.goto(base + query);
  await page.evaluate((n) => { localStorage.setItem('cf-name', n); }, name);
  await page.waitForFunction(() => window.__ctx?.multiplayer?.session.state === 'online', null, { timeout: 20000 });
  await page.evaluate((n) => {
    const ctx = window.__ctx;
    // There may be no graphics card here, and three games to draw: two pictures a second will do, so the
    // games themselves keep up with the clock.
    const { renderer } = ctx, render = renderer.render;
    let last = 0, draws = true;
    const frame = (t) => { draws = t - last >= 500; if (draws) last = t; requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
    renderer.render = (...a) => { if (draws) render.apply(renderer, a); };
    ctx.multiplayer.setName(n);
    const { onBanner } = ctx;
    ctx.onBanner = (...text) => { console.log(`[shown] ${text.filter(Boolean).join(' ')}`); onBanner(...text); };
    window.__way = (id) => ctx.level.entrances.find((e) => e.id === id);                      // a door or window
    window.__go = (pos) => { ctx.player.loco.teleport(pos.clone()); ctx.player.rig.position.copy(pos); }; // there, with whatever you're holding
    window.__hold = (it) => { it.heldBy = 'desktop'; it.resting = true; ctx.player.desktopHeld = it; };   // in your hands
  }, name);
  await page.click('#desktop');
  pages.push(page);
  return page;
}

const get = (page, fn, arg) => page.evaluate(fn, arg);
/** Stands a player inside by a door or window (by its id), with whatever they're holding, and waits till their game has them there. */
async function standAt(page, id) {
  await page.evaluate((w) => window.__go(window.__way(w).inside), id);
  await page.waitForFunction((w) => { const a = window.__ctx.player.headPos, b = window.__way(w).inside; return Math.hypot(a.x - b.x, a.z - b.z) < 0.4; }, id, { timeout: 15000, polling: 50 });
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

try {
  // ---------- finding each other ----------
  const ash = await player('Ash');
  const code = await get(ash, () => window.__ctx.multiplayer.session.room);
  check(/^\d{4}$/.test(code), `Ash opened room ${code}`);
  const birch = await player('Birch', `&room=${code}`);
  await waitFor(birch, () => window.__ctx.multiplayer.session.peerCount === 1 && window.__ctx.multiplayer.session.isClient, null, 'Birch joined Ash by code and Ash is the host');
  const ashId = await get(ash, () => window.__ctx.multiplayer.session.id);
  const birchId = await get(birch, () => window.__ctx.multiplayer.session.id);
  await waitFor(ash, (id) => window.__ctx.net.remotes.get(id)?.present, birchId, 'Ash sees Birch at the camp');
  await waitFor(birch, (id) => window.__ctx.net.remotes.get(id)?.present, ashId, 'Birch sees Ash at the camp');
  // Birch walks; Ash sees the figure move.
  await get(birch, () => { const p = window.__ctx.player; p.teleport(window.__ctx.level.spawn.clone().set(1.5, 0, 1)); });
  await waitFor(ash, (id) => { const p = window.__ctx.net.remotes.get(id); return p && Math.abs(p.headPos.x - 1.5) < 0.2 && Math.abs(p.headPos.z - 1) < 0.2; }, birchId, "Birch's figure moves where Birch goes");
  await waitFor(birch, () => !!window.__ctx.multiplayer.board?.keys.length, null, 'The room board is up at the camp');

  // ---------- voice ----------
  await ash.click('#hud-mic'); // the voice chat button on screen while playing
  await get(birch, () => window.__ctx.multiplayer.toggleMic());
  await waitFor(ash, () => window.__ctx.voice.state === 'on', null, "Ash's mic is on");
  await waitFor(birch, () => window.__ctx.voice.state === 'on', null, "Birch's mic is on");
  await waitFor(ash, (id) => window.__ctx.voice.level(id) > 0.05, birchId, "Ash hears Birch's voice", 20000);
  await waitFor(birch, (id) => window.__ctx.voice.level(id) > 0.05, ashId, "Birch hears Ash's voice", 20000);
  await waitFor(birch, () => window.__ctx.voice.clipCount('self') > 0, null, 'Birch\'s headset keeps a short clip of Birch talking', 20000);
  await waitFor(ash, (id) => window.__ctx.voice.clipCount(id) > 0, birchId, "Ash's headset keeps a clip of Birch too", 20000);
  // Birch's voice comes out of Ash's speakers, through the levelled voice bus: tap its end and listen.
  const heard = await get(ash, async () => {
    const v = window.__ctx.voice, c = v._audio.ctx;
    const an = c.createAnalyser();
    an.fftSize = 2048;
    v._bus.clip.output.connect(an);
    const d = new Float32Array(an.fftSize);
    let loudest = 0;
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 50));
      an.getFloatTimeDomainData(d);
      let s = 0;
      for (const x of d) s += x * x;
      loudest = Math.max(loudest, Math.sqrt(s / d.length));
    }
    v._bus.clip.output.disconnect(an);
    return loudest;
  });
  check(heard > 0.02, `Birch's voice comes out of Ash's speakers (loudest ${(20 * Math.log10(heard || 1e-9)).toFixed(1)} dBFS)`);
  // The Y menu's voice volume button (the headset's own volume buttons can stop working in VR during voice chat).
  const menuVol = await get(ash, () => {
    const m = window.__ctx.menu;
    m._layout();
    const before = m.voices.label, shown = m.voices.mesh.visible;
    m.voices.action();
    return { before, after: m.voices.label, shown, saved: localStorage.getItem('cf-voice-volume') };
  });
  check(menuVol.shown && menuVol.before === 'Voices: normal' && menuVol.after === 'Voices: loud' && menuVol.saved === 'loud',
    `The menu's voices button turns voices up for Ash and remembers it (${menuVol.before} -> ${menuVol.after})`);
  await ash.waitForTimeout(400);
  const busGain = await get(ash, () => window.__ctx.voice._bus.gain.gain.value);
  check(busGain > 2.3, `Ash's voice bus follows the setting (gain ${busGain.toFixed(2)})`);
  await get(ash, () => { window.__ctx.voice.setVolume('normal'); localStorage.setItem('cf-voice-volume', 'normal'); });

  // A stranger whose own saved room code happens to be the same lands in a fresh room instead.
  const dawn = await player('Dawn', '', code);
  await waitFor(dawn, (c) => { const s = window.__ctx.multiplayer.session; return s.state === 'online' && s.room !== c && s.peerCount === 0; }, code,
    "A stranger with the same saved code is moved to a new room", 25000);
  await waitFor(ash, () => window.__ctx.multiplayer.session.peerCount === 1, null, "Ash's room is back to Ash and Birch");
  await dawn.context().close();
  pages.splice(pages.indexOf(dawn), 1);

  // ---------- into the night ----------
  await get(birch, () => window.__ctx.startMatch(0.5)); // asks the host
  await waitFor(ash, () => !!window.__ctx.level.director, null, "Birch's request starts the night on Ash's game");
  await waitFor(birch, () => !!window.__ctx.level.mirror, null, "Birch follows into the cabin, mirroring Ash's night");
  await waitFor(birch, () => window.__ctx.level.director.clock.lengthScale === 0.5, null, 'The short night Birch asked for');
  await waitFor(ash, (id) => window.__ctx.net.remotes.get(id)?.present, birchId, 'Ash sees Birch in the cabin');

  // By day: the supply crates out in the woods.
  const crates = () => JSON.stringify(window.__ctx.level.crates.list.map((c) => c.group.position.toArray().map((v) => Math.round(v * 100))));
  check(await get(ash, crates) === await get(birch, crates), 'The supply crates stand in the same places for both');
  const theDead = () => {
    const { dead, remains } = window.__ctx.level, cm = (o) => [o.x, o.y, o.z].map((v) => Math.round(v * 100));
    return JSON.stringify([dead.hung.map((h) => [h.kind, ...cm(h.pivot)]), ...[remains.skulls, remains.bears].map((list) => list.map((o) => [o.kind, ...cm(o)]))]);
  };
  check(await get(ash, theDead) === await get(birch, theDead) && await get(ash, () => window.__ctx.level.dead.hung.length > 100 && window.__ctx.level.remains.bears.length === 3), 'And so does everything that is dead in the woods');
  await get(birch, () => window.__go(window.__ctx.level.crates.list[1].edge[0].clone().setY(0)));
  await waitFor(birch, () => window.__ctx.level.crates.list[1].edge[0].distanceTo(window.__ctx.player.headPos) < 2, null, 'Birch goes out to one');
  await get(birch, () => window.__ctx.level.openCrate(1));
  await waitFor(ash, () => { const c = window.__ctx.level.crates.list; return c[1].isOpen && !c[0].isOpen && c[1].planks.every((b) => b.object.visible); }, null, 'Birch opens one: open for Ash too, with its planks to be seen');
  await waitFor(birch, () => window.__ctx.level.crates.list[1].planks.every((b) => b.object.visible), null, 'And for Birch');
  const plank = await get(birch, () => { const L = window.__ctx.level, b = L.crates.list[1].planks[3]; window.__hold(b); return L.items.indexOf(b); });
  await waitFor(ash, (i) => window.__ctx.level.items[i].heldBy === 'remote', plank, 'Ash sees Birch take one out');
  await standAt(birch, 'left-window');
  await get(birch, () => window.__ctx.level.desktopUse(window.__ctx.player));
  await waitFor(ash, (i) => window.__way('left-window').boards.includes(window.__ctx.level.items[i]), plank, 'And put it up in the cabin');

  // Birch puts a board up on the front window and nails it.
  await get(birch, () => {
    const ctx = window.__ctx, level = ctx.level, p = ctx.player;
    const e = level.entrances.find(x => x.id === 'front-window');
    p.teleport(e.inside.clone());
    const board = level.items[1];
    board.heldBy = 'desktop'; board.resting = true; p.desktopHeld = board;
  });
  await waitFor(ash, () => window.__ctx.level.items[1].heldBy === 'remote', null, 'Ash sees Birch pick up a board');
  await get(birch, () => window.__ctx.level.desktopUse(window.__ctx.player));
  await waitFor(ash, () => { const e = window.__ctx.level.entrances.find(x => x.id === 'front-window'); return e.boards.includes(window.__ctx.level.items[1]); }, null, 'The board Birch put up is up for Ash too');
  await get(birch, () => {
    const ctx = window.__ctx, p = ctx.player, hammer = ctx.level.hammer;
    hammer.heldBy = 'desktop'; hammer.resting = true; p.desktopHeld = hammer;
  });
  await waitFor(ash, () => window.__ctx.level.hammer.heldBy === 'remote', null, 'Ash sees Birch pick up the hammer');
  for (let i = 0; i < 2; i++) {
    await get(birch, () => window.__ctx.level.desktopUse(window.__ctx.player));
    await birch.waitForTimeout(300);
  }
  await waitFor(ash, () => window.__ctx.level.entrances.find(x => x.id === 'front-window').model.slots.some(s => s.state === 'nailed'), null, "Birch's two hammer hits nail it on Ash's game");
  await waitFor(birch, () => window.__ctx.level.entrances.find(x => x.id === 'front-window').model.slots.some(s => s.state === 'nailed' && s.nails === 2), null, 'And Birch still sees it nailed');
  // Everyone has a hammer of their own. It comes when they call for it, not into their hand but to be taken.
  await get(birch, () => { window.__ctx.player.desktopHeld.heldBy = null; window.__ctx.player.desktopHeld = null; });
  await birch.waitForTimeout(300);
  await get(birch, () => window.__ctx.level.equip('hammer'));
  const own = (id) => { const h = window.__ctx.level.own.hammer.find((x) => x.belongs === id); return !!h && h.object.visible && !h.heldBy && h.object.position.toArray(); };
  await waitFor(ash, own, birchId, 'Birch calls for a hammer: there it hangs, for Ash to see as well');
  await waitFor(birch, (id) => { const { level, player } = window.__ctx, h = level.own.hammer.find((x) => x.belongs === id); return h?.object.visible && !h.heldBy && !player.desktopHeld && h.object.position.distanceTo(player.headPos) < 0.9; }, birchId, "In front of Birch, within reach, not in Birch's hand");
  check(!await get(ash, (id) => window.__ctx.player.mayTake(window.__ctx.level.own.hammer.find((x) => x.belongs === id)), birchId), "It's Birch's: Ash can't take it");
  await get(ash, () => window.__ctx.level.equip('hammer'));
  await waitFor(birch, () => new Set(window.__ctx.level.own.hammer.map((h) => h.belongs).filter(Boolean)).size === 2, null, 'Ash gets another one');
  // And a flashlight that runs on being shaken.
  await get(birch, () => window.__ctx.level.equip('torch'));
  await waitFor(birch, (id) => window.__ctx.level.own.torch.some((t) => t.belongs === id && t.object.visible), birchId, 'Birch calls for a flashlight');
  await get(birch, (id) => window.__hold(window.__ctx.level.own.torch.find((t) => t.belongs === id)), birchId);
  await waitFor(ash, (id) => window.__ctx.level.own.torch.some((t) => t.belongs === id && t.heldBy === 'remote'), birchId, 'Ash sees Birch take it');
  check(await get(ash, (id) => window.__ctx.net.torchOf(id) === 0, birchId), 'It gives no light');
  for (let i = 0; i < 6; i++) { await get(birch, () => window.__ctx.level.equip('torch')); await birch.waitForTimeout(120); }
  await waitFor(ash, (id) => window.__ctx.net.torchOf(id) > 0.3, birchId, 'Until Birch shakes it, and it shines for Ash too');
  await get(birch, () => { const p = window.__ctx.player; p.desktopHeld.heldBy = null; p.desktopHeld = null; });

  // ---------- doors ----------
  // Birch throws the bolt on the front door; it's bolted on Ash's game too.
  await get(birch, () => { const L = window.__ctx.level; L.toggleLock(L.entrances.find(x => x.id === 'front-door'), true); });
  await waitFor(ash, () => window.__ctx.level.entrances.find(x => x.id === 'front-door').model.locked, null, "Birch bolts the front door and it's bolted for Ash");
  await birch.waitForTimeout(600);
  check(await get(birch, () => window.__ctx.level.entrances.find(x => x.id === 'front-door').model.locked), 'Birch still sees it bolted');
  // Bolted, it won't swing open when Birch pushes on it from outside.
  const pushed = await get(birch, () => {
    const L = window.__ctx.level, e = L.entrances.find(x => x.id === 'front-door');
    const out = e.center.clone().addScaledVector(e.normal, 0.3).addScaledVector(e.along, 0.2);
    const into = e.center.clone().addScaledVector(e.normal, -0.2).addScaledVector(e.along, 0.2);
    return L._yieldDoor(e, out, into, 0.05);
  });
  await ash.waitForTimeout(400);
  check(!pushed && await get(ash, () => window.__ctx.level.entrances.find(x => x.id === 'front-door').model.openness === 0), 'A bolted door stays shut when Birch pushes on it');
  // Birch draws the bolt and pushes the door open; Ash sees it swing.
  await get(birch, () => { const L = window.__ctx.level, e = L.entrances.find(x => x.id === 'front-door'); L.toggleLock(e, true); L._setDoorOpen(e, 0.6, true); });
  await waitFor(ash, () => { const e = window.__ctx.level.entrances.find(x => x.id === 'front-door'); return !e.model.locked && Math.abs(e.model.openness - 0.6) < 0.02; }, null, "Birch unbolts it and swings it open, and it swings open on Ash's game");
  // Ash pushes it shut; Birch sees it shut.
  await get(ash, () => { const L = window.__ctx.level; L._setDoorOpen(L.entrances.find(x => x.id === 'front-door'), 0, true); });
  await waitFor(birch, () => window.__ctx.level.entrances.find(x => x.id === 'front-door').model.openness < 0.02, null, 'Ash shuts it, and Birch sees it shut');
  // Birch puts a shoulder to it, standing open (Space by a door), and pushes it shut.
  await standAt(birch, 'front-door');
  await get(birch, () => window.__ctx.level._setDoorOpen(window.__way('front-door'), 0.5, true));
  await waitFor(ash, () => Math.abs(window.__way('front-door').model.openness - 0.5) < 0.02, null, 'Birch opens it half way');
  await get(birch, () => window.__ctx.player.keys.add('Space'));
  await waitFor(ash, () => window.__way('front-door').model.openness < 0.02, null, 'And leans on it till it is shut for Ash as well');
  await get(birch, () => window.__ctx.player.keys.delete('Space'));

  // The stove has a door too.
  await get(birch, () => { const { at } = window.__ctx.level.stove; window.__go(at.clone().setX(at.x + 0.95).setY(0)); });
  await waitFor(birch, () => { const { stove } = window.__ctx.level; return stove.parts && stove.latch().distanceTo(window.__ctx.player.headPos) < 1.4; }, null, 'Birch goes to the stove');
  await get(birch, () => window.__ctx.level.desktopUse(window.__ctx.player));
  await waitFor(ash, () => window.__ctx.level.stove.open > 1.4, null, 'Birch opens it, and it stands open for Ash');

  // A Hollow comes for the left window.
  await get(ash, () => {
    const ctx = window.__ctx, d = ctx.level.director;
    d.clock.skipTo('midnight');
    const e = ctx.level.entrances.find(x => x.id === 'left-window');
    d.attackers[0].visit(e, 'attack', { attackSeconds: 60, strikeEvery: 1.5, speed: 8 });
  });
  await waitFor(birch, () => window.__ctx.level.director.clock.phase.id === 'midnight', null, 'The night moves on for Birch too');
  await waitFor(birch, () => window.__ctx.level.director.attackers[0].root.visible, null, 'Birch sees the Hollow coming');
  await birch.waitForTimeout(1500);
  const [a0, b0] = await Promise.all([
    get(ash, () => window.__ctx.level.director.attackers[0].root.position.toArray()),
    get(birch, () => window.__ctx.level.director.attackers[0].root.position.toArray()),
  ]);
  const gap = Math.hypot(a0[0] - b0[0], a0[2] - b0[2]);
  check(gap < 2.5, `The Hollow is in the same place for both (${gap.toFixed(2)} m apart, drawn a moment behind)`);
  await shot(birch, 'birch-night');
  // Birch takes the big flashlight off its sill, clamps it on where the Hollow is, and lets it have it.
  await get(birch, () => { const f = window.__ctx.level.flashlight; if (f.slot) f.unclamp(); window.__hold(f); });
  await waitFor(ash, () => { const f = window.__ctx.level.flashlight; return !f.slot && f.heldBy === 'remote'; }, null, 'Ash sees Birch carry the big flashlight');
  await standAt(birch, 'left-window');
  await get(birch, () => window.__ctx.level.desktopUse(window.__ctx.player));
  await waitFor(ash, () => window.__ctx.level.flashlight.slot?.entrance.id === 'left-window', null, "And clamp it to the left window's sill");
  await get(ash, () => { const h = window.__ctx.level.director.attackers[0], e = window.__way('left-window'); h.root.position.copy(e.outside).addScaledVector(e.normal, 1.5); h.state = 'approach'; }); // (not all the way from the trees)
  await waitFor(ash, () => window.__ctx.level.director.attackers[0].state === 'attack', null, 'The Hollow is at the boards there', 30000);
  for (const page of [ash, birch]) await get(page, () => { const { net } = window.__ctx, play = net._play; window.__heard = []; net._play = (name, ...a) => { window.__heard.push(name); play(name, ...a); }; });
  await get(birch, () => window.__ctx.level.flashlight.pull());
  check(await get(birch, () => window.__ctx.level.flashlight.charge < 0.5), 'Birch pulls the trigger: it goes off at once');
  const hollow = ([state, clip]) => { const h = window.__ctx.level.director.attackers[0]; return h.state === state && h._wanted === clip; };
  await Promise.all([
    waitFor(ash, hollow, ['dazzled', 'Dazzled'], 'And the Hollow reels from it'),
    waitFor(birch, hollow, ['dazzled', 'Dazzled'], 'For Birch as well'),
  ]);
  check(await get(ash, () => window.__ctx.level.flashlight.charge < 1), 'Ash saw the flash too');
  await Promise.all([ash, birch].map((page, i) => waitFor(page, () => window.__heard.includes('hollow_screech'), null, `${['Ash', 'Birch'][i]} hears it screech`)));
  await waitFor(birch, hollow, ['flee', 'Flee'], 'Then it runs for its life');
  await waitFor(birch, () => { const h = window.__ctx.level.director.attackers[0], e = window.__way('left-window'); return !h.root.visible || h.root.position.distanceTo(e.outside) > 8; }, null, 'Away into the woods');
  // Nobody is defending the cabin in this test: send the Hollows back and keep them away while the
  // rest is checked.
  await get(ash, () => { const d = window.__ctx.level.director; for (const a of d.attackers) a.hide(); d.nextVisit = d.crawlerTimer = d.outages.timer = 1e6; });

  // The creature speaks in Birch's voice, for everyone.
  await get(birch, () => {
    const v = window.__ctx.voice, play = v.playMimic.bind(v);
    window.__mimics = [];
    v.playMimic = (...a) => { const r = play(...a); window.__mimics.push([a[0], r]); return r; };
  });
  const said = await get(ash, (id) => window.__ctx.net.mimic(window.__ctx.level.director.voiceSpot(), id), birchId);
  check(said, 'Ash\'s game makes the creature copy Birch');
  await waitFor(birch, () => window.__mimics.some(([who, ok]) => who === 'self' && ok), null, 'Birch hears their own voice from outside');

  // ---------- a late joiner ----------
  const cedar = await player('Cedar', `&room=${code}`);
  await waitFor(cedar, () => !!window.__ctx.level.mirror, null, 'Cedar joins late and lands in the night in progress');
  await waitFor(cedar, () => window.__ctx.level.entrances.find(x => x.id === 'front-window').model.slots.some(s => s.state === 'nailed'), null, "Cedar sees the board Birch nailed");
  await waitFor(cedar, () => window.__ctx.level.director.clock.phase.id === 'midnight', null, 'Cedar is at midnight like everyone else');
  check(await get(cedar, crates) === await get(birch, crates) && await get(cedar, () => window.__ctx.level.crates.list[1].isOpen), 'With the crates in the same places, and the open one open');
  await waitFor(cedar, () => window.__ctx.level.stove.open > 1.4, null, 'The door of the stove is open, too');

  // ---------- a hammer on somebody else ----------
  await standAt(birch, 'front-window');
  await get(cedar, () => { const e = window.__way('front-window'); window.__go(e.inside.clone().addScaledVector(e.normal, -1)); });
  await waitFor(ash, ([a, b]) => { const at = (id) => window.__ctx.net.remotes.get(id)?.headPos; return at(a) && at(b) && at(a).distanceTo(at(b)) < 1.6; }, [birchId, await get(cedar, () => window.__ctx.multiplayer.session.id)], 'Cedar comes up to Birch');
  await Promise.all([
    waitFor(ash, (id) => window.__ctx.net.remotes.get(id).avatar.eyes.sore > 0, birchId, "Cedar hits Birch with a hammer: Ash sees it in Birch's eyes"),
    waitFor(birch, () => window.__heard.includes('bonk'), null, 'Birch hears it'),
    get(cedar, (id) => window.__ctx.net.bonk(id), birchId),
  ]);
  check(await get(cedar, (id) => window.__ctx.net.remotes.get(id).present && !window.__ctx.level.director.out.has(id), birchId), 'And it does Birch no harm');

  // ---------- the dead talk among themselves ----------
  const loud = (id) => window.__ctx.voice.peers.get(id)?.nodes?.gain.gain.value ?? -1;
  const hears = ([id, on]) => { const g = window.__ctx.voice.peers.get(id)?.nodes?.gain.gain.value ?? -1; return on ? g > 0.5 : g >= 0 && g < 0.01; };
  const cedars = await get(cedar, () => window.__ctx.multiplayer.session.id);
  await cedar.click('#hud-mic');
  await waitFor(ash, (id) => window.__ctx.voice.level(id) > 0.05, cedars, "Cedar's mic is on, and Ash hears Cedar", 20000);
  await waitFor(ash, hears, [birchId, true], 'Ash hears Birch');
  await get(ash, (ids) => { for (const id of ids) window.__ctx.level.director.out.add(id); }, [birchId, cedars]);
  await Promise.all([birch, cedar].map((page) => waitFor(page, () => window.__ctx.player.watching, null, 'Birch and Cedar are both dead')));
  await Promise.all([birch, cedar].map((page) => waitFor(page, () => /Until sunrise you can go about/.test(document.querySelector('#banner').textContent), null, 'And are told what they can do till sunrise')));
  await Promise.all([
    waitFor(ash, hears, [birchId, false], 'Ash, alive, hears no more of Birch'), waitFor(ash, hears, [cedars, false], 'Nor of Cedar'),
    waitFor(birch, hears, [cedars, true], 'Birch and Cedar still hear each other'), waitFor(cedar, hears, [birchId, true], 'Both ways'),
    waitFor(birch, hears, [ashId, true], 'And they hear Ash'),
  ]);
  await waitFor(birch, (id) => window.__ctx.net.remotes.get(id).avatar.visible, cedars, 'They see each other, too');
  const before = await get(ash, () => window.__ctx.net.remotes.all().map((p) => window.__ctx.voice.peers.get(p.id)?.clips[0]?.at ?? 0));
  await ash.waitForTimeout(3500);
  check(JSON.stringify(before) === JSON.stringify(await get(ash, () => window.__ctx.net.remotes.all().map((p) => window.__ctx.voice.peers.get(p.id)?.clips[0]?.at ?? 0))), "And nothing they say is kept to be copied");
  await get(ash, () => window.__ctx.level.director.out.clear());
  await waitFor(ash, hears, [birchId, true], `Back again, and Ash hears Birch (${(await get(ash, loud, birchId)).toFixed(2)})`);

  // ---------- the host leaves ----------
  await ash.context().close();
  pages.splice(pages.indexOf(ash), 1);
  await waitFor(birch, () => window.__ctx.multiplayer.session.isHost && !window.__ctx.level.mirror, null, 'Birch takes over as host and keeps the night going', 20000);
  const quiet = () => { const d = window.__ctx.level.director; d.nextVisit = d.crawlerTimer = d.outages.timer = d.nextVoice = d.nextFalseAlarm = 1e6; };
  await get(birch, quiet);
  await waitFor(birch, (id) => !window.__ctx.level.own.hammer.some((h) => h.belongs === id), ashId, "Ash's own hammer has gone with them");
  await waitFor(cedar, (id) => window.__ctx.multiplayer.session.hostId === id, birchId, 'Cedar now follows Birch');
  const clockOf = (page) => get(page, () => { const c = window.__ctx.level.director?.clock; return c ? [c.timeInPhase, c.state, c.lostReason, c.phase.id] : null; });
  const c0 = await clockOf(cedar);
  await cedar.waitForTimeout(1500);
  const c1 = await clockOf(cedar);
  check(c0 && c1 && c1[0] > c0[0], `The night clock keeps running for Cedar under the new host${c0 && c1 && c1[0] > c0[0] ? '' : ` (${JSON.stringify([c0, c1, await clockOf(birch)])})`}`);
  await waitFor(cedar, () => window.__ctx.level.entrances.find(x => x.id === 'front-window').model.slots.some(s => s.state === 'nailed'), null, 'The nailed board is still there');

  // ---------- night 3: the crawler ----------
  const cedarId = await get(cedar, () => window.__ctx.multiplayer.session.id);
  await get(birch, () => {
    const d = window.__ctx.level.director;
    d.clock.night = 3;
    d.crawler.raid(window.__way('front-door'));
  });
  await waitFor(cedar, () => window.__ctx.level.director.clock.night === 3, null, 'Cedar is on night 3 with everyone else');
  await waitFor(cedar, () => window.__ctx.level.director.crawler.root.visible, null, 'Cedar sees the crawler come out of the trees');
  await waitFor(cedar, () => { const c = window.__ctx.level.director.crawler; return !!c.headBone && ['Stare', 'Walk', 'Run'].includes(c._wanted); }, null, "It's the real crawler model on Cedar's game, on its way");
  await cedar.waitForTimeout(400);
  const crawlerAt = async (page) => get(page, () => window.__ctx.level.director.crawler.root.position.toArray());
  const [cb, cc] = [await crawlerAt(birch), await crawlerAt(cedar)];
  const crawlerGap = Math.hypot(cb[0] - cc[0], cb[2] - cc[2]);
  check(crawlerGap < 0.8, `The crawler is in the same place for both (${crawlerGap.toFixed(2)} m apart, drawn a moment behind)`);
  // It goes for the front door and picks the lock.
  await get(birch, () => window.__ctx.level.director.crawler.hide());
  await standAt(birch, 'back-door');
  await standAt(cedar, 'front-door');
  await waitFor(birch, (id) => { const L = window.__ctx.level, h = L.director._heads().find((x) => x.id === id); return h && L.isInside(h.pos); }, cedarId, 'Cedar goes inside');
  await get(birch, () => {
    const L = window.__ctx.level, d = L.director, c = d.crawler, e = window.__way('front-door');
    for (const x of L.entrances) if (x.door && !x.model.locked) { L._setDoorOpen(x, 0); L.toggleLock(x, false); }
    c.raid(e);
    c._setOut(d._knows(), e.outside);
    c.root.position.copy(e.outside).addScaledVector(e.normal, 3); // (not all the way from the trees)
  });
  const crawler = (state) => window.__ctx.level.director.crawler.state === state;
  await waitFor(cedar, () => { const c = window.__ctx.level.director.crawler; return c.state === 'pick' && c._wanted === 'PickLock' && c.actions.PickLock.isRunning(); }, null, "The crawler is at the front door's lock, and Cedar sees it picking", 40000);
  await waitFor(cedar, () => window.__way('front-door').door.picked > 0.05, null, 'The bolt gives, bit by bit');
  await get(cedar, () => window.__ctx.level.workBolt(window.__way('front-door')));
  await waitFor(birch, crawler, 'rattle', 'Cedar throws it home again: the crawler is locked out, and rattles the door');
  await waitFor(birch, () => window.__ctx.level.director.crawler.state === 'pick' && window.__way('front-door').door.picked < 0.3, null, 'And has to start over', 20000);
  await get(birch, () => window.__ctx.level.toggleLock(window.__way('front-door'), false)); // somebody draws the bolt
  await waitFor(cedar, () => { const o = window.__way('front-door').model.openness; return window.__ctx.level.director.crawler._wanted === 'EaseDoor' && o > 0.08 && o < 0.31; }, null, 'Not bolted, it eases the door open a little way', 40000);
  await get(cedar, () => window.__ctx.player.keys.add('Space'));
  await waitFor(birch, () => window.__way('front-door').model.openness < 0.02 && ['shut', 'frenzy'].includes(window.__ctx.level.director.crawler.state), null, 'Cedar puts a shoulder to it and shoves it shut in its face');
  await get(cedar, () => window.__ctx.player.keys.delete('Space'));
  await waitFor(cedar, () => { const c = window.__ctx.level.director.crawler; return c.state === 'frenzy' && c._wanted === 'Frenzy'; }, null, 'It goes frantic at the lock');
  check(await get(cedar, () => window.__way('front-door').shock.ready), 'The switch beside the door is charged');
  await get(cedar, () => window.__way('front-door').shock.flick());
  await Promise.all([[birch, 'Cedar flicks it: the current goes through the crawler'], [cedar, 'For Cedar as well']].map(([page, what]) => waitFor(page, () => window.__ctx.level.director.crawler._wanted === 'Shocked', null, what)));
  await waitFor(cedar, () => { const c = window.__ctx.level.director.crawler, e = window.__way('front-door'); return !c.root.visible || (c.state === 'retreat' && c.root.position.distanceTo(e.outside) > 4); }, null, 'And it runs off into the dark', 20000);
  check(await get(birch, () => window.__way('front-door').model.openness < 0.02 && !window.__way('front-door').model.breached), 'The door held');
  await get(birch, () => { const d = window.__ctx.level.director; d.crawler.hide(); d.crawlerTimer = 1e6; d.clock.night = 1; });

  // ---------- up on the roof ----------
  // (In a headset you get up there hand over hand. Cedar, at a screen, is held up there.)
  await get(cedar, () => {
    const { level, player } = window.__ctx, own = player._updateDesktop, z = level.roof.drops[1].z - 1.1, y = level.roof.top(z).y - 0.3; // over the porch
    window.__go(player.headPos.clone().set(0.6, 0, z));
    player._updateDesktop = function (dt) { own.call(this, dt); const up = y - this.rig.position.y; for (const at of [this.rig.position, this.loco.root, this.headPos, this.loco.head]) at.y += up; };
  });
  await waitFor(birch, (id) => { const h = window.__ctx.net.allHeads().find((x) => x.id === id); return h && window.__ctx.level.onRoof(h.pos); }, cedarId, 'Cedar is up on the roof');
  await get(birch, (id) => { // one that has been in, and is after Cedar
    const { level } = window.__ctx, h = level.director.attackers[0];
    h._setOut();
    h._comeFrom({ x: 0.6, z: level.climbs[0].z - 2.6 }, { x: 0, z: 0 });
    h.gotIn = true;
    h.after = id;
    h._pursue();
  }, cedarId);
  await waitFor(cedar, () => {
    const h = window.__ctx.level.director.attackers[0], { on, limbs } = h.climb;
    return h._wanted === 'Clamber' && on && h.position.y > 1 && limbs.every((l) => l.air || l.end.getWorldPosition(l.at.clone()).distanceTo(l.at) < 0.06);
  }, null, 'A Hollow that is after them comes up the back wall, and Cedar sees it holding on with hands and feet');
  await waitFor(cedar, () => { const h = window.__ctx.level.director.attackers[0]; return h.aloft && h._wanted === 'Walk' && h.position.distanceTo(window.__ctx.player.headPos) < 3; }, null, 'It comes over the top at Cedar', 20000);
  await get(cedar, () => window.__ctx.level.hitMonster(0));
  await waitFor(cedar, () => window.__ctx.level.director.attackers[0]._wanted === 'Leap', null, "Cedar's hammer drives it off the roof");
  await waitFor(cedar, () => { const h = window.__ctx.level.director.attackers[0]; return !h.root.visible || (h.state === 'leave' && h.position.y < 0.1); }, null, 'And away', 20000);
  await get(birch, () => window.__ctx.level.director.attackers[0].hide());
  await get(cedar, () => { delete window.__ctx.player._updateDesktop; });

  // ---------- the power, and being caught ----------
  const lost = () => window.__ctx.level.director.clock.state === 'lost';
  await get(birch, () => window.__ctx.level.director._breakDown());
  await waitFor(cedar, () => !window.__ctx.level.director.powerOn, null, 'The generator breaks down, and the lights go out for Cedar too');
  await get(cedar, () => { const L = window.__ctx.level, p = window.__ctx.player; p.teleport(L.generator.leverPos.clone().setY(0)); });
  await waitFor(birch, (id) => { const h = window.__ctx.net.allHeads().find(x => x.id === id); return h && Math.hypot(h.pos.x, h.pos.z) > 45; }, cedarId, 'Cedar follows the wire out to the generator');
  await get(cedar, () => window.__ctx.level.desktopUse(window.__ctx.player));
  await waitFor(birch, () => window.__ctx.level.director.powerOn, null, "Cedar pulls the lever down, and the lights come on in Birch's game");
  await waitFor(cedar, () => window.__ctx.level.director.powerOn, null, "And in Cedar's");
  // A Hollow is in the cabin with them, and it hunts, lights or no lights. Cedar is the nearer one.
  await standAt(cedar, 'left-window');
  await get(birch, quiet);
  await standAt(birch, 'back-door');
  await waitFor(birch, (id) => { const h = window.__ctx.net.allHeads().find((x) => x.id === id); return h && Math.hypot(h.pos.x, h.pos.z) < 4; }, cedarId, 'Cedar is back in the cabin');
  const letIn = () => {
    const L = window.__ctx.level, d = L.director, h = d.attackers[0], e = window.__way('front-window');
    h._setOut();
    h.gotIn = true;
    h._comeFrom(e.inside, e.center.clone().addScaledVector(e.normal, -4));
    h._indoors();
  };
  await get(birch, letIn);
  await waitFor(cedar, () => { const h = window.__ctx.level.director.attackers[0]; return h.root.visible && ['inside', 'hunt'].includes(h.state); }, null, 'A Hollow is in the cabin, and Cedar sees it coming');
  check(!await get(birch, lost), "That isn't the end of the night");
  await waitFor(birch, (id) => window.__ctx.level.director.out.has(id), cedarId, 'With the lights on it gets hold of Cedar', 40000);
  await get(birch, () => window.__ctx.level.director.attackers[0].hide());
  await waitFor(cedar, () => window.__ctx.player.watching, null, "Cedar is dead, and Cedar's own game knows");
  await cedar.waitForTimeout(500);
  check(!await get(birch, lost) && !await get(cedar, lost) && !await get(birch, () => window.__ctx.player.watching), 'Birch is alive, so the night goes on');
  await waitFor(birch, (id) => { const r = window.__ctx.net.remotes.get(id); return r.present && !r.avatar.visible; }, cedarId, "Birch doesn't see Cedar any more");
  const bolted = await get(birch, () => window.__way('back-door').model.locked);
  await get(cedar, (on) => { const L = window.__ctx.level, net = window.__ctx.net; net.request({ lk: [L.entrances.indexOf(window.__way('back-door')), on ? 0 : 1] }); net.request({ g: 1 }); }, bolted);
  await cedar.waitForTimeout(700);
  check(await get(birch, (on) => window.__way('back-door').model.locked === on && !window.__ctx.level.items[1].heldBy, bolted) && !await get(cedar, () => window.__ctx.level.equip('hammer')), "The dead can't touch anything");
  await shot(cedar, 'cedar-dead');
  await get(birch, letIn);
  await waitFor(birch, lost, null, 'It gets Birch as well: now everyone is dead, and the night is lost', 40000);
  const defeated = () => document.body.classList.contains('defeated') && document.querySelector('#defeat [data-reason]').textContent;
  await waitFor(cedar, defeated, null, 'Cedar gets the defeat screen as well');
  const [whyB, whyC] = await Promise.all([get(birch, defeated), get(cedar, defeated)]);
  check(whyB === whyC && whyC === 'Everyone is dead. A Hollow got Birch last.', `It says the same to both: "${whyC}"`);
  await cedar.waitForTimeout(1500);
  await shot(cedar, 'cedar-defeated');
  await get(cedar, () => document.querySelector('#defeat [data-again]').click());
  const fresh = () => { const c = window.__ctx.level.director?.clock; return c?.state === 'running' && c.phase.id === 'day' && c.night === 1 && window.__ctx.level.group.visible && !window.__ctx.player.watching && !document.body.classList.contains('defeated'); };
  await waitFor(birch, fresh, null, 'Cedar presses Try again, and Birch is back at the start of that day');
  await waitFor(cedar, fresh, null, 'And so is Cedar');
  await get(birch, quiet);

  // ---------- the lake ----------
  // Cedar takes a fishing rod out of a crate, and goes out on the dock with it.
  const rods = () => window.__ctx.level.crates.list.map((c) => !!c.rod);
  const [rodsB, rodsC] = await Promise.all([get(birch, rods), get(cedar, rods)]), crate = rodsC.indexOf(true);
  check(rodsB.filter(Boolean).length === 4 && rodsB.join() === rodsC.join(), 'There is a fishing rod in every second crate, and in the same ones for both');
  await get(cedar, (k) => window.__go(window.__ctx.level.crates.list[k].edge[0].clone().setY(0)), crate);
  await waitFor(cedar, (k) => window.__ctx.level.crates.list[k].edge[0].distanceTo(window.__ctx.player.headPos) < 2, crate, 'Cedar goes to one of them');
  await get(cedar, (k) => window.__ctx.level.openCrate(k), crate);
  await waitFor(birch, (k) => { const c = window.__ctx.level.crates.list[k]; return c.isOpen && c.rod.object.visible; }, crate, 'Cedar opens it, and Birch sees the rod in it');
  await get(cedar, async (k) => {
    const { DOCK, DOCK_YAW, onDock } = await import('/src/levels/lake-layout.js'), { level, player } = window.__ctx, { rod } = level.crates.list[k], [x, z] = onDock(12);
    window.__hold(window.__rod = rod);
    window.__go(player.headPos.clone().set(x, DOCK.top, z));
    player.yaw = DOCK_YAW; player.pitch = -0.1;
  }, crate);
  await waitFor(birch, ([k, id]) => { const { rod } = window.__ctx.level.crates.list[k], head = window.__ctx.net.remotes.get(id).headPos; window.__rod = rod; return rod.heldBy === 'remote' && rod.object.position.distanceTo(head) < 1 && window.__ctx.level.lake.inMist < 1 && head.z > 40; }, [crate, cedarId], 'Birch sees Cedar out on the dock with it');
  await get(birch, async () => { const { DOCK, onDock } = await import('/src/levels/lake-layout.js'), { player } = window.__ctx, [x, z] = onDock(8.5, -0.5); window.__go(player.headPos.clone().set(x, DOCK.top, z)); });
  await get(cedar, () => window.__ctx.level.desktopUse(window.__ctx.player));
  await waitFor(birch, () => window.__rod.mode === 'out' && !window.__rod.flying && window.__rod.line.visible, null, 'Cedar casts, and Birch, who has come along, sees the float on the water');
  // Something bites at once. Cedar pulls up, and reels it in, letting it run whenever it pulls too hard.
  await get(cedar, () => new Promise((done) => {
    const { level, player } = window.__ctx, rod = window.__rod, began = performance.now();
    rod.wait = 0.2;
    const timer = setInterval(() => {
      if (rod.mode === 'out' && rod.bite > 0) level.desktopUse(player);
      if (rod.mode === 'on' && rod.strain < 0.45) player.keys.add('KeyF'); else player.keys.delete('KeyF');
      if (rod.mode === 'up' || rod.mode === 'in' || performance.now() - began > 60000) { clearInterval(timer); player.keys.delete('KeyF'); done(); }
    }, 30);
  }));
  const catchOf = () => { const { level } = window.__ctx, { fish } = window.__rod; return fish && [level.items.indexOf(fish), fish.look, level.fish.all.filter((f) => f.caught).length]; };
  await waitFor(cedar, () => window.__rod.mode === 'up' && window.__rod.fish?.object.visible, null, 'Cedar has something on the hook');
  await waitFor(birch, () => window.__rod.mode === 'up' && window.__rod.fish?.object.visible, null, 'And Birch sees it hanging there');
  const [hungB, hungC] = await Promise.all([get(birch, catchOf), get(cedar, catchOf)]);
  check(hungB?.[2] === 1 && hungB.join() === hungC?.join(), `The same one for both (${JSON.stringify([hungB, hungC])})`);
  await shot(cedar, 'cedar-fish');
  await get(cedar, () => window.__ctx.level.fishing.desktopTake(window.__ctx.player));
  await waitFor(birch, (i) => { const f = window.__ctx.level.items[i]; return window.__rod.mode === 'in' && !window.__rod.fish && f.caught && f.heldBy === 'remote'; }, hungB?.[0], 'Cedar takes it off the hook');
  await get(cedar, async () => {
    const { onDock } = await import('/src/levels/lake-layout.js'), { player, level } = window.__ctx, fish = player.desktopHeld, [x, z] = onDock(18);
    fish.object.position.set(x, 0, z);
    player.desktopHeld = fish.heldBy = null;
    level.onRelease(fish, fish.velocity.clone().set(0, 0, 0));
  });
  await waitFor(cedar, () => window.__ctx.level.fish.all.every((f) => !f.caught && !f.object.visible), null, 'Back in the water, it goes back where it came from');
  // Then Cedar falls in, and stays under for too long. By day the lake gives you back.
  await get(cedar, async () => { const { onDock } = await import('/src/levels/lake-layout.js'), { player } = window.__ctx, [x, z] = onDock(8, 5); window.__go(player.headPos.clone().set(x, -3.2, z)); player.yaw = player.pitch = 0; });
  await waitFor(cedar, () => window.__ctx.level.swim.under, null, 'Cedar is in the lake, and under');
  await waitFor(birch, (id) => window.__ctx.net.remotes.get(id).headPos.y < -0.5, cedarId, 'Birch sees where');
  await get(cedar, () => { window.__ctx.level.swim.air = 0.01; });
  await waitFor(cedar, () => !window.__ctx.level.swim.under && window.__ctx.level.swim.air > 0.5 && window.__ctx.player.headPos.y > 0.5, null, 'Cedar drowns, and wakes up on the bank');
  check(!await get(cedar, () => window.__ctx.player.watching) && !await get(birch, (id) => window.__ctx.level.director.out.has(id), cedarId), 'And is alive, by day');

  // ---------- the attic ----------
  await Promise.all([birch, cedar].map((page) => page.waitForFunction(() => window.__ctx.level.pulley.parts, null, { timeout: 30000 })));
  await Promise.all([birch, cedar].map((page) => get(page, async () => { const { spiders } = window.__ctx.level; await spiders.dolls?.loaded; for (let i = 0; i < 20 && !spiders.ready; i++) spiders.prepare(1e9); }))); // (all their ways through the house, straight away)
  // Day 1 of the short game: Birch lays a fish on the tray, and Cedar pulls it up.
  await get(birch, () => { const { clock } = window.__ctx.level.director; clock.night = 1; clock.skipTo('day'); });
  await Promise.all([birch, cedar].map((page) => waitFor(page, () => { const { spiders, director: { clock } } = window.__ctx.level; return clock.lengthScale === 0.5 && clock.night === 1 && clock.is('day') && spiders.hungry; }, null, page === birch ? 'On the very first day of the short game they are hungry' : 'On Cedar\'s game too')));
  await get(birch, () => {
    const L = window.__ctx.level, fish = L.fish.land(0, 3);
    fish.object.position.set(0, 0.75, -0.05);
    L.fish.putDown(fish);
  });
  await waitFor(cedar, () => window.__ctx.level.pulley.load?.caught, null, 'Birch lays a fish on the tray in the middle of the cabin, and Cedar sees it there');
  await get(cedar, () => { const { player, level } = window.__ctx, at = level.pulley.middle; window.__go(at.clone().setY(0).add(at.clone().set(1, 0, 0.6))); });
  await cedar.waitForTimeout(400);
  await get(cedar, () => window.__ctx.level.desktopUse(window.__ctx.player));
  await waitFor(birch, () => window.__ctx.level.pulley.open > 1, null, 'Cedar pulls the rope, and up it goes for Birch too');
  await Promise.all([[birch, 'Up there it is taken, and they have been fed'], [cedar, 'For Cedar as well']].map(([page, what]) => waitFor(page, () => window.__ctx.level.spiders.fed && !window.__ctx.level.fish.all.some((f) => f.caught), null, what, 30000)));
  await waitFor(cedar, () => window.__ctx.level.pulley.taken === null && window.__ctx.level.pulley.open === 0, null, 'The tray comes back, with nothing on it', 40000);
  // The next night nobody has fed them. Birch is outside, Cedar isn't.
  await get(birch, () => { const L = window.__ctx.level, { clock } = L.director; clock.night = 2; L.spiders.fed = false; clock.skipTo('nightfall'); clock.timeInPhase = clock.duration - 6; window.__go(L.pulley.middle.clone().set(1.2, 0, 7.6)); });
  await get(cedar, () => window.__go(window.__ctx.level.pulley.middle.clone().set(0.9, 0, 1.3)));
  await waitFor(cedar, () => { const { spiders } = window.__ctx.level; return spiders.stage === 'restless' && spiders.bigs.filter((b) => b.awake).length > 5; }, null, 'Just before midnight they wake up over their heads, in both games');
  await waitFor(cedar, () => window.__ctx.level.spiders.holds, null, 'Midnight: the cabin is theirs');
  await waitFor(cedar, () => window.__ctx.level.attic.hatch.open > 2.5 && window.__ctx.level.spiders.brood.list.filter((m) => m.climber.pos.y < 2.5).length > 20, null, 'The trapdoor flies open, and they pour into the cabin', 20000);
  await Promise.all([
    waitFor(birch, (id) => window.__ctx.level.director.out.has(id), cedarId, 'They get Cedar', 40000),
    waitFor(cedar, () => window.__ctx.player.watching, null, "Cedar is dead, on Cedar's own game too", 40000),
  ]);
  check(await get(birch, () => { const d = window.__ctx.level.director; return d.clock.state === 'running' && !d.out.has(window.__ctx.player.id); }), 'And let Birch be, out there');
  const theirs = (page) => get(page, () => window.__ctx.level.spiders.bigs.map((b) => b.doll.pos.toArray()));
  const [pb, pc] = await Promise.all([theirs(birch), theirs(cedar)]), apart = pb.map((p, i) => Math.hypot(...p.map((v, k) => v - pc[i][k])));
  check(Math.max(...apart) < 1.2, `The big ones are in the same places for both (${Math.max(...apart).toFixed(2)} m apart at the most, drawn a moment behind)`);
  await shot(cedar, 'cedar-spiders');
  await get(birch, () => { const { clock } = window.__ctx.level.director; clock.skipTo('deepnight'); clock.timeInPhase = clock.duration - 0.2; });
  await waitFor(cedar, () => window.__ctx.level.spiders.stage === 'home' && !window.__ctx.player.watching, null, 'The sun comes up: they go home, and Cedar is back');
  await waitFor(cedar, () => window.__ctx.level.spiders.stage === 'asleep', null, 'And sleep', 20000);

  // Back to camp together (a moment later: one change of place at a time).
  await birch.waitForTimeout(1600);
  await get(birch, () => window.__ctx.goLobby());
  await waitFor(cedar, () => !window.__ctx.level.director, null, 'Birch goes back to camp and Cedar comes along');

  const others = shown.filter((s) => !HOW.some((how) => how.test(s.slice(s.indexOf(': ') + 2))));
  check(shown.length > 5 && !others.length, `In all that time there was nothing to read but how something is done (${shown.length} lines${others.map((s) => ` | ${s}`).join('')})`);
  check(shown.filter((s) => /^Cedar: Until sunrise/.test(s)).length === 1, 'Cedar has died three times, and was told only once what the dead can do');
} finally {
  await browser.close();
  await relay.close();
  site.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll multiplayer checks passed');
process.exit(failures ? 1 : 0);
