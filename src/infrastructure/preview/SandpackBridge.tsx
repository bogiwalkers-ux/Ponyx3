import { useEffect, useRef } from "react";
import { useSandpack, useSandpackConsole } from "@codesandbox/sandpack-react";
import type {
  PreviewConsoleEntry,
  PreviewCoordinator,
} from "@/application/preview";
import {
  PREVIEW_INFRASTRUCTURE_FAILURE_MESSAGE,
  PREVIEW_INFRASTRUCTURE_RETRYING_MESSAGE,
} from "./preview-stability";

export {
  PREVIEW_INFRASTRUCTURE_FAILURE_MESSAGE,
  PREVIEW_INFRASTRUCTURE_RETRYING_MESSAGE,
} from "./preview-stability";

export interface SandpackBridgeProps {
  readonly conversationId: string;
  readonly revision: number;
  readonly activeFile: string;
  readonly coordinator: PreviewCoordinator;
  readonly onBootSettled: (failed: boolean) => void;
  readonly onInfrastructureFault: () => boolean;
}

/** Reports build events for the files currently submitted to Sandpack. */
export function SandpackBridge({
  conversationId,
  revision,
  activeFile,
  coordinator,
  onBootSettled,
  onInfrastructureFault,
}: SandpackBridgeProps) {
  const { sandpack, listen } = useSandpack();
  const { status, error } = sandpack;
  const lastError = useRef<typeof error>(null);
  const infraFaultReported = useRef<number | null>(null);
  const infraRetryScheduled = useRef(false);
  const { logs } = useSandpackConsole({
    resetOnPreviewRestart: true,
    showSyntaxError: true,
  });

  useEffect(() => {
    if (activeFile && activeFile !== sandpack.activeFile) sandpack.setActiveFile(activeFile);
  }, [activeFile, sandpack]);

  useEffect(() => {
    if (status === "running") coordinator.markCompiling({ conversationId, revision });
  }, [conversationId, coordinator, revision, status]);

  // Capture the actual preview clients registered by SandpackPreview. The provider
  // status alone cannot tell whether its hidden bundler iframe was mounted or connected.
  useEffect(() => {
    const errorMessage = error?.message ?? "(none)";
    const bundlerState = sandpack.bundlerState
      ? JSON.stringify(sandpack.bundlerState)
      : "(not available)";
    const clients = Object.entries(sandpack.clients ?? {}).map(([clientId, client]) => ({
      clientId,
      status: client.status,
      bundlerURL: client.options?.bundlerURL ?? "(default)",
      iframeConnected: Boolean(client.iframe?.isConnected),
      iframeSrc: client.iframe?.getAttribute("src") ?? "(not assigned)",
      iframeTitle: client.iframe?.getAttribute("title") ?? "(none)",
    }));
    const clientState = clients.length > 0 ? JSON.stringify(clients) : "(no registered preview clients)";
    coordinator.recordConsole({ conversationId, revision }, [{
      id: `preview-provider-state-${revision}-${status}-${errorMessage}-${clients.map((client) => client.status).join(",")}`,
      method: status === "timeout" || error ? "error" : "info",
      data: [
        `Sandpack provider status: ${status}`,
        `Environment: ${sandpack.environment}`,
        `Provider error: ${errorMessage}`,
        `Bundler state: ${bundlerState}`,
        `Registered preview clients: ${clientState}`,
      ],
    }]);
  }, [conversationId, coordinator, error, revision, sandpack.bundlerState, sandpack.clients, sandpack.environment, status]);

  useEffect(() => {
    const target = { conversationId, revision };
    return listen((message) => {
      if (message.type === "start") coordinator.markCompiling(target);
      if (message.type === "done") {
        // A successful build only unlocks file updates. The document must
        // acknowledge its own revision before the preview is reported ready.
        onBootSettled(message.compilatonError === true);
      }
    });
  }, [conversationId, coordinator, listen, onBootSettled, revision]);

  const previousLogs = useRef({ revision, logs, ignored: new Set<string>() });
  useEffect(() => {
    const previous = previousLogs.current;
    const ignored = previous.revision === revision ? previous.ignored : new Set(previous.logs.map((entry) => entry.id));
    previousLogs.current = { revision, logs, ignored };
    const target = { conversationId, revision };
    const consoleLogs: PreviewConsoleEntry[] = [];
    let sawInfraFatal = false;

    for (const entry of logs) {
      if (ignored.has(entry.id)) continue;
      const normalized: PreviewConsoleEntry = {
        id: entry.id,
        method: normalizeMethod(entry.method),
        data: entry.data ?? [],
      };
      const kind = classifySandpackConsoleEntry(normalized);
      if (kind === "noise") continue;
      if (kind === "infra-fatal") {
        sawInfraFatal = true;
        continue;
      }
      consoleLogs.push(normalized);
    }

    if (error?.message && error !== lastError.current) {
      const sandpackError: PreviewConsoleEntry = {
        id: `sandpack-error-${revision}`,
        method: "error",
        data: [error.message],
      };
      const kind = classifySandpackConsoleEntry(sandpackError);
      if (kind === "app") {
        consoleLogs.push(sandpackError);
        coordinator.markFailed(target, error.message);
        onBootSettled(true);
      } else if (kind === "infra-fatal") sawInfraFatal = true;
    }
    lastError.current = error;

    if (sawInfraFatal) {
      // Logs can re-fire while the worker is dead; only schedule one retry episode
      // per Bridge mount / revision so we do not burn the backoff budget.
      if (infraFaultReported.current !== revision) {
        infraFaultReported.current = revision;
        infraRetryScheduled.current = onInfrastructureFault();
        if (!infraRetryScheduled.current) {
          coordinator.markFailed(target, PREVIEW_INFRASTRUCTURE_FAILURE_MESSAGE, "unavailable");
        }
      }
      consoleLogs.push({
        id: `preview-infra-failure-${revision}`,
        method: "error",
        data: [
          infraRetryScheduled.current
            ? PREVIEW_INFRASTRUCTURE_RETRYING_MESSAGE
            : PREVIEW_INFRASTRUCTURE_FAILURE_MESSAGE,
        ],
      });
    }

    if (consoleLogs.length > 0) coordinator.recordConsole(target, consoleLogs);
  }, [conversationId, coordinator, error, logs, onBootSettled, onInfrastructureFault, revision]);

  return null;
}

function normalizeMethod(method: string): PreviewConsoleEntry["method"] {
  return method === "info" ||
    method === "warn" ||
    method === "error" ||
    method === "debug"
    ? method
    : "log";
}

export type SandpackConsoleKind = "app" | "noise" | "infra-fatal";

export function classifySandpackConsoleEntry(entry: PreviewConsoleEntry): SandpackConsoleKind {
  if (entry.method !== "error" && entry.method !== "warn") return "app";
  const text = entry.data.map(formatConsoleValue).join(" ");
  if (!text) return "app";

  // Harmless telemetry / RUM noise.
  if (text.includes("/cdn-cgi/rum")) return "noise";
  if (text.includes("Unkown preview message") || text.includes("Unknown preview message")) return "noise";
  if (text.includes("child:spawn called")) return "noise";

  // Fatal worker/bridge faults that leave the preview blank.
  if (/Failed to get shell by ID/i.test(text)) return "infra-fatal";
  if (text.includes("BroadcastChannel") && text.includes("bridge/worker communication")) return "infra-fatal";
  if (text.includes("ReadableStream could not be cloned")) return "infra-fatal";
  if (text.includes("no response received from the BroadcastChannel")) return "infra-fatal";
  if (text.includes("Failed to handle GET") && text.includes("nodebox.codesandbox.io")) return "infra-fatal";
  if (text.includes("net::ERR_FAILED") && text.includes("nodebox.codesandbox.io")) return "infra-fatal";
  if (text.includes("__csb_sw") && /timeout|BroadcastChannel|ReadableStream|Failed to handle/i.test(text)) {
    return "infra-fatal";
  }

  return "app";
}

/** @deprecated Prefer classifySandpackConsoleEntry; kept for existing imports/tests. */
export function isSandpackInfrastructureNoise(entry: PreviewConsoleEntry): boolean {
  const kind = classifySandpackConsoleEntry(entry);
  return kind === "noise" || kind === "infra-fatal";
}

function formatConsoleValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack ?? ""}`;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
