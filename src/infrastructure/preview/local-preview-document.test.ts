import { describe, expect, it } from "vitest";
import { buildLocalPreviewDocument } from "./local-preview-document";

describe("buildLocalPreviewDocument", () => {
  it("embeds project-local scripts, stylesheets, and SVG assets into a self-contained document", async () => {
    const html = `<!doctype html>
<html>
  <head><link rel="stylesheet" href="./styles.css"></head>
  <body>
    <img id="logo" src="./assets/logo.svg">
    <script src="./app.js"></script>
  </body>
</html>`;
    const result = await buildLocalPreviewDocument({
      "/index.html": { code: html },
      "/styles.css": { code: "body { color: red; }" },
      "/app.js": { code: "window.previewSmoke = true;" },
      "/assets/logo.svg": { code: '<svg xmlns="http://www.w3.org/2000/svg"><title>logo</title></svg>' },
    }, html);

    expect(result).toContain('href="data:text/css;charset=utf-8,body%20%7B%20color%3A%20red%3B%20%7D"');
    expect(result).toContain('src="data:text/javascript;charset=utf-8,window.previewSmoke%20%3D%20true%3B"');
    expect(result).toContain("data:image/svg+xml;charset=utf-8");
    expect(result).toContain("<base href=\"about:srcdoc\">");
    expect(result).not.toContain('href="./styles.css"');
    expect(result).not.toContain('src="./app.js"');
  });

  it("keeps external scripts and non-executable script data untouched", async () => {
    const html = `<!doctype html>
<html><head></head><body>
  <script src="https://cdn.example.test/app.js"></script>
  <script type="application/ld+json">{"name":"PonyX3"}</script>
</body></html>`;
    const result = await buildLocalPreviewDocument({ "/index.html": { code: html } }, html);

    expect(result).toContain('src="https://cdn.example.test/app.js"');
    expect(result).toContain('type="application/ld+json"');
    expect(result).toContain('{"name":"PonyX3"}');
  });

  it("reports a missing local JavaScript dependency instead of silently showing a blank page", async () => {
    const html = '<!doctype html><html><head></head><body><script src="./missing.js"></script></body></html>';

    await expect(buildLocalPreviewDocument({ "/index.html": { code: html } }, html))
      .rejects.toThrow("Cannot find script: /missing.js");
  });

  it("reports a missing local stylesheet instead of silently dropping it", async () => {
    const html = '<!doctype html><html><head><link rel="stylesheet" href="./missing.css"></head><body></body></html>';

    await expect(buildLocalPreviewDocument({ "/index.html": { code: html } }, html))
      .rejects.toThrow("Cannot find stylesheet: /missing.css");
  });

  it("resolves project assets relative to a nested HTML entry", async () => {
    const html = '<!doctype html><html><head></head><body><script src="../scripts/app.js"></script></body></html>';
    const result = await buildLocalPreviewDocument({
      "/pages/index.html": { code: html },
      "/scripts/app.js": { code: "window.nestedEntrySmoke = true;" },
    }, html, "/pages/index.html");

    expect(result).toContain("window.nestedEntrySmoke%20%3D%20true%3B");
  });
});
