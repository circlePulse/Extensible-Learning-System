// Outside libraries: fetched once, built once, and from then on used without internet.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { bindRunner } from "../engine/bind.ts";
import { judge } from "../engine/code-task.ts";
import { isBroken, parseCourse } from "../engine/load.ts";
import { discard, lock, makeReady } from "../runners/rust/libraries.ts";
import { course, temp, unit } from "./helpers.ts";

const reachable = await fetch("https://index.crates.io/config.json", { signal: AbortSignal.timeout(15_000) }).then(r => r.ok, () => false);
const online = { skip: !reachable && "needs the internet once", timeout: 300_000 };
const libraryFolder = temp("libraries"), work = temp("library-work"), copies = join(work, String(process.pid), "with-libraries");
const list = { itoa: "1", "cfg-if": { version: "1" } }, use = `pub fn one() -> i32 { itoa::Buffer::new().format(1).parse().unwrap() }`;
const cargo = (lines: string) => ({ path: "Cargo.toml", content: `[package]\nname = "exercise"\nversion = "0.1.0"\nedition = "2024"\n\n[dependencies]\n${lines}` });

// The demo course with two libraries. "task" uses one of them, and "edit" is the same with a Cargo.toml to fill in.
let file: string | undefined;
async function withLibraries(change?: (c: any) => void) {
  const c = course(), folder = temp("course"), task = unit(c, "task");
  c.libraries = list; task.libraries = ["itoa"]; task.solutions[0].files[0].content = use;
  c.modules[0].units.push({ ...structuredClone(task), id: "edit", files: [...task.files, { ...cargo(""), editable: true }] });
  change?.(c);
  file ??= await lock(list, work);
  writeFileSync(join(folder, "Cargo.lock"), file);
  const loaded = parseCourse(c, folder);
  assert.ok(!isBroken(loaded), JSON.stringify(loaded));
  const runner = bindRunner(loaded.course, work, { libraryFolder }), tests = task.tests;
  const ask = (id: string, code: string, more: { path: string; content: string }[] = []) => judge(runner.for(unit(loaded.course as any, id)), { files: [{ path: "src/lib.rs", content: code }, ...more], tests });
  const libraries = { folder: libraryFolder, course: "demo", list, lock: file, sets: [["itoa"]], use: ["itoa"], others: false } as Parameters<typeof makeReady>[0];
  return { ask, loaded, runner, libraries };
}
// As on a computer without internet: every address leads nowhere. Nothing that is here already may need one.
async function unplugged<T>(what: () => Promise<T>): Promise<T> {
  const before = { ...process.env }, names = ["https_proxy", "HTTPS_PROXY", "http_proxy", "HTTP_PROXY", "ALL_PROXY", "CARGO_HTTP_PROXY"];
  for (const n of names) process.env[n] = "http://127.0.0.1:9";
  process.env.CARGO_NET_RETRY = "0";
  try { return await what(); } finally { for (const n of [...names, "CARGO_NET_RETRY"]) if (before[n] === undefined) delete process.env[n]; else process.env[n] = before[n]; }
}

test("without internet, libraries that are not here yet are a problem with the setup and no wrong answer", online, async () => {
  const { ask, runner, loaded } = await withLibraries();
  await unplugged(async () => {
    const v = await ask("task", use);
    assert.deepEqual([v.passed, v.problem, v.tests!.problem!.title], [false, true, "The course's libraries are not here yet"]);
    assert.match(v.tests!.problem!.detail, /Connect to the internet and try again/);
    assert.equal((await runner.for(unit(loaded.course as any, "task")).librariesMissing())!.title, "The course's libraries are not here yet");
    // what needs no library goes on working
    assert.equal((await judge(runner, { files: [{ path: "src/lib.rs", content: "pub fn one() -> i32 { 1 }" }], tests: unit(loaded.course as any, "task").tests })).passed, true);
  });
});
test("Setup says that they could not be fetched, and does not go on asking forever", online, async () => {
  const { runner } = await withLibraries();
  await unplugged(async () => {
    let row: any;
    for (let i = 0; i < 300 && (!row || row.busy); i++) { row = (await runner.setup()).tools.find(t => t.name === "Libraries"); await new Promise(r => setTimeout(r, 100)); }
    assert.deepEqual([row.ok, row.busy, row.some], [false, false, true]);
    assert.match(row.fix, /not here yet[\s\S]*Connect to the internet/);
  });
});
test("they are fetched once, and work without internet from then on", online, async () => {
  const { ask } = await withLibraries();
  assert.equal((await ask("task", use)).passed, true); // and the failure before is forgotten
  await unplugged(async () => {
    assert.equal((await ask("task", use)).passed, true);
    assert.equal((await ask("task", "pub fn one() -> i32 { itoa::Buffer::new().format(2).parse().unwrap() }")).passed, false);
    // another copy of the app, or the same one after a restart, finds them too
    const other = bindRunner((await withLibraries()).loaded.course, temp("other"), { libraryFolder });
    assert.equal((await other.for(unit((await withLibraries()).loaded.course as any, "task")).run({ files: [{ path: "src/main.rs", content: 'fn main() { println!("{}", itoa::Buffer::new().format(7)) }' }] })).stdout, "7\n");
  });
});
test("a unit gets the libraries it names, and no others", online, async () => {
  const { ask } = await withLibraries();
  const v = await ask("task", "pub fn one() -> i32 { cfg_if::cfg_if! { if #[cfg(unix)] { 1 } else { 1 } } }");
  assert.equal(v.tests!.state, "build-failed");
});
test("an own Cargo.toml decides, and mistakes in it are explained in its words", online, async () => {
  const { ask, libraries } = await withLibraries(), toml = async (lines: string, code = use) => ask("edit", code, [cargo(lines)]);
  await makeReady(libraries);
  await unplugged(async () => {
    for (const lines of ['itoa = "1"\n', 'itoa = "1.0"\n', 'itoa = { version = "1" }\n', 'itoa = "*"\n']) assert.equal((await toml(lines)).passed, true, lines);
    assert.equal((await toml('number = { package = "itoa", version = "1" }\n', use.replace("itoa::", "number::"))).passed, true);
    const says = async (lines: string) => { const { tests } = await toml(lines); assert.equal(tests!.state, "build-failed", JSON.stringify(tests)); return tests!.diagnostics.map(d => `${d.message}\n${d.rendered}`).join("\n"); };
    assert.match(await says(""), /itoa/);
    assert.match(await says('itoaa = "1"\n'), /itoaa[\s\S]*itoa/);
    assert.match(await says('itoa = "7"\n'), /itoa[\s\S]*7/);
    assert.match(await says('serde = "1"\n'), /serde/);
    assert.match(await says('itoa = "=1.0.0"\n'), /The libraries here are: itoa 1\.0\.[1-9]\d*, cfg-if 1\.\d+\.\d+/); // the versions that are really there
    assert.match(await says('itoa = { version = "1", features = ["no-panic"] }\n'), /`itoa` needs `no-panic` for the features that this line asks for, and that is not here\. Here, `itoa` only has the features that it comes with/);
    const other = (await toml('itoa = "1"\nregex-lite = "0.1"\n')).tests!.diagnostics[0]; // it names the line, and what there is
    assert.deepEqual([other.spans[0]?.path, other.spans[0]?.line], ["Cargo.toml", 8]);
    assert.match(other.message, /regex-lite.*The libraries here are: itoa/);
    assert.match(await says("itoa = 1\n"), /Cargo\.toml/);
    assert.match(await says('itoa = "1"\nitoa = "1"\n'), /duplicate|twice/i);
  });
});
test("a project may bring in more than the course lists, while there is internet", online, async () => {
  const { loaded } = await withLibraries(c => { unit(c, "build").libraries = ["itoa"]; }), runner = bindRunner(loaded.course, work, { libraryFolder }).for(unit(loaded.course as any, "build"));
  const files = [cargo('itoa = "1"\nfnv = "1"\n'), { path: "src/main.rs", content: 'use std::hash::Hasher;\nfn main() { println!("{} {}", itoa::Buffer::new().format(7), fnv::FnvHasher::default().finish() != 0); }' }];
  assert.equal(await runner.librariesMissing(), undefined);
  await unplugged(async () => { const r = await runner.run({ files }); assert.equal(r.state, "build-failed", JSON.stringify(r)); assert.match(r.diagnostics[0].message, /`fnv`.*needs the internet/); assert.equal(r.diagnostics[0].spans[0].line, 8); });
  const r = await runner.run({ files });
  assert.deepEqual([r.state, r.stdout], ["ok", "7 true\n"], JSON.stringify(r.diagnostics));
  await unplugged(async () => assert.equal((await runner.run({ files })).stdout, "7 true\n")); // and it stays
});
test("a folder that is empty, half finished or damaged is made again", online, async () => {
  const { ask, libraries } = await withLibraries(), ready = await makeReady(libraries), code = (n: number) => `${use} // ${n}`;
  assert.ok(ready.ok);
  await unplugged(async () => {
    rmSync(ready.target, { recursive: true });
    rmSync(join(ready.id, "finished"));
    assert.equal((await ask("task", code(1))).passed, true); // stopped halfway
    rmSync(ready.id, { recursive: true });
    mkdirSync(ready.id, { recursive: true });
    assert.equal((await ask("task", code(2))).passed, true); // empty
    const spoil = (folder: string, kind: RegExp) => { const all = (readdirSync(folder, { recursive: true }) as string[]).filter(f => kind.test(f)); assert.ok(all.length, `${kind}`); for (const f of all) { writeFileSync(join(folder, f), "nonsense"); utimesSync(join(folder, f), 1, 1); } };
    for (const [n, kind] of [/\.rmeta$/, /\.rlib$/].entries()) {
      spoil(join(ready.target, "debug"), kind); // what everybody starts from
      rmSync(copies, { recursive: true, force: true });
      assert.equal((await ask("task", code(3 + n))).passed, true, String(kind));
      spoil(join(copies, "main/debug"), kind); // only the copy of one place
      assert.equal((await ask("task", code(5 + n))).passed, true, String(kind));
    }
  });
});
test("a library that was damaged after it was fetched is fetched again", online, async () => {
  const { libraries } = await withLibraries(), ready = await makeReady(libraries), sources = join(libraryFolder, "cargo/registry/src");
  assert.ok(ready.ok);
  const toml = (readdirSync(sources, { recursive: true }) as string[]).find(f => /itoa-[\d.]+[\\/]Cargo\.toml$/.test(f))!;
  writeFileSync(join(sources, toml), "");
  await discard(libraries);
  const again = await makeReady(libraries);
  assert.ok(again.ok, JSON.stringify(again));
  assert.ok(statSync(join(sources, toml)).size > 0);
  // without internet, what was fetched is unpacked again, and one damaged library does not cost the others
  writeFileSync(join(sources, toml), "");
  await discard(libraries);
  const packed = join(libraryFolder, "cargo/registry/cache"), all = () => (readdirSync(packed, { recursive: true }) as string[]).filter(f => f.endsWith(".crate")).sort(), before = all();
  await unplugged(async () => {
    const mended = await makeReady(libraries);
    assert.ok(mended.ok, JSON.stringify(mended));
    const one = before.find(f => /itoa/.test(f))!, good = readFileSync(join(packed, one));
    writeFileSync(join(packed, one), "nonsense"); writeFileSync(join(sources, toml), "");
    await discard(libraries);
    assert.equal((await makeReady(libraries)).ok, false);
    assert.deepEqual(all(), before);
    writeFileSync(join(packed, one), good);
    assert.equal((await makeReady(libraries)).ok, true);
  });
  // with internet, that one is fetched again
  writeFileSync(join(packed, before.find(f => /itoa/.test(f))!), "nonsense"); writeFileSync(join(sources, toml), "");
  await discard(libraries);
  assert.equal((await makeReady(libraries)).ok, true);
});
test("two that ask at once make them only once, and several slots do not mix", online, async () => {
  const { libraries, loaded } = await withLibraries();
  await discard(libraries);
  const slots = ["a", "b", "c"].map(slot => bindRunner(loaded.course, work, { slot, libraryFolder }).for(unit(loaded.course as any, "task")));
  const said = await Promise.all(slots.map((r, i) => r.run({ files: [{ path: "src/main.rs", content: `fn main() { println!("{}", itoa::Buffer::new().format(${i})) }` }] })));
  assert.deepEqual(said.map(r => [r.state, r.stdout]), [["ok", "0\n"], ["ok", "1\n"], ["ok", "2\n"]]);
  assert.deepEqual(readdirSync(join(libraryFolder, "built")).length, 1);
});
test("what a learner built with libraries is never used for the next answer", online, async () => {
  const { ask } = await withLibraries();
  assert.equal((await ask("task", use)).passed, true);
  const later = new Date(Date.now() + 2 * 60 * 60 * 1000);
  for (const f of readdirSync(copies, { recursive: true, encoding: "utf8" })) if (existsSync(join(copies, f))) utimesSync(join(copies, f), later, later);
  assert.equal((await ask("task", use.replace("format(1)", "format(3)"))).passed, false);
});
test("Setup says how far the libraries are", online, async () => {
  const { runner, libraries } = await withLibraries();
  await makeReady(libraries);
  let row: any; // Setup looks at all of them, in the course's order
  for (let i = 0; i < 100 && !row?.ok; i++) { row = (await runner.setup()).tools.find(t => t.name === "Libraries"); await new Promise(r => setTimeout(r, 100)); }
  assert.deepEqual([row.ok, row.found, row.some], [true, "itoa, cfg-if", true]);
});

test("the list of libraries is checked when the course is opened", () => {
  const errors = (change: (c: any) => void, withLock = true) => { const c = course(), folder = temp("list"); c.libraries = list; unit(c, "task").libraries = ["itoa"]; change(c); if (withLock) writeFileSync(join(folder, "Cargo.lock"), "version = 4\n"); const l = parseCourse(c, folder); return isBroken(l) ? l.errors.join("\n") : ""; };
  assert.equal(errors(() => {}), "");
  assert.match(errors(() => {}, false), /Cargo\.lock/);
  assert.match(errors(c => { unit(c, "task").libraries = ["serde"]; }), /serde/);
  assert.match(errors(c => { delete c.libraries; }), /itoa/);
  assert.match(errors(c => { c.libraries = { itoa: "^1" }; }), /itoa/);
});
test("another version of a library makes only the units that use it unchecked", () => {
  const folder = temp("hash"), hashes = (change: (c: any) => void, locked = "a") => { const c = course(); c.libraries = structuredClone(list); unit(c, "task").libraries = ["itoa"]; change(c); writeFileSync(join(folder, "Cargo.lock"), locked); return (parseCourse(c, folder) as any).hashes; };
  const now = hashes(() => {}), newer = hashes(c => { c.libraries.itoa = "1.1"; }), locked = hashes(() => {}, "b"), plain = (parseCourse(course(), folder) as any).hashes;
  assert.notEqual(newer.task, now.task); assert.notEqual(locked.task, now.task);
  for (const id of ["quiz", "build"]) assert.deepEqual([newer[id], locked[id], plain[id]], [now[id], now[id], now[id]]);
});
