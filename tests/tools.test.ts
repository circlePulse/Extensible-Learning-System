// The formatter, the linter, and the tests that come with a program: the buttons that help, and the style an exercise can ask for.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { assist } from "../engine/assist.ts";
import { bindRunner } from "../engine/bind.ts";
import { caughtBy, judge } from "../engine/code-task.ts";

const work = mkdtempSync(join(tmpdir(), "els-tools-"));
after(() => rmSync(work, { recursive: true, force: true }));
const runner = bindRunner({ runner: { id: "rust", options: { edition: "2024" } } } as any, work);
const lib = (content: string, path = "src/lib.rs") => ({ path, content });
const tidy = "pub fn one() -> i32 {\n    1\n}\n";

test("the formatter gives back only what it changed", async () => {
  const r = await runner.format([lib("pub fn one()->i32{1}"), lib(tidy, "src/same.rs"), lib("not rust", "notes.txt")]);
  assert.deepEqual([r.state, r.files], ["ok", [lib(tidy)]]);
  assert.deepEqual((await runner.format([lib(tidy)])).files, []);
});
test("the formatter names a file that it can't read", async () => {
  const r = await runner.format([lib(tidy, "src/a.rs"), lib("pub fn one( {", "src/b.rs")]);
  assert.deepEqual([r.state, r.at, r.files], ["broken", "src/b.rs", []]);
});
test("a module that lies in another file is no problem for the formatter", async () => {
  assert.equal((await runner.format([lib("pub mod missing;\nuse missing::x  ;\n")])).files[0].content, "pub mod missing;\nuse missing::x;\n");
});
test("settings in a folder above, or of this computer, do not decide what is tidy", async () => {
  // both tools look for settings in every folder above the code. The learner's own files are in there somewhere
  for (const [name, content] of [["rustfmt.toml", "tab_spaces = 2\n"], [".rustfmt.toml", "tab_spaces = 3\n"], ["clippy.toml", 'disallowed-names = ["seven"]\n'], [".clippy.toml", 'disallowed-names = ["seven"]\n']]) writeFileSync(join(work, name), content);
  Object.assign(process.env, { CLIPPY_CONF_DIR: work, CLIPPY_ARGS: "-Dclippy::all", RUSTFLAGS: "-Dwarnings" });
  try {
    assert.deepEqual((await runner.format([lib(tidy)])).files, []);
    assert.deepEqual((await runner.style({ files: [lib("pub fn f() -> i32 {\n    let seven = 7;\n    seven + 1\n}\n")] })).advice, []);
  } finally { for (const n of ["CLIPPY_CONF_DIR", "CLIPPY_ARGS", "RUSTFLAGS"]) delete process.env[n]; for (const n of ["rustfmt.toml", ".rustfmt.toml", "clippy.toml", ".clippy.toml"]) rmSync(join(work, n)); }
});
test("settings that a project brings along do count", async () => {
  assert.equal((await runner.format([lib(tidy), lib("tab_spaces = 2\n", "rustfmt.toml")])).files[0].content, "pub fn one() -> i32 {\n  1\n}\n");
  assert.deepEqual((await runner.format([lib(tidy)])).files, []); // and only there
});

test("several can be tidied up at once, each with its own settings", async () => {
  const wide = "pub fn sum(first: i32, second: i32) -> i32 {\n    first + second\n}\n", narrow = "pub fn sum(\n    first: i32,\n    second: i32,\n) -> i32 {\n    first + second\n}\n";
  await Promise.all(Array.from({ length: 30 }, async (_, i) => assert.deepEqual((await runner.format([lib(wide), lib(`max_width = ${i % 2 ? 40 : 100}\n`, "rustfmt.toml")])).files, i % 2 ? [lib(narrow)] : [])));
});
test("code that keeps the formatter away is reported", async () => {
  for (const by of ["#[rustfmt::skip]", "#![rustfmt::skip]", "#[cfg_attr(rustfmt, rustfmt_skip)]", "#[cfg_attr(any(), rustfmt::skip)]", "#[cfg_attr(all(), rustfmt::skip)]"]) {
    const r = await runner.format([lib(tidy, "src/a.rs"), lib(`${by}\n${tidy}`)]);
    assert.deepEqual([r.state, r.skipped?.map(s => s.path)], ["ok", ["src/lib.rs"]], by);
  }
  assert.deepEqual((await runner.format([lib(`// #[rustfmt::skip]\n${tidy.replace("1\n", '"#[rustfmt::skip]".len() as i32\n')}`)])).skipped, []);
});

test("the linter gives advice, with the place and its name", async () => {
  const r = await runner.style({ files: [lib("pub fn none(v: &[i32]) -> bool {\n    v.len() == 0\n}\n")] });
  assert.deepEqual([r.state, r.advice.map(d => [d.code, d.level, d.spans.find(s => s.primary)!.line])], ["ok", [["clippy::len_zero", "warning", 2]]]);
});
test("the linter can't look at code that does not compile, and says why", async () => {
  const r = await runner.style({ files: [lib("pub fn none() -> bool { 1 }")] });
  assert.deepEqual([r.state, r.diagnostics[0].code, r.advice], ["build-failed", "E0308", []]);
});
test("a rule of the linter that counts as an error is still advice", async () => {
  const r = await runner.style({ files: [lib("pub fn never(a: u32) -> bool {\n    a & 0 == 1\n}\npub fn odd(v: &[i32]) -> usize {\n    #[allow(clippy::iter_next_loop)]\n    for _ in v.iter().next() {}\n    0\n}\n")] });
  assert.equal(r.state, "ok", JSON.stringify(r.diagnostics));
  assert.ok(r.advice.length && r.advice.every(d => d.level === "warning"));
});

// ---- style that an exercise asks for
const task = (code: string, o: any = {}) => judge(runner, { files: [lib(code), lib("pub fn given( ) { return; }\n", "src/given.rs"), ...o.more ?? []], tests: [lib('#[test] fn t() { assert!(exercise::none(&[]), "none(&[])"); }', "tests/t.rs")], style: { rules: ["clippy::len_zero"], formatted: true, ...o.style }, editable: ["src/lib.rs", ...o.editable ?? []], solutions: o.solutions });
const none = (body: string, before = "") => `${before}pub fn none(v: &[i32]) -> bool {\n    ${body}\n}\n`;

test("style is only judged once the answer is right", async () => {
  const wrong = await task(none("v.len() == 5"));
  assert.deepEqual([wrong.passed, wrong.style, caughtBy(wrong)], [false, undefined, ["t"]]);
  const ugly = await task(none("v.len()==0"));
  assert.deepEqual([ugly.passed, ugly.problem, caughtBy(ugly)], [false, false, ["clippy::len_zero", "formatted"]]);
  assert.equal((await task(none("v.is_empty()"))).passed, true);
});
test("only the rules that the exercise names count, and only in the learner's files", async () => {
  const other = await task(none("return v.is_empty();"), { more: [lib("[package]\nname = \"exercise\"\nversion = \"0.1.0\"\nedition = \"2024\"\n", "Cargo.toml")] });
  assert.deepEqual([other.passed, other.style!.advice], [true, []]);
  const inGiven = await task(`mod given;\n${none("given::given();\n    v.is_empty()")}`, { style: { rules: ["clippy::needless_return"] } });
  assert.equal(inGiven.passed, true, JSON.stringify(inGiven.style)); // given.rs is neither tidy nor free of advice
});
test("no line in the code, and no setting beside it, switches a rule off", async () => {
  const ways: [string, any?][] = [
    [none("v.len() == 0", "#![allow(clippy::len_zero)]\n")], [none("v.len() == 0", "#![allow(clippy::all)]\n")], [none("v.len() == 0", "#[allow(clippy::len_zero)]\n")], [none("v.len() == 0", "#[expect(clippy::len_zero)]\n")], [none("v.len() == 0", "#![allow(warnings)]\n")],
    [none("v.len() == 0"), { more: [lib('[package]\nname = "exercise"\nversion = "0.1.0"\nedition = "2024"\n[lints.clippy]\nlen_zero = "allow"\nall = "allow"\n', "Cargo.toml")], editable: ["Cargo.toml"] }],
    [none("v.len() == 0"), { more: [lib("[build]\nrustflags = [\"-Aclippy::all\"]\n", ".cargo/config.toml")] }],
    [none("v.len() == 0"), { more: [lib("msrv = \"1.0\"\n", "clippy.toml")] }],
  ];
  for (const [code, o] of ways) {
    const v = await task(code, { ...o, style: { formatted: undefined } });
    assert.deepEqual([v.passed, caughtBy(v)], [false, ["clippy::len_zero"]], JSON.stringify([code, o, v.tests?.diagnostics.map(d => d.message)]));
  }
});
test("the formatter can't be switched off, and settings of the learner's own don't count", async () => {
  const skip = await task(none("v.is_empty( )", "#[rustfmt::skip]\n"));
  assert.deepEqual([skip.passed, skip.style!.skipped, caughtBy(skip)], [false, [{ path: "src/lib.rs", by: "#[rustfmt::skip]" }], ["formatted"]]);
  const own = await task(none("v.is_empty( )"), { more: [lib("disable_all_formatting = true\n", "rustfmt.toml")], editable: ["rustfmt.toml"] });
  assert.deepEqual([own.passed, own.style!.untidy], [false, ["src/lib.rs"]]);
  const given = await task(none("v.is_empty()").replaceAll("    ", "  "), { more: [lib("tab_spaces = 2\n", "rustfmt.toml")] }); // these are the course's
  assert.equal(given.passed, true, JSON.stringify(given.style));
});
test("the linter also looks at tests, and one rule that counts as an error does not hide the rest", async () => {
  const bad = "fn two() -> i32 {\n    return 2;\n}\n", rules = ["clippy::needless_return"], used = "#[test]\nfn t() {\n    assert_eq!(two(), 2);\n}\n";
  const where = async (files: { path: string; content: string }[]) => (await runner.style({ files, rules })).advice.map(d => d.spans[0].path);
  assert.deepEqual(await where([lib(tidy), lib(`${bad}${used}`, "tests/mine.rs")]), ["tests/mine.rs"]);
  assert.deepEqual(await where([lib(`${tidy}#[cfg(test)]\nmod tests {\n${bad}${used}}\n`)]), ["src/lib.rs"]);
  assert.deepEqual(await where([lib(`#![deny(clippy::pedantic)]\npub fn one() -> i32 {\n    1\n}\n`), lib(`fn main() {\n    println!("{}", two());\n}\n${bad}`, "src/main.rs")]), ["src/main.rs"]);
  assert.deepEqual(await where([lib(`pub ${bad}`)]), ["src/lib.rs"]); // once, although it is looked at with the tests and without
});
test("tests, examples or programs that do not build do not keep the linter from the rest", async () => {
  const bad = "pub fn one() -> i32 {\n    return 1;\n}\n", broken = 'fn x() -> i32 {\n    "a"\n}\n', rules = ["clippy::needless_return"];
  for (const files of [[lib(`${bad}#[cfg(test)]\nmod tests {\n${broken}}\n`)], [lib(bad), lib(broken, "tests/x.rs")], [lib(bad), lib("fn main() { nothing(); }", "examples/x.rs")], [lib(bad), lib("fn main() { nothing(); }", "src/main.rs")]]) {
    const r = await runner.style({ files, rules });
    assert.deepEqual([r.state, r.advice.map(d => d.code)], ["build-failed", rules], files.at(-1)!.path);
    const shown = await runner.style({ files }); // the button shows only what is wrong
    assert.deepEqual([shown.state, shown.advice, shown.diagnostics.length], ["build-failed", [], 1]);
  }
});
test("a rule that this linter does not know is reported to the author", async () => {
  const v = await task(none("v.is_empty()"), { style: { rules: ["clippy::len_zero", "clippy::no_such_rule"] } });
  assert.deepEqual(v.style!.unknown, ["clippy::no_such_rule"]);
});
test("nobody's style is judged once the tools refuse one of the course's own answers", async () => {
  const good = [lib(none("v.is_empty()"))], old = [lib(none("v.len()   == 0"))]; // stands for an answer that an older tool was happy with
  const judged = await task(none("v.len() == 0"), { solutions: [good] }), not = await task(none("v.len() == 0"), { solutions: [good, old] });
  assert.deepEqual([judged.passed, judged.style!.unjudged, not.passed, not.style!.unjudged], [false, undefined, true, true]);
});
test("a missing formatter or linter is a problem with the setup, never a wrong answer", { skip: process.platform === "win32" }, async () => {
  // what the real ones say on a computer that has Rust without these two parts
  const fake = join(work, "bin"), { PATH, HOME, CARGO_HOME, RUSTUP_HOME } = process.env;
  mkdirSync(fake, { recursive: true });
  for (const name of ["rustfmt", "cargo-clippy", "clippy-driver"]) { writeFileSync(join(fake, name), `#!/bin/sh\necho "error: '${name}' is not installed for the toolchain 'stable'" >&2\nexit 1\n`); chmodSync(join(fake, name), 0o755); }
  Object.assign(process.env, { PATH: [fake, PATH].join(delimiter), CARGO_HOME: CARGO_HOME ?? join(homedir(), ".cargo"), RUSTUP_HOME: RUSTUP_HOME ?? join(homedir(), ".rustup"), HOME });
  try {
    const f = await runner.format([lib(tidy)]);
    assert.deepEqual([f.state, f.problem?.title], ["problem", "The formatter is not installed"]);
    const v = await task(none("v.is_empty()"), { style: { rules: undefined } });
    assert.deepEqual([v.passed, v.problem], [false, true]);
  } finally { process.env.PATH = PATH; for (const [k, v] of Object.entries({ CARGO_HOME, RUSTUP_HOME })) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

// ---- the tests of a program itself
const inside = (body: string) => lib(`pub fn one() -> i32 { 1 }\n#[cfg(test)]\nmod tests {\n    use super::*;\n${body}}\n`);
test("the tests in a program are found wherever they are", async () => {
  const r = await runner.ownTests({ files: [inside("    #[test]\n    fn inner() { assert_eq!(one(), 1); }\n"), lib("use exercise::one;\n#[test]\nfn outer() { assert_eq!(one(), 2, \"one()\"); }\n", "tests/outside.rs"), lib("fn main() {}\n#[test]\nfn in_main() {}\n", "src/main.rs")] });
  assert.equal(r.state, "failed");
  assert.deepEqual(r.tests.map(t => [t.file, t.name, t.state]).sort(), [["src/lib.rs", "tests::inner", "passed"], ["src/main.rs", "in_main", "passed"], ["tests/outside.rs", "outer", "failed"]]);
});
test("a program without tests, or with a mistake in them, is no crash", async () => {
  const none = await runner.ownTests({ files: [lib(tidy)] });
  assert.deepEqual([none.tests, none.problem], [[], undefined]);
  const broken = await runner.ownTests({ files: [inside("    #[test]\n    fn inner() { let _: bool = one(); }\n")] });
  assert.deepEqual([broken.state, broken.diagnostics[0].code], ["build-failed", "E0308"]);
});
test("help never judges, and explains the errors it knows", async () => {
  const h = await assist(runner, "test", { files: [inside("    #[test]\n    fn inner() { let _: i32 = \"1\"; }\n")], editable: [] }, { E0308: "Two types that do not match." });
  assert.deepEqual([h.tool, h.notes], ["test", [{ code: "E0308", note: "Two types that do not match." }]]);
});
