/**
 * Unified diff → added `wx.*` call sites.
 *
 * Only lines whose content starts with `+` are inspected, and only inside `.js` /
 * `.ts` files: a deleted call is not in the new tree, and a WXML/WXSS/JSON change
 * cannot contain a `wx.*` call. Line numbers are the NEW-file numbers derived from
 * the hunk header, so a finding points at the line a reviewer sees in the file.
 *
 * Comments and string literals are blanked out before matching, so an API name quoted
 * in a comment or a message is not reported. A template literal is blanked whole,
 * including its `${...}` interpolations, and dynamic calls (`wx[name]()`, aliases)
 * are out of scope for v0.1.
 */

/** One literal `wx.<name>(` occurrence on an added line. */
export interface CallSite {
  /** New-tree path of the file, without a git `a/` or `b/` prefix. */
  file: string;
  /** Line number in the NEW file. */
  line: number;
  /** The member as written, e.g. `wx.getFuzzyLocation`. */
  api: string;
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
  let mask: MaskState = { inBlockComment: false };

  for (const line of diffText.split(/\r?\n/)) {
    const hunk = HUNK_HEADER.exec(line);
    if (hunk !== null) {
      newLine = Number(hunk[1]);
      inHunk = true;
      mask = { inBlockComment: false };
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
          sites.push({ file, line: lineNumber, api: `wx.${match[1]}` });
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
  const path = header.split('\t')[0]?.trim() ?? '';
  if (path === '' || path === '/dev/null') {
    return null;
  }
  return path.replace(/^[ab]\//, '');
}

function isScanned(path: string): boolean {
  return SCANNED_EXTENSIONS.some((extension) => path.endsWith(extension));
}

/**
 * Replace every comment character and string literal with a space, keeping the line
 * length so match offsets stay meaningful. Block comments continue on the next line.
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

    if (char === '/' && line.charAt(index + 1) === '/') {
      return masked + ' '.repeat(line.length - index);
    }
    if (char === '/' && line.charAt(index + 1) === '*') {
      state.inBlockComment = true;
      masked += '  ';
      index += 2;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      masked += ' ';
      index += 1;
      continue;
    }

    masked += char;
    index += 1;
  }

  return masked;
}
