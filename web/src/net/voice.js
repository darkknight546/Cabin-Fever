// Proximity voice chat, and the recordings the creature uses to mimic players.
//
// - Your microphone goes straight to the other players (see transport-p2p.js).
// - Each player's voice plays from their character's head, through the same 3D audio as the
//   game's sounds: it fades with distance, comes from the right direction, and sounds
//   muffled through the cabin walls.
// - Every headset keeps a handful of short clips of what each player said (in memory only,
//   never uploaded or saved). When the host says "the creature copies Sam from over there",
//   each headset plays one of its clips of Sam from that spot.
// - Voice levels (0..1) drive the avatars' eyes.
//
// The microphone only works on the game's own website: Claude artifact pages block it.

const RECORDER_JS = `
// Cuts a voice into utterances: starts when someone speaks, ends after a short silence.
class ClipRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.max = Math.floor(sampleRate * 4);   // longest clip: 4 s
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
const clamp01 = (v) => Math.min(1, Math.max(0, v));

export class Voice {
  /** @param {() => ({ctx: AudioContext, master: AudioNode}|null)} getAudio  the game's audio, once unlocked */
  constructor(getAudio) {
    this.getAudio = getAudio;
    this.state = 'off'; // off | asking | on | blocked | unsupported
    this.muted = false;
    this.mic = null;
    this.onMic = null;   // called with the mic stream once we have it
    this.peers = new Map(); // id -> {stream, el, nodes, level, clips, occluded}
    this.blocked = new Set(); // players you've muted: you don't hear them at all
    this.local = { level: 0, nodes: null, clips: [] };
    this._audio = null;
    this._recorderReady = null;
    this._tmp = new Float32Array(1024);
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

  // ---------- audio graph ----------

  _ensureAudio() {
    if (this._audio) return this._audio;
    const a = this.getAudio();
    if (!a?.ctx) return null;
    this._audio = a;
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
    analyser.fftSize = 512;
    src.connect(analyser); // measured, never played back to you
    this.local.nodes = { src, analyser };
    this._recorder((buf) => this._keepClip(this.local.clips, buf)).then((rec) => {
      if (rec) { src.connect(rec); this.local.nodes.rec = rec; }
    });
  }

  addPeer(id, stream) {
    this.removePeer(id);
    // Chrome only feeds a remote WebRTC stream into Web Audio while a media element plays it.
    let el = null;
    if (typeof Audio !== 'undefined') {
      el = new Audio();
      el.muted = true;
      el.srcObject = stream;
      el.play?.().catch(() => {});
    }
    const p = { stream, el, nodes: null, level: 0, clips: this.peers.get(id)?.clips || [], occluded: false, dist: 0 };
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
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 18000;
    const gain = c.createGain();
    const panner = c.createPanner();
    Object.assign(panner, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 1.5, rolloffFactor: 1.3, maxDistance: 60 });
    src.connect(analyser);
    src.connect(filter).connect(gain).connect(panner).connect(a.master);
    p.nodes = { src, analyser, filter, gain, panner };
    this._recorder((buf) => this._keepClip(p.clips, buf)).then((rec) => {
      if (rec && p.nodes) { src.connect(rec); p.nodes.rec = rec; }
    });
  }

  removePeer(id) {
    const p = this.peers.get(id);
    if (!p) return;
    try { p.el?.pause(); if (p.el) p.el.srcObject = null; } catch { /* already gone */ }
    if (p.nodes) for (const n of Object.values(p.nodes)) { try { n.disconnect(); } catch { /* fine */ } }
    p.nodes = null;
    this.peers.delete(id);
  }

  _keepClip(list, buf) {
    list.unshift(buf);
    if (list.length > MAX_CLIPS) list.length = MAX_CLIPS;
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

  /** Silence a player who isn't in the same place as you (another level, or loading). */
  setPeerAudible(id, on) {
    const p = this.peers.get(id);
    if (p?.nodes && !on) p.nodes.gain.gain.setTargetAtTime(0, this._audio.ctx.currentTime, 0.05);
  }

  update(dt) {
    const k = Math.min(1, dt * 12);
    const measure = (analyser) => {
      const n = Math.min(this._tmp.length, analyser.fftSize);
      const d = this._tmp.subarray(0, n);
      analyser.getFloatTimeDomainData(d);
      let s = 0;
      for (let i = 0; i < n; i++) s += d[i] * d[i];
      return clamp01((Math.sqrt(s / n) - 0.008) * 9);
    };
    if (this.local.nodes && !this.muted) this.local.level += (measure(this.local.nodes.analyser) - this.local.level) * k;
    else this.local.level += (0 - this.local.level) * k;
    for (const p of this.peers.values()) {
      if (p.nodes) p.level += (measure(p.nodes.analyser) - p.level) * k;
    }
  }

  localLevel() { return this.local.level; }
  level(id) { return this.peers.get(id)?.level || 0; }

  // ---------- mimicry ----------

  clipCount(id) { return (id === 'self' ? this.local.clips : this.peers.get(id)?.clips)?.length || 0; }

  /**
   * Play one of our clips of a player from somewhere in the world.
   * @param {string} id  peer id, or 'self' for your own voice
   * @param {{x,y,z}} pos
   * @param {object} opts {pick: 0..1 which clip, rate: playback speed, occluded}
   */
  playMimic(id, pos, { pick = Math.random(), rate = 0.94, occluded = false } = {}) {
    const a = this._audio;
    const clips = id === 'self' ? this.local.clips : this.peers.get(id)?.clips;
    if (!a || !clips?.length || this.blocked.has(id)) return false;
    const c = a.ctx;
    const src = c.createBufferSource();
    src.buffer = clips[Math.floor(pick * clips.length) % clips.length];
    src.playbackRate.value = rate; // a little slow: almost right
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = occluded ? 650 : 3200;
    const gain = c.createGain();
    gain.gain.value = occluded ? 0.75 : 1;
    const panner = c.createPanner();
    Object.assign(panner, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 1.8, rolloffFactor: 1.1, maxDistance: 60 });
    if (panner.positionX) { panner.positionX.value = pos.x; panner.positionY.value = pos.y; panner.positionZ.value = pos.z; }
    else panner.setPosition(pos.x, pos.y, pos.z);
    src.connect(filter).connect(gain).connect(panner).connect(a.master);
    src.start();
    src.onended = () => { try { panner.disconnect(); } catch { /* fine */ } };
    return true;
  }
}
