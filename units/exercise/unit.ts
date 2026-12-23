import { z } from "zod";
import { assist, filesGiven, toolsOf, type Tool } from "../../engine/assist.ts";
import { checkTask, judge, learnerFiles, merge, type OwnTests, type Reject, type Solution, type StyleRules, type Task } from "../../engine/code-task.ts";
import { answer, answerShape, find, reveal, revealShape, standings, viewQuestion } from "../../engine/questions.ts";
import { safePath, tool, type Outcome, type Question } from "../../engine/schema.ts";
import { codeBlocks, questionAnswer, whatTheAppShows, whyItSaysSo } from "../../engine/sheet.ts";
import type { CodeFile, SourceFile, Trials, UnitType } from "../../engine/types.ts";

type Exercise = {
  id: string; title: string; mode: "write" | "fix" | "break"; prompt: string; files: SourceFile[]; learnerMayAddFiles: boolean;
  tests: SourceFile[]; expect?: Outcome; ownTests?: OwnTests; watched?: { tests: SourceFile[]; orders?: number }; style?: StyleRules; tools?: Tool[]; hints: string[]; mustReject: Reject[]; trials?: Trials; solutions: Solution[]; followUp: Question[];
};

const given = filesGiven(safePath);
const mine = (u: Exercise, files: CodeFile[]) => learnerFiles(u.files, files, u.learnerMayAddFiles);
// everything that an answer to this exercise is judged by
const task = (u: Exercise, files: CodeFile[]): Task => ({
  files, tests: u.tests, expect: u.expect, own: u.ownTests, watched: u.watched, style: u.style, theirs: u.files.some(f => f.editable && !f.path.startsWith("tests/")),
  editable: files.map(f => f.path).filter(p => u.files.find(f => f.path === p)?.editable ?? true), solutions: u.solutions.map(s => merge(u.files, s.files)),
});

const exercise: UnitType<Exercise> = {
  type: "exercise",
  label: "Exercise",
  shape: k => k.z.strictObject({
    ...k.base, type: k.z.literal("exercise"), mode: k.z.enum(["write", "fix", "break"]), ...k.task,
    files: k.files, learnerMayAddFiles: k.z.boolean().default(false),
    expect: k.outcome.optional(), solutions: k.solutions, followUp: k.z.array(k.question).default([]),
    watched: k.watched, style: k.style, tools: k.tools,
  }).refine(u => u.tests.length > 0 || u.expect || u.ownTests, "give tests, expect or ownTests")
    .refine(u => !u.ownTests || (u.files as SourceFile[]).some(f => f.editable && f.path === u.ownTests!.path), "the file for the learner's own tests has to be one that they can edit")
    .refine(u => u.files.some(f => f.editable), "the learner needs at least one editable file"),
  view: (u, { attempts }) => {
    const over = exercise.finished(u, attempts) || attempts.some(a => a.action === "dispute");
    const opened = Math.max(0, ...attempts.filter(a => a.action === "hint").map(a => a.data.hint + 1));
    return {
      mode: u.mode, prompt: u.prompt, files: u.files, tests: [...u.tests, ...u.watched?.tests ?? []], learnerMayAddFiles: u.learnerMayAddFiles, watched: !!u.watched,
      hints: { total: u.hints.length, opened: u.hints.slice(0, opened) },
      ownTests: u.ownTests && { path: u.ownTests.path, broken: u.ownTests.versions.filter(v => !v.right).length }, tools: [...new Set([...u.tools ?? [], ...u.style?.formatted ? ["format"] : []])], style: u.style,
      versions: over ? u.ownTests?.versions : undefined, solutions: over ? u.solutions : undefined, followUp: over ? u.followUp.map(viewQuestion) : undefined, answered: standings(u.followUp, attempts),
    };
  },
  actions: {
    check: {
      input: z.strictObject({ files: given }),
      run: async ({ unit, runner }, { files }) => {
        const all = mine(unit, files), result = await judge(runner, task(unit, all));
        return { result, record: result.problem ? undefined : { passed: result.passed, files: all } };
      },
    },
    assist: {
      input: z.strictObject({ files: given, tool }),
      run: async ({ unit, runner }, { files, tool }) => {
        if (!unit.tools?.includes(tool) && !(tool === "format" && unit.style?.formatted)) throw new Error("This exercise has no such button.");
        const all = mine(unit, files), { editable } = task(unit, all);
        return { result: await assist(runner, tool, { files: all, editable: all.filter(f => editable!.includes(f.path)) }) };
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
        const all = mine(unit, files), v = await judge(runner, task(unit, all));
        return { result: {}, record: { files: all.filter(f => unit.files.find(s => s.path === f.path)?.editable ?? true), note, shown: whatTheAppShows(v), why: whyItSaysSo(v) } };
      },
    },
  },
  needs: u => [...toolsOf(u.tools), ...u.style?.formatted ? ["format" as const] : [], ...u.style?.rules ? ["style" as const] : [], ...u.watched ? ["watch" as const] : []],
  task: u => u.prompt,
  finished: (_, attempts) => attempts.some(a => a.action === "check" && a.data.passed),
  async check(u, c) {
    await checkTask(c, { label: "", starter: u.files, tests: u.tests, expect: u.expect, own: u.ownTests, watched: u.watched, style: u.style, solutions: u.solutions, mustReject: u.mustReject, trials: u.trials });
  },
  async answers(u, { runner }) {
    const says = async (files: SourceFile[]) => whatTheAppShows(await judge(runner, task(u, merge(u.files, files))));
    const parts = [`If you change nothing: ${await says([])}.`];
    for (const s of u.solutions) parts.push(`#### Correct: ${s.title}\n\n${codeBlocks(s.files)}\n\nThe app should accept it: ${await says(s.files)}.`);
    for (const r of u.mustReject) parts.push(`#### Wrong: ${r.title}\n\n${codeBlocks(r.files)}\n\nThe app should reject it: ${await says(r.files)}.\n\nWhy it is wrong: ${r.why}`);
    if (u.followUp.length) parts.push(`#### Question after finishing\n\n${u.followUp.map(questionAnswer).join("\n\n")}`);
    return parts.join("\n\n");
  },
};
export default exercise;
