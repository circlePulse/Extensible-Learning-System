// What exercises and projects have in common: putting files together, and turning a run into a verdict.
import { differences, errorCodes, partsAt, sameText } from "./outcome.ts";
import type { Outcome } from "./schema.ts";
import type { Apart, BoundRunner, CheckContext, CodeFile, Diagnostic, Problem, RunReport, SourceFile, TestReport, TrialReport, Trials, Version, WatchReport } from "./types.ts";

export type Solution = { title: string; tradeoff?: string; files: SourceFile[] };
export type Reject = { title: string; why: string; caughtBy?: string; files: SourceFile[] };

export type OwnTests = { path: string; versions: { title: string; right: boolean; why: string; files: CodeFile[] }[] };
export type StyleRules = { rules?: string[]; formatted?: true };

export type Verdict = {
  passed: boolean;
  problem: boolean; // the app failed, so nothing was judged
  tests?: TestReport;
  run?: RunReport;
  own?: TrialReport; // how the learner's own tests did
  watched?: WatchReport; // only looked at when the rest is right
  style?: { advice: Diagnostic[]; untidy: string[]; skipped: { path: string; by: string }[]; unknown: string[]; unjudged?: true; problem?: Problem }; // only looked at when the rest is right
  differences: string[];
  apart?: Apart; // it ran well, but printed something else
};

// Later files replace earlier ones with the same path.
export const merge = (...sets: CodeFile[][]): CodeFile[] => [...new Map(sets.flat().map(f => [f.path, { path: f.path, content: f.content }])).values()];

// Only files the learner is meant to change are taken from the browser.
export function learnerFiles(starter: SourceFile[], given: CodeFile[], mayAdd: boolean): CodeFile[] {
  const allowed = given.filter(g => { const s = starter.find(f => f.path === g.path); return s ? s.editable : mayAdd; });
  return merge(starter, allowed);
}

const isTest = (path: string) => path.startsWith("tests/");
// The learner's own tests are the file that the task names, what it may share with others in a folder below, and anything
// beside it that is no code. Other code may hold tests for things that only their code has.
const kindOf = (path: string) => /\.[^./]+$/.exec(path)?.[0];
const isOwnTest = (path: string, own: OwnTests) => path === own.path || /^tests\/.+\//.test(path) || (isTest(path) && kindOf(path) !== kindOf(own.path));
export type Task = {
  name?: string; files: CodeFile[]; folder?: string; tests: CodeFile[]; expect?: Outcome; slot?: string;
  own?: OwnTests; // "files" holds the learner's tests, together with the code they are for
  watched?: { tests: CodeFile[]; orders?: number }; // run once more, with a tool that sees hidden mistakes
  style?: StyleRules; editable?: string[]; // whose style counts. All files, if not given
  theirs?: boolean; // the code that the tests are for is the learner's own
  solutions?: CodeFile[][]; // whole answers that are known to be right, for when the tools themselves have changed
};

export async function judge(runner: BoundRunner, o: Task): Promise<Verdict> {
  const job = { name: o.name, files: o.files, folder: o.folder, slot: o.slot };
  const tests = o.tests.length ? await runner.test({ ...job, tests: o.tests }) : undefined;
  const run = o.expect ? await runner.run(job) : undefined;
  const wrong = run && run.state !== "problem" ? differences(o.expect!, run) : [];
  const said = o.expect?.stdout, apart = run?.state === "ok" && said !== undefined && !sameText(said, run.stdout) && !sameText(said, run.stdout.trimEnd()) ? partsAt(said, run.stdout) : undefined;
  const own = o.own && await runner.tryTests({ ...job, folder: undefined, tests: o.files.filter(f => isOwnTest(f.path, o.own!)), versions: versionsOf(o) });
  const problem = [tests?.state, run?.state, own?.state].some(s => s === "problem" || s === "task-at-fault");
  const works = !problem && (!tests || tests.state === "passed") && !wrong.length && (!own || (own.state === "ok" && !misses(own).length));
  const watched = works && o.watched ? await runner.watch({ ...job, ...o.watched }) : undefined, sound = works && (!watched || watched.state === "ok");
  const style = sound && o.style ? await judgeStyle(runner, o) : undefined;
  return {
    passed: sound && (!style || !!style.unjudged || !(style.problem || style.advice.length || style.untidy.length || style.skipped.length)), problem: problem || watched?.state === "problem" || !!style?.problem,
    tests, run, own, watched, style, differences: wrong, apart,
  };
}
const versionsOf = (o: Task): Version[] => [
  { files: o.files.filter(f => !isTest(f.path)), folder: o.folder, right: true, mine: !!o.folder || !!o.theirs },
  ...o.own!.versions.map(v => ({ files: v.files, right: v.right })),
];
// the code compiles by itself, but the tests and the code do not fit together
export const unfit = (v: Verdict) => v.tests?.state === "tests-do-not-fit" || v.own?.state === "only-mine";
// the versions that were judged wrongly, by their place in the list
export const misses = (r: TrialReport) => r.versions.flatMap((v, i) => (v.right ? v.tests.length : !v.caughtBy) ? [i] : []);

// Right and broken versions are counted by themselves, always in the same order.
export const versionName = (r: TrialReport, i: number) => {
  const { right, mine } = r.versions[i], n = r.versions.slice(0, i + 1).filter(v => v.right === right && !v.mine).length;
  if (mine) return "Your own code";
  return right ? `Right version ${n}` : `Broken version ${n}`;
};

async function judgeStyle(runner: BoundRunner, o: Task): Promise<NonNullable<Verdict["style"]>> {
  const mine = (path: string) => !o.editable || o.editable.includes(path);
  const look = async (files: CodeFile[]): Promise<NonNullable<Verdict["style"]>> => {
    // what counts as tidy is for the course to say, so settings of the learner's own don't count
    const formatted = o.style!.formatted ? await runner.format(files.filter(f => mine(f.path) || f.path.endsWith(".toml")), files.map(f => f.path).filter(p => !mine(p))) : undefined;
    const advised = o.style!.rules ? await runner.style({ name: o.name, files, slot: o.slot, rules: o.style!.rules }) : undefined;
    return { advice: advised?.advice.filter(d => d.spans.some(s => s.primary && mine(s.path))) ?? [], unknown: advised?.unknown ?? [], untidy: formatted?.files.map(f => f.path) ?? [], skipped: formatted?.skipped ?? [], problem: formatted?.problem ?? advised?.problem };
  };
  const found = await look(o.files);
  // A newer linter can be stricter about the same rule, or a newer formatter can want something else. Then the
  // answers that were right when the course was made fail as well, and nobody's style is judged.
  if (!found.problem && !found.skipped.length && (found.advice.length || found.untidy.length)) for (const s of o.solutions ?? []) {
    const { advice, untidy } = await look(s);
    if (advice.length || untidy.length) return { ...found, advice: [], untidy: [], unjudged: true };
  }
  return found;
}

export const caughtBy = (v: Verdict, titles: string[] = []): string[] => [
  ...(v.tests?.tests.filter(t => t.state !== "passed").map(t => t.name) ?? []),
  ...[...v.tests?.diagnostics ?? [], ...v.own?.diagnostics ?? []].filter(d => d.level === "error").map(d => d.code ?? `“${d.message}”`),
  ...(v.run ? errorCodes(v.run) : []),
  ...(v.own?.state === "ok" ? misses(v.own).map(i => titles[i] ?? `version ${i + 1}`) : v.own?.state === "no-tests" ? ["no tests"] : v.own?.state === "only-mine" ? ["only mine"] : []),
  ...(v.watched && v.watched.state !== "ok" ? [v.watched.state === "found" ? v.watched.by : `${v.watched.by}: ${v.watched.state}`] : []),
  ...new Set(v.style?.advice.map(d => d.code!) ?? []), ...(v.style?.untidy.length || v.style?.skipped.length ? ["formatted"] : []),
];

export const problemOf = (v: Verdict) => v.tests?.problem ?? v.run?.problem ?? v.own?.problem ?? v.watched?.problem ?? v.style?.problem;

export const describe = (v: Verdict, titles?: string[]): string => {
  if (v.problem) return `${problemOf(v)?.title}: ${problemOf(v)?.detail}`;
  if (v.passed) return "passed";
  return [...v.differences, ...caughtBy(v, titles)].join("; ") || v.tests?.state || "failed";
};

const fewestTrials = 10;
const slowest = 15; // seconds of the slow run. It is stopped after a minute, and a learner's computer may be slower, or busy

// The promise behind every coding task: starters fail, listed solutions pass, listed wrong answers are caught.
export async function checkTask(c: CheckContext, t: { name?: string; label: string; starter: SourceFile[]; tests: CodeFile[]; earlier?: CodeFile[]; expect?: Outcome; own?: OwnTests; watched?: Task["watched"]; style?: StyleRules; solutions: Solution[]; mustReject: Reject[]; trials?: Trials }) {
  const all = [...(t.earlier ?? []), ...t.tests], editable = t.starter.filter(f => f.editable).map(f => f.path), titles = t.own && ["the code that comes with the task", ...t.own.versions.map(v => v.title)];
  const task = (files: CodeFile[], tests = all): Task => ({ name: t.name, files, tests, expect: t.expect, own: t.own, watched: t.watched, style: t.style, editable, theirs: t.starter.some(f => f.editable && !isTest(f.path)) });
  // tests are written for code that works, so in such a task every answer comes with the code of the first solution
  const base = t.own ? merge(t.starter, t.solutions[0].files) : t.starter;
  let hidden = false; // a wrong answer passes all ordinary tests, and only the slow run finds out
  const unreliable = c.runner.testProblems([...t.tests, ...t.watched?.tests ?? []]), unknown = new Set<string>(), alone = new Set<number>(), felt = new Set<string>(); // alone: broken versions that a listed answer misses, while it gets all others right. felt: rules of style that a listed answer breaks, while it keeps the others
  c.expect(!unreliable.length, `${t.label}the tests do not depend on anything that varies`, unreliable.join("; "));
  const start = await judge(c.runner, task(merge(t.starter), t.tests));
  if (start.watched?.state === "found") hidden = true;
  c.expect(!start.passed && !start.problem, `${t.label}the starting code does not pass yet`, describe(start, titles));
  const slow: string[] = [];
  const learnFrom = (v: Verdict, wrong = true) => { if (v.watched?.state === "found") hidden = true; const missed = v.own?.state === "ok" ? misses(v.own) : []; if (missed.length === 1) alone.add(missed[0]); for (const u of v.style?.unknown ?? []) unknown.add(u); if (wrong && v.style && !v.style.unjudged) { const broke = caughtBy({ ...v, tests: undefined, run: undefined, own: undefined }); if (broke.length === 1) felt.add(broke[0]); } };
  for (const s of t.solutions) {
    const answer = task(merge(t.starter, s.files)), v = await judge(c.runner, answer);
    learnFrom(v, false);
    const took = async () => (await judge(c.runner, answer)).watched?.seconds ?? 0; // once more, because this computer may have been busy, or making libraries ready
    if (v.passed && (v.watched?.seconds ?? 0) > slowest && await took() > slowest) slow.push(s.title);
    c.expect(v.passed, `${t.label}correct answer accepted: ${s.title}`, describe(v, titles));
    const warnings = [...(v.tests?.diagnostics ?? []), ...(t.expect?.builds ? v.run?.diagnostics ?? [] : []), ...(v.own?.diagnostics ?? [])].filter(d => d.level === "warning");
    c.expect(!warnings.length, `${t.label}no compiler warnings: ${s.title}`, warnings.map(w => w.message).join("; "));
  }
  for (const r of t.mustReject) {
    const v = await judge(c.runner, task(merge(base, r.files)));
    learnFrom(v);
    const right = !r.caughtBy || caughtBy(v, titles).includes(r.caughtBy);
    c.expect(!v.passed && !v.problem && right, `${t.label}wrong answer rejected: ${r.title}`, right ? describe(v, titles) : `expected ${r.caughtBy} to catch it, but got: ${describe(v, titles)}`);
  }

  // The same, with many more answers. This is where a test that asks for too much or too little shows up.
  const { accept = [], reject = [] } = t.trials ?? {}, place = t.own?.path ?? editable[0];
  const wrongly: Record<"accepted" | "rejected", string[]> = { accepted: [], rejected: [] };
  await c.many([...accept.map(a => ({ ...a, want: true })), ...reject.map(a => ({ ...a, want: false }))], async ({ title, content, files = [], want }, runner) => {
    const v = await judge(runner, task(merge(base, content.trim() || !files.length ? [{ path: place, content }] : [], files)));
    learnFrom(v, !want);
    if (v.problem || v.passed !== want) wrongly[want || v.problem ? "rejected" : "accepted"].push(`${title} (${describe(v, titles)})`);
  });
  c.expect(accept.length >= fewestTrials && reject.length >= fewestTrials, `${t.label}at least ${fewestTrials} more right and ${fewestTrials} more wrong answers are tried`, `there are ${accept.length} and ${reject.length}`);
  c.expect(!wrongly.rejected.length, `${t.label}${accept.length} more right answers accepted`, wrongly.rejected.join("\n"));
  c.expect(!wrongly.accepted.length, `${t.label}${reject.length} more wrong answers rejected`, wrongly.accepted.join("\n"));
  // If two versions did not offer the same, a good test could fit one and not the other, and nobody could tell the learner why.
  const names = t.own && c.runner.offers && [...t.starter.some(f => f.editable && !isTest(f.path)) ? [] : [{ title: "the given code", files: t.starter as CodeFile[] }], ...t.own.versions].map(v => ({ title: v.title, has: new Set(c.runner.offers!(v.files.filter(f => !isTest(f.path)))) }));
  if (names) {
    const all = [...new Set(names.flatMap(n => [...n.has]))], differ = all.filter(x => names.some(n => !n.has.has(x)));
    // only a hint, because two ways of writing the same can look different here
    if (differ.length) c.note(`${t.label}the versions of the code may not offer the same to the tests: ${differ.map(x => `${x} is only in ${names.filter(n => n.has.has(x)).map(n => `“${n.title}”`).join(" and ")}`).join("; ")}`);
  }
  if (t.watched) c.expect(!slow.length, `${t.label}the slow run takes at most ${slowest} seconds`, slow.join(", "));
  if (t.watched) c.expect(hidden, `${t.label}there is a wrong answer that only the slow run finds`, "every wrong answer is caught by the ordinary tests already");
  if (t.style) {
    const never = [...t.style.rules ?? [], ...t.style.formatted ? ["formatted"] : []].filter(r => !felt.has(r));
    c.expect(!never.length, `${t.label}for every rule of style, there is a wrong answer that breaks only that one`, never.join(", "));
  }
  if (t.style?.rules) c.expect(!unknown.size, `${t.label}the linter knows every rule`, [...unknown].join(", "));
  // a version that every wrong answer catches anyway, or misses together with another one, shows nothing by itself
  const never = t.own?.versions.flatMap((v, i) => v.right || alone.has(i + 1) ? [] : [v.title]);
  if (never) c.expect(!never.length, `${t.label}for every broken version, there is a wrong answer that misses only that one`, never.join("; "));
}
