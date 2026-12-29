// Sound. Every sound is a CC0 recording from OpenGameArt or Freesound (see assets/audio/LICENSES.md);
// nothing is generated, neither here nor by whoever put it there: read on its page how it was made.
// The game calls sfx.play('hook', position); each hook picks one of its recordings at random. Hooks with
// no recordings stay silent.
//
// Positional sounds use the browser's 3D audio (HRTF), so in the headset you can tell
// which window it's at. What a monster has to say comes from the monster: it goes where it goes, gets
// duller and fainter the further off that is, down to nothing, and stops when it's gone.
//
// With your head under water (submerge) all of that gets to you dull and far away, and you hear what there
// is to hear down there instead.

const A = 'assets/audio/';
const many = (dir, names) => names.map(n => `${dir}/${n}.ogg`);
const count = (dir, name, n) => Array.from({ length: n }, (_, i) => `${dir}/${name}_${i + 1}.ogg`);

export const SOUND_FILES = {
  // Hollows
  hollow_strike: many('monster', ['snarl_1', 'snarl_2', 'snarl_3', 'snarl_4', 'snarl_5', 'snarl_6', 'snarl_7', 'snarl_8']),
  board_hit: count('wood', 'blow', 4),
  board_off: count('wood', 'planks', 3),
  reach: many('murmurs', ['i_see_you']),
  hollow_near: many('murmurs', ['whisper_1', 'whisper_2', 'whisper_3', 'whisper_4', 'whisper_5', 'chanting_chant1', 'chanting_chant10', 'chanting_chant11', 'chanting_chant14', 'chanting_chant15']),
  hollow_hurt: many('monster', ['hurt_1', 'hurt_2', 'hurt_3']),
  // ...with the big flashlight in its face, and running from it
  hollow_screech: many('screams', ['screech_1', 'screech_2', 'screech_3']),
  hollow_yelp: many('screams', ['yelp_1', 'yelp_2', 'yelp_3', 'yelp_4']),
  hollow_falls: many('monster', ['body_fall']),
  // Any of them, on the outside of the cabin's wall and up on its roof
  wall_grip: many('crawler', ['scrape_1', 'scrape_2', 'scrape_3', 'scrape_4']),
  roof_step: many('wood', ['wood_hit_1', 'wood_hit_2', 'wood_hit_3']),
  // The Stilt
  stilt_spotted: many('monster', ['stilt_call']),
  stilt_near: [...many('ambience', ['tree_creak']), ...many('murmurs', ['ghost_breath']), ...count('monster', 'stilt_breath', 2)],
  stilt_hurt: count('monster', 'stilt_snort', 2),
  stilt_listens: many('ambience', ['tree_creak']), // it has stopped: was that somebody running?
  stilt_howl: many('monster', ['stilt_howl']), // it was...
  stilt_rage: count('monster', 'stilt_rage', 2), // ...and it's after them
  creature_step: count('footsteps', 'leaves', 6),
  floor_step: count('footsteps', 'floor', 5), // ...in the cabin
  // The crawler (from night 3)
  crawler_laugh: many('crawler', ['cackle_1', 'cackle_2']),
  crawler_rattle: many('crawler', ['rattle']),
  crawler_step: many('crawler', ['knock_1', 'knock_2', 'knock_3', 'knock_4', 'knock_5']),
  crawler_knock: many('crawler', ['knock_1', 'knock_2', 'knock_3', 'knock_4', 'knock_5']), // its head and hands on the boards
  crawler_claw: many('crawler', ['scrape_1', 'scrape_2', 'scrape_3', 'scrape_4']),
  crawler_near: many('crawler', ['cackle_2', 'rattle', 'breath_1', 'breath_2']),
  crawler_hurt: many('screams', ['female_scream']),
  // ...with the current going through it, making off from that, and at a door it's been shoved out of
  crawler_screech: many('screams', ['shriek_1', 'shriek_2']),
  crawler_shriek: many('screams', ['shriek_3', 'shriek_4']),
  crawler_hiss: many('crawler', ['hiss_1', 'hiss_2']),
  // Events
  knock: count('doors', 'knock', 3),
  door_rattle: count('doors', 'rattle', 2),
  voice_outside: count('murmurs', 'mutter', 4), // with nobody's to copy
  power_off: many('generator', ['power_down']),
  phase_change: count('ambience', 'cymbal', 2),
  defeat: many('ambience', ['thunder']),
  // Loops
  wind: many('ambience', ['wind_loop']),
  crickets: many('ambience', ['crickets_loop']),
  drone: many('ambience', ['moan_loop']), // the same wind, in the gaps of an old house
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
  bonk: many('wood', ['wood_hit_1', 'wood_hit_2', 'wood_hit_3']), // ...on somebody's hood
  nail_pry: many('wood', ['nail_pry_1', 'nail_pry_2', 'nail_pry_3', 'nail_pry_4']), // ...and its claw under one: it squeaks its way out
  nail_out: many('wood', ['nail_out_1', 'nail_out_2']),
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
  door_pat: many('crawler', ['knock_1', 'knock_2', 'knock_3', 'knock_4', 'knock_5']),
  // The generator out in the woods, its lever, and the breaker box in the cabin with no power
  generator: many('generator', ['run_loop']),
  generator_start: many('generator', ['start']),
  generator_stop: many('generator', ['dies']),
  generator_lever: many('generator', ['switch_on']),
  lever_strain: many('wood', ['nail_pry_1', 'nail_pry_3']), // it's rusty
  lever_back: many('generator', ['switch_off']),
  breaker_dead: many('generator', ['switch_off']),
  // The big flashlight: going off, charging up again, onto a sill, and its trigger when it can't
  lamp_flash: many('lamp', ['flash']),
  lamp_charge: many('lamp', ['charge']),
  lamp_clamp: many('wood', ['metal_clank_1']),
  lamp_dead: many('generator', ['switch_off']),
  // The switches by the doors: flicked, flicked for nothing, and the current going through the lock
  shock_switch: many('generator', ['switch_on']),
  shock_dead: many('generator', ['switch_off']),
  shock_buzz: many('shock', ['buzz_1', 'buzz_2', 'buzz_3']),
  shock_spark: many('shock', ['spark_1', 'spark_2', 'spark_3']),
  shock_charge: many('lamp', ['charge']),
  // Your own flashlight: the magnet in it going to and fro
  torch_shake: many('lamp', ['shake_1', 'shake_2', 'shake_3', 'shake_4', 'shake_5']),
  // What hangs in the trees: its rope, and against the trunk
  rope_creak: many('wood', ['rope_creak_1', 'rope_creak_2', 'rope_creak_3', 'rope_creak_4', 'rope_creak_5']),
  carcass_hit: many('monster', ['body_fall']),
  flies: many('ambience', ['flies_loop']),
  // The stove: its fire, and its door on its hinges and shut
  stove: many('ambience', ['campfire_loop']),
  stove_creak: many('wood', ['door_creak_1', 'door_creak_2']),
  stove_shut: many('wood', ['metal_clank_1']),
  // The freezer in the cellar: its hum, and its lid
  freezer: many('freezer', ['hum_loop']),
  freezer_open: many('freezer', ['lid_open']),
  freezer_creak: many('freezer', ['lid_creak_1', 'lid_creak_2']),
  freezer_shut: many('freezer', ['lid_shut']),
  // The trapdoor to the attic: pushed up, on its hinges, right over, and shut
  hatch_open: many('attic', ['hatch_groan']),
  hatch_creak: many('attic', ['hatch_creak_1', 'hatch_creak_2', 'hatch_creak_3']),
  hatch_slam: many('attic', ['hatch_slam']),
  hatch_shut: many('attic', ['hatch_shut']),
  // The rope to the attic: pulled, running loose, and the tray that comes down on it
  rope_pull: many('pulley', ['rope_1', 'rope_2', 'rope_3', 'rope_4', 'rope_5']),
  rope_run: many('pulley', ['rope_run']),
  tray_down: many('pulley', ['tray_fall']),
  tray_fall: many('pulley', ['tray_fall']),
  // The spiders out of the attic: all the small ones together, one of them running past, a big one up close and its feet,
  // what it lets out when it rears up or is hit, and the old doll that its head is from, laughing much too slowly
  spider_swarm: many('spiders', ['swarm_loop']),
  spider_shrill: many('spiders', ['shrill_loop']),
  spider_scurry: many('spiders', ['scurry_1', 'scurry_2', 'scurry_3', 'scurry_4', 'scurry_5']),
  spider_tap: many('spiders', ['tap_1', 'tap_2', 'tap_3', 'tap_4', 'tap_5', 'tap_6']),
  spider_hiss: many('spiders', ['hiss_1', 'hiss_2', 'hiss_3', 'hiss_4', 'hiss_5', 'hiss_6']),
  spider_doll: count('spiders', 'doll', 3),
  // What's yours when you call for it, and the lid of a supply crate
  hammer_out: many('wood', ['metal_clank_1']),
  torch_out: many('lamp', ['shake_2']),
  crate_open: many('wood', ['crate_open_1', 'crate_open_2']),
  // The lake: its water, its frogs, the loons on it and what else there is out in the mist (levels/haunts.js)
  lake_water: many('lake', ['water_loop']),
  lake_frogs: many('lake', ['frogs_loop']),
  loon: count('lake', 'loon', 4),
  lake_bell: count('lake', 'bell', 2),
  dock_creak: count('lake', 'creak', 5),
  lake_row: count('lake', 'row', 2),
  lake_drag: count('lake', 'drag', 2),
  lake_chain: count('lake', 'chain', 3),
  lake_whisper: count('lake', 'whisper', 4),
  lake_hum: count('lake', 'hum', 2),
  lake_weep: count('lake', 'weep', 2),
  lake_moan: count('lake', 'moan', 2),
  lake_splash: count('lake', 'far_splash', 2),
  giant_step: count('lake', 'step', 3), // ...somebody very big, wading, and what goes through the whole lake when he does
  lake_huge: count('lake', 'huge', 2),
  // ...and what you hear with your head under it (game/swim.js)
  under_deep: many('under', ['deep_loop']),
  under_rumble: many('under', ['rumble_loop']),
  under_heart: many('under', ['heart_loop']),
  under_moan: count('under', 'moan', 4),
  under_groan: count('under', 'groan', 2),
  under_scream: count('under', 'scream', 5),
  under_drown: count('under', 'drown', 3),
  under_chain: count('under', 'chain', 3),
  under_voices: count('under', 'voices', 2),
  bubbles: count('under', 'bubbles', 3),
  splash_in: count('swim', 'splash_in', 2),
  splash_up: count('swim', 'surface', 2),
  swim_stroke: count('swim', 'stroke', 4),
  wade: count('swim', 'wade', 3),
  gasp: count('swim', 'gasp', 2),
  cough: count('swim', 'cough', 2),
  // Fishing: the rod, its reel (a tick or two of it, being wound, and the line running off it) and what comes up on that (game/rod.js, game/fish.js)
  reel_click: count('fishing', 'click', 2),
  reel_wind: many('fishing', ['wind_loop']),
  reel_run: many('fishing', ['run_loop']),
  rod_cast: count('fishing', 'cast', 2),
  plop: count('fishing', 'plop', 3),
  rod_strain: count('fishing', 'strain', 2),
  line_snap: count('fishing', 'snap', 1),
  fish_splash: count('fishing', 'splash', 3),
  fish_flop: count('fishing', 'flop', 3),
  fish_wet: count('fishing', 'wet', 2),
  fish_soul: count('fishing', 'soul', 4),
  fish_blink: count('fishing', 'blink', 3), // ...and what's in each of the others: lids that come unstuck, an empty stomach, "shh", somebody choking,
  fish_hunger: count('fishing', 'hunger', 3), // screaming into a pillow, praying, glass, teeth, a few of them moaning together, knuckles, and suckers
  fish_shush: count('fishing', 'shush', 3),
  fish_choke: count('fishing', 'choke', 3),
  fish_muffled: count('fishing', 'muffled', 2),
  fish_pray: count('fishing', 'pray', 2),
  fish_shards: count('fishing', 'shards', 1),
  fish_teeth: count('fishing', 'teeth', 3),
  fish_inmates: count('fishing', 'inmates', 3),
  fish_knuckles: count('fishing', 'knuckles', 3),
  fish_sucker: count('fishing', 'sucker', 3),
};

/** What's only wanted at the lake: it's fetched when somebody gets near that. */
export const LAKE_SOUNDS = Object.keys(SOUND_FILES).slice(Object.keys(SOUND_FILES).indexOf('lake_water'));

// Loaded first, in the background, so the first ones aren't silent. (All but the lake's, and the loops: those can wait.)
const PRELOAD = ['hollow_strike', 'board_hit', 'board_off', 'hollow_near', 'reach', 'creature_step', 'floor_step', 'stilt_near', 'stilt_hurt',
  'stilt_spotted', 'stilt_howl', 'stilt_rage', 'hollow_hurt', 'hollow_screech', 'hollow_yelp', 'hollow_falls', 'wall_grip', 'roof_step', 'crawler_laugh', 'crawler_near', 'crawler_rattle', 'crawler_step', 'crawler_claw', 'crawler_hurt',
  'crawler_screech', 'crawler_shriek', 'crawler_hiss', 'phase_change', 'knock', 'door_rattle', 'voice_outside', 'crickets', 'wind', 'drone',
  'campfire', 'fire_catch', 'fire_crackle', 'item_land', 'grab', 'board_place', 'nail_hit', 'board_nailed',
  'board_crack', 'board_break', 'door_creak', 'door_slam', 'power_on', 'door_open', 'door_shut', 'door_lock',
  'door_unlock', 'door_locked', 'lock_pick', 'lock_tug', 'lock_rattle', 'door_slap', 'generator_start', 'generator_stop', 'generator_lever', 'breaker_dead',
  'lamp_flash', 'lamp_charge', 'lamp_clamp', 'lamp_dead', 'hammer_out', 'crate_open', 'power_off', 'defeat',
  'nail_pry', 'nail_out', 'rope_creak', 'shock_buzz', 'shock_spark', 'torch_shake', 'freezer_open', 'freezer_creak', 'freezer_shut',
  'hatch_open', 'hatch_creak', 'hatch_slam', 'hatch_shut', 'rope_pull', 'rope_run', 'tray_fall',
  'spider_swarm', 'spider_shrill', 'spider_scurry', 'spider_tap', 'spider_hiss', 'spider_doll'];

// A monster has only the one throat. What comes out of it, and how much that matters: the next thing it says
// cuts off the last, but it doesn't start to mutter in the middle of a screech.
const THROAT = {
  hollow_near: 1, stilt_near: 1, crawler_near: 1, spider_doll: 1,
  hollow_strike: 2, reach: 2, crawler_laugh: 2, crawler_hiss: 2, stilt_spotted: 2, stilt_listens: 2,
  hollow_hurt: 3, crawler_hurt: 3, stilt_hurt: 3, spider_hiss: 3, hollow_yelp: 4, stilt_rage: 4, stilt_howl: 5, crawler_shriek: 5, hollow_screech: 5, crawler_screech: 5,
};
// How far off a monster can still be heard, metres. It's at its full loudness up to a CLOSE one.
const CLOSE = 5, HEARD = 28;
const CARRIES = {
  creature_step: 20, crawler_step: 20, hollow_near: 16, crawler_near: 16, stilt_near: 24, spider_tap: 10, spider_doll: 13, spider_hiss: 18,
  crawler_laugh: 40, stilt_spotted: 45, stilt_listens: 45, stilt_rage: 60, stilt_howl: 130, hollow_yelp: 40, hollow_screech: 50, crawler_screech: 50, crawler_shriek: 50,
};
const { max, min, hypot, floor } = Math;
const smooth = (t) => t * t * (3 - 2 * t);

/** How much of a monster's sound there's left at this many metres, 1 to 0, and how much of its edge (Hz). */
export function carried(name, metres) {
  const reach = CARRIES[name] ?? HEARD, k = min(1, max(0, (metres - CLOSE) / (reach - CLOSE)));
  return { gain: 1 - smooth(k), edge: 900 + 17000 * (1 - k) ** 2.5 };
}

/**
 * Last of all, on the way to your ears: holds the loudest moments (screams, under water) just short of crackling.
 * Everything else goes through as it is. A compressor adds make-up gain of its own, 1.7 dB with these numbers: that's
 * taken off again.
 */
function ceiling(c) {
  const n = c.createDynamicsCompressor(), level = c.createGain();
  n.threshold.value = -3;
  n.knee.value = 0;
  n.ratio.value = 20;
  n.attack.value = 0.002;
  n.release.value = 0.2;
  level.gain.value = 0.82;
  n.connect(level).connect(c.destination);
  return n;
}

export class Sfx {
  constructor(listenerObject) {
    this.listener = listenerObject; // the camera
    this.ctx = null;
    this.buffers = new Map(); // file -> AudioBuffer | Promise | null
    this.loops = new Map();
    this.voices = new Set(); // what the monsters are making of noise just now: {name, of, low, at, src, gain, far, dull, panner}
    this.ear = { x: 0, y: 0, z: 0 };
    this.master = null;
    this.deep = null;        // what there is to hear under water: the ways the sound of it goes {air, dull, water}
    this.under = false;      // your head is
  }

  /** Must be called from a click (browsers only allow audio after one). */
  async unlock() {
    if (this.ctx) { this.ctx.resume?.(); return; }
    try {
      this.ctx = new AudioContext();
      // Everything up here goes through `master`, and that through a filter that does nothing till you're under water.
      const out = ceiling(this.ctx), air = this.master = this.ctx.createGain(), dull = this.ctx.createBiquadFilter(), water = this.ctx.createGain();
      dull.type = 'lowpass';
      dull.Q.value = 0.4;
      air.connect(dull).connect(out);
      water.connect(out);
      this.deep = { air, dull, water };
      this._soak(0.01);
      await this.ctx.resume();
      for (const e of this.loops.values()) this._startLoop(e); // loops asked for before unlocking
      this.load(PRELOAD);
    } catch { this.ctx = null; }
  }

  /** Silence everything while the game is out of view (the headset's menu is up); resume() brings it back. */
  suspend() { if (this.ctx?.state === 'running') this.ctx.suspend().catch(() => {}); }
  resume() { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); }

  /** Fetch these now, so that the first of each isn't silent. */
  load(names) { if (this.ctx) for (const name of names) for (const f of SOUND_FILES[name] || []) this._buffer(f); }

  /** Your head goes under water, or comes up out of it again. */
  submerge(on) {
    if (on === this.under) return;
    this.under = on;
    if (this.deep) this._soak(on ? 0.06 : 0.025);
  }

  _soak(seconds) {
    const { air, dull, water } = this.deep, now = this.ctx.currentTime, to = (param, v) => param.setTargetAtTime(v, now, seconds);
    to(air.gain, this.under ? 0.5 : 1);
    to(dull.frequency, this.under ? 320 : 21000);
    to(water.gain, this.under ? 1 : 0);
  }

  _buffer(file) {
    if (!this.buffers.has(file)) {
      this.buffers.set(file, fetch(A + file).then(r => r.arrayBuffer()).then(b => this.ctx.decodeAudioData(b))
        .then(buf => { this.buffers.set(file, buf); return buf; })
        .catch(() => { this.buffers.set(file, null); return null; }));
    }
    return this.buffers.get(file);
  }

  /** Keep WebAudio's listener on your head, and what the monsters say on the monsters. Call once a frame. */
  updateListener(pos, forward, up) {
    const l = this.ctx?.listener;
    if (!l) return;
    Object.assign(this.ear, { x: pos.x, y: pos.y, z: pos.z });
    for (const v of this.voices) this._follow(v);
    if (l.positionX) {
      l.positionX.value = pos.x; l.positionY.value = pos.y; l.positionZ.value = pos.z;
      l.forwardX.value = forward.x; l.forwardY.value = forward.y; l.forwardZ.value = forward.z;
      l.upX.value = up.x; l.upY.value = up.y; l.upZ.value = up.z;
    } else {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
    }
  }

  /**
   * One-shot. Skips quietly if the recording isn't loaded yet (and loads it for next time).
   * of: the monster that's making it ({there: is it about?, soundFrom(out, low): where its mouth is, or
   * with `low` its feet}). It stays with that, and stops when that's gone. wet: it's under water, and only
   * heard down there. near: how many metres off it's as loud as it gets.
   */
  play(name, position = null, { volume = 1, rate = 1, of = null, low = false, wet = false, near = 1.5 } = {}) {
    const files = SOUND_FILES[name];
    if (!this.ctx || !files?.length || (of && !of.there)) return;
    const file = files[floor(Math.random() * files.length)];
    const buf = this.buffers.get(file);
    if (!buf || buf instanceof Promise) { this._buffer(file); return; }
    if (of && THROAT[name] && !this._opens(of, THROAT[name])) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    let node = src.connect(gain);
    if (of) {
      const far = this.ctx.createGain(), dull = this.ctx.createBiquadFilter(), at = of.soundFrom({ x: 0, y: 0, z: 0 }, low);
      const panner = this._panner(at), voice = { name, of, low, at, src, gain, far, dull, panner };
      dull.type = 'lowpass';
      this._follow(voice);
      node = node.connect(far).connect(dull).connect(panner);
      this.voices.add(voice);
      src.onended = () => this.voices.delete(voice);
    } else if (position) node = node.connect(this._panner(position, near));
    node.connect(wet ? this.deep.water : this.master);
    src.start();
  }

  /** Can this monster get a word out that matters this much? If so it's done with whatever it was saying. */
  _opens(of, matters) {
    const saying = [...this.voices].filter((v) => v.of === of && THROAT[v.name]);
    if (saying.some((v) => THROAT[v.name] > matters)) return false;
    for (const v of saying) this._hush(v, 0.03);
    return true;
  }

  /** Fade it out, and done. */
  _hush(voice, seconds) {
    const now = this.ctx.currentTime;
    voice.gain.gain.setTargetAtTime(0, now, seconds);
    voice.src.stop(now + seconds * 6);
    this.voices.delete(voice);
  }

  /** A monster's sound, to where the monster is by now, and as loud and clear as it is from there. */
  _follow(v) {
    if (!v.of.there) { this._hush(v, 0.08); return; }
    const p = v.of.soundFrom(v.at, v.low), { ear } = this;
    const { gain, edge } = carried(v.name, hypot(p.x - ear.x, p.y - ear.y, p.z - ear.z));
    v.far.gain.value = gain;
    v.dull.frequency.value = edge;
    this._place(v.panner, p);
  }

  _place(panner, p) {
    if (panner.positionX) { panner.positionX.value = p.x; panner.positionY.value = p.y; panner.positionZ.value = p.z; }
    else panner.setPosition(p.x, p.y, p.z);
  }

  _panner(position, refDistance = 1.5) {
    const p = this.ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = refDistance;
    p.rolloffFactor = 1.2;
    this._place(p, position);
    return p;
  }

  /**
   * Start (or re-level) a looping sound. With a position ({x,y,z}) it plays from that spot in
   * the world (the campfire crackles from the fire), otherwise everywhere at once. wet: only heard under water.
   * rate: how fast it goes. as: a name of its own, for when there are several of the same (every fishing rod has its
   * reel). One like that is over and done with once it has been turned down to nothing.
   */
  loop(name, volume = 1, fade = 2, position = null, { wet = false, rate = 1, as = name } = {}) {
    const e = this.loops.get(as);
    if (!e) {
      if (!volume && as !== name) return;
      const entry = { name, volume, fade, wet, rate, position: position ? { x: position.x, y: position.y, z: position.z } : null };
      this.loops.set(as, entry);
      if (this.ctx) this._startLoop(entry);
      return;
    }
    if (e.src && rate !== e.rate) e.src.playbackRate.setTargetAtTime(rate, this.ctx.currentTime, 0.04);
    e.rate = rate;
    if (position && e.panner) this._place(e.panner, position);
    this._level(as, e, volume, fade);
  }

  _level(as, e, volume, fade) {
    e.volume = volume;
    if (e.gain) e.gain.gain.setTargetAtTime(volume, this.ctx.currentTime, fade / 3);
    if (volume || as === e.name) return;
    this.loops.delete(as);
    e.over = true;
    e.src?.stop(this.ctx.currentTime + fade * 2);
  }

  async _startLoop(entry) {
    const file = SOUND_FILES[entry.name]?.[0];
    if (!file || entry.starting) return;
    entry.starting = true;
    const buf = await this._buffer(file);
    if (!buf || entry.over) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    src.playbackRate.value = entry.rate;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(entry.volume, this.ctx.currentTime, entry.fade / 3);
    let node = src.connect(gain);
    let panner = null;
    if (entry.position) node = node.connect(panner = this._panner(entry.position, 2.5));
    node.connect(entry.wet ? this.deep.water : this.master);
    src.start(0, Math.random() * buf.duration); // loops start at a random point, so two never line up
    Object.assign(entry, { src, gain, panner });
  }

  /** Fade every loop not named here to silence. */
  only(names, fade = 2) {
    for (const [as, e] of this.loops) if (!names.includes(e.name)) this._level(as, e, 0, fade);
  }
}
