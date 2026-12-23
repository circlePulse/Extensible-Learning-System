// Compares a made-up picture with a made-up program, the way the course check does it. Also short ways to write both down.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import flow from "../diagrams/flow/diagram.ts";
import timeline from "../diagrams/timeline/diagram.ts";
import type { Evidence, RunReport } from "../engine/types.ts";
import { flowEvidence } from "../runners/rust/flow-evidence.ts";
import { flowLines, timelineLines } from "../runners/rust/step-lines.ts";
import { timelineEvidence } from "../runners/rust/watch.ts";
import { temp } from "./helpers.ts";
import { spoiltFlow, spoiltTimeline } from "./spoil.ts";

const work = temp("time");
let files = 0;
const start = (command: string, args: string[], timeout?: number) => new Promise<{ code: number | null; stdout: string; stderr: string }>(resolve => {
  const child = spawn(command, args, { timeout, killSignal: "SIGKILL" });
  let stdout = "", stderr = "";
  child.stdout.on("data", d => { stdout += d; }); child.stderr.on("data", d => { stderr += d; });
  child.on("close", code => resolve({ code, stdout, stderr }));
});
export const tools = {
  compile: async (): Promise<RunReport> => { throw new Error("not needed"); },
  run: async (code: string): Promise<RunReport> => {
    const folder = join(work, String(files++)), program = join(folder, "program");
    mkdirSync(folder); writeFileSync(join(folder, "main.rs"), code);
    const built = await start("rustc", ["--edition", "2024", "-Awarnings", "-g", "-o", program, join(folder, "main.rs")]);
    if (built.code) return { state: "build-failed", diagnostics: [], stdout: "", stderr: built.stderr };
    const done = await start(program, [], 5000);
    return { state: done.code === null ? "timed-out" : done.code ? "crashed" : "ok", diagnostics: [], stdout: done.stdout, stderr: done.stderr };
  },
};
export type Picture = { kind: string; chart: any; steps: any[]; leavesOut?: string[] };
export const kinds = { timeline: { kind: timeline, lines: timelineLines, ask: timelineEvidence, spoilt: spoiltTimeline }, flow: { kind: flow, lines: flowLines, ask: flowEvidence, spoilt: spoiltFlow } } as Record<string, any>;
export async function said(d: Picture, code: string): Promise<{ wrong: string[]; unsure: string[] }> {
  const { kind, lines, ask } = kinds[d.kind], chart = kind.chart.safeParse(d.chart);
  if (!chart.success) return { wrong: chart.error.issues.map((i: any) => i.message), unsure: [] };
  const x = { ...d, chart: chart.data, steps: d.steps.map(s => ({ ...s, scene: kind.scene.parse(s.scene) })) }, rules = [...kind.problems(x), ...lines(x, code)];
  if (rules.length) return { wrong: rules, unsure: [] };
  const e: Evidence = await ask(x, code, tools);
  return { wrong: e.doubts, unsure: e.unsure ?? [] };
}

// ---- timelines, one event on each line: "3 main start a @9". What is on the screen changes at the moments in "out"
export function lanes(names: string, events: string, o: { things?: string; clock?: string; ends?: string; leavesOut?: string[]; out?: Record<string, string> } = {}): Picture {
  const list = events.trim().split("\n").map(l => {
    const [, at, lane, does, more] = /^\s*([\d.]+) (\w+) (\w+)(.*)$/.exec(l)!, e: any = { at: Number(at), lane, does };
    for (const [, key, value] of more.matchAll(/ (@|by=|until=|for=|to=|thing=|text=)("[^"]*"|\S+)/g)) { const v = value.replace(/^"|"$/g, ""); if (key === "@") e.line = Number(v); else e[key.slice(0, -1)] = key === "until=" ? Number(v) : key === "for=" && v.includes(",") ? v.split(",") : v; }
    return e;
  });
  let output: string | undefined = o.out && "";
  const named = (ids: string) => ids.split(" ").map(id => ({ id, name: id }));
  const steps = [...new Set(list.map(e => e.at))].map(at => { output = o.out?.[at] ?? output; const line = list.find(e => e.at === at && e.line)?.line; return { ...line ? { line } : {}, output, scene: { until: at } }; });
  return { kind: "timeline", leavesOut: o.leavesOut, chart: { clock: o.clock, ends: o.ends, groups: [{ lanes: named(names) }], things: o.things && named(o.things), events: list }, steps };
}
// ---- flows: places as "id~name~role~line", pipes as "a>b", and each step as "line | what happens; and this | what is printed by then"
export function places(all: string, pipes: string, steps: string, o: { pulled?: boolean; ends?: string; room?: number; leavesOut?: string[] } = {}): Picture {
  let output = "";
  const does = (h: string) => { const [what, a, b, ...rest] = h.split(" "), text = rest.join(" "); return { ask: { does: "ask", of: a, by: b }, make: { does: "make", item: a, at: b, value: text }, move: { does: "move", item: a, to: b }, change: { does: "change", item: a, value: [b, ...rest].join(" ") }, drop: { does: "drop", item: a }, close: { does: "close", at: a } }[what]; };
  return {
    kind: "flow", leavesOut: o.leavesOut,
    chart: { pulled: o.pulled, ends: o.ends, places: all.split(" ").map(p => { const [id, name, role, line] = p.split("~"); return { id, name, role: role || "stage", line: line ? Number(line) : undefined, room: role === "queue" ? o.room : undefined }; }), pipes: pipes.split(" ").map(p => p.split(">")) },
    steps: steps.trim().split("\n").map(l => { const [line, happens, out] = l.split("|").map(x => x.trim()); if (out !== undefined) output = JSON.parse(`"${out}"`); return { line: Number(line), output, scene: { does: happens.split(";").map(x => x.trim()).filter(Boolean).map(does) } }; }),
  };
}
