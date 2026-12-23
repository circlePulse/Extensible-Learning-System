// The learner reads the names first. A run ties a name to a thread or a lock only by the order in which they appear, so it
// can't notice when two names are swapped. The words on the line can: "let ann = spawn(…)" is not where Ben starts.
import { tokens, type Token } from "./outline.ts";

export type Named = { id: string; name: string };
type Spot = { sure: string[]; maybe: string[] }; // the words that name what the line is about, and the ones that only may do so
const closes: Record<string, string> = { ")": "(", "]": "[", "}": "{" }, opens = new Set(Object.values(closes));
const small = new Set(["a", "an", "the", "of", "and", "in", "on", "to"]);
const parts = (s: string) => s.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").toLowerCase().match(/\p{L}+|\d+/gu) ?? [];
const wordsOf = (name: string) => parts(name).filter((w, i, all) => i === all.length - 1 || !small.has(w)); // "a cook", but also "thread A"

// Who a line names, out of these, although the picture says it is about somebody else
export class Names {
  private own = new Map<string, Set<string>>();
  private all: Named[];
  constructor(all: Named[], code: string) {
    this.all = all;
    // nobody sees an id, so it only counts where the program knows none of the names
    const has = new Set(said(tokens(code))), known = all.some(x => wordsOf(x.name).some(w => has.has(w))), words = new Map(all.map(x => [x.id, new Set(wordsOf(known ? x.name : x.id))]));
    for (const [id, mine] of words) this.own.set(id, new Set([...mine].filter(w => ![...words].some(([other, theirs]) => other !== id && theirs.has(w)))));
  }
  name = (id: string) => this.all.find(x => x.id === id)?.name ?? id;
  other(ids: string[], words: string[]): string | undefined {
    const has = (id: string) => words.some(w => this.own.get(id)?.has(w));
    return ids.some(has) ? undefined : this.all.find(x => !ids.includes(x.id) && has(x.id))?.id;
  }
}

function read(code: string) {
  const t = tokens(code), lines: number[] = [];
  let line = 1, at = 0;
  for (const x of t) { for (; at < x.at; at++) if (code[at] === "\n") line++; lines.push(line); }
  const back = (i: number) => { for (let deep = 0, from = i; i >= 0; i--) { if (closes[t[i].text]) deep++; else if (opens.has(t[i].text) && !--deep) return i; if (i < from - 5000) break; } return -1; };
  const on = (i: number) => { for (let deep = 0; i < t.length; i++) { if (opens.has(t[i].text)) deep++; else if (closes[t[i].text] && !--deep) return i; } return t.length - 1; };
  return { t, lines, back, on };
}
const said = (all: Token[]) => all.flatMap(x => x.kind === "word" || x.text.startsWith('"') || /^\d+$/.test(x.text) ? parts(x.text) : []);
const letters = (words: string[]) => words.filter(w => !/^\d/.test(w)), digits = (words: string[]) => words.filter(w => /^\d/.test(w)); // fork 1 can well be forks[0]

// What is started on a line, one after another: with spawn, or as a part of join!
export function startsOn(code: string, line: number): Spot[] {
  const { t, lines, on, back } = read(code), all: Spot[] = [];
  for (let i = lines.indexOf(line); i >= 0 && lines[i] === line; i++) {
    if (/^spawn(_\w+)?$/.test(t[i].text) && t[i + 1]?.text === "(") {
      // from the beginning of the statement: is the result given a name?
      let from = i;
      while (from > 0 && ![";", "{", "}", "(", ",", "["].includes(t[from - 1].text)) from = closes[t[from - 1].text] ? back(from - 1) : from - 1;
      const bound = t[from].text === "let" ? said(t.slice(from + 1, t.findIndex((x, n) => n > from && ["=", ":"].includes(x.text)))) : [], end = on(i + 1);
      all.push({ sure: letters(bound), maybe: [...digits(bound), ...lines[end] === line ? said(t.slice(i + 2, end)) : said(t.slice(from, i).filter(x => x.text.startsWith('"')))] });
    } else if (/^(try_)?join$/.test(t[i].text) && t[i + 1]?.text === "!") {
      const end = on(i + 2);
      for (let at = i + 3; at < end;) {
        let to = at;
        while (to < end && t[to].text !== ",") to = opens.has(t[to].text) ? on(to) + 1 : to + 1;
        const part = said(t.slice(at, to));
        all.push(to - at === 1 ? { sure: letters(part), maybe: digits(part) } : { sure: [], maybe: part });
        at = to + 1;
      }
      i = end;
    }
  }
  return all;
}
// What stands before a call on this line, such as "KNIFE" in "KNIFE.lock()"
export function before(code: string, line: number, calls: string[]): Spot {
  const { t, lines, back } = read(code), spot: Spot = { sure: [], maybe: [] };
  t.forEach((x, i) => {
    if (lines[i] !== line || !calls.includes(x.text) || t[i - 1]?.text !== ".") return;
    let at = i - 2;
    const index: string[] = [];
    while (at > 0 && closes[t[at].text]) { const from = back(at); index.push(...said(t.slice(from, at))); at = from - 1; }
    if (t[at]?.kind !== "word") return;
    // a field, or a variable that a function is given, can be something else each time
    const alone = ![".", "::"].includes(t[at - 1]?.text) && !index.length && !given(t, at);
    (alone ? spot.sure : spot.maybe).push(...letters(parts(t[at].text)));
    spot.maybe.push(...digits(parts(t[at].text)), ...index);
  });
  return spot;
}
// whether a variable is a parameter of the function around it
function given(t: Token[], at: number): boolean {
  for (let i = at, deep = 0; i > 0; i--) {
    if (t[i].text === "}") deep++; else if (t[i].text === "{" && --deep < 0) {
      deep = 0;
      let from = i - 1;
      while (from > 0 && ![";", "{", "}", "fn"].includes(t[from].text)) from--;
      if (t[from].text === "fn") return t.slice(from, i).some((x, n, all) => x.text === t[at].text && all[n + 1]?.text === ":");
    }
  }
  return false;
}

type Claim = { ids: string[]; names?: Names; spot: Spot; line: number; what: string }; // names: who else it could be about, if not a lane
// "wrong" is a line that names somebody else for sure, or two that name each other. The rest is only pointed out
export function misnamed(names: Names, claims: Claim[]): { wrong: string[]; open: string[] } {
  const wrong = new Set<string>(), open = new Set<string>();
  const found = claims.map(c => { const all = [...c.spot.sure, ...c.spot.maybe], by = c.names ?? names, maybe = by.other(c.ids, all); return { ...c, by, maybe, sure: maybe && by.other(c.ids, c.spot.sure) }; });
  for (const f of found) {
    if (!f.maybe) continue;
    const crossed = found.some(g => g.by === f.by && g.maybe && !f.ids.includes(g.ids[0]) && g.ids.includes(f.maybe!));
    if (f.sure || crossed) wrong.add(`the picture shows that ${f.what} on line ${f.line}, but that line is about "${f.by.name(f.sure ?? f.maybe)}"`);
    else open.add(`whether ${f.what} on line ${f.line}, because that line names "${f.by.name(f.maybe)}"`);
  }
  return { wrong: [...wrong], open: [...open] };
}
// The names of everything that starts on a line. When a loop starts several, no word on the line says which is which
export function starters(names: Names, code: string, starts: { id: string; line?: number }[]): Claim[] {
  return [...new Set(starts.map(s => s.line))].flatMap(line => {
    if (!line) return [];
    const here = starts.filter(s => s.line === line), spots = startsOn(code, line);
    return spots.length === here.length ? here.map((s, i) => ({ ids: [s.id], spot: spots[i], line, what: `"${names.name(s.id)}" starts` })) : [];
  });
}
