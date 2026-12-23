import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { root } from "../engine/registry.ts";
import { course, onDisk, temp } from "./helpers.ts";

// Two copies of everything: "there" stands for GitHub, and "here" for the computer of the learner.
const all = temp("follow"), there = { app: join(all, "there/App"), course: join(all, "there/Course") }, here = { app: join(all, "here/App"), course: join(all, "here/Course") }, data = join(all, "data");
const git = (folder: string, ...what: string[]) => execFileSync("git", ["-C", folder, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...what], { encoding: "utf8", stdio: "pipe" }).trim();
const edit = (repo: string, file: string, how: (text: string) => string) => writeFileSync(join(repo, file), how(readFileSync(join(repo, file), "utf8")));
const change = (repo: string, file: string, how: (text: string) => string) => { edit(repo, file, how); git(repo, "commit", "-qam", "change"); };
const head = (repo: string) => git(repo, "rev-parse", "HEAD");
const until = async (what: string, ready: () => unknown | Promise<unknown>, seconds = 30) => {
  for (const end = performance.now() + seconds * 1000; performance.now() < end; await new Promise(r => setTimeout(r, 100))) if (await (async () => ready())().catch(() => false)) return;
  assert.fail(`${what} did not happen. The app said:\n${output}`);
};

let output = "", port = 0, app: ReturnType<typeof spawn>;
const send = (path: string, method = "GET", body?: unknown) => fetch(`http://localhost:${port}/api/${path}`, { method, headers: { "x-els": "1", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const says = async () => (await (await send("nothing")).json()).error; // a sentence of the server, which the tests change to tell the versions apart
// Asking all the time would keep the app from finding a quiet moment, so this waits for its word first.
const version = async (text: string) => {
  const times = () => output.split("started the app again").length, before = times();
  await until("The restart", () => times() > before);
  await until("The new version", async () => await says() === text);
};
const title = async () => (await (await send("courses")).json())[0].title;
const rename = (from: string, to: string) => (text: string) => { assert.ok(text.includes(from)); return text.replaceAll(from, to); };

before(async () => {
  for (const file of execFileSync("git", ["-C", root, "ls-files", "-co", "--exclude-standard"], { encoding: "utf8" }).split("\n").filter(f => f && existsSync(join(root, f)))) {
    mkdirSync(dirname(join(there.app, file)), { recursive: true });
    cpSync(join(root, file), join(there.app, file));
  }
  cpSync(onDisk(course()).folder, there.course, { recursive: true });
  mkdirSync(join(all, "here"));
  for (const which of ["app", "course"] as const) {
    git(there[which], "init", "-q", "-b", "main"); git(there[which], "add", "-A"); git(there[which], "commit", "-qm", "first");
    execFileSync("git", ["clone", "-q", there[which], here[which]]);
  }
  symlinkSync(join(root, "node_modules"), join(here.app, "node_modules"));
  writeFileSync(join(here.app, ".git/info/exclude"), "node_modules\n");
  port = await new Promise(done => { const s = createServer().listen(0, () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
  app = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "scripts/follow.ts", "--no-open", "--every", "1"], { cwd: here.app, env: { ...process.env, PORT: String(port), ELS_DATA: data } });
  for (const from of [app.stdout!, app.stderr!]) from.on("data", text => { output += text; });
  await until("The start", title);
});
after(async () => {
  if (app.exitCode !== null || app.signalCode) return;
  app.kill();
  await new Promise(done => app.once("exit", done));
  await until("The end", async () => !await says().catch(() => undefined)); // the app must not go on without the one who started it
  assert.ok(!existsSync(join(here.app, ".update")));
});

test("a new version of a course is there without a restart", async () => {
  change(there.course, "course.json", rename('"Demo"', '"Demo two"'));
  await until("The update", async () => await title() === "Demo two");
  assert.ok(!output.includes("started the app again"));
});

test("a new version of the app takes over, and keeps progress, open pages and what is running", async () => {
  await send("courses/demo/units/task/draft", "PUT", { files: [{ path: "src/lib.rs", content: "// mine" }] });
  const files = JSON.parse(readFileSync(join(here.course, "course.json"), "utf8")).modules[0].units[2].solutions[0].files, asset = /assets\/index-[^"]+\.js/.exec(readFileSync(join(here.app, "dist/index.html"), "utf8"))![0];
  edit(there.app, "engine/app/index.html", rename("</head>", '<meta name="two"></head>'));
  edit(there.app, "engine/app/api.ts", rename("The app is not running any more", "The app has stopped"));
  change(there.app, "engine/server.ts", rename("There is nothing here.", "Version two."));
  // answers are being checked all the while, one after the other, as a page would do it
  let results = 0, lost = 0, on = true;
  const learner = (async () => { while (on) {
    const r = await send("courses/demo/units/task/check", "POST", { files }).catch(() => undefined);
    if (!r) lost++; else { const { result } = await r.json(); assert.equal(result.passed, true, JSON.stringify(result)); results++; }
    await new Promise(done => setTimeout(done, r ? 2500 : 200));
  } })();
  try { await version("Version two."); } finally { on = false; }
  await learner;
  assert.ok(results > 0);
  assert.equal(JSON.parse(await (await send("courses/demo/units/task")).text()).draft[0].content, "// mine");
  assert.match(await (await fetch(`http://localhost:${port}/`)).text(), /name="two"/);
  assert.equal((await fetch(`http://localhost:${port}/${asset}`)).status, 200); // a page that is open may still ask for this
  assert.equal(git(here.app, "status", "--short"), "");
  const saved = (await (await send("courses/demo")).json()).modules[0].units[2];
  assert.equal(saved.status, "done");
  console.log(`${results} answers were checked, ${lost} requests had to be sent again`);
});

test("a version that does not start changes nothing, and the next one is taken", async () => {
  const old = head(here.app);
  change(there.app, "engine/server.ts", text => `throw new Error("broken on purpose");\n${text}`);
  await until("The message", () => output.includes("broken on purpose"));
  assert.equal(await says(), "Version two.");
  assert.equal(head(here.app), old);
  change(there.app, "engine/server.ts", text => text.slice(text.indexOf("\n") + 1).replaceAll("Version two.", "Version three."));
  await version("Version three.");
});

test("a course with mistakes is held back", async () => {
  const old = head(here.course);
  change(there.course, "course.json", rename('"exercise"', '"exercize"'));
  await until("The message", () => output.includes("A course has mistakes"));
  assert.equal(await title(), "Demo two");
  assert.equal(head(here.course), old);
  change(there.course, "course.json", text => text.replaceAll('"exercize"', '"exercise"').replace("Demo two", "Demo three"));
  await until("The update", async () => await title() === "Demo three");
});

test("files that were changed by hand are kept", async () => {
  const mine = readFileSync(join(here.course, "course.json"), "utf8").replace("Demo three", "My own");
  writeFileSync(join(here.course, "course.json"), mine);
  change(there.course, "course.json", rename("Demo three", "Demo four"));
  await until("The message", () => output.includes("changed by hand"));
  assert.equal(readFileSync(join(here.course, "course.json"), "utf8"), mine);
  git(here.course, "checkout", "-q", "course.json");
  await until("The update", async () => await title() === "Demo four");
});

test("without a connection the app keeps running", async () => {
  git(here.course, "remote", "set-url", "origin", join(all, "nowhere"));
  await until("The message", () => output.includes("can't be reached"));
  assert.equal(await title(), "Demo four");
  git(here.course, "remote", "set-url", "origin", there.course);
  change(there.course, "course.json", rename("Demo four", "Demo five"));
  await until("The update", async () => await title() === "Demo five");
});

test("an update somebody fetched by hand starts the app again too", async () => {
  change(there.app, "engine/server.ts", rename("Version three.", "Version four."));
  git(here.app, "pull", "-q", "--ff-only");
  await version("Version four.");
});
