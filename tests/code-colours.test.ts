// The words of a program get the same colours inside println!(…) and vec![…] as anywhere else, also those in the braces of a text.
import assert from "node:assert/strict";
import { test } from "node:test";
import { classHighlighter, highlightCode, tagHighlighter, tags } from "@lezer/highlight";
import rust from "../runners/rust/editor.ts";

const { parser } = rust().language;
function styles(line: string) {
  const code = `fn main() { ${line} }`, found: Record<string, string> = {};
  highlightCode(code, parser.parse(code), classHighlighter, (text, style) => { found[text.trim()] = style; }, () => {});
  return found;
}

test("keywords, types and calls inside a macro", () => {
  const s = styles(`println!("each: {}", total / count as f64 + String::from("a").len());`);
  assert.deepEqual([s.println, s['"each:'], s.total, s.as, s.f64, s.String], ["tok-macroName", "tok-string", "tok-variableName", "tok-keyword", "tok-typeName", "tok-namespace"]);
});
test("a list, and a macro inside a macro", () => {
  assert.equal(styles("let list = vec![3 as u8, 4];").u8, "tok-typeName");
  assert.equal(styles(`assert!(matches!(x, Some(_) if a as u8 == 1), "no");`).as, "tok-keyword");
});
test("what is still being typed keeps its colours", () => assert.equal(styles(`let a = 1; println!("{}", a as `).let, "tok-keyword"));

// the pieces of a line that stand out from the string around them, in order
function places(line: string) {
  const code = `fn main() { ${line} }`, from = code.indexOf('"'), to = code.lastIndexOf('"') + 1, found: string[] = [];
  let at = 0;
  highlightCode(code, parser.parse(code), classHighlighter, (text, style) => {
    if (at >= from && at < to && style && style !== "tok-string" && style !== "tok-string2" && text.trim()) found.push(`${text.trim()} ${style.replace("tok-", "")}`);
    at += text.length;
  }, () => at++);
  return found;
}
test("names, indexes and format codes in the braces of a text", () => {
  assert.deepEqual(places('println!("{people} pay {:.2} and {0:?}", 1.5);'), ["{ punctuation", "people variableName", "} punctuation", "{:.2} punctuation", "{ punctuation", "0 number", ":?} punctuation"]);
  assert.deepEqual(places('format!("{x:>width$}")'), ["{ punctuation", "x variableName", ":> punctuation", "width variableName", "$} punctuation"]);
  assert.deepEqual(places('println!(r"\\{x}")'), ["{ punctuation", "x variableName", "} punctuation"]);
});
test("a macro inside another macro, and a text that isn't the first argument", () => {
  const name = ["{ punctuation", "x variableName", "} punctuation"];
  for (const line of ['vec![format!("{x}")]', 'write!(f, "{x}")', 'assert!(true, "{x}")', 'assert_eq!(1, 1, "{x}")', 'std::println!("{x}")']) assert.deepEqual(places(line), name, line);
});
test("signs like \\n are told apart from the text around them", () => {
  for (const code of ['fn f() { let s = "a\\n"; }', 'fn f() { println!("{a}\\n"); }']) {
    const found: string[] = [];
    highlightCode(code, parser.parse(code), tagHighlighter([{ tag: tags.escape, class: "escape" }]), (text, style) => { if (style) found.push(text); }, () => {});
    assert.deepEqual(found, ["\\n"], code);
  }
});
test("what isn't a place for a value stays a string", () => {
  for (const line of ['let s = "{x}";', 'println!("{{x}}")', 'println!("\\u{41}")', 'println!("{x + 1} {x.len()}")', 'show("{x}")', 'vec!["{x}"]', 'assert!("{x}")', 'assert!(ok("{x}"))']) assert.deepEqual(places(line), [], line);
  assert.deepEqual(places('println!("{}", "{x}")'), ["{} punctuation", ", punctuation"]);
});
