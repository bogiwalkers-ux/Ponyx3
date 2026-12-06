import { useEffect, type RefObject } from "react";
import type { PreviewCoordinator, PreviewElementPromptRequest, PreviewElementSelection } from "@/application/preview";
import { PREVIEW_SOURCE_ATTR, type InstrumentedPreviewSources } from "./source-instrumentation";
import {
  PREVIEW_ERROR_CAPTURE_MARKER,
  PREVIEW_ERROR_SOURCE,
  buildPreviewErrorCaptureScript,
} from "./preview-error-instrumentation";

const PREVIEW_SELECT_SOURCE = "open-vibe-coding.preview-select";
const PREVIEW_SELECT_COMMAND_SOURCE = "open-vibe-coding.preview-select-command";
const PREVIEW_SELECT_CAPTURE_MARKER = "open-vibe-coding-preview-select-capture";
const PREVIEW_READY_SOURCE = "open-vibe-coding.preview-ready";
const PREVIEW_READY_PING_SOURCE = "open-vibe-coding.preview-ready-ping";
const PREVIEW_READY_PING_INTERVAL_MS = 500;
const PREVIEW_READY_PING_MAX_MS = 60_000;

export interface PreviewElementPromptLabels {
  readonly dialogLabel: string;
  readonly placeholder: string;
  readonly submit: string;
  readonly cancel: string;
}

export const DEFAULT_ELEMENT_PROMPT_LABELS: PreviewElementPromptLabels = {
  dialogLabel: "Edit selected element",
  placeholder: "Describe the change...",
  submit: "Go",
  cancel: "Cancel",
};

function createPreviewElementSelectScript(labels: PreviewElementPromptLabels, revision: number): string {
  return `(() => {
  const commandSource = ${JSON.stringify(PREVIEW_SELECT_COMMAND_SOURCE)};
  const eventSource = ${JSON.stringify(PREVIEW_SELECT_SOURCE)};
  const sourceAttr = ${JSON.stringify(PREVIEW_SOURCE_ATTR)};
  const labels = ${JSON.stringify(labels)};
  let enabled = false;
  let highlighted = null;
  let popup = null;
  let previousOutline = "";
  let previousOutlineOffset = "";
  let previousCursor = "";

  const sourceSelector = "[" + sourceAttr + "]";
  const findSourceElement = (target) => target && target.closest ? target.closest(sourceSelector) : null;
  const send = (payload) => {
    try {
      window.parent.postMessage({ source: eventSource, revision: ${revision}, ...payload }, "*");
    } catch {
      /* noop */
    }
  };
  const clearHighlight = () => {
    if (!highlighted) return;
    highlighted.style.outline = previousOutline;
    highlighted.style.outlineOffset = previousOutlineOffset;
    highlighted.style.cursor = previousCursor;
    highlighted = null;
  };
  const removePopup = () => {
    if (!popup) return;
    popup.remove();
    popup = null;
    clearHighlight();
  };
  const highlight = (element) => {
    if (highlighted === element) return;
    clearHighlight();
    highlighted = element;
    previousOutline = element.style.outline;
    previousOutlineOffset = element.style.outlineOffset;
    previousCursor = element.style.cursor;
    element.style.outline = "2px solid #2563eb";
    element.style.outlineOffset = "2px";
    element.style.cursor = "crosshair";
  };
  const setEnabled = (value) => {
    enabled = value;
    document.documentElement.style.cursor = enabled ? "crosshair" : "";
    if (!enabled && !popup) clearHighlight();
  };
  const submitSelection = (element, prompt) => {
    const value = prompt.trim();
    if (!value) return;
    const text = (element.innerText || element.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 500);
    send({
      id: element.getAttribute(sourceAttr),
      prompt: value,
      dom: {
        tag: element.tagName ? element.tagName.toLowerCase() : "",
        id: element.id || "",
        className: typeof element.className === "string" ? element.className : "",
        text,
      },
    });
    removePopup();
  };
  const showPrompt = (element) => {
    removePopup();
    highlight(element);
    const rect = element.getBoundingClientRect();
    popup = document.createElement("form");
    setEnabled(false);
    popup.setAttribute("role", "dialog");
    popup.setAttribute("aria-label", labels.dialogLabel);
    popup.style.position = "fixed";
    popup.style.zIndex = "2147483647";
    popup.style.display = "flex";
    popup.style.alignItems = "center";
    popup.style.gap = "8px";
    popup.style.width = "min(420px, calc(100vw - 24px))";
    popup.style.padding = "8px";
    popup.style.border = "1px solid rgba(0, 0, 0, 0.14)";
    popup.style.borderRadius = "14px";
    popup.style.background = "rgba(255, 255, 255, 0.98)";
    popup.style.boxShadow = "0 12px 32px rgba(15, 23, 42, 0.18)";
    popup.style.font = "14px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    popup.style.boxSizing = "border-box";
    const maxLeft = Math.max(12, window.innerWidth - 432);
    const left = Math.min(Math.max(12, rect.left), maxLeft);
    const below = rect.bottom + 10;
    const top = below + 54 > window.innerHeight ? Math.max(12, rect.top - 64) : below;
    popup.style.left = left + "px";
    popup.style.top = top + "px";
    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = labels.placeholder;
    input.style.flex = "1";
    input.style.minWidth = "0";
    input.style.height = "34px";
    input.style.border = "0";
    input.style.outline = "none";
    input.style.borderRadius = "10px";
    input.style.padding = "0 10px";
    input.style.background = "#f1f5f9";
    input.style.color = "#0f172a";
    input.style.font = "inherit";
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = labels.submit;
    submit.style.height = "34px";
    submit.style.border = "0";
    submit.style.borderRadius = "10px";
    submit.style.padding = "0 14px";
    submit.style.background = "#111827";
    submit.style.color = "#fff";
    submit.style.font = "inherit";
    submit.style.fontWeight = "700";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "×";
    cancel.setAttribute("aria-label", labels.cancel);
    cancel.style.width = "34px";
    cancel.style.height = "34px";
    cancel.style.border = "0";
    cancel.style.borderRadius = "10px";
    cancel.style.background = "#f1f5f9";
    cancel.style.color = "#475569";
    cancel.style.font = "20px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    popup.append(input, submit, cancel);
    popup.addEventListener("mousedown", (event) => event.stopPropagation());
    popup.addEventListener("click", (event) => event.stopPropagation());
    popup.addEventListener("submit", (event) => {
      event.preventDefault();
      event.stopPropagation();
      submitSelection(element, input.value);
    });
    const cancelPrompt = () => {
      removePopup();
      setEnabled(true);
    };
    cancel.addEventListener("click", cancelPrompt);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") cancelPrompt();
    });
    document.body.append(popup);
    window.setTimeout(() => input.focus(), 0);
  };
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.source !== commandSource) return;
    if (data.enabled) {
      if (!popup) setEnabled(true);
      return;
    }
    removePopup();
    setEnabled(false);
  });
  document.addEventListener("mouseover", (event) => {
    if (!enabled) return;
    const element = findSourceElement(event.target);
    if (element) highlight(element);
  }, true);
  document.addEventListener("mouseout", (event) => {
    if (!enabled || !highlighted) return;
    const next = event.relatedTarget;
    if (next && highlighted.contains(next)) return;
    clearHighlight();
  }, true);
  document.addEventListener("click", (event) => {
    if (!enabled) return;
    const element = findSourceElement(event.target);
    if (!element) return;
    event.preventDefault();
    event.stopPropagation();
    showPrompt(element);
  }, true);
})();`;
}

// srcdoc has an opaque origin. Give browser-only scripts a Storage-compatible
// object for this preview document without exposing the application's storage.
const PREVIEW_STORAGE_SCRIPT = `(() => {
  for (const name of ["localStorage", "sessionStorage"]) {
    try {
      if (window[name]) continue;
    } catch {}
    const values = new Map();
    Object.defineProperty(window, name, { value: {
      get length() { return values.size; },
      key: (index) => Array.from(values.keys())[index] ?? null,
      getItem: (key) => values.get(String(key)) ?? null,
      setItem: (key, value) => { values.set(String(key), String(value)); },
      removeItem: (key) => { values.delete(String(key)); },
      clear: () => values.clear(),
    } });
  }
})();`;

export function instrumentPreviewDocument(
  html: string,
  revision: number,
  elementPromptLabels: PreviewElementPromptLabels,
  captureConsole = false,
): string {
  return injectScriptIntoHtml(html, [
    ...(captureConsole ? [{ marker: "open-vibe-coding-preview-storage", script: PREVIEW_STORAGE_SCRIPT }] : []),
    { marker: PREVIEW_ERROR_CAPTURE_MARKER, script: buildPreviewErrorCaptureScript(PREVIEW_ERROR_SOURCE, revision, captureConsole) },
    {
      marker: "open-vibe-coding-preview-ready",
      script: `(() => {
        const notify = () => window.parent.postMessage({ source: ${JSON.stringify(PREVIEW_READY_SOURCE)}, revision: ${revision} }, "*");
        window.addEventListener("message", (event) => {
          if (event.source !== window.parent) return;
          const data = event.data;
          if (data?.source === ${JSON.stringify(PREVIEW_READY_PING_SOURCE)} && data.revision === ${revision}) notify();
        });
        if (document.readyState === "loading") {
          document.addEventListener("DOMContentLoaded", notify, { once: true });
        } else {
          notify();
        }
      })();`,
    },
    { marker: PREVIEW_SELECT_CAPTURE_MARKER, script: createPreviewElementSelectScript(elementPromptLabels, revision) },
  ]);
}

export function usePreviewFrameEvents({
  hostRef,
  conversationId,
  revision,
  coordinator,
  enabled = true,
  selectMode,
  sources,
  onReady,
  onInfrastructureFault,
  onElementSelected,
  onElementPrompt,
}: {
  readonly hostRef: RefObject<HTMLDivElement | null>;
  readonly conversationId: string;
  readonly revision: number;
  readonly coordinator: PreviewCoordinator;
  readonly enabled?: boolean;
  readonly selectMode: boolean;
  readonly sources: InstrumentedPreviewSources["sources"];
  readonly onReady?: () => void;
  readonly onInfrastructureFault?: () => boolean;
  readonly onElementSelected?: (selection: PreviewElementSelection) => void;
  readonly onElementPrompt?: (request: PreviewElementPromptRequest) => void;
}): void {
  useEffect(() => {
    const send = () => hostRef.current?.querySelector("iframe")?.contentWindow?.postMessage({
      source: PREVIEW_SELECT_COMMAND_SOURCE,
      enabled: enabled && selectMode,
    }, "*");
    send();
    const timer = enabled && selectMode ? window.setInterval(send, 400) : undefined;
    return () => window.clearInterval(timer);
  }, [enabled, hostRef, revision, selectMode]);

  useEffect(() => {
    if (!enabled) return;
    const target = { conversationId, revision };
    let readyAcknowledged = false;
    const sendReadyPing = () => {
      if (readyAcknowledged) return;
      hostRef.current?.querySelector("iframe")?.contentWindow?.postMessage({
        source: PREVIEW_READY_PING_SOURCE,
        revision,
      }, "*");
    };
    const readyPingInterval = window.setInterval(sendReadyPing, PREVIEW_READY_PING_INTERVAL_MS);
    const readyPingExpiry = window.setTimeout(() => window.clearInterval(readyPingInterval), PREVIEW_READY_PING_MAX_MS);
    sendReadyPing();
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== hostRef.current?.querySelector("iframe")?.contentWindow) return;
      const data = event.data;
      if (data?.revision !== revision) return;
      if (data.source === PREVIEW_READY_SOURCE) {
        readyAcknowledged = true;
        window.clearInterval(readyPingInterval);
        window.clearTimeout(readyPingExpiry);
        onReady?.();
        coordinator.markReady(target);
      } else if (isPreviewErrorMessage(data)) {
        const message = formatPreviewError(data);
        const stoppedTransformService =
          data.kind === "resource-response" &&
          /the service is no longer running/i.test(data.stack ?? "");
        if (stoppedTransformService) {
          const retrying = onInfrastructureFault?.() ?? false;
          coordinator.recordConsole(target, [{
            id: `preview-transform-service-${revision}-${hashString(message)}`,
            method: retrying ? "warn" : "error",
            data: [retrying
              ? "Preview transform service stopped; restarting the Sandpack runtime automatically."
              : "Preview transform service stopped and automatic recovery attempts were exhausted."],
          }]);
          if (!retrying) coordinator.markFailed(target, message, "unavailable");
        } else {
          coordinator.recordConsole(target, [{
            id: `preview-runtime-error-${revision}-${hashString(message)}`,
            method: "error",
            data: [message],
          }]);
          coordinator.markFailed(target, message);
        }
      } else if (data.source === "open-vibe-coding.preview-console" && Array.isArray(data.data) &&
        ["log", "info", "warn", "error", "debug"].includes(data.method) && typeof data.id === "number") {
        coordinator.recordConsole(target, [{
          id: `preview-console-${revision}-${data.id}`,
          method: data.method,
          data: data.data,
        }]);
      } else if (isPreviewElementMessage(data)) {
        const source = sources[data.id];
        if (!source) return;
        const selection = { conversationId, revision, source, dom: data.dom };
        if (data.prompt) {
          onElementPrompt?.({ ...selection, requestId: `${revision}-${data.id}-${Date.now()}`, prompt: data.prompt });
        } else {
          onElementSelected?.(selection);
        }
      }
    };
    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
      window.clearInterval(readyPingInterval);
      window.clearTimeout(readyPingExpiry);
    };
  }, [conversationId, coordinator, enabled, hostRef, onElementPrompt, onElementSelected, onInfrastructureFault, onReady, revision, sources]);
}

function injectScriptIntoHtml(
  html: string,
  scripts: readonly { readonly marker: string; readonly script: string }[],
): string {
  const script = scripts
    .filter(({ marker }) => !html.includes(marker))
    .map(({ marker, script: body }) => [
      `<script data-source="${marker}">`,
      body.replaceAll("</script", "<\\/script"),
      "</script>",
    ].join("\n"))
    .join("\n");
  if (!script) return html;
  if (/<head[\s>]/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, (match) => `${match}\n${script}`);
  }
  return html.replace(/^(\s*(?:<!doctype[^>]*>)?)/i, (prefix) => `${prefix}\n${script}\n`);
}

interface PreviewErrorMessage {
  readonly source: typeof PREVIEW_ERROR_SOURCE;
  readonly kind: string;
  readonly message: string;
  readonly filename?: string;
  readonly lineno?: number;
  readonly colno?: number;
  readonly stack?: string;
}

function isPreviewErrorMessage(value: unknown): value is PreviewErrorMessage {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return item.source === PREVIEW_ERROR_SOURCE && typeof item.message === "string";
}

interface PreviewElementMessage {
  readonly source: typeof PREVIEW_SELECT_SOURCE;
  readonly id: string;
  readonly prompt?: string;
  readonly dom: {
    readonly tag: string;
    readonly id?: string;
    readonly className?: string;
    readonly text?: string;
  };
}

function isPreviewElementMessage(value: unknown): value is PreviewElementMessage {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  if (item.source !== PREVIEW_SELECT_SOURCE || typeof item.id !== "string") return false;
  return typeof item.dom === "object" && item.dom !== null;
}

function formatPreviewError(error: PreviewErrorMessage): string {
  const location = [
    error.filename,
    typeof error.lineno === "number" ? `:${error.lineno}` : "",
    typeof error.colno === "number" ? `:${error.colno}` : "",
  ].join("");
  const kindLabel =
    error.kind === "unhandledrejection"
      ? "Unhandled promise rejection"
      : error.kind === "react"
        ? "React render error"
        : error.kind === "console.error"
          ? "Console error"
          : "Runtime error";
  return [
    kindLabel,
    location,
    error.message,
    error.stack,
  ].filter(Boolean).join("\n");
}

function hashString(value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash).toString(36);
}
