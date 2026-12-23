// Items that travel from place to place: through a chain of stages, or from senders through a queue to a receiver.
// A step says only what happens in it. Where every item is by then is worked out from that in flow.ts, so an item can't
// be in two places, turn up from nowhere or jump over a stage. A program that records its own events could fill the same list.
import { z } from "zod";
import { id } from "../../engine/schema.ts";
import { follow } from "./flow.ts";

const words = z.string().min(1);
// source = items come into being here. queue = keeps several, first in, first out. end = items stay here
const place = z.strictObject({ id, name: z.string(), note: z.string().optional(), role: z.enum(["source", "stage", "queue", "end"]).default("stage"),
  room: z.number().int().positive().optional(), // how many a queue can hold
  line: z.number().int().positive().optional() }); // where in the program its work is written, or started
export type Place = z.infer<typeof place>;

export const chart = z.strictObject({
  places: z.array(place).min(2).max(8),
  pipes: z.array(z.tuple([id, id])).min(1),
  pulled: z.boolean().optional(), // nothing moves until the place after it has asked
  ends: z.literal("going-on").optional(), // the picture stops while items are still on their way
}).superRefine((c, ctx) => {
  const say = (message: string) => ctx.addIssue({ code: "custom", message }), ids = c.places.map(p => p.id), at = (x: string) => c.places.find(p => p.id === x);
  for (const twice of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) say(`the id "${twice}" is used twice`);
  for (const [from, to] of c.pipes) {
    for (const x of [from, to]) if (!at(x)) say(`a pipe names "${x}", which is not a place`);
    if (at(to)?.role === "source") say(`a pipe leads into "${to}", which is a source`);
    if (at(from)?.role === "end") say(`a pipe leads out of "${from}", where items stay`);
  }
  if (new Set(c.pipes.map(p => p.join(">"))).size < c.pipes.length) say("the same pipe is there twice");
  for (const p of c.places) {
    if (p.room !== undefined && p.role !== "queue") say(`"${p.id}" has room for ${p.room}, but only a queue keeps items`);
    if (p.role !== "source" && at(p.id) && !c.pipes.some(x => x[1] === p.id)) say(`no pipe leads to "${p.id}"`);
    if (p.role !== "end" && at(p.id) && !c.pipes.some(x => x[0] === p.id)) say(`no pipe leads away from "${p.id}"`);
  }
  // a pipe that leads back would let an item go round for ever
  const reach = (from: string, seen = new Set<string>()): Set<string> => { for (const [a, b] of c.pipes) if (a === from && !seen.has(b)) { seen.add(b); reach(b, seen); } return seen; };
  for (const x of ids) if (reach(x).has(x)) { say(`the pipes lead from "${x}" back to itself`); break; }
});
export type Chart = z.infer<typeof chart>;

const happening = z.discriminatedUnion("does", [
  z.strictObject({ does: z.literal("ask"), of: id, by: id.optional() }), // by = who asks, when more than one place comes after it
  z.strictObject({ does: z.literal("make"), item: id, at: id, value: z.string() }),
  z.strictObject({ does: z.literal("move"), item: id, to: id }),
  z.strictObject({ does: z.literal("change"), item: id, value: z.string() }),
  z.strictObject({ does: z.literal("drop"), item: id }), // it goes no further
  z.strictObject({ does: z.literal("close"), at: id }), // nothing more will come from here
  z.strictObject({ does: z.literal("show"), at: id, text: words }), // what a place has worked out so far, such as a sum
]);
export type Happening = z.infer<typeof happening>;
export type Scene = { does: Happening[] };

export default {
  kind: "flow",
  chart,
  scene: z.strictObject({ does: z.array(happening).default([]) }),
  problems({ chart: c, steps }: { chart: Chart; steps: { line?: number; output?: string; scene: Scene }[] }) {
    const known = new Set(c.places.map(p => p.id));
    if (c.pipes.flat().some(x => !known.has(x))) return []; // that has been said already
    const wrong = steps.flatMap((s, i) => s.scene.does.flatMap(h => ["at", "to", "of", "by"].flatMap(k => { const x = (h as any)[k]; return x && !known.has(x) ? [`step ${i + 1} names "${x}", which is not a place`] : []; })));
    if (wrong.length) return wrong;
    for (const [i, s] of steps.entries()) if (i && !s.scene.does.length && s.line === steps[i - 1].line && s.output === steps[i - 1].output) wrong.push(`nothing happens in step ${i + 1}`);
    return [...wrong, ...follow(c, steps.map(s => s.scene)).wrong];
  },
};
