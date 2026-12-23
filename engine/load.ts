import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { root, runners, schema } from "./registry.ts";
import { safePath, type Course, type Unit } from "./schema.ts";
import type { Runner, Trials } from "./types.ts";

export type LoadedCourse = { folder: string; course: Course; hashes: Record<string, string>; stamp?: Stamp };
export type BrokenCourse = { folder: string; errors: string[] };
// written by "npm run check": which units passed, and with which compiler
export type Stamp = { checkedWith: string; units: Record<string, string> };

export const isBroken = (c: LoadedCourse | BrokenCourse): c is BrokenCourse => "errors" in c;

const where = (path: PropertyKey[], raw: any) => {
  let node = raw, text = "";
  for (const key of path) {
    node = node?.[key as any];
    text += typeof key === "number" ? `[${node?.id ? `"${node.id}"` : key + 1}]` : `${text ? "." : ""}${String(key)}`;
  }
  return text || "the file";
};

function flatten(issues: readonly any[], raw: any): string[] {
  return issues.flatMap(issue => {
    if (issue.code === "invalid_union" && issue.errors?.some((e: any[]) => e.length)) {
      // report the variant that came closest, which is the one the author meant
      const best = [...issue.errors].filter((e: any[]) => e.length).sort((a: any[], b: any[]) => a.length - b.length)[0];
      return flatten(best.map((e: any) => ({ ...e, path: [...issue.path, ...e.path] })), raw);
    }
    const given = issue.path.reduce((node: any, key: any) => node?.[key], raw);
    if (issue.code === "invalid_union" && issue.options) return [`${where(issue.path, raw)}: ${given === undefined ? "is missing" : `there is no "${given}"`}. Use one of: ${issue.options.join(", ")}`];
    return [`${where(issue.path, raw)}: ${given === undefined && issue.code === "invalid_type" ? "is missing" : issue.message}`];
  });
}

// A trials file holds many answers. Each one starts with a line such as
//   // === accept: builds it from characters
// and replaces the first file that the learner may edit. Whatever comes before the first of those lines is added to every
// answer. An answer that needs more than one file goes on with a line such as
//   // --- file: Cargo.toml
export function readTrials(text: string, name: string, errors: string[]): Trials {
  const [before, ...parts] = text.split(/^[^\w\n=]*=== *(accept|reject): *(.+?) *$\r?\n?/m), trials: Trials = { accept: [], reject: [] };
  if (!parts.length) errors.push(`${name} has no answers in it. Each one starts with a line such as "// === accept: a short title"`);
  for (let i = 0; i < parts.length; i += 3) {
    const list = trials[parts[i] as "accept" | "reject"], title = parts[i + 1];
    if ([...trials.accept, ...trials.reject].some(t => t.title === title)) errors.push(`${name} has two answers called "${title}"`);
    const [main, ...more] = parts[i + 2].split(/^[^\w\n-]*--- *file: *(\S+) *$\r?\n?/m), files = more.flatMap((path, k) => k % 2 ? [] : [{ path, content: `${more[k + 1].trim()}\n` }]);
    for (const f of files) if (!safePath.safeParse(f.path).success) errors.push(`${name}: "${title}" names a file that can't be used: ${f.path}`);
    list.push({ title, content: `${[main, before].map(s => s.trim()).filter(Boolean).join("\n\n")}\n`, ...files.length ? { files } : {} });
  }
  return trials;
}

// "from" points at a file next to the course file. It is read once here, so the rest of the engine only sees content.
function readIncluded(node: any, folder: string, errors: string[]): any {
  if (Array.isArray(node)) return node.map(n => readIncluded(n, folder, errors));
  if (!node || typeof node !== "object") return node;
  if (typeof node.from === "string") {
    const { from, ...rest } = node, target = join(folder, from);
    if (!existsSync(target)) { errors.push(`the file ${from} is missing`); return { ...rest, content: "" }; }
    if (!realpathSync(target).startsWith(realpathSync(folder) + sep)) { errors.push(`${from} is outside the course folder`); return { ...rest, content: "" }; }
    const content = readFileSync(target, "utf8");
    return "path" in node ? { ...rest, content } : readTrials(content, from, errors);
  }
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, readIncluded(v, folder, errors)]));
}

function readLibraries(course: Course, runner: Runner, folder: string, errors: string[]) {
  const list = course.libraries, before = errors.length;
  if (list && !runner.libraries) errors.push(`libraries: ${course.runner.id} can't use outside libraries here`);
  for (const [name, entry] of Object.entries(list ?? {})) {
    const read = runner.libraries?.entry.safeParse(entry);
    if (read && !read.success) errors.push(`libraries.${name}: ${read.error.issues.map(i => i.code === "invalid_union" ? "give a version, or an object with a version and features" : i.message).join(", ")}`);
  }
  for (const u of allUnits(course)) for (const name of u.libraries ?? []) if (!list || !Object.hasOwn(list, name)) errors.push(`"${u.id}" uses the library ${name}, which is not in the course's list of libraries`);
  if (!list || errors.length > before) return;
  const file = join(folder, runner.libraries!.lockFile);
  if (existsSync(file)) course.lock = readFileSync(file, "utf8");
  else errors.push(`${runner.libraries!.lockFile} is missing. It holds the exact versions of the libraries. Run: npm run libraries -- path/to/course`);
}

export function parseCourse(raw: unknown, folder: string): LoadedCourse | BrokenCourse {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { folder, errors: flatten(parsed.error.issues, raw) };
  const errors: string[] = [];
  const course = readIncluded(parsed.data, folder, errors) as Course;
  const runner = runners.find(r => r.id === course.runner.id)!;
  readLibraries(course, runner, folder, errors);
  if (errors.length) return { folder, errors };
  course.runner.options = runner.options.parse(course.runner.options);
  const hash = (...value: unknown[]) => createHash("sha256").update(JSON.stringify([course.runner, ...value])).digest("hex").slice(0, 16);
  // another version of a library can change what a unit does, but only if the unit uses libraries
  const hashes = Object.fromEntries(allUnits(course).map(u => [u.id, u.libraries ? hash(u, u.libraries.map(name => course.libraries![name]), course.lock) : hash(u)]));
  hashes["error-notes"] = hash(course.errorNotes);
  return { folder, course, hashes };
}

export function loadCourse(folder: string): LoadedCourse | BrokenCourse {
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(join(folder, "course.json"), "utf8")); }
  catch (e) { return { folder, errors: [`course.json could not be read: ${(e as Error).message}`] }; }
  const loaded = parseCourse(raw, folder);
  if (!isBroken(loaded)) {
    try { loaded.stamp = JSON.parse(readFileSync(join(folder, "checked.json"), "utf8")); } catch { /* not checked yet */ }
  }
  return loaded;
}

export const allUnits = (course: Course): Unit[] => course.modules.flatMap(m => m.units);

// Courses given on the command line win. Otherwise look in courses/ and in the folders beside the engine.
export function findCourses(given: string[]): string[] {
  if (given.length) return given;
  const inside = (parent: string) => existsSync(parent) ? readdirSync(parent, { withFileTypes: true }).filter(d => d.isDirectory() || d.isSymbolicLink()).map(d => join(parent, d.name)) : [];
  return [...inside(join(root, "courses")), ...inside(dirname(root))].filter(f => existsSync(join(f, "course.json")));
}
