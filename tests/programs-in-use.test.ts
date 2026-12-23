// Programs that somebody uses while they run: arguments, typed input, stopping, and what the page keeps of it all.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join as path } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { after, test } from "node:test";
import { serve } from "@hono/node-server";
import { join, split } from "../engine/app/arguments.ts";
import { append, empty, type Piece } from "../engine/app/log.ts";
import { createApp } from "../engine/server.ts";
import { openStorage } from "../engine/storage.ts";
import { course, onDisk, temp } from "./helpers.ts";

const port = 4996, headers = { "x-els": "1", "content-type": "application/json" };
const echo = `use std::io::{self, BufRead, Write};
fn main() {
    let names: Vec<String> = std::env::args().skip(1).collect();
    print!("Hello, {names:?}. Name? ");
    io::stdout().flush().unwrap();
    for line in io::stdin().lock().lines() { println!("you said {:?}", line.unwrap()); }
    eprintln!("over");
    std::process::exit(3);
}
`;
const files = (content: string) => [{ path: "src/main.rs", content }];

// a real server, because closing a page is something that only happens on a real connection
const demo = course();
demo.modules[0].units.push({ id: "talk", type: "lesson", title: "Talk", blocks: [
  { type: "program", files: [{ path: "src/main.rs", content: echo, editable: true }, { path: "src/given.rs", content: "// given" }], actions: ["run"], args: ["Ann"], typed: "hi\n", outcome: { builds: true, exitCode: 3 } },
  { type: "program", files: files("fn main() {}"), actions: ["test"], failing: ["x"] },
] });
const { folder } = onDisk(demo, demo.modules[0].units.map((u: any) => u.id).filter((id: string) => id !== "trace")), data = temp("data");
const server = serve({ fetch: createApp({ folders: [folder], storage: openStorage(data), port }).fetch, port, hostname: "127.0.0.1" });
after(() => { server.close(); (server as any).closeAllConnections?.(); });
const at = `http://localhost:${port}/api`;
const post = (to: string, body: unknown = {}, more: RequestInit = {}) => fetch(`${at}/${to}`, { method: "POST", headers, body: JSON.stringify(body), ...more });

async function live(code: string, args: string[] = [], o: { unit?: string; input?: unknown; onLine?: (line: any, id: string) => unknown } = {}) {
  const leave = new AbortController(), r = await post(`courses/demo/units/${o.unit ?? "talk"}/live/run`, o.input ?? { block: 0, files: files(code), args }, { signal: leave.signal });
  const lines: any[] = [], text = () => lines.map(l => l.out ?? "").join("");
  let id = "";
  const done = (async () => {
    if (!r.ok) return;
    let rest = "";
    for await (const part of r.body!.pipeThrough(new TextDecoderStream())) { rest += part; const all = rest.split("\n"); rest = all.pop()!; for (const l of all) { const line = JSON.parse(l); id ||= line.id; lines.push(line); await o.onLine?.(line, id); } }
  })().catch(() => {});
  const until = async (what: () => boolean) => { for (let i = 0; i < 1200; i++) { if (what()) return; await sleep(25); } assert.fail(`never happened. The page got: ${JSON.stringify(lines).slice(0, 800)}`); };
  return { r, lines, text, done, until, leave, started: () => until(() => lines.some(l => l.started)), say: (what: string, body = {}) => post(`live/${id}/${what}`, body), report: async () => { await done; return lines.at(-1)?.done?.report; } };
}
// the programs of this test that are still going
const going = () => !existsSync("/proc") ? [] : readdirSync("/proc").filter(p => { try { return /^\d+$/.test(p) && readFileSync(`/proc/${p}/cmdline`, "utf8").startsWith(data) && !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${p}/stat`, "utf8")); } catch { return false; } });
const forever = 'fn main() { println!("up"); loop { std::thread::sleep(std::time::Duration::from_secs(1)) } }';

test("a program can be talked to while it runs", async () => {
  const s = await live(echo, ["Ann", "Bo Li", ""]);
  await s.until(() => s.text().includes("Name? ")); // no line break, and still there at once
  assert.equal(s.text(), 'Hello, ["Ann", "Bo Li", ""]. Name? ');
  await s.say("type", { text: "it’s 6 °C 🌧\n" });
  await s.until(() => s.text().includes("🌧"));
  await s.say("type", { text: "last" });
  await s.say("end");
  const report = await s.report();
  assert.deepEqual([report.state, report.exitCode, report.exited], ["crashed", 3, true]);
  assert.match(s.text(), /you said "it’s 6 °C 🌧"\nyou said "last"\n$/);
  assert.deepEqual(s.lines.flatMap(l => l.err ?? []), ["over\n"]);
  assert.equal((await (await s.say("type", { text: "late" })).json()).gone, true);
});

test("a program that waits for its user may take its time, and Stop ends it", async () => {
  const s = await live(forever);
  await s.until(() => s.text() === "up\n");
  await s.say("stop");
  assert.equal((await s.report()).state, "stopped");
  assert.deepEqual(going(), []);
});

test("Stop also works while the program is still being built", async () => {
  const s = await live(`${forever} // new`);
  await s.until(() => s.lines.length > 0);
  await s.say("stop");
  assert.equal((await s.report()).state, "stopped");
});

test("closing the page ends the program", async () => {
  const s = await live(forever);
  await s.until(() => s.text() === "up\n");
  if (process.platform === "linux") assert.equal(going().length, 1);
  s.leave.abort();
  for (let i = 0; i < 200 && going().length; i++) await sleep(20);
  assert.deepEqual(going(), []);
});

test("two programs at the same time do not get in each other's way", async () => {
  const [a, b] = await Promise.all([live(echo, ["a"]), live(echo, ["b"])]);
  await Promise.all([a, b].map(s => s.until(() => s.text().includes("Name? "))));
  assert.deepEqual([a.text(), b.text()], ['Hello, ["a"]. Name? ', 'Hello, ["b"]. Name? ']);
  const answer = await (await post("courses/demo/units/task/check", { files: [{ path: "src/lib.rs", content: "pub fn one() -> i32 { 1 }" }] })).json();
  assert.equal(answer.result.passed, true); // answers are judged meanwhile
  await Promise.all([a.say("end"), b.say("end")]);
  assert.deepEqual([(await a.report()).exitCode, (await b.report()).exitCode], [3, 3]);
});

test("a graded run has no input, also right after somebody typed into one", async () => {
  const reads = 'pub fn one() -> i32 { let mut s = String::new(); if std::io::stdin().read_line(&mut s).unwrap() == 0 { 1 } else { 0 } }';
  const answer = await (await post("courses/demo/units/task/check", { files: [{ path: "src/lib.rs", content: reads }] })).json();
  assert.equal(answer.result.passed, true);
});

test("endless printing ends, and the page is not flooded", { timeout: 60_000 }, async () => {
  const s = await live('fn main() { loop { println!("again and again"); } }');
  assert.equal((await s.report()).state, "too-much-output");
  assert.ok(s.text().length <= 1024 * 1024 + 100);
  assert.ok(s.lines.length < 3000, `${s.lines.length} pieces`);
});

test("a mistake in the code and a crash are told apart", async () => {
  const broken = await live("fn main() { let x: i32 = \"a\"; }"), crash = await live('fn main() { let v: Vec<i32> = vec![]; println!("{}", v[0]); }');
  const [a, b] = [await broken.report(), await crash.report()];
  assert.deepEqual([a.state, a.diagnostics[0].code, broken.lines.some(l => l.started)], ["build-failed", "E0308", false]);
  assert.deepEqual([b.state, b.exitCode, b.exited], ["crashed", 101, undefined]);
  assert.match(crash.lines.map(l => l.err ?? "").join(""), /index out of bounds/);
});

test("only a unit's own programs run, with the files a learner may change", async () => {
  const says = async (o: Parameters<typeof live>[2], code = echo) => { const s = await live(code, [], o); return s.r.status; };
  assert.equal(await says({ unit: "quiz" }), 404);
  assert.equal(await says({ unit: "trace" }), 404);
  assert.equal(await says({ input: { block: 1, files: [], args: [] } }), 500); // this one has only tests
  assert.equal(await says({ input: { block: 0, files: [], args: ["a\0b"] } }), 400);
  assert.equal(await says({ input: { block: 0, files: [{ path: "../../x.rs", content: "" }], args: [] } }), 400);
  assert.equal((await post("live/nonsense/stop")).status, 200);
  const s = await live("", [], { input: { block: 0, args: [], files: [...files('mod given; fn main() { println!("{}", given::X) }'), { path: "src/given.rs", content: "pub const X: i32 = 1;" }] } });
  assert.equal((await s.report()).state, "build-failed");
});

test("ending the app ends every program it started", { skip: process.platform !== "linux" && "uses /proc" }, async () => {
  const code = `import { run, endOnSignals } from ${JSON.stringify(new URL("../engine/process.ts", import.meta.url).href)}; endOnSignals();
    run("sh", ["-c", "echo $$; sleep 1000 & sleep 1000"], { cwd: "/", seconds: 100, onStart() {}, onOutput: t => process.stdout.write(t) });`;
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    const app = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "ignore"] });
    const pid = Number(String(await new Promise(r => app.stdout.once("data", r))));
    assert.ok(existsSync(`/proc/${pid}`));
    app.kill(signal);
    await new Promise(r => app.once("exit", r));
    for (let i = 0; i < 100 && existsSync(`/proc/${pid}`) && !/\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8")); i++) await sleep(10);
    assert.ok(!existsSync(`/proc/${pid}`) || /\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8")), signal);
  }
});

test("arguments are taken apart the way a terminal does it", () => {
  const lines: [string, string[] | undefined][] = [
    ["", []], ["   ", []], ["a b", ["a", "b"]], ["  a   b ", ["a", "b"]], ['"a b" c', ["a b", "c"]], ["'a b' c", ["a b", "c"]], ['""', [""]], ["a '' b", ["a", "", "b"]],
    ['a"b c"d', ["ab cd"]], ["a\\ b", ["a b"]], ["'a\\b'", ["a\\b"]], ['"a\\"b"', ['a"b']], ['"a\\nb"', ["a\\nb"]], ["it's", undefined], ['"open', undefined], ["--n=3 -x", ["--n=3", "-x"]], ["a\\", ["a\\"]], ["ä 🌧", ["ä", "🌧"]],
  ];
  for (const [line, parts] of lines) assert.deepEqual(split(line), parts, line);
  for (const args of [[], [""], ["a"], ["a b", "c"], ["'", '"', "\\", "\\\\", 'a"b\'c\\d'], ["", " ", "\t"], ["C:\\new folder\\"]]) assert.deepEqual(split(join(args)), args, join(args));
});

test("a long text on the screen loses its middle, and nothing else", () => {
  const say = (n: number): Piece => ({ from: n % 7 ? "out" : n % 14 ? "err" : "in", text: `${n} `.repeat(n % 5 + 1) });
  let log = empty, all = "";
  for (let n = 0; n < 9000; n++) {
    log = append(log, say(n)); all += say(n).text;
    if (n % 500) continue;
    const [head, tail] = [log.head, log.tail].map(p => p.map(x => x.text).join(""));
    assert.equal(head.length + log.left + tail.length, all.length);
    assert.ok(all.startsWith(head) && all.endsWith(tail) && head.length <= 10_000 && tail.length <= 10_000);
  }
  assert.ok(log.left > 0);
  const big = append(empty, { from: "out", text: "x".repeat(50_000) });
  assert.equal(big.left, 30_000);
});
