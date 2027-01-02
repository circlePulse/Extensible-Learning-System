// The memory picture that can stand below a picture of loans. A program with a clash is refused, so nothing in memory
// happens from the clash on: the picture stays as it was before.
import type { Scene as Memory } from "../memory/diagram.ts";
import type { Chart, Scene } from "./diagram.ts";

// the first step that the compiler refuses, or the number of steps when it refuses none
export function refusedAt(c: Chart, lines: (number | undefined)[]) {
  const i = lines.findIndex(l => c.clashes.some(k => k.line === l));
  return i < 0 ? lines.length : i;
}
export function memories(scenes: Scene[], refused: number): Memory[] {
  return scenes.flatMap((_, i) => scenes[Math.min(i, refused - 1)]?.memory ?? []);
}
