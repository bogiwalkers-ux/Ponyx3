import { useEffect, useState, type FormEvent } from "react";
import type { MemoryId } from "@/domain/memory";
import { OPENROUTER_FREE_MODELS } from "@/domain/settings";
import type {
  AppSettings,
  AssetSearchEngine,
  LanguagePreference,
  ProviderType,
  ThemePreference,
  WebSearchEngine,
} from "@/domain/settings";
import { useApplication } from "../runtime";
import { Icon } from "../icons";
import { dictionary, resolveLanguage } from "../i18n";

export function SettingsPanel({ onClose }: { readonly onClose: () => void }) {
  const { database, runtime, refreshServices } = useApplication();
  const [settings, setSettings] = useState<AppSettings>(database.settings);
  const [tab, setTab] = useState<"model" | "research" | "appearance" | "memory">("model");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const t = dictionary(resolveLanguage(settings.system.language));
  const isOpenRouterPreset = OPENROUTER_FREE_MODELS.some((preset) => preset.id === settings.ai.model);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [onClose]);

  async function deleteMemory(id: MemoryId) {
    setMemoryError(null);
    try {
      const result = await runtime.session.applyMemoryOperations([{ type: "delete", id }]);
      if (!result.ok) setMemoryError(result.error.message);
    } catch {
      setMemoryError(t.settings.memoryDeleteFailed);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setSaveError(null);
    try {
      const result = await runtime.session.updateSettings(settings);
      if (!result.ok) {
        setSaveError(result.error.message);
        return;
      }
      refreshServices();
      onClose();
    } catch {
      setSaveError("Pengaturan gagal disimpan. Coba lagi.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ob-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <form className="ob-settings" onSubmit={save} onMouseDown={(event) => event.stopPropagation()}>
        <header><h2>{t.settings.title}</h2><button type="button" className="ob-icon-button" onClick={onClose}><Icon name="close" /></button></header>
        <div className="ob-settings-body">
          <nav className="ob-settings-tabs">
            {(["model", "research", "appearance", "memory"] as const).map((name) => (
              <button type="button" className={tab === name ? "is-active" : ""} onClick={() => setTab(name)} key={name}>
                {t.settings.tabs[name]}
              </button>
            ))}
          </nav>
          <section className="ob-settings-content">
            {tab === "model" ? (
              <>
                <Field label={t.settings.provider}>
                  <select
                    value={settings.ai.apiType}
                    onChange={(event) => {
                      const nextProvider = event.target.value as ProviderType;
                      const switchingToOpenRouter = nextProvider === "openai-compatible";
                      const switchingToVercelGateway = nextProvider === "vercel-gateway";
                      setSettings({
                        ...settings,
                        ai: {
                          ...settings.ai,
                          apiType: nextProvider,
                          apiKey: nextProvider === settings.ai.apiType ? settings.ai.apiKey : "",
                          apiBaseUrl: switchingToVercelGateway
                            ? `${window.location.origin}/api/vercel-gateway/v1`
                            : switchingToOpenRouter
                              ? "https://openrouter.ai/api/v1"
                              : nextProvider === "google"
                                ? "https://generativelanguage.googleapis.com/v1beta"
                                : nextProvider === "openai"
                                  ? "https://api.openai.com/v1"
                                  : nextProvider === "anthropic"
                                    ? "https://api.anthropic.com/v1"
                                    : settings.ai.apiBaseUrl,
                          model: switchingToVercelGateway
                            ? "alibaba/qwen4-35b-a3b"
                            : switchingToOpenRouter
                              ? "nvidia/nemotron-3.5-lightning:free"
                              : nextProvider === "google"
                                ? "gemini-3.5-flash-lite"
                                : nextProvider === "openai" || nextProvider === "anthropic"
                                  ? ""
                                  : settings.ai.model,
                        },
                      });
                    }}
                  >
                    <option value="openai-compatible">OpenRouter (free models)</option>
                    <option value="vercel-gateway">Vercel AI Gateway</option>
                    <option value="openai">OpenAI</option>
                    <option value="anthropic">Anthropic</option>
                    <option value="google">Google Gemini (default)</option>
                  </select>
                </Field>
                <Field label={t.settings.apiBaseUrl}>
                  <input value={settings.ai.apiBaseUrl} onChange={(event) => setSettings({ ...settings, ai: { ...settings.ai, apiBaseUrl: event.target.value } })} />
                </Field>
                <Field label={t.settings.apiKey}>
                  <input type="password" autoComplete="off" value={settings.ai.apiKey} onChange={(event) => setSettings({ ...settings, ai: { ...settings.ai, apiKey: event.target.value } })} />
                </Field>
                <button
                  type="button"
                  className="ob-secondary-button"
                  disabled={!settings.ai.apiKey.trim()}
                  onClick={() => setSettings({ ...settings, ai: { ...settings.ai, apiKey: "" } })}
                >
                  Hapus API key
                </button>
                <p className="ob-help" role="status">
                  {settings.ai.apiKey.trim()
                    ? "API key terisi di pengaturan PONYX3."
                    : "API key belum diisi. Masukkan di sini, bukan di Replit atau GitHub."}
                </p>
                <Field label={t.settings.model}>
                  {settings.ai.apiType === "vercel-gateway" ? (
                    <select value={settings.ai.model} onChange={(event) => setSettings({ ...settings, ai: { ...settings.ai, model: event.target.value } })}>
                      <option value="alibaba/qwen4-35b-a3b">Alibaba Qwen4 35B A3B</option>
                      <option value="nvidia/nemotron-3.5-lightning-free">NVIDIA Nemotron 3.5 Lightning (Free)</option>
                    </select>
                  ) : settings.ai.apiType === "openai-compatible" ? (
                    <>
                      <select
                        value={isOpenRouterPreset ? settings.ai.model : "__custom__"}
                        onChange={(event) => setSettings({
                          ...settings,
                          ai: {
                            ...settings.ai,
                            model: event.target.value === "__custom__" ? "" : event.target.value,
                          },
                        })}
                      >
                        {OPENROUTER_FREE_MODELS.map((preset) => (
                          <option value={preset.id} key={preset.id}>{preset.label}</option>
                        ))}
                        <option value="__custom__">Custom model ID…</option>
                      </select>
                      {!isOpenRouterPreset ? (
                        <input
                          value={settings.ai.model}
                          onChange={(event) => setSettings({ ...settings, ai: { ...settings.ai, model: event.target.value } })}
                          placeholder="Masukkan ID model OpenRouter"
                        />
                      ) : null}
                    </>
                  ) : (
                    <input value={settings.ai.model} onChange={(event) => setSettings({ ...settings, ai: { ...settings.ai, model: event.target.value } })} placeholder={settings.ai.apiType === "google" ? "gemini-3.5-flash-lite" : "Masukkan ID model"} />
                  )}
                </Field>
                {settings.ai.apiType === "vercel-gateway" ? (
                  <p className="ob-help">Request Vercel AI Gateway pada mode Vite lokal diteruskan melalui proxy same-origin PONYX3 untuk menghindari kegagalan CORS. API key tetap tersimpan di penyimpanan browser dan digunakan sebagai header autentikasi; jangan gunakan konfigurasi ini sebagai penyimpanan rahasia untuk deployment publik.</p>
                ) : settings.ai.apiType === "openai-compatible" ? (
                  <p className="ob-help">OpenRouter memakai endpoint https://openrouter.ai/api/v1. Nemotron 3.5 Lightning direkomendasikan untuk Build yang lebih ringan; Nemotron 3 Ultra untuk reasoning dan orkestrasi agent yang lebih kompleks; ERNIE 5.5 Flash Preview untuk Chat dan perencanaan. Nemotron 3 Ultra mendukung tool calling tetapi tidak memaksakan format JSON terstruktur. Varian :free memiliki batas penggunaan dan ketersediaan yang dapat berubah. API key disimpan di penyimpanan browser PONYX3, bukan di GitHub atau environment hosting.</p>
                ) : (
                  <p className="ob-help">Gemini 3.5 Flash-Lite digunakan sebagai default. API key disimpan di penyimpanan browser PONYX3, bukan di environment variable hosting (Netlify/bolt.new).</p>
                )}
              </>
            ) : null}
            {tab === "research" ? (
              <>
                <Field label={t.settings.webSearch}>
                  <select value={settings.webSearch.engine} onChange={(event) => setSettings({ ...settings, webSearch: { ...settings.webSearch, engine: event.target.value as WebSearchEngine } })}>
                    <option value="disabled">{t.settings.disabled}</option><option value="builtin">{t.settings.modelBuiltin}</option><option value="tavily">Tavily</option><option value="firecrawl">Firecrawl</option>
                  </select>
                </Field>
                {settings.webSearch.engine === "tavily" ? <Field label={t.settings.tavilyApiKey}><input type="password" value={settings.webSearch.tavilyApiKey} onChange={(event) => setSettings({ ...settings, webSearch: { ...settings.webSearch, tavilyApiKey: event.target.value } })} /></Field> : null}
                {settings.webSearch.engine === "firecrawl" ? <Field label={t.settings.firecrawlApiKey}><input type="password" value={settings.webSearch.firecrawlApiKey} onChange={(event) => setSettings({ ...settings, webSearch: { ...settings.webSearch, firecrawlApiKey: event.target.value } })} /></Field> : null}
                <Field label={t.settings.imageSearch}>
                  <select value={settings.assetSearch.engine} onChange={(event) => setSettings({ ...settings, assetSearch: { ...settings.assetSearch, engine: event.target.value as AssetSearchEngine } })}>
                    <option value="disabled">{t.settings.disabled}</option><option value="pixabay">Pixabay</option><option value="unsplash">Unsplash</option><option value="pexels">Pexels</option>
                  </select>
                </Field>
                {settings.assetSearch.engine === "pixabay" ? <Field label={t.settings.pixabayApiKey}><input type="password" value={settings.assetSearch.pixabayApiKey} onChange={(event) => setSettings({ ...settings, assetSearch: { ...settings.assetSearch, pixabayApiKey: event.target.value } })} /></Field> : null}
                {settings.assetSearch.engine === "unsplash" ? <Field label={t.settings.unsplashApiKey}><input type="password" value={settings.assetSearch.unsplashApiKey} onChange={(event) => setSettings({ ...settings, assetSearch: { ...settings.assetSearch, unsplashApiKey: event.target.value } })} /></Field> : null}
                {settings.assetSearch.engine === "pexels" ? <Field label={t.settings.pexelsApiKey}><input type="password" value={settings.assetSearch.pexelsApiKey} onChange={(event) => setSettings({ ...settings, assetSearch: { ...settings.assetSearch, pexelsApiKey: event.target.value } })} /></Field> : null}
              </>
            ) : null}
            {tab === "appearance" ? (
              <>
                <Field label={t.settings.language}><select value={settings.system.language} onChange={(event) => setSettings({ ...settings, system: { ...settings.system, language: event.target.value as LanguagePreference } })}><option value="system">{t.settings.system}</option><option value="zh">{t.settings.chinese}</option><option value="en">{t.settings.english}</option></select></Field>
                <Field label={t.settings.theme}><select value={settings.system.theme} onChange={(event) => setSettings({ ...settings, system: { ...settings.system, theme: event.target.value as ThemePreference } })}><option value="system">{t.settings.system}</option><option value="light">{t.settings.light}</option><option value="dark">{t.settings.dark}</option></select></Field>
              </>
            ) : null}
            {tab === "memory" ? (
              <>
                <label className="ob-toggle"><input type="checkbox" checked={settings.privacy.memoryEnabled} onChange={(event) => setSettings({ ...settings, privacy: { memoryEnabled: event.target.checked } })} />{t.settings.memoryEnabled}</label>
                <p className="ob-help">{t.settings.memoryHelp}</p>
                <div className="ob-memory-list">
                  {memoryError ? <p className="ob-help" role="alert">{memoryError}</p> : null}
                  {database.memories.map((memory) => (
                    <div key={memory.id}><span><small>{memory.category}</small>{memory.content}</span><button type="button" onClick={() => void deleteMemory(memory.id as MemoryId)}>{t.settings.delete}</button></div>
                  ))}
                </div>
              </>
            ) : null}
          </section>
        </div>
        {saveError ? <p className="ob-help" role="alert">{saveError}</p> : null}
        <footer><button type="button" className="ob-secondary-button" onClick={onClose}>{t.settings.cancel}</button><button className="ob-primary-button" disabled={saving}>{saving ? t.settings.saving : t.settings.save}</button></footer>
      </form>
    </div>
  );
}

function Field({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  return <label className="ob-field"><span>{label}</span>{children}</label>;
}
