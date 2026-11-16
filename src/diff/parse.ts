/**
 * Unified diff → added `wx.*` call sites.
 *
 * Only lines whose content starts with `+` are inspected, and only inside `.js` /
 * `.ts` files: a deleted call is not in the new tree, and a WXML/WXSS/JSON change
 * cannot contain a `wx.*` call. Line numbers are the NEW-file numbers derived from
 * the hunk header, so a finding points at the line a reviewer sees in the file.
 *
 * Comments and string literals are blanked out before matching, so an API name quoted
 * in a comment or a message is not reported. A template literal's literal text is
 * blanked too, but its `${...}` interpolations are code, so a call inside one is
 * reported; template state is carried across lines because the literal can span them.
 * Dynamic calls (`wx[name]()`, aliases) are out of scope for v0.1.
 */

/** One literal `wx.<name>(` occurrence on an added line. */
export interface CallSite {
  /** New-tree path of the file, without a git `a/` or `b/` prefix. */
  file: string;
  /** Line number in the NEW file. */
  line: number;
  /** The member as written, e.g. `wx.getFuzzyLocation`. */
  api: string;
  /**
   * Literal `scope` of a `wx.authorize({ scope: 'scope.x' })` first argument. Absent
   * for every other call and for non-literal scope arguments (out of scope for v0.1).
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

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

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

export function parseUnifiedDiff(diffText: string): DiffScan {
  const sites: CallSite[] = [];
  const files: string[] = [];
  const seenFiles = new Set<string>();

  let file: string | null = null;
  let scanning = false;
  let inHunk = false;
  let newLine = 0;
  let addedLines = 0;
  let mask: MaskState = { inBlockComment: false, templates: [] };

  for (const line of diffText.split(/\r?\n/)) {
    const hunk = HUNK_HEADER.exec(line);
    if (hunk !== null) {
      newLine = Number(hunk[1]);
      inHunk = true;
      mask = { inBlockComment: false, templates: [] };
      continue;
    }

    if (!inHunk) {
      if (line.startsWith('+++ ')) {
        file = newFilePath(line.slice(4));
        scanning = file !== null && isScanned(file);
        if (file !== null && scanning && !seenFiles.has(file)) {
          seenFiles.add(file);
          files.push(file);
        }
      }
      continue;
    }

    // Inside a hunk: the first character is the marker, the rest is file content.
    const marker = line.charAt(0);
    if (line.startsWith('diff --git ')) {
      inHunk = false;
      file = null;
      scanning = false;
      continue;
    }
    if (line.startsWith('+++ ')) {
      // A new file section begins; treat it as a header rather than content.
      inHunk = false;
      file = newFilePath(line.slice(4));
      scanning = file !== null && isScanned(file);
      if (file !== null && scanning && !seenFiles.has(file)) {
        seenFiles.add(file);
        files.push(file);
      }
      continue;
    }
    if (marker === '\\') {
      continue;
    }

    const content = line.slice(1);
    if (marker === '+') {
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
      continue;
    }
    if (marker === '-') {
      // Deleted content is not in the new file, including its lexical state.
      continue;
    }
    // Context line (` `), including tools that emit an empty context line. It is part
    // of the new file, so it advances the new-file line number and the mask state.
    newLine += 1;
    maskLine(content, mask);
  }

  return { sites, addedLines, files };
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
 * The literal scope of a `wx.authorize` first argument, or null when the argument is
 * not the `{ scope: '<literal>' }` form. `start` is the offset just past the `(`.
 */
function firstArgumentScope(source: string, start: number): string | null {
  const match = /^\s*\{\s*scope\s*:\s*(?:'([^']*)'|"([^"]*)"|`([^`$]*)`)/.exec(source.slice(start));
  if (match === null) {
    return null;
  }
  return match[1] ?? match[2] ?? match[3] ?? null;
}

/**
 * Replace every comment character, string literal, and template-literal text with a
 * space, keeping the line length so match offsets stay meaningful. Block comments and
 * open template literals continue on the next line; `${...}` interpolation bodies stay
 * visible as code, with brace depth tracked so the closing `}` is distinguished from
 * braces belonging to the expression.
 */
function maskLine(line: string, state: MaskState): string {
  let masked = '';
  let quote: string | null = null;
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
      } else {
        // `${` opens an interpolation body; the following characters are code.
        state.templates[state.templates.length - 1] = 1;
        masked += '  ';
        index = cursor + 2;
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
        continue;
      }
      if (char === '}') {
        state.templates[state.templates.length - 1] = templateDepth - 1;
        masked += templateDepth === 1 ? ' ' : char;
        index += 1;
        continue;
      }
    }

    masked += char;
    index += 1;
  }

  return masked;
}
