// Plays the events of a timeline and works out what every lane is doing at each moment. The drawing, the rules and the check
// with the real program all use this one reading. It is apart from the format, so that the page does not have to load the format's checker.
import type { Chart, Event } from "./diagram.ts";

export type State =
  | "none" // not started yet
  | "works"
  | "waits" // for a time, for other lanes, for a message or an answer
  | "wants" // something that another lane has
  | "ready" // could go on, but another lane has the turn
  | "idle" // does nothing until it is asked
  | "ended" | "dropped";
export type Stretch = { from: number; to: number; state: State; why?: string; of?: string[] }; // of = the lanes or the thing that it is about
export type Hold = { thing: string; lane: string; from: number; to: number };
export type Link = { kind: "start" | "send" | "wake" | "ask" | "answer" | "drop"; from: string; to: string; at: number; text?: string };
export type Mark = { lane: string; at: number; text: string; kind: "work" | "got" };
// What the program has to do, one after another. A runner can compare this with a real run
export type Deed = { lane: string; does: Event["does"] | "woke" | "got" | "received"; at: number; line?: number; waits?: boolean; until?: number; of?: string[]; text?: string };
export type Tape = { lanes: Map<string, Stretch[]>; before: Map<string, State>; holds: Hold[]; links: Link[]; marks: Mark[]; deeds: Deed[]; wrong: string[]; stuck: string[]; end: number };

type Lane = { id: string; turns?: string; state: State; since: number; why?: string; of?: string[]; until?: number; for?: string[]; thing?: string; busy?: number; inbox: { from: string; text: string }[]; asked?: string; stretches: Stretch[]; seen: boolean };

export function record(c: Chart): Tape {
  const wrong: string[] = [], holds: Hold[] = [], links: Link[] = [], marks: Mark[] = [], deeds: Deed[] = [];
  const say = (text: string) => { if (!wrong.includes(text)) wrong.push(text); };
  const started = new Set(c.events.filter(e => e.does === "start").map(e => e.lane)), asked = new Set(c.events.flatMap(e => e.does === "ask" ? e.to : []));
  const lanes = new Map(c.groups.flatMap((g, i) => g.lanes.map(l => [l.id, {
    id: l.id, turns: g.turns ? String(i) : undefined, state: started.has(l.id) ? "none" : asked.has(l.id) ? "idle" : g.turns ? "ready" : "works", since: 0, inbox: [], stretches: [], seen: false,
  } as Lane] as const)));
  const first = new Map([...lanes.values()].map(l => [l.id, l.state] as const)); // before anything has happened
  const queue = new Map<string, string[]>((c.things ?? []).map(t => [t.id, []])), holder = (thing: string) => holds.find(h => h.thing === thing && h.to === Infinity);
  const name = (id: string) => `"${id}"`;

  function be(l: Lane, at: number, state: State, more: Partial<Pick<Lane, "why" | "of" | "until" | "for" | "thing">> = {}) {
    if (at > l.since) l.stretches.push({ from: l.since, to: at, state: l.state, why: l.why, of: l.of });
    Object.assign(l, { state, since: Math.max(at, l.since), why: undefined, of: undefined, until: undefined, for: undefined, thing: undefined, busy: undefined, ...more });
  }
  // what it waited for has come. Where lanes take turns, that does not give it the turn yet
  const free = (l: Lane, at: number) => be(l, at, l.turns ? "ready" : "works");
  const over = (l: Lane) => l.state === "ended" || l.state === "dropped";
  const done = (l: Lane) => l.for!.every(x => over(lanes.get(x)!));
  function release(thing: string, at: number) {
    holder(thing)!.to = at;
    const next = queue.get(thing)!.shift();
    if (next === undefined) return;
    const l = lanes.get(next)!;
    holds.push({ thing, lane: next, from: at, to: Infinity });
    marks.push({ lane: next, at, text: thing, kind: "got" });
    deeds.push({ lane: next, does: "got", at, of: [thing] });
    free(l, at);
  }
  // somebody has finished: whoever waited for that goes on
  function finished(at: number) {
    for (const l of lanes.values()) if (l.state === "waits" && l.for && done(l)) { const of = l.for; free(l, at); deeds.push({ lane: l.id, does: "woke", at, of }); }
  }
  // waits that end by themselves
  function pass(to: number) {
    for (;;) {
      const next = [...lanes.values()].filter(l => l.until !== undefined && l.until <= to).sort((a, b) => a.until! - b.until!)[0];
      if (!next) return;
      const at = next.until!;
      free(next, at);
      deeds.push({ lane: next.id, does: "woke", at });
    }
  }

  let now = 0;
  for (const e of c.events) {
    if (e.at < now) { say(`the events are not in order: ${e.at} comes after ${now}`); continue; }
    now = e.at;
    pass(now);
    const l = lanes.get(e.lane)!, at = e.at, me = name(l.id), deed: Deed = { lane: l.id, does: e.does, at, line: e.line };
    const other = (id: string) => lanes.get(id)!;
    l.seen = true;
    if (over(l)) { say(`${me} is over, but it does something at ${at}`); continue; }
    if (e.does === "start") {
      if (l.state !== "none") { say(`${me} is started twice`); continue; }
      if (e.by) {
        if (e.by === l.id) { say(`${me} can't start itself`); continue; }
        if (other(e.by).state !== "works") { say(`${name(e.by)} ${doing(other(e.by))} at ${at}, so it can't start ${me}`); continue; }
        links.push({ kind: "start", from: e.by, to: l.id, at });
      }
      deeds.push({ ...deed, lane: e.by ?? l.id, of: [l.id] });
      l.since = at; if (at > 0) l.stretches.push({ from: 0, to: at, state: "none" });
      l.state = l.turns ? "ready" : "works";
      continue;
    }
    if (l.state === "none") { say(`${me} does something at ${at}, before it is started`); continue; }
    if (e.does === "wake") {
      if (l.state !== "waits" || l.for || l.until !== undefined) { say(`${me} is woken at ${at}, but it ${l.until !== undefined ? "waits for a time" : l.for ? "waits for another lane" : "does not wait"}`); continue; }
      if (e.by) { if (other(e.by).state === "none" || over(other(e.by))) say(`${name(e.by)} is not there at ${at} to wake ${me}`); links.push({ kind: "wake", from: e.by, to: l.id, at, text: e.text }); }
      deeds.push({ ...deed, does: "woke" });
      free(l, at);
      continue;
    }
    if (e.does === "drop") {
      if (e.by) { if (e.by === l.id) say(`${me} can't drop itself`); else if ((over(other(e.by)) && !(other(e.by).state === "ended" && other(e.by).since === at)) || other(e.by).state === "none") say(`${name(e.by)} is not there at ${at} to drop ${me}`); links.push({ kind: "drop", from: e.by, to: l.id, at }); }
      deeds.push(deed);
      for (const waiting of queue.values()) if (waiting.includes(l.id)) waiting.splice(waiting.indexOf(l.id), 1);
      be(l, at, "dropped");
      for (const h of holds.filter(h => h.lane === l.id && h.to === Infinity)) release(h.thing, at); // whatever it had is given back
      finished(at);
      continue;
    }
    if (e.does === "run") {
      const busy = [...lanes.values()].find(x => x !== l && x.turns === l.turns && x.state === "works");
      if (!l.turns) say(`${me} needs no turn, because its group has no "turns"`);
      else if (l.state !== "ready") say(`${me} gets a turn at ${at}, but it ${doing(l)}`);
      else if (busy) say(`${me} gets a turn at ${at}, but ${name(busy.id)} still has it`);
      deeds.push(deed);
      be(l, at, "works");
      continue;
    }
    if (l.busy !== undefined && l.busy > at) { say(`${me} is busy until ${l.busy}, but it does something else at ${at}`); continue; }
    if (l.state !== "works" && !(e.does === "end" && l.state === "idle")) { say(`${me} ${doing(l)} at ${at}, so it can't do anything`); continue; }
    switch (e.does) {
      case "work":
        if (e.until !== undefined && e.until <= at) say(`${me} works until ${e.until}, which is not after ${at}`);
        marks.push({ lane: l.id, at, text: e.text, kind: "work" });
        if (e.until !== undefined) { be(l, at, "works", { why: e.text }); l.busy = e.until; }
        deeds.push({ ...deed, until: e.until, text: e.text });
        break;
      case "wait": {
        const of = e.for ? [e.for].flat() : undefined;
        if (e.until !== undefined && e.until <= at) { say(`${me} waits until ${e.until}, which is not after ${at}`); break; }
        if (of?.includes(l.id)) { say(`${me} can't wait for itself`); break; }
        const waits = !of?.every(x => over(other(x)));
        deeds.push({ ...deed, until: e.until, of, waits, text: e.text });
        if (waits) be(l, at, "waits", { why: e.text, of, for: of, until: e.until }); // when they are all over, there is nothing to wait for
        break;
      }
      case "yield":
        if (!l.turns) say(`${me} has no turn to give up, because its group has no "turns"`);
        deeds.push(deed);
        be(l, at, "ready");
        break;
      case "take": {
        const taken = holder(e.thing);
        deeds.push({ ...deed, of: [e.thing], waits: !!taken });
        if (!taken) { holds.push({ thing: e.thing, lane: l.id, from: at, to: Infinity }); break; }
        queue.get(e.thing)!.push(l.id);
        be(l, at, "wants", { of: [e.thing, taken.lane], thing: e.thing });
        break;
      }
      case "give":
        if (holder(e.thing)?.lane !== l.id) { say(`${me} gives back ${name(e.thing)} at ${at}, but it does not have it`); break; }
        deeds.push({ ...deed, of: [e.thing] });
        release(e.thing, at);
        break;
      case "send": {
        const to = other(e.to);
        if (to === l) { say(`${me} sends a message to itself`); break; }
        if (over(to)) { say(`${me} sends a message to ${name(to.id)}, which is over`); break; }
        links.push({ kind: "send", from: l.id, to: to.id, at, text: e.text });
        deeds.push({ ...deed, of: [to.id], text: e.text });
        if (to.state === "waits" && to.why === MESSAGE) { free(to, at); deeds.push({ lane: to.id, does: "received", at, text: e.text }); } else to.inbox.push({ from: l.id, text: e.text });
        break;
      }
      case "receive": {
        const got = l.inbox.shift();
        deeds.push({ ...deed, waits: !got });
        if (got) { marks.push({ lane: l.id, at, text: got.text, kind: "got" }); deeds.push({ lane: l.id, does: "received", at, text: got.text }); } else be(l, at, "waits", { why: MESSAGE });
        break;
      }
      case "ask": {
        const to = other(e.to);
        if (to.state !== "idle") { say(`${me} asks ${name(to.id)} at ${at}, but that ${doing(to)}`); break; }
        links.push({ kind: "ask", from: l.id, to: to.id, at, text: e.text });
        deeds.push({ ...deed, of: [to.id], text: e.text });
        be(l, at, "waits", { why: ANSWER, of: [to.id] });
        be(to, at, "works"); to.asked = l.id;
        break;
      }
      case "answer": {
        const to = other(e.to);
        if (l.asked !== to.id || to.why !== ANSWER) { say(`${me} answers ${name(to.id)} at ${at}, which did not ask`); break; }
        links.push({ kind: "answer", from: l.id, to: to.id, at, text: e.text });
        deeds.push({ ...deed, of: [to.id], text: e.text });
        l.asked = undefined;
        be(l, at, "idle"); be(to, at, "works");
        break;
      }
      case "end":
        for (const h of holds) if (h.lane === l.id && h.to === Infinity) say(`${me} ends at ${at} and still has ${name(h.thing)}`);
        deeds.push(deed);
        be(l, at, "ended");
        finished(at);
    }
  }
  const all = [...lanes.values()], lasts = Math.max(now, ...all.flatMap(l => [l.until ?? 0, l.busy ?? 0]));
  pass(lasts);
  // without a clock, the last moment needs room to be seen in
  const end = c.clock ? lasts : lasts + 1;
  for (const l of all) { l.stretches.push({ from: l.since, to: Math.max(end, l.since), state: l.state, why: l.why, of: l.of }); if (!l.seen && !asked.has(l.id)) say(`nothing happens to ${name(l.id)}`); }
  for (const h of holds) if (h.to === Infinity) h.to = end;

  const stuck = all.filter(l => l.state === "wants" || l.state === "waits").map(l => l.id), open = all.filter(l => l.state === "works" || l.state === "ready" || l.state === "none").map(l => l.id);
  const list = (ids: string[]) => ids.map(name).join(" and ");
  if (c.ends === "stuck") { if (!stuck.length) say("the picture says that something is stuck in the end, but nothing is"); if (open.length) say(`the picture ends stuck, but ${list(open)} could still go on`); }
  else if (stuck.length && !(c.ends === "going-on" && open.length && all.every(l => l.state !== "wants"))) say(`${list(stuck)} never gets to go on, and the picture does not say "ends": "stuck"`);
  else if (c.ends === "going-on") { if (!open.length) say(`the picture says "ends": "going-on", but every lane has ended`); } else if (open.length) say(`${list(open)} never ends, and the picture does not say "ends": "going-on"`);
  return { lanes: new Map(all.map(l => [l.id, l.stretches])), before: first, holds, links, marks, deeds, wrong, stuck, end };
}
const MESSAGE = "a message", ANSWER = "the answer";

function doing(l: Lane): string {
  return { none: "has not started", works: "is working", waits: `waits${l.why ? ` for ${l.why}` : ""}`, wants: "waits for something that is taken", ready: "does not have the turn", idle: "has not been asked for anything", ended: "is over", dropped: "is over" }[l.state];
}

// Every moment at which something can be seen to change
export function changes(t: Tape): number[] {
  return [...new Set([...t.deeds.map(d => d.at), ...t.links.map(l => l.at), ...t.marks.map(m => m.at)])].sort((a, b) => a - b);
}
// What a lane is doing just after everything that happens at this time
export function stateAt(t: Tape, lane: string, at: number): Stretch {
  const all = t.lanes.get(lane)!;
  return all.findLast(s => s.from <= at) ?? all[0];
}
export const holdsAt = (t: Tape, lane: string, at: number) => t.holds.filter(h => h.lane === lane && h.from <= at && at < h.to);
