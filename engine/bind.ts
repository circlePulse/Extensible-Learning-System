import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { runners, unitType } from "./registry.ts";
import type { Course } from "./schema.ts";
import { dataFolder } from "./storage.ts";
import type { BoundRunner, Job, Libraries } from "./types.ts";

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
// The libraries of a course are kept in one folder for all copies of the app, because making them takes long.
export function bindRunner(course: Pick<Course, "runner"> & Partial<Course>, sharedFolder: string, o: { slot?: string; libraryFolder?: string } = {}): BoundRunner {
  const workFolder = ownFolder(sharedFolder), runner = runners.find(r => r.id === course.runner.id)!, options = course.runner.options, { libraryFolder = join(dataFolder, ".libraries") } = o;
  const units = course.modules?.flatMap(m => m.units) ?? [];
  const libraries = (use: string[], others = false): Libraries | undefined => use.length ? {
    folder: libraryFolder, course: course.id!, list: course.libraries!, lock: course.lock!, use, others,
    sets: [...new Set(units.flatMap(u => u.libraries ? [JSON.stringify([...u.libraries].sort())] : []))].map(s => JSON.parse(s)),
  } : undefined;
  const problem = (e: unknown) => ({ state: "problem" as const, diagnostics: [], problem: { title: "The app ran into a problem", detail: e instanceof Error ? e.message : String(e) } });
  const cannot = (what: string) => async (): Promise<never> => { throw new Error(`${course.runner.id} has no ${what}.`); };
  const bind = (use?: Libraries): BoundRunner => {
    const job = <J extends Job>(j: J): J => ({ slot: o.slot, ...use ? { libraries: use } : {}, ...clean(j) });
    const bound: BoundRunner = {
      setup: () => {
        const tools = new Set(units.flatMap(u => unitType(u.type).needs?.(u) ?? []));
        return runner.setup(options, workFolder, { format: tools.has("format"), style: tools.has("style"), watch: tools.has("watch"), libraries: units.some(u => u.libraries) ? libraries(Object.keys(course.libraries ?? {})) : undefined });
      },
      run: j => runner.run(job(j), options, workFolder).catch(e => ({ ...problem(e), stdout: "", stderr: "" })),
      test: j => runner.test(job(j), options, workFolder).catch(e => ({ ...problem(e), tests: [] })),
      ownTests: j => (runner.ownTests ?? cannot("tests of its own"))(job(j), options, workFolder).catch(e => ({ ...problem(e), tests: [] })),
      tryTests: j => (runner.tryTests ?? cannot("way to try out tests"))(job(j), options, workFolder).catch(e => ({ ...problem(e), ignored: [], versions: [] })),
      offers: runner.offers,
      format: (files, trusted) => (runner.format ?? cannot("formatter"))(files, options, workFolder, trusted).catch(e => ({ ...problem(e), files: [] })),
      style: j => (runner.style ?? cannot("linter"))(job(j), options, workFolder).catch(e => ({ ...problem(e), advice: [], unknown: [] })),
      watch: j => (runner.watch ?? cannot("tool that looks for hidden mistakes"))(job(j), options, workFolder).catch(e => ({ ...problem(e), by: "", findings: [], output: "" })),
      expand: j => (runner.expand ?? cannot("way to expand code"))(job(j), options, workFolder).catch(e => ({ ...problem(e), code: "" })),
      missingFor: async unit => unitType(unit.type).needs?.(unit).includes("watch") ? runner.watchMissing?.() : undefined,
      for: unit => unit.libraries ? bind(libraries(unit.libraries, unitType(unit.type).mayAddLibraries)) : bound,
      librariesMissing: async () => use && runner.libraries!.ready(use),
      projectFiles: name => runner.projectFiles?.(name, options, use) ?? [],
      diagramProblems: (d, code) => [...runner.sceneRules?.[d.kind]?.(d.steps.map(s => s.scene)) ?? [], ...runner.diagramRules?.[d.kind]?.(d, code) ?? []],
      waiting: (d, code) => runner.waiting?.[d.kind]?.(d, code),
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
  };
  return bind();
}
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
