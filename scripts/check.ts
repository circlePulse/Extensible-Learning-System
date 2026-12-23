import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bindRunner } from "../engine/bind.ts";
import { checkCourse } from "../engine/check.ts";
import { allUnits, findCourses, isBroken, loadCourse } from "../engine/load.ts";
import { endOnSignals } from "../engine/process.ts";

endOnSignals();
// npm run check -- path/to/course [unit ...]
const [given, ...only] = process.argv.slice(2);
const folders = findCourses(given ? [given] : []), work = mkdtempSync(join(tmpdir(), "els-check-"));
let failed = !folders.length;
for (const folder of folders) {
  const loaded = loadCourse(folder);
  if (isBroken(loaded)) { failed = true; console.log(`✗ ${folder}\n  ${loaded.errors.join("\n  ")}`); continue; }
  const setup = await bindRunner(loaded.course, work).setup();
  if (!setup.ok) { failed = true; console.log(setup.tools.filter(t => !t.ok).map(t => `✗ ${t.name}: ${t.fix}`).join("\n")); continue; }
  console.log(`${loaded.course.title}, checked with ${setup.version}`);
  // a unit that needs an optional tool can only be checked where that is installed. If it passed before, that still counts
  const without = new Map((await Promise.all(allUnits(loaded.course).filter(u => !only.length || only.includes(u.id)).map(async u => [u.id, await bindRunner(loaded.course, work).missingFor(u)] as const))).filter(([, missing]) => missing));
  for (const [id, missing] of without) { const before = loaded.stamp?.units[id] === loaded.hashes[id]; failed ||= !before; console.log(`${before ? "·" : "✗"} ${id} was not checked${before ? " again, but passed before" : ""}. ${missing!.title}. ${missing!.detail.replace(/\s*```\w*\s*/g, " ").trim()}`); }
  const chosen = only.length || without.size ? allUnits(loaded.course).map(u => u.id).filter(id => (!only.length || only.includes(id)) && !without.has(id)) : undefined;
  const done = await checkCourse(loaded, work, { only: chosen, onDone: c => {
    console.log(`${c.ok ? "✓" : "✗"} ${c.unit} (${c.results.filter(r => !r.note).length})`);
    for (const r of c.results) if (!r.ok || r.note || process.env.VERBOSE) console.log(`    ${r.note ? "·" : r.ok ? "✓" : "✗"} ${r.what}${r.detail ? `\n        ${r.detail}` : ""}`);
  } });
  const total = done.reduce((n, c) => n + c.results.filter(r => !r.note).length, 0), bad = done.reduce((n, c) => n + c.results.filter(r => !r.ok).length, 0);
  console.log(`${total - bad} of ${total} checks passed.`);
  failed ||= bad > 0;
  if (!only.length) {
    const units = Object.fromEntries(allUnits(loaded.course).flatMap(({ id }) => { const c = done.find(d => d.unit === id); return c?.ok || (without.has(id) && loaded.stamp?.units[id] === loaded.hashes[id]) ? [[id, loaded.hashes[id]]] : []; }));
    writeFileSync(join(folder, "checked.json"), `${JSON.stringify({ checkedWith: setup.version, units }, null, 2)}\n`);
  }
}
rmSync(work, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
