// Ghost recording/playback of the best run (compact Int16 encoding).
const RATE = 10; // samples per second
const FIELDS = 7; // x, y, z, yaw, pitch, lean, crank

export class GhostRecorder {
  constructor(origin) {
    this.origin = origin;
    this.data = [];
    this.t = 0;
    this.next = 0;
  }
  sample(t, s) {
    while (t >= this.next) {
      this.data.push(s.x - this.origin.x, s.y - this.origin.y, s.z - this.origin.z, s.yaw, s.pitch, s.lean, s.crank);
      this.next += 1 / RATE;
    }
  }
  encode() {
    const n = this.data.length / FIELDS;
    const arr = new Int16Array(n * FIELDS);
    for (let i = 0; i < n; i++) {
      const o = i * FIELDS;
      arr[o] = clamp16(this.data[o] * 10);
      arr[o + 1] = clamp16(this.data[o + 1] * 10);
      arr[o + 2] = clamp16(this.data[o + 2] * 10);
      arr[o + 3] = clamp16(wrap(this.data[o + 3]) * 10000);
      arr[o + 4] = clamp16(this.data[o + 4] * 10000);
      arr[o + 5] = clamp16(this.data[o + 5] * 10000);
      arr[o + 6] = clamp16(wrap(this.data[o + 6]) * 10000);
    }
    const bytes = new Uint8Array(arr.buffer);
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
}

export class GhostPlayer {
  constructor(encoded, origin) {
    this.origin = origin;
    this.ok = false;
    try {
      const s = atob(encoded);
      const bytes = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
      this.arr = new Int16Array(bytes.buffer);
      this.n = Math.floor(this.arr.length / FIELDS);
      this.ok = this.n > 2;
    } catch (e) {
      this.ok = false;
    }
  }
  get duration() {
    return this.ok ? (this.n - 1) / RATE : 0;
  }
  at(t, out) {
    if (!this.ok) return null;
    const f = Math.min(Math.max(t * RATE, 0), this.n - 1.001);
    const i = Math.floor(f), k = f - i;
    const A = this.arr, a = i * FIELDS, b = (i + 1) * FIELDS;
    const L = (o, sc) => (A[a + o] + (A[b + o] - A[a + o]) * k) / sc;
    const LA = (o) => {
      let d = A[b + o] - A[a + o];
      if (d > 31415) d -= 62832;
      if (d < -31415) d += 62832;
      return (A[a + o] + d * k) / 10000;
    };
    out.x = L(0, 10) + this.origin.x;
    out.y = L(1, 10) + this.origin.y;
    out.z = L(2, 10) + this.origin.z;
    out.yaw = LA(3);
    out.pitch = L(4, 10000);
    out.lean = L(5, 10000);
    out.crank = LA(6);
    out.done = t * RATE >= this.n - 1;
    return out;
  }
}

function clamp16(v) {
  return Math.max(-32767, Math.min(32767, Math.round(v)));
}
function wrap(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
