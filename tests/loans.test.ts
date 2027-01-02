import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import kind, { chart, type Chart } from "../diagrams/loans/diagram.ts";
import { memories, refusedAt } from "../diagrams/loans/memory.ts";
import { standing } from "../diagrams/loans/standing.ts";
import { scene as memory } from "../diagrams/memory/diagram.ts";
import type { Diagnostic } from "../engine/types.ts";
import { loansRules } from "../runners/rust/loan-memory.ts";
import { loanEvidence } from "../runners/rust/loan-probe.ts";
import { loanRules } from "../runners/rust/loan-rules.ts";
import { mentions } from "../runners/rust/names.ts";
import { errors, temp, unit } from "./helpers.ts";

const work = temp("loans");
let files = 0;
// only the front half of the compiler, which is all that borrows need
const compile = (code: string) => new Promise<{ state: "ok"; diagnostics: Diagnostic[] }>(resolve => {
  const file = join(work, `p${files++}.rs`);
  writeFileSync(file, code);
  const child = spawn("rustc", ["--edition", "2024", "--emit=metadata", "--error-format=json", "-o", `${file}.out`, file]);
  let text = "";
  child.stderr.on("data", d => { text += d; });
  child.on("close", () => resolve({ state: "ok", diagnostics: text.split("\n").filter(l => l.startsWith("{")).map(l => JSON.parse(l)).filter(m => m.level === "error" && !/^aborting/.test(m.message)).map(m => ({
    level: "error", code: m.code?.code, message: m.message, rendered: m.rendered,
    spans: m.spans.map((s: any) => ({ path: s.file_name, line: s.line_start, column: s.column_start, endLine: s.line_end, endColumn: s.column_end, primary: s.is_primary })),
  })) }));
});
const doubts = async (c: Chart, code: string) => { const wrong = loanRules({ chart: c }, code); return wrong.length ? wrong : loanEvidence({ chart: c }, code, compile); };

const read = (...lines: number[]) => lines.map(line => ({ line, how: "read" })), change = (...lines: number[]) => lines.map(line => ({ line, how: "change" }));
const programs: Record<string, { code: string; chart: unknown }> = {
  "a loan that ends before its name does": {
    code: 'fn main() {\n    let mut v = vec![1, 2];\n    let first = &v[0];\n    println!("{first}");\n    v.push(3);\n    println!("{}", v.len());\n}\n',
    chart: { lanes: [{ id: "v", name: "v", from: 2, to: 7, uses: [...change(5), ...read(6)] }, { id: "f", name: "first", from: 3, to: 7, uses: read(4), borrows: [{ of: "v", kind: "shared", from: 3, to: 4 }] }] },
  },
  "a change while lent": {
    code: 'fn main() {\n    let mut v = vec![1, 2];\n    let first = &v[0];\n    v.push(3);\n    println!("{first}");\n}\n',
    chart: { lanes: [{ id: "v", name: "v", from: 2, to: 6, uses: change(4) }, { id: "f", name: "first", from: 3, to: 6, uses: read(5), borrows: [{ of: "v", kind: "shared", from: 3, to: 5 }] }], clashes: [{ line: 4, lanes: ["v", "f"], code: "E0502" }] },
  },
  "a value that ends too early": {
    code: 'fn main() {\n    let r;\n    {\n        let s = String::from("a");\n        r = &s;\n    }\n    println!("{r}");\n}\n',
    chart: { lanes: [{ id: "s", name: "s", from: 4, to: 6 }, { id: "r", name: "r", from: 5, to: 8, uses: read(7), borrows: [{ of: "s", kind: "shared", from: 5, to: 7 }] }], clashes: [{ line: 6, lanes: ["s", "r"], code: "E0597" }] },
  },
  "one result that borrows from two": {
    code: 'fn longer<\'a>(a: &\'a str, b: &\'a str) -> &\'a str {\n    if a.len() > b.len() { a } else { b }\n}\nfn main() {\n    let mut a = String::from("long");\n    let mut b = String::from("b");\n    let r = longer(&a, &b);\n    println!("{r}");\n    b.push(\'!\');\n    a.push(\'!\');\n    drop(a);\n}\n',
    chart: { lanes: [{ id: "a", name: "a", from: 5, to: 11, uses: [...change(10), { line: 11, how: "move" }] }, { id: "b", name: "b", from: 6, to: 12, uses: change(9) }, { id: "r", name: "r", from: 7, to: 12, uses: read(8), borrows: [{ of: "a", kind: "shared", from: 7, to: 8 }, { of: "b", kind: "shared", from: 7, to: 8 }] }] },
  },
  "a loan for changes, then a move": {
    code: 'fn main() {\n    let mut s = String::from("a");\n    let r = &mut s;\n    r.push(\'b\'); // s waits\n    r.push(\'c\');\n    println!("{s}");\n    let t = s;\n    println!("{t}");\n}\n',
    chart: { lanes: [{ id: "s", name: "s", from: 2, to: 7, uses: [...read(6), { line: 7, how: "move" }] }, { id: "r", name: "r", from: 3, to: 9, uses: change(4, 5), borrows: [{ of: "s", kind: "exclusive", from: 3, to: 5 }] }, { id: "t", name: "t", from: 7, to: 9, uses: read(8) }] },
  },
  "a loop that feeds itself": {
    code: "fn main() {\n    let mut v = vec![1];\n    for x in &v {\n        v.push(*x);\n    }\n}\n",
    chart: { lanes: [{ id: "v", name: "v", from: 2, to: 6, uses: change(4) }, { id: "x", name: "x", from: 3, to: 5, uses: read(4), borrows: [{ of: "v", kind: "shared", from: 3, to: 5 }] }], clashes: [{ line: 4, lanes: ["v", "x"], code: "E0502" }] },
  },
  "a value given away while lent": {
    code: 'fn main() {\n    let s = String::from("a");\n    let r = &s;\n    drop(s);\n    println!("{r}");\n}\n',
    chart: { lanes: [{ id: "s", name: "s", from: 2, to: 4, uses: [{ line: 4, how: "move" }] }, { id: "r", name: "r", from: 3, to: 6, uses: read(5), borrows: [{ of: "s", kind: "shared", from: 3, to: 5 }] }], clashes: [{ line: 4, lanes: ["s", "r"], code: "E0505" }] },
  },
  "two fields lent apart": {
    code: "fn main() {\n    let mut p = (1, 2);\n    let a = &mut p.0;\n    let b = &mut p.1;\n    *a += 1;\n    *b += 1;\n    println!(\"{p:?}\");\n}\n",
    chart: { lanes: [{ id: "p", name: "p", from: 2, to: 8, uses: read(7) }, { id: "a", name: "a", from: 3, to: 8, uses: change(5), borrows: [{ of: "p", kind: "exclusive", from: 3, to: 5, part: "0" }] }, { id: "b", name: "b", from: 4, to: 8, uses: change(6), borrows: [{ of: "p", kind: "exclusive", from: 4, to: 6, part: "1" }] }] },
  },
};

// Every picture that differs from a true one in a single place
function* spoilt(c: Chart): Generator<[string, unknown]> {
  const copy = () => structuredClone(c);
  for (const [i, l] of c.lanes.entries()) {
    for (const key of ["from", "to"] as const) for (const by of [-1, 1]) { const x = copy(); x.lanes[i][key] += by; yield [`${l.id}.${key} ${by}`, x]; }
    for (const [j, u] of l.uses.entries()) {
      { const x = copy(); x.lanes[i].uses.splice(j, 1); yield [`${l.id} without its use on line ${u.line}`, x]; }
      for (const by of [-1, 1]) { const x = copy(); x.lanes[i].uses[j].line += by; yield [`${l.id} use on ${u.line} ${by}`, x]; }
      if (!c.clashes.some(k => k.line === u.line)) for (const how of ["read", "change", "move"] as const) if (how !== u.how) { const x = copy(); x.lanes[i].uses[j].how = how; yield [`${l.id} on line ${u.line}: ${how}`, x]; }
    }
    for (const [j, b] of l.borrows.entries()) {
      { const x = copy(); x.lanes[i].borrows.splice(j, 1); yield [`${l.id} without its loan of ${b.of}`, x]; }
      { const x = copy(); x.lanes[i].borrows[j].kind = b.kind === "shared" ? "exclusive" : "shared"; yield [`${l.id} borrows ${b.of} the other way`, x]; }
      for (const key of ["from", "to"] as const) for (const by of [-1, 1]) { const x = copy(); x.lanes[i].borrows[j][key] += by; yield [`${l.id} loan of ${b.of}, ${key} ${by}`, x]; }
    }
  }
  for (const [i, k] of c.clashes.entries()) {
    { const x = copy(); x.clashes.splice(i, 1); yield ["without the clash", x]; }
    { const x = copy(); x.clashes[i].line++; yield ["the clash one line later", x]; }
    { const x = copy(); x.clashes[i].code = "E0499"; yield [`E0499 instead of ${k.code}`, x]; }
  }
}

for (const [name, p] of Object.entries(programs)) test(`loans: ${name}`, { concurrency: true }, async t => {
  const good = chart.parse(p.chart), tries: Promise<void>[] = [];
  tries.push(t.test("the true picture is accepted", async () => assert.deepEqual(await doubts(good, p.code), [])));
  for (const [what, bad] of spoilt(good)) tries.push(t.test(`caught: ${what}`, async () => {
    const parsed = chart.safeParse(bad);
    if (parsed.success) assert.notDeepEqual(await doubts(parsed.data, p.code), []);
  }));
  await Promise.all(tries);
});

test("a program that fails for another reason is not taken as proof", async () => {
  const { chart: c } = programs["a loan that ends before its name does"], code = "fn main() {\n    let mut v = vec![1, 2];\n    let first = &v[0];\n    printn!(\"{first}\");\n    v.push(3);\n    println!(\"{}\", v.len());\n}\n";
  assert.match((await doubts(chart.parse(c), code)).join(), /hides its borrows/);
});

test("how a value stands, line by line", () => {
  const c = chart.parse(programs["a loan for changes, then a move"].chart), says = (i: number) => Array.from({ length: 9 }, (_, n) => standing(c, c.lanes[i], n + 1).state).join(" ");
  assert.equal(says(0), "none free locked locked free free moved moved moved");
  assert.equal(says(1), "none none free free spent spent spent spent ended");
});

test("names are found in code and in formatted text, and nowhere else", () => {
  const on = (code: string) => [...mentions(code)[0]].sort();
  assert.deepEqual(on('println!("{a} {b:?} {{c}} d {:>e$}", f.g, 0..h); // i'), ["a", "b", "e", "f", "h", "println"]);
  assert.deepEqual(on("let x: &'a str = 'y'; /* z */ r#\"w\"#;"), ["let", "str", "x"]);
});

const loans = (c: any) => { const u = unit(c, "trace"); u.code = programs["a loan that ends before its name does"].code; u.diagram = { kind: "loans", chart: programs["a loan that ends before its name does"].chart, steps: [3, 4].map(line => ({ line, note: "x" })) }; return u.diagram; };
test("a course with a picture of loans loads", () => assert.deepEqual(errors(c => { loans(c); }), []));
test("refused on load: a loan from nowhere, an event without a step, a step without a line", () => {
  assert.match(errors(c => { loans(c).chart = { lanes: [{ id: "a", name: "a", from: 1, to: 2, borrows: [{ of: "b", kind: "shared", from: 1, to: 2 }] }] }; }).join(), /"b", which is not a lane/);
  assert.match(errors(c => { loans(c).steps.pop(); }).join(), /no step stops at line 4/);
  assert.match(errors(c => { delete loans(c).steps[0].line; }).join(), /step 1 needs a line/);
});
test("the kind is found by its folder name", () => assert.equal(kind.kind, "loans"));

// a picture of memory below the one of the loans
const below = (c: any) => {
  const u = loans(c), heap = [{ id: "h", label: "2 numbers", cells: [{ id: "h0", value: "1" }, { id: "h1", value: "2" }] }], v = { id: "v", name: "v", type: "Vec<i32>", value: "len 2, cap 2", pointsTo: "h" };
  for (const s of u.steps) s.scene = { memory: { stack: [{ frame: "main", slots: [v, { id: "first", name: "first", type: "&i32", pointsTo: { to: "h0", kind: "shared" } }] }], heap }, memoryNote: "`first` points into the list." };
  return u;
};
const refuse = (u: any) => { u.chart = { ...u.chart, clashes: [{ line: 4, lanes: ["v", "f"] }] }; };
test("memory below the loans: every step has it, up to the line that the compiler refuses", () => {
  assert.deepEqual(errors(c => { below(c); }), []);
  assert.match(errors(c => { delete below(c).steps[1].scene.memory; }).join(), /step 2 needs a memory too/);
  assert.match(errors(c => { refuse(below(c)); }).join(), /step 2 can't have a memory of its own/);
  assert.deepEqual(errors(c => { const u = below(c); refuse(u); delete u.steps[1].scene.memory; }), []);
  assert.match(errors(c => { delete loans(c).steps[0].scene; }).join(), /^$/);
  assert.match(errors(c => { loans(c).steps[0].scene = { memoryNote: "alone" }; }).join(), /no step shows any/);
});
test("memory below the loans: nothing changes from the refused line on", () => {
  const c = chart.parse(programs["a change while lent"].chart), lines = [2, 3, 4, 5], scenes = [{ memory: "a" }, { memory: "b" }, {}, {}] as any[];
  assert.equal(refusedAt(c, lines), 2);
  assert.deepEqual(memories(scenes, 2), ["a", "b", "b", "b"]);
  assert.equal(refusedAt(chart.parse(programs["a loan that ends before its name does"].chart), lines), 4);
});
test("memory below the loans has to follow the rules of memory", () => {
  const p = programs["a loan that ends before its name does"], block = (state: string) => ({ id: "h", cells: [{ id: "h0", value: "1" }, { id: "h1", value: "2" }], state });
  const steps = [{ line: 3, scene: { memory: memory.parse({ stack: [{ frame: "main", slots: [{ id: "v", name: "v", state: "dropped" }, { id: "first", name: "first", pointsTo: { to: "h", kind: "shared" } }] }], heap: [block("freed")] }) } }];
  assert.match(loansRules({ chart: chart.parse(p.chart), steps }, p.code).join(), /memory, step 1: "h" is freed, but something still points to it/);
});
