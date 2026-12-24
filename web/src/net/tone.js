// The tone of a voice, as far as a game can hear it: is that a laugh, a shout, a whisper, a shriek, a
// question, or someone feeling sorry for themselves? It works out how loud and how high you are against
// how you usually are, and from the pattern of the last second or two which of a handful of moods fits.
// Nearly all of the time none does, and that's how it should be. It listens to nothing but the loudness and
// the pitch, never to words, and nothing is kept.
//
// Each headset listens to its own microphone and sends the others only the answer, for the eyes in the
// dark of your hood (eyes.js). Plain logic, no three.js and no audio nodes, so it can be tested.

/** The moods, in the order the network numbers them. New ones go at the end. */
export const MOODS = ['neutral', 'happy', 'angry', 'sad', 'scared', 'sly', 'curious'];

const HOP = 0.04;                 // seconds between two looks at the voice
const LOW = 70, HIGH = 620;       // Hz: as low and as high as it looks for a pitch
const PAST = 48;                  // looks it remembers: nearly two seconds
const QUIET = -52;                // dB: nobody talks more softly than this into a headset
const HOLDS = { happy: 1.5, angry: 0.9, sad: 1.6, scared: 1, sly: 1, curious: 1.4 }; // seconds a mood stays when nothing more speaks for it
const RANK = { neutral: 0, sad: 1, curious: 2, sly: 3, happy: 4, angry: 5, scared: 6 }; // which one wins when two would fit

const { abs, min, max, log2, log10, round, floor, ceil } = Math;
const clamp = (v, a, b) => min(b, max(a, v));
const mean = (list) => (list.length ? list.reduce((s, x) => s + x, 0) / list.length : 0);
const middle = (list) => [...list].sort((x, y) => x - y)[list.length >> 1];
const SILENCE = { a: -100, b: -100, hz: 0, clear: 0, hiss: -20 };

/**
 * One look at the voice: how loud the first and the second half of these samples are (a, b: dB), how high it
 * is (hz), how clearly there is any pitch at all, 0 to 1 (clear): how well the wave repeats itself, and how
 * much of it hisses (dB: -20 a hum, 0 nothing but breath).
 */
export function look(samples, rate) {
  // Thinned out to about 12 000 a second: plenty for a pitch, and quick.
  const step = max(1, round(rate / 12000)), n = floor(samples.length / step), r = rate / step, x = new Float32Array(n), half = n >> 1;
  let mid = 0, a = 0, b = 0, d = 0;
  for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < step; k++) s += samples[i * step + k]; x[i] = s / step; mid += x[i]; }
  mid /= n;
  for (let i = 0; i < n; i++) {
    x[i] -= mid;
    if (i < half) a += x[i] * x[i]; else b += x[i] * x[i];
    if (i) d += (x[i] - x[i - 1]) ** 2;
  }
  const db = (sum, m) => 10 * log10(sum / m + 1e-10), out = { a: db(a, half), b: db(b, n - half), hz: 0, clear: 0, hiss: 10 * log10((d + 1e-9) / (a + b + 1e-9)) };
  // How like itself it is so many samples later. Close by it always is: a peak counts once it has been unlike
  // itself in between, or a hiss would pass for a very high voice.
  const from = floor(r / HIGH), to = min(ceil(r / LOW), half), like = new Float32Array(to + 2);
  let best = 0, start = 0;
  for (let lag = 2; lag <= to + 1; lag++) {
    let same = 0, all = 1e-9;
    for (let i = 0; i + lag < n; i++) { same += x[i] * x[i + lag]; all += x[i] * x[i] + x[i + lag] * x[i + lag]; }
    like[lag] = 2 * same / all;
    if (!start && like[lag] < 0.35) start = max(from, lag, 3);
    if (start && lag >= from && lag <= to && like[lag] > like[lag - 1]) best = max(best, like[lag]);
  }
  // The first peak that's nearly as good as the best one: the others are whole numbers of waves.
  for (let lag = start; start && lag <= to; lag++) {
    const p = like[lag - 1], q = like[lag], s = like[lag + 1];
    if (q < 0.86 * best || q < p || q < s) continue;
    const bend = p - 2 * q + s;
    out.hz = r / (lag + (bend < 0 ? clamp(0.5 * (p - s) / bend, -0.5, 0.5) : 0));
    out.clear = max(0, q);
    break;
  }
  return out;
}

/** What something usually is: the middle of what it has been lately, and how far it strays from there. */
class Usual {
  /** `long`: how many of them it remembers. */
  constructor(from, to, long) { this.from = from; this.bins = new Float32Array(to - from + 1); this.long = long; this.sum = 0; }

  take(v) {
    const keep = 1 - 1 / this.long, at = clamp(v - this.from, 0, this.bins.length - 1.001), i = floor(at), k = at - i;
    for (let j = 0; j < this.bins.length; j++) this.bins[j] *= keep;
    this.bins[i] += 1 - k; this.bins[i + 1] += k;
    this.sum = this.sum * keep + 1;
  }

  /** So much of it (0 to 1) is lower than this. */
  at(share) {
    let left = share * this.sum;
    for (let i = 0; i < this.bins.length; i++) { if (left <= this.bins[i]) return this.from + i - 0.5 + (this.bins[i] ? left / this.bins[i] : 0); left -= this.bins[i]; }
    return this.from + this.bins.length - 1;
  }
}

export class Tone {
  constructor() {
    this.mood = 'neutral';
    this.strength = 0;    // of the mood, 0 to 1
    this.tone = 0;        // how high the voice is against how it usually is, -1 to 1
    this.lows = [];       // dB, the quietest look of each of the last ten half seconds: whatever is always there
    this.loud = new Usual(-60, 0, 700);   // dB you usually talk at: the loudest of every half second
    this.high = new Usual(0, 48, 500);    // semitones (from 50 Hz) you usually talk at
    this.past = [];       // {talking, over: louder than usual (dB), high: higher than usual (semitones; null: no pitch), a, b}
    this.silent = 9;      // seconds since you last made a sound
    this.said = 0;        // seconds of talk since the last pause
    this.last = null;     // semitones, a moment ago
    this.merry = 0;       // looks since the last laugh, counting down
    this.wait = 0;
    this.looks = 0;
    this.left = 0;        // seconds the mood has left
    this.worn = 0;        // seconds it has been on
  }

  /** What it makes of you: {mood, strength, tone}. */
  get now() { return { mood: this.mood, strength: this.strength, tone: this.tone }; }

  /** Every frame. samples: the last 40 ms or so of sound, -1 to 1 (or null: the microphone is off). rate: samples a second. */
  hear(samples, rate, dt) {
    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = max(0, this.wait + HOP);
      this.take(samples ? look(samples, rate) : SILENCE);
    }
    this.worn += dt;
    this.left -= dt;
    if (this.left <= 0) {
      this.strength = max(0, this.strength - dt * 3);
      if (this.strength === 0) this.mood = 'neutral';
    }
  }

  /** One look() at the voice, 40 ms after the one before. */
  take({ a, b, hz, clear, hiss }) {
    const db = 10 * log10((10 ** (a / 10) + 10 ** (b / 10)) / 2);
    if (this.looks++ % 12 === 0) { this.lows.push(db); if (this.lows.length > 10) this.lows.shift(); }
    this.lows[this.lows.length - 1] = min(this.lows[this.lows.length - 1], db);
    const talking = db > max(QUIET, min(...this.lows) + 9), st = talking && clear > 0.7 && hz > LOW ? 12 * log2(hz / 50) : null;
    // A pitch is only believed when it goes on from the one before.
    const steady = st !== null && this.last !== null && abs(st - this.last) < 3.5;
    this.last = st;
    this.past.push({ talking, db, st: steady ? st : null, a, b, clear, hiss });
    if (this.past.length > PAST) this.past.shift();
    if (talking) {
      this.silent = 0;
      this.said += HOP;
      this.loud.take(this._peak(12));
      if (steady) this.high.take(st);
    } else {
      this.silent += HOP;
      if (this.silent > 0.6) this.said = 0;
    }
    const lately = this._highs(5);
    this.tone = lately.length ? clamp(mean(lately) / 7, -1, 1) : this.silent > 0.5 ? 0 : this.tone;
    const [mood, strength] = this._feel();
    if (mood === 'neutral') return;
    // The mood it's in lasts a moment, unless a stronger one comes along.
    if (mood !== this.mood && this.mood !== 'neutral' && this.worn < 0.45 && RANK[mood] < RANK[this.mood]) return;
    if (mood !== this.mood) { this.mood = mood; this.worn = 0; this.strength = 0; }
    this.strength = max(this.strength * 0.9, clamp(strength, 0, 1));
    this.left = HOLDS[mood];
  }

  _last(n) { return this.past.slice(-n); }
  /** The loudest of the last so many looks, dB (never mind a single click). */
  _peak(n) { const l = this._last(n).map((p) => p.db).sort((x, y) => y - x); return l[min(1, l.length - 1)]; }
  /** How high the voice was in the last so many looks, where it had a pitch: semitones over your usual. */
  _highs(n) { const mid = this.high.at(0.5); return this._last(n).filter((p) => p.st !== null).map((p) => p.st - mid); }

  /** What the last second or two sounds like: [mood, how strongly]. */
  _feel() {
    if (this.loud.sum < 15) return ['neutral', 0]; // it has to know your voice a little first
    const usual = this.loud.at(0.5), strays = this.loud.at(0.85) - usual, over = this._peak(8) - usual, talk = this._last(8).filter((p) => p.talking).length;
    const ha = this._laughs(usual);
    this.merry = ha ? 30 : max(0, this.merry - 1);
    if (this.merry) return ha ? ['happy', ha] : ['neutral', 0]; // still laughing, however loud or breathless
    // A whisper: all breath and no voice.
    const long = this._last(20), said = long.filter((p) => p.talking);
    if (said.length >= 13 && middle(said.map((p) => p.clear)) < 0.47 && middle(said.map((p) => p.hiss)) > -7) return ['sly', 0.9];
    const known = this.high.sum > 14, mid = this.high.at(0.5), up = this.high.at(0.85) - mid, highs = this._highs(8), high = mean(highs);
    if (talk >= 5) {
      // A shriek, or a small high voice. Then a shout.
      const shriek = clamp(up * 1.9, 8, 11);
      if (known && highs.length >= 5 && high > shriek) return ['scared', 0.6 + (high - shriek) / 6];
      const shout = clamp(strays * 1.35, 5.5, 10);
      if (over > shout) return ['angry', 0.55 + (over - shout) / 6];
    }
    // A question goes up at the very end.
    if (known && this.silent > 0.1 && this.silent < 0.3 && this.said > 0.45) {
      const all = this._highs(PAST), end = all.slice(-4), before = all.slice(-16, -4);
      if (end.length === 4 && before.length >= 6 && mean(end) - mean(before) > 3.5 && end[3] > end[0] + 0.5) return ['curious', 0.95];
    }
    if (known && said.length >= 13) {
      const all = this._highs(36).sort((x, y) => x - y), n = all.length, wide = n ? all[floor(n * 0.9)] - all[floor(n * 0.1)] : 0;
      // Lively, up and down and rather high. Or low, flat and quiet.
      if (n >= 16 && wide > clamp(up * 1.8, 8, 11) && mean(all) > 1.5 && over > -1) return ['happy', 0.55];
      if (n >= 14 && mean(all) < -clamp(up * 0.55, 2, 3) && wide < 5 && over < -3) return ['sad', 0.8];
    }
    return ['neutral', 0];
  }

  /**
   * Ha ha ha: four bursts of sound or more, quick, evenly spaced and falling right away in between.
   * How surely, 0 (no) to 1.
   */
  _laughs(usual) {
    const e = this.past.flatMap((p) => [p.a, p.b]), tick = HOP / 2, bursts = [];
    let rising = true, turn = e[0], since = 0; // a burst goes up by 10 dB (that's when it starts) and down again by 10
    e.forEach((v, i) => {
      if (rising ? v > turn : v < turn) turn = v;
      else if (abs(v - turn) >= 10) {
        if (!rising) since = i;
        else if (turn > usual - 12) bursts.push(since);
        rising = !rising; turn = v;
      }
    });
    if (bursts.length < 4 || (e.length - bursts[bursts.length - 1]) * tick > 0.5) return 0;
    let run = 1, short = 1, long = 0;
    for (let i = bursts.length - 1; i > 0; i--) {
      const gap = (bursts[i] - bursts[i - 1]) * tick;
      short = min(short, gap); long = max(long, gap);
      if (short < 0.1 || long > 0.38 || long - short > 0.08) break;
      run++;
    }
    return run >= 4 ? min(1, 0.65 + 0.12 * (run - 4)) : 0;
  }
}
