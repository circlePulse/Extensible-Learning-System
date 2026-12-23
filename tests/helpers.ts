// A small made-up course for testing the engine. It says nothing about any real subject.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isBroken, loadCourse, parseCourse, type LoadedCourse } from "../engine/load.ts";

const slot = (id: string, more = {}) => ({ id, name: id, ...more });
const question = (id: string) => ({ id, ask: "Which?", options: [{ text: "this", correct: true, why: "yes" }, { text: "that", why: "no" }] });

export const course = (): any => ({
  formatVersion: 1, id: "demo", title: "Demo", summary: "For tests",
  runner: { id: "rust", options: {} },
  modules: [{
    id: "one", title: "One", goal: "Try things", units: [
      { id: "quiz", type: "quiz", title: "Quiz", passAt: 0.6, questions: [question("a"), question("b"), { kind: "connect", id: "c", ask: "Join", left: ["1", "2"], right: ["x", "y", "z"], pairs: [["1", "y"], ["2", "x"]], why: "so" }] },
      { id: "trace", type: "trace", title: "Trace", code: "fn main() {\n}\n", diagram: { kind: "memory", steps: [{ line: 1, note: "start", scene: { stack: [{ frame: "main", slots: [slot("a", { pointsTo: "h" })] }], heap: [{ id: "h", value: "hi" }] } }] } },
      {
        id: "task", type: "exercise", mode: "write", title: "Task", prompt: "Do it", hints: ["first", "second"],
        files: [{ path: "src/lib.rs", content: "pub fn one() -> i32 { 0 }", editable: true }, { path: "src/fixed.rs", content: "// fixed" }],
        tests: [{ path: "tests/one.rs", content: '#[test] fn is_one() { assert_eq!(exercise::one(), 1, "one()"); }' }],
        solutions: [{ title: "Say 1", files: [{ path: "src/lib.rs", content: "pub fn one() -> i32 { 1 }" }] }],
      },
      {
        id: "build", type: "project", title: "Build",
        files: [{ path: "src/lib.rs", content: "pub fn one() -> i32 { 0 }\npub fn two() -> i32 { 0 }", editable: true }, { path: "src/given.rs", content: "// given" }],
        milestones: ["one", "two"].map((name, i) => ({ id: name, title: name, prompt: "Do it", tests: [{ path: `tests/${name}.rs`, content: `#[test] fn is_${name}() { assert_eq!(build::${name}(), ${i + 1}, "${name}()"); }` }] })),
        solutions: [{ title: "Both", files: [{ path: "src/lib.rs", content: "pub fn one() -> i32 { 1 }\npub fn two() -> i32 { 2 }" }] }],
      },
    ],
  }],
});
export const unit = (c: any, id: string) => c.modules[0].units.find((u: any) => u.id === id);

const temps: string[] = [];
process.on("exit", () => { for (const t of temps) rmSync(t, { recursive: true, force: true, maxRetries: 5 }); });
export const temp = (name: string) => { const t = mkdtempSync(join(tmpdir(), `els-${name}-`)); temps.push(t); return t; };

// Puts a course on disk. "passed" lists the units that count as checked.
export function onDisk(c: any, passed?: string[]): LoadedCourse {
  const folder = temp("course");
  writeFileSync(join(folder, "course.json"), JSON.stringify(c));
  const loaded = loadCourse(folder);
  if (isBroken(loaded)) throw new Error(loaded.errors.join("\n"));
  const units = Object.fromEntries(Object.entries(loaded.hashes).filter(([id]) => !passed || passed.includes(id)));
  writeFileSync(join(folder, "checked.json"), JSON.stringify({ checkedWith: "test", units }));
  return loaded;
}
export const errors = (change: (c: any) => void): string[] => {
  const c = course();
  change(c);
  const loaded = parseCourse(c, temp("empty"));
  return isBroken(loaded) ? loaded.errors : [];
};
