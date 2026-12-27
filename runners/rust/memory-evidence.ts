// Compares a memory diagram with what really happened in memory while its program ran. Every step has to be a moment
// of that run, in the right order: the same variables with the same values, pointers that lead to the same places, blocks
// that are really there, or really freed, and the same output.
import type { Evidence, Waiting } from "../../engine/types.ts";
import { sameText } from "../../engine/outcome.ts";
import { waiting } from "./waiting.ts";
import { CannotWatch, record, type Entry, type Holds, type LiveFrame, type Moment, type Part, type Recording, type Tools } from "./memory-probe.ts";

type Pointer = string | { to: string; kind?: "owns" | "shared" | "exclusive" | "weak" | "raw"; range?: [number, number] };
type Cell = { id: string; name?: string; value?: string; pointsTo?: Pointer; state?: string };
type Slot = Cell & { name: string; type?: string; state?: "live" | "moved" | "dropped"; fields?: Cell[] };
type Block = { id: string; label?: string; value?: string; cells?: Cell[]; counts?: Record<string, number>; state?: "live" | "freed" };
type Scene = { stack: { frame: string; slots: Slot[] }[]; heap?: Block[]; static?: Block[] };
type Step = { line?: number; output?: string; scene: Scene; waits?: Waiting[] };

type Real = { base: number; size: number; live: boolean; next?: number }; // a block of the heap. next = where its content went when it outgrew this place
type Content = { at: number; text?: string; items?: Holds[]; unit: number; len: number; cap?: number; counts?: { strong: number; weak: number }; owner: boolean };
// everything known at one moment
type View = { moment: Moment; blocks: Map<number, Real>; contents: Map<number, Content>; last: Map<number, Entry>; gone: LiveFrame[]; moved: Set<number>; used: Set<number> }; // moved = given away at some time, used = given to something that dropped it
type Bound = Map<string, number>; // which real block each block of the picture stands for

const wrapped = new Set(["RefCell", "Cell", "Mutex"]);
const bare = (h: Holds): Holds => h.k === "s" && wrapped.has(h.name) && h.parts.length === 1 ? bare(h.parts[0].holds) : h;
const letters = new TextEncoder();
const plain = (type: string) => type.replace(/\b(?:\w+::)+/g, "").replace(/'\w+\s*/g, "").replace(/\s+/g, "");
const same = (a: string, b: string) => a.replace(/[\s_]/g, "") === b.replace(/[\s_]/g, "");
const numeric = (s: string) => { const m = /^(-?)(0x[\da-f_]+|0b[01_]+|0o[0-7_]+|\d[\d_]*(?:\.[\d_]*)?(?:e-?\d+)?)(?:_?[iuf](?:8|16|32|64|128|size))?$/i.exec(s.trim()); return m ? Number(m[2].replaceAll("_", "")) * (m[1] ? -1 : 1) : undefined; };

// the ways to write down what is in a value, in the language's own notation
function written(h: Holds): string[] {
  if (h.k === "n") return [h.v, ...(/^'(.*)'$/s.test(h.v) ? [h.v.slice(1, -1)] : [])];
  if (h.k === "a") { const rows = combine(h.items.map(written)); return rows.flatMap(r => [`[${r}]`, r]); }
  if (h.k === "p") return h.text !== undefined ? [JSON.stringify(h.text), h.text] : h.items ? h.cap === undefined && h.unit && h.items.length === 1 && h.len === 1 ? written(h.items[0]) : combine(h.items.map(written)).map(r => `[${r}]`) : [];
  if (h.k === "s") {
    if (wrapped.has(h.name)) return [...written(h.parts[0].holds), ...written(h.parts[0].holds).map(w => `${h.name}(${w})`)];
    const inner = combine(h.parts.map(p => written(p.holds))), name = h.variant ?? h.name, named = h.parts.some(p => !/^\d+$/.test(p.name));
    const names = [name, ...(h.variant ? [`${h.name}::${h.variant}`] : [])];
    if (!h.parts.length) return names;
    if (named) return combine(h.parts.map(p => written(p.holds).map(w => `${p.name}: ${w}`))).flatMap(r => names.map(n => `${n} { ${r} }`));
    return inner.flatMap(r => name ? names.map(n => `${n}(${r})`) : [`(${r})`, `(${r},)`, r]);
  }
  return [];
}
function combine(options: string[][]): string[] { // one choice for each, but not every mixture: all in the first style, or all in the last
  if (options.some(o => !o.length)) return [];
  return [...new Set([options.map(o => o[0]).join(", "), options.map(o => o.at(-1)!).join(", ")])];
}
const pointers = (h: Holds): Extract<Holds, { k: "p" }>[] => h.k === "p" ? [h] : h.k === "s" ? h.parts.flatMap(p => pointers(p.holds)) : h.k === "a" ? h.items.flatMap(pointers) : [];
const hazy = (h: Holds): boolean => h.k === "?" || (h.k === "s" ? h.parts.some(p => hazy(p.holds)) : h.k === "a" ? h.items.some(hazy) : false);
const brief = (h: Holds): string => h.k === "p" ? [h.text !== undefined ? JSON.stringify(h.text) : undefined, h.cap !== undefined ? `len ${h.len}, cap ${h.cap}` : undefined].filter(Boolean).join(" with ") || "a pointer" : written(h)[0] ?? "something else";

// Does a text such as "len 4, cap 8" or "Some(3)" say what is really there?
function says(text: string, h: Holds): boolean {
  h = bare(h); text = text.replace(/^value\s+/, "");
  if (written(h).some(w => same(w, text))) return true;
  if (h.k === "n") { const a = numeric(text), b = numeric(h.v); return a !== undefined && a === b; }
  const p = h.k === "p" ? h : undefined, parts = text.split(",").map(s => s.trim());
  if (h.k === "s" && h.variant && h.parts.length && [h.variant, `${h.name}::${h.variant}`].some(n => same(n, text))) return true; // only which one it is
  if (!p) return false;
  return parts.every(part => {
    const m = /^(len|length|cap|capacity|room|strong|weak)\s*:?\s*([\d_]+)$/i.exec(part), n = Number(m?.[2].replaceAll("_", ""));
    if (/^(a |the )?(pointer|ptr|address|reference)$/i.test(part)) return true;
    if (!m) return false;
    const word = m[1].toLowerCase();
    return n === (word.startsWith("len") ? p.len : word.startsWith("cap") || word === "room" ? p.cap : word === "strong" ? p.counts?.strong : p.counts?.weak);
  });
}

// What was known at each moment of the run
function views(r: Recording): View[] {
  const all: View[] = [];
  let blocks = new Map<number, Real>(), contents = new Map<number, Content>(), last = new Map<number, Entry>(), moved = new Set<number>(), used = new Set<number>(), frames: LiveFrame[] = [], gone: LiveFrame[] = [];
  for (const moment of r.moments) {
    if (moment.blocks.length) blocks = new Map(blocks);
    for (const [what, at, size, next] of moment.blocks) {
      if (what === "+") blocks.set(at, { base: at, size, live: true });
      else { const b = blocks.get(at); if (b) blocks.set(at, { ...b, live: false, ...(what === ">" ? { next } : {}) }); if (what === ">") blocks.set(next, { base: next, size, live: true }); }
    }
    contents = new Map(contents); last = new Map(last); moved = new Set(moved); used = new Set(used);
    const sorted = [...blocks.keys()].sort((a, b) => a - b);
    const learn = (h: Holds) => {
      if (h.k === "s") h.parts.forEach(p => learn(p.holds));
      else if (h.k === "a") h.items.forEach(learn);
      else if (h.k === "p") {
        const base = holding(blocks, h.to, sorted), old = base && contents.get(base.base), content = { at: h.to, text: h.text, items: h.items, unit: h.unit, len: h.len, cap: h.cap, counts: h.counts, owner: h.how === "owns" };
        if (base && (h.text !== undefined || h.items || h.counts) && (content.owner || !old || (!old.owner && old.len <= content.len))) contents.set(base.base, { ...content, items: h.items ?? old?.items });
        h.items?.forEach(learn);
      }
    };
    for (const f of moment.frames) for (const e of f.slots) {
      if (e.state === "moved" && !moved.has(e.id)) {
        moved.add(e.id);
        const owned = pointers(last.get(e.id)?.holds ?? { k: "?" }).filter(p => p.how === "owns").map(p => holding(blocks, p.to, sorted));
        if (owned.every(b => !b || (!b.live && b.next === undefined))) used.add(e.id);
      }
      if (e.state === "live" || e.state === "part") { moved.delete(e.id); used.delete(e.id); }
      if (e.holds) { last.set(e.id, e); learn(e.holds); }
    }
    const here = new Set(moment.frames.map(f => f.id));
    gone = [...gone.filter(f => !here.has(f.id)), ...frames.filter(f => !here.has(f.id))];
    frames = moment.frames;
    all.push({ moment, blocks, contents, last, gone, moved, used });
  }
  return all;
}
function holding(blocks: Map<number, Real>, at: number, sorted = [...blocks.keys()].sort((a, b) => a - b)): Real | undefined {
  let lo = 0, hi = sorted.length - 1, best = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (sorted[mid] <= at) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  const b = best < 0 ? undefined : blocks.get(sorted[best]);
  return b && (at < b.base + b.size || at === b.base) ? b : undefined;
}

type Told = { wrong: string[]; unsure: Set<string>; bound: Bound };

// One step of the picture against one moment of the run
function compare(scene: Scene, step: Step, v: View, was: Bound, r: Recording, after: Map<string, Set<string>>, skip: Set<string>): Told {
  const wrong: string[] = [], unsure = new Set<string>(), bound = new Map(was), { moment } = v, place = new Map<string, number>(), heap = scene.heap ?? [], fixed = scene.static ?? [];
  const say = (text: string) => { wrong.push(text); };
  const nameOf = (f: LiveFrame) => r.outline.callables[f.callable]?.name ?? "";
  const fitsFrame = (label: string, f: LiveFrame) => { const c = r.outline.callables[f.callable]; return c?.closure || label.split(/[^\w]+/).includes(c?.name.split("::").at(-1) ?? ""); };

  // 1. which function of the picture is which, from the bottom of the stack up
  const pairs: { frame: Scene["stack"][number]; live?: LiveFrame; gone?: LiveFrame }[] = [];
  const left = [...moment.frames];
  const omit = (f: LiveFrame) => { if (!skip.has(nameOf(f)) && (visible(f).length || !r.outline.callables[f.callable]?.closure)) say(`"${nameOf(f)}" is running too, but the picture leaves it out`); };
  for (const frame of scene.stack) {
    const at = left.findIndex(f => fitsFrame(frame.frame, f));
    if (at >= 0) { left.splice(0, at).forEach(omit); pairs.push({ frame, live: left.shift() }); continue; }
    const old = v.gone.findLast(f => fitsFrame(frame.frame, f));
    if (old && frame.slots.every(s => s.state && s.state !== "live")) pairs.push({ frame, gone: old });
    else say(`"${frame.frame}" is not running at this point`);
  }
  left.forEach(omit);
  function visible(f: LiveFrame) { return f.slots.filter(s => s.state === "live" || s.state === "part"); }

  // the lines that the app will mark as the ones where a call waits
  for (const w of step.waits ?? []) {
    const gap = r.places.get(pairs.find(p => p.frame === scene.stack[w.at])?.live?.gap ?? -1), next = gap?.next;
    if (next && (w.line < next[0] || w.line > next[1])) say(`"${w.name}" waits on line ${next[0]}, but line ${w.line} would be marked. A step on line ${next[0]} right after the call makes it clear`);
  }

  // 2. which variable is which. With two of the same name, the newest comes last
  const matched: { slot: Slot; entry: Entry; live?: LiveFrame; label: string }[] = [];
  for (const { frame, live, gone } of pairs) {
    const f = (live ?? gone)!, used = new Set<number>();
    for (const [i, slot] of [...frame.slots.entries()].reverse()) {
      const name = /[\p{L}_][\p{L}\p{N}_]*/u.exec(slot.name.replace(/^(mut|ref)\s+/, ""))?.[0] ?? slot.name;
      const options = f.slots.filter(s => s.name === name && !used.has(s.id)), open = options.filter(s => s.state !== "ended");
      const entry = (slot.state === "dropped" ? options.findLast(s => s.state === "ended") : undefined) ?? open.at(-1) ?? options.at(-1);
      if (!entry) { if (!r.outline.callables[f.callable].closure || f.slots.length) say(`"${slot.name}" does not exist at this point`); else unsure.add(slot.name); continue; }
      used.add(entry.id);
      const known = entry.holds ? entry : { ...(v.last.get(entry.id) ?? entry), state: entry.state, parts: entry.parts };
      matched.unshift({ slot, entry: known, live, label: slot.name });
      place.set(slot.id, known.at);
      void i;
    }
    if (live) for (const s of visible(live)) if (!used.has(s.id) && !skip.has(s.name) && !finished(live, s)) say(`the picture leaves out "${s.name}"`);
  }
  // a reference that nobody uses again may be left out: its loan is over
  function finished(f: LiveFrame, e: Entry) { return !e.holds || (pointers(e.holds).length > 0 && pointers(e.holds).every(p => p.how === "shared" || p.how === "exclusive") && !after.get(`${f.gap}`)?.has(e.name)); }

  // 3. the parts of each variable
  const cells: { cell: Cell; holds: Holds; label: string; dead: boolean }[] = [];
  for (const { slot, entry, live, label } of matched) {
    const state = slot.state ?? "live", ended = !live || entry.state === "ended", wasMoved = v.moved.has(entry.id);
    const away = entry.state === "moved" || (!ended && live !== moment.frames.findLast(f => f.thread === live!.thread) && mayMove(live!, entry.name));
    if (state === "live") {
      if (ended) { say(`"${label}" is gone, but the picture shows it as if it were still there`); continue; }
      if (entry.state === "moved") { say(`"${label}" was moved, but the picture shows it as if it still held its value`); continue; }
      if (entry.state === "unset") { if (slot.value !== undefined || slot.pointsTo || slot.fields) say(`"${label}" has no value yet`); continue; }
    } else if (state === "moved" && !away && !(ended && wasMoved)) { say(`"${label}" was not moved${ended ? ", it was dropped" : ""}`); continue; } else if (state === "dropped" && !ended && !(entry.state === "moved" && v.used.has(entry.id))) { say(`"${label}" ${entry.state === "moved" ? "was given away, not dropped" : "has not been dropped"}`); continue; }
    if (slot.type !== undefined && entry.type && !sameType(slot.type, entry.type)) say(`"${label}" is a ${plain(entry.type)}, not a ${slot.type}`);
    if (!entry.holds) { if (slot.value !== undefined || slot.fields || slot.pointsTo) unsure.add(label); continue; }
    if (slot.fields) inside(slot.fields, entry.holds, label, entry, state !== "live"); else cells.push({ cell: slot, holds: entry.holds, label, dead: state !== "live" });
  }
  function mayMove(f: LiveFrame, name: string) { const now = r.places.get(f.gap), next = [...r.places.values()].find(p => p.block === now?.block && p.index > now.index); return !next || next.states.get(name)?.is === "moved"; }
  function sameType(shown: string, real: string) {
    const a = plain(shown), b = plain(real);
    return a === b || /\{\{closure|^\{?fn/.test(b) || (!a.includes("<") && b.startsWith(`${a}<`)) || (/^(raw)?(pointer|address)$/.test(a) && /^[*&]/.test(b)) || /^(impl|dyn)/.test(a);
  }
  function inside(fields: Cell[], h: Holds, label: string, entry: Entry, dead: boolean) {
    h = bare(h);
    if (h.k === "?") { unsure.add(label); return; }
    let real: { name: string; at?: number; holds?: Holds; text?: string; vtable?: number }[], tag = false;
    if (h.k === "s") { real = h.parts.map(p => ({ ...p, holds: p.holds })); if (h.variant) tag = true; } else if (h.k === "a") real = h.items.map((x, i) => ({ name: `[${i}]`, at: entry.at + i * h.unit, holds: x }));
    else if (h.k === "p" && h.vtable !== undefined) real = [{ name: "ptr", holds: { ...h, vtable: undefined } }, { name: "vtable", vtable: h.vtable }];
    else if (h.k === "p") real = [{ name: "ptr", holds: h }, ...(h.cap !== undefined || h.unit ? [{ name: "len", text: String(h.len) }] : []), ...(h.cap !== undefined ? [{ name: "cap", text: String(h.cap) }] : [])]; else { say(`"${label}" has no fields`); return; }
    const alias = (n: string) => h.k === "p" ? ({ pointer: "ptr", address: "ptr", length: "len", capacity: "cap" } as Record<string, string>)[n] ?? n : n.replace(/^\.?(\d+)$/, h.k === "a" ? "[$1]" : "$1");
    const rest = [...real], variant = h.k === "s" ? h.variant : undefined;
    for (const f of fields) {
      const its = `${label}.${f.name ?? f.id}`;
      if (!f.state && tag && (/^(which|tag|variant|kind)$/.test(f.name ?? "") || (f.value !== undefined && f.value === variant))) { tag = false; if (f.value !== variant) say(`"${label}" is ${variant}, not ${f.value}`); continue; }
      const named = f.name === undefined ? -1 : rest.findIndex(x => x.name === alias(f.name!)), at = named >= 0 ? named : f.name === undefined || (variant !== undefined && !/^\d+$/.test(f.name) && rest.every(x => /^\d+$/.test(x.name))) ? 0 : -1;
      if (f.state === "unused") { if (h.k === "s" && variant && named < 0) continue; say(`"${its}" is in use`); continue; }
      const x = rest.splice(at, at < 0 ? 0 : 1)[0];
      if (!x) { say(`"${label}" has no ${f.name ? `field called "${f.name}"` : "more fields"}`); continue; }
      if (x.at !== undefined) place.set(f.id, x.at);
      const gone = entry.parts.includes(x.name);
      if (f.state === "moved") { if (!gone && !dead) say(`"${its}" was not moved`); continue; }
      if (gone && !dead) { say(`"${its}" was moved, but the picture shows it as if it were still there`); continue; }
      if (x.vtable !== undefined) { if (!dead) table(f, x.vtable, its); continue; }
      if (x.text !== undefined) { if (f.value === undefined || !same(f.value, x.text)) say(`"${its}" is ${x.text}, not ${f.value ?? "nothing"}`); } else cells.push({ cell: h.k === "p" && f.value === undefined ? { ...f, value: "pointer" } : f, holds: x.holds!, label: its, dead });
    }
    if (tag) say(`the picture does not say which kind "${label}" is`);
    for (const x of rest) if (!entry.parts.includes(x.name) && !skip.has(x.name)) say(`the picture leaves out the field "${x.name}" of "${label}"`);
  }

  // the table with the methods of a type is part of the program. Every type has its own
  function table(f: Cell, real: number, label: string) {
    const p = typeof f.pointsTo === "string" ? { to: f.pointsTo, kind: undefined } : f.pointsTo, b = fixed.find(b => b.id === p?.to);
    if (!b || p?.kind !== "shared") return say(`"${label}" has to borrow a block that is part of the program itself`);
    const old = bound.get(b.id), other = [...bound].find(([id, at]) => at === real && id !== b.id && fixed.some(x => x.id === id));
    if (old !== undefined && old !== real) say(`"${label}" leads to the table of another type than "${b.id}"`);
    else if (other) say(`"${b.id}" and "${other[0]}" are the same table`);
    else bound.set(b.id, real);
  }

  // 4. values and pointers
  const blockOf = new Map<string, Block>([...heap, ...fixed].map(b => [b.id, b])), cellIn = new Map([...heap, ...fixed].flatMap(b => (b.cells ?? []).map((c, i) => [c.id, { block: b, index: i }] as const)));
  function bind(id: string, base: number): boolean {
    const old = bound.get(id);
    if (old === base) return true;
    if (old !== undefined) for (let b = v.blocks.get(old); b?.next !== undefined; b = v.blocks.get(b.next)) if (b.next === base) { bound.set(id, base); return true; } // it grew, and the picture kept it as one block
    if (old !== undefined) return false;
    for (const [other, at] of bound) if (at === base && blockOf.has(other)) { say(`"${other}" and "${id}" are the same block`); return true; }
    bound.set(id, base);
    return true;
  }
  const contentAt = (at: number) => { const b = holding(v.blocks, at); return b && v.contents.get(b.base); };
  function follow(cell: Cell, h: Holds, label: string) {
    const p: { to: string; kind?: string; range?: [number, number] } = typeof cell.pointsTo === "string" ? { to: cell.pointsTo } : cell.pointsTo!, all = pointers(h).filter(x => x.to), kind = p.kind ?? "owns";
    if (!all.length) { if (hazy(h)) unsure.add(label); else say(`"${label}" does not point anywhere`); return; }
    if (all.length > 1) { say(`"${label}" holds ${all.length} pointers, so its fields have to be shown`); return; }
    const real = all[0], words: Record<string, string> = { owns: "owns what it points to", shared: "borrows it to look at", exclusive: "borrows it to change", weak: "is a weak pointer", raw: "is a raw pointer" };
    if (real.how !== kind) say(`"${label}" ${words[real.how]}, but the picture says it ${words[kind]}`);
    const target = blockOf.get(p.to), inCell = cellIn.get(p.to), there = holding(v.blocks, real.to), fail = (why = "") => say(`"${label}" does not point to "${p.to}"${why}`);
    if (!target && !inCell) { // a variable or one of its fields
      const at = place.get(p.to), entry = [...matched].find(m => m.entry.at && real.to >= m.entry.at && real.to < m.entry.at + Math.max(1, m.entry.size));
      if (at === undefined) unsure.add(label); else if (at !== real.to) fail(there ? ", but to a block on the heap" : entry ? `, but to ${entry.entry.at === real.to ? "" : "a part of "}"${entry.label}"` : "");
      return;
    }
    const b = target ?? inCell!.block, isFixed = fixed.includes(b), content = there && !isFixed ? v.contents.get(there.base) : undefined;
    if (isFixed) { if (there || matched.some(m => m.entry.at && real.to >= m.entry.at && real.to < m.entry.at + m.entry.size)) return fail(", which is part of the program itself"); if (!inCell && !p.range && b.value !== undefined && real.text !== undefined && real.text !== b.value) say(`"${label}" reaches ${JSON.stringify(real.text)}, not ${JSON.stringify(b.value)}`); return; }
    if (!there) { const entry = matched.find(m => m.entry.at && real.to >= m.entry.at && real.to < m.entry.at + Math.max(1, m.entry.size)); return fail(entry ? `, but to the variable "${entry.label}"` : ", because it has no block on the heap"); }
    if (!bind(b.id, there.base)) return fail(", but to another block");
    if (kind === "owns" || !content) return;
    // which part of the block it reaches
    const start = content.at, text = content.text;
    if (inCell) { const at = cellPlace(content, inCell); if (at === undefined) unsure.add(label); else if (at !== real.to) fail(`, but to ${Math.round((real.to - start) / (content.unit || 1))} places from the beginning`); return; }
    if (text !== undefined && real.text !== undefined) {
      const chars = [...text], [from, to] = p.range ?? [0, chars.length], byte = (n: number) => letters.encode(chars.slice(0, n).join("")).length;
      if (start + byte(from) !== real.to || byte(to) - byte(from) !== real.len) say(`"${label}" reaches ${JSON.stringify(real.text)}, but the picture shows ${JSON.stringify(chars.slice(from, to).join(""))}`);
    } else if (content.unit && content.items && content.len > 1 && real.how !== "raw") {
      const from = (real.to - start) / content.unit, count = real.unit === content.unit ? real.len : real.unit / content.unit, [a, z] = p.range ?? [0, content.len];
      if (from !== a || count !== z - a) say(`"${label}" reaches ${count === 1 ? `cell ${from}` : `cells ${from} to ${from + count}`} of "${b.id}", but the picture shows ${p.range ? `${a} to ${z}` : "all of it"}`);
    } else if (content.unit && real.how !== "raw" && real.len * real.unit !== content.len * content.unit) say(`"${label}" reaches only a part of "${b.id}"`);
  }
  function cellPlace(c: Content, { block, index }: { block: Block; index: number }): number | undefined {
    const only = c.items?.length === 1 ? bare(c.items[0]) : undefined;
    if (only?.k === "s" && (block.cells!.length > 1 || only.parts.some(p => p.name === block.cells![index].name))) return partOf(only.parts, block.cells!, index)?.at;
    return c.at + index * c.unit;
  }
  function partOf(parts: Part[], shown: Cell[], index: number) { return parts.find(p => p.name === shown[index].name) ?? parts[index]; }
  function look(cell: Cell, h: Holds, label: string, dead: boolean) {
    if (hazy(h) && h.k === "?") { if (cell.value !== undefined || cell.pointsTo) unsure.add(label); return; }
    if (cell.value !== undefined && !says(cell.value, h)) { if (hazy(h)) unsure.add(label); else say(`"${label}" holds ${brief(bare(h))}, not ${cell.value}`); }
    if (dead) return;
    if (cell.pointsTo) return follow(cell, h, label);
    const full = cell.value !== undefined && !/^(a |the )?(pointer|ptr|address|reference)$/i.test(cell.value) && written(bare(h)).some(w => same(w, cell.value!));
    const leads = pointers(h).filter(p => p.to && (p.how !== "owns" || (holding(v.blocks, p.to)?.size ?? 0) > 0));
    if (leads.length && !full) say(`the picture does not show where "${label}" points`);
    else if (cell.value === undefined && !leads.length && h.k !== "s" && !(h.k === "a" && !h.items.length) && !(h.k === "n" && h.v === "()")) say(`the picture does not show that "${label}" holds ${brief(bare(h))}`);
  }
  for (const c of cells) look(c.cell, c.holds, c.label, c.dead);

  // 5. the blocks. What is inside one can point to the next, so go on until nothing new turns up
  const done = new Set<string>();
  const check = (b: Block, real: Real, c: Content | undefined) => {
    done.add(b.id);
    const name = `the block "${b.id}"`, state = b.state ?? "live";
    if (real.live !== (state === "live")) say(real.live ? `${name} has not been freed` : `${name} has been freed`);
    // numbers on its label
    const label = b.label ?? "", number = (m: RegExpExecArray | null) => m ? Number(m[1].replaceAll("_", "")) : undefined, bytes = number(/(?<!\w)([\d_]+) bytes?\b/.exec(label)), used = number(/(?<!\w)([\d_]+) in use/.exec(label)), room = number(/room for ([\d_]+)/.exec(label)), count = number(/^([\d_]+) (?!bytes?\b|in use)\p{L}+/u.exec(label));
    const unitSize = c?.unit || 1, capacity = c?.cap ?? (c ? Math.floor(real.size / unitSize) : undefined);
    if (bytes !== undefined && bytes !== real.size && !(c && bytes === c.len * unitSize && c.counts)) say(`${name} has ${real.size} bytes, not ${bytes}`);
    if (c && used !== undefined && used !== c.len) say(`${name} has ${c.len} in use, not ${used}`);
    if (c && room !== undefined && room !== capacity) say(`${name} has room for ${capacity}, not ${room}`);
    if (c && count !== undefined && count !== c.len && count !== capacity) say(`${name} holds ${c.len}, not ${count}`);
    if (b.counts) for (const [k, n] of Object.entries(b.counts)) {
      const which = /strong|own|count/i.test(k) ? "strong" : /weak/i.test(k) ? "weak" : undefined, has = which && c?.counts?.[which];
      if (has === undefined) unsure.add(`${b.id} ${k}`); else if (state === "live" && has !== n) say(`${name} has a ${which} count of ${has}, not ${n}`);
    }
    if (!c) { if (b.value !== undefined || b.cells?.length) unsure.add(b.id); return; }
    const items = c.items, only = items?.length === 1 ? bare(items[0]) : undefined, dead = state !== "live";
    if (b.value !== undefined) {
      if (c.text !== undefined) { if (b.value !== c.text && b.value !== JSON.stringify(c.text)) say(`${name} holds ${JSON.stringify(c.text)}, not ${JSON.stringify(b.value)}`); } else if (!items) unsure.add(b.id); else if (!(only ? says(b.value, only) : combine(items.map(written)).some(w => same(w, b.value!) || same(`[${w}]`, b.value!)))) say(`${name} holds ${items.map(brief).join(", ")}, not ${b.value}`);
    }
    const shown = b.cells ?? [];
    if (!shown.length) { if (b.value === undefined && (items?.length || c.text)) say(`the picture does not show what is in ${name}`); return; }
    if (c.text !== undefined && !items) { const chars = [...c.text]; shown.forEach((x, i) => { if (x.value !== undefined && x.value !== chars[i] && x.value !== `'${chars[i]}'`) say(`${name} holds ${JSON.stringify(c.text)}, not ${x.value} at place ${i}`); }); return; }
    if (!items) { unsure.add(b.id); return; }
    if (only?.k === "s" && (shown.length > 1 || only.parts.some(p => p.name === shown[0].name))) {
      const variant = only.variant, body = shown.filter(x => !(variant && x.value === variant));
      body.forEach((x, i) => { const p = partOf(only.parts, body, i); if (!p) say(`${name} has no ${x.name ?? "more fields"}`); else { place.set(x.id, p.at); look(x, p.holds, `${b.id}.${x.name ?? i}`, dead); } });
      if (body.length < only.parts.length) say(`${name} has ${only.parts.length} fields, not ${body.length}`);
      return;
    }
    const filled = shown.filter(x => x.value !== undefined || x.pointsTo).length;
    if (shown.length !== items.length && !(shown.length === capacity && filled === items.length)) say(`${name} holds ${c.len} ${c.len === 1 ? "value" : "values"}, not ${filled}`);
    shown.slice(0, items.length).forEach((x, i) => look(x, items[i], `${b.id}[${i}]`, dead));
  };
  for (let more = true; more;) {
    more = false;
    for (const b of heap) if (!done.has(b.id) && bound.has(b.id)) { const real = v.blocks.get(bound.get(b.id)!); if (real) { check(b, real, v.contents.get(real.base)); more = true; } }
    if (more) continue;
    // a block that nothing points to is recognised by what is in it
    const lone = heap.find(b => !done.has(b.id));
    if (!lone) break;
    more = true;
    const taken = new Set([...bound].filter(([id]) => blockOf.has(id)).map(([, at]) => at)), before = wrong.length;
    const match = [...v.blocks.values()].find(real => {
      const c = v.contents.get(real.base);
      if (taken.has(real.base) || !c || real.live !== ((lone.state ?? "live") === "live")) return false;
      const sure = new Set(unsure);
      check(lone, real, c);
      const fine = wrong.length === before;
      if (!fine) { wrong.length = before; unsure.clear(); sure.forEach(x => unsure.add(x)); }
      return fine;
    });
    done.add(lone.id);
    if (match) bound.set(lone.id, match.base); else say(`the program has no block like "${lone.id}" at this point`);
  }
  // 6. what is on the screen
  if (step.output !== undefined && !moment.output.some(o => sameText(step.output!, o))) say(`the program has printed ${JSON.stringify(moment.output.at(-1))}, not ${JSON.stringify(step.output)}`);
  return { wrong, unsure, bound };
}

// Whether a moment belongs to a line, and in which order the lines of one moment come
function atLine(m: Moment, line: number, r: Recording): number | undefined {
  if (m.at === "end" || m.at === "over") return m.line === line ? line : undefined;
  if (m.at === "gap") return m.gap?.covers.includes(line) ? line : m.gap?.before.includes(line) ? 1e6 + line : undefined;
  const near = m.line === line || m.frames.some(f => { const next = r.places.get(f.gap)?.next; return !!next && line >= next[0] && line <= next[1]; }); // a panic shows on the line it happened, and on the lines that are waiting for it
  return near ? 0 : undefined;
}

export async function memoryEvidence(diagram: { steps: Step[]; leavesOut?: string[] }, code: string, tools: Tools): Promise<Evidence> {
  let r: Recording;
  try { r = await record(code, tools); } catch (e) { if (e instanceof CannotWatch) return { doubts: [], unsure: [`the picture, because ${e.message}`] }; throw e; }
  return judge(diagram, r, code);
}

export function judge(diagram: { steps: Step[]; leavesOut?: string[] }, r: Recording, code: string): Evidence {
  const all = views(r), silent = diagram.steps.every(s => s.output === undefined), lines = code.split("\n"), skip = new Set(diagram.leavesOut ?? []);
  const waits = waiting(diagram, code), steps = diagram.steps.map((s, i): Step => ({ ...s, waits: waits[i], ...(silent && s.line === undefined ? {} : { output: s.output ?? "" }) }));
  // the names that a function still uses after each place
  const after = new Map([...r.places].map(([i, p]) => {
    const c = p.block.callable, loop = lines.slice(p.block.callable.line - 1, p.lines[1]).some(l => /\b(loop|while|for)\b/.test(l)); // in a loop, everything may come round again
    return [`${i}`, new Set(lines.slice(loop ? c.line - 1 : p.lines[1], c.close).join("\n").match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? [])] as const;
  }));
  let best: { step: number; wrong: string[]; count: number } = { step: -1, wrong: [], count: Infinity }, tries = 0;
  // A line can come by more than once, so look for one way to place every step.
  const place = (i: number, from: number, rank: number, bound: Bound, unsure: Set<string>): Set<string> | undefined => {
    if (i === steps.length) return unsure;
    const step = steps[i];
    let any = false;
    for (let j = from; j < all.length && tries < 50_000; j++) {
      const order = step.line === undefined ? j === from ? rank : 0 : atLine(all[j].moment, step.line, r);
      if (order === undefined || (j === from && order < rank)) continue;
      any = true; tries++;
      const told = compare(step.scene, step, all[j], bound, r, after, skip);
      if (!told.wrong.length) { const done = place(i + 1, j, order, told.bound, new Set([...unsure, ...told.unsure])); if (done) return done; } else if (i > best.step || (i === best.step && told.wrong.length < best.count)) best = { step: i, wrong: told.wrong, count: told.wrong.length };
    }
    if (!any && i > best.step) best = { step: i, wrong: [`the program does not come to line ${step.line}${i ? " after that" : ""}`], count: Infinity };
    return undefined;
  };
  const unsure = place(0, 0, 0, new Map(), new Set());
  if (unsure) return { doubts: [], unsure: [...unsure].map(x => `"${x}"`) };
  const line = steps[best.step]?.line;
  return { doubts: [...new Set(best.wrong)].map(w => `step ${best.step + 1}${line === undefined ? "" : ` (line ${line})`}: ${w}`) };
}
