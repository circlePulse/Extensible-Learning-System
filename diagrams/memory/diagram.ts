import { z } from "zod";
import { id } from "../../engine/schema.ts";

// A pointer: a plain id means "owns". It can aim at a variable, one of its fields, a block or one named cell.
// range = part of a block, by cell position: [1, 3] is the second and third cell. via = the borrower this loan was passed on by
const pointer = z.union([id, z.strictObject({
  to: id,
  kind: z.enum(["owns", "shared", "exclusive", "weak", "raw"]).default("owns"),
  range: z.tuple([z.number().int().min(0), z.number().int()]).optional(),
  via: id.optional(),
})]);
const cell = z.strictObject({ id, name: z.string().optional(), value: z.string().optional(), pointsTo: pointer.optional() });
// one part of a variable, such as a field of a record. unused = room that this value does not need
const field = cell.extend({ state: z.enum(["moved", "unused"]).optional() });
const slot = cell.extend({ name: z.string(), type: z.string().optional(), state: z.enum(["live", "moved", "dropped"]).default("live"), fields: z.array(field).min(1).optional() });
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
  const say = (message: string) => ctx.addIssue({ code: "custom", message });
  const blocks = [...m.heap, ...m.static], slots = m.stack.flatMap(f => f.slots), cells = [...slots, ...slots.flatMap(s => s.fields ?? []), ...blocks.flatMap(b => b.cells)];
  const ids = [...cells, ...blocks].map(x => x.id), known = new Set(ids);
  for (const twice of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) say(`the id "${twice}" is used twice in this step`);
  for (const c of cells) {
    const p: { to: string; range?: [number, number]; via?: string } | undefined = typeof c.pointsTo === "string" ? { to: c.pointsTo } : c.pointsTo;
    if (!p) continue;
    if (!known.has(p.to)) say(`"${c.id}" points to "${p.to}", which is not in this step`);
    if (p.via && !cells.some(x => x.id === p.via && x.pointsTo)) say(`"${c.id}" got its loan from "${p.via}", which points nowhere in this step`);
    if (!p.range) continue;
    const target = blocks.find(b => b.id === p.to), size = target && (target.value !== undefined ? [...target.value].length : target.cells.length);
    if (size === undefined) say(`"${c.id}" points to part of "${p.to}", but only a block has parts`);
    else if (p.range[0] >= p.range[1] || p.range[1] > size) say(`"${c.id}" points to cells ${p.range[0]} to ${p.range[1]} of "${p.to}", which has ${size}`);
  }
  for (const s of slots) {
    if (s.fields && s.pointsTo) say(`"${s.id}" has fields, so the pointer belongs to one of them`);
    for (const f of s.fields ?? []) if (f.state && (f.pointsTo || (f.state === "unused" && f.value !== undefined))) say(`"${f.id}" is ${f.state}, but still holds something`);
  }
});
export type Scene = z.infer<typeof scene>;
export default { kind: "memory", scene };
