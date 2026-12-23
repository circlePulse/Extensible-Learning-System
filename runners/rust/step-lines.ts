// The line that a step points at has to be where it happens. What a run can confirm by itself, such as the line of a lock
// or of a wait, is compared elsewhere. Here is the rest: the line must lie where that lane, or that stage, is at work then.
import type { Chart as Flow, Scene } from "../../diagrams/flow/diagram.ts";
import type { Chart as Timeline } from "../../diagrams/timeline/diagram.ts";
import { outline, tokens } from "./outline.ts";

type Range = [number, number];
const inside = (line: number, [from, to]: Range) => from <= line && line <= to, words = ([from, to]: Range) => from === to ? `line ${from}` : `lines ${from} to ${to}`;
const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" }, closers = new Set(Object.values(pairs));

// The words of a program with their lines, and where every bracket is closed
function read(code: string) {
  const t = tokens(code), open: number[] = [], mate = new Map<number, number>(), lines: number[] = [];
  let line = 1, at = 0;
  t.forEach((x, i) => {
    for (; at < x.at; at++) if (code[at] === "\n") line++;
    lines.push(line);
    if (x.kind !== "mark") return;
    if (pairs[x.text]) open.push(i); else if (closers.has(x.text)) { const from = open.pop(); if (from !== undefined) mate.set(from, i); }
  });
  return { t, lines, mate };
}
// All lines of the statement that is over on this line. Where a block is closed, that is only the line itself
export function statement(code: string, line: number): number[] {
  const { t, lines, mate } = read(code), back = new Map([...mate].map(([a, b]) => [b, a])), first = lines.indexOf(line);
  if (first < 0 || t[first].text === "}") return [line];
  let i = lines.lastIndexOf(line);
  if (t[i].text === ";") i--;
  while (i > 0 && !([";", "{", "}"].includes(t[i].text) && !back.has(i)) && !(t[i].text === "}" && lines[i] < line)) i = (back.get(i) ?? i) - 1;
  const from = Math.min(lines[Math.min(i + 1, t.length - 1)], line);
  return Array.from({ length: line - from + 1 }, (_, n) => from + n);
}
// The lines on which the block that is closed on this line can be left before its end. A "break" that only leaves a loop
// inside of it does not count, and neither does what a closure in it gives back
export function leavesEarly(code: string, line: number): number[] {
  const { t, lines, mate } = read(code), open = (i: number, kinds: string[]) => { while (t[i] && t[i].text !== "{" && t[i].text !== ";") i = t[i].text !== "{" && mate.has(i) ? mate.get(i)! + 1 : i + 1; return kinds.length && t[i]?.text === "{" ? i : -1; };
  const loops = t.flatMap((x, i) => ["loop", "while", "for"].includes(x.text) ? [open(i, [x.text])] : []).filter(i => i >= 0);
  // closures, functions and pieces of async code that begin inside have a "return" of their own
  const apart = t.flatMap((x, i) => x.text === "fn" || (x.text === "async" && ["{", "move"].includes(t[i + 1]?.text)) ? [open(i, ["fn"])] : x.text === "|" || x.text === "||" ? [t[i + 1]?.text === "{" ? i + 1 : -1] : []).filter(i => i >= 0);
  return [...mate].filter(([from, to]) => t[from].text === "{" && lines[to] === line).flatMap(([from, to]) => t.flatMap((x, i) => {
    if (i <= from || i >= to || !["return", "?", "break", "continue", "panic"].includes(x.text)) return [];
    const between = (starts: number[]) => starts.some(s => s > from && s < i && mate.get(s)! > i);
    return between(apart) || (["break", "continue"].includes(x.text) && !t[i + 1]?.text.startsWith("'") && between(loops)) ? [] : [lines[i]];
  }));
}

// The line on which a "while" begins, if its block is closed on this line. What its condition holds is let go when it is over
export function whileOf(code: string, line: number): number | undefined {
  const { t, lines, mate } = read(code), from = [...mate].find(([from, to]) => t[from].text === "{" && lines[to] === line)?.[0] ?? -1;
  const at = t.findLastIndex((x, i) => i < from && ["while", "{", "}", ";"].includes(x.text));
  return t[at]?.text === "while" ? lines[at] : undefined;
}

// The code that a lane goes through: where it begins, and every function that is called from there
type Code = { root: Range[]; all: Range[] };
function paths(program: string, begins: number | undefined, others: Range[] = []): Code {
  const { t, lines, mate } = read(program), { callables } = outline(program), functions = callables.filter(c => !c.closure), range = (c: { line: number; close: number }): Range => [c.line, c.close];
  const called = ([from, to]: Range) => functions.filter(f => { const name = f.name.split("::").at(-1)!; return t.some((x, i) => x.text === name && inside(lines[i], [from, to]) && t[i - 1]?.text !== "fn" && !others.some(o => inside(lines[i], o) && o[0] > from)); }).map(range);
  let root: Range[];
  if (begins === undefined) root = functions.filter(f => f.name === "main").map(range);
  else {
    // the closure, the async block or the function that is handed over in the statement that begins here
    const i = lines.indexOf(begins);
    let end = i;
    while (end < t.length && t[end].text !== ";" && !(closers.has(t[end].text) && !mate.has(end))) end = (mate.get(end) ?? end) + 1;
    const here: Range = [begins, lines[Math.min(end, t.length - 1)] ?? begins];
    const blocks = t.flatMap((x, n) => x.text === "async" && n >= i && lines[n] === begins ? [n + (t[n + 1]?.text === "move" ? 2 : 1)] : []).filter(n => t[n]?.text === "{").map((n): Range => [begins, lines[mate.get(n)!]]);
    const own = [...callables.filter(c => c.closure && c.line === begins).map(range), ...blocks];
    root = own.length ? own : called(here);
  }
  const all = [...root];
  for (const r of all) for (const f of called(r)) if (!all.some(x => x[0] === f[0] && x[1] === f[1])) all.push(f);
  return { root, all };
}
// where code that begins and ends here can be when it comes to its end: its last line, or the one with nothing but brackets after it
function endOf(program: string, [from, to]: Range, all: Range[], seen: Range[] = []): number[] {
  const { t, lines } = read(program), last = t.findLastIndex((x, i) => inside(lines[i], [from, to]) && !closers.has(x.text) && ![";", ","].includes(x.text));
  // when the last thing it does is to call one of these, that ends together with it
  const tail = seen.length > 5 ? [] : all.filter(r => !seen.includes(r) && r[0] !== from && t.some((x, i) => lines[i] === lines[last] && x.text === "fn") === false && outline(program).callables.some(c => !c.closure && c.line === r[0] && c.close === r[1] && t.some((x, i) => lines[i] === lines[last] && x.text === c.name.split("::").at(-1))));
  return [...t[last + 1]?.text === "}" && lines[last + 1] === lines[last] && lines[last] !== to ? [] : [lines[last]], to, ...tail.flatMap(r => endOf(program, r, all, [...seen, [from, to], r]))];
}

export function timelineLines({ chart }: { chart: Timeline }, program?: string): string[] {
  if (!program) return [];
  type Event = Timeline["events"][number];
  const wrong: string[] = [], sure = (e: Event) => !!e.line && ["start", "wait", "yield", "take", "send", "receive"].includes(e.does);
  if (chart.groups.length > 1) return []; // several runs, of several programs
  const begins = new Map(chart.events.flatMap(e => e.does === "start" ? [[e.lane, e.line] as const] : [])), roots = new Map([...begins].flatMap(([l, line]) => line ? [[l, paths(program, line).root] as const] : []));
  const code = new Map<string, Code>();
  const of = (who: string): Code => {
    if (!code.has(who)) {
      const begun = begins.get(who), others = [...roots].filter(([l]) => l !== who).flatMap(([, r]) => r).filter(r => r[0] !== r[1]);
      // a lane whose beginning is not in the picture can be anywhere
      code.set(who, begins.has(who) && begun === undefined ? { root: [], all: [] } : begins.has(who) || roots.size || chart.groups[0].lanes.length === 1 || /\bmain\b/i.test(who) ? paths(program, begun, others) : { root: [], all: [] });
    }
    return code.get(who)!;
  };
  const functions = outline(program).callables.map((c): Range => [c.line, c.close]);
  for (const [i, e] of chart.events.entries()) {
    if (!e.line || sure(e)) continue;
    const who = e.does === "drop" ? e.by : e.does === "wake" ? undefined : e.lane;
    if (!who) continue;
    const { root, all } = of(who), known = all.length ? all : functions, here = known.filter(r => inside(e.line!, r)).sort((a, b) => (a[1] - a[0]) - (b[1] - b[0]))[0];
    if (!here) { wrong.push(all.length ? `"${e.lane}" does something at ${e.at} on line ${e.line}, but the code of "${who}" is on ${all.map(words).join(" and ")}` : `"${e.lane}" does something at ${e.at} on line ${e.line}, which is in no function`); continue; }
    if (e.does === "end" && root.length) {
      const ends = new Set(root.flatMap(r => [...endOf(program, r, all), ...leavesEarly(program, r[1])]));
      if (!ends.has(e.line)) wrong.push(`"${e.lane}" ends at ${e.at} on line ${e.line}, but its code ends on line ${Math.max(...root.map(r => r[1]))}`);
      continue;
    }
    // between what it did before and what it does next, as long as that is in the same piece of code. A lane starts others in its own code
    const own = (x: Event) => sure(x) && (x.does === "start" ? x.by === who : x.lane === who);
    const before = chart.events.slice(0, i).findLast(own)?.line, after = chart.events.slice(i + 1).find(own)?.line;
    const from = before !== undefined && inside(before, here) ? before : here[0], to = after !== undefined && inside(after, here) ? after : here[1];
    const round = before !== undefined && before === after && looped(program, before), range: Range = from <= to && !round ? [from, to] : here; // in a loop it can go back
    if (!inside(e.line, range)) wrong.push(`"${e.lane}" does something at ${e.at} on line ${e.line}, but by then "${who}" is on ${words(range)}`);
  }
  return wrong;
}

// from the line where something begins to the end of its block
function block(code: string, line: number): Range {
  const all = tokens(code), lines = all.map(t => code.slice(0, t.at).split("\n").length);
  let i = lines.indexOf(line);
  if (i < 0) return [line, line];
  while (i < all.length && !["{", ";"].includes(all[i].text)) i++;
  for (let deep = 0; i < all.length; i++) { if (all[i].text === "{") deep++; else if (all[i].text === "}") deep--; if (deep <= 0) break; }
  return [line, lines[i] ?? line];
}
const looped = (code: string, line: number) => /^\s*('\w+:\s*)?(for|while|loop)\b/.test(code.split("\n")[line - 1] ?? "") || loopAround(code, line) !== undefined;
// the line where the innermost loop around this one begins, unless it begins here
export function loopAround(code: string, line: number): number | undefined {
  const starts = code.split("\n").flatMap((l, i) => /^\s*('\w+:\s*)?(for|while|loop)\b/.test(l) ? [i + 1] : []);
  return starts.includes(line) ? undefined : starts.findLast(s => inside(line, block(code, s)));
}

export function flowLines({ chart: c, steps }: { chart: Flow; steps: { line?: number; output?: string; scene: Scene }[] }, code?: string): string[] {
  if (!code) return [];
  const all = tokens(code), lineOf = (at: number) => code.slice(0, at).split("\n").length, wrong: string[] = [], lines = all.map(t => lineOf(t.at));
  const loops = (from: number, to: number) => all.some((t, i) => inside(lines[i], [from, to]) && ["for", "while", "loop"].includes(t.text));
  const place = (id: string) => c.places.find(p => p.id === id)!, on = (line: number) => all.filter((_, i) => lines[i] === line).map(t => t.text), next = (id: string) => c.pipes.filter(p => p[0] === id).map(p => p[1]);
  for (const p of c.places) {
    const word = /[A-Za-z_]\w*/.exec(p.name)?.[0];
    if (p.line && c.pulled && word && all.some(t => t.text === word) && !on(p.line).includes(word)) wrong.push(`"${p.id}" is on line ${p.line}, but there is no "${word}" on it`);
  }
  if (wrong.length) return wrong;
  const at = new Map<string, string>(), last = new Map<string, number>();
  // a thread is at work where it starts, and in every function that it calls
  const works = (line: number): Range[] => { const own = block(code, line); return [own, ...c.pulled ? [] : paths(code, line).all.filter(r => !(inside(r[0], own) && inside(r[1], own)))]; };
  for (const [i, s] of steps.entries()) {
    const where = new Set<string>(), many: Range[] = [];
    for (const h of s.scene.does) {
      if (h.does === "make") { at.set(h.item, h.at); where.add(h.at); }
      else if (h.does === "move") { where.add(at.get(h.item)!); where.add(h.to); at.set(h.item, h.to); }
      else if (h.does === "ask") { where.add(h.of); for (const by of h.by ? [h.by] : next(h.of)) where.add(by); }
      else if (h.does === "close") { where.add(h.at); if (c.pulled) for (const by of next(h.at)) where.add(by); }
      else where.add("item" in h ? at.get(h.item)! : h.at);
    }
    if (!s.line || where.has(undefined!)) continue; // an item that is not there is reported elsewhere
    if (!where.size) { // nothing flows, so the step is about something that the program prints
      if (s.output !== (steps[i - 1]?.output ?? "") && s.output !== undefined && !on(s.line).some(t => /print/.test(t))) wrong.push(`step ${i + 1} shows new output, but nothing is printed on line ${s.line}`);
      continue;
    }
    const known = [...where].map(place).filter(p => p.line);
    if (c.pulled ? known.length < where.size : !known.some(p => p.role === "source") || [...where].some(id => place(id).role === "end")) continue; // it has no line of its own
    // the last place works in the lines of its loop, and a sender anywhere in its thread, from its last line to where it sends
    const made = s.scene.does.flatMap(h => h.does === "make" ? h.item : []), sent = steps.slice(i).find(x => x.scene.does.some(h => h.does === "move" && made.includes(h.item)))?.line;
    for (const p of known) {
      const [from, to] = block(code, p.line!);
      if (c.pulled) many.push(p.role === "end" && s.scene.does.some(h => h.does === "move" && h.to === p.id) ? [from, to] : [from, from]);
      else for (const r of works(p.line!)) many.push(loops(...r) ? r : [inside(last.get(p.id) ?? 0, r) ? last.get(p.id)! : r[0], sent && inside(sent, r) ? sent : r[1]]);
    }
    if (!many.some(r => inside(s.line!, r))) wrong.push(`step ${i + 1} points at line ${s.line}, but what happens in it is on ${[...new Set(many.map(words))].join(" or ")}`);
    for (const p of known) if (works(p.line!).some(r => inside(s.line!, r))) last.set(p.id, s.line);
  }
  return wrong;
}
