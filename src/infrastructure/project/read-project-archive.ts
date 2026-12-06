import type JSZip from "jszip";
import { parentPath, parseProjectPath, type ProjectPath, type ProjectTree } from "@/domain/project";
import { resolvePreviewTemplate } from "../preview/detect-preview-template";

const MAX_PROJECT_BYTES = 16 * 1024 * 1024;
const MAX_PROJECT_ENTRIES = 1_000;
const SKIPPED_PATH_SEGMENTS = new Set(["__MACOSX", ".DS_Store", ".git", "node_modules"]);
export const BINARY_FILE_PREFIX = "__PONYX3_BINARY__:";

export type ProjectArchiveImportErrorCode = "invalidZip" | "tooLarge" | "invalidPath" | "empty";
export class ProjectArchiveImportError extends Error {
  constructor(readonly code: ProjectArchiveImportErrorCode, readonly path?: string) {
    super(path ? `${code}: ${path}` : code);
    this.name = "ProjectArchiveImportError";
  }
}
interface ArchiveEntry { readonly file: JSZip.JSZipObject; readonly path: ProjectPath }

export async function readProjectArchive(file: File): Promise<{
  title: string; template: string; project: Omit<ProjectTree, "revision">;
}> {
  if (!/\.zip$/i.test(file.name)) throw new ProjectArchiveImportError("invalidZip");
  if (file.size > MAX_PROJECT_BYTES) throw new ProjectArchiveImportError("tooLarge");
  let archive: JSZip;
  try {
    const { default: Zip } = await import("jszip");
    archive = await Zip.loadAsync(await file.arrayBuffer());
  } catch { throw new ProjectArchiveImportError("invalidZip"); }

  const entries = collectEntries(archive);
  const root = findWrapperDirectory(entries);
  const directories = new Set<ProjectPath>();
  const files = new Map<ProjectPath, string>();
  let remainingBytes = MAX_PROJECT_BYTES;
  for (const entry of entries) {
    if (entry.path === root) continue;
    const path = root ? entry.path.slice(root.length + 1) as ProjectPath : entry.path;
    if (entry.file.dir) { directories.add(path); continue; }
    const bytes = await readEntryBytes(entry, remainingBytes);
    remainingBytes -= bytes.byteLength;
    files.set(path, decodeOrEncodeBinary(bytes, path));
  }
  if (files.size === 0) throw new ProjectArchiveImportError("empty");
  for (const path of [...files.keys(), ...directories]) {
    for (let parent = parentPath(path); parent; parent = parentPath(parent)) {
      if (files.has(parent)) throw new ProjectArchiveImportError("invalidPath", parent);
    }
  }
  const typescript = [...files.keys()].some((path) => /(?:^|\/)tsconfig\.json$|\.tsx$/i.test(path));
  const previewFiles = Object.fromEntries([...files].filter(([, content]) => !isBinaryAsset(content)));
  return {
    title: file.name.replace(/\.zip$/i, "").trim().slice(0, 80),
    template: resolvePreviewTemplate(previewFiles, typescript ? "vite-react-ts" : "vite-react"),
    project: { files, directories },
  };
}

/**
 * Stream archive entries into a bounded buffer. JSZip's async("uint8array")
 * accumulates the entire decompressed entry before returning, which lets a
 * small ZIP bomb allocate far beyond the import limit before we can reject it.
 */
interface ZipEntryStream {
  on(event: "data", listener: (chunk: Uint8Array) => void): this;
  on(event: "error", listener: (error: unknown) => void): this;
  on(event: "end", listener: () => void): this;
  pause(): this;
  resume(): this;
}

type StreamableZipFile = JSZip.JSZipObject & {
  internalStream(type: "uint8array"): ZipEntryStream;
};

function readEntryBytes(entry: ArchiveEntry, maxBytes: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const stream = (entry.file as StreamableZipFile).internalStream("uint8array");
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      stream.pause();
      reject(error);
    };

    stream.on("data", (chunk) => {
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        fail(new ProjectArchiveImportError("tooLarge"));
        return;
      }
      chunks.push(chunk);
    });
    stream.on("error", () => fail(new ProjectArchiveImportError("invalidZip", entry.path)));
    stream.on("end", () => {
      if (settled) return;
      settled = true;
      const result = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
      }
      resolve(result);
    });
    stream.resume();
  });
}

function decodeOrEncodeBinary(bytes: Uint8Array, path: string): string {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (!text.includes("\0")) return text;
  } catch { /* Preserve non-text assets losslessly below. */ }
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  const mime = mimeType(path);
  return `${BINARY_FILE_PREFIX}${mime};base64,${btoa(binary)}`;
}

export function isBinaryAsset(content: string): boolean { return content.startsWith(BINARY_FILE_PREFIX); }
export function decodeBinaryAsset(content: string): { mime: string; base64: string } | null {
  if (!isBinaryAsset(content)) return null;
  const match = content.slice(BINARY_FILE_PREFIX.length).match(/^([^;]+);base64,([\s\S]*)$/);
  return match ? { mime: match[1], base64: match[2] } : null;
}
export function binaryAssetDataUrl(content: string): string | null {
  const asset = decodeBinaryAsset(content);
  return asset ? `data:${asset.mime};base64,${asset.base64}` : null;
}
function mimeType(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase();
  const types: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
    ico: "image/x-icon", bmp: "image/bmp", avif: "image/avif", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg",
    mp4: "video/mp4", webm: "video/webm", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", pdf: "application/pdf",
  };
  return (ext && types[ext]) || "application/octet-stream";
}

function collectEntries(archive: JSZip): ArchiveEntry[] {
  const entries: ArchiveEntry[] = []; const seenPaths = new Set<string>();
  let totalEntries = 0;
  for (const file of Object.values(archive.files)) {
    totalEntries += 1;
    // Count ignored folders and files too. Otherwise an archive can bypass
    // the entry cap by placing thousands of entries under node_modules/.git.
    if (totalEntries > MAX_PROJECT_ENTRIES) throw new ProjectArchiveImportError("tooLarge");
    const original = file.unsafeOriginalName ?? file.name;
    const path = parseProjectPath(original);
    if (!path.ok) {
      if (file.dir && (original === "./" || original === "/")) continue;
      throw new ProjectArchiveImportError("invalidPath", original);
    }
    if (path.value.split("/").some((segment) => SKIPPED_PATH_SEGMENTS.has(segment))) continue;
    const isSymbolicLink = typeof file.unixPermissions === "number" && (file.unixPermissions & 0o170000) === 0o120000;
    if (isSymbolicLink || seenPaths.has(path.value)) throw new ProjectArchiveImportError("invalidPath", original);
    seenPaths.add(path.value); entries.push({ file, path: path.value });
    if (entries.length > MAX_PROJECT_ENTRIES) throw new ProjectArchiveImportError("tooLarge");
  }
  return entries;
}
function findWrapperDirectory(entries: readonly ArchiveEntry[]): string | null {
  const wrapper = entries[0]?.path.split("/")[0]; if (!wrapper) return null;
  const allWrapped = entries.every(({ file, path }) => path.startsWith(`${wrapper}/`) || (file.dir && path === wrapper));
  const rootFiles = new Set([`${wrapper}/index.html`, `${wrapper}/public/index.html`, `${wrapper}/package.json`]);
  return allWrapped && entries.some(({ file, path }) => !file.dir && rootFiles.has(path)) ? wrapper : null;
}
