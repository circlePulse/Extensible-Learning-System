// Compares a timeline with the real program. Threads are held to the order of the picture (watch-threads.rs), tasks are
// watched while they take turns (watch-tasks.rs). Either way the program has to do exactly what the picture shows.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Chart, Event } from "../../diagrams/timeline/diagram.ts";
import { record, type Deed } from "../../diagrams/timeline/tape.ts";
import type { Evidence, RunReport } from "../../engine/types.ts";

export type Tools = { compile(code: string): Promise<RunReport>; run(code: string): Promise<RunReport> };
type Timeline = { chart: Chart; leavesOut?: string[]; steps: { line?: number; output?: string; scene: { until: number } }[] };
const file = (name: string) => readFileSync(join(import.meta.dirname, name), "utf8");
export const rustText = (s: string) => `"${[...s].map(c => /[ -~]/.test(c) && c !== '"' && c !== "\\" ? c : `\\u{${c.codePointAt(0)!.toString(16)}}`).join("")}"`;
export const unsure = (why: string): Evidence => ({ doubts: [], unsure: [`the picture, because ${why}`] });

// What came out of a watched run: the text that was printed before each of the marks, and the last word
export function heard(stdout: string): { before: string[]; word?: string; text: string } {
  const before: string[] = [];
  let printed = "", word: string | undefined, text = "";
  for (const part of stdout.split("\u0001")) {
    const at = part.indexOf("\u0002");
    if (at < 0) { printed += part; continue; }
    const mark = part.slice(0, at);
    if (/^\d+$/.test(mark)) before.push(printed); else { word = mark.split(" ")[0]; text = mark.slice(word.length + 1); }
    printed += part.slice(at + 1);
  }
  return { before: [...before, printed], word, text };
}
// The part that stands in for the library comes after the program, so every line keeps its number
export function watched(code: string, shim: string, plan: string): string | undefined {
  const main = /^(\s*(?:pub\s+)?(?:async\s+)?fn\s+)main(\s*\()/m;
  return main.test(code) ? `${code.replace(main, "$1els_main$2").trimEnd()}\n${file(shim).replace("/*PLAN*/", () => plan)}` : undefined;
}

export async function timelineEvidence(d: Timeline, code: string, tools: Tools): Promise<Evidence> {
  const c = d.chart, tape = record(c), left = new Set(d.leavesOut ?? []);
  if (c.groups.length > 1) return unsure("it compares several runs");
  if (/\basync\b/.test(code)) return taskEvidence(d, code, tools);
  if (c.groups.some(g => g.turns)) return { doubts: ['the lanes of a group take turns, but the program has no tasks that share one thread'] };
  const lanes = c.groups.flatMap(g => g.lanes), starts = c.events.filter(e => e.does === "start") as Extract<Event, { does: "start" }>[];
  const main = lanes.find(l => !starts.some(e => e.lane === l.id) && (starts.some(e => e.by === l.id) || /\bmain\b/i.test(l.name)))?.id;
  const odd = c.events.find(e => (e.does === "wait" && (e.for ? e.until !== undefined : e.until === undefined)) || e.does === "ask" || e.does === "drop");
  if (odd) return unsure(`"${odd.lane}" does something at ${odd.at} that can't be watched in a program with threads`);
  const alone = new Set(starts.filter(e => !e.by && !main).map(e => e.lane));
  const unstarted = main ? [] : [...lanes.filter(l => !starts.some(e => e.lane === l.id)).map(l => l.id), ...starts.filter(e => !e.by).map(e => e.lane)];
  const factor = { ms: 1, s: 1000 }[c.clock ?? ""], seen = tape.deeds.filter(x => !["work", "ask", "answer", "run", "yield"].includes(x.does) && !(left.has("sleep") && isSleep(x)) && !(left.has("join") && x.of && ["wait", "woke"].includes(x.does)));
  function isSleep(x: Deed) { return (x.does === "wait" && !x.of) || (x.does === "woke" && !x.of && !c.events.some(e => e.does === "wake" && e.at === x.at && e.lane === x.lane)); }
  const deed = (x: Deed) => `Deed { who: ${rustText(x.does === "start" && !alone.has(x.of![0]) && main && x.lane === x.of![0] ? main : x.lane)}, does: "${x.does}", line: ${x.line ?? 0}, waits: ${!!x.waits}, ms: ${factor && x.does === "wait" && x.until !== undefined ? Math.round((x.until - x.at) * factor) : "ANY"}, of: &[${(x.of ?? []).map(rustText).join(", ")}], text: ${rustText(x.text ?? "")} }`;
  const plan = [
    `pub static PLAN: &[Deed] = &[${seen.map(deed).join(", ")}];`,
    `pub static MAIN: Option<&str> = ${main ? `Some(${rustText(main)})` : "None"};`,
    `pub static UNSTARTED: &[(&str, bool)] = &[${unstarted.map(l => `(${rustText(l)}, ${alone.has(l)})`).join(", ")}];`,
    `pub static LEFT_OUT: &[&str] = &[${[...left].map(rustText).join(", ")}];`,
    `pub static GOES_ON: bool = ${c.ends === "going-on"};`, "pub static STARTS: &[(u32, &str)] = &[];", "pub static ROOM: Option<usize> = None;",
  ].join("\n    ");
  const program = watched(code, "watch-threads.rs", plan);
  if (!program) return unsure('the program has no "fn main"');
  const run = await tools.run(program), { before, word, text } = heard(run.stdout), not = unseen(run, word, text);
  if (not) return not;
  const doubts: string[] = [];
  if (word === "wrong") return { doubts: [text] };
  if (word !== "fine") return { doubts: [`the program does not get to the end of the picture (${run.state})`] };
  if (text === "stuck" && c.ends !== "stuck") doubts.push("the program is stuck in the end, and the picture does not show that");
  doubts.push(...screens(shownBy(d, seen), before));
  return { prints: true, doubts, unsure: unread(c) };
}

export function unseen(run: RunReport, word?: string, text = ""): Evidence | undefined {
  if (run.state === "build-failed") return unsure("the program can't be built in a way that lets it be watched");
  if (run.state === "problem") return unsure(run.problem?.detail ?? "it could not be run");
  if (word === "cannot") return unsure(text);
}
// What is on the screen at each step. A line can be shown with the deed before it, or in a step of its own
export function screens(steps: { output?: string; done: number }[], before: string[]): string[] { // done = how many deeds the picture has shown by then
  if (steps.every(s => s.output === undefined)) return [];
  return steps.flatMap(({ done, ...s }, i) => {
    const shown = (s.output ?? "").trimEnd(), most = before[Math.min(done, before.length - 1)], least = done ? before[done - 1] : "";
    return most.startsWith(shown) && shown.length >= least.trimEnd().length ? [] : [`step ${i + 1} shows the output ${JSON.stringify(shown)}, but by then the program has printed ${JSON.stringify(most.trimEnd())}`];
  });
}
const shownBy = (d: Timeline, deeds: { at: number }[]) => d.steps.map(s => ({ output: s.output, done: deeds.filter(x => x.at <= s.scene.until).length }));
// words that no program can confirm
function unread(c: Chart): string[] {
  const words = c.events.flatMap(e => e.does === "work" ? [`"${e.text}"`] : []);
  return words.length ? [`the words ${words.slice(0, 3).join(", ")}${words.length > 3 ? ` and ${words.length - 3} more` : ""}`] : [];
}

type Done = { who: string; does: string; line: number; ms?: number; of: string[]; at: number };
const told = (x: Done) => `"${x.who}" ${{ run: "gets its turn", start: `starts "${x.of.join()}"`, wait: x.of.length ? `waits for "${x.of.join('" and "')}"${x.ms !== undefined ? `, but at most ${x.ms} ms` : ""}` : `waits${x.ms !== undefined ? ` for ${x.ms} ms` : ""}`, work: `keeps busy${x.ms !== undefined ? ` for ${x.ms} ms` : ""}`, yield: "gives up its turn", end: "ends", drop: "is dropped" }[x.does]}${x.line ? ` on line ${x.line}` : ""}`;

// Tasks: the program runs by itself, and what its tasks did is compared with the picture, one thing after another
async function taskEvidence(d: Timeline, code: string, tools: Tools): Promise<Evidence> {
  const c = d.chart, lanes = c.groups.flatMap(g => g.lanes), attribute = /#\[tokio::main(\([^)]*\))?\]/.exec(code);
  if (!attribute) return unsure('only programs that start with "#[tokio::main]" can be watched');
  if (/\b(select!|JoinSet|FuturesUnordered|block_on)/.test(code)) return unsure(`it uses ${/\b(select!|JoinSet|FuturesUnordered|block_on)/.exec(code)![0]}`);
  const oneThread = /current_thread/.test(attribute[0]), turns = c.groups.some(g => g.turns);
  if (turns && !oneThread) return { doubts: ['the lanes take turns, but the program gives its tasks several threads. For one thread it needs #[tokio::main(flavor = "current_thread")]'] };
  const odd = c.events.find(e => ["take", "give", "send", "receive", "ask", "answer", "wake"].includes(e.does));
  if (odd) return unsure(`"${odd.lane}" does something at ${odd.at} that can't be watched in tasks`);
  if (!turns) return unsure("its tasks can run at the same time, on several threads"); 
  const factor = { ms: 1, s: 1000 }[c.clock ?? ""], starts = c.events.filter(e => e.does === "start") as Extract<Event, { does: "start" }>[];
  const main = lanes.find(l => !starts.some(e => e.lane === l.id) && (starts.some(e => e.by === l.id) || /\bmain\b/i.test(l.name)))?.id;
  const children = new Map<string, string[]>([[main ?? "", main ? [] : lanes.filter(l => !starts.some(e => e.lane === l.id)).map(l => l.id)]]);
  for (const e of starts) { const by = e.by ?? main ?? ""; children.set(by, [...children.get(by) ?? [], e.lane]); }
  const plan: Done[] = record(c).deeds.filter(x => x.does !== "woke" && !(x.does === "work" && x.until === undefined))
    .map(x => ({ who: x.does === "start" ? starts.find(e => e.lane === x.of![0])!.by ?? main ?? "" : x.lane, does: x.does, line: x.line ?? 0, ms: factor && x.until !== undefined ? Math.round((x.until - x.at) * factor) : undefined, of: x.of ?? [], at: x.at }));
  const program = watched(code.replace(attribute[0], ""), "watch-tasks.rs", `static MAIN: Option<&str> = ${main ? `Some(${rustText(main)})` : "None"};\n    static CHILDREN: &[(&str, &[&str])] = &[${[...children].map(([by, all]) => `(${rustText(by)}, &[${all.map(rustText).join(", ")}])`).join(", ")}];`);
  if (!program) return unsure('the program has no "fn main"');
  let doubt = "";
  // the program really waits, so on a busy computer two things that are close together can change places
  for (let tries = 0; tries < 3; tries++) {
    const run = await tools.run(program), log: Done[] = [], before: string[] = [];
    let printed = "", word = "";
    for (const part of run.stdout.split("\u0001")) {
      const at = part.indexOf("\u0002"), mark = at < 0 ? "" : part.slice(0, at), [who, does, line, ms, of] = mark.split("|");
      if (does) { if (!(does === "start" && !main && !starts.some(e => e.lane === of))) { before.push(printed); log.push({ who, does, line: Number(line || 0), ms: ms ? Number(ms) : undefined, of: of ? of.split(",") : [], at: 0 }); } } else if (mark) word = mark;
      printed += part.slice(at + 1);
    }
    const not = unseen(run, word.split(" ")[0], word.slice(7));
    if (not) return not;
    const hidden = log.find(x => x.does === "hidden");
    if (hidden) return unsure(`${hidden.who ? `"${hidden.who}"` : "one of its tasks"} waits for something that can't be watched`);
    if (log.some(x => x.of.includes("?"))) return { doubts: [`the program starts more tasks than the picture shows${log.find(x => x.of.includes("?"))!.line ? `, on line ${log.find(x => x.of.includes("?"))!.line}` : ""}`] };
    if (word !== "fine" && c.ends !== "going-on") { doubt = `the program does not get to its end (${run.state})`; continue; }
    doubt = compare(plan, c.ends === "going-on" ? log.slice(0, plan.length) : log);
    if (!doubt) return { prints: true, doubts: screens(shownBy(d, plan), [...before, printed]), unsure: unread(c) };
  }
  return { doubts: [doubt] };
}
function compare(plan: Done[], log: Done[]): string {
  // tasks that are dropped together have no order
  const calm = (all: Done[]) => { const out = [...all]; for (let i = 0; i < out.length; i++) { let j = i; while (out[j]?.does === "drop") j++; if (j > i) out.splice(i, j - i, ...out.slice(i, j).sort((a, b) => a.who < b.who ? -1 : 1)); i = Math.max(i, j - 1); } return out; };
  const a = calm(plan), b = calm(log);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i], y = b[i], after = i ? `after ${told(b[i - 1])}, ` : "";
    if (!x) return `${after}${told(y)}, but the picture does not show that`;
    if (!y) return `the picture shows that ${told(x)}, but by then the program is over`;
    if (x.who !== y.who || x.does !== y.does || (x.line && y.line && x.line !== y.line) || (x.ms !== undefined && y.ms !== undefined && x.ms !== y.ms) || [...x.of].sort().join() !== [...y.of].sort().join()) return `${after}${told(y)}, but the picture shows that ${told({ ...x, ms: x.ms ?? (x.does === "wait" ? undefined : x.ms) })}`;
  }
  return "";
}
