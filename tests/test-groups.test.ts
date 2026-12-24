// Which function a test belongs to, and what happens to the other tests when a function is not there yet.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { bindRunner } from "../engine/bind.ts";
import { caughtBy, judge, unfit } from "../engine/code-task.ts";
import { whatTheAppShows } from "../engine/sheet.ts";
import rust from "../runners/rust/runner.ts";
import { inGroups, without } from "../runners/rust/test-groups.ts";
import { course, onDisk } from "./helpers.ts";

const work = mkdtempSync(join(tmpdir(), "els-groups-")), o = { edition: "2024" };
after(() => rmSync(work, { recursive: true, force: true }));
const file = (content: string, path = "tests/t.rs") => ({ path, content });
const it = (name: string, body: string) => `#[test]\nfn ${name}() { ${body} }\n`;

// the groups by name, each with its tests. "names" are the tests that Rust would list
function groups(content: string, names: string[]) {
  const r = inGroups([file(content)], "exercise", names.map(name => ({ file: "tests/t.rs", name, state: "passed" })));
  return r.groups && Object.fromEntries(r.groups.map(g => { const tests = r.tests.filter(t => t.group === g.name).map(t => t.name); assert.equal(g.total, tests.length); return [g.name, tests]; }));
}

test("a test belongs to the function that it is named after, or else to the one that it calls", () => {
  const code = `use exercise::{fare, fare_back};
${it("fare_starts_at_3", "assert_eq!(fare(1), 3); fare_back(1);")}${it("fare_back_is_double", "fare_back(1); fare(1);")}${it("every_call_starts_afresh", "fare_back(2);")}${it("the_way_there_and_back", "fare(1); fare_back(1);")}${it("fare_back_is_not_used_here", "fare(9);")}`;
  assert.deepEqual(groups(code, ["every_call_starts_afresh", "fare_back_is_double", "fare_back_is_not_used_here", "fare_starts_at_3", "the_way_there_and_back"]), {
    fare: ["fare_back_is_not_used_here", "fare_starts_at_3"], fare_back: ["every_call_starts_afresh", "fare_back_is_double"], "Both together": ["the_way_there_and_back"],
  });
});

test("calls are found through helpers, macros and modules, and not in texts, comments, methods or variables", () => {
  const code = `mod track;
use exercise::{add, shop::{cut as slice, price}};
fn check(n: i32) { deeper(n) }
fn deeper(n: i32) { assert_eq!(add(n), n, "slice(1)"); }
macro_rules! same { ($a:expr) => { assert_eq!(price($a), $a) } }
${it("through_helpers", "check(1);")}${it("through_a_macro", "same!(2);")}
/// fn hidden() { }
#[test]
#[should_panic(expected = "add(1)")]
fn in_a_text() { /* add(1) */ let add = 1; list.add(add); slice(1); }
mod more { use super::*; ${it("inside", 'let _ = r#"add("#; price(1);')} }
${it("as_a_value", "each(add);")}#[test] #[ignore] fn off() { add(1); }`;
  assert.deepEqual(groups(code, ["through_helpers", "through_a_macro", "in_a_text", "more::inside", "as_a_value"]), { add: ["through_helpers", "as_a_value"], price: ["through_a_macro", "more::inside"], cut: ["in_a_text"] });
});

test("a type only counts when no function is called", () => {
  assert.deepEqual(groups(`use exercise::{Ticket, price, zones};\n${it("a", "price(&Ticket::new());")}${it("b", "zones(&Ticket::new());")}${it("c", "Ticket::new();")}`, ["a", "b", "c"]), { price: ["a"], zones: ["b"], Ticket: ["c"] });
});

test("without groups that say something, the tests stay as they are", () => {
  assert.equal(groups(`use exercise::one;\n${it("a", "one();")}`, ["a"]), undefined, "only one function");
  assert.equal(groups(`use exercise::*;\n${it("a", "one();")}`, ["a"]), undefined, "no names");
  assert.equal(groups(`use exercise::{one, two};\n${it("a", "one();")}${it("b", "two();")}${it("c", "")}`, ["a", "b", "c"]), undefined, "a test that calls nothing");
  assert.equal(groups(`use exercise::{one, two};\n${it("a", "one();")}${it("b", "two();")}made! { c }`, ["a", "b", "c"]), undefined, "a test that a macro makes");
  assert.equal(groups("use exercise::{one, two", ["a"]), undefined, "a text that ends in the middle");
});

test("leaving out tests keeps every line where it was", () => {
  const code = `use exercise::{\n    one,\n    two,\n};\nfn help() { two(); }\n${it("a", "one();")}${it("b", "help();")}${it("c", "let two = one();")}`, left = without([file(code)], "exercise", ["exercise::two"])!.files[0].content;
  assert.equal(left.split("\n").length, code.split("\n").length);
  assert.equal(left, `use exercise::one;\n\n\n\n#[cfg(any())] fn help() { two(); }\n${it("a", "one();")}#[cfg(any())] ${it("b", "help();")}${it("c", "let two = one();")}`);
  assert.equal(without([file(code)], "exercise", ["exercise::one", "exercise::two"]), undefined);
});

// ---- with the real compiler
const tests = `use exercise::{fare, seats_left};
fn free(sold: u32) -> u32 { seats_left(40, sold) }
#[test] fn fare_starts_at_3() { assert_eq!(fare(1), 3, "fare(1)"); }
#[test] fn fare_adds_1() { assert_eq!(fare(4), 6, "fare(4)"); }
#[test] fn seats_left_counts() { assert_eq!(free(12), 28, "seats_left(40, 12)"); }
#[test] fn seats_left_is_0() { assert_eq!(free(43), 0, "seats_left(40, 43)"); }
#[test] fn a_full_tram() { assert_eq!(fare(1) + free(40), 3, "both"); }`;
const fare = "pub fn fare(zones: u32) -> u32 { zones + 2 }\n", seats = "pub fn seats_left(seats: u32, sold: u32) -> u32 { seats.saturating_sub(sold) }\n";
const check = (code: string, t = [file(tests)], name?: string) => rust.test({ name, files: [{ path: "src/lib.rs", content: code }], tests: t }, o, work);
const short = (r: Awaited<ReturnType<typeof check>>) => [r.state, r.groups?.map(g => [g.name, r.tests.filter(t => t.group === g.name && t.state === "passed").length, g.total, g.missing]), r.diagnostics.filter(d => d.level === "error").map(d => d.code)];

test("results come with their groups", async () => {
  assert.deepEqual(short(await check(fare + seats)), ["passed", [["fare", 2, 2, undefined], ["seats_left", 2, 2, undefined], ["Both together", 1, 1, undefined]], []]);
  const r = await check(`${fare}pub fn seats_left(_: u32, _: u32) -> u32 { todo!() }`);
  assert.deepEqual(short(r), ["failed", [["fare", 2, 2, undefined], ["seats_left", 0, 2, undefined], ["Both together", 0, 1, undefined]], []]);
  assert.deepEqual(r.tests.map(t => [t.name, t.unwritten ?? false]), [["a_full_tram", true], ["fare_adds_1", false], ["fare_starts_at_3", false], ["seats_left_counts", true], ["seats_left_is_0", true]]);
});

test("a function that is not there yet only holds up its own tests", async () => {
  const lacks = (what: string) => `seats_left is not there yet, so ${what} could not run.`;
  assert.deepEqual(short(await check(fare)), ["tests-do-not-fit", [["fare", 2, 2, undefined], ["seats_left", 0, 2, lacks("these tests")], ["Both together", 0, 1, lacks("this test")]], ["E0432"]]);
  const wrong = await check("pub fn fare(zones: u32) -> u32 { zones * 3 }");
  assert.deepEqual([wrong.tests.map(t => [t.name, t.state]), wrong.tests[0].got], [[["fare_adds_1", "failed"], ["fare_starts_at_3", "passed"]], "12"]);
  const part = await check(fare, [file(tests.replace("a_full_tram", "fare_of_a_full_tram"))]);
  assert.deepEqual(short(part)[1], [["fare", 2, 3, lacks("1 of these tests")], ["seats_left", 0, 2, lacks("these tests")]]);
});

test("nothing runs when something else is wrong as well", async () => {
  for (const [code, state, errors] of [
    ["", "tests-do-not-fit", ["E0432"]], // neither is there
    ["fn seats_left() {}\n" + fare, "tests-do-not-fit", ["E0603"]], // it is there, but private
    ["pub fn fare(zones: String) -> String { zones }", "tests-do-not-fit", ["E0432", "E0308"]], // the other one doesn't fit
    [`${fare}fn other() -> u32 { "" }`, "build-failed", ["E0308"]],
  ] as const) {
    const r = await check(code);
    const codes = new Set(r.diagnostics.filter(d => d.level === "error").map(d => d.code));
    assert.deepEqual([r.state, r.tests, r.groups, errors.filter(e => !codes.has(e))], [state, [], undefined, []], code);
  }
});

test("in a project, every file of tests is looked at", async () => {
  const files = ["one", "two", "three"].map(n => file(`use shop::${n};\n${it("works", `assert_eq!(${n}(), 1, "${n}()");`)}${it("again", `${n}();`)}`, `tests/${n}.rs`)), fn = (n: string) => `pub fn ${n}() -> i32 { 1 }\n`;
  assert.deepEqual(short(await check(fn("one") + fn("two") + fn("three"), files, "shop")), ["passed", ["one", "two", "three"].map(n => [n, 2, 2, undefined]), []]);
  const r = await check(fn("two"), files, "shop"), missing = (n: string) => `${n} is not there yet, so these tests could not run.`;
  assert.deepEqual(short(r), ["tests-do-not-fit", [["one", 0, 2, missing("one")], ["two", 2, 2, undefined], ["three", 0, 2, missing("three")]], ["E0432", "E0432"]]);
});

test("an answer with a missing function is wrong, whatever the other tests say", async () => {
  const v = await judge(bindRunner(onDisk(course()).course, work), { files: [{ path: "src/lib.rs", content: fare }], tests: [file(tests)] });
  assert.deepEqual([v.passed, v.problem, unfit(v), caughtBy(v)], [false, false, true, ["E0432"]]);
  assert.match(whatTheAppShows(v), /the tests cannot use it \(E0432\)/);
});
