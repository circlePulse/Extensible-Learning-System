import { execFile, spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { basename, join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as pause } from "node:timers/promises";
import { promisify } from "node:util";
import { findCourses } from "../engine/load.ts";
import { endOnSignals } from "../engine/process.ts";
import { root } from "../engine/registry.ts";
import { dataFolder } from "../engine/storage.ts";

// Starts the app and keeps it up to date. Every minute it asks git for new commits on the branches that are checked out
// here. New ones are first tried on another port, with a copy of the learner's data. Only if everything works do they
// take the place of the app that is running. That one finishes what it is doing first, and an open page stays as it is.
endOnSignals();
const args = process.argv.slice(2), at = args.indexOf("--every"), seconds = at < 0 ? 60 : Number(args.splice(at, 2)[1]);
const port = Number(process.env.PORT ?? 4747), courses = findCourses(args.filter(a => a !== "--no-open")).map(f => realpathSync(f));
const next = join(root, ".update"), modules = "node_modules", lock = "package-lock.json"; // inside the app, so that moving things is quick

let said = "";
const say = (text: string) => { if (text !== said) console.log(`\n${text}`); said = text; }; // a problem that stays is told once

// ---- git, which must never stop to ask for a password
const execute = promisify(execFile), env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };
const git = async (repo: string, ...what: string[]) => (await execute("git", ["-C", repo, ...what], { env, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 })).stdout.trim();
const asks = (repo: string, ...what: string[]) => git(repo, ...what).then(() => true, () => false);

type Repo = { folder: string; now: string; to: string };
const engine = realpathSync(root);
async function repos(): Promise<Repo[]> {
  const found = new Set<string>();
  for (const folder of [engine, ...courses]) await git(folder, "rev-parse", "--show-toplevel").then(top => found.add(realpathSync(top)), () => {}); // a course does not have to be in git
  return Promise.all([...found].map(async folder => { const now = await git(folder, "rev-parse", "HEAD"); return { folder, now, to: now }; }));
}
// Only moves forward. A branch with commits of its own, or without a counterpart on the other side, stays where it is.
async function newest(repo: Repo): Promise<Repo> {
  await git(repo.folder, "fetch", "--quiet");
  const now = await git(repo.folder, "rev-parse", "HEAD"), there = await git(repo.folder, "rev-parse", "@{upstream}").catch(() => now);
  return { ...repo, now, to: await asks(repo.folder, "merge-base", "--is-ancestor", now, there) ? there : now };
}
async function unpack(repo: Repo, into: string) {
  const tar = join(next, "files.tar");
  mkdirSync(into, { recursive: true });
  await git(repo.folder, "archive", "--output", tar, repo.to);
  await execute("tar", ["-xf", tar, "-C", into]);
  rmSync(tar);
}

// ---- the app
const start = (folder: string, more: string[], o: { port: number; data?: string; quiet?: boolean }) => spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(folder, "scripts/start.ts"), ...more], {
  cwd: folder, env: { ...process.env, PORT: String(o.port), ...o.data && { ELS_DATA: o.data } }, stdio: o.quiet ? ["ignore", "pipe", "pipe"] : "inherit",
});
const over = (child: ChildProcess) => new Promise<void>(done => { if (child.exitCode !== null || child.signalCode !== null) done(); else child.once("exit", () => done()); });
const ask = async (port: number, path: string) => {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { "x-els": "1" }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`${path} answers ${r.status}: ${(await r.text()).slice(0, 500)}`);
  return r;
};
const broken = async (port: number): Promise<{ folder: string; errors: string[] }[]> => (await (await ask(port, "/api/courses")).json()).filter((c: any) => c.errors);

let app: ChildProcess, trial: ChildProcess | undefined, changing = false;
process.on("exit", () => { app?.kill(); trial?.kill("SIGKILL"); rmSync(next, { recursive: true, force: true, maxRetries: 5 }); });
function launch(more: string[]) {
  changing = false;
  app = start(root, more, { port });
  app.once("exit", code => { if (!changing) process.exit(code ?? 1); });
}

// Says what is wrong with the new version, or nothing if it works.
async function tryOut(folder: string, places: Map<string, string>): Promise<string | undefined> {
  const before = (await broken(port)).map(c => realpathSync(c.folder)), data = join(next, "data"), saved = join(dataFolder, "progress.db");
  mkdirSync(data, { recursive: true });
  if (existsSync(saved)) { const db = new DatabaseSync(saved); try { db.prepare("VACUUM INTO ?").run(join(data, "progress.db")); } finally { db.close(); } }
  const free = await new Promise<number>(done => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
  const child = trial = start(folder, ["--no-open", ...places.values()], { port: free, data, quiet: true });
  let output = "";
  for (const from of [child.stdout!, child.stderr!]) from.on("data", text => { output = (output + text).slice(-4000); });
  try {
    for (const until = performance.now() + 180_000; !await ask(free, "/").then(() => true, () => false);) {
      if (child.exitCode !== null || child.signalCode !== null || performance.now() > until) return `It does not start.\n${output.trim()}`;
      await pause(250);
    }
    const wrong = (await broken(free)).find(c => ![...places].some(([here, there]) => there === c.folder && before.includes(here)));
    return wrong && `A course has mistakes:\n  ${wrong.errors.slice(0, 5).join("\n  ")}`;
  } catch (e) { return (e as Error).message; } finally { child.kill(); await over(child); trial = undefined; }
}

let running = "", refused = ""; // the commit of the app that is running, and the commits that did not work
async function look(all: Repo[]) {
  let found: Repo[];
  try { found = await Promise.all(all.map(newest)); } catch { return say("GitHub can't be reached, so there are no updates for now. The app keeps running."); }
  const code = found.find(r => r.folder === engine), restart = !!code && code.to !== running, news = found.filter(r => r.to !== r.now), key = found.map(r => r.to).join();
  if (!restart && !news.length) return void (said = "");
  if (key === refused) return;
  for (const r of news) if (!await asks(r.folder, "read-tree", "-n", "-m", "-u", r.now, r.to)) return say(`There is an update for ${basename(r.folder)}, but files in it were changed by hand. Undo those changes to get it.`);

  rmSync(next, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(next);
  if (restart) await unpack(code, next);
  const install = restart && await git(engine, "show", `${running}:${lock}`) !== await git(engine, "show", `${code.to}:${lock}`);
  if (install) {
    try { await execute("npm", ["ci", "--no-audit", "--no-fund"], { cwd: next }); } catch { return say("The packages of an update could not be installed. The app keeps running and tries again."); }
  } else if (restart) symlinkSync(join(root, modules), join(next, modules));
  // where each course is now, and where its next version is
  const places = new Map(courses.map(c => [c, c]));
  for (const [i, r] of news.filter(r => r !== code).entries()) {
    const into = join(next, "courses", String(i));
    await unpack(r, into);
    for (const c of courses) { const inside = relative(r.folder, c); if (!inside.startsWith("..")) places.set(c, join(into, inside)); }
  }
  const problem = await tryOut(restart ? next : root, places);
  if (problem) { refused = key; return say(`An update does not work, so the app stays as it is. The next one is tried again.\n${problem}`); }

  if (restart) { changing = true; app.kill("SIGUSR2"); await over(app); }
  try {
    for (const r of news) await git(r.folder, "merge", "--ff-only", "--quiet", r.to);
    if (restart) {
      if (install) {
        renameSync(join(root, modules), join(next, "old"));
        renameSync(join(next, modules), join(root, modules));
        utimesSync(join(root, modules), new Date(), new Date()); // newer than the list of packages, so nobody installs them again
      }
      cpSync(join(next, "dist"), join(root, "dist"), { recursive: true }); // the old files stay, because a page that is open may still ask for them
      running = code.to;
    }
  } finally { if (restart) launch(["--no-open", ...args.filter(a => a !== "--no-open")]); }
  say(`Updated ${(restart ? found.filter(r => r === code || news.includes(r)) : news).map(r => basename(r.folder)).join(" and ")}${restart ? ", and started the app again" : ""}. Reload the page when you want to see what is new.`);
}

const all = await repos();
running = all.find(r => r.folder === engine)?.now ?? "";
launch(args);
if (!all.length) say("Neither the app nor a course is in git, so there is nothing to update.");
else for (;;) {
  await pause(seconds * 1000);
  try { await look(all); } catch (e) { say(`Looking for updates went wrong. The app keeps running.\n${(e as Error).message}`); }
  rmSync(next, { recursive: true, force: true, maxRetries: 5 });
}
