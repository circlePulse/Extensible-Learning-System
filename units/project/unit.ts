import { isUtf8 } from "node:buffer";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { z } from "zod";
import { checkTask, judge, merge, type Reject, type Solution, type Verdict } from "../../engine/code-task.ts";
import { safePath } from "../../engine/schema.ts";
import { codeBlocks, whatTheAppShows, whyItSaysSo } from "../../engine/sheet.ts";
import type { ActionContext, Attempt, CodeFile, SourceFile, Trials, UnitType } from "../../engine/types.ts";

type Milestone = { id: string; title: string; prompt: string; tests: SourceFile[]; hints: string[]; mustReject: Reject[]; trials?: Trials };
type Project = {
  id: string; title: string; intro?: string; files: SourceFile[]; learnerMayAddFiles: boolean;
  run?: { args: string[]; stdin?: string; seconds: number }; milestones: Milestone[]; solutions: Solution[];
};

const ignored = new Set(["target", "node_modules"]);
const largest = 1024 * 1024;

// The project is an ordinary folder that the learner may also edit elsewhere, so it is read afresh every time.
// These are the files that the editor can show. Judging uses a copy of the whole folder instead.
function readFolder(folder: string): CodeFile[] {
  const files: CodeFile[] = [];
  const walk = (at: string) => {
    for (const d of readdirSync(at, { withFileTypes: true })) {
      if (d.name.startsWith(".") || ignored.has(d.name)) continue;
      const full = join(at, d.name), path = relative(folder, full);
      if (d.isDirectory()) walk(full);
      else if (d.isFile() && safePath.safeParse(path).success && path !== "Cargo.lock" && statSync(full).size <= largest) {
        const content = readFileSync(full);
        if (isUtf8(content)) files.push({ path, content: content.toString("utf8") });
      }
    }
  };
  walk(folder);
  return files.sort((a, b) => a.path < b.path ? -1 : 1);
}
// the files the task is about come first, in the order the course lists them
const inOrder = (u: Project, files: CodeFile[]) => {
  const place = (f: CodeFile) => { const i = u.files.findIndex(x => x.path === f.path); return i < 0 ? u.files.length : i; };
  return [...files].sort((a, b) => place(a) - place(b));
};
function write(folder: string, f: CodeFile) {
  mkdirSync(dirname(join(folder, f.path)), { recursive: true });
  writeFileSync(join(folder, f.path), f.content);
}

const begun = (c: ActionContext<Project>) => existsSync(c.projectFolder);
const upTo = (u: Project, id: string) => {
  const i = u.milestones.findIndex(m => m.id === id);
  if (i < 0) throw new Error(`There is no milestone called "${id}".`);
  return u.milestones.slice(0, i + 1);
};
const given = (u: Project): CodeFile[] => u.files.filter(f => !f.editable).map(({ path, content }) => ({ path, content }));
// the learner's folder as it is, except that files they may not change are the course's own
const judgeFolder = (c: ActionContext<Project>, ms: Milestone[]) => judge(c.runner, { name: c.unit.id, folder: c.projectFolder, files: given(c.unit), tests: testsOf(ms) }, c.errorNotes);
const testsOf = (ms: Milestone[]) => ms.flatMap(m => m.tests);
// a milestone counts while the latest check that covered it passed
function reached(u: Project, attempts: Attempt[]): string[] {
  const state = new Map<string, boolean>();
  for (const a of attempts) if (a.action === "check") for (const [id, ok] of Object.entries(a.data.milestones as Record<string, boolean>)) state.set(id, ok);
  return u.milestones.filter(m => state.get(m.id)).map(m => m.id);
}

const project: UnitType<Project> = {
  type: "project",
  label: "Project",
  shape: k => k.z.strictObject({
    ...k.base, type: k.z.literal("project"), intro: k.md.optional(), files: k.files, learnerMayAddFiles: k.z.boolean().default(true),
    run: k.z.strictObject({ args: k.z.array(k.z.string()).default([]), stdin: k.z.string().optional(), seconds: k.z.number().default(10) }).optional(),
    solutions: k.solutions,
    milestones: k.z.array(k.z.strictObject({ id: k.id, title: k.z.string(), ...k.task, tests: k.z.array(k.file).min(1) })).min(1),
  }),
  view: (u, c) => {
    const over = project.finished(u, c.attempts) || c.attempts.some(a => a.action === "dispute");
    return {
      intro: u.intro, folder: c.projectFolder, begun: begun(c), files: begun(c) ? inOrder(u, merge(readFolder(c.projectFolder), given(u))) : u.files.map(({ path, content }) => ({ path, content })),
      readOnly: u.files.filter(f => !f.editable).map(f => f.path), learnerMayAddFiles: u.learnerMayAddFiles, canRun: !!u.run, reached: reached(u, c.attempts),
      milestones: u.milestones.map(m => ({
        id: m.id, title: m.title, prompt: m.prompt, tests: m.tests,
        hints: { total: m.hints.length, opened: m.hints.slice(0, Math.max(0, ...c.attempts.filter(a => a.action === "hint" && a.data.milestone === m.id).map(a => a.data.hint + 1))) },
      })),
      solutions: over ? u.solutions : undefined,
    };
  },
  actions: {
    begin: {
      input: z.strictObject({}),
      run: async c => {
        if (!begun(c)) for (const f of merge(c.runner.projectFiles(c.unit.id), c.unit.files)) write(c.projectFolder, f);
        return { result: {} };
      },
    },
    save: {
      // "was" is what the browser last saw. If the file changed since, someone edited it elsewhere and nothing is overwritten.
      input: z.strictObject({ path: safePath, content: z.string().max(largest), was: z.string().optional() }),
      run: async (c, { path, content, was }) => {
        if (!begun(c)) throw new Error("Start the project first.");
        if (c.unit.files.some(f => f.path === path && !f.editable)) throw new Error(`${path} is read-only in this project.`);
        const target = join(c.projectFolder, path), now = existsSync(target) ? readFileSync(target, "utf8") : undefined;
        if (now !== undefined && now !== was && now !== content) return { result: { conflict: now } };
        write(c.projectFolder, { path, content });
        return { result: { saved: true } };
      },
    },
    check: {
      input: z.strictObject({ milestone: z.string() }),
      run: async (c, { milestone }) => {
        const covered = upTo(c.unit, milestone), files = readFolder(c.projectFolder), milestones: Record<string, boolean> = {};
        const verdict = await judgeFolder(c, covered);
        // Only what was really tested is noted. A milestone that could not be tested keeps the state it had.
        const note = (ms: Milestone[], v: Verdict) => {
          if (!["passed", "failed"].includes(v.tests!.state)) return;
          const failed = new Set(v.tests!.tests.filter(t => t.state !== "passed").map(t => t.file));
          for (const m of ms) milestones[m.id] = m.tests.every(t => !failed.has(t.path));
        };
        note(covered, verdict);
        // the tests of one milestone may not fit the code while those of another do
        if (verdict.tests!.state === "tests-do-not-fit" && covered.length > 1) for (const m of covered) note([m], await judgeFolder(c, [m]));
        return { result: { ...verdict, milestones }, record: verdict.problem ? undefined : { milestone, milestones, passed: verdict.passed, files } };
      },
    },
    run: {
      input: z.strictObject({}),
      run: async c => {
        const o = c.unit.run;
        if (!o) throw new Error("This project has nothing to run.");
        const report = await c.runner.run({ name: c.unit.id, folder: c.projectFolder, files: given(c.unit), args: o.args, stdin: o.stdin, seconds: o.seconds });
        return { result: { report, notes: report.diagnostics.filter(d => d.code && c.errorNotes[d.code]).map(d => ({ code: d.code!, note: c.errorNotes[d.code!] })) } };
      },
    },
    hint: {
      input: z.strictObject({ milestone: z.string(), hint: z.number().int().min(0) }),
      run: async ({ unit }, { milestone, hint }) => ({ result: { text: upTo(unit, milestone).at(-1)!.hints[hint] }, record: { milestone, hint } }),
    },
    dispute: {
      input: z.strictObject({ milestone: z.string(), note: z.string().max(2000) }),
      run: async (c, { milestone, note }) => {
        const files = readFolder(c.projectFolder), v = await judgeFolder(c, upTo(c.unit, milestone));
        return { result: {}, record: { milestone, files, note, shown: whatTheAppShows(v), why: whyItSaysSo(v) } };
      },
    },
  },
  // a milestone is judged together with those before it
  task: (u, { milestone }) => u.milestones.some(m => m.id === milestone) ? [u.intro, ...upTo(u, milestone).map((m, i) => `**Milestone ${i + 1}: ${m.title}**\n\n${m.prompt}`)].filter(Boolean).join("\n\n") : undefined,
  finished: (u, attempts) => attempts.some(a => a.action === "check" && u.milestones.every(m => a.data.milestones[m.id])),
  async check(u, c) {
    const [first] = u.solutions;
    if (u.run) {
      const r = await c.runner.run({ name: u.id, files: merge(u.files, first.files), args: u.run.args, stdin: u.run.stdin, seconds: u.run.seconds });
      c.expect(r.state === "ok", "the finished program runs", r.problem?.detail ?? `${r.state} ${r.stderr}`);
    }
    for (const [i, m] of u.milestones.entries())
      await checkTask(c, { name: u.id, label: `${m.id}: `, starter: u.files, tests: m.tests, earlier: testsOf(u.milestones.slice(0, i)), solutions: u.solutions, mustReject: m.mustReject, trials: m.trials });
  },
  async answers(u, { runner }) {
    const verdict = (files: SourceFile[], ms: Milestone[]) => judge(runner, { name: u.id, files: merge(u.files, files), tests: testsOf(ms) });
    const parts = [`Press **Start project** first. If you change nothing and check milestone 1: ${whatTheAppShows(await verdict([], u.milestones.slice(0, 1)))}.`];
    for (const s of u.solutions) parts.push(`#### Correct, all milestones: ${s.title}\n\n${codeBlocks(s.files)}\n\nCheck milestone ${u.milestones.length} and the app should accept it: ${whatTheAppShows(await verdict(s.files, u.milestones))}.`);
    for (const [i, m] of u.milestones.entries()) for (const r of m.mustReject)
      parts.push(`#### Wrong, milestone ${i + 1}: ${r.title}\n\n${codeBlocks(r.files)}\n\nCheck milestone ${i + 1} and the app should reject it: ${whatTheAppShows(await verdict(r.files, u.milestones.slice(0, i + 1)))}.\n\nWhy it is wrong: ${r.why}`);
    if (u.run) {
      const r = await runner.run({ name: u.id, files: merge(u.files, u.solutions[0].files), args: u.run.args, stdin: u.run.stdin, seconds: u.run.seconds });
      parts.push(`#### Running the finished program\n\nWith a correct answer in place, **Run** should show:\n\n\`\`\`text\n${r.stdout.trimEnd()}\n\`\`\``);
    }
    return parts.join("\n\n");
  },
};
export default project;
