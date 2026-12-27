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
  assert.doesNotMatch(d.rendered, /\x1b/);
  const marked = (as: string) => d.marks!.filter(m => m.as === as).map(m => d.rendered.slice(m.from, m.to));
  assert.equal(marked("bad")[0], "error[E0382]");
  assert.ok(marked("bad").includes("value borrowed here after move") && marked("strong").includes("value moved here") && marked("dim").includes("|"), JSON.stringify(d.marks));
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
  assert.ok(r.stdout.length <= 8 * 1024 * 1024);
  assert.ok(r.seconds! < 5, "it should not have to wait for the time limit");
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

test("a broken Cargo.toml is named as the cause", async () => {
  const r = await rust.run({ files: [...main("fn main() {}"), { path: "Cargo.toml", content: "nonsense" }] }, o, work);
  assert.equal(r.state, "build-failed");
  assert.match(r.diagnostics[0].rendered, /Cargo\.toml/);
});

test("a package may have any name, wherever its Cargo.toml says it", async () => {
  for (const toml of ['[package]\nauthors = ["Me"]\nname = "my-till"\nversion = "0.1.0"\nedition = "2024"\n', '[ package ] # mine\nkeywords = [\n  "a",\n]\nname = "my-till"\nedition = "2024"\n', '[lib]\nname = "other"\n\n[package]\nname = "my-till"\nedition = "2024"\n', 'package.name = "my-till"\npackage.edition = "2024"\n', 'package = { edition = "2024", name = "my-till" }\n']) {
    const r = await rust.test({ files: [{ path: "src/lib.rs", content: "pub fn one() -> i32 { 1 }" }, { path: "Cargo.toml", content: toml }], tests: [{ path: "tests/a.rs", content: "#[test] fn a() { assert_eq!(exercise::one(), 1); }" }] }, o, work);
    assert.equal(r.state, "passed", `${toml}\n${JSON.stringify(r.diagnostics)}`);
  }
});

// ---- grading must not depend on luck, on the computer, or on how a value is stored

const pass = (body: string) => `pub fn pass(text: String) -> String { ${body} }`;
const same = `mod track;
#[test] fn same() { let t = String::from("some text"); let f = track::follow(&t); assert!(f.is(&exercise::pass(t)), "copy"); }`;
const kept: Record<string, string> = {
  "handed back": "text",
  "grown": "let mut t = text; t.push_str(&\"x\".repeat(5000)); t",
  "shrunk": "let mut t = text; t.reserve(5000); t.shrink_to_fit(); t",
  "sent through a box": "text.into_boxed_str().into_string()",
  "sent through bytes": "String::from_utf8(text.into_bytes()).unwrap()",
  "sent through a thread": "std::thread::spawn(move || text).join().unwrap()",
  "swapped into another variable": "let mut a = text; let mut b = String::from(\"other\"); std::mem::swap(&mut a, &mut b); b",
  "added to with +": "text + \"!\"",
  "kept beside a copy": "let copy = text.clone(); drop(copy); text",
};
const copied: Record<string, string> = {
  "cloned": "text.clone()",
  "formatted": "format!(\"{text}\")",
  "collected from its characters": "text.chars().collect()",
  "put where the freed text was": "let a = text.clone(); drop(text); let b = a.clone(); drop(a); b.clone()",
  "replaced": "drop(text); String::from(\"some text\")",
};
for (const [want, answers] of [["passed", kept], ["failed", copied]] as const) for (const [how, body] of Object.entries(answers))
  test(`a text that is ${how} counts as ${want === "passed" ? "the same text" : "a copy"}`, async () => {
    const r = await check(pass(body), same);
    assert.equal(r.state, want, JSON.stringify(r));
  });

test("an answer that is only right by chance fails", async () => {
  const r = await check("pub fn first() -> i32 { *std::collections::HashSet::from([1, 2]).iter().next().unwrap() }", '#[test] fn one() { assert_eq!(exercise::first(), 1, "first()"); }');
  assert.equal(r.state, "failed");
});

test("a program that did not get its turn is not called endless", async () => {
  // sleeping stands in for a busy computer: time passes, and hardly any work is done
  const slow = "pub fn double(n: i32) -> i32 { std::thread::sleep(std::time::Duration::from_millis(1500)); n * 2 }";
  assert.equal((await check(slow, '#[test] fn t() { assert_eq!(exercise::double(2), 4, "double(2)"); }', { seconds: 1 })).state, "passed");
});

test("a lot of printing does not hide what went wrong", async () => {
  const r = await check('pub fn double(n: i32) -> i32 { for i in 0..30_000 { println!("line {i}"); } n }', tests);
  const small = r.tests.find(t => t.name === "small")!;
  assert.deepEqual([small.state, small.got], ["failed", "2"]);
  assert.ok(small.output!.length < 5000 && small.output!.endsWith("line 29999"));
});

test("tests that depend on addresses, spare room or the clock are reported", () => {
  const found = (content: string) => rust.testProblems!([{ path: "tests/t.rs", content }]).length;
  for (const bad of ["a.as_ptr() == b", "std::ptr::eq(&a, &b)", 'format!("{:p}", a)', 'println!("{a:p}")', "s.capacity()", "Instant::now()"]) assert.equal(found(bad), 1, bad);
  for (const fine of ['assert_eq!(f(), "a:b")', "track::follow(&a)", 'println!("{a:?}")']) assert.equal(found(fine), 0, fine);
});

// ---- tests that start the learner's program
const starts = (body: string, name = "exercise") => `use std::process::{Command, Stdio};\nuse std::io::Write;\nfn go(args: &[&str], typed: &str) -> std::process::Output {\n    let mut p = Command::new(env!("CARGO_BIN_EXE_${name}")).args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();\n    let _ = p.stdin.take().unwrap().write_all(typed.as_bytes());\n    p.wait_with_output().unwrap()\n}\n${body}`;
const adds = 'fn main() {\n    let mut sum: i32 = std::env::args().skip(1).map(|a| a.parse::<i32>().unwrap()).sum();\n    for line in std::io::stdin().lines() {\n        match line.unwrap().parse::<i32>() {\n            Ok(n) => sum += n,\n            Err(e) => { eprintln!("{e}"); std::process::exit(3) }\n        }\n    }\n    println!("{sum}");\n    std::fs::write("seen.txt", sum.to_string()).unwrap();\n}\n';
const program = (files: { path: string; content: string }[], body: string, more = {}) => rust.test({ files, tests: [{ path: "tests/t.rs", content: starts(body, (more as { name?: string }).name?.replaceAll("-", "_")) }], ...more }, o, work);

test("a test can start the program, give it arguments, type into it and see how it ends", async () => {
  const body = '#[test]\nfn sums() {\n    let r = go(&["1", "2"], "3\\n4\\n");\n    assert_eq!((r.stdout, r.status.code()), (b"10\\n".to_vec(), Some(0)));\n    assert_eq!(std::fs::read_to_string("seen.txt").unwrap(), "10");\n}\n#[test]\nfn fails() {\n    assert!(!std::path::Path::new("seen.txt").exists());\n    let r = go(&[], "x\\n");\n    assert_eq!((r.stdout.len(), r.status.code()), (0, Some(3)));\n    assert!(String::from_utf8(r.stderr).unwrap().contains("invalid digit"));\n}\n';
  for (const files of [main(adds), [...main(`use exercise::two;\n${adds.replace("fn main() {", "fn main() {\n    assert_eq!(two(), 2);")}`), { path: "src/lib.rs", content: "pub fn two() -> i32 { 2 }" }]]) {
    const r = await program(files, files.length > 1 ? `use exercise::two;\n#[test]\nfn lib() { assert_eq!(two(), 2); }\n${body}` : body);
    assert.deepEqual([r.state, r.tests.length], ["passed", files.length > 1 ? 3 : 2], JSON.stringify(r));
  }
  const named = await program([{ path: "src/main.rs", content: adds }, { path: "src/bin/other.rs", content: "fn main() {}" }], body, { name: "my-sums" });
  assert.equal(named.state, "passed", JSON.stringify(named));
});

test("a program that does not build, is missing or never ends is the learner's to fix", async () => {
  const body = "#[test]\nfn ends() { go(&[], \"\"); }", lib = { path: "src/lib.rs", content: "pub fn two() -> i32 { 2 }" };
  const broken = await program([...main("fn main() { let spare = 1; nothing(); }"), lib], body);
  assert.deepEqual([broken.state, broken.diagnostics.find(d => d.level === "error")!.code, broken.diagnostics.find(d => d.level === "error")!.spans[0].path], ["build-failed", "E0425", "src/main.rs"]);
  const absent = await program([lib], body);
  assert.deepEqual([absent.state, /src\/main\.rs` is missing/.test(absent.diagnostics[0].message)], ["build-failed", true]);
  const before = performance.now(), endless = await program([...main("fn main() { loop { std::hint::spin_loop() } }"), lib], body);
  assert.deepEqual([endless.state, endless.tests[0].state, performance.now() - before < 25_000], ["failed", "timed-out", true], JSON.stringify(endless));
  const warned = await program([...main("fn main() { let spare = 1; }"), lib], body);
  assert.deepEqual([warned.state, warned.diagnostics.map(d => d.level)], ["passed", ["warning"]]);
});
