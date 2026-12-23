// What comes out of a watched run, and the ways to compare it with a picture: who printed what, when everything could have
// happened, and what was sent. The words for it are written by watch-threads.rs, watch-tasks.rs and watch-flow.rs.

// Text that one lane prints without a break. "after" and "before" are its last and its next deed, counted from 1. In between
// it can appear at any moment, because the others go on meanwhile. "needs" are pieces that have to be there first
export type Piece = { id: number; who: string; after: number; before: number; needs: number[]; text: string };
export type Heard = {
  word?: string; text: string; pieces: Piece[];
  times: { at: number; arrived: number }[]; // when each deed could have happened, and when its lane was there
  slept: Map<number, number>; lines: Map<number, number>; said: Map<number, string>; // by the number of the deed
  closed: { who: string; at: number }[]; more: { who: string; what: string; at: number }[]; unseen: string[]; ended?: number;
};

export function heard(stdout: string, plan: { who: string }[] = []): Heard {
  const h: Heard = { text: "", pieces: [], times: [], slept: new Map(), lines: new Map(), said: new Map(), closed: [], more: [], unseen: [] };
  let current: Piece | undefined;
  const finish = (who: string | undefined, before: number) => { for (const p of h.pieces) if (p.who === who && p.before === Infinity) p.before = before; };
  for (const part of stdout.split("\u0001")) {
    const at = part.indexOf("\u0002"), mark = at < 0 ? "" : part.slice(0, at), kind = mark[0], [a, b, c, d] = mark.slice(1).split("|");
    if (/^\d/.test(mark)) { const [n, time, arrived] = mark.split("|").map(Number); finish(plan[n - 1]?.who, n); h.times.push({ at: time, arrived }); }
    else if (kind === ">") h.pieces.push(current = { id: +a, who: b, after: +c, before: Infinity, needs: d ? d.split(",").map(Number) : [], text: "" });
    else if (kind === "%") h.slept.set(+a, +b);
    else if (kind === "@") h.lines.set(+a, +b);
    else if (kind === "=") h.said.set(+a, mark.slice(a.length + 2));
    else if (kind === "~") h.closed.push({ who: a, at: +b });
    else if (kind === "+") h.more.push({ who: a, what: b, at: +c });
    else if (kind === "?") h.unseen.push(mark.slice(1));
    else if (kind === "-") h.ended = +a;
    else if (mark) { h.word = mark.split(" ")[0]; h.text = mark.slice(h.word.length + 1); }
    const printed = part.slice(at + 1);
    if (printed) { if (!current) h.pieces.push(current = { id: 0, who: "", after: 0, before: Infinity, needs: [], text: "" }); current.text += printed; }
  }
  return h;
}

// What is on the screen at each step. "done" = how many deeds the picture has shown by then
export function screens(steps: { output?: string; done: number }[], pieces: Piece[]): string[] {
  if (steps.every(s => s.output === undefined)) return [];
  const byId = new Map(pieces.map(p => [p.id, p])), first = (a: Piece, b: Piece, seen = new Set<Piece>()): boolean => b.needs.some(n => { const x = byId.get(n); return !!x && !seen.has(x) && (seen.add(x), x === a || first(a, x, seen)); });
  const all = pieces.filter(p => p.text).map(p => ({ ...p, lines: p.text.match(/[^\n]*\n|[^\n]+$/g)!, piece: p })), needs = all.map(b => all.flatMap((a, i) => a !== b && (a.before <= b.after || first(a.piece, b.piece)) ? [i] : []));
  let states: { shown: number[]; text: string }[] = [{ shown: all.map(() => 0), text: "" }];
  for (const [i, { output = "", done }] of steps.entries()) {
    const want = output.trimEnd(), next: typeof states = [], seen = new Set<string>(), left = [...states];
    while (left.length && seen.size < 50_000) {
      const x = left.pop()!, key = x.shown.join();
      if (seen.has(key)) continue;
      seen.add(key);
      if (x.text.trimEnd() === want && all.every((p, k) => p.before > done || x.shown[k] === p.lines.length)) next.push(x);
      for (const [k, p] of all.entries()) {
        if (p.after > done || x.shown[k] === p.lines.length || needs[k].some(n => x.shown[n] < all[n].lines.length)) continue;
        const text = x.text + p.lines[x.shown[k]];
        if (want.startsWith(text) || want === text.trimEnd()) left.push({ shown: x.shown.with(k, x.shown[k] + 1), text });
      }
    }
    if (!next.length) return [`step ${i + 1} shows the output ${JSON.stringify(want)}, but by then the program has printed ${JSON.stringify(all.filter(p => p.before <= done || p.after <= done && p.after > 0).map(p => p.text).join("").trimEnd())}`];
    states = next;
  }
  return [];
}

// Things can't happen in this order when one of them is due clearly earlier than another that the picture shows before it.
// "late" is for something that may well be shown too early, but not too late
export function order(list: { told: string; at: number; late?: true; slept?: boolean }[]): string[] {
  let last: typeof list[number] | undefined, woke: typeof last;
  for (const x of list) {
    // two that have slept are only as close together as their times say
    const by = last && x.at < last.at - close ? last : x.slept && woke && x.at < woke.at ? woke : undefined;
    if (by) return [`in the picture, ${by.told} before ${x.told}, but in the program that comes ${by.at - x.at} ms later`];
    if (x.slept && !(woke && woke.at > x.at)) woke = x;
    if (!x.late && (!last || x.at > last.at)) last = x;
  }
  return [];
}
export const close = 5; // ms. What is closer together than this can happen in any order

// How many milliseconds one unit of a clock has
export function unit(clock?: string): number | undefined {
  const word = clock?.trim().toLowerCase();
  return [[/^(µs|us|microseconds?)$/, 0.001], [/^(ms|milliseconds?)$/, 1], [/^(s|secs?|seconds?)$/, 1000], [/^(min|mins|minutes?)$/, 60_000], [/^(h|hours?)$/, 3_600_000]].find(([like]) => word && (like as RegExp).test(word))?.[1] as number | undefined;
}
// A length of time in words, such as "300 ms"
export function duration(text = ""): { ms: number; alone: boolean } | undefined {
  const found = /(\d+(?:[.,]\d+)*)\s*([a-zµ]+)\b/i.exec(text), one = unit(found?.[2]), number = found?.[1].replace(/,(?=\d{3}(?!\d))/g, "").replace(",", "."); // 1,050 and 1.5
  return found && one ? { ms: Number(number) * one, alone: found[0] === text.trim() } : undefined;
}

// Whether a picture shows a value as the program has it. Quotes and the space beside a sign don't matter. Of a type with
// fields, the names may be left out, but not the name of one of several kinds, such as Some or the variants of an enum
export function same(shown: string, real: string, kinds = new Set<string>()): boolean {
  const plain = (s: string) => s.replace(/\\(["'\\])/g, "$1").replace(/["&]|(?<!\p{L})'|'(?!\p{L})/gu, "").replace(/\s+/g, " ").replace(/ ?([^\p{L}\p{N}\s_]) ?/gu, "$1").trim(), a = plain(shown), b = plain(real);
  if (a === b || a === b.replace(/(?<![\w.])(\d+)\.0(?![\w.])/g, "$1")) return true;
  if (!/^[A-Z]\w* ?[({]/.test(real)) return false;
  const words = (s: string) => s.match(/[\p{L}\p{N}_.-]+:?|[^\s\p{L}\p{N}(){}[\],]/gu) ?? [], has = words(a), all = words(b), bare = (w = "") => w.toLowerCase().replace(/:$/, "");
  let i = 0;
  for (const [n, w] of all.entries()) {
    const name = !n || w.endsWith(":"); // only for names, small letters are as good as capitals
    if (has[i] === w || (name && has[i] && bare(has[i]) === bare(w))) i++;
    else if (!name || ["Some", "Ok", "Err", ...kinds].includes(w)) return false; // a value is missing
  }
  return i === has.length;
}
export const kindsIn = (shapes: { variants: { name?: string }[] }[]) => new Set(shapes.flatMap(s => s.variants.flatMap(v => v.name ?? [])));
