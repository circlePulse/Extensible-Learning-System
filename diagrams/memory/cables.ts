import type { Scene } from "./diagram.ts";

export type Link = { from: string; to: string; kind: "owns" | "shared" | "exclusive" | "weak" | "raw"; range?: [number, number]; toSlot: boolean };
export type Point = [number, number];
export type Cable = Link & { key: string; a: Point; b: Point };

// every pointer in a scene, in one flat list
export function links(scene: Scene): Link[] {
  const slots = scene.stack.flatMap(f => f.slots), blocks = [...scene.heap, ...scene.static], slotIds = new Set(slots.map(s => s.id));
  return [...slots, ...blocks.flatMap(b => b.cells)].flatMap(c => {
    if (!c.pointsTo) return [];
    const p = typeof c.pointsTo === "string" ? { to: c.pointsTo, kind: "owns" as const } : c.pointsTo;
    return [{ from: c.id, ...p, toSlot: slotIds.has(p.to) }];
  });
}

// Decides which cable on screen becomes which. A cable whose target stays the same but whose owner changes is a move:
// it is unplugged at one end only. A cable whose owner stays the same is swung to its new target.
export function match(before: Cable[], now: (Link & { a: Point; b: Point })[]): (Cable & { was: { a: Point; b: Point } })[] {
  const free = [...before];
  const take = (test: (c: Cable) => boolean) => { const i = free.findIndex(test); return i < 0 ? undefined : free.splice(i, 1)[0]; };
  const found = new Map<object, Cable | undefined>();
  for (const l of now) found.set(l, take(c => c.kind === l.kind && c.from === l.from && c.to === l.to));
  for (const l of now) found.set(l, found.get(l) ?? take(c => c.kind === l.kind && l.kind === "owns" && c.to === l.to) ?? take(c => c.kind === l.kind && c.from === l.from));
  const taken = new Set([...found.values()].flatMap(c => c ? [c.key] : []));
  let n = 0;
  const fresh = () => { while (taken.has(`c${n}`)) n++; taken.add(`c${n}`); return `c${n}`; };
  return now.map(l => { const old = found.get(l); return { ...l, key: old?.key ?? fresh(), was: old ? { a: old.a, b: old.b } : { a: l.b, b: l.b } }; });
}

export function path({ a: [x1, y1], b: [x2, y2], toSlot }: Pick<Cable, "a" | "b" | "toSlot">): string {
  const d = Math.max(16, (x2 - x1) * .5);
  return toSlot ? `M${x1} ${y1}C${Math.min(x1, x2) - 24} ${y1},${x2 - 24} ${y2},${x2} ${y2}` : `M${x1} ${y1}C${x1 + d * .7} ${y1 + 46},${x2 - d} ${y2 + 46},${x2} ${y2}`;
}
