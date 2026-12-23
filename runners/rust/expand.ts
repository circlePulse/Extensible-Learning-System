// Shows the code that the compiler makes out of macros and derives, before it goes on with it. The compiler can do that by
// itself, but calls it unfinished, so it has to be told that this is fine. Nothing has to be installed.
import { join } from "node:path";
import { existsSync } from "node:fs";
import { run as start } from "../../engine/process.ts";
import type { ExpandReport, Job } from "../../engine/types.ts";
import { build, prepare } from "./cargo.ts";
import { buildSeconds, forBuilding, type Options } from "./environment.ts";
import { format } from "./tools.ts";

// lines that the compiler puts before every program
const always = /^#!\[feature\(prelude_import\)\]\n|^#!\[no_std\]\n|^(?:#\[macro_use\]\n)?extern crate std;\n|^#\[prelude_import\]\nuse (?:std|::std)::prelude::\w+::\*;\n/;

export async function expand(job: Job, o: Options, workFolder: string): Promise<ExpandReport> {
  const slot = await prepare(job, o, workFolder), nothing = { diagnostics: [], code: "" };
  if ("problem" in slot) return { ...nothing, state: "problem", problem: slot.problem };
  // whatever is wrong with the code is said by an ordinary build
  const built = await build(["build"], slot.folder, slot, o, workFolder, job);
  if (built.problem) return { ...nothing, state: "problem", problem: built.problem };
  if (!built.ok) return { ...nothing, state: "build-failed", diagnostics: built.diagnostics };
  const lib = existsSync(join(slot.folder, "src", "lib.rs")), main = existsSync(join(slot.folder, "src", "main.rs"));
  const program = built.programs.find(p => p.kind === "bin" && p.source.endsWith(join("src", "main.rs")))?.name;
  const done = await start("cargo", ["rustc", "--quiet", ...main && program ? ["--bin", program] : lib ? ["--lib"] : [], "--", "-Zunpretty=expanded"], { cwd: slot.folder, env: forBuilding(join(slot.root, "expanded"), { ...slot.env, RUSTC_BOOTSTRAP: "1" }), seconds: buildSeconds, signal: job.signal });
  if (done.end !== "exited" || done.code !== 0 || !done.stdout.trim()) return { ...nothing, state: "problem", problem: { title: "The expanded code could not be shown", detail: `The compiler on this computer did not show it. Everything else works as before.\n\n${done.stderr.trim().split("\n").slice(-8).join("\n")}`.trim() } };
  let code = done.stdout;
  for (let next = code.replace(always, ""); next !== code; next = code.replace(always, "")) code = next;
  const tidy = await format([{ path: "src/expanded.rs", content: code }], o, workFolder);
  return { ...nothing, state: "ok", code: (tidy.files[0]?.content ?? code).trim() + "\n" };
}
