// What holds each entrance shut. Plain logic, no three.js.
//
// Windows and doors both have board slots. A board placed in a slot is "loose" until each of its
// NAILS_NEEDED nails has been hammered in, then it is "nailed" and has NAILED_HP. The creature's hits
// knock loose boards straight off and chip nailed ones.
// A window with no boards left lets the creature in. A door with no boards left can be
// pushed open, unless a player holds it shut or its bolt is across. A bolted door takes the
// shoves on the bolt until it tears out of the wood (mended again at the next dusk).
// Players open and shut doors themselves too; only the creature pushing one all the way open
// is a breach.

export const NAILS_NEEDED = 2;
export const NAILED_HP = 3;
export const LOCK_HP = 5;

export class Entrance {
  constructor(id, kind, slotCount) {
    this.id = id;
    this.kind = kind; // 'window' | 'door'
    // nails: how many are in; home: which ones (1 the left one, 2 the right one, 3 both)
    this.slots = Array.from({ length: slotCount }, () => ({ state: 'empty', nails: 0, home: 0, hp: 0 }));
    // Doors only:
    this.openness = 0; // 0 shut .. 1 wide open
    this.pushing = false; // set by the creature each frame it pushes
    this.held = false; // set by the game each frame a player hand is on it (the creature can't push past)
    this.closing = false; // set each frame something pushes it shut (keyboard players' Space)
    this.locked = false; // the bolt is across
    this.lockHp = LOCK_HP;
    this.boltBroken = false; // torn out: no bolting it until it's mended at dusk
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

  /** Doors: can it swing in? Not while it's bolted or boarded. */
  get canOpen() { return this.kind === 'door' && !this.locked && this.boardCount === 0; }

  /** Slide the bolt across (on = true) or back. Only a shut door with its bolt intact bolts. */
  setLocked(on) {
    if (this.kind !== 'door') return false;
    if (on && (this.boltBroken || this.openness > 0.02)) return false;
    this.locked = !!on;
    return true;
  }

  /** A new dusk: the bolt has been hammered back into the frame. */
  mendBolt() {
    this.boltBroken = false;
    this.lockHp = LOCK_HP;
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

  removeBoard(i) {
    const s = this.slots[i];
    if (!s || s.state === 'empty') return false;
    Object.assign(s, { state: 'empty', nails: 0, home: 0, hp: 0 });
    return true;
  }

  /**
   * The creature strikes. Returns what happened:
   *  {type:'boardHit', slot} | {type:'boardOff', slot} | {type:'reach'} | {type:'breach'} |
   *  {type:'lockHit'} | {type:'lockBreak'} | {type:'push'}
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
    if (this.locked) {
      if (--this.lockHp > 0) return { type: 'lockHit' };
      this.locked = false;
      this.boltBroken = true;
      return { type: 'lockBreak' };
    }
    return { type: 'push' };
  }

  /**
   * The creature's side of the door: it pushes the door in, unless it's bolted, boarded or a
   * hand is in the way. Otherwise the door stays where it was left (players move it by hand).
   */
  update(dt) {
    if (this.kind !== 'door') return;
    if (this.pushing && this.canOpen && !this.held) this.openness += dt * 0.12;
    if (this.closing) this.openness -= dt * 0.6;
    this.openness = Math.min(1, Math.max(0, this.openness));
    if (this.pushing && this.openness >= 1) this.breached = true;
  }
}
