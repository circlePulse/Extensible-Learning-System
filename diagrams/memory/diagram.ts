import { z } from "zod";
import { id } from "../../engine/schema.ts";

// a pointer: a plain id means "owns". range = part of the target, by cell position
const pointer = z.union([id, z.strictObject({
  to: id,
  kind: z.enum(["owns", "shared", "exclusive", "weak", "raw"]).default("owns"),
  range: z.tuple([z.number().int(), z.number().int()]).optional(),
})]);
const cell = z.strictObject({ id, name: z.string().optional(), value: z.string().optional(), pointsTo: pointer.optional() });
const slot = cell.extend({ name: z.string(), type: z.string().optional(), state: z.enum(["live", "moved", "dropped"]).default("live") });
const block = z.strictObject({
  id, label: z.string().optional(),
  value: z.string().optional(), // text, drawn one character per cell
  cells: z.array(cell).default([]),
  counts: z.record(z.string(), z.number().int()).optional(),
  state: z.enum(["live", "freed"]).default("live"),
});

export const scene = z.strictObject({
  stack: z.array(z.strictObject({ frame: z.string(), thread: z.string().optional(), slots: z.array(slot) })),
  heap: z.array(block).default([]),
  static: z.array(block).default([]),
}).superRefine((m, ctx) => {
  const blocks = [...m.heap, ...m.static], cells = [...m.stack.flatMap(f => f.slots), ...blocks.flatMap(b => b.cells)];
  const ids = [...cells, ...blocks].map(x => x.id), known = new Set(ids);
  for (const twice of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) ctx.addIssue({ code: "custom", message: `the id "${twice}" is used twice in this step` });
  for (const c of cells) {
    const to = typeof c.pointsTo === "string" ? c.pointsTo : c.pointsTo?.to;
    if (to && !known.has(to)) ctx.addIssue({ code: "custom", message: `"${c.id}" points to "${to}", which is not in this step` });
  }
});
export type Scene = z.infer<typeof scene>;
export default { kind: "memory", scene };
