// The slow run that finds hidden mistakes, exercises that are judged with it, and code with its macros written out.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { bindRunner } from "../engine/bind.ts";
import { checkCourse } from "../engine/check.ts";
import { caughtBy, judge } from "../engine/code-task.ts";
import { isBroken, parseCourse } from "../engine/load.ts";
import { whatTheAppShows, whyItSaysSo } from "../engine/sheet.ts";
import type { WatchReport } from "../engine/types.ts";
import { missing } from "../runners/rust/miri.ts";
import { course, errors, temp, unit } from "./helpers.ts";

const work = mkdtempSync(join(tmpdir(), "els-hidden-"));
after(() => rmSync(work, { recursive: true, force: true, maxRetries: 5 }));
const runner = bindRunner({ runner: { id: "rust", options: { edition: "2024" } } } as any, work);
const installed = { skip: !!await missing() && "Miri is not installed here, and it is optional" };
const lib = (content: string) => ({ path: "src/lib.rs", content }), main = (content: string) => ({ path: "src/main.rs", content });
const deep = (body: string) => [{ path: "tests/deep.rs", content: `use exercise::*;\n#[test]\nfn deep() {\n${body}\n}\n` }];
const where = (r: WatchReport) => r.findings.flatMap(d => d.spans.filter(s => s.primary).map(s => `${s.path}:${s.line}`));

// ---- what it finds
const finds: [string, any, RegExp, string][] = [
  ["memory that is used after it moved", { files: [lib("pub fn first(v: &mut Vec<u32>) -> u32 {\n    let p = v.as_ptr();\n    v.push(4);\n    v.shrink_to_fit();\n    unsafe { *p }\n}\n")], tests: deep("first(&mut vec![1, 2, 3]);") }, /Undefined Behavior/, "src/lib.rs:5"],
  ["memory that nobody gives back", { files: [lib("pub fn lose() {\n    std::mem::forget(Box::new(3));\n}\n")], tests: deep("lose();") }, /memory leaked/, "src/lib.rs:2"],
  ["a mistake that shows only inside the standard library", { files: [lib("pub fn bad(v: &[u8]) -> u8 {\n    let s = unsafe { std::slice::from_raw_parts(v.as_ptr(), 100) };\n    s.iter().copied().max().unwrap()\n}\n")], tests: deep("bad(&[1, 2]);") }, /Undefined Behavior/, "src/lib.rs:2"],
  ["two threads that change the same place", { files: [main("static mut N: u32 = 0;\nfn main() {\n    let t = std::thread::spawn(|| unsafe { N += 1 });\n    unsafe { N += 1 };\n    t.join().unwrap();\n}\n")] }, /Data race/, "src/main.rs:3"],
  ["a program that waits for itself", { files: [main("use std::sync::Mutex;\nfn main() {\n    let m = Mutex::new(1);\n    let _a = m.lock();\n    let _b = m.lock();\n}\n")] }, /deadlock/i, "src/main.rs:5"],
];
for (const [what, job, says, at] of finds) test(`it finds ${what}, and says where`, installed, async () => {
  const r = await runner.watch(job);
  assert.equal(r.state, "found", JSON.stringify(r));
  assert.match(r.findings[0].message, says);
  assert.ok(where(r).includes(at), where(r).join());
  assert.ok(r.findings[0].marks?.length, "the message has its colours");
  for (const d of r.findings) assert.doesNotMatch(d.rendered, /\x1b|\/tmp\/|els-hidden/); // no codes for colours, and no folder of ours
});
test("sound code is fine, and what it printed is shown", installed, async () => {
  const r = await runner.watch({ files: [main("fn main() {\n    let name = std::env::args().nth(1).unwrap();\n    println!(\"hello {name}\");\n}\n")], args: ["you"] });
  assert.deepEqual([r.state, r.output, r.findings], ["ok", "hello you", []]);
  assert.equal((await runner.watch({ files: [lib("pub fn one() -> u8 { 1 }\n")], tests: deep("assert_eq!(one(), 1);") })).state, "ok");
  assert.equal((await runner.watch({ files: [lib("pub fn one() -> u8 { 1 }\n#[test]\nfn t() { assert_eq!(one(), 1); }\n")] })).state, "ok"); // its own tests, where there is no program
});
test("an ordinary mistake is no hidden one", installed, async () => {
  const failed = await runner.watch({ files: [lib("pub fn one() -> u8 { 2 }\n")], tests: deep("assert_eq!(one(), 1);") });
  assert.deepEqual([failed.state, failed.findings], ["failed", []]);
  const broken = await runner.watch({ files: [main("fn main() {\n    let x: u8 = \"a\";\n}\n")] });
  assert.deepEqual([broken.state, broken.diagnostics[0].code, broken.findings], ["build-failed", "E0308", []]);
});
test("what it can't follow is not called a mistake", installed, async () => {
  const r = await runner.watch({ files: [lib("pub fn start() {\n    let _ = std::process::Command::new(\"true\").status();\n}\n")], tests: deep("start();") });
  assert.equal(r.state, "cannot");
  assert.match(r.findings[0].message, /unsupported operation/);
});
test("code can't behave while it is watched, and misbehave otherwise", installed, async () => {
  for (const code of ["pub fn lose() {\n    if !cfg!(miri) {\n        std::mem::forget(Box::new(3));\n    }\n}\n", "#[cfg(miri)]\npub fn lose() {}\n#[cfg(not(miri))]\npub fn lose() {\n    std::mem::forget(Box::new(3));\n}\n", "#[cfg_attr(miri, ignore)]\npub fn lose() {}\n", "#[cfg(r#miri)]\npub fn lose() {}\n"]) {
    const r = await runner.watch({ files: [lib(code)], tests: deep("lose();") });
    assert.deepEqual([r.state, /so it can do something else/.test(r.findings[0].message)], ["cannot", true], code);
  }
  assert.equal((await runner.watch({ files: [lib("// miri would like this\npub fn admire() -> &'static str { \"miri\" }\n")], tests: deep("admire();") })).state, "ok");
});
test("the settings of this computer do not change what it says", installed, async () => {
  Object.assign(process.env, { MIRIFLAGS: "-Zmiri-ignore-leaks -Zmiri-disable-isolation", RUSTFLAGS: "--cfg miri_off" });
  try { assert.equal((await runner.watch({ files: [lib("pub fn lose() {\n    std::mem::forget(Box::new(3));\n}\n")], tests: deep("lose();") })).state, "found"); } finally { delete process.env.MIRIFLAGS; delete process.env.RUSTFLAGS; }
});

// ---- right answers that it would refuse by itself
const fine: [string, string, string][] = [
  ["two parts of a list by way of pointers", "pub fn halves(v: &mut [i32]) -> (&mut [i32], &mut [i32]) {\n    let at = v.len() / 2;\n    let (a, b) = (v.as_mut_ptr(), unsafe { v.as_mut_ptr().add(at) });\n    unsafe { (std::slice::from_raw_parts_mut(a, at), std::slice::from_raw_parts_mut(b, v.len() - at)) }\n}\n", "let mut v = [1, 2, 3, 4];\nlet (a, b) = halves(&mut v);\na[0] = b[0];\nb[1] = a[1];\nassert_eq!(v, [3, 2, 3, 2]);"],
  ["a sine that is compared exactly", "pub fn wave(x: f64) -> f64 {\n    x.sin()\n}\n", "for i in 0..50 {\n    let x = i as f64 / 7.0;\n    assert_eq!(wave(x), wave(x));\n}"],
  ["a thread that nobody waits for", "use std::sync::mpsc;\npub fn ask() -> i32 {\n    let (send, receive) = mpsc::channel();\n    std::thread::spawn(move || {\n        send.send(3).unwrap();\n        loop {\n            std::thread::yield_now();\n        }\n    });\n    receive.recv().unwrap()\n}\n", "assert_eq!(ask(), 3);"],
  ["the time of day, in a thread that nobody waits for", "use std::time::SystemTime;\npub fn later() -> bool {\n    std::thread::spawn(|| loop {\n        std::thread::yield_now();\n    });\n    SystemTime::now() > SystemTime::UNIX_EPOCH\n}\n", "assert!(later());"],
];
for (const [what, code, body] of fine) test(`it accepts ${what}`, installed, async () => {
  const r = await runner.watch({ files: [lib(code)], tests: deep(body) });
  assert.equal(r.state, "ok", JSON.stringify(r));
});
test("a program can read what is typed, and print what looks like a message of the tool", installed, async () => {
  const read = await runner.watch({ files: [main("fn main() {\n    let mut s = String::new();\n    std::io::stdin().read_line(&mut s).unwrap();\n    println!(\"hello {}\", s.trim());\n}\n")], stdin: "you\n" });
  assert.deepEqual([read.state, read.output], ["ok", "hello you"]);
  const log = '{"level":"error","message":"Undefined Behavior: no"}', logs = await runner.watch({ files: [main(`fn main() {\n    eprintln!("{}", r#"${log}"#);\n    eprintln!("{}", r#"{"level":"error","message":5}"#);\n}\n`)] });
  assert.deepEqual([logs.state, logs.output], ["ok", `${log}\n{"level":"error","message":5}`]);
});
test("a program that ends by itself with an error failed in the ordinary way", installed, async () => {
  for (const [body, says] of [["std::process::exit(3)", ""], ["panic!(\"no\")", "panicked at src/main.rs:2"], ["std::process::abort()", "the program aborted execution"]]) {
    const r = await runner.watch({ files: [main(`fn main() {\n    ${body}\n}\n`)] });
    assert.deepEqual([r.state, r.output.includes(says), r.findings], ["failed", true, []], JSON.stringify(r));
  }
});
test("tests that end before they are over do not count as fine", installed, async () => {
  const r = await runner.watch({ files: [lib("pub fn leave() {\n    std::process::exit(0);\n}\n")], tests: deep("leave();") });
  assert.equal(r.state, "failed");
  assert.match(r.output, /ended before the tests were over/);
});
test("a mistake in a file that the program uses is shown like any other", installed, async () => {
  const r = await runner.watch({ files: [lib("pub fn one() -> u8 {\n    \"1\"\n}\n"), main("fn main() {\n    println!(\"{}\", exercise::one());\n}\n")] });
  assert.deepEqual([r.state, r.diagnostics.map(d => [d.code, d.spans[0].path, d.spans[0].line])], ["build-failed", [["E0308", "src/lib.rs", 2]]]);
});

// ---- threads
const meet = (code: string, check: string) => ({ files: [lib(`use std::sync::{Mutex, atomic::{AtomicU32, Ordering::SeqCst}};\n${code}`)], tests: deep(`let start = std::sync::Barrier::new(2);\nstd::thread::scope(|s| {\n    for me in 0..2 {\n        let start = &start;\n        s.spawn(move || {\n            start.wait();\n            for _ in 0..25 {\n                turn(me);\n            }\n        });\n    }\n});\n${check}`) });
test("a mistake that shows only in some orders of the threads is found, with the same message each time", installed, async () => {
  const count = meet("pub static N: AtomicU32 = AtomicU32::new(0);\npub fn turn(_: usize) {\n    let n = N.load(SeqCst);\n    N.store(n + 1, SeqCst);\n}\npub fn unused(_: Mutex<u8>) {}\n", "assert_eq!(N.load(std::sync::atomic::Ordering::SeqCst), 50);");
  const [a, b] = [await runner.watch({ ...count, orders: 8 }), await runner.watch({ ...count, orders: 8 })];
  assert.deepEqual([a.state, b.state], ["failed", "failed"]);
  assert.match(a.output, /left: \d+/);
  assert.equal(/left: \d+/.exec(a.output)![0], /left: \d+/.exec(b.output)![0]);
  assert.doesNotMatch(a.output, /seed/i);
  assert.equal(a.output.match(/running 1 test/g)?.length, 1, "only one order is shown");
  const locks = meet("static L: [Mutex<i32>; 2] = [Mutex::new(9), Mutex::new(9)];\npub fn turn(me: usize) {\n    let mut from = L[me].lock().unwrap();\n    let mut to = L[1 - me].lock().unwrap();\n    *from -= 1;\n    *to += 1;\n}\npub fn unused(n: &AtomicU32) -> u32 {\n    n.load(SeqCst)\n}\n", "");
  const r = await runner.watch({ ...locks, orders: 8 });
  assert.deepEqual([r.state, /deadlock/.test(r.findings[0]?.message)], ["found", true], JSON.stringify(r));
  const waits = r.findings[0].spans.find(s => s.primary)!;
  assert.deepEqual([waits.path, [4, 5].includes(waits.line)], ["src/lib.rs", true], "the first message leads to the learner's code");
});
test("right code with threads passes in every order", installed, async () => {
  const r = await runner.watch({ ...meet("pub static N: AtomicU32 = AtomicU32::new(0);\npub fn turn(_: usize) {\n    N.fetch_add(1, SeqCst);\n}\npub fn unused(_: Mutex<u8>) {}\n", "assert_eq!(N.load(std::sync::atomic::Ordering::SeqCst), 50);"), orders: 8 });
  assert.equal(r.state, "ok", JSON.stringify(r));
});

// ---- when the tool or the computer is at fault
test("a program that takes more and more memory is stopped", installed, async () => {
  const r = await runner.watch({ files: [main("fn main() {\n    let mut s = String::from(\"a\");\n    loop {\n        s = format!(\"{s}{s}\");\n        if s.is_empty() {\n            break;\n        }\n    }\n}\n")] });
  assert.equal(r.state, "too-much");
});
test("when the tool itself goes wrong, nobody's code is blamed", installed, async () => {
  const folder = join(work, "broken"), cargo = join(folder, "cargo"), real = execFileSync("sh", ["-c", "command -v cargo"], { encoding: "utf8" }).trim(), path = process.env.PATH;
  mkdirSync(folder, { recursive: true });
  const broken: [string, string, RegExp][] = [
    ["error: internal compiler error: compiler/x.rs:1:1: broken MIR", "101", /itself crashed/],
    ["error: test failed, to rerun pass `--test deep`\nCaused by:\n  process didn't exit successfully: `cargo-miri runner` (signal: 9, SIGKILL: kill)", "101", /did not finish/],
    ["error: could not write output to /x: No space left on device", "101", /did not finish/],
    ["error: failed to download `syn`: could not connect to server", "101", /did not finish/],
  ];
  try {
    process.env.PATH = `${folder}${delimiter}${path}`;
    for (const [says, code, title] of broken) {
      writeFileSync(join(folder, "says"), `${says}\n`);
      writeFileSync(cargo, `#!/bin/sh\nif [ "$2" = miri ] && [ "$3" = test ]; then cat '${join(folder, "says")}' >&2; exit ${code}; fi\nexec '${real}' "$@"\n`);
      chmodSync(cargo, 0o755);
      const r = await runner.watch({ files: [lib("pub fn one() -> u8 { 1 }\n")], tests: deep("one();") });
      assert.deepEqual([r.state, title.test(r.problem?.title ?? "")], ["problem", true], `${says}\n${JSON.stringify(r)}`);
    }
    // a later version may not know a setting any more
    writeFileSync(cargo, `#!/bin/sh\nif [ "$2" = miri ] && [ "$3" = test ]; then case "$MIRIFLAGS" in *tree-borrows*) echo '{"$message_type":"diagnostic","message":"unknown unstable option: \`miri-tree-borrows\`","level":"error","spans":[],"children":[],"rendered":""}' >&2; exit 1;; esac; fi\nexec '${real}' "$@"\n`);
    assert.equal((await runner.watch({ files: [lib("pub fn one() -> u8 { 1 }\n")], tests: deep("one();") })).state, "ok");
  } finally { process.env.PATH = path; }
});

// ---- exercises that are judged with it
const watched = { tests: [{ path: "tests/memory.rs", content: "#[test]\nfn gives_back() {\n    assert_eq!(exercise::one(), 1);\n}\n" }] };
const sound = "pub fn one() -> i32 {\n    1\n}\n", leaks = "pub fn one() -> i32 {\n    std::mem::forget(Box::new(3));\n    1\n}\n", ordinary = [{ path: "tests/one.rs", content: "#[test]\nfn is_one() {\n    assert_eq!(exercise::one(), 1, \"one()\");\n}\n" }];
const task = (code: string, more = {}) => judge(runner, { files: [lib(code)], tests: ordinary, watched, ...more });
test("a hidden mistake keeps an answer from passing, although every test passes", installed, async () => {
  const bad = await task(leaks), good = await task(sound);
  assert.deepEqual([good.passed, good.watched?.state, bad.passed, bad.problem, bad.tests?.state, bad.watched?.state], [true, "ok", false, false, "passed", "found"]);
  assert.deepEqual(caughtBy(bad), ["Miri"]);
  assert.match(whatTheAppShows(bad), /^all 1 tests pass, but Miri finds a hidden mistake: memory leaked/);
  assert.match(whyItSaysSo(bad), /src\/lib\.rs:2/);
});
test("the slow run and the style come only after the tests, one after the other", installed, async () => {
  const wrong = await task(sound.replace("1\n", "2\n"));
  assert.deepEqual([wrong.passed, wrong.watched, wrong.style], [false, undefined, undefined]);
  const both = await task(leaks.replace("    1\n", "    return 1;\n"), { style: { rules: ["clippy::needless_return"] } });
  assert.deepEqual([both.watched?.state, both.style], ["found", undefined]);
  const style = await task(sound.replace("1\n", "return 1;\n"), { style: { rules: ["clippy::needless_return"] } });
  assert.deepEqual([style.passed, style.watched?.state, caughtBy(style)], [false, "ok", ["clippy::needless_return"]]);
});
test("an answer that the watched tests can't use is told so by the compiler", installed, async () => {
  const v = await task(sound, { watched: { tests: [{ path: "tests/memory.rs", content: "#[test]\nfn gives_back() {\n    exercise::two();\n}\n" }] } });
  assert.deepEqual([v.passed, v.problem, v.watched?.state, v.watched?.diagnostics[0].code, caughtBy(v)], [false, false, "build-failed", "E0425", ["Miri: build-failed"]]);
});

const some = (kind: string, code: (i: number) => string) => Array.from({ length: 10 }, (_, i) => `// === ${kind}: ${kind} ${i}\n${code(i)}\n`).join("\n");
async function complaints(wrong: (i: number) => string, tests = watched.tests) {
  const folder = temp("check"), c = course(), t = unit(c, "task");
  writeFileSync(join(folder, "trials.rs"), some("accept", i => sound.replace("1\n", `${i} + 1 - ${i}\n`)) + some("reject", wrong));
  Object.assign(t, { trials: { from: "trials.rs" }, optional: true, watched: { tests } });
  const loaded = parseCourse(c, folder);
  assert.ok(!isBroken(loaded), JSON.stringify(loaded));
  const [done] = await checkCourse(loaded, temp("work"), { only: ["task"] });
  return done.results.filter(r => !r.ok).map(r => `${r.what}: ${r.detail}`);
}
test("an exercise with the slow run needs a wrong answer that only this run finds", { ...installed, timeout: 300_000 }, async () => {
  const none = await complaints(i => sound.replace("1\n", `${i + 2}\n`));
  assert.equal(none.length, 1, none.join("\n"));
  assert.match(none[0], /^there is a wrong answer that only the slow run finds: every wrong answer is caught by the ordinary tests already/);
  assert.deepEqual(await complaints(i => i ? sound.replace("1\n", `${i + 2}\n`) : leaks), []);
});

test("several orders of threads belong to the tests of the slow run", () => {
  const watch = (more: object) => (c: any) => { unit(c, "task").watched = { ...watched, ...more }; };
  assert.deepEqual(errors(watch({ orders: 8 })), []);
  assert.match(errors(watch({ orders: 1 })).join(), /orders/);
});

// ---- macros written out
test("code is shown with its macros written out, without what the compiler always adds", async () => {
  const r = await runner.expand({ files: [main("#[derive(Clone)]\nstruct Point {\n    x: i32,\n}\nmacro_rules! twice {\n    ($e:expr) => {\n        $e + $e\n    };\n}\nfn main() {\n    println!(\"{}\", twice!(Point { x: 1 }.clone().x));\n}\n")] });
  assert.equal(r.state, "ok", JSON.stringify(r));
  assert.match(r.code, /impl ::core::clone::Clone for Point/);
  assert.match(r.code, /Point \{ x: 1 \}\.clone\(\)\.x \+ Point \{ x: 1 \}\.clone\(\)\.x/);
  assert.doesNotMatch(r.code, /prelude_import|extern crate std|macro_use/);
  assert.match(r.code, /^struct Point/m);
});
test("a library can be written out as well, and broken code says what is wrong", async () => {
  const r = await runner.expand({ files: [lib("macro_rules! make {\n    ($n:ident) => {\n        pub fn $n() -> u8 {\n            1\n        }\n    };\n}\nmake!(first);\nmake!(second);\n")] });
  assert.match(r.code, /pub fn first\(\) -> u8 \{\s+1\s+\}\s+pub fn second\(\)/);
  const broken = await runner.expand({ files: [main("fn main() {\n    nope!();\n}\n")] });
  assert.deepEqual([broken.state, broken.code, broken.diagnostics.length > 0], ["build-failed", "", true]);
});

// ---- the course format
test("the author is told when a unit needs the tool and can't be skipped", installed, async () => {
  const notes = async (more: object) => {
    const c = course();
    c.modules[0].units.push({ id: "read", type: "lesson", title: "Read", blocks: [{ type: "program", files: [{ path: "src/main.rs", content: "fn main() {}\n", editable: true }], actions: ["run", "watch"] }], ...more });
    const loaded = parseCourse(c, temp("empty"));
    assert.ok(!isBroken(loaded), JSON.stringify(loaded));
    const [done] = await checkCourse(loaded, temp("work"), { only: ["read"] });
    assert.ok(done.ok, JSON.stringify(done.results));
    return done.results.filter(r => r.note).map(r => r.what);
  };
  assert.deepEqual([await notes({}), await notes({ optional: true })], [["it needs a tool that not everybody has, so it should be optional"], []]);
});
test("a program says what the two buttons have to show", () => {
  const program = (more: object) => (c: any) => { c.modules[0].units.push({ id: "read", type: "lesson", title: "Read", blocks: [{ type: "program", files: [{ path: "src/main.rs", content: "fn main() {}", editable: true }], outcome: { builds: true }, ...more }] }); };
  assert.deepEqual(errors(program({ actions: ["run", "watch"], finds: "Data race" })), []);
  assert.deepEqual(errors(program({ actions: ["expand"], expands: ["impl Clone"] })), []);
  assert.match(errors(program({ actions: ["run"], finds: "Data race" })).join(), /finds needs the action watch/);
  assert.match(errors(program({ actions: ["run", "expand"] })).join(), /expand and expands go together/);
  assert.match(errors(program({ actions: ["run"], expands: ["impl"] })).join(), /expand and expands go together/);
});
