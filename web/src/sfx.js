// Sound. Every sound is a CC0 recording from OpenGameArt or Freesound (see assets/audio/LICENSES.md);
// nothing is generated. The game calls sfx.play('hook', position); each hook picks one of
// its recordings at random. Hooks with no recordings stay silent.
//
// Positional sounds use the browser's 3D audio (HRTF), so in the headset you can tell
// which window it's at.

const A = 'assets/audio/';
const many = (dir, names) => names.map(n => `${dir}/${n}.ogg`);

export const SOUND_FILES = {
  // Hollows
  hollow_strike: many('monster', ['snarl_monster_snarl_attack', 'snarl_monster_snarls', 'snarl_monster_snarls_2', 'snarl_monsters_snarls_3', 'snarl_monster_snarl_5']),
  board_hit: many('stingers', ['hit_mid_1', 'hit_mid_6']),
  board_off: many('stingers', ['hit_bassy_1', 'hit_bassy_5']),
  reach: many('murmurs', ['i_see_you']),
  door_push: many('monster', ['ghost_moan_1', 'ghost_moan_2', 'ghost_moan_3']),
  hollow_near: many('murmurs', ['whisper_1', 'whisper_2', 'whisper_3', 'whisper_4', 'chanting_chant1', 'chanting_chant10', 'chanting_chant11', 'chanting_chant14', 'chanting_chant15']),
  hollow_hurt: many('monster', ['snarl_monster_snarl_5', 'snarl_monster_snarls_2']),
  // ...with the big flashlight in its face, and running from it
  hollow_screech: many('screams', ['screech_1', 'screech_2', 'screech_3']),
  hollow_yelp: many('screams', ['yelp_1', 'yelp_2', 'yelp_3', 'yelp_4']),
  hollow_falls: many('monster', ['body_fall']),
  // The Stilt
  stilt_spotted: many('ambience', ['ghost_wail_distant']),
  stilt_near: [...many('ambience', ['tree_creak']), ...many('murmurs', ['ghost_breath', 'horror_breathing'])],
  creature_step: many('footsteps', ['footstep_1', 'footstep_2', 'footstep_3', 'footstep_4', 'footstep_5', 'footstep_6']),
  // The crawler (from night 3)
  crawler_laugh: many('crawler', ['cackle_1', 'cackle_2']),
  crawler_rattle: many('crawler', ['rattle']),
  crawler_step: many('crawler', ['knock_1', 'knock_2', 'knock_3', 'knock_4', 'knock_5']),
  crawler_claw: many('crawler', ['scrape_1', 'scrape_2', 'scrape_3', 'scrape_4']),
  crawler_near: [...many('crawler', ['cackle_2', 'rattle']), ...many('murmurs', ['horror_breathing'])],
  crawler_hurt: many('screams', ['female_scream']),
  // Events
  knock: many('stingers', ['hit_very_bassy_1']),
  door_rattle: many('stingers', ['hit_very_bassy_2']),
  teammate: many('murmurs', ['demon_voice_1', 'demon_voice_2', 'demon_voice_3', 'demon_voice_4']),
  power_off: many('ambience', ['low_rumble']),
  phase_change: many('stingers', ['hit_high_1', 'hit_high_9']),
  defeat: many('ambience', ['low_rumble']),
  // Loops
  wind: many('ambience', ['forest_wind_loop']),
  crickets: many('ambience', ['crickets_loop']),
  drone: many('ambience', ['horror_drone']),
  music: many('music', ['depth_of_despair']),
  campfire: many('ambience', ['campfire_loop']),
  // Fire, wood and tools
  fire_catch: many('fire', ['catch_fire', 'flare_ignite']),
  fire_crackle: many('fire', ['fire_crackle']),
  item_land: many('wood', ['wood_fall_1', 'wood_fall_2', 'wood_fall_3']),
  grab: many('wood', ['grab_1']),
  board_place: many('wood', ['wood_hit_1', 'wood_hit_2', 'wood_hit_3']),
  nail_hit: many('wood', ['nail_hit_1', 'nail_hit_2']),
  hammer_knock: many('wood', ['wood_hit_1', 'wood_hit_2', 'wood_hit_3']), // the hammer on anything but a nail
  board_nailed: many('wood', ['hammer_ring_1']),
  board_crack: many('wood', ['wood_crack_1', 'wood_crack_2', 'wood_crack_3']),
  board_break: many('wood', ['wood_break_1', 'wood_break_2']),
  door_creak: many('wood', ['door_creak_1', 'door_creak_2']),
  door_slam: many('wood', ['door_slam_1']),
  // Doors you work yourself: the latch, the swing, the bolt
  door_open: many('doors', ['door_open_1', 'door_open_2', 'door_open_3']),
  door_shut: many('doors', ['door_shut_1', 'door_shut_2', 'door_shut_3']),
  door_swing: many('wood', ['door_creak_1', 'door_creak_2']),
  door_lock: many('doors', ['bolt_lock']),
  door_unlock: many('doors', ['bolt_unlock']),
  door_locked: many('doors', ['locked_jiggle']),
  power_on: many('wood', ['metal_clank_1']),
  // The crawler at a lock: a scrape of its nails in it, a tug at the handle. And locked out again: it shakes the door and beats on it
  lock_pick: many('doors', ['lock_pick_1', 'lock_pick_2', 'lock_pick_3', 'lock_pick_4', 'lock_pick_5', 'lock_pick_6']),
  lock_tug: many('doors', ['lock_tug_1', 'lock_tug_2', 'lock_tug_3']),
  lock_rattle: many('doors', ['lock_rattle_1', 'lock_rattle_2']),
  door_slap: many('doors', ['door_slap_1', 'door_slap_2', 'door_slap_3']),
  // The generator out in the woods, its lever, and the breaker box in the cabin with no power
  generator: many('generator', ['generator_loop']),
  generator_start: many('generator', ['generator_start']),
  generator_stop: many('generator', ['generator_stop']),
  generator_lever: many('generator', ['switch_on']),
  breaker_dead: many('generator', ['switch_off']),
  // The big flashlight: going off, charging up again, onto a sill, and its trigger when it can't
  lamp_flash: many('lamp', ['flash']),
  lamp_charge: many('lamp', ['charge']),
  lamp_clamp: many('wood', ['metal_clank_1']),
  lamp_dead: many('generator', ['switch_off']),
  // Your hammer when you call for it, and the lid of a supply crate
  hammer_out: many('wood', ['metal_clank_1']),
  crate_open: many('wood', ['crate_open_1', 'crate_open_2']),
};

// Loaded first, in the background, so the first ones aren't silent.
const PRELOAD = ['hollow_strike', 'board_hit', 'board_off', 'hollow_near', 'creature_step', 'stilt_near',
  'stilt_spotted', 'hollow_hurt', 'hollow_screech', 'hollow_yelp', 'hollow_falls', 'crawler_laugh', 'crawler_step', 'crawler_claw', 'crawler_hurt', 'phase_change', 'knock', 'crickets', 'wind', 'drone',
  'campfire', 'fire_catch', 'fire_crackle', 'item_land', 'grab', 'board_place', 'nail_hit', 'board_nailed',
  'board_crack', 'board_break', 'door_creak', 'door_slam', 'power_on', 'door_open', 'door_shut', 'door_lock',
  'door_unlock', 'door_locked', 'lock_pick', 'lock_tug', 'lock_rattle', 'door_slap', 'generator_start', 'generator_stop', 'generator_lever', 'breaker_dead',
  'lamp_flash', 'lamp_charge', 'lamp_clamp', 'lamp_dead', 'hammer_out', 'crate_open', 'power_off', 'defeat'];

// It has only the one throat: a screech or a yelp cuts off whatever else it was in the middle of (its snarls
// at the boards go on for up to 19 seconds). Anything of those within a few metres is its own.
const VOICE = new Set(['hollow_strike', 'hollow_hurt', 'hollow_near', 'door_push', 'hollow_screech', 'hollow_yelp']);
const CUTS_OFF = new Set(['hollow_screech', 'hollow_yelp']), ITS_OWN = 4;

export class Sfx {
  constructor(listenerObject) {
    this.listener = listenerObject; // the camera
    this.ctx = null;
    this.buffers = new Map(); // file -> AudioBuffer | Promise | null
    this.loops = new Map();
    this.voices = new Set(); // {at, gain, src}: what the Hollows are in the middle of
    this.master = null;
  }

  /** Must be called from a click (browsers only allow audio after one). */
  async unlock() {
    if (this.ctx) { this.ctx.resume?.(); return; }
    try {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      await this.ctx.resume();
      for (const [name, e] of this.loops) this._startLoop(name, e); // loops asked for before unlocking
      for (const name of PRELOAD) for (const f of SOUND_FILES[name] || []) this._buffer(f);
    } catch { this.ctx = null; }
  }

  /** Silence everything while the game is out of view (the headset's menu is up); resume() brings it back. */
  suspend() { if (this.ctx?.state === 'running') this.ctx.suspend().catch(() => {}); }
  resume() { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); }

  _buffer(file) {
    if (!this.buffers.has(file)) {
      this.buffers.set(file, fetch(A + file).then(r => r.arrayBuffer()).then(b => this.ctx.decodeAudioData(b))
        .then(buf => { this.buffers.set(file, buf); return buf; })
        .catch(() => { this.buffers.set(file, null); return null; }));
    }
    return this.buffers.get(file);
  }

  /** Keep WebAudio's listener on your head. Call once a frame. */
  updateListener(pos, forward, up) {
    const l = this.ctx?.listener;
    if (!l) return;
    if (l.positionX) {
      l.positionX.value = pos.x; l.positionY.value = pos.y; l.positionZ.value = pos.z;
      l.forwardX.value = forward.x; l.forwardY.value = forward.y; l.forwardZ.value = forward.z;
      l.upX.value = up.x; l.upY.value = up.y; l.upZ.value = up.z;
    } else {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
    }
  }

  /** One-shot. Skips quietly if the recording isn't loaded yet (and loads it for next time). */
  play(name, position = null, { volume = 1, rate = 1 } = {}) {
    const files = SOUND_FILES[name];
    if (!this.ctx || !files?.length) return;
    const file = files[Math.floor(Math.random() * files.length)];
    const buf = this.buffers.get(file);
    if (!buf || buf instanceof Promise) { this._buffer(file); return; }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    let node = src.connect(gain);
    if (position) node = node.connect(this._panner(position));
    node.connect(this.master);
    src.start();
    if (position && VOICE.has(name)) this._speak(name, { at: { x: position.x, z: position.z }, gain, src });
  }

  _speak(name, voice) {
    const now = this.ctx.currentTime, { at } = voice;
    if (CUTS_OFF.has(name)) for (const v of this.voices) if (Math.hypot(v.at.x - at.x, v.at.z - at.z) < ITS_OWN) {
      v.gain.gain.setTargetAtTime(0, now, 0.03);
      v.src.stop(now + 0.2);
      this.voices.delete(v);
    }
    this.voices.add(voice);
    voice.src.onended = () => this.voices.delete(voice);
  }

  _panner(position, refDistance = 1.5) {
    const p = this.ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = refDistance;
    p.rolloffFactor = 1.2;
    if (p.positionX) { p.positionX.value = position.x; p.positionY.value = position.y; p.positionZ.value = position.z; }
    else p.setPosition(position.x, position.y, position.z);
    return p;
  }

  /**
   * Start (or re-level) a looping sound. With a position ({x,y,z}) it plays from that spot in
   * the world (the campfire crackles from the fire), otherwise everywhere at once.
   */
  loop(name, volume = 1, fade = 2, position = null) {
    const e = this.loops.get(name);
    if (e) {
      e.volume = volume;
      if (e.gain) e.gain.gain.setTargetAtTime(volume, this.ctx.currentTime, fade / 3);
      if (position && e.panner?.positionX) {
        e.panner.positionX.value = position.x; e.panner.positionY.value = position.y; e.panner.positionZ.value = position.z;
      }
      return;
    }
    const entry = { volume, fade, position: position ? { x: position.x, y: position.y, z: position.z } : null };
    this.loops.set(name, entry);
    if (this.ctx) this._startLoop(name, entry);
  }

  async _startLoop(name, entry) {
    const file = SOUND_FILES[name]?.[0];
    if (!file || entry.starting) return;
    entry.starting = true;
    const buf = await this._buffer(file);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(entry.volume, this.ctx.currentTime, entry.fade / 3);
    let node = src.connect(gain);
    let panner = null;
    if (entry.position) node = node.connect(panner = this._panner(entry.position, 2.5));
    node.connect(this.master);
    src.start(0, Math.random() * buf.duration); // loops start at a random point, so two never line up
    Object.assign(entry, { src, gain, panner });
  }

  /** Fade every loop not named here to silence. */
  only(names, fade = 2) {
    for (const [name, e] of this.loops) {
      if (names.includes(name)) continue;
      e.volume = 0;
      if (e.gain) e.gain.gain.setTargetAtTime(0, this.ctx.currentTime, fade / 3);
    }
  }
}
