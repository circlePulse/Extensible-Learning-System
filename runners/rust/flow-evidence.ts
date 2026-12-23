// Compares a flow diagram with the real program: a chain of iterators, whose stages are listened to one by one, or
// threads that send messages through a channel, which are held to the order of the picture.
import type { Chart, Scene } from "../../diagrams/flow/diagram.ts";
import { follow, type Passing } from "../../diagrams/flow/flow.ts";
import type { Evidence } from "../../engine/types.ts";
import { tokens } from "./outline.ts";
import { loopAround } from "./step-lines.ts";
import { heard, rustText, screens, unseen, unsure, watched, type Tools } from "./watch.ts";

type Flow = { chart: Chart; steps: { line?: number; output?: string; scene: Scene }[] };
const clean = (s = "") => s.replace(/[\s"'&]/g, "");
const told = (p: { from: string; to: string; what: string; value?: string }) => p.what === "ask" ? `"${p.to}" asks "${p.from}"` : p.what === "item" ? `${p.value} goes from "${p.from}" to "${p.to}"` : `"${p.from}" tells "${p.to}" that nothing more comes`;

export async function flowEvidence(d: Flow, code: string, tools: Tools): Promise<Evidence> {
  const { passing } = follow(d.chart, d.steps.map(s => s.scene));
  if (d.chart.pulled) return chain(d, code, tools, passing);
  if (/\bmpsc\b/.test(code)) return channel(d, code, tools, passing);
  return unsure("only chains of iterators and channels between threads can be watched");
}

// ---- a chain: listens at every pipe
async function chain(d: Flow, code: string, tools: Tools, passing: Passing[]): Promise<Evidence> {
  const all = tokens(code), lineOf = (at: number) => code.slice(0, at).split("\n").length, puts: { at: number; text: string }[] = [];
  const place = (id: string) => d.chart.places.find(p => p.id === id)!, word = (id: string) => /[A-Za-z_]\w*/.exec(place(id).name)?.[0];
  const past = (i: number) => { const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" }, open = all[i].text; let deep = 0; for (; i < all.length; i++) { if (all[i].text === open) deep++; else if (all[i].text === pairs[open] && !--deep) break; } return i; };
  const call = (id: string) => all.findIndex((t, i) => t.text === word(id) && all[i - 1]?.text === "." && ["(", "::"].includes(all[i + 1]?.text) && lineOf(t.at) === place(id).line);
  for (const [from, to] of d.chart.pipes) {
    const text = `.els_pipe(${rustText(`${from}>${to}`)})`, into = call(to), out = call(from);
    if (into > 0) { puts.push({ at: all[into - 1].at, text }); continue; }
    const loop = all.findIndex(t => t.text === "for" && lineOf(t.at) === place(to).line), start = loop < 0 || word(to) !== "for" ? -1 : all.findIndex((t, i) => i > loop && t.text === "in");
    if (start > 0) {
      let end = start + 1;
      while (all[end] && all[end].text !== "{") end = ["(", "["].includes(all[end].text) ? past(end) + 1 : end + 1;
      puts.push({ at: all[start].end, text: " (" }, { at: all[end - 1].end, text: `).into_iter()${text}` });
      continue;
    }
    if (out > 0 && place(to).role === "end") { const open = all.findIndex((t, i) => i > out && t.text === "("); puts.push({ at: all[past(open)].end, text }); continue; }
    return { doubts: [`the program has no call of "${word(to)}" on line ${place(to).line ?? "?"}, where the picture shows "${to}"`] };
  }
  let probed = code;
  for (const p of puts.sort((a, b) => b.at - a.at)) probed = probed.slice(0, p.at) + p.text + probed.slice(p.at);
  const program = watched(probed, "watch-flow.rs", "");
  if (!program) return unsure('the program has no "fn main"');
  const run = await tools.run(program), not = unseen(run);
  if (not) return not;
  const log: { what: string; from: string; to: string; value?: string }[] = [], before: string[] = [];
  let printed = "", over = false;
  for (const part of run.stdout.split("\u0001")) {
    const at = part.indexOf("\u0002"), [what, pipe, ...value] = at < 0 ? [] : part.slice(0, at).split("|");
    if (pipe) { before.push(printed); const [from, to] = pipe.split(">"); log.push({ what, from, to, value: value.join("|") || undefined }); } else if (what === "fine") over = true;
    printed += part.slice(at + 1);
  }
  if (!over && d.chart.ends !== "going-on") return { doubts: [`the program does not get to its end (${run.state})`] };
  for (let i = 0; i < Math.max(passing.length, d.chart.ends === "going-on" ? 0 : log.length); i++) {
    const x = passing[i], y = log[i], step = x && `step ${x.step + 1} shows that ${told(x)}`;
    if (!x) return { doubts: [`the picture ends, but in the program ${told(y)}`] };
    if (!y) return { doubts: [`${step}, but by then nothing more happens in the program`] };
    if (x.what !== y.what || x.from !== y.from || x.to !== y.to || (x.what === "item" && clean(x.value) !== clean(y.value))) return { doubts: [`${step}, but in the program ${told(y)}`] };
  }
  return { prints: true, doubts: screens(d.steps.map((s, i) => ({ output: s.output, done: passing.filter(p => p.step <= i).length })), [...before, printed]) };
}

// ---- threads and a channel: they may only send and receive when the picture says so
async function channel(d: Flow, code: string, tools: Tools, passing: Passing[]): Promise<Evidence> {
  const { places, pipes } = d.chart, queues = places.filter(p => p.role === "queue"), starts = places.filter(p => p.role !== "queue" && p.line), main = places.filter(p => p.role !== "queue" && !p.line);
  if (queues.length !== 1 || places.some(p => p.role === "stage")) return unsure("only one channel between threads can be watched");
  if (main.length > 1) return { doubts: [`${main.map(p => `"${p.id}"`).join(" and ")} have no line, but only one of them can be the main thread. The others need the line where their thread starts`] };
  const queue = queues[0].id, ends = pipes.filter(p => p[0] === queue).map(p => p[1]);
  if (ends.length !== 1) return unsure("a channel has only one receiver");
  // what the picture shows, in the words of the threads
  const closing = d.steps.flatMap((s, i) => s.scene.does.flatMap((h, n) => h.does === "close" && h.at === ends[0] ? [{ step: i, n }] : []));
  const deeds = [...passing.map(p => ({ step: p.step, who: p.to === queue ? p.from : p.to, does: p.to === queue ? "send" : "received", text: p.value ?? "" })), ...closing.map(c => ({ step: c.step, who: ends[0], does: "woke", text: "" }))].sort((a, b) => a.step - b.step);
  // a message arrives where the loop begins, also when the step points at what the loop does with it
  const lineAt = ({ step, does }: { step: number; does: string }) => { const line = d.steps[step].line; return !line || deeds.filter(x => x.step === step).length > 1 ? 0 : does === "received" && !/\brecv/.test(code.split("\n")[line - 1] ?? "") ? loopAround(code, line) ?? line : line; };
  const program = watched(code, "watch-threads.rs", [
    `pub static PLAN: &[Deed] = &[${deeds.map(x => `Deed { who: ${rustText(x.who)}, does: "${x.does}", line: ${lineAt(x)}, waits: false, ms: ANY, of: &[], text: ${rustText(x.text)} }`).join(", ")}];`,
    `pub static MAIN: Option<&str> = ${main.length ? `Some(${rustText(main[0].id)})` : "None"};`, "pub static UNSTARTED: &[(&str, bool)] = &[];",
    `pub static STARTS: &[(u32, &str)] = &[${starts.map(p => `(${p.line}, ${rustText(p.id)})`).join(", ")}];`, `pub static ROOM: Option<usize> = ${queues[0].room ? `Some(${queues[0].room})` : "None"};`,
    'pub static LEFT_OUT: &[&str] = &["start", "end", "join", "sleep", "take", "receive"];', `pub static GOES_ON: bool = ${d.chart.ends === "going-on"};`,
  ].join("\n    "));
  if (!program) return unsure('the program has no "fn main"');
  const run = await tools.run(program), { before, word, text } = heard(run.stdout), not = unseen(run, word, text);
  if (not) return not;
  if (word === "wrong") return { doubts: [text] };
  if (word !== "fine") return { doubts: [`the program does not get to the end of the picture (${run.state})`] };
  return { prints: true, doubts: [...text === "stuck" && !closing.length && d.chart.ends !== "going-on" ? [`"${ends[0]}" waits for another message in the end, and the picture does not show how that is over`] : [], ...screens(d.steps.map((s, i) => ({ output: s.output, done: deeds.filter(x => x.step <= i).length })), before)] };
}
