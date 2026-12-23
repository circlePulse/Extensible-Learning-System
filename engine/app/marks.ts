// Cuts a message of the compiler at the places that stand out in it.
import type { Diagnostic, Mark } from "../types.ts";

export function pieces({ rendered, marks = [] }: Pick<Diagnostic, "rendered" | "marks">): { text: string; as?: Mark["as"] }[] {
  const text = rendered.trimEnd(), all: { text: string; as?: Mark["as"] }[] = [];
  let at = 0;
  for (const m of marks) { all.push({ text: text.slice(at, m.from) }, { text: text.slice(m.from, m.to), as: m.as }); at = m.to; }
  return [...all, { text: text.slice(at) }].filter(p => p.text);
}
