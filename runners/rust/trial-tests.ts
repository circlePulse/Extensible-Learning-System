// Tries the tests that a learner wrote on several versions of the code. Tests are good when they accept every right
// version and catch every broken one.
//
// All versions are built at once, each as a package of its own with a copy of the tests beside it:
//   versions/1   the code          checks/1   the tests, which use the code as "exercise"
// Numbers are the only names in there, and they change places every time, so nothing tells the tests which version they
// are looking at.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CodeFile, Diagnostic, Job, TestCase, TrialReport, Version } from "../../engine/types.ts";
import { build, checksManifest, clear, lay, nameIn, outside } from "./cargo.ts";
import { write, type Options } from "./environment.ts";
import { byChance, listTests, pool, runCase, testRuns as times, type Case } from "./cases.ts";

export async function tryTests(job: Job & { tests: CodeFile[]; versions: Version[] }, o: Options, workFolder: string): Promise<TrialReport> {
  const report: TrialReport = { state: "ok", diagnostics: [], ignored: [], versions: [] };
  const slot = await clear(job, workFolder);
  if ("problem" in slot) return { ...report, state: "problem", problem: slot.problem };
  const fault = (detail: string): TrialReport => ({ ...report, state: "task-at-fault", problem: { title: "This task has a mistake in it", detail } });
  const numbers = job.versions.map((_, i) => ({ n: i + 1, by: Math.random() })).sort((a, b) => a.by - b.by).map(x => x.n), at = (i: number) => join(slot.root, "versions", String(numbers[i]));
  // what the learner's tests may read, beside the code of any version
  const data = job.files.filter(f => !/^(src\/|Cargo\.(toml|lock)$|build\.rs$)|^tests\/.*\.rs$/.test(f.path));
  write(slot.root, [{ path: "Cargo.toml", content: `[workspace]\nresolver = "2"\nmembers = ["checks/*"]\nexclude = ["versions"]\n` }, ...job.libraries ? [{ path: "Cargo.lock", content: job.libraries.lock }] : []]);
  for (const [i, v] of job.versions.entries()) {
    lay(at(i), { ...v, files: [...data, ...v.files], libraries: job.libraries }, slot.name, o);
    // cargo wants to tell packages with one name apart by their version
    write(at(i), [{ path: "Cargo.toml", content: numbered(readFileSync(join(at(i), "Cargo.toml"), "utf8"), `0.0.${numbers[i]}`) }]);
    const own = checksManifest(slot.name, nameIn(at(i)) ?? slot.name, o, job.libraries).replace('"els-checks"', `"els-checks-${numbers[i]}"`).replace('path = "package"', `path = "../../versions/${numbers[i]}"`).replace('path = "nothing.rs"', 'path = "nothing.rs"\ntest = false\ndoctest = false').replace(/\n\[workspace\][\s\S]*/, "");
    write(join(slot.root, "checks", String(numbers[i])), [...data, { path: "Cargo.toml", content: own }, { path: "nothing.rs", content: "" }, ...job.tests]);
  }
  const built = await build(["build", "--workspace", "--tests", "--keep-going"], slot.root, slot, o, workFolder, { signal: job.signal, testWarnings: true });
  if (built.problem) return { ...report, state: "problem", problem: built.problem };
  const about = (kind: string, i: number) => built.diagnostics.filter((_, n) => built.origins[n].replaceAll("\\", "/").endsWith(`/${kind}/${numbers[i]}/Cargo.toml`)).map(explain), broken = (kind: string, i: number) => about(kind, i).filter(d => d.level === "error");
  const first = job.versions.findIndex(v => v.right);
  report.diagnostics = about("checks", first);
  if (!built.ok) {
    for (const [i, v] of job.versions.entries()) if (broken("versions", i).length) {
      if (v.mine) return { ...report, state: "build-failed", diagnostics: about("versions", i) }; // this one is the learner's own
      return fault(`Version ${i + 1} of the code does not compile: ${broken("versions", i)[0].message}`);
    }
    if (broken("checks", first).length) return { ...report, state: "build-failed" };
    const other = job.versions.findIndex((_, i) => broken("checks", i).length);
    if (other >= 0 && job.versions[first].mine) return { ...report, state: "only-mine", diagnostics: about("checks", other) };
    if (other >= 0) return fault(`Your tests fit one version of the code and not another. Nothing was judged. ${broken("checks", other)[0].message}`);
    return { ...report, state: "build-failed", diagnostics: built.diagnostics };
  }

  const cases: Case[][] = job.versions.map(() => []);
  for (const p of built.programs) {
    const n = Number(/\/checks\/(\d+)\/Cargo\.toml$/.exec(p.manifest.replaceAll("\\", "/"))?.[1]), i = numbers.indexOf(n), file = p.source.replaceAll("\\", "/").split(`/checks/${n}/`).at(-1)!;
    const found = await listTests(p.path, file, slot, at(i));
    if (outside(found.listed)) return { ...report, state: "problem", problem: outside(found.listed) };
    cases[i].push(...found.cases);
    if (i === first) report.ignored.push(...found.ignored);
  }
  if (!cases[first].length) return { ...report, state: "no-tests" };

  report.versions = job.versions.map(v => ({ right: v.right, ...v.mine ? { mine: true } : {}, tests: [] }));
  const without = ["src", "Cargo.toml", "Cargo.lock"].filter(f => existsSync(join(at(first), f)));
  const once = async (c: Case, i: number) => {
    const { result, problem } = await runCase(c, slot, at(i), { ...job, without, own: true });
    if (problem) report.problem ??= problem;
    return result;
  };
  const work = job.versions.flatMap((v, i) => cases[i].map(c => ({ v, i, c })));
  const accept = async (c: Case, i: number, n: number) => {
    for (let k = 0; k < n && !report.problem; k++) {
      const now = await once(c, i);
      if (now.state !== "passed") { report.versions[i].tests.push({ file: c.file, name: c.name, ...now, message: k ? [now.message, byChance("your test")].filter(Boolean).join("\n\n") : now.message } as TestCase); return; }
    }
  };
  await pool(work.filter(w => w.v.right), async ({ c, i }) => accept(c, i, times));
  // Several tests run at a time, so one that needs a certain port or file can find it taken. Before a test counts as
  // refusing a right version, it runs by itself.
  for (const { c, i } of work.filter(w => w.v.right)) {
    const said = report.versions[i], refused = said.tests.find(t => t.file === c.file && t.name === c.name);
    if (!refused) continue;
    said.tests = said.tests.filter(t => t !== refused);
    await accept(c, i, 2 * times);
  }
  // A broken version is caught when one and the same test fails in every run. Being slow, or failing now and then, is not
  // a catch. A test that refuses a right version refuses anything, so it catches nothing. The learner's own code may be
  // wrong itself, and then a test that refuses it is a good one.
  const wrong = new Set(report.versions.filter(v => !v.mine).flatMap(v => v.tests.map(t => `${t.file} ${t.name}`)));
  await pool(work.filter(w => !w.v.right && !wrong.has(`${w.c.file} ${w.c.name}`)), async ({ c, i }) => {
    const said = report.versions[i];
    for (let k = 0; k < times && !said.caughtBy && !report.problem; k++) {
      const { state } = await once(c, i);
      if (state === "failed") { if (k === times - 1) said.caughtBy = c.name; continue; }
      if (state === "timed-out") said.why ??= "A test ran out of time on it. That does not count as catching it.";
      else if (state === "crashed") said.why ??= "It ended the whole program before a test could fail.";
      else if (k) said.why ??= "A test fails on it now and then, but not every time.";
      return;
    }
  });
  // a test that counts its runs would notice when the right versions are over
  if (!report.versions[first].tests.length) for (const { c, i } of work.filter(w => w.i === first)) await accept(c, i, 1);
  for (const v of report.versions) if (v.caughtBy) delete v.why;
  return report.problem ? { ...report, state: "problem" } : report;
}

// Gives the package this version, wherever and however its Cargo.toml says it now
function numbered(toml: string, version: string): string {
  const line = `version = "${version}"`, head = /^[ \t]*\[[ \t]*package[ \t]*\][^\n]*\n?/m.exec(toml);
  if (!head) return `package.${line}\n${toml.replace(/^[ \t]*package[ \t]*\.[ \t]*version\b.*\n?/m, "")}`;
  const from = head.index + head[0].length, length = toml.slice(from).search(/^[ \t]*\[/m), to = length < 0 ? toml.length : from + length;
  return `${toml.slice(0, from).trimEnd()}\n${line}\n${toml.slice(from, to).replace(/^[ \t]*version[ \t]*(\.[ \t]*workspace[ \t]*)?=.*\n?/m, "")}${toml.slice(to)}`;
}
const explain = (d: Diagnostic): Diagnostic => /CARGO_BIN_EXE_/.test(d.message) ? { ...d, message: `${d.message}. Your tests are tried on several versions of the code, and those have no program to start. Test the functions instead` } : d;
