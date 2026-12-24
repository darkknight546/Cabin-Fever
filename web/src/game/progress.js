// How far you got, kept on this device: the night to carry on from, and your best run.
// Plain logic; storage is passed in (localStorage in the game, a stand-in in tests).
import { cleanNight, nightsIn } from './round.js';

const KEY = 'cabinFever.progress.v1';

function store() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

/** {night: night to carry on from (1 = nothing to carry on), lengthScale, best: furthest night reached, won: runs survived} */
export function loadProgress(storage = store()) {
  const fresh = { night: 1, lengthScale: 1, best: 0, won: 0 };
  try {
    const p = JSON.parse(storage?.getItem(KEY) || 'null');
    if (!p || typeof p !== 'object') return fresh;
    const lengthScale = p.lengthScale === 0.5 ? 0.5 : 1;
    return {
      night: cleanNight(p.night, lengthScale),
      lengthScale,
      best: Math.min(nightsIn(1), Math.max(0, p.best | 0)),
      won: Math.max(0, p.won | 0),
    };
  } catch { return fresh; }
}

function save(p, storage) {
  try { storage?.setItem(KEY, JSON.stringify(p)); } catch { /* private mode: not kept */ }
}

/** A night has begun: you can carry on from it next time. */
export function noteNightStarted(night, lengthScale, storage = store()) {
  const p = loadProgress(storage);
  p.lengthScale = lengthScale === 0.5 ? 0.5 : 1;
  p.night = cleanNight(night, p.lengthScale);
  p.best = Math.max(p.best, p.night);
  save(p, storage);
  return p;
}

/** Every night of the run survived: nothing left to carry on from. */
export function noteRunWon(storage = store()) {
  const p = loadProgress(storage);
  p.night = 1;
  p.best = Math.max(p.best, nightsIn(p.lengthScale));
  p.won += 1;
  save(p, storage);
  return p;
}
