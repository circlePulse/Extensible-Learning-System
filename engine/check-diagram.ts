import { sameText } from "./outcome.ts";
import type { Diagram } from "./schema.ts";
import type { CheckContext, RunReport } from "./types.ts";

export async function checkDiagram(c: CheckContext, d: Diagram, label: string, code?: string, run?: RunReport) {
  const broken = c.runner.sceneProblems(d.kind, d.steps.map(s => s.scene));
  c.expect(!broken.length, `${label}: every step follows the language's rules`, broken.join("; "));
  if (code !== undefined) {
    const lines = code.split("\n"), lost = d.steps.filter(s => s.line && !lines[s.line - 1]?.trim()).map(s => s.line);
    c.expect(!lost.length, `${label}: every step points at a line of code`, `no code on line ${lost.join(", ")}`);
  }
  if (run) {
    const shown = d.steps.map(s => s.output ?? ""), last = shown.at(-1)!;
    c.expect(sameText(last, run.stdout), `${label}: the output shown is what the program prints`, `shown ${JSON.stringify(last)}, printed ${JSON.stringify(run.stdout)}`);
    c.expect(shown.every((s, i) => !i || s.startsWith(shown[i - 1])), `${label}: output only ever grows`);
  }
  if (d.proof) {
    const r = await c.runner.test({ files: [{ path: "src/lib.rs", content: "" }], tests: [d.proof] });
    c.expect(r.state === "passed", `${label}: the proof program confirms it`, r.problem?.detail ?? (r.diagnostics.map(x => x.message).join("; ") || r.tests.filter(t => t.state !== "passed").map(t => `${t.name}: ${t.message ?? `got ${t.got}, expected ${t.expected}`}`).join("; ")));
  }
}
