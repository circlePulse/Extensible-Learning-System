// Miri, a slow stand-in for the computer that notices what a real one lets pass: memory that is used after it was freed,
// two threads that change the same place at once, or memory that nobody gives back. It only comes with the nightly
// version of Rust, so it is optional, and everything else is still built with the version that the course uses.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { run as start, type Finished } from "../../engine/process.ts";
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
// Gives nothing for a line that the program printed itself, which may look much the same.
type Said = Diagnostic & { kind: "found" | "cannot" | "stopped" | "waiting" | "crashed" | "broken" | "aside" };
function read(line: string, root: string): Said | undefined {
  if (!line.startsWith("{")) return;
  let m: any;
  try { m = JSON.parse(line); } catch { return; }
  if (m.$message_type !== "diagnostic" || typeof m.message !== "string" || !Array.isArray(m.spans)) return;
  const own = (path: string) => path.replaceAll(root + sep, ""), outside = (path: string) => /(^|[/\\])rustlib[/\\]|^\/rustc\//.test(path);
  const trace = [...(m.children ?? []).map((c: any) => c.message).join("\n").matchAll(/^\s+at ((?!\/)[^:\n]+\.rs):(\d+):(\d+)/gm)].map(([, path, line, column]) => ({ path, line: +line, column: +column })).filter(p => !outside(p.path));
  const spans: Diagnostic["spans"] = m.spans.filter((s: any) => !outside(s.file_name)).map((s: any) => ({ path: inPackage(own(s.file_name)), line: s.line_start, column: s.column_start, endLine: s.line_end, endColumn: s.column_end, label: s.label ?? undefined, primary: s.is_primary }));
  const from = trace.find(p => !p.path.startsWith("tests/")) ?? trace[0];
  if (!spans.some(s => s.primary) && from) spans.push({ path: inPackage(from.path), line: from.line, column: from.column, endLine: from.line, endColumn: from.column, primary: true });
  const { text, marks } = readColours(inPackageAll(own(m.rendered ?? m.message)).replace(/^(\s+at )package\//gm, "$1"));
  const kinds: [RegExp, Said["kind"]][] = [
    [/^(unsupported operation|resource exhaustion)/, "cannot"], [/^(Undefined Behavior|memory leaked|deadlock|the evaluated program (leaked|deadlocked))/i, "found"],
    [/^abnormal termination/, "stopped"], [/^the main thread terminated without waiting/, "waiting"],
  ];
  return {
    level: "error", code: m.code?.code, message: m.message.replace(/, allocated here:$/, ""), rendered: text, marks, spans,
    kind: /internal compiler error/.test(`${m.level} ${m.message}`) ? "crashed" : m.level !== "error" || /^aborting due to/.test(m.message) ? "aside" : kinds.find(([says]) => says.test(m.message))?.[1] ?? "broken",
  };
}

const sources = (folder: string) => readdirSync(folder, { recursive: true, encoding: "utf8" }).map(p => p.replaceAll("\\", "/")).filter(p => p.endsWith(".rs") && !p.startsWith("target/"));
const hiding = `the code asks for "miri", so it can do something else while ${name} watches it`;
const seconds = 60, megabytes = 2048, noise = /^(note: (in Miri, you may|run with `RUST_BACKTRACE)|Trying seed: |FAILING SEED: |\d+\/\d+ SEEDS FAILED|warning: .*-Zmiri-)/i;
// Miri is stricter than Rust in some places where Rust has not decided yet, and changes the last digits of sines and
// powers by chance. Neither says anything about an answer.
const fair = ["-Zmiri-tree-borrows", "-Zmiri-deterministic-floats"];

// Runs the given tests. Without any, it runs the program itself, or its own tests if there is nothing to run.
// "orders" tries as many orders in which the threads can take their turns, always the same ones.
export async function watch(job: Job & { tests?: CodeFile[]; orders?: number }, o: Options, workFolder: string): Promise<WatchReport> {
  const nothing = { by: name, findings: [], diagnostics: [], output: "" }, late = await ready();
  if (late) return { ...nothing, state: "problem", problem: late };
  const slot = await prepare(job, o, workFolder);
  if ("problem" in slot) return { ...nothing, state: "problem", problem: slot.problem };
  if (job.tests) writeChecks(slot, job.tests, o);
  // code that behaves differently while it is watched would only hide its mistakes. It can only find out by naming miri
  const hides = sources(slot.folder).flatMap(path => { const code = readFileSync(join(slot.folder, path), "utf8"), t = tokens(code).find(t => t.kind === "word" && /^(r#)?miri$/.test(t.text)); return t ? [{ path, line: code.slice(0, t.at).split("\n").length }] : []; })[0];
  if (hides) return { ...nothing, state: "cannot", findings: [{ level: "error", message: hiding, rendered: `error: ${hiding}\n --> ${hides.path}:${hides.line}`, marks: [{ from: 0, to: 5, as: "bad" }], spans: [{ path: hides.path, line: hides.line, column: 1, endLine: hides.line, endColumn: 1, primary: true }] }] };
  const names = job.tests?.flatMap(t => /^tests\/([^/]+)\.rs$/.exec(t.path)?.[1] ?? []), program = existsSync(join(slot.folder, "src", "main.rs"));
  const what = names ? ["test", ...names.flatMap(n => ["--test", n])] : program ? ["run"] : ["test"], after = names || !program ? ["--", "--test-threads=1"] : job.args?.length ? ["--", ...job.args] : [];
  const began = performance.now(), passed = () => (performance.now() - began) / 1000;
  const look = async (flags: string[], orders = 1) => {
    // the same code always gets the same answer, whatever the settings of this computer say. Warnings are for the ordinary run
    const env = forBuilding(join(slot.root, "watched"), { ...slot.env, ...quiet, RUSTFLAGS: "-Awarnings", MIRIFLAGS: ["--error-format=json", "--json=diagnostic-rendered-ansi", ...flags].join(" "), RUST_BACKTRACE: "0" });
    const done = await start("cargo", [nightly, "miri", ...what, "--quiet", ...after], { cwd: job.tests ? slot.root : slot.folder, env, seconds: Math.max(5, seconds - passed()), megabytes, family: true, signal: job.signal, stdin: job.stdin });
    return { ...readRun(done, slot.root, (names?.length ?? 0) * orders), failing: [...done.stderr.matchAll(/^FAILING SEED: (\d+)/gm)].map(m => +m[1]) };
  };

  let flags = [...fair], turns = job.orders ? ["-Zmiri-preemption-rate=0.1", `-Zmiri-many-seeds=0..${job.orders}`, "-Zmiri-many-seeds-keep-going"] : [];
  let seen = await look([...flags, ...turns], job.orders);
  // Some of what stops Miri says nothing about the code. Then it looks once more without that.
  for (let i = 0; i < 6 && passed() < seconds; i++) {
    const strange = /^unknown unstable option: `(miri-[\w-]+)/.exec(seen.why ?? "")?.[1], more: string[] = []; // a setting that this version does not have
    if (strange) [flags, turns] = [flags, turns].map(all => all.filter(f => f.split("=")[0] !== `-Z${strange}`));
    // the real clock, files and typed input. Not from the start, because then no two runs would be quite the same
    else if (seen.report.state === "cannot" && seen.report.findings.some(d => /isolation is enabled/.test(d.rendered))) more.push("-Zmiri-disable-isolation");
    // a thread that is still busy at the end. What it holds can't be given back, so that is no leak
    else if (seen.report.state === "waiting") more.push("-Zmiri-ignore-leaks");
    if (!strange && (!more.length || flags.includes(more[0]))) break;
    flags.push(...more);
    seen = await look([...flags, ...turns], job.orders);
  }
  // Many orders at once print through each other, so the first order that went wrong is shown by itself.
  if (seen.failing.length && passed() < seconds) {
    const one = await look([...flags, ...turns.slice(0, 1), `-Zmiri-seed=${Math.min(...seen.failing)}`]);
    if (one.report.state !== "ok") seen = one;
  }
  const { state, ...rest } = seen.report;
  return { ...nothing, ...rest, state: state === "waiting" ? "ok" : state, seconds: passed() };
}

const plainErrors = (lines: string[]): Diagnostic[] => lines.join("\n").split(/\n(?=(?:error|warning)(?:\[\w+\])?: )/).flatMap(text => {
  const [, code, message] = /^error(?:\[(\w+)\])?: (.*)/.exec(text) ?? [], at = /^\s*--> ([^\/\n][^:\n]*):(\d+):(\d+)$/m.exec(text);
  return at ? [{ level: "error", code, message, rendered: text.trimEnd(), marks: [{ from: 0, to: "error".length, as: "bad" }], spans: [{ path: inPackage(at[1]), line: +at[2], column: +at[3], endLine: +at[2], endColumn: +at[3], primary: true }] }] : [];
});

// "results": how many reports of tests there have to be, if nothing went wrong. "why": what the tool says when it did not get as far as the code
type Run = { report: Omit<Partial<WatchReport>, "state"> & { state: WatchReport["state"] | "waiting"; findings: Diagnostic[] }; why?: string };
function readRun(done: Finished, root: string, results: number): Run {
  const report = (state: Run["report"]["state"], more: Partial<WatchReport> = {}): Run => ({ report: { findings: [], ...more, state } });
  const problem = (title: string, detail: string): Run => ({ ...report("problem", { problem: { title, detail } }), why: detail });
  if (done.end === "timed-out") return report("too-slow");
  if (done.end === "too-much-memory" || done.end === "too-much-output") return report("too-much");
  if (done.end !== "exited") return problem(`${name} did not finish`, "This is a problem with the setup, not with your code. Try again.");
  const lines = done.stderr.split("\n").map(text => ({ text, said: read(text, root) })), said = lines.flatMap(l => l.said ?? []);
  const of = (kind: Said["kind"]) => said.filter(d => d.kind === kind).map(({ kind, ...d }) => d), quietly = (text: string) => text.split("\n").filter(l => !noise.test(l));
  const cargo = /^(error: (test|process|could)|Caused by:|  process didn't|note: test exited|To learn more)/;
  const output = [...quietly(done.stdout), ...lines.filter(l => l.text && !l.said && !noise.test(l.text) && !cargo.test(l.text)).map(l => l.text)].join("\n").trim();
  // threads that wait for each other are reported one by one. The one that waits in the learner's code says most
  const depth = (d: Diagnostic) => { const at = d.spans.find(s => s.primary)?.path; return !at ? 2 : at.startsWith("tests/") ? 1 : 0; };
  if (of("found").length) return report("found", { findings: of("found").sort((a, b) => depth(a) - depth(b)), output });
  if (of("cannot").length) return report("cannot", { findings: of("cannot"), output });
  if (of("waiting").length) return report("waiting", { output });
  if (done.code === 0) {
    if (done.stdout.split("test result: ").length > results) return report("ok", { output });
    return report("failed", { output: `${output}\n\nThe program ended before the tests were over. Look for something that exits early.`.trim() });
  }
  // From here on, something went wrong that Miri did not look for. It may be the code, but only if something shows that.
  const crash = of("crashed")[0]?.message ?? /^error: internal compiler error.*/m.exec(done.stderr)?.[0], broken = of("broken"), tail = lines.filter(l => l.text && !l.said && !noise.test(l.text)).slice(-12).map(l => l.text.replaceAll(root + sep, "")).join("\n");
  if (crash) return problem(`${name} itself crashed`, crash);
  if (broken.some(d => d.spans.length)) return report("build-failed", { diagnostics: broken });
  if (broken.length) return problem(`${name} could not start`, broken[0].message);
  // What the program is made of is built before, and its messages come as plain text. Tests only get here with code that
  // the ordinary compiler took, so then it is the newer one that differs.
  const plain = plainErrors(lines.filter(l => !l.said).map(l => l.text));
  if (plain.length && !results) return report("build-failed", { diagnostics: plain });
  // cargo ends with 101 when it goes wrong itself, and so does a program that panics
  const killed = /process didn't exit successfully.*\(signal: /.test(done.stderr), panicked = /panicked at |^test result: .*FAILED/m.test(done.stdout + done.stderr);
  if (!killed && (of("stopped").length || panicked || done.code !== 101)) return report("failed", { output: [output, ...of("stopped").map(d => d.rendered.trim())].filter(Boolean).join("\n\n") });
  return problem(`${name} did not finish`, `This is a problem with the setup, not with your code. Try again.\n\n\`\`\`\n${tail || "It gave no reason."}\n\`\`\``);
}
