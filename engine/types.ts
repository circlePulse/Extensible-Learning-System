import type { z } from "zod";
import type { Keys } from "./process.ts";
import type { Diagram, Kit, Unit } from "./schema.ts";

export type SourceFile = { path: string; content: string; editable: boolean };
export type CodeFile = { path: string; content: string };
export type Trials = Record<"accept" | "reject", { title: string; content: string; files?: CodeFile[] }[]>; // files: when an answer needs more than one

// ---- what a runner reports back. "problem" always means the app or the setup is at fault, never the learner.
export type Span = { path: string; line: number; column: number; endLine: number; endColumn: number; label?: string; primary: boolean };
export type Mark = { from: number; to: number; as: "bad" | "strong" | "dim" };
// marks: the parts of "rendered" that stand out in a terminal, such as the place of the mistake. The page gives them colours of its own
export type Diagnostic = { level: "error" | "warning"; code?: string; message: string; rendered: string; marks?: Mark[]; spans: Span[] };
export type Problem = { title: string; detail: string };

export type RunReport = {
  state: "ok" | "build-failed" | "crashed" | "timed-out" | "too-much-output" | "too-much-memory" | "stopped" | "problem";
  diagnostics: Diagnostic[];
  stdout: string;
  stderr: string;
  exitCode?: number;
  exited?: boolean; // it did not go wrong, but ended itself with an exit code other than 0. The state is "crashed" then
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
  unwritten?: true; // it failed only because this part of the code is still to be written
  group?: string; // the name of one of the report's groups
};

// Tests that check the same function, for showing them together. It has no say in the verdict.
export type TestGroup = {
  name: string;
  code: boolean; // the name comes from the learner's code. Otherwise it is a few words
  total: number; // also those that could not run
  missing?: string; // why some of them could not run
};

export type TestReport = {
  state: "passed" | "failed" | "build-failed" | "tests-do-not-fit" | "problem";
  diagnostics: Diagnostic[];
  tests: TestCase[]; // may hold results although the state is "tests-do-not-fit". Then the groups say what is missing
  groups?: TestGroup[]; // only if there is more than one, in the order to show them
  problem?: Problem;
};

// Tests that somebody wrote themselves, tried on several versions of the code. A good test accepts every right version
// and catches every broken one. "only-mine" = the tests use something that no version but the
// learner's own has. "task-at-fault" = the versions do not fit together, so nothing can be judged.
export type Version = { files: CodeFile[]; folder?: string; right: boolean; mine?: boolean }; // mine: the code is the learner's own
export type TrialReport = {
  state: "ok" | "build-failed" | "no-tests" | "only-mine" | "task-at-fault" | "problem";
  diagnostics: Diagnostic[]; // of the tests, or of the learner's own code
  ignored: string[]; // tests that are switched off
  versions: { right: boolean; mine?: boolean; tests: TestCase[]; caughtBy?: string; why?: string }[]; // tests: what went wrong in a right version. why: a broken one was nearly caught
  problem?: Problem;
};

// files: only those that change. at: the first file that could not be read. skipped: files that tell the formatter to leave some of them alone, and how
export type FormatReport = { state: "ok" | "broken" | "problem"; files: CodeFile[]; at?: string; skipped?: { path: string; by: string }[]; problem?: Problem };
export type StyleReport = { state: "ok" | "build-failed" | "problem"; diagnostics: Diagnostic[]; advice: Diagnostic[]; unknown: string[]; problem?: Problem }; // unknown: rules that the linter does not have

// A slow run that notices mistakes which an ordinary run lets pass. by: the tool that does it. "failed" = the tests
// or the program went wrong in the ordinary way. "cannot" = the program does something that the tool can't follow.
export type WatchReport = { state: "ok" | "found" | "failed" | "cannot" | "too-slow" | "too-much" | "build-failed" | "problem"; by: string; findings: Diagnostic[]; diagnostics: Diagnostic[]; output: string; seconds?: number; problem?: Problem };
// the code that the compiler works with once everything that writes code has done so
export type ExpandReport = { state: "ok" | "build-failed" | "problem"; diagnostics: Diagnostic[]; code: string; problem?: Problem };

// Where the output of a program first leaves what it should print. line: counted from 1
export type Apart = { want: string; line: number };
export type Tool = { name: string; ok: boolean; found?: string; needed: string; fix?: string; some?: boolean; optional?: boolean; busy?: boolean }; // some: only some units need it. optional: and those can be skipped. busy: it is being fetched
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
  onOutput?: (text: string, from: "out" | "err") => void;
  onStart?: (keys: Keys) => void; // somebody uses the program while it runs: they can type into it, and it may wait for them
  libraries?: Libraries;
};

// The outside libraries of a course. They are fetched once and kept in "folder", so that they work without internet.
export type Libraries = {
  folder: string;
  course: string;
  list: Record<string, any>; // everything the course uses, in the runner's own words
  lock: string; // the exact versions, as the runner's tool wrote them down
  sets: string[][]; // every combination that a unit of the course uses
  use: string[]; // what this unit uses
  others: boolean; // a project may bring in more
};

export interface Runner {
  id: string;
  options: z.ZodType;
  setup(options: unknown, workFolder: string, needs?: Needs): Promise<Setup>;
  run(job: Job, options: unknown, workFolder: string): Promise<RunReport>;
  test(job: Job & { tests: CodeFile[] }, options: unknown, workFolder: string): Promise<TestReport>;
  // runs the tests that come with the code itself
  ownTests?(job: Job, options: unknown, workFolder: string): Promise<TestReport>;
  // tries the tests of a learner on several versions of the code
  tryTests?(job: Job & { tests: CodeFile[]; versions: Version[] }, options: unknown, workFolder: string): Promise<TrialReport>;
  format?(files: CodeFile[], options: unknown, workFolder: string, trusted?: string[]): Promise<FormatReport>; // trusted = the only files whose settings count. All of them, if not given
  // rules: look for nothing but these, whatever the code or this computer says about them
  style?(job: Job & { rules?: string[] }, options: unknown, workFolder: string): Promise<StyleReport>;
  // Without tests, it is the program itself that runs. This needs a tool that not everybody has
  watch?(job: Job & { tests?: CodeFile[]; orders?: number }, options: unknown, workFolder: string): Promise<WatchReport>;
  watchMissing?(): Promise<Problem | undefined>; // how to get that tool, if it is not there
  expand?(job: Job, options: unknown, workFolder: string): Promise<ExpandReport>;
  libraries?: {
    entry: z.ZodType; // how a course names one library
    lockFile: string;
    lock(list: Libraries["list"], workFolder: string): Promise<string>; // works out the exact versions. Needs the internet
    ready(l: Libraries): Promise<Problem | undefined>;
  };
  // what makes the tests of a course unreliable, such as depending on memory addresses or on the clock
  testProblems?(tests: CodeFile[]): string[];
  offers?(files: CodeFile[]): string[]; // everything that code outside of these files can use, one line for each
  // files a learner needs to open a project on its own, outside the app
  projectFiles?(name: string, options: unknown, libraries?: Libraries): CodeFile[];
  // rules of the language that a diagram has to obey; returns what is wrong
  sceneRules?: Record<string, (scenes: any[]) => string[]>;
  // the same for a diagram as a whole, together with the program it describes
  diagramRules?: Record<string, (diagram: any, code?: string) => string[]>;
  // For each step, the functions that wait for another one to return. Leave out what can't be told for sure
  waiting?: Record<string, (diagram: any, code: string) => Waiting[][]>;
  // Asks the real tools whether a diagram tells the truth about its program. "compile" builds a changed copy without
  // running it, "run" runs one too. optional = a picture of this kind may stand on its own, without a program.
  // runs = this can only be found out by running the program.
  evidence?: Record<string, { ask(diagram: any, code: string, tools: { compile(code: string): Promise<RunReport>; run(code: string): Promise<RunReport> }): Promise<Evidence>; optional?: boolean; runs?: boolean }>;
}
// A function that waits for the one it called: the line it waits on, its name, and its place in the stack
export type Waiting = { line: number; name: string; at: number };
export type Evidence = { doubts: string[]; unsure?: string[]; prints?: string }; // prints = what the program printed while it was compared, together with the output of each step. A program that runs freely may print its lines in another order, or something else. unsure = what could not be compared, which is no reason to turn the diagram down

// ---- diagrams and units plug in here
export interface DiagramKind {
  kind: string;
  scene: z.ZodType;
  chart?: z.ZodType; // what every step has in common, for a picture that is uncovered bit by bit
  problems?(diagram: any): string[]; // mistakes that only show when all steps are seen together
}

// what the units of a course need besides the language itself
export type Needs = { format?: boolean; style?: boolean; watch?: boolean; libraries?: Libraries };

export type Attempt = { action: string; data: any; at: string };

export type BoundRunner = {
  setup(): Promise<Setup>;
  run(job: Job): Promise<RunReport>;
  test(job: Job & { tests: CodeFile[] }): Promise<TestReport>;
  ownTests(job: Job): Promise<TestReport>;
  tryTests(job: Job & { tests: CodeFile[]; versions: Version[] }): Promise<TrialReport>;
  format(files: CodeFile[], trusted?: string[]): Promise<FormatReport>;
  offers?(files: CodeFile[]): string[];
  style(job: Job & { rules?: string[] }): Promise<StyleReport>;
  watch(job: Job & { tests?: CodeFile[]; orders?: number }): Promise<WatchReport>;
  expand(job: Job): Promise<ExpandReport>;
  for(unit: Unit): BoundRunner; // the same, with the libraries that this unit uses
  missingFor(unit: Unit): Promise<Problem | undefined>; // an optional tool that this unit needs and this computer does not have
  librariesMissing(): Promise<Problem | undefined>; // waits until they are ready, or says why they can't be
  projectFiles(name: string): CodeFile[];
  diagramProblems(diagram: Diagram, code?: string): string[];
  waiting(diagram: Diagram, code: string): Waiting[][] | undefined;
  evidence(diagram: Diagram, program?: CodeFile & { fate?: "ends" | "never-ends" | "cannot-run" }): Promise<Evidence | undefined>; // nothing when this language can't confirm this kind of diagram
  testProblems(tests: CodeFile[]): string[];
};

export type ActionContext<U> = {
  unit: U;
  attempts: Attempt[];
  runner: BoundRunner;
  projectFolder: string; // a real folder the learner owns; only created when a unit writes to it
};

export type Action<U> = {
  input: z.ZodType;
  // "record" is saved as an attempt. Leave it out when nothing about the learner was judged.
  run(context: ActionContext<U>, input: any): Promise<{ result: unknown; record?: unknown }>;
};

// A program that the learner uses while it runs. Nothing about it is judged or saved.
export type Live<U> = { input: z.ZodType; job(context: ActionContext<U>, input: any): Job };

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
  live?: Record<string, Live<U>>;
  mayAddLibraries?: true; // learners may bring in others than the course's own
  needs?(unit: U): ("format" | "style" | "watch" | "expand")[]; // tools besides the language itself
  finished(unit: U, attempts: Attempt[]): boolean;
  task?(unit: U, record: any): string | undefined; // what the learner was asked to do, as Markdown, for an answer they set aside. Nothing when that part of the unit is gone
  check(unit: U, context: CheckContext): Promise<void>;
  answers(unit: U, context: { runner: BoundRunner }): Promise<string>; // this unit's part of the answer sheet, as Markdown
}
