// The slow run that finds hidden mistakes, exercises that are judged with it, and code with its macros written out.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  const r = await runner.watch({ files: [lib("pub fn read() {\n    let _ = std::fs::read_to_string(\"x\");\n}\n")], tests: deep("read();") });
  assert.equal(r.state, "cannot");
  assert.match(r.findings[0].message, /unsupported operation/);
});
test("code can't behave while it is watched, and misbehave otherwise", installed, async () => {
  for (const code of ["pub fn lose() {\n    if !cfg!(miri) {\n        std::mem::forget(Box::new(3));\n    }\n}\n", "#[cfg(miri)]\npub fn lose() {}\n#[cfg(not(miri))]\npub fn lose() {\n    std::mem::forget(Box::new(3));\n}\n", "#[cfg_attr(miri, ignore)]\npub fn lose() {}\n"]) {
    const r = await runner.watch({ files: [lib(code)], tests: deep("lose();") });
    assert.deepEqual([r.state, /so it can do something else/.test(r.findings[0].message)], ["cannot", true], code);
  }
  assert.equal((await runner.watch({ files: [lib("// miri would like this\npub fn admire() -> &'static str { \"miri\" }\n")], tests: deep("admire();") })).state, "ok");
});
test("the settings of this computer do not change what it says", installed, async () => {
  Object.assign(process.env, { MIRIFLAGS: "-Zmiri-ignore-leaks -Zmiri-disable-isolation", RUSTFLAGS: "--cfg miri_off" });
  try { assert.equal((await runner.watch({ files: [lib("pub fn lose() {\n    std::mem::forget(Box::new(3));\n}\n")], tests: deep("lose();") })).state, "found"); } finally { delete process.env.MIRIFLAGS; delete process.env.RUSTFLAGS; }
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
