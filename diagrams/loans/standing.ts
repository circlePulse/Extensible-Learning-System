// How a value stands at a line. The drawing, the rules and the check with the compiler all use this one reading.
// It is apart from the format, so that the page does not have to load the format's checker.
import type { Chart, Lane } from "./diagram.ts";

export type Loan = Lane["borrows"][number] & { by: Lane };

export const loansOf = (c: Chart, lane: Lane): Loan[] => c.lanes.flatMap(by => by.borrows.filter(b => b.of === lane.id).map(b => ({ ...b, by })));
export const givenAway = (lane: Lane) => lane.uses.some(u => u.how === "move" && u.line === lane.to);

// How a value stands just after a line has run. The drawing shows this, and the check asks the compiler for the same thing.
export type Standing = "none" | "free" | "read-only" | "locked" | "spent" | "moved" | "ended";
export function standing(c: Chart, lane: Lane, line: number): { state: Standing; loans: Loan[] } {
  const loans = loansOf(c, lane).filter(b => b.from <= line && line < b.to);
  const state = line < lane.from ? "none" : line >= lane.to ? givenAway(lane) ? "moved" : "ended"
    : loans.some(b => b.kind === "exclusive") ? "locked" : loans.length ? "read-only"
    : lane.borrows.length && lane.borrows.every(b => b.to <= line || b.from > line) ? "spent" : "free";
  return { state, loans: state === "locked" || state === "read-only" ? loans : [] };
}
