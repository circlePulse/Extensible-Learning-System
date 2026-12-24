import { differences, sameText } from "./outcome.ts";
import type { Diagram, Outcome } from "./schema.ts";
import type { BoundRunner, CheckContext, RunReport } from "./types.ts";

// The program that a diagram describes, and what becomes of it. Without anything else it has to build, run and end well.
export type Traced = { path: string; code: string; outcome?: Outcome; notRun?: { because: "never-ends" | "must-not-run"; why: string } };

const said = (r: RunReport) => r.problem?.detail ?? `${r.state} ${r.diagnostics.map(d => d.message).join("; ")}`.trim();

// Confirms what becomes of the program, and gives back the run when there was one.
async function checkProgram(c: CheckContext, t: Traced, label: string): Promise<RunReport | undefined> {
  const files = [{ path: t.path, content: t.code }];
  if (t.notRun) {
    const built = await c.runner.run({ files, buildOnly: true });
    c.expect(built.state === "ok", `${label}the program builds`, said(built));
    if (t.notRun.because === "never-ends" && built.state === "ok") {
      const run = await c.runner.run({ files, seconds: 3 });
      c.expect(run.state === "timed-out", `${label}the program really never ends`, said(run));
      return run;
    }
    return undefined;
  }
  const run = await c.runner.run({ files });
  if (!t.outcome) c.expect(run.state === "ok", `${label}the program builds and runs`, said(run));
  else { const wrong = differences(t.outcome, run); c.expect(!wrong.length, `${label}the program does what the course says`, wrong.join(" ")); }
  return run.state === "build-failed" || run.state === "problem" ? undefined : run;
}

export async function checkDiagram(c: CheckContext, d: Diagram, label: string, shown?: Traced) {
  const program = shown ?? (d.program && { path: d.program.path, code: d.program.content });
  const run = program && await checkProgram(c, program, label === "diagram" ? "" : `${label}: `);
  const broken = c.runner.diagramProblems(d, program?.code);
  c.expect(!broken.length, `${label}: every step follows the language's rules`, broken.join("; "));
  const fate = program?.notRun?.because === "never-ends" ? "never-ends" : program?.notRun || program?.outcome?.builds === false ? "cannot-run" : "ends";
  const found = broken.length ? undefined : await c.runner.evidence(d, program && { path: program.path, content: program.code, fate });
  if (program) {
    const lines = program.code.split("\n"), lost = d.steps.filter(s => s.line && !lines[s.line - 1]?.trim()).map(s => s.line);
    c.expect(!lost.length, `${label}: every step points at a line of code`, `no code on line ${lost.join(", ")}`);
    const printed = d.steps.map(s => s.output ?? ""), last = printed.at(-1)!;
    if (run && (shown || d.steps.some(s => s.output !== undefined))) {
      const sorted = (text: string) => text.trimEnd().split("\n").sort().join("\n");
      const confirmed = found?.prints !== undefined && sameText(sorted(last), sorted(found.prints)), alike = sameText(last, run.stdout) || (confirmed && sameText(sorted(last), sorted(run.stdout)));
      if (!alike && confirmed) c.note(`${label}: the program doesn't print the same every time. The picture shows ${JSON.stringify(last)}, and another run printed ${JSON.stringify(run.stdout)}`);
      c.expect(alike || confirmed, `${label}: the output shown is what the program prints`, `shown ${JSON.stringify(last)}, printed ${JSON.stringify(run.stdout)}`);
      c.expect(printed.every((s, i) => !i || s.startsWith(printed[i - 1])), `${label}: output only ever grows`);
    } else c.expect(printed.every(s => !s), `${label}: a program that does not run shows no output`);
  }
  if (!broken.length) {
    if (found && (found.doubts.length || !found.unsure?.some(u => u.startsWith("the picture")))) c.expect(!found.doubts.length, `${label}: the real tools confirm the picture`, found.doubts.join("; "));
    if (found?.unsure?.length) c.note(`${label}: the real tools could not check ${found.unsure.join(", ")}`);
  }
  if (d.proof) {
    const r = await c.runner.test({ files: [{ path: "src/lib.rs", content: "" }], tests: [d.proof] });
    c.expect(r.state === "passed", `${label}: the proof program confirms it`, r.problem?.detail ?? (r.diagnostics.map(x => x.message).join("; ") || r.tests.filter(t => t.state !== "passed").map(t => `${t.name}: ${t.message ?? `got ${t.got}, expected ${t.expected}`}`).join("; ")));
  }
}

// ---- shared by every unit that shows a program next to a diagram
export const viewDiagram = (d: Diagram, runner: BoundRunner, code?: string) => ({ kind: d.kind, chart: d.chart, steps: d.steps, waiting: code === undefined ? undefined : runner.waiting(d, code)?.map(s => s.map(({ line, name }) => ({ line, name }))) });
export const viewProgram = (t: Traced) => ({ code: t.code, refused: t.outcome && !t.outcome.builds ? { code: t.outcome.errorCode } : undefined, crashes: t.outcome?.crashes || undefined, notRun: t.notRun });
// what the compiler really says about a program that is refused
export const refusal = (runner: BoundRunner, t: Traced) => runner.run({ files: [{ path: t.path, content: t.code }], buildOnly: true });
