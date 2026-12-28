// The round's clock: a long day, then dusk -> nightfall -> midnight -> deep night -> sunrise, seven
// times in a row in the long game and five in the short one. And when the power fails. Plain logic, no
// three.js, so it can be tested on its own.

// hint: what to do about now, in the Y menu and on the page.
export const PHASES = [
  { id: 'day', name: 'Day', duration: 420, hint: 'Planks and fishing rods are in the orange crates out in the woods. The path leads to the lake.' },
  { id: 'dusk', name: 'Dusk', duration: 90, hint: 'Board up the windows and throw the bolts on the doors.' },
  { id: 'nightfall', name: 'Nightfall', duration: 90, hint: 'Clamp the big flashlight to a window sill. Its flash drives off a Hollow at that window.' },
  { id: 'midnight', name: 'Midnight', duration: 150, hint: 'Where a board has come off a window, nail up a new one.' },
  { id: 'deepnight', name: 'Deep night', duration: 150, hint: 'A good blow with the hammer drives off what has got in.' },
  { id: 'sunrise', name: 'Sunrise', duration: 0, hint: '' },
];
const ORDER = PHASES.map((p) => p.id);

/** How long one day and night take, in whole minutes. */
export const nightMinutes = (lengthScale = 1) => Math.round(PHASES.reduce((sum, p) => sum + p.duration, 0) * lengthScale / 60);

/** Has it got to that part of the day and night yet? */
export const reached = (phaseId, from) => ORDER.indexOf(phaseId) >= ORDER.indexOf(from);

/** Is it dark: anything could be out there? */
export const isNight = (phaseId) => reached(phaseId, 'nightfall') && phaseId !== 'sunrise';

/** The long game, not the one with nights half as long? */
export const isLong = (lengthScale) => lengthScale > 0.75;

/** How many nights a run of that length has. */
export const nightsIn = (lengthScale = 1) => (isLong(lengthScale) ? 7 : 5);

// Each night of a run is harder than the last. visit: the gap between creature visits (x); attack: the
// extra chance that a visit is a real attack; strike: the time between strikes (x); pairs: the phase from
// which two Hollows come at once; outage: the phase the power starts failing in; crawler: the phase the
// crawler starts hunting in (null: not this night), speed: how fast it runs you down out of doors (m/s),
// picks: how often it goes at a lock before that gives, 4 s each.
export const NIGHT_TUNING = [
  { visit: 1.15, attack: 0, strike: 1.1, pairs: 'deepnight', outage: 'deepnight', crawler: null, speed: 3.5, picks: 4 },
  { visit: 1.0, attack: 0.05, strike: 1.0, pairs: 'deepnight', outage: 'midnight', crawler: null, speed: 3.5, picks: 4 },
  { visit: 0.95, attack: 0.08, strike: 0.95, pairs: 'deepnight', outage: 'midnight', crawler: 'midnight', speed: 3.5, picks: 4 },
  { visit: 0.85, attack: 0.12, strike: 0.9, pairs: 'deepnight', outage: 'midnight', crawler: 'nightfall', speed: 3.9, picks: 3 },
  { visit: 0.75, attack: 0.18, strike: 0.8, pairs: 'deepnight', outage: 'nightfall', crawler: 'nightfall', speed: 4.3, picks: 2 },
  // Only the long game has these.
  { visit: 0.7, attack: 0.22, strike: 0.77, pairs: 'midnight', outage: 'nightfall', crawler: 'nightfall', speed: 4.4, picks: 2 },
  { visit: 0.65, attack: 0.26, strike: 0.74, pairs: 'midnight', outage: 'nightfall', crawler: 'nightfall', speed: 4.5, picks: 2 },
];

/** A night number from anywhere (the network, saved progress): a whole number from 1 to as many as a run of that length has. */
export const cleanNight = (n, lengthScale = 1) => (Number.isInteger(n) && n >= 1 && n <= nightsIn(lengthScale) ? n : 1);

export const tuning = (night) => NIGHT_TUNING[cleanNight(night) - 1];

/** Is the crawler out at this point of this night? */
export function crawlerActive(night, phaseId) {
  const from = tuning(night).crawler;
  return !!from && isNight(phaseId) && reached(phaseId, from);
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
    if (!isNight(phaseId) || !reached(phaseId, tuning(this.night).outage)) return false;
    this.timer -= dt;
    return this.timer <= 0;
  }
}
const STUTTER = 1.6; // seconds

export class RoundClock {
  /**
   * @param {number} lengthScale 1 = full day and night (15 min), 0.5 = short (7.5 min)
   * @param {number} night       which night of the run (1..nightsIn(lengthScale))
   */
  constructor(lengthScale = 1, night = 1) {
    this.lengthScale = lengthScale;
    this.night = cleanNight(night, lengthScale);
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
  get long() { return isLong(this.lengthScale); }
  /** How many nights this run has. */
  get nights() { return nightsIn(this.lengthScale); }
  /** The last night of the run (surviving it wins the run). */
  get lastNight() { return this.night >= this.nights; }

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
