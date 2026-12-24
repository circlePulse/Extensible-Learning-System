import { rust as base, rustLanguage } from "@codemirror/lang-rust";
import { LanguageSupport } from "@codemirror/language";
import { parseMixed } from "@lezer/common";
import { styleTags, tags } from "@lezer/highlight";

const language = rustLanguage.configure({
  // The grammar only knows a call by its bare name. Here "from" in String::from(…) counts as one too.
  props: [styleTags({ "CallExpression/ScopedIdentifier/Identifier": tags.function(tags.variableName) })],
  // It also leaves what is given to a macro as loose words. In println!(…) and vec![…] that is ordinary code, and with its brackets it reads as a tuple or a list.
  wrap: parseMixed(node => ["ParenthesizedTokens", "BracketedTokens"].includes(node.name) && node.node.parent?.name === "MacroInvocation" ? { parser: language.parser } : null),
});
export default () => new LanguageSupport(language, base().support);
