import { z } from "zod";
import type { DiagramKind, Runner, UnitType } from "./types.ts";

// ---- small shared pieces
export const id = z.string().regex(/^[a-z0-9-]+$/, "use only lower-case letters, digits and dashes");
export const md = z.string().min(1);

// Paths are written to disk, so they must stay inside their folder.
export const safePath = z.string().max(200).regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]*(\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$/, "use a plain relative path such as src/main.rs");
export const file = z.strictObject({ path: safePath, content: z.string().optional(), from: safePath.optional(), editable: z.boolean().default(false) })
  .refine(f => (f.content === undefined) !== (f.from === undefined), "give either content or from");
const files = z.array(file).min(1).refine(all => new Set(all.map(f => f.path)).size === all.length, "two files have the same path");

export const outcome = z.strictObject({
  builds: z.boolean(),
  errorCode: z.string().optional(),
  crashes: z.boolean().default(false),
  stdout: z.string().optional(),
  stdoutAnyOf: z.array(z.string()).min(2).optional(),
  stderrIncludes: z.string().optional(),
  exitCode: z.number().int().min(1).max(255).optional(), // it ends itself with this code, which is not a crash
}).refine(o => o.builds || !(o.crashes || o.stdout !== undefined || o.stdoutAnyOf), "code that does not build cannot crash or print")
  .refine(o => !(o.builds && o.errorCode), "code that builds has no error code")
  .refine(o => o.exitCode === undefined || (o.builds && !o.crashes), "only a program that builds and does not crash has an exit code of its own");
export type Outcome = z.infer<typeof outcome>;

// for a diagram of a program that can't be run to its end: it hangs, or running it could do anything
export const notRun = z.strictObject({ because: z.enum(["never-ends", "must-not-run"]), why: md });
const traced = { outcome: outcome.optional(), notRun: notRun.optional() };
const oneFate = (t: any) => !(t.outcome && t.notRun);

// ---- questions
const option = z.strictObject({ text: md, correct: z.boolean().default(false), why: md });
const choice = z.strictObject({ kind: z.literal("choice").default("choice"), id, ask: md, options: z.array(option).min(2) })
  .refine(q => q.options.some(o => o.correct), "needs a correct option")
  .refine(q => q.options.some(o => !o.correct), "needs a wrong option")
  .refine(q => new Set(q.options.map(o => o.text)).size === q.options.length, "two options have the same text");
const connect = z.strictObject({
  kind: z.literal("connect"), id, ask: md,
  left: z.array(md).min(2), right: z.array(md).min(2),
  pairs: z.array(z.tuple([z.string(), z.string()])).min(1), why: md,
}).refine(q => q.pairs.every(([l, r]) => q.left.includes(l) && q.right.includes(r)), "pairs must use listed items")
  .refine(q => q.left.every(l => q.pairs.filter(p => p[0] === l).length === 1), "each left item needs exactly one pair");
export const question = z.union([connect, choice]);
export type Question = z.infer<typeof question>;

// ---- shared by exercises and project milestones
const solutions = z.array(z.strictObject({ title: z.string(), tradeoff: md.optional(), files })).min(1);
const task = {
  prompt: md,
  tests: z.array(file).default([]),
  hints: z.array(md).default([]),
  // likely wrong answers. caughtBy names the test or the error code that has to catch it
  mustReject: z.array(z.strictObject({ title: z.string(), why: md, caughtBy: z.string().optional(), files })).default([]),
  // one file with many more right and wrong answers to try against the tests. Learners never see it
  trials: z.strictObject({ from: safePath }).optional(),
  // the learner writes the tests. They have to accept every right version of the code and catch every broken one.
  // The code that comes with the task, or the learner's own, is a right version too
  ownTests: z.strictObject({
    path: safePath,
    versions: z.array(z.strictObject({ title: z.string(), right: z.boolean().default(false), why: md, files })).min(2),
  }).refine(o => o.versions.some(v => v.right), "needs another right version, so that tests that ask for too much are noticed")
    .refine(o => o.versions.some(v => !v.right), "needs a broken version").optional(),
};
// buttons that help with the code but do not judge it
// test = the tests in the code. watch = a slow run that finds hidden mistakes, with an optional tool. expand = the code that macros become
export const tool = z.enum(["test", "format", "style", "watch", "expand"]);
const tools = z.array(tool).min(1).optional();
// how the code has to look. Only the named rules of the linter count, because a newer one may have more of them
const style = z.strictObject({ rules: z.array(z.string()).min(1).optional(), formatted: z.literal(true).optional() }).refine(s => s.rules || s.formatted, "give rules or formatted").optional();

// Tests that run once more under a tool that sees hidden mistakes. It is many times slower, so they are tests of their own.
// orders: for threads, in how many different orders they take their turns
const watched = z.strictObject({ tests: z.array(file).min(1), orders: z.number().int().min(2).max(32).optional() }).optional();

function kit(kinds: DiagramKind[]) {
  const diagram = z.discriminatedUnion("kind", kinds.map(k => z.strictObject({
    kind: z.literal(k.kind),
    ...(k.chart ? { chart: k.chart } : {}), // what every step has in common
    proof: file.optional(), // a test that confirms what the diagram claims
    program: file.optional(), // for a diagram without code beside it: a program that really goes through these steps. Only the check uses it
    leavesOut: z.array(z.string()).min(1).optional(), // variables, fields and functions of the program that the picture leaves out on purpose
    steps: z.array(z.strictObject({
      line: z.number().int().positive().optional(),
      title: z.string().optional(),
      note: md,
      output: z.string().optional(), // everything printed up to this step
      scene: k.scene,
    })).min(1),
  }).superRefine((d: any, ctx) => { for (const message of k.problems?.(d) ?? []) ctx.addIssue({ code: "custom", message }); })) as any);
  // libraries: which of the course's libraries every program in this unit can use
  // optional: a learner may skip this unit, and the module still counts as finished
  const base = { id, title: z.string().min(1), concepts: z.array(id).default([]), libraries: z.array(z.string()).min(1).optional(), optional: z.literal(true).optional() };
  return { z, id, md, file, files, outcome, traced, oneFate, question, solutions, task, tools, style, watched, diagram, base };
}
export type Kit = ReturnType<typeof kit>;

export type Diagram = { kind: string; chart?: any; proof?: { path: string; content: string }; program?: { path: string; content: string }; leavesOut?: string[]; steps: { line?: number; title?: string; note: string; output?: string; scene: any }[] };
export type Unit = { id: string; type: string; title: string; concepts: string[]; libraries?: string[]; optional?: true; [field: string]: any };
export type Module = { id: string; part?: string; title: string; goal: string; units: Unit[] };
export type Course = {
  formatVersion: 1; id: string; title: string; summary: string;
  runner: { id: string; options: any };
  libraries?: Record<string, any>; // in the words of the runner
  lock?: string; // their exact versions, from the file beside course.json
  parts: { id: string; title: string; optional: boolean }[];
  modules: Module[];
};

export function courseSchema(plugins: { units: UnitType[]; diagrams: DiagramKind[]; runners: Runner[] }) {
  const pieces = kit(plugins.diagrams);
  const unit = z.discriminatedUnion("type", plugins.units.map(u => u.shape(pieces)) as any);
  return z.strictObject({
    $schema: z.string().optional(),
    formatVersion: z.literal(1),
    id, title: z.string(), summary: z.string(),
    runner: z.strictObject({ id: z.enum(plugins.runners.map(r => r.id)), options: z.record(z.string(), z.unknown()).default({}) }),
    libraries: z.record(z.string(), z.unknown()).optional(), // outside libraries, and which version of each
    parts: z.array(z.strictObject({ id, title: z.string(), optional: z.boolean().default(false) })).default([]),
    errorNotes: z.unknown().optional().describe("Not used any more. Learners read the compiler's own messages."), // so that courses from before still open
    modules: z.array(z.strictObject({ id, part: id.optional(), title: z.string(), goal: z.string(), units: z.array(unit).min(1) })).min(1),
  }).superRefine((course: any, ctx) => {
    const seen = new Set<string>();
    course.modules.forEach((m: any, i: number) => {
      if (m.part && !course.parts.some((p: any) => p.id === m.part)) ctx.addIssue({ code: "custom", path: ["modules", i, "part"], message: `there is no part called "${m.part}"` });
      m.units.forEach((u: any, j: number) => {
        // progress is saved against the unit id, so it has to be unique in the course
        if (seen.has(u.id)) ctx.addIssue({ code: "custom", path: ["modules", i, "units", j, "id"], message: `"${u.id}" is already used by another unit` });
        seen.add(u.id);
      });
    });
    const runner = plugins.runners.find(r => r.id === course.runner.id);
    const options = runner?.options.safeParse(course.runner.options);
    if (options && !options.success) for (const issue of options.error.issues) ctx.addIssue({ code: "custom", path: ["runner", "options", ...issue.path], message: issue.message });
  });
}
