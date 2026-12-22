import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { run as start, type Finished } from "../../engine/process.ts";
import type { CodeFile, Diagnostic, Job, Problem, Runner, RunReport, Setup, TestCase, Tool } from "../../engine/types.ts";
import { loanEvidence } from "./loan-probe.ts";
import { loanRules } from "./loan-rules.ts";
import { memoryRules } from "./memory-rules.ts";
import { readTestOutput } from "./test-output.ts";

const options = z.strictObject({
  edition: z.enum(["2021", "2024"]).default("2024"),
});
type Options = z.infer<typeof options>;

const oldest: Record<Options["edition"], [number, number]> = { "2021": [1, 56], "2024": [1, 85] };
const buildSeconds = 180; // a build that takes this long is the app's problem, not the learner's
const testSeconds = 5;

// Rust may have been installed after this terminal was opened, so look in the usual places too.
const places = () => [join(homedir(), ".cargo/bin"), "/opt/homebrew/bin", "/usr/local/bin"];
const environment = (target?: string): NodeJS.ProcessEnv => ({
  ...process.env,
  PATH: [process.env.PATH, ...places()].filter(Boolean).join(":"),
  CARGO_TERM_COLOR: "never", RUST_BACKTRACE: "0", RUSTFLAGS: "", RUSTDOCFLAGS: "",
  ...(target ? { CARGO_TARGET_DIR: target } : {}),
});

const manifest = (name: string, o: Options) => `[package]
name = "${name}"
version = "0.1.0"
edition = "${o.edition}"

[dependencies]

[workspace]
`;

const packageName = (name = "exercise") => name.replaceAll("-", "_");

function prepare(job: Job, files: CodeFile[], o: Options, workFolder: string) {
  const slot = join(workFolder, job.slot ?? "main"), folder = join(slot, "package"), target = join(slot, "target");
  rmSync(folder, { recursive: true, force: true });
  const all = files.some(f => f.path === "Cargo.toml") ? files : [{ path: "Cargo.toml", content: manifest(packageName(job.name), o) }, ...files];
  for (const f of all) { mkdirSync(dirname(join(folder, f.path)), { recursive: true }); writeFileSync(join(folder, f.path), f.content); }
  // Cargo decides what to rebuild from file times, which go wrong when the clock changes. These programs are tiny,
  // so start from nothing each time. That way an old result can never be reused.
  rmSync(target, { recursive: true, force: true });
  return { folder, target };
}

// One job at a time per slot, because they share a folder.
const queues = new Map<string, Promise<unknown>>();
function inTurn<T>(slot: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(slot) ?? Promise.resolve()).then(work, work);
  queues.set(slot, next.catch(() => {}));
  return next;
}

type Built = { ok: boolean; diagnostics: Diagnostic[]; brokenTests: boolean; programs: { kind: string; name: string; path: string }[]; problem?: Problem };

function readBuild(done: Finished): Built {
  const diagnostics: Diagnostic[] = [], programs: Built["programs"] = [], seen = new Set<string>();
  let brokenCode = false, brokenTests = false, finished = false;
  for (const line of done.stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    let m: any;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.reason === "build-finished") finished = true;
    if (m.reason === "compiler-artifact" && m.executable) programs.push({ kind: m.target.kind[0], name: m.target.name, path: m.executable });
    if (m.reason !== "compiler-message") continue;
    const d = m.message;
    if (!["error", "warning", "error: internal compiler error"].includes(d.level) || /^aborting due to|^\d+ warnings? emitted/.test(d.message)) continue;
    const isTest = m.target.kind.includes("test");
    if (d.level !== "warning") isTest ? brokenTests = true : brokenCode = true;
    if (seen.has(d.rendered) || (isTest && d.level === "warning")) continue;
    seen.add(d.rendered);
    diagnostics.push({
      level: d.level === "warning" ? "warning" : "error", code: d.code?.code, message: d.message, rendered: d.rendered ?? d.message,
      spans: d.spans.map((s: any) => ({ path: s.file_name, line: s.line_start, column: s.column_start, endLine: s.line_end, endColumn: s.column_end, label: s.label ?? undefined, primary: s.is_primary })),
    });
  }
  const errors = diagnostics.filter(d => d.level === "error"), tail = done.stderr.trim().split("\n").slice(-12).join("\n");
  let problem: Problem | undefined;
  if (done.end === "missing") problem = { title: "Rust is not installed", detail: "The app could not find `cargo`. Open Setup to see how to install it." };
  else if (done.end !== "exited") problem = { title: "The Rust compiler took too long", detail: "This is a problem with the setup, not with your code. Try again, and restart the app if it keeps happening." };
  else if (errors.some(d => /^linking with|^linker /.test(d.message))) problem = { title: "Rust could not produce a program", detail: `The system linker failed. On a Mac, running \`xcode-select --install\` usually fixes this.\n\n${errors[0].message}` };
  else if (errors.some(d => d.message.includes("internal compiler error"))) problem = { title: "The Rust compiler itself crashed", detail: errors[0].message };
  else if (done.code !== 0 && !brokenCode && !brokenTests) problem = { title: "Cargo stopped before compiling", detail: tail || "It gave no reason." };
  else if (done.code === 0 && !finished) problem = { title: "Cargo gave an unexpected answer", detail: tail || "It gave no reason." };
  return { ok: done.code === 0 && !problem, diagnostics, brokenTests: brokenTests && !brokenCode, programs, problem };
}

async function build(command: string[], folder: string, target: string, signal?: AbortSignal) {
  return readBuild(await start("cargo", [...command, "--message-format=json", "--quiet"], { cwd: folder, env: environment(target), seconds: buildSeconds, signal, limit: 8 * 1024 * 1024 }));
}

async function runJob(job: Job, o: Options, workFolder: string): Promise<RunReport> {
  const { folder, target } = prepare(job, job.files, o, workFolder);
  const built = await build(["build"], folder, target, job.signal);
  const report = { diagnostics: built.diagnostics, stdout: "", stderr: "" };
  if (job.signal?.aborted) return { ...report, state: "stopped" };
  if (built.problem) return { ...report, state: "problem", problem: built.problem };
  if (!built.ok) return { ...report, state: "build-failed" };
  const program = built.programs.find(p => p.kind === "bin");
  if (!program || job.buildOnly) return { ...report, state: "ok" }; // a library has nothing to run; building it is the result
  const done = await start(program.path, job.args ?? [], { cwd: folder, env: environment(), seconds: job.seconds ?? 10, stdin: job.stdin, signal: job.signal, onOutput: job.onOutput });
  const state = done.end === "missing" ? "problem" : done.end !== "exited" ? done.end : done.code === 0 ? "ok" : "crashed";
  return {
    ...report, state, stdout: done.stdout, stderr: done.stderr, exitCode: done.code ?? undefined, seconds: done.seconds,
    ...(state === "problem" ? { problem: { title: "The program could not be started", detail: program.path } } : {}),
  };
}

async function testJob(job: Job & { tests: CodeFile[] }, o: Options, workFolder: string) {
  const { folder, target } = prepare(job, [...job.files, ...job.tests], o, workFolder);
  const names = job.tests.flatMap(t => /^tests\/([^/]+)\.rs$/.exec(t.path)?.[1] ?? []);
  const built = await build(["test", "--no-run", ...names.flatMap(n => ["--test", n])], folder, target, job.signal);
  const report = { diagnostics: built.diagnostics, tests: [] as TestCase[] };
  if (built.problem) return { ...report, state: "problem" as const, problem: built.problem };
  if (!built.ok) return { ...report, state: built.brokenTests ? "tests-do-not-fit" as const : "build-failed" as const };

  const cases: { program: string; file: string; name: string }[] = [];
  for (const n of names) {
    const program = built.programs.find(p => p.kind === "test" && p.name === n);
    if (!program) return { ...report, state: "problem" as const, problem: { title: "The tests did not build", detail: `Cargo gave no program for tests/${n}.rs.` } };
    const listed = await start(program.path, ["--list", "--format", "terse"], { cwd: folder, env: environment(), seconds: 30 });
    const found = [...listed.stdout.matchAll(/^(.+): test$/gm)].map(m => m[1]);
    if (!found.length) return { ...report, state: "problem" as const, problem: { title: "The tests could not be listed", detail: `tests/${n}.rs contains no tests, or could not be started.` } };
    cases.push(...found.map(name => ({ program: program.path, file: `tests/${n}.rs`, name })));
  }
  // Each test runs on its own, so a crash or an endless loop in one says nothing about the others.
  const results: TestCase[] = new Array(cases.length);
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let i = next++; i < cases.length; i = next++) {
      const c = cases[i];
      const done = await start(c.program, ["--exact", c.name], { cwd: folder, env: environment(), seconds: job.seconds ?? testSeconds, signal: job.signal });
      results[i] = { file: c.file, name: c.name, ...readTestOutput(c.name, done) };
    }
  }));
  return { ...report, tests: results, state: results.every(r => r.state === "passed") ? "passed" as const : "failed" as const };
}

let trial: { version: string; ok: boolean; detail: string } | undefined; // building one tiny program proves the whole chain works

async function setup(raw: unknown, workFolder: string): Promise<Setup> {
  const o = raw as Options, install = "Run `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh` in Terminal, then restart the app.";
  mkdirSync(workFolder, { recursive: true });
  const version = async (command: string) => (await start(command, ["--version"], { cwd: workFolder, env: environment(), seconds: 30 })).stdout.trim();
  const [rustc, cargo] = await Promise.all([version("rustc"), version("cargo")]);
  const number = /(\d+)\.(\d+)\.\d+\S*/.exec(rustc), [major, minor] = oldest[o.edition];
  const recent = !!number && (+number[1] > major || (+number[1] === major && +number[2] >= minor));
  const tools: Tool[] = [
    { name: "Rust compiler", ok: recent, found: rustc || undefined, needed: `${major}.${minor} or newer`, fix: recent ? undefined : rustc ? "Run `rustup update stable` in Terminal, then restart the app." : install },
    { name: "Cargo", ok: !!cargo, found: cargo || undefined, needed: "any version that comes with Rust", fix: cargo ? undefined : install },
  ];
  if (recent && cargo) {
    if (trial?.version !== rustc || !trial.ok) {
      const r = await runner.run({ slot: "setup", files: [{ path: "src/main.rs", content: 'fn main() {\n    println!("ready");\n}\n' }] }, o, workFolder);
      trial = { version: rustc, ok: r.state === "ok" && r.stdout.trim() === "ready", detail: r.problem ? `${r.problem.title}. ${r.problem.detail}` : `The test program ended with: ${r.state}.` };
    }
    tools.push({ name: "Test program", ok: trial.ok, found: trial.ok ? "built and ran" : undefined, needed: "a small program that builds and runs", fix: trial.ok ? undefined : trial.detail });
  }
  return { ok: tools.every(t => t.ok), version: number?.[0] ?? "", tools };
}

const runner: Runner = {
  id: "rust",
  options,
  setup,
  run: (job, o, folder) => inTurn(job.slot ?? "main", () => runJob(job, o as Options, folder)),
  test: (job, o, folder) => inTurn(job.slot ?? "main", () => testJob(job, o as Options, folder)),
  projectFiles: (name, o) => [{ path: "Cargo.toml", content: manifest(packageName(name), o as Options) }, { path: ".gitignore", content: "target/\n" }],
  sceneRules: { memory: memoryRules },
  diagramRules: { loans: loanRules },
  evidence: { loans: loanEvidence },
};
export default runner;
