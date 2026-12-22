import assert from "node:assert/strict";
import { test } from "node:test";
import { differences } from "../engine/outcome.ts";

const printed = (stdout: string) => differences({ builds: true, crashes: false, stdout: "One\nTwo\n" }, { state: "ok", stdout, stderr: "", diagnostics: [] });

test("what cannot be seen on the screen does not count", () => {
  for (const same of ["One\nTwo\n", "One\nTwo", "One \nTwo\t\n", "One\r\nTwo\r\n"]) assert.deepEqual(printed(same), [], JSON.stringify(same));
});

test("empty lines count, also at the end", () => {
  for (const more of ["One\nTwo\n\n", "One\nTwo\n\n\n", "One\nTwo\n \n"]) assert.deepEqual(printed(more), ["It prints the right text, but there is an empty line too many at the end."], JSON.stringify(more));
  for (const other of ["\nOne\nTwo\n", "One\n\nTwo\n", " One\nTwo\n", "One  Two\n", "One\n", ""]) assert.match(printed(other)[0], /^Expected it to print/, JSON.stringify(other));
});
