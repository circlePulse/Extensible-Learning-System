// The buttons beside a piece of code: run its own tests, tidy it up, or ask the linter. None of them judges an answer.
import { z } from "zod";
import { tool } from "./schema.ts";
import type { BoundRunner, CodeFile, FormatReport, StyleReport, TestReport } from "./types.ts";

export type Tool = z.infer<typeof tool>;
export type Note = { code: string; note: string };
export type Help = { tool: "test"; tests: TestReport; notes: Note[] } | { tool: "format"; format: FormatReport; notes: Note[] } | { tool: "style"; style: StyleReport; notes: Note[] };

export const notesFor = (diagnostics: { code?: string }[], notes: Record<string, string>): Note[] =>
  [...new Set(diagnostics.flatMap(d => d.code ?? []))].filter(code => notes[code]).map(code => ({ code, note: notes[code] }));

// "editable" is what the formatter may change
export async function assist(runner: BoundRunner, tool: Tool, o: { name?: string; files: CodeFile[]; folder?: string; editable: CodeFile[] }, notes: Record<string, string>): Promise<Help> {
  const { editable, ...job } = o;
  if (tool === "format") return { tool, format: await runner.format(editable), notes: [] };
  if (tool === "style") { const style = await runner.style(job); return { tool, style, notes: notesFor(style.diagnostics, notes) }; }
  const tests = await runner.ownTests(job);
  return { tool, tests, notes: notesFor(tests.diagnostics.filter(d => d.level === "error"), notes) };
}

// which tools of this computer a set of buttons needs
export const toolsOf = (tools: Tool[] = []) => tools.flatMap(t => t === "test" ? [] : [t]);

// what a learner may type after the name of a program
export const args = z.array(z.string().max(2000).refine(a => !a.includes("\0"), "can't be passed to a program")).max(100);
export const filesGiven = (path: z.ZodType<string>) => z.array(z.strictObject({ path, content: z.string().max(200_000) })).max(50);
