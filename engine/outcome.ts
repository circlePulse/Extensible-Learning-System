import type { Outcome } from "./schema.ts";
import type { Apart, RunReport } from "./types.ts";

// Spaces at the end of a line cannot be seen, and neither can a missing last line end. An extra empty line can.
const tidy = (s: string) => s.split("\n").map(l => l.trimEnd()).join("\n").replace(/\n$/, "");
export const sameText = (a: string, b: string) => tidy(a) === tidy(b);
// Where two texts part, for a screen that shows both
export function partsAt(want: string, got: string): Apart {
  const a = tidy(want).split("\n"), b = tidy(got).split("\n"), at = a.findIndex((l, i) => l !== b[i]);
  return { want: a.join("\n"), line: (at < 0 ? a.length : at) + 1 };
}
export const errorCodes = (r: RunReport) => [...new Set(r.diagnostics.filter(d => d.level === "error").map(d => d.code ?? `“${d.message}”`))];

const states: Record<RunReport["state"], string> = {
  "ok": "it ran", "build-failed": "it did not compile", "crashed": "it crashed", "timed-out": "it did not finish in time",
  "too-much-output": "it printed without stopping", "too-much-memory": "it kept asking for more memory", "stopped": "it was stopped", "problem": "the app could not run it",
};
const should = { "ok": "run to its end", "build-failed": "be refused by the compiler", "crashed": "crash" };
// the usual case, of a program that should simply work
const notYet: Partial<Record<RunReport["state"], string>> = { "build-failed": "It does not compile yet.", "crashed": "It compiles, but then it crashes.", "timed-out": "It compiles, but it does not finish in time." };

// Compares what really happened with what the course promised. Returns every difference.
export function differences(want: Outcome, got: RunReport): string[] {
  if (got.state === "problem") return [`${got.problem?.title}: ${got.problem?.detail}`];
  const said = got.exited ? `it ended with exit code ${got.exitCode}` : states[got.state];
  if (want.exitCode !== undefined && !(got.exited && got.exitCode === want.exitCode)) return [`It should end with exit code ${want.exitCode}, but ${said}${got.state === "build-failed" ? ` (${errorCodes(got).join(", ")})` : ""}.`];
  const wanted = !want.builds ? "build-failed" : want.crashes || want.exitCode ? "crashed" : "ok";
  if (got.state !== wanted) return [wanted === "ok" && !got.exited && got.state in notYet ? notYet[got.state]! : `It should ${should[wanted]}, but ${said}${got.state === "build-failed" ? ` (${errorCodes(got).join(", ")})` : ""}.`];
  const wrong: string[] = [];
  if (want.errorCode) {
    const codes = errorCodes(got);
    if (!codes.includes(want.errorCode)) wrong.push(`Expected error ${want.errorCode}, but the compiler reported ${codes.join(", ")}.`);
    else if (codes.length > 1) wrong.push(`${want.errorCode} is there, but so is another error: ${codes.filter(c => c !== want.errorCode).join(", ")}.`);
  }
  if (want.stdout !== undefined && !sameText(want.stdout, got.stdout) && sameText(want.stdout, got.stdout.trimEnd())) wrong.push("It prints the right text, but there is an empty line too many at the end.");
  else if (want.stdout !== undefined && !sameText(want.stdout, got.stdout)) wrong.push(`Expected it to print ${JSON.stringify(tidy(want.stdout))}, but it printed ${JSON.stringify(tidy(got.stdout))}.`);
  if (want.stdoutAnyOf && !want.stdoutAnyOf.some(s => sameText(s, got.stdout))) wrong.push(`It printed ${JSON.stringify(tidy(got.stdout))}, which is not one of the listed results.`);
  if (want.stderrIncludes && !got.stderr.includes(want.stderrIncludes)) wrong.push(`Its error output did not mention "${want.stderrIncludes}".`);
  return wrong;
}
