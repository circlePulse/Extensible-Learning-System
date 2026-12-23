// The buttons beside a piece of code: run its own tests, tidy it up, ask the linter, look for hidden mistakes, or show
// what its macros become. None of them judges an answer.
import { z } from "zod";
import { tool } from "./schema.ts";
import type { BoundRunner, CodeFile, ExpandReport, FormatReport, StyleReport, TestReport, WatchReport } from "./types.ts";

export type Tool = z.infer<typeof tool>;
export type Help = { tool: "test"; tests: TestReport } | { tool: "format"; format: FormatReport } | { tool: "style"; style: StyleReport }
  | { tool: "watch"; watch: WatchReport } | { tool: "expand"; expand: ExpandReport };

// "editable" is what the formatter may change
export async function assist(runner: BoundRunner, tool: Tool, o: { name?: string; files: CodeFile[]; folder?: string; editable: CodeFile[] }): Promise<Help> {
  const { editable, ...job } = o;
  if (tool === "format") return { tool, format: await runner.format(editable) };
  if (tool === "style") return { tool, style: await runner.style(job) };
  if (tool === "watch") return { tool, watch: await runner.watch(job) };
  if (tool === "expand") return { tool, expand: await runner.expand(job) };
  return { tool, tests: await runner.ownTests(job) };
}

// which tools of this computer a set of buttons needs
export const toolsOf = (tools: Tool[] = []) => tools.flatMap(t => t === "test" ? [] : [t]);

// what a learner may type after the name of a program
export const args = z.array(z.string().max(2000).refine(a => !a.includes("\0"), "can't be passed to a program")).max(100);
export const filesGiven = (path: z.ZodType<string>) => z.array(z.strictObject({ path, content: z.string().max(200_000) })).max(50);
