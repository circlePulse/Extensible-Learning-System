// Reads and writes a learner's project folder as a whole, for saving it to a file and for putting it back.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isUtf8 } from "node:buffer";
import { dirname, join } from "node:path";

export type StoredFile = { path: string; text: string } | { path: string; base64: string };
export type Project = { unit: string; at: string; files: StoredFile[]; leftOut: string[] };

const largest = 10 * 1024 * 1024;

// Any name a learner may have given a file, as long as it stays in the folder. Not .git: its settings can start programs.
export const isInside = (path: string) => path.length <= 500 && !/[\0-\x1f\\]/.test(path) && path.split("/").every(p => p && p !== "." && p !== ".." && p.toLowerCase() !== ".git");

// What a build makes can be made again. Tools mark such folders with this file.
const made = (folder: string, name: string, top: boolean) => name === "node_modules" || (top && name === "target") || existsSync(join(folder, name, "CACHEDIR.TAG"));

export function readProject(folder: string): Omit<Project, "unit"> | undefined {
  if (!existsSync(folder)) return;
  const files: StoredFile[] = [], leftOut: string[] = [];
  let newest = statSync(folder).mtimeMs;
  const walk = (at: string) => {
    for (const d of readdirSync(join(folder, at), { withFileTypes: true })) {
      const path = at ? `${at}/${d.name}` : d.name, full = join(folder, path);
      if (d.name === ".DS_Store" || (d.isDirectory() && made(join(folder, at), d.name, !at))) continue;
      if (!isInside(path) || !(d.isDirectory() || d.isFile())) { leftOut.push(path); continue; }
      if (d.isDirectory()) { walk(path); continue; }
      const { size, mtimeMs } = statSync(full);
      if (size > largest) { leftOut.push(path); continue; }
      const content = readFileSync(full);
      newest = files.length ? Math.max(newest, mtimeMs) : mtimeMs;
      files.push(isUtf8(content) ? { path, text: content.toString("utf8") } : { path, base64: content.toString("base64") });
    }
  };
  walk("");
  return { at: new Date(newest).toISOString(), files: files.sort((a, b) => a.path < b.path ? -1 : 1), leftOut: leftOut.sort() };
}

export const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const sameFiles = (a?: { files: StoredFile[] }, b?: { files: StoredFile[] }) => JSON.stringify(a?.files) === JSON.stringify(b?.files);

// Makes the folder hold exactly these files. What readProject leaves out stays where it is, so nothing is lost that is not also in "before".
export function writeProject(folder: string, before: StoredFile[], files: StoredFile[]) {
  const wanted = new Set(files.map(f => f.path)), had = new Map(before.map(f => [f.path, JSON.stringify(f)]));
  // removing comes first, because on many disks "Main.rs" and "main.rs" are one file, and a file can become a folder
  for (const { path } of before) if (!wanted.has(path)) {
    rmSync(join(folder, path), { force: true });
    for (let up = dirname(path); up !== "."; up = dirname(up)) try { rmdirSync(join(folder, up)); } catch { break; }
  }
  mkdirSync(folder, { recursive: true });
  for (const f of files) {
    if (had.get(f.path) === JSON.stringify(f)) continue;
    if (!isInside(f.path)) throw new Error(`${f.path} is not a plain path inside the project.`);
    // a link inside the project could lead out of it
    const parts = f.path.split("/");
    parts.forEach((_, i) => { if (lstatSync(join(folder, ...parts.slice(0, i + 1)), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${f.path} would be written through a link, which could lead out of the project.`); });
    mkdirSync(dirname(join(folder, f.path)), { recursive: true });
    writeFileSync(join(folder, f.path), "text" in f ? f.text : Buffer.from(f.base64, "base64"));
  }
}
