// The formatter and the linter that come with Rust. Both read settings from any folder above the code, so they are
// always told where to look. Otherwise a file somewhere on this computer would decide what counts as tidy.
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { run as start } from "../../engine/process.ts";
import type { CodeFile, FormatReport, Job, Problem, StyleReport } from "../../engine/types.ts";
import { build, prepare } from "./cargo.ts";
import { environment, write, type Options } from "./environment.ts";
import { tokens } from "./outline.ts";

const notThere = (what: string, part: string): Problem => ({ title: `The ${what} is not installed`, detail: `Run \`rustup component add ${part}\` in Terminal, then try again.` });
const missing = /is not installed|no such command|not recognized/;

// Each file goes through on its own, as text. So nothing is written anywhere, and "mod" lines lead nowhere.
let calls = 0;
export async function format(files: CodeFile[], o: Options, workFolder: string, trusted?: string[]): Promise<FormatReport> {
  const settings = join(workFolder, "settings", `${process.pid}-${calls++}`); // several can be at work at once
  write(settings, [{ path: "rustfmt.toml", content: files.find(f => f.path === "rustfmt.toml" && (trusted?.includes(f.path) ?? true))?.content ?? "" }]);
  try { return await formatAll(files, o, settings); } finally { rmSync(settings, { recursive: true, force: true }); }
}
// lines that keep the formatter away from the code after them
const skips = /#!?\[[^\]]*\b(?:rustfmt::skip|rustfmt_skip)\b[^\]]*\]/, bare = (code: string) => tokens(code).filter(t => t.kind !== "literal").map(t => t.text).join("");
async function formatAll(files: CodeFile[], o: Options, settings: string): Promise<FormatReport> {
  const changed: CodeFile[] = [], code = files.filter(f => f.path.endsWith(".rs"));
  const edition = /^edition\s*=\s*["'](\d+)["']/m.exec(files.find(f => f.path === "Cargo.toml")?.content ?? "")?.[1] ?? o.edition;
  for (const f of code) {
    const done = await start("rustfmt", ["--edition", edition, "--config-path", settings, "--emit", "stdout"], { cwd: settings, env: environment(), seconds: 20, stdin: f.content });
    if (done.end === "missing" || (done.code !== 0 && missing.test(done.stderr))) return { state: "problem", files: [], problem: notThere("formatter", "rustfmt") };
    if (done.end !== "exited") return { state: "problem", files: [], problem: { title: "The formatter did not finish", detail: "This is a problem with the setup, not with your code. Try again." } };
    if (done.code !== 0) return { state: "broken", files: [], at: f.path };
    if (done.stdout !== f.content) changed.push({ path: f.path, content: done.stdout });
  }
  return { state: "ok", files: changed, skipped: code.flatMap(f => { const by = skips.exec(bare(f.content))?.[0]; return by ? [{ path: f.path, by }] : []; }) };
}

export async function style(job: Job & { rules?: string[] }, o: Options, workFolder: string): Promise<StyleReport> {
  const slot = await prepare(job, o, workFolder), nothing = { diagnostics: [], advice: [], unknown: [] };
  if ("problem" in slot) return { ...nothing, state: "problem", problem: slot.problem };
  write(slot.root, [{ path: "clippy.toml", content: "" }]);
  const settings = !job.rules && existsSync(join(slot.folder, "clippy.toml")) ? slot.folder : slot.root;
  // "force-warn" can't be switched off by a line in the code, or by [lints] in Cargo.toml. With "cap-lints", advice that
  // the code itself calls an error does not stop the linter before it has seen the rest, which includes the tests.
  const after = ["--", "--cap-lints=warn", ...job.rules ? ["-A", "clippy::all", ...job.rules.flatMap(r => ["--force-warn", r])] : []];
  const look = (...targets: string[]) => build(["clippy", ...targets], slot.folder, slot, o, workFolder, { signal: job.signal, after, testWarnings: true, env: { CLIPPY_CONF_DIR: settings } });
  let built = await look("--all-targets");
  // tests or examples of the learner's own that don't build must not keep the linter from the rest
  if (job.rules && !built.ok && !built.problem && !missing.test(built.doubtful ?? "")) built = await look();
  if (!built.ok && missing.test(built.doubtful ?? "")) return { ...nothing, state: "problem", problem: notThere("linter", "clippy") };
  if (built.problem) return { ...nothing, state: "problem", problem: built.problem };
  const of = (code = "") => code.startsWith("clippy::"), broken = built.diagnostics.filter(d => d.level === "error" && !of(d.code));
  if (broken.length) return { ...nothing, state: "build-failed", diagnostics: broken };
  const unknown = built.diagnostics.flatMap(d => ["unknown_lints", "E0602"].includes(d.code ?? "") ? /`(clippy::\w+)`/.exec(d.message)?.[1] ?? [] : []);
  const seen = new Set<string>(), once = (d: { code?: string; spans: unknown }) => { const key = JSON.stringify([d.code, d.spans]); return !seen.has(key) && !!seen.add(key); }; // the same code can be looked at twice, with its tests and without them
  const advice = built.diagnostics.filter(once).filter(d => job.rules ? job.rules.includes(d.code ?? "") : d.code !== "E0602").map(d => ({ ...d, level: "warning" as const }));
  return { ...nothing, state: "ok", advice, unknown };
}
