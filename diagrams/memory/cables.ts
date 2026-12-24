import type { End } from "../../engine/app/ropes.svelte.ts";
import type { Scene } from "./diagram.ts";

export type Link = { from: string; to: string; kind: "owns" | "shared" | "exclusive" | "weak" | "raw"; range?: [number, number]; toSlot: boolean; inBlock: boolean }; // toSlot: it ends on the stack. inBlock: it begins in a block
export type Cable = Link & End & { key: string; side?: boolean; flip?: boolean; was?: End; frames?: { x: number; y: number; w: number; h: number }[]; lead?: string; lane?: number; out?: number; exit?: number; row?: number; tag?: { name: string; x: number; y: number; w: number } }; // frames: what it reaches, when that is only part of its target. exit: the edge of the plate it runs behind

// every pointer in a scene, in one flat list
export function links(scene: Scene): Link[] {
  const slots = scene.stack.flatMap(f => f.slots), blocks = [...scene.heap, ...scene.static], inside = new Set(blocks.flatMap(b => b.cells)), slotIds = new Set(slots.flatMap(s => [s.id, ...(s.fields ?? []).map(f => f.id)]));
  return [...slots.flatMap(s => [s, ...(s.fields ?? [])]), ...blocks.flatMap(b => b.cells)].flatMap(c => {
    if (!c.pointsTo) return [];
    const p = typeof c.pointsTo === "string" ? { to: c.pointsTo, kind: "owns" as const } : c.pointsTo;
    return [{ from: c.id, ...p, toSlot: slotIds.has(p.to), inBlock: inside.has(c) }];
  });
}

// Decides which cable on screen becomes which. A cable whose target stays the same but whose owner changes is a move:
// it is unplugged at one end only. A cable whose owner stays the same is swung to its new target. A new cable grows out of its owner.
export function match(before: Cable[], now: (Link & End)[]): (Cable & { was: End })[] {
  const free = [...before];
  const take = (test: (c: Cable) => boolean) => { const i = free.findIndex(test); return i < 0 ? undefined : free.splice(i, 1)[0]; };
  const found = new Map<object, Cable | undefined>();
  for (const l of now) found.set(l, take(c => c.kind === l.kind && c.from === l.from && c.to === l.to));
  for (const l of now) found.set(l, found.get(l) ?? take(c => c.kind === l.kind && l.kind === "owns" && c.to === l.to) ?? take(c => c.kind === l.kind && c.from === l.from));
  const taken = new Set([...found.values()].flatMap(c => c ? [c.key] : []));
  let n = 0;
  const fresh = () => { while (taken.has(`c${n}`)) n++; taken.add(`c${n}`); return `c${n}`; };
  return now.map(l => { const old = found.get(l); return { ...l, key: old?.key ?? fresh(), was: old ? { a: old.a, b: old.b } : { a: l.a, b: l.a } }; });
}
