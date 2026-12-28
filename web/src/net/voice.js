// Proximity voice chat, and the recordings the creature uses to mimic players.
//
// - Your microphone goes straight to the other players (see transport-p2p.js).
// - Each player's voice plays from their character's head, through the same 3D audio as the
//   game's sounds: it comes from the right direction, fades with distance, and sounds muffled
//   through the cabin walls. Voices are levelled and lifted first, so they're easy to hear
//   over the game (see "How loud voices are" below), and there's a volume setting for them.
// - Whoever is dead until morning can't be heard by anyone alive. The dead hear each other, though,
//   close by, wherever they are (see remote-players.js).
// - Every headset keeps a handful of short clips of what each player said while they were alive (in
//   memory only, never uploaded or saved). When the host says "the creature copies Sam from over
//   there", each headset plays one of its clips of Sam from that spot.
// - Voice levels (0..1) drive the avatars' eyes, and so does the tone of your own voice (tone.js), which each
//   headset works out for itself and tells the others.
//
// The microphone only works on the game's own website: Claude artifact pages block it.

import { Tone } from './tone.js';

const LONGEST = 4; // seconds a clip can be
const RECORDER_JS = `
// Cuts a voice into utterances: starts when someone speaks, ends after a short silence.
class ClipRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.max = Math.floor(sampleRate * ${LONGEST});
    this.buf = new Float32Array(this.max);
    this.pre = new Float32Array(Math.floor(sampleRate * 0.15)); // keep the start of the word
    this.preLen = 0;
    this.len = 0;
    this.active = false;
    this.quiet = 0;
    this.floor = 0.01;
  }
  process(inputs, outputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    let sum = 0;
    for (let i = 0; i < ch.length; i++) sum += ch[i] * ch[i];
    const rms = Math.sqrt(sum / ch.length);
    // Track background noise slowly, so the threshold suits each microphone.
    this.floor = rms < this.floor ? this.floor * 0.95 + rms * 0.05 : this.floor * 0.9995 + rms * 0.0005;
    const speaking = rms > Math.max(0.02, this.floor * 4);
    if (!this.active && speaking) {
      this.active = true;
      this.buf.set(this.pre.subarray(0, this.preLen));
      this.len = this.preLen;
      this.quiet = 0;
    }
    if (this.active) {
      const n = Math.min(ch.length, this.max - this.len);
      this.buf.set(ch.subarray(0, n), this.len);
      this.len += n;
      this.quiet = speaking ? 0 : this.quiet + ch.length;
      if (this.quiet > sampleRate * 0.35 || this.len >= this.max) {
        const end = Math.min(this.len, this.len - this.quiet + Math.floor(sampleRate * 0.12));
        if (end > sampleRate * 0.5) {
          const clip = this.buf.slice(0, end);
          this.port.postMessage(clip, [clip.buffer]);
        }
        this.active = false;
        this.len = 0;
      }
    } else {
      // Rolling pre-roll.
      if (this.preLen + ch.length > this.pre.length) {
        this.pre.copyWithin(0, this.preLen + ch.length - this.pre.length, this.preLen);
        this.preLen = this.pre.length - ch.length;
      }
      this.pre.set(ch, this.preLen);
      this.preLen += ch.length;
    }
    return true;
  }
}
registerProcessor('clip-recorder', ClipRecorder);
`;

const MAX_CLIPS = 6;
const APART = 8;  // seconds at least between one clip of somebody and the next, so that they aren't all from the same moment
const AGED = 15;  // and one this fresh isn't played yet: it would only be an echo
const clamp01 = (v) => Math.min(1, Math.max(0, v));

// ---------- How loud voices are ----------
//
// Speech arrives much quieter than the game's own recorded sounds, and microphones differ a lot.
// So each voice goes through a leveller first, a gentle compressor that lifts quiet talkers and
// holds back loud ones. Then it fades with distance from the player who's talking. Every voice
// then goes through one bus, with your volume setting, a limiter and a soft clip, so a shout up
// close can't crackle. The creature's copies of voices take the same path, so they're as loud as
// the real ones. In VR the headset's volume buttons can stop working while voice chat is on, so
// the menu has a setting for voices.
//
// Measured in Chromium (2026-12-22, a speech-like test signal): ordinary speech from 3 m away now
// comes out about 13 dB louder than it did, a few dB above the campfire heard from 2 m (it used
// to be 7 dB under it); a quiet microphone about 19 dB louder; peaks stay under full scale at
// every setting.

/** Voice volume settings, quietest first. 'normal' is the default. */
export const VOICE_VOLUMES = [
  { id: 'quiet', label: 'quiet', gain: 0.5 },
  { id: 'normal', label: 'normal', gain: 1 },
  { id: 'loud', label: 'loud', gain: 1.6 },
  { id: 'louder', label: 'very loud', gain: 2.5 },
];
/** The voice bus's gain at 'normal', on top of what the leveller adds. */
export const VOICE_LIFT = 1.6;
// Full volume within talking distance, then a gentle fade (and past 15 m a fade-out by 27 m,
// in setPeerPosition). Was refDistance 1.5, rolloffFactor 1.3: a friend 3 m away came through
// at 43%, and it's 83% now.
export const VOICE_DISTANCE = { distanceModel: 'inverse', refDistance: 2.5, rolloffFactor: 1, maxDistance: 60 };

/** The leveller: lifts quiet speech, holds back loud speech (with the compressor's own make-up gain). */
function leveller(c) {
  const n = c.createDynamicsCompressor();
  n.threshold.value = -32;
  n.knee.value = 12;
  n.ratio.value = 3;
  n.attack.value = 0.005;
  n.release.value = 0.3;
  return n;
}

/**
 * The limiter near the end: holds a sustained shout down. (A compressor adds its own make-up
 * gain, about +3.4 dB with these numbers, which is part of the voices' lift.)
 */
function limiter(c) {
  const n = c.createDynamicsCompressor();
  n.threshold.value = -6;
  n.knee.value = 2;
  n.ratio.value = 20;
  n.attack.value = 0.001;
  n.release.value = 0.12;
  return n;
}

/**
 * Last of all, a soft clip for the quick peaks a limiter lets through: untouched below -3 dBFS,
 * then rounded off so a voice never goes past full scale (and never crackles).
 */
const CLIP_SPAN = 1.43; // the shaper's input runs -1..1, so voices go in scaled down by this
let clipCurve = null;
function softClip(c) {
  if (!clipCurve) {
    const N = 2049;
    clipCurve = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const v = ((i / (N - 1)) * 2 - 1) * CLIP_SPAN, a = Math.abs(v);
      clipCurve[i] = Math.sign(v) * (a <= 0.7 ? a : 0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28));
    }
  }
  const pre = c.createGain();
  pre.gain.value = 1 / CLIP_SPAN;
  const shaper = c.createWaveShaper();
  shaper.curve = clipCurve;
  shaper.oversample = '2x';
  pre.connect(shaper);
  return { input: pre, output: shaper };
}

/** The end every voice shares: your volume setting, the limiter and the soft clip, into `out`. */
export function makeVoiceBus(c, out, volume = 1) {
  const gain = c.createGain();
  gain.gain.value = VOICE_LIFT * volume;
  const lim = limiter(c);
  const clip = softClip(c);
  gain.connect(lim).connect(clip.input);
  clip.output.connect(out);
  return { input: gain, gain, limiter: lim, clip };
}

/**
 * One voice's way into the world, ending on the bus: a low-pass (opened up unless a wall is in
 * the way), the leveller, its own fader (distance fade, mute) and a 3D panner at the speaker.
 */
export function makeVoiceChain(c, bus, { panningModel = 'HRTF' } = {}) {
  const filter = c.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 18000;
  const level = leveller(c);
  const gain = c.createGain();
  const panner = c.createPanner();
  Object.assign(panner, { panningModel, ...VOICE_DISTANCE });
  filter.connect(level).connect(gain).connect(panner).connect(bus.input);
  return { input: filter, filter, level, gain, panner };
}

const disconnectAll = (nodes) => {
  for (const n of Object.values(nodes || {})) { try { n.disconnect?.(); } catch { /* already gone */ } }
};

export class Voice {
  /** @param {() => ({ctx: AudioContext, master: AudioNode}|null)} getAudio  the game's audio, once unlocked */
  constructor(getAudio) {
    this.getAudio = getAudio;
    this.state = 'off'; // off | asking | on | blocked | unsupported
    this.muted = false;
    this.mic = null;
    this.onMic = null;   // called with the mic stream once we have it
    this.peers = new Map(); // id -> {stream, el, nodes, level, clips: [{buf, at}], newest first, uncopied: see setCopied, occluded}
    this.blocked = new Set(); // players you've muted: you don't hear them at all
    this.local = { level: 0, nodes: null, clips: [] };
    this.tone = new Tone();
    this.volume = VOICE_VOLUMES[1]; // how loud other players are for you
    this._bus = null;
    this._audio = null;
    this._recorderReady = null;
    this._tmp = new Float32Array(1024);
    this._long = new Float32Array(2048); // enough of your own voice to hear how high it is
  }

  /** Is a microphone possible on this page at all? */
  static available() {
    return !!(globalThis.navigator?.mediaDevices?.getUserMedia) && !globalThis.claude?.use;
  }

  /** Ask for the microphone. Call from a click. */
  async enableMic() {
    if (this.mic) { this.setMuted(false); return true; }
    if (!Voice.available()) { this.state = 'unsupported'; return false; }
    this.state = 'asking';
    try {
      this.mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
        video: false,
      });
      this.state = 'on';
      this.setMuted(this.muted);
      this.onMic?.(this.mic);
      this._attachLocal();
      return true;
    } catch (err) {
      this.state = err?.name === 'NotAllowedError' || err?.name === 'SecurityError' ? 'blocked' : 'unsupported';
      return false;
    }
  }

  setMuted(m) {
    this.muted = !!m;
    for (const t of this.mic?.getAudioTracks() || []) t.enabled = !this.muted;
  }

  /** How loud other players' voices are for you: an id from VOICE_VOLUMES. */
  setVolume(id) {
    this.volume = VOICE_VOLUMES.find(v => v.id === id) || VOICE_VOLUMES[1];
    if (this._bus) this._bus.gain.gain.setTargetAtTime(VOICE_LIFT * this.volume.gain, this._audio.ctx.currentTime, 0.05);
    return this.volume;
  }

  // ---------- audio graph ----------

  _ensureAudio() {
    if (this._audio) return this._audio;
    const a = this.getAudio();
    if (!a?.ctx) return null;
    this._audio = a;
    this._bus = makeVoiceBus(a.ctx, a.master, this.volume.gain);
    if (a.ctx.audioWorklet && typeof Blob !== 'undefined') {
      const url = URL.createObjectURL(new Blob([RECORDER_JS], { type: 'text/javascript' }));
      this._recorderReady = a.ctx.audioWorklet.addModule(url).then(() => true).catch(() => false);
    } else this._recorderReady = Promise.resolve(false);
    return a;
  }

  /** Call once the game's audio is unlocked (after the first click), and any time after. */
  attach() {
    if (!this._ensureAudio()) return;
    this._attachLocal();
    for (const [id, p] of this.peers) if (!p.nodes) this._attachPeer(id, p);
  }

  async _recorder(onClip) {
    const a = this._audio;
    if (!a || !(await this._recorderReady)) return null;
    const node = new AudioWorkletNode(a.ctx, 'clip-recorder', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
    node.port.onmessage = (e) => {
      const data = e.data;
      if (!(data instanceof Float32Array) || data.length < 100) return;
      const buf = a.ctx.createBuffer(1, data.length, a.ctx.sampleRate);
      buf.copyToChannel(data, 0);
      onClip(buf);
    };
    // A worklet only runs while something downstream pulls on it.
    const sink = a.ctx.createGain();
    sink.gain.value = 0;
    node.connect(sink).connect(a.ctx.destination);
    return node;
  }

  _attachLocal() {
    const a = this._ensureAudio();
    if (!a || !this.mic || this.local.nodes) return;
    const src = a.ctx.createMediaStreamSource(this.mic);
    const analyser = a.ctx.createAnalyser();
    analyser.fftSize = this._long.length;
    src.connect(analyser); // measured, never played back to you
    this.local.nodes = { src, analyser };
    this._recorder((buf) => this._keepClip(this.local, buf)).then((rec) => {
      if (rec) { src.connect(rec); this.local.nodes.rec = rec; }
    });
  }

  addPeer(id, stream) {
    const { clips = [], uncopied } = this.peers.get(id) ?? {}; // (back again: it still knows what they said)
    this.removePeer(id);
    // Chrome only feeds a remote WebRTC stream into Web Audio while a media element plays it.
    let el = null;
    if (typeof Audio !== 'undefined') {
      el = new Audio();
      el.muted = true;
      el.srcObject = stream;
      el.play?.().catch(() => {});
    }
    const p = { stream, el, nodes: null, level: 0, clips, uncopied, occluded: false, dist: 0 };
    this.peers.set(id, p);
    this._attachPeer(id, p);
  }

  _attachPeer(id, p) {
    const a = this._ensureAudio();
    if (!a || p.nodes) return;
    const c = a.ctx;
    const src = c.createMediaStreamSource(p.stream);
    const analyser = c.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser); // the eyes follow the voice as it arrives, before any lift
    const chain = makeVoiceChain(c, this._bus);
    src.connect(chain.input);
    p.nodes = { src, analyser, ...chain };
    this._recorder((buf) => this._keepClip(p, buf)).then((rec) => {
      if (rec && p.nodes) { src.connect(rec); p.nodes.rec = rec; }
    });
  }

  removePeer(id) {
    const p = this.peers.get(id);
    if (!p) return;
    try { p.el?.pause(); if (p.el) p.el.srcObject = null; } catch { /* already gone */ }
    disconnectAll(p.nodes);
    p.nodes = null;
    this.peers.delete(id);
  }

  _keepClip({ clips, uncopied = -Infinity }, buf) {
    const at = this._audio.ctx.currentTime;
    if (at - uncopied < LONGEST + 0.5 || at - (clips[0]?.at ?? -Infinity) < APART) return;
    clips.unshift({ buf, at });
    if (clips.length > MAX_CLIPS) clips.length = MAX_CLIPS;
  }

  /** Every frame: is what somebody says just now ('self': you) kept to be copied? The dead aren't. */
  setCopied(id, on) {
    const p = id === 'self' ? this.local : this.peers.get(id);
    if (p && !on) p.uncopied = this._audio?.ctx.currentTime ?? 0;
  }

  // ---------- every frame ----------

  /**
   * Put a player's voice at their head.
   * @param {string} id
   * @param {{x,y,z}} pos  world position of their mouth
   * @param {boolean} occluded  a wall is in the way
   * @param {number} dist  metres from you
   */
  setPeerPosition(id, pos, occluded, dist) {
    const p = this.peers.get(id);
    if (!p?.nodes) return;
    const { panner, filter, gain } = p.nodes;
    const t = this._audio.ctx.currentTime;
    if (panner.positionX) {
      panner.positionX.setTargetAtTime(pos.x, t, 0.03);
      panner.positionY.setTargetAtTime(pos.y, t, 0.03);
      panner.positionZ.setTargetAtTime(pos.z, t, 0.03);
    } else panner.setPosition(pos.x, pos.y, pos.z);
    if (occluded !== p.occluded) {
      p.occluded = occluded;
      filter.frequency.setTargetAtTime(occluded ? 700 : 18000, t, 0.08);
    }
    // Past 15 m voices fade out completely by 27 m, so being apart feels lonely.
    const far = dist < 15 ? 1 : clamp01(1 - (dist - 15) / 12);
    gain.gain.setTargetAtTime(this.blocked.has(id) ? 0 : (occluded ? 0.6 : 1) * far, t, 0.08);
    p.dist = dist;
  }

  /** Mute one player for you (or unmute them). Their copied voice goes quiet too. */
  setPeerBlocked(id, on) {
    if (on) this.blocked.add(id); else this.blocked.delete(id);
    const p = this.peers.get(id);
    if (p?.nodes && on) p.nodes.gain.gain.setTargetAtTime(0, this._audio.ctx.currentTime, 0.02);
  }

  /** Silence a player who isn't in the same place as you (another level, or loading), or who's dead when you aren't. */
  setPeerAudible(id, on) {
    const p = this.peers.get(id);
    if (p?.nodes && !on) p.nodes.gain.gain.setTargetAtTime(0, this._audio.ctx.currentTime, 0.05);
  }

  update(dt) {
    const k = Math.min(1, dt * 12);
    const measure = (analyser, into = this._tmp) => {
      const d = into.subarray(0, Math.min(into.length, analyser.fftSize));
      analyser.getFloatTimeDomainData(d);
      let s = 0;
      for (let i = Math.max(0, d.length - 512); i < d.length; i++) s += d[i] * d[i]; // (the latest of it)
      return clamp01((Math.sqrt(s / Math.min(512, d.length)) - 0.008) * 9);
    };
    const mine = this.local.nodes && !this.muted ? this.local.nodes.analyser : null;
    this.local.level += ((mine ? measure(mine, this._long) : 0) - this.local.level) * k;
    this.tone.hear(mine ? this._long : null, this._audio?.ctx.sampleRate, dt);
    for (const p of this.peers.values()) {
      if (p.nodes) p.level += (measure(p.nodes.analyser) - p.level) * k;
    }
  }

  localLevel() { return this.local.level; }
  /** All there is to see of your own voice in your eyes: {level, mood, strength, tone}. */
  localVoice() { return { level: this.local.level, ...this.tone.now }; }
  level(id) { return this.peers.get(id)?.level || 0; }

  // ---------- mimicry ----------

  _clips(id) { return (id === 'self' ? this.local : this.peers.get(id))?.clips ?? []; }
  clipCount(id) { return this._clips(id).length; }

  /**
   * Play one of our clips of a player from somewhere in the world.
   * @param {string} id  peer id, or 'self' for your own voice
   * @param {{x,y,z}} pos
   * @param {object} opts {pick: 0..1 which clip, rate: playback speed, occluded}
   */
  playMimic(id, pos, { pick = Math.random(), rate = 0.94, occluded = false } = {}) {
    const a = this._audio;
    const clips = !a || this.blocked.has(id) ? [] : this._clips(id).filter(({ at }) => a.ctx.currentTime - at > AGED);
    if (!clips.length) return false;
    const c = a.ctx;
    const src = c.createBufferSource();
    src.buffer = clips[Math.floor(pick * clips.length) % clips.length].buf;
    src.playbackRate.value = rate; // a little slow: almost right
    // The same way in as a real voice (so just as loud), a little duller even in the open.
    const chain = makeVoiceChain(c, this._bus);
    chain.filter.frequency.value = occluded ? 650 : 3200;
    chain.gain.gain.value = occluded ? 0.75 : 1;
    const { panner } = chain;
    if (panner.positionX) { panner.positionX.value = pos.x; panner.positionY.value = pos.y; panner.positionZ.value = pos.z; }
    else panner.setPosition(pos.x, pos.y, pos.z);
    src.connect(chain.input);
    src.start();
    src.onended = () => disconnectAll(chain);
    return true;
  }
}
