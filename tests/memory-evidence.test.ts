import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import kind from "../diagrams/memory/diagram.ts";
import { allUnits, isBroken, loadCourse } from "../engine/load.ts";
import { bindRunner } from "../engine/bind.ts";
import type { Diagnostic, RunReport } from "../engine/types.ts";
import { unitType } from "../engine/registry.ts";
import { judge, memoryEvidence } from "../runners/rust/memory-evidence.ts";
import { record, type Recording } from "../runners/rust/memory-probe.ts";
import { memoryRules } from "../runners/rust/memory-rules.ts";
import { namesAt, outline } from "../runners/rust/outline.ts";
import { temp } from "./helpers.ts";
import { spoilt } from "./spoil.ts";

const work = temp("memory");
let files = 0;
const start = (command: string, args: string[], timeout?: number) => new Promise<{ code: number | null; stdout: string; stderr: string }>(resolve => {
  const child = spawn(command, args, { timeout, killSignal: "SIGKILL" }), out: Buffer[] = [], err: Buffer[] = [];
  child.stdout.on("data", d => out.push(d)); child.stderr.on("data", d => err.push(d));
  child.on("close", code => resolve({ code, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() }));
});
async function rustc(code: string, more: string[]): Promise<RunReport & { program: string }> {
  const folder = join(work, String(files++)), file = join(folder, "main.rs"), program = join(folder, "program");
  mkdirSync(folder); writeFileSync(file, code);
  const done = await start("rustc", ["--edition", "2024", "--error-format=json", ...more, "-o", program, file]);
  const diagnostics: Diagnostic[] = done.stderr.split("\n").filter(l => l.startsWith("{")).map(l => JSON.parse(l)).filter(m => m.level === "error" && !/^aborting/.test(m.message)).map(m => ({
    level: "error", code: m.code?.code, message: m.message, rendered: m.rendered,
    spans: m.spans.map((s: any) => ({ path: s.file_name, line: s.line_start, column: s.column_start, endLine: s.line_end, endColumn: s.column_end, primary: s.is_primary })),
  }));
  return { state: done.code ? "build-failed" : "ok", diagnostics, stdout: "", stderr: "", program };
}
const tools = {
  compile: (code: string) => rustc(code, ["--emit=metadata"]),
  run: async (code: string): Promise<RunReport> => {
    const built = await rustc(code, []);
    if (built.state !== "ok") return built;
    const done = await start(built.program, [], 3000);
    return { ...built, stdout: done.stdout, stderr: done.stderr, state: done.code === 0 ? "ok" : done.code === null ? "timed-out" : "crashed" };
  },
};

// ---- pictures, written briefly
const v = (name: string, value?: string, more = {}) => ({ id: name, name, value, ...more });
const own = (name: string, to: string, more = {}) => ({ id: name, name, pointsTo: to, ...more });
const see = (name: string, to: string, more = {}) => ({ id: name, name, pointsTo: { to, kind: "shared" }, ...more });
const cells = (id: string, ...values: (string | object)[]) => values.map((x, i) => ({ id: `${id}${i}`, ...(typeof x === "string" ? { value: x } : x) }));
const scene = (stack: [string, ...object[]][], heap: object[] = [], fixed: object[] = []) => ({ stack: stack.map(([frame, ...slots]) => ({ frame, slots })), heap, static: fixed });
const step = (line: number, s: object, output?: string) => ({ line, note: "…", output, scene: s });

const pictures: Record<string, { code: string; steps: object[] }> = {
  "two owners that count": {
    code: 'use std::rc::Rc;\nfn main() {\n    let a = Rc::new(String::from("hi"));\n    let b = Rc::clone(&a);\n    drop(a);\n    println!("{b}");\n}\n',
    steps: [
      step(3, scene([["main", own("a", "rc")]], [{ id: "rc", cells: [{ id: "in", pointsTo: "t" }], counts: { strong: 1, weak: 0 } }, { id: "t", value: "hi" }])),
      step(4, scene([["main", own("a", "rc"), own("b", "rc")]], [{ id: "rc", cells: [{ id: "in", pointsTo: "t" }], counts: { strong: 2, weak: 0 } }, { id: "t", value: "hi" }])),
      step(5, scene([["main", { id: "a", name: "a", state: "moved" }, own("b", "rc")]], [{ id: "rc", cells: [{ id: "in", pointsTo: "t" }], counts: { strong: 1, weak: 0 } }, { id: "t", value: "hi" }])),
      step(7, scene([["main", { id: "b", name: "b", state: "dropped" }]], [{ id: "rc", cells: [{ id: "in" }], state: "freed" }, { id: "t", value: "hi", state: "freed" }]), "hi\n"),
    ],
  },
  "a chain of boxes": {
    code: "enum List {\n    Cons(i32, Box<List>),\n    Nil,\n}\nuse List::{Cons, Nil};\nfn main() {\n    let list = Cons(1, Box::new(Cons(2, Box::new(Nil))));\n    if let Cons(n, _) = &list { println!(\"{n}\"); }\n}\n",
    steps: [step(7, scene([["main", { id: "list", name: "list", fields: [{ id: "k", name: "which", value: "Cons" }, { id: "n", name: "0", value: "1" }, { id: "r", name: "1", pointsTo: "b1" }] }]], [
      { id: "b1", cells: [{ id: "b1k", value: "Cons" }, { id: "b1n", name: "0", value: "2" }, { id: "b1r", name: "1", pointsTo: "b2" }] }, { id: "b2", cells: [{ id: "b2k", value: "Nil" }] },
    ])), step(8, scene([["main", { id: "list", name: "list", fields: [{ id: "k", name: "which", value: "Cons" }, { id: "n", name: "0", value: "1" }, { id: "r", name: "1", pointsTo: "b1" }] }]], [
      { id: "b1", cells: [{ id: "b1k", value: "Cons" }, { id: "b1n", name: "0", value: "2" }, { id: "b1r", name: "1", pointsTo: "b2" }] }, { id: "b2", cells: [{ id: "b2k", value: "Nil" }] },
    ]), "1\n")],
  },
  "a text that is part of the program": {
    code: 'fn main() {\n    let name = "tide";\n    let end = &name[2..];\n    println!("{name} {end}");\n}\n',
    steps: [step(2, scene([["main", see("name", "s", { type: "&str" })]], [], [{ id: "s", value: "tide" }])), step(4, scene([["main", see("name", "s", { type: "&str" })]], [], [{ id: "s", value: "tide" }]), "tide de\n")],
  },
  "a function that calls itself": {
    code: 'fn down(n: u8) -> u8 {\n    if n == 0 { return 0; }\n    down(n - 1)\n}\nfn main() {\n    let r = down(2);\n    println!("{r}");\n}\n',
    steps: [
      step(1, scene([["main"], ["down", v("n", "2")]])),
      step(1, scene([["main"], ["down", v("n", "2")], ["down", v("n", "1", { id: "n1" })]])),
      step(1, scene([["main"], ["down", v("n", "2")], ["down", v("n", "1", { id: "n1" })], ["down", v("n", "0", { id: "n2" })]])),
      step(6, scene([["main", v("r", "0")]])),
      step(7, scene([["main", v("r", "0")]]), "0\n"),
    ],
  },
  "a loop, twice around": {
    code: 'fn main() {\n    let mut sum = 0;\n    for n in 1..=3 {\n        let text = format!("{n}");\n        sum += text.len();\n    }\n    println!("{sum}");\n}\n',
    steps: [
      step(4, scene([["main", v("sum", "0"), v("n", "1"), own("text", "t1")]], [{ id: "t1", value: "1" }])),
      step(5, scene([["main", v("sum", "1"), v("n", "1"), own("text", "t1")]], [{ id: "t1", value: "1" }])),
      step(4, scene([["main", v("sum", "1"), v("n", "2"), own("text", "t2")]], [{ id: "t1", value: "1", state: "freed" }, { id: "t2", value: "2" }])),
      step(6, scene([["main", v("sum", "3")]], [{ id: "t2", value: "2", state: "freed" }])),
      step(7, scene([["main", v("sum", "3")]]), "3\n"),
    ],
  },
  "two variables of one name": {
    code: 'fn main() {\n    let x = String::from("five");\n    let x = x.len();\n    println!("{x}");\n}\n',
    steps: [
      step(2, scene([["main", own("x", "t")]], [{ id: "t", value: "five" }])),
      step(3, scene([["main", own("x", "t"), v("x", "4", { id: "x2" })]], [{ id: "t", value: "five" }])),
      step(5, scene([["main", { id: "x", name: "x", state: "dropped" }, v("x", undefined, { id: "x2", state: "dropped" })]], [{ id: "t", value: "five", state: "freed" }]), "4\n"),
    ],
  },
  "a list of records": {
    code: 'struct Tide { port: String, high: f32 }\nfn main() {\n    let mut tides = vec![Tide { port: String::from("Hull"), high: 1.5 }];\n    tides[0].high += 1.0;\n    let port = &tides[0].port;\n    println!("{port} {}", tides[0].high);\n}\n',
    steps: [
      step(3, scene([["main", own("tides", "v")]], [{ id: "v", label: "32 bytes", cells: [{ id: "p", name: "port", pointsTo: "t" }, { id: "h", name: "high", value: "1.5" }] }, { id: "t", value: "Hull" }])),
      step(5, scene([["main", own("tides", "v"), see("port", "p")]], [{ id: "v", label: "32 bytes", cells: [{ id: "p", name: "port", pointsTo: "t" }, { id: "h", name: "high", value: "2.5" }] }, { id: "t", value: "Hull" }])),
      step(6, scene([["main", own("tides", "v")]], [{ id: "v", cells: [{ id: "p", name: "port", pointsTo: "t" }, { id: "h", name: "high", value: "2.5" }] }, { id: "t", value: "Hull" }]), "Hull 2.5\n"),
    ],
  },
  "a value that says goodbye": {
    code: 'struct Loud(String);\nimpl Drop for Loud {\n    fn drop(&mut self) {\n        println!("bye {}", self.0);\n    }\n}\nfn main() {\n    let a = Loud(String::from("a"));\n    {\n        let b = Loud(String::from("b"));\n        println!("in");\n    }\n    println!("out");\n}\n',
    steps: [
      step(10, scene([["main", { id: "a", name: "a", fields: [{ id: "a0", name: "0", pointsTo: "ta" }] }, { id: "b", name: "b", fields: [{ id: "b0", name: "0", pointsTo: "tb" }] }]], [{ id: "ta", value: "a" }, { id: "tb", value: "b" }])),
      step(12, scene([["main", { id: "a", name: "a", fields: [{ id: "a0", name: "0", pointsTo: "ta" }] }, { id: "b", name: "b", state: "dropped" }]], [{ id: "ta", value: "a" }, { id: "tb", value: "b", state: "freed" }]), "in\nbye b\n"),
      step(14, scene([["main", { id: "a", name: "a", state: "dropped" }, { id: "b", name: "b", state: "dropped" }]], [{ id: "ta", value: "a", state: "freed" }]), "in\nbye b\nout\nbye a\n"),
    ],
  },
  "a run that ends in a panic": {
    code: 'fn pick(list: Vec<i32>, at: usize) -> i32 {\n    list[at]\n}\nfn main() {\n    println!("go");\n    pick(vec![1, 2], 2);\n}\n',
    steps: [
      step(5, scene([["main"]]), "go\n"),
      step(2, scene([["main"], ["pick", own("list", "l"), v("at", "2")]], [{ id: "l", cells: cells("l", "1", "2") }]), "go\n"),
      step(6, scene([["main"], ["pick", own("list", "l"), v("at", "2")]], [{ id: "l", cells: cells("l", "1", "2") }]), "go\n"),
    ],
  },
  "words from other languages": {
    code: 'fn main() {\n    let mut wort = String::from("Fähre");\n    let ende = &wort[3..];\n    println!("{ende}");\n    wort.push(\'é\');\n    println!("{wort}");\n}\n',
    steps: [
      step(3, scene([["main", own("wort", "w", { value: "len 6, cap 6" }), see("ende", "w", { pointsTo: { to: "w", kind: "shared", range: [2, 5] } })]], [{ id: "w", value: "Fähre", label: "6 bytes" }])),
      step(4, scene([["main", own("wort", "w", { value: "len 6, cap 6" })]], [{ id: "w", value: "Fähre", label: "6 bytes" }]), "hre\n"),
      step(6, scene([["main", own("wort", "w2", { value: "len 8, cap 12" })]], [{ id: "w", value: "Fähre", state: "freed" }, { id: "w2", value: "Fähreé", label: "12 bytes, 8 in use" }]), "hre\nFähreé\n"),
    ],
  },
};

// What may be left out of a picture, or called something else, without telling a lie
const harmless = [
  /\.value: ".*" -> undefined$/, // where a pointer shows it already
  / left out$/, // things that are over: see "nothing that is still there may be left out"
  /\.(which|k|b\dk).name: /, // what the picture calls the part that says which kind a value is
  /\.state: "dropped" -> "moved"$/, // after the end, for a variable that was moved before
  /before the one in front of it$/, // two lines that leave memory as it is
  / without frame down$/, // the call before is a moment of the same line
  /"(rc|b2)" -> \{"to":"(in|b2k)","kind":"owns"\}$/, // the only cell of a block is the block
];
const caught = (d: any, r: Recording, code: string) => {
  const scenes = d.steps.map((s: any) => kind.scene.safeParse(s.scene));
  return scenes.some((s: any) => !s.success) || memoryRules(scenes.map((s: any) => s.data)).length > 0 || judge(d, r, code).doubts.length > 0;
};
const parsed = (steps: any[]) => ({ kind: "memory", steps: steps.map(s => ({ ...s, scene: kind.scene.parse(JSON.parse(JSON.stringify(s.scene))) })) });
async function holds(d: any, code: string) {
  assert.deepEqual(memoryRules(d.steps.map((s: any) => s.scene)), []);
  const r = await record(code, tools), said = judge(d, r, code);
  assert.deepEqual(said, { doubts: [], unsure: [] });
  let all = 0;
  const missed = [...spoilt(JSON.parse(JSON.stringify(d)))].filter(([what, x]) => { all++; return !caught(x, r, code) && !harmless.some(h => h.test(what)); }).map(([what]) => what);
  assert.deepEqual(missed, []);
  return all;
}

for (const [name, p] of Object.entries(pictures)) test(`a true picture is confirmed, and one slip in it is not: ${name}`, async () => { assert.ok(await holds(parsed(p.steps), p.code) > 20); });

test("the pictures of the feature course are true, and one slip in them is not", async () => {
  const loaded = loadCourse(join(import.meta.dirname, "features"));
  assert.ok(!isBroken(loaded));
  const traces = allUnits(loaded.course).filter(u => u.type === "trace" && u.diagram.kind === "memory" && !u.notRun);
  assert.ok(traces.length >= 5);
  for (const u of traces) await holds(u.diagram, u.code);
});

test("watching a program does not change what it does", async () => {
  const folder = join(import.meta.dirname, "programs");
  await Promise.all(readdirSync(folder).map(async name => {
    const code = readFileSync(join(folder, name), "utf8"), [plain, r] = await Promise.all([tools.run(code), record(code, tools)]);
    assert.equal(r.report.stdout.replace(/\u0001[^\u0001\u0002]*\u0002/g, ""), plain.stdout, name);
    assert.equal(r.report.state, plain.state, name);
    const lost = r.outline.gaps.filter((g, i) => !r.places.has(i) && !g.block.callable.fixed); // only functions that the compiler works out cannot be watched
    assert.deepEqual(lost.map(g => `${name} ${g.block.callable.name} ${g.lines}`), []);
    assert.ok(r.moments.length > 5, name);
  }));
});

test("a wrong picture is described in words an author can use", async () => {
  const p = pictures["two owners that count"], said = async (change: (steps: any[]) => void) => { const steps = JSON.parse(JSON.stringify(p.steps)); change(steps); return (await memoryEvidence(parsed(steps) as any, p.code, tools)).doubts; };
  assert.deepEqual(await said(s => { s[1].scene.heap[0].counts.strong = 3; }), ['step 2 (line 4): the block "rc" has a strong count of 2, not 3']);
  assert.deepEqual(await said(s => { s[0].scene.heap[1].value = "ho"; }), ['step 1 (line 3): the block "t" holds "hi", not "ho"']);
  assert.deepEqual(await said(s => { s[1].line = 6; }), ['step 2 (line 6): "a" was moved, but the picture shows it as if it still held its value', 'step 2 (line 6): the block "rc" has a strong count of 1, not 2', 'step 2 (line 6): the program has printed "hi\\n", not ""']);
  assert.deepEqual(await said(s => { s[3].line = 4; }), ["step 4 (line 4): the program does not come to line 4 after that"]);
});

test("the line that would be marked as the one that called has to be the one that did", async () => {
  const code = "fn f(n: u8) {\n    let m = n;\n}\nfn main() {\n    let a = 1;\n    f(a);\n    f(2);\n}\n", main = ["main", v("a", "1")] as [string, object], inside = (n: string) => scene([main, ["f", v("n", n), v("m", n)]]);
  const said = async (...steps: object[]) => (await memoryEvidence(parsed(steps) as any, code, tools)).doubts;
  assert.deepEqual(await said(step(5, scene([main])), step(2, inside("1")), step(6, scene([main])), step(2, inside("2")), step(7, scene([main]))), []);
  assert.deepEqual(await said(step(5, scene([main])), step(2, inside("1")), step(7, scene([main]))), ['step 2 (line 2): "main" waits on line 6, but line 7 would be marked. A step on line 6 right after the call makes it clear']);
});

test("nothing that is still there may be left out, unless the course says so", async () => {
  const code = 'fn main() {\n    let a = 1;\n    let b = String::from("x");\n    let c = &b;\n    println!("{a}{b}{c}");\n}\n', picture = (...slots: object[]) => ({ steps: [step(4, scene([["main", ...slots]], [{ id: "t", value: "x" }]))] }) as any;
  const all = [v("a", "1"), own("b", "t"), see("c", "b")];
  assert.deepEqual((await memoryEvidence(picture(...all), code, tools)).doubts, []);
  assert.deepEqual((await memoryEvidence(picture(all[0], all[1]), code, tools)).doubts, ['step 1 (line 4): the picture leaves out "c"']);
  assert.deepEqual((await memoryEvidence(picture(all[1], all[2]), code, tools)).doubts, ['step 1 (line 4): the picture leaves out "a"']);
  assert.deepEqual((await memoryEvidence({ ...picture(all[1], all[2]), leavesOut: ["a"] }, code, tools)).doubts, []);
});

test("learners do not see the program that a diagram is compared with", async () => {
  const loaded = loadCourse(join(import.meta.dirname, "features"));
  assert.ok(!isBroken(loaded));
  const u = allUnits(loaded.course).find(x => x.id === "lesson-loan")!, hidden = u.blocks.find((b: any) => b.diagram?.program).diagram.program.content;
  const seen = JSON.stringify(await unitType(u.type).view(u, { unit: u, attempts: [], runner: bindRunner(loaded.course, work) } as any));
  assert.ok(!seen.includes(JSON.stringify(hidden).slice(1, 40)));
});

test("without lines, every step still has to be a moment of the run, in the right order", async () => {
  const code = 'fn main() {\n    let a = String::from("hi");\n    let b = a;\n    println!("{b}");\n}\n';
  const one = scene([["main", own("a", "t")]], [{ id: "t", value: "hi" }]), two = scene([["main", { id: "a", name: "a", state: "moved" }, own("b", "t")]], [{ id: "t", value: "hi" }]), told = async (...scenes: object[]) => (await memoryEvidence({ steps: scenes.map(s => ({ scene: s })) } as any, code, tools)).doubts;
  assert.deepEqual(await told(one, two), []);
  assert.match((await told(two, one))[0], /^step 2: /);
});

test("what cannot be compared is said, and is not a mistake", async () => {
  const code = 'use std::collections::HashMap;\nfn main() {\n    let m = HashMap::from([(1, 2)]);\n    println!("{}", m.len());\n}\n';
  assert.deepEqual(await memoryEvidence({ steps: [step(3, scene([["main", v("m", "1 entry")]]))] } as any, code, tools), { doubts: [], unsure: ['"m"'] });
  const own_ = await memoryEvidence({ steps: [step(3, scene([["main"]]))] } as any, `#[global_allocator]\nstatic A: std::alloc::System = std::alloc::System;\n${code}`, tools);
  assert.deepEqual(own_.doubts, []);
  assert.match(own_.unsure![0], /^the picture, because the program manages memory itself/);
});

test("a program that never ends is compared as far as it came", async () => {
  const code = 'fn main() {\n    let mut n = 0;\n    loop {\n        n += 1;\n        std::thread::sleep(std::time::Duration::from_millis(20));\n    }\n}\n', at = (n: string) => ({ steps: [step(4, scene([["main", v("n", n)]]))] }) as any;
  assert.deepEqual((await memoryEvidence(at("3"), code, tools)).doubts, []);
  assert.equal((await memoryEvidence(at("-3"), code, tools)).doubts.length, 1);
});

test("the outline of a program knows its blocks and the names they can use", () => {
  const code = 'fn f<T: Into<u8>>(a: T, (b, _): (i32, i32)) -> u8 {\n    let s = P { x: 1, y: { 2 } }; // }\n    let c = "}{";\n    match b { 1 => { let d = 1; d } e if e > 2 => 3, _ => { 0 } }\n}\nimpl P { fn g(&mut self) { [1].iter().map(|z| { z + 1 }); } }\n';
  const seen = outline(code).gaps.map(g => `${g.block.callable.name} ${g.lines[1]}${g.tail ? " last" : ""}: ${namesAt(g)}`);
  assert.deepEqual(seen, ["f 1: b,a", "f 2: b,a", "f 2 last: b,a", "f 2: s,b,a", "f 3: c,s,b,a", "f 4: c,s,b,a", "f 4: d,c,s,b,a", "f 4 last: d,c,s,b,a", "f 4: c,s,b,a", "f 4 last: c,s,b,a", "f 4 last: c,s,b,a", "P::g 6: self", "closure 6: z", "closure 6 last: z", "P::g 6: self"]);
});

test("a reference to a trait object leads to its value and to the table of its type", async () => {
  const code = "trait Weight { fn weight(&self) -> u32; }\nstruct Car { seats: u32 }\nstruct Parcel { kilos: u32 }\nimpl Weight for Car { fn weight(&self) -> u32 { self.seats * 90 } }\nimpl Weight for Parcel { fn weight(&self) -> u32 { self.kilos } }\nfn show(item: &dyn Weight) {\n    println!(\"{}\", item.weight());\n}\nfn main() {\n    let car = Car { seats: 4 };\n    let parcel = Parcel { kilos: 7 };\n    show(&car);\n    show(&parcel);\n    show(&car);\n}\n";
  const things = ["main", { id: "car", name: "car", type: "Car", fields: [{ id: "s", name: "seats", value: "4" }] }, { id: "parcel", name: "parcel", type: "Parcel", fields: [{ id: "k", name: "kilos", value: "7" }] }] as [string, ...object[]];
  const at = (value: string, table: string, output: string) => step(7, scene([things, ["show", { id: "item", name: "item", type: "&dyn Weight", fields: [{ id: "p", name: "ptr", pointsTo: { to: value, kind: "shared" } }, { id: "v", name: "vtable", pointsTo: { to: table, kind: "shared" } }] }]], [], [{ id: "tc", cells: [{ id: "tc0", name: "weight" }] }, { id: "tp", cells: [{ id: "tp0", name: "weight" }] }]), output);
  const said = async (...steps: object[]) => (await memoryEvidence(parsed(steps) as any, code, tools)).doubts, outs = ["360\n", "360\n7\n", "360\n7\n360\n"];
  assert.deepEqual(await said(at("car", "tc", outs[0]), at("parcel", "tp", outs[1]), at("car", "tc", outs[2])), []);
  assert.match((await said(at("parcel", "tc", outs[0])))[0], /"item\.ptr" does not point to "parcel"/);
  assert.match((await said(at("car", "tc", outs[0]), at("parcel", "tc", outs[1])))[0], /leads to the table of another type than "tc"/);
  assert.match((await said(at("car", "tc", outs[0]), at("parcel", "tp", outs[1]), at("car", "tp", outs[2])))[0], /leads to the table of another type than "tp"/);
  assert.match((await said(at("car", "tc", outs[0]), at("parcel", "tp", outs[1]), at("car", "tc", "wrong"))).join(), /printed/);
  assert.match((await said(at("car", "s", outs[0])))[0], /part of the program itself/);
});
