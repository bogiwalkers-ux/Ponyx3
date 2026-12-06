import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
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
  ".gitignore", ".nvmrc", "CHANGELOG.md", "CODE_OF_CONDUCT.md",
  "CONTRIBUTING.md", "DEPLOYMENT-TEST-REPORT.md", "LICENSE",
  "NETLIFY-DEPLOY.md", "PONYX3-HYBRID-STATUS.md", "PONYX3-README.md",
  "PONYX3-V7-CHANGELOG.md", "README.md", "README.zh-CN.md",
  "SECURITY.md", "SUPPORT.md", "components.json", "index.html",
  "netlify.toml", "package.json", "package-lock.json", "pnpm-workspace.yaml",
  "tsconfig.json", "tsconfig.node.json", "vite.config.ts", "vitest.config.ts",
]);
const INCLUDED_DIRECTORIES = [
  ".github/workflows/",
  "docs/",
  "public/",
  "scripts/",
  "src/",
  "src-tauri/",
];
const EXCLUDED_DIRECTORIES = new Set([
  ".git", "node_modules", "dist", "coverage", "target", "build",
  "out", ".next", ".turbo", ".cache",
]);

function isSensitive(file) {
  const normalized = file.toLowerCase();
  const segments = normalized.split("/");
  return normalized === "public/virtual-self-source.json"
    || /(^|\/)\.env(?:\.|$)/.test(normalized)
    || segments.some((segment) => /^(?:secret|secrets|credential|credentials)(?:[._-]|$)/.test(segment))
    || /\.(?:pem|key|p12|pfx|keystore|jks|crt)$/i.test(normalized);
}

async function collectDirectory(relativeDirectory, collected) {
  const absoluteDirectory = path.join(root, relativeDirectory);
  let entries;
  try {
    entries = await readdir(absoluteDirectory, { withFileTypes: true });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return;
    throw error;
  }

  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const relativePath = path.posix.join(relativeDirectory, entry.name);
    if (entry.isDirectory()) {
      if (!EXCLUDED_DIRECTORIES.has(entry.name.toLowerCase())) {
        await collectDirectory(relativePath, collected);
      }
    } else if (entry.isFile()) {
      collected.add(relativePath);
    }
  }
}

const candidates = new Set();
for (const file of ROOT_FILES) {
  try {
    const info = await lstat(path.join(root, file));
    if (info.isFile() && !info.isSymbolicLink()) candidates.add(file);
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error;
  }
}
for (const directory of INCLUDED_DIRECTORIES) {
  await collectDirectory(directory.replace(/\/$/, ""), candidates);
}

const files = {};
let totalBytes = 0;
for (const file of [...candidates].sort()) {
  if (isSensitive(file)) continue;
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
  throw new Error("Virtual Self source seed is empty. Run this command inside the PONYX3 source directory.");
}

await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, JSON.stringify({ version: 1, files }), "utf8");
process.stdout.write(
  `Generated Virtual Self source: ${Object.keys(files).length} files, ${totalBytes} bytes.\n`,
);
