import { checkDiagram, refusal, viewDiagram, viewProgram, type Traced } from "../../engine/check-diagram.ts";
import { differences } from "../../engine/outcome.ts";
import { answer, answerShape, find, reveal, revealShape, settled, standings, viewQuestion } from "../../engine/questions.ts";
import type { Diagram, Outcome, Question } from "../../engine/schema.ts";
import { questionAnswer } from "../../engine/sheet.ts";
import { args, assist, filesGiven, toolsOf, type Tool } from "../../engine/assist.ts";
import { learnerFiles } from "../../engine/code-task.ts";
import { safePath, tool } from "../../engine/schema.ts";
import type { SourceFile, UnitType } from "../../engine/types.ts";
import { z } from "zod";

type Block =
  | { type: "prose"; text: string }
  | { type: "code"; path: string; code: string; actions: "run"[]; outcome: Outcome }
  | { type: "program"; files: SourceFile[]; actions: ("run" | Tool)[]; args?: string[]; typed?: string; outcome: Outcome; failing?: string[]; messy?: true; advice?: string[]; finds?: string; expands?: string[] }
  | { type: "diagram"; diagram: Diagram } & Partial<Traced> // with "code" it is shown beside its program
  | { type: "callout"; tone: "note" | "warning" | "contrast" | "rule"; text: string }
  | { type: "check"; question: Question };
type Lesson = { id: string; title: string; blocks: Block[] };

const questions = (u: Lesson) => u.blocks.flatMap(b => b.type === "check" ? [b.question] : []);

const programAt = (u: Lesson, block: number, action: "run" | Tool) => {
  const b = u.blocks[block];
  if (b?.type !== "program" || !b.actions.includes(action)) throw new Error("That program has no such button.");
  return b;
};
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
      // A program of several files. With "args" the learner can give it arguments, and with "typed" they can type into
      // it while it runs. Both hold what the course check uses, and args is also what the page starts with.
      k.z.strictObject({
        type: k.z.literal("program"), files: k.files, actions: k.z.array(k.z.enum(["run", ...tool.options])).min(1),
        args: args.optional(), typed: k.z.string().optional(), outcome: k.outcome.default({ builds: true, crashes: false }),
        failing: k.z.array(k.z.string()).min(1).optional(), // its own tests that fail, by name
        messy: k.z.literal(true).optional(), // the formatter has something to do
        advice: k.z.array(k.z.string()).min(1).optional(), // what the linter has to notice, by the name of the rule
        finds: k.z.string().min(1).optional(), // words from the hidden mistake that "watch" has to find
        expands: k.z.array(k.z.string()).min(1).optional(), // pieces of code that "expand" has to show
      }).refine(b => b.actions.includes("run") || (b.args === undefined && b.typed === undefined), "args and typed need the action run")
        .refine(b => b.actions.includes("test") || !b.failing, "failing needs the action test").refine(b => b.actions.includes("format") || !b.messy, "messy needs the action format").refine(b => b.actions.includes("style") || !b.advice, "advice needs the action style")
        .refine(b => b.actions.includes("watch") || !b.finds, "finds needs the action watch").refine(b => b.actions.includes("expand") === !!b.expands, "expand and expands go together"),
      k.z.strictObject({ type: k.z.literal("diagram"), path: k.z.string().optional(), code: k.z.string().optional(), ...k.traced, diagram: k.diagram })
        .refine(k.oneFate, "give outcome or notRun, not both").refine(b => b.code !== undefined || !(b.outcome || b.notRun || b.path), "path, outcome and notRun need code")
        .refine(b => b.code === undefined || !(b.diagram as Diagram).program, "the diagram already has the code beside it, so it needs no program of its own"),
      k.z.strictObject({ type: k.z.literal("callout"), tone: k.z.enum(["note", "warning", "contrast", "rule"]), text: k.md }),
      k.z.strictObject({ type: k.z.literal("check"), question: k.question }),
    ])).min(1),
  }),
  view: (u, { attempts, runner }) => ({
    blocks: u.blocks.map(b => b.type === "check" ? { type: "check", question: viewQuestion(b.question) }
      : b.type === "code" ? { type: "code", path: b.path, code: b.code.trimEnd(), actions: b.actions }
      : b.type === "program" ? { type: "program", files: b.files, actions: b.actions, args: b.args, typing: b.typed !== undefined }
      : b.type === "diagram" ? { type: "diagram", ...(program(b) ? viewProgram(program(b)!) : {}), diagram: viewDiagram(b.diagram, runner, program(b)?.code) } : b),
    answered: standings(questions(u), attempts),
  }),
  actions: {
    answer: { input: answerShape, run: async ({ unit, attempts }, a) => answer(find(questions(unit), a.question), attempts, a) },
    reveal: { input: revealShape, run: async ({ unit, attempts }, { question }) => reveal(find(questions(unit), question), attempts) },
    run: {
      input: z.strictObject({ block: z.number().int(), code: z.string().max(100_000) }),
      run: async ({ unit, runner }, { block, code }) => {
        const b = unit.blocks[block];
        if (b?.type !== "code" || !b.actions.includes("run")) throw new Error("That code cannot be run.");
        const report = await runner.run({ files: [{ path: b.path, content: code }] });
        return { result: report };
      },
    },
    assist: {
      input: z.strictObject({ block: z.number().int(), files: filesGiven(safePath), tool }),
      run: async ({ unit, runner }, { block, files, tool }) => {
        const b = programAt(unit, block, tool), mine = learnerFiles(b.files, files, false);
        return { result: await assist(runner, tool, { files: mine, editable: mine.filter(f => b.files.some(s => s.path === f.path && s.editable)) }) };
      },
    },
    refusal: {
      input: z.strictObject({ block: z.number().int() }),
      run: async ({ unit, runner }, { block }) => {
        const b = unit.blocks[block], t = b?.type === "diagram" ? program(b) : undefined;
        if (!t) throw new Error("That diagram has no program.");
        return { result: await refusal(runner, t) };
      },
    },
    read: { input: z.strictObject({}), run: async () => ({ result: {}, record: {} }) },
  },
  live: {
    run: {
      input: z.strictObject({ block: z.number().int(), files: filesGiven(safePath), args }),
      job: ({ unit }, { block, files, args }) => ({ files: learnerFiles(programAt(unit, block, "run").files, files, false), args }),
    },
  },
  needs: u => u.blocks.flatMap(b => b.type === "program" ? toolsOf(b.actions.filter(a => a !== "run")) : []),
  finished: (u, attempts) => {
    const all = questions(u);
    return all.length ? all.every(q => settled(q.id, attempts)) : attempts.some(a => a.action === "read");
  },
  async check(u, c) {
    for (const [i, b] of u.blocks.entries()) {
      const label = `block ${i + 1}`;
      if (b.type === "code") {
        const wrong = differences(b.outcome, await c.runner.run({ files: [{ path: b.path, content: b.code }] }));
        c.expect(!wrong.length, `${label}: the code does what the lesson says`, wrong.join(" "));
      }
      if (b.type === "program") {
        const wrong = b.actions.includes("run") ? differences(b.outcome, await c.runner.run({ files: b.files, args: b.args, stdin: b.typed })) : [];
        if (b.actions.includes("run")) c.expect(!wrong.length, `${label}: the program does what the lesson says`, wrong.join(" "));
        if (b.actions.includes("test")) {
          const { tests, state, problem, diagnostics } = await c.runner.ownTests({ files: b.files }), failed = tests.filter(t => t.state !== "passed").map(t => t.name).sort(), want = [...b.failing ?? []].sort();
          c.expect(tests.length > 0 && failed.join() === want.join(), `${label}: ${want.length ? "only the tests that the lesson names fail" : "its own tests pass"}`, problem?.detail ?? (tests.length ? `these fail: ${failed.join(", ") || "none"}` : diagnostics.find(d => d.level === "error")?.message ?? `there are no tests (${state})`));
        }
        if (b.actions.includes("format")) {
          const r = await c.runner.format(b.files.filter(f => f.editable)), names = r.files.map(f => f.path).join(", ");
          c.expect(r.state === "ok" && !!r.files.length === !!b.messy, `${label}: the formatter ${b.messy ? "has something to do" : "has nothing to do"}`, r.problem?.detail ?? (r.state === "broken" ? `it can't read ${r.at}` : names || "it changes nothing"));
        }
        if (b.actions.includes("style")) {
          const r = await c.runner.style({ files: b.files }), found = [...new Set(r.advice.map(d => d.code))], missing = (b.advice ?? []).filter(a => !found.includes(a));
          c.expect(r.state === "ok" && !missing.length && !!found.length === !!b.advice, `${label}: the linter ${b.advice ? "notices what the lesson says" : "has nothing to say"}`, r.problem?.detail ?? r.diagnostics[0]?.message ?? `it names: ${found.join(", ") || "nothing"}`);
        }
      }
      if (b.type === "program" && b.actions.includes("watch")) {
        const r = await c.runner.watch({ files: b.files, args: b.args, stdin: b.typed }), said = r.findings.map(d => d.rendered).join("\n");
        c.expect(b.finds ? r.state === "found" && said.includes(b.finds) : r.state === "ok", `${label}: ${b.finds ? "the slow run finds what the lesson says" : "the slow run finds nothing"}`, r.problem?.detail ?? `${r.state} ${said || r.output}`);
      }
      if (b.type === "program" && b.expands) {
        const r = await c.runner.expand({ files: b.files }), flat = (s: string) => s.replace(/\s+/g, " "), missing = b.expands.filter(e => !flat(r.code).includes(flat(e)));
        c.expect(r.state === "ok" && !missing.length, `${label}: the expanded code shows what the lesson says`, r.problem?.detail ?? r.diagnostics[0]?.message ?? `it lacks: ${missing.join(" and ")}\n${r.code}`);
      }
      if (b.type === "diagram") await checkDiagram(c, b.diagram, `${label} diagram`, program(b));
    }
  },
  answers: async u => questions(u).length ? `${questions(u).map(questionAnswer).join("\n\n")}\n\nA wrong answer is marked, without giving the right one away. The unit is finished once every question is answered right or its answer was shown.` : "Nothing to answer. Press “Mark as read”.",
};
export default lesson;
