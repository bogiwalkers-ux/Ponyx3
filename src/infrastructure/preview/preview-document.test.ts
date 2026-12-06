import { describe, expect, it } from "vitest";
import { DEFAULT_ELEMENT_PROMPT_LABELS, instrumentPreviewDocument } from "./preview-document";

describe("preview document readiness handshake", () => {
  it("supports repeated parent pings when the initial ready event is missed", () => {
    const html = instrumentPreviewDocument(
      "<!doctype html><html><head></head><body><main>Preview</main></body></html>",
      25,
      DEFAULT_ELEMENT_PROMPT_LABELS,
    );

    expect(html).toContain("open-vibe-coding.preview-ready-ping");
    expect(html).toContain('event.source !== window.parent');
    expect(html).toContain("data.revision === 25");
    expect(html).toContain("open-vibe-coding.preview-ready");
  });
});
