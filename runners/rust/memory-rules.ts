// What Rust guarantees about memory, checked against every step of a memory diagram.
type Pointer = string | { to: string; kind: "owns" | "shared" | "exclusive" | "weak" | "raw" };
type Cell = { id: string; pointsTo?: Pointer };
type Slot = Cell & { state: "live" | "moved" | "dropped" };
type Block = { id: string; cells: Cell[]; counts?: Record<string, number>; state: "live" | "freed" };
type Scene = { stack: { frame: string; slots: Slot[] }[]; heap: Block[]; static: Block[] };

export function memoryRules(scenes: Scene[]): string[] {
  const wrong: string[] = [];
  let before = new Map<string, Block>();
  scenes.forEach((scene, i) => {
    const say = (text: string) => wrong.push(`step ${i + 1}: ${text}`);
    const slots = scene.stack.flatMap(f => f.slots), blocks = new Map(scene.heap.map(b => [b.id, b]));
    const pointers = [...slots, ...scene.heap.flatMap(b => b.cells)].flatMap(c => c.pointsTo ? [{ from: c.id, ...(typeof c.pointsTo === "string" ? { to: c.pointsTo, kind: "owns" as const } : c.pointsTo) }] : []);
    for (const b of scene.heap) {
      const to = pointers.filter(p => p.to === b.id), owners = to.filter(p => p.kind === "owns").length;
      if (b.state === "freed" && to.some(p => p.kind !== "raw" && p.kind !== "weak")) say(`"${b.id}" is freed, but something still points to it`);
      if (b.state === "live" && !b.counts && owners !== 1) say(`"${b.id}" has ${owners} owners instead of one`);
      if (b.state === "live" && before.get(b.id)?.state === "freed") say(`"${b.id}" was freed and came back`);
    }
    for (const [id, b] of before) if (b.state === "live" && !blocks.has(id)) say(`"${id}" disappeared without being freed`);
    for (const s of slots) if (s.state !== "live" && s.pointsTo) say(`"${s.id}" is ${s.state}, but still points somewhere`);
    for (const p of pointers.filter(p => p.kind === "exclusive"))
      if (pointers.some(q => q !== p && q.to === p.to && (q.kind === "shared" || q.kind === "exclusive"))) say(`"${p.to}" is borrowed exclusively and by something else`);
    for (const s of slots) if (s.state !== "live" && pointers.some(p => p.to === s.id && p.kind !== "raw")) say(`"${s.id}" is ${s.state}, but something still points to it`);
    before = blocks;
  });
  return wrong;
}
