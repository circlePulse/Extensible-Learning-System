// Compares a timeline with the real program. Threads are held to the order of the picture (watch-threads.rs), tasks are
// watched while they take turns (watch-tasks.rs). Either way the program has to do exactly what the picture shows.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Chart, Event } from "../../diagrams/timeline/diagram.ts";
import { record, type Deed } from "../../diagrams/timeline/tape.ts";
import type { Evidence, RunReport } from "../../engine/types.ts";
import { close, duration, heard, kindsIn, order, same, screens, unit, type Heard, type Piece } from "./heard.ts";
import { outline, tokens } from "./outline.ts";
import { leavesEarly, statement, whileOf } from "./step-lines.ts";
import { before, misnamed, Names, starters } from "./whose-line.ts";

export type Tools = { compile(code: string): Promise<RunReport>; run(code: string): Promise<RunReport> };
type Timeline = { chart: Chart; leavesOut?: string[]; steps: { line?: number; output?: string; scene: { until: number } }[] };
const file = (name: string) => readFileSync(join(import.meta.dirname, name), "utf8");
export const rustText = (s: string) => `"${[...s].map(c => /[ -~]/.test(c) && c !== '"' && c !== "\\" ? c : `\\u{${c.codePointAt(0)!.toString(16)}}`).join("")}"`;
export const unsure = (why: string): Evidence => ({ doubts: [], unsure: [`the picture, because ${why}`] });

// The part that stands in for the library comes after the program, so every line keeps its number. Every way to name the
// library has to lead there, also "::std" and the names in an inner module
export function watched(code: string, shim: string, plan: string, says: "all" | "some" = "all"): string | undefined {
  const main = /^(\s*(?:pub\s+)?(?:async\s+)?fn\s+)main(\s*\()/m, crates = shim.includes("tasks") ? ["std", "tokio"] : ["std"];
  if (!main.test(code)) return;
  const t = tokens(code), puts = t.flatMap((x, i) => {
    if (x.text === "::" && crates.includes(t[i + 1]?.text) && !(t[i - 1]?.text === ">" || (t[i - 1]?.kind === "word" && !["use", "as", "in", "return", "dyn", "impl", "mut", "else", "for", "where", "match", "if", "while"].includes(t[i - 1].text)))) return [{ at: x.at, text: "crate" }];
    return x.text === "mod" && t[i + 2]?.text === "{" ? [{ at: t[i + 2].end, text: ` use crate::{${crates}};` }] : [];
  });
  const led = puts.reduceRight((all, p) => all.slice(0, p.at) + p.text + all.slice(p.at), code);
  return `${led.replace(main, "$1els_main$2").trimEnd()}\n${file(shim).replace("/*PLAN*/", () => plan).replace("/*SAYS*/", () => messages[says])}`;
}
// Messages are compared by how the program itself would write them down. Not everything can be written down
const messages = {
  all: 'pub trait Say: ::std::fmt::Debug {} impl<T: ::std::fmt::Debug> Say for T {} fn says<T: Say>(value: &T) -> String { format!("{value:?}") }',
  some: `pub trait Say {} impl<T> Say for T {}
            fn says<T>(value: &T) -> String {
                macro_rules! read { ($($t:ty),*) => { $(if ::std::any::type_name::<T>() == ::std::any::type_name::<$t>() { return format!("{:?}", unsafe { &*(value as *const T).cast::<$t>() }) })* } }
                read!(String, &'static str, i8, i16, i32, i64, i128, isize, u8, u16, u32, u64, u128, usize, f32, f64, bool, char, ());
                "\u{3}".into()
            }`,
};
const unknown = "\u0003";
// Runs a program with threads. When it sends something that can't be written down, that is left out
export async function runThreads(tools: Tools, code: string, plan: string, deeds: { who: string }[]): Promise<{ not: Evidence } | { heard: Heard; run: RunReport }> {
  let run: RunReport | undefined;
  for (const says of ["all", "some"] as const) {
    const program = watched(code, "watch-threads.rs", plan, says);
    if (!program) return { not: unsure('the program has no "fn main"') };
    run = await tools.run(program);
    if (run.state !== "build-failed" || !/\bmpsc\b/.test(code)) break;
  }
  const h = heard(run!.stdout, deeds), not = unseen(run!, h.word, h.text);
  return not ? { not } : { heard: h, run: run! };
}

// What can make a thread wait, or start one, and is not watched. A picture without it could be missing something
const unwatched = /^(Barrier|Condvar|Once|OnceLock|LazyLock|Atomic\w+|park|park_timeout|unpark|try_lock|try_read|try_write|TcpListener|TcpStream|UdpSocket|Command|stdin|rayon|crossbeam\w*|parking_lot)$/;
export function unwatchedIn(code: string, left: Set<string>, like = unwatched): string[] {
  const names = [...new Set(tokens(code).filter(t => t.kind === "word" && like.test(t.text)).map(t => t.text))].filter(n => !left.has(n));
  return names.length ? [`what the program does with ${names.join(", ")}`] : [];
}
// what a picture may leave out on purpose: a kind of deed, or something that the program names
export const nothing = (left: Set<string>, kinds: string[], code: string) => { const names = new Set(tokens(code).map(t => t.text)), odd = [...left].filter(x => !kinds.includes(x) && !names.has(x)); return odd.length ? [`"leavesOut" names ${odd.map(x => `"${x}"`).join(" and ")}, which the program does not have`] : []; };

export async function timelineEvidence(d: Timeline, code: string, tools: Tools): Promise<Evidence> {
  const c = d.chart, left = new Set(d.leavesOut ?? []);
  if (c.groups.length > 1) return unsure("it compares several runs");
  const odds = nothing(left, ["sleep", "join", "start", "end", "take", "give"], code);
  if (odds.length) return { doubts: odds };
  const names = named(c, code), tasks = tokens(code).some(t => t.text === "async");
  if (names.wrong.length) return { doubts: names.wrong };
  const found = await (tasks ? taskEvidence : threadEvidence)(d, code, tools);
  return { ...found, unsure: [...found.unsure ?? [], ...names.open] };
}
// Whether the lines name whoever the picture shows on them
function named(c: Chart, code: string) {
  const lanes = new Names(c.groups.flatMap(g => g.lanes), code), things = new Names(c.things ?? [], code);
  return misnamed(lanes, [
    ...starters(lanes, code, c.events.flatMap(e => e.does === "start" ? [{ id: e.lane, line: e.line }] : [])),
    ...c.events.flatMap(e => e.does === "wait" && e.for && e.line ? [{ ids: [e.for].flat(), spot: before(code, e.line, ["join", "await"]), line: e.line, what: `"${lanes.name(e.lane)}" waits for "${[e.for].flat().map(lanes.name).join('" and "')}"` }] : []),
    ...c.events.flatMap(e => e.does === "take" && e.line ? [{ ids: [e.thing], names: things, spot: before(code, e.line, ["lock", "read", "write"]), line: e.line, what: `"${lanes.name(e.lane)}" takes "${things.name(e.thing)}"` }] : []),
  ]);
}

async function threadEvidence(d: Timeline, code: string, tools: Tools): Promise<Evidence> {
  const c = d.chart, tape = record(c), left = new Set(d.leavesOut ?? []);
  if (c.groups.some(g => g.turns)) return { doubts: ['the lanes of a group take turns, but the program has no tasks that share one thread'] };
  const lanes = c.groups.flatMap(g => g.lanes), starts = c.events.filter(e => e.does === "start") as Extract<Event, { does: "start" }>[];
  const main = lanes.find(l => !starts.some(e => e.lane === l.id) && (starts.some(e => e.by === l.id) || /\bmain\b/i.test(l.name)))?.id;
  const odd = c.events.find(e => (e.does === "wait" && (e.for ? e.until !== undefined : e.until === undefined)) || e.does === "ask");
  if (odd) return unsure(`"${odd.lane}" does something at ${odd.at} that can't be watched in a program with threads`);
  const alone = new Set(starts.filter(e => !e.by && !main).map(e => e.lane));
  const unstarted = main ? [] : [...lanes.filter(l => !starts.some(e => e.lane === l.id)).map(l => l.id), ...starts.filter(e => !e.by).map(e => e.lane)];
  const isSleep = (x: Deed) => (x.does === "wait" && !x.of) || (x.does === "woke" && !x.of && !c.events.some(e => e.does === "wake" && e.at === x.at && e.lane === x.lane));
  const factor = unit(c.clock), until = d.steps.at(-1)!.scene.until, all = tape.deeds.filter(x => x.at <= until && !["ask", "answer", "run", "yield"].includes(x.does) && !(left.has("sleep") && isSleep(x)) && !(left.has("join") && x.of && ["wait", "woke"].includes(x.does)));
  // how long a lane keeps busy before its next deed is up to the picture, because no two computers are equally fast
  const busy = new Map<string, number>(), seen = all.flatMap(x => {
    const who = x.does === "start" && !alone.has(x.of![0]) && main && x.lane === x.of![0] ? main : x.lane, works = busy.get(who) ?? 0;
    if (x.does === "work") { busy.set(who, works + (x.until ?? x.at) - x.at); return []; }
    busy.delete(who);
    return [{ ...x, who, busy: Math.round(works * (factor ?? 0)) }];
  });
  const deed = (x: typeof seen[number]) => `Deed { who: ${rustText(x.who)}, does: "${x.does}", line: ${x.does === "drop" ? 0 : x.line ?? 0}, waits: ${!!x.waits}, ms: ${factor && x.does === "wait" && x.until !== undefined ? Math.round((x.until - x.at) * factor) : "ANY"}, busy: ${x.busy}, of: &[${(x.of ?? []).map(rustText).join(", ")}], text: ${rustText(x.text ?? "")} }`;
  const ran = await runThreads(tools, code, [
    `pub static PLAN: &[Deed] = &[${seen.map(deed).join(", ")}];`,
    `pub static MAIN: Option<&str> = ${main ? `Some(${rustText(main)})` : "None"};`,
    `pub static UNSTARTED: &[(&str, bool)] = &[${unstarted.map(l => `(${rustText(l)}, ${alone.has(l)})`).join(", ")}];`,
    `pub static LEFT_OUT: &[&str] = &[${[...left].map(rustText).join(", ")}];`,
    `pub static GOES_ON: bool = ${c.ends === "going-on"};`, "pub static STARTS: &[(u32, &str)] = &[];", "pub static ROOM: Option<usize> = None;",
  ].join("\n    "), seen);
  if ("not" in ran) return ran.not;
  const { heard: h, run } = ran;
  if (h.word === "wrong") return { doubts: [h.text] };
  if (h.word !== "fine") return { doubts: [`the program does not get to the end of the picture (${run.state})`] };
  const doubts = h.text === "stuck" && c.ends !== "stuck" ? ["the program is stuck in the end, and the picture does not show that"] : [], open: string[] = [];
  const told = (x: typeof seen[number]) => `"${x.who}" ${{ start: `starts "${x.of?.join()}"`, take: `wants "${x.of?.join()}"`, got: `gets "${x.of?.join()}"`, give: `gives back "${x.of?.join()}"`, wait: "waits", woke: "goes on", send: `sends ${x.text}`, receive: "looks for a message", received: `gets ${x.text}`, end: "ends", drop: "is stopped" }[x.does as string]}`;
  doubts.push(...order(seen.map((x, i) => ({ told: told(x), at: h.times[i].at, slept: x.does === "woke" && !x.of }))), ...missing(h, seen.map(told)));
  if (c.clock && !factor) open.push(`how long anything takes, because "${c.clock}" is no unit of time`);
  else if (factor && left.has("sleep")) open.push("how long anything takes, because the picture leaves out that threads sleep");
  else if (factor) {
    const give = Math.max(10, tape.end * factor * 0.03), off = seen.findIndex((x, i) => Math.abs(x.at * factor - h.times[i].at) > give);
    if (off >= 0) doubts.push(`${told(seen[off])} at ${seen[off].at} ${c.clock} in the picture, but the program gets there after ${h.times[off].at / factor} ${c.clock}`);
  }
  const lines = new Set<number>(), kinds = kindsIn(outline(code).shapes);
  for (const [i, x] of seen.entries()) {
    if (x.text && h.said.has(i + 1)) { const real = h.said.get(i + 1)!; if (real === unknown) open.push("what the messages say"); else if (!same(x.text, real, kinds)) doubts.push(`"${x.who}" ${x.does === "send" ? "sends" : "gets"} the message ${real}${x.line ? ` on line ${x.line}` : ""}, not ${x.text}`); }
    if (x.does !== "give" || !x.line) continue;
    const real = h.lines.get(i + 1) ?? 0;
    // the end of a block is where the compiler puts everything that leaves it, so an early way out can't be told from the last line
    const early = real ? leavesEarly(code, real) : [];
    const held = seen.slice(0, i).findLast(y => y.does === "take" && y.of![0] === x.of![0])?.line; // "while let" can end where it began
    if (!real || (early.length && [real, ...early].includes(x.line)) || (held === x.line && x.line !== real && whileOf(code, real) === held)) lines.add(x.line);
    else if (!statement(code, real).includes(x.line)) doubts.push(`"${x.who}" gives back "${x.of!.join()}" on line ${real}, not on line ${x.line}`);
  }
  if (lines.size) open.push(`the line where a lock is given back (${[...lines].join(", ")})`);
  const slept = (e: Event) => { const i = seen.findIndex(x => x.does === "wait" && x.lane === e.lane && x.at === e.at); return h.slept.get(i + 1); };
  const words = unread(c, slept);
  doubts.push(...words.wrong, ...screens(shownBy(d, seen), h.pieces));
  return { prints: printed(h.pieces), doubts, unsure: [...new Set(open), ...h.unseen.length ? [`what "main" does, because it is not in the picture: it ${h.unseen.slice(0, 3).join(", it ")}`] : [], ...earlyEnds(d, code), ...unwatchedIn(code, left), ...words.open] };
}
// What the program does before the picture is over, and the picture does not show, or what it shows after the program is over
export function missing(h: Heard, told: string[]): string[] {
  const last = Math.max(0, ...h.times.map(t => t.at)), first = h.more.find(m => m.at < last - close), late = h.ended === undefined ? -1 : h.times.findIndex(t => t.at > h.ended! + close);
  return [...first ? [`"${first.who}" ${first.what}, which comes before the last thing in the picture, but the picture does not show that`] : [], ...late >= 0 ? [`in the picture, ${told[late]}, but by then "main" is over, and the program with it`] : []];
}
// A lane that can leave its code early ends at one of several lines, and no run says at which
function earlyEnds(d: Timeline, code: string): string[] {
  const lanes = new Set(d.chart.events.flatMap(e => e.does === "end" && e.line && leavesEarly(code, e.line).length ? [`"${e.lane}"`] : []));
  return lanes.size ? [`the line on which ${[...lanes].join(" and ")} ends, because its code has more than one way out`] : [];
}

export function unseen(run: RunReport, word?: string, text = ""): Evidence | undefined {
  if (run.state === "build-failed") return unsure("the program can't be built in a way that lets it be watched");
  if (run.state === "problem") return unsure(run.problem?.detail ?? "it could not be run");
  if (word === "cannot") return unsure(text);
}
const shownBy = (d: Timeline, deeds: { at: number }[]) => d.steps.map(s => ({ output: s.output, done: deeds.filter(x => x.at <= s.scene.until).length }));
export const printed = (pieces: Piece[]) => pieces.map(p => p.text).join("");
export const list = (words: string[]) => words.length ? [`the words ${words.slice(0, 3).map(w => `"${w}"`).join(", ")}${words.length > 3 ? ` and ${words.length - 3} more` : ""}`] : [];
// Words that no program can confirm. Only a length of time can be compared with the real one
function unread(c: Chart, took: (e: Event) => number | undefined): { wrong: string[]; open: string[] } {
  const wrong: string[] = [], words = c.groups.flatMap(g => g.lanes.flatMap(l => [...l.note ? [l.note] : [], ...duration(l.name) ? [l.name] : []]));
  for (const e of c.events) {
    if (!["work", "wait", "wake"].includes(e.does) || !("text" in e) || !e.text) continue;
    const said = duration(e.text), real = took(e);
    if (said && real !== undefined && Math.abs(said.ms - real) > 0.5) wrong.push(`"${e.lane}" ${e.does === "work" ? "keeps busy" : "waits"} for ${real} ms, and the words say "${e.text}"`);
    if (!(said?.alone && real !== undefined)) words.push(e.text);
  }
  return { wrong, open: list([...new Set(words)]) };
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
  const factor = unit(c.clock), left = new Set(d.leavesOut ?? []), starts = c.events.filter(e => e.does === "start") as Extract<Event, { does: "start" }>[];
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
    const run = await tools.run(program), log: Done[] = [], pieces: Piece[] = [{ id: 0, who: "", after: 0, before: 1, needs: [], text: "" }]; // one thread, so there is only one order
    let word = "";
    for (const part of run.stdout.split("\u0001")) {
      const at = part.indexOf("\u0002"), mark = at < 0 ? "" : part.slice(0, at), [who, does, line, ms, of] = mark.split("|");
      if (does) { if (!(does === "start" && !main && !starts.some(e => e.lane === of))) { log.push({ who, does, line: Number(line || 0), ms: ms ? Number(ms) : undefined, of: of ? of.split(",") : [], at: 0 }); pieces.push({ id: log.length, who: "", after: log.length, before: log.length + 1, needs: [log.length - 1], text: "" }); } } else if (mark) word = mark;
      pieces.at(-1)!.text += part.slice(at + 1);
    }
    const not = unseen(run, word.split(" ")[0], word.slice(7));
    if (not) return not;
    const hidden = log.find(x => x.does === "hidden");
    if (hidden) return unsure(`${hidden.who ? `"${hidden.who}"` : "one of its tasks"} waits for something that can't be watched`);
    if (log.some(x => x.of.includes("?"))) return { doubts: [`the program starts more tasks than the picture shows${log.find(x => x.of.includes("?"))!.line ? `, on line ${log.find(x => x.of.includes("?"))!.line}` : ""}`] };
    if (word !== "fine" && c.ends !== "going-on") { doubt = `the program does not get to its end (${run.state})`; continue; }
    doubt = compare(plan, c.ends === "going-on" ? log.slice(0, plan.length) : log);
    if (doubt) continue;
    const doubts = screens(shownBy(d, plan), pieces), open: string[] = [];
    if (c.clock && !factor) open.push(`how long anything takes, because "${c.clock}" is no unit of time`);
    const times = due(log.slice(0, plan.length)), off = factor ? plan.findIndex((x, i) => Math.abs(x.at * factor - times[i]) > Math.max(10, record(c).end * factor * 0.03)) : -1;
    if (off >= 0) doubts.push(`${told(plan[off])} at ${plan[off].at} ${c.clock} in the picture, but the program gets there after ${times[off] / factor!} ${c.clock}`);
    const words = unread(c, e => log[plan.findIndex(x => x.who === e.lane && x.at === e.at && x.does === e.does)]?.ms);
    return { prints: printed(pieces), doubts: [...doubts, ...words.wrong], unsure: [...open, ...earlyEnds(d, code), ...elsewhere(code, left), ...words.open] };
  }
  return { doubts: [doubt] };
}
// Other ways in which tasks can wait for each other
const elsewhere = (code: string, left: Set<string>) => [...unwatchedIn(code, left, /^(Mutex|RwLock|mpsc|oneshot|Notify|Semaphore|broadcast|Barrier|Condvar|interval|TcpListener|TcpStream|UdpSocket|stdin|try_join|join_all)$/)];
// When each thing would happen on a computer that needs no time for anything but waiting
function due(log: Done[]): number[] {
  const until = new Map<string, number>(), over = new Set<string>(), waits = new Map<string, string[]>();
  let now = 0;
  return log.map(x => {
    if (x.does === "run" && until.has(x.who) && !(waits.get(x.who)?.length && waits.get(x.who)!.every(w => over.has(w)))) now = Math.max(now, until.get(x.who)!);
    if (x.does === "run") until.delete(x.who);
    const at = now;
    if (x.does === "wait" && x.ms !== undefined) { until.set(x.who, now + x.ms); waits.set(x.who, x.of); }
    if (x.does === "work" && x.ms) now += x.ms;
    if (x.does === "end" || x.does === "drop") over.add(x.who);
    return at;
  });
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
