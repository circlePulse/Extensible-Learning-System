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

// The same in words, for the list beside the lanes and for screen readers
export const names = (c: Chart, ids: string[]) => [...new Set(ids)].map(id => c.lanes.find(l => l.id === id)!.name).join(" and ");
function reading(c: Chart, lane: Lane, line: number) {
  const { state, loans } = standing(c, lane, line), to = (kind: "shared" | "exclusive") => names(c, loans.filter(b => b.kind === kind).map(b => b.by.id));
  const text = {
    "none": "not there yet", "free": lane.borrows.length ? `borrows ${names(c, lane.borrows.filter(b => b.from <= line && line < b.to).map(b => b.of))}` : "free to use",
    "read-only": `borrowed by ${to("shared")}: can be read, not changed`, "locked": `mutably borrowed by ${to("exclusive")}${loans.some(b => b.kind === "shared") ? ` and borrowed by ${to("shared")}` : ""}: can't be used`,
    "spent": "not used again, so the borrow is over", "moved": "moved", "ended": "ended",
  }[state];
  return { lane, state, text };
}
export const readingsAt = (c: Chart, line: number) => c.lanes.map(l => reading(c, l, line));
