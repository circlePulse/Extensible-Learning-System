import { rust as base, rustLanguage } from "@codemirror/lang-rust";
import { LanguageSupport } from "@codemirror/language";
import { styleTags, tags } from "@lezer/highlight";

// The grammar only knows a call by its bare name. Here "from" in String::from(…) counts as one too.
const language = rustLanguage.configure({ props: [styleTags({ "CallExpression/ScopedIdentifier/Identifier": tags.function(tags.variableName) })] });
export default () => new LanguageSupport(language, base().support);
