// The round's clock: dusk -> nightfall -> midnight -> deep night -> sunrise, five nights in a row.
// Plain logic, no three.js, so it can be tested on its own.

export const PHASES = [
  { id: 'dusk', name: 'Dusk', duration: 120, hint: 'Gather boards and fortify the cabin.' },
  { id: 'nightfall', name: 'Nightfall', duration: 90, hint: 'Strange noises and sightings begin.' },
  { id: 'midnight', name: 'Midnight', duration: 150, hint: 'It is testing your defenses.' },
  { id: 'deepnight', name: 'Deep night', duration: 150, hint: 'Power failures. False alarms. It wants in.' },
  { id: 'sunrise', name: 'Sunrise', duration: 0, hint: 'You survived the night.' },
];

// A run is five nights. Each is harder than the last, and from night 3 the crawler comes too.
export const NIGHTS = 5;

// How each night differs from a plain one. visit: the gap between creature visits (x);
// attack: the extra chance that a visit is a real attack; strike: the time between strikes (x);
// crawler: the phase the crawler starts hunting in (null: not this night).
export const NIGHT_TUNING = [
  { visit: 1.15, attack: 0, strike: 1.1, crawler: null },
  { visit: 1.0, attack: 0.05, strike: 1.0, crawler: null },
  { visit: 0.95, attack: 0.08, strike: 0.95, crawler: 'midnight' },
  { visit: 0.85, attack: 0.12, strike: 0.9, crawler: 'nightfall' },
  { visit: 0.75, attack: 0.18, strike: 0.8, crawler: 'nightfall' },
];

/** A night number from anywhere (the network, saved progress): a whole number from 1 to NIGHTS. */
export const cleanNight = (n) => (Number.isInteger(n) && n >= 1 && n <= NIGHTS ? n : 1);

export const tuning = (night) => NIGHT_TUNING[cleanNight(night) - 1];

/** Is the crawler out at this point of this night? */
export function crawlerActive(night, phaseId) {
  const from = tuning(night).crawler;
  if (!from || phaseId === 'sunrise') return false;
  const order = PHASES.map(p => p.id);
  return order.indexOf(phaseId) >= order.indexOf(from);
}

export class RoundClock {
  /**
   * @param {number} lengthScale 1 = full night (~8.5 min), 0.5 = short night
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
  /** 0..1 through the whole night, for lighting. */
  get nightProgress() {
    const total = PHASES.reduce((s, p) => s + p.duration, 0) * this.lengthScale;
    let done = this.timeInPhase;
    for (let i = 0; i < this.index; i++) done += PHASES[i].duration * this.lengthScale;
    return Math.min(1, done / total);
  }
  is(id) { return this.phase.id === id; }
  /** The last night of the run (surviving it wins the run). */
  get lastNight() { return this.night >= NIGHTS; }

  /** Sunrise is over: the next night starts at dusk. */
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
