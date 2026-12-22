import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { digest } from "../engine/project-files.ts";
import { createApp } from "../engine/server.ts";
import { openStorage, type Status } from "../engine/storage.ts";
import { course, onDisk, temp } from "./helpers.ts";

const port = 4998, base = `http://localhost:${port}/api/courses/`, headers = { host: `localhost:${port}`, "x-els": "1", "content-type": "application/json" };

// One computer with one course on it. Its clock is ours, so that it is clear what came first.
function computer(change?: (c: any) => void) {
  const c = course();
  change?.(c);
  const data = temp("data"), storage = openStorage(data), app = createApp({ folders: [onDisk(c).folder], storage, port }), db = new DatabaseSync(join(data, "progress.db"));
  const send = async (path: string, body?: unknown) => {
    const r = await app.request(`${base}${c.id}${path && `/${path}`}`, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, text, json: JSON.parse(text) };
  };
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 10, minute)).toISOString();
  const project = join(data, "projects", c.id, "build");
  return {
    data, storage, send, project,
    did: (unit: string, action: string, record: unknown, minute: number) => { db.prepare("INSERT INTO attempts (course, unit, action, data, at) VALUES (?, ?, ?, ?, ?)").run(c.id, unit, action, JSON.stringify(record), at(minute)); },
    is: (unit: string, status: Status, minute: number) => { db.prepare("INSERT OR REPLACE INTO progress VALUES (?, ?, ?, ?)").run(c.id, unit, status, at(minute)); },
    typed: (unit: string, content: string, minute: number) => { db.prepare("INSERT OR REPLACE INTO drafts VALUES (?, ?, ?, ?)").run(c.id, unit, JSON.stringify([{ path: "src/lib.rs", content }]), at(minute)); },
    wrote: (path: string, content: string | Buffer, minute: number) => {
      const full = join(project, path), t = Date.parse(at(minute)) / 1000;
      mkdirSync(join(full, ".."), { recursive: true }); writeFileSync(full, content); utimesSync(full, t, t);
    },
    read: (path: string) => readFileSync(join(project, path), "utf8"),
    export: async () => (await send("progress/file")).text,
    bring: (way: "merge" | "replace", text: string) => send(`progress/bring/${way}`, text),
    look: (text: string) => send("progress/look", text),
    copies: () => existsSync(join(data, "backups", c.id)) ? readdirSync(join(data, "backups", c.id)).sort() : [],
    // everything a learner could miss: the rows, and every file under the project folder
    all: () => JSON.stringify([storage.everything(c.id), everyFile(project)]),
  };
}
type Computer = ReturnType<typeof computer>;
const everyFile = (folder: string): [string, string][] => !existsSync(folder) ? [] : readdirSync(folder, { recursive: true, withFileTypes: true }).filter(d => d.isFile()).map(d => join(d.parentPath, d.name)).sort().map(f => [f.slice(folder.length), readFileSync(f).toString("base64")]);

// weeks of made-up work: answers with every kind of character, code, and a project with all sorts of files
function fill(c: Computer) {
  for (let i = 0; i < 50; i++) c.did("task", "check", { passed: i === 49, files: [{ path: "src/lib.rs", content: `// try ${i} "quoted" \\n \t é 猫 🦀 \u2028 \ud800` }] }, i % 40);
  c.did("quiz", "answer", { question: "a", options: [0], correct: true, round: 1 }, 41); // the way the first version saved an answer
  c.did("quiz", "answer", { question: "b", chosen: ["this"], correct: true, round: 1 }, 42);
  c.did("trace", "reach", { step: 0, "10": 1, "9": 2, __proto__: null }, 43);
  c.is("task", "done", 40); c.is("quiz", "started", 42); c.is("trace", "done", 43); c.is("build", "started", 45);
  c.typed("task", "// half\tdone 🦀\r\n", 44);
  c.wrote("Cargo.toml", "[package]\nname = \"build\"", 30); c.wrote("src/lib.rs", "// mine", 45); c.wrote("src/deep/er/mod.rs", "", 31);
  c.wrote("picture.bin", Buffer.from([0, 255, 254, 128, 10]), 32); c.wrote(".gitignore", "target", 32); c.wrote("a name with spaces é.txt", "x", 32);
  c.storage.setSetting("last:demo", "build");
}
const change = (text: string, edit: (x: any) => void, sign = true) => { const x = JSON.parse(text); edit(x); if (sign) x.digest = digest([x.course.id, x.progress]); return JSON.stringify(x); };

test("progress moves to another computer without losing anything", async () => {
  const a = computer(), b = computer();
  fill(a);
  const before = a.all(), file = await a.export();
  assert.equal(a.all(), before, "saving a file changes nothing");
  assert.equal((await b.bring("replace", file)).status, 200);
  assert.equal(b.all(), before);
  assert.equal(JSON.parse(await b.export()).digest, JSON.parse(file).digest, "the copy of a copy is the same");
  assert.deepEqual((await b.send("")).json.modules[0].units.map((u: any) => u.status), ["started", "done", "done", "started"]);
  assert.equal((await b.send("")).json.last, "build");
  assert.equal((await b.send("units/quiz")).json.view.answered.a.over.how, "right", "an answer in the oldest format still counts");
});

test("looking at a file changes nothing, and says what would happen", async () => {
  const a = computer(), b = computer();
  fill(a);
  b.typed("task", "// other", 50); b.wrote("src/lib.rs", "// other", 1); b.is("quiz", "done", 1);
  const file = await a.export(), before = b.all(), { json } = await b.look(file);
  assert.equal(b.all(), before);
  assert.deepEqual(b.copies(), []);
  assert.deepEqual([json.here.finished, json.file.finished, json.merged.finished, json.news], [1, 2, 3, true]);
  assert.deepEqual(json.clashes, [{ unit: "task", what: "code", kept: "here", title: "Task" }, { unit: "build", what: "project", kept: "file", title: "Build" }]);
});

test("merging keeps the work of both sides, and the newer version where both changed the same thing", async () => {
  const a = computer(), b = computer();
  a.did("quiz", "answer", { question: "a", chosen: ["this"], correct: true, round: 1 }, 1); a.did("quiz", "answer", { question: "b", chosen: ["that"], correct: false, round: 1 }, 5);
  b.did("quiz", "answer", { question: "a", chosen: ["that"], correct: false, round: 1 }, 3);
  a.is("quiz", "started", 5); a.is("task", "done", 2); b.is("task", "review", 9); b.is("trace", "done", 3);
  a.typed("task", "// newer", 8); b.typed("task", "// older", 7);
  a.wrote("src/lib.rs", "// older", 7); b.wrote("src/lib.rs", "// newer", 8); b.wrote("src/more.rs", "// more", 6);
  await b.bring("merge", await a.export());
  const now = b.storage.everything("demo");
  assert.deepEqual(now.attempts.map(x => x.at.slice(14, 16)), ["01", "03", "05"], "in the order it happened");
  assert.deepEqual(now.progress.map(p => [p.unit, p.status]), [["quiz", "started"], ["task", "done"], ["trace", "done"]]);
  assert.equal(now.drafts[0].files[0].content, "// newer");
  assert.deepEqual([b.read("src/lib.rs"), b.read("src/more.rs")], ["// newer", "// more"]);
  // the same file once more has nothing new in it
  const file = await a.export(), before = b.all();
  assert.equal((await b.look(file)).json.news, false);
  await b.bring("merge", file);
  assert.equal(b.all(), before);
});

test("files that were only brought over do not count as changed since", async () => {
  const a = computer(), b = computer();
  a.wrote("src/lib.rs", "// first", 1);
  await b.bring("merge", await a.export()); // written here just now, but it is as old as it was there
  a.wrote("src/lib.rs", "// second", 2);
  await b.bring("merge", await a.export());
  assert.equal(b.read("src/lib.rs"), "// second");
  b.wrote("src/lib.rs", "// third", 3);
  await b.bring("merge", await a.export());
  assert.equal(b.read("src/lib.rs"), "// third");
});

test("everything can be undone, over and over", async () => {
  const a = computer(), b = computer();
  fill(a); fill(b);
  a.typed("task", "// a", 50); a.wrote("src/lib.rs", "// a", 50); rmSync(join(a.project, "src/deep"), { recursive: true });
  const first = b.all(), { json: { copy } } = await b.bring("replace", await a.export()), second = b.all();
  assert.equal(second, a.all());
  assert.match(copy, /-replace\.json$/);
  const back = await b.send("progress/restore", { name: copy });
  assert.equal(b.all(), first);
  await b.send("progress/restore", { name: back.json.copy });
  assert.equal(b.all(), second);
  assert.equal(b.copies().length, 3);
  const { copies } = (await b.send("progress")).json;
  assert.deepEqual(copies.map((c: any) => c.why), ["restore", "restore", "replace"]);
  assert.equal(copies.at(-1).summary.finished, 2);
});

test("a project that a replacement takes away is kept whole, and comes back whole", async () => {
  const a = computer(), b = computer();
  fill(b);
  b.wrote(".git/config", "[core]", 1); b.wrote("target/CACHEDIR.TAG", "", 1); b.wrote("huge.bin", Buffer.alloc(11 * 1024 * 1024), 1); symlinkSync("/etc/hosts", join(b.project, "link"));
  assert.deepEqual((await b.send("progress")).json.here.leftOut, ["build/.git", "build/huge.bin", "build/link"]);
  assert.doesNotMatch(await b.export(), /\[core\]|CACHEDIR/);
  const { json: { copy } } = await b.bring("replace", await a.export());
  assert.equal(existsSync(b.project), false);
  assert.equal((await b.send("units/build")).json.view.begun, false);
  await b.send("progress/restore", { name: copy });
  assert.equal(b.read("src/lib.rs"), "// mine");
  assert.deepEqual([b.read(".git/config"), statSync(join(b.project, "huge.bin")).size, existsSync(join(b.project, "link"))], ["[core]", 11 * 1024 * 1024, true]);
});

test("what a file does not carry is left alone when a project is changed", async () => {
  const a = computer(), b = computer();
  a.wrote("src/lib.rs", "// a", 9); b.wrote("src/lib.rs", "// b", 1); b.wrote("src/old/x.rs", "", 1); b.wrote(".git/HEAD", "ref", 1);
  await b.bring("replace", await a.export());
  assert.deepEqual([b.read("src/lib.rs"), b.read(".git/HEAD"), existsSync(join(b.project, "src/old"))], ["// a", "ref", false]);
});

test("a file that cannot be used is refused with a reason, and nothing changes", async () => {
  const a = computer(), b = computer(), other = computer(c => { c.id = "python"; c.title = "Python"; });
  fill(a); fill(b); other.is("quiz", "done", 1);
  const file = await a.export(), before = b.all(), database = readFileSync(join(a.data, "progress.db"), "latin1");
  const bad: [string, string, RegExp][] = [
    ["nothing", "", /empty/],
    ["cut off", file.slice(0, file.length / 2), /damaged: its end is missing/],
    ["one letter changed", file.replace("half", "hald"), /damaged, or it was changed/],
    ["some characters lost", file.replace("猫", "?"), /damaged, or it was changed/],
    ["another course", await other.export(), /another course, “Python”/],
    ["the name of the course changed", change(file, x => { x.course.id = "python"; }, false), /damaged/],
    ["a newer version", change(file, x => { x.formatVersion = 2; }), /newer version/],
    ["the database", database, /own database/],
    ["a zip", "PK\u0003\u0004", /zip/],
    ["a course", JSON.stringify(course()), /a course, not progress/],
    ["other JSON", "[1]", /not a progress file/], ["null", "null", /not a progress file/], ["text", "hello", /not a progress file/],
    ["an unknown status", change(file, x => { x.progress.progress[0].status = "nearly"; }), /damaged/],
    ["no date", change(file, x => { x.progress.attempts[0].at = "yesterday"; }), /damaged/],
    ...["../../out.rs", "/tmp/out.rs", "src/../../out.rs", ".git/config", "a/.GIT/hooks/x", "a\\b", "a//b", "./a", "a\u0000b"].map((path): [string, string, RegExp] => [`the path ${path}`, change(file, x => { x.progress.projects[0].files[0].path = path; }), /damaged/]),
    ["a unit that is a path", change(file, x => { x.progress.projects[0].unit = "../other"; }), /damaged/],
  ];
  for (const [what, text, why] of bad) for (const r of [await b.look(text), await b.bring("merge", text), await b.bring("replace", text)]) {
    assert.equal(r.status, 400, what);
    assert.match(r.json.error, why, what);
  }
  assert.equal((await b.send("progress/bring/burn", file)).status, 400);
  for (const name of ["../../progress.db", "x", `../demo/${"x"}.json`]) assert.equal((await b.send("progress/restore", { name })).status, 400);
  assert.equal(b.all(), before);
  assert.deepEqual(b.copies(), []);
});

test("a damaged copy is listed as damaged and never put back", async () => {
  const a = computer();
  fill(a);
  const { json: { copy } } = await a.bring("replace", await a.export()), path = join(a.data, "backups/demo", copy), before = a.all();
  writeFileSync(path, readFileSync(path, "utf8").slice(0, 500));
  assert.equal((await a.send("progress")).json.copies[0].summary, undefined);
  assert.match((await a.send("progress/restore", { name: copy })).json.error, /damaged/);
  assert.equal(a.all(), before);
});

test("if bringing it in fails half-way, everything is as it was", async () => {
  const a = computer(), b = computer();
  fill(a); fill(b);
  a.wrote("src/lib.rs", "// a", 50); a.wrote("new.rs", "// a", 50); a.wrote("zz/inside.rs", "// a", 50); a.typed("task", "// a", 50); rmSync(join(a.project, "picture.bin"));
  const outside = temp("outside");
  symlinkSync(outside, join(b.project, "zz")); // writing there would leave the project
  const before = b.all(), r = await b.bring("replace", await a.export());
  assert.equal(r.status, 500);
  assert.match(r.json.error, /through a link/);
  assert.equal(b.all(), before);
  assert.deepEqual(readdirSync(outside), []);
  assert.equal(b.copies().length, 1, "the copy that was made first stays");
  // a project that is new is taken away again, and one that was moved comes back
  const c = computer(k => { k.modules[0].units.push({ ...structuredClone(k.modules[0].units[3]), id: "zoo" }); }), d = computer(k => { k.modules[0].units.push({ ...structuredClone(k.modules[0].units[3]), id: "zoo" }); });
  d.wrote("src/lib.rs", "// d", 1); c.did("task", "hint", { hint: 0 }, 1);
  cpSync(a.project, join(c.data, "projects/demo/able"), { recursive: true }); cpSync(a.project, join(c.data, "projects/demo/zoo"), { recursive: true });
  mkdirSync(join(d.data, "projects/demo/zoo"), { recursive: true }); symlinkSync(outside, join(d.data, "projects/demo/zoo/zz"));
  const was = d.all();
  assert.equal((await d.bring("replace", await c.export())).status, 500);
  assert.equal(d.all(), was);
  assert.deepEqual(readdirSync(join(d.data, "projects/demo")).sort(), ["build", "zoo"]);
  assert.deepEqual(readdirSync(join(d.data, "projects/demo/zoo")), ["zz"]);
});

test("without a safe copy first, nothing is changed", async () => {
  const a = computer(), b = computer();
  fill(a); fill(b);
  writeFileSync(join(b.data, "backups"), "in the way");
  const before = b.all();
  assert.equal((await b.bring("replace", await a.export())).status, 500);
  assert.equal(b.all(), before);
});

test("history of units that left the course is kept, and other courses are not touched", async () => {
  const a = computer(), b = computer();
  fill(a);
  a.did("gone", "check", { passed: true }, 1); a.is("gone", "done", 1);
  b.storage.setProgress("python", "quiz", "done"); b.storage.setCheck("demo", { unit: "quiz", hash: "x", version: "y", ok: true, results: [] });
  const file = await a.export(), { json } = await b.look(file);
  assert.deepEqual([json.file.gone, json.file.finished], [1, 2]);
  await b.bring("replace", file);
  assert.equal(b.storage.progress("demo").gone, "done");
  assert.equal(b.storage.progress("python").quiz, "done");
  assert.equal(b.storage.checks("demo").length, 1);
});

// ---- together with resets
const reset = async (c: Computer, unit: string, minute: number) => {
  const { json } = await c.send("reset", { units: [unit] });
  // the app stamps a reset with the real time; ours has to fit the made-up clock
  const at = new Date(Date.UTC(2026, 11, 1, 10, minute)).toISOString(), db = new DatabaseSync(join(c.data, "progress.db"));
  db.prepare("UPDATE resets SET at = ? WHERE at = ?").run(at, json.at);
  db.close();
  return at;
};
const waiting = (c: Computer) => c.storage.resets("demo").map(r => [r.unit, r.saved.attempts.length, everyFile(c.storage.aside(r.id)).map(f => f[0])]);

test("what a reset set aside travels along, can be put back there, and can be undone", async () => {
  const a = computer(), b = computer();
  fill(a); fill(b);
  await reset(b, "quiz", 58); await reset(b, "trace", 59); // so that the ids differ between the two
  const before = [a.all(), b.all(), waiting(b)], at = await reset(a, "build", 50);
  a.wrote("src/lib.rs", "// second go", 55);
  const { json: { copy } } = await b.bring("replace", await a.export());
  assert.deepEqual(waiting(b), waiting(a));
  assert.equal(b.read("src/lib.rs"), "// second go");
  assert.equal((await b.send("put-back", { at })).status, 200);
  assert.equal(b.read("src/lib.rs"), "// mine");
  await b.send("progress/restore", { name: copy });
  assert.deepEqual([b.all(), waiting(b)], [before[1], before[2]]);
});

test("a project that waits after a reset is kept whole when a replacement takes it away", async () => {
  const a = computer(), b = computer();
  fill(b); b.wrote(".git/config", "[core]", 1);
  await reset(b, "build", 50);
  const { json: { copy } } = await b.bring("replace", await a.export());
  assert.deepEqual([b.storage.resets("demo"), readdirSync(join(b.data, "resets"))], [[], []]);
  await b.send("progress/restore", { name: copy });
  const [{ id }] = b.storage.resets("demo");
  assert.equal(readFileSync(join(b.storage.aside(id), ".git/config"), "utf8"), "[core]");
});

test("merging an older file does not bring back what was reset since", async () => {
  const a = computer(), b = computer();
  fill(a);
  const old = await a.export();
  await reset(a, "build", 50); await reset(a, "trace", 51); await reset(a, "task", 52);
  const before = [a.all(), waiting(a)], { json } = await a.look(old);
  assert.equal(json.news, false);
  assert.deepEqual(json.clashes.map((c: any) => [c.unit, c.what, c.kept]), [["build", "reset", "here"], ["task", "reset", "here"], ["trace", "reset", "here"]]);
  await a.bring("merge", old);
  assert.deepEqual([a.all(), waiting(a)], before);
  // the other way round: the file has the reset, and work was done here before and after it
  fill(b);
  b.did("task", "check", { passed: true }, 57); b.typed("task", "// after", 57);
  await b.bring("merge", await a.export());
  assert.deepEqual(waiting(b), waiting(a));
  const now = b.storage.everything("demo");
  assert.deepEqual(now.attempts.filter(x => x.unit === "task").length, 1);
  assert.deepEqual(now.progress.map(p => [p.unit, p.status]), [["quiz", "started"], ["task", "started"]]);
  assert.equal(now.drafts[0].files[0].content, "// after");
  assert.equal(existsSync(b.project), false);
});

test("nothing is brought in while code still runs, because its result would land in other work", { timeout: 60_000 }, async () => {
  const a = computer(), b = computer();
  fill(a); fill(b);
  const file = await a.export(), { copy } = (await b.bring("replace", file)).json, before = b.all();
  const running = b.send("units/task/check", { files: [{ path: "src/lib.rs", content: "pub fn one() -> i32 { 1 }" }] });
  await new Promise(r => setTimeout(r, 50));
  for (const r of [await b.bring("merge", file), await b.bring("replace", file), await b.send("progress/restore", { name: copy })]) {
    assert.equal(r.status, 409);
    assert.match(r.json.error, /still running in “Task”/);
  }
  assert.deepEqual([b.all(), b.copies()], [before, [copy]]);
  assert.equal((await running).json.result.passed, true);
  assert.equal((await b.bring("replace", file)).status, 200);
});

test("an answer removed from Set aside stays removed in a file, in a merge and after a reset", async () => {
  const a = computer(), b = computer(), listed = async (c: Computer) => (await c.send("reviews")).json.map((r: any) => r.unit);
  const remove = async (c: Computer, unit: string) => { const { at } = (await c.send("reviews")).json.find((r: any) => r.unit === unit); assert.equal((await c.send("reviews/remove", { unit, at, removed: true })).status, 200); };
  // "hidden" is not in the course
  for (const c of [a, b]) for (const [i, unit] of ["task", "build", "hidden"].entries()) c.did(unit, "dispute", { files: [], note: "", shown: "no" }, i);
  await reset(a, "build", 50);
  const old = await a.export();
  await b.bring("replace", old);
  const full = b.all();
  await remove(a, "hidden"); await remove(a, "build");
  assert.deepEqual(await listed(a), ["task"]);

  const file = await a.export(), look = (await b.look(file)).json;
  assert.deepEqual([look.news, look.clashes], [true, []], "a removal alone is worth merging");
  const merged = await b.bring("merge", file);
  assert.equal(b.all(), a.all());
  await b.send("progress/restore", { name: merged.json.copy });
  assert.equal(b.all(), full, "undoing the merge brings the answers back");
  await b.bring("replace", file);
  assert.equal(b.all(), a.all());

  const before = a.all();
  assert.equal((await a.look(old)).json.news, false);
  await a.bring("merge", old);
  assert.equal(a.all(), before, "an older file does not bring them back");
});
