// What lives in the attic. By day they sleep, and there's nothing to hear of them. From day 3 of the long game on
// they want a fish out of the lake every day before midnight (levels/pulley.js takes it up to them).
export const HUNGRY_FROM = 3; // the day from which on they want feeding
const BEFORE = ['day', 'dusk', 'nightfall'];

export class Spiders {
  constructor(level) {
    this.level = level;
    this.fed = false; // have they had their fish today?
  }

  get clock() { return this.level.director.clock; }

  /** Do they want feeding at all, on a day like this? */
  get wants() { return this.clock.long && this.clock.night >= HUNGRY_FROM; }

  /** Would they take a fish now? */
  get hungry() { return this.wants && !this.fed && this.clock.state === 'running' && BEFORE.includes(this.clock.phase.id); }

  /** That's what they have had (the host's game). Nothing is left of it. */
  eats(fish) {
    this.level.fish.eat(fish);
    this.fed = true;
  }

  /** The tray is back, with nothing on it (the host's game). */
  emptied() { this.level.ctx.player.banner('', 'Nothing is left of it, not even bones. They will sleep tonight.'); }

  /** A new day: they're hungry again. */
  morning() { this.fed = false; }

  /** What the others have to know. */
  get told() { return [this.fed ? 1 : 0]; }
  hears([fed]) { this.fed = !!fed; }
}
