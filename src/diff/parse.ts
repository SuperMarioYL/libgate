import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Unified diff → added `wx.*` call sites.
 *
 * Only lines whose content starts with `+` are inspected, and only inside `.js` /
 * `.ts` files: a deleted call is not in the new tree, and a WXML/WXSS/JSON change
 * cannot contain a `wx.*` call. Line numbers are the NEW-file numbers derived from
 * the hunk header, so a finding points at the line a reviewer sees in the file.
 *
 * Each hunk is consumed by the old/new line counts in its header, so an added line
 * whose content starts with `++` (emitted as `+++ ...`) is content, not a file header.
 * Non-empty input must look like a unified diff: unexpected lines outside a hunk,
 * malformed hunk lines, and hunks cut short by the input are rejected with
 * `DiffParseError` instead of being silently ignored as a clean scan.
 *
 * Comments, string literals, and regex literals are blanked out before matching, so an
 * API name quoted in a comment, string, or regex is not reported. A template literal's
 * literal text is blanked too, but its `${...}` interpolations are code, so a call
 * inside one is reported; masking state is carried across lines and hunks of one file
 * and reset only when a new file section starts. Dynamic calls (`wx[name]()`, aliases)
 * are out of scope for v0.1.
 */

/** Raised when the input is not a unified diff or is truncated mid-hunk. */
export class DiffParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DiffParseError';
  }
}

/** One literal `wx.<name>(` occurrence on an added line. */
export interface CallSite {
  /** New-tree path of the file, without a git `a/` or `b/` prefix. */
  file: string;
  /** Line number in the NEW file. */
  line: number;
  /** The member as written, e.g. `wx.getFuzzyLocation`. */
  api: string;
  /**
   * Literal `scope` of a `wx.authorize` first argument, wherever the property appears
   * in that object. Absent for every other call and for non-literal values (out of
   * scope for v0.1).
   */
  scope?: string;
}

export interface DiffScan {
  sites: CallSite[];
  /**
   * Added lines that belong to the files libgate inspects. Diff noise elsewhere
   * (markup, styles, JSON) is not counted, so the number describes what was read.
   */
  addedLines: number;
  /** Inspected files the diff touches, in diff order, without duplicates. */
  files: string[];
}

/** Files a `wx.*` call can appear in for a native mini-program. */
const SCANNED_EXTENSIONS = ['.js', '.ts'];

/** A call, but not a property access on something else (`app.wx.foo`). */
const WX_CALL = /(?<![\w$.])wx\.([A-Za-z_$][\w$]*)\s*\(/g;

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Extended header lines git emits between file sections, never inside a hunk. */
const GIT_HEADER_PREFIXES = [
  'diff --git ',
  'index ',
  'new file mode ',
  'deleted file mode ',
  'old mode ',
  'new mode ',
  'similarity index ',
  'dissimilarity index ',
  'rename from ',
  'rename to ',
  'copy from ',
  'copy to ',
  'Binary files ',
];

const NO_NEWLINE_MARKER = '\\ No newline at end of file';

function isGitHeader(line: string): boolean {
  return GIT_HEADER_PREFIXES.some((prefix) => line.startsWith(prefix));
}

/** Previous-token keywords after which a `/` starts a regex literal. */
const REGEX_PREFIX_KEYWORDS = new Set([
  'await',
  'case',
  'delete',
  'do',
  'else',
  'in',
  'instanceof',
  'new',
  'of',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
]);

/** Punctuation after which a `/` starts a regex literal rather than division. */
const REGEX_PREFIX_PUNCTUATION = new Set([
  '(',
  '[',
  '{',
  '}',
  ',',
  ';',
  ':',
  '=',
  '!',
  '?',
  '&',
  '|',
  '*',
  '%',
  '^',
  '~',
  '<',
  '>',
]);

function freshMask(): MaskState {
  return { inBlockComment: false, templates: [] };
}

/** Lexical state that survives from one line of a hunk to the next. */
interface MaskState {
  inBlockComment: boolean;
  /**
   * Open template literals, innermost last. Each entry is the brace depth inside the
   * current `${...}` interpolation: 0 means the scan is in the template's literal text
   * and everything is masked, a positive depth means the interpolation's code is
   * visible. The stack keeps an outer interpolation intact while a nested template
   * literal is open inside it.
   */
  templates: number[];
}

export function parseUnifiedDiff(diffText: string, projectDir?: string): DiffScan {
  if (diffText.trim() === '') {
    return { sites: [], addedLines: 0, files: [] };
  }

  const sites: CallSite[] = [];
  const files: string[] = [];
  const seenFiles = new Set<string>();

  let file: string | null = null;
  let scanning = false;
  let inHunk = false;
  let oldRemaining = 0;
  let newRemaining = 0;
  let newLine = 0;
  let addedLines = 0;
  let firstHunk = true;
  let sawStructure = false;
  let mask: MaskState = freshMask();

  const lines = diffText.split(/\r?\n/);
  if (lines.length > 0 && (diffText.endsWith('\n') || diffText.endsWith('\r'))) {
    lines.pop();
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';

    if (!inHunk) {
      if (line.startsWith(NO_NEWLINE_MARKER)) {
        continue;
      }

      const hunk = HUNK_HEADER.exec(line);
      if (hunk !== null) {
        sawStructure = true;
        oldRemaining = hunk[2] === undefined ? 1 : Number(hunk[2]);
        newRemaining = hunk[4] === undefined ? 1 : Number(hunk[4]);
        newLine = Number(hunk[3]);
        if (firstHunk) {
          if (projectDir !== undefined && scanning && file !== null) {
            seedMaskFromNewFile(projectDir, file, newLine, mask);
          }
          firstHunk = false;
        }
        inHunk = oldRemaining > 0 || newRemaining > 0;
        continue;
      }

      if (line.startsWith('diff --git ') || line.startsWith('--- ')) {
        sawStructure = true;
        file = null;
        scanning = false;
        mask = freshMask();
        firstHunk = true;
        continue;
      }

      if (line.startsWith('+++ ')) {
        sawStructure = true;
        file = newFilePath(line.slice(4));
        scanning = file !== null && isScanned(file);
        mask = freshMask();
        firstHunk = true;
        if (file !== null && scanning && !seenFiles.has(file)) {
          seenFiles.add(file);
          files.push(file);
        }
        continue;
      }

      if (isGitHeader(line)) {
        continue;
      }

      throw new DiffParseError(`not a unified diff: unexpected line ${index + 1}`);
    }

    // Inside a hunk: the first character is the marker, the rest is file content.
    // A line starting with `+++` here is an added line whose content starts with `++`.
    const marker = line.charAt(0);
    if (marker === '\\') {
      continue;
    }
    if (marker !== '+' && marker !== '-' && marker !== ' ' && marker !== '') {
      throw new DiffParseError(
        `malformed hunk line ${index + 1}: expected '+', '-', or a space marker`,
      );
    }

    const content = line.slice(1);
    if (marker === '+') {
      if (newRemaining <= 0) {
        throw new DiffParseError(
          `hunk line ${index + 1} exceeds the new-line count in its header`,
        );
      }
      newRemaining -= 1;
      const lineNumber = newLine;
      newLine += 1;
      if (scanning && file !== null) {
        addedLines += 1;
        for (const match of maskLine(content, mask).matchAll(WX_CALL)) {
          const site: CallSite = { file, line: lineNumber, api: `wx.${match[1]}` };
          if (match[1] === 'authorize') {
            const scope = firstArgumentScope(content, (match.index ?? 0) + match[0].length);
            if (scope !== null) {
              site.scope = scope;
            }
          }
          sites.push(site);
        }
      }
    } else if (marker === '-') {
      // Deleted content is not in the new file, including its lexical state.
      if (oldRemaining <= 0) {
        throw new DiffParseError(
          `hunk line ${index + 1} exceeds the old-line count in its header`,
        );
      }
      oldRemaining -= 1;
    } else {
      // Context line (` `), including tools that emit an empty context line. It is part
      // of the new file, so it advances the new-file line number and the mask state.
      if (oldRemaining <= 0 || newRemaining <= 0) {
        throw new DiffParseError(
          `hunk line ${index + 1} exceeds the line counts in its header`,
        );
      }
      oldRemaining -= 1;
      newRemaining -= 1;
      newLine += 1;
      if (scanning) {
        maskLine(content, mask);
      }
    }

    if (oldRemaining === 0 && newRemaining === 0) {
      inHunk = false;
    }
  }

  if (inHunk) {
    throw new DiffParseError(
      `truncated unified diff: hunk ends with ${oldRemaining} old and ${newRemaining} new lines still expected`,
    );
  }
  if (!sawStructure) {
    throw new DiffParseError('not a unified diff: no file or hunk header found');
  }

  return { sites, addedLines, files };
}

/**
 * Replay the new-file lines above a first hunk through the lexer so a block comment
 * or template literal opened outside the hunk's context window is still masked.
 * Missing or unreadable files leave the mask at its file-start state.
 */
function seedMaskFromNewFile(projectDir: string, file: string, startLine: number, mask: MaskState): void {
  if (startLine <= 1) {
    return;
  }
  let content: string;
  try {
    content = readFileSync(join(projectDir, file), 'utf8');
  } catch {
    return;
  }
  const lines = content.split(/\r?\n/);
  for (let index = 0; index < Math.min(startLine - 1, lines.length); index += 1) {
    maskLine(lines[index] ?? '', mask);
  }
}

/** `+++ b/pages/index.js` (git) or `+++ pages/index.js` (plain unified diff). */
function newFilePath(header: string): string | null {
  const raw = header.split('\t')[0]?.trim() ?? '';
  if (raw === '' || raw === '/dev/null') {
    return null;
  }
  return unquoteGitPath(raw).replace(/^[ab]\//, '');
}

/**
 * Decode git's C-quoted header form.
 *
 * With the default `core.quotePath=true`, git wraps a path in double quotes and writes
 * non-ASCII bytes as octal escapes, e.g. `"b/pages/\344\270\255\346\226\207.js"`.
 * Without decoding, the extension check never sees `.js` and the file is skipped.
 */
function unquoteGitPath(raw: string): string {
  if (raw.length < 2 || !raw.startsWith('"') || !raw.endsWith('"')) {
    return raw;
  }

  const SIMPLE_ESCAPES: Record<string, number> = {
    a: 7,
    b: 8,
    f: 12,
    n: 10,
    r: 13,
    t: 9,
    v: 11,
    '\\': 92,
    '"': 34,
  };

  const inner = raw.slice(1, -1);
  const bytes: number[] = [];
  for (let index = 0; index < inner.length; index += 1) {
    const char = inner.charAt(index);
    if (char !== '\\') {
      bytes.push(...Buffer.from(char, 'utf8'));
      continue;
    }

    const escape = inner.charAt(index + 1);
    const simple = SIMPLE_ESCAPES[escape];
    if (simple !== undefined) {
      bytes.push(simple);
      index += 1;
      continue;
    }

    const octal = /^[0-7]{1,3}/.exec(inner.slice(index + 1));
    if (octal !== null) {
      const digits = octal[0] ?? '';
      bytes.push(Number.parseInt(digits, 8));
      index += digits.length;
      continue;
    }

    // Unknown escape: keep the escaped character, matching C-string behaviour.
    bytes.push(...Buffer.from(escape, 'utf8'));
    index += 1;
  }
  return Buffer.from(bytes).toString('utf8');
}

function isScanned(path: string): boolean {
  return SCANNED_EXTENSIONS.some((extension) => path.endsWith(extension));
}

/**
 * The literal scope of a `wx.authorize` first argument, or null when that argument is
 * not an object carrying a literal `scope` property. Property order does not matter:
 * `{ success() {}, scope: 'scope.userLocation' }` is read like
 * `{ scope: 'scope.userLocation' }`. Only a raw string literal is accepted; an
 * expression is never evaluated.
 *
 * `start` is the offset just past the `(`. The scan is line-local, like the rest of
 * the parser, so an object literal split across lines is beyond v0.1.
 */
function firstArgumentScope(source: string, start: number): string | null {
  let index = skipWhitespace(source, start);
  if (source.charAt(index) !== '{') {
    return null;
  }
  index += 1;

  let depth = 1;
  let expectKey = true;
  while (index < source.length) {
    const char = source.charAt(index);

    if (char === '"' || char === "'" || char === '`') {
      index = skipStringLiteral(source, index);
      expectKey = false;
      continue;
    }
    if (char === '/' && source.charAt(index + 1) === '/') {
      return null;
    }
    if (char === '/' && source.charAt(index + 1) === '*') {
      const end = source.indexOf('*/', index + 2);
      if (end === -1) {
        return null;
      }
      index = end + 2;
      continue;
    }
    if (char === '{' || char === '(' || char === '[') {
      depth += 1;
      expectKey = false;
      index += 1;
      continue;
    }
    if (char === '}' || char === ')' || char === ']') {
      depth -= 1;
      if (depth === 0) {
        return null;
      }
      expectKey = false;
      index += 1;
      continue;
    }
    if (char === ',' && depth === 1) {
      expectKey = true;
      index += 1;
      continue;
    }
    if (char === ':' && depth === 1) {
      expectKey = false;
      index += 1;
      continue;
    }
    if (expectKey && depth === 1 && isIdentifierStart(char)) {
      const end = identifierEnd(source, index);
      if (source.slice(index, end) === 'scope') {
        let valueStart = skipWhitespace(source, end);
        if (source.charAt(valueStart) === ':') {
          valueStart = skipWhitespace(source, valueStart + 1);
          const literal = readStringLiteral(source, valueStart);
          const after = skipTrailingTrivia(source, skipStringLiteral(source, valueStart));
          if (literal !== null && (source.charAt(after) === ',' || source.charAt(after) === '}')) {
            return literal;
          }
        }
      }
      index = end;
      expectKey = false;
      continue;
    }

    index += 1;
  }

  return null;
}

function skipWhitespace(source: string, start: number): number {
  let index = start;
  while (index < source.length && /\s/.test(source.charAt(index))) {
    index += 1;
  }
  return index;
}

/** Whitespace plus any closed block comments that sit between two tokens. */
function skipTrailingTrivia(source: string, start: number): number {
  let index = skipWhitespace(source, start);
  while (source.charAt(index) === '/' && source.charAt(index + 1) === '*') {
    const end = source.indexOf('*/', index + 2);
    if (end === -1) {
      return source.length;
    }
    index = skipWhitespace(source, end + 2);
  }
  return index;
}

function isIdentifierStart(char: string): boolean {
  return /[A-Za-z_$]/.test(char);
}

function identifierEnd(source: string, start: number): number {
  let index = start + 1;
  while (index < source.length && /[A-Za-z0-9_$]/.test(source.charAt(index))) {
    index += 1;
  }
  return index;
}

/** Offset just past a quoted literal (including escape pairs), or the line end. */
function skipStringLiteral(source: string, start: number): number {
  const quote = source.charAt(start);
  let index = start + 1;
  while (index < source.length) {
    const char = source.charAt(index);
    if (char === '\\') {
      index += 2;
      continue;
    }
    index += 1;
    if (char === quote) {
      return index;
    }
  }
  return source.length;
}

/**
 * The text of a `'...'`, `"..."`, or static `` `...` `` literal, or null. A template
 * with an `${...}` interpolation is not a literal and is rejected.
 */
function readStringLiteral(source: string, start: number): string | null {
  const quote = source.charAt(start);
  if (quote !== "'" && quote !== '"' && quote !== '`') {
    return null;
  }

  let value = '';
  let index = start + 1;
  while (index < source.length) {
    const char = source.charAt(index);
    if (char === '\\') {
      value += source.charAt(index + 1) ?? '';
      index += 2;
      continue;
    }
    if (char === quote) {
      return quote === '`' && value.includes('${') ? null : value;
    }
    value += char;
    index += 1;
  }
  return null;
}

/**
 * Replace every comment character, string literal, regex literal, and template-literal
 * text with a space, keeping the line length so match offsets stay meaningful. Block
 * comments and open template literals continue on the next line; `${...}` interpolation
 * bodies stay visible as code, with brace depth tracked so the closing `}` is
 * distinguished from braces belonging to the expression.
 */
function maskLine(line: string, state: MaskState): string {
  let masked = '';
  let quote: string | null = null;
  let regexAllowed = true;
  let index = 0;

  while (index < line.length) {
    const char = line.charAt(index);

    if (state.inBlockComment) {
      const end = line.indexOf('*/', index);
      if (end === -1) {
        return masked + ' '.repeat(line.length - index);
      }
      masked += ' '.repeat(end + 2 - index);
      state.inBlockComment = false;
      index = end + 2;
      continue;
    }

    if (quote !== null) {
      if (char === '\\') {
        // Keep the escaped character masked; skip both.
        masked += ' '.repeat(Math.min(2, line.length - index));
        index += 2;
        continue;
      }
      masked += ' ';
      index += 1;
      if (char === quote) {
        quote = null;
        regexAllowed = false;
      }
      continue;
    }

    const templateDepth = state.templates.at(-1);
    if (templateDepth === 0) {
      // Template literal text: mask through the next unescaped `${` or closing backtick.
      let cursor = index;
      while (cursor < line.length) {
        const current = line.charAt(cursor);
        if (current === '\\') {
          cursor += 2;
          continue;
        }
        if (current === '`' || (current === '$' && line.charAt(cursor + 1) === '{')) {
          break;
        }
        cursor += 1;
      }
      masked += ' '.repeat(Math.min(cursor, line.length) - index);
      if (cursor >= line.length) {
        return masked;
      }
      if (line.charAt(cursor) === '`') {
        state.templates.pop();
        masked += ' ';
        index = cursor + 1;
        regexAllowed = false;
      } else {
        // `${` opens an interpolation body; the following characters are code.
        state.templates[state.templates.length - 1] = 1;
        masked += '  ';
        index = cursor + 2;
        regexAllowed = true;
      }
      continue;
    }

    if (char === '/' && line.charAt(index + 1) === '/') {
      return masked + ' '.repeat(line.length - index);
    }
    if (char === '/' && line.charAt(index + 1) === '*') {
      state.inBlockComment = true;
      masked += '  ';
      index += 2;
      continue;
    }
    if (char === '/') {
      if (regexAllowed) {
        const end = regexLiteralEnd(line, index);
        if (end !== -1) {
          masked += ' '.repeat(end + 1 - index);
          index = end + 1;
          regexAllowed = false;
          continue;
        }
      }
      masked += char;
      index += 1;
      regexAllowed = true;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      masked += ' ';
      index += 1;
      continue;
    }
    if (char === '`') {
      state.templates.push(0);
      masked += ' ';
      index += 1;
      continue;
    }
    if (templateDepth !== undefined) {
      // Inside an interpolation body: track braces so its closing `}` returns to text.
      if (char === '{') {
        state.templates[state.templates.length - 1] = templateDepth + 1;
        masked += char;
        index += 1;
        regexAllowed = true;
        continue;
      }
      if (char === '}') {
        state.templates[state.templates.length - 1] = templateDepth - 1;
        masked += templateDepth === 1 ? ' ' : char;
        index += 1;
        regexAllowed = true;
        continue;
      }
    }

    if (/\s/.test(char)) {
      masked += char;
      index += 1;
      continue;
    }
    if (/[A-Za-z_$]/.test(char)) {
      let end = index + 1;
      while (end < line.length && /[A-Za-z0-9_$]/.test(line.charAt(end))) {
        end += 1;
      }
      const word = line.slice(index, end);
      regexAllowed = REGEX_PREFIX_KEYWORDS.has(word);
      masked += word;
      index = end;
      continue;
    }
    if (/[0-9]/.test(char)) {
      masked += char;
      index += 1;
      regexAllowed = false;
      continue;
    }
    if (char === '+' || char === '-') {
      if (line.charAt(index + 1) === char) {
        masked += char + char;
        index += 2;
        continue;
      }
      masked += char;
      index += 1;
      regexAllowed = true;
      continue;
    }
    if (REGEX_PREFIX_PUNCTUATION.has(char)) {
      masked += char;
      index += 1;
      regexAllowed = true;
      continue;
    }
    if (char === ')' || char === ']' || char === '.') {
      masked += char;
      index += 1;
      regexAllowed = false;
      continue;
    }

    masked += char;
    index += 1;
  }

  return masked;
}

/** Offset of a regex literal's closing `/`, honouring escapes and `[...]` classes. */
function regexLiteralEnd(line: string, start: number): number {
  let index = start + 1;
  let inClass = false;
  while (index < line.length) {
    const char = line.charAt(index);
    if (char === '\\') {
      index += 2;
      continue;
    }
    if (char === '[') {
      inClass = true;
      index += 1;
      continue;
    }
    if (char === ']') {
      inClass = false;
      index += 1;
      continue;
    }
    if (char === '/' && !inClass) {
      return index;
    }
    index += 1;
  }
  return -1;
}
