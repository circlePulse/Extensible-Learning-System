import { z } from "zod";
import { checkTask, judge, learnerFiles, merge, type Reject, type Solution } from "../../engine/code-task.ts";
import { answer, answerShape, find, reveal, revealShape, standings, viewQuestion } from "../../engine/questions.ts";
import { safePath, type Outcome, type Question } from "../../engine/schema.ts";
import { codeBlocks, questionAnswer, whatTheAppShows, whyItSaysSo } from "../../engine/sheet.ts";
import type { SourceFile, Trials, UnitType } from "../../engine/types.ts";

type Exercise = {
  id: string; title: string; mode: "write" | "fix" | "break"; prompt: string; files: SourceFile[]; learnerMayAddFiles: boolean;
  tests: SourceFile[]; expect?: Outcome; hints: string[]; mustReject: Reject[]; trials?: Trials; solutions: Solution[]; followUp: Question[];
};

const given = z.array(z.strictObject({ path: safePath, content: z.string().max(200_000) })).max(50);

const exercise: UnitType<Exercise> = {
  type: "exercise",
  label: "Exercise",
  shape: k => k.z.strictObject({
    ...k.base, type: k.z.literal("exercise"), mode: k.z.enum(["write", "fix", "break"]), ...k.task,
    files: k.files, learnerMayAddFiles: k.z.boolean().default(false),
    expect: k.outcome.optional(), solutions: k.solutions, followUp: k.z.array(k.question).default([]),
  }).refine(u => u.tests.length > 0 || u.expect, "give tests or expect")
    .refine(u => u.files.some(f => f.editable), "the learner needs at least one editable file"),
  view: (u, { attempts }) => {
    const over = exercise.finished(u, attempts) || attempts.some(a => a.action === "dispute");
    const opened = Math.max(0, ...attempts.filter(a => a.action === "hint").map(a => a.data.hint + 1));
    return {
      mode: u.mode, prompt: u.prompt, files: u.files, tests: u.tests, learnerMayAddFiles: u.learnerMayAddFiles,
      hints: { total: u.hints.length, opened: u.hints.slice(0, opened) },
      solutions: over ? u.solutions : undefined, followUp: over ? u.followUp.map(viewQuestion) : undefined, answered: standings(u.followUp, attempts),
    };
  },
  actions: {
    check: {
      input: z.strictObject({ files: given }),
      run: async ({ unit, runner, errorNotes }, { files }) => {
        const mine = learnerFiles(unit.files, files, unit.learnerMayAddFiles);
        const result = await judge(runner, { files: mine, tests: unit.tests, expect: unit.expect }, errorNotes);
        return { result, record: result.problem ? undefined : { passed: result.passed, files: mine } };
      },
    },
    hint: {
      input: z.strictObject({ hint: z.number().int().min(0) }),
      run: async ({ unit }, { hint }) => ({ result: { text: unit.hints[hint] }, record: { hint } }),
    },
    answer: { input: answerShape, run: async ({ unit, attempts }, a) => answer(find(unit.followUp, a.question), attempts, a) },
    reveal: { input: revealShape, run: async ({ unit, attempts }, { question }) => reveal(find(unit.followUp, question), attempts) },
    dispute: {
      input: z.strictObject({ files: given, note: z.string().max(2000) }),
      run: async ({ unit, runner }, { files, note }) => {
        const mine = learnerFiles(unit.files, files, unit.learnerMayAddFiles), v = await judge(runner, { files: mine, tests: unit.tests, expect: unit.expect });
        return { result: {}, record: { files: mine.filter(f => unit.files.find(s => s.path === f.path)?.editable ?? true), note, shown: whatTheAppShows(v), why: whyItSaysSo(v) } };
      },
    },
  },
  task: u => u.prompt,
  finished: (_, attempts) => attempts.some(a => a.action === "check" && a.data.passed),
  async check(u, c) {
    await checkTask(c, { label: "", starter: u.files, tests: u.tests, expect: u.expect, solutions: u.solutions, mustReject: u.mustReject, trials: u.trials });
  },
  async answers(u, { runner }) {
    const says = async (files: SourceFile[]) => whatTheAppShows(await judge(runner, { files: merge(u.files, files), tests: u.tests, expect: u.expect }));
    const parts = [`If you change nothing: ${await says([])}.`];
    for (const s of u.solutions) parts.push(`#### Correct: ${s.title}\n\n${codeBlocks(s.files)}\n\nThe app should accept it: ${await says(s.files)}.`);
    for (const r of u.mustReject) parts.push(`#### Wrong: ${r.title}\n\n${codeBlocks(r.files)}\n\nThe app should reject it: ${await says(r.files)}.\n\nWhy it is wrong: ${r.why}`);
    if (u.followUp.length) parts.push(`#### Question after finishing\n\n${u.followUp.map(questionAnswer).join("\n\n")}`);
    return parts.join("\n\n");
  },
};
export default exercise;
