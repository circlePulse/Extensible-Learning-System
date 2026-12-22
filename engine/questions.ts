import { z } from "zod";
import type { Question } from "./schema.ts";
import type { Attempt } from "./types.ts";

export const answerShape = z.strictObject({
  question: z.string(),
  options: z.array(z.number().int().min(0)).optional(), // choice: positions in the course file
  pairs: z.array(z.tuple([z.number().int().min(0), z.number().int().min(0)])).optional(), // connect: [left, right] positions
});
export type Answer = z.infer<typeof answerShape>;

export type QuestionView = {
  kind: "choice"; id: string; ask: string; many: boolean; options: { at: number; text: string }[];
} | {
  kind: "connect"; id: string; ask: string; left: { at: number; text: string }[]; right: { at: number; text: string }[];
};
export type Grade = { correct: boolean; why?: string; options?: { at: number; correct: boolean; why: string }[]; pairs?: [number, number][] };

// Authors tend to write the right answer first, so the order is mixed. It depends only on the question, so it never jumps.
function mix<T>(items: T[], seed: string): T[] {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822507) + i;
    const j = (h >>> 0) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
const placed = (texts: string[]) => texts.map((text, at) => ({ at, text }));

export function viewQuestion(q: Question): QuestionView {
  if (q.kind === "connect") return { kind: "connect", id: q.id, ask: q.ask, left: placed(q.left), right: mix(placed(q.right), q.id) };
  return { kind: "choice", id: q.id, ask: q.ask, many: q.options.filter(o => o.correct).length > 1, options: mix(placed(q.options.map(o => o.text)), q.id) };
}

export function grade(q: Question, a: Answer): Grade {
  if (q.kind === "connect") {
    const right = q.pairs.map(([l, r]) => [q.left.indexOf(l), q.right.indexOf(r)] as [number, number]);
    const given = a.pairs ?? [], has = (list: [number, number][], [l, r]: [number, number]) => list.some(p => p[0] === l && p[1] === r);
    return { correct: given.length === right.length && right.every(p => has(given, p)), pairs: right, why: q.why };
  }
  const given = new Set(a.options ?? []);
  return { correct: q.options.every((o, at) => o.correct === given.has(at)), options: q.options.map((o, at) => ({ at, correct: o.correct, why: o.why })) };
}

// Answers are saved by their texts, because the author may change the order of the options later. (An older version
// saved positions, which are still read.)
// "hidden" marks a wrong answer after which the right one was kept secret.
export type Saved = { question: string; correct: boolean; hidden?: true; chosen?: string[] | [string, string][]; options?: number[]; pairs?: [number, number][] };
export function save(q: Question, a: Answer): Saved {
  const chosen = q.kind === "connect" ? (a.pairs ?? []).map(([l, r]) => [q.left[l], q.right[r]] as [string, string]) : (a.options ?? []).map(at => q.options[at].text);
  const { correct } = grade(q, a);
  return { question: q.id, chosen, correct, ...(correct ? {} : { hidden: true }) } as Saved;
}
// The saved answer in terms of the question as it is now, or nothing if it mentions something that is gone.
export function recall(q: Question, s: Saved): Answer | undefined {
  if (!s.chosen) return { question: q.id, options: s.options, pairs: s.pairs };
  if (q.kind === "connect") {
    const pairs = (s.chosen as [string, string][]).map(([l, r]) => [q.left.indexOf(l), q.right.indexOf(r)] as [number, number]);
    return pairs.flat().includes(-1) ? undefined : { question: q.id, pairs };
  }
  const options = (s.chosen as string[]).map(text => q.options.findIndex(o => o.text === text));
  return options.includes(-1) ? undefined : { question: q.id, options };
}

export function find(questions: Question[], id: string): Question {
  const q = questions.find(q => q.id === id);
  if (!q) throw new Error(`There is no question called "${id}" in this unit.`);
  return q;
}

// ---- where the learner stands with a question. Nothing in here gives the right answer away until the question is over.
export type Standing = {
  wrong: Answer[]; // the different wrong answers so far, oldest first
  close?: { right: number; of: number }; // how many parts of the last wrong answer were right, when it had more than one part
  may: boolean; // the learner may ask for the answer now
  over?: { how: "right" | "shown"; alone: boolean; grade: Grade }; // alone: right, without having seen the answer before
};

// How many different wrong answers it takes before the learner may see the right one. With two options, one wrong answer leaves nothing to guess.
const patience = (q: Question) => q.kind === "choice" && q.options.length === 2 ? 1 : 2;

// A question that is over can be answered again, which starts it afresh.
export function standing(q: Question, attempts: Attempt[]): Standing {
  const whole = grade(q, { question: q.id }), same = (a: Answer) => JSON.stringify([[...a.options ?? []].sort(), [...a.pairs ?? []].sort()]);
  let wrong: Answer[] = [], over: Standing["over"], seen = false, known = false;
  const end = (how: "right" | "shown") => { over = { how, alone: how === "right" && !seen, grade: { ...whole, correct: how === "right" } }; known = true; seen ||= how === "shown"; };
  for (const { action, data } of attempts) {
    if (data?.question !== q.id) continue;
    if (action === "reveal") { end("shown"); continue; }
    const answer = recall(q, data);
    if (!answer) continue;
    if (over) { over = undefined; wrong = []; }
    if (grade(q, answer).correct) { end("right"); continue; }
    wrong = [...wrong.filter(w => same(w) !== same(answer)), answer];
    // the first version of the app showed the right answer together with every wrong one
    if (!data.hidden) end("shown");
  }
  return { wrong, close: over || !wrong.length ? undefined : closeness(q, wrong.at(-1)!), may: !over && !!wrong.length && (known || wrong.length >= patience(q)), over };
}
function closeness(q: Question, a: Answer): Standing["close"] {
  if (q.kind === "connect") return { right: (a.pairs ?? []).filter(([l, r]) => q.pairs.some(p => p[0] === q.left[l] && p[1] === q.right[r])).length, of: q.left.length };
  if (q.options.filter(o => o.correct).length > 1) return { right: (a.options ?? []).filter(at => q.options[at]?.correct).length, of: a.options?.length ?? 0 };
}
export const firstTry = (s: Standing) => s.over?.how === "right" && !s.wrong.length;
export const standings = (questions: Question[], attempts: Attempt[]): Record<string, Standing> =>
  Object.fromEntries(questions.map(q => [q.id, standing(q, attempts)] as const).filter(([, s]) => s.over || s.wrong.length));
// whether a question has been over at least once, also if the author has changed it since
export const settled = (id: string, attempts: Attempt[]) => attempts.some(a => a.data?.question === id && !a.data.hidden);

// the two things a learner can do with a question. "attempts" are the ones before.
export function answer(q: Question, attempts: Attempt[], a: Answer): { result: Standing; record: Saved } {
  const record = save(q, a);
  return { result: standing(q, [...attempts, { action: "answer", data: record, at: "" }]), record };
}
export const revealShape = z.strictObject({ question: z.string() });
export function reveal(q: Question, attempts: Attempt[]): { result: Standing; record: { question: string } } {
  if (!standing(q, attempts).may) throw new Error("The answer can be shown after two wrong tries.");
  const record = { question: q.id };
  return { result: standing(q, [...attempts, { action: "reveal", data: record, at: "" }]), record };
}
