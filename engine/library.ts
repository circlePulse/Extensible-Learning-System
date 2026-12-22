// Courses the learner added in the app. They are kept with the progress, outside the app, so an update never removes them.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Unusable } from "./backup.ts";
import { largestUpload, mostFiles, needed } from "./limits.ts";
import { allUnits, isBroken, loadCourse, type LoadedCourse } from "./load.ts";
import { runners } from "./registry.ts";
import { BadZip, unzip } from "./zip.ts";

export type Upload = { path: string; content: Buffer };
export type Offer = {
  token?: string; // missing when the course can't be added
  id?: string; title: string; summary?: string; language?: string; modules?: number; units?: number;
  unchecked?: number; // units that stay closed until the course check has passed here
  replaces?: { changed: number; added: number; removed: number }; // the course is here already, and this is another version of it
  errors: string[];
};

export const libraryOf = (dataFolder: string) => join(dataFolder, "courses");
const waiting = (dataFolder: string) => join(libraryOf(dataFolder), ".waiting");

export function added(dataFolder: string): string[] {
  const all = libraryOf(dataFolder);
  return existsSync(all) ? readdirSync(all, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith(".")).map(d => join(all, d.name)).filter(f => existsSync(join(f, "course.json"))) : [];
}

// Finds the one course in what was chosen, and gives back its files with paths that start at its folder.
function courseFiles(files: Upload[]): Upload[] {
  for (const { path } of files) if (/[\0-\x1f\\:]/.test(path) || path.startsWith("/") || path.length > 500 || path.split("/").some(p => !p || p === "." || p === "..")) throw new Unusable(`One of the files has a name that can't be used: ${JSON.stringify(path)}`);
  const found = files.filter(f => f.path === "course.json" || f.path.endsWith("/course.json")).map(f => f.path.slice(0, -"course.json".length));
  if (!found.length) throw new Unusable("There is no course.json in it. A course is a folder with a file of that name.");
  const depth = (f: string) => f.split("/").length, top = Math.min(...found.map(depth)), courses = found.filter(f => depth(f) === top);
  if (courses.length > 1) throw new Unusable(`There is more than one course in it: ${courses.map(c => c.slice(0, -1)).join(", ")}. Add them one at a time.`);
  const inside = files.filter(f => f.path.startsWith(courses[0])).map(f => ({ ...f, path: f.path.slice(courses[0].length) }));
  // on most Macs these would be one file
  const names = new Map<string, string>();
  for (const { path } of inside) {
    const plain = path.normalize("NFC").toLowerCase(), other = names.get(plain);
    if (other !== undefined) throw new Unusable(`Two files have the same name on many computers: ${other} and ${path}.`);
    names.set(plain, path);
  }
  return inside;
}

function open(files: Upload[]): Upload[] {
  const [one] = files;
  if (files.length !== 1 || one.path.includes("/")) return courseFiles(files.filter(f => needed(f.path)));
  if (!one.content.length) throw new Unusable("This file is empty.");
  if (one.content.readUInt16BE(0) === 0x504b) {
    try { return courseFiles(unzip(one.content, { files: mostFiles, bytes: largestUpload }, needed)); } catch (e) { throw e instanceof BadZip ? new Unusable(e.message) : e; }
  }
  // a course can also be nothing but its course.json
  let raw: any;
  try { raw = JSON.parse(one.content.toString("utf8")); } catch { throw new Unusable(one.path.endsWith(".json") ? "This file is not complete JSON, so it can't be a course." : "This is not a course. Choose a zip file, a folder, or a course.json."); }
  if (raw?.format === "els-progress") throw new Unusable("This is a progress file, not a course. Open its course, go to Progress, and bring it in there.");
  return [{ path: "course.json", content: one.content }];
}

// Unpacks a course next to the others, where the app does not see it yet, and tells what it is. Nothing in it is run.
export function receive(dataFolder: string, upload: Upload[], here: LoadedCourse[]): Offer {
  if (upload.length > mostFiles * 4) throw new Unusable("There are far more files in this folder than a course needs. Choose the folder that holds course.json.");
  const files = open(upload), token = randomUUID(), folder = join(waiting(dataFolder), token);
  if (files.length > mostFiles) throw new Unusable("There are far more files in this folder than a course needs. Choose the folder that holds course.json.");
  let ok = false;
  try {
    for (const f of files) { mkdirSync(dirname(join(folder, f.path)), { recursive: true }); writeFileSync(join(folder, f.path), f.content); }
    const loaded = loadCourse(folder);
    let raw: any;
    try { raw = JSON.parse(files.find(f => f.path === "course.json")!.content.toString("utf8")); } catch { /* the errors say so */ }
    if (isBroken(loaded)) {
      const language = raw?.runner?.id, unknown = typeof language === "string" && !runners.some(r => r.id === language);
      return { title: typeof raw?.title === "string" ? raw.title : "", errors: raw?.formatVersion > 1 ? ["This course was made for a newer version of the app. Update the app, and then add it again."]
        : unknown ? [`This course needs “${language}”, which this app can't run. It can run: ${runners.map(r => r.id).join(", ")}.`] : loaded.errors };
    }
    const { course, hashes, stamp } = loaded, units = allUnits(course), old = here.find(c => c.course.id === course.id), about = { id: course.id, title: course.title, summary: course.summary, language: course.runner.id, modules: course.modules.length, units: units.length };
    if (old && !added(dataFolder).includes(old.folder)) return { ...about, errors: [`This course is already here. It is in the folder ${old.folder}, so update it there.`] };
    const was = old && new Set(allUnits(old.course).map(u => u.id));
    ok = true;
    return {
      ...about, token, errors: [], unchecked: units.filter(u => stamp?.units?.[u.id] !== hashes[u.id]).length,
      replaces: was && { changed: units.filter(u => was.has(u.id) && old.hashes[u.id] !== hashes[u.id]).length, added: units.filter(u => !was.has(u.id)).length, removed: [...was].filter(id => !units.some(u => u.id === id)).length },
    };
  } finally { if (!ok) rmSync(folder, { recursive: true, force: true }); }
}

export function accept(dataFolder: string, token: string, here: LoadedCourse[]): string {
  const from = join(waiting(dataFolder), token), loaded = existsSync(from) ? loadCourse(from) : undefined;
  if (!loaded || isBroken(loaded)) throw new Unusable("This course is not waiting any more. Choose it again.");
  const { id } = loaded.course, old = here.find(c => c.course.id === id), mine = added(dataFolder);
  if (old && !mine.includes(old.folder)) throw new Unusable(`This course is already here. It is in the folder ${old.folder}, so update it there.`);
  // the version that was here, and anything else in its place, is kept in a hidden folder
  const target = join(libraryOf(dataFolder), id), earlier = join(libraryOf(dataFolder), ".earlier"), stamp = new Date().toISOString().replace(/[:.]/g, "-"), moved: [string, string][] = [];
  mkdirSync(earlier, { recursive: true });
  try {
    for (const f of new Set([old?.folder ?? target, target])) if (existsSync(f)) { const to = join(earlier, `${id}-${stamp}-${moved.length + 1}`); renameSync(f, to); moved.push([to, f]); }
    renameSync(from, target);
  } catch (e) { for (const [to, f] of moved.reverse()) renameSync(to, f); throw e; }
  return id;
}

// without a token: everything that was chosen but never added
export const discard = (dataFolder: string, token?: string) => rmSync(token ? join(waiting(dataFolder), token) : waiting(dataFolder), { recursive: true, force: true });
