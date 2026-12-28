// What you've learned to do, kept on this device. Nothing that happens gets written out in front of you: only how
// something is done, and that only until you've done it once.
// Plain logic; storage is passed in (localStorage in the game, a stand-in in tests; without any, nothing is kept).

const KEY = 'cabinFever.learned.v1';
const read = new WeakMap(); // what's in a storage, once it has been read

function store() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

function lessons(storage) {
  if (!storage) return new Set();
  if (!read.has(storage)) {
    let l = null;
    try { l = JSON.parse(storage.getItem(KEY) || '[]'); } catch { /* not ours, or it's private mode */ }
    read.set(storage, new Set(Array.isArray(l) ? l : []));
  }
  return read.get(storage);
}

/** Have you done this before, on this device? (Then you needn't be told how.) */
export function knows(what, storage = store()) { return lessons(storage).has(what); }

/** You've just done it. */
export function learned(what, storage = store()) {
  const l = lessons(storage);
  if (l.has(what)) return;
  l.add(what);
  try { storage?.setItem(KEY, JSON.stringify([...l])); } catch { /* not kept: you'll be told again next time */ }
}
