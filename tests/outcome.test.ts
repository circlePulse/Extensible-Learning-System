import assert from "node:assert/strict";
import { test } from "node:test";
import { differences, partsAt } from "../engine/outcome.ts";

const printed = (stdout: string) => differences({ builds: true, crashes: false, stdout: "One\nTwo\n" }, { state: "ok", stdout, stderr: "", diagnostics: [] });

test("what cannot be seen on the screen does not count", () => {
  for (const same of ["One\nTwo\n", "One\nTwo", "One \nTwo\t\n", "One\r\nTwo\r\n"]) assert.deepEqual(printed(same), [], JSON.stringify(same));
});

test("empty lines count, also at the end", () => {
  for (const more of ["One\nTwo\n\n", "One\nTwo\n\n\n", "One\nTwo\n \n"]) assert.deepEqual(printed(more), ["It prints the right text, but there is an empty line too many at the end."], JSON.stringify(more));
  for (const other of ["\nOne\nTwo\n", "One\n\nTwo\n", " One\nTwo\n", "One  Two\n", "One\n", ""]) assert.match(printed(other)[0], /^Expected it to print/, JSON.stringify(other));
});

test("the first line that differs is found", () => {
  const at = (got: string) => partsAt("One\nTwo\nThree\n", got).line;
  assert.deepEqual(["", "one\nTwo\nThree\n", "One\n\nTwo\nThree\n", "One\nTwo", "One\nTwo\nThree\nFour\n"].map(at), [1, 1, 2, 3, 4]);
  assert.equal(partsAt("One\nTwo \n", "").want, "One\nTwo");
});

test("a program that should work gets a plain sentence", () => {
  const want = { builds: true, crashes: false, stdout: "One\n" }, got = (state: any, more = {}) => differences(want, { state, stdout: "", stderr: "", diagnostics: [], ...more })[0];
  assert.equal(got("build-failed"), "It does not compile yet.");
  assert.equal(got("crashed"), "It compiles, but then it crashes.");
  assert.equal(got("timed-out"), "It compiles, but it does not finish in time.");
  assert.equal(got("crashed", { exited: true, exitCode: 3 }), "It should run to its end, but it ended with exit code 3.");
  assert.equal(differences({ builds: false, crashes: false }, { state: "ok", stdout: "", stderr: "", diagnostics: [] })[0], "It should be refused by the compiler, but it ran.");
});
