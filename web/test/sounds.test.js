// The recordings: every one the game plays is there, and says where it came from. And a Hollow has only
// the one throat.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SOUND_FILES, Sfx } from '../src/sfx.js';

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

test('a screech cuts off whatever that Hollow was in the middle of, and nobody else', () => {
  const sfx = new Sfx(null), cut = [];
  const node = (more) => ({ connect: (to) => to, ...more });
  sfx.ctx = {
    currentTime: 10,
    createBufferSource: () => node({ playbackRate: {}, start() {}, stop(at) { cut.push([this.is, at]); } }),
    createGain: () => node({ gain: { setTargetAtTime() {} } }),
    createPanner: () => node({ setPosition() {} }),
  };
  sfx.master = node();
  sfx._buffer = () => {};
  sfx.buffers = { get: (file) => file, has: () => true };
  const say = (name, x) => { sfx.play(name, { x, y: 1.6, z: 0 }); const v = [...sfx.voices].at(-1); if (v && !v.src.is) v.src.is = `${name} at ${x}`; };
  say('hollow_strike', 0); say('hollow_strike', 0.3); say('hollow_strike', 8); say('board_hit', 0);
  assert.equal(cut.length, 0, 'snarls at the boards run on into each other');
  say('hollow_screech', 0.5);
  assert.deepEqual(cut.map(([is]) => is), ['hollow_strike at 0', 'hollow_strike at 0.3']);
  assert.ok(cut.every(([, at]) => at > 10 && at < 10.5), 'at once');
  say('hollow_yelp', 1);
  assert.equal(cut.at(-1)[0], 'hollow_screech at 0.5');
  assert.deepEqual([...sfx.voices].map((v) => v.src.is), ['hollow_strike at 8', 'hollow_yelp at 1']);
  [...sfx.voices].at(-1).src.onended();
  assert.equal(sfx.voices.size, 1, 'and it is forgotten once it is over');
});
