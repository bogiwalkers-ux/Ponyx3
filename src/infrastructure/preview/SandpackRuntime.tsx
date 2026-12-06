import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  SandpackProvider,
  type SandpackPredefinedTemplate,
  type SandpackThemeProp,
} from "@codesandbox/sandpack-react";
import type { PreviewCoordinator, PreviewElementPromptRequest, PreviewElementSelection } from "@/application/preview";
import { SandpackBridge, classifySandpackConsoleEntry } from "./SandpackBridge";
import { instrumentPreviewSources, type RuntimeFiles } from "./source-instrumentation";
import { injectReactErrorBoundary } from "./preview-error-instrumentation";
import {
  fingerprintPreviewFiles,
  infraRetryDelayMs,
  PREVIEW_INFRASTRUCTURE_FAILURE_MESSAGE,
  PREVIEW_INFRASTRUCTURE_RETRYING_MESSAGE,
  PREVIEW_FILE_SYNC_DELAY_MS,
  PREVIEW_READY_TIMEOUT_MS,
  shouldRetryPreviewStartup,
} from "./preview-stability";

import { DEFAULT_ELEMENT_PROMPT_LABELS, instrumentPreviewDocument, usePreviewFrameEvents, type PreviewElementPromptLabels } from "./preview-document";

const VITE_SETUP = { entry: "/index.html" };

export function SandpackRuntime({
  conversationId,
  revision,
  active,
  theme,
  template,
  files,
  activeFile,
  coordinator,
  selectMode = false,
  elementPromptLabels = DEFAULT_ELEMENT_PROMPT_LABELS,
  onElementSelected,
  onElementPrompt,
  children,
}: {
  readonly conversationId: string;
  readonly revision: number;
  readonly active: boolean;
  readonly theme: SandpackThemeProp;
  readonly template: SandpackPredefinedTemplate;
  readonly files: Record<string, { readonly code: string }>;
  readonly activeFile: string;
  readonly coordinator: PreviewCoordinator;
  readonly selectMode?: boolean;
  readonly elementPromptLabels?: PreviewElementPromptLabels;
  readonly onElementSelected?: (selection: PreviewElementSelection) => void;
  readonly onElementPrompt?: (request: PreviewElementPromptRequest) => void;
  readonly children: ReactNode;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const infraRetryAttempt = useRef(0);
  const infraRetryTimer = useRef<number | undefined>(undefined);
  const silentRetryRevision = useRef<number | null>(null);
  const filesFingerprint = useMemo(() => fingerprintPreviewFiles(files), [files]);
  const instrumented = useMemo(
    () => instrumentPreviewSources(files),
    // Keep instrumentation stable across equivalent file maps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filesFingerprint],
  );
  const elementPromptLabelsKey = [
    elementPromptLabels.dialogLabel,
    elementPromptLabels.placeholder,
    elementPromptLabels.submit,
    elementPromptLabels.cancel,
  ].join("\u0000");
  const latest = useMemo(() => ({
    revision,
    files: injectPreviewScripts(injectReactErrorBoundary(instrumented.files), revision, elementPromptLabels),
  }), [elementPromptLabelsKey, instrumented.files, revision]);
  const [submitted, setSubmitted] = useState(latest);
  const [generation, setGeneration] = useState(0);
  const [bootStatus, setBootStatus] = useState<"starting" | "ready" | "failed">("starting");
  const latestRef = useRef(latest);
  latestRef.current = latest;

  const restart = useCallback(() => {
    setBootStatus("starting");
    setSubmitted(latestRef.current);
    setGeneration((value) => value + 1);
  }, []);

  useEffect(() => {
    const target = { conversationId, revision };
    const status = coordinator.state(target)?.status;
    coordinator.request({
      ...target,
      reason: "files-changed",
      restart: status === "ready" || status === "failed",
    });
    infraRetryAttempt.current = 0;
    return () => {
      window.clearTimeout(infraRetryTimer.current);
      infraRetryTimer.current = undefined;
    };
  }, [conversationId, coordinator, revision]);

  useEffect(() => coordinator.subscribeCommands((command) => {
    if (command.conversationId !== conversationId || command.reason !== "manual-refresh") return;
    if (command.revision === latestRef.current.revision && command.restart) restart();
  }), [conversationId, coordinator, restart]);

  useEffect(() => {
    if (latest === submitted || bootStatus === "starting") return;
    const timer = window.setTimeout(() => {
      if (bootStatus === "failed" || requiresNewRuntime(submitted.files, latest.files)) {
        restart();
      } else {
        setSubmitted(latest);
      }
    }, PREVIEW_FILE_SYNC_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [bootStatus, latest, restart, submitted]);

  useEffect(() => {
    const target = { conversationId, revision };
    const timer = window.setTimeout(() => {
      const status = coordinator.state(target)?.status;
      if (status === "ready" || status === "failed") return;
      if (shouldRetryPreviewStartup(revision, silentRetryRevision.current)) {
        silentRetryRevision.current = revision;
        coordinator.recordConsole(target, [{
          id: `preview-startup-retry-${revision}`,
          method: "warn",
          data: ["Preview did not acknowledge readiness within the startup window; restarting the Sandpack runtime once."],
        }]);
        restart();
        return;
      }

      const frame = hostRef.current?.querySelector("iframe");
      const recentLogs = (coordinator.state(target)?.logs ?? [])
        .slice(-8)
        .map((entry) => {
          const detail = entry.data.map(formatUnknown).join(" ");
          return `[${entry.method}] ${detail}`;
        })
        .join("\n");
      const diagnostic = [
        "Preview startup timed out after one automatic runtime restart.",
        `Runtime boot status: ${bootStatus}`,
        `Runtime generation: ${generation}`,
        `Preview iframe found: ${Boolean(frame)}`,
        `Preview iframe title: ${frame?.getAttribute("title") ?? "(none)"}`,
        `Preview iframe src: ${frame?.getAttribute("src") ?? "(not assigned)"}`,
        `Preview iframe sandbox: ${frame?.getAttribute("sandbox") ?? "(not found)"}`,
        recentLogs ? `Recent preview logs:\n${recentLogs}` : "No preview console messages were captured before timeout.",
      ].join("\n");
      coordinator.recordConsole(target, [{
        id: `preview-startup-timeout-${revision}-${generation}`,
        method: "error",
        data: [diagnostic],
      }]);
      coordinator.markFailed(target, diagnostic, "unavailable");
    }, PREVIEW_READY_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [conversationId, coordinator, generation, restart, revision]);

  const handleInfrastructureFault = useCallback(() => {
    if (infraRetryTimer.current !== undefined) return true;
    const delay = infraRetryDelayMs(infraRetryAttempt.current);
    if (delay === null) return false;
    infraRetryAttempt.current += 1;
    infraRetryTimer.current = window.setTimeout(() => {
      infraRetryTimer.current = undefined;
      coordinator.request({
        conversationId,
        revision: latestRef.current.revision,
        reason: "manual-refresh",
        restart: true,
      });
    }, delay);
    return true;
  }, [conversationId, coordinator]);

  const handleDocumentReady = useCallback(() => setBootStatus("ready"), []);
  const currentDocument = active && submitted.revision === revision;
  usePreviewFrameEvents({
    hostRef,
    conversationId,
    revision: submitted.revision,
    coordinator,
    selectMode: currentDocument && selectMode,
    sources: instrumented.sources,
    onReady: handleDocumentReady,
    onInfrastructureFault: handleInfrastructureFault,
    onElementSelected: currentDocument ? onElementSelected : undefined,
    onElementPrompt: currentDocument ? onElementPrompt : undefined,
  });

  const handleBootSettled = useCallback((failed: boolean) => {
    setBootStatus((status) => status === "starting" ? (failed ? "failed" : "ready") : status);
  }, []);

  // Host-page console/SW faults often never reach useSandpackConsole. Watch the
  // parent window for the same infrastructure failure signatures.
  useEffect(() => {
    if (!active) return undefined;
    const target = { conversationId, revision };
    let reported = false;
    const report = (raw: string) => {
      if (reported) return;
      if (classifyHostInfrastructureText(raw) !== "infra-fatal") return;
      reported = true;
      const retried = handleInfrastructureFault();
      coordinator.recordConsole(target, [{
        id: `preview-infra-failure-host-${revision}`,
        method: "error",
        data: [retried ? PREVIEW_INFRASTRUCTURE_RETRYING_MESSAGE : PREVIEW_INFRASTRUCTURE_FAILURE_MESSAGE],
      }]);
      if (!retried) {
        coordinator.markFailed(target, PREVIEW_INFRASTRUCTURE_FAILURE_MESSAGE, "unavailable");
      }
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      report(formatUnknown(event.reason));
    };
    const onError = (event: ErrorEvent) => {
      report([event.message, formatUnknown(event.error)].filter(Boolean).join("\n"));
    };
    const originalError = console.error.bind(console);
    console.error = (...args: unknown[]) => {
      originalError(...args);
      report(args.map(formatUnknown).join("\n"));
    };
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onError);
    return () => {
      console.error = originalError;
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onError);
    };
  }, [active, conversationId, coordinator, generation, handleInfrastructureFault, revision]);

  return (
    <div className="ob-sandpack-runtime-host" ref={hostRef}>
      <SandpackProvider
        key={`${conversationId}-${template}-${generation}`}
        theme={theme}
        template={template}
        files={submitted.files}
        options={{ activeFile, initMode: "immediate", recompileMode: "immediate" }}
        customSetup={template === "vite" ? VITE_SETUP : undefined}
        style={{ height: "100%" }}
      >
        <SandpackBridge
          conversationId={conversationId}
          revision={submitted.revision}
          activeFile={activeFile}
          coordinator={coordinator}
          onBootSettled={handleBootSettled}
          onInfrastructureFault={handleInfrastructureFault}
        />
        {children}
      </SandpackProvider>
    </div>
  );
}

function requiresNewRuntime(previous: RuntimeFiles, next: RuntimeFiles): boolean {
  return Object.keys(previous).some((path) => !(path in next))
    || Object.keys(next).some((path) =>
      /^\/(package\.json|vite\.config\.[cm]?[jt]s)$/.test(path) &&
      previous[path]?.code !== next[path].code
    );
}

export function injectPreviewScripts(
  files: RuntimeFiles,
  revision: number,
  elementPromptLabels: PreviewElementPromptLabels,
): RuntimeFiles {
  const entryPath = files["/index.html"] ? "/index.html" : files["/public/index.html"] ? "/public/index.html" : null;
  let changed = false;
  const sources: RuntimeFiles = {};
  let instrumentedEntry: { readonly code: string } | undefined;

  for (const [path, file] of Object.entries(files)) {
    const nextFile = /\.html?$/i.test(path)
      ? { code: instrumentPreviewDocument(file.code, revision, elementPromptLabels) }
      : file;
    if (nextFile !== file) changed = true;
    if (path === entryPath) {
      instrumentedEntry = nextFile;
    } else {
      sources[path] = nextFile;
    }
  }

  if (!changed) return files;
  // Vite reloads on an HTML write. Submit the entry document after the source files.
  return entryPath && instrumentedEntry ? { ...sources, [entryPath]: instrumentedEntry } : sources;
}

function classifyHostInfrastructureText(text: string) {
  return classifySandpackConsoleEntry({
    id: "host-infra",
    method: "error",
    data: [text],
  });
}

function formatUnknown(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack ?? ""}`;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
