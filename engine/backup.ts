// A learner's progress in one course as one file: to keep, to take to another computer, and to go back to.
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { digest, isInside, readProject, sameFiles, writeProject, type Project } from "./project-files.ts";
import { id } from "./schema.ts";
import { statuses, type Kept, type Reset, type Rows, type Storage } from "./storage.ts";
import type { Attempt } from "./types.ts";

type About = { id: string; title: string };
// what a reset set aside in one unit, with its project if there was one
type SetAside = { unit: string; at: string; saved: Omit<Kept, "folder">; project?: Omit<Project, "unit"> };
export type Progress = Omit<Rows, "resets"> & { projects: Project[]; resets: SetAside[] };
// Why a copy was saved. The name of the file ends with it.
export type Why = "merge" | "replace" | "restore";
export type Copy = { name: string; at: string; why: string; progress?: Progress }; // no progress: the file is damaged

// The learner chose something that can't be used. The message is for them, and nothing has been changed.
export class Unusable extends Error {}

const at = z.iso.datetime(), unit = id, path = z.string().refine(isInside, "is not a plain path inside the project");
const attempt = { action: z.string(), data: z.json(), at }, status = { status: z.enum(statuses), at }, draft = { files: z.array(z.strictObject({ path: z.string(), content: z.string() })), at };
const project = { at, files: z.array(z.union([z.strictObject({ path, text: z.string() }), z.strictObject({ path, base64: z.base64() })])), leftOut: z.array(z.string()) };
const shape = z.strictObject({
  format: z.literal("els-progress"), formatVersion: z.literal(1), course: z.strictObject({ id, title: z.string() }), savedAt: at, digest: z.string(),
  progress: z.strictObject({
    attempts: z.array(z.strictObject({ unit, ...attempt })), progress: z.array(z.strictObject({ unit, ...status })), drafts: z.array(z.strictObject({ unit, ...draft })), last: id.optional(),
    projects: z.array(z.strictObject({ unit, ...project })),
    resets: z.array(z.strictObject({ unit, at, saved: z.strictObject({ attempts: z.array(z.strictObject(attempt)), progress: z.strictObject(status).optional(), draft: z.strictObject(draft).optional() }), project: z.strictObject(project).optional() })),
  }),
});
export type Saved = Omit<z.infer<typeof shape>, "progress"> & { progress: Progress };

// ---- the file
export function pack(course: About, progress: Progress): string {
  return JSON.stringify({ format: "els-progress", formatVersion: 1, course: { id: course.id, title: course.title }, savedAt: new Date().toISOString(), digest: digest([course.id, progress]), progress } satisfies Saved, null, 1);
}

export function unpack(text: string, course: About): Saved {
  if (!text.trim()) throw new Unusable("This file is empty.");
  if (text.startsWith("SQLite format 3")) throw new Unusable("This is the app's own database, not a progress file. Open the app that uses it and press Save a copy there.");
  if (text.startsWith("PK")) throw new Unusable("This is a zip file. Unpack it first, and then choose the progress file inside.");
  let raw: any;
  try { raw = JSON.parse(text); }
  catch { throw new Unusable(text.slice(0, 200).includes('"els-progress"') ? "This progress file is damaged: its end is missing, or something in it was changed. Try another copy of it." : "This is not a progress file. Choose one that was made with Save a copy."); }
  if (raw?.format !== "els-progress") throw new Unusable(raw?.modules ? "This is a course, not progress. Courses are added on the page All courses." : "This is not a progress file. Choose one that was made with Save a copy.");
  if (raw.formatVersion > 1) throw new Unusable("This file was made by a newer version of the app. Update the app on this computer, and then try again.");
  if (!shape.safeParse(raw).success || digest([raw.course.id, raw.progress]) !== raw.digest) throw new Unusable("This progress file is damaged, or it was changed after it was saved. Try another copy of it.");
  if (raw.course.id !== course.id) throw new Unusable(`This file holds progress for another course, “${raw.course.title}”. This course is “${course.title}”.`);
  return raw;
}

// ---- what is there now
const projectsOf = (storage: Storage, course: string) => join(storage.folder, "projects", course);
const copiesOf = (storage: Storage, course: string) => join(storage.folder, "backups", course);
const mark = (course: string, unit: string) => `project:${course}/${unit}`;

export function collect(storage: Storage, course: string): Progress {
  const all = projectsOf(storage, course), names = existsSync(all) ? readdirSync(all, { withFileTypes: true }).filter(d => !d.isFile() && id.safeParse(d.name).success).map(d => d.name).sort() : [];
  const projects = names.map(unit => {
    const p = readProject(join(all, unit))!, brought = storage.setting(mark(course, unit));
    // Bringing files in gives them a new date. As long as nobody changed them since, the date they had before is the true one.
    return { unit, ...p, at: brought?.files === digest(p.files) ? brought.at as string : p.at };
  });
  const resets = storage.resets(course).map(({ id, unit, at, saved: { folder, ...saved } }) => ({ unit, at, saved, project: folder && readProject(storage.aside(id)) }));
  return { ...storage.everything(course), projects, resets };
}

// ---- merging
// "kept" says which side's version stays, or on which side the unit was reset after the other side worked on it
export type Clash = { unit: string; what: "code" | "project" | "reset"; kept: "here" | "file" };

const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const byUnit = <T extends { unit: string }>(all: T[]) => [...all].sort((a, b) => order(a.unit, b.unit));

// An answer that was removed from Set aside on one side is removed in both, also where it waits after a reset.
const removedIn = (p: Progress) => [...p.attempts, ...p.resets.flatMap(r => r.saved.attempts.map(a => ({ ...a, unit: r.unit })))].filter(a => a.data?.removed).map(a => `${a.unit} ${a.action} ${a.at}`);
function withRemoved(p: Progress, removed: Set<string>): Progress {
  const mark = <T extends Attempt>(unit: string, a: T): T => removed.has(`${unit} ${a.action} ${a.at}`) ? { ...a, data: { ...a.data, removed: true } } : a;
  return { ...p, attempts: p.attempts.map(a => mark(a.unit, a)), resets: p.resets.map(r => ({ ...r, saved: { ...r.saved, attempts: r.saved.attempts.map(a => mark(r.unit, a)) } })) };
}

export function merge(before: Progress, brought: Progress): { progress: Progress; clashes: Clash[]; news: boolean } {
  const removed = new Set([...removedIn(before), ...removedIn(brought)]), here = withRemoved(before, removed), file = withRemoved(brought, removed);
  const clashes: Clash[] = [], sameReset = (a: SetAside, b: SetAside) => a.unit === b.unit && a.at === b.at;
  const resets = [...here.resets, ...file.resets.filter(r => !here.resets.some(h => sameReset(h, r)))], resetAt = new Map<string, string>();
  for (const r of resets) if (r.at > (resetAt.get(r.unit) ?? "")) resetAt.set(r.unit, r.at);

  // A reset also counts for work on the other side that is older than it. That work is not in the result.
  const since = (p: Progress, side: Clash["kept"]): Progress => {
    const late = (x: { unit: string; at: string }) => x.at > (resetAt.get(x.unit) ?? ""), attempts = p.attempts.filter(late), drafts = p.drafts.filter(late), projects = p.projects.filter(late);
    // the status is only written when it changes, so it can be older than the last answer
    const progress = p.progress.flatMap(x => late(x) ? [x] : attempts.filter(a => a.unit === x.unit).slice(-1).map(a => ({ unit: x.unit, status: "started" as const, at: a.at })));
    const gone = new Set([...p.attempts, ...p.progress, ...p.drafts, ...p.projects].filter(x => !late(x)).map(x => x.unit));
    for (const unit of [...gone].sort()) clashes.push({ unit, what: "reset", kept: side === "here" ? "file" : "here" });
    return { ...p, attempts, progress, drafts, projects };
  };
  const mine = since(here, "here"), theirs = since(file, "file");

  const both = <T extends { unit: string }>(mine: T[], theirs: T[], choose: (m: T, t: T) => T) => {
    const all = new Map(mine.map(x => [x.unit, x]));
    for (const t of theirs) { const m = all.get(t.unit); all.set(t.unit, m ? choose(m, t) : t); }
    return byUnit([...all.values()]);
  };
  // of two versions of the same work, the one that was changed last is kept
  const newer = <T extends { unit: string; at: string }>(what: Clash["what"], same: (m: T, t: T) => boolean) => (m: T, t: T) => {
    if (same(m, t)) return m.at < t.at ? m : t;
    clashes.push({ unit: m.unit, what, kept: t.at > m.at ? "file" : "here" });
    return t.at > m.at ? t : m;
  };
  const key = (a: Progress["attempts"][number]) => JSON.stringify([a.unit, a.action, a.data, a.at]), seen = new Set(mine.attempts.map(key)), more = theirs.attempts.filter(a => !seen.has(key(a)));
  const lately = (p: Progress) => p.attempts.reduce((t, a) => a.at > t ? a.at : t, "");
  const progress: Progress = {
    attempts: more.length ? [...mine.attempts, ...more].sort((a, b) => order(a.at, b.at)) : mine.attempts,
    // the more settled one counts. Only whether a unit is skipped is up to what was decided last
    progress: both(mine.progress, theirs.progress, (m, t) => m.status !== t.status && [m, t].every(x => ["started", "skipped"].includes(x.status)) ? (t.at > m.at ? t : m) : statuses.indexOf(t.status) > statuses.indexOf(m.status) ? t : m),
    drafts: both(mine.drafts, theirs.drafts, newer<Progress["drafts"][number]>("code", (m, t) => JSON.stringify(m.files) === JSON.stringify(t.files))),
    last: here.last === undefined || (file.last !== undefined && lately(file) > lately(here)) ? file.last : here.last,
    projects: both(mine.projects, theirs.projects, newer<Project>("project", sameFiles)),
    resets,
  };
  const content = (p: Progress) => [p.attempts.length, byUnit(p.progress).map(x => [x.unit, x.status]), byUnit(p.drafts).map(x => [x.unit, x.files]), byUnit(p.projects).map(x => [x.unit, x.files]), p.resets.length, removedIn(p).sort()];
  return { progress, clashes, news: digest(content(progress)) !== digest(content(before)) };
}

// ---- copies
const written = /^(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z)-([a-z]+)\.json$/;

function saveCopy(storage: Storage, course: About, why: Why, progress: Progress): string {
  const folder = copiesOf(storage, course.id), text = pack(course, progress);
  mkdirSync(folder, { recursive: true });
  let time = Date.now(), stamp: string;
  do stamp = new Date(time++).toISOString().replace(/[:.]/g, "-"); while (readdirSync(folder).some(f => f.startsWith(stamp)));
  const name = `${stamp}-${why}.json`, part = join(folder, `${name}.part`), file = openSync(part, "wx");
  try { writeFileSync(file, text); fsyncSync(file); } finally { closeSync(file); }
  // nothing is changed before this copy is known to be whole
  if (readFileSync(part, "utf8") !== text) throw new Error("What you have now could not be saved first, so nothing was changed. Is the disk full?");
  renameSync(part, join(folder, name));
  return name;
}

export function copies(storage: Storage, course: About): Copy[] {
  const folder = copiesOf(storage, course.id);
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter(f => written.test(f)).sort().reverse().map(name => {
    const [, stamp, why] = written.exec(name)!, at = stamp.replace(/T(\d\d)-(\d\d)-(\d\d)-/, "T$1:$2:$3.");
    try { return { name, at, why, progress: unpack(readFileSync(join(folder, name), "utf8"), course).progress }; } catch { return { name, at, why }; }
  });
}

// ---- changing what is there
const movedWith = (storage: Storage, course: string, copy: string) => join(copiesOf(storage, course), copy.replace(/-[a-z]+\.json$/, "-projects"));

// Puts "next" in the place of everything the learner has in this course, after saving a copy of it. Gives back the name of the copy.
// It is all or nothing: if anything goes wrong on the way, everything is as it was.
export function bring(storage: Storage, course: About, next: Progress, why: Why, from?: string): string {
  const now = collect(storage, course.id), had = storage.resets(course.id), copy = saveCopy(storage, course, why, now), aside = movedWith(storage, course.id, copy);
  // every project folder by a name of its own: those in use, and those that wait after a reset
  const folders = (p: Progress, resets: Reset[]) => new Map([
    ...p.projects.map(x => [x.unit, { folder: join(projectsOf(storage, course.id), x.unit), project: x }] as const),
    ...p.resets.flatMap(r => r.project ? [[`${r.unit}@${r.at.replace(/[:.]/g, "-")}`, { folder: storage.aside(resets.find(x => x.unit === r.unit && x.at === r.at)!.id), project: r.project }] as const] : []),
  ]);
  storage.replace(course.id, { ...next, resets: next.resets.map(({ project, ...r }) => ({ ...r, saved: { ...r.saved, folder: project && true } })) }, (resets, move, undo) => {
    const before = folders(now, had), after = folders(next, resets);
    // a project that goes away is moved next to the copy, with whatever the copy leaves out
    for (const [name, { folder }] of before) if (!after.has(name)) move(folder, join(aside, name));
    for (const [name, { folder, project }] of after) {
      const kept = from && join(movedWith(storage, course.id, from), name);
      if (!before.has(name) && kept && existsSync(kept)) move(kept, folder);
      const was = readProject(folder);
      if (!sameFiles(was, project)) {
        undo(() => { if (was) writeProject(folder, readProject(folder)!.files, was.files); else rmSync(folder, { recursive: true, force: true }); });
        writeProject(folder, was?.files ?? [], project.files);
      }
    }
    for (const p of next.projects) storage.setSetting(mark(course.id, p.unit), { files: digest(p.files), at: p.at });
  });
  return copy;
}

export function restore(storage: Storage, course: About, name: string): string {
  const found = copies(storage, course).find(c => c.name === name);
  if (!found) throw new Unusable("That copy is not there any more.");
  if (!found.progress) throw new Unusable("This copy is damaged, so it can't be put back. Nothing was changed.");
  return bring(storage, course, found.progress, "restore", name);
}

// ---- in numbers
export type Summary = { finished: number; started: number; answers: number; code: number; projects: number; resets: number; gone: number; last?: string; leftOut: string[] };

export function summary(p: Progress, units: Set<string>): Summary {
  const done = p.progress.filter(x => x.status === "done" && units.has(x.unit)).length;
  return {
    finished: done, started: p.progress.filter(x => units.has(x.unit)).length - done, answers: p.attempts.length, code: p.drafts.length, projects: p.projects.length, resets: p.resets.length,
    // units the course does not have any more. Their history is kept
    gone: new Set([...p.attempts, ...p.progress, ...p.drafts, ...p.projects].map(x => x.unit).filter(u => !units.has(u))).size,
    last: [...p.attempts, ...p.drafts, ...p.projects].reduce<string | undefined>((t, x) => !t || x.at > t ? x.at : t, undefined),
    leftOut: [...p.projects, ...p.resets.flatMap(r => r.project ? [{ unit: r.unit, ...r.project }] : [])].flatMap(x => x.leftOut.map(f => `${x.unit}/${f}`)),
  };
}
