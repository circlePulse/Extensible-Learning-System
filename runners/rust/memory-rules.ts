// What Rust guarantees about memory, checked against every step of a memory diagram.
type Pointer = string | { to: string; kind: "owns" | "shared" | "exclusive" | "weak" | "raw"; range?: [number, number]; via?: string };
type Cell = { id: string; value?: string; pointsTo?: Pointer };
type Slot = Cell & { state: "live" | "moved" | "dropped"; fields?: (Cell & { name?: string; state?: "moved" | "unused" })[] };
type Block = { id: string; value?: string; cells: Cell[]; counts?: Record<string, number>; state: "live" | "freed" };
type Scene = { stack: { frame: string; slots: Slot[] }[]; heap: Block[]; static: Block[] };
type Link = Exclude<Pointer, string> & { from: string };
type Place = { root: string; from: number; to: number }; // a stretch of cells or fields inside one block or variable

const overlap = (a: Place, b: Place) => a.root === b.root && a.from < b.to && b.from < a.to;
const loan = (l: Link) => l.kind === "shared" || l.kind === "exclusive";

function look(scene: Scene) {
  const slots = scene.stack.flatMap(f => f.slots), blocks = [...scene.heap, ...scene.static], places = new Map<string, Place>();
  for (const [root, parts] of [...slots.map(s => [s.id, s.fields ?? []] as const), ...blocks.map(b => [b.id, b.cells] as const)]) {
    places.set(root, { root, from: 0, to: Infinity });
    parts.forEach((p, i) => places.set(p.id, { root, from: i, to: i + 1 }));
  }
  const links: Link[] = [...slots, ...slots.flatMap(s => s.fields ?? []), ...blocks.flatMap(b => b.cells)].flatMap(c => c.pointsTo ? [{ from: c.id, ...(typeof c.pointsTo === "string" ? { to: c.pointsTo, kind: "owns" as const } : c.pointsTo) }] : []);
  const aim = (l: Link): Place => { const p = places.get(l.to)!; return l.range ? { root: p.root, from: l.range[0], to: l.range[1] } : p; };
  // a loan of a value is a loan of everything it owns
  const reach = (p: Place, seen = new Set<string>()): Place[] => [p, ...links.filter(l => l.kind === "owns" && !seen.has(l.from) && overlap(places.get(l.from)!, p)).flatMap(l => { seen.add(l.from); return reach(aim(l), seen); })];
  // the borrowers that passed this loan on, nearest first
  const from = (l: Link): string[] => { const all: string[] = []; for (let up = l.via; up !== undefined && !all.includes(up); up = links.find(x => x.from === up)?.via) all.push(up); return all; };
  const text = (p: Place) => { const b = blocks.find(b => b.id === p.root); return b && JSON.stringify([b.value === undefined ? undefined : [...b.value].slice(p.from, p.to).join(""), b.cells.slice(p.from, p.to).map(c => c.value)]); };
  // text is counted in bytes, the way Rust counts it
  const size = (p: Place) => { const b = blocks.find(b => b.id === p.root); return b && (b.value === undefined ? Math.min(p.to, b.cells.length) - p.from : new TextEncoder().encode([...b.value].slice(p.from, p.to).join("")).length); };
  return { slots, links, aim, reach, from, text, size, heap: new Map(scene.heap.map(b => [b.id, b])), owner: (id: string) => links.find(l => l.kind === "owns" && l.to === id)?.from };
}

export function memoryRules(scenes: Scene[]): string[] {
  const wrong: string[] = [];
  let was: ReturnType<typeof look> | undefined;
  scenes.forEach((scene, i) => {
    const say = (text: string) => wrong.push(`step ${i + 1}: ${text}`), now = look(scene), { slots, links, heap } = now;
    for (const b of scene.heap) {
      const to = links.filter(l => l.to === b.id || b.cells.some(c => c.id === l.to)), owners = to.filter(l => l.kind === "owns").length;
      if (b.state === "freed" && to.some(l => l.kind !== "raw" && l.kind !== "weak")) say(`"${b.id}" is freed, but something still points to it`);
      if (b.state === "freed" && b.cells.some(c => links.some(l => l.from === c.id && l.kind !== "raw" && l.kind !== "weak"))) say(`"${b.id}" is freed, but still points somewhere`);
      if (b.state === "live" && !b.counts && owners !== 1) say(`"${b.id}" has ${owners} owners instead of one`);
      if (b.state === "live" && was?.heap.get(b.id)?.state === "freed") say(`"${b.id}" was freed and came back`);
    }
    for (const [id, b] of was?.heap ?? []) if (b.state === "live" && !heap.has(id)) say(`"${id}" disappeared without being freed`);
    for (const l of links) if (l.kind === "owns" && l.range) say(`"${l.from}" owns only part of "${l.to}". An owner has all of it`);
    for (const b of scene.heap) if (b.cells.length > 1) for (const l of links) if (l.kind === "owns" && b.cells.some(c => c.id === l.to)) say(`"${l.from}" owns only one cell of "${b.id}". An owner has all of it`);
    for (const s of slots) {
      const inside = [s, ...(s.fields ?? [])], dead = s.state !== "live";
      if (dead && inside.some(c => c.pointsTo)) say(`"${s.id}" is ${s.state}, but still points somewhere`);
      if (dead && links.some(l => l.kind !== "raw" && inside.some(c => c.id === l.to))) say(`"${s.id}" is ${s.state}, but something still points to it`);
      for (const f of s.fields ?? []) if (f.state && links.some(l => l.kind !== "raw" && l.to === f.id)) say(`"${f.id}" is ${f.state}, but something still points to it`);
      if (s.fields?.some(f => f.state === "moved") && links.some(l => l.kind !== "raw" && l.to === s.id)) say(`part of "${s.id}" has moved, so nothing can borrow all of it`);
    }
    // a length or a capacity beside a pointer counts what the pointer reaches
    for (const s of slots) {
      const inside = links.filter(l => s.fields?.some(f => f.id === l.from)), size = (name: string) => { const v = s.fields?.find(f => f.name === name)?.value; return v === undefined ? undefined : Number(v.replaceAll("_", "")); };
      const len = size("len") ?? size("length"), cap = size("cap") ?? size("capacity"), p = inside.length === 1 ? now.aim(inside[0]) : undefined, holds = p && now.size(p);
      if (len !== undefined && holds !== undefined && len !== holds) say(`"${s.id}" says its length is ${len}, but it reaches ${holds}`);
      if (cap !== undefined && len !== undefined && cap < len) say(`"${s.id}" has less room (${cap}) than it uses (${len})`);
    }
    // one that may change it, or any number that only look
    const loans = links.filter(loan);
    loans.forEach((a, n) => {
      for (const b of loans.slice(n + 1)) {
        if ((a.kind === "shared" && b.kind === "shared") || now.from(a).includes(b.from) || now.from(b).includes(a.from)) continue;
        if (now.reach(now.aim(a)).some(p => overlap(p, now.aim(b))) || now.reach(now.aim(b)).some(p => overlap(p, now.aim(a)))) say(`"${(a.kind === "exclusive" ? a : b).to}" is borrowed exclusively and by something else ("${a.from}" and "${b.from}")`);
      }
    });
    // whatever stays lent from one step to the next stays where it is, and what is only looked at stays as it is
    for (const l of loans) {
      const old = was?.links.find(x => x.from === l.from && x.to === l.to && x.kind === l.kind && `${x.range}` === `${l.range}`);
      if (!old || !was) continue;
      for (const p of now.reach(now.aim(l))) {
        if (heap.has(p.root) && was.owner(p.root) && !heap.get(p.root)!.counts && was.owner(p.root) !== now.owner(p.root)) say(`"${p.root}" changed hands while "${l.from}" borrows it`);
        if (l.kind === "shared" && !heap.get(p.root)?.counts && was.text(p) !== undefined && was.text(p) !== now.text(p)) say(`"${p.root}" changed while "${l.from}" only looks at it`);
      }
    }
    was = now;
  });
  return wrong;
}
