import { z } from "zod";
import { checkDiagram } from "../../engine/check-diagram.ts";
import type { Diagram } from "../../engine/schema.ts";
import type { UnitType } from "../../engine/types.ts";

type Trace = { id: string; title: string; intro?: string; path: string; code: string; diagram: Diagram };

const trace: UnitType<Trace> = {
  type: "trace",
  label: "Trace",
  shape: k => k.z.strictObject({ ...k.base, type: k.z.literal("trace"), intro: k.md.optional(), path: k.z.string().default("src/main.rs"), code: k.z.string(), diagram: k.diagram }),
  view: u => ({ intro: u.intro, code: u.code, diagram: { kind: u.diagram.kind, steps: u.diagram.steps } }),
  actions: {
    reach: {
      input: z.strictObject({ step: z.number().int().min(0) }),
      run: async (_, { step }) => ({ result: {}, record: { step } }),
    },
  },
  finished: (u, attempts) => attempts.some(a => a.action === "reach" && a.data.step === u.diagram.steps.length - 1),
  async check(u, c) {
    const run = await c.runner.run({ files: [{ path: u.path, content: u.code }] });
    c.expect(run.state === "ok", "the program builds and runs", run.problem?.detail ?? `${run.state} ${run.diagnostics.map(d => d.message).join("; ")}`);
    await checkDiagram(c, u.diagram, "diagram", u.code, run);
  },
  answers: async u => {
    const last = u.diagram.steps.at(-1)!.output?.trim();
    return `Step to the end with **Next** or **Play**. The unit is finished at step ${u.diagram.steps.length} of ${u.diagram.steps.length}, not before. Then press **Back**: each step should look the same as on the way forward.${last ? `\n\nAt the last step, the program output should read:\n\n\`\`\`text\n${last}\n\`\`\`` : ""}`;
  },
};
export default trace;
