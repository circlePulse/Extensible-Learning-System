// Asks the real compiler whether a picture of loans is true. Small borrows are slipped in between the lines of the program,
// and what the compiler says about each one tells who may use a value at that point:
//   let _ = &x;       refused while x is lent for changing, and once x is gone
//   let _ = &mut x;   refused while x is lent at all
// A borrow that is held across one line tells what that line does to x: read it, change it or give it away.
import type { Chart, Lane } from "../../diagrams/loans/diagram.ts";
import { loansOf, standing, type Standing } from "../../diagrams/loans/standing.ts";
import type { Diagnostic, RunReport } from "../../engine/types.ts";

type Compile = (code: string) => Promise<Pick<RunReport, "state" | "diagnostics" | "problem">>;
type Probe = { gap: number; text: string; lane?: Lane }; // gap 3 is the place after line 3
type Said = { probe: Probe; d: Diagnostic; primary: boolean };

const LENT = new Set(["E0499", "E0502", "E0503", "E0505", "E0506"]), GONE = new Set(["E0381", "E0382"]);
// the errors that come from following values through a program. Any other error stops the compiler before it gets that far.
const FLOW = new Set([...LENT, ...GONE, "E0373", "E0384", "E0507", "E0509", "E0515", "E0521", "E0594", "E0596", "E0597", "E0713", "E0716"]);
const errors = (ds: Diagnostic[]) => ds.filter(d => d.level === "error");

export async function loanEvidence({ chart: c }: { chart: Chart }, code: string, compile: Compile): Promise<string[]> {
  const lines = code.trimEnd().split("\n"), wrong: string[] = [];
  const build = async (text: string) => {
    const r = await compile(text);
    if (r.problem) throw new Error(`${r.problem.title}. ${r.problem.detail}`);
    return errors(r.diagnostics);
  };
  // probes go in front of the next line, so every line keeps its number
  async function ask(probes: Probe[]): Promise<{ said: Said[]; rest: Diagnostic[] }> {
    const spans: { line: number; from: number; to: number; probe: Probe }[] = [], front = new Map<number, string>();
    for (const probe of probes) {
      const line = probe.gap + 1, before = front.get(line) ?? "";
      front.set(line, before + probe.text);
      spans.push({ line, from: before.length + 1, to: before.length + probe.text.length, probe });
    }
    const all = await build(lines.map((l, i) => (front.get(i + 1) ?? "") + l).join("\n") + "\n"), said: Said[] = [], rest: Diagnostic[] = [];
    for (const d of all) {
      const hits = d.spans.flatMap(s => { const p = spans.find(p => p.line === s.line && s.column >= p.from && s.column <= p.to); return p ? [{ probe: p.probe, d, primary: s.primary }] : []; });
      said.push(...hits);
      if (!hits.length) rest.push(d);
    }
    return { said, rest };
  }

  // 1. The program itself: it has to fail exactly where the picture shows a clash.
  const own = await build(code);
  const early = own.filter(d => !d.code || !FLOW.has(d.code));
  if (early.length) return [`the program has a mistake that hides its borrows: ${early.map(d => `${d.code ?? ""} ${d.message}`.trim()).join("; ")}`];
  const touches = (d: Diagnostic, line: number) => d.spans.some(s => s.line === line);
  for (const k of c.clashes) if (!own.some(d => touches(d, k.line) && (!k.code || d.code === k.code))) wrong.push(`the compiler does not object to line ${k.line}${k.code ? ` with ${k.code}` : ""}`);
  for (const d of own) if (!c.clashes.some(k => touches(d, k.line) && (!k.code || d.code === k.code))) wrong.push(`the compiler reports ${d.code} (${d.message}), which the picture does not show`);
  const spoiled = (name: string) => Math.min(Infinity, ...own.filter(d => GONE.has(d.code!) && d.message.includes(`\`${name}\``)).map(d => d.spans.find(s => s.primary)!.line));

  // 2. Where a statement can be slipped in at all.
  const bare = lines.map(l => l.replace(/\/\/.*$/, "").trim()), first = Math.min(...c.lanes.map(l => l.from)), last = Math.max(...c.lanes.map(l => l.to));
  const likely = bare.flatMap((l, i) => {
    const next = bare.slice(i + 1).find(Boolean) ?? "", gap = i + 1;
    return gap >= first - 1 && gap <= last && gap < lines.length && /[;{}]$/.test(l) && !/^(\.|\?|\)|\]|,|else\b)/.test(next) ? [gap] : [];
  });
  const fits = async (gaps: number[]) => {
    const { said, rest } = await ask(gaps.map(gap => ({ gap, text: "let _ = (); " })));
    return !said.length && !rest.some(d => !d.code || !FLOW.has(d.code));
  };
  const gaps = await fits(likely) ? likely : [];
  if (!gaps.length) for (const g of likely) if (await fits([g])) gaps.push(g);
  if (!gaps.length) return [...wrong, "no place was found to check the loans. Put each statement on a line of its own"];

  // 3. How each value stands at each of those places.
  const at = new Map<Probe, Standing>();
  let open: Probe[] = c.lanes.flatMap(lane => gaps.filter(g => {
    const other = c.lanes.find(o => o !== lane && o.name === lane.name && o.from <= g && o.from > lane.from); // hidden by a newer variable of the same name
    return !other && !(g >= lane.from && g >= spoiled(lane.name)) && !(g < lane.from && c.lanes.some(o => o !== lane && o.name === lane.name && o.from <= g));
  }).map(gap => ({ gap, lane, text: `let _ = &${lane.name}; ` })));
  const all = open;
  for (;;) { // names that are out of reach hide every other answer, and only the first use of a lost value is reported. So those are taken out and the rest is asked again
    const { said, rest } = await ask(open), gone = new Map(said.filter(s => s.primary && (s.d.code === "E0425" || GONE.has(s.d.code!))).map(s => [s.probe, s.d.code === "E0382" ? "moved" as const : "none" as const]));
    const odd = [...said.filter(s => s.d.code !== "E0425" && !FLOW.has(s.d.code!)).map(s => s.d), ...rest.filter(d => !d.code || !FLOW.has(d.code))];
    if (odd.length) return [...wrong, `the loans could not be checked: ${odd[0].message}`];
    for (const [p, state] of gone) at.set(p, state);
    if (!gone.size) break;
    open = open.filter(p => !gone.has(p));
  }
  // One value at a time, because looking at a borrower keeps its loan alive.
  for (const lane of c.lanes) {
    const mine = open.filter(p => p.lane === lane), pairs = mine.map(p => ({ p, change: { ...p, text: `let _ = &mut ${lane.name}; ` } }));
    const { said } = await ask(pairs.flatMap(x => [x.p, x.change])), refused = (p: Probe) => said.some(s => s.probe === p && s.primary && LENT.has(s.d.code!));
    for (const { p, change } of pairs) at.set(p, refused(p) ? "locked" : refused(change) ? "read-only" : "free");
  }
  const words: Record<Standing, string> = { "none": "does not exist", "free": "is not lent", "spent": "is not lent", "read-only": "is lent for reading", "locked": "is lent for changing", "moved": "was given away", "ended": "does not exist" };
  for (const p of all) {
    const shown = words[standing(c, p.lane!, p.gap).state], real = words[at.get(p)!];
    if (shown !== real) wrong.push(`after line ${p.gap}, "${p.lane!.name}" ${real}, but the picture says it ${shown}`);
  }
  // an end that no probe could reach is an end nobody checked
  for (const l of c.lanes) for (const b of loansOf(c, l)) if (b.to > b.from && !gaps.some(g => g >= b.from && g < b.to)) wrong.push(`the loan of "${l.name}" on lines ${b.from} to ${b.to} could not be checked. Put each statement on a line of its own`);

  // 4. What each line does to the values it uses.
  const clashing = new Set(c.clashes.map(k => k.line)), here = (lane: Lane, gap: number) => at.get(all.find(p => p.lane === lane && p.gap === gap)!);
  for (const lane of c.lanes) {
    const held = lane.uses.filter(u => !clashing.has(u.line) && ["free", "read-only"].includes(here(lane, u.line - 1) ?? "") && gaps.includes(u.line))
      .map((use, i) => ({ use, hold: { gap: use.line - 1, text: `let __held${i} = &${lane.name}; ` }, end: { gap: use.line, text: `let _ = &__held${i}; ` } }));
    if (!held.length) continue;
    const { said } = await ask(held.flatMap(h => [h.hold, h.end]));
    for (const { use, hold } of held) {
      const d = said.find(s => s.probe === hold && !s.primary && LENT.has(s.d.code!) && s.d.spans.some(x => x.primary && x.line === use.line))?.d;
      const real = !d ? "read" : d.code === "E0505" ? "move" : "change";
      if (real !== use.how) wrong.push(`line ${use.line} ${{ read: "only reads", change: "changes", move: "gives away" }[real]} "${lane.name}", but the picture shows it being ${{ read: "read", change: "changed", move: "given away" }[use.how]}`);
    }
  }
  return wrong;
}
