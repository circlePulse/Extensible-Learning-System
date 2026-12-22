import { runners } from "./registry.ts";
import type { Course } from "./schema.ts";
import type { BoundRunner } from "./types.ts";

// Ties a runner to one course's options, and turns any surprise inside it into a "problem" instead of a wrong answer.
export function bindRunner(course: Course, workFolder: string, slot?: string): BoundRunner {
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
      return !ask ? undefined : !program ? ["this kind of diagram has to come with the program it describes"] : ask(d, program.content, content => bound.run({ files: [{ ...program, content }], buildOnly: true }));
    },
  };
  return bound;
}
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
