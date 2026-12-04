import { parse, serialize, type DefaultTreeAdapterTypes } from "parse5";
import type { BuildOptions, Plugin } from "esbuild-wasm";
import type { RuntimeFiles } from "./source-instrumentation";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
const PROJECT_ORIGIN = "https://local-preview.invalid";
const JAVASCRIPT_TYPES = new Set(["", "text/javascript", "application/javascript", "module"]);
const SOURCE_LOADERS = {
  ".js": "js", ".mjs": "js", ".ts": "ts", ".mts": "ts",
  ".jsx": "jsx", ".tsx": "tsx", ".css": "css", ".json": "json",
} as const;
const ASSET_TYPES: Readonly<Record<string, string>> = {
  ".svg": "image/svg+xml",
  ".txt": "text/plain",
  ".json": "application/json",
};

export class LocalPreviewUnsupportedError extends Error {}
export class LocalPreviewUnavailableError extends Error {}

let compiler: Promise<typeof import("esbuild-wasm")> | undefined;
function loadCompiler() {
  compiler ??= Promise.all([
    import("esbuild-wasm"),
    import("esbuild-wasm/esbuild.wasm?url&no-inline"),
  ]).then(async ([esbuild, wasm]) => {
    await esbuild.initialize({ wasmURL: wasm.default });
    return esbuild;
  }).catch((error: unknown) => {
    compiler = undefined;
    throw new LocalPreviewUnavailableError("The browser could not start the preview compiler.", { cause: error });
  });
  return compiler;
}

/** Resolve URLs against the virtual project, without using the host page's base URL. */
function projectPath(reference: string, importer = "/index.html"): string | null {
  if (!reference || reference.startsWith("#") || reference.startsWith("//") ||
    /^[a-z][a-z\d+.-]*:/i.test(reference)) return null;
  const url = new URL(reference, PROJECT_ORIGIN + importer);
  if (url.origin !== PROJECT_ORIGIN) return null;
  return decodeURI(url.pathname);
}

function extension(path: string): string {
  return /\.[^/.]+$/.exec(path)?.[0].toLowerCase() ?? "";
}

function fileUrl(mime: string, text: string): string {
  return `data:${mime};charset=utf-8,${encodeURIComponent(text)}`;
}

function resolveImport(files: RuntimeFiles, path: string): string | undefined {
  if (Object.hasOwn(files, path)) return path;
  for (const ext of Object.keys(SOURCE_LOADERS)) {
    if (Object.hasOwn(files, path + ext)) return path + ext;
    if (Object.hasOwn(files, `${path}/index${ext}`)) return `${path}/index${ext}`;
  }
  return undefined;
}

function localFilesPlugin(files: RuntimeFiles): Plugin {
  return {
    name: "project-files",
    setup(build) {
      build.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
        if (kind === "entry-point" && Object.hasOwn(files, path)) {
          return { path, namespace: "project" };
        }
        if (/^(?:https?:|data:|blob:|\/\/|#)/i.test(path)) return { path, external: true };
        if (!path.startsWith(".") && !path.startsWith("/") &&
          kind !== "import-rule" && kind !== "url-token") {
          return { errors: [{ text: `Package import needs the full preview runtime: ${path}`, detail: new LocalPreviewUnsupportedError() }] };
        }
        const resolved = projectPath(path, importer || "/index.html");
        const file = resolved && resolveImport(files, resolved);
        return file
          ? { path: file, namespace: "project" }
          : { errors: [{ text: `Cannot find ${path} (from ${importer || "/index.html"})` }] };
      });
      build.onLoad({ filter: /.*/, namespace: "project" }, ({ path }) => {
        const ext = extension(path);
        const loader = SOURCE_LOADERS[ext as keyof typeof SOURCE_LOADERS];
        if (loader) return { contents: files[path].code, loader };
        if (ASSET_TYPES[ext]) return { contents: files[path].code, loader: "dataurl" };
        return { errors: [{ text: `Unsupported preview file: ${path}`, detail: new LocalPreviewUnsupportedError() }] };
      });
    },
  };
}

async function bundle(files: RuntimeFiles, entry: string, inlineModule?: string) {
  const esbuild = await loadCompiler();
  const options: BuildOptions = {
    bundle: true,
    write: false,
    format: "esm",
    outfile: entry.endsWith(".css") ? "preview.css" : "preview.js",
    logLevel: "silent",
    plugins: [localFilesPlugin(files)],
  };
  try {
    const result = await esbuild.build(inlineModule === undefined
      ? { ...options, entryPoints: [entry] }
      : { ...options, stdin: { contents: inlineModule, sourcefile: entry, loader: "js" } });
    return {
      script: result.outputFiles?.find((file) => file.path.endsWith(".js"))?.text,
      style: result.outputFiles?.find((file) => file.path.endsWith(".css"))?.text,
    };
  } catch (error) {
    const messages = (error as Partial<import("esbuild-wasm").BuildFailure>).errors;
    if (messages?.some((message) => message.detail instanceof LocalPreviewUnsupportedError)) {
      throw new LocalPreviewUnsupportedError();
    }
    throw error;
  }
}

function elements(parent: ParentNode): Element[] {
  return parent.childNodes.flatMap((child) => "tagName" in child ? [child, ...elements(child)] : []);
}

function attribute(element: Element, name: string): string | undefined {
  return element.attrs.find((attr) => attr.name === name)?.value;
}

function setAttribute(element: Element, name: string, value: string): void {
  const existing = element.attrs.find((attr) => attr.name === name);
  if (existing) existing.value = value;
  else element.attrs.push({ name, value });
}

function addStylesheet(element: Element, css: string): void {
  const parent = element.parentNode;
  if (!parent) return;
  parent.childNodes.splice(parent.childNodes.indexOf(element), 0, {
    nodeName: "link",
    tagName: "link",
    namespaceURI: element.namespaceURI,
    attrs: [{ name: "rel", value: "stylesheet" }, { name: "href", value: fileUrl("text/css", css) }],
    childNodes: [],
    parentNode: parent,
  });
}

export async function buildLocalPreviewDocument(
  files: RuntimeFiles,
  html: string,
  entryPath = "/index.html",
): Promise<string> {
  const document = parse(html);
  for (const element of elements(document)) {
    const { tagName } = element;
    if (tagName === "script") {
      const type = (attribute(element, "type") ?? "").toLowerCase().trim();
      if (!JAVASCRIPT_TYPES.has(type)) continue;
      const src = attribute(element, "src");
      const path = src && projectPath(src, entryPath);
      if (src && !path) continue;
      if (path && !Object.hasOwn(files, path)) throw new Error(`Cannot find script: ${path}`);
      if (type === "module") {
        const inline = element.childNodes.map((node) => "value" in node ? node.value : "").join("");
        const { script, style } = path ? await bundle(files, path) : await bundle(files, entryPath, inline);
        if (script) setAttribute(element, "src", fileUrl("text/javascript", script));
        if (style) addStylesheet(element, style);
      } else if (path) {
        setAttribute(element, "src", fileUrl("text/javascript", files[path].code));
      }
    } else if (tagName === "link" && attribute(element, "rel")?.toLowerCase() === "stylesheet") {
      const path = projectPath(attribute(element, "href") ?? "", entryPath);
      if (!path) continue;
      if (!Object.hasOwn(files, path)) throw new Error(`Cannot find stylesheet: ${path}`);
      const source = files[path].code;
      const css = /@import\b|\burl\s*\(/i.test(source) ? (await bundle(files, path)).style : source;
      setAttribute(element, "href", fileUrl("text/css", css ?? ""));
    } else if (tagName === "img" || tagName === "source") {
      const path = projectPath(attribute(element, "src") ?? "", entryPath);
      const mime = path && ASSET_TYPES[extension(path)];
      if (path && mime && Object.hasOwn(files, path)) {
        setAttribute(element, "src", fileUrl(mime, files[path].code));
      }
    }
  }
  const head = elements(document).find((element) => element.tagName === "head");
  if (head && !head.childNodes.some((node) => node.nodeName === "base")) {
    head.childNodes.unshift({
      nodeName: "base", tagName: "base", namespaceURI: head.namespaceURI,
      attrs: [{ name: "href", value: "about:srcdoc" }], childNodes: [], parentNode: head,
    });
  }
  return serialize(document);
}
