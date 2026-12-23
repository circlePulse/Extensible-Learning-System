// The formatter and the linter that come with Rust. Both read settings from any folder above the code, so they are
// always told where to look. Otherwise a file somewhere on this computer would decide what counts as tidy.
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { run as start } from "../../engine/process.ts";
import type { CodeFile, FormatReport, Job, Problem, StyleReport } from "../../engine/types.ts";
import { build, prepare } from "./cargo.ts";
import { environment, write, type Options } from "./environment.ts";

const notThere = (what: string, part: string): Problem => ({ title: `The ${what} is not installed`, detail: `Run \`rustup component add ${part}\` in Terminal, then try again.` });
const missing = /is not installed|no such command|not recognized/;

// Each file goes through on its own, as text. So nothing is written anywhere, and "mod" lines lead nowhere.
export async function format(files: CodeFile[], o: Options, workFolder: string): Promise<FormatReport> {
  const own = files.find(f => f.path === "rustfmt.toml"), settings = join(workFolder, "settings", own ? "own" : "plain"), changed: CodeFile[] = [];
  mkdirSync(settings, { recursive: true });
  write(settings, [{ path: "rustfmt.toml", content: own?.content ?? "" }]);
  const edition = /^edition\s*=\s*["'](\d+)["']/m.exec(files.find(f => f.path === "Cargo.toml")?.content ?? "")?.[1] ?? o.edition;
  for (const f of files.filter(f => f.path.endsWith(".rs"))) {
    const done = await start("rustfmt", ["--edition", edition, "--config-path", settings, "--emit", "stdout"], { cwd: settings, env: environment(), seconds: 20, stdin: f.content });
    if (done.end === "missing" || (done.code !== 0 && missing.test(done.stderr))) return { state: "problem", files: [], problem: notThere("formatter", "rustfmt") };
    if (done.end !== "exited") return { state: "problem", files: [], problem: { title: "The formatter did not finish", detail: "This is a problem with the setup, not with your code. Try again." } };
    if (done.code !== 0) return { state: "broken", files: [], at: f.path };
    if (done.stdout !== f.content) changed.push({ path: f.path, content: done.stdout });
  }
  return { state: "ok", files: changed };
}

export async function style(job: Job & { rules?: string[] }, o: Options, workFolder: string): Promise<StyleReport> {
  const slot = await prepare(job, o, workFolder), nothing = { diagnostics: [], advice: [], unknown: [] };
  if ("problem" in slot) return { ...nothing, state: "problem", problem: slot.problem };
  write(slot.root, [{ path: "clippy.toml", content: "" }]);
  const settings = !job.rules && existsSync(join(slot.folder, "clippy.toml")) ? slot.folder : slot.root;
  // "force-warn" can't be switched off by a line in the code, or by [lints] in Cargo.toml
  const after = job.rules && ["--", "-A", "clippy::all", ...job.rules.flatMap(r => ["--force-warn", r])];
  const built = await build(["clippy"], slot.folder, slot, o, workFolder, { signal: job.signal, after, env: { CLIPPY_CONF_DIR: settings } });
  if (!built.ok && missing.test(built.doubtful ?? "")) return { ...nothing, state: "problem", problem: notThere("linter", "clippy") };
  if (built.problem) return { ...nothing, state: "problem", problem: built.problem };
  const of = (code = "") => code.startsWith("clippy::"), broken = built.diagnostics.filter(d => d.level === "error" && !of(d.code));
  if (broken.length) return { ...nothing, state: "build-failed", diagnostics: broken };
  const unknown = built.diagnostics.flatMap(d => ["unknown_lints", "E0602"].includes(d.code ?? "") ? /`(clippy::\w+)`/.exec(d.message)?.[1] ?? [] : []);
  const advice = built.diagnostics.filter(d => job.rules ? job.rules.includes(d.code ?? "") : d.code !== "E0602").map(d => ({ ...d, level: "warning" as const }));
  return { ...nothing, state: "ok", advice, unknown };
}
