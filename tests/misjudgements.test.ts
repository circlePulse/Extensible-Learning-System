// Ways in which the engine once misjudged an honest answer, or blamed the learner for a problem with the computer.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { judge } from "../engine/code-task.ts";
import { bindRunner } from "../engine/bind.ts";
import { loadCourse } from "../engine/load.ts";
import { createApp } from "../engine/server.ts";
import { openStorage } from "../engine/storage.ts";
import { readTestOutput } from "../runners/rust/test-output.ts";
import { course, onDisk, temp, unit } from "./helpers.ts";

const work = mkdtempSync(join(tmpdir(), "els-findings-")), port = 4998;
after(() => rmSync(work, { recursive: true, force: true }));
const runner = (edition = "2024", folder = work) => bindRunner({ runner: { id: "rust", options: { edition } } } as any, folder);
const double = 'use exercise::double;\n#[test] fn small() { assert_eq!(double(2), 4, "double(2)"); }';
const asLib = (content: string, more: { path: string; content: string }[] = []) => [{ path: "src/lib.rs", content }, ...more];
const check = (lib: string, tests = double, more: any = {}) => judge(runner(), { files: asLib(lib), tests: [{ path: "tests/t.rs", content: tests }], ...more });
const right = "pub fn double(n: i32) -> i32 { n * 2 }";
const prints = { builds: true, crashes: false, stdout: "right\n" };
const why = (v: any) => JSON.stringify({ problem: v.tests?.problem ?? v.run?.problem, differences: v.differences, tests: v.tests?.tests, errors: (v.tests ?? v.run)?.diagnostics.map((d: any) => `${d.code} ${d.message}`) }).slice(0, 700);

function start(c = course(), change?: (c: any) => void) {
  change?.(c);
  const { folder } = onDisk(c), data = temp("data"), app = createApp({ folders: [folder], storage: openStorage(data), port });
  const send = async (method: string, path: string, body?: unknown) => (await app.request(`http://localhost:${port}/api/courses/demo${path}`, { method, headers: { host: `localhost:${port}`, "x-els": "1", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as any;
  const update = () => { writeFileSync(join(folder, "course.json"), JSON.stringify(c)); const l = loadCourse(folder) as any; writeFileSync(join(folder, "checked.json"), JSON.stringify({ checkedWith: "test", units: l.hashes })); };
  const project = join(data, "projects/demo/build"), put = (path: string, content: string | Buffer) => { mkdirSync(dirname(join(project, path)), { recursive: true }); writeFileSync(join(project, path), content); };
  return { c, update, put, project, view: async (id: string) => (await send("GET", `/units/${id}`)).view, act: (id: string, action: string, body: unknown = {}) => send("POST", `/units/${id}/${action}`, body) };
}
// does something to the learner's program (never to cargo or rustc) when it starts for the nth time, the way the system would
function onStart(slot: string, nth: number, act: (pid: number) => void) {
  const seen = new Set<string>();
  const t = setInterval(() => { for (const p of readdirSync("/proc")) if (/^\d+$/.test(p) && !seen.has(p)) try { if (readlinkSync(`/proc/${p}/exe`).startsWith(join(work, slot, "target"))) { seen.add(p); if (seen.size === nth) act(+p); } } catch { /* gone already */ } }, 1);
  return () => clearInterval(t);
}
const onLinux = { skip: process.platform !== "linux" && "uses /proc" };
const slowRight = "pub fn double(n: i32) -> i32 { std::thread::sleep(std::time::Duration::from_millis(80)); n * 2 }"; // long enough to be found in /proc

test("a typo in milestone 2 does not take milestone 1 away", async () => {
  const s = start(); await s.act("build", "begin");
  s.put("src/lib.rs", "pub fn one() -> i32 { 1 }\npub fn two() -> i32 { 0 }");
  assert.deepEqual((await s.act("build", "check", { milestone: "one" })).result.milestones, { one: true });
  s.put("src/lib.rs", "pub fn one() -> i32 { 1 }\npub fn two() -> i32 { tow }"); // nothing about "one" was tested
  await s.act("build", "check", { milestone: "two" });
  assert.deepEqual((await s.view("build")).reached, ["one"]);
});
test("a wrong type in milestone 2 does not take milestone 1 away", async () => {
  const s = start(); await s.act("build", "begin");
  s.put("src/lib.rs", "pub fn one() -> i32 { 1 }\npub fn two() -> String { String::new() }");
  assert.deepEqual((await s.act("build", "check", { milestone: "one" })).result.milestones, { one: true });
  await s.act("build", "check", { milestone: "two" });
  assert.deepEqual((await s.view("build")).reached, ["one"]);
});

if (process.env.ELS_SECOND_APP) { // a second copy of the app, for the next test
  const [folder, answer] = process.env.ELS_SECOND_APP.split("|"), seen: string[] = [];
  for (let i = 0; i < 12; i++) { const v = await judge(runner("2024", folder), { files: asLib(`pub fn double(n: i32) -> i32 { n ${answer} }`), tests: [{ path: "tests/t.rs", content: double }] }); seen.push(v.problem ? "problem" : v.passed ? "passed" : "failed"); }
  console.log(`SEEN ${seen.join()}`); process.exit(0);
}
test("two running copies of the app do not mix up their answers", async () => {
  const folder = temp("shared"), app = (answer: string) => new Promise<string>(resolve => { let out = ""; const p = spawn(process.execPath, [import.meta.filename], { env: { ...process.env, ELS_SECOND_APP: `${folder}|${answer}`, NODE_TEST_CONTEXT: undefined } }); p.stdout.on("data", d => { out += d; }); p.on("close", () => resolve(/SEEN (.*)/.exec(out)?.[1] ?? out)); });
  const [good, bad] = await Promise.all([app("* 2"), app("+ 1")]);
  assert.deepEqual([good, bad], [Array(12).fill("passed").join(), Array(12).fill("failed").join()]);
});

const both = "\npub fn one() -> i32 { 1 }\npub fn two() -> i32 { 2 }\n";
const folders: Record<string, [string, string, string | Buffer]> = {
  "a module in a folder called target": ["pub mod target;", "src/target/mod.rs", "pub fn aim() {}"],
  "a data file with a space in its name": ['pub const M: &str = include_str!("../data/price list.txt");', "data/price list.txt", "tea 2"],
  "a data file with an accent in its name": ['pub const M: &str = include_str!("../menü.txt");', "menü.txt", "tea 2"],
  "a word list of 2 MB": ['pub const M: &str = include_str!("../words.txt");', "words.txt", "word\n".repeat(400_000)],
  "a hidden data file": ['pub const M: &str = include_str!("../.greeting");', ".greeting", "hi"],
  "a picture": ['pub const M: &[u8] = include_bytes!("../logo.png");\nconst _: () = assert!(M.len() == 8);', "logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])],
};
for (const [what, [line, path, content]] of Object.entries(folders)) test(`a project with ${what} is judged as it is on disk`, async () => {
  const s = start(); await s.act("build", "begin");
  s.put("src/lib.rs", line + both); s.put(path, content);
  const { result } = await s.act("build", "check", { milestone: "two" });
  assert.ok(result.passed || result.problem, why(result)); // to say "this file cannot be used here" would be honest as well
});
test("a source file that Rust refuses is not accepted", async () => {
  const s = start(); await s.act("build", "begin");
  s.put("src/lib.rs", Buffer.concat([Buffer.from("// caf"), Buffer.from([0xe9]), Buffer.from(both)])); // Latin-1. cargo: "stream did not contain valid UTF-8"
  assert.equal((await s.act("build", "check", { milestone: "two" })).result.passed, false);
});

test("a right quiz answer stays right when the course is updated", async () => {
  const s = start();
  assert.equal((await s.act("quiz", "answer", { question: "a", options: [0], round: 1 })).result.over.how, "right");
  unit(s.c, "quiz").questions[0].options.reverse(); s.update(); // the author only changed the order
  assert.equal((await s.view("quiz")).answered.a.over.how, "right");
});

test("a failed assert_eq in the learner's own code is not shown as what the task expected", async () => {
  const v = await check('pub fn double(n: i32) -> i32 { let r = n + 1; assert_eq!(n * 2, r, "self check"); r }');
  assert.notEqual(v.tests!.tests[0].expected, "3", "the task expects 4"); // shown: got 4, expected 3
});
test("a panic that the learner caught is not named as the reason", async () => {
  const v = await check('pub fn double(n: i32) -> i32 { let _ = std::panic::catch_unwind(|| panic!("inner")); n + 1 }');
  assert.deepEqual([v.tests!.tests[0].got, v.tests!.tests[0].expected], ["3", "4"], why(v));
});

test("a program that did not get its turn is not called endless when it is run", async () => {
  // the same stand-in for a busy computer as in rust-runner.test.ts, where the tests do wait
  const r = await runner().run({ seconds: 1, files: [{ path: "src/main.rs", content: 'fn main() { std::thread::sleep(std::time::Duration::from_millis(1500)); println!("right"); }' }] });
  assert.equal(r.state, "ok");
});

test("a second program in the project is not judged in place of main.rs", async () => {
  // main.rs takes a little longer to build here, so the other one is always ready first. With two small programs it is luck
  const main = `macro_rules! many { ($($n:ident)*) => { $(#[allow(dead_code)] fn $n() -> String { format!("{:?}", std::collections::HashMap::from([(1, stringify!($n))])) })* } }\nmany!(a b c d e f g h i j k l m n o p q r s t);\nfn main() { println!("right"); }`;
  const v = await judge(runner(), { files: [{ path: "src/main.rs", content: main }, { path: "src/bin/try_out.rs", content: 'fn main() { println!("trying things"); }' }], tests: [], expect: prints });
  assert.equal(v.passed, true, why(v));
});

test("a file written by one run is not there in the next run", async () => {
  const v = await check('pub fn double(n: i32) -> i32 { std::fs::File::create_new("debug.log").unwrap(); n * 2 }');
  assert.equal(v.passed, true, why(v));
});

test("a given file is the course's own, also in a project", async () => {
  const s = start(course(), c => { const u = unit(c, "build"); u.files[0].content = "mod given;\npub fn one() -> i32 { 0 }\npub fn two() -> i32 { 0 }"; u.files[1].content = "pub fn base() -> i32 { 1 }"; });
  await s.act("build", "begin");
  s.put("src/lib.rs", "mod given;\npub fn one() -> i32 { given::base() }\npub fn two() -> i32 { given::base() * 2 }");
  s.put("src/given.rs", "pub fn base() -> i32 { 3 }"); // changed by accident in another editor; the app shows it as "given" and read-only
  const { result } = await s.act("build", "check", { milestone: "two" });
  assert.equal(result.passed, true, why(result));
});

test("a test that the system ended is not a wrong answer", onLinux, async () => {
  const stop = onStart("k", 3, pid => process.kill(pid, "SIGKILL")), v = await check(slowRight, double, { slot: "k" }); stop(); // what happens when memory runs out
  assert.ok(v.passed || v.problem, why(v));
});
test("a test that could not be started is not a wrong answer", onLinux, async () => {
  const stop = onStart("m", 5, () => rmSync(join(work, "m/target"), { recursive: true, force: true })), v = await check(slowRight, double, { slot: "m" }); stop();
  assert.ok(v.passed || v.problem, why(v));
});

const manifest = (more: string) => `[package]\nname = "exercise"\nversion = "0.1.0"\nedition = "2024"\n\n[workspace]\n${more}`;
for (const lint of ["unsafe_code", "unreachable_pub"]) test(`a project that forbids ${lint} for itself does not break the app's own test helper`, async () => {
  const v = await judge(runner(), { files: asLib("pub fn pass(t: String) -> String { t }", [{ path: "Cargo.toml", content: manifest(`[lints.rust]\n${lint} = "deny"\n`) }]), tests: [{ path: "tests/t.rs", content: 'mod track;\n#[test] fn same() { let t = String::from("x"); let f = track::follow(&t); assert!(f.is(&exercise::pass(t))); }' }] });
  assert.equal(v.passed, true, why(v));
});

test("a program started by the learner's code does not keep a finished test waiting", async () => {
  const v = await check('pub fn double(n: i32) -> i32 { std::process::Command::new("sleep").arg("40").spawn().unwrap(); n * 2 }');
  assert.equal(v.passed, true, why(v));
});
test("a variable that cargo sets for every program is there", async () => {
  const v = await check('pub fn double(n: i32) -> i32 { std::env::var("CARGO_MANIFEST_DIR").unwrap(); n * 2 }');
  assert.equal(v.passed, true, why(v));
});

test("Rust without its standard library is a problem with the setup", async () => {
  const folder = temp("target"); // a setting for all of a person's projects, naming a target that is not installed
  mkdirSync(join(folder, ".cargo")); writeFileSync(join(folder, ".cargo/config.toml"), '[build]\ntarget = "wasm32-unknown-unknown"\n');
  const v = await judge(runner("2024", folder), { files: asLib(right), tests: [{ path: "tests/t.rs", content: double }] });
  assert.equal(v.problem, true, why(v));
});
// a stand-in for cargo that says what it is told to say
async function withCargo<T>(says: object[], code: number, then: () => Promise<T>): Promise<T> {
  const folder = temp("cargo"), { PATH } = process.env;
  writeFileSync(join(folder, "said"), says.map(s => JSON.stringify(s)).join("\n"));
  writeFileSync(join(folder, "cargo"), `#!/bin/sh\n/bin/cat "${folder}/said"\nexit ${code}\n`, { mode: 0o755 });
  process.env.PATH = `${folder}:${PATH}`;
  try { return await then(); } finally { process.env.PATH = PATH; }
}
const said = (level: string, message: string, spans: object[] = []) => ({ reason: "compiler-message", target: { kind: ["lib"], name: "exercise" }, message: { level, message, rendered: message, spans, code: null } });
test("a crash of the compiler that names a line is a problem with the setup", async () => {
  const at = { file_name: "package/src/lib.rs", line_start: 1, line_end: 1, column_start: 1, column_end: 2, is_primary: true, label: null };
  const v = await withCargo([said("error: internal compiler error", "something odd", [at])], 101, () => check(right));
  assert.deepEqual([v.problem, v.tests!.problem!.title], [true, "The Rust compiler itself crashed"], why(v));
});
test("a full disk is a problem with the setup", async () => {
  const v = await withCargo([said("error", "failed to write to `target/x`: No space left on device (os error 28)")], 101, () => check(right));
  assert.equal(v.problem, true, why(v));
  assert.match(v.tests!.problem!.detail, /The disk is full/);
});
test("CARGO_ENCODED_RUSTFLAGS does not decide what is right", async () => {
  process.env.CARGO_ENCODED_RUSTFLAGS = "-Dwarnings";
  try { const v = await check("pub fn double(n: i32) -> i32 { let spare = 1; n * 2 }"); assert.equal(v.passed, true, why(v)); } finally { delete process.env.CARGO_ENCODED_RUSTFLAGS; }
});

test("a thread that is still printing does not hide a pass", async () => {
  const v = await check('pub fn double(n: i32) -> i32 { use std::io::Write; std::thread::spawn(|| loop { let _ = std::io::stdout().write_all(b"."); let _ = std::io::stdout().flush(); }); std::thread::sleep(std::time::Duration::from_millis(20)); n * 2 }');
  assert.equal(v.passed, true, why(v));
});
test("a program that prints much and then ends did not print without stopping", async () => {
  const v = await judge(runner(), { files: [{ path: "src/main.rs", content: 'fn main() { for i in 1..=60000 { println!("{i}"); } }' }], tests: [], expect: { ...prints, stdout: Array.from({ length: 60000 }, (_, i) => i + 1).join("\n") } });
  assert.equal(v.passed, true, v.differences[0]);
});
test("many empty lines do not hold up the app", () => {
  const stdout = `\nrunning 1 test\ntest small ... FAILED\n\nfailures:\n\n---- small stdout ----\n${"\n".repeat(80_000)}\nthread 'small' (1) panicked at tests/t.rs:2:22:\nassertion \`left == right\` failed: double(2)\n  left: 3\n right: 4\n\n\nfailures:\n    small\n\ntest result: FAILED. 0 passed\n`, began = performance.now();
  assert.equal(readTestOutput("small", { code: 101, signal: null, stdout, stderr: "", seconds: 0, end: "exited" }).got, "3");
  assert.ok(performance.now() - began < 300, `it took ${Math.round(performance.now() - began)} ms, and nothing else can happen meanwhile`);
});

test("a mistake of the learner is not blamed on Apple's tools", async () => {
  const v = await check('unsafe extern "C" { fn not_there() -> i32; }\npub fn double(n: i32) -> i32 { unsafe { not_there() }; n * 2 }');
  assert.equal(v.problem, false, why(v));
});
