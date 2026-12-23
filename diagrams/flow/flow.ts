// Follows the items of a flow diagram from step to step. The drawing, the rules and the check with the real program all use
// this one reading. It is apart from the format, so that the page does not have to load the format's checker.
import type { Chart, Scene } from "./diagram.ts";

export type Item = { id: string; value: string; at: string; gone?: boolean; was?: string }; // was = its value before this step changed it
export type Moment = {
  items: Item[]; // in the order in which they came to where they are
  asks: { by: string; of: string }[]; // still waiting for something to come
  closed: string[];
  says: Record<string, string>;
  // what changed in this step, in order
  asked: { by: string; of: string }[]; moved: { item: string; from: string; to: string }[]; made: string[]; dropped: string[]; shut: string[];
};
// What passes through the pipes, one after another. A runner can compare this with a real run
export type Passing = { step: number; from: string; to: string; what: "ask" | "item" | "nothing"; value?: string };

export function follow(c: Chart, scenes: Scene[]): { moments: Moment[]; passing: Passing[]; wrong: string[] } {
  const wrong: string[] = [], moments: Moment[] = [], passing: Passing[] = [], used = new Set<string>();
  const place = (id: string) => c.places.find(p => p.id === id)!, after = (id: string) => c.pipes.filter(p => p[0] === id).map(p => p[1]), before = (id: string) => c.pipes.filter(p => p[1] === id).map(p => p[0]);
  let items: Item[] = [], asks: Moment["asks"] = [], closed: string[] = [], says: Moment["says"] = {};
  for (const [i, scene] of scenes.entries()) {
    const say = (text: string) => { wrong.push(`step ${i + 1}: ${text}`); }, now: Pick<Moment, "asked" | "moved" | "made" | "dropped" | "shut"> = { asked: [], moved: [], made: [], dropped: [], shut: [] };
    items = items.map(({ was: _, ...x }) => x);
    const here = (at: string) => items.filter(x => x.at === at && !x.gone), waiting = (of: string) => asks.filter(a => a.of === of), put = (x: Item) => { items = [...items.filter(y => y.id !== x.id), x]; };
    for (const h of scene.does) {
      if ("item" in h && h.does !== "make") {
        const x = items.find(y => y.id === h.item);
        if (!x) { say(`"${h.item}" has not been made`); continue; }
        if (x.gone) { say(`"${h.item}" was stopped before, so nothing more can happen to it`); continue; }
        if (h.does === "change") {
          if (place(x.at).role === "queue") say(`"${x.id}" changes in "${x.at}", but a queue only keeps things`);
          if (x.value === h.value) say(`"${x.id}" is already ${h.value}`);
          items = items.map(y => y === x ? { ...y, value: h.value, was: y.was ?? y.value } : y);
        } else if (h.does === "drop") {
          if (place(x.at).role === "end") say(`"${x.id}" has arrived at "${x.at}", so it can't be stopped`);
          now.dropped.push(x.id);
          put({ ...x, gone: true });
        } else {
          const from = x.at, to = place(h.to), ask = asks.findIndex(a => a.by === to.id && a.of === from), room = to.role === "queue" ? to.room ?? Infinity : to.role === "end" ? Infinity : 1;
          if (!after(from).includes(to.id)) { say(`no pipe leads from "${from}" to "${to.id}"`); continue; }
          if (now.moved.some(m => m.item === x.id)) say(`"${x.id}" moves twice, which is too fast to follow`);
          if (closed.includes(to.id)) say(`"${x.id}" moves to "${to.id}", which is closed`);
          if (place(from).role === "queue" && here(from)[0].id !== x.id) say(`"${x.id}" leaves "${from}" before "${here(from)[0].id}", which came first`);
          if (here(to.id).length >= room) say(`"${to.id}" has no room for "${x.id}"`);
          if (c.pulled) { if (ask < 0) say(`"${x.id}" moves to "${to.id}", which has not asked for anything`); else asks = asks.filter((_, n) => n !== ask); }
          now.moved.push({ item: x.id, from, to: to.id });
          passing.push({ step: i, from, to: to.id, what: "item", value: x.value });
          put({ ...x, at: to.id });
        }
      } else if (h.does === "make") {
        if (used.has(h.item)) { say(`"${h.item}" is made twice`); continue; }
        used.add(h.item);
        if (place(h.at).role !== "source") say(`"${h.item}" is made at "${h.at}", which is not a source`);
        if (closed.includes(h.at)) say(`"${h.item}" is made at "${h.at}", which is closed`);
        if (here(h.at).length) say(`"${h.item}" is made at "${h.at}" while "${here(h.at)[0].id}" is still there`);
        if (c.pulled && !waiting(h.at).length) say(`"${h.item}" is made at "${h.at}" before anything asked for it`);
        now.made.push(h.item);
        items = [...items, { id: h.item, value: h.value, at: h.at }];
      } else if (h.does === "ask") {
        const next = after(h.of), by = h.by ?? next[0];
        if (!c.pulled) { say(`"${h.of}" is asked, but this picture is not "pulled"`); continue; }
        if (!h.by && next.length > 1) say(`"${h.of}" is asked, but the step does not say by whom`);
        if (!next.includes(by)) { say(`"${by}" asks "${h.of}", but no pipe joins them`); continue; }
        if (asks.some(a => a.of === h.of && a.by === by)) { say(`"${by}" asks "${h.of}" again, before it got anything`); continue; }
        if (closed.includes(h.of) || closed.includes(by)) say(`"${by}" asks "${h.of}", but ${closed.includes(by) ? "it" : "that"} is closed`);
        if (here(by).length && place(by).role === "stage") say(`"${by}" asks for more while it still has "${here(by)[0].id}"`);
        if (place(by).role === "stage" && !waiting(by).length) say(`"${by}" asks "${h.of}" before anything asked "${by}"`);
        asks = [...asks, { by, of: h.of }];
        now.asked.push({ by, of: h.of });
        passing.push({ step: i, from: h.of, to: by, what: "ask" });
      } else if (h.does === "close") {
        const { role } = place(h.at);
        if (closed.includes(h.at)) { say(`"${h.at}" is closed twice`); continue; }
        if (here(h.at).length && role !== "end") say(`"${h.at}" closes while it still has "${here(h.at)[0].id}"`);
        if (c.pulled && role !== "end" && !waiting(h.at).length) say(`"${h.at}" says that nothing more comes, but nobody asked`);
        if (!c.pulled && before(h.at).some(b => !closed.includes(b))) say(`"${h.at}" closes, but "${before(h.at).find(b => !closed.includes(b))}" can still send something`);
        for (const a of waiting(h.at)) passing.push({ step: i, from: a.of, to: a.by, what: "nothing" });
        asks = asks.filter(a => a.of !== h.at);
        closed = [...closed, h.at];
        now.shut.push(h.at);
      } else if (h.does === "show") {
        if (says[h.at] === h.text) say(`"${h.at}" already shows ${h.text}`);
        says = { ...says, [h.at]: h.text };
      }
    }
    moments.push({ items, asks, closed, says, ...now });
  }
  const lost = items.filter(x => !x.gone && place(x.at).role !== "end");
  if (!c.ends) {
    if (lost.length) wrong.push(`${lost.map(x => `"${x.id}"`).join(" and ")} never arrives, and the picture does not say "ends": "going-on"`);
    else if (asks.length) wrong.push(`"${asks[0].by}" never gets an answer from "${asks[0].of}", and the picture does not say "ends": "going-on"`);
  } else if (!lost.length && !asks.length && c.places.every(p => p.role !== "source" || closed.includes(p.id))) wrong.push('the picture says "ends": "going-on", but nothing is on its way any more');
  return { moments, passing, wrong };
}
