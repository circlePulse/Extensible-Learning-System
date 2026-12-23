import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../engine/server.ts";
import { openStorage } from "../engine/storage.ts";
import { course, onDisk, temp, unit } from "./helpers.ts";

const port = 4999, good = { host: `localhost:${port}`, "x-els": "1", "content-type": "application/json" };

function start(o: { passed?: string[]; data?: string; change?: (c: any) => void } = {}) {
  const c = course();
  o.change?.(c);
  const { folder } = onDisk(c, o.passed), data = o.data ?? temp("data"), storage = openStorage(data);
  let app = createApp({ folders: [folder], storage, port });
  const send = async (method: string, path: string, body?: unknown, headers: Record<string, string> = good) => {
    const r = await app.request(`http://localhost:${port}/api/courses/demo${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, text, json: r.headers.get("content-type")?.includes("json") ? JSON.parse(text) : undefined };
  };
  const status = async (id: string) => (await send("GET", "")).json.modules[0].units.find((u: any) => u.id === id).status;
  return { app, folder, data, storage, send, status, act: (id: string, action: string, body: unknown = {}) => send("POST", `/units/${id}/${action}`, body) };
}

test("answers from other sites are refused", async () => {
  const s = start();
  assert.equal((await s.send("GET", "")).status, 200);
  assert.equal((await s.send("GET", "", undefined, { ...good, host: "evil.example" })).status, 403);
  assert.equal((await s.send("GET", "", undefined, { ...good, host: "localhost:1" })).status, 403);
  assert.equal((await s.send("GET", "", undefined, { host: good.host })).status, 403);
  assert.equal((await s.send("POST", "/units/quiz/answer", {}, { ...good, origin: "https://evil.example" })).status, 403);
  assert.equal((await s.send("POST", "/units/quiz/answer", {}, { ...good, origin: "null" })).status, 403);
  assert.equal((await s.send("GET", "", undefined, { ...good, origin: `http://localhost:${port}` })).status, 200);
});

test("the app only hands out its own files", async () => {
  const dist = temp("dist");
  writeFileSync(join(dist, "index.html"), "<p>app</p>");
  const app = createApp({ folders: [], storage: openStorage(temp("data")), port, dist });
  const get = (path: string) => app.request(`http://localhost:${port}${path}`, { headers: { host: good.host } });
  assert.equal(await (await get("/")).text(), "<p>app</p>");
  for (const path of ["/../package.json", "/%2e%2e/package.json", "/..%2fpackage.json", "/%2e%2e%2f%2e%2e%2fetc/passwd"]) assert.equal((await get(path)).status, 404, path);
});

test("the browser never receives the answers", async () => {
  const s = start();
  const quiz = (await s.send("GET", "/units/quiz")).text, task = (await s.send("GET", "/units/task")).text, build = (await s.send("GET", "/units/build")).text;
  assert.doesNotMatch(quiz, /correct|"why"|pairs/);
  for (const text of [task, build]) assert.doesNotMatch(text, /Say 1|"Both"|\{ 1 \}|mustReject/);
  assert.deepEqual(JSON.parse(task).view.hints, { total: 2, opened: [] });
  assert.deepEqual((await s.act("task", "hint", { hint: 0 })).json.result, { text: "first" });
  assert.deepEqual((await s.send("GET", "/units/task")).json.view.hints.opened, ["first"]);
});

test("a unit that has not passed the course check is held back", async () => {
  const s = start({ passed: ["trace"] });
  const held = await s.send("GET", "/units/quiz");
  assert.deepEqual([held.json.check.state, held.json.view], ["unchecked", undefined]);
  assert.equal((await s.act("quiz", "answer", { question: "a", options: [0], round: 1 })).status, 409);
  assert.equal((await s.send("GET", "/units/trace")).json.check.state, "passed");
});

test("editing a checked unit holds it back until it is checked again", async () => {
  const s = start(), file = join(s.folder, "course.json"), c = JSON.parse(readFileSync(file, "utf8"));
  assert.equal((await s.send("GET", "/units/quiz")).json.check.state, "passed");
  unit(c, "quiz").questions[0].options.reverse();
  writeFileSync(file, JSON.stringify(c));
  assert.equal((await s.send("GET", "/units/quiz")).json.check.state, "unchecked");
  assert.equal((await s.send("GET", "/units/trace")).json.check.state, "passed");
});

test("a failed check on this computer beats a pass from somewhere else", async () => {
  const s = start(), before = (await s.send("GET", "/units/quiz")).json;
  assert.equal(before.check.state, "passed");
  const { loadCourse } = await import("../engine/load.ts"), hash = (loadCourse(s.folder) as any).hashes.quiz;
  s.storage.setCheck("demo", { unit: "quiz", hash, version: "here", ok: false, results: [{ ok: false, what: "x" }] });
  assert.equal((await s.send("GET", "/units/quiz")).json.check.state, "failed");
});

test("a quiz is finished at its pass mark, and only first answers count", async () => {
  const s = start(), answer = (question: string, more: object, round = 1) => s.act("quiz", "answer", { question, round, ...more });
  assert.equal((await answer("a", { options: [1] })).json.result.over, undefined);
  assert.equal((await answer("a", { options: [0] })).json.result.over.how, "right", "a second try is judged");
  assert.equal((await answer("b", { options: [0, 1] })).json.result.over, undefined, "ticking everything is not right");
  assert.equal((await answer("c", { pairs: [[0, 1], [1, 0]] })).json.status, "started", "but it does not count");
  assert.equal((await answer("a", { options: [0] }, 2)).json.result.over.how, "right");
  assert.equal((await answer("b", { options: [0] }, 2)).json.status, "started", "two right, but one is still open");
  assert.equal((await answer("c", { pairs: [[0, 0], [1, 1]] }, 2)).json.status, "done");
});

test("a trace is finished at its last step, and stays finished", async () => {
  const s = start({ change: c => { const d = unit(c, "trace").diagram; d.steps.push(d.steps[0], d.steps[0]); } });
  assert.equal((await s.act("trace", "reach", { step: 1 })).json.status, "started");
  assert.equal((await s.act("trace", "reach", { step: 2 })).json.status, "done");
  assert.equal((await s.act("trace", "reach", { step: 0 })).json.status, "done");
});

test("progress and drafts survive a restart", async () => {
  const first = start(), files = [{ path: "src/lib.rs", content: "// half done" }];
  await first.act("trace", "reach", { step: 0 });
  await first.send("PUT", "/units/task/draft", { files });
  first.storage.close();
  const again = start({ data: first.data });
  assert.equal(await again.status("trace"), "done");
  assert.deepEqual((await again.send("GET", "/units/task")).json.draft, files);
  await again.send("PUT", "/units/task/draft", { files: null });
  assert.equal((await again.send("GET", "/units/task")).json.draft, undefined);
});

test("a project never overwrites a change made in another editor", async () => {
  const s = start(), lib = join(s.data, "projects/demo/build/src/lib.rs");
  assert.equal(existsSync(lib), false);
  await s.act("build", "begin");
  const was = readFileSync(lib, "utf8"), save = (more: object) => s.act("build", "save", { path: "src/lib.rs", content: "// from the app", was, ...more });
  writeFileSync(lib, "// from elsewhere");
  assert.deepEqual((await save({})).json.result, { conflict: "// from elsewhere" });
  assert.equal(readFileSync(lib, "utf8"), "// from elsewhere");
  assert.deepEqual((await save({ was: "// from elsewhere" })).json.result, { saved: true });
  await s.act("build", "begin");
  assert.equal(readFileSync(lib, "utf8"), "// from the app", "starting again must not reset the work");
  assert.equal((await save({ path: "src/given.rs" })).status, 500);
  for (const path of ["../../../out.rs", "/tmp/out.rs", ".git/config"]) assert.equal((await save({ path })).status, 400, path);
});

test("nonsense from the browser is refused", async () => {
  const s = start();
  assert.equal((await s.act("quiz", "constructor")).status, 404);
  assert.equal((await s.act("nowhere", "answer")).status, 404);
  assert.equal((await s.act("quiz", "answer", { question: "a", options: ["0"], round: 1 })).status, 400);
  assert.equal((await s.send("GET", "/nothing/here")).status, 404);
});

test("code is judged, files the learner may not change are kept, and doubts are saved", { timeout: 60_000 }, async () => {
  const s = start(), lib = (content: string) => [{ path: "src/lib.rs", content }];
  const wrong = await s.act("task", "check", { files: lib("pub fn one() -> i32 { 2 }") });
  assert.deepEqual([wrong.json.result.passed, wrong.json.status], [false, "started"]);
  assert.deepEqual([wrong.json.result.tests.tests[0].got, wrong.json.result.tests.tests[0].expected], ["2", "1"]);
  const doubt = await s.act("task", "dispute", { files: lib("pub fn one() -> i32 { 2 }"), note: "I counted twice" });
  assert.equal(doubt.json.status, "review");
  assert.equal((await s.send("GET", "/reviews")).json[0].note, "I counted twice");
  const right = await s.act("task", "check", { files: [...lib("pub fn one() -> i32 { 1 }"), { path: "tests/one.rs", content: "" }, { path: "src/fixed.rs", content: "changed" }] });
  assert.deepEqual([right.json.result.passed, right.json.status], [true, "done"]);
  assert.equal((await s.send("GET", "/units/task")).json.view.solutions[0].title, "Say 1");
});

test("a milestone that breaks later is no longer reached", { timeout: 60_000 }, async () => {
  const s = start(), lib = join(s.data, "projects/demo/build/src/lib.rs"), fns = (a: number, b: number) => writeFileSync(lib, `pub fn one() -> i32 { ${a} }\npub fn two() -> i32 { ${b} }`);
  await s.act("build", "begin");
  fns(1, 0);
  assert.deepEqual((await s.act("build", "check", { milestone: "one" })).json.result.milestones, { one: true });
  fns(0, 2);
  const broke = (await s.act("build", "check", { milestone: "two" })).json;
  assert.deepEqual([broke.result.milestones, broke.status], [{ one: false, two: true }, "started"]);
  assert.deepEqual((await s.send("GET", "/units/build")).json.view.reached, ["two"]);
  fns(1, 2);
  assert.equal((await s.act("build", "check", { milestone: "two" })).json.status, "done");
});

test("an answer that was set aside explains itself, also after its unit changed or left", { timeout: 60_000 }, async () => {
  const data = temp("data"), wrong = [{ path: "src/lib.rs", content: "pub fn one() -> i32 { 2 }" }];
  const s = start({ data, change: c => { c.parts = [{ id: "p", title: "Part 1" }]; c.modules[0].part = "p"; } });
  await s.act("task", "dispute", { files: wrong, note: "I counted twice" });
  await s.act("build", "begin");
  await s.act("build", "dispute", { milestone: "two", note: "" });
  const list = async (x: typeof s) => (await x.send("GET", "/reviews")).json, [build, task] = await list(s);
  assert.deepEqual(task.from, { course: "Demo", about: "For tests", part: "Part 1", module: "One", goal: "Try things", title: "Task", label: "Exercise" });
  assert.deepEqual([task.task, task.files, task.note, task.here, task.today], ["Do it", wrong, "I counted twice", true, false]);
  assert.match(task.shown, /1 of 1 tests fails/);
  assert.match(task.why, /Is one: failed\n {2}Called: one\(\)\n {2}Expected: 1\n {2}Got: 2/);
  assert.match(build.task, /Milestone 1: one[^]*Milestone 2: two/);
  assert.ok(!JSON.stringify([build, task]).includes("Say 1") && !JSON.stringify(task).includes("{ 1 }"), "no solution is in it");
  await s.act("task", "dispute", { files: [{ path: "src/lib.rs", content: "pub fn one() -> i32 { nope }" }], note: "" });
  assert.match((await list(s))[0].why, /E0425[^]*nope/);

  // from before the task was saved with an answer
  for (const id of ["task", "gone"]) s.storage.record("demo", id, "dispute", { files: wrong, note: "", shown: "no" });
  const [gone, old] = await list(s);
  assert.deepEqual([old.task, old.from.title, old.today], ["Do it", "Task", true]);
  assert.deepEqual([gone.task, gone.from, gone.today, gone.here], [undefined, undefined, false, false]);

  const later = start({ data, change: c => { c.modules[0].units = c.modules[0].units.filter((u: any) => u.id !== "build"); Object.assign(unit(c, "task"), { title: "New", prompt: "Something else" }); } }), all = await list(later);
  assert.deepEqual(all.at(-1), task);
  assert.deepEqual(all.at(-2), { ...build, here: false });
});

test("an answer to an older version of a unit is not judged by the new one", async () => {
  const s = start(), { version } = (await s.send("GET", "/units/quiz")).json, answer = (shown: string) => s.send("POST", "/units/quiz/nothing", {}, { ...good, "x-els-unit": shown });
  assert.equal((await answer(version)).status, 404);
  const check = (shown?: string) => s.send("POST", "/units/task/assist", {}, { ...good, ...shown && { "x-els-unit": shown } });
  assert.equal((await check("another")).status, 409);
  assert.equal((await check((await s.send("GET", "/units/task")).json.version)).status, 400); // it gets as far as the input
  assert.equal((await check()).status, 400);
});
