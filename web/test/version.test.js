import test from 'node:test';
import assert from 'node:assert/strict';
import { Version } from '../src/version.js';

test('a newer version on the website is noticed, once it is there', async () => {
  let build = 'aaa';
  const v = new Version(async () => ({ build }));
  assert.equal(await v.outdated(), false);
  build = 'bbb';
  assert.equal(await v.outdated(), true);
  assert.equal(await v.outdated(), true, 'and still is');
});

test('no version.json, no internet, or nonsense in it: never outdated', async () => {
  for (const get of [async () => ({}), async () => { throw new Error('offline'); }, async () => null, async () => ({ build: 7 })]) {
    const v = new Version(get);
    assert.equal(await v.outdated(), false);
    assert.equal(await v.outdated(), false);
  }
});

test('offline when the page opened: it starts from the first version it hears of', async () => {
  const answers = [() => { throw new Error('offline'); }, () => ({ build: 'aaa' }), () => ({ build: 'aaa' }), () => ({}), () => ({ build: 'bbb' })];
  const v = new Version(async () => answers.shift()());
  assert.equal(await v.outdated(), false);
  assert.equal(await v.outdated(), false);
  assert.equal(await v.outdated(), false, 'gone for a moment');
  assert.equal(await v.outdated(), true);
});
