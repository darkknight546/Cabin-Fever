// The two fireflies in the hood (eyes.js), on the very model the game ships.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PlayerAvatar } from '../src/avatar.js';
import { HURTS, moodColour } from '../src/eyes.js';
import { MOODS } from '../src/net/tone.js';
import { shipped } from './shipped.js';

THREE.Cache.enabled = true;
THREE.Cache.add('file:assets/models/avatar.json', shipped('avatar'));

const DT = 1 / 72;
async function someone() {
  const avatar = await new PlayerAvatar(new THREE.Group(), {}).ready;
  const { mesh } = avatar.eyes, shape = (name) => mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]];
  const run = (seconds, voice, each) => { for (let t = 0; t < seconds; t += DT) { avatar.setVoice(voice); avatar.update(DT); each?.(t); } };
  /** The shapes it has taken, by how much, most first. */
  const shapes = () => Object.keys(mesh.morphTargetDictionary).filter((n) => shape(n) > 0.02).sort((a, b) => shape(b) - shape(a));
  return { avatar, eyes: avatar.eyes, run, shape, shapes };
}
const QUIET = { level: 0, mood: 'neutral', strength: 0, tone: 0 };
const hue = (eyes) => eyes.colours.map((c) => c.getHSL({}, THREE.SRGBColorSpace).h);

test('at rest they are two round lights, and they blink', async () => {
  const { run, shape, shapes, eyes } = await someone();
  let blinks = 0, shut = false;
  run(20, QUIET, () => {
    const lids = shape('Narrow');
    if (lids > 0.9 && !shut) { blinks++; shut = true; }
    if (lids < 0.1) shut = false;
    if (!eyes.blink) assert.deepEqual(shapes(), []);
  });
  assert.ok(blinks >= 3 && blinks <= 8, `${blinks} blinks in 20 seconds`);
});

test('they open and burn brighter with the voice, and change colour with its pitch', async () => {
  const { run, shape, eyes } = await someone(), lit = () => eyes.uniforms.uLit.value.x;
  eyes.nextBlink = 99;
  run(1, QUIET);
  const dim = lit();
  run(1, { ...QUIET, level: 0.9 });
  assert.ok(shape('Wide') > 0.8 && lit() > dim + 0.5, `wide ${shape('Wide').toFixed(2)}, ${dim.toFixed(2)} to ${lit().toFixed(2)}`);
  // (their colour also drifts a little by itself, so each is looked at after the same two seconds)
  const after = (tone) => { eyes.t = 7; eyes.nextBlink = 99; run(2, { ...QUIET, level: 0.9, tone }); return hue(eyes)[0]; };
  const middle = after(0);
  assert.ok(after(1) > middle + 0.1, 'a high voice: greener');
  assert.ok(after(-1) < middle - 0.05, 'a low one: redder');
});

test('every mood has a shape and a colour of its own', async () => {
  const seen = new Set(), names = { happy: 'Happy', angry: 'Angry', sad: 'Sad', scared: 'Scared', sly: 'Sly', curious: 'Curious' };
  for (const mood of MOODS) {
    if (mood === 'neutral') continue;
    const { run, shape, shapes, eyes } = await someone();
    eyes.nextBlink = 99;
    run(1, { level: 0.4, mood, strength: 1, tone: 0 });
    assert.ok(shape(names[mood]) > 0.98, `${mood}: ${shapes()}`);
    assert.deepEqual(shapes().slice(1), [], mood);
    const c = moodColour(mood, 1.3), key = `${Math.round((c.h + 1) % 1 * 20)} ${Math.round(c.l * 5)}`;
    assert.ok(!seen.has(key), `${mood} looks like another one`);
    seen.add(key);
    run(1, QUIET);
    assert.deepEqual(shapes(), [], `${mood} passes`);
  }
});

test("a hammer's blow screws them up, one opens before the other, and then it's over", async () => {
  const { avatar, run, shape, shapes, eyes } = await someone();
  eyes.nextBlink = 99;
  run(0.5, QUIET);
  avatar.hurt();
  run(0.3, { level: 0.8, mood: 'happy', strength: 1, tone: 0 }); // whatever the voice says
  assert.ok(shape('HurtL') > 0.95 && shape('HurtR') > 0.95, `${shapes()}`);
  assert.ok(eyes.sparkUniforms.uDizzy.value > 0.9, 'stars go round the head');
  run(0.95, QUIET);
  assert.ok(shape('HurtL') < 0.05 && shape('HurtR') > 0.95, `one dares to look: ${shapes()}`);
  run(HURTS, QUIET);
  eyes.blink = 0;
  run(0.05, QUIET);
  assert.deepEqual(shapes(), []);
  run(1, QUIET);
  assert.ok(eyes.sparkUniforms.uDizzy.value < 0.05);
});

test('the false teammate has eyes that do not live, and the caught have crosses', async () => {
  const { avatar, run, shape, shapes, eyes } = await someone();
  eyes.steady = true;
  const still = JSON.stringify(eyes.uniforms.uDrift.value);
  run(15, { ...QUIET, level: 0.15 }, () => assert.equal(shape('Narrow'), 0));
  assert.equal(JSON.stringify(eyes.uniforms.uDrift.value), still);
  assert.equal(eyes.sparks.visible, false);
  eyes.steady = false;
  avatar.dead = true;
  run(1, QUIET);
  assert.deepEqual(shapes(), ['Out']);
});

test('the wings beat, flap harder while it talks, and are drawn behind the eyes', async () => {
  const { avatar, run, eyes } = await someone();
  const wings = avatar.root.getObjectByName('Wings');
  assert.ok(wings?.visible && wings.renderOrder < eyes.mesh.renderOrder);
  eyes.nextFlit = 99; eyes.flit = 0;
  run(0.5, QUIET);
  const calm = eyes.uniforms.uFold.value.y;
  run(0.5, { ...QUIET, level: 0.8 });
  assert.ok(eyes.uniforms.uFold.value.y > calm * 3);
});
