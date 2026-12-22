// Multiplayer in real browsers: three players on this machine connect through a relay running
// here (instead of the public ones), with fake microphones, and play a night together.
//
//   npm run e2e        (needs Playwright with Chromium: npm i -g playwright && npx playwright install chromium)
//
// It checks: players find each other by room code, see each other, follow the host from the
// camp into the cabin, a guest's board and nails count for everyone, creatures move the same
// for everyone, voices arrive and come out loud (with a volume setting), the creature can replay
// a player's voice, a late joiner gets the night as it is, when the host leaves the next player
// carries the night on, a guest can get the generator going, and being caught in the dark is the
// end of the night for everyone, until someone tries it again.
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
  page.on('console', (msg) => { if (msg.type() === 'error' && !/avatar\.js|Failed to load resource/.test(msg.text())) console.log(`  [${name}] ${msg.text()}`); });
  await page.goto(base + query);
  await page.evaluate((n) => { localStorage.setItem('cf-name', n); }, name);
  await page.waitForFunction(() => window.__ctx?.multiplayer?.session.state === 'online', null, { timeout: 20000 });
  await page.evaluate((n) => window.__ctx.multiplayer.setName(n), name);
  await page.click('#desktop');
  pages.push(page);
  return page;
}

const get = (page, fn, arg) => page.evaluate(fn, arg);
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
  // Birch leans on it (Space by a door): Ash's game knows someone is holding it.
  await get(birch, () => { const p = window.__ctx.player; p.teleport(window.__ctx.level.entrances.find(x => x.id === 'front-door').inside.clone()); p.keys.add('Space'); });
  await waitFor(ash, () => window.__ctx.net.doorHeld('front-door'), null, "Birch holds the front door and Ash's game counts it as held");
  await get(birch, () => window.__ctx.player.keys.delete('Space'));
  await waitFor(ash, () => !window.__ctx.net.doorHeld('front-door'), null, 'And lets go of it');

  // Ash holds the back door; a Hollow comes for the front window.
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
  // Nobody is defending the cabin in this test: send the Hollows back and keep them away, so
  // the night isn't lost through an open window while the rest is checked.
  await get(ash, () => { const d = window.__ctx.level.director; for (const a of d.attackers) a.hide(); d.nextVisit = 1e6; });

  // The creature speaks in Birch's voice, for everyone.
  await get(birch, () => {
    const v = window.__ctx.voice, play = v.playMimic.bind(v);
    window.__mimics = [];
    v.playMimic = (...a) => { const r = play(...a); window.__mimics.push([a[0], r]); return r; };
  });
  const said = await get(ash, (id) => window.__ctx.net.mimic(null, id), birchId);
  check(said, 'Ash\'s game makes the creature copy Birch');
  await waitFor(birch, () => window.__mimics.some(([who, ok]) => who === 'self' && ok), null, 'Birch hears their own voice from outside');

  // ---------- a late joiner ----------
  const cedar = await player('Cedar', `&room=${code}`);
  await waitFor(cedar, () => !!window.__ctx.level.mirror, null, 'Cedar joins late and lands in the night in progress');
  await waitFor(cedar, () => window.__ctx.level.entrances.find(x => x.id === 'front-window').model.slots.some(s => s.state === 'nailed'), null, "Cedar sees the board Birch nailed");
  await waitFor(cedar, () => window.__ctx.level.director.clock.phase.id === 'midnight', null, 'Cedar is at midnight like everyone else');

  // ---------- the host leaves ----------
  await ash.context().close();
  pages.splice(pages.indexOf(ash), 1);
  await waitFor(birch, () => window.__ctx.multiplayer.session.isHost && !window.__ctx.level.mirror, null, 'Birch takes over as host and keeps the night going', 20000);
  await get(birch, () => { window.__ctx.level.director.nextVisit = 1e6; });
  await waitFor(cedar, (id) => window.__ctx.multiplayer.session.hostId === id, birchId, 'Cedar now follows Birch');
  const clockOf = (page) => get(page, () => { const c = window.__ctx.level.director?.clock; return c ? [c.timeInPhase, c.state, c.lostReason, c.phase.id] : null; });
  const c0 = await clockOf(cedar);
  await cedar.waitForTimeout(1500);
  const c1 = await clockOf(cedar);
  check(c0 && c1 && c1[0] > c0[0], `The night clock keeps running for Cedar under the new host${c0 && c1 && c1[0] > c0[0] ? '' : ` (${JSON.stringify([c0, c1, await clockOf(birch)])})`}`);
  await waitFor(cedar, () => window.__ctx.level.entrances.find(x => x.id === 'front-window').model.slots.some(s => s.state === 'nailed'), null, 'The nailed board is still there');

  // ---------- night 3: the crawler ----------
  const cedarId = await get(cedar, () => window.__ctx.multiplayer.session.id);
  await get(birch, (id) => {
    const d = window.__ctx.level.director;
    d.clock.night = 3;
    const head = d._heads().find(h => h.id === id);
    head.pos.set(0, 1.2, 9); // out in the yard, where it hunts
    d.crawler.hunt(head);
  }, cedarId);
  await waitFor(cedar, () => window.__ctx.level.director.clock.night === 3, null, 'Cedar is on night 3 with everyone else');
  await waitFor(cedar, () => window.__ctx.level.director.crawler.root.visible, null, 'Cedar sees the crawler come out of the trees');
  await waitFor(cedar, () => { const c = window.__ctx.level.director.crawler; return !!c.headBone && ['Stare', 'Walk', 'Lunge'].includes(c._wanted); }, null, "It's the real crawler model on Cedar's game, staring or coming");
  await cedar.waitForTimeout(400);
  const crawlerAt = async (page) => get(page, () => window.__ctx.level.director.crawler.root.position.toArray());
  const [cb, cc] = [await crawlerAt(birch), await crawlerAt(cedar)];
  const crawlerGap = Math.hypot(cb[0] - cc[0], cb[2] - cc[2]);
  check(crawlerGap < 0.8, `The crawler is in the same place for both (${crawlerGap.toFixed(2)} m apart, drawn a moment behind)`);
  await get(birch, () => { const d = window.__ctx.level.director; d.crawler.hide(); d.clock.night = 1; });

  // ---------- the power, and being caught ----------
  const lost = () => window.__ctx.level.director.clock.state === 'lost';
  await get(birch, () => window.__ctx.level.director._cutPower('THE POWER IS OUT'));
  await waitFor(cedar, () => !window.__ctx.level.director.powerOn, null, 'The power goes out for Cedar too');
  await get(cedar, () => { const L = window.__ctx.level, p = window.__ctx.player; p.teleport(L.generator.leverPos.clone().setY(0)); });
  await waitFor(birch, (id) => { const h = window.__ctx.net.allHeads().find(x => x.id === id); return h && Math.hypot(h.pos.x, h.pos.z) > 45; }, cedarId, 'Cedar follows the wire out to the generator');
  await get(cedar, () => window.__ctx.level.desktopUse(window.__ctx.player));
  await waitFor(birch, () => window.__ctx.level.director.powerOn, null, "Cedar throws the lever, and the lights come on in Birch's game");
  await waitFor(cedar, () => window.__ctx.level.director.powerOn, null, "And in Cedar's");
  // A Hollow is in the cabin with them. With the lights on, it can't touch them.
  await get(cedar, () => { const p = window.__ctx.player; p.teleport(window.__ctx.level.entrances.find(x => x.id === 'front-window').inside.clone()); });
  await get(birch, () => {
    const L = window.__ctx.level, d = L.director, h = d.attackers[0], e = L.entrances.find(x => x.id === 'left-window');
    d.outages.restored();
    window.__ctx.player.teleport(L.fuseSpot.clone()); // right where it's going
    h._setOut();
    h._comeFrom(e.inside, L.fuseSpot);
    h._indoors(d._knows());
  });
  await waitFor(cedar, () => { const h = window.__ctx.level.director.attackers[0]; return h.root.visible && ['toPower', 'smash'].includes(h.state); }, null, 'A Hollow is in the cabin, going for the fuse box, and Cedar sees it');
  await waitFor(birch, () => window.__ctx.level.director.attackers[0].state === 'smash' || !window.__ctx.level.director.powerOn, null, 'It gets there, right beside Birch', 40000); // (4.6 s in the game, and three games drawn by one small machine run several times slower)
  check(!await get(birch, lost), "With the lights on it doesn't touch Birch");
  await waitFor(cedar, () => !window.__ctx.level.director.powerOn, null, 'It beats the fuse box until the lights die');
  await waitFor(birch, lost, null, 'Then it gets hold of someone, and the night is lost');
  const defeated = () => document.body.classList.contains('defeated') && document.querySelector('#defeat [data-reason]').textContent;
  await waitFor(cedar, defeated, null, 'Cedar gets the defeat screen as well');
  const [whyB, whyC] = await Promise.all([get(birch, defeated), get(cedar, defeated)]);
  check(whyB === whyC && /^A Hollow got (Birch|Cedar) in the dark\.$/.test(whyC), `It says the same to both: "${whyC}"`);
  await cedar.waitForTimeout(1500);
  await shot(cedar, 'cedar-defeated');
  await get(cedar, () => document.querySelector('#defeat [data-again]').click());
  const fresh = () => { const c = window.__ctx.level.director?.clock; return c?.state === 'running' && c.phase.id === 'day' && c.night === 1 && window.__ctx.level.group.visible && !document.body.classList.contains('defeated'); };
  await waitFor(birch, fresh, null, 'Cedar presses Try again, and Birch is back at the start of that day');
  await waitFor(cedar, fresh, null, 'And so is Cedar');

  // Back to camp together (a moment later: one change of place at a time).
  await birch.waitForTimeout(1600);
  await get(birch, () => window.__ctx.goLobby());
  await waitFor(cedar, () => !window.__ctx.level.director, null, 'Birch goes back to camp and Cedar comes along');
} finally {
  await browser.close();
  await relay.close();
  site.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll multiplayer checks passed');
process.exit(failures ? 1 : 0);
