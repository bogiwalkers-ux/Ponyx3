import { describe, expect, it, vi } from "vitest";
import { loadVirtualSelfSource } from "./virtual-self-source";

function response(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("loadVirtualSelfSource", () => {
  it("loads a versioned source seed into an isolated project tree", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response({
      version: 1,
      files: {
        "package.json": "{\"name\":\"ponyx3\"}",
        "src/main.tsx": "export {};",
      },
    }));

    const tree = await loadVirtualSelfSource(fetcher);

    expect(fetcher).toHaveBeenCalledWith("/virtual-self-source.json", { cache: "no-store" });
    expect(Object.fromEntries(tree.files)).toEqual({
      "package.json": "{\"name\":\"ponyx3\"}",
      "src/main.tsx": "export {};",
    });
    expect(tree.directories.size).toBe(0);
  });

  it("rejects unavailable and malformed source seeds", async () => {
    await expect(loadVirtualSelfSource(vi.fn<typeof fetch>().mockResolvedValue(response({}, 404))))
      .rejects.toThrow("HTTP 404");
    await expect(loadVirtualSelfSource(vi.fn<typeof fetch>().mockResolvedValue(response({
      version: 2,
      files: { "src/main.tsx": "export {};" },
    })))).rejects.toThrow("unsupported or invalid format");
  });

  it("rejects traversal and credential-like paths even if a seed is tampered with", async () => {
    for (const path of ["../.env", ".env.local", "config/private.key", "secrets/token.txt", "src/config/secrets.ts", "credentials.json"]) {
      await expect(loadVirtualSelfSource(vi.fn<typeof fetch>().mockResolvedValue(response({
        version: 1,
        files: { [path]: "sensitive" },
      })))).rejects.toThrow("unsafe path");
    }
  });

  it("rejects oversized source files", async () => {
    await expect(loadVirtualSelfSource(vi.fn<typeof fetch>().mockResolvedValue(response({
      version: 1,
      files: { "src/large.ts": "x".repeat(2 * 1024 * 1024 + 1) },
    })))).rejects.toThrow("exceeds 2 MiB");
  });
});
