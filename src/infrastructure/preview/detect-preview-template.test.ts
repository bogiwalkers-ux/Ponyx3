import { describe, expect, it } from "vitest";
import {
  classifyPreviewProject,
  enrichPreviewFilesForTemplate,
  resolveLocalPreviewEntry,
  resolvePreviewTemplate,
  supportsLocalPreview,
} from "./detect-preview-template";

const knowledgeGraphFiles = {
  "/index.html": {
    code: `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="UTF-8" /><title>知识图谱</title></head>
<body>
  <div id="app"></div>
  <script type="module" src="/src/main.js"></script>
</body>
</html>`,
  },
  "/src/main.js": {
    code: "import './styles.css';\nimport { NODES } from './data.js';\n",
  },
  "/src/data.js": { code: "export const NODES = [];" },
  "/src/graph.js": { code: "export function createGraph(){}" },
  "/src/styles.css": { code: "body{margin:0}" },
  "/package.json": { code: "{\"dependencies\":{},\"main\":\"/index.js\"}" },
};

describe("resolvePreviewTemplate", () => {
  it("keeps vite-react-ts for normal React projects", () => {
    expect(
      resolvePreviewTemplate(
        {
          "/index.html": {
            code: "<div id=\"root\"></div><script type=\"module\" src=\"/src/index.tsx\"></script>",
          },
          "/src/index.tsx": { code: "import App from \"./App\";" },
          "/src/App.tsx": { code: "export default function App(){return null}" },
          "/package.json": {
            code: "{\"dependencies\":{\"react\":\"19.0.0\",\"react-dom\":\"19.0.0\"},\"devDependencies\":{\"vite\":\"6.0.0\"}}",
          },
        },
        "vite-react-ts",
      ),
    ).toBe("vite-react-ts");
  });

  it("uses static for self-contained HTML without module entry", () => {
    const files = {
      "/index.html": { code: "<!doctype html><h1>Hi</h1><script src=\"app.js\"></script>" },
      "/styles.css": { code: "body{margin:0}" },
      "/app.js": { code: "console.log('hi')" },
    };
    expect(classifyPreviewProject(files)).toBe("static");
    expect(resolvePreviewTemplate(files, "vite-react-ts")).toBe("static");
  });

  it("uses vite for plain JS module apps even with a stub package.json", () => {
    expect(classifyPreviewProject(knowledgeGraphFiles)).toBe("vite-vanilla");
    expect(resolvePreviewTemplate(knowledgeGraphFiles, "vite-react-ts")).toBe("vite");
    expect(resolvePreviewTemplate(knowledgeGraphFiles, "static")).toBe("vite");
  });

  it("prefers index.html plain JS entry over leftover React debris in old sessions", () => {
    const files = {
      ...knowledgeGraphFiles,
      "/src/App.tsx": { code: "export default function App(){return <div/>}" },
      "/src/index.tsx": { code: "import React from \"react\"" },
      "/package.json": {
        code: "{\"dependencies\":{\"react\":\"19.0.0\"},\"main\":\"/index.js\"}",
      },
    };
    expect(classifyPreviewProject(files)).toBe("vite-vanilla");
    expect(resolvePreviewTemplate(files, "vite-react-ts")).toBe("vite");
    const enriched = enrichPreviewFilesForTemplate(files, "vite");
    const pkg = JSON.parse(enriched["/package.json"].code) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.dependencies.react).toBeUndefined();
    expect(pkg.devDependencies.vite).toBeTruthy();
  });

  it("enriches stub package.json and bridges /index.js to /src/main.js", () => {
    const enriched = enrichPreviewFilesForTemplate(knowledgeGraphFiles, "vite");
    const pkg = JSON.parse(enriched["/package.json"].code) as {
      main: string;
      scripts: { dev: string };
      devDependencies: { vite: string };
    };
    expect(pkg.scripts.dev).toBe("vite");
    expect(pkg.devDependencies.vite).toBeTruthy();
    expect(pkg.main).toBe("/index.html");
    expect(enriched["/index.js"].code).toContain("/src/main.js");
    expect(enriched["/index.html"].code).toContain("/src/main.js");
    expect(enriched["/index.html"].code).toContain("知识图谱");
  });

  it("keeps the authored document and bridges a relative module entry", () => {
    const html = '<main id="wireframe">本页未分区</main><script type="module" src="./src/main.js"></script>';
    const files = { ...knowledgeGraphFiles, "/index.html": { code: html } };
    const enriched = enrichPreviewFilesForTemplate(files, "vite");

    expect(enriched["/index.html"].code).toBe(html);
    expect(enriched["/index.js"].code).toBe('import "./src/main.js";\n');
  });

  it.each(["vite-react", "vite-react-ts"] as const)(
    "preserves framework dependencies for %s previews",
    (template) => {
      const packageJson = JSON.stringify({
        scripts: { dev: "vite" },
        dependencies: {
          react: "^19.0.0",
          "react-dom": "^19.0.0",
        },
        devDependencies: {
          "@types/react": "^19.0.0",
          "@vitejs/plugin-react": "^4.3.4",
          vite: "4.2.0",
        },
      });
      const enriched = enrichPreviewFilesForTemplate(
        {
          "/package.json": { code: packageJson },
          "/vite.config.js": {
            code: 'import react from "@vitejs/plugin-react";\nexport default { plugins: [react()] };',
          },
          "/src/App.jsx": { code: "export default function App(){return <main />;}" },
        },
        template,
      );

      const pkg = JSON.parse(enriched["/package.json"].code) as {
        dependencies: Record<string, string>;
        devDependencies: Record<string, string>;
      };
      expect(pkg.dependencies.react).toBe("^19.0.0");
      expect(pkg.dependencies["react-dom"]).toBe("^19.0.0");
      expect(pkg.devDependencies["@types/react"]).toBe("^19.0.0");
      expect(pkg.devDependencies["@vitejs/plugin-react"]).toBe("^4.3.4");
      expect(enriched["/package.json"].code).toBe(packageJson);
    },
  );
});

describe("supportsLocalPreview", () => {
  it("uses the embedded browser for a single HTML entry with local Vite sources", () => {
    expect(supportsLocalPreview(knowledgeGraphFiles, "vite")).toBe(true);
    expect(supportsLocalPreview({ ...knowledgeGraphFiles, "/other.html": "" }, "vite")).toBe(false);
    expect(supportsLocalPreview({ ...knowledgeGraphFiles, "/vite.config.js": "" }, "vite")).toBe(false);
    expect(supportsLocalPreview(knowledgeGraphFiles, "vite-react-ts")).toBe(false);
  });

  it("uses the embedded browser when index.html redirects to a single local HTML page", () => {
    const files = {
      "/index.html": {
        code: '<!DOCTYPE html><meta http-equiv="refresh" content="0; url=./lesson1_v0.4_r1.html.html" /><script>location.replace("./lesson1_v0.4_r1.html.html");</script>',
      },
      "/lesson1_v0.4_r1.html.html": {
        code: "<!DOCTYPE html><body><h1>Lesson 1</h1><script>function createRoot(){}</script></body>",
      },
    };
    expect(classifyPreviewProject(files)).toBe("static");
    expect(resolvePreviewTemplate(files, "vite-react")).toBe("static");
    expect(resolveLocalPreviewEntry(files)).toBe("/lesson1_v0.4_r1.html.html");
    expect(supportsLocalPreview(files, "static")).toBe(true);
  });

  it("treats standalone HTML files (including pre-bundled inline scripts) as static", () => {
    const singleNamedHtml = {
      "/lesson1_v0.4_r1.html.html": { code: "<!DOCTYPE html><body><h1>Lesson 1</h1></body>" },
    };
    expect(classifyPreviewProject(singleNamedHtml)).toBe("static");
    expect(resolvePreviewTemplate(singleNamedHtml, "vite-react")).toBe("static");

    const bundledIndexHtml = {
      "/index.html": {
        code: "<!DOCTYPE html><body><div id='root'></div><script>var ReactDOM={createRoot:function(){}};</script></body>",
      },
    };
    expect(classifyPreviewProject(bundledIndexHtml)).toBe("static");
    expect(resolvePreviewTemplate(bundledIndexHtml, "vite-react")).toBe("static");
    expect(supportsLocalPreview(bundledIndexHtml, "static")).toBe(true);
  });
});
