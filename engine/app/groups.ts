// The results of a check, put together by the function that they are about.
import type { TestCase, TestGroup, TestReport } from "../types.ts";

export type Group = TestGroup & {
  tests: TestCase[]; // those that ran
  good: number;
  bad: number; // went wrong. What is still to be written did not
  state: "done" | "wrong" | "waiting"; // waiting: nothing went wrong, but something is still to be written
  todo?: TestCase; // all of them stopped at a part that is still to be written, and this is the first one
};

export const groupsOf = (r: TestReport): Group[] => (r.groups ?? []).map(g => {
  const tests = r.tests.filter(t => t.group === g.name), good = tests.filter(t => t.state === "passed").length;
  const todo = tests.length && tests.every(t => t.unwritten) ? tests[0] : undefined, bad = todo ? 0 : tests.length - good;
  return { ...g, tests, good, bad, todo, state: good === g.total ? "done" : bad ? "wrong" : "waiting" };
});
export const count = (g: Group) => `${g.good} of ${g.total} passed`;
