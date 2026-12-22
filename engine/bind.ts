import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { runners } from "./registry.ts";
import type { Course } from "./schema.ts";
import type { BoundRunner } from "./types.ts";

// Every running copy of the app builds in a folder of its own, so that two of them cannot mix up their answers.
// Folders of copies that are gone are removed.
const own = new Map<string, string>();
function ownFolder(all: string): string {
  const alive = (pid: string) => { try { process.kill(Number(pid), 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
  if (!own.has(all)) {
    if (existsSync(all)) for (const name of readdirSync(all)) if (/^\d+$/.test(name) && !alive(name)) rmSync(join(all, name), { recursive: true, force: true });
    own.set(all, join(all, String(process.pid)));
  }
  return own.get(all)!;
}

// Ties a runner to one course's options, and turns any surprise inside it into a "problem" instead of a wrong answer.
export function bindRunner(course: Pick<Course, "runner">, sharedFolder: string, slot?: string): BoundRunner {
  const workFolder = ownFolder(sharedFolder);
  const runner = runners.find(r => r.id === course.runner.id)!, o = course.runner.options;
  const problem = (e: unknown) => ({ state: "problem" as const, diagnostics: [], problem: { title: "The app ran into a problem", detail: e instanceof Error ? e.message : String(e) } });
  return {
    setup: () => runner.setup(o, workFolder),
    run: job => runner.run({ slot, ...clean(job) }, o, workFolder).catch(e => ({ ...problem(e), stdout: "", stderr: "" })),
    test: job => runner.test({ slot, ...clean(job) }, o, workFolder).catch(e => ({ ...problem(e), tests: [] })),
    projectFiles: name => runner.projectFiles?.(name, o) ?? [],
    testProblems: tests => runner.testProblems?.(tests) ?? [],
    sceneProblems: (kind, scenes) => runner.sceneRules?.[kind]?.(scenes) ?? [],
  };
}
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
