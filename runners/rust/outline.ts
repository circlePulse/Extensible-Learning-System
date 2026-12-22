// A light reading of a Rust program: where its functions, blocks and statements begin and end, and which variables each
// block can name. It knows nothing about types and leaves every judgement to the compiler.
export type Token = { text: string; at: number; end: number; kind: "word" | "mark" | "literal" };
export type Callable = { name: string; line: number; close: number; closure: boolean; fixed: boolean }; // fixed = worked out by the compiler, so nothing can watch it
export type Name = { name: string; from: number }; // can be used from this place in the text on
export type Block = { callable: Callable; parent?: Block; names: Name[]; kind: "body" | "block" };
// A place between two statements. "lines" are the lines it comes straight after, "next" the ones that follow it.
export type Gap = { at: number; block: Block; lines: [number, number]; next?: [number, number]; opens?: boolean; tail?: { from: number; to: number } };
export type Shape = { name: string; owner: string; after: number; generics: string; args: string; types: string[]; where: string; variants: { name?: string; fields: string[]; named: boolean }[] };
export type Outline = { gaps: Gap[]; callables: Callable[]; shapes: Shape[]; main?: { at: number; result: string; close: number }; crates: number[]; inner: [number, number][] };

const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
export function tokens(code: string): Token[] {
  const all: Token[] = [];
  let i = 0;
  const literal = (text: string) => { all.push({ text, at: i, end: i + text.length, kind: "literal" }); i += text.length; };
  while (i < code.length) {
    const rest = code.slice(i);
    const space = /^\s+|^\/\/[^\n]*/.exec(rest)?.[0];
    if (space) { i += space.length; continue; }
    if (rest.startsWith("/*")) { let depth = 0; do { if (code.startsWith("/*", i)) { depth++; i += 2; } else if (code.startsWith("*/", i)) { depth--; i += 2; } else i++; } while (depth && i < code.length); continue; }
    const text = /^[bc]?r(#*)"[\s\S]*?"\1/.exec(rest)?.[0] ?? /^[bc]?"(\\[\s\S]|[^"\\])*"/.exec(rest)?.[0] ?? /^b?'(\\u\{[^}]*\}|\\x..|\\.|[^'\\])'/u.exec(rest)?.[0] ?? /^'\w+/.exec(rest)?.[0] ?? /^\d\w*(\.(?![.\w])|\.\d\w*)?/.exec(rest)?.[0];
    if (text) { literal(/^\d/.test(text) && all.at(-1)?.text === "." ? /^\d+/.exec(text)![0] : text); continue; } // x.0.1 is two fields
    const word = /^(r#)?[\p{L}_][\p{L}\p{N}_]*/u.exec(rest)?.[0];
    if (word) { all.push({ text: word, at: i, end: i + word.length, kind: "word" }); i += word.length; continue; }
    const mark = /^(=>|->|::|\|\||&&|\.\.[.=]?|==|!=|<=)/.exec(rest)?.[0] ?? rest[0];
    all.push({ text: mark, at: i, end: i + mark.length, kind: "mark" });
    i += mark.length;
  }
  return all;
}

const keywords = new Set(["mut", "ref", "box", "true", "false", "crate", "super", "Self"]);
const items = new Set(["fn", "struct", "enum", "union", "impl", "trait", "mod", "use", "static", "type", "macro_rules", "pub", "extern"]);
const before = new Set(["(", ",", "=", "=>", "{", "}", ";", "[", ":", "&&", "||", "!", "&", "return", "move", "in", "break", "else"]);

export function outline(code: string): Outline {
  const t = tokens(code), mate = new Map<number, number>(), open: number[] = [], starts = [0];
  for (let i = 0; i < code.length; i++) if (code[i] === "\n") starts.push(i + 1);
  const lineAt = (at: number) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= at) lo = mid; else hi = mid - 1; } return lo + 1; };
  t.forEach((x, i) => { if (x.kind !== "mark") return; if (pairs[x.text]) open.push(i); else if (Object.values(pairs).includes(x.text)) { const from = open.pop(); if (from !== undefined) mate.set(from, i); } });
  const out: Outline = { gaps: [], callables: [], shapes: [], crates: t.flatMap((x, i) => x.text === "crate" && t[i + 1]?.text === "::" ? [x.end] : []), inner: [] };
  const is = (i: number, text: string) => t[i]?.text === text, close = (i: number) => mate.get(i) ?? t.length - 1, line = (i: number) => lineAt(t[Math.min(i, t.length - 1)].at);
  // the first of these marks that is not inside brackets
  const find = (from: number, to: number, ...marks: string[]) => { let i = from; while (i < to && !marks.includes(t[i].text)) i = pairs[t[i].text] ? close(i) + 1 : i + 1; return i; };
  // the end of <…> that starts here
  const angles = (i: number) => { if (!is(i, "<")) return i; for (let depth = 0; i < t.length; i++) { if (t[i].text === "<") depth++; else if (t[i].text === ">" && !--depth) return i + 1; else if (pairs[t[i].text]) i = close(i); } return i; };
  const split = (from: number, to: number): [number, number][] => { // at commas, minding brackets and <…>
    const parts: [number, number][] = [];
    let start = from, depth = 0;
    for (let i = from; i < to; i++) {
      if (pairs[t[i].text]) i = close(i);
      else if (t[i].text === "<") depth++;
      else if (t[i].text === ">") depth--;
      else if (t[i].text === "," && depth <= 0) { if (i > start) parts.push([start, i]); start = i + 1; }
    }
    return start < to ? [...parts, [start, to]] : parts;
  };
  const text = (from: number, to: number) => to > from ? code.slice(t[from].at, t[to - 1].end) : "";
  // the variables that a pattern makes. Types and constants begin with a capital, and "name:" is a field
  const bound = (from: number, to: number, at: number): Name[] => t.slice(from, to).flatMap((x, n) => {
    const next = t[from + n + 1]?.text;
    return x.kind === "word" && /^(r#)?[\p{Ll}_]/u.test(x.text) && x.text !== "_" && !keywords.has(x.text) && !(from + n + 1 < to && ["::", "(", "{", ":", "!"].includes(next!)) ? [{ name: x.text, from: at }] : [];
  });
  const skipAttributes = (i: number) => { while (is(i, "#")) { const at = is(i + 1, "!") ? i + 2 : i + 1; if (at === i + 2) out.inner.push([t[i].at, t[close(at)].end]); i = close(at) + 1; } return i; };

  function fn(i: number, owner: string, fixed: boolean): number { // i is at "fn"
    const name = t[i + 1].text, params = find(angles(i + 2), t.length, "("), end = close(params), body = find(end + 1, t.length, "{", ";");
    if (!is(body, "{")) return body + 1;
    const callable: Callable = { name: owner ? `${owner}::${name}` : name, line: line(i), close: line(close(body)), closure: false, fixed };
    const names = split(params + 1, end).flatMap(([from, to]) => { const colon = find(skipAttributes(from), to, ":"); return t.slice(from, colon).some(x => x.text === "self") ? [{ name: "self", from: 0 }] : bound(from, colon, 0); });
    out.callables.push(callable);
    if (name === "main" && !owner) out.main = { at: t[i + 1].at, result: text(end + 1, body), close: callable.close };
    block(body, { callable, names, kind: "body" }, line(i));
    return close(body) + 1;
  }

  function shape(i: number, owner: string): number { // i is at "struct" or "enum"
    const name = t[i + 1].text, generic = angles(i + 2), params = split(i + 3, generic - 1).map(([from, to]) => text(from, to)), body = find(generic, t.length, "{", "(", ";");
    const fields = (at: number) => split(at + 1, close(at)).map(([from, to]) => { let j = skipAttributes(from); if (is(j, "pub")) j += is(j + 1, "(") ? close(j + 1) - j + 1 : 1; return t[j].text; });
    const read = (at: number) => is(at, "{") ? { fields: fields(at), named: true } : is(at, "(") ? { fields: fields(at).map((_, n) => String(n)), named: false } : { fields: [], named: false };
    const last = is(body, ";") ? body : is(body, "(") ? find(close(body) + 1, t.length, ";") : close(body), where = is(body, "{") ? body : last, clause = find(is(body, "(") ? close(body) + 1 : generic, where, "where");
    const variants = is(i, "enum") ? split(body + 1, close(body)).map(([from]) => { const at = skipAttributes(from); return { name: t[at].text, ...read(at + 1) }; }) : [read(body)];
    if (!is(i, "union")) out.shapes.push({
      name, owner, after: t[last].end, variants, where: text(clause, where), generics: params.join(", "),
      args: params.map(p => p.replace(/^const\s+/, "").replace(/[:=][\s\S]*$/, "").trim()).join(", "), types: params.filter(p => !/^('|const\b)/.test(p)).map(p => p.replace(/[:=][\s\S]*$/, "").trim()),
    });
    return last + 1;
  }

  // one item, such as a function or a type. Gives back where the next one starts
  function item(i: number, owner: string, fixed = false): number {
    i = skipAttributes(i);
    for (;; i++) {
      if (is(i, "pub")) { if (is(i + 1, "(")) i = close(i + 1); } else if (is(i, "const") && ["fn", "unsafe", "async", "extern"].includes(t[i + 1]?.text)) fixed = true;
      else if (!["unsafe", "async", "default"].includes(t[i]?.text) && !(is(i, "extern") && !is(i + 1, "crate"))) break;
      else if (is(i, "extern") && t[i + 1]?.kind === "literal") i++;
    }
    if (is(i, "fn")) return fn(i, owner, fixed);
    if (["struct", "enum", "union"].includes(t[i]?.text) && t[i + 1]?.kind === "word") return shape(i, owner);
    if (is(i, "impl") || is(i, "trait") || is(i, "mod")) {
      const body = find(i, t.length, "{", ";");
      if (!is(body, "{")) return body + 1;
      const head = find(i, body, "where"), whose = is(i, "impl") ? (() => { const f = find(angles(i + 1), head, "for"); return f < head ? f + 1 : angles(i + 1); })() : i + 1;
      let at = whose; while (at < head && t[at].kind !== "word") at++;
      while (is(at + 1, "::") && t[at + 2]?.kind === "word") at += 2;
      several(body + 1, close(body), is(i, "mod") ? "" : t[at]?.text ?? "");
      return close(body) + 1;
    }
    if (is(i, "macro_rules")) return close(find(i, t.length, "{", "(", "[")) + 1;
    return find(i, t.length, ";") + 1;
  }
  function several(i: number, to: number, owner: string) { while (i < to) { const next = item(i, owner); i = Math.max(next, i + 1); } }

  // where an "if", "match", loop or bare block ends
  function blockLike(i: number): number | undefined {
    if (t[i]?.text.startsWith("'") && is(i + 1, ":")) i += 2;
    if (is(i, "{")) return close(i) + 1;
    if (["unsafe", "loop"].includes(t[i]?.text) && is(i + 1, "{")) return close(i + 1) + 1;
    if (!["if", "match", "while", "for"].includes(t[i]?.text)) return;
    let end = close(find(i, t.length, "{")) + 1;
    if (is(i, "if")) while (is(end, "else")) end = close(find(end, t.length, "{")) + 1;
    return end;
  }

  function block(at: number, b: Block, headLine: number) { // at is the opening brace
    const end = close(at), gaps: Gap[] = [];
    const gap = (g: Omit<Gap, "block">) => { const x = { ...g, block: b }; const last = gaps.at(-1); if (last && !last.tail) last.next = g.lines; gaps.push(x); out.gaps.push(x); };
    gap({ at: t[at].end, lines: [headLine, line(at)], opens: b.kind === "body" });
    let i = at + 1;
    while (i < end) {
      if (is(i, ";")) { i++; continue; }
      const start = i;
      i = skipAttributes(i);
      const word = t[i]?.text, next = t[i + 1]?.text;
      if (items.has(word) && !(word === "union" && next !== undefined && !/^\w/.test(next)) || (word === "const" && next !== "{") || (word === "unsafe" && ["fn", "impl", "trait", "extern"].includes(next)) || (word === "async" && next === "fn")) { i = item(i, ""); continue; }
      if (word === "let") {
        const stop = find(i, end, ";"), equals = find(i + 1, stop, "=", ":"), value = find(i + 1, stop, "=");
        expression(value + 1, stop, b);
        b.names.push(...bound(i + 1, equals, t[stop].end));
        i = stop + 1;
        gap({ at: t[stop].end, lines: [line(start), line(stop)] });
        continue;
      }
      let stop = blockLike(i);
      if (stop === undefined || is(stop, ".") || is(stop, "?")) stop = find(i, end, ";");
      else if (is(stop, ";")) { /* belongs to it */ } else if (stop < end) stop--;
      expression(i, stop + 1 > end ? end : stop + 1, b);
      if (stop >= end) { gap({ at: t[end - 1].end, lines: [line(start), line(end - 1)], tail: { from: t[i].at, to: t[end - 1].end } }); i = end; } else {
        gap({ at: t[stop].end, lines: [line(start), line(stop)] });
        i = stop + 1;
      }
    }
  }

  // looks for the blocks inside an expression
  function expression(i: number, to: number, b: Block) {
    const inside = (at: number, names: Name[], head: number, callable = b.callable, parent = b) => { block(at, { callable, parent, names, kind: callable === b.callable ? "block" : "body" }, head); return close(at) + 1; };
    const lets = (from: number, until: number) => { const names: Name[] = []; for (let j = from; j < until; j++) if (is(j, "let")) { const equals = find(j + 1, until, "="); names.push(...bound(j + 1, equals, 0)); j = equals; } return names; };
    while (i < to) {
      const x = t[i].text;
      if (t[i].kind === "word" && is(i + 1, "!") && pairs[t[i + 2]?.text]) { i = close(i + 2) + 1; continue; } // what a macro does with its text is its own business
      if (x === "match") {
        const body = find(i, to, "{");
        expression(i + 1, body, b);
        for (let arm = body + 1; arm < close(body);) {
          const arrow = find(arm, close(body), "=>"), names = bound(skipAttributes(arm), find(arm, arrow, "if"), 0);
          if (is(arrow + 1, "{")) { arm = inside(arrow + 1, names, line(arm)); if (is(arm, ",")) arm++; } else { const comma = find(arrow + 1, close(body), ","); expression(arrow + 1, comma, { callable: b.callable, parent: b, names, kind: "block" }); arm = comma + 1; }
        }
        i = close(body) + 1;
      } else if (x === "if" || x === "while") { const body = find(i, to, "{"); expression(i + 1, body, b); i = inside(body, lets(i, body), line(i)); } else if (x === "for" && !is(i + 1, "<")) { const at = find(i, to, "in"), body = find(at, to, "{"); expression(at + 1, body, b); i = inside(body, bound(i + 1, at, 0), line(i)); } else if ((x === "|" || x === "||") && (!t[i - 1] || before.has(t[i - 1].text) || t[i - 1].text === "|")) {
        const last = x === "||" ? i : find(i + 1, to, "|"), names = split(i + 1, last).flatMap(([from, until]) => bound(from, find(from, until, ":"), 0));
        const callable: Callable = { name: "closure", line: line(i), close: 0, closure: true, fixed: b.callable.fixed };
        let body = last + 1;
        if (is(body, "->")) body = find(body, to, "{");
        out.callables.push(callable);
        const stop = is(body, "{") ? close(body) + 1 : find(body, to, ",", ";");
        callable.close = line(stop - 1);
        if (is(body, "{")) inside(body, names, line(i), callable); else expression(body, stop, { callable, parent: b, names, kind: "block" });
        i = stop;
      } else if (x === "async" && (is(i + 1, "{") || is(i + 1, "move"))) {
        const body = find(i, to, "{"), callable: Callable = { name: "async", line: line(i), close: line(close(body)), closure: true, fixed: b.callable.fixed };
        out.callables.push(callable);
        i = inside(body, [], line(i), callable);
      } else if (x === "{") {
        const last = t[i - 1], value = last && (/^\p{Lu}/u.test(last.text) || last.text === ">"); // Name { … } makes a value
        if (value) { expression(i + 1, close(i), b); i = close(i) + 1; } else i = inside(i, [], line(i));
      } else i++;
    }
  }
  several(0, t.length, "");
  return out;
}

// the variables that can be named at a gap, the nearest first
export function namesAt(g: Gap): string[] {
  const all: string[] = [];
  for (let b: Block | undefined = g.block; b && b.callable === g.block.callable; b = b.parent) for (const n of b.names.toReversed()) if (n.from <= g.at && !all.includes(n.name)) all.push(n.name);
  return all;
}
