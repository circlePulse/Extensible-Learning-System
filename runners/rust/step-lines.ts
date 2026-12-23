// The line that a step points at has to be where it happens. What a run can confirm by itself, such as the line of a lock
// or of a wait, is compared elsewhere. Here is the rest: the line must lie where that lane, or that stage, is at work then.
import type { Chart as Flow, Scene } from "../../diagrams/flow/diagram.ts";
import type { Chart as Timeline } from "../../diagrams/timeline/diagram.ts";
import { outline, tokens } from "./outline.ts";

type Range = [number, number];
const inside = (line: number, [from, to]: Range) => from <= line && line <= to, words = ([from, to]: Range) => from === to ? `line ${from}` : `lines ${from} to ${to}`;

export function timelineLines({ chart }: { chart: Timeline }, program?: string): string[] {
  if (!program) return [];
  const callables = outline(program).callables, wrong: string[] = [], sure = (e: Timeline["events"][number]) => !!e.line && ["start", "wait", "yield", "take", "send", "receive"].includes(e.does);
  if (chart.groups.length > 1) return []; // several runs, of several programs
  // the code of a lane: the closure that starts with it, or else the whole function around its lines
  const code = (who: string, line: number): Range | undefined => {
    const from = chart.events.find(e => e.does === "start" && e.lane === who)?.line, c = callables.find(c => c.closure && c.line === from) ?? callables.find(c => !c.closure && inside(line, [c.line, c.close]));
    return c && [c.line, c.close];
  };
  for (const [i, e] of chart.events.entries()) {
    if (!e.line || sure(e)) continue;
    const who = e.does === "drop" ? e.by : e.does === "wake" ? undefined : e.lane;
    if (!who) continue;
    // a lane starts others in its own code, so that is where it is as well
    const own = (x: Timeline["events"][number]) => sure(x) && (x.does === "start" ? x.by === who : x.lane === who);
    const before = chart.events.slice(0, i).findLast(own)?.line, after = chart.events.slice(i + 1).find(own)?.line, body = code(who, before ?? after ?? e.line);
    if (!body) { wrong.push(`"${e.lane}" does something at ${e.at} on line ${e.line}, which is in no function`); continue; }
    const from = before ?? body[0], to = after ?? body[1], range: Range = from <= to && inside(from, body) && inside(to, body) ? [from, to] : body; // in a loop it can go back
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
      else if (loops(from, to)) many.push([from, to]);
      else many.push([Math.max(from, last.get(p.id) ?? 0), sent && inside(sent, [from, to]) ? sent : to]);
    }
    if (!many.some(r => inside(s.line!, r))) wrong.push(`step ${i + 1} points at line ${s.line}, but what happens in it is on ${[...new Set(many.map(words))].join(" or ")}`);
    for (const p of known) if (inside(s.line, block(code, p.line!))) last.set(p.id, s.line);
  }
  return wrong;
}
