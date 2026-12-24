// Small helpers for writing the answer sheet.
import { caughtBy, misses, unfit, versionName, type Verdict } from "./code-task.ts";
import type { Question } from "./schema.ts";
import type { CodeFile } from "./types.ts";

const flat = (s: string) => s.trim().replace(/\s*\n\s*/g, " ");
const extension = (path: string) => /\.(\w+)$/.exec(path)?.[1] ?? "";

export function codeBlocks(files: CodeFile[]): string {
  return files.map(f => {
    const fence = "`".repeat(Math.max(3, ...[...f.content.matchAll(/`+/g)].map(m => m[0].length + 1)));
    return `${files.length > 1 ? `In \`${f.path}\`:\n\n` : ""}${fence}${extension(f.path)}\n${f.content.trimEnd()}\n${fence}`;
  }).join("\n\n");
}

// a question may carry code, which has to keep its lines
const asked = (ask: string) => { const [first, ...rest] = ask.trim().split("\n\n"); return [`**${flat(first)}**`, ...rest].join("\n\n"); };

export function questionAnswer(q: Question): string {
  if (q.kind === "connect") return `${asked(q.ask)}\n\n${q.pairs.map(([l, r]) => `- ${l} goes to: ${r}`).join("\n")}\n\nWhy: ${flat(q.why)}`;
  const right = q.options.filter(o => o.correct), wrong = q.options.filter(o => !o.correct);
  return `${asked(q.ask)}\n\n${right.map(o => `- Correct: ${flat(o.text)}. *${flat(o.why)}*`).join("\n")}\n${wrong.map(o => `- Wrong: ${flat(o.text)}. *${flat(o.why)}*`).join("\n")}`;
}

export const testName = (name: string) => { const s = name.replaceAll("_", " "); return s[0].toUpperCase() + s.slice(1); };

// The details behind a rejection: what each failed test saw, and what the compiler said. All of it was on the learner's screen.
export function whyItSaysSo(v: Verdict): string {
  const failed = v.tests?.tests.filter(t => t.state !== "passed") ?? [];
  const errors = [...(v.tests?.diagnostics ?? []), ...(v.run?.diagnostics ?? []), ...(v.own?.diagnostics ?? [])].filter(d => d.level === "error").map(d => d.rendered.trimEnd());
  const cut = (s: string) => s.length > 5000 ? `${s.slice(0, 5000)}\n… the rest is left out` : s;
  return [
    ...failed.map(t => [`${testName(t.name)}: ${t.state === "timed-out" ? "too slow" : t.state}`, t.called && `  Called: ${t.called}`, t.expected !== undefined && `  Expected: ${t.expected}\n  Got: ${t.got}`, t.message && `  ${t.message}`].filter(Boolean).join("\n")),
    ...(v.own?.state === "ok" ? v.own.versions.flatMap((r, i) => r.tests.map(t => `${versionName(v.own!, i)}, ${testName(t.name)}: ${t.message ?? t.state}`)) : []),
    ...(v.watched && v.watched.state !== "ok" ? [...v.watched.findings.map(d => d.rendered.trimEnd()), ...v.watched.state === "failed" ? [v.watched.output] : v.watched.state === "too-slow" ? [`${v.watched.by} did not finish in time.`] : v.watched.state === "too-much" ? [`${v.watched.by} stopped it, because it kept asking for more memory or kept printing.`] : []] : []),
    ...v.differences, ...new Set(errors), ...(v.style?.advice.map(d => d.rendered.trimEnd()) ?? []), ...(v.style?.skipped.map(s => `${s.path} tells the formatter to leave some of it alone: ${s.by}`) ?? []),
  ].map(cut).join("\n\n");
}

// Says what the app shows, taken from a real run and not from what the author hoped for.
export function whatTheAppShows(v: Verdict): string {
  const failed = v.tests?.tests.filter(t => t.state !== "passed") ?? [], total = v.tests?.tests.length ?? 0;
  if (v.passed && v.own) return "every right version was accepted and every broken one was caught";
  if (v.passed) return total ? `all ${total} tests pass` : "“Correct”";
  if (failed.length && !unfit(v)) return `${failed.length} of ${total} tests ${failed.length === 1 ? "fails" : "fail"}: ${failed.map(t => `“${testName(t.name)}”`).join(", ")}`;
  if (v.own?.state === "no-tests") return "there are no tests yet";
  if (v.own?.state === "only-mine") return "the tests only fit the learner's own code";
  if (v.own?.state === "ok") return misses(v.own).map(i => `${versionName(v.own!, i)} was ${v.own!.versions[i].right ? "not accepted" : "not caught"}`).join(", ");
  if (v.watched && v.watched.state !== "ok") return `all ${total} tests pass, but ${v.watched.by} ${{ found: "finds a hidden mistake", failed: "sees a test fail", cannot: "can't follow the code", "too-slow": "does not finish in time", "too-much": "stops it, because it uses too much memory", "build-failed": "can't build it", problem: "does not work here" }[v.watched.state]}${v.watched.findings[0] ? `: ${v.watched.findings[0].message}` : ""}`;
  if (v.style) return `it works, but the style is not there yet: ${caughtBy(v).join(", ")}`;
  if (v.differences.length) return `“${v.differences.join(" ").replace(/\.$/, "")}”`;
  if (v.tests?.state === "tests-do-not-fit") return `the code compiles, but the tests cannot use it (${caughtBy(v).join(", ")})`;
  return `it does not compile, with error ${caughtBy(v).join(", ")}`;
}
