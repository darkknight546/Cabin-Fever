// Smoothing for things that arrive over the network a few times a second (other players'
// heads and hands, creatures, thrown boards). We draw them slightly in the past, between the
// two updates either side of that moment, so they glide instead of jumping.
// Plain logic on {x,y,z} / {x,y,z,w} objects, no three.js.

/**
 * Works out how a sender's clock lines up with ours. Each message carries the sender's
 * time; the smallest (arrival - sent) seen recently is our best guess at the offset
 * (it's the message that was delayed least).
 */
export class ClockSync {
  constructor(windowMs = 4000) {
    this.windowMs = windowMs;
    this.samples = []; // [localT, offset]
    this.offset = null;
  }

  note(senderT, localT) {
    const off = localT - senderT;
    this.samples.push([localT, off]);
    while (this.samples.length && this.samples[0][0] < localT - this.windowMs) this.samples.shift();
    let best = Infinity;
    for (const s of this.samples) if (s[1] < best) best = s[1];
    // Move gently so a single odd sample doesn't make everything jump.
    this.offset = this.offset === null || Math.abs(best - this.offset) > 500 ? best : this.offset + (best - this.offset) * 0.1;
    return this.offset;
  }

  /** Sender time -> our time. */
  toLocal(senderT) { return senderT + (this.offset ?? 0); }
}

/** Time-ordered samples; finds the pair either side of a moment. */
export class SampleBuffer {
  constructor(max = 40) {
    this.max = max;
    this.items = []; // [{t, v}] sorted by t
  }

  push(t, v) {
    const a = this.items;
    if (a.length && t <= a[a.length - 1].t) {
      // Out of order (or a repeat): slot it in, skip exact repeats.
      let i = a.length - 1;
      while (i >= 0 && a[i].t > t) i--;
      if (i >= 0 && a[i].t === t) return;
      a.splice(i + 1, 0, { t, v });
    } else a.push({ t, v });
    if (a.length > this.max) a.splice(0, a.length - this.max);
  }

  get latest() { return this.items[this.items.length - 1]?.v ?? null; }
  get latestTime() { return this.items[this.items.length - 1]?.t ?? -Infinity; }
  clear() { this.items.length = 0; }

  /**
   * The samples either side of time t, how far between them (0..1), and how long that gap is.
   * Before the first sample: the first. After the last: the last (no guessing ahead).
   */
  bracket(t) {
    const a = this.items;
    if (!a.length) return null;
    if (t <= a[0].t) return { a: a[0].v, b: a[0].v, k: 0, gap: 0 };
    const last = a[a.length - 1];
    if (t >= last.t) return { a: last.v, b: last.v, k: 0, gap: 0 };
    let i = a.length - 2;
    while (i > 0 && a[i].t > t) i--;
    const s0 = a[i], s1 = a[i + 1];
    return { a: s0.v, b: s1.v, k: (t - s0.t) / Math.max(1e-6, s1.t - s0.t), gap: s1.t - s0.t };
  }
}

export const lerp = (a, b, k) => a + (b - a) * k;

export function lerpV(a, b, k, out = {}) {
  out.x = lerp(a.x, b.x, k); out.y = lerp(a.y, b.y, k); out.z = lerp(a.z, b.z, k);
  return out;
}

/** Spherical blend of two unit quaternions. */
export function slerpQ(a, b, k, out = {}) {
  let bx = b.x, by = b.y, bz = b.z, bw = b.w;
  let cos = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; } // shortest way round
  let ka, kb;
  if (cos > 0.9995) { ka = 1 - k; kb = k; } // nearly the same: plain blend is fine
  else {
    const th = Math.acos(cos), s = Math.sin(th);
    ka = Math.sin((1 - k) * th) / s; kb = Math.sin(k * th) / s;
  }
  out.x = a.x * ka + bx * kb; out.y = a.y * ka + by * kb; out.z = a.z * ka + bz * kb; out.w = a.w * ka + bw * kb;
  const n = Math.hypot(out.x, out.y, out.z, out.w) || 1;
  out.x /= n; out.y /= n; out.z /= n; out.w /= n;
  return out;
}

/** Blend two angles (radians) the short way round. */
export function lerpAngle(a, b, k) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}
