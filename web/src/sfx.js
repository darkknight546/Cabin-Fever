// Sound hooks. The game calls sfx.play('name', position) at every moment that should make
// a noise. Sounds must be free-licensed recordings found online (never generated), and they
// are still being gathered, so for now every hook is silent unless a file is listed below.
//
// To add one: put the file in assets/audio/ and add it here, e.g. board_hit: 'board_hit.mp3'.
// Hooks: board_place, nail_hit, board_nailed, board_hit, board_off, door_push, door_rattle,
//        knock, hollow_scream, stilt_scream, power_off, power_on, phase_change, win, lose,
//        grab, ambience_night (looped, no position).
export const SOUND_FILES = {
};

export class Sfx {
  constructor(listenerObject) {
    this.listener = listenerObject; // camera, for distance falloff
    this.ctx = null;
    this.buffers = new Map();
  }

  /** Must be called from a click (browsers only allow audio after one). */
  async unlock() {
    if (this.ctx) return;
    try {
      this.ctx = new AudioContext();
      await this.ctx.resume();
      await Promise.all(Object.entries(SOUND_FILES).map(async ([name, file]) => {
        try {
          const res = await fetch(`assets/audio/${file}`);
          this.buffers.set(name, await this.ctx.decodeAudioData(await res.arrayBuffer()));
        } catch { /* missing file: stays silent */ }
      }));
    } catch { this.ctx = null; }
  }

  play(name, position = null, { volume = 1, loop = false } = {}) {
    const buf = this.buffers.get(name);
    if (!this.ctx || !buf) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = loop;
    const gain = this.ctx.createGain();
    let v = volume;
    if (position && this.listener) {
      const p = this.listener.getWorldPosition(new position.constructor());
      v *= 1 / Math.max(1, p.distanceTo(position) / 2);
    }
    gain.gain.value = v;
    src.connect(gain).connect(this.ctx.destination);
    src.start();
    return src;
  }
}
