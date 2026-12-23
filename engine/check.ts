import { availableParallelism } from "node:os";
import { bindRunner } from "./bind.ts";
import { allUnits, type LoadedCourse } from "./load.ts";
import { unitType } from "./registry.ts";
import type { CheckResult } from "./storage.ts";
import type { BoundRunner, CheckContext } from "./types.ts";

export type UnitCheck = { unit: string; hash: string; ok: boolean; results: CheckResult[] };

// Runs every automatic check on the given units, a few at a time, with the real compiler.
export async function checkCourse(loaded: LoadedCourse, workFolder: string, o: { only?: string[]; libraryFolder?: string; signal?: AbortSignal; onDone?: (c: UnitCheck) => void } = {}): Promise<UnitCheck[]> {
  const { course, hashes } = loaded, all: UnitCheck[] = [];
  const work = ["error-notes", ...allUnits(course).map(u => u.id)].filter(id => !o.only || o.only.includes(id));
  let next = 0, unfinished = work.length;
  const shared = new Set<(plain: BoundRunner) => Promise<void>>(); // long lists that a free lane can help with
  await Promise.all(Array.from({ length: Math.min(4, Math.max(1, availableParallelism() - 1)) }, async (_, lane) => {
    const plain = bindRunner(course, workFolder, { slot: `check-${lane}`, libraryFolder: o.libraryFolder });
    for (let id = work[next++]; id && !o.signal?.aborted; id = work[next++]) {
      const results: CheckResult[] = [], unit = allUnits(course).find(u => u.id === id), runner = unit ? plain.for(unit) : plain;
      const many: CheckContext["many"] = async (items, each) => {
        let i = 0;
        const help = async (r: BoundRunner) => { while (i < items.length && !o.signal?.aborted) await each(items[i++], r); };
        const helpers: Promise<void>[] = [], join = (r: BoundRunner) => { const h = help(unit ? r.for(unit) : r); helpers.push(h); return h; };
        shared.add(join);
        try { await join(plain); } finally { shared.delete(join); await Promise.all(helpers); }
      };
      const context: CheckContext = { runner, many, expect: (ok, what, detail) => { results.push(ok ? { ok, what } : { ok, what, detail }); }, note: what => { results.push({ ok: true, what, note: true }); } };
      try {
        if (unit) await unitType(unit.type).check(unit, context);
        else for (const [code, n] of Object.entries(course.errorNotes)) {
          const r = await runner.run({ files: [{ path: "src/main.rs", content: n.example }] });
          context.expect(r.diagnostics.some(d => d.code === code), `the example for ${code} still triggers it`, r.problem?.detail ?? r.state);
        }
      } catch (e) { results.push({ ok: false, what: "the check itself", detail: (e as Error).message }); }
      const done = { unit: id, hash: hashes[id], ok: results.every(r => r.ok), results };
      all.push(done);
      unfinished--;
      o.onDone?.(done);
    }
    while (unfinished && !o.signal?.aborted) {
      const [join] = shared;
      if (join) await join(plain).catch(() => {}); // the unit's own lane reports it
      await new Promise(r => setTimeout(r, 50));
    }
  }));
  return all;
}
