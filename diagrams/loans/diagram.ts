// Who may use a value, line by line. Each variable is a lane beside the code, and a loan is a stretch of lines.
import { z } from "zod";
import { id } from "../../engine/schema.ts";
import { scene as memory } from "../memory/diagram.ts";
import { refusedAt } from "./memory.ts";

const line = z.number().int().positive();
const lane = z.strictObject({
  id, name: z.string(), type: z.string().optional(),
  from: line, // the line that gives it a value
  to: line, // the line where it ends: the end of its block, or the line that gives it away
  uses: z.array(z.strictObject({ line, how: z.enum(["read", "change", "move"]) })).default([]),
  // to = the last line that needs the loan. part = a piece that can be lent on its own, such as one field
  borrows: z.array(z.strictObject({ of: id, kind: z.enum(["shared", "exclusive"]), from: line, to: line, part: z.string().optional() })).default([]),
});
// a line where the program asks for something that a loan forbids
const clash = z.strictObject({ line, lanes: z.array(id).min(1), code: z.string().optional() });

export const chart = z.strictObject({ lanes: z.array(lane).min(1).max(5), clashes: z.array(clash).default([]) }).superRefine((c, ctx) => {
  const say = (message: string) => ctx.addIssue({ code: "custom", message }), ids = c.lanes.map(l => l.id);
  for (const twice of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) say(`the id "${twice}" is used twice`);
  for (const l of c.lanes) {
    if (l.to < l.from) say(`"${l.id}" ends before it starts`);
    for (const b of l.borrows) {
      if (b.of === l.id) say(`"${l.id}" borrows from itself`);
      else if (!ids.includes(b.of)) say(`"${l.id}" borrows from "${b.of}", which is not a lane`);
      if (b.to < b.from) say(`a loan to "${l.id}" ends before it starts`);
      if (b.from < l.from || b.to > l.to) say(`a loan to "${l.id}" lies outside the lines where "${l.id}" exists`);
    }
  }
  for (const x of c.clashes) for (const l of x.lanes) if (!ids.includes(l)) say(`the clash on line ${x.line} names "${l}", which is not a lane`);
});
export type Chart = z.infer<typeof chart>;
export type Lane = Chart["lanes"][number];
// The chart holds the whole picture of the loans, and the step's line says how much of it to show.
// memory = what a second picture below it shows after that line, in the format of a memory diagram. memoryNote = a sentence above it
const scene = z.strictObject({ memory: memory.optional(), memoryNote: z.string().optional() });
export type Scene = z.infer<typeof scene>;
export default {
  kind: "loans",
  chart,
  scene: scene.default({}),
  problems({ chart: c, steps }: { chart: Chart; steps: { line?: number; scene: Scene }[] }) {
    const wrong = steps.flatMap((s, i) => s.line ? [] : [`step ${i + 1} needs a line`]), seen = new Set(steps.map(s => s.line));
    // whatever happens in the picture has to happen in front of the learner
    const events = new Map([...c.lanes.flatMap(l => l.borrows.flatMap(b => [[b.from, `a loan to "${l.id}" starts`], [b.to, `a loan to "${l.id}" ends`]] as const)), ...c.clashes.map(x => [x.line, "there is a clash"] as const)]);
    for (const [at, what] of events) if (!seen.has(at)) wrong.push(`no step stops at line ${at}, where ${what}`);
    if (steps.some(s => s.scene.memory)) {
      const refused = refusedAt(c, steps.map(s => s.line));
      if (!refused) wrong.push("the first step is refused already, so there is no memory to show");
      steps.forEach((s, i) => {
        if (i < refused && !s.scene.memory) wrong.push(`step ${i + 1} needs a memory too, because other steps have one`);
        if (i >= refused && s.scene.memory) wrong.push(`step ${i + 1} can't have a memory of its own, because the compiler refuses the program at line ${steps[refused].line}`);
      });
    } else steps.forEach((s, i) => { if (s.scene.memoryNote) wrong.push(`step ${i + 1} has a note about memory, but no step shows any`); });
    return wrong;
  },
};
