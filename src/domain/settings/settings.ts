import { err, ok, type Result } from "@/shared/result";

export type ProviderType = "openai-compatible" | "openai" | "anthropic" | "google" | "vercel-gateway";
export type WebSearchEngine = "tavily" | "firecrawl" | "builtin" | "disabled";
export type AssetSearchEngine = "pixabay" | "unsplash" | "pexels" | "disabled";
export type LanguagePreference = "system" | "zh" | "en";
export type ThemePreference = "system" | "light" | "dark";

export const OPENROUTER_FREE_MODELS = [
  { id: "nvidia/nemotron-3.5-lightning:free", label: "Nemotron 3.5 Lightning (Free) — Build & agent execution" },
  { id: "nvidia/nemotron-3-ultra-550b-a55b-20260604:free", label: "Nemotron 3 Ultra (Free) — Advanced reasoning & orchestration" },
  { id: "baidu/ernie-5.5-flash-preview:free", label: "ERNIE 5.5 Flash Preview (Free) — Chat & planning" },
] as const;

export interface AppSettings {
  readonly ai: {
    readonly apiType: ProviderType;
    readonly apiKey: string;
    readonly apiBaseUrl: string;
    readonly model: string;
  };
  readonly webSearch: {
    readonly engine: WebSearchEngine;
    readonly tavilyApiKey: string;
    readonly tavilyApiUrl: string;
    readonly firecrawlApiKey: string;
    readonly firecrawlApiUrl: string;
  };
  readonly assetSearch: {
    readonly engine: AssetSearchEngine;
    readonly pixabayApiKey: string;
    readonly pixabayApiUrl: string;
    readonly unsplashApiKey: string;
    readonly unsplashApiUrl: string;
    readonly pexelsApiKey: string;
    readonly pexelsApiUrl: string;
  };
  readonly system: {
    readonly language: LanguagePreference;
    readonly theme: ThemePreference;
  };
  readonly privacy: {
    readonly memoryEnabled: boolean;
  };
}

export interface SettingsValidationError {
  readonly code: "missing-api-key" | "missing-base-url" | "invalid-base-url" | "missing-model";
  readonly field: string;
  readonly message: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  ai: {
    apiType: "google",
    apiKey: "",
    apiBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-3.5-flash-lite",
  },
  webSearch: {
    engine: "disabled",
    tavilyApiKey: "",
    tavilyApiUrl: "https://api.tavily.com",
    firecrawlApiKey: "",
    firecrawlApiUrl: "https://api.firecrawl.dev",
  },
  assetSearch: {
    engine: "disabled",
    pixabayApiKey: "",
    pixabayApiUrl: "https://pixabay.com/api",
    unsplashApiKey: "",
    unsplashApiUrl: "https://api.unsplash.com",
    pexelsApiKey: "",
    pexelsApiUrl: "https://api.pexels.com/v1",
  },
  system: {
    language: "system",
    theme: "dark",
  },
  privacy: {
    memoryEnabled: true,
  },
};

type SettingsInput = {
  readonly ai?: Partial<AppSettings["ai"]>;
  readonly webSearch?: Partial<AppSettings["webSearch"]>;
  readonly assetSearch?: Partial<AppSettings["assetSearch"]>;
  readonly system?: Partial<AppSettings["system"]>;
  readonly privacy?: Partial<AppSettings["privacy"]>;
};

export function normalizeSettings(settings: AppSettings | SettingsInput): AppSettings {
  const ai = { ...DEFAULT_SETTINGS.ai, ...settings.ai };
  // Older migrations could persist an empty OpenRouter selection as the default.
  // Treat only that unconfigured legacy sentinel as a fresh Gemini installation;
  // a manually selected provider has a base URL and is therefore preserved.
  const effectiveAi = ai.apiType === "openai-compatible" &&
    !ai.apiKey.trim() && !ai.apiBaseUrl.trim() && !ai.model.trim()
    ? DEFAULT_SETTINGS.ai
    : ai;
  // Replace the two retired, slow free presets in existing browser settings.
  const migratedAi = effectiveAi.apiType === "openai-compatible" &&
    ["particle-ai/particle-1:free", "recursive/flint-v1.1:free"].includes(effectiveAi.model)
    ? { ...effectiveAi, model: OPENROUTER_FREE_MODELS[0].id }
    : effectiveAi;
  const webSearch = { ...DEFAULT_SETTINGS.webSearch, ...settings.webSearch };
  const assetSearch = { ...DEFAULT_SETTINGS.assetSearch, ...settings.assetSearch };
  const system = { ...DEFAULT_SETTINGS.system, ...settings.system };
  const privacy = { ...DEFAULT_SETTINGS.privacy, ...settings.privacy };

  return {
    ai: {
      apiType: enumOr(migratedAi.apiType, ["openai-compatible", "openai", "anthropic", "google", "vercel-gateway"], DEFAULT_SETTINGS.ai.apiType),
      apiKey: stringOrDefault(migratedAi.apiKey, DEFAULT_SETTINGS.ai.apiKey).trim(),
      apiBaseUrl: trimTrailingSlash(stringOrDefault(migratedAi.apiBaseUrl, DEFAULT_SETTINGS.ai.apiBaseUrl).trim()),
      model: stringOrDefault(migratedAi.model, DEFAULT_SETTINGS.ai.model).trim(),
    },
    webSearch: {
      engine: enumOr(webSearch.engine, ["tavily", "firecrawl", "builtin", "disabled"], DEFAULT_SETTINGS.webSearch.engine),
      tavilyApiKey: stringOrDefault(webSearch.tavilyApiKey, DEFAULT_SETTINGS.webSearch.tavilyApiKey),
      tavilyApiUrl: trimTrailingSlash(stringOrDefault(webSearch.tavilyApiUrl, DEFAULT_SETTINGS.webSearch.tavilyApiUrl).trim()),
      firecrawlApiKey: stringOrDefault(webSearch.firecrawlApiKey, DEFAULT_SETTINGS.webSearch.firecrawlApiKey),
      firecrawlApiUrl: trimTrailingSlash(stringOrDefault(webSearch.firecrawlApiUrl, DEFAULT_SETTINGS.webSearch.firecrawlApiUrl).trim()),
    },
    assetSearch: {
      engine: enumOr(assetSearch.engine, ["pixabay", "unsplash", "pexels", "disabled"], DEFAULT_SETTINGS.assetSearch.engine),
      pixabayApiKey: stringOrDefault(assetSearch.pixabayApiKey, DEFAULT_SETTINGS.assetSearch.pixabayApiKey),
      pixabayApiUrl: trimTrailingSlash(stringOrDefault(assetSearch.pixabayApiUrl, DEFAULT_SETTINGS.assetSearch.pixabayApiUrl).trim()),
      unsplashApiKey: stringOrDefault(assetSearch.unsplashApiKey, DEFAULT_SETTINGS.assetSearch.unsplashApiKey),
      unsplashApiUrl: trimTrailingSlash(stringOrDefault(assetSearch.unsplashApiUrl, DEFAULT_SETTINGS.assetSearch.unsplashApiUrl).trim()),
      pexelsApiKey: stringOrDefault(assetSearch.pexelsApiKey, DEFAULT_SETTINGS.assetSearch.pexelsApiKey),
      pexelsApiUrl: trimTrailingSlash(stringOrDefault(assetSearch.pexelsApiUrl, DEFAULT_SETTINGS.assetSearch.pexelsApiUrl).trim()),
    },
    system: {
      language: enumOr(system.language, ["system", "zh", "en"], DEFAULT_SETTINGS.system.language),
      theme: enumOr(system.theme, ["system", "light", "dark"], DEFAULT_SETTINGS.system.theme),
    },
    privacy: {
      memoryEnabled: privacy.memoryEnabled !== false,
    },
  };
}

export function validateAiSettings(
  settings: AppSettings,
): Result<AppSettings, readonly SettingsValidationError[]> {
  const normalized = normalizeSettings(settings);
  const errors: SettingsValidationError[] = [];
  if (!normalized.ai.apiKey) {
    errors.push({ code: "missing-api-key", field: "ai.apiKey", message: "API key is required" });
  }
  if (!normalized.ai.apiBaseUrl) {
    errors.push({ code: "missing-base-url", field: "ai.apiBaseUrl", message: "API base URL is required" });
  } else {
    try {
      const url = new URL(normalized.ai.apiBaseUrl);
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("invalid protocol");
    } catch {
      errors.push({
        code: "invalid-base-url",
        field: "ai.apiBaseUrl",
        message: "API base URL must be an HTTP(S) URL",
      });
    }
  }
  if (!normalized.ai.model) {
    errors.push({ code: "missing-model", field: "ai.model", message: "Model is required" });
  }
  return errors.length > 0 ? err(errors) : ok(normalized);
}

export function redactSettings(settings: AppSettings): AppSettings {
  return {
    ...settings,
    ai: { ...settings.ai, apiKey: redactSecret(settings.ai.apiKey) },
    webSearch: {
      ...settings.webSearch,
      tavilyApiKey: redactSecret(settings.webSearch.tavilyApiKey),
      firecrawlApiKey: redactSecret(settings.webSearch.firecrawlApiKey),
    },
    assetSearch: {
      ...settings.assetSearch,
      pixabayApiKey: redactSecret(settings.assetSearch.pixabayApiKey),
      unsplashApiKey: redactSecret(settings.assetSearch.unsplashApiKey),
      pexelsApiKey: redactSecret(settings.assetSearch.pexelsApiKey),
    },
  };
}

function redactSecret(secret: string): string {
  if (!secret) return "";
  return secret.length <= 4 ? "••••" : `${secret.slice(0, 2)}••••${secret.slice(-2)}`;
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function stringOrDefault(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function enumOr<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && allowed.includes(value as T) ? value as T : fallback;
}
