import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { run as start } from "../../engine/process.ts";
import type { CodeFile, Diagnostic, Job, Needs, Problem, Runner, RunReport, Setup, TestCase, TestReport, Tool } from "../../engine/types.ts";
import { build, inTurn, manifest, outside, packageName, prepare, tryOut, writeChecks, type Built, type Slot } from "./cargo.ts";
import { byChance, listTests, pool, runCase, testRuns, type Case } from "./cases.ts";
import { environment, forRunning, megabytes, options, type Options } from "./environment.ts";
import { entry, lock, makeReady, stateOf } from "./libraries.ts";
import { loanEvidence } from "./loan-probe.ts";
import { loanRules } from "./loan-rules.ts";
import { memoryEvidence } from "./memory-evidence.ts";
import { memoryRules } from "./memory-rules.ts";
import { format, style } from "./tools.ts";
import { flowEvidence } from "./flow-evidence.ts";
import { timelineEvidence } from "./watch.ts";
import { expand } from "./expand.ts";
import { waiting } from "./waiting.ts";
import * as miri from "./miri.ts";
import { offers } from "./offers.ts";
import { flowLines, timelineLines } from "./step-lines.ts";
import { inGroups, notThere, saysMissing, without } from "./test-groups.ts";
import { tryTests } from "./trial-tests.ts";

const oldest: Record<Options["edition"], [number, number]> = { "2021": [1, 80], "2024": [1, 85] }; // track.rs needs 1.80
const live = { seconds: 60, limit: 1024 * 1024 }; // how long a program may work, and how much it may print, while somebody uses it
const panicked = 101; // the exit code of a program that panicked

async function runJob(job: Job, o: Options, workFolder: string): Promise<RunReport> {
  const slot = await prepare(job, o, workFolder), nothing = { diagnostics: [], stdout: "", stderr: "" };
  if ("problem" in slot) return { ...nothing, state: "problem", problem: slot.problem };
  const { folder } = slot, built = await build(["build"], folder, slot, o, workFolder, job);
  const report = { ...nothing, diagnostics: built.diagnostics };
  if (job.signal?.aborted) return { ...report, state: "stopped" };
  if (built.problem) return { ...report, state: "problem", problem: built.problem };
  if (!built.ok) return { ...report, state: "build-failed" };
  const all = built.programs.filter(p => p.kind === "bin"), program = all.find(p => p.source.endsWith(join("package", "src", "main.rs"))) ?? all[0];
  if (!program || job.buildOnly) return { ...report, state: "ok" }; // a library has nothing to run; building it is the result
  const once = () => start(program.path, job.args ?? [], { cwd: folder, env: forRunning(slot.name, folder), seconds: job.seconds ?? 10, megabytes, stdin: job.stdin, signal: job.signal, onOutput: job.onOutput, onStart: job.onStart, ...job.onStart ? live : {} });
  let done = await once();
  if (outside(done) && !job.onOutput) done = await once();
  const problem = outside(done), result = { ...report, stdout: done.stdout, stderr: done.stderr, exitCode: done.code ?? undefined, seconds: done.seconds };
  if (problem) return { ...result, state: "problem", problem };
  if (done.end !== "exited") return { ...result, state: done.end as "timed-out" };
  return done.code === 0 ? { ...result, state: "ok" } : { ...result, state: "crashed", ...done.code !== null && done.code !== panicked ? { exited: true } : {} };
}

async function testJob(job: Job & { tests: CodeFile[] }, o: Options, workFolder: string): Promise<TestReport> {
  const slot = await prepare(job, o, workFolder);
  if ("problem" in slot) return { diagnostics: [], tests: [], state: "problem", problem: slot.problem };
  writeChecks(slot, job.tests, o);
  const program = job.tests.some(t => t.content.includes(programVariable(slot.name))) ? await buildProgram(slot, o, workFolder, job) : undefined;
  if (program && "report" in program) return program.report;
  const namesIn = (tests: CodeFile[]) => tests.flatMap(t => /^tests\/([^/]+)\.rs$/.exec(t.path)?.[1] ?? []);
  const buildAll = (tests: CodeFile[]) => build(["test", "--no-run", ...namesIn(tests).flatMap(n => ["--test", n])], slot.root, slot, o, workFolder, { ...job, env: program && { [programVariable(slot.name)]: program.path } });
  let built = await buildAll(job.tests), names = namesIn(job.tests);
  // the library is built for the program and again for the tests, so its warnings come twice
  const said = new Set(built.diagnostics.map(d => d.rendered)), report: TestReport = { diagnostics: [...built.diagnostics, ...program?.warnings.filter(d => !said.has(d.rendered)) ?? []], tests: [], state: "tests-do-not-fit" };
  if (built.problem) return { ...report, state: "problem", problem: built.problem };
  const rest = built.brokenTests ? await withoutMissing(built, job.tests, slot, o, buildAll) : undefined;
  if (rest) { built = rest.built; names = namesIn(rest.files); report.diagnostics = rest.diagnostics; }
  if (!built.ok) return { ...report, state: built.brokenTests ? "tests-do-not-fit" : "build-failed" };

  const cases: Case[] = [];
  for (const n of names) {
    const program = built.programs.find(p => p.kind === "test" && p.name === n);
    if (!program) return { ...report, state: "problem", problem: { title: "The tests did not build", detail: `Cargo gave no program for tests/${n}.rs.` } };
    const found = await listTests(program.path, `tests/${n}.rs`, slot, slot.folder);
    if (!found.cases.length) return { ...report, state: "problem", problem: outside(found.listed) ?? { title: "The tests could not be listed", detail: `tests/${n}.rs contains no tests, or could not be started.` } };
    cases.push(...found.cases);
  }
  const done = await runAll(cases, testRuns, slot, job, !!program);
  if (done.problem) return { ...report, ...done };
  return { ...report, ...inGroups(job.tests, slot.name, done.tests, rest?.missing), state: rest ? "tests-do-not-fit" : done.state };
}

// The tests are a package of their own, so cargo does not tell them where the learner's program is. A test that wants to
// start it says env!("CARGO_BIN_EXE_exercise"), as it would in the learner's package, and gets the path from here.
const programVariable = (name: string) => `CARGO_BIN_EXE_${name}`;
async function buildProgram(slot: Slot, o: Options, workFolder: string, job: Job): Promise<{ path: string; warnings: Diagnostic[] } | { report: TestReport }> {
  const built = await build(["build"], slot.folder, slot, o, workFolder, job), report = { diagnostics: built.diagnostics, tests: [] };
  if (built.problem) return { report: { ...report, state: "problem", problem: built.problem } };
  if (!built.ok) return { report: { ...report, state: "build-failed" } };
  const program = built.programs.find(p => p.source.replaceAll("\\", "/").endsWith("/package/src/main.rs")), message = "there is no program to start: `src/main.rs` is missing";
  if (!program) return { report: { ...report, state: "build-failed", diagnostics: [...built.diagnostics, { level: "error", message, rendered: `error: ${message}`, spans: [] }] } };
  return { path: program.path, warnings: built.diagnostics };
}

// A function that is not there yet stops the tests of all the others from building. So its tests are left out and the
// rest is built again. The answer still counts as wrong, and the message about the missing function stays. A build
// stops at the first file that goes wrong, so another one can turn up every time. Nothing, if that doesn't help.
async function withoutMissing(first: Built, tests: CodeFile[], slot: Slot, o: Options, buildAll: (tests: CodeFile[]) => Promise<Built>) {
  const names = new Set<string>(), diagnostics = first.diagnostics.filter(d => d.level === "warning" || saysMissing(d)); // the missing function may have led to other messages
  for (let built = first; ;) {
    const more = built.brokenTests ? notThere(built.diagnostics, slot.name).filter(n => !names.has(n)) : [];
    for (const n of more) names.add(n);
    const left = more.length ? without(tests, slot.name, [...names]) : undefined;
    if (!left) return;
    writeChecks(slot, left.files, o);
    built = await buildAll(left.files);
    if (built.ok) return { built, diagnostics, ...left };
    diagnostics.push(...built.diagnostics.filter(saysMissing));
  }
}

// "family": the tests start the learner's program, so its work counts as theirs
async function runAll(cases: Case[], times: number, slot: Slot, job: Job, family = false): Promise<Pick<TestReport, "state" | "tests" | "problem">> {
  const tests: TestCase[] = new Array(cases.length);
  let problem: Problem | undefined;
  await pool(cases, async (c, i) => {
    let result: Omit<TestCase, "file" | "name"> | undefined;
    for (let n = 0; n < times && !problem && (!result || result.state === "passed"); n++) {
      const now = await runCase(c, slot, slot.folder, { ...job, own: times === 1, family });
      problem ??= now.problem;
      result = !result || now.result.state === "passed" ? now.result : { ...now.result, message: `${now.result.message ? `${now.result.message}\n\n` : ""}${byChance("the answer")}` };
    }
    if (result) tests[i] = { file: c.file, name: c.name, ...result };
  });
  if (problem) return { tests: [], state: "problem", problem };
  return { tests, state: tests.every(r => r.state === "passed") ? "passed" : "failed" };
}

// The tests that come with the package itself, as "cargo test" would find them. They run once, as they do there.
async function ownTests(job: Job, o: Options, workFolder: string): Promise<TestReport> {
  const slot = await prepare(job, o, workFolder);
  if ("problem" in slot) return { diagnostics: [], tests: [], state: "problem", problem: slot.problem };
  const built = await build(["test", "--no-run"], slot.folder, slot, o, workFolder, { ...job, testWarnings: true }), report = { diagnostics: built.diagnostics, tests: [] as TestCase[] };
  if (built.problem) return { ...report, state: "problem", problem: built.problem };
  if (!built.ok) return { ...report, state: "build-failed" };
  const cases: Case[] = [];
  for (const p of built.programs) {
    const file = p.source.replaceAll("\\", "/").split("/package/").at(-1)!, found = await listTests(p.path, file, slot, slot.folder);
    if (outside(found.listed)) return { ...report, state: "problem", problem: outside(found.listed) };
    cases.push(...found.cases);
  }
  return { ...report, ...await runAll(cases, 1, slot, job) };
}

let trial: { version: string; ok: boolean; detail: string } | undefined; // building one tiny program proves the whole chain works

async function setup(raw: unknown, workFolder: string, needs: Needs = {}): Promise<Setup> {
  const o = raw as Options, install = "Run `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh` in Terminal, then restart the app.";
  mkdirSync(workFolder, { recursive: true });
  const version = async (command: string) => (await start(command, ["--version"], { cwd: workFolder, env: environment(), seconds: 30 })).stdout.trim();
  const [rustc, cargo, rustfmt, clippy] = await Promise.all([version("rustc"), version("cargo"), needs.format ? version("rustfmt") : "", needs.style ? version("cargo-clippy") : ""]);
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
  const extra = (name: string, found: string, part: string) => tools.push({ name, ok: !!found, found: found || undefined, needed: "the one that comes with Rust", some: true, fix: found ? undefined : `Run \`rustup component add ${part}\` in Terminal, then reload this page.` });
  if (needs.format) extra("Formatter", rustfmt, "rustfmt");
  if (needs.style) extra("Linter", clippy, "clippy");
  if (needs.watch) {
    // getting ready takes half a minute the first time. This page does not wait for it, but asks again
    const found = await miri.version(), late = found ? await Promise.race([miri.ready().then(p => p ?? "ready" as const), new Promise<undefined>(r => setTimeout(r, 300))]) : undefined;
    tools.push({ name: "Miri", ok: late === "ready", found: late === "ready" ? found : undefined, needed: "an extra install, to look for hidden mistakes", some: true, optional: true, busy: !!found && !late, fix: !found ? miri.install : late && late !== "ready" ? `${late.title}. ${late.detail}` : undefined });
  }
  if (needs.libraries && recent && cargo) {
    const l = needs.libraries, names = Object.keys(l.list), before = await stateOf(l);
    // Fetching and building can take a minute. This page does not wait for it, but asks again.
    const now = before ?? await Promise.race([makeReady(l), new Promise<undefined>(r => setTimeout(r, 300))]) ?? undefined;
    tools.push({ name: names.length === 1 ? "Library" : "Libraries", ok: !!now?.ok, found: now?.ok ? names.join(", ") : undefined, needed: names.join(", "), some: true, busy: !now, fix: now && !now.ok ? `${now.problem.title}. ${now.problem.detail}` : undefined });
  }
  return { ok: tools.every(t => t.ok || t.some), version: number?.[0] ?? "", tools };
}

// What a test may not depend on, because a correct answer could fail it on another day or another computer.
const unreliable: [RegExp, string][] = [
  [/\bas_(mut_)?ptr\b|\bptr::|\baddr_of|\{[^{}]*:p\}|\bas \*(const|mut)\b/, "compares memory addresses, which change when a value grows and are used again after it is freed. Use track::follow"],
  [/\bcapacity\(\)/, "depends on spare memory, which a correct answer may add or give back"],
  [/\b(Instant|SystemTime)\b/, "depends on the clock"],
];
const testProblems = (tests: CodeFile[]) => tests.flatMap(t => unreliable.flatMap(([found, why]) => found.test(t.content) ? [`${t.path} ${why}`] : []));

const queued = <J extends Job, R>(work: (job: J, o: Options, folder: string) => Promise<R>) => (job: J, o: unknown, folder: string) => inTurn(join(folder, job.slot ?? "main"), () => work(job, o as Options, folder));

const runner: Runner = {
  id: "rust",
  options,
  setup,
  run: queued(runJob),
  test: queued(testJob),
  ownTests: queued(ownTests),
  tryTests: queued(tryTests),
  format: (files, o, folder, trusted) => format(files, o as Options, folder, trusted),
  style: queued(style),
  watch: queued(miri.watch),
  watchMissing: miri.missing,
  expand: queued(expand),
  libraries: { entry, lock, lockFile: "Cargo.lock", ready: async l => { const r = await makeReady(l); return r.ok ? undefined : r.problem; } },
  projectFiles: (name, o, l) => [{ path: "Cargo.toml", content: manifest(packageName(name), o as Options, l) }, { path: ".gitignore", content: "target/\n" }, ...l ? [{ path: "Cargo.lock", content: l.lock }] : []],
  testProblems,
  offers,
  sceneRules: { memory: memoryRules },
  diagramRules: { loans: loanRules, timeline: timelineLines, flow: flowLines },
  waiting: { memory: waiting },
  evidence: {
    loans: { ask: async (d, code, tools) => ({ doubts: await loanEvidence(d, code, tools.compile) }) },
    memory: { ask: memoryEvidence, optional: true, runs: true },
    timeline: { ask: timelineEvidence, optional: true, runs: true },
    flow: { ask: flowEvidence, optional: true, runs: true },
  },
};
export default runner;
