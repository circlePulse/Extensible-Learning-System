import { z } from "zod";
import { checkDiagram, refusal, viewDiagram, viewProgram, type Traced } from "../../engine/check-diagram.ts";
import type { Diagram } from "../../engine/schema.ts";
import type { UnitType } from "../../engine/types.ts";

type Trace = Traced & { id: string; title: string; intro?: string; diagram: Diagram };

const trace: UnitType<Trace> = {
  type: "trace",
  label: "Trace",
  shape: k => k.z.strictObject({ ...k.base, type: k.z.literal("trace"), intro: k.md.optional(), path: k.z.string().default("src/main.rs"), code: k.z.string(), ...k.traced, diagram: k.diagram })
    .refine(k.oneFate, "give outcome or notRun, not both")
    .refine(u => !(u.diagram as Diagram).program, "the diagram already has the code beside it, so it needs no program of its own"),
  view: (u, { runner }) => ({ intro: u.intro, ...viewProgram(u), diagram: viewDiagram(u.diagram, runner, u.code) }),
  actions: {
    reach: {
      input: z.strictObject({ step: z.number().int().min(0) }),
      run: async (_, { step }) => ({ result: {}, record: { step } }),
    },
    refusal: { input: z.strictObject({}), run: async ({ unit, runner }) => ({ result: await refusal(runner, unit) }) },
  },
  finished: (u, attempts) => attempts.some(a => a.action === "reach" && a.data.step === u.diagram.steps.length - 1),
  async check(u, c) { await checkDiagram(c, u.diagram, "diagram", u); },
  answers: async u => {
    const last = u.diagram.steps.at(-1)!.output?.trim();
    return `${u.outcome?.builds === false ? `The compiler refuses this program${u.outcome.errorCode ? ` with ${u.outcome.errorCode}` : ""}. Press **Show the compiler's message** to see that. ` : ""}Step to the end with **Next** or **Play**. The unit is finished at step ${u.diagram.steps.length} of ${u.diagram.steps.length}, not before. Then press **Back**: each step should look the same as on the way forward.${last ? `\n\nAt the last step, the program output should read:\n\n\`\`\`text\n${last}\n\`\`\`` : ""}`;
  },
};
export default trace;
