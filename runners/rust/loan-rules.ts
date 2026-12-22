// What Rust guarantees about borrowing, checked against a picture of loans. The compiler confirms the rest in loan-probe.ts.
import type { Chart, Lane } from "../../diagrams/loans/diagram.ts";
import { givenAway, loansOf } from "../../diagrams/loans/standing.ts";
import { mentions } from "./names.ts";

type Clash = { line: number; must: boolean; lanes: [string, string]; why: string };

// Every place where a loan is broken. Two things on the same line may be fine or not, depending on their order,
// so those are only allowed as clashes, and the compiler decides.
export function clashesIn(c: Chart): Clash[] {
  const found: Clash[] = [];
  for (const owner of c.lanes) {
    const loans = loansOf(c, owner);
    for (const loan of loans) {
      const hit = (line: number, by: string, why: string) => {
        if (line >= loan.from && line <= loan.to) found.push({ line, must: line > loan.from && line < loan.to, lanes: [owner.id, by], why: `${why} while "${loan.by.id}" still borrows it` });
      };
      for (const other of loans) {
        if (other === loan || (other.kind === "shared" && loan.kind === "shared") || (other.part && loan.part && other.part !== loan.part)) continue;
        hit(other.from, other.by.id, `"${owner.id}" is lent to "${other.by.id}"`);
      }
      for (const u of owner.uses) if (u.how !== "read" || loan.kind === "exclusive") hit(u.line, loan.by.id, `"${owner.id}" is ${{ read: "read", change: "changed", move: "given away" }[u.how]}`);
      if (!givenAway(owner)) hit(owner.to, loan.by.id, `"${owner.id}" ends`);
    }
    for (const u of owner.uses) if (u.line > owner.to) found.push({ line: u.line, must: true, lanes: [owner.id, owner.id], why: `"${owner.id}" is used after it ${givenAway(owner) ? "was given away" : "ended"}` });
  }
  return found;
}

function lastNeed(c: Chart, lane: Lane, loan: Lane["borrows"][number]): number {
  const next = Math.min(Infinity, ...lane.borrows.filter(b => b.from > loan.from).map(b => b.from));
  return Math.max(loan.from, ...lane.uses.map(u => u.line).filter(l => l < next), ...loansOf(c, lane).map(b => b.to).filter(l => l < next));
}

export function loanRules({ chart: c }: { chart: Chart }, code?: string): string[] {
  const wrong: string[] = [], real = clashesIn(c);
  for (const l of c.lanes) {
    if (!/^[a-z_]\w*$/.test(l.name)) wrong.push(`the lane "${l.id}" has to be named like a variable`);
    for (const b of l.borrows) {
      const owner = c.lanes.find(x => x.id === b.of)!, need = lastNeed(c, l, b);
      if (b.from < owner.from) wrong.push(`"${l.id}" borrows "${b.of}" on line ${b.from}, before "${b.of}" has a value`);
      // A value that tidies up after itself needs its loan until it ends. That is only believed while the owner is still
      // there, because then the compiler can confirm it.
      if (b.to !== need && !(b.to === l.to && owner.to > need && !givenAway(owner))) wrong.push(`the loan of "${b.of}" to "${l.id}" ends on line ${b.to}, but "${l.id}" is last used on line ${need}`);
    }
  }
  for (const x of real) if (x.must && !c.clashes.some(k => k.line === x.line && x.lanes.every(l => k.lanes.includes(l)))) wrong.push(`line ${x.line}: ${x.why}, and the picture does not show that as a clash`);
  for (const k of c.clashes) if (!real.some(x => x.line === k.line && x.lanes.every(l => k.lanes.includes(l)))) wrong.push(`line ${k.line} is shown as a clash, but nothing there breaks a loan`);
  if (code === undefined) return wrong;

  const named = mentions(code.trimEnd()), on = (line: number, name: string) => !!named[line - 1]?.has(name);
  for (const l of c.lanes) {
    if (Math.max(l.to, ...l.uses.map(u => u.line)) > named.length) { wrong.push(`"${l.id}" goes past the end of the program`); continue; }
    if (!on(l.from, l.name)) wrong.push(`line ${l.from} does not mention "${l.name}", but the picture says it starts there`);
    if (!givenAway(l) && !code.split("\n")[l.to - 1].includes("}")) wrong.push(`"${l.id}" is shown ending on line ${l.to}, where no block ends`);
    for (const u of l.uses) if (!on(u.line, l.name)) wrong.push(`line ${u.line} does not mention "${l.name}", but the picture shows a use`);
    const lent = loansOf(c, l);
    for (const b of lent) if (!on(b.from, l.name) && !lent.some(o => o !== b && o.from <= b.from && b.from <= o.to && on(b.from, o.by.name))) wrong.push(`line ${b.from} does not mention "${l.name}", but the picture shows it being lent`);
    // a variable of the same name takes over from the line where it starts
    const over = Math.min(Infinity, ...c.lanes.filter(o => o !== l && o.name === l.name && o.from > l.from).map(o => o.from));
    const end = givenAway(l) ? named.length : l.to;
    for (let n = l.from + 1; n <= end && n < over; n++)
      if (on(n, l.name) && !l.uses.some(u => u.line === n) && !lent.some(b => b.from === n) && !l.borrows.some(b => b.from === n)) wrong.push(`line ${n} uses "${l.name}", but the picture does not show it`);
  }
  return wrong;
}
