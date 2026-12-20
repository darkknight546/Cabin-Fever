// What holds each entrance shut. Plain logic, no three.js.
//
// Windows and doors both have board slots. A board placed in a slot is "loose" until it has
// been hammered NAILS_NEEDED times, then it is "nailed" and has NAILED_HP. The creature's hits
// knock loose boards straight off and chip nailed ones.
// A window with no boards left lets the creature in. A door with no boards left can be
// pushed open, unless a player holds it shut.

export const NAILS_NEEDED = 2;
export const NAILED_HP = 3;

export class Entrance {
  constructor(id, kind, slotCount) {
    this.id = id;
    this.kind = kind; // 'window' | 'door'
    this.slots = Array.from({ length: slotCount }, () => ({ state: 'empty', nails: 0, hp: 0 }));
    // Doors only:
    this.openness = 0; // 0 shut .. 1 burst open
    this.pushing = false; // set by the creature each frame it pushes
    this.held = false; // set by the game each frame a player hand is on it
    this.breached = false;
    this.climb = 0; // windows: strikes against an empty window (the second one gets it in)
  }

  get boardCount() { return this.slots.filter(s => s.state !== 'empty').length; }
  get nailedCount() { return this.slots.filter(s => s.state === 'nailed').length; }

  /** How well defended, 0..1. */
  get strength() {
    const max = this.slots.length * (NAILED_HP + 1);
    let sum = 0;
    for (const s of this.slots) sum += s.state === 'nailed' ? s.hp + 1 : s.state === 'loose' ? 1 : 0;
    return max ? sum / max : 0;
  }

  freeSlot() { return this.slots.findIndex(s => s.state === 'empty'); }

  placeBoard(i) {
    const s = this.slots[i];
    if (!s || s.state !== 'empty') return false;
    Object.assign(s, { state: 'loose', nails: 0, hp: 0 });
    this.climb = 0;
    return true;
  }

  /** A hammer blow. Returns true when this blow finishes nailing the board. */
  hammer(i) {
    const s = this.slots[i];
    if (!s || s.state !== 'loose') return false;
    s.nails++;
    if (s.nails >= NAILS_NEEDED) { s.state = 'nailed'; s.hp = NAILED_HP; return true; }
    return false;
  }

  removeBoard(i) {
    const s = this.slots[i];
    if (!s || s.state === 'empty') return false;
    Object.assign(s, { state: 'empty', nails: 0, hp: 0 });
    return true;
  }

  /**
   * The creature strikes. Returns what happened:
   *  {type:'boardHit', slot} | {type:'boardOff', slot} | {type:'reach'} | {type:'breach'} | {type:'push'}
   */
  strike(rng = Math.random) {
    const filled = this.slots.map((s, i) => i).filter(i => this.slots[i].state !== 'empty');
    if (filled.length) {
      // Loose boards are the easy target.
      const loose = filled.filter(i => this.slots[i].state === 'loose');
      const pool = loose.length ? loose : filled;
      const i = pool[Math.floor(rng() * pool.length)];
      const s = this.slots[i];
      if (s.state === 'loose' || --s.hp <= 0) { this.removeBoard(i); return { type: 'boardOff', slot: i }; }
      return { type: 'boardHit', slot: i };
    }
    if (this.kind === 'window') {
      // First it reaches in (one last chance to get a board up), then it climbs through.
      if (++this.climb < 2) return { type: 'reach' };
      this.breached = true;
      return { type: 'breach' };
    }
    return { type: 'push' };
  }

  /** Door physics: pushed open by the creature, pushed shut by players. */
  update(dt) {
    if (this.kind !== 'door') return;
    const blocked = this.boardCount > 0;
    if (this.pushing && !blocked && !this.held) this.openness += dt * 0.12;
    else if (this.held) this.openness -= dt * 0.6;
    else if (!this.pushing) this.openness -= dt * 0.05; // swings back on its own, slowly
    this.openness = Math.min(1, Math.max(0, this.openness));
    if (this.openness >= 1) this.breached = true;
  }
}
