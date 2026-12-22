import { z } from "zod";
import { answerShape, find, grade, recall, save, viewQuestion, type Saved } from "../../engine/questions.ts";
import type { Question } from "../../engine/schema.ts";
import { questionAnswer } from "../../engine/sheet.ts";
import type { Attempt, UnitType } from "../../engine/types.ts";

type Quiz = { id: string; title: string; intro?: string; questions: Question[]; passAt: number };

// The first answer to each question in a round is the one that counts.
function inRound(u: Quiz, attempts: Attempt[], round: number) {
  const saved = new Map(attempts.filter(a => a.action === "answer" && a.data.round === round).reverse().map(a => [a.data.question as string, a.data as Saved]));
  return new Map(u.questions.flatMap(q => { const s = saved.get(q.id), answer = s && recall(q, s); return answer ? [[q.id, { answer, grade: grade(q, answer) }]] : []; }));
}
const latest = (attempts: Attempt[]) => Math.max(1, ...attempts.filter(a => a.action === "answer").map(a => a.data.round));

const quiz: UnitType<Quiz> = {
  type: "quiz",
  label: "Quiz",
  shape: k => k.z.strictObject({ ...k.base, type: k.z.literal("quiz"), intro: k.md.optional(), questions: k.z.array(k.question).min(1), passAt: k.z.number().min(0).max(1).default(0.8) })
    .refine(u => new Set(u.questions.map(q => q.id)).size === u.questions.length, "two questions have the same id"),
  view: (u, { attempts }) => {
    const round = latest(attempts), answers = inRound(u, attempts, round);
    return {
      intro: u.intro, round, needed: Math.ceil(u.passAt * u.questions.length - 1e-9), questions: u.questions.map(viewQuestion),
      answered: Object.fromEntries(answers),
    };
  },
  actions: {
    answer: {
      input: answerShape.extend({ round: z.number().int().min(1) }),
      run: async ({ unit, attempts }, a) => {
        const q = find(unit.questions, a.question), earlier = inRound(unit, attempts, a.round).get(a.question);
        if (earlier) return { result: earlier.grade };
        return { result: grade(q, a), record: { ...save(q, a), round: a.round } };
      },
    },
  },
  finished: (u, attempts) => {
    for (let round = 1; round <= latest(attempts); round++) {
      const answers = [...inRound(u, attempts, round).values()];
      if (answers.length === u.questions.length && answers.filter(a => a.grade.correct).length >= u.passAt * u.questions.length - 1e-9) return true;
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
