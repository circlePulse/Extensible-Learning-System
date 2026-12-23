// Timelines and flow diagrams: their rules, and the comparison with the real program. Every true picture has to be confirmed,
// and every one with a slip in it refused, or else a wrong picture could reach a lesson.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import flow from "../diagrams/flow/diagram.ts";
import { follow } from "../diagrams/flow/flow.ts";
import timeline from "../diagrams/timeline/diagram.ts";
import { holdsAt, record, stateAt } from "../diagrams/timeline/tape.ts";
import { allUnits, isBroken, loadCourse } from "../engine/load.ts";
import type { Evidence, RunReport } from "../engine/types.ts";
import { flowEvidence } from "../runners/rust/flow-evidence.ts";
import { flowLines, timelineLines } from "../runners/rust/step-lines.ts";
import { timelineEvidence } from "../runners/rust/watch.ts";
import { temp } from "./helpers.ts";
import { spoiltFlow, spoiltTimeline } from "./spoil.ts";

const work = temp("time");
let files = 0;
const start = (command: string, args: string[], timeout?: number) => new Promise<{ code: number | null; stdout: string; stderr: string }>(resolve => {
  const child = spawn(command, args, { timeout, killSignal: "SIGKILL" });
  let stdout = "", stderr = "";
  child.stdout.on("data", d => { stdout += d; }); child.stderr.on("data", d => { stderr += d; });
  child.on("close", code => resolve({ code, stdout, stderr }));
});
const tools = {
  compile: async (): Promise<RunReport> => { throw new Error("not needed"); },
  run: async (code: string): Promise<RunReport> => {
    const folder = join(work, String(files++)), program = join(folder, "program");
    mkdirSync(folder); writeFileSync(join(folder, "main.rs"), code);
    const built = await start("rustc", ["--edition", "2024", "-Awarnings", "-o", program, join(folder, "main.rs")]);
    if (built.code) return { state: "build-failed", diagnostics: [], stdout: "", stderr: built.stderr };
    const done = await start(program, [], 5000);
    return { state: done.code === null ? "timed-out" : done.code ? "crashed" : "ok", diagnostics: [], stdout: done.stdout, stderr: done.stderr };
  },
};
type Picture = { kind: string; chart: any; steps: any[]; leavesOut?: string[] };
const kinds = { timeline: { kind: timeline, lines: timelineLines, ask: timelineEvidence, spoilt: spoiltTimeline }, flow: { kind: flow, lines: flowLines, ask: flowEvidence, spoilt: spoiltFlow } } as Record<string, any>;
async function said(d: Picture, code: string): Promise<{ wrong: string[]; unsure: string[] }> {
  const { kind, lines, ask } = kinds[d.kind], chart = kind.chart.safeParse(d.chart);
  if (!chart.success) return { wrong: chart.error.issues.map((i: any) => i.message), unsure: [] };
  const x = { ...d, chart: chart.data, steps: d.steps.map(s => ({ ...s, scene: kind.scene.parse(s.scene) })) }, rules = [...kind.problems(x), ...lines(x, code)];
  if (rules.length) return { wrong: rules, unsure: [] };
  const e: Evidence = await ask(x, code, tools);
  return { wrong: e.doubts, unsure: e.unsure ?? [] };
}
async function each<T>(all: T[], work: (x: T) => Promise<void>) { const left = [...all]; await Promise.all([1, 2, 3, 4].map(async () => { for (let x; (x = left.shift()) !== undefined;) await work(x); })); }
// These still tell the truth: a step may stop just before the output of its line, or one thing earlier or later
const harmless = [/prints too late$/, /one step later$/];
// `fair`: slips that leave the picture true for this program, each with the reason beside it
async function holds(d: Picture, code: string, fair: RegExp[] = []): Promise<number> {
  assert.deepEqual(await said(d, code), { wrong: [], unsure: [] });
  const all = [...kinds[d.kind].spoilt(JSON.parse(JSON.stringify(d)))].filter(([what]: [string]) => !harmless.some(h => h.test(what))), missed: string[] = [];
  await each(all, async ([what, x]) => { const { wrong, unsure } = await said(x, code); if (!wrong.length) missed.push(`${what}${unsure.length ? ` ~ ${unsure}` : ""}`); });
  assert.deepEqual(missed.filter(m => !fair.some(f => f.test(m))), []);
  return all.length;
}

const course = loadCourse(join(import.meta.dirname, "features"));
assert.ok(!isBroken(course));
const units = new Map(allUnits(course.course).map(u => [u.id, u] as const));
// a step may point at the place that something comes from as well as at the one it goes to, and at any line of the last place's loop
const fair: Record<string, RegExp[]> = { "one-at-a-time": [/^step (3|4|8|9): line 4$/, /^step (5|10): line 5$/, /^step (6|11): line (8|10)$/], "in-flight": [/^step 1: line 7$/, /^step (4|7): line (12|9)$/, /^step (5|8|9): line 15$/], stuck: [] };
for (const [id, allowed] of Object.entries(fair)) test(`the picture of "${id}" is true, and one slip in it is not`, async () => { const u = units.get(id) as any; assert.ok(await holds(u.diagram, u.code, allowed) > 50); });

// ---- timelines
const lanes = (...ids: string[]) => [{ lanes: ids.map(id => ({ id, name: id })) }], until = (...at: number[]) => at.map(n => ({ scene: { until: n } }));
const problems = (chart: any, steps = until(Math.max(...chart.events.map((e: any) => e.at)))) => { const c = timeline.chart.safeParse(chart); return c.success ? timeline.problems({ chart: c.data, steps }) : c.error.issues.map(i => i.message); };
const refuses = (chart: any, why: RegExp, steps?: any) => assert.match(problems(chart, steps).join("\n"), why);

test("a timeline knows what every lane does at each moment", () => {
  const chart = timeline.chart.parse({ groups: lanes("a", "b"), things: [{ id: "key", name: "key" }], events: [{ at: 1, lane: "a", does: "take", thing: "key" }, { at: 2, lane: "b", does: "take", thing: "key" }, { at: 3, lane: "a", does: "give", thing: "key" }, { at: 4, lane: "a", does: "end" }, { at: 5, lane: "b", does: "give", thing: "key" }, { at: 6, lane: "b", does: "end" }] });
  const tape = record(chart), states = (lane: string) => [0, 1, 2, 3, 4, 5, 6].map(t => stateAt(tape, lane, t).state);
  assert.deepEqual([tape.wrong, tape.stuck], [[], []]);
  assert.deepEqual(states("a"), ["works", "works", "works", "works", "ended", "ended", "ended"]);
  assert.deepEqual(states("b"), ["works", "works", "wants", "works", "works", "works", "ended"]);
  assert.deepEqual([1, 2, 3, 5].map(t => [holdsAt(tape, "a", t).length, holdsAt(tape, "b", t).length]), [[1, 0], [1, 0], [0, 1], [0, 0]]); // whoever wants it gets it at once
});
test("a timeline that can't be is refused, with the reason", () => {
  const T = (at: number, lane: string, does: string, more = {}) => ({ at, lane, does, ...more }), key = { things: [{ id: "key", name: "key" }] }, ab = { groups: lanes("a", "b") }, ends = [T(8, "a", "end"), T(9, "b", "end")];
  assert.deepEqual(problems({ ...ab, events: ends }), []);
  refuses({ ...ab, events: [T(1, "a", "end"), T(2, "a", "work", { text: "more" }), T(3, "b", "end")] }, /"a" is over, but it does something at 2/);
  refuses({ ...ab, events: [T(1, "a", "end")] }, /"b" never ends|nothing happens to "b"/);
  refuses({ ...ab, ...key, events: [T(1, "a", "give", { thing: "key" }), ...ends] }, /it does not have it/);
  refuses({ ...ab, ...key, events: [T(1, "a", "take", { thing: "key" }), ...ends] }, /"a" ends at 8 and still has "key"/);
  refuses({ ...ab, ...key, events: [T(1, "a", "take", { thing: "key" }), T(2, "b", "take", { thing: "key" }), T(3, "b", "work", { text: "x" }), T(4, "a", "give", { thing: "key" }), ...ends] }, /"b" waits for something that is taken at 3/);
  refuses({ ...ab, ends: "stuck", events: ends }, /something is stuck in the end, but nothing is/);
  refuses({ ...ab, events: [T(1, "a", "wait", { for: "b" }), T(2, "b", "wait", { for: "a" })] }, /never gets to go on/);
  refuses({ ...ab, events: [T(1, "b", "start", { by: "a" }), T(0.5, "a", "end"), T(2, "b", "end")] }, /not in order/);
  refuses({ ...ab, events: [T(1, "a", "end"), T(2, "b", "start", { by: "a" }), T(3, "b", "end")] }, /"a" is over at 2, so it can't start "b"/);
  refuses({ ...ab, events: [T(1, "a", "answer", { to: "b", text: "7" }), ...ends] }, /which did not ask/);
  refuses({ ...ab, events: [T(1, "a", "wake", {}), ...ends] }, /does not wait/);
  refuses({ clock: "ms", ...ab, events: [T(0, "a", "wait", { until: 100 }), T(50, "a", "end"), T(60, "b", "end")] }, /can't do anything/);
  refuses({ groups: [{ turns: true, ...lanes("a", "b")[0] }], events: [T(1, "a", "run"), T(2, "b", "run"), ...ends] }, /"a" still has it/);
  refuses({ ...ab, events: [T(1, "c", "end")] }, /"c", which is not a lane/);
  refuses({ ...ab, events: ends }, /the last step stops at 8/, until(8));
  refuses({ ...ab, events: ends }, /nothing happens in step 2/, until(8, 8.5, 9));
  refuses({ ...ab, events: [T(8, "a", "end", { line: 4 }), T(9, "b", "end")] }, /step 1 points at line 5, but what happens in it is on line 4/, [{ line: 5, scene: { until: 8 } }, ...until(9)]);
  refuses({ ...ab, events: ends }, /nothing that happens in it says on which line it is/, [{ line: 5, scene: { until: 9 } }]);
});

const D = (chart: any, steps: any[], leavesOut?: string[]): Picture => ({ kind: "timeline", chart, steps, leavesOut });
const lock = `use std::sync::Mutex;
use std::thread;
use std::time::Duration;

fn main() {
    let counter = Mutex::new(0);
    thread::scope(|s| {
        s.spawn(|| {
            let mut n = counter.lock().unwrap();
            thread::sleep(Duration::from_millis(200));
            *n += 1;
        });
        s.spawn(|| {
            *counter.lock().unwrap() += 10;
        });
    });
    println!("{}", counter.into_inner().unwrap());
}
`;
test("a lock that is held for a while, on a clock", async () => {
  const e = (at: number, lane: string, does: string, line?: number, more = {}) => ({ at, lane, does, ...line ? { line } : {}, ...more }), thing = "counter";
  const picture = (ms: number) => D({ clock: "ms", groups: lanes("main", "a", "b"), things: [{ id: thing, name: thing }], events: [e(0, "a", "start", 8, { by: "main" }), e(0, "b", "start", 13, { by: "main" }), e(0, "main", "wait", undefined, { for: ["a", "b"] }), e(0, "a", "take", 9, { thing }), e(0, "a", "wait", 10, { until: ms }), e(0, "b", "take", 14, { thing }), e(ms, "a", "give", 12, { thing }), e(ms, "b", "give", 14, { thing }), e(ms, "a", "end"), e(ms, "b", "end"), e(ms, "main", "end", 18)] }, [{ line: 14, output: "", scene: { until: 0 } }, { line: 18, output: "11\n", scene: { until: ms } }]);
  assert.ok(await holds(picture(200), lock, [/^step 1: line 13$/, /^200 (a give|b give|main end): line/, /changes places with "wait"$/, /^0 main wait changes places/]) > 40);
  assert.match((await said(picture(300), lock)).wrong.join(), /sleeps for 200 ms on line 10, not 300 ms/);
});
const talk = `use std::sync::mpsc;
use std::thread;

fn main() {
    let (tx, rx) = mpsc::channel();
    let other = tx.clone();
    thread::spawn(move || {
        tx.send(String::from("hi")).unwrap();
    });
    thread::spawn(move || {
        other.send(String::from("yo")).unwrap();
    });
    for word in rx {
        println!("{word}");
    }
}
`;
test("messages between threads, held to the order of the picture", async () => {
  const e = (at: number, lane: string, does: string, line?: number, more = {}) => ({ at, lane, does, ...line ? { line } : {}, ...more });
  const d = D({ groups: lanes("main", "a", "b"), events: [e(0, "a", "start", 7, { by: "main" }), e(1, "b", "start", 10, { by: "main" }), e(2, "main", "receive", 13), e(3, "b", "send", 11, { to: "main", text: "yo" }), e(4, "b", "end"), e(5, "a", "send", 8, { to: "main", text: "hi" }), e(6, "main", "receive", 13), e(7, "a", "end"), e(8, "main", "receive", 13), e(9, "main", "wake", undefined, { text: "nobody can send any more" }), e(10, "main", "end")] },
    [[2, "", 13], [3, "yo\n", 11], [6, "yo\nhi\n", 13], [10, "yo\nhi\n"]].map(([at, output, line]) => ({ output, ...line ? { line } : {}, scene: { until: at } })));
  assert.ok(await holds(d, talk) > 50);
});
test("a picture says so when it can't be compared, and never counts as confirmed", async () => {
  const one = D({ groups: lanes("main"), events: [{ at: 1, lane: "main", does: "work", text: "cooks" }, { at: 2, lane: "main", does: "end" }] }, until(1, 2));
  assert.match((await said(one, "fn main() {}")).unsure.join(), /the words "cooks"/);
  assert.match((await said(D({ groups: [{ name: "first", ...lanes("a")[0] }, { name: "then", ...lanes("b")[0] }], events: [{ at: 1, lane: "a", does: "end" }, { at: 2, lane: "b", does: "end" }] }, until(1, 2)), "fn main() {}")).unsure.join(), /several runs/);
  assert.match((await said(D({ groups: lanes("main"), events: [{ at: 1, lane: "main", does: "end" }] }, until(1)), "fn main() { nonsense }")).unsure.join(), /can't be built/);
});

// ---- flow
const F = (chart: any, steps: [any[], (string | undefined)?, (number | undefined)?][]): Picture => ({ kind: "flow", chart, steps: steps.map(([does, output, line]) => ({ output, line, scene: { does } })) });
const ask = (...of: string[]) => of.map(o => ({ does: "ask", of: o })), move = (item: string, to: string) => ({ does: "move", item, to }), make = (item: string, at: string, value: string) => ({ does: "make", item, at, value }), close = (...at: string[]) => at.map(a => ({ does: "close", at: a }));
const flowProblems = (d: Picture) => { const c = flow.chart.safeParse(d.chart); return (c.success ? flow.problems({ chart: c.data, steps: d.steps } as any) : c.error.issues.map(i => i.message)).join("\n"); };
const tube = { places: [{ id: "a", name: "a", role: "source" }, { id: "q", name: "q", role: "queue", room: 1 }, { id: "z", name: "z", role: "end" }], pipes: [["a", "q"], ["q", "z"]] };

test("a flow follows every item from place to place", () => {
  const c = flow.chart.parse(tube), { moments, wrong } = follow(c, [{ does: [make("x", "a", "1"), move("x", "q")] }, { does: [move("x", "z"), make("y", "a", "2")] }, { does: [move("y", "q"), ...close("a")] }, { does: [move("y", "z"), ...close("q")] }] as any);
  assert.deepEqual(wrong, []);
  assert.deepEqual(moments.map(m => m.items.map(i => `${i.value}${i.at}`).sort().join(" ")), ["1q", "1z 2a", "1z 2q", "1z 2z"]);
});
test("a flow that can't be is refused, with the reason", () => {
  const bad = (does: any[][], why: RegExp, chart: any = tube) => assert.match(flowProblems(F(chart, does.map(d => [d]))), why);
  assert.equal(flowProblems(F(tube, [[[make("x", "a", "1")]], [[move("x", "q")]], [[move("x", "z")]]])), "");
  bad([[make("x", "a", "1")]], /"x" never arrives/);
  bad([[make("x", "a", "1")], [move("x", "z")]], /no pipe leads from "a" to "z"/);
  bad([[move("x", "q")]], /"x" has not been made/);
  bad([[make("x", "a", "1"), move("x", "q"), make("y", "a", "2")], [move("y", "q")]], /"q" has no room for "y"/);
  bad([[make("x", "a", "1"), move("x", "q"), make("y", "a", "2")], [move("y", "q")], [move("y", "z")]], /"y" leaves "q" before "x"/, { ...tube, places: tube.places.map(p => p.id === "q" ? { ...p, room: 2 } : p) });
  bad([[make("x", "q", "1")]], /not a source/);
  bad([[make("x", "a", "1"), { does: "drop", item: "x" }], [move("x", "q")]], /was stopped before/);
  bad([[...close("a")], [make("x", "a", "1")]], /"a", which is closed/);
  bad([[...close("q")]], /can still send something/);
  bad([[make("x", "a", "1")]], /before anything asked for it/, { ...tube, pulled: true });
  bad([[...ask("a")]], /before|asks/, { ...tube, places: [{ id: "a", name: "a", role: "source" }, { id: "q", name: "q" }, { id: "z", name: "z", role: "end" }], pulled: true });
  bad([[]], /leads from "a" back to itself|into "a", which is a source/, { ...tube, pipes: [...tube.pipes, ["q", "a"]] });
});

const lazy = `fn main() {
    let numbers = [3, 4, 6];
    let chain = numbers
        .iter()
        .filter(|n| *n % 2 == 0)
        .map(|n| n * 2);
    println!("built");
    for n in chain.take(1) {
        println!("{n}");
    }
}
`;
const chain = { places: [{ id: "list", name: "iter", role: "source", line: 4 }, { id: "even", name: "filter", line: 5 }, { id: "double", name: "map", line: 6 }, { id: "one", name: "take(1)", line: 8 }, { id: "loop", name: "for", role: "end", line: 8 }], pipes: [["list", "even"], ["even", "double"], ["double", "one"], ["one", "loop"]], pulled: true };
const runs = (last: any[] = [...ask("one"), ...close("one")]) => F(chain, [[[], "built\n", 7], [ask("one", "double", "even", "list"), "built\n", 8], [[make("a", "list", "3"), move("a", "even"), { does: "drop", item: "a" }, ...ask("list")], "built\n", 5], [[make("b", "list", "4"), move("b", "even")], "built\n", 5], [[move("b", "double"), { does: "change", item: "b", value: "8" }], "built\n", 6], [[move("b", "one")], "built\n", 8], [[move("b", "loop")], "built\n8\n", 9], [last, "built\n8\n", 8]]);
test("a chain that stops early never asks for the rest", async () => {
  assert.ok(await holds(runs(), lazy, [/^step (3|4): line 4$/, /^step 5: line 5$/, /^step 7: line (8|10)$/]) > 100);
  // the same picture beside a program that takes everything at once
  assert.match((await said(runs(), lazy.replace("for n in chain.take(1)", "for n in chain.collect::<Vec<_>>().into_iter().take(1)"))).wrong.join(), /but in the program/);
  assert.match((await said(runs(ask("one", "double", "even", "list")), lazy)).wrong.join(), /ends|asks|gets an answer/);
});
test("a channel with room for a few, and one without a limit", async () => {
  const code = talk, places = (room?: number) => [{ id: "a", name: "thread 1", role: "source", line: 7 }, { id: "b", name: "thread 2", role: "source", line: 10 }, { id: "q", name: "channel", role: "queue", ...room ? { room } : {} }, { id: "main", name: "main", role: "end" }], pipes = [["a", "q"], ["b", "q"], ["q", "main"]];
  const d = (room?: number) => F({ places: places(room), pipes }, [[[make("h", "a", "hi"), move("h", "q")], "", 8], [close("a"), "", 9], [[make("y", "b", "yo"), move("y", "q")], "", 11], [close("b"), "", 12], [[move("h", "main")], "hi\n", 14], [[move("y", "main")], "hi\nyo\n", 14], [close("q", "main"), "hi\nyo\n", 13]]);
  const bounded = code.replace("mpsc::channel()", "mpsc::sync_channel(2)");
  assert.deepEqual(await said(d(), code), { wrong: [], unsure: [] });
  assert.deepEqual(await said(d(2), bounded), { wrong: [], unsure: [] });
  assert.match((await said(d(3), bounded)).wrong.join(), /has room for 2, and the picture shows 3/);
  assert.match((await said(d(), bounded)).wrong.join(), /has room for 2, and the picture shows no limit/);
  assert.match((await said(d(2), code)).wrong.join(), /has no limit, and the picture shows room for 2/);
});
