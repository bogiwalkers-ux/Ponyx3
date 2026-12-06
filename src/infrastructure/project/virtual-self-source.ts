import { parseProjectPath, type ProjectPath, type ProjectTree } from "@/domain/project";

const MAX_FILES = 1_000;
const MAX_TOTAL_BYTES = 24 * 1024 * 1024;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

interface VirtualSelfSourcePayload {
  readonly version: 1;
  readonly files: Readonly<Record<string, string>>;
}

export async function loadVirtualSelfSource(
  fetcher: typeof fetch = fetch,
): Promise<Omit<ProjectTree, "revision">> {
  const response = await fetcher("/virtual-self-source.json", { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Virtual Self source seed is unavailable (HTTP ${response.status}). Restart PONYX3 so the source seed can be generated.`);
  }

  const payload: unknown = await response.json();
  if (!isPayload(payload)) {
    throw new Error("Virtual Self source seed has an unsupported or invalid format.");
  }

  const entries = Object.entries(payload.files);
  if (entries.length === 0 || entries.length > MAX_FILES) {
    throw new Error(`Virtual Self source must contain between 1 and ${MAX_FILES} files.`);
  }

  const files = new Map<ProjectPath, string>();
  const directories = new Set<ProjectPath>();
  let totalBytes = 0;
  for (const [rawPath, content] of entries) {
    const parsed = parseProjectPath(rawPath);
    if (!parsed.ok || parsed.value !== rawPath || isSensitivePath(rawPath)) {
      throw new Error(`Virtual Self source contains an unsafe path: ${rawPath}`);
    }
    if (typeof content !== "string") {
      throw new Error(`Virtual Self source file is not text: ${rawPath}`);
    }
    const bytes = new TextEncoder().encode(content).byteLength;
    if (bytes > MAX_FILE_BYTES) {
      throw new Error(`Virtual Self source file exceeds 2 MiB: ${rawPath}`);
    }
    totalBytes += bytes;
    if (totalBytes > MAX_TOTAL_BYTES) {
      throw new Error("Virtual Self source exceeds the 24 MiB safety limit.");
    }
    files.set(parsed.value, content);
  }

  return { files, directories };
}

function isPayload(value: unknown): value is VirtualSelfSourcePayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return candidate.version === 1
    && Boolean(candidate.files)
    && typeof candidate.files === "object"
    && !Array.isArray(candidate.files);
}

function isSensitivePath(path: string): boolean {
  const normalized = path.toLowerCase();
  const segments = normalized.split("/");
  const filename = segments.at(-1) ?? "";
  const credentialName = /^(?:secret|secrets|credential|credentials)(?:[._-]|$)/.test(filename);
  return normalized === "public/virtual-self-source.json"
    || /(^|\\/)\\.env(?:\\.|$)/.test(normalized)
    || segments.some((segment) => ["secret", "secrets", "credential", "credentials"].includes(segment))
    || credentialName
    || /\\.(?:pem|key|p12|pfx|keystore|jks|crt)$/i.test(normalized);
}
