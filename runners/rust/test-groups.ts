// Which function each test of a course is about. The course doesn't say so. It is read from the text of the tests: what they
// take from the learner's code, and what they call. This only decides where a result is shown, never what the result is.
import type { CodeFile, Diagnostic, TestCase, TestGroup } from "../../engine/types.ts";
import { tokens, type Token } from "./outline.ts";

type Taken = { path: string; as: string }; // one name from the learner's code. "as" is what the tests call it
type Use = { at: number; end: number; takes: Taken[] };
type Item = { name: string; test: boolean; ignored: boolean; at: number; calls: Set<string>; words: Set<string> };
type Read = { file: CodeFile; uses: Use[]; items: Item[] };

const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const isTestFile = (path: string) => /^tests\/[^/]+\.rs$/.test(path);

// "program" is the name that the tests know the learner's code by
function read(file: CodeFile, program: string): Read {
  const t = tokens(file.content), mate = new Map<number, number>(), open: number[] = [], out: Read = { file, uses: [], items: [] };
  t.forEach((x, i) => { if (x.kind !== "mark") return; if (pairs[x.text]) open.push(i); else if ([")", "]", "}"].includes(x.text)) { const from = open.pop(); if (from !== undefined) mate.set(from, i); } });
  const is = (i: number, text: string) => t[i]?.text === text, close = (i: number) => mate.get(i) ?? t.length - 1;
  // a, a::b, a::{b, c as d}
  function tree(i: number, before: string[]): { takes: Taken[]; next: number } {
    const path = [...before];
    for (;; i++) {
      if (is(i, "{")) {
        const takes: Taken[] = [], end = close(i);
        for (i++; i < end;) { if (is(i, ",")) { i++; continue; } const one = tree(i, path); takes.push(...one.takes); i = Math.max(one.next, i + 1); }
        return { takes, next: end + 1 };
      }
      if (t[i]?.kind === "word" || is(i, "*")) { if (!is(i, "self")) path.push(t[i].text); if (is(i + 1, "::")) continue; i++; break; }
      if (!is(i, "::")) break;
    }
    const renamed = is(i, "as");
    return { takes: [{ path: path.join("::"), as: renamed ? t[i + 1].text : path.at(-1) ?? "" }], next: renamed ? i + 2 : i };
  }
  function several(i: number, to: number, within: string) {
    while (i < to) {
      const at = t[i].at, marked: Token[] = [];
      while (is(i, "#")) { const from = is(i + 1, "!") ? i + 2 : i + 1; if (from === i + 1) marked.push(...t.slice(from, close(from))); i = close(from) + 1; }
      while (is(i, "pub")) i = is(i + 1, "(") ? close(i + 1) + 1 : i + 1;
      if (i >= to) return;
      if (is(i, "use")) {
        const { takes } = tree(i + 1, []);
        let end = i; while (end < to && !is(end, ";")) end++;
        if (takes.some(x => x.path.startsWith(`${program}::`))) out.uses.push({ at: t[i].at, end: t[Math.min(end, t.length - 1)].end, takes });
        i = end + 1;
        continue;
      }
      let head = i; while (head < to && !["{", "(", "[", ";", "="].includes(t[head].text)) head++;
      const word = t.findIndex((x, n) => n >= i && n < head && ["fn", "mod", "struct", "enum", "trait", "impl", "const", "static", "type", "macro_rules"].includes(x.text) && !(x.text === "const" && is(n + 1, "fn")));
      const value = ["const", "static", "type"].includes(t[word]?.text), first = word < 0 ? i : word;
      let end = i; while (end < to && !is(end, ";") && !(is(end, "{") && !value)) end = pairs[t[end].text] ? close(end) + 1 : end + 1;
      const name = t[first + 1]?.text === "!" || is(first + 1, "mut") ? t[first + 2]?.text : t[first + 1]?.text;
      if (is(first, "mod") && is(end, "{")) several(end + 1, close(end), `${within}${name}::`);
      else if (name) {
        const body = t.slice(i, (is(end, "{") ? close(end) : end) + 1), plain = body.filter((x, n) => x.kind === "word" && body[n - 1]?.text !== ".");
        out.items.push({
          name: within + name, test: marked.some((x, n) => x.text === "test" && marked[n + 1]?.text !== "="), ignored: marked.some(x => x.text === "ignore"), at,
          words: new Set(plain.map(x => x.text)), calls: new Set(body.filter((x, n) => plain.includes(x) && ["(", "!", "::"].includes(body[n + 1]?.text)).map(x => x.text)),
        });
      }
      i = Math.max(is(end, "{") ? close(end) : end, i) + 1;
    }
  }
  several(0, t.length, "");
  return out;
}

const taken = (r: Read, program: string) => r.uses.flatMap(u => u.takes).filter(x => x.path.startsWith(`${program}::`) && !x.path.endsWith("*"));
const last = (name: string) => name.split("::").at(-1)!;

// Which of these names an item uses, also through the helpers that it calls. A variable can have the same name as a
// function, so a name that is only mentioned counts when nothing is called.
function uses(r: Read, item: Item, names: string[]): string[] {
  const reach = (by: "calls" | "words") => {
    const all = new Set<Item>([item]), found = new Set<string>();
    for (const x of all) { for (const w of x[by]) { if (names.includes(w)) found.add(w); for (const h of r.items) if (last(h.name) === w) all.add(h); } }
    return names.filter(n => found.has(n));
  };
  const called = reach("calls");
  return called.length ? called : reach("words");
}

const isFunction = (name: string) => !/^\p{Lu}/u.test(name); // types and constants begin with a capital
type Grouped = { groups: TestGroup[]; of: Map<string, string> };
const key = (file: string, name: string) => `${file} ${name}`;

// Puts every test into a group. Nothing, if there is only one group, or if a test has no place.
// missing: the paths that the learner's code does not have
function group(files: CodeFile[], program: string, missing: Set<string>): Grouped | undefined {
  const all = files.filter(f => isTestFile(f.path)).map(f => read(f, program)), functions = new Set(all.flatMap(r => taken(r, program)).filter(x => isFunction(last(x.path))).map(x => last(x.path)));
  const together = functions.size === 2 ? "Both together" : "Several together", of: Grouped["of"] = new Map(), found = new Map<string, { group: TestGroup; lacks: Set<string>; lost: number }>();
  for (const r of all) {
    const takes = taken(r, program), of1 = (as: string) => takes.find(x => x.as === as)!, names = [...new Set(takes.map(x => x.as))];
    for (const t of r.items) {
      if (!t.test || t.ignored) continue;
      const used = uses(r, t, names), called = used.filter(n => isFunction(last(of1(n).path))), whose = called.length ? called : used;
      const named = whose.filter(n => `${last(t.name)}_`.startsWith(`${last(of1(n).path)}_`)).sort((a, b) => b.length - a.length)[0], one = named ?? (whose.length === 1 ? whose[0] : undefined);
      if (!whose.length) return;
      const name = one ? last(of1(one).path) : together, g = found.get(name) ?? { group: { name, code: !!one, total: 0 }, lacks: new Set<string>(), lost: 0 };
      found.set(name, g);
      of.set(key(r.file.path, t.name), name);
      g.group.total++;
      const lacks = used.filter(n => missing.has(of1(n).path));
      if (lacks.length) { g.lost++; for (const n of lacks) g.lacks.add(last(of1(n).path)); }
    }
  }
  if (found.size < 2) return;
  const list = (names: string[]) => names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  const groups = [...found.values()].map(({ group: g, lacks, lost }) => lost ? { ...g, missing: `${list([...lacks])} ${lacks.size > 1 ? "are" : "is"} not there yet, so ${lost < g.total ? `${lost} of these tests` : g.total === 1 ? "this test" : "these tests"} could not run.` } : g);
  return { groups: groups.sort((a, b) => Number(b.code) - Number(a.code)), of };
}

// Adds the groups to the results. They are left out if the text was not understood, and the results are the same without them.
export function inGroups(files: CodeFile[], program: string, tests: TestCase[], missing = new Set<string>()): { tests: TestCase[]; groups?: TestGroup[] } {
  let g: Grouped | undefined;
  try { g = group(files, program, missing); } catch { return { tests }; }
  if (!g || tests.some(t => !g.of.has(key(t.file, t.name)))) return { tests };
  return { groups: g.groups, tests: tests.map(t => ({ ...t, group: g.of.get(key(t.file, t.name)) })) };
}

// ---- a function that is not there yet only holds up its own tests
// What the tests look for and the learner's code doesn't have. Whether anything else is wrong shows when the rest is built.
export const saysMissing = (d: Diagnostic) => d.level === "error" && d.code === "E0432";
export const notThere = (diagnostics: Diagnostic[], program: string): string[] =>
  diagnostics.filter(saysMissing).flatMap(d => [...d.message.matchAll(/`([^`]+)`/g)].map(m => m[1])).filter(p => p.startsWith(`${program}::`));
// The same tests without those that need one of these. Every line stays where it was. Nothing, if no test is left.
export function without(files: CodeFile[], program: string, names: string[]): { files: CodeFile[]; missing: Set<string> } | undefined {
  try {
    const missing = new Set<string>(), left: CodeFile[] = [];
    let some = false;
    for (const f of files) {
      if (!isTestFile(f.path)) { left.push(f); continue; }
      const r = read(f, program), takes = taken(r, program), lacks = takes.filter(x => names.some(n => x.path === n || x.path.startsWith(`${n}::`))), lost = (x: Taken) => lacks.some(l => l.path === x.path);
      for (const x of lacks) missing.add(x.path);
      const out = r.items.filter(x => uses(r, x, takes.map(l => l.as)).some(n => lacks.some(l => l.as === n))), edits = [
        ...out.map(x => ({ at: x.at, end: x.at, by: "#[cfg(any())] " })), // never true, so the compiler skips what follows
        ...r.uses.filter(u => u.takes.some(lost)).map(u => ({ at: u.at, end: u.end, by: u.takes.filter(x => !lost(x)).map(x => `use ${x.path}${last(x.path) === x.as ? "" : ` as ${x.as}`};`).join(" ") + "\n".repeat(f.content.slice(u.at, u.end).split("\n").length - 1) })),
      ].sort((a, b) => b.at - a.at);
      if (!r.items.some(x => x.test && !x.ignored && !out.includes(x))) continue;
      some = true;
      left.push({ ...f, content: edits.reduce((text, e) => text.slice(0, e.at) + e.by + text.slice(e.end), f.content) });
    }
    return some && missing.size ? { files: left, missing } : undefined;
  } catch { return undefined; }
}
