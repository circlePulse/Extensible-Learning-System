import { checkDiagram, refusal, viewDiagram, viewProgram, type Traced } from "../../engine/check-diagram.ts";
import { differences } from "../../engine/outcome.ts";
import { answerShape, find, grade, recall, save, viewQuestion } from "../../engine/questions.ts";
import type { Diagram, Outcome, Question } from "../../engine/schema.ts";
import { questionAnswer } from "../../engine/sheet.ts";
import type { UnitType } from "../../engine/types.ts";
import { z } from "zod";

type Block =
  | { type: "prose"; text: string }
  | { type: "code"; path: string; code: string; actions: "run"[]; outcome: Outcome }
  | { type: "diagram"; diagram: Diagram } & Partial<Traced> // with "code" it is shown beside its program
  | { type: "callout"; tone: "note" | "warning" | "contrast" | "rule"; text: string }
  | { type: "check"; question: Question };
type Lesson = { id: string; title: string; blocks: Block[] };

const questions = (u: Lesson) => u.blocks.flatMap(b => b.type === "check" ? [b.question] : []);

const program = (b: Extract<Block, { type: "diagram" }>): Traced | undefined => b.code === undefined ? undefined : { ...b, path: b.path ?? "src/main.rs", code: b.code };

const lesson: UnitType<Lesson> = {
  type: "lesson",
  label: "Lesson",
  shape: k => k.z.strictObject({
    ...k.base, type: k.z.literal("lesson"),
    blocks: k.z.array(k.z.discriminatedUnion("type", [
      k.z.strictObject({ type: k.z.literal("prose"), text: k.md }),
      // outcome says what the code does, and the course check confirms it
      k.z.strictObject({ type: k.z.literal("code"), path: k.z.string().default("src/main.rs"), code: k.z.string(), actions: k.z.array(k.z.enum(["run"])).default([]), outcome: k.outcome.default({ builds: true, crashes: false }) }),
      k.z.strictObject({ type: k.z.literal("diagram"), path: k.z.string().optional(), code: k.z.string().optional(), ...k.traced, diagram: k.diagram })
        .refine(k.oneFate, "give outcome or notRun, not both").refine(b => b.code !== undefined || !(b.outcome || b.notRun || b.path), "path, outcome and notRun need code"),
      k.z.strictObject({ type: k.z.literal("callout"), tone: k.z.enum(["note", "warning", "contrast", "rule"]), text: k.md }),
      k.z.strictObject({ type: k.z.literal("check"), question: k.question }),
    ])).min(1),
  }),
  view: (u, { attempts }) => ({
    blocks: u.blocks.map(b => b.type === "check" ? { type: "check", question: viewQuestion(b.question) }
      : b.type === "code" ? { type: "code", path: b.path, code: b.code.trimEnd(), actions: b.actions }
      : b.type === "diagram" ? { type: "diagram", ...(program(b) ? viewProgram(program(b)!) : {}), diagram: viewDiagram(b.diagram) } : b),
    answered: Object.fromEntries(attempts.filter(a => a.action === "answer").flatMap(a => {
      const q = questions(u).find(q => q.id === a.data.question), answer = q && recall(q, a.data);
      return answer ? [[q.id, { answer, grade: grade(q, answer) }]] : [];
    })),
  }),
  actions: {
    answer: {
      input: answerShape,
      run: async ({ unit }, a) => { const q = find(questions(unit), a.question); return { result: grade(q, a), record: save(q, a) }; },
    },
    run: {
      input: z.strictObject({ block: z.number().int(), code: z.string().max(100_000) }),
      run: async ({ unit, runner, errorNotes }, { block, code }) => {
        const b = unit.blocks[block];
        if (b?.type !== "code" || !b.actions.includes("run")) throw new Error("That code cannot be run.");
        const report = await runner.run({ files: [{ path: b.path, content: code }] });
        const codes = [...new Set(report.diagnostics.flatMap(d => d.code ?? []))];
        return { result: { report, notes: codes.filter(c => errorNotes[c]).map(c => ({ code: c, note: errorNotes[c] })) } };
      },
    },
    refusal: {
      input: z.strictObject({ block: z.number().int() }),
      run: async ({ unit, runner, errorNotes }, { block }) => {
        const b = unit.blocks[block], t = b?.type === "diagram" ? program(b) : undefined;
        if (!t) throw new Error("That diagram has no program.");
        return { result: await refusal(runner, t, errorNotes) };
      },
    },
    read: { input: z.strictObject({}), run: async () => ({ result: {}, record: {} }) },
  },
  finished: (u, attempts) => {
    const all = questions(u);
    return all.length ? all.every(q => attempts.some(a => a.action === "answer" && a.data.question === q.id)) : attempts.some(a => a.action === "read");
  },
  async check(u, c) {
    for (const [i, b] of u.blocks.entries()) {
      const label = `block ${i + 1}`;
      if (b.type === "code") {
        const wrong = differences(b.outcome, await c.runner.run({ files: [{ path: b.path, content: b.code }] }));
        c.expect(!wrong.length, `${label}: the code does what the lesson says`, wrong.join(" "));
      }
      if (b.type === "diagram") await checkDiagram(c, b.diagram, `${label} diagram`, program(b));
    }
  },
  answers: async u => questions(u).length ? `${questions(u).map(questionAnswer).join("\n\n")}\n\nA wrong answer is marked and explained. The unit is finished once every question has an answer, right or wrong.` : "Nothing to answer. Press “Mark as read”.",
};
export default lesson;
