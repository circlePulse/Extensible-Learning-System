import type { z } from "zod";
import type { Diagram, Kit } from "./schema.ts";

export type SourceFile = { path: string; content: string; editable: boolean };
export type CodeFile = { path: string; content: string };
export type Trials = Record<"accept" | "reject", { title: string; content: string }[]>;

// ---- what a runner reports back. "problem" always means the app or the setup is at fault, never the learner.
export type Span = { path: string; line: number; column: number; endLine: number; endColumn: number; label?: string; primary: boolean };
export type Diagnostic = { level: "error" | "warning"; code?: string; message: string; rendered: string; spans: Span[] };
export type Problem = { title: string; detail: string };

export type RunReport = {
  state: "ok" | "build-failed" | "crashed" | "timed-out" | "too-much-output" | "too-much-memory" | "stopped" | "problem";
  diagnostics: Diagnostic[];
  stdout: string;
  stderr: string;
  exitCode?: number;
  seconds?: number;
  problem?: Problem;
};

export type TestCase = {
  file: string;
  name: string;
  state: "passed" | "failed" | "crashed" | "timed-out";
  called?: string; // what the test did, in the learner's language
  expected?: string;
  got?: string;
  message?: string; // when the failure is not a simple comparison
  at?: { path: string; line: number };
  output?: string; // what the learner's code printed during the test
};

export type TestReport = {
  state: "passed" | "failed" | "build-failed" | "tests-do-not-fit" | "problem";
  diagnostics: Diagnostic[];
  tests: TestCase[];
  problem?: Problem;
};

export type Tool = { name: string; ok: boolean; found?: string; needed: string; fix?: string };
export type Setup = { ok: boolean; version: string; tools: Tool[] };

export type Job = {
  name?: string; // package name; defaults to "exercise"
  files: CodeFile[];
  folder?: string; // a project to copy as it is. "files" then replace what is in it
  slot?: string; // jobs in different slots can run side by side
  args?: string[];
  stdin?: string;
  seconds?: number;
  buildOnly?: boolean; // for a program that must not be started
  signal?: AbortSignal;
  onOutput?: (text: string) => void;
};

export interface Runner {
  id: string;
  options: z.ZodType;
  setup(options: unknown, workFolder: string): Promise<Setup>;
  run(job: Job, options: unknown, workFolder: string): Promise<RunReport>;
  test(job: Job & { tests: CodeFile[] }, options: unknown, workFolder: string): Promise<TestReport>;
  // what makes the tests of a course unreliable, such as depending on memory addresses or on the clock
  testProblems?(tests: CodeFile[]): string[];
  // files a learner needs to open a project on its own, outside the app
  projectFiles?(name: string, options: unknown): CodeFile[];
  // rules of the language that a diagram has to obey; returns what is wrong
  sceneRules?: Record<string, (scenes: any[]) => string[]>;
  // the same for a diagram as a whole, together with the program it describes
  diagramRules?: Record<string, (diagram: any, code?: string) => string[]>;
  // Asks the real tools whether a diagram tells the truth about its program. "compile" builds a changed copy without
  // running it, "run" runs one too. optional = a picture of this kind may stand on its own, without a program.
  // runs = this can only be found out by running the program.
  evidence?: Record<string, { ask(diagram: any, code: string, tools: { compile(code: string): Promise<RunReport>; run(code: string): Promise<RunReport> }): Promise<Evidence>; optional?: boolean; runs?: boolean }>;
}
export type Evidence = { doubts: string[]; unsure?: string[] }; // unsure = what could not be compared, which is no reason to turn the diagram down

// ---- diagrams and units plug in here
export interface DiagramKind {
  kind: string;
  scene: z.ZodType;
  chart?: z.ZodType; // what every step has in common, for a picture that is uncovered bit by bit
  problems?(diagram: any): string[]; // mistakes that only show when all steps are seen together
}

export type Attempt = { action: string; data: any; at: string };

export type BoundRunner = {
  setup(): Promise<Setup>;
  run(job: Job): Promise<RunReport>;
  test(job: Job & { tests: CodeFile[] }): Promise<TestReport>;
  projectFiles(name: string): CodeFile[];
  diagramProblems(diagram: Diagram, code?: string): string[];
  evidence(diagram: Diagram, program?: CodeFile & { fate?: "ends" | "never-ends" | "cannot-run" }): Promise<Evidence | undefined>; // nothing when this language can't confirm this kind of diagram
  testProblems(tests: CodeFile[]): string[];
};

export type ActionContext<U> = {
  unit: U;
  attempts: Attempt[];
  runner: BoundRunner;
  projectFolder: string; // a real folder the learner owns; only created when a unit writes to it
  errorNotes: Record<string, string>;
};

export type Action<U> = {
  input: z.ZodType;
  // "record" is saved as an attempt. Leave it out when nothing about the learner was judged.
  run(context: ActionContext<U>, input: any): Promise<{ result: unknown; record?: unknown }>;
};

export type CheckContext = {
  runner: BoundRunner;
  many<T>(items: T[], each: (item: T, runner: BoundRunner) => Promise<void>): Promise<void>; // for long lists: several at a time, each with the runner it is given
  expect(ok: boolean, what: string, detail?: string): void;
  note(what: string): void; // something the author should know, although nothing is wrong
};

export interface UnitType<U = any> {
  type: string;
  label: string;
  shape(kit: Kit): z.ZodType;
  view(unit: U, context: ActionContext<U>): Promise<unknown> | unknown; // what the browser may see: no answers
  actions: Record<string, Action<U>>;
  finished(unit: U, attempts: Attempt[]): boolean;
  task?(unit: U, record: any): string | undefined; // what the learner was asked to do, as Markdown, for an answer they set aside. Nothing when that part of the unit is gone
  check(unit: U, context: CheckContext): Promise<void>;
  answers(unit: U, context: { runner: BoundRunner }): Promise<string>; // this unit's part of the answer sheet, as Markdown
}
