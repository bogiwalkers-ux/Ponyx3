import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  OPENROUTER_FREE_MODELS,
  normalizeSettings,
  redactSettings,
  validateAiSettings,
} from "./settings";

describe("settings domain", () => {
  it("uses Gemini Flash-Lite and dark mode on a fresh installation", () => {
    expect(DEFAULT_SETTINGS.ai).toEqual({
      apiType: "google",
      apiKey: "",
      apiBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: "gemini-3.5-flash-lite",
    });
    expect(DEFAULT_SETTINGS.system.theme).toBe("dark");
  });

  it("upgrades the empty legacy OpenRouter sentinel to Gemini without overriding manual provider settings", () => {
    expect(normalizeSettings({
      ...DEFAULT_SETTINGS,
      ai: { apiType: "openai-compatible", apiKey: "", apiBaseUrl: "", model: "" },
    }).ai).toEqual(DEFAULT_SETTINGS.ai);

    expect(normalizeSettings({
      ...DEFAULT_SETTINGS,
      ai: { apiType: "openai-compatible", apiKey: "", apiBaseUrl: "https://openrouter.ai/api/v1", model: "" },
    }).ai).toMatchObject({ apiType: "openai-compatible", apiBaseUrl: "https://openrouter.ai/api/v1" });
  });

  it("exposes verified OpenRouter free presets for coding and chat", () => {
    expect(OPENROUTER_FREE_MODELS.map((model) => model.id)).toEqual([
      "nvidia/nemotron-3.5-lightning:free",
      "nvidia/nemotron-3-ultra-550b-a55b-20260604:free",
      "baidu/ernie-5.5-flash-preview:free",
    ]);
  });

  it("migrates saved Particle and Flint OpenRouter selections to Nemotron Lightning", () => {
    for (const oldModel of ["particle-ai/particle-1:free", "recursive/flint-v1.1:free"]) {
      expect(normalizeSettings({
        ...DEFAULT_SETTINGS,
        ai: { apiType: "openai-compatible", apiKey: "test-key", apiBaseUrl: "https://openrouter.ai/api/v1", model: oldModel },
      }).ai.model).toBe("nvidia/nemotron-3.5-lightning:free");
    }
  });

  it("preserves the Vercel AI Gateway provider and selected model", () => {
    expect(normalizeSettings({ ...DEFAULT_SETTINGS, ai: { apiType: "vercel-gateway", apiKey: "gateway-key", apiBaseUrl: "https://ai-gateway.vercel.sh/v1", model: "nvidia/nemotron-3.5-lightning-free" } }).ai).toMatchObject({ apiType: "vercel-gateway", model: "nvidia/nemotron-3.5-lightning-free" });
  });

  it("normalizes URLs and credentials at the domain boundary", () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      ai: {
        apiType: "openai" as const,
        apiKey: " key ",
        apiBaseUrl: "https://api.example.test///",
        model: " model ",
      },
    };
    expect(normalizeSettings(settings).ai).toEqual({
      apiType: "openai",
      apiKey: "key",
      apiBaseUrl: "https://api.example.test",
      model: "model",
    });
  });

  it("returns all validation failures instead of a single boolean", () => {
    const result = validateAiSettings(DEFAULT_SETTINGS);
    expect(result).toMatchObject({
      ok: false,
      error: [{ code: "missing-api-key" }],
    });
  });

  it("fills settings added after existing browser data was saved", () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      assetSearch: {
        engine: "disabled" as const,
        pixabayApiKey: "",
        pixabayApiUrl: "https://pixabay.com/api/",
        unsplashApiKey: "",
        unsplashApiUrl: "https://api.unsplash.com/",
      },
    };

    expect(normalizeSettings(settings).assetSearch).toEqual(DEFAULT_SETTINGS.assetSearch);
  });

  it("redacts every configured secret without mutating settings", () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      ai: { ...DEFAULT_SETTINGS.ai, apiKey: "sk-sensitive-value" },
      webSearch: { ...DEFAULT_SETTINGS.webSearch, tavilyApiKey: "tavily-secret" },
    };
    const redacted = redactSettings(settings);
    expect(redacted.ai.apiKey).toBe("sk••••ue");
    expect(redacted.webSearch.tavilyApiKey).toBe("ta••••et");
    expect(settings.ai.apiKey).toBe("sk-sensitive-value");
  });
});
