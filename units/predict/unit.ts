import { z } from "zod";
import { differences } from "../../engine/outcome.ts";
import { answerShape, grade, save, viewQuestion } from "../../engine/questions.ts";
import type { Outcome, Question } from "../../engine/schema.ts";
import { questionAnswer } from "../../engine/sheet.ts";
import type { UnitType } from "../../engine/types.ts";

type Predict = { id: string; title: string; intro?: string; path: string; code: string; question: Question; outcome: Outcome; explain: string };

const predict: UnitType<Predict> = {
  type: "predict",
  label: "Predict",
  shape: k => k.z.strictObject({ ...k.base, type: k.z.literal("predict"), intro: k.md.optional(), path: k.z.string().default("src/main.rs"), code: k.z.string(), question: k.question, outcome: k.outcome, explain: k.md }),
  view: u => ({ intro: u.intro, code: u.code, question: viewQuestion(u.question) }),
  actions: {
    guess: {
      input: answerShape,
      run: async ({ unit, runner }, a) => {
        const g = grade(unit.question, a), report = await runner.run({ files: [{ path: unit.path, content: unit.code }] });
        // if this ever disagrees with the course, the course is wrong and the learner should hear it
        const surprise = report.state === "problem" ? [] : differences(unit.outcome, report);
        return { result: { grade: g, report, explain: unit.explain, surprise }, record: save(unit.question, a) };
      },
    },
  },
  finished: (_, attempts) => attempts.some(a => a.action === "guess"),
  async check(u, c) {
    const times = u.outcome.stdoutAnyOf ? 10 : 1, wrong = new Set<string>();
    for (let i = 0; i < times; i++) for (const d of differences(u.outcome, await c.runner.run({ files: [{ path: u.path, content: u.code }] }))) wrong.add(d);
    c.expect(!wrong.size, "the real result is the promised one", [...wrong].join(" "));
    c.expect(!u.outcome.builds || u.outcome.stdout !== undefined || !!u.outcome.stdoutAnyOf || u.outcome.crashes, "the course says what the program prints");
  },
  answers: async u => `${questionAnswer(u.question)}\n\nA wrong guess still finishes the unit. In both cases the app then runs the program and shows ${
    !u.outcome.builds ? `the compiler's error, ${u.outcome.errorCode}.` : u.outcome.crashes ? "the crash." : `its output:\n\n\`\`\`text\n${(u.outcome.stdout ?? u.outcome.stdoutAnyOf!.join("\n\nor\n\n")).trimEnd()}\n\`\`\``}`,
};
export default predict;
