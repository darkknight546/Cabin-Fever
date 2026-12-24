// The round's clock: a long day, then dusk -> nightfall -> midnight -> deep night -> sunrise, five
// times in a row. And when the power fails. Plain logic, no three.js, so it can be tested on its own.

export const PHASES = [
  { id: 'day', name: 'Day', duration: 300, hint: 'Find planks in the supply crates out in the woods. Learn the way to the generator.' },
  { id: 'dusk', name: 'Dusk', duration: 90, hint: 'Last light. Board up the cabin.' },
  { id: 'nightfall', name: 'Nightfall', duration: 90, hint: 'Strange noises and sightings begin.' },
  { id: 'midnight', name: 'Midnight', duration: 150, hint: 'It is testing your defenses.' },
  { id: 'deepnight', name: 'Deep night', duration: 150, hint: 'Power failures. False alarms. It wants in.' },
  { id: 'sunrise', name: 'Sunrise', duration: 0, hint: 'You survived the night.' },
];
const ORDER = PHASES.map((p) => p.id);

/** How long one day and night take, in whole minutes. */
export const nightMinutes = (lengthScale = 1) => Math.round(PHASES.reduce((sum, p) => sum + p.duration, 0) * lengthScale / 60);

/** Is it dark: anything could be out there? */
export const isNight = (phaseId) => ORDER.indexOf(phaseId) >= ORDER.indexOf('nightfall') && phaseId !== 'sunrise';

// A run is five nights. Each is harder than the last, and from night 3 the crawler comes too.
export const NIGHTS = 5;

// How each night differs from a plain one. visit: the gap between creature visits (x);
// attack: the extra chance that a visit is a real attack; strike: the time between strikes (x);
// crawler: the phase the crawler starts hunting in (null: not this night);
// outage: the phase the power starts failing in.
export const NIGHT_TUNING = [
  { visit: 1.15, attack: 0, strike: 1.1, crawler: null, outage: 'deepnight' },
  { visit: 1.0, attack: 0.05, strike: 1.0, crawler: null, outage: 'midnight' },
  { visit: 0.95, attack: 0.08, strike: 0.95, crawler: 'midnight', outage: 'midnight' },
  { visit: 0.85, attack: 0.12, strike: 0.9, crawler: 'nightfall', outage: 'midnight' },
  { visit: 0.75, attack: 0.18, strike: 0.8, crawler: 'nightfall', outage: 'nightfall' },
];

/** A night number from anywhere (the network, saved progress): a whole number from 1 to NIGHTS. */
export const cleanNight = (n) => (Number.isInteger(n) && n >= 1 && n <= NIGHTS ? n : 1);

export const tuning = (night) => NIGHT_TUNING[cleanNight(night) - 1];

/** Is the crawler out at this point of this night? */
export function crawlerActive(night, phaseId) {
  const from = tuning(night).crawler;
  return !!from && isNight(phaseId) && ORDER.indexOf(phaseId) >= ORDER.indexOf(from);
}

/**
 * When the lights go out by themselves: a little while into the night's `outage` phase, and again a
 * while after each time someone gets the generator going. They stutter first.
 */
export class Outages {
  /** @param lengthScale  as the clock's: a short night's outages come sooner */
  constructor(night, lengthScale = 1, rng = Math.random) {
    this.night = night;
    this.scale = lengthScale;
    this.rng = rng;
    this.timer = this._between(15, 35);
  }

  _between(a, b) { return (a + this.rng() * (b - a)) * this.scale; }

  /** The generator is running again: it's good for a while. */
  restored() { this.timer = this._between(90, 140); }

  /** Are they about to go? */
  get stuttering() { return this.timer < STUTTER; }

  /** Every frame the power is on. Returns true at the moment it fails. */
  update(dt, phaseId) {
    if (!isNight(phaseId) || ORDER.indexOf(phaseId) < ORDER.indexOf(tuning(this.night).outage)) return false;
    this.timer -= dt;
    return this.timer <= 0;
  }
}
const STUTTER = 1.6; // seconds

export class RoundClock {
  /**
   * @param {number} lengthScale 1 = full day and night (13 min), 0.5 = short (6.5 min)
   * @param {number} night       which night of the run (1..NIGHTS)
   */
  constructor(lengthScale = 1, night = 1) {
    this.lengthScale = lengthScale;
    this.night = cleanNight(night);
    this.index = 0;
    this.timeInPhase = 0;
    this.state = 'running'; // running | won | lost
    this.lostReason = '';
  }

  get phase() { return PHASES[this.index]; }
  get duration() { return this.phase.duration * this.lengthScale; }
  get timeLeft() { return Math.max(0, this.duration - this.timeInPhase); }
  /** 0..1 through the current phase. */
  get progress() { return this.duration > 0 ? Math.min(1, this.timeInPhase / this.duration) : 1; }
  is(id) { return this.phase.id === id; }
  /** The long game, not the one with nights half as long? */
  get long() { return this.lengthScale > 0.75; }
  /** The last night of the run (surviving it wins the run). */
  get lastNight() { return this.night >= NIGHTS; }

  /** The sun is up: the next day, with the next night to come. */
  nextNight() {
    if (this.lastNight) return false;
    this.night++;
    this.index = 0;
    this.timeInPhase = 0;
    this.state = 'running';
    this.lostReason = '';
    return true;
  }

  /** Advance time. Returns the new phase if it changed this update, else null. */
  update(dt) {
    if (this.state !== 'running') return null;
    this.timeInPhase += dt;
    let changed = null;
    while (this.state === 'running' && this.phase.duration > 0 && this.timeInPhase >= this.duration) {
      this.timeInPhase -= this.duration;
      this.index++;
      changed = this.phase;
      if (this.phase.id === 'sunrise') this.state = 'won';
    }
    return changed;
  }

  lose(reason) {
    if (this.state !== 'running') return;
    this.state = 'lost';
    this.lostReason = reason;
  }

  /** The phase after this one (null after sunrise). */
  get next() { return PHASES[this.index + 1] || null; }

  /** Jump straight to a phase (for testing). */
  skipTo(id) {
    const i = PHASES.findIndex(p => p.id === id);
    if (i < 0) return;
    this.index = i;
    this.timeInPhase = 0;
    if (id === 'sunrise') this.state = 'won';
    return this.phase;
  }
}
