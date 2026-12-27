// Runs the tests in a finished test program, one by one.
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { run as start, type Finished } from "../../engine/process.ts";
import type { Problem, TestCase } from "../../engine/types.ts";
import { outside, type Slot } from "./cargo.ts";
import { forRunning, megabytes } from "./environment.ts";
import { readTestOutput } from "./test-output.ts";

const testSeconds = 5;
export const testRuns = 12; // an answer that is right by chance will not be right every time

export type Case = { program: string; file: string; name: string };

// Runs one test on its own, so that a crash or an endless loop in it says nothing about the others. It gets a fresh
// folder and a fresh place for temporary files, so what one run leaves behind cannot change the next.
let runs = 0;
export async function runCase(c: Case, slot: Slot, from: string, o: { seconds?: number; signal?: AbortSignal; without?: string[]; own?: boolean; family?: boolean } = {}): Promise<{ result: Omit<TestCase, "file" | "name">; problem?: Problem }> {
  const once = async () => {
    const at = join(slot.root, "runs", String(runs++)), cwd = join(at, "package"), temporary = join(at, "tmp");
    cpSync(from, cwd, { recursive: true, filter: path => !o.without?.some(w => path === join(from, w)) });
    mkdirSync(temporary);
    const done = await start(c.program, ["--exact", c.name], { cwd, env: forRunning(slot.name, cwd, { TMPDIR: temporary }), seconds: o.seconds ?? testSeconds, megabytes, signal: o.signal, family: o.family });
    rmSync(at, { recursive: true, force: true });
    return done;
  };
  let done = await once();
  if (outside(done)) done = await once();
  const result = readTestOutput(c.name, done, o.own);
  return { result, problem: outside(done) };
}

// The tests in a program. Those that are switched off are listed too, but running them would say nothing.
export async function listTests(program: string, file: string, slot: Slot, cwd: string): Promise<{ cases: Case[]; ignored: string[]; listed: Finished }> {
  const ask = (more: string[] = []) => start(program, ["--list", "--format", "terse", ...more], { cwd, env: forRunning(slot.name, cwd), seconds: 30 });
  const names = (d: Finished) => [...d.stdout.matchAll(/^(.+): test$/gm)].map(m => m[1]), listed = await ask(), all = names(listed);
  const ignored = all.length ? names(await ask(["--ignored"])) : [];
  return { cases: all.filter(n => !ignored.includes(n)).map(name => ({ program, file, name })), ignored, listed };
}

// several at a time
export async function pool<T>(items: T[], each: (item: T, i: number) => Promise<void>, lanes = 4) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(lanes, items.length) }, async () => { for (let i = next++; i < items.length; i = next++) await each(items[i], i); }));
}

export const byChance = (what: string) => `This passes on some runs and fails on others, so ${what} depends on chance. The order of a HashMap or HashSet, for example, is different on every run.`;
