import { afterEach, describe, expect, it, vi } from "vitest";
import { applyTheme, resolveTheme, subscribeToSystemTheme } from "./theme";

afterEach(() => vi.unstubAllGlobals());

describe("theme preferences", () => {
  it("resolves explicit light and dark preferences without consulting the system", () => {
    const matchMedia = vi.fn();
    vi.stubGlobal("window", { matchMedia });
    expect(resolveTheme("light")).toBe("light");
    expect(resolveTheme("dark")).toBe("dark");
    expect(matchMedia).not.toHaveBeenCalled();
  });

  it("resolves the system preference from prefers-color-scheme", () => {
    vi.stubGlobal("window", {
      matchMedia: vi.fn(() => ({ matches: true })),
    });
    expect(resolveTheme("system")).toBe("dark");
    vi.stubGlobal("window", {
      matchMedia: vi.fn(() => ({ matches: false })),
    });
    expect(resolveTheme("system")).toBe("light");
  });

  it("applies the resolved theme to the document root", () => {
    const root = { dataset: {} as Record<string, string> };
    vi.stubGlobal("document", { documentElement: root });
    applyTheme("dark");
    expect(root.dataset.theme).toBe("dark");
    applyTheme("light");
    expect(root.dataset.theme).toBe("light");
  });

  it("subscribes to system theme changes and removes the listener on cleanup", () => {
    const media = {
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal("window", { matchMedia: vi.fn(() => media) });
    const listener = vi.fn();
    const unsubscribe = subscribeToSystemTheme(listener);
    expect(media.addEventListener).toHaveBeenCalledWith("change", listener);
    unsubscribe();
    expect(media.removeEventListener).toHaveBeenCalledWith("change", listener);
  });
});
