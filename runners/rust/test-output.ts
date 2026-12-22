import type { Finished } from "../../engine/process.ts";
import type { TestCase } from "../../engine/types.ts";

type Result = Omit<TestCase, "file" | "name">;

// Reads the plain-text report of one Rust test. Course tests are written as
//   assert_eq!(what_the_code_returned, what_it_should_return, "how it was called")
// so left is what the learner got and right is what was expected.
export function readTestOutput(name: string, done: Finished): Result {
  if (done.end === "timed-out") return { state: "timed-out", message: "It was still running after several seconds, so it was stopped. Look for a loop that never ends." };
  if (done.end === "too-much-output") return { state: "timed-out", message: "It printed without stopping, so it was stopped. Look for a loop that never ends." };
  if (done.end !== "exited") return { state: "crashed", message: "The test was stopped." };
  if (done.code === 0 && /^test result: ok\. 1 passed/m.test(done.stdout)) return { state: "passed" };
  if (done.code === 0) return { state: "crashed", message: "The program ended before the test was over. Look for something that exits early." };

  const body = new RegExp(`^---- ${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} stdout ----\\n([\\s\\S]*?)\\n*^failures:$`, "m").exec(done.stdout)?.[1];
  if (body === undefined) {
    const overflow = /overflowed its stack/.test(done.stderr);
    return { state: "crashed", message: overflow ? "The stack ran out of space. A function is probably calling itself without end." : `The program crashed (${done.signal ?? `exit code ${done.code}`}).` };
  }
  const panic = /^thread '[^\n]*' (?:\(\d+\) )?panicked at ([^\n]+?):(\d+):\d+:\n/m.exec(body);
  if (!panic) return { state: "failed", message: body.trim() };
  const [heading, path, line] = panic, output = body.slice(0, panic.index).trimEnd() || undefined;
  const text = body.slice(panic.index + heading.length).split("\nnote: run with `RUST_BACKTRACE")[0].trimEnd();
  const compared = /^assertion `left == right` failed(?:: ([\s\S]*?))?\n {2}left: ([\s\S]*?)\n right: ([\s\S]*)$/.exec(text);
  if (compared) return { state: "failed", called: compared[1], got: compared[2], expected: compared[3], output };
  const inTest = path.startsWith("tests/");
  return { state: "failed", message: inTest ? text : text.startsWith("not yet implemented") ? "This part still contains todo!()." : `Your code panicked: ${text}`, at: inTest ? undefined : { path, line: +line }, output };
}
