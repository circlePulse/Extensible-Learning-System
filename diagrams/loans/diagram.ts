// Who may use a value, line by line. Each variable is a lane beside the code, and a loan is a stretch of lines.
import { z } from "zod";
import { id } from "../../engine/schema.ts";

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
export type Loan = Lane["borrows"][number] & { by: Lane };

export const loansOf = (c: Chart, lane: Lane): Loan[] => c.lanes.flatMap(by => by.borrows.filter(b => b.of === lane.id).map(b => ({ ...b, by })));
export const givenAway = (lane: Lane) => lane.uses.some(u => u.how === "move" && u.line === lane.to);

// How a value stands just after a line has run. The drawing shows this, and the check asks the compiler for the same thing.
export type Standing = "none" | "free" | "read-only" | "locked" | "spent" | "moved" | "ended";
export function standing(c: Chart, lane: Lane, line: number): { state: Standing; loans: Loan[] } {
  const loans = loansOf(c, lane).filter(b => b.from <= line && line < b.to);
  const state = line < lane.from ? "none" : line >= lane.to ? givenAway(lane) ? "moved" : "ended"
    : loans.some(b => b.kind === "exclusive") ? "locked" : loans.length ? "read-only"
    : lane.borrows.length && lane.borrows.every(b => b.to <= line || b.from > line) ? "spent" : "free";
  return { state, loans: state === "locked" || state === "read-only" ? loans : [] };
}

export default {
  kind: "loans",
  chart,
  scene: z.strictObject({}).default({}), // the chart holds the whole picture, and the step's line says how much of it to show
  problems({ chart: c, steps }: { chart: Chart; steps: { line?: number }[] }) {
    const wrong = steps.flatMap((s, i) => s.line ? [] : [`step ${i + 1} needs a line`]), seen = new Set(steps.map(s => s.line));
    // whatever happens in the picture has to happen in front of the learner
    const events = new Map([...c.lanes.flatMap(l => l.borrows.flatMap(b => [[b.from, `a loan to "${l.id}" starts`], [b.to, `a loan to "${l.id}" ends`]] as const)), ...c.clashes.map(x => [x.line, "there is a clash"] as const)]);
    for (const [at, what] of events) if (!seen.has(at)) wrong.push(`no step stops at line ${at}, where ${what}`);
    return wrong;
  },
};
