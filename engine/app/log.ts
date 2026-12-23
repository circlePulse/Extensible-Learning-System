// What stands on the screen of a running program. Its middle is left out when it gets long, so that the page stays quick.
export type Piece = { from: "out" | "err" | "in" | "app"; text: string };
export type Log = { head: Piece[]; tail: Piece[]; left: number }; // left: how many characters are left out between the two

const most = 10_000; // for each of the two halves
const size = (all: Piece[]) => all.reduce((n, p) => n + p.text.length, 0);
export const empty: Log = { head: [], tail: [], left: 0 };

const add = (all: Piece[], p: Piece): Piece[] => !p.text ? all : all.at(-1)?.from === p.from && p.from !== "in" ? [...all.slice(0, -1), { ...p, text: all.at(-1)!.text + p.text }] : [...all, p];

export function append(log: Log, p: Piece): Log {
  let { head, tail, left } = log;
  if (!tail.length && !left) { const room = most - size(head); head = add(head, { ...p, text: p.text.slice(0, room) }); p = { ...p, text: p.text.slice(room) }; }
  tail = add(tail, p);
  for (let over = size(tail) - most; over > 0;) {
    const [first, ...rest] = tail, cut = Math.min(over, first.text.length);
    tail = cut === first.text.length ? rest : [{ ...first, text: first.text.slice(cut) }, ...rest];
    left += cut; over -= cut;
  }
  return { head, tail, left };
}
