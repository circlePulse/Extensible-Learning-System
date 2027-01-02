// A picture of loans can have one of memory below it. This one has to be as true as a memory diagram of its own.
import type { Chart, Scene } from "../../diagrams/loans/diagram.ts";
import type { Evidence } from "../../engine/types.ts";
import { loanEvidence } from "./loan-probe.ts";
import { loanRules } from "./loan-rules.ts";
import { memoryEvidence } from "./memory-evidence.ts";
import { memoryRules } from "./memory-rules.ts";

type Step = { line?: number; output?: string; scene: Scene };
type Loans = { chart: Chart; steps?: Step[]; leavesOut?: string[] };
const below = (d: Loans) => (d.steps ?? []).flatMap(s => s.scene?.memory ? [{ line: s.line, output: s.output, scene: s.scene.memory }] : []);

export const loansRules = (d: Loans, code?: string) => [...loanRules(d, code), ...memoryRules(below(d).map(s => s.scene)).map(w => `memory, ${w}`)];

export async function loansEvidence(d: Loans, code: string, tools: Parameters<typeof memoryEvidence>[2]): Promise<Evidence> {
  const doubts = await loanEvidence(d, code, tools.compile), steps = below(d);
  if (!steps.length) return { doubts };
  // a program that the compiler refuses never runs, so nobody can look into its memory
  if (d.chart.clashes.length) return { doubts, unsure: ["the memory below the program, because the compiler refuses it"] };
  const found = await memoryEvidence({ steps, leavesOut: d.leavesOut }, code, tools);
  return { ...found, doubts: [...doubts, ...found.doubts.map(w => `memory, ${w}`)], unsure: found.unsure?.map(u => u.replace(/^the picture/, "the memory below the program")) };
}
