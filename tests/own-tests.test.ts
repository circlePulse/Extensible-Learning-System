// Judging tests that a learner wrote: they have to accept every right version of the code and catch every broken one.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { caughtBy, judge, misses, versionName, type OwnTests } from "../engine/code-task.ts";
import { checkCourse } from "../engine/check.ts";
import { bindRunner } from "../engine/bind.ts";
import { isBroken, parseCourse } from "../engine/load.ts";
import { offers } from "../runners/rust/offers.ts";
import { errors, course, temp, unit } from "./helpers.ts";

const work = mkdtempSync(join(tmpdir(), "els-own-tests-"));
after(() => rmSync(work, { recursive: true, force: true }));
const runner = bindRunner({ runner: { id: "rust", options: { edition: "2024" } } } as any, work);

// "half" leaves open what happens to odd numbers
const lib = (body: string, more = "") => [{ path: "src/lib.rs", content: `pub fn half(n: i32) -> i32 { ${body} }\n${more}` }];
const own: OwnTests = { path: "tests/mine.rs", versions: [
  { title: "rounds up", right: true, why: "", files: lib("(n + n.rem_euclid(2)) / 2") },
  { title: "forgets negative numbers", right: false, why: "", files: lib("n.abs() / 2") },
  { title: "wrong for zero", right: false, why: "", files: lib("if n == 0 { 1 } else { n / 2 }") },
] };
const mine = (tests: string, o: Partial<OwnTests> = {}, code = lib("n / 2")) => judge(runner, { files: [...code, { path: "tests/mine.rs", content: `use exercise::half;\n${tests}` }], tests: [], own: { ...own, ...o }, editable: ["tests/mine.rs"] });
const good = "#[test] fn even() { assert_eq!((half(4), half(-4), half(0)), (2, -2, 0)); }";
const missed = (v: Awaited<ReturnType<typeof mine>>) => v.own!.state === "ok" ? misses(v.own!) : v.own!.state;

test("good tests pass, and each broken version names the test that caught it", async () => {
  const v = await mine("#[test] fn negative() { assert_eq!(half(-4), -2); }\n#[test] fn zero() { assert_eq!(half(0), 0); }");
  assert.deepEqual([v.passed, v.problem], [true, false]);
  assert.deepEqual(v.own!.versions.map(x => x.caughtBy), [undefined, undefined, "negative", "zero"]);
  assert.deepEqual([0, 1, 2, 3].map(i => versionName(v.own!, i)), ["Right version 1", "Right version 2", "Broken version 1", "Broken version 2"]);
});

test("a broken version that gets through is counted, by itself", async () => {
  const v = await mine("#[test] fn zero() { assert_eq!((half(0), half(8)), (0, 4)); }");
  assert.deepEqual([v.passed, missed(v)], [false, [2]]);
  assert.deepEqual(caughtBy(v, ["given", ...own.versions.map(x => x.title)]), ["forgets negative numbers"]);
});

test("tests that ask for more than the task are too strict, and then catch nothing", async () => {
  const v = await mine(`${good.replace("half(4)", "half(5)")}`); // 5 is left open: 2 or 3
  assert.deepEqual([v.passed, missed(v)], [false, [1, 2, 3]]);
  assert.match(v.own!.versions[1].tests[0].message!, /left: \(3, -2, 0\)\s+right: \(2, -2, 0\)/);
});

test("tests that only fail by accident catch nothing", async () => {
  const never = (body: string) => mine(`#[test] fn t() { ${body} }`);
  const slow = await never("while half(-4) != -2 || half(0) != 0 { std::thread::sleep(std::time::Duration::from_millis(5)) }");
  assert.deepEqual([slow.passed, missed(slow)], [false, [2, 3]]);
  assert.match(slow.own!.versions[2].why!, /ran out of time/);
  const quits = await never("if half(-4) != -2 || half(0) != 0 { std::process::exit(1) }");
  assert.deepEqual([quits.passed, missed(quits)], [false, [2, 3]]);
  assert.match(quits.own!.versions[2].why!, /ended the whole program/);
  const chance = await never("let c = std::collections::hash_map::RandomState::new(); if std::hash::BuildHasher::hash_one(&c, 1) % 2 == 0 { assert!(half(-4) == -2 && half(0) == 0) }");
  assert.deepEqual([chance.passed, chance.problem], [false, false]);
});

test("tests that are switched off, or are none, do not count", async () => {
  assert.equal(missed(await mine("pub fn helper() { half(1); }")), "no-tests");
  const off = await mine(good.replace("#[test]", "#[test] #[ignore]"));
  assert.deepEqual([off.passed, missed(off), off.own!.ignored], [false, "no-tests", ["even"]]);
  const some = await mine(`${good}\n#[test] #[ignore] fn later() { panic!() }`);
  assert.deepEqual([some.passed, some.own!.ignored], [true, ["later"]]);
  const forgotten = await mine("#[test] fn a() { assert_eq!(half(-4), -2); }\nfn zero() { assert_eq!(half(0), 0); }");
  assert.equal(forgotten.passed, false);
  assert.match(forgotten.own!.diagnostics.map(d => d.message).join(), /zero.*never used/);
});

test("a mistake in the tests is the learner's to fix, with the compiler's message", async () => {
  const v = await mine('#[test] fn t() { assert_eq!(half(4), "2"); }');
  assert.deepEqual([v.passed, v.problem, v.own!.state, v.own!.diagnostics[0].code], [false, false, "build-failed", "E0308"]);
  assert.equal(v.own!.diagnostics[0].spans.find(s => s.primary)!.path, "tests/mine.rs");
});

test("versions of the code that do not fit each other are the task's fault, never the learner's", async () => {
  const odd = (files: { path: string; content: string }[]) => mine(good, { versions: [...own.versions, { title: "odd", right: true, why: "", files }] });
  for (const files of [[{ path: "src/lib.rs", content: "pub fn half(n: i64) -> i64 { n / 2 }\npub fn no( {" }], [{ path: "src/lib.rs", content: "pub fn half(n: i64) -> String { n.to_string() }" }]]) {
    const v = await odd(files);
    assert.deepEqual([v.passed, v.problem, v.own!.state], [false, true, "task-at-fault"]);
  }
});

test("tests can't find out which version they look at", async () => {
  // a test that fails on everything it can't recognise would look good. It reads its folder, its name and its surroundings
  const spy = (what: string) => mine(`#[test] fn t() { let all = format!("{:?}", ${what}); let known = option_env!("NOTHING").is_some(); assert!(!known && (half(4) == 2), "{all}"); println!("{all}"); if all.contains("broken") || all.contains("versions") && all.contains("src") { panic!("{all}") } }`);
  for (const what of ['std::fs::read_to_string("src/lib.rs").is_ok().then_some("versions src")', "std::env::args().collect::<Vec<_>>()", "std::env::vars().filter(|(k, _)| k.starts_with(\"CARGO\")).collect::<Vec<_>>()", "std::env::current_dir()"]) {
    const v = await spy(what);
    assert.deepEqual(missed(v), [2, 3], what); // nothing was refused, and nothing was caught
  }
});

test("tests may read files that lie beside them, on every version", async () => {
  const more = [{ path: "tests/data/cases.txt", content: "-4 -2\n0 0\n4 2\n" }, { path: "data/cases.txt", content: "-4 -2\n0 0\n" }, { path: "tests/cases.txt", content: "-4 -2\n0 0\n" }, { path: "src/cases.txt", content: "-4 -2\n0 0\n" }];
  const read = (how: string) => judge(runner, { files: [...lib("n / 2"), ...more, { path: "tests/mine.rs", content: `#[test] fn t() { for line in ${how}.lines() { let (n, h) = line.split_once(' ').unwrap(); assert_eq!(exercise::half(n.parse().unwrap()), h.parse::<i32>().unwrap()); } }` }], tests: [], own });
  for (const how of ['std::fs::read_to_string("tests/data/cases.txt").unwrap()', 'std::fs::read_to_string("data/cases.txt").unwrap()', 'include_str!("cases.txt")', 'include_str!("data/cases.txt")', 'include_str!("../data/cases.txt")', 'include_str!("../src/cases.txt")', 'std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/data/cases.txt")).unwrap()']) {
    const v = await read(how);
    assert.equal(v.passed, true, `${how}: ${JSON.stringify(v.own)}`);
  }
  // the code of a version is its own, whatever lies beside the tests
  const v = await judge(runner, { files: [...lib("n / 2"), { path: "src/more.rs", content: "" }, { path: "tests/mine.rs", content: '#[test] fn t() { assert!(!std::path::Path::new("src").exists()); }' }], tests: [], own });
  assert.deepEqual(missed(v), [2, 3]);
});

test("tests that all need the same port or file are not refused because they run side by side", async () => {
  const port = 20_000 + process.pid % 20_000, needs = (n: number, what: string) => `#[test] fn t${n}() { ${what} std::thread::sleep(std::time::Duration::from_millis(20)); assert_eq!((half(-4), half(0)), (-2, 0)); }`;
  const v = await mine([1, 2, 3].map(n => needs(n, `let _open = std::net::TcpListener::bind(("127.0.0.1", ${port})).unwrap();`)).join("\n"));
  assert.deepEqual([v.passed, v.own!.versions.slice(0, 2).map(x => x.tests)], [true, [[], []]]);
});

test("a package may give its version in any way", async () => {
  const toml = (text: string) => judge(runner, { files: [...lib("n / 2"), { path: "Cargo.toml", content: text }, { path: "tests/mine.rs", content: `use exercise::half;\n${good}` }], tests: [], own, theirs: true });
  for (const text of [
    '[dependencies]\n\n[package]\nname = "exercise"\nversion = "0.1.0"\nedition = "2024"\n', '[package]\nname = "exercise"\nedition = "2024"\nversion.workspace = true\n\n[workspace]\npackage.version = "1.2.3"\n',
    '[package] # mine\nname = "exercise"\nedition = "2024"\n[lib]\npath = "src/lib.rs"\n', '[package]\nversion = { workspace = true }\nname = "exercise"\nedition = "2024"\n[workspace.package]\nversion = "2.0.0"\n', '[ package ]\nauthors = ["Me"]\nname = "my-half"\nedition = "2024"\n', 'package.name = "exercise"\npackage.version = "3.0.0"\npackage.edition = "2024"\n',
  ]) { const v = await toml(text); assert.equal(v.passed, true, `${text}\n${JSON.stringify(v.own)}`); }
});

test("a test that starts the program gets an explanation", async () => {
  const v = await mine('#[test] fn t() { std::process::Command::new(env!("CARGO_BIN_EXE_exercise")); half(1); }');
  assert.equal(v.own!.state, "build-failed");
  assert.match(v.own!.diagnostics[0].message, /those have no program to start/);
});

test("what one run leaves behind does not reach the next", async () => {
  const v = await mine('#[test] fn t() { let f = std::env::temp_dir().join("seen"); assert!(!f.exists() && !std::path::Path::new("seen").exists()); std::fs::write(&f, "").unwrap(); std::fs::write("seen", "").unwrap(); assert_eq!((half(-4), half(0)), (-2, 0)); }');
  assert.equal(v.passed, true, JSON.stringify(v.own));
});

test("the learner's own code counts as a right version when the task lets them write it", async () => {
  const project = (code: string, tests: string) => judge(runner, { files: [...lib(code), { path: "tests/mine.rs", content: `use exercise::half;\n${tests}` }], tests: [], own, theirs: true, editable: ["src/lib.rs", "tests/mine.rs"] });
  assert.equal((await project("n / 2", good)).passed, true);
  const wrong = await project("if n == 6 { 7 } else { n / 2 }", `${good}\n#[test] fn six() { assert_eq!(half(6), 3); }`);
  assert.deepEqual([wrong.passed, missed(wrong)[0]], [false, 0]);
  // a test that finds a mistake in the learner's own code is a good one, so it still counts for the broken versions
  assert.deepEqual([missed(wrong), versionName(wrong.own!, 0), versionName(wrong.own!, 1)], [[0], "Your own code", "Right version 1"]);
  const broken = await project("n / m", good);
  assert.deepEqual([broken.own!.state, broken.own!.diagnostics[0].code, broken.problem], ["build-failed", "E0425", false]);
});

test("tests may only use what every version has, and other test files are the learner's own business", async () => {
  const more = lib("n / 2", "pub fn quarter(n: i32) -> i32 { n / 4 }"), all = (tests: { path: string; content: string }[]) => judge(runner, { files: [...more, ...tests], tests: [], own, theirs: true, editable: ["src/lib.rs", "tests/mine.rs"] });
  const extra = "#[test] fn quarter() { assert_eq!(exercise::quarter(8), 2); }", main = { path: "tests/mine.rs", content: `use exercise::half;\n${good}` };
  const only = await all([{ ...main, content: `${main.content}\n${extra}` }]);
  assert.deepEqual([only.passed, only.problem, only.own!.state, only.own!.diagnostics[0].code], [false, false, "only-mine", "E0425"]);
  assert.equal((await all([main, { path: "tests/quarter.rs", content: extra }])).passed, true);
  assert.equal((await all([{ path: "tests/mine.rs", content: `mod help;\nuse help::same;\n#[test] fn even() { same(4, 2); same(-4, -2); same(0, 0); }` }, { path: "tests/help/mod.rs", content: "pub fn same(n: i32, h: i32) { assert_eq!(exercise::half(n), h); }" }])).passed, true);
});

// ---- what the author of a course has to prove
const answers = (kind: string, all: string[]) => all.map((t, i) => `// === ${kind}: ${kind} ${i}\n${t}\n`).join("\n");
async function complaints(change: (task: any) => void) {
  const c = course(), task = unit(c, "task"), folder = temp("check");
  const ask = (what: string) => `use exercise::one;\n#[test] fn t() { ${what} }`;
  Object.assign(task, {
    files: [{ path: "tests/mine.rs", content: "// yours", editable: true }, { path: "src/lib.rs", content: "pub fn one(n: i32) -> i32 { n + 1 }" }], tests: [],
    ownTests: { path: "tests/mine.rs", versions: [{ title: "also right", right: true, why: "so", files: [{ path: "src/lib.rs", content: "pub fn one(n: i32) -> i32 { 1 + n }" }] }, { title: "zero", why: "so", files: [{ path: "src/lib.rs", content: "pub fn one(n: i32) -> i32 { if n == 0 { 5 } else { n + 1 } }" }] }, { title: "one", why: "so", files: [{ path: "src/lib.rs", content: "pub fn one(n: i32) -> i32 { if n == 1 { 5 } else { n + 1 } }" }] }] },
    solutions: [{ title: "Both", files: [{ path: "tests/mine.rs", content: ask("assert_eq!((one(0), one(1)), (1, 2));") }] }], trials: { from: "trials.rs" },
  });
  writeFileSync(join(folder, "trials.rs"), answers("accept", Array.from({ length: 10 }, (_, i) => ask(`assert_eq!((one(0), one(1), one(${i + 2})), (1, 2, ${i + 3}));`))) + answers("reject", [...Array.from({ length: 5 }, (_, i) => ask(`assert_eq!((one(0), one(${i + 2})), (1, ${i + 3}));`)), ...Array.from({ length: 5 }, (_, i) => ask(`assert_eq!((one(1), one(${i + 2})), (2, ${i + 3}));`))]));
  change(task);
  const loaded = parseCourse(c, folder);
  assert.ok(!isBroken(loaded), JSON.stringify(loaded));
  const [done] = await checkCourse(loaded, temp("work"), { only: ["task"] });
  return done.results.filter(r => !r.ok || r.note).map(r => `${r.what}: ${r.detail}`);
}

test("the course check accepts a sound task, and finds a broken version that no wrong answer misses", async () => {
  assert.deepEqual(await complaints(() => {}), []);
  const same = await complaints(t => { t.ownTests.versions.push({ title: "both", why: "so", files: [{ path: "src/lib.rs", content: "pub fn one(n: i32) -> i32 { if n < 2 { 5 } else { n + 1 } }" }] }); });
  assert.deepEqual(same, ["for every broken version, there is a wrong answer that misses only that one: both"]);
});

test("the course check finds a version that is not what it says", async () => {
  const all = await complaints(t => { t.ownTests.versions[0].files[0].content = "pub fn one(n: i32) -> i32 { n }"; });
  assert.match(all.join("\n"), /correct answer accepted: Both: also right/);
});

test("the course check points out what only some versions have, because a good test could use it", async () => {
  const task = (t: any) => t.ownTests.versions[0].files[0], first = "pub const FIRST: i32 = 0;";
  assert.match((await complaints(t => { t.files[1].content += first; })).join("\n"), /the versions of the code may not offer the same to the tests: const FIRST: i32 is only in “the given code”/);
  assert.match((await complaints(t => { task(t).content += "#[derive(Debug)] pub struct Year(pub i32);"; })).join("\n"), /Debug for Year is only in “also right”/);
  assert.deepEqual(await complaints(t => { for (const f of [t.files[1], ...t.ownTests.versions.map((v: any) => v.files[0])]) f.content += first; task(t).content += "fn hidden() {} pub(crate) fn also_hidden() { hidden() }"; }), []);
});

const offered = (code: string | Record<string, string>) => offers(Object.entries(typeof code === "string" ? { "src/lib.rs": code } : code).map(([path, content]) => ({ path, content }))).sort();
test("versions that are the same for a test count as the same, however they are written", () => {
  for (const [what, a, b] of [
    ["private things", "pub fn a() {}", "mod x { pub fn h() {} } enum Q { A } #[derive(Debug)] struct R; impl Clone for R {} pub(crate) fn h() {} pub fn a() { x::h() } #[cfg(test)] mod tests { pub fn x() {} }"],
    ["made in a private module and given on", "pub struct P { pub n: u8 } impl P { pub fn a(&self) {} }", "mod x { pub struct Q { pub n: u8, m: u8 } impl Q { pub fn a(&self) {} fn b() {} } } pub use x::Q as P;"],
    ["a private helper of the same name", "pub fn a() {}", "pub fn a() { x::a() } mod x { pub fn a() {} }"], ["and before it", "pub fn a() {}", "mod x { pub fn a() {} } pub fn a() { x::a() }"],
    ["nothing comes out", "pub struct P; impl P { pub fn a(&self) {} }", "pub struct P; impl P { pub fn a(self: &Self) -> () {} } impl Drop for P {}"], ["a trait by hand, with a letter", "#[derive(Debug, PartialEq)] pub struct P<T>(T);", "pub struct P<T>(T); impl<T: Debug> Debug for P<T> {} impl<T> PartialEq for P<T> {}"],
    ["one use or two, or all", "mod x { pub fn a() {} pub fn b() {} } pub use x::{a, b};", "mod x { pub fn a() {} pub fn b() {} } pub use x::a; pub use x::b;"],
    ["with a star", "pub fn a() {}", "mod x { pub fn a() {} } pub use x::*;"],
    ["a trait by hand", "#[derive(Clone, Debug)] pub struct P;", "use std::fmt; pub struct P; impl fmt::Debug for P {} impl Clone for P {}"],
    ["paths, names, lifetimes", "pub fn a(x: &str, mut y: Vec<u8>) -> std::fmt::Result {}", "pub fn a<'a>(text: &'a str, y: std::vec::Vec<u8>,) -> fmt::Result {}"],
    ["impl or a letter", "pub fn a(x: impl AsRef<str>) {}", "pub fn a<T: AsRef<str>>(x: T) {}"], ["Self", "pub struct P; impl P { pub fn new() -> Self { P } }", "pub struct P; impl P { pub const fn new() -> P { P } }"],
    ["other letters", "pub struct P<T>(pub T); pub trait T {} impl<A> T for Vec<A> {}", "pub struct P<U: Copy>(pub U); pub trait T {} impl<B> T for Vec<B> {}"],
    ["text that only looks like code", "pub fn a() {}", 'pub fn a() { let _ = "pub fn b"; /* pub fn c */ }'],
    ["another file", "pub mod x { pub fn a() {} } pub use y::B; mod y { pub struct B; }", { "src/lib.rs": "pub mod x; mod y; pub use y::B;", "src/x.rs": "pub fn a() {}", "src/y/mod.rs": "pub struct B; pub fn c() {}", "src/main.rs": "pub fn d() {}" }],
  ] as [string, string, string | Record<string, string>][]) assert.deepEqual(offered(b), offered(a), what);
});
test("whatever a test could feel is a difference between two versions", () => {
  for (const [a, b] of [
    ["pub fn a(x: u8) {}", "pub fn a(x: u16) {}"], ["pub fn a() -> u8 { 1 }", "pub fn a() -> u16 { 1 }"], ["pub fn a(x: &mut u8) {}", "pub fn a(x: &u8) {}"], ["pub fn a<T>(x: T) {}", "pub fn a<T>(x: T, y: T) {}"], ["pub fn a() {}", "fn a() {}"],
    ["pub struct P(pub u8);", "pub struct P(u8);"], ["pub struct P { pub x: u8 }", "pub struct P { x: u8 }"], ["pub enum E { A, B }", "pub enum E { A }"], ["pub enum E { A(u8) }", "pub enum E { A }"], ["#[derive(PartialEq)] pub struct P;", "pub struct P;"],
    ["pub struct P; impl P { pub fn a(self) {} }", "pub struct P; impl P { pub fn a(&self) {} }"], ["pub struct P; pub struct Q; impl P { pub fn a() {} } impl Q { pub fn a() {} }", "pub struct P; pub struct Q; impl P { pub fn a() {} }"],
    ["pub trait T { fn a(&self); fn b(&self) {} }", "pub trait T { fn a(&self); }"], ["pub struct P; impl From<u8> for P {}", "pub struct P; impl From<u16> for P {}"], ["#[macro_export] macro_rules! m { () => {} }", ""], ["pub mod x { pub fn a() {} }", "pub mod y { pub fn a() {} }"], ["pub mod x { pub fn a() {} } pub mod y { pub fn a() {} }", "pub mod x { pub fn a() {} } pub mod y {}"], ["pub const A: u8 = 1;", "pub const A: u16 = 1;"],
  ]) assert.notDeepEqual(offered(a), offered(b), a);
  const whole = "#[derive(Debug)] pub struct P<T> { pub x: Vec<T> } impl<T> From<u8> for P<T> { fn from(x: u8) -> Self { a() } } pub use x::{a, b as c}; pub trait T { fn a(&self); }";
  for (let n = 0; n < whole.length; n++) offered(whole.slice(0, n)); // code that ends in the middle does not stop it
});

test("the format wants another right version and a broken one, and a file for the tests", () => {
  const task = (versions: any[], path = "tests/mine.rs") => errors(c => { const t = unit(c, "task"); t.ownTests = { path, versions }; t.files.push({ path: "tests/mine.rs", content: "", editable: true }); });
  const v = (right?: true) => ({ title: right ? "a" : "b", ...right ? { right } : {}, why: "so", files: [{ path: "src/lib.rs", content: "" }] });
  assert.match(task([v(), v()]).join(), /needs another right version/);
  assert.match(task([v(true), v(true)]).join(), /needs a broken version/);
  assert.match(task([v(true), v()], "tests/other.rs").join(), /has to be one that they can edit/);
  assert.match(task([v(true), v()], "src/fixed.rs").join(), /has to be one that they can edit/);
});
