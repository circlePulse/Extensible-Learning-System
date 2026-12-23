// Compares a flow diagram with the real program: a chain of iterators, whose stages are listened to one by one, or
// threads that send messages through a channel, which are held to the order of the picture.
import type { Chart, Scene } from "../../diagrams/flow/diagram.ts";
import { follow, type Passing } from "../../diagrams/flow/flow.ts";
import type { Evidence } from "../../engine/types.ts";
import { outline, tokens, type Token } from "./outline.ts";
import { loopAround } from "./step-lines.ts";
import { kindsIn, order, same, screens, type Piece } from "./heard.ts";
import { misnamed, Names, starters } from "./whose-line.ts";
import { list, missing, nothing, printed, runThreads, rustText, unseen, unsure, unwatchedIn, watched, type Tools } from "./watch.ts";

type Flow = { chart: Chart; leavesOut?: string[]; steps: { line?: number; output?: string; scene: Scene }[] };
const told = (p: { from: string; to: string; what: string; value?: string }) => p.what === "ask" ? `"${p.to}" asks "${p.from}"` : p.what === "item" ? `${p.value} goes from "${p.from}" to "${p.to}"` : `"${p.from}" tells "${p.to}" that nothing more comes`;

export async function flowEvidence(d: Flow, code: string, tools: Tools): Promise<Evidence> {
  const { passing } = follow(d.chart, d.steps.map(s => s.scene)), left = new Set(d.leavesOut ?? []), odd = nothing(left, [], code);
  if (odd.length) return { doubts: odd };
  const found = d.chart.pulled ? await chain(d, code, tools, passing, left) : /\bmpsc\b/.test(code) ? await channel(d, code, tools, passing, left) : unsure("only chains of iterators and channels between threads can be watched");
  // words that no program can confirm
  const words = [...d.chart.places.flatMap(p => p.note ?? []), ...d.steps.flatMap(s => s.scene.does.flatMap(h => h.does === "show" ? h.text : []))];
  return found.prints !== undefined ? { ...found, unsure: [...found.unsure ?? [], ...list([...new Set(words)])] } : found;
}

// Everything that works on the items of a chain, one after another. What ends a chain is no stage of its own
const ends = new Set("collect sum product count last max min max_by min_by max_by_key min_by_key fold reduce for_each try_fold try_for_each any all find find_map position partition unzip next nth next_back unwrap expect len is_empty to_vec join extend eq cmp".split(" "));
const stages = new Set("iter iter_mut into_iter chars char_indices bytes lines split split_whitespace windows chunks drain map filter filter_map flat_map flatten rev skip step_by take skip_while take_while map_while chain zip enumerate inspect peekable scan cloned copied cycle fuse by_ref".split(" "));
// What the picture leaves out: a stage between two others, or another chain
function stagesLeftOut(d: Flow, code: string, all: Token[], calls: Map<string, number>, left: Set<string>): { wrong: string[]; open: string[] } {
  const lineOf = (at: number) => code.slice(0, at).split("\n").length, shown = new Set(calls.values()), wrong = new Set<string>(), known = new Set<number>(shown);
  const open: Record<string, string> = { ")": "(", "]": "[", "}": "{", ">": "<" };
  const back = (i: number) => { let deep = 0; for (const close = all[i].text; i >= 0; i--) { if (all[i].text === close) deep++; else if (all[i].text === open[close] && !--deep) break; } return i; };
  // the call whose result is ready at this word, also when that was given a name before
  const made = (i: number, from: number): number => {
    if (all[i]?.text === "?") return made(i - 1, from);
    if (all[i]?.text === ")") { let at = back(i) - 1; if (all[at]?.text === ">") at = back(at) - 2; return all[at]?.kind === "word" && all[at - 1]?.text === "." ? at : -1; }
    if (all[i]?.kind !== "word" || all[i - 1]?.text === ".") return -1;
    for (let n = from; n > 0; n--) {
      if (all[n].text !== all[i].text || !(all[n - 1].text === "let" || (all[n - 1].text === "mut" && all[n - 2]?.text === "let"))) continue;
      let to = n;
      while (all[to] && all[to].text !== ";") to++;
      return made(to - 1, n - 1);
    }
    return -1;
  };
  for (const [to] of new Map(d.chart.pipes.map(([, to]) => [to, 0]))) {
    const place = d.chart.places.find(p => p.id === to)!;
    let at = calls.get(to) ?? -1, end = at - 2;
    if (at < 0) {
      const loop = all.findIndex(t => ["for", "while"].includes(t.text) && lineOf(t.at) === place.line);
      if (loop < 0 || all[loop].text !== "for") continue;
      at = loop;
      for (end = loop; all[end] && all[end].text !== "{"; end++) if (["(", "["].includes(all[end].text)) { const from = end; for (let deep = 0; end < all.length; end++) { if ("([".includes(all[end].text)) deep++; else if (")]".includes(all[end].text) && !--deep) break; } if (end <= from) break; }
      end--;
    }
    for (let by = made(end, at); by >= 0; by = made(by - 2, by)) {
      known.add(by);
      if (shown.has(by)) break;
      // the first call in a chain is where the items come from, also when the picture calls it by the name of the list
      if (made(by - 2, by) < 0 && d.chart.places.some(p => p.role === "source" && !calls.has(p.id) && p.line === lineOf(all[by].at))) break;
      if (!left.has(all[by].text)) wrong.add(`"${all[by].text}" on line ${lineOf(all[by].at)}`);
    }
  }
  // what comes after the last call in the picture
  for (const at of shown) {
    let i = at + 1;
    while (all[i] && all[i].text !== "(") i++;
    for (let deep = 0; i < all.length; i++) { if (all[i].text === "(") deep++; else if (all[i].text === ")" && !--deep) break; }
    const next = all[i + 1]?.text === "." ? i + 2 : -1;
    if (next < 0 || shown.has(next) || !stages.has(all[next].text) || ends.has(all[at].text)) continue;
    known.add(next);
    if (!left.has(all[next].text)) wrong.add(`"${all[next].text}" on line ${lineOf(all[next].at)}`);
  }
  const more = all.flatMap((t, i) => t.kind === "word" && all[i - 1]?.text === "." && ["(", "::"].includes(all[i + 1]?.text) && stages.has(t.text) && !known.has(i) && !left.has(t.text) ? [`"${t.text}" on line ${lineOf(t.at)}`] : []);
  return { wrong: wrong.size ? [`the program also has ${[...wrong].join(" and ")} in this chain, and the picture does not show that`] : [], open: more.length ? [`what the program does with ${[...new Set(more)].slice(0, 3).join(", ")}, because the picture does not show that`] : [] };
}

// ---- a chain: listens at every pipe
async function chain(d: Flow, code: string, tools: Tools, passing: Passing[], left: Set<string>): Promise<Evidence> {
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
  const out = stagesLeftOut(d, code, all, new Map(d.chart.places.map(p => [p.id, call(p.id)] as const).filter(([, at]) => at > 0)), left);
  if (out.wrong.length) return { doubts: out.wrong };
  let probed = code;
  for (const p of puts.sort((a, b) => b.at - a.at)) probed = probed.slice(0, p.at) + p.text + probed.slice(p.at);
  const program = watched(probed, "watch-flow.rs", "");
  if (!program) return unsure('the program has no "fn main"');
  const run = await tools.run(program), not = unseen(run);
  if (not) return not;
  const log: { what: string; from: string; to: string; value?: string }[] = [], pieces: Piece[] = [{ id: 0, who: "", after: 0, before: 1, needs: [], text: "" }];
  const kinds = kindsIn(outline(code).shapes);
  let over = false;
  for (const part of run.stdout.split("\u0001")) {
    const at = part.indexOf("\u0002"), [what, pipe, ...value] = at < 0 ? [] : part.slice(0, at).split("|");
    if (pipe) { const [from, to] = pipe.split(">"); log.push({ what, from, to, value: value.join("|") || undefined }); pieces.push({ id: log.length, who: "", after: log.length, before: log.length + 1, needs: [log.length - 1], text: "" }); } else if (what === "fine") over = true;
    pieces.at(-1)!.text += part.slice(at + 1);
  }
  if (!over && d.chart.ends !== "going-on") return { doubts: [`the program does not get to its end (${run.state})`] };
  for (let i = 0; i < Math.max(passing.length, d.chart.ends === "going-on" ? 0 : log.length); i++) {
    const x = passing[i], y = log[i], step = x && `step ${x.step + 1} shows that ${told(x)}`;
    if (!x) return { doubts: [`the picture ends, but in the program ${told(y)}`] };
    if (!y) return { doubts: [`${step}, but by then nothing more happens in the program`] };
    if (x.what !== y.what || x.from !== y.from || x.to !== y.to || (x.what === "item" && !same(x.value ?? "", y.value ?? "", kinds))) return { doubts: [`${step}, but in the program ${told(y)}`] };
  }
  return { prints: printed(pieces), doubts: screens(d.steps.map((s, i) => ({ output: s.output, done: passing.filter(p => p.step <= i).length })), pieces), unsure: out.open };
}

// ---- threads and a channel: they may only send and receive when the picture says so
async function channel(d: Flow, code: string, tools: Tools, passing: Passing[], left: Set<string>): Promise<Evidence> {
  const { places, pipes } = d.chart, queues = places.filter(p => p.role === "queue"), starts = places.filter(p => p.role !== "queue" && p.line), main = places.filter(p => p.role !== "queue" && !p.line);
  if (queues.length !== 1 || places.some(p => p.role === "stage")) return unsure("only one channel between threads can be watched");
  if (main.length > 1) return { doubts: [`${main.map(p => `"${p.id}"`).join(" and ")} have no line, but only one of them can be the main thread. The others need the line where their thread starts`] };
  const threads = new Names(places.filter(p => p.role !== "queue"), code), names = misnamed(threads, starters(threads, code, starts)), kinds = kindsIn(outline(code).shapes);
  if (names.wrong.length) return { doubts: names.wrong };
  const queue = queues[0].id, takers = pipes.filter(p => p[0] === queue).map(p => p[1]);
  if (takers.length !== 1) return unsure("a channel has only one receiver");
  // what the picture shows, in the words of the threads
  const at = (does: "close" | "make", id: (h: any) => boolean) => d.steps.flatMap((s, i) => s.scene.does.flatMap((h, n) => h.does === does && id(h) ? [{ step: i, n, h }] : [])), closing = at("close", h => h.at === takers[0]);
  const deeds = [...passing.map(p => ({ step: p.step, who: p.to === queue ? p.from : p.to, does: p.to === queue ? "send" : "received", text: p.value ?? "" })), ...closing.map(c => ({ step: c.step, who: takers[0], does: "woke", text: "" }))].sort((a, b) => a.step - b.step);
  // a message arrives where the loop begins, also when the step points at what the loop does with it
  const lineAt = ({ step, does }: { step: number; does: string }) => { const line = d.steps[step].line; return !line || deeds.filter(x => x.step === step).length > 1 ? 0 : does === "received" && !/\brecv/.test(code.split("\n")[line - 1] ?? "") ? loopAround(code, line) ?? line : line; };
  const ran = await runThreads(tools, code, [
    `pub static PLAN: &[Deed] = &[${deeds.map(x => `Deed { who: ${rustText(x.who)}, does: "${x.does}", line: ${lineAt(x)}, waits: false, ms: ANY, busy: 0, of: &[], text: ${rustText(x.text)} }`).join(", ")}];`,
    `pub static MAIN: Option<&str> = ${main.length ? `Some(${rustText(main[0].id)})` : "None"};`, "pub static UNSTARTED: &[(&str, bool)] = &[];",
    `pub static STARTS: &[(u32, &str)] = &[${starts.map(p => `(${p.line}, ${rustText(p.id)})`).join(", ")}];`, `pub static ROOM: Option<usize> = ${queues[0].room ? `Some(${queues[0].room})` : "None"};`,
    'pub static LEFT_OUT: &[&str] = &["start", "end", "join", "sleep", "take", "receive"];', `pub static GOES_ON: bool = ${d.chart.ends === "going-on"};`,
  ].join("\n    "), deeds);
  if ("not" in ran) return ran.not;
  const { heard: h, run } = ran;
  if (h.word === "wrong") return { doubts: [h.text] };
  if (h.word !== "fine") return { doubts: [`the program does not get to the end of the picture (${run.state})`] };
  const doubts = h.text === "stuck" && !closing.length && d.chart.ends !== "going-on" ? [`"${takers[0]}" waits for another message in the end, and the picture does not show how that is over`] : [], open = new Set<string>();
  const says = (x: typeof deeds[number]) => x.does === "woke" ? `"${x.who}" stops waiting` : `"${x.who}" ${x.does === "send" ? "sends" : "gets"} ${x.text}`;
  // besides what the threads do, a picture shows when a value is there, and when a sender has nothing more to send
  const whole: (Parameters<typeof order>[0][number] & { step: number; n: number })[] = deeds.map((x, i) => ({ step: x.step, n: i, told: says(x), at: h.times[i].at }));
  for (const [i, x] of deeds.entries()) {
    if (h.said.has(i + 1)) { const real = h.said.get(i + 1)!; if (real === "\u0003") open.add("what the messages say"); else if (!same(x.text, real, kinds)) doubts.push(`"${x.who}" ${x.does === "send" ? "sends" : "gets"} the message ${real}, not ${x.text}`); }
    if (x.does !== "send") continue;
    const made = d.steps.slice(0, x.step + 1).flatMap(s => s.scene.does).findLast(m => m.does === "move" && m.to === queue && passing.find(p => p.step === x.step && p.from === x.who && p.value === x.text)) as { item: string } | undefined;
    for (const m of made ? at("make", m => m.item === made.item && m.at === x.who) : []) whole.push({ step: m.step, n: deeds.filter(y => y.step <= m.step).length - 0.5, told: `"${x.who}" has ${x.text} ready`, at: h.times[i].arrived, late: true });
  }
  for (const p of places.filter(p => p.role === "source")) for (const c of at("close", m => m.at === p.id)) {
    const gone = h.closed.findLast(x => x.who === p.id);
    if (!gone) doubts.push(`step ${c.step + 1} shows that "${p.id}" has nothing more to send, but in the program it never lets go of its sender`);
    else whole.push({ step: c.step, n: deeds.filter(y => y.step <= c.step).length - 0.4, told: `"${p.id}" has nothing more to send`, at: gone.at });
  }
  doubts.push(...order(whole.sort((a, b) => a.step - b.step || a.n - b.n)), ...missing(h, deeds.map(says)), ...screens(d.steps.map((s, i) => ({ output: s.output, done: deeds.filter(x => x.step <= i).length })), h.pieces));
  return { prints: printed(h.pieces), doubts, unsure: [...open, ...names.open, ...unwatchedIn(code, left)] };
}
