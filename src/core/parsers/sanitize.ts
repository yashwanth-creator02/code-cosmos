/**
 * Language comment syntaxes understood by {@link stripComments}.
 */
export interface CommentSyntax {
  /** Line comment markers, e.g. `//` or `#`. */
  line?: string[];
  /** Block comment delimiter pairs, e.g. `['/*', '*\/']`. */
  block?: [string, string][];
  /** Also blank triple-quoted string literals (`"""` / `'''`), as used by Python docstrings. */
  tripleQuotes?: boolean;
}

/** C-like comment syntax shared by Go, Rust, Java, Kotlin, C/C++, Swift and SCSS. */
export const C_STYLE_COMMENTS: CommentSyntax = {
  line: ['//'],
  block: [['/*', '*/']],
};

/** CSS has no line comments; only block comments are valid. */
export const CSS_COMMENTS: CommentSyntax = {
  block: [['/*', '*/']],
};

/** Python comments plus triple-quoted strings (docstrings). */
export const PYTHON_COMMENTS: CommentSyntax = {
  line: ['#'],
  tripleQuotes: true,
};

/** Ruby `#` comments and `=begin` / `=end` blocks. */
export const RUBY_COMMENTS: CommentSyntax = {
  line: ['#'],
  block: [['=begin', '=end']],
};

/** PHP `//`, `#` and `/* *\/` comments. */
export const PHP_COMMENTS: CommentSyntax = {
  line: ['//', '#'],
  block: [['/*', '*/']],
};

/** HTML / Vue / Svelte `<!-- -->` comments. */
export const HTML_COMMENTS: CommentSyntax = {
  block: [['<!--', '-->']],
};

/** Replaces every character except line breaks with a space. */
function blank(segment: string): string {
  return segment.replace(/[^\r\n]/g, ' ');
}

/**
 * Blanks out comments (and Python triple-quoted strings) while keeping the
 * content length and line breaks identical, so regex parsers can scan the
 * result without false matches from commented or documented code and still
 * report accurate line/character positions against the original content.
 *
 * String literals are preserved so import specifiers inside quotes survive.
 */
export function stripComments(content: string, syntax: CommentSyntax): string {
  const lineMarkers = syntax.line ?? [];
  const blockMarkers = syntax.block ?? [];
  const out: string[] = [];
  let i = 0;

  const isLineStart = (index: number): boolean => index === 0 || content[index - 1] === '\n';

  while (i < content.length) {
    // Python triple-quoted strings (docstrings): blank entirely.
    if (
      syntax.tripleQuotes &&
      (content.startsWith('"""', i) || content.startsWith("'''", i))
    ) {
      const quote = content.slice(i, i + 3);
      const end = content.indexOf(quote, i + 3);
      const stop = end === -1 ? content.length : end + 3;
      out.push(blank(content.slice(i, stop)));
      i = stop;
      continue;
    }

    const ch = content[i];

    // Preserve ordinary string literals verbatim (including escaped quotes).
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < content.length) {
        if (content[j] === '\\') {
          j += 2;
          continue;
        }
        if (content[j] === ch) {
          j++;
          break;
        }
        if (content[j] === '\n' && ch !== '`') {
          break;
        }
        j++;
      }
      out.push(content.slice(i, j));
      i = j;
      continue;
    }

    let consumed = false;

    for (const [open, close] of blockMarkers) {
      if (!content.startsWith(open, i)) {
        continue;
      }
      if (open === '=begin' && !isLineStart(i)) {
        continue;
      }
      const closeIndex = content.indexOf(close, i + open.length);
      const stop = closeIndex === -1 ? content.length : closeIndex + close.length;
      out.push(blank(content.slice(i, stop)));
      i = stop;
      consumed = true;
      break;
    }
    if (consumed) {
      continue;
    }

    for (const marker of lineMarkers) {
      if (!content.startsWith(marker, i)) {
        continue;
      }
      // PHP 8 attributes (`#[Route(...)]`) share `#` with line comments.
      if (marker === '#' && content[i + 1] === '[') {
        continue;
      }
      const newlineIndex = content.indexOf('\n', i + marker.length);
      const stop = newlineIndex === -1 ? content.length : newlineIndex;
      out.push(blank(content.slice(i, stop)));
      i = stop;
      consumed = true;
      break;
    }
    if (consumed) {
      continue;
    }

    out.push(ch);
    i++;
  }

  return out.join('');
}
