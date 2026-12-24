import { rust as base, rustLanguage } from "@codemirror/lang-rust";
import { LanguageSupport } from "@codemirror/language";
import { type Input, NodeSet, NodeType, parseMixed, Parser, type SyntaxNode, type SyntaxNodeRef, Tree } from "@lezer/common";
import { styleTags, tags } from "@lezer/highlight";

// The macros that fill in a text, and which of their arguments that text is
const TEXT_AT: Record<string, number> = {
  print: 0, println: 0, eprint: 0, eprintln: 0, format: 0, format_args: 0, panic: 0, todo: 0, unimplemented: 0, unreachable: 0,
  write: 1, writeln: 1, assert: 1, debug_assert: 1, assert_eq: 2, assert_ne: 2, debug_assert_eq: 2, debug_assert_ne: 2,
};

const NAME = "[\\p{L}_][\\p{L}\\p{N}_]*";
// {}, {name}, {0} and {name:?}. The first choices step over what only looks like one: \u{41}, {{ and }}. An expression in braces doesn't compile, so it isn't one either.
const PLACES = new RegExp(`\\\\u\\{[^}]*\\}|\\{\\{|\\}\\}|\\{(?:${NAME}|\\d+)?\\s*(?::[^{}]*)?\\}`, "gu");
const PARTS = new RegExp(`(?<=^\\{)(?:(${NAME})|\\d+)|(${NAME})(?=\\$)`, "gu"); // the value, and a name in the format, as in {x:>width$}

const types = new NodeSet(["Places", "Name", "Index", "Sign"].map((name, id) => NodeType.define({ id, name }))).extend(styleTags({ Name: tags.variableName, Index: tags.number, Sign: tags.punctuation })).types;
const [Places, Name, Index, Sign] = types as [NodeType, NodeType, NodeType, NodeType];
const placesParser = new class extends Parser {
  createParse(input: Input, _: unknown, ranges: readonly { from: number; to: number }[]) {
    const start = ranges[0]!.from, end = ranges.at(-1)!.to;
    return {
      parsedPos: end, stoppedAt: null, stopAt() {},
      advance() {
        const nodes: Tree[] = [], at: number[] = [];
        const add = (type: NodeType, from: number, to: number) => { if (to > from) { nodes.push(new Tree(type, [], [], to - from)); at.push(from - start); } };
        for (const { from, to } of ranges) {
          let done = from;
          for (const part of input.read(from, to).matchAll(PARTS)) {
            const here = from + part.index;
            add(Sign, done, here);
            add(part[1] || part[2] ? Name : Index, here, done = here + part[0].length);
          }
          add(Sign, done, to);
        }
        return new Tree(Places, nodes, at, end - start);
      },
    };
  }
}();

// The grammar only knows a call by its bare name. Here "from" in String::from(…) counts as one too. It also says nothing about signs like \n in a string.
const props = [styleTags({ "CallExpression/ScopedIdentifier/Identifier": tags.function(tags.variableName), Escape: tags.escape })];
// The grammar leaves what is given to a macro as loose words. In println!(…) and vec![…] that is ordinary code, and with its brackets it reads as a tuple or a list.
function macro(node: SyntaxNodeRef, input: Input): { parser: Parser } | null {
  const call = ["ParenthesizedTokens", "BracketedTokens"].includes(node.name) ? node.node.parent : null;
  if (call?.name !== "MacroInvocation") return null;
  const name = input.read(call.from, node.from).match(/(\w+)\s*!\s*$/)?.[1] ?? "";
  return { parser: Object.hasOwn(TEXT_AT, name) ? filling[TEXT_AT[name]!]! : language.parser };
}
const language = rustLanguage.configure({ props, wrap: parseMixed(macro) });
// The same for the macros that fill in a text. There, {name} stands for a variable. In any other string it is only text.
const filling: Parser[] = [0, 1, 2].map(place => rustLanguage.configure({ props, wrap: parseMixed((node, input) => {
  if (!["String", "RawString"].includes(node.name) || !isArgument(node.node, place)) return macro(node, input);
  const overlay = [...input.read(node.from, node.to).matchAll(PLACES)]
    .filter(m => /^\{(?!\{)/.test(m[0])).map(m => ({ from: node.from + m.index, to: node.from + m.index + m[0].length }));
  return overlay.length ? { parser: placesParser, overlay } : null;
}) }).parser);
function isArgument(node: SyntaxNode, place: number) {
  let commas = 0;
  for (let before = node.prevSibling; before; before = before.prevSibling) if (before.name === ",") commas++;
  return commas === place && ["ParenthesizedExpression", "TupleExpression", "ArrayExpression"].includes(node.parent?.name ?? "") && !!node.parent!.parent?.type.isTop;
}

export default () => new LanguageSupport(language, base().support);
