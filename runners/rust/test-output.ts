import type { Finished } from "../../engine/process.ts";
import type { TestCase } from "../../engine/types.ts";
import { inPackage } from "./cargo.ts";

type Result = Omit<TestCase, "file" | "name">;

const mostShown = 4000; // of what the learner's code printed
const start = (s: string) => s.length > mostShown ? `${s.slice(0, mostShown)}…` : s;
const end = (s: string) => s.length > mostShown ? `…${s.slice(-mostShown)}` : s;

// what the report of the only failed test says, between its heading and the closing list of failures
function reportOf(name: string, stdout: string): string | undefined {
  const heading = `\n---- ${name} stdout ----\n`, from = stdout.indexOf(heading), to = stdout.lastIndexOf("\nfailures:\n");
  return from < 0 || to < from ? undefined : stdout.slice(from + heading.length, to);
}

// Reads the plain-text report of one Rust test. Course tests are written as
//   assert_eq!(what_the_code_returned, what_it_should_return, "how it was called")
// so left is what the learner got and right is what was expected.
// "own" is for tests that the learner wrote. Nobody knows what left and right mean there, so they are shown as Rust says it.
export function readTestOutput(name: string, done: Finished, own = false): Result {
  if (done.end === "timed-out") return { state: "timed-out", message: "It was still running after several seconds, so it was stopped. Look for a loop that never ends, or for something that waits forever." };
  if (done.end === "too-much-output") return { state: "timed-out", message: "It printed without stopping, so it was stopped. Look for a loop that never ends." };
  if (done.end === "too-much-memory") return { state: "timed-out", message: "It kept asking for more memory, so it was stopped. Look for a loop that never ends and keeps adding or printing something." };
  if (done.end !== "exited") return { state: "crashed", message: "The test was stopped." };
  // The pieces of this line are written one by one, and a thread of the learner's code may print in between.
  const finished = /test result: [\s\S]*?ok[\s\S]*?\. 1 passed/.test(done.stdout);
  if (done.code === 0 && finished) return { state: "passed" };
  if (done.code === 0) return { state: "crashed", message: "The program ended before the test was over. Look for something that exits early." };

  const body = reportOf(name, done.stdout);
  if (body === undefined) {
    if (/overflowed its stack/.test(done.stderr)) return { state: "crashed", message: "The stack ran out of space. A function may be calling itself without end, or a variable is too large for the stack." };
    return { state: "crashed", message: `The program crashed (${done.signal ?? `exit code ${done.code}`}).` };
  }
  // The learner's code may have caught other panics before. The last one of the test itself is the one that counts.
  const panics = [...body.matchAll(/^thread '([^\n]*)' (?:\(\d+\) )?panicked at ([^\n]+?):(\d+):\d+:\n/gm)];
  const panic = panics.findLast(p => p[1] === name) ?? panics.at(-1);
  const unexpected = /^note: (panic did not contain expected string[\s\S]*|test did not panic as expected[^\n]*)/m.exec(body)?.[1];
  if (unexpected) return { state: "failed", message: start(unexpected.trim()) };
  if (!panic) return { state: "failed", message: start(body.trim()) || "The code panicked without saying why." };
  const [heading, , where, line] = panic, path = inPackage(where), output = end(body.slice(0, panic.index).trimEnd()) || undefined;
  const text = body.slice(panic.index + heading.length).split("\nnote: run with `RUST_BACKTRACE")[0].trimEnd();
  if (own) return { state: "failed", message: start(text), at: { path, line: +line }, output };
  if (!path.startsWith("tests/")) return {
    state: "failed", ...text.startsWith("not yet implemented") ? { message: "This part still contains todo!().", unwritten: true } : { message: `Your code panicked: ${start(text)}` }, at: { path, line: +line }, output,
  };
  const compared = /^assertion `left == right` failed(?:: ([\s\S]*?))?\n {2}left: ([\s\S]*?)\n right: ([\s\S]*)$/.exec(text);
  return compared ? { state: "failed", called: compared[1], got: start(compared[2]), expected: start(compared[3]), output } : { state: "failed", message: start(text), output };
}
