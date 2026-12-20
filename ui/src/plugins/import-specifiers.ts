/**
 * A static import or re-export specifier found in an ES module source.
 * `start` and `end` cover the specifier text without its quotes.
 */
export type ImportSpecifier = { start: number; end: number; specifier: string };

/** Words after which a `/` starts a regular expression, not a division. */
const KEYWORDS_BEFORE_EXPRESSION = new Set([
  "await", "case", "delete", "do", "else", "in", "instanceof", "new", "of",
  "return", "throw", "typeof", "void", "yield",
]);

function isIdentifierChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || (code >= 48 && code <= 57)
    || code === 36 || code === 95 || code >= 128;
}

/**
 * Find the specifiers of static imports and re-exports: `from "x"`,
 * `import "x"`, and the minified forms `}from"x"` and `import"x"`.
 *
 * The scan skips strings, template literals, comments and regular expression
 * literals, so a bundle that contains `/from"react"/` or `'import "react"'`
 * keeps that text as it is.
 */
export function findImportSpecifiers(source: string): ImportSpecifier[] {
  const found: ImportSpecifier[] = [];
  const length = source.length;
  // Brace depth at each open `${` of the template literals we are inside.
  const templateDepths: number[] = [];
  let braceDepth = 0;
  // What came before the current position, to tell a regex from a division.
  let previous: { kind: "start" | "punctuator" | "value" } | { kind: "word"; word: string } = { kind: "start" };
  let i = 0;

  const skipQuoted = (from: number): number => {
    const quote = source[from];
    let j = from + 1;
    while (j < length && source[j] !== quote && source[j] !== "\n") {
      j += source[j] === "\\" ? 2 : 1;
    }
    return j + 1;
  };

  // Scan template text from `from` (just after "`" or a closing `}`). Returns
  // the index after the closing "`", or after "${" when a substitution opens.
  const skipTemplate = (from: number): number => {
    let j = from;
    while (j < length) {
      const ch = source[j];
      if (ch === "\\") { j += 2; continue; }
      if (ch === "`") return j + 1;
      if (ch === "$" && source[j + 1] === "{") {
        templateDepths.push(braceDepth);
        braceDepth += 1;
        return j + 2;
      }
      j += 1;
    }
    return j;
  };

  const skipRegex = (from: number): number => {
    let j = from + 1;
    let inClass = false;
    while (j < length && source[j] !== "\n") {
      const ch = source[j];
      if (ch === "\\") { j += 2; continue; }
      if (ch === "[") inClass = true;
      else if (ch === "]") inClass = false;
      else if (ch === "/" && !inClass) { j += 1; break; }
      j += 1;
    }
    while (j < length && isIdentifierChar(source[j])) j += 1;
    return j;
  };

  const skipTrivia = (from: number): number => {
    let j = from;
    while (j < length) {
      if (/\s/.test(source[j])) { j += 1; continue; }
      if (source.startsWith("//", j)) {
        const end = source.indexOf("\n", j);
        j = end === -1 ? length : end;
        continue;
      }
      if (source.startsWith("/*", j)) {
        const end = source.indexOf("*/", j + 2);
        j = end === -1 ? length : end + 2;
        continue;
      }
      break;
    }
    return j;
  };

  const regexAllowed = () => {
    if (previous.kind === "start" || previous.kind === "punctuator") return true;
    if (previous.kind === "word") return KEYWORDS_BEFORE_EXPRESSION.has(previous.word);
    return false;
  };

  while (i < length) {
    const afterTrivia = skipTrivia(i);
    if (afterTrivia !== i) { i = afterTrivia; continue; }
    const ch = source[i];

    if (ch === '"' || ch === "'") {
      i = skipQuoted(i);
      previous = { kind: "value" };
    } else if (ch === "`") {
      i = skipTemplate(i + 1);
      previous = { kind: source[i - 1] === "`" ? "value" : "punctuator" };
    } else if (ch === "/") {
      if (regexAllowed()) {
        i = skipRegex(i);
        previous = { kind: "value" };
      } else {
        i += 1;
        previous = { kind: "punctuator" };
      }
    } else if (ch === "{") {
      braceDepth += 1;
      i += 1;
      previous = { kind: "punctuator" };
    } else if (ch === "}") {
      braceDepth -= 1;
      if (templateDepths.length > 0 && templateDepths[templateDepths.length - 1] === braceDepth) {
        templateDepths.pop();
        i = skipTemplate(i + 1);
        previous = { kind: source[i - 1] === "`" ? "value" : "punctuator" };
      } else {
        // A `}` usually ends a block, after which a `/` starts a regex.
        i += 1;
        previous = { kind: "punctuator" };
      }
    } else if ((ch === "+" || ch === "-") && source[i + 1] === ch && previous.kind !== "punctuator" && !regexAllowed()) {
      // Postfix `++` or `--`: the operand stays a value, so a `/` after it divides.
      i += 2;
    } else if (ch === ")" || ch === "]") {
      i += 1;
      previous = { kind: "value" };
    } else if (isIdentifierChar(ch)) {
      let end = i + 1;
      while (end < length && isIdentifierChar(source[end])) end += 1;
      const word = source.slice(i, end);
      const isPropertyName = source[skipTriviaBackward(source, i - 1)] === ".";
      i = end;
      previous = /^\d/.test(word) ? { kind: "value" } : { kind: "word", word };
      if ((word === "from" || word === "import") && !isPropertyName) {
        const quoteAt = skipTrivia(i);
        const quote = source[quoteAt];
        if (quote === '"' || quote === "'") {
          const close = skipQuoted(quoteAt);
          if (source[close - 1] === quote) {
            found.push({ start: quoteAt + 1, end: close - 1, specifier: source.slice(quoteAt + 1, close - 1) });
          }
          i = close;
          previous = { kind: "value" };
        }
      }
    } else {
      i += 1;
      previous = { kind: "punctuator" };
    }
  }

  return found;
}

function skipTriviaBackward(source: string, from: number): number {
  let j = from;
  while (j >= 0 && /\s/.test(source[j])) j -= 1;
  return j;
}
