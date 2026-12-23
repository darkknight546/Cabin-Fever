// What holds each entrance shut. Plain logic, no three.js.
//
// Windows and doors both have board slots. A board placed in a slot is "loose" until each of its
// NAILS_NEEDED nails has been hammered in, then it is "nailed" and has NAILED_HP. A monster's blows
// knock loose boards straight off and chip nailed ones. (The Hollows only ever go at windows, the
// crawler only at doors.) A window with no boards left lets a Hollow in.
// A door has a bolt as well: while that's across, or there's a board up, it doesn't open. The crawler
// picks the bolt; players throw it, swing the door, and pry the nails back out of its boards.

export const NAILS_NEEDED = 2;
export const NAILED_HP = 3;

export class Entrance {
  constructor(id, kind, slotCount) {
    this.id = id;
    this.kind = kind; // 'window' | 'door'
    // nails: how many are in; home: which ones (1 the left one, 2 the right one, 3 both)
    this.slots = Array.from({ length: slotCount }, () => ({ state: 'empty', nails: 0, home: 0, hp: 0 }));
    // Doors only:
    this.openness = 0; // 0 shut .. 1 wide open
    this.locked = false; // the bolt is across
    // Windows only:
    this.breached = false; // nothing left in its way
    this.climb = 0; // strikes against it with no boards up (the second one gets it in)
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

  /** Doors: can it swing in? Not while it's bolted or boarded. */
  get canOpen() { return this.kind === 'door' && !this.locked && this.boardCount === 0; }

  /** Slide the bolt across (on = true) or back. Only a shut door bolts. */
  setLocked(on) {
    if (this.kind !== 'door' || (on && this.openness > 0.02)) return false;
    this.locked = !!on;
    return true;
  }

  placeBoard(i) {
    const s = this.slots[i];
    if (!s || s.state !== 'empty') return false;
    Object.assign(s, { state: 'loose', nails: 0, home: 0, hp: 0 });
    this.climb = 0;
    return true;
  }

  /** The first nail of a board that isn't in yet, or -1. */
  nailOut(i) {
    const s = this.slots[i];
    for (let n = 0; s?.state === 'loose' && n < NAILS_NEEDED; n++) if (!(s.home & (1 << n))) return n;
    return -1;
  }

  /** A hammer blow on one of a board's nails. Returns true when this blow finishes nailing the board. */
  hammer(i, nail = this.nailOut(i)) {
    const s = this.slots[i];
    if (!s || s.state !== 'loose' || nail < 0 || s.home & (1 << nail)) return false;
    s.home |= 1 << nail;
    s.nails++;
    if (s.nails >= NAILS_NEEDED) { s.state = 'nailed'; s.hp = NAILED_HP; return true; }
    return false;
  }

  /**
   * The claw of a hammer pulls one of a board's nails out again: it's as loose as when it was put up.
   * Returns how many are still in, or -1 if that one wasn't.
   */
  pry(i, nail) {
    const s = this.slots[i];
    if (!s || s.state === 'empty' || !(s.home & (1 << nail))) return -1;
    s.home &= ~(1 << nail);
    s.nails--;
    s.state = 'loose';
    s.hp = 0;
    return s.nails;
  }

  removeBoard(i) {
    const s = this.slots[i];
    if (!s || s.state === 'empty') return false;
    Object.assign(s, { state: 'empty', nails: 0, home: 0, hp: 0 });
    return true;
  }

  /**
   * A monster strikes. Returns what happened:
   *  {type:'boardHit', slot} | {type:'boardOff', slot} | {type:'reach'} | {type:'breach'} | {type:'nothing'}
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
    if (this.kind === 'door') return { type: 'nothing' }; // (blows don't open those)
    // First it reaches in (one last chance to get a board up), then it climbs through.
    if (++this.climb < 2) return { type: 'reach' };
    this.breached = true;
    return { type: 'breach' };
  }
}
