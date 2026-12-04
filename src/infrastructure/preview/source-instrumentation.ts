import type { PreviewElementSource } from "@/application/preview";

export const PREVIEW_SOURCE_ATTR = "data-kvc-source-id";

export type RuntimeFiles = Record<string, {
  readonly code: string;
}>;

export interface InstrumentedPreviewSources {
  readonly files: RuntimeFiles;
  readonly sources: Readonly<Record<string, PreviewElementSource>>;
}

const INSTRUMENTABLE_FILE = /\.(?:html?|jsx|tsx)$/i;
const HTML_FILE = /\.html?$/i;
const SKIPPED_TAGS = new Set(["script", "style", "head", "html", "meta", "link", "title"]);
const RAW_TEXT_HTML_TAGS = new Set(["script", "style", "textarea", "title"]);

interface LineIndex {
  readonly lines: readonly string[];
  readonly starts: readonly number[];
}

export function instrumentPreviewSources(files: RuntimeFiles): InstrumentedPreviewSources {
  const sources: Record<string, PreviewElementSource> = {};
  let changed = false;
  const nextEntries = Object.entries(files).map(([path, file]) => {
    if (!INSTRUMENTABLE_FILE.test(path)) return [path, file] as const;
    const result = instrumentFile(path, file.code);
    Object.assign(sources, result.sources);
    if (result.code === file.code) return [path, file] as const;
    changed = true;
    return [path, { code: result.code }] as const;
  });

  return {
    files: changed ? Object.fromEntries(nextEntries) : files,
    sources,
  };
}

function instrumentFile(path: string, code: string): { readonly code: string; readonly sources: Record<string, PreviewElementSource> } {
  const sources: Record<string, PreviewElementSource> = {};
  const matches = HTML_FILE.test(path) ? findHtmlOpeningTags(code) : findOpeningTags(code);
  if (matches.length === 0) return { code, sources };

  const lineIndex = buildLineIndex(code);
  let output = "";
  let lastIndex = 0;

  for (const match of matches) {
    const tag = match.tag.toLowerCase();
    const openTag = code.slice(match.start, match.end + 1);
    if (!tag || shouldSkipTag(tag, openTag)) continue;

    const insertAt = match.end - (openTag.endsWith("/>") ? 1 : 0);
    const id = `kvc-${hashString(`${path}:${match.start}:${tag}`)}`;
    const location = lineColumnAt(lineIndex, match.start);
    sources[id] = {
      id,
      file: path.replace(/^\//, ""),
      line: location.line,
      column: location.column,
      tag,
      openingTag: openTag,
      snippet: snippetAround(lineIndex, location.line - 1),
    };
    output += code.slice(lastIndex, insertAt);
    output += ` ${PREVIEW_SOURCE_ATTR}="${id}"`;
    lastIndex = insertAt;
  }

  if (lastIndex === 0) return { code, sources };
  output += code.slice(lastIndex);
  return { code: output, sources };
}

function findHtmlOpeningTags(
  code: string,
): readonly { readonly start: number; readonly end: number; readonly tag: string }[] {
  const tags: { start: number; end: number; tag: string }[] = [];
  for (let index = 0; index < code.length; index += 1) {
    if (code[index] !== "<") continue;
    if (code.startsWith("<!--", index)) {
      const commentEnd = code.indexOf("-->", index + 4);
      if (commentEnd === -1) break;
      index = commentEnd + 2;
      continue;
    }
    if (code.startsWith("<![CDATA[", index)) {
      const cdataEnd = code.indexOf("]]>", index + 9);
      if (cdataEnd === -1) break;
      index = cdataEnd + 2;
      continue;
    }
    const next = code[index + 1];
    if (next === "!" || next === "?" || next === "/") {
      const close = code.indexOf(">", index + 2);
      if (close === -1) break;
      index = close;
      continue;
    }
    if (!isHtmlTagStart(next)) continue;
    const tag = readTagName(code, index + 1);
    if (!tag) continue;
    const end = findHtmlOpeningTagEnd(code, index + 1 + tag.length);
    if (end === -1) break;
    const lowerTag = tag.toLowerCase();
    const selfClosing = code[end - 1] === "/";
    if (!SKIPPED_TAGS.has(lowerTag)) {
      tags.push({ start: index, end, tag });
    }
    if (RAW_TEXT_HTML_TAGS.has(lowerTag) && !selfClosing) {
      const closeEnd = findHtmlRawTextEnd(code, lowerTag, end + 1);
      if (closeEnd === -1) break;
      index = closeEnd;
      continue;
    }
    index = end;
  }
  return tags;
}

function findHtmlOpeningTagEnd(code: string, start: number): number {
  let quote: "'" | "\"" | null = null;
  for (let index = start; index < code.length; index += 1) {
    const char = code[index];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === "\"") {
      quote = char;
      continue;
    }
    if (char === ">") return index;
  }
  return -1;
}

function findHtmlRawTextEnd(code: string, lowerTag: string, start: number): number {
  const closePattern = new RegExp(`</${lowerTag}(?=[\\s>/])`, "ig");
  closePattern.lastIndex = start;
  const match = closePattern.exec(code);
  if (!match) return -1;
  return code.indexOf(">", match.index + lowerTag.length + 2);
}

function isHtmlTagStart(char: string | undefined): boolean {
  return !!char && /[a-z]/i.test(char);
}

function findOpeningTags(
  code: string,
): readonly { readonly start: number; readonly end: number; readonly tag: string }[] {
  const tags: { start: number; end: number; tag: string }[] = [];
  for (let index = 0; index < code.length; index += 1) {
    if (code[index] !== "<" || !isTagStart(code[index + 1])) continue;
    if (!isLikelyMarkupStart(code, index)) continue;
    const tag = readTagName(code, index + 1);
    if (!tag) continue;
    const end = findOpeningTagEnd(code, index + 1 + tag.length);
    if (end === -1) continue;
    tags.push({ start: index, end, tag });
    index = end;
  }
  return tags;
}

function readTagName(code: string, start: number): string {
  let end = start;
  while (end < code.length && /[a-z0-9:-]/i.test(code[end])) end += 1;
  return code.slice(start, end);
}

function findOpeningTagEnd(code: string, start: number): number {
  let quote: "'" | "\"" | "`" | null = null;
  let braceDepth = 0;
  for (let index = start; index < code.length; index += 1) {
    const char = code[index];
    const previous = code[index - 1];
    if (quote) {
      if (char === quote && previous !== "\\") quote = null;
      continue;
    }
    if (char === "'" || char === "\"" || char === "`") {
      quote = char;
      continue;
    }
    if (char === "{") {
      braceDepth += 1;
      continue;
    }
    if (char === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }
    if (char === ">" && braceDepth === 0) return index;
  }
  return -1;
}

function isTagStart(char: string | undefined): boolean {
  return !!char && /[a-z]/.test(char);
}

function isLikelyMarkupStart(code: string, index: number): boolean {
  let previousIndex = index - 1;
  while (previousIndex >= 0 && /\s/.test(code[previousIndex])) previousIndex -= 1;
  if (previousIndex < 0) return true;
  const previous = code[previousIndex];
  if (/[A-Za-z_$]/.test(previous)) {
    const word = readPreviousWord(code, previousIndex);
    return word === "return";
  }
  return !/[A-Za-z0-9_$.)\]]/.test(previous);
}

function readPreviousWord(code: string, end: number): string {
  let start = end;
  while (start >= 0 && /[A-Za-z0-9_$]/.test(code[start])) start -= 1;
  return code.slice(start + 1, end + 1);
}

function shouldSkipTag(tag: string, openTag: string): boolean {
  return SKIPPED_TAGS.has(tag) ||
    openTag.includes(PREVIEW_SOURCE_ATTR) ||
    openTag.startsWith("</") ||
    openTag.startsWith("<!") ||
    openTag.startsWith("<?");
}

function buildLineIndex(code: string): LineIndex {
  const lines = code.split(/\r?\n/);
  const starts: number[] = [0];
  for (let index = 0; index < code.length; index += 1) {
    if (code.charCodeAt(index) === 10) starts.push(index + 1);
  }
  return { lines, starts };
}

function lineColumnAt(lineIndex: LineIndex, index: number): { readonly line: number; readonly column: number } {
  const { starts } = lineIndex;
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= index) low = mid;
    else high = mid - 1;
  }
  return { line: low + 1, column: index - starts[low] + 1 };
}

function snippetAround(lineIndex: LineIndex, targetLine: number): string {
  const start = Math.max(0, targetLine - 6);
  const end = Math.min(lineIndex.lines.length, targetLine + 9);
  return lineIndex.lines
    .slice(start, end)
    .map((line) => (line.length > 500 ? `${line.slice(0, 500)}…` : line))
    .join("\n");
}

function hashString(value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash).toString(36);
}
