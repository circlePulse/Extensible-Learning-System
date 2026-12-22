import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { createApp } from "../engine/server.ts";
import { openStorage } from "../engine/storage.ts";
import { course, onDisk, temp, unit } from "./helpers.ts";

const port = 4997, headers = { host: `localhost:${port}`, "x-els": "1" };
type Files = Record<string, string | Buffer>;

function app(folders: string[] = []) {
  const data = temp("data"), storage = openStorage(data), app = createApp({ folders, storage, port });
  const read = async (r: Response) => ({ status: r.status, json: await r.json() as any });
  const post = async (path: string, body: unknown) => read(await app.request(`http://localhost:${port}/api/${path}`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }));
  return {
    data, storage, post,
    get: async (path: string) => read(await app.request(`http://localhost:${port}/api/${path}`, { headers })),
    look: async (files: Files) => {
      const form = new FormData();
      form.append("paths", JSON.stringify(Object.keys(files)));
      for (const content of Object.values(files)) form.append("file", new Blob([content as any]));
      return read(await app.request(`http://localhost:${port}/api/library/look`, { method: "POST", headers, body: form }));
    },
    waiting: () => existsSync(join(data, "courses/.waiting")) ? readdirSync(join(data, "courses/.waiting")) : [],
  };
}
// a course with one of its files beside it
function files(change?: (c: any) => void): Files {
  const c = course();
  c.id = "added"; c.title = "Added";
  unit(c, "trace").code = "fn main() {\n}\n";
  unit(c, "task").solutions[0].files = [{ path: "src/lib.rs", from: "code/one.rs" }];
  change?.(c);
  return { "course.json": JSON.stringify(c), "code/one.rs": "pub fn one() -> i32 { 1 }" };
}
const within = (folder: string, f: Files): Files => Object.fromEntries(Object.entries(f).map(([k, v]) => [`${folder}/${k}`, v]));

function zip(files: Files, change: { method?: number; flags?: number; size?: number; mode?: number } = {}): Buffer {
  const parts: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const [path, content] of Object.entries(files)) {
    const data = Buffer.from(content as any), packed = deflateRawSync(data), name = Buffer.from(path), head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(name.length, 26);
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(change.flags ?? 0, 8); entry.writeUInt16LE(change.method ?? 8, 10); entry.writeUInt32LE(crc32(data), 16); entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(change.size ?? data.length, 24);
    entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(((change.mode ?? 0) << 16) >>> 0, 38); entry.writeUInt32LE(at, 42);
    parts.push(head, name, packed); list.push(entry, name); at += 30 + name.length + packed.length;
  }
  const end = Buffer.alloc(22), dir = Buffer.concat(list);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

test("a course can be added from a folder, a zip file or a single file", async () => {
  const alone = files(c => { unit(c, "task").solutions[0].files = [{ path: "src/lib.rs", content: "pub fn one() -> i32 { 1 }" }]; });
  const f = files(), folder = temp("zip");
  for (const [path, content] of Object.entries(within("added-main", f))) { mkdirSync(dirname(join(folder, path)), { recursive: true }); writeFileSync(join(folder, path), content); }
  symlinkSync("/etc/hosts", join(folder, "added-main/link"));
  execFileSync("zip", ["-qry", "all.zip", "added-main"], { cwd: folder });
  const ways: Record<string, Files> = {
    folder: within("added-main", f), "bare folder": f, "single file": { "my course.json": alone["course.json"] },
    zip: { "x.zip": zip(within("added-main", f)) }, "bare zip": { "x.zip": zip(f) }, "a zip made by a zip program": { "all.zip": readFileSync(join(folder, "all.zip")) },
    "a zip made on a Mac": { "x.zip": zip({ ...within("added", f), "__MACOSX/added/._course.json": "x", "__MACOSX/course.json": "x", "added/.DS_Store": "x" }) },
  };
  for (const [way, chosen] of Object.entries(ways)) {
    const a = app(), offer = await a.look(chosen);
    assert.equal(offer.status, 200, `${way}: ${offer.json.error}`);
    assert.deepEqual([offer.json.errors, offer.json.id, offer.json.title, offer.json.units, offer.json.modules, offer.json.language, offer.json.unchecked], [[], "added", "Added", 4, 1, "rust", 4], way);
    assert.deepEqual((await a.get("courses")).json, [], "it is only there once it was accepted");
    assert.deepEqual((await a.post("library/add", { token: offer.json.token })).json, { id: "added" });
    assert.equal((await a.get("courses")).json[0].title, "Added");
    assert.equal((await a.get("courses/added/units/quiz")).json.check.state, "unchecked");
    assert.deepEqual(a.waiting(), []);
    assert.equal(existsSync(join(a.data, "courses/added/link")), false);
  }
});

test("a course that does not load is not added, and says what is wrong", async () => {
  const a = app();
  const wrong: [string, Files, RegExp][] = [
    ["a missing file", { "course.json": files()["course.json"] }, /code\/one\.rs is missing/],
    ["a mistake", files(c => { c.modules[0].units[0].passAt = 7; }), /passAt/],
    ["an unknown unit type", files(c => { c.modules[0].units[0].type = "karaoke"; }), /modules/],
    ["another language", files(c => { c.runner.id = "cobol"; }), /needs “cobol”, which this app can't run. It can run: rust/],
    ["a newer format", files(c => { c.formatVersion = 2; }), /newer version of the app/],
    ["a file outside of it", files(c => { unit(c, "task").solutions[0].files[0].from = "../../../progress.db"; }), /plain relative path/],
    ["broken JSON", { "c/course.json": "{" }, /could not be read/],
  ];
  for (const [what, f, why] of wrong) {
    const { status, json } = await a.look(f);
    assert.deepEqual([status, json.token], [200, undefined], what);
    assert.match(json.errors.join("\n"), why, what);
  }
  const refused: [string, Files, RegExp][] = [
    ["no course", { "a/readme.md": "x", "a/b.rs": "x" }, /no course\.json/],
    ["two courses", { ...within("a", files()), ...within("b", files()) }, /more than one course in it: a, b/],
    ["a picture", { "a.png": "\u0089PNG" }, /not a course/],
    ["progress", { "p.json": '{"format":"els-progress"}' }, /progress file, not a course/],
    ["empty", { "a.zip": "" }, /empty/],
    ["a way out", { ...files(), "../../evil.rs": "x" }, /can't be used/], ["an absolute path", { ...files(), "/tmp/evil.rs": "x" }, /can't be used/],
    ["a way out of a zip", { "x.zip": zip({ ...files(), "../../../evil.rs": "x" }) }, /can't be used/],
    ["names that are one on a Mac", { ...files(), "Code/One.rs": "x" }, /same name/],
    ["half a zip", { "x.zip": zip(files()).subarray(0, 300) }, /damaged/],
    ["a zip that lies about a size", { "x.zip": zip(files(), { size: 5 }) }, /damaged/],
    ["a zip that promises too much", { "x.zip": zip(files(), { size: 0xfffffff0 }) }, /far more/],
    ["a locked zip", { "x.zip": zip(files(), { flags: 1 }) }, /password/],
    ["a strange zip", { "x.zip": zip(files(), { method: 12 }) }, /can't read/],
    ["a zip with nothing but links", { "x.zip": zip(files(), { mode: 0o120777 }) }, /no course\.json/],
  ];
  const damaged = zip(files()); damaged[60] ^= 0xff;
  refused.push(["a zip with a wrong byte", { "x.zip": damaged }, /damaged/]);
  for (const [what, f, why] of refused) {
    const { status, json } = await a.look(f);
    assert.equal(status, 400, what);
    assert.match(json.error, why, what);
  }
  assert.deepEqual(a.waiting(), []);
  assert.deepEqual((await a.get("courses")).json, []);
  assert.equal(existsSync(join(a.data, "evil.rs")), false);
});

test("a new version of an added course takes its place, and progress stays", async () => {
  const a = app(), first = await a.look(files());
  await a.post("library/add", { token: first.json.token });
  a.storage.setProgress("added", "trace", "done");
  const second = await a.look(files(c => { unit(c, "quiz").title = "Better quiz"; c.modules[0].units.splice(3, 1, { ...unit(c, "trace"), id: "more" }); }));
  assert.deepEqual(second.json.replaces, { changed: 1, added: 1, removed: 1 });
  await a.post("library/add", { token: second.json.token });
  const { json } = await a.get("courses/added");
  assert.deepEqual(json.modules[0].units.map((u: any) => [u.title, u.status]), [["Better quiz", undefined], ["Trace", "done"], ["Task", undefined], ["Trace", undefined]]);
  const [earlier] = readdirSync(join(a.data, "courses/.earlier"));
  assert.match(readFileSync(join(a.data, "courses/.earlier", earlier, "course.json"), "utf8"), /"Quiz"/);
  assert.equal((await a.get("courses")).json.length, 1);
});

test("a course that is kept elsewhere is not doubled", async () => {
  const own = onDisk(course()), a = app([own.folder]), { json } = await a.look({ "course.json": JSON.stringify(course()) });
  assert.equal(json.token, undefined);
  assert.match(json.errors[0], /already here/);
  assert.ok(json.errors[0].includes(own.folder));
});

test("a course that was not accepted leaves nothing behind", async () => {
  const a = app(), one = await a.look(files());
  assert.equal(a.waiting().length, 1);
  await a.post("library/discard", { token: one.json.token });
  assert.deepEqual(a.waiting(), []);
  assert.match((await a.post("library/add", { token: one.json.token })).json.error, /not waiting/);
  for (const token of ["../../x", "", "."]) for (const what of ["add", "discard"]) assert.equal((await a.post(`library/${what}`, { token })).status, 400);
  await a.look(files());
  createApp({ folders: [], storage: a.storage, port });
  assert.deepEqual(a.waiting(), [], "what was left waiting is gone after a restart");
});
