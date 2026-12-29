// The recordings: every one the game plays is there, and says where it came from. And a monster's noises are
// the monster's: they stay with it, fade with the distance, are over when it's gone, and it has only the one throat.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LAKE_SOUNDS, SOUND_FILES, Sfx, carried } from '../src/sfx.js';
import { page } from '../scripts/sound-credits.mjs';

const AUDIO = new URL('../assets/audio/', import.meta.url);

test('every recording the game plays is there, with its source, its author and a licence that lets us', () => {
  const licences = fs.readFileSync(new URL('LICENSES.md', AUDIO), 'utf8').split('\n').filter((l) => l.startsWith('| `'));
  const manifest = new Set(JSON.parse(fs.readFileSync(new URL('manifest.json', AUDIO), 'utf8')).map((row) => row.file));
  for (const [hook, files] of Object.entries(SOUND_FILES)) for (const file of files) {
    assert.ok(fs.existsSync(new URL(file, AUDIO)), `${hook}: ${file}`);
    const row = licences.find((l) => l.includes(`\`${file}\``));
    assert.match(row ?? '', /\]\(https:\/\/(opengameart\.org|freesound\.org)\/[^)]+\) \| [^|]+ \| CC0 \|$/, `${file} in LICENSES.md`);
    assert.ok(manifest.has(file), `${file} in manifest.json`);
  }
});

test('there is no recording that nobody has noted down, and everyone is thanked for theirs on the page', () => {
  const listed = JSON.parse(fs.readFileSync(new URL('manifest.json', AUDIO), 'utf8')).map((row) => row.file).sort();
  const there = fs.readdirSync(AUDIO, { recursive: true }).filter((f) => f.endsWith('.ogg')).map((f) => f.replaceAll('\\', '/')).sort();
  assert.deepEqual(listed, there, 'manifest.json has every file once, and nothing else');
  const { is, should } = page();
  assert.ok(is === should, 'node scripts/sound-credits.mjs writes the credits on the page');
});

// (Conner: "never make sound effects from scratch". These were found online, but there they had been made on a computer.)
test('nothing that turned out to be made on a computer has come back', () => {
  const MADE = ['horror-hit-soundpack-1', 'jumpscare-sound', 'dialog-vocal-samples', 'low-rumbling', 'windy-ambient-noise', 'horror-breathing', 'freesound-730521',
    'freesound-837799', 'freesound-853287', 'freesound-211872', 'freesound-193822', 'freesound-341173', 'freesound-531705']; // (these six out of the lake: put together on a computer, or nobody says how)
  for (const row of JSON.parse(fs.readFileSync(new URL('manifest.json', AUDIO), 'utf8'))) for (const from of row.source.split(' + ')) assert.ok(!MADE.includes(from), `${row.file} is from ${from}`);
});

test('what is only heard now and then is there the first time', async () => {
  const was = globalThis.AudioContext, sfx = new Sfx(null), node = () => ({ gain: { setTargetAtTime() {} }, frequency: { setTargetAtTime() {} }, Q: {}, threshold: {}, knee: {}, ratio: {}, attack: {}, release: {}, connect: (to) => to });
  globalThis.AudioContext = class { constructor() { this.currentTime = 0; } createGain() { return node(); } createBiquadFilter() { return node(); } createDynamicsCompressor() { return node(); } async resume() {} };
  let first = [];
  sfx.load = (names) => { first = names; };
  try { await sfx.unlock(); } finally { globalThis.AudioContext = was; }
  const fetched = new Set(first.flatMap((name) => SOUND_FILES[name]));
  for (const [name, files] of Object.entries(SOUND_FILES)) {
    if (LAKE_SOUNDS.includes(name) || name === 'music' || files[0].endsWith('_loop.ogg')) continue; // (fetched when you get near, and a loop starts whenever it's there)
    for (const file of files) assert.ok(fetched.has(file), `${name}: ${file}`);
  }
});

test('every sound the code asks for is one there is', () => {
  const files = fs.readdirSync(new URL('../src/', import.meta.url), { recursive: true }).filter((f) => f.endsWith('.js') && f !== 'sfx.js');
  for (const file of files) {
    const code = fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    for (const [, name] of code.matchAll(/(?:sfx\.play|\bsay)\('(\w+)'/g)) assert.ok(SOUND_FILES[name]?.length, `${file}: ${name}`);
  }
});

/** An Sfx whose recordings go nowhere, and a list of what was cut short. */
function bench() {
  const sfx = new Sfx(null), cut = [];
  const node = (more) => ({ connect: (to) => to, ...more });
  sfx.ctx = {
    currentTime: 10, listener: { setPosition() {}, setOrientation() {} },
    createBufferSource: () => node({ playbackRate: {}, start() {}, stop(at) { cut.push([this.is, at]); } }),
    createGain: () => node({ gain: { value: 1, setTargetAtTime() {} } }),
    createBiquadFilter: () => node({ frequency: {} }),
    createPanner: () => node({ setPosition(x, y, z) { this.at = [x, y, z]; } }),
  };
  sfx.master = node();
  sfx._buffer = () => {};
  sfx.buffers = { get: (file) => file, has: () => true };
  const monster = (x) => ({ x, there: true, soundFrom(out, low) { return Object.assign(out, { x: this.x, y: low ? 0 : 1.6, z: 0 }); } });
  const say = (name, of, opts) => { const n = sfx.voices.size; sfx.play(name, { x: of.x, y: 0, z: 0 }, { of, ...opts }); const v = [...sfx.voices].at(-1); if (v && !v.src.is) { v.src.is = name; return v; } return n; };
  const listen = (x) => sfx.updateListener({ x, y: 1.6, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });
  return { sfx, cut, monster, say, listen };
}

test("a monster's growl goes where the monster goes, and is over the moment it's gone", () => {
  const { sfx, cut, monster, say, listen } = bench(), hollow = monster(0);
  listen(0);
  const growl = say('hollow_strike', hollow);
  assert.deepEqual(growl.panner.at, [0, 1.6, 0]);
  assert.equal(growl.far.gain.value, 1, 'close by it is as loud as it gets');
  let was = 1, edge = growl.dull.frequency.value;
  for (const x of [6, 12, 18, 24]) {
    hollow.x = x;
    listen(0);
    assert.deepEqual(growl.panner.at, [x, 1.6, 0], 'it is where the monster is now');
    assert.ok(growl.far.gain.value < was && growl.dull.frequency.value < edge, `fainter and duller at ${x} m`);
    was = growl.far.gain.value; edge = growl.dull.frequency.value;
  }
  hollow.x = 30;
  listen(0);
  assert.equal(growl.far.gain.value, 0, 'out of hearing');
  hollow.x = 8;
  listen(0);
  assert.ok(growl.far.gain.value > 0.7, 'and back again');
  assert.equal(cut.length, 0);
  hollow.there = false; // gone into the woods for good
  listen(0);
  assert.equal(cut.length, 1);
  assert.ok(cut[0][1] < 10.6, 'at once');
  assert.equal(sfx.voices.size, 0);
  sfx.play('hollow_strike', null, { of: hollow });
  assert.equal(sfx.voices.size, 0, 'and one that is not there says nothing');
});

test('nothing a monster does can be heard from one end of the woods to the other', () => {
  for (const name of Object.keys(SOUND_FILES)) {
    let was = 1;
    const far = name === 'stilt_howl' ? 130 : 60; // it has heard somebody run, wherever it was: that they should know
    assert.equal(carried(name, 3).gain, 1);
    for (let d = 0; d <= far; d += 0.5) { const { gain, edge } = carried(name, d); assert.ok(gain <= was + 1e-9 && gain >= 0 && edge >= 900, `${name} at ${d} m`); was = gain; }
    assert.equal(was, 0, name);
  }
  assert.ok(carried('hollow_screech', 25).gain > carried('hollow_near', 14).gain, 'a screech carries, a murmur does not');
});

test('no growl goes on for long', () => { // (some of these recordings used to be nineteen seconds)
  const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', AUDIO), 'utf8'));
  for (const name of ['hollow_strike', 'hollow_hurt', 'crawler_hurt', 'stilt_hurt', 'hollow_yelp', 'crawler_hiss', 'crawler_laugh', 'crawler_near', 'hollow_near', 'reach']) for (const file of SOUND_FILES[name]) {
    const row = manifest.find((r) => r.file === file), long = oggSeconds(fs.readFileSync(new URL(file, AUDIO)));
    assert.ok(row && long < 8, `${name}: ${file} is ${long.toFixed(1)} s`);
  }
});

/** How long an Ogg Vorbis recording is: the position of its last page over its sampling rate. */
function oggSeconds(data) {
  const rate = data.readUInt32LE(data.indexOf('\x01vorbis', 0, 'latin1') + 12), last = data.lastIndexOf('OggS', undefined, 'latin1');
  return Number(data.readBigUInt64LE(last + 6)) / rate;
}

test('every rod has a reel of its own: it goes where that goes and as fast as it is wound, and is over once it is quiet', async () => {
  const { sfx, cut } = bench(), made = [], { createBufferSource, createPanner } = sfx.ctx;
  const param = (value) => ({ value, setTargetAtTime(v) { this.value = v; } });
  sfx.ctx.createBufferSource = () => { const src = Object.assign(createBufferSource(), { playbackRate: param(1) }); made.push(src); return src; };
  sfx.ctx.createPanner = () => (made.at(-1).panner = createPanner());
  sfx._buffer = async (file) => ({ file, duration: 2 });
  sfx.loop('reel_wind', 0, 0.1, { x: 0, y: 1, z: 0 }, { as: 'reel_wind 0' });
  assert.equal(sfx.loops.size, 0, 'nothing to hear, nothing begun');
  sfx.loop('reel_wind', 0.5, 0.1, { x: 0, y: 1, z: 0 }, { as: 'reel_wind 0', rate: 0.8 });
  sfx.loop('reel_wind', 0.5, 0.1, { x: 9, y: 1, z: 0 }, { as: 'reel_wind 1', rate: 1.2 });
  await null; await null;
  assert.deepEqual(made.map((src) => [src.buffer.file, src.loop, src.playbackRate.value, src.panner.at[0]]), [['fishing/wind_loop.ogg', true, 0.8, 0], ['fishing/wind_loop.ogg', true, 1.2, 9]]);
  sfx.loop('reel_wind', 0.7, 0.1, { x: 2, y: 1, z: 0 }, { as: 'reel_wind 0', rate: 1.1 });
  assert.deepEqual([made.length, made[0].playbackRate.value, made[0].panner.at[0], made[1].panner.at[0]], [2, 1.1, 2, 9]);
  sfx.loop('reel_wind', 0, 0.1, null, { as: 'reel_wind 0' });
  assert.deepEqual([cut.length, [...sfx.loops.keys()]], [1, ['reel_wind 1']], 'done with');
  sfx.loop('wind', 0.4);
  await null; await null;
  sfx.only(['reel_run'], 1);
  assert.deepEqual([cut.length, [...sfx.loops.keys()], sfx.loops.get('wind').volume], [2, ['wind'], 0], 'those that always go on are only turned down');
  // Quiet again before it had even been fetched: then it never starts.
  sfx.loop('reel_run', 0.5, 0.1, { x: 0, y: 1, z: 0 }, { as: 'reel_run 2' });
  sfx.loop('reel_run', 0, 0.1, null, { as: 'reel_run 2' });
  await null; await null;
  assert.equal(made.length, 3);
});

test('a screech cuts off whatever that monster was in the middle of, and nobody else; nor does it mutter through one', () => {
  const { sfx, cut, monster, say } = bench(), one = monster(0), other = monster(1), said = () => [...sfx.voices].map((v) => v.src.is);
  say('hollow_strike', one); say('hollow_strike', other); say('hollow_falls', one, { low: true });
  sfx.play('board_hit', { x: 0, y: 1, z: 0 });
  assert.equal(cut.length, 0);
  say('hollow_screech', one);
  assert.deepEqual(cut.map(([is]) => is), ['hollow_strike']);
  assert.ok(cut[0][1] > 10 && cut[0][1] < 10.5, 'at once');
  assert.deepEqual(said(), ['hollow_strike', 'hollow_falls', 'hollow_screech'], 'the thud is not from its throat');
  say('hollow_near', one);
  assert.equal(sfx.voices.size, 3, 'it does not murmur in the middle of that');
  say('hollow_screech', one);
  assert.equal(cut.length, 2, 'the next one takes over from it');
  [...sfx.voices].at(-1).src.onended();
  assert.equal(sfx.voices.size, 2, 'and it is forgotten once it is over');
});

test('above and under water, all there is to hear goes through one ceiling on its way out', async () => {
  const to = new Map(), param = () => ({ value: 0, setTargetAtTime() {} });
  const node = (is) => ({ is, gain: param(), frequency: param(), Q: param(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), connect(next) { to.set(this, next); return next; } });
  const was = globalThis.AudioContext, out = node('out');
  globalThis.AudioContext = class { constructor() { Object.assign(this, { currentTime: 0, destination: out }); } createGain() { return node('gain'); } createBiquadFilter() { return node('filter'); } createDynamicsCompressor() { return node('ceiling'); } async resume() {} };
  try {
    const sfx = new Sfx(null), path = (n) => { const all = []; for (; n; n = to.get(n)) all.push(n); return all; };
    sfx.load = () => {};
    await sfx.unlock();
    for (const from of [sfx.master, sfx.deep.water]) {
      const way = path(from), top = way.find((n) => n.is === 'ceiling');
      assert.ok(way.at(-1) === out && top, 'to your ears, by way of the ceiling');
      assert.ok(top.threshold.value < 0 && top.ratio.value >= 12);
    }
  } finally { globalThis.AudioContext = was; }
});
