// How the creature decides where to go. Plain logic, no three.js.
//
// It prefers entrances that are weak, that nobody has been watching, and that it has
// found unwatched before (it remembers). Not every visit is an attack: sometimes it just
// shows itself and leaves.

export class CreatureBrain {
  constructor(rng = Math.random) {
    this.rng = rng;
    this.neglectMemory = new Map(); // entrance id -> times it was found unwatched
  }

  /** Called when the creature reaches an entrance and checks whether anyone is there. */
  noteVisit(entranceId, watched) {
    const m = this.neglectMemory.get(entranceId) || 0;
    this.neglectMemory.set(entranceId, watched ? Math.max(0, m - 0.5) : m + 1);
  }

  weight(entrance, unwatchedSeconds) {
    const weakness = 1 - entrance.strength;
    const memory = this.neglectMemory.get(entrance.id) || 0;
    return 1 + weakness * 2 + memory * 0.75 + Math.min(unwatchedSeconds / 45, 2);
  }

  /**
   * @param {Array} entrances  Entrance objects
   * @param {(id:string)=>number} unwatchedSeconds  how long since a player was near each
   */
  chooseEntrance(entrances, unwatchedSeconds = () => 0) {
    const weights = entrances.map(e => this.weight(e, unwatchedSeconds(e.id)));
    const total = weights.reduce((a, b) => a + b, 0);
    let r = this.rng() * total;
    for (let i = 0; i < entrances.length; i++) {
      r -= weights[i];
      if (r <= 0) return entrances[i];
    }
    return entrances[entrances.length - 1];
  }

  /** 'attack' or 'fakeout' (show itself, then leave). `bias`: extra chance of an attack (later nights). */
  visitKind(phaseId, bias = 0) {
    const fake = { nightfall: 1, midnight: 0.35, deepnight: 0.2 }[phaseId] ?? 1;
    return this.rng() < (fake >= 1 ? 1 : Math.max(0, fake - bias)) ? 'fakeout' : 'attack';
  }
}
