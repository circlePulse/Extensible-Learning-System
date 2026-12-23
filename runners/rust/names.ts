import { outline, tokens } from "./outline.ts";

// Which names each line of a program mentions. Comments and plain text do not count, but names inside {} in a text do.
export function mentions(code: string): Set<string>[] {
  let text = "", i = 0;
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  while (i < code.length) {
    const rest = code.slice(i);
    const skip = /^\/\/[^\n]*/.exec(rest)?.[0] ?? /^\/\*[\s\S]*?(\*\/|$)/.exec(rest)?.[0] ?? /^'(\\.[^']*|[^'\\])'/.exec(rest)?.[0];
    const string = skip ? undefined : /^r(#*)"[\s\S]*?"\1/.exec(rest)?.[0] ?? /^"(\\[\s\S]|[^"\\])*"/.exec(rest)?.[0];
    if (skip) text += blank(skip);
    else if (string) { // {name}, {name:?} and {0:name$} all use a variable
      let last = 0;
      for (const m of string.replaceAll("{{", "  ").matchAll(/\{([^{}]*)\}/g)) { text += blank(string.slice(last, m.index)) + ` ${m[1].replace(/[^A-Za-z0-9_]/g, " ")} `; last = m.index + m[0].length; }
      text += blank(string.slice(last));
    } else {
      const word = /^[A-Za-z_][A-Za-z0-9_]*|^\d\w*/.exec(rest)?.[0] ?? rest[0];
      text += word; i += word.length; continue;
    }
    i += (skip ?? string)!.length;
  }
  // x.name is a field or a method, name: is a field of a struct or a parameter, and 'name is a lifetime
  return text.split("\n").map(l => new Set([...l.matchAll(/(?<![\w'])(?<!(?<!\.)\.\s*)[A-Za-z_]\w*/g)].map(m => m[0])));
}

// Everything that code outside of these files can use: what is marked "pub", the variants of its enums, and the traits
// that its types have, because a test may compare two values or print one.
export function publicNames(files: { path: string; content: string }[]): string[] {
  const found = new Set<string>();
  for (const f of files.filter(f => f.path.endsWith(".rs"))) {
    const all = tokens(f.content), text = (i: number) => all[i]?.text;
    const past = (i: number, open: string, close: string) => { for (let deep = 0; i < all.length; i++) { if (text(i) === open) deep++; else if (text(i) === close && !--deep) return i + 1; } return i; };
    let derived: string[] = [];
    for (let i = 0; i < all.length; i++) {
      if (text(i) === "derive" && text(i + 1) === "(") { const end = past(i + 1, "(", ")"); derived.push(...all.slice(i + 2, end - 1).filter(t => t.kind === "word").map(t => t.text)); i = end - 1; continue; }
      if (text(i) === "impl") { // impl<…> Trait for Type {
        const from = text(i + 1) === "<" ? past(i + 1, "<", ">") : i + 1, end = all.findIndex((t, n) => n >= from && (t.text === "{" || t.text === "where")), head = all.slice(from, end < 0 ? undefined : end), at = head.findIndex(t => t.text === "for");
        if (at > 0) found.add(`${head.slice(0, at).map(t => t.text).join("")} for ${head[at + 1]?.text}`);
        i = from + head.length - 1; continue;
      }
      if (["struct", "enum", "union"].includes(text(i)) && all[i + 1]?.kind === "word") { for (const d of derived) found.add(`${d} for ${text(i + 1)}`); derived = []; }
      if (text(i) !== "pub" || text(i + 1) === "(") continue;
      let n = i + 1;
      while (["async", "unsafe", "extern"].includes(text(n)) || all[n]?.kind === "literal" || (text(n) === "const" && ["fn", "unsafe", "async", "extern"].includes(text(n + 1)))) n++;
      const kind = text(n);
      if (kind === "use") { found.add(`use ${all.slice(n + 1, all.findIndex((t, k) => k > n && t.text === ";")).map(t => t.text).join("")}`); continue; }
      const name = ["fn", "struct", "enum", "union", "trait", "type", "const", "static", "mod"].includes(kind) ? text(n + 1) === "mut" ? text(n + 2) : text(n + 1) : text(n + 1) === ":" ? kind : undefined;
      if (name) found.add(name);
    }
    for (const s of outline(f.content).shapes) if (s.variants.some(v => v.name)) for (const v of s.variants) found.add(`${s.name}::${v.name}`);
  }
  return [...found];
}
