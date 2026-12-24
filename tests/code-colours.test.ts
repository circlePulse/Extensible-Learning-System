// The words of a program get the same colours inside println!(…) and vec![…] as anywhere else.
import assert from "node:assert/strict";
import { test } from "node:test";
import { classHighlighter, highlightCode } from "@lezer/highlight";
import rust from "../runners/rust/editor.ts";

const { parser } = rust().language;
function styles(line: string) {
  const code = `fn main() { ${line} }`, found: Record<string, string> = {};
  highlightCode(code, parser.parse(code), classHighlighter, (text, style) => { found[text.trim()] = style; }, () => {});
  return found;
}

test("keywords, types and calls inside a macro", () => {
  const s = styles(`println!("each: {}", total / count as f64 + String::from("a").len());`);
  assert.deepEqual([s.println, s['"each: {}"'], s.total, s.as, s.f64, s.String], ["tok-macroName", "tok-string", "tok-variableName", "tok-keyword", "tok-typeName", "tok-namespace"]);
});
test("a list, and a macro inside a macro", () => {
  assert.equal(styles("let list = vec![3 as u8, 4];").u8, "tok-typeName");
  assert.equal(styles(`assert!(matches!(x, Some(_) if a as u8 == 1), "no");`).as, "tok-keyword");
});
test("what is still being typed keeps its colours", () => assert.equal(styles(`let a = 1; println!("{}", a as `).let, "tok-keyword"));
