import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endOnSignals } from "../engine/process.ts";
import { runners } from "../engine/registry.ts";

endOnSignals();
// npm run libraries -- path/to/course. Writes down the exact versions of the libraries that the course lists, beside
// course.json. Run it after a change to that list, or to move to newer versions, and then check the course again.
const [folder] = process.argv.slice(2);
if (!folder || !existsSync(join(folder, "course.json"))) { console.log("Name the folder of a course: npm run libraries -- path/to/course"); process.exit(1); }
const course = JSON.parse(readFileSync(join(folder, "course.json"), "utf8")), runner = runners.find(r => r.id === course.runner?.id)?.libraries;
if (!runner || !Object.keys(course.libraries ?? {}).length) { console.log("This course lists no libraries."); process.exit(1); }
const work = mkdtempSync(join(tmpdir(), "els-libraries-"));
try {
  for (const entry of Object.values(course.libraries)) runner.entry.parse(entry);
  writeFileSync(join(folder, runner.lockFile), await runner.lock(course.libraries, work));
  console.log(`Wrote ${join(folder, runner.lockFile)}`);
} catch (e) { console.log((e as Error).message); process.exitCode = 1; } finally { rmSync(work, { recursive: true, force: true }); }
