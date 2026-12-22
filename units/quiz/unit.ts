import { z } from "zod";
import { answer, answerShape, find, firstTry, grade, reveal, revealShape, standing, standings, viewQuestion } from "../../engine/questions.ts";
import type { Question } from "../../engine/schema.ts";
import { questionAnswer } from "../../engine/sheet.ts";
import type { Attempt, UnitType } from "../../engine/types.ts";

type Quiz = { id: string; title: string; intro?: string; questions: Question[]; passAt: number };

// The first answer to each question in a round is the one that counts. The tries after it are for learning.
const inRound = (attempts: Attempt[], round: number) => attempts.filter(a => a.data.round === round);
const latest = (attempts: Attempt[]) => Math.max(1, ...attempts.map(a => a.data.round));
const round = z.number().int().min(1);

const quiz: UnitType<Quiz> = {
  type: "quiz",
  label: "Quiz",
  shape: k => k.z.strictObject({ ...k.base, type: k.z.literal("quiz"), intro: k.md.optional(), questions: k.z.array(k.question).min(1), passAt: k.z.number().min(0).max(1).default(0.8) })
    .refine(u => new Set(u.questions.map(q => q.id)).size === u.questions.length, "two questions have the same id"),
  view: (u, { attempts }) => {
    const round = latest(attempts);
    return {
      intro: u.intro, round, needed: Math.ceil(u.passAt * u.questions.length - 1e-9), questions: u.questions.map(viewQuestion),
      answered: standings(u.questions, inRound(attempts, round)),
    };
  },
  actions: {
    answer: {
      input: answerShape.extend({ round }),
      run: async ({ unit, attempts }, { round, ...a }) => {
        const q = find(unit.questions, a.question), before = inRound(attempts, round), now = standing(q, before);
        if (now.over) return { result: now };
        const { result, record } = answer(q, before, a);
        return { result, record: { ...record, round } };
      },
    },
    reveal: {
      input: revealShape.extend({ round }),
      run: async ({ unit, attempts }, { round, question }) => {
        const { result, record } = reveal(find(unit.questions, question), inRound(attempts, round));
        return { result, record: { ...record, round } };
      },
    },
  },
  finished: (u, attempts) => {
    for (let round = 1; round <= latest(attempts); round++) {
      const answers = Object.values(standings(u.questions, inRound(attempts, round)));
      if (answers.length === u.questions.length && answers.filter(firstTry).length >= u.passAt * u.questions.length - 1e-9) return true;
    }
    return false;
  },
  async check(u, c) {
    for (const q of u.questions) {
      const right = q.kind === "connect" ? { question: q.id, pairs: q.pairs.map(([l, r]) => [q.left.indexOf(l), q.right.indexOf(r)] as [number, number]) } : { question: q.id, options: q.options.flatMap((o, i) => o.correct ? [i] : []) };
      c.expect(grade(q, right).correct && !grade(q, { question: q.id }).correct, `${q.id}: the marked answer scores, and an empty one does not`);
    }
  },
  answers: async u => `The pass mark is ${Math.ceil(u.passAt * u.questions.length - 1e-9)} of ${u.questions.length}. Get more than ${u.questions.length - Math.ceil(u.passAt * u.questions.length - 1e-9)} wrong on the first try and the unit should stay unfinished and offer another round. Later tries are possible, but do not count.\n\n${u.questions.map((q, i) => `${i + 1}. ${questionAnswer(q).replaceAll("\n", "\n   ")}`).join("\n\n")}`,
};
export default quiz;
