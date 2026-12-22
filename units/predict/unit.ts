import { z } from "zod";
import { differences } from "../../engine/outcome.ts";
import { answer, answerShape, reveal, revealShape, settled, standing, viewQuestion } from "../../engine/questions.ts";
import type { Outcome, Question } from "../../engine/schema.ts";
import { questionAnswer } from "../../engine/sheet.ts";
import type { ActionContext, UnitType } from "../../engine/types.ts";

type Predict = { id: string; title: string; intro?: string; path: string; code: string; question: Question; outcome: Outcome; explain: string };

// What really happens is an answer too, so it is only shown once the question is over.
async function happens({ unit, runner }: ActionContext<Predict>) {
  const report = await runner.run({ files: [{ path: unit.path, content: unit.code }] });
  // if this ever disagrees with the course, the course is wrong and the learner should hear it
  return { report, explain: unit.explain, surprise: report.state === "problem" ? [] : differences(unit.outcome, report) };
}

const predict: UnitType<Predict> = {
  type: "predict",
  label: "Predict",
  shape: k => k.z.strictObject({ ...k.base, type: k.z.literal("predict"), intro: k.md.optional(), path: k.z.string().default("src/main.rs"), code: k.z.string(), question: k.question, outcome: k.outcome, explain: k.md }),
  // someone who comes back to a question that is over gets it afresh
  view: (u, { attempts }) => { const now = standing(u.question, attempts); return { intro: u.intro, code: u.code, question: viewQuestion(u.question), standing: now.over ? undefined : now }; },
  actions: {
    guess: {
      input: answerShape,
      run: async (context, a) => {
        const { result, record } = answer(context.unit.question, context.attempts, a);
        return { result: { standing: result, real: result.over ? await happens(context) : undefined }, record };
      },
    },
    reveal: {
      input: revealShape,
      run: async context => {
        const { result, record } = reveal(context.unit.question, context.attempts);
        return { result: { standing: result, real: await happens(context) }, record };
      },
    },
  },
  finished: (u, attempts) => settled(u.question.id, attempts),
  async check(u, c) {
    const times = u.outcome.stdoutAnyOf ? 10 : 1, wrong = new Set<string>();
    for (let i = 0; i < times; i++) for (const d of differences(u.outcome, await c.runner.run({ files: [{ path: u.path, content: u.code }] }))) wrong.add(d);
    c.expect(!wrong.size, "the real result is the promised one", [...wrong].join(" "));
    c.expect(!u.outcome.builds || u.outcome.stdout !== undefined || !!u.outcome.stdoutAnyOf || u.outcome.crashes, "the course says what the program prints");
  },
  answers: async u => `${questionAnswer(u.question)}\n\nA wrong guess is marked, without giving the right one away. Once the guess is right, or its answer was shown, the unit is finished and the app runs the program. It shows ${
    !u.outcome.builds ? `the compiler's error, ${u.outcome.errorCode}.` : u.outcome.crashes ? "the crash." : `its output:\n\n\`\`\`text\n${(u.outcome.stdout ?? u.outcome.stdoutAnyOf!.join("\n\nor\n\n")).trimEnd()}\n\`\`\``}`,
};
export default predict;
