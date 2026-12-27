/**
 * Conservative IPython-style smart-Enter predicate: a non-empty, single-line,
 * bracket/quote-balanced snippet that is not waiting for an operator is
 * complete enough to run on plain Enter. Multi-line drafts always insert a
 * newline on Enter (use Mod+Enter to run explicitly).
 */
export function shouldSmartRunCode(code: string): boolean {
  const text = code.trim();
  if (text.length === 0 || text.includes("\n") || text.includes("\r")) return false;
  // Scan strings/template literals/comments and bracket balance.
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let quote: "'" | '"' | "`" | null = null;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index]!;
    const next = text[index + 1];
    if (quote) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "/" && next === "/") break;
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(") paren += 1;
    else if (ch === ")") paren -= 1;
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket -= 1;
    else if (ch === "{") brace += 1;
    else if (ch === "}") brace -= 1;
    if (paren < 0 || bracket < 0 || brace < 0) return false;
  }
  if (quote || paren !== 0 || bracket !== 0 || brace !== 0) return false;
  // Incomplete trailing operators or punctuation mean more input is expected.
  if (/[+\-*/%=&|?:.,<>^~!\\]$/.test(text)) return false;
  if (/(?:^|[^\w$])(?:await|return|throw|new|typeof|void|delete|in|instanceof|yield|const|let|var|if|else|for|while|switch|case|try|catch|finally|class|function)$/.test(text)) {
    return false;
  }
  return true;
}
