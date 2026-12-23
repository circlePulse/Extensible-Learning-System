// Outside libraries. The course lists them, with a lock file that names the exact versions. They are fetched once and
// built once, and from then on everything works without internet.
//
// What is built once is a finished folder, which every place that builds code starts from. Its name says what it was
// made with, so a newer compiler or a changed list makes a new one, and an unfinished one is never used.
import { createHash } from "node:crypto";
import { constants, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { z } from "zod";
import { run as start } from "../../engine/process.ts";
import type { CodeFile, Libraries, Problem } from "../../engine/types.ts";
import { environment, forBuilding, write } from "./environment.ts";

const version = z.string().regex(/^[\d.]+$/, "give a plain version, such as 1.10");
export const entry = z.union([version, z.strictObject({ version, features: z.array(z.string()).optional(), "default-features": z.boolean().optional() })]);
type Entry = z.infer<typeof entry>;

const asToml = (e: Entry) => typeof e === "string" ? `"${e}"` : `{ ${Object.entries(e).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(", ")} }`;
export const dependencyLines = (l?: Pick<Libraries, "list" | "use">) => (l?.use ?? []).map(name => `${name} = ${asToml(l!.list[name])}\n`).join("");

// Only the libraries themselves are built like this. Without notes for a debugger they take a third of the space.
const settings = { CARGO_PROFILE_DEV_DEBUG: "0", CARGO_INCREMENTAL: "0" };
const home = (l: Libraries) => join(l.folder, "cargo");
export const offline = (l: Libraries, online = false): NodeJS.ProcessEnv => ({ ...settings, CARGO_HOME: home(l), CARGO_NET_OFFLINE: String(!online), CARGO_CACHE_AUTO_CLEAN_FREQUENCY: "never" });
// for the only two things that need the internet. A company may need its own address or certificate for it
const online = (l: Libraries) => ({ ...environment({}, /^CARGO_(HTTP|NET|REGISTR|SOURCE)/), CARGO_TERM_COLOR: "never", CARGO_HOME: home(l), CARGO_CACHE_AUTO_CLEAN_FREQUENCY: "never" });

const holder = (l: Pick<Libraries, "list" | "use">): CodeFile[] => [
  { path: "Cargo.toml", content: `[package]\nname = "els-libraries"\nversion = "0.0.0"\nedition = "2021"\nrust-version = "1.85"\n\n[lib]\npath = "nothing.rs"\n\n[dependencies]\n${dependencyLines(l)}\n[workspace]\n` },
  { path: "nothing.rs", content: "" },
];

// The course's author runs this. Everybody else gets the versions that it wrote down.
export async function lock(list: Libraries["list"], workFolder: string): Promise<string> {
  const folder = join(workFolder, "lock"), l = { folder, list, use: Object.keys(list) } as Libraries;
  rmSync(folder, { recursive: true, force: true });
  write(join(folder, "all"), holder(l));
  const done = await start("cargo", ["generate-lockfile"], { cwd: join(folder, "all"), env: online(l), seconds: 180 });
  if (done.code !== 0) throw new Error(done.stderr.trim() || "Cargo could not work out the versions.");
  return readFileSync(join(folder, "all/Cargo.lock"), "utf8");
}

export type Ready = { ok: true; target: string; id: string } | { ok: false; problem: Problem };
export const noInternet = /failed to download|could not (?:connect|resolve)|timed? ?out|network failure|SSL/i;
const damaged = /failed to parse manifest|failed to (?:unpack|verify|read|open)|checksum/i;
const cannot = (title: string, detail: string): Ready => ({ ok: false, problem: { title, detail } });

const work = new Map<string, Promise<Ready>>(), known = new Map<string, Ready & { at: number }>(); // at: when that became known
let compiler: Promise<string> | undefined;

// Says how far it is, without starting anything. A failure is only worth telling for a while, because the internet may be back.
export const stateOf = async (l: Libraries): Promise<Ready | undefined> => { const now = known.get(await nameOf(l)); return now?.ok || (now && Date.now() - now.at < 5000) ? now : undefined; };

async function nameOf(l: Libraries): Promise<string> {
  compiler ??= start("rustc", ["-vV"], { cwd: "/", env: environment(), seconds: 30 }).then(d => d.stdout);
  const said = await compiler;
  if (!said) compiler = undefined;
  return join(l.folder, "built", `${l.course}-${createHash("sha256").update(JSON.stringify([said, settings, l.list, l.lock, l.sets])).digest("hex").slice(0, 12)}`);
}

const contents = (target: string) => {
  const all = createHash("sha256");
  for (const f of readdirSync(target, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => join(f.parentPath, f.name)).sort()) all.update(relative(target, f)).update(readFileSync(f));
  return all.digest("hex");
};

export async function makeReady(l: Libraries): Promise<Ready> {
  const place = await nameOf(l), before = known.get(place);
  if (before?.ok && existsSync(before.target)) return before;
  // Only one at a time, for as many as ask. A failure is not remembered, because the internet may be back the next time.
  if (!work.has(place)) work.set(place, make(l, place).catch((e): Ready => cannot("The course's libraries could not be prepared", (e as Error).message)).then(r => { known.set(place, { ...r, at: Date.now() }); work.delete(place); return r; }));
  return work.get(place)!;
}

// Looks whether everything is still as it was made, and makes it again if not. For when something went wrong with it.
export async function mend(l: Libraries): Promise<Ready> {
  const place = await nameOf(l), mark = join(place, "finished");
  if (existsSync(mark) && !(existsSync(join(place, "target")) && readFileSync(mark, "utf8") === contents(join(place, "target")))) await discard(l);
  return makeReady(l);
}

export async function discard(l: Libraries) {
  const place = await nameOf(l);
  known.delete(place);
  rmSync(place, { recursive: true, force: true });
}

async function make(l: Libraries, place: string): Promise<Ready> {
  const done: Ready = { ok: true, target: join(place, "target"), id: place };
  if (existsSync(join(place, "finished")) && existsSync(done.target) && readdirSync(done.target).length) return done;
  // what a copy of the app has left behind that was ended halfway
  if (existsSync(join(l.folder, "built"))) for (const old of readdirSync(join(l.folder, "built"))) { const path = join(l.folder, "built", old); if (/\.\d+$/.test(old) && Date.now() - statSync(path).mtimeMs > 3_600_000) rmSync(path, { recursive: true, force: true }); }
  const draft = `${place}.${process.pid}`, env = offline(l), all = { ...l, use: Object.keys(l.list) };
  rmSync(draft, { recursive: true, force: true });
  try {
    write(join(draft, "all"), [...holder(all), { path: "Cargo.lock", content: l.lock }]);
    const host = /^host: (.+)$/m.exec(await compiler!)?.[1];
    const fetch = (e: NodeJS.ProcessEnv) => start("cargo", ["fetch", "--locked", "--quiet", ...host ? ["--target", host] : []], { cwd: join(draft, "all"), env: e, seconds: 600 });
    let got = await fetch({ ...environment(), ...env }); // they may be here already
    if (got.code !== 0) got = await fetch(online(l));
    // what was fetched before may be damaged, and cargo does not notice that by itself
    if (got.code !== 0 && damaged.test(got.stderr)) {
      const packed = join(home(l), "registry/cache"), aside = `${packed}.${process.pid}`;
      rmSync(join(home(l), "registry/src"), { recursive: true, force: true }); // is unpacked again from "cache"
      got = await fetch({ ...environment(), ...env });
      if (got.code !== 0 && existsSync(packed)) { // so that is damaged as well. The rest of it is kept until something better has come
        renameSync(packed, aside);
        got = await fetch(online(l));
        if (got.code === 0) rmSync(aside, { recursive: true, force: true }); else { rmSync(packed, { recursive: true, force: true }); renameSync(aside, packed); }
      }
    }
    if (got.end === "missing") return cannot("Rust is not installed", "The app could not find `cargo`. Open Setup to see how to install it.");
    if (got.code !== 0) return /needs to be updated but --locked/.test(got.stderr)
      ? cannot("The course's list of libraries does not fit its lock file", "This is a mistake in the course. Its author can run `npm run libraries -- path/to/course`.")
      : cannot("The course's libraries are not here yet", `They have to be fetched from the internet once. Connect to the internet and try again. After that they work without it.\n\n${got.stderr.trim().split("\n").slice(0, 8).join("\n")}`);
    for (const [i, use] of l.sets.entries()) {
      const at = join(draft, `set-${i}`);
      write(at, [...holder({ list: l.list, use }), { path: "Cargo.lock", content: l.lock }]);
      for (const command of ["build", "check"]) { // the linter uses what "check" makes
        const built = await start("cargo", [command, "--quiet"], { cwd: at, env: forBuilding(join(draft, "target"), env), seconds: 900 });
        if (built.code !== 0) return cannot("The course's libraries could not be built", built.stderr.trim().slice(-3000) || `It took too long (${built.end}).`);
      }
    }
    writeFileSync(join(draft, "finished"), contents(join(draft, "target")));
    try { renameSync(draft, place); } catch { if (!existsSync(join(place, "finished"))) { rmSync(place, { recursive: true, force: true }); renameSync(draft, place); } } // another copy of the app may have been faster
    for (const old of readdirSync(join(l.folder, "built"))) if (new RegExp(`^${l.course}-[0-9a-f]{12}$`).test(old) && join(l.folder, "built", old) !== place) rmSync(join(l.folder, "built", old), { recursive: true, force: true });
    return done;
  } finally { rmSync(draft, { recursive: true, force: true }); }
}

// Gives a place that builds code its own copy of the finished libraries, and takes out everything that was built there
// since. So what belongs to the learner's code is always built from nothing.
export function seedTarget(ready: Extract<Ready, { ok: true }>, target: string) {
  const mark = join(target, "made-from"), layers = ["", ".fingerprint", "deps", "build"];
  if (!existsSync(mark) || readFileSync(mark, "utf8") !== ready.id) {
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    cpSync(ready.target, target, { recursive: true, preserveTimestamps: true, mode: constants.COPYFILE_FICLONE });
    writeFileSync(mark, ready.id);
    return;
  }
  for (const layer of layers) {
    const here = join(target, "debug", layer), there = join(ready.target, "debug", layer);
    if (!existsSync(here)) continue;
    const kept = new Set(existsSync(there) ? readdirSync(there) : []);
    for (const name of readdirSync(here)) if (!kept.has(name)) rmSync(join(here, name), { recursive: true, force: true });
  }
}
