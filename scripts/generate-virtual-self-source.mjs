import { execFileSync } from "node:child_process";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const output = path.join(root, "public", "virtual-self-source.json");
const MAX_FILES = 1_000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 24 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set([
  ".cjs", ".css", ".html", ".js", ".json", ".md", ".mjs", ".rs",
  ".lock", ".svg", ".toml", ".ts", ".tsx", ".txt", ".vue", ".yaml", ".yml",
]);
const ROOT_FILES = new Set([
  ".gitignore", "index.html", "netlify.toml", "package.json",
  "tsconfig.json", "vite.config.ts", "vitest.config.ts", "README.md", "package-lock.json",
]);
const INCLUDED_DIRECTORIES = [
  ".github/workflows/",
  "docs/",
  "public/",
  "scripts/",
  "src/",
  "src-tauri/",
];

function isIncluded(file) {
  if (ROOT_FILES.has(file)) return true;
  return INCLUDED_DIRECTORIES.some((directory) => file.startsWith(directory));
}

function isSensitive(file) {
  const normalized = file.toLowerCase();
  const segments = normalized.split("/");
  return normalized === "public/virtual-self-source.json"
    || /(^|\/)\.env(?:\.|$)/.test(normalized)
    || segments.some((segment) => /^(?:secret|secrets|credential|credentials)(?:[._-]|$)/.test(segment))
    || /\.(?:pem|key|p12|pfx|keystore|jks|crt)$/i.test(normalized);
}

const tracked = execFileSync("git", ["ls-files", "-z"], {
  cwd: root,
  encoding: "utf8",
}).split("\0").filter(Boolean);

const files = {};
let totalBytes = 0;
for (const file of tracked.sort()) {
  if (!isIncluded(file) || isSensitive(file)) continue;
  if (!TEXT_EXTENSIONS.has(path.extname(file).toLowerCase()) && !ROOT_FILES.has(file)) continue;
  const absolute = path.join(root, file);
  const info = await lstat(absolute);
  if (info.isSymbolicLink() || !info.isFile() || info.size > MAX_FILE_BYTES) continue;
  const content = await readFile(absolute, "utf8");
  if (content.includes("\0")) continue;
  const bytes = Buffer.byteLength(content, "utf8");
  if (Object.keys(files).length >= MAX_FILES || totalBytes + bytes > MAX_TOTAL_BYTES) {
    throw new Error(
      `Virtual Self source exceeds its safety limit (files: ${Object.keys(files).length}, bytes: ${totalBytes}).`,
    );
  }
  files[file] = content;
  totalBytes += bytes;
}

if (Object.keys(files).length === 0) {
  throw new Error("Virtual Self source seed is empty. Run this command inside the Git repository.");
}

await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, JSON.stringify({ version: 1, files }), "utf8");
process.stdout.write(
  `Generated Virtual Self source: ${Object.keys(files).length} files, ${totalBytes} bytes.\n`,
);
