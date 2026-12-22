import { availableParallelism } from "node:os";
import { bindRunner } from "./bind.ts";
import { allUnits, type LoadedCourse } from "./load.ts";
import { unitType } from "./registry.ts";
import type { CheckResult } from "./storage.ts";
import type { CheckContext } from "./types.ts";

export type UnitCheck = { unit: string; hash: string; ok: boolean; results: CheckResult[] };

// Runs every automatic check on the given units, a few at a time, with the real compiler.
export async function checkCourse(loaded: LoadedCourse, workFolder: string, o: { only?: string[]; signal?: AbortSignal; onDone?: (c: UnitCheck) => void } = {}): Promise<UnitCheck[]> {
  const { course, hashes } = loaded, all: UnitCheck[] = [];
  const work = ["error-notes", ...allUnits(course).map(u => u.id)].filter(id => !o.only || o.only.includes(id));
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, Math.max(1, availableParallelism() - 1)) }, async (_, lane) => {
    const runner = bindRunner(course, workFolder, `check-${lane}`);
    for (let id = work[next++]; id && !o.signal?.aborted; id = work[next++]) {
      const results: CheckResult[] = [];
      const context: CheckContext = { runner, expect: (ok, what, detail) => { results.push(ok ? { ok, what } : { ok, what, detail }); } };
      try {
        const unit = allUnits(course).find(u => u.id === id);
        if (unit) await unitType(unit.type).check(unit, context);
        else for (const [code, n] of Object.entries(course.errorNotes)) {
          const r = await runner.run({ files: [{ path: "src/main.rs", content: n.example }] });
          context.expect(r.diagnostics.some(d => d.code === code), `the example for ${code} still triggers it`, r.problem?.detail ?? r.state);
        }
      } catch (e) { results.push({ ok: false, what: "the check itself", detail: (e as Error).message }); }
      const done = { unit: id, hash: hashes[id], ok: results.every(r => r.ok), results };
      all.push(done);
      o.onDone?.(done);
    }
  }));
  return all;
}
