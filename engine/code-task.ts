// What exercises and projects have in common: putting files together, and turning a run into a verdict.
import { differences, errorCodes } from "./outcome.ts";
import type { Outcome } from "./schema.ts";
import type { BoundRunner, CheckContext, CodeFile, RunReport, SourceFile, TestReport, Trials } from "./types.ts";

export type Solution = { title: string; tradeoff?: string; files: SourceFile[] };
export type Reject = { title: string; why: string; caughtBy?: string; files: SourceFile[] };

export type Verdict = {
  passed: boolean;
  problem: boolean; // the app failed, so nothing was judged
  tests?: TestReport;
  run?: RunReport;
  differences: string[];
  notes: { code: string; note: string }[];
};

// Later files replace earlier ones with the same path.
export const merge = (...sets: CodeFile[][]): CodeFile[] => [...new Map(sets.flat().map(f => [f.path, { path: f.path, content: f.content }])).values()];

// Only files the learner is meant to change are taken from the browser.
export function learnerFiles(starter: SourceFile[], given: CodeFile[], mayAdd: boolean): CodeFile[] {
  const allowed = given.filter(g => { const s = starter.find(f => f.path === g.path); return s ? s.editable : mayAdd; });
  return merge(starter, allowed);
}

export async function judge(runner: BoundRunner, o: { name?: string; files: CodeFile[]; folder?: string; tests: CodeFile[]; expect?: Outcome; slot?: string }, errorNotes: Record<string, string> = {}): Promise<Verdict> {
  const job = { name: o.name, files: o.files, folder: o.folder, slot: o.slot };
  const tests = o.tests.length ? await runner.test({ ...job, tests: o.tests }) : undefined;
  const run = o.expect ? await runner.run(job) : undefined;
  const wrong = run && run.state !== "problem" ? differences(o.expect!, run) : [];
  const codes = [...new Set([...(tests?.diagnostics ?? []), ...(run?.diagnostics ?? [])].filter(d => d.level === "error").flatMap(d => d.code ?? []))];
  const problem = tests?.state === "problem" || run?.state === "problem";
  return {
    passed: !problem && (!tests || tests.state === "passed") && !wrong.length, problem,
    tests, run, differences: wrong, notes: codes.filter(c => errorNotes[c]).map(code => ({ code, note: errorNotes[code] })),
  };
}

export const caughtBy = (v: Verdict): string[] => [
  ...(v.tests?.tests.filter(t => t.state !== "passed").map(t => t.name) ?? []),
  ...(v.tests?.diagnostics.filter(d => d.level === "error").map(d => d.code ?? `“${d.message}”`) ?? []),
  ...(v.run ? errorCodes(v.run) : []),
];

export const describe = (v: Verdict): string => {
  if (v.problem) return `${(v.tests?.problem ?? v.run?.problem)?.title}: ${(v.tests?.problem ?? v.run?.problem)?.detail}`;
  if (v.passed) return "passed";
  return [...v.differences, ...caughtBy(v)].join("; ") || v.tests?.state || "failed";
};

const fewestTrials = 10;

// The promise behind every coding task: starters fail, listed solutions pass, listed wrong answers are caught.
export async function checkTask(c: CheckContext, t: { name?: string; label: string; starter: SourceFile[]; tests: CodeFile[]; earlier?: CodeFile[]; expect?: Outcome; solutions: Solution[]; mustReject: Reject[]; trials?: Trials }) {
  const all = [...(t.earlier ?? []), ...t.tests];
  const unreliable = c.runner.testProblems(t.tests);
  c.expect(!unreliable.length, `${t.label}the tests do not depend on anything that varies`, unreliable.join("; "));
  const start = await judge(c.runner, { name: t.name, files: merge(t.starter), tests: t.tests, expect: t.expect });
  c.expect(!start.passed && !start.problem, `${t.label}the starting code does not pass yet`, describe(start));
  for (const s of t.solutions) {
    const v = await judge(c.runner, { name: t.name, files: merge(t.starter, s.files), tests: all, expect: t.expect });
    c.expect(v.passed, `${t.label}correct answer accepted: ${s.title}`, describe(v));
    const warnings = [...(v.tests?.diagnostics ?? []), ...(t.expect?.builds ? v.run?.diagnostics ?? [] : [])].filter(d => d.level === "warning");
    c.expect(!warnings.length, `${t.label}no compiler warnings: ${s.title}`, warnings.map(w => w.message).join("; "));
  }
  for (const r of t.mustReject) {
    const v = await judge(c.runner, { name: t.name, files: merge(t.starter, r.files), tests: all, expect: t.expect });
    const right = !r.caughtBy || caughtBy(v).includes(r.caughtBy);
    c.expect(!v.passed && !v.problem && right, `${t.label}wrong answer rejected: ${r.title}`, right ? describe(v) : `expected ${r.caughtBy} to catch it, but got: ${describe(v)}`);
  }

  // The same, with many more answers. This is where a test that asks for too much or too little shows up.
  const { accept = [], reject = [] } = t.trials ?? {}, place = t.starter.find(f => f.editable)!.path;
  const wrongly: Record<"accepted" | "rejected", string[]> = { accepted: [], rejected: [] };
  await c.many([...accept.map(a => ({ ...a, want: true })), ...reject.map(a => ({ ...a, want: false }))], async ({ title, content, want }, runner) => {
    const v = await judge(runner, { name: t.name, files: merge(t.starter, [{ path: place, content }]), tests: all, expect: t.expect });
    if (v.problem || v.passed !== want) wrongly[want || v.problem ? "rejected" : "accepted"].push(`${title} (${describe(v)})`);
  });
  c.expect(accept.length >= fewestTrials && reject.length >= fewestTrials, `${t.label}at least ${fewestTrials} more right and ${fewestTrials} more wrong answers are tried`, `there are ${accept.length} and ${reject.length}`);
  c.expect(!wrongly.rejected.length, `${t.label}${accept.length} more right answers accepted`, wrongly.rejected.join("\n"));
  c.expect(!wrongly.accepted.length, `${t.label}${reject.length} more wrong answers rejected`, wrongly.accepted.join("\n"));
}
