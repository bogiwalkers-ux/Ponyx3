import { afterEach, describe, expect, it, vi } from "vitest";
import { dictionary, interpolate, resolveLanguage } from "./i18n";

afterEach(() => vi.unstubAllGlobals());

describe("language preferences", () => {
  it("resolves explicit language preferences without consulting the browser", () => {
    const navigatorStub = { language: "zh-CN" };
    vi.stubGlobal("navigator", navigatorStub);
    expect(resolveLanguage("en")).toBe("en");
    expect(resolveLanguage("zh")).toBe("zh");
  });

  it("uses the browser language for the system preference", () => {
    vi.stubGlobal("navigator", { language: "zh-CN" });
    expect(resolveLanguage("system")).toBe("zh");
    vi.stubGlobal("navigator", { language: "id-ID" });
    expect(resolveLanguage("system")).toBe("en");
  });

  it("returns the selected translation dictionary", () => {
    expect(dictionary("en").settings.title).toBe("Settings");
    expect(dictionary("zh").settings.title).toBe("设置");
  });

  it("interpolates values without changing unrelated placeholders", () => {
    expect(interpolate("File {name} has {count} errors", { name: "App.tsx", count: 2 }))
      .toBe("File App.tsx has 2 errors");
  });
});
