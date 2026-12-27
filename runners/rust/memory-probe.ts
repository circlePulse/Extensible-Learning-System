// Runs a changed copy of a program that writes down, after every statement, what is in memory. First the compiler is
// asked which variables can be looked at in each place: looking may never change what the program means. Every place is
// tried in a copy of its own, because the compiler reports the use of a lost value only once.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Diagnostic, RunReport } from "../../engine/types.ts";
import { namesAt, outline, type Gap, type Outline, type Shape } from "./outline.ts";

export type Holds =
  | { k: "n"; v: string }
  | { k: "?" }
  | { k: "p"; how: "owns" | "shared" | "exclusive" | "weak" | "raw"; to: number; len: number; unit: number; cap?: number; text?: string; items?: Holds[]; counts?: { strong: number; weak: number }; vtable?: number }
  | { k: "a"; unit: number; items: Holds[] }
  | { k: "s"; name: string; variant?: string; parts: Part[] };
export type Part = { name: string; at: number; type: string; holds: Holds };
export type Entry = { id: number; name: string; at: number; size: number; type: string; state: "live" | "part" | "moved" | "spent" | "unset" | "ended"; parts: string[]; holds: Holds | null };
export type LiveFrame = { id: number; thread: number; callable: number; gap: number; slots: Entry[] };
export type Moment = { at: "gap" | "end" | "over" | "panic"; gap?: Watched; line: number; output: string[]; blocks: ["+" | "-" | ">", number, number, number][]; frames: LiveFrame[] };
export type Watched = Gap & { index: number; covers: number[]; before: number[]; states: Map<string, State> };
export type Recording = { outline: Outline; places: Map<number, Watched>; moments: Moment[]; report: RunReport };
type State = { is: "live" | "lent" | "moved" | "spent" | "unset" | "part"; parts?: string[] };
export type Tools = { compile(code: string): Promise<Pick<RunReport, "state" | "diagnostics" | "problem">>; run(code: string): Promise<RunReport> };

const runtime = readFileSync(join(import.meta.dirname, "memory-probe.rs"), "utf8"), first = 10; // gaps are counted from here
const LENT = new Set(["E0499", "E0502", "E0503", "E0505", "E0506"]), FLOW = new Set([...LENT, "E0381", "E0382", "E0373", "E0384", "E0507", "E0509", "E0515", "E0521", "E0594", "E0596", "E0597", "E0713", "E0716"]);
const ways = ["see", "thin", "blind"] as const, partWays = ["part", "thin", "blind"] as const; // from knowing all about a type to knowing nothing

type Piece = { at: number; text: string; for?: Target };
type Target = { gap?: number; name?: string; part?: string; shape?: Shape; field?: string };

// Puts the pieces into the text and remembers where each one landed
function weave(code: string, pieces: Piece[], offset = 0) {
  const landed: { from: number; to: number; piece: Piece }[] = [], sorted = pieces.map((p, i) => ({ p, i })).sort((a, b) => a.p.at - b.p.at || a.i - b.i).map(x => x.p);
  let text = "", last = 0;
  for (const p of sorted) { text += code.slice(last, p.at); landed.push({ from: offset + text.length, to: offset + text.length + p.text.length, piece: p }); text += p.text; last = p.at; }
  return { text: text + code.slice(last), landed };
}
// The compiler counts lines and characters, this counts places in the text
function finder(text: string) {
  const lines = text.split("\n"), starts: number[] = [];
  let at = 0;
  for (const l of lines) { starts.push(at); at += l.length + 1; }
  return (line: number, column: number) => (starts[line - 1] ?? 0) + [...lines[line - 1] ?? ""].slice(0, column - 1).join("").length;
}

export class CannotWatch extends Error {}

export async function record(code: string, tools: Tools): Promise<Recording> {
  const o = outline(code), report = (r: Pick<RunReport, "problem" | "diagnostics">) => { if (r.problem) throw new Error(`${r.problem.title}. ${r.problem.detail}`); return r.diagnostics.filter(d => d.level === "error"); };
  if (!o.main) throw new CannotWatch("the program has no main function");
  if (/global_allocator|#!\[no_std\]/.test(code)) throw new CannotWatch("the program manages memory itself");
  const open = new Map(o.gaps.map((gap, i) => [i, gap] as const).filter(([, g]) => !g.block.callable.fixed));
  const level = new Map<string, number>(), key = (gap: number, name: string) => `${gap} ${name}`; // which of the ways works for a variable
  const states = new Map([...open.keys()].map(g => [g, new Map<string, State>()]));
  const lookers = new Map(o.shapes.map(s => [s, s.variants.map(v => v.fields.map(() => 0))]));
  let asked = new Map<number, string[]>(); // fields to try, at places where a value has lost a part

  const saw = (g: number, name: string) => {
    const state = states.get(g)!.get(name)?.is ?? "live", how = level.get(key(g, name)) ?? 0;
    if (state === "live") return how < 3 ? `__els_g.${ways[how]}("${name}", &raw const ${name}); ` : "";
    return `__els_g.stands("${name}", "${state}"); ${(states.get(g)!.get(name)!.parts ?? []).map(p => `__els_g.without("${name}", "${p}"); `).join("")}`;
  };
  function around(g: number): Piece[] {
    const gap = open.get(g)!, line = (text: string, target: Target = {}): Piece => ({ at: gap.tail?.to ?? gap.at, text, for: { gap: g, ...target } }), names = namesAt(gap);
    return [
      ...gap.tail ? [{ at: gap.tail.from, text: "match (", for: { gap: g } }, line(") { __els_r => { ")] : [],
      ...gap.opens ? [line(` let __els_f = crate::__els::enter(${o.callables.indexOf(gap.block.callable)}, ${gap.block.callable.close});`)] : [],
      line(` let mut __els_g = crate::__els::gap(${g + first}); `),
      ...names.toReversed().map(name => line(saw(g, name), { name })),
      ...(asked.get(g) ?? []).map(k => { const [name, part] = k.split("."); return line(`let _ = &raw const ${name}.${part}; `, { name, part }); }),
      line("__els_g.done(); "),
      ...gap.tail ? [line("__els_r } }")] : [],
    ];
  }
  // how to look into the program's own types
  function impls(): Piece[] {
    return [...lookers].flatMap(([s, levels]) => {
      const generics = s.types.length || s.generics ? `<${s.generics.replace(/=[^,]*/g, "")}>` : "", where = [s.where.replace(/^where\s*/, "").replace(/,\s*$/, ""), ...s.types.map(t => `${t}: crate::__els::Look`)].filter(Boolean).join(", "), at = (text: string, field?: string): Piece => ({ at: s.after, text, for: { shape: s, field } });
      const pieces = [at(` #[allow(warnings)] impl${generics} crate::__els::Look for ${s.name}${s.args ? `<${s.args}>` : ""} ${where ? `where ${where} ` : ""}{ unsafe fn look(p: *const Self, pen: &mut crate::__els::Pen) { `)];
      const isEnum = s.variants.length !== 1 || !!s.variants[0].name;
      if (isEnum && !s.variants.length) return [];
      if (isEnum) pieces.push(at("match unsafe { &*p } { "));
      s.variants.forEach((v, n) => {
        if (isEnum) pieces.push(at(`${s.name}::${v.name}${v.named ? ` { ${v.fields.map((f, i) => `${f}: f${i}`).join(", ")} }` : v.fields.length ? `(${v.fields.map((_, i) => `f${i}`).join(", ")})` : ""} => { `));
        pieces.push(at(`pen.open("${s.name}", "${v.name ?? ""}"); `));
        v.fields.forEach((f, i) => pieces.push(at(`pen.${partWays[levels[n][i]]}("${f}", ${isEnum ? `f${i}` : `unsafe { &raw const (*p).${f} }`}); `, `${n}.${i}`)));
        pieces.push(at(isEnum ? "pen.shut(); } " : "pen.shut(); "));
      });
      return [...pieces, at(isEnum ? "} } }" : "} }")];
    });
  }

  // What the compiler has against the pieces. True when something was changed, so it is worth asking again.
  function learn(errors: Diagnostic[], find: ReturnType<typeof finder>, landed: ReturnType<typeof weave>["landed"], copyAt?: (at: number) => number | undefined): boolean {
    const own = errors.map(d => {
      const spans = d.spans.filter(s => !/^\/rustc\/|[/\\]library[/\\]/.test(s.path)).map(s => ({ from: find(s.line, s.column), to: find(s.endLine, s.endColumn), primary: s.primary }));
      const hits = spans.flatMap(s => landed.filter(l => s.from < l.to && (s.to > l.from || s.from === l.from)).filter(l => s.to - s.from <= l.to - l.from + 1).map(l => ({ ...l.piece.for!, primary: s.primary })));
      return { d, hits, at: spans.find(s => s.primary)?.from ?? spans[0]?.from };
    });
    const early = own.filter(x => !x.d.code || !FLOW.has(x.d.code));
    let changed = false;
    const lost = (g: number | undefined) => { if (g !== undefined && open.delete(g)) changed = true; };
    for (const { d, hits, at } of early.length ? early : own) {
      const hit = hits.find(h => h.primary && (h.name || h.shape)) ?? hits.find(h => h.name || h.shape), moved = d.code === "E0382";
      if (hit?.shape) {
        const levels = lookers.get(hit.shape);
        if (hit.field && levels) { const [n, i] = hit.field.split(".").map(Number); if (levels[n][i] < 2) { levels[n][i]++; changed = true; continue; } }
        changed = lookers.delete(hit.shape) || changed;
      } else if (hit?.name && open.has(hit.gap!)) {
        const { gap: g, name } = hit as { gap: number; name: string }, is = states.get(g)!, k = key(g, name);
        if (hit.part) { // asked about one field
          if (moved && hit.primary) { const s = is.get(name)!; s.parts!.push(hit.part); }
          asked.set(g, asked.get(g)!.filter(x => x !== `${name}.${hit.part}`)); changed = true;
        } else if (early.length) { level.set(k, d.code === "E0425" ? 3 : (level.get(k) ?? 0) + 1); changed = true; } else if (hit.primary) {
          is.set(name, moved ? /partially moved/.test(d.message) ? { is: "part", parts: [] } : { is: "moved" } : d.code === "E0381" ? { is: "unset" } : { is: "lent" }); changed = true;
        } else for (const h of hits) if (h.name) { is.set(h.name, { is: "spent" }); changed = true; } // looking at it would keep its loan alive
      } else lost(hits.find(h => h.gap !== undefined)?.gap ?? (at === undefined ? undefined : copyAt?.(at)));
    }
    return changed;
  }

  const copies = () => {
    const blank = o.inner.reduce((c, [from, to]) => c.slice(0, from) + c.slice(from, to).replace(/[^\n]/g, " ") + c.slice(to), code), landed: ReturnType<typeof weave>["landed"] = [], areas: { from: number; to: number; gap: number }[] = [];
    let text = "#![allow(warnings)]\n";
    for (const g of open.keys()) {
      text += `mod __els_${g} {\n`;
      const w = weave(blank, [...o.crates.map(at => ({ at, text: `::__els_${g}` })), ...impls(), ...around(g)], text.length);
      areas.push({ from: text.length, to: text.length + w.text.length, gap: g });
      landed.push(...w.landed.filter(l => l.piece.for));
      text += `${w.text}\n}\n`;
    }
    return { text: `${text}fn main() {}\n${runtime}`, landed, copyAt: (at: number) => areas.find(a => at >= a.from && at < a.to)?.gap };
  };
  const ask = async () => {
    for (let round = 0; round < 12; round++) {
      const c = copies(), errors = report(await tools.compile(c.text)), early = errors.some(d => !d.code || !FLOW.has(d.code));
      if (!errors.length) return;
      const changed = learn(errors, finder(c.text), c.landed, c.copyAt);
      if (!early) return; // everything there was to know about loans and moves is known now
      if (!changed) throw new CannotWatch(`the compiler does not accept the copy that is watched: ${errors[0].message}`);
    }
  };
  await ask();
  const partly = [...states].flatMap(([g, all]) => open.has(g) ? [...all].filter(([, s]) => s.is === "part").map(([name]) => ({ g, name })) : []);
  if (partly.length) {
    const fields = [...new Set([...o.shapes.flatMap(s => s.variants.flatMap(v => v.fields)), "0", "1", "2", "3"])];
    asked = new Map(partly.map(p => [p.g, partly.filter(x => x.g === p.g).flatMap(x => fields.map(f => `${x.name}.${f}`))]));
    await ask();
    asked = new Map();
  }

  for (let round = 0; round < 8; round++) {
    const w = weave(code, [...impls(), ...[...open.keys()].flatMap(around), { at: o.main.at, text: "__els_" }]);
    const text = `${w.text}\nfn main() ${o.main.result} { crate::__els::begin(); let r = __els_main(); crate::__els::end(); r }\n${runtime}`;
    const done = await tools.run(text), errors = report(done);
    if (done.state !== "build-failed") return { outline: o, ...read(done, o, open, states), report: done };
    if (!learn(errors, finder(text), w.landed.filter(l => l.piece.for))) throw new CannotWatch(`the compiler does not accept the copy that is watched: ${errors[0]?.message}`);
  }
  throw new CannotWatch("the compiler does not accept the copy that is watched");
}

function read(done: RunReport, o: Outline, open: Map<number, Gap>, states: Map<number, Map<string, State>>) {
  const places = new Map<number, Watched>(), range = ([a, b]: [number, number]) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  for (const [i, g] of open) places.set(i, { ...g, index: i, covers: range(g.lines), before: [], states: states.get(i)! });
  // a line that could not be watched is shown by the next place in the same function, or by the one before it
  o.gaps.forEach((g, i) => {
    if (open.has(i)) return;
    const near = [...places.values()].filter(p => p.block.callable === g.block.callable), next = near.find(p => p.index > i);
    if (next) next.covers.push(...range(g.lines)); else near.findLast(p => p.index < i)?.before.push(...range(g.lines));
  });
  // before the last expression of a block hands over its value, everything is still in place
  for (const p of places.values()) if (p.tail) { const siblings = [...places.values()].filter(x => x.block === p.block && x.index < p.index); siblings.at(-1)?.before.push(...range(p.lines)); }
  const moments: Moment[] = [], marks = new Map<number, string>(), trim = (x: any): any => Array.isArray(x) ? x.filter(y => y !== 0).map(trim) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, trim(v)])) : x;
  let output = "", rest = done.stdout;
  for (let m = /\u0001([^\u0001\u0002]*)\u0002/.exec(rest); m; m = /\u0001([^\u0001\u0002]*)\u0002/.exec(rest)) {
    output += rest.slice(0, m.index);
    rest = rest.slice(m.index + m[0].length);
    if (/^\d+$/.test(m[1])) { marks.set(Number(m[1]), output); continue; }
    const x = trim(JSON.parse(m[1])), at = ((["end", "over", "panic"] as const)[x.gap as number] ?? "gap") as Moment["at"], frames = x.frames.map((f: LiveFrame) => ({ ...f, gap: f.gap - first }));
    moments.push({ at, gap: at === "gap" ? places.get(x.gap - first) : undefined, line: at === "end" ? o.main!.close : x.line, output: at === "over" ? [marks.get(x.mark) ?? output, output] : [output], blocks: x.blocks, frames });
  }
  return { places, moments };
}
