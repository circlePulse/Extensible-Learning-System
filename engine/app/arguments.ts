// Takes a line apart the way a terminal does, for the simple cases: spaces separate, quotes and backslashes keep together.
export function split(line: string): string[] | undefined {
  const parts: string[] = [];
  let now: string | undefined, quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote && c === quote) quote = "";
    else if (c === "\\" && quote !== "'" && i + 1 < line.length && (!quote || /["\\]/.test(line[i + 1]))) now = (now ?? "") + line[++i];
    else if (quote) now += c;
    else if (c === '"' || c === "'") { quote = c; now ??= ""; }
    else if (/\s/.test(c)) { if (now !== undefined) parts.push(now); now = undefined; }
    else now = (now ?? "") + c;
  }
  if (quote) return undefined; // a quote is still open
  return now === undefined ? parts : [...parts, now];
}
export const join = (args: string[]) => args.map(a => a && !/[\s"'\\]/.test(a) ? a : `"${a.replace(/["\\]/g, "\\$&")}"`).join(" ");
