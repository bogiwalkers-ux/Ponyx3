import { describe, expect, it } from "vitest";
import { resolveProviderBaseUrl } from "./provider-factory";

describe("provider URL resolution", () => {
  it.each([
    ["https://api.openai.com", "openai", "https://api.openai.com/v1"],
    ["https://api.anthropic.com/v1", "anthropic", "https://api.anthropic.com/v1"],
    ["https://example.test/v3", "openai-compatible", "https://example.test/v3"],
    ["https://generativelanguage.googleapis.com/", "google", "https://generativelanguage.googleapis.com/v1beta"],
    ["https://ai-gateway.vercel.sh/v1", "vercel-gateway", "https://ai-gateway.vercel.sh/v1"],
  ] as const)("resolves %s for %s", (input, type, expected) => {
    expect(resolveProviderBaseUrl(input, type)).toBe(expected);
  });

  it("routes Vercel Gateway through the current app origin when provided", () => {
    expect(
      resolveProviderBaseUrl(
        "https://ai-gateway.vercel.sh/v1",
        "vercel-gateway",
        "http://localhost:8080/",
      ),
    ).toBe("http://localhost:8080/api/vercel-gateway/v1");
  });
});
