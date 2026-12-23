import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bindRunner } from "../engine/bind.ts";
import { findCourses, isBroken, loadCourse } from "../engine/load.ts";
import { endOnSignals } from "../engine/process.ts";
import { unitType } from "../engine/registry.ts";

endOnSignals();
// npm run answers -- path/to/course. Writes ANSWERS.md, using what the app really says to each answer.
for (const folder of findCourses(process.argv.slice(2))) {
  const loaded = loadCourse(folder);
  if (isBroken(loaded)) { console.log(loaded.errors.join("\n")); process.exit(1); }
  const work = mkdtempSync(join(tmpdir(), "els-answers-")), runner = bindRunner(loaded.course, work);
  const parts = [`# Answer sheet: ${loaded.course.title}`, "This sheet is for testing the app. It gives away every answer, so put it aside when you want to learn.",
    "To try a code answer, select everything in the editor, paste the answer over it, and press **Check my answer**. A line in the sheet such as “2 of 4 tests fail” should match what you see. If the app disagrees with this sheet, the app is wrong, and that is worth reporting.",
    "The file is written by `npm run answers`, which ran every code answer below through the app's own checks and noted what came back."];
  for (const m of loaded.course.modules) {
    parts.push(`## ${m.title}`);
    for (const [i, u] of m.units.entries()) parts.push(`### ${i + 1}. ${u.title}\n\n*${unitType(u.type).label}*\n\n${await unitType(u.type).answers(u, { runner })}`);
  }
  writeFileSync(join(folder, "ANSWERS.md"), `${parts.join("\n\n")}\n`);
  rmSync(work, { recursive: true, force: true });
  console.log(`Wrote ${join(folder, "ANSWERS.md")}`);
}
