import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import {
  SandpackConsole,
  SandpackLayout,
  SandpackPreview,
} from "@codesandbox/sandpack-react";
import { hasBrowserPreviewEntry } from "@/domain/project";
import { binaryAssetDataUrl, isBinaryAsset } from "@/infrastructure/project/read-project-archive";
import type { PersistedConversation } from "@/infrastructure/persistence";
import type { PreviewElementPromptRequest, PreviewElementSelection, PreviewRevisionState } from "@/application/preview";
import {
  enrichPreviewFilesForTemplate,
  findPackageJsonError,
  PreviewErrorCard,
  resolveLocalPreviewEntry,
  resolvePreviewTemplate,
  supportsLocalPreview,
  SandpackErrorBoundary,
  SandpackRuntime,
} from "@/infrastructure/preview";
import { useApplication } from "../runtime";
import { useResolvedTheme } from "../theme/ThemeProvider";
import { Icon } from "../icons";
import { useT } from "../i18n";

// Lazy-loaded so preview-first sessions don't pay for CodeMirror until the user
// opens the code pane. The editor is owned by the app rather than Sandpack so
// CSS/JS/TS files stay editable across templates.
const CodeMirrorEditor = lazy(() =>
  import("./CodeMirrorEditor").then((module) => ({ default: module.CodeMirrorEditor })),
);

const LocalPreview = lazy(() =>
  import("@/infrastructure/preview/LocalPreview").then((module) => ({ default: module.LocalPreview })),
);

type Device = "desktop" | "tablet" | "mobile";
type FileTreeNode = {
  readonly name: string;
  readonly path: string;
  readonly type: "file" | "directory";
  readonly children: readonly FileTreeNode[];
};

function DeviceViewport({ device, children }: { readonly device: Device; readonly children: ReactNode }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [hostSize, setHostSize] = useState({ width: 0, height: 0 });
  const virtualWidth = device === "desktop" ? 1280 : device === "tablet" ? 768 : 390;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setHostSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const scale = hostSize.width > 0 && hostSize.height > 0
    ? Math.min(1, hostSize.width / virtualWidth)
    : 1;
  const stageStyle: CSSProperties = {
    width: virtualWidth,
    height: hostSize.height > 0 ? hostSize.height / scale : "100%",
    transform: `scale(${scale})`,
  };

  return (
    <div ref={hostRef} className="ob-device-viewport" data-device={device}>
      <div className="ob-device-stage" style={stageStyle}>
        {children}
      </div>
    </div>
  );
}

export function WorkspacePanel({
  active,
  conversation,
  onElementSelected,
  onElementPrompt,
  initialMode = "preview",
  toolsOnly = false,
  initialShowConsole = false,
  onConsoleVisibilityChange,
}: {
  readonly active: boolean;
  readonly conversation: PersistedConversation;
  readonly initialMode?: "preview" | "code";
  readonly toolsOnly?: boolean;
  readonly initialShowConsole?: boolean;
  readonly onConsoleVisibilityChange?: (visible: boolean) => void;
  readonly onElementSelected?: (selection: PreviewElementSelection) => void;
  readonly onElementPrompt?: (request: PreviewElementPromptRequest) => void;
}) {
  const { runtime, services, preview: sessionPreview } = useApplication();
  const t = useT();
  const theme = useResolvedTheme();
  const [mode, setMode] = useState<"preview" | "code">(initialMode);
  const [editorOpened, setEditorOpened] = useState(false);
  const openCode = () => {
    setEditorOpened(true);
    setMode("code");
  };
  useEffect(() => {
    setMode(initialMode);
    if (initialMode === "code") setEditorOpened(true);
  }, [initialMode]);
  const [device, setDevice] = useState<Device>("desktop");
  const [showConsole, setShowConsole] = useState(initialShowConsole);
  useEffect(() => { setShowConsole(initialShowConsole); }, [initialShowConsole]);
  const [selectMode, setSelectMode] = useState(false);
  const [activeFile, setActiveFile] = useState(firstFile(conversation));
  const [expandedFolders, setExpandedFolders] = useState<ReadonlySet<string>>(() => new Set(["src"]));
  const [createTarget, setCreateTarget] = useState<{ readonly type: "file" | "directory"; readonly parent: string } | null>(null);
  const [createName, setCreateName] = useState("");
  const [previewState, setPreviewState] = useState<PreviewRevisionState | null>(null);
  const [unsupportedLocalProject, setUnsupportedLocalProject] = useState<string | null>(null);
  // Preview is a local project capability; keep its coordinator available even when AI services are not configured.
  const preview = sessionPreview;
  const conversationId = conversation.conversation.id;
  const agent = services?.agent;
  const subscribeToAgentActivity = useCallback(
    (listener: () => void) => agent?.subscribeActivity(listener) ?? (() => {}),
    [agent],
  );
  const getAgentActivity = useCallback(() => agent?.isRunning(conversationId) ?? false, [agent, conversationId]);
  const agentWriting = useSyncExternalStore(subscribeToAgentActivity, getAgentActivity);
  const revision = conversation.project.revision;
  const hasPreviewEntry = hasBrowserPreviewEntry(conversation.project.files);
  const currentPreviewState = previewState?.revision === revision ? previewState : null;
  const previewStatus = currentPreviewState?.status;
  const retryPreview = useCallback(() => {
    preview?.request({ conversationId, revision, reason: "manual-refresh", restart: true });
  }, [conversationId, preview, revision]);
  const elementPromptLabels = useMemo(
    () => ({
      dialogLabel: t.workspace.elementPromptDialog,
      placeholder: t.workspace.elementPromptPlaceholder,
      submit: t.workspace.elementPromptSubmit,
      cancel: t.workspace.elementPromptCancel,
    }),
    [
      t.workspace.elementPromptCancel,
      t.workspace.elementPromptDialog,
      t.workspace.elementPromptPlaceholder,
      t.workspace.elementPromptSubmit,
    ],
  );

  const files = useMemo(() => buildPreviewFileMap(conversation.project.files), [conversation.project.files]);
  const previewTemplate = useMemo(
    () => resolvePreviewTemplate(files, conversation.conversation.template),
    [conversation.conversation.template, files],
  );
  const previewFiles = useMemo(
    () => enrichPreviewFilesForTemplate(files, previewTemplate),
    [files, previewTemplate],
  );
  const localPreviewEntry = resolveLocalPreviewEntry(files);
  const localProjectKey = JSON.stringify([
    localPreviewEntry,
    localPreviewEntry ? files[localPreviewEntry]?.code : undefined,
    files["/index.html"]?.code,
    files["/package.json"]?.code,
  ]);
  const useLocalPreview = supportsLocalPreview(files, previewTemplate) &&
    unsupportedLocalProject !== localProjectKey;
  const useSandpackPreview = useCallback(() => {
    setUnsupportedLocalProject(localProjectKey);
  }, [localProjectKey]);
  const handleElementSelected = useCallback((selection: PreviewElementSelection) => {
    setSelectMode(false);
    onElementSelected?.(selection);
  }, [onElementSelected]);
  const handleElementPrompt = useCallback((request: PreviewElementPromptRequest) => {
    setSelectMode(false);
    onElementPrompt?.(request);
  }, [onElementPrompt]);
  // A malformed package.json would crash Sandpack's provider at render time
  // (JSON.parse in addPackageJSONIfNeeded). Detect it up front so we never
  // mount the crashing provider — isolating the failure to this session.
  const packageError = useMemo(
    () => findPackageJsonError(conversation.project.files),
    [conversation.project.files],
  );
  const previewBlocked = !hasPreviewEntry || Boolean(packageError);
  const previewLoading = active && mode === "preview" && (agentWriting
    ? previewBlocked || previewStatus !== "ready"
    : !previewBlocked && previewStatus !== "ready" && previewStatus !== "failed");
  const updateFile = useCallback(
    (path: string, content: string) => {
      void runtime.session.applyProjectOperations(conversation.conversation.id, [
        { type: "write-file", path, content },
      ]).then((result) => {
        if (!result.ok) {
          window.alert(`Could not save ${path}. The editor still contains your changes, but they are not saved: ${result.error.message}`);
        }
      }).catch((error: unknown) => {
        window.alert(`Could not save ${path}. The editor still contains your changes, but they are not saved: ${error instanceof Error ? error.message : String(error)}`);
      });
    },
    [conversation.conversation.id, runtime.session],
  );
  const createProjectPath = useCallback(
    (type: "file" | "directory", parent: string, name: string) => {
      const trimmed = name.trim().replace(/^\/+|\/+$/g, "");
      if (!trimmed) return;
      const path = parent ? `${parent}/${trimmed}` : trimmed;
      const operation = type === "file"
        ? { type: "write-file" as const, path, content: defaultFileContent(path) }
        : { type: "create-directory" as const, path };
      void runtime.session.applyProjectOperations(conversation.conversation.id, [operation]).then((result) => {
        if (!result.ok) {
          window.alert(`Could not create ${path}: ${result.error.message}`);
          return;
        }
        if (type === "file") setActiveFile(path);
        if (type === "directory") {
          setExpandedFolders((current) => new Set(current).add(path));
        }
      }).catch((error: unknown) => {
        window.alert(`Could not create ${path}: ${error instanceof Error ? error.message : String(error)}`);
      });
    },
    [conversation.conversation.id, runtime.session],
  );
  const deleteProjectPath = useCallback(
    (path: string) => {
      if (!window.confirm(t.workspace.deletePathConfirm)) return;
      void runtime.session.applyProjectOperations(conversation.conversation.id, [
        { type: "delete", path },
      ]).then((result) => {
        if (!result.ok) window.alert(`Could not delete ${path}: ${result.error.message}`);
      }).catch((error: unknown) => {
        window.alert(`Could not delete ${path}: ${error instanceof Error ? error.message : String(error)}`);
      });
    },
    [conversation.conversation.id, runtime.session, t.workspace.deletePathConfirm],
  );
  const submitCreate = useCallback(() => {
    if (!createTarget) return;
    createProjectPath(createTarget.type, createTarget.parent, createName);
    setCreateTarget(null);
    setCreateName("");
  }, [createName, createProjectPath, createTarget]);
  const cancelCreate = useCallback(() => {
    setCreateTarget(null);
    setCreateName("");
  }, []);

  useEffect(() => {
    if (conversation.project.files[activeFile as keyof typeof conversation.project.files] !== undefined) return;
    setActiveFile(firstFile(conversation));
  }, [activeFile, conversation]);

  useEffect(() => {
    setExpandedFolders((current) => {
      const next = new Set(current);
      for (const path of Object.keys(conversation.project.files)) {
        const parts = path.split("/");
        let prefix = "";
        for (let index = 0; index < parts.length - 1; index += 1) {
          prefix = prefix ? `${prefix}/${parts[index]}` : parts[index];
          next.add(prefix);
        }
      }
      return next;
    });
  }, [conversation.project.files]);

  useEffect(() => {
    if (!preview) {
      setPreviewState(null);
      return;
    }
    setPreviewState(preview.state({ conversationId, revision }));
    return preview.subscribeState((state) => {
      if (state.conversationId === conversationId && state.revision === revision) setPreviewState(state);
    });
  }, [conversationId, preview, revision]);

  useEffect(() => {
    setSelectMode(false);
  }, [revision]);

  // Open the editor for a broken package.json once the assistant is done editing.
  useEffect(() => {
    if (!agentWriting && packageError) openCode();
  }, [agentWriting, packageError]);

  // When package.json is broken we don't mount SandpackRuntime, so its normal
  // request/markFailed flow never runs. Register the revision and mark it
  // failed ourselves so the preview status (and any agent waiting on it)
  // resolves to a clear failure instead of hanging.
  useEffect(() => {
    if (!active || !preview || !packageError) return;
    preview.request({ conversationId, revision, reason: "files-changed", restart: false });
    preview.markFailed({ conversationId, revision }, packageError);
  }, [active, conversationId, packageError, preview, revision]);

  // Project preview and file editing are local operations; neither should require AI credentials.
  const fileTree = (
    <FileTree
      files={conversation.project.files}
      directories={conversation.project.directories}
      activeFile={activeFile}
      expandedFolders={expandedFolders}
      createTarget={createTarget}
      createName={createName}
      onCreateNameChange={setCreateName}
      onSubmitCreate={submitCreate}
      onCancelCreate={cancelCreate}
      onToggleFolder={(path) => {
        setExpandedFolders((current) => {
          const next = new Set(current);
          next.has(path) ? next.delete(path) : next.add(path);
          return next;
        });
      }}
      onSelectFile={setActiveFile}
      onStartCreate={(type, parent) => {
        setExpandedFolders((current) => parent ? new Set(current).add(parent) : current);
        setCreateTarget({ type, parent });
        setCreateName("");
      }}
      onDeletePath={deleteProjectPath}
      labels={t.workspace}
    />
  );
  const consoleEntries = currentPreviewState?.logs.filter(
    (entry) => useLocalPreview || entry.method === "error" || entry.method === "warn",
  ) ?? [];
  const previewError = currentPreviewState?.status === "failed" ? currentPreviewState.error : null;
  const renderPreviewProgress = () => (
    <div className="ob-preview-loading" role="status" aria-live="polite">
      <div className="ob-preview-loading-card">
        <span className="ob-preview-loading-cube" />
        <strong>{agentWriting ? t.workspace.updatingPreview : t.workspace.loadingPreview}</strong>
        <small>{agentWriting ? t.workspace.updatingPreviewHint : t.workspace.loadingPreviewHint}</small>
      </div>
    </div>
  );
  const renderPreview = (surface: ReactNode, consoleSurface?: ReactNode) => (
    <div className={showConsole ? "ob-preview-runtime is-console-open" : "ob-preview-runtime"}>
      <div className="ob-preview-main">{surface}</div>
      <div className={showConsole ? "ob-preview-console is-open" : "ob-preview-console"} aria-hidden={!showConsole}>
        {previewError ? <pre className="ob-preview-console-error">{previewError}</pre> : null}
        {consoleEntries.map((entry) => (
          <pre key={entry.id} className={`ob-preview-console-${entry.method}`}>
            {entry.data.map(formatPreviewConsoleValue).join(" ")}
          </pre>
        ))}
        {consoleSurface}
      </div>
    </div>
  );
  const frameEvents = {
    conversationId,
    revision,
    coordinator: preview!,
    selectMode: active && mode === "preview" && selectMode,
    elementPromptLabels,
    onElementSelected: handleElementSelected,
    onElementPrompt: handleElementPrompt,
  };
  return (
    <div className="ob-workspace">
      {!toolsOnly ? <header className="ob-workspace-toolbar">
        <div className="ob-segmented">
          <button className={mode === "preview" ? "is-active" : ""} onClick={() => setMode("preview")}>
            <Icon name="eye" size={15} />{t.workspace.preview}
          </button>
          <button className={mode === "code" ? "is-active" : ""} onClick={openCode}>
            <Icon name="code" size={15} />{t.workspace.code}
          </button>
        </div>
        <div className="ob-workspace-toolbar-actions">
          {mode === "preview" && hasPreviewEntry ? (
            <div className="ob-segmented" role="group" aria-label={t.workspace.deviceControls}>
              <button className={device === "desktop" ? "is-active" : ""} onClick={() => setDevice("desktop")} aria-label={t.workspace.desktop} title={t.workspace.desktop}>
                <Icon name="monitor" size={15} />
              </button>
              <button className={device === "tablet" ? "is-active" : ""} onClick={() => setDevice("tablet")} aria-label={t.workspace.tablet} title={t.workspace.tablet}>
                <Icon name="tablet" size={15} />
              </button>
              <button className={device === "mobile" ? "is-active" : ""} onClick={() => setDevice("mobile")} aria-label={t.workspace.mobile} title={t.workspace.mobile}>
                <Icon name="smartphone" size={15} />
              </button>
            </div>
          ) : null}
          <div className="ob-segmented" role="group" aria-label={t.workspace.outputControls}>
            {mode === "preview" && hasPreviewEntry ? (
              <>
                <button
                  className={selectMode ? "is-icon is-active" : "is-icon"}
                  onClick={() => {
                    setMode("preview");
                    setSelectMode((value) => !value);
                  }}
                  aria-label={selectMode ? t.workspace.cancelSelectElement : t.workspace.selectElement}
                  title={selectMode ? t.workspace.cancelSelectElement : t.workspace.selectElement}
                >
                  <Icon name="crosshair" size={15} />
                </button>
                <button className="is-icon" onClick={retryPreview} aria-label={t.workspace.retry} title={t.workspace.retry}>
                  <Icon name="refresh" size={15} />
                </button>
                <button className={showConsole ? "is-icon is-active" : "is-icon"} onClick={() => setShowConsole((value) => { const next = !value; onConsoleVisibilityChange?.(next); return next; })} aria-label={showConsole ? t.workspace.hideConsole : t.workspace.showConsole} title={showConsole ? t.workspace.hideConsole : t.workspace.showConsole}>
                  <Icon name="terminal" size={15} />
                </button>
              </>
            ) : null}
            {services ? (
              <button className="is-icon" onClick={() => void services.projectArchive.download({ title: conversation.conversation.title, files: conversation.project.files })} aria-label={t.workspace.download} title={t.workspace.download}>
                <Icon name="download" size={15} />
              </button>
            ) : null}
          </div>
        </div>
      </header> : null}
      <div className="ob-workspace-content">
        <div className={`ob-workspace-pane ${!toolsOnly && mode === "preview" ? "" : "is-hidden"}`} aria-hidden={mode !== "preview"}>
          <div className={`ob-preview-frame ob-device-${device}`}>
            {previewBlocked ? (
              agentWriting ? null : (
                <PreviewErrorCard
                  title={t.workspace.previewErrorTitle}
                  detail={packageError}
                  hint={packageError ? t.workspace.previewErrorHint : t.workspace.previewMissingEntry}
                />
              )
            ) : (
              <>
                {useLocalPreview ? (
                  <Suspense fallback={null}>
                    <DeviceViewport device={device}>
                      {renderPreview(
                        <LocalPreview {...frameEvents} files={files} onUnsupported={useSandpackPreview} />,
                      )}
                    </DeviceViewport>
                  </Suspense>
                ) : (
                  <SandpackErrorBoundary
                    resetKey={revision}
                    renderFallback={(error, retry) => agentWriting ? (
                      previewLoading ? null : renderPreviewProgress()
                    ) : (
                      <PreviewErrorCard
                        title={t.workspace.previewErrorTitle}
                        detail={error.message}
                        hint={t.workspace.previewFailedHint}
                        retryLabel={t.workspace.retry}
                        onRetry={retry}
                      />
                    )}
                  >
                    <SandpackRuntime
                      key={previewTemplate}
                      {...frameEvents}
                      active={active}
                      theme={theme}
                      template={previewTemplate}
                      files={previewFiles}
                      activeFile={activeFile.startsWith("/") ? activeFile : `/${activeFile}`}
                    >
                      <DeviceViewport device={device}>
                        <SandpackLayout>
                          {renderPreview(
                            <SandpackPreview
                              showNavigator
                              showOpenInCodeSandbox={false}
                              showSandpackErrorOverlay={!agentWriting}
                            />,
                            <SandpackConsole showSyntaxError />,
                          )}
                        </SandpackLayout>
                      </DeviceViewport>
                    </SandpackRuntime>
                  </SandpackErrorBoundary>
                )}
                {previewError && !agentWriting && !showConsole ? (
                  <div className="ob-preview-failure">
                    <PreviewErrorCard
                      title={t.workspace.previewErrorTitle}
                      detail={previewError}
                      hint={t.workspace.previewFailedHint}
                      retryLabel={t.workspace.retry}
                      onRetry={retryPreview}
                    />
                  </div>
                ) : null}
              </>
            )}
            {previewLoading ? renderPreviewProgress() : null}
          </div>
        </div>
        <div className={`ob-workspace-pane ${mode === "code" ? "" : "is-hidden"}`} aria-hidden={mode !== "code"}>
          <div className="ob-code-layout">
            {fileTree}
            {editorOpened ? (
              <Suspense fallback={<div className="ob-center">{t.workspace.editorLoading}</div>}>
                <CodeMirrorEditor
                  key={activeFile}
                  path={activeFile}
                  value={conversation.project.files[activeFile as keyof typeof conversation.project.files] ?? ""}
                  onDebouncedChange={updateFile}
                />
              </Suspense>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function buildPreviewFileMap(projectFiles: Readonly<Record<string, string>>) {
  const assets = Object.entries(projectFiles)
    .map(([path, content]) => ({ path: path.replace(/^\//, ""), url: binaryAssetDataUrl(content) }))
    .filter((asset): asset is { path: string; url: string } => Boolean(asset.url));
  const result: Record<string, { code: string }> = {};
  for (const [rawPath, rawCode] of Object.entries(projectFiles)) {
    if (isBinaryAsset(rawCode)) continue;
    let code = rawCode;
    for (const asset of assets) {
      const escaped = asset.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // Convert common Vite default imports before replacing ordinary URL strings.
      const importPattern = new RegExp(`import\\s+([\\w$]+)\\s+from\\s+(["'])((?:\\./|/)?${escaped})\\2\\s*;?`, "g");
      code = code.replace(importPattern, (_match, name: string) => `const ${name} = ${JSON.stringify(asset.url)};`);
      for (const variant of [asset.path, `/${asset.path}`, `./${asset.path}`]) {
        const quoted = variant.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        code = code.replace(new RegExp(`(["'])${quoted}(["'])`, "g"), (_match, quote1: string, quote2: string) => `${quote1}${asset.url}${quote2}`);
      }
    }
    const path = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
    result[path] = { code };
  }
  return result;
}

function firstFile(conversation: PersistedConversation): string {
  return Object.keys(conversation.project.files).find((path) => /(?:App|index|main)\./.test(path)) ?? Object.keys(conversation.project.files)[0] ?? "package.json";
}

function FileTree({
  files,
  directories,
  activeFile,
  expandedFolders,
  createTarget,
  createName,
  labels,
  onCreateNameChange,
  onSubmitCreate,
  onCancelCreate,
  onToggleFolder,
  onSelectFile,
  onStartCreate,
  onDeletePath,
}: {
  readonly files: Readonly<Record<string, string>>;
  readonly directories: readonly string[];
  readonly activeFile: string;
  readonly expandedFolders: ReadonlySet<string>;
  readonly createTarget: { readonly type: "file" | "directory"; readonly parent: string } | null;
  readonly createName: string;
  readonly labels: ReturnType<typeof useT>["workspace"];
  readonly onCreateNameChange: (value: string) => void;
  readonly onSubmitCreate: () => void;
  readonly onCancelCreate: () => void;
  readonly onToggleFolder: (path: string) => void;
  readonly onSelectFile: (path: string) => void;
  readonly onStartCreate: (type: "file" | "directory", parent: string) => void;
  readonly onDeletePath: (path: string) => void;
}) {
  const tree = useMemo(() => buildFileTree(files, directories), [directories, files]);
  return (
    <nav className="ob-file-tree" aria-label={labels.fileTree}>
      <div className="ob-file-tree-header">
        <span>{labels.fileTree}</span>
        <div className="ob-file-tree-actions">
          <button type="button" onClick={() => onStartCreate("file", "")} title={labels.newFile} aria-label={labels.newFile}>
            <Icon name="filePlus" size={14} />
          </button>
          <button type="button" onClick={() => onStartCreate("directory", "")} title={labels.newFolder} aria-label={labels.newFolder}>
            <Icon name="folderPlus" size={14} />
          </button>
        </div>
      </div>
      {createTarget?.parent === "" ? (
        <CreateRow
          type={createTarget.type}
          value={createName}
          level={0}
          labels={labels}
          onChange={onCreateNameChange}
          onSubmit={onSubmitCreate}
          onCancel={onCancelCreate}
        />
      ) : null}
      <div className="ob-file-tree-list">
        {tree.map((node) => (
          <FileTreeNodeView
            key={`${node.type}:${node.path}`}
            node={node}
            level={0}
            activeFile={activeFile}
            expandedFolders={expandedFolders}
            createTarget={createTarget}
            createName={createName}
            labels={labels}
            onCreateNameChange={onCreateNameChange}
            onSubmitCreate={onSubmitCreate}
            onCancelCreate={onCancelCreate}
            onToggleFolder={onToggleFolder}
            onSelectFile={onSelectFile}
            onStartCreate={onStartCreate}
            onDeletePath={onDeletePath}
          />
        ))}
      </div>
    </nav>
  );
}

function FileTreeNodeView({
  node,
  level,
  activeFile,
  expandedFolders,
  createTarget,
  createName,
  labels,
  onCreateNameChange,
  onSubmitCreate,
  onCancelCreate,
  onToggleFolder,
  onSelectFile,
  onStartCreate,
  onDeletePath,
}: {
  readonly node: FileTreeNode;
  readonly level: number;
  readonly activeFile: string;
  readonly expandedFolders: ReadonlySet<string>;
  readonly createTarget: { readonly type: "file" | "directory"; readonly parent: string } | null;
  readonly createName: string;
  readonly labels: ReturnType<typeof useT>["workspace"];
  readonly onCreateNameChange: (value: string) => void;
  readonly onSubmitCreate: () => void;
  readonly onCancelCreate: () => void;
  readonly onToggleFolder: (path: string) => void;
  readonly onSelectFile: (path: string) => void;
  readonly onStartCreate: (type: "file" | "directory", parent: string) => void;
  readonly onDeletePath: (path: string) => void;
}) {
  const expanded = expandedFolders.has(node.path);
  const creatingHere = createTarget?.parent === node.path;
  if (node.type === "directory") {
    return (
      <div>
        <div className="ob-file-tree-row is-directory" style={{ "--level": level } as CSSProperties}>
          <button type="button" className="ob-file-tree-main" onClick={() => onToggleFolder(node.path)} title={node.path}>
            <Icon name={expanded ? "chevronDown" : "chevronRight"} size={13} />
            <Icon name="folder" size={14} />
            <span>{node.name}</span>
          </button>
          <div className="ob-file-tree-row-actions">
            <button type="button" onClick={() => onStartCreate("file", node.path)} title={labels.newFile} aria-label={labels.newFile}>
              <Icon name="filePlus" size={13} />
            </button>
            <button type="button" onClick={() => onStartCreate("directory", node.path)} title={labels.newFolder} aria-label={labels.newFolder}>
              <Icon name="folderPlus" size={13} />
            </button>
            <button type="button" onClick={() => onDeletePath(node.path)} title={labels.deletePath} aria-label={labels.deletePath}>
              <Icon name="trash" size={13} />
            </button>
          </div>
        </div>
        {expanded ? (
          <>
            {creatingHere ? (
              <CreateRow
                type={createTarget.type}
                value={createName}
                level={level + 1}
                labels={labels}
                onChange={onCreateNameChange}
                onSubmit={onSubmitCreate}
                onCancel={onCancelCreate}
              />
            ) : null}
            {node.children.map((child) => (
              <FileTreeNodeView
                key={`${child.type}:${child.path}`}
                node={child}
                level={level + 1}
                activeFile={activeFile}
                expandedFolders={expandedFolders}
                createTarget={createTarget}
                createName={createName}
                labels={labels}
                onCreateNameChange={onCreateNameChange}
                onSubmitCreate={onSubmitCreate}
                onCancelCreate={onCancelCreate}
                onToggleFolder={onToggleFolder}
                onSelectFile={onSelectFile}
                onStartCreate={onStartCreate}
                onDeletePath={onDeletePath}
              />
            ))}
          </>
        ) : null}
      </div>
    );
  }
  return (
    <div className={activeFile === node.path ? "ob-file-tree-row is-active" : "ob-file-tree-row"} style={{ "--level": level } as CSSProperties}>
      <button type="button" className="ob-file-tree-main" onClick={() => onSelectFile(node.path)} title={node.path}>
        <span className="ob-file-tree-spacer" />
        <Icon name="file" size={14} />
        <span>{node.name}</span>
      </button>
      <div className="ob-file-tree-row-actions">
        <button type="button" onClick={() => onDeletePath(node.path)} title={labels.deletePath} aria-label={labels.deletePath}>
          <Icon name="trash" size={13} />
        </button>
      </div>
    </div>
  );
}

function CreateRow({
  type,
  value,
  level,
  labels,
  onChange,
  onSubmit,
  onCancel,
}: {
  readonly type: "file" | "directory";
  readonly value: string;
  readonly level: number;
  readonly labels: ReturnType<typeof useT>["workspace"];
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  return (
    <div className="ob-file-tree-row is-creating" style={{ "--level": level } as CSSProperties}>
      <span className="ob-file-tree-main">
        <span className="ob-file-tree-spacer" />
        <Icon name={type === "file" ? "file" : "folder"} size={14} />
        <input
          ref={inputRef}
          value={value}
          placeholder={type === "file" ? labels.newFilePlaceholder : labels.newFolderPlaceholder}
          onChange={(event) => onChange(event.currentTarget.value)}
          onBlur={onCancel}
          onKeyDown={(event) => {
            if (event.key === "Enter") onSubmit();
            if (event.key === "Escape") onCancel();
          }}
        />
      </span>
      <div className="ob-file-tree-row-actions">
        <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={onSubmit} title={labels.confirmCreate} aria-label={labels.confirmCreate}>
          <Icon name="check" size={13} />
        </button>
        <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={onCancel} title={labels.cancelCreate} aria-label={labels.cancelCreate}>
          <Icon name="close" size={13} />
        </button>
      </div>
    </div>
  );
}

function buildFileTree(
  files: Readonly<Record<string, string>>,
  directories: readonly string[],
): readonly FileTreeNode[] {
  const root: FileTreeNode[] = [];
  const folderMap = new Map<string, FileTreeNode>();
  const ensureFolder = (path: string): FileTreeNode => {
    const existing = folderMap.get(path);
    if (existing) return existing;
    const parent = parentDirectory(path);
    const folder: FileTreeNode = { name: baseName(path), path, type: "directory", children: [] };
    folderMap.set(path, folder);
    const level = parent ? ensureFolder(parent).children as FileTreeNode[] : root;
    level.push(folder);
    return folder;
  };

  for (const directory of directories.map(normalizePath).filter(Boolean).sort()) {
    ensureFolder(directory);
  }
  for (const path of Object.keys(files).map(normalizePath).filter(Boolean).sort()) {
    const parent = parentDirectory(path);
    const level = parent ? ensureFolder(parent).children as FileTreeNode[] : root;
    level.push({ name: baseName(path), path, type: "file", children: [] });
  }
  sortFileTree(root);
  return root;
}

function sortFileTree(nodes: FileTreeNode[]): void {
  nodes.sort((left, right) => {
    if (left.type !== right.type) return left.type === "directory" ? -1 : 1;
    return left.name.localeCompare(right.name);
  });
  for (const node of nodes) sortFileTree(node.children as FileTreeNode[]);
}

function normalizePath(path: string): string {
  return path.trim().replace(/^\/+|\/+$/g, "");
}

function parentDirectory(path: string): string {
  const index = path.lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function defaultFileContent(path: string): string {
  if (/\.json$/i.test(path)) return "{}\n";
  if (/\.html?$/i.test(path)) return "<!doctype html>\n<html>\n  <head></head>\n  <body></body>\n</html>\n";
  return "";
}

function formatPreviewConsoleValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
