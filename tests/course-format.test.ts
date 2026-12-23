import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isBroken, loadCourse, parseCourse, readTrials } from "../engine/load.ts";
import { course, errors, temp, unit } from "./helpers.ts";

const refused = (what: string, change: (c: any) => void, ...says: RegExp[]) => test(`refused: ${what}`, () => {
  const all = errors(change).join("\n");
  assert.ok(all, "the course was accepted");
  for (const s of says) assert.match(all, s);
});

test("a good course loads", () => assert.deepEqual(errors(() => {}), []));

refused("a unit type that does not exist", c => { unit(c, "quiz").type = "quizz"; }, /units\["quiz"\]/, /lesson/, /quiz/);
refused("a misspelled field", c => { unit(c, "task").hint = ["x"]; }, /units\["task"\]/, /hint/);
refused("a missing field", c => { delete unit(c, "task").prompt; }, /units\["task"\]\.prompt/);
refused("two units with one id", c => { unit(c, "trace").id = "quiz"; }, /already used/);
refused("a part that is not listed", c => { c.modules[0].part = "nowhere"; }, /no part called "nowhere"/);
refused("a newer course format", c => { c.formatVersion = 2; }, /formatVersion/);
refused("a language without a runner", c => { c.runner.id = "cobol"; }, /runner\.id/);
refused("a misspelled runner option", c => { c.runner.options.editon = "2024"; }, /runner\.options/, /editon/);
refused("a question without a right answer", c => { unit(c, "quiz").questions[0].options[0].correct = false; }, /needs a correct option/);
refused("a question without a wrong answer", c => { unit(c, "quiz").questions[0].options[1].correct = true; }, /needs a wrong option/);
refused("the same option twice", c => { unit(c, "quiz").questions[0].options[1].text = "this"; }, /same text/);
refused("a pair that uses an unlisted item", c => { unit(c, "quiz").questions[2].pairs[0][1] = "w"; }, /listed items/);
refused("a left item without a pair", c => { unit(c, "quiz").questions[2].pairs.pop(); }, /exactly one pair/);
refused("two questions with one id", c => { unit(c, "quiz").questions[1].id = "a"; }, /two questions/);
refused("an exercise that nothing judges", c => { unit(c, "task").tests = []; }, /give tests, expect or ownTests/);
refused("an exercise the learner cannot edit", c => { unit(c, "task").files[0].editable = false; }, /editable/);
refused("an exercise without a known answer", c => { unit(c, "task").solutions = []; }, /solutions/);
refused("an expected error in code that builds", c => { unit(c, "task").expect = { builds: true, errorCode: "E1" }; }, /no error code/);
refused("a pointer to nothing", c => { unit(c, "trace").diagram.steps[0].scene.stack[0].slots[0].pointsTo = "gone"; }, /points to "gone"/);
refused("a hidden program for a diagram that already shows one", c => { unit(c, "trace").diagram.program = { path: "src/main.rs", content: "fn main() {}" }; }, /needs no program of its own/);
refused("one id twice in a diagram step", c => { unit(c, "trace").diagram.steps[0].scene.heap[0].id = "a"; }, /used twice/);
for (const path of ["../up.rs", "/etc/up.rs", "src/../../up.rs", "~/up.rs", "a\\b.rs", ".ssh/key", "src//a.rs", ""])
  refused(`the file path ${JSON.stringify(path)}`, c => { unit(c, "task").files[0].path = path; }, /relative path/);

// The stamp in this folder was made by the first version of the player. If this fails, a change to the course format closes
// units that people have already opened: make the new field optional, without a default.
test("units that were checked by an older version stay checked", () => {
  const loaded = loadCourse(join(import.meta.dirname, "older-course"));
  assert.ok(!isBroken(loaded), "the older course no longer loads");
  const { "error-notes": _, ...units } = loaded.stamp!.units; // there were notes on compiler errors then
  assert.deepEqual(loaded.hashes, units);
});
test("a course that still has notes on compiler errors opens as before", () => {
  const c = course(), plain = parseCourse(course(), temp("plain"));
  c.errorNotes = { E0382: { note: "A value moved.", example: "fn main() {}" } };
  const loaded = parseCourse(c, temp("notes"));
  assert.ok(!isBroken(loaded) && !isBroken(plain));
  assert.deepEqual(loaded.hashes, plain.hashes);
});

test("text can live in files next to the course", () => {
  const folder = temp("files"), c = course();
  mkdirSync(join(folder, "code"));
  writeFileSync(join(folder, "code/a.rs"), "// from a file");
  unit(c, "task").files[0] = { path: "src/lib.rs", from: "code/a.rs", editable: true };
  const loaded = parseCourse(c, folder);
  assert.ok(!isBroken(loaded));
  assert.equal(unit(loaded.course, "task").files[0].content, "// from a file");
});

test("a missing file and a link that leaves the course folder are refused", () => {
  const folder = temp("files"), outside = temp("outside"), c = course();
  writeFileSync(join(outside, "secret.rs"), "secret");
  symlinkSync(join(outside, "secret.rs"), join(folder, "link.rs"));
  unit(c, "task").files = [{ path: "src/lib.rs", from: "gone.rs", editable: true }, { path: "src/b.rs", from: "link.rs" }];
  const loaded = parseCourse(c, folder);
  assert.ok(isBroken(loaded));
  assert.deepEqual(loaded.errors, ["the file gone.rs is missing", "link.rs is outside the course folder"]);
});

test("a course file that is not JSON gives one clear message", () => {
  const folder = temp("json");
  writeFileSync(join(folder, "course.json"), "{ not json");
  const loaded = loadCourse(folder);
  assert.ok(isBroken(loaded));
  assert.match(loaded.errors[0], /course\.json could not be read/);
});

test("changing a unit changes only that unit's fingerprint", () => {
  const folder = temp("hash"), a = parseCourse(course(), folder), c = course();
  unit(c, "quiz").title = "New title";
  const b = parseCourse(c, folder);
  assert.ok(!isBroken(a) && !isBroken(b));
  assert.deepEqual(Object.keys(a.hashes).filter(k => a.hashes[k] !== b.hashes[k]), ["quiz"]);
});

test("a file of trial answers is split up, and the shared part is added to each", () => {
  const read = (text: string) => { const errors: string[] = []; return { ...readTrials(text, "t.rs", errors), errors }; };
  assert.deepEqual(read("fn shared() {}\n\n// === accept: short\nfn a() {\n}\n\n// === reject: other\r\nfn b() {}\n"), {
    accept: [{ title: "short", content: "fn a() {\n}\n\nfn shared() {}\n" }], reject: [{ title: "other", content: "fn b() {}\n\nfn shared() {}\n" }], errors: [],
  });
  assert.match(read("fn a() {}").errors[0], /has no answers/);
  assert.match(read("# === accept: x\na\n# === reject: x\nb").errors[0], /two answers called "x"/);
});
