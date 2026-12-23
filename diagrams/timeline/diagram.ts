// Things that happen over time, in lanes that go on side by side: threads, tasks, or anything else that works and waits.
// A course writes down only what happens. Who works, who waits and who holds what is worked out from that in tape.ts,
// so the picture can't say one thing and mean another. A program that records its own events could fill the same list.
import { z } from "zod";
import { id } from "../../engine/schema.ts";
import { changes, record, type Tape } from "./tape.ts";

const time = z.number().min(0), words = z.string().min(1);
const lane = z.strictObject({ id, name: z.string(), note: z.string().optional() });
// at = when. Without a clock, only the order counts, and each number is one moment. line = where in the program
const happens = { at: time, lane: id, line: z.number().int().positive().optional() };
const event = z.discriminatedUnion("does", [
  z.strictObject({ ...happens, does: z.literal("start"), by: id.optional() }), // a lane without a start is there from the beginning
  z.strictObject({ ...happens, does: z.literal("end") }),
  z.strictObject({ ...happens, does: z.literal("drop"), by: id.optional() }), // stopped for good, halfway
  z.strictObject({ ...happens, does: z.literal("work"), until: time.optional(), text: words }), // something worth seeing. With until, it keeps busy that long
  // until = a time, for = lanes that have to finish first. With both, whichever comes first. With neither, until something wakes it
  z.strictObject({ ...happens, does: z.literal("wait"), until: time.optional(), for: z.union([id, z.array(id).min(1)]).optional(), text: words.optional() }),
  z.strictObject({ ...happens, does: z.literal("wake"), by: id.optional(), text: words.optional() }),
  z.strictObject({ ...happens, does: z.literal("run") }), // gets its turn, in a group where only one can work at a time
  z.strictObject({ ...happens, does: z.literal("yield") }), // gives up its turn without waiting for anything
  z.strictObject({ ...happens, does: z.literal("take"), thing: id }), // waits when another lane has it
  z.strictObject({ ...happens, does: z.literal("give"), thing: id }),
  z.strictObject({ ...happens, does: z.literal("send"), to: id, text: words }),
  z.strictObject({ ...happens, does: z.literal("receive") }), // waits when there is no message yet
  z.strictObject({ ...happens, does: z.literal("ask"), to: id, text: words }), // the other lane works now, and this one waits for its answer
  z.strictObject({ ...happens, does: z.literal("answer"), to: id, text: words }),
]);
export type Event = z.infer<typeof event>;

export const chart = z.strictObject({
  clock: words.optional(), // what time is counted in, such as "ms"
  // turns = only one lane of the group can work at a time, as when tasks share one thread
  groups: z.array(z.strictObject({ name: z.string().optional(), turns: z.boolean().optional(), lanes: z.array(lane).min(1) })).min(1).max(3),
  things: z.array(z.strictObject({ id, name: z.string() })).max(4).optional(), // what only one lane can have at a time, such as a lock
  events: z.array(event).min(1),
  ends: z.enum(["stuck", "going-on"]).optional(), // without it, every lane has to come to its end
}).superRefine((c, ctx) => {
  const say = (message: string) => ctx.addIssue({ code: "custom", message }), lanes = c.groups.flatMap(g => g.lanes.map(l => l.id)), ids = [...lanes, ...(c.things ?? []).map(t => t.id)];
  if (lanes.length > 6) say("a timeline has room for 6 lanes");
  for (const twice of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) say(`the id "${twice}" is used twice`);
  for (const e of c.events) {
    const named = [e.lane, ...("by" in e && e.by ? [e.by] : []), ...("to" in e ? [e.to] : []), ...("for" in e && e.for ? [e.for].flat() : [])];
    for (const l of named) if (!lanes.includes(l)) say(`an event at ${e.at} names "${l}", which is not a lane`);
    if ("thing" in e && !c.things?.some(t => t.id === e.thing)) say(`an event at ${e.at} names "${e.thing}", which is not one of the things`);
  }
});
export type Chart = z.infer<typeof chart>;

const scene = z.strictObject({ until: time }); // how far time has come
export type Scene = z.infer<typeof scene>;

export default {
  kind: "timeline",
  chart,
  scene,
  problems({ chart: c, steps }: { chart: Chart; steps: { line?: number; scene: { until: number } }[] }) {
    const lanes = c.groups.flatMap(g => g.lanes.map(l => l.id));
    // the picture can't be worked out when an event names something that isn't there, and that has been said already
    if (c.events.some(e => !lanes.includes(e.lane) || ("thing" in e && !c.things?.some(t => t.id === e.thing)) || [("by" in e && e.by) || [], "to" in e ? e.to : [], ("for" in e && e.for) || []].flat().some(l => !lanes.includes(l)))) return [];
    const tape: Tape = record(c), wrong = [...tape.wrong], times = steps.map(s => s.scene.until), last = Math.max(...c.events.map(e => e.at));
    const moments = changes(tape);
    for (const [i, t] of times.entries()) {
      const from = i ? times[i - 1] : -1, now = c.events.filter(e => e.at > from && e.at <= t);
      // when only time passes, everybody is still where they were
      const lines = (now.length ? now : lanes.flatMap(l => c.events.findLast(e => e.lane === l && e.at <= t) ?? [])).flatMap(e => e.line ?? []);
      if (t <= from) { wrong.push(`step ${i + 1} does not move time on`); continue; }
      if (t > tape.end) wrong.push(`step ${i + 1} goes past the end, which is at ${tape.end}`);
      if (i && !c.clock && !moments.some(m => m > from && m <= t)) wrong.push(`nothing happens in step ${i + 1}`);
      if (steps[i].line && !lines.includes(steps[i].line!)) wrong.push(`step ${i + 1} points at line ${steps[i].line}, but ${lines.length ? `what happens in it is on line ${[...new Set(lines)].join(" and ")}` : "nothing that happens in it says on which line it is"}`);
    }
    if (times.at(-1)! < last) wrong.push(`the last step stops at ${times.at(-1)}, but something still happens at ${last}`);
    return wrong;
  },
};
