import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkCourse } from "../engine/check.ts";
import { isBroken, parseCourse } from "../engine/load.ts";
import { course, temp, unit } from "./helpers.ts";

const answer = (kind: string, n: number, code: string) => `// === ${kind}: ${kind} ${n}\n${code}\n`;
const some = (n: number, kind: string, code: (i: number) => string) => Array.from({ length: n }, (_, i) => answer(kind, i, code(i))).join("\n");
const right = some(10, "accept", i => `pub fn one() -> i32 { ${i} + 1 - ${i} }`), wrong = some(10, "reject", i => `pub fn one() -> i32 { ${i + 2} }`);

// Checks the made-up exercise with the given trial answers and tests, and returns what failed.
async function complaints(trials: string, tests?: string, style?: object) {
  const folder = temp("check"), c = course(), task = unit(c, "task");
  writeFileSync(join(folder, "trials.rs"), trials);
  task.trials = { from: "trials.rs" };
  if (tests) task.tests[0].content = tests;
  if (style) task.style = style;
  const loaded = parseCourse(c, folder);
  assert.ok(!isBroken(loaded), JSON.stringify(loaded));
  const [done] = await checkCourse(loaded, temp("work"), { only: ["task"] });
  return done.results.filter(r => !r.ok).map(r => `${r.what}: ${r.detail}`);
}

test("a sound exercise passes the check", async () => assert.deepEqual(await complaints(right + wrong), []));

test("the check needs enough trial answers", async () => {
  const [only, ...more] = await complaints(some(3, "accept", () => "pub fn one() -> i32 { 1 }") + wrong);
  assert.match(only, /at least 10 more right .* there are 3 and 10/);
  assert.equal(more.length, 0);
});

test("a test that rejects a right answer is caught", async () => {
  const fussy = '#[test] fn is_one() { assert_eq!(exercise::one(), 1, "one()"); }\n#[test] fn same_type() { let _: i32 = exercise::one(); }\n#[test] fn small() { assert!(std::mem::size_of_val(&exercise::one()) == 4); }';
  const all = await complaints(`${right}\n${answer("accept", 99, "pub fn one() -> i64 { 1 }")}\n${wrong}`, fussy);
  assert.equal(all.length, 1);
  assert.match(all[0], /11 more right answers accepted: accept 99 \(E0308/);
});

test("a test that lets a wrong answer through is caught", async () => {
  const all = await complaints(right + wrong, '#[test] fn is_one() { assert!(exercise::one() % 2 == 1); }');
  assert.ok(all.some(c => /10 more wrong answers rejected: reject 1 \(passed\)/.test(c)), all.join("\n"));
});

test("a test that compares addresses is caught", async () => {
  const all = await complaints(right + wrong, '#[test] fn is_one() { let a = Box::new(exercise::one()); assert_eq!(*a, 1); let _ = std::ptr::eq(&*a, &*a); }');
  assert.match(all.join("\n"), /do not depend on anything that varies: tests\/one\.rs compares memory addresses/);
});

test("a rule of style that no wrong answer breaks by itself is caught", async () => {
  const fine = some(10, "accept", i => `pub fn one() -> i32 {\n    ${i} + 1 - ${i}\n}`), rules = ["clippy::needless_return"], bad = answer("reject", 20, "pub fn one() -> i32 {\n    return 1;\n}"), squeezed = answer("reject", 21, "pub fn one()->i32{1}"), both = answer("reject", 22, "pub fn one()->i32{return 1;}");
  const style = async (trials: string, more: string[] = []) => (await complaints(fine + wrong + trials, undefined, { rules: [...rules, ...more], formatted: true })).filter(c => !c.startsWith("correct answer"));
  assert.deepEqual(await style(bad + squeezed), []);
  assert.deepEqual(await style(both), ["for every rule of style, there is a wrong answer that breaks only that one: clippy::needless_return, formatted"]);
  assert.match((await style(bad + squeezed, ["clippy::if_let_redundant_pattern_matching"])).join("\n"), /breaks only that one: clippy::if_let_redundant_pattern_matching/);
});
