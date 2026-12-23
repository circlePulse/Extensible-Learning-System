// Miri, a slow stand-in for the computer that notices what a real one lets pass: memory that is used after it was freed,
// two threads that change the same place at once, or memory that nobody gives back. It only comes with the nightly
// version of Rust, so it is optional, and everything else is still built with the version that the course uses.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { run as start } from "../../engine/process.ts";
import type { CodeFile, Diagnostic, Job, Problem, WatchReport } from "../../engine/types.ts";
import { inPackage, inPackageAll, inTurn, prepare, readColours, writeChecks } from "./cargo.ts";
import { tokens } from "./outline.ts";
import { environment, forBuilding, type Options } from "./environment.ts";

const nightly = "+nightly", name = "Miri";
// without this, some versions of rustup would fetch a whole toolchain only because somebody asked if it is there
const quiet = { RUSTUP_AUTO_INSTALL: "0" };
export const install = "It is optional, and takes about 700 MB. To get it, run this in Terminal:\n\n```sh\nrustup toolchain install nightly --profile minimal --component miri,rust-src\n```";

export async function version(): Promise<string | undefined> {
  const done = await start("cargo", [nightly, "miri", "--version"], { cwd: homedir(), env: environment(quiet), seconds: 30 });
  return done.end === "exited" && done.code === 0 ? done.stdout.trim() || undefined : undefined;
}
export const missing = async (): Promise<Problem | undefined> => await version() ? undefined : { title: `${name} is not installed`, detail: install };

// Before its first run, Miri needs a standard library of its own. Making it takes half a minute, and the internet.
const standard = new Map<string, Promise<Problem | undefined>>();
export async function ready(): Promise<Problem | undefined> {
  const found = await version();
  if (!found) return { title: `${name} is not installed`, detail: install };
  if (!standard.has(found)) standard.set(found, inTurn("miri", async () => {
    const done = await start("cargo", [nightly, "miri", "setup"], { cwd: homedir(), env: environment(quiet), seconds: 300 });
    if (done.end === "exited" && done.code === 0) return;
    standard.delete(found); // so that it is tried again the next time
    const why = /could not connect|could not resolve|failed to download|Caused by:[\s\S]*\bconnect\b/i.test(done.stderr) ? "It has to fetch something once, and the internet could not be reached." : done.stderr.trim().split("\n").slice(-12).join("\n") || "It gave no reason.";
    return { title: `${name} could not get ready`, detail: why };
  }));
  return standard.get(found)!;
}

// What Miri says belongs to the learner's code where it can: a mistake inside the standard library is shown at the line that led there.
function read(line: string, root: string): (Diagnostic & { kind: "found" | "cannot" | "broken" }) | undefined {
  if (!line.startsWith("{")) return;
  let m: any;
  try { m = JSON.parse(line); } catch { return; }
  if (m.level !== "error" || /^aborting due to/.test(m.message ?? "")) return;
  const own = (path: string) => path.replaceAll(root + sep, ""), outside = (path: string) => /(^|[/\\])rustlib[/\\]|^\/rustc\//.test(path);
  const trace = [...(m.children ?? []).map((c: any) => c.message).join("\n").matchAll(/^\s+at ((?!\/)[^:\n]+\.rs):(\d+):(\d+)/gm)].map(([, path, line, column]) => ({ path, line: +line, column: +column })).filter(p => !outside(p.path));
  const spans: Diagnostic["spans"] = m.spans.filter((s: any) => !outside(s.file_name)).map((s: any) => ({ path: inPackage(own(s.file_name)), line: s.line_start, column: s.column_start, endLine: s.line_end, endColumn: s.column_end, label: s.label ?? undefined, primary: s.is_primary }));
  const from = trace.find(p => !p.path.startsWith("tests/")) ?? trace[0];
  if (!spans.some(s => s.primary) && from) spans.push({ path: inPackage(from.path), line: from.line, column: from.column, endLine: from.line, endColumn: from.column, primary: true });
  const { text, marks } = readColours(inPackageAll(own(m.rendered ?? m.message)).replace(/^(\s+at )package\//gm, "$1"));
  return {
    level: "error", code: m.code?.code, message: m.message.replace(/, allocated here:$/, ""), rendered: text, marks, spans,
    kind: /^unsupported operation/.test(m.message) ? "cannot" : /^(Undefined Behavior|memory leaked|deadlock|the evaluated program (leaked|deadlocked))/i.test(m.message) ? "found" : "broken",
  };
}

const sources = (folder: string) => readdirSync(folder, { recursive: true, encoding: "utf8" }).map(p => p.replaceAll("\\", "/")).filter(p => p.endsWith(".rs") && !p.startsWith("target/"));
const hiding = `the code asks for "miri", so it can do something else while ${name} watches it`;
const seconds = 60, noise = /^note: (in Miri, you may|run with `RUST_BACKTRACE)/;
// Runs the given tests. Without any, it runs the program itself, or its own tests if there is nothing to run.
export async function watch(job: Job & { tests?: CodeFile[] }, o: Options, workFolder: string): Promise<WatchReport> {
  const nothing = { by: name, findings: [], diagnostics: [], output: "" }, late = await ready();
  if (late) return { ...nothing, state: "problem", problem: late };
  const slot = await prepare(job, o, workFolder);
  if ("problem" in slot) return { ...nothing, state: "problem", problem: slot.problem };
  if (job.tests) writeChecks(slot, job.tests, o);
  // code that behaves differently while it is watched would only hide its mistakes. It can only find out by naming miri
  const hides = sources(slot.folder).flatMap(path => { const code = readFileSync(join(slot.folder, path), "utf8"), t = tokens(code).find(t => t.kind === "word" && t.text === "miri"); return t ? [{ path, line: code.slice(0, t.at).split("\n").length }] : []; })[0];
  if (hides) return { ...nothing, state: "cannot", findings: [{ level: "error", message: hiding, rendered: `error: ${hiding}\n --> ${hides.path}:${hides.line}`, marks: [{ from: 0, to: 5, as: "bad" }], spans: [{ path: hides.path, line: hides.line, column: 1, endLine: hides.line, endColumn: 1, primary: true }] }] };
  const names = job.tests?.flatMap(t => /^tests\/([^/]+)\.rs$/.exec(t.path)?.[1] ?? []), program = existsSync(join(slot.folder, "src", "main.rs"));
  const what = names ? ["test", ...names.flatMap(n => ["--test", n])] : program ? ["run"] : ["test"], after = names || !program ? ["--", "--test-threads=1"] : job.args?.length ? ["--", ...job.args] : [];
  // the same code always gets the same answer, whatever the settings of this computer say
  const env = forBuilding(join(slot.root, "watched"), { ...slot.env, ...quiet, MIRIFLAGS: "--error-format=json --json=diagnostic-rendered-ansi", RUST_BACKTRACE: "0" });
  const done = await start("cargo", [nightly, "miri", ...what, "--quiet", ...after], { cwd: job.tests ? slot.root : slot.folder, env, seconds, signal: job.signal, stdin: job.stdin });
  if (done.end === "timed-out") return { ...nothing, state: "too-slow" };
  if (done.end !== "exited") return { ...nothing, state: "problem", problem: { title: `${name} did not finish`, detail: "This is a problem with the setup, not with your code. Try again." } };
  const said = done.stderr.split("\n").flatMap(l => read(l, slot.root) ?? []), of = (kind: string) => said.filter(d => d.kind === kind).map(({ kind, ...d }) => d);
  const output = `${done.stdout.split("\n").filter(l => !noise.test(l)).join("\n")}${done.stderr.split("\n").filter(l => l && !l.startsWith("{") && !noise.test(l) && !/^(error: (test|process|could)|Caused by:|  process didn't|note: test exited|To learn more)/.test(l)).join("\n")}`.trim();
  if (of("found").length) return { ...nothing, state: "found", findings: of("found"), output };
  if (of("cannot").length) return { ...nothing, state: "cannot", findings: of("cannot"), output };
  if (of("broken").length) return { ...nothing, state: "build-failed", diagnostics: of("broken") };
  if (done.code === 0) return { ...nothing, state: "ok", output };
  return { ...nothing, state: "failed", output };
}

