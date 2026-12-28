import test from 'node:test';
import assert from 'node:assert/strict';
import { knows, learned } from '../src/game/lessons.js';

const KEY = 'cabinFever.learned.v1';
class Storage {
  constructor(kept) { this.m = new Map(kept === undefined ? [] : [[KEY, kept]]); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
}

test('what you have done once you know, the next time you play as well', () => {
  const s = new Storage();
  assert.ok(!knows('cast', s));
  learned('cast', s);
  learned('reel', s);
  learned('cast', s);
  assert.ok(knows('cast', s) && knows('reel', s) && !knows('swim', s));
  const next = new Storage(s.getItem(KEY)); // (the game started again on the same device)
  assert.ok(knows('cast', next) && knows('reel', next) && !knows('swim', next));
  assert.deepEqual(JSON.parse(next.getItem(KEY)), ['cast', 'reel']);
});

test('without storage, or with nonsense in it, you are simply told again', () => {
  for (const s of [null, new Storage('{not json'), new Storage('{"cast":1}'), new Storage('7'), { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } }]) {
    assert.ok(!knows('cast', s));
    assert.doesNotThrow(() => learned('cast', s));
  }
  assert.ok(!knows('cast', null), 'nothing is remembered anywhere else');
});
