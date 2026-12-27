// Cables that behave like cables. The ends travel to where they are plugged in, and the middle hangs from them on a
// spring, so it lags behind, swings and settles. Every diagram and the navigation draw their cables with this.
export type Point = [number, number];
export type End = { a: Point; b: Point };
export type Wanted = End & { key: string; side?: boolean; slack?: number; lane?: number; flip?: boolean; out?: number; was?: End }; // side: runs down the left edge instead of hanging. flip: a side cable that is plugged in from the right, and so runs down the right edge. slack: how low it hangs, 1 as a rule. lane: where a long cable runs up or down, when it must keep clear of something. out: how far it first goes to the right, clear of what is below its beginning
export type Rope<T extends Wanted> = T & { m: Point; v: Point; start: End; since: number; leaving: boolean; fade: number };

export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const TRAVEL = 560, LEAVE = 420, STIFF = 190, DAMP = 9.5;
const ease = (q: number) => q < .5 ? 4 * q ** 3 : 1 - (2 - 2 * q) ** 3 / 2;

function rest({ a, b, side, lane, flip, out, slack = 1 }: Wanted): Point {
  const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
  if (flip) return [lane ?? Math.max(a[0], b[0]) + 18 + Math.min(16, dy * .07), (a[1] + b[1]) / 2];
  if (side) return [lane ?? Math.min(a[0], b[0]) - 18 - Math.min(16, dy * .07), (a[1] + b[1]) / 2];
  if (out !== undefined) return [(a[0] + out + b[0]) / 2, (a[1] + b[1]) / 2 + 6];
  if (lane !== undefined) return [lane, (a[1] + b[1]) / 2];
  return [(a[0] + b[0]) / 2 + (b[1] < a[1] ? 1 : -1) * Math.min(16, dy * .1), (a[1] + b[1]) / 2 + slack * (20 + dx * .13 + Math.min(18, dy * .1))];
}
// lifts a travelling end off the straight line, the way a hand would
function travel(from: Point, to: Point, q: number): Point {
  const e = ease(q), far = Math.hypot(to[0] - from[0], to[1] - from[1]), lift = Math.sin(Math.PI * q) * Math.min(30, far * .3);
  return [from[0] + (to[0] - from[0]) * e + lift, from[1] + (to[1] - from[1]) * e + lift * .35];
}

export function path({ a, b, m, side, lane, flip, out }: { a: Point; b: Point; m: Point; side?: boolean; lane?: number; flip?: boolean; out?: number }): string {
  // one that is plugged in from the right bends in two tight corners, and is straight in between
  if (flip) { const d = Math.sign(b[1] - a[1]) || 1, r = Math.min(22, Math.abs(b[1] - a[1]) / 2.2); return `M${a}C${m[0]},${a[1]} ${m[0]},${a[1]} ${m[0]},${a[1] + d * r}Q${m[0]},${m[1]} ${m[0]},${b[1] - d * r}C${m[0]},${b[1]} ${m[0]},${b[1]} ${b}`; }
  if (side && lane !== undefined) { // out to its lane, along it, and back in, with round corners. While an end travels, it can be on either side of the lane
    const d = Math.sign(b[1] - a[1]) || 1, r = (w: number) => Math.min(13, Math.abs(b[1] - a[1]) / 2, Math.abs(w)), p = r(m[0] - a[0]), q = r(b[0] - m[0]), s = Math.sign(m[0] - a[0]), e = Math.sign(b[0] - m[0]);
    return `M${a}H${m[0] - s * p}Q${m[0]},${a[1]} ${m[0]},${a[1] + d * p}V${b[1] - d * q}Q${m[0]},${b[1]} ${m[0] + e * q},${b[1]}H${b[0]}`;
  }
  if (side) { const h = (b[1] - a[1]) * .28; return `M${a}C${m[0]},${a[1]} ${m[0]},${m[1] - h} ${m}C${m[0]},${m[1] + h} ${b[0] - 18},${b[1]} ${b}`; }
  if (out !== undefined) {
    const x = a[0] + out - 2, e = b[0] - 6, sag = m[1] - (a[1] + b[1]) / 2;
    // the steeper it is, the rounder its corners, so that it runs in the middle between the two sides and not along the edge it came from
    const steep = Math.abs(b[1] - a[1]) / Math.max(20, e - x), w = Math.max(10, (e - x) * (.5 + .8 * Math.min(1, Math.max(0, (steep - 3) / 6))));
    return `M${a}H${x}C${x + w + m[0] - (a[0] + out + b[0]) / 2},${a[1] + sag * .4} ${e - w},${b[1] + sag} ${b}`;
  }
  const tx = lane === undefined ? (b[0] - a[0]) * .24 : 0, ty = (b[1] - a[1]) * .24;
  return `M${a}C${a[0] + tx * .12},${a[1] + Math.max(14, (m[1] - a[1]) * .7)} ${m[0] - tx},${m[1] - ty} ${m}C${m[0] + tx},${m[1] + ty} ${b[0] - Math.max(12, tx * .9)},${b[1] + 2} ${b}`;
}

export class Ropes<T extends Wanted> {
  all = $state.raw<Rope<T>[]>([]);
  #frame = 0;
  #last = 0;
  #out = 0;

  // glide: the ends travel to their new places. Without it they are there at once, as when a hand drags them.
  set(wanted: T[], glide: boolean) {
    const now = performance.now(), calm = still(), before = new Map(this.all.filter(r => !r.leaving).map(r => [r.key, r]));
    const next = wanted.map((w): Rope<T> => {
      const old = before.get(w.key), start = old ? { a: old.a, b: old.b } : w.was ?? { a: w.a, b: w.b }, moves = glide && !calm;
      const at = moves ? start : { a: w.a, b: w.b };
      return { ...w, start, since: moves ? now : -1e9, leaving: false, fade: 1, goal: { a: w.a, b: w.b }, ...at, m: old && !calm ? old.m : rest({ ...w, ...at }), v: old && !calm ? old.v : [0, 0] } as Rope<T>;
    });
    const kept = new Set(wanted.map(w => w.key));
    // One that is pulled out gets a name of its own: the same cable can be back, and pulled out again, before it is gone.
    const gone = glide && !calm ? this.all.filter(r => r.leaving || !kept.has(r.key)).map(r => r.leaving ? r : { ...r, key: `${r.key}-out${++this.#out}`, start: { a: r.a, b: r.b }, since: now, leaving: true }) : [];
    this.all = [...gone, ...next];
    if (!this.#frame) { this.#last = now; this.#frame = requestAnimationFrame(this.#step); }
  }
  stop() { cancelAnimationFrame(this.#frame); this.#frame = 0; }

  #step = (now: number) => {
    let busy = false;
    const time = Math.min(.034, Math.max(0, (now - this.#last) / 1000));
    this.#last = now;
    this.all = this.all.flatMap(r => {
      const q = Math.max(0, now - r.since) / (r.leaving ? LEAVE : TRAVEL);
      if (r.leaving) { // pulled out: both ends drop and fade
        if (q >= 1) return [];
        busy = true;
        const fall = 90 * q * q;
        return [{ ...r, a: [r.start.a[0], r.start.a[1] + fall * .5], b: [r.start.b[0] - 14 * Math.min(1, q * 4), r.start.b[1] + fall], m: [r.m[0], r.m[1] + 3.2 * q], fade: 1 - q }];
      }
      const { goal } = r as unknown as { goal: End }, a = q >= 1 ? goal.a : travel(r.start.a, goal.a, q), b = q >= 1 ? goal.b : travel(r.start.b, goal.b, q);
      const to = rest({ ...r, a, b }), m: Point = [...r.m], v: Point = [...r.v];
      for (let t = time; t > 1e-4; t -= .004) for (const i of [0, 1] as const) { const dt = Math.min(t, .004); v[i] += (STIFF * (to[i] - m[i]) - DAMP * v[i]) * dt; m[i] += v[i] * dt; }
      const settled = q >= 1 && Math.hypot(to[0] - m[0], to[1] - m[1]) < .3 && Math.hypot(...v) < 4;
      if (!settled) busy = true;
      return [{ ...r, a, b, m: settled ? to : m, v: settled ? [0, 0] : v }];
    });
    this.#frame = busy ? requestAnimationFrame(this.#step) : 0;
  };
}
