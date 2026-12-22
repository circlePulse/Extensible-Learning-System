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
  const bound: BoundRunner = {
    setup: () => runner.setup(o, workFolder),
    run: job => runner.run({ slot, ...clean(job) }, o, workFolder).catch(e => ({ ...problem(e), stdout: "", stderr: "" })),
    test: job => runner.test({ slot, ...clean(job) }, o, workFolder).catch(e => ({ ...problem(e), tests: [] })),
    projectFiles: name => runner.projectFiles?.(name, o) ?? [],
    diagramProblems: (d, code) => [...runner.sceneRules?.[d.kind]?.(d.steps.map(s => s.scene)) ?? [], ...runner.diagramRules?.[d.kind]?.(d, code) ?? []],
    evidence: async (d, program) => {
      const ask = runner.evidence?.[d.kind];
      if (!ask) return undefined;
      if (!program) return ask.optional ? { doubts: [], unsure: ["the picture, because it comes without a program"] } : { doubts: ["this kind of diagram has to come with the program it describes"] };
      const { path, content, fate } = program, files = (code: string) => [{ path, content: code }];
      if (ask.runs && fate === "cannot-run") return { doubts: [], unsure: ["the picture, because its program is not run"] };
      return ask.ask(d, content, { compile: code => bound.run({ files: files(code), buildOnly: true }), run: code => bound.run({ files: files(code), seconds: fate === "never-ends" ? 3 : undefined }) });
    },
    testProblems: tests => runner.testProblems?.(tests) ?? [],
  };
  return bound;
}
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
