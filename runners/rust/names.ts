// Which names each line of a program mentions. Comments and plain text do not count, but names inside {} in a text do.
export function mentions(code: string): Set<string>[] {
  let text = "", i = 0;
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  while (i < code.length) {
    const rest = code.slice(i);
    const skip = /^\/\/[^\n]*/.exec(rest)?.[0] ?? /^\/\*[\s\S]*?(\*\/|$)/.exec(rest)?.[0] ?? /^'(\\.[^']*|[^'\\])'/.exec(rest)?.[0];
    const string = skip ? undefined : /^r(#*)"[\s\S]*?"\1/.exec(rest)?.[0] ?? /^"(\\[\s\S]|[^"\\])*"/.exec(rest)?.[0];
    if (skip) text += blank(skip);
    else if (string) { // {name}, {name:?} and {0:name$} all use a variable
      let last = 0;
      for (const m of string.replaceAll("{{", "  ").matchAll(/\{([^{}]*)\}/g)) { text += blank(string.slice(last, m.index)) + ` ${m[1].replace(/[^A-Za-z0-9_]/g, " ")} `; last = m.index + m[0].length; }
      text += blank(string.slice(last));
    } else {
      const word = /^[A-Za-z_][A-Za-z0-9_]*|^\d\w*/.exec(rest)?.[0] ?? rest[0];
      text += word; i += word.length; continue;
    }
    i += (skip ?? string)!.length;
  }
  // x.name is a field or a method, name: is a field of a struct or a parameter, and 'name is a lifetime
  return text.split("\n").map(l => new Set([...l.matchAll(/(?<![\w'])(?<!(?<!\.)\.\s*)[A-Za-z_]\w*/g)].map(m => m[0])));
}
