import { useEffect, useMemo, useRef, useState } from "react";
import type { PreviewCoordinator, PreviewElementPromptRequest, PreviewElementSelection } from "@/application/preview";
import { resolveLocalPreviewEntry } from "./detect-preview-template";
import { buildLocalPreviewDocument, LocalPreviewUnavailableError, LocalPreviewUnsupportedError } from "./local-preview-document";
import { instrumentPreviewSources, type RuntimeFiles } from "./source-instrumentation";
import { instrumentPreviewDocument, usePreviewFrameEvents, type PreviewElementPromptLabels } from "./preview-document";
import { canCommitPreviewDocument, PREVIEW_FILE_SYNC_DELAY_MS, PREVIEW_READY_TIMEOUT_MS } from "./preview-stability";

export function LocalPreview({
  conversationId,
  revision,
  coordinator,
  files,
  selectMode,
  elementPromptLabels,
  onElementSelected,
  onElementPrompt,
  onUnsupported,
}: {
  readonly conversationId: string;
  readonly revision: number;
  readonly coordinator: PreviewCoordinator;
  readonly files: RuntimeFiles;
  readonly selectMode: boolean;
  readonly elementPromptLabels: PreviewElementPromptLabels;
  readonly onElementSelected: (selection: PreviewElementSelection) => void;
  readonly onElementPrompt: (request: PreviewElementPromptRequest) => void;
  readonly onUnsupported: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [document, setDocument] = useState<{ revision: number; attempt: number; html: string } | null>(null);
  const instrumented = useMemo(() => instrumentPreviewSources(files), [files]);

  useEffect(() => coordinator.subscribeCommands((command) => {
    if (command.conversationId === conversationId && command.revision === revision &&
        command.reason === "manual-refresh" && command.restart) {
      setAttempt((previous) => previous + 1);
    }
  }), [conversationId, coordinator, revision]);

  useEffect(() => {
    const target = { conversationId, revision };
    const status = coordinator.state(target)?.status;
    coordinator.request({
      ...target,
      reason: "files-changed",
      restart: status === "ready" || status === "failed",
    });
    let cancelled = false;
    const build = async () => {
      coordinator.markCompiling(target);
      try {
        const entryPath = resolveLocalPreviewEntry(instrumented.files);
        const entry = entryPath ? instrumented.files[entryPath] : undefined;
        if (!entryPath || !entry) {
          onUnsupported();
          return;
        }
        const html = await buildLocalPreviewDocument(instrumented.files, entry.code, entryPath);
        if (cancelled || !canCommitPreviewDocument(coordinator.state(target)?.status)) return;
        setDocument({
          revision,
          attempt,
          html: instrumentPreviewDocument(html, revision, elementPromptLabels, true),
        });
      } catch (error) {
        if (cancelled) return;
        if (error instanceof LocalPreviewUnsupportedError) {
          onUnsupported();
        } else {
          coordinator.markFailed(
            target,
            error instanceof Error ? error.message : String(error),
            error instanceof LocalPreviewUnavailableError ? "unavailable" : "compile-failed",
          );
        }
      }
    };
    const syncTimer = window.setTimeout(() => void build(), PREVIEW_FILE_SYNC_DELAY_MS);
    const deadline = window.setTimeout(() => {
      const status = coordinator.state(target)?.status;
      if (status === "queued" || status === "compiling") {
        coordinator.markFailed(target, "The browser did not finish loading the preview.", "unavailable");
      }
    }, PREVIEW_READY_TIMEOUT_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(syncTimer);
      window.clearTimeout(deadline);
    };
  }, [attempt, conversationId, coordinator, elementPromptLabels, instrumented, onUnsupported, revision]);

  usePreviewFrameEvents({
    hostRef,
    conversationId,
    revision,
    coordinator,
    enabled: document?.revision === revision && document.attempt === attempt,
    selectMode,
    sources: instrumented.sources,
    onElementSelected,
    onElementPrompt,
  });

  return (
    <div className="ob-local-preview" ref={hostRef}>
      <iframe
        key={document?.attempt}
        title="Web preview"
        sandbox="allow-scripts allow-forms allow-modals allow-downloads"
        srcDoc={document?.html}
      />
    </div>
  );
}
