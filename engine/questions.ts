import { z } from "zod";
import type { Question } from "./schema.ts";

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
export type Saved = { question: string; correct: boolean; chosen?: string[] | [string, string][]; options?: number[]; pairs?: [number, number][] };
export function save(q: Question, a: Answer): Saved {
  const chosen = q.kind === "connect" ? (a.pairs ?? []).map(([l, r]) => [q.left[l], q.right[r]] as [string, string]) : (a.options ?? []).map(at => q.options[at].text);
  return { question: q.id, chosen, correct: grade(q, a).correct } as Saved;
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
