// The round's clock: dusk -> nightfall -> midnight -> deep night -> sunrise.
// Plain logic, no three.js, so it can be tested on its own.

export const PHASES = [
  { id: 'dusk', name: 'Dusk', duration: 120, hint: 'Gather boards and fortify the cabin.' },
  { id: 'nightfall', name: 'Nightfall', duration: 90, hint: 'Strange noises and sightings begin.' },
  { id: 'midnight', name: 'Midnight', duration: 150, hint: 'It is testing your defenses.' },
  { id: 'deepnight', name: 'Deep night', duration: 150, hint: 'Power failures. False alarms. It wants in.' },
  { id: 'sunrise', name: 'Sunrise', duration: 0, hint: 'You survived the night.' },
];

export class RoundClock {
  /** @param {number} lengthScale 1 = full round (~8.5 min), 0.5 = short round */
  constructor(lengthScale = 1) {
    this.lengthScale = lengthScale;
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
