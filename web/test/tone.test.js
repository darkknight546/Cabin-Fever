// What the eyes make of a voice (net/tone.js). The voices here are numbers for the test, never a sound.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MOODS, Tone, look } from '../src/net/tone.js';

const RATE = 24000, TAU = Math.PI * 2, { sin, max } = Math;

/** A voice: hz(t) is its pitch (0: only breath), db(t) how loud it is. */
function voice(seconds, hz, db) {
  const n = Math.round(seconds * RATE), out = new Float32Array(n);
  let turn = 0, seed = 7919, breath = 0;
  const noise = () => (seed = (seed * 48271) % 2147483647) / 2147483647 * 2 - 1;
  for (let i = 0; i < n; i++) {
    const t = i / RATE, f = hz(t);
    turn += f / RATE;
    let s = 0;
    if (f > 0) for (let k = 1; k <= 8 && k * f < 5000; k++) s += 0.9 * sin(TAU * k * turn) / k ** 1.2;
    else { const was = breath; breath = noise(); s = 1.2 * (breath - 0.4 * was); }
    out[i] = s * 10 ** (db(t) / 20) + noise() * 0.0006;
  }
  return out;
}

/** The moods it goes through, listening to that at 72 frames a second: [{mood, from, to}]. */
function listen(samples, tone = new Tone()) {
  const spans = [], buffer = new Float32Array(1024), dt = 1 / 72;
  for (let t = dt; t * RATE < samples.length; t += dt) {
    const end = Math.floor(t * RATE), from = max(0, end - buffer.length);
    buffer.fill(0);
    buffer.set(samples.subarray(from, end), buffer.length - (end - from));
    tone.hear(buffer, RATE, dt);
    const last = spans[spans.length - 1];
    if (last?.mood === tone.mood) last.to = t; else spans.push({ mood: tone.mood, from: t, to: t });
  }
  return spans;
}
const during = (spans, mood) => spans.filter((s) => s.mood === mood).reduce((sum, s) => sum + s.to - s.from, 0);
const said = (spans) => spans.map((s) => `${s.mood} ${s.from.toFixed(1)}-${s.to.toFixed(1)}`).join(', ');

// Someone talking: their pitch wanders by a few semitones, syllable after syllable, with pauses for breath.
const wander = (t) => 2 * sin(TAU * 0.7 * t) + 1.2 * sin(TAU * 1.9 * t + 1);
const at = (semitones, base = 120) => base * 2 ** (semitones / 12);
const talk = (level) => (t) => (t % 2.6 > 2.1 ? -90 : level - 7 * max(0, sin(TAU * (4.3 * t + 0.35 * sin(TAU * 0.63 * t)))) ** 2);
const then = (first, second) => (t) => (t < 6 ? first(t) : second(t - 6)); // six seconds of plain talk to know them by
const plain = (t) => at(wander(t));

test('it hears how high a voice is, and that breath has no pitch', () => {
  for (const hz of [90, 140, 220, 410]) {
    const l = look(voice(0.05, () => hz, () => -20).slice(0, 1024), RATE);
    assert.ok(Math.abs(l.hz / hz - 1) < 0.02 && l.clear > 0.9, `${hz} Hz: heard ${l.hz.toFixed(1)}, clear ${l.clear.toFixed(2)}`);
  }
  const breath = look(voice(0.05, () => 0, () => -20).slice(0, 1024), RATE);
  assert.ok(breath.clear < 0.5 && breath.hiss > -5, `clear ${breath.clear.toFixed(2)}, hiss ${breath.hiss.toFixed(1)}`);
});

test('plain talk is neutral, whoever talks, and so is an empty room', () => {
  for (const base of [95, 120, 210, 300]) {
    const spans = listen(voice(10, (t) => at(wander(t), base), talk(-26)));
    assert.ok(during(spans, 'neutral') > 9.5, `${base} Hz: ${said(spans)}`);
  }
  assert.equal(said(listen(voice(5, () => 0, () => -90))), 'neutral 0.0-5.0');
  // A fan close by hisses all the time: nobody's whispering.
  assert.ok(during(listen(voice(8, () => 0, () => -42)), 'neutral') > 7.5);
});

for (const [name, mood, hz, db] of [
  ['a shout', 'angry', (t) => at(wander(t) + 4), talk(-15)],
  ['a shriek', 'scared', (t) => at(0.6 * wander(t) + 14), talk(-20)],
  ['a small high voice', 'scared', (t) => at(0.6 * wander(t) + 9.5), talk(-33)],
  ['a whisper', 'sly', () => 0, talk(-34)],
  ['ha ha ha', 'happy', (t) => (t % 0.2 < 0.11 ? at(5 - t) : 0), (t) => (t % 0.2 < 0.11 ? -24 : -46)],
  ['low, flat and quiet', 'sad', (t) => at(-4 + 0.8 * sin(TAU * 0.4 * t)), talk(-34)],
]) {
  test(`${name} is ${mood}`, () => {
    const spans = listen(voice(9, then(plain, hz), then(talk(-26), db)));
    assert.ok(during(spans.filter((s) => s.from < 5.9), mood) === 0, `before: ${said(spans)}`);
    assert.ok(during(spans, mood) > 1.2, said(spans));
    for (const other of MOODS) if (other !== mood && other !== 'neutral') assert.ok(during(spans, other) < 0.5, said(spans));
  });
}

test('a voice that goes up at the end was a question, and one that goes down was not', () => {
  const end = (up) => listen(voice(9, then(plain, (t) => at(t < 0.9 ? 0 : (t - 0.9) * up)), then(talk(-26), (t) => (t < 1.3 ? -26 : -90))));
  assert.ok(during(end(18), 'curious') > 1, said(end(18)));
  assert.equal(during(end(-9), 'curious'), 0, said(end(-9)));
});

test('a mood passes, the tone follows the pitch, and with the microphone off there is neither', () => {
  const tone = new Tone();
  listen(voice(8, then(plain, (t) => at(wander(t) + 4)), then(talk(-26), talk(-15))), tone);
  assert.equal(tone.mood, 'angry');
  assert.ok(tone.tone > 0.2, `tone ${tone.tone.toFixed(2)}`);
  for (let t = 0; t < 3; t += 1 / 72) tone.hear(null, RATE, 1 / 72);
  assert.deepEqual(tone.now, { mood: 'neutral', strength: 0, tone: 0 });
});
