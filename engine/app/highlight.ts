import type { LanguageSupport } from "@codemirror/language";
import { classHighlighter, highlightCode } from "@lezer/highlight";

// each runner folder brings its own editor language
const editors = import.meta.glob<{ default: () => LanguageSupport }>("../../runners/*/editor.ts");
const loaded = new Map<string, Promise<LanguageSupport | undefined>>();
export function language(id: string): Promise<LanguageSupport | undefined> {
  if (!loaded.has(id)) loaded.set(id, editors[`../../runners/${id}/editor.ts`]?.().then(m => m.default()) ?? Promise.resolve(undefined));
  return loaded.get(id)!;
}

export type Piece = { text: string; style: string };
export function colour(code: string, support?: LanguageSupport): Piece[][] {
  const rows: Piece[][] = [[]];
  if (!support) return code.split("\n").map(text => [{ text, style: "" }]);
  highlightCode(code, support.language.parser.parse(code), classHighlighter, (text, style) => rows.at(-1)!.push({ text, style }), () => rows.push([]));
  return rows;
}
