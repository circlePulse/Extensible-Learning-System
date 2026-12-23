// What a package offers to code outside of it, one line for each thing: functions with the types of what goes in and comes
// out, types with their public fields, variants and methods, and the traits they have. Two versions of the same code that
// offer the same can be tried with the same tests. It leaves out what is private, and evens out most of what makes no
// difference. Only the compiler could tell for certain, so this can point at something, but it decides nothing.
import type { CodeFile } from "../../engine/types.ts";
import { tokens, type Token } from "./outline.ts";

type Thing = { name: string; path?: string; open: boolean; says: ((name: string) => string)[] }; // open = can be reached from outside
const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

export function offers(files: Pick<CodeFile, "path" | "content">[]): string[] {
  try { return read(files); } catch { return []; } // code that ends in the middle. It doesn't build either, and that is said elsewhere
}
function read(files: Pick<CodeFile, "path" | "content">[]): string[] {
  const things: Thing[] = [], traits: { of: string; trait: string; name: string }[] = [], given = new Map<string, string>(), reachable = new Set<string>(), named = new Set<string>(), found = new Set<string>();
  const sources = files.filter(f => /^src\/.*\.rs$/.test(f.path) && !/^src\/(main\.rs$|bin\/)/.test(f.path)).map(f => ({ all: tokens(f.content), in: f.path.replace(/^src\/|(\/mod)?\.rs$/g, "").split("/").filter(m => m !== "lib") }));
  const reaches = (modules: string[]) => modules.every(m => reachable.has(m));
  // twice, because a module can be opened after it has been read
  for (const last of [false, true]) for (const f of sources) items(f.all, 0, f.all.length, f.in, last);

  function items(t: Token[], i: number, end: number, modules: string[], last: boolean) {
    const open = reaches(modules), is = (n: number, ...texts: string[]) => texts.includes(t[n]?.text);
    const close = (n: number) => { const from = t[n].text; for (let deep = 0; n < end; n++) { if (is(n, from)) deep++; else if (is(n, pairs[from] ?? ">") && !--deep) return n; } return end; };
    const next = (n: number, ...marks: string[]) => { while (n < end && !is(n, ...marks)) n = pairs[t[n].text] ? close(n) + 1 : n + 1; return n; };
    const angles = (n: number) => is(n, "<") ? close(n) + 1 : n;
    const parts = (from: number, to: number) => { const all: [number, number][] = []; for (let start = from, n = from, deep = 0; n <= to; n++) { if (n === to || (is(n, ",") && !deep)) { if (n > start) all.push([start, n]); start = n + 1; } else if (pairs[t[n].text]) n = close(n); else if (is(n, "<")) deep++; else if (is(n, ">")) deep--; } return all; };
    // attributes and "pub" before an item, a field or a variant
    const start = (n: number) => {
      const derived: string[] = [];
      let test = false, macro = false, pub = false;
      for (; is(n, "#"); n = close(is(n + 1, "!") ? n + 2 : n + 1) + 1) {
        const at = n + 2;
        if (is(at, "derive")) derived.push(...parts(at + 2, close(at + 1)).map(([, to]) => t[to - 1].text));
        test ||= is(at, "cfg") && is(at + 2, "test") || is(at, "test"); macro ||= is(at, "macro_export");
      }
      if (is(n, "pub")) { pub = !is(n + 1, "("); n = pub ? n + 1 : close(n + 1) + 1; }
      return { n, derived, test, macro, pub };
    };
    // a type as it can be compared: without paths, lifetimes and names that only matter inside
    const type = (from: number, to: number, self = "Self", free: string[] = []) => t.slice(from, to).flatMap((x, k, all) => /^'/.test(x.text) || x.text === "::" || all[k + 1]?.text === "::" && all[k + 2]?.text !== "<" || x.text === "mut" && all[k - 1]?.text !== "&" && !/^'/.test(all[k - 1]?.text ?? "") && all[k - 1]?.text !== "*" ? [] : [x.text === "Self" ? self : free.includes(x.text) ? "_" : x.text]).join(" ").replace(/< ,/g, "<").replace(/ ?< >/g, "").replace(/, ([>)\]])/g, "$1").replace(/ ?([<:;]) ?/g, (_, m) => m === "<" ? m : `${m} `).replace(/([(\[&*]) /g, "$1").replace(/ ([>)\],])/g, "$1").replace(/ \+(?=$|[>),])/g, "");
    const names = (from: number) => is(from, "<") ? parts(from + 1, close(from)).map(([a]) => t[is(a, "const") ? a + 1 : a].text) : [];
    const fn = (n: number, self?: string): { name: string; line: (owner?: string) => string; end: number } => { // n is at "fn"
      const name = t[n + 1].text, generic = names(n + 2).some(x => !x.startsWith("'")), open = next(angles(n + 2), "("), shut = close(open), body = next(shut + 1, "{", ";", "where"), done = next(shut + 1, "{", ";");
      const takes = parts(open + 1, shut).map(([a, b]) => { const colon = next(a, ":"); return colon < b ? is(a, "self") || is(a + 1, "self") ? type(colon + 1, b, "self") : type(colon + 1, b, self) : type(a, b, self).replace(/^mut /, ""); }), gives = is(shut + 1, "->") ? type(shut + 2, body, self).replace(/^\(\)$/, "") : "";
      // what is left open can be written in several ways that come to the same, so there only the number counts
      const same = generic || t.slice(open, body).some(x => x.text === "impl") ? `${takes.length} values` : takes.join(", ");
      return { name, line: owner => `fn ${owner ? `${owner}::` : ""}${name}(${same})${gives && !generic && !gives.includes("impl") ? ` -> ${gives}` : gives ? " -> …" : ""}`, end: is(done, "{") ? close(done) + 1 : done + 1 };
    };
    const add = (name: string, pub: boolean, ...says: Thing["says"]) => { if (last) things.push({ name, path: modules.filter(m => named.has(m)).map(m => `${m}::`).join(""), open: pub && open, says }); };

    while (i < end) {
      const { n: at, derived, test, macro, pub } = start(i);
      let n = at;
      while (is(n, "async", "unsafe", "extern", "default") || t[n]?.kind === "literal" || (is(n, "const") && is(n + 1, "fn", "unsafe", "async", "extern"))) n++;
      const name = t[n + 1]?.text;
      if (is(n, "mod")) {
        if (pub) { reachable.add(name); named.add(name); }
        if (!is(n + 2, "{")) { i = n + 3; continue; }
        i = close(n + 2) + 1;
        if (!test) items(t, n + 3, i - 1, [...modules, name], last);
      } else if (is(n, "use")) {
        i = next(n, ";") + 1;
        if (pub && open) tree(n + 1, i - 1, []);
      } else if (is(n, "fn")) {
        const f = fn(n);
        if (!test) add(f.name, pub, own => f.line().replace(f.name, own));
        i = f.end;
      } else if (is(n, "struct", "enum", "union")) {
        const kind = t[n].text, free = names(n + 2), body = next(angles(n + 2), "{", ";", "("), shut = is(body, ";") ? body : close(body), says: Thing["says"] = [own => `${kind} ${own}`, ...derived.map(d => (own: string) => `${d} for ${own}`)];
        if (!is(body, ";")) for (const [k, [a, b]] of parts(body + 1, shut).entries()) {
          const x = start(a);
          if (kind === "enum") { const inside = pairs[t[x.n + 1]?.text] ? type(x.n + 1, close(x.n + 1) + 1, name, free) : ""; says.push(own => `${own}::${t[x.n].text}${inside}`); }
          else if (x.pub) says.push(is(body, "(") ? own => `${own}.${k}: ${type(x.n, b, name, free)}` : own => `${own}.${t[x.n].text}: ${type(x.n + 2, b, name, free)}`);
        }
        if (!test) add(name, pub, ...says);
        i = is(body, "(") ? next(shut, ";") + 1 : shut + 1;
      } else if (is(n, "trait")) {
        const body = next(angles(n + 2), "{"), shut = close(body), says: Thing["says"] = [own => `trait ${own}`];
        for (let k = body + 1; k < shut;) { const x = start(k); if (is(x.n, "fn")) { const f = fn(x.n); says.push(own => f.line(own)); k = f.end; } else k = next(x.n, ";", "{") + 1; }
        if (!test) add(name, pub, ...says);
        i = shut + 1;
      } else if (is(n, "impl")) { // impl<…> Trait for Type { … }
        const free = names(n + 1), from = angles(n + 1), body = next(from, "{"), head = Math.min(next(from, "where"), body), by = next(from, "for"), of = by < head ? by + 1 : from, shut = close(body);
        const owner = t.slice(of, head).findLast((x, k, all) => x.kind === "word" && !all.slice(0, k).some(y => y.text === "<"))?.text ?? type(of, head);
        if (by < head && last && !test) traits.push({ of: owner, trait: t.slice(from, by).findLast((x, k, all) => x.kind === "word" && !all.slice(0, k).some(y => y.text === "<"))?.text ?? "", name: `${type(from, by, owner, free)} for ${type(of, head, owner, free)}` });
        if (by >= head) for (let k = body + 1; k < shut;) {
          const x = start(k);
          let m = x.n;
          while (is(m, "async", "unsafe", "extern") || t[m]?.kind === "literal" || (is(m, "const") && is(m + 1, "fn", "unsafe", "async"))) m++;
          if (is(m, "fn")) { const f = fn(m, owner); if (x.pub && !test && last) things.push({ name: `:${owner}`, open: false, says: [own => f.line(own)] }); k = f.end; }
          else { if (is(m, "const") && x.pub && !test && last) things.push({ name: `:${owner}`, open: false, says: [own => `const ${own}::${t[m + 1].text}`] }); k = next(m, ";", "{"); k = is(k, "{") ? close(k) + 1 : k + 1; }
        }
        i = shut + 1;
      } else if (is(n, "const", "static", "type")) {
        const its = is(n + 1, "mut") ? t[n + 2].text : name, kind = t[n].text, colon = next(n, ":", "="), says = kind === "type" ? "" : `: ${type(colon + 1, next(colon, "=", ";"))}`;
        if (!test) add(its, pub, own => `${kind} ${own}${says}`);
        i = next(n, ";") + 1;
      } else {
        const body = next(n, ";", "{");
        if (macro && is(n, "macro_rules") && last) found.add(`${t[n + 2].text}!`);
        i = is(body, "{") ? close(body) + 1 : body + 1;
      }
    }
    // pub use a::{b, c as d, e::*}
    function tree(from: number, to: number, path: string[]) {
      for (const [a, b] of parts(from, to)) {
        const group = next(a, "{");
        if (group < b) { tree(group + 1, close(group), t.slice(a, group).filter(x => x.kind === "word").map(x => x.text)); continue; }
        const words = [...path, ...t.slice(a, b).filter(x => x.kind === "word").map(x => x.text)], as = words.indexOf("as");
        if (is(b - 1, "*")) reachable.add(words.at(-1)!);
        else if (as > 0) given.set(words[as - 1], words[as + 1]);
        else given.set(words.at(-1) === "self" ? words.at(-2)! : words.at(-1)!, words.at(-1) === "self" ? words.at(-2)! : words.at(-1)!);
      }
    }
  }

  // several can have one name, such as a private helper in a module
  const known = new Map<string, Thing[]>(); for (const x of things) if (!x.name.startsWith(":")) known.set(x.name, [...known.get(x.name) ?? [], x]);
  const outside = (name: string) => { const open = known.get(name)?.find(x => x.open); return open ? `${open.path}${name}` : given.get(name); };
  for (const x of things) { const own = x.name.startsWith(":"), name = own ? outside(x.name.slice(1)) : x.open ? `${x.path}${x.name}` : known.get(x.name)!.some(y => y.open) ? undefined : given.get(x.name); if (name) for (const say of x.says) found.add(say(name)); }
  for (const x of traits) if (x.trait !== "Drop" && ![x.of, x.trait].some(n => known.has(n) && !outside(n))) found.add(x.name.replace(/^(\w+)<(\w+)> for \2$/, "$1 for $2").replace(/<_(, _)*>$/, ""));
  for (const [name, as] of given) if (!known.has(name)) found.add(`use ${as}`); // from somewhere else, such as a library
  return [...found];
}
