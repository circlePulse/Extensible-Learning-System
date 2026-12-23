// Units that can be skipped, and what happens on a computer without the tool that some of them need.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { after, before, test } from "node:test";
import { merge, type Progress } from "../engine/backup.ts";
import { createApp } from "../engine/server.ts";
import { openStorage, type Status } from "../engine/storage.ts";
import { course, errors, onDisk, temp, unit } from "./helpers.ts";

const port = 4997, headers = { host: `localhost:${port}`, "x-els": "1", "content-type": "application/json" };
const optional = (...ids: string[]) => (c: any) => { for (const id of ids) unit(c, id).optional = true; };

function start(change: (c: any) => void, passed?: string[]) {
  const c = course();
  change(c);
  const { folder } = onDisk(c, passed), storage = openStorage(temp("data")), app = createApp({ folders: [folder], storage, port });
  const raw = async (path: string, body?: unknown) => {
    const r = await app.request(`http://localhost:${port}/api/courses/demo${path}`, { method: body === undefined ? "GET" : "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
    return { status: r.status, text: await r.text() };
  };
  const send = async (path: string, body?: unknown) => { const { status, text } = await raw(path, body); return { status, json: JSON.parse(text) }; };
  const status = async (id: string): Promise<Status | undefined> => (await send("")).json.modules[0].units.find((u: any) => u.id === id).status;
  return { folder, storage, raw, send, status, skip: (id: string, skip = true) => send(`/units/${id}/skip`, { skip }), act: (id: string, action: string, body: unknown = {}) => send(`/units/${id}/${action}`, body) };
}

// ---- skipping
test("a unit can be skipped and taken up again, and only if the course says so", async () => {
  const s = start(optional("quiz"));
  assert.equal((await s.send("/units/quiz")).json.optional, true);
  assert.deepEqual((await s.skip("quiz")).json, { status: "skipped", used: true });
  assert.equal(await s.status("quiz"), "skipped");
  assert.deepEqual((await s.skip("quiz")).json.status, "skipped"); // twice is no different
  assert.deepEqual((await s.skip("quiz", false)).json, { used: false });
  assert.equal(await s.status("quiz"), undefined);
  const no = await s.skip("trace");
  assert.deepEqual([no.status, await s.status("trace")], [409, undefined]);
  for (const body of [{}, { skip: "yes" }, { skip: true, more: 1 }]) assert.equal((await s.send("/units/quiz/skip", body)).status, 400);
  assert.equal((await s.send("/units/nothing/skip", { skip: true })).status, 404);
});
test("work in a unit survives skipping it, and taking it up again", async () => {
  const s = start(optional("task"));
  await s.act("task", "hint", { hint: 0 });
  assert.equal(await s.status("task"), "started");
  assert.deepEqual((await s.skip("task")).json, { status: "skipped", used: true });
  assert.deepEqual((await s.send("/units/task")).json.view.hints.opened.length, 1);
  assert.deepEqual((await s.skip("task", false)).json, { status: "started", used: true });
  assert.deepEqual((await s.send("/units/task")).json.view.hints.opened.length, 1);
});
test("looking into a skipped unit leaves it skipped, and finishing it makes it finished", async () => {
  const s = start(optional("quiz")), answer = (question: string, option: number) => s.act("quiz", "answer", { question, options: [option], round: 1 });
  await s.skip("quiz");
  assert.equal((await answer("a", 0)).json.status, "skipped");
  assert.equal(await s.status("quiz"), "skipped");
  await answer("b", 0);
  assert.equal((await s.act("quiz", "answer", { question: "c", pairs: [[0, 1], [1, 0]], round: 1 })).status, 200);
  assert.equal(await s.status("quiz"), "done");
  for (const skip of [true, false]) assert.equal((await s.skip("quiz", skip)).json.status, "done"); // a finished unit stays finished
});
test("a reset takes a skipped unit back to the start, and undoing it brings the skip back", async () => {
  const s = start(optional("task"));
  await s.act("task", "hint", { hint: 0 });
  await s.skip("task");
  const { at } = (await s.send("/reset", { units: ["task"] })).json;
  assert.deepEqual([await s.status("task"), (await s.send("/units/task")).json.view.hints.opened.length], [undefined, 0]);
  assert.equal((await s.send("/put-back", { at })).status, 200);
  assert.deepEqual([await s.status("task"), (await s.send("/units/task")).json.view.hints.opened.length], ["skipped", 1]);
});
test("the word for an optional unit is true or nothing", () => {
  assert.deepEqual(errors(optional("quiz")), []);
  assert.notDeepEqual(errors(c => { unit(c, "quiz").optional = false; }), []);
});

// ---- bringing progress over from another computer
const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 10, minute)).toISOString();
const having = (status: Status, minute: number): Progress => ({ attempts: [], progress: [{ unit: "quiz", status, at: at(minute) }], drafts: [], last: undefined, projects: [], resets: [] });
test("of started and skipped the later one counts, and anything more settled beats both", () => {
  const both = (a: Progress, b: Progress) => [merge(a, b), merge(b, a)].map(m => m.progress.progress[0].status);
  assert.deepEqual(both(having("skipped", 1), having("started", 2)), ["started", "started"]);
  assert.deepEqual(both(having("skipped", 2), having("started", 1)), ["skipped", "skipped"]);
  for (const settled of ["review", "done"] as const) for (const other of ["started", "skipped"] as const) assert.deepEqual(both(having(settled, 1), having(other, 2)), [settled, settled]);
});
test("a progress file carries skipped units along", async () => {
  const a = start(optional("quiz")), b = start(optional("quiz"));
  await a.skip("quiz");
  const { text } = await a.raw("/progress/file");
  assert.equal((await b.raw("/progress/bring/merge", text)).status, 200);
  assert.equal(await b.status("quiz"), "skipped");
});

// ---- without the tool
const watched = (c: any) => { const t = unit(c, "task"); t.optional = true; t.watched = { tests: [{ path: "tests/memory.rs", content: "#[test] fn fine() { exercise::one(); }" }] }; };
const { PATH } = process.env, onUnix = { skip: process.platform === "win32" };
before(() => {
  // stands for a computer that has Rust, but not the nightly version with Miri
  const fake = temp("bin"), real = spawnSync("sh", ["-c", "command -v cargo"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(join(fake, "cargo"), `#!/bin/sh\ncase "$1" in +nightly) echo "error: toolchain 'nightly' is not installed" >&2; exit 1;; esac\nexec "${real}" "$@"\n`);
  chmodSync(join(fake, "cargo"), 0o755);
  process.env.PATH = [fake, PATH].join(delimiter);
});
after(() => { process.env.PATH = PATH; });

test("a unit whose tool is missing says how to get it, and can still be skipped", onUnix, async () => {
  const s = start(watched);
  const { missing } = (await s.send("/units/task")).json;
  assert.equal(missing.title, "Miri is not installed");
  assert.match(missing.detail, /rustup toolchain install nightly/);
  assert.equal((await s.send("/units/quiz")).json.missing, undefined);
  assert.equal((await s.skip("task")).json.status, "skipped");
});
test("without the tool an answer is not judged, and nobody is told that it is wrong", onUnix, async () => {
  const s = start(watched), { json } = await s.act("task", "check", { files: [{ path: "src/lib.rs", content: "pub fn one() -> i32 { 1 }" }] });
  assert.deepEqual([json.result.passed, json.result.problem, json.result.watched.problem.title], [false, true, "Miri is not installed"]);
  assert.notEqual(json.status, "done");
  const { json: other } = await s.act("task", "check", { files: [{ path: "src/lib.rs", content: "pub fn one() -> i32 { 2 }" }] });
  assert.deepEqual([other.result.passed, other.result.problem, other.result.watched], [false, false, undefined]); // the ordinary tests need no such tool
});
test("the setup page lists the tool only for a course that needs it, and is complete without it", onUnix, async () => {
  const without = (await start(() => {}).send("/setup")).json, needs = (await start(watched).send("/setup")).json, miri = needs.tools.find((t: any) => t.name === "Miri");
  assert.equal(without.tools.some((t: any) => t.name === "Miri"), false);
  assert.deepEqual([needs.ok, miri.ok, miri.optional], [true, false, true]);
});
test("checking the course leaves that unit as it was, and says why", onUnix, async () => {
  const s = start(watched), lines = (await s.raw("/checks", { only: ["quiz", "task"] })).text.trim().split("\n").map(l => JSON.parse(l));
  assert.match(lines.find(l => l.fault).fault, /^1 optional unit could not be checked\. Miri is not installed\./);
  assert.deepEqual(lines.filter(l => l.id).map(l => [l.id, l.state]).sort(), [["quiz", "passed"], ["task", "passed"]]);
  assert.equal((await s.send("/units/task")).json.check.state, "passed");
});
test("the author's check keeps the stamp of such a unit, but never gives it one", onUnix, () => {
  const check = (folder: string) => spawnSync(process.execPath, [join(import.meta.dirname, "../scripts/check.ts"), folder, "task"], { encoding: "utf8" });
  const c = course(); watched(c);
  const old = check(onDisk(c).folder), fresh = check(onDisk(c, []).folder);
  assert.deepEqual([old.status, fresh.status], [0, 1], old.stdout + old.stderr + fresh.stdout);
  assert.match(old.stdout, /· task was not checked again, but passed before\. Miri is not installed/);
  assert.match(fresh.stdout, /✗ task was not checked\. Miri is not installed/);
});
