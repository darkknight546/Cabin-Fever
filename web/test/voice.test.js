// The recordings that something in the dark copies your voices from (net/voice.js): which are kept, and which
// are played. The voices here are only names for the test, never a sound.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Voice } from '../src/net/voice.js';

/** Voice with a clock and nothing to hear. `played` is what comes out. */
function listener() {
  const played = [], node = () => new Proxy({}, { get: (o, k) => (k === 'connect' ? (n) => n : k in o ? o[k] : (o[k] = k === 'disconnect' ? () => {} : { value: 0, setTargetAtTime() {} })), set: (o, k, v) => { o[k] = v; return true; } });
  const ctx = {
    currentTime: 0, createBufferSource: () => Object.assign(node(), { start() { played.push(this.buffer); } }),
    createBiquadFilter: node, createDynamicsCompressor: node, createGain: node, createPanner: node, createWaveShaper: node, createMediaStreamSource: node, createAnalyser: node,
  };
  const voice = new Voice(() => null);
  Object.assign(voice, { _audio: { ctx, master: node() }, _bus: { input: node() }, _recorderReady: Promise.resolve(false) });
  voice.addPeer('sam', {});
  const says = (words, id = 'sam') => voice._keepClip(id === 'self' ? voice.local : voice.peers.get(id), words);
  const copies = (id = 'sam', pick = 0) => { played.length = 0; return voice.playMimic(id, { x: 0, y: 0, z: 0 }, { pick }) ? played[0] : null; };
  return { voice, says, copies, at: (t) => { ctx.currentTime = t; } };
}

test('it copies what you said a while ago, not a moment ago, and from different moments', () => {
  const { voice, says, copies, at } = listener();
  at(100); says('open the door');
  at(102); says('hello');           // too soon after that one
  at(109); says('is anyone there');
  assert.equal(voice.clipCount('sam'), 2);
  at(110);
  assert.equal(copies(), null, 'that would only be an echo');
  at(116);
  assert.equal(copies('sam', 0), 'open the door');
  at(125);
  assert.deepEqual([copies('sam', 0), copies('sam', 0.6)], ['is anyone there', 'open the door']);
  for (let t = 130; t < 230; t += 10) { at(t); says(`at ${t}`); }
  assert.equal(voice.clipCount('sam'), 6, 'only the last few are kept');
  at(400);
  assert.equal(copies('sam', 0.99), 'at 170');
});

test('nothing of what you say while you are dead is kept, nor what you were just saying', () => {
  const { voice, says, copies, at } = listener();
  for (const id of ['self', 'sam']) {
    at(1000); says('alive', id);
    for (let t = 1020; t <= 1060; t += 0.5) { at(t); voice.setCopied(id, false); if (t % 5 === 0) says('dead', id); }
    at(1062); voice.setCopied(id, true); says('still that', id);
    at(1064); says('in the middle of that', id);
    assert.equal(voice.clipCount(id), 1);
    at(1070); says('back again', id);
    at(1100);
    assert.deepEqual([copies(id, 0), copies(id, 0.6)], ['back again', 'alive']);
  }
});

test('somebody who drops out and comes back is still remembered, and somebody you muted is never copied', () => {
  const { voice, says, copies, at } = listener();
  at(10); says('hey');
  at(40);
  voice.addPeer('sam', {});
  assert.equal(copies(), 'hey');
  voice.setPeerBlocked('sam', true);
  assert.equal(copies(), null);
});
