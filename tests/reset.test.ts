import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../engine/server.ts";
import { openStorage } from "../engine/storage.ts";
import { course, onDisk, temp } from "./helpers.ts";

const port = 4999, headers = { host: `localhost:${port}`, "x-els": "1", "content-type": "application/json" };

function start() {
  const { folder } = onDisk(course()), data = temp("data"), storage = openStorage(data), app = createApp({ folders: [folder], storage, port });
  const send = async (method: string, path: string, body?: unknown) => {
    const r = await app.request(`http://localhost:${port}/api/courses/demo${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json() as any };
  };
  const look = async (id: string) => (await send("GET", `/units/${id}`)).json;
  const summary = async () => (await send("GET", "")).json;
  return {
    data, storage, send, look, summary, project: join(data, "projects/demo/build"),
    status: async () => Object.fromEntries((await summary()).modules[0].units.map((u: any) => [u.id, u.status])),
    act: async (id: string, action: string, body: unknown = {}) => { const r = await send("POST", `/units/${id}/${action}`, body); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; },
    draft: (text: string) => send("PUT", "/units/task/draft", { files: [{ path: "src/lib.rs", content: text }] }),
    reset: async (units?: string[]) => (await send("POST", "/reset", { units })).json,
    putBack: (at: string, units?: string[]) => send("POST", "/put-back", { at, units }),
  };
}

test("a reset unit is as if it was never opened, and undo brings all of it back", async () => {
  const s = start(), fresh = [await s.look("task"), await s.look("quiz")];
  await s.act("task", "hint", { hint: 0 });
  await s.act("task", "dispute", { files: [{ path: "src/lib.rs", content: "mine" }], note: "it is right" });
  await s.draft("my code");
  await s.act("quiz", "answer", { question: "a", options: [1], round: 1 });
  const before = [await s.look("task"), await s.look("quiz")], rows = s.storage.attempts("demo", "task");
  assert.notDeepEqual(before, fresh);

  const { at, units } = await s.reset(["task"]);
  assert.deepEqual(units, ["task"]);
  assert.deepEqual([await s.look("task"), await s.look("quiz")], [fresh[0], before[1]]);
  assert.deepEqual((await s.summary()).resets, [{ at, units: ["task"] }]);

  assert.equal((await s.putBack(at)).status, 200);
  assert.deepEqual([await s.look("task"), await s.look("quiz")], before);
  assert.deepEqual(s.storage.attempts("demo", "task"), rows);
  assert.deepEqual((await s.summary()).resets, []);
  assert.equal((await s.putBack(at)).status, 404);
});

test("wrong tries are forgotten, so the answer is not offered straight after a reset", async () => {
  const s = start(), wrong = () => s.act("quiz", "answer", { question: "a", options: [1], round: 1 });
  await wrong();
  assert.equal((await s.send("POST", "/units/quiz/reveal", { question: "a", round: 1 })).status, 200);
  await s.reset(["quiz"]);
  assert.notEqual((await s.send("POST", "/units/quiz/reveal", { question: "a", round: 1 })).status, 200);
});

test("a project folder is moved aside whole, and newer work is kept when the old comes back", async () => {
  const s = start(), notes = join(s.project, "notes/todo.txt");
  await s.act("build", "begin");
  mkdirSync(join(s.project, "notes"));
  writeFileSync(notes, "my own file");
  const first = await s.reset(["build"]);
  assert.equal(existsSync(s.project), false);
  assert.equal((await s.look("build")).view.begun, false);

  await s.act("build", "begin");
  assert.equal(existsSync(notes), false);
  writeFileSync(join(s.project, "second.txt"), "second go");
  await s.putBack(first.at);
  assert.equal(readFileSync(notes, "utf8"), "my own file");
  assert.equal(existsSync(join(s.project, "second.txt")), false);

  const [second] = (await s.summary()).resets;
  assert.deepEqual(second.units, ["build"]);
  await s.putBack(second.at);
  assert.equal(readFileSync(join(s.project, "second.txt"), "utf8"), "second go");
  assert.equal((await s.summary()).resets.length, 1); // the first go is set aside in turn
});

test("units can be reset together and put back one by one", async () => {
  const s = start();
  await s.act("quiz", "answer", { question: "a", options: [0], round: 1 });
  await s.act("task", "hint", { hint: 0 });
  await s.act("build", "begin");
  await s.look("build");
  const before = await s.status(), { at, units } = await s.reset();
  assert.deepEqual([...units].sort(), ["build", "quiz", "task"]);
  assert.deepEqual(Object.values(await s.status()).filter(Boolean), []);
  assert.equal((await s.summary()).last, undefined);

  await s.putBack(at, ["task"]);
  assert.deepEqual(await s.status(), { ...await s.status(), task: before.task, quiz: undefined, build: undefined });
  assert.deepEqual((await s.summary()).resets.map((r: any) => [...r.units].sort()), [["build", "quiz"]]);
  await s.putBack(at);
  assert.deepEqual(await s.status(), before);
});

test("a reset that cannot move the folder changes nothing", async () => {
  const s = start();
  await s.act("task", "hint", { hint: 0 });
  await s.act("build", "begin");
  writeFileSync(join(s.data, "resets"), "a file where the folder should be");
  const before = [await s.look("task"), await s.look("build")];
  assert.equal((await s.send("POST", "/reset", {})).status, 500);
  assert.deepEqual([await s.look("task"), await s.look("build")], before);
  assert.deepEqual((await s.summary()).resets, []);
});

test("a unit cannot be reset while its code is being checked", async () => {
  const s = start();
  await s.act("quiz", "answer", { question: "a", options: [0], round: 1 });
  const check = s.act("task", "check", { files: [{ path: "src/lib.rs", content: "pub fn one() -> i32 { 1 }" }] });
  await new Promise(r => setTimeout(r, 30));
  const refused = await s.send("POST", "/reset", {});
  assert.equal(refused.status, 409, JSON.stringify(refused.json));
  assert.equal((await s.send("POST", "/reset", { units: ["quiz"] })).status, 200); // other units are free
  assert.equal((await check).result.passed, true);
  assert.deepEqual((await s.reset()).units, ["task"]);
  assert.equal((await s.status()).task, undefined);
});

test("only units with work are reset, whatever names are sent", async () => {
  const s = start();
  await s.act("task", "hint", { hint: 0 });
  assert.deepEqual(await s.reset(["quiz", "../../projects", "nothing"]), { units: [] });
  assert.equal((await s.status()).task, "started");
  assert.deepEqual((await s.summary()).resets, []);
});

test("an answer sent for review stays listed after a reset", async () => {
  const s = start();
  await s.act("task", "dispute", { files: [{ path: "src/lib.rs", content: "mine" }], note: "it is right" });
  const before = (await s.send("GET", "/reviews")).json;
  assert.equal(before.length, 1);
  await s.reset();
  assert.deepEqual((await s.send("GET", "/reviews")).json, before);
});
