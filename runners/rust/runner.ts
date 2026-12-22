import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { z } from "zod";
import { run as start, type Finished } from "../../engine/process.ts";
import type { CodeFile, Diagnostic, Job, Problem, Runner, RunReport, Setup, TestCase, TestReport, Tool } from "../../engine/types.ts";
import { loanEvidence } from "./loan-probe.ts";
import { loanRules } from "./loan-rules.ts";
import { memoryEvidence } from "./memory-evidence.ts";
import { memoryRules } from "./memory-rules.ts";
import { readTestOutput } from "./test-output.ts";

const options = z.strictObject({
  edition: z.enum(["2021", "2024"]).default("2024"),
});
type Options = z.infer<typeof options>;

const oldest: Record<Options["edition"], [number, number]> = { "2021": [1, 80], "2024": [1, 85] }; // track.rs needs 1.80
const buildSeconds = 180; // a build that takes this long is the app's problem, not the learner's
const testSeconds = 5;
const megabytes = 1024; // a program that needs more is probably in an endless loop
const testRuns = 12; // an answer that is right by chance will not be right every time
const track = { path: "tests/track/mod.rs", content: readFileSync(join(import.meta.dirname, "track.rs"), "utf8") };

// Rust may have been installed after this terminal was opened, so look in the usual places too.
const places = () => [join(homedir(), ".cargo/bin"), "/opt/homebrew/bin", "/usr/local/bin"];
// Settings of this computer that change what the compiler accepts must not decide what is right, so they are left out.
const environment = (more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CARGO|RUST)/.test(name) || /^(CARGO_HOME|RUSTUP_\w+)$/.test(name))),
  PATH: [process.env.PATH, ...places()].filter(Boolean).join(":"),
  RUST_BACKTRACE: "0", ...more,
});
const forBuilding = (target: string) => environment({ CARGO_TERM_COLOR: "never", RUSTFLAGS: "", RUSTDOCFLAGS: "", CARGO_TARGET_DIR: target });
// what cargo gives a program that it runs, and as much stack in a test as "main" has
const forRunning = (name: string, folder: string) => environment({ CARGO_MANIFEST_DIR: folder, CARGO_PKG_NAME: name, CARGO_PKG_VERSION: "0.1.0", RUST_MIN_STACK: String(8 * 1024 * 1024) });

const manifest = (name: string, o: Options) => `[package]
name = "${name}"
version = "0.1.0"
edition = "${o.edition}"

[dependencies]

[workspace]
`;
// The tests are a package of their own, next to the learner's. So nothing in the learner's package can break them:
// not its name, its lint rules, its other programs or its own tests.
const checksManifest = (name: string, learners: string, o: Options) => `[package]
name = "els-checks"
version = "0.0.0"
edition = "${o.edition}"
autobins = false

[lib]
path = "nothing.rs"

[dependencies]
${name} = { path = "package", package = "${learners}" }

[workspace]
exclude = ["package"]
`;

const packageName = (name = "exercise") => name.replaceAll("-", "_");
const nameIn = (folder: string) => /^\[package\][^[]*?^name\s*=\s*["']([^"']+)["']/m.exec(readFileSync(join(folder, "Cargo.toml"), "utf8"))?.[1];
const write = (folder: string, files: CodeFile[]) => { for (const f of files) { mkdirSync(dirname(join(folder, f.path)), { recursive: true }); writeFileSync(join(folder, f.path), f.content); } };

type Slot = { root: string; folder: string; target: string; name: string };

function prepare(job: Job, o: Options, workFolder: string): Slot {
  // Cargo decides what to rebuild from file times, which go wrong when the clock changes. These programs are tiny,
  // so start from nothing each time. That way an old result can never be reused.
  const root = join(workFolder, job.slot ?? "main"), folder = join(root, "package"), name = packageName(job.name);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const from = job.folder;
  if (from) cpSync(from, folder, { recursive: true, dereference: true, filter: path => ![join(from, "target"), join(from, ".git")].includes(path) });
  write(folder, job.files);
  if (!existsSync(join(folder, "Cargo.toml"))) write(folder, [{ path: "Cargo.toml", content: manifest(name, o) }]);
  return { root, folder, target: join(root, "target"), name };
}

// One job at a time per slot, because they share a folder.
const queues = new Map<string, Promise<unknown>>();
function inTurn<T>(slot: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(slot) ?? Promise.resolve()).then(work, work);
  queues.set(slot, next.catch(() => {}));
  return next;
}

type Built = { ok: boolean; diagnostics: Diagnostic[]; brokenTests: boolean; programs: { kind: string; name: string; path: string; source: string }[]; problem?: Problem; doubtful?: string };

// Learners know their files as src/…, wherever the app keeps them.
const inPackage = (text: string) => text.replace(/^package\//, "");
const inPackageAll = (text: string) => text.replace(/^(\s*(?:-->|:::) )package\//gm, "$1");

function readBuild(done: Finished, root: string): Built {
  const diagnostics: Diagnostic[] = [], programs: Built["programs"] = [], seen = new Set<string>();
  let brokenCode = false, brokenTests = false, finished = false, crashed: string | undefined;
  for (const line of done.stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    let m: any;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.reason === "build-finished") finished = true;
    if (m.reason === "compiler-artifact" && m.executable) programs.push({ kind: m.target.kind[0], name: m.target.name, path: m.executable, source: m.target.src_path });
    if (m.reason !== "compiler-message") continue;
    const d = m.message;
    if (d.level === "error: internal compiler error" || /internal compiler error/.test(d.message)) crashed ??= d.message;
    if (!["error", "warning"].includes(d.level) || /^aborting due to|^\d+ warnings? emitted/.test(d.message)) continue;
    const isTest = m.target.kind.includes("test");
    if (d.level !== "warning") isTest ? brokenTests = true : brokenCode = true;
    if (seen.has(d.rendered) || (isTest && d.level === "warning")) continue;
    seen.add(d.rendered);
    diagnostics.push({
      level: d.level, code: d.code?.code, message: d.message, rendered: inPackageAll(d.rendered ?? d.message),
      spans: d.spans.map((s: any) => ({ path: inPackage(s.file_name), line: s.line_start, column: s.column_start, endLine: s.line_end, endColumn: s.column_end, label: s.label ?? undefined, primary: s.is_primary })),
    });
  }
  const errors = diagnostics.filter(d => d.level === "error"), tail = done.stderr.trim().split("\n").slice(-12).join("\n").replaceAll(root + sep, "");
  let problem: Problem | undefined, doubtful: string | undefined;
  if (done.end === "missing") problem = { title: "Rust is not installed", detail: "The app could not find `cargo`. Open Setup to see how to install it." };
  else if (done.end !== "exited") problem = { title: "The Rust compiler did not finish", detail: "This is a problem with the setup, not with your code. Try again, and restart the app if it keeps happening." };
  else if (crashed) problem = { title: "The Rust compiler itself crashed", detail: crashed };
  else if (done.code === 0 && !finished) problem = { title: "Cargo gave an unexpected answer", detail: tail || "It gave no reason." };
  // Every ordinary mistake in the code comes with a place in the code. The rest may be the computer's fault.
  else if (done.code !== 0) doubtful = errors.find(d => !d.spans.length || brokenSetup.has(d.code ?? ""))?.message ?? (!brokenCode && !brokenTests ? tail || "Cargo gave no reason." : undefined);
  return { ok: done.code === 0 && !problem, diagnostics, brokenTests: brokenTests && !brokenCode, programs, problem, doubtful };
}

const brokenSetup = new Set(["E0460", "E0461", "E0462", "E0463", "E0514"]); // a library, such as the standard one, is missing or does not fit
let lastGood = -Infinity; // when a build last succeeded

async function build(command: string[], at: string, slot: Slot, o: Options, workFolder: string, signal?: AbortSignal): Promise<Built> {
  const built = readBuild(await start("cargo", [...command, "--message-format=json", "--quiet"], { cwd: at, env: forBuilding(slot.target), seconds: buildSeconds, signal }), slot.root);
  if (built.ok) lastGood = performance.now();
  if (built.ok || built.problem || signal?.aborted) return built;
  // Is it the code, or the computer? If a tiny program that is known to be good does not build either, it is the computer.
  const recently = performance.now() - lastGood < 60_000;
  if (built.doubtful || !recently) {
    const detail = await inTurn(`${slot.root}-trial`, () => tryOut(o, workFolder, `${relative(workFolder, slot.root)}-trial`));
    if (detail) return { ...built, problem: { title: "Rust does not work on this computer right now", detail } };
  }
  if (built.doubtful && !built.diagnostics.some(d => d.level === "error")) built.diagnostics.push({ level: "error", message: built.doubtful.split("\n")[0].replace(/^error: /, ""), rendered: built.doubtful, spans: [] });
  return built;
}

// Builds and tests a tiny program, with everything that a real check uses. Says what is wrong, or nothing.
async function tryOut(o: Options, workFolder: string, slotName: string): Promise<string | undefined> {
  const job = { slot: slotName, files: [{ path: "src/lib.rs", content: "pub fn pass(text: String) -> String {\n    text\n}\n" }] }, slot = prepare(job, o, workFolder);
  writeChecks(slot, [{ path: "tests/ready.rs", content: 'mod track;\n#[test]\nfn ready() {\n    let text = String::from("ready");\n    let given = track::follow(&text);\n    assert!(given.is(&exercise::pass(text)));\n}\n' }], o);
  const done = await start("cargo", ["test", "--test", "ready", "--message-format=json", "--quiet"], { cwd: slot.root, env: forBuilding(slot.target), seconds: buildSeconds });
  if (done.end === "exited" && done.code === 0) { lastGood = performance.now(); return; }
  const built = readBuild(done, slot.root), errors = built.diagnostics.filter(d => d.level === "error").map(d => d.message);
  const said = built.problem?.detail ?? (errors.join("\n") || built.doubtful || "The app's own test program did not pass.");
  return /\blinker\b|\blinking with\b/.test(said) ? `The system linker failed. On a Mac, running \`xcode-select --install\` usually fixes this.\n\n${said}`
    : /No space left/.test(said) ? `The disk is full.\n\n${said}` : `A small program that is known to be right does not build either.\n\n${said}`;
}

const interrupted = (how: string): Problem => ({ title: "The program was interrupted", detail: `${how} Your code was not judged. Try again. If it keeps happening, close other programs, and check that your code does not keep asking for more memory.` });
const outside = (done: Finished): Problem | undefined =>
  done.end === "missing" ? interrupted("It could not be started.")
  : done.end === "interrupted" ? interrupted(`Something outside the app ended it (${done.signal}).`)
  : done.end === "starved" ? interrupted("The computer was too busy to run it.") : undefined;

async function runJob(job: Job, o: Options, workFolder: string): Promise<RunReport> {
  const slot = prepare(job, o, workFolder), { folder } = slot;
  const built = await build(["build"], folder, slot, o, workFolder, job.signal);
  const report = { diagnostics: built.diagnostics, stdout: "", stderr: "" };
  if (job.signal?.aborted) return { ...report, state: "stopped" };
  if (built.problem) return { ...report, state: "problem", problem: built.problem };
  if (!built.ok) return { ...report, state: "build-failed" };
  const all = built.programs.filter(p => p.kind === "bin"), program = all.find(p => p.source.endsWith(join("package", "src", "main.rs"))) ?? all[0];
  if (!program || job.buildOnly) return { ...report, state: "ok" }; // a library has nothing to run; building it is the result
  const once = () => start(program.path, job.args ?? [], { cwd: folder, env: forRunning(slot.name, folder), seconds: job.seconds ?? 10, megabytes, stdin: job.stdin, signal: job.signal, onOutput: job.onOutput });
  let done = await once();
  if (outside(done) && !job.onOutput) done = await once();
  const problem = outside(done), result = { ...report, stdout: done.stdout, stderr: done.stderr, exitCode: done.code ?? undefined, seconds: done.seconds };
  if (problem) return { ...result, state: "problem", problem };
  return { ...result, state: done.end !== "exited" ? done.end as "timed-out" : done.code === 0 ? "ok" : "crashed" };
}

function writeChecks(slot: Slot, tests: CodeFile[], o: Options) {
  write(slot.root, [{ path: "Cargo.toml", content: checksManifest(slot.name, nameIn(slot.folder) ?? slot.name, o) }, { path: "nothing.rs", content: "" }, track, ...tests]);
}

async function testJob(job: Job & { tests: CodeFile[] }, o: Options, workFolder: string): Promise<TestReport> {
  const slot = prepare(job, o, workFolder);
  writeChecks(slot, job.tests, o);
  const names = job.tests.flatMap(t => /^tests\/([^/]+)\.rs$/.exec(t.path)?.[1] ?? []);
  const built = await build(["test", "--no-run", ...names.flatMap(n => ["--test", n])], slot.root, slot, o, workFolder, job.signal);
  const report = { diagnostics: built.diagnostics, tests: [] as TestCase[] };
  if (built.problem) return { ...report, state: "problem", problem: built.problem };
  if (!built.ok) return { ...report, state: built.brokenTests ? "tests-do-not-fit" : "build-failed" };

  const cases: { program: string; file: string; name: string }[] = [];
  for (const n of names) {
    const program = built.programs.find(p => p.kind === "test" && p.name === n);
    if (!program) return { ...report, state: "problem", problem: { title: "The tests did not build", detail: `Cargo gave no program for tests/${n}.rs.` } };
    const listed = await start(program.path, ["--list", "--format", "terse"], { cwd: slot.folder, env: forRunning(slot.name, slot.folder), seconds: 30 });
    const found = [...listed.stdout.matchAll(/^(.+): test$/gm)].map(m => m[1]);
    if (!found.length) return { ...report, state: "problem", problem: outside(listed) ?? { title: "The tests could not be listed", detail: `tests/${n}.rs contains no tests, or could not be started.` } };
    cases.push(...found.map(name => ({ program: program.path, file: `tests/${n}.rs`, name })));
  }
  // Each test runs on its own, so a crash or an endless loop in one says nothing about the others. And each run gets
  // a fresh copy of the package folder, so files that one run leaves behind cannot change the next.
  const results: TestCase[] = new Array(cases.length);
  let next = 0, runs = 0, problem: Problem | undefined;
  const once = async (c: (typeof cases)[number]) => {
    const cwd = join(slot.root, "runs", String(runs++));
    cpSync(slot.folder, cwd, { recursive: true });
    const done = await start(c.program, ["--exact", c.name], { cwd, env: forRunning(slot.name, cwd), seconds: job.seconds ?? testSeconds, megabytes, signal: job.signal });
    rmSync(cwd, { recursive: true, force: true });
    return done;
  };
  const read = (name: string, done: Finished) => { const r = readTestOutput(name, done); return r.at ? { ...r, at: { ...r.at, path: inPackage(r.at.path) } } : r; };
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let i = next++; i < cases.length && !problem; i = next++) {
      const c = cases[i];
      let result: ReturnType<typeof read> | undefined;
      for (let n = 0; n < testRuns && !problem && (!result || result.state === "passed"); n++) {
        let done = await once(c);
        if (outside(done)) done = await once(c);
        problem ??= outside(done);
        const now = read(c.name, done);
        result = !result || now.state === "passed" ? now : { ...now, message: `${now.message ? `${now.message}\n\n` : ""}This passes on some runs and fails on others, so the answer depends on chance. The order of a HashMap or HashSet, for example, is different on every run.` };
      }
      if (result) results[i] = { file: c.file, name: c.name, ...result };
    }
  }));
  if (problem) return { ...report, state: "problem", problem };
  return { ...report, tests: results, state: results.every(r => r.state === "passed") ? "passed" : "failed" };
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
      const wrong = await inTurn("setup", () => tryOut(o, workFolder, "setup"));
      trial = { version: rustc, ok: !wrong, detail: wrong ?? "" };
    }
    tools.push({ name: "Test program", ok: trial.ok, found: trial.ok ? "built and ran" : undefined, needed: "a small program that builds and runs", fix: trial.ok ? undefined : trial.detail });
  }
  return { ok: tools.every(t => t.ok), version: number?.[0] ?? "", tools };
}

// What a test may not depend on, because a correct answer could fail it on another day or another computer.
const unreliable: [RegExp, string][] = [
  [/\bas_(mut_)?ptr\b|\bptr::|\baddr_of|\{[^{}]*:p\}|\bas \*(const|mut)\b/, "compares memory addresses, which change when a value grows and are used again after it is freed. Use track::follow"],
  [/\bcapacity\(\)/, "depends on spare memory, which a correct answer may add or give back"],
  [/\b(Instant|SystemTime)\b/, "depends on the clock"],
];
const testProblems = (tests: CodeFile[]) => tests.flatMap(t => unreliable.flatMap(([found, why]) => found.test(t.content) ? [`${t.path} ${why}`] : []));

const runner: Runner = {
  id: "rust",
  options,
  setup,
  run: (job, o, folder) => inTurn(job.slot ?? "main", () => runJob(job, o as Options, folder)),
  test: (job, o, folder) => inTurn(job.slot ?? "main", () => testJob(job, o as Options, folder)),
  projectFiles: (name, o) => [{ path: "Cargo.toml", content: manifest(packageName(name), o as Options) }, { path: ".gitignore", content: "target/\n" }],
  testProblems,
  sceneRules: { memory: memoryRules },
  diagramRules: { loans: loanRules },
  evidence: {
    loans: { ask: async (d, code, tools) => ({ doubts: await loanEvidence(d, code, tools.compile) }) },
    memory: { ask: memoryEvidence, optional: true, runs: true },
  },
};
export default runner;
