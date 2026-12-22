import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import rust from "../runners/rust/runner.ts";

const work = mkdtempSync(join(tmpdir(), "els-rust-")), o = { edition: "2024" };
after(() => rmSync(work, { recursive: true, force: true }));
const main = (body: string) => [{ path: "src/main.rs", content: body }];
const run = (body: string, more = {}) => rust.run({ files: main(body), ...more }, o, work);
const check = (lib: string, tests: string, more = {}) => rust.test({ files: [{ path: "src/lib.rs", content: lib }], tests: [{ path: "tests/t.rs", content: tests }], ...more }, o, work);

test("setup proves that Rust works", async () => {
  const s = await rust.setup(o, work);
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.equal(s.tools.length, 3);
});

test("a program that works", async () => {
  const r = await run('fn main() { println!("hi {}", std::env::args().nth(1).unwrap()); }', { args: ["there"] });
  assert.deepEqual([r.state, r.stdout, r.diagnostics.length], ["ok", "hi there\n", 0]);
});

test("typed input reaches the program", async () => {
  const r = await run("fn main() { let mut s = String::new(); std::io::stdin().read_line(&mut s).unwrap(); print!(\"{}\", s.trim().len()); }", { stdin: "four\n" });
  assert.deepEqual([r.state, r.stdout], ["ok", "4"]);
});

test("a compiler error keeps its code and its place", async () => {
  const r = await run('fn main() {\n    let a = String::from("x");\n    drop(a);\n    println!("{a}");\n}');
  assert.equal(r.state, "build-failed");
  const [d] = r.diagnostics;
  assert.deepEqual([d.code, d.level], ["E0382", "error"]);
  assert.equal(d.spans.find(s => s.primary)!.line, 4);
  assert.match(d.rendered, /value borrowed here after move/);
});

test("a syntax error has no code but is still the learner's to fix", async () => {
  const r = await run("fn main() { let x = ; }");
  assert.deepEqual([r.state, r.diagnostics[0].code], ["build-failed", undefined]);
});

test("a crash is not a compiler error", async () => {
  const r = await run("fn main() { let v: Vec<i32> = vec![]; println!(\"before\"); println!(\"{}\", v[0]); }");
  assert.deepEqual([r.state, r.exitCode, r.stdout], ["crashed", 101, "before\n"]);
  assert.match(r.stderr, /index out of bounds/);
});

test("endless recursion is a crash", async () => {
  const r = await run("#[allow(unconditional_recursion)]\nfn f(n: u64) -> u64 { f(n + 1) + 1 }\nfn main() { println!(\"{}\", f(0)); }");
  assert.equal(r.state, "crashed");
});

test("an endless loop is stopped", async () => {
  const r = await run("fn main() { loop { std::hint::spin_loop() } }", { seconds: 1 });
  assert.equal(r.state, "timed-out");
});

test("endless printing is stopped and cut short", async () => {
  const r = await run('fn main() { loop { println!("again"); } }', { seconds: 10 });
  assert.equal(r.state, "too-much-output");
  assert.ok(r.stdout.length <= 256 * 1024);
});

test("a run can be stopped by hand", async () => {
  const stop = new AbortController();
  const r = await run('fn main() { println!("up"); loop { std::thread::sleep(std::time::Duration::from_secs(1)) } }', { seconds: 60, signal: stop.signal, onOutput: () => stop.abort() });
  assert.deepEqual([r.state, r.stdout], ["stopped", "up\n"]);
});

const double = "pub fn double(n: i32) -> i32 { n * 2 }";
const tests = `use exercise::double;
#[test] fn small() { assert_eq!(double(2), 4, "double(2)"); }
#[test] fn negative() { assert_eq!(double(-3), -6, "double(-3)"); }`;

test("tests that pass", async () => {
  const r = await check(double, tests);
  assert.deepEqual([r.state, r.tests.map(t => t.state)], ["passed", ["passed", "passed"]]);
});

test("a failed test says what was called, what came back and what was expected", async () => {
  const r = await check('pub fn double(n: i32) -> i32 { println!("got {n}"); n + 2 }', tests);
  assert.equal(r.state, "failed");
  assert.equal(r.tests.find(t => t.name === "small")!.state, "passed");
  const bad = r.tests.find(t => t.name === "negative")!;
  assert.deepEqual([bad.called, bad.got, bad.expected, bad.output], ["double(-3)", "-1", "-6", "got -3"]);
});

test("a multi-line text is read back whole", async () => {
  const r = await check('pub fn f() -> String { "a\\nb".into() }', '#[test] fn t() { assert_eq!(exercise::f(), "a\\nc", "f()"); }');
  assert.deepEqual([r.tests[0].got, r.tests[0].expected], ['"a\\nb"', '"a\\nc"']);
});

test("unfinished code is named as such", async () => {
  const r = await check("pub fn double(_n: i32) -> i32 { todo!() }", tests);
  assert.match(r.tests[0].message!, /todo!\(\)/);
  assert.deepEqual(r.tests[0].at, { path: "src/lib.rs", line: 1 });
});

test("a panic in the learner's code points at their line", async () => {
  const r = await check("pub fn double(n: i32) -> i32 {\n    let v: Vec<i32> = vec![];\n    v[n as usize]\n}", tests);
  assert.match(r.tests.find(t => t.name === "small")!.message!, /Your code panicked: index out of bounds/);
  assert.equal(r.tests.find(t => t.name === "small")!.at!.line, 3);
});

test("a changed signature is not blamed on the tests", async () => {
  const r = await check("pub fn double(n: String) -> String { n }", tests);
  assert.equal(r.state, "tests-do-not-fit");
});

test("broken code wins over tests that cannot be built", async () => {
  const r = await check("pub fn double(n: i32) -> i32 { m }", tests);
  assert.deepEqual([r.state, r.diagnostics[0].code], ["build-failed", "E0425"]);
});

test("one endless test does not hide the others", async () => {
  const r = await check("pub fn double(n: i32) -> i32 { while n < 0 {} n * 2 }", tests, { seconds: 1 });
  assert.deepEqual(Object.fromEntries(r.tests.map(t => [t.name, t.state])), { small: "passed", negative: "timed-out" });
});

test("leaving the program early does not count as a pass", async () => {
  const r = await check("pub fn double(_n: i32) -> i32 { std::process::exit(0) }", tests);
  assert.deepEqual([r.state, r.tests[0].state], ["failed", "crashed"]);
});

test("printing a fake pass does not count as a pass", async () => {
  const r = await check('pub fn double(n: i32) -> i32 { println!("test result: ok. 1 passed"); n }', tests);
  assert.equal(r.state, "failed");
});

test("the old result is never reused, even if the clock jumps back", async () => {
  assert.equal((await check(double, tests)).state, "passed");
  const target = join(work, "main/target"), later = new Date(Date.now() + 2 * 60 * 60 * 1000);
  for (const f of readdirSync(target, { recursive: true, encoding: "utf8" })) utimesSync(join(target, f), later, later);
  assert.equal((await check("pub fn double(n: i32) -> i32 { n }", tests)).state, "failed");
});

test("a missing compiler is a problem with the setup, never a wrong answer", async t => {
  if (["/opt/homebrew/bin/cargo", "/usr/local/bin/cargo"].some(existsSync)) return t.skip("Rust is installed for the whole machine here");
  const { PATH, HOME } = process.env;
  Object.assign(process.env, { PATH: "/nowhere", HOME: "/nowhere" });
  try {
    const r = await run("fn main() {}"), t = await check(double, tests), s = await rust.setup(o, work);
    assert.deepEqual([r.state, r.problem?.title], ["problem", "Rust is not installed"]);
    assert.deepEqual([t.state, t.problem?.title], ["problem", "Rust is not installed"]);
    assert.deepEqual([s.ok, s.tools.map(x => x.ok)], [false, [false, false]]);
    assert.match(s.tools[0].fix!, /rustup\.rs/);
  } finally { Object.assign(process.env, { PATH, HOME }); }
});

test("a broken Cargo.toml is not reported as a wrong answer", async () => {
  const r = await rust.run({ files: [...main("fn main() {}"), { path: "Cargo.toml", content: "nonsense" }] }, o, work);
  assert.deepEqual([r.state, r.problem!.title], ["problem", "Cargo stopped before compiling"]);
});
