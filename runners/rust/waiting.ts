// While a function runs, the one that called it waits in the middle of a line. This finds that line from the program and
// the steps of a memory diagram alone, so a course never has to say it. When it can't tell, it says nothing.
import { outline, tokens } from "./outline.ts";
import type { Waiting } from "../../engine/types.ts";

type Step = { line?: number; scene: { stack: { frame: string; thread?: string }[] } };
const last = (name: string) => name.split("::").at(-1)!;

export function waiting({ steps }: { steps: Step[] }, code: string): Waiting[][] {
  const t = tokens(code), functions = outline(code).callables.filter(c => !c.closure), lineAt = (at: number) => code.slice(0, at).split("\n").length;
  const named = (frame: string) => {
    const exact = functions.filter(f => f.name === frame), words = frame.split(/[^\w]+/), some = exact.length ? exact : functions.filter(f => words.includes(last(f.name)));
    return some.length === 1 ? some[0] : undefined;
  };
  const calls = t.flatMap((x, i) => t[i - 1]?.text !== "fn" && (t[i + 1]?.text === "(" || (t[i + 1]?.text === "::" && t[i + 2]?.text === "<")) ? [{ name: x.text, line: lineAt(x.at) }] : []);
  // the calls of one thread, from the first to the newest, with their places in the stack
  const stacks = steps.map(s => Map.groupBy(s.scene.stack.map((f, at) => ({ ...f, at })), f => f.thread ?? ""));
  return stacks.map((threads, i) => [...threads].flatMap(([thread, stack]) => stack.slice(0, -1).flatMap((f, depth) => {
    const caller = named(f.frame), callee = named(stack[depth + 1].frame);
    if (!caller || !callee || steps[i].line === undefined) return [];
    const inside = (line?: number) => line !== undefined && caller.line <= line && line <= caller.close;
    const lines = [...new Set(calls.filter(c => c.name === last(callee.name) && inside(c.line)).map(c => c.line))];
    const path = (n: number, to: number) => stacks[n]?.get(thread)?.slice(0, to).map(x => x.frame).join("\n");
    const same = (n: number) => (stacks[n]?.get(thread)?.length ?? 0) > depth + 1 && path(n, depth + 2) === path(i, depth + 2);
    // the caller's own lines, just before this call and just after it
    let from = i - 1, to = i + 1;
    while (same(from)) from--;
    while (same(to)) to++;
    const own = (n: number) => stacks[n]?.get(thread)?.length === depth + 1 && path(n, depth + 1) === path(i, depth + 1) && inside(steps[n].line) ? steps[n].line : undefined;
    const before = own(from), after = own(to), near = lines.filter(l => (before === undefined || before <= l) && (after === undefined || l <= after));
    const line = lines.length === 1 ? lines[0] : near.length === 1 ? near[0] : near.find(l => l === after);
    return line === undefined ? [] : [{ line, name: f.frame, at: f.at }];
  })));
}
