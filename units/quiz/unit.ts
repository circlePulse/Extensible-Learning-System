import { z } from "zod";
import { answerShape, find, grade, viewQuestion } from "../../engine/questions.ts";
import type { Question } from "../../engine/schema.ts";
import { questionAnswer } from "../../engine/sheet.ts";
import type { Attempt, UnitType } from "../../engine/types.ts";

type Quiz = { id: string; title: string; intro?: string; questions: Question[]; passAt: number };

// The first answer to each question in a round is the one that counts.
const inRound = (attempts: Attempt[], round: number) => new Map(attempts.filter(a => a.action === "answer" && a.data.round === round).reverse().map(a => [a.data.question as string, a.data]));
const latest = (attempts: Attempt[]) => Math.max(1, ...attempts.filter(a => a.action === "answer").map(a => a.data.round));

const quiz: UnitType<Quiz> = {
  type: "quiz",
  label: "Quiz",
  shape: k => k.z.strictObject({ ...k.base, type: k.z.literal("quiz"), intro: k.md.optional(), questions: k.z.array(k.question).min(1), passAt: k.z.number().min(0).max(1).default(0.8) })
    .refine(u => new Set(u.questions.map(q => q.id)).size === u.questions.length, "two questions have the same id"),
  view: (u, { attempts }) => {
    const round = latest(attempts), answers = inRound(attempts, round);
    return {
      intro: u.intro, round, needed: Math.ceil(u.passAt * u.questions.length - 1e-9), questions: u.questions.map(viewQuestion),
      answered: Object.fromEntries(u.questions.filter(q => answers.has(q.id)).map(q => [q.id, { answer: answers.get(q.id), grade: grade(q, answers.get(q.id)) }])),
    };
  },
  actions: {
    answer: {
      input: answerShape.extend({ round: z.number().int().min(1) }),
      run: async ({ unit, attempts }, a) => {
        const q = find(unit.questions, a.question), earlier = inRound(attempts, a.round).get(a.question);
        if (earlier) return { result: grade(q, earlier) };
        const result = grade(q, a);
        return { result, record: { ...a, correct: result.correct } };
      },
    },
  },
  finished: (u, attempts) => {
    for (let round = 1; round <= latest(attempts); round++) {
      const answers = inRound(attempts, round), given = u.questions.filter(q => answers.has(q.id));
      if (given.length === u.questions.length && given.filter(q => answers.get(q.id).correct).length >= u.passAt * u.questions.length - 1e-9) return true;
    }
    return false;
  },
  async check(u, c) {
    for (const q of u.questions) {
      const right = q.kind === "connect" ? { question: q.id, pairs: q.pairs.map(([l, r]) => [q.left.indexOf(l), q.right.indexOf(r)] as [number, number]) } : { question: q.id, options: q.options.flatMap((o, i) => o.correct ? [i] : []) };
      c.expect(grade(q, right).correct && !grade(q, { question: q.id }).correct, `${q.id}: the marked answer scores, and an empty one does not`);
    }
  },
  answers: async u => `The pass mark is ${Math.ceil(u.passAt * u.questions.length - 1e-9)} of ${u.questions.length}. Get more than ${u.questions.length - Math.ceil(u.passAt * u.questions.length - 1e-9)} wrong and the unit should stay unfinished and offer another round.\n\n${u.questions.map((q, i) => `${i + 1}. ${questionAnswer(q).replaceAll("\n", "\n   ")}`).join("\n\n")}`,
};
export default quiz;
