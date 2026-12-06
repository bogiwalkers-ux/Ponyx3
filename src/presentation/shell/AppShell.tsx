import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { ConversationId } from "@/domain/conversation";
import type { PersistedConversation } from "@/infrastructure/persistence";
import type { PreviewElementPromptRequest, PreviewElementSelection } from "@/application/preview";
import { useApplication } from "../runtime";
import { SessionSidebar } from "../sessions/SessionSidebar";
import { ChatPanel } from "../chat/ChatPanel";
import { SettingsPanel } from "../settings/SettingsPanel";
import { Icon, type IconName } from "../icons";
import { readProjectArchive, ProjectArchiveImportError } from "@/infrastructure/project/read-project-archive";
import { BrowserProjectArchive } from "@/infrastructure/project/BrowserProjectArchive";
import { loadVirtualSelfSource } from "@/infrastructure/project/virtual-self-source";
import { LogPanel, type AppLogEntry } from "./LogPanel";

const WorkspacePanel = lazy(() =>
  import("../workspace/WorkspacePanel").then((module) => ({ default: module.WorkspacePanel })),
);
type MainTab = "build" | "chat" | "tools" | "preview" | "logs";

export function AppShell() {
  const { database, runtime, services, preview } = useApplication();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => window.matchMedia("(max-width: 900px)").matches);
  const [selectedElements, setSelectedElements] = useState<Readonly<Record<ConversationId, PreviewElementSelection | null>>>({});
  const [elementPromptRequest, setElementPromptRequest] = useState<PreviewElementPromptRequest | null>(null);
  const [tab, setTab] = useState<MainTab>("build");
  const [buildId, setBuildId] = useState<ConversationId | null>(null);
  const [chatId, setChatId] = useState<ConversationId | null>(null);
  const [virtualSelfId, setVirtualSelfId] = useState<ConversationId | null>(() => window.localStorage.getItem("ponyx3.virtualSelfConversationId") as ConversationId | null);
  const [pendingBuildIdea, setPendingBuildIdea] = useState<string | null>(null);
  const [pendingRepairId, setPendingRepairId] = useState<ConversationId | null>(null);
  const [bootstrapped, setBootstrapped] = useState(false);
  const [toolsEditorOpen, setToolsEditorOpen] = useState(false);
  const [openRuntimeConsole, setOpenRuntimeConsole] = useState(false);
  const [appLogs, setAppLogs] = useState<AppLogEntry[]>(() => { try { const saved = window.localStorage.getItem("ponyx3.logs.v1"); if (!saved) return []; const parsed: unknown = JSON.parse(saved); return Array.isArray(parsed) ? parsed as AppLogEntry[] : []; } catch { return []; } });
  const addAppLog = (entry: Omit<AppLogEntry, "id" | "time">) => setAppLogs((current) => [{ ...entry, id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, time: Date.now() }, ...current].slice(0, 500));

  useEffect(() => {
    const defer = (entry: Omit<AppLogEntry, "id" | "time">) => queueMicrotask(() => addAppLog(entry));
    const onError = (event: ErrorEvent) => addAppLog({ level: "error", source: "Application", message: event.message || "Uncaught application error", detail: event.error?.stack, file: event.filename || undefined, line: event.lineno || undefined });
    const onRejection = (event: PromiseRejectionEvent) => { const reason = event.reason; addAppLog({ level: "error", source: "Unhandled Promise", message: reason instanceof Error ? reason.message : String(reason), detail: reason instanceof Error ? reason.stack : undefined }); };
    const originalError = console.error.bind(console);
    const originalWarn = console.warn.bind(console);
    const onConsoleError = (...args: unknown[]) => { originalError(...args); defer({ level: "error", source: "Application Console", message: args.map((value) => value instanceof Error ? value.message : String(value)).join(" "), detail: args.find((value) => value instanceof Error)?.stack }); };
    const onConsoleWarn = (...args: unknown[]) => { originalWarn(...args); defer({ level: "warn", source: "Application Console", message: args.map(String).join(" ") }); };
    console.error = onConsoleError; console.warn = onConsoleWarn;
    window.addEventListener("error", onError); window.addEventListener("unhandledrejection", onRejection);
    return () => { window.removeEventListener("error", onError); window.removeEventListener("unhandledrejection", onRejection); if (console.error === onConsoleError) console.error = originalError; if (console.warn === onConsoleWarn) console.warn = originalWarn; };
  }, []);
  useEffect(() => { try { window.localStorage.setItem("ponyx3.logs.v1", JSON.stringify(appLogs.slice(0, 500))); } catch { /* storage may be unavailable */ } }, [appLogs]);
  useEffect(() => runtime.session.subscribePersistenceConflicts((message) => {
    addAppLog({
      level: "error",
      source: "Database Conflict",
      message,
      detail: "A stale tab write was rejected to prevent newer project data from being overwritten.",
    });
    window.alert(`PONYX3 mendeteksi perubahan data dari tab lain. Perubahan dari tab ini tidak disimpan agar data terbaru tidak tertimpa. Muat ulang halaman untuk mengambil data terbaru. Detail: ${message}`);
  }), [runtime.session]);
  const toolsImportInput = useRef<HTMLInputElement>(null);
  const initializationStarted = useRef(false);

  // Build and Chat have separate persisted conversations. Build owns the project
  // workspace; Chat remains a separate discussion that can hand ideas to Build.
  useEffect(() => {
    if (initializationStarted.current) return;
    initializationStarted.current = true;
    async function ensureSessions() {
      const savedBuildId = window.localStorage.getItem("ponyx3.buildConversationId") as ConversationId | null;
      const savedChatId = window.localStorage.getItem("ponyx3.chatConversationId") as ConversationId | null;
      let projectId = (savedBuildId && database.conversations[savedBuildId] ? savedBuildId : null)
        ?? buildId
        ?? (database.activeConversationId && database.conversations[database.activeConversationId]?.conversation.title !== "PONYX3 Chat" ? database.activeConversationId : null);
      if (!projectId || !database.conversations[projectId]) {
        const created = await runtime.session.createConversation({ title: "PONYX3 Build" });
        if (!created.ok) throw new Error(created.error.message);
        projectId = created.value;
      }
      setBuildId(projectId);
      const existingChat = savedChatId && database.conversations[savedChatId] ? savedChatId : chatId;
      if (existingChat && database.conversations[existingChat]) {
        setChatId(existingChat);
      } else {
        const createdChat = await runtime.session.createConversation({ title: "PONYX3 Chat" });
        if (!createdChat.ok) throw new Error(createdChat.error.message);
        setChatId(createdChat.value);
        window.localStorage.setItem("ponyx3.chatConversationId", createdChat.value);
      }
      window.localStorage.setItem("ponyx3.buildConversationId", projectId);
      const switched = await runtime.session.switchConversation(projectId);
      if (!switched.ok) throw new Error(switched.error.message);
      setBootstrapped(true);
    }
    void ensureSessions().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      addAppLog({ level: "error", source: "Application Startup", message, detail: error instanceof Error ? error.stack : undefined });
      window.alert(`PONYX3 gagal menyiapkan project karena penyimpanan berubah atau bermasalah: ${message} Muat ulang halaman untuk mengambil data terbaru.`);
    });
  // Session IDs are intentionally initialized once, then maintained by this shell.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runtime.session]);

  useEffect(() => {
    if (buildId) window.localStorage.setItem("ponyx3.buildConversationId", buildId);
  }, [buildId]);

  useEffect(() => {
    if (!bootstrapped) return;
    const target = tab === "chat" ? chatId : buildId;
    if (target && database.activeConversationId !== target) void runtime.session.switchConversation(target);
  }, [tab, chatId, buildId, bootstrapped, database.activeConversationId, runtime.session]);

  const openBuildConversation = (id: ConversationId) => {
    setBuildId(id);
    window.localStorage.setItem("ponyx3.buildConversationId", id);
    setTab("build");
  };

  // Recreate the Build/Chat session if the one in use was deleted from the sidebar.
  const recovering = useRef(false);
  useEffect(() => {
    if (!bootstrapped || recovering.current) return;
    const buildMissing = Boolean(buildId && !database.conversations[buildId]);
    const chatMissing = Boolean(chatId && !database.conversations[chatId]);
    if (!buildMissing && !chatMissing) return;
    recovering.current = true;
    void (async () => {
      try {
        if (buildMissing) {
          const next = Object.values(database.conversations)
            .map((item) => item.conversation)
            .filter((item) => item.id !== chatId && item.title !== "PONYX3 Chat" && !item.archived)
            .sort((left, right) =>
              Number(right.pinned) - Number(left.pinned) || right.updatedAt - left.updatedAt,
            )[0]?.id;
          if (next) setBuildId(next);
          else {
            const created = await runtime.session.createConversation({ title: "PONYX3 Build" });
            if (created.ok) setBuildId(created.value);
          }
        }
        if (chatMissing) {
          const created = await runtime.session.createConversation({ title: "PONYX3 Chat" });
          if (created.ok) {
            setChatId(created.value);
            window.localStorage.setItem("ponyx3.chatConversationId", created.value);
          }
        }
      } finally {
        recovering.current = false;
      }
    })();
  }, [bootstrapped, buildId, chatId, database.conversations, runtime.session]);

  const chatConversation = chatId ? database.conversations[chatId] : null;
  const buildConversation = buildId ? database.conversations[buildId] : null;
  const resetProject = async (projectId: ConversationId) => {
    if (!window.confirm("Reset project ini? Semua file project ini, seluruh riwayat Chat, dan seluruh riwayat log akan dihapus. Project lain tidak akan berubah. Tindakan ini tidak bisa dibatalkan.")) return;
    // Stop active agents before clearing persisted state so late tool writes or
    // message appends cannot repopulate a project immediately after its reset.
    await services?.agent.cancelAndWait(projectId);
    if (chatId && chatId !== projectId) await services?.agent.cancelAndWait(chatId);
    const conversationsToReset = [projectId];
    if (chatId && database.conversations[chatId] && chatId !== projectId) {
      conversationsToReset.push(chatId);
    }
    const reset = await runtime.session.resetConversations(conversationsToReset);
    if (!reset.ok) {
      window.alert(`Reset project gagal. Tidak ada data yang diubah: ${reset.error.message}`);
      return;
    }
    preview.clearConversation(projectId);
    if (chatId && chatId !== projectId) preview.clearConversation(chatId);
    setAppLogs([]);
    window.localStorage.removeItem("ponyx3.logs.v1");
    setSelectedElements((current) => ({ ...current, [projectId]: null }));
    setElementPromptRequest(null);
    setOpenRuntimeConsole(false);
    setToolsEditorOpen(false);
    if (projectId === buildId) setTab("build");
  };

  const openVirtualSelf = async () => {
    try {
      let id = virtualSelfId;
      if (!id || !database.conversations[id]) {
        const source = await loadVirtualSelfSource();
        const created = await runtime.session.createConversation({ title: "PONYX3 Virtual Self", template: "vite-react-ts", project: source });
        if (!created.ok) throw new Error(created.error.message);
        id = created.value;
        setVirtualSelfId(id);
        window.localStorage.setItem("ponyx3.virtualSelfConversationId", id);
        addAppLog({ level: "info", source: "Virtual Self", message: `Source snapshot PONYX3 berhasil disalin ke workspace terisolasi (${source.files.size} file).` });
      }
      setBuildId(id);
      window.localStorage.setItem("ponyx3.buildConversationId", id);
      setTab("build");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addAppLog({ level: "error", source: "Virtual Self", message, detail: error instanceof Error ? error.stack : undefined });
      window.alert(`Gagal menyiapkan Virtual Self: ${message}`);
    }
  };

  const restoreVirtualSelf = async () => {
    const id = virtualSelfId && database.conversations[virtualSelfId] ? virtualSelfId : null;
    if (!id) {
      await openVirtualSelf();
      return;
    }
    if (!window.confirm("Pulihkan Virtual Self ke source snapshot asli PONYX3? Semua edit di workspace Virtual Self saat ini akan diganti. Export ZIP terlebih dahulu jika ingin menyimpan perubahan.")) return;
    try {
      // Stop source-editing runs before restoring the seed so late tool writes cannot undo the rollback.
      await services?.agent.cancelAndWait(id);
      const source = await loadVirtualSelfSource();
      const restored = await runtime.session.replaceProject(id, source, "vite-react-ts", true);
      if (!restored.ok) throw new Error(restored.error.message);
      preview.clearConversation(id);
      addAppLog({ level: "info", source: "Virtual Self", message: `Workspace dipulihkan dari source snapshot asli (${source.files.size} file).` });
      setBuildId(id);
      window.localStorage.setItem("ponyx3.buildConversationId", id);
      setTab("build");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addAppLog({ level: "error", source: "Virtual Self", message, detail: error instanceof Error ? error.stack : undefined });
      window.alert(`Gagal memulihkan Virtual Self: ${message}`);
    }
  };

  const sendIdeaToBuild = async (idea: string) => {
    if (!idea.trim() || !buildId) return;
    if (!services) {
      // The user explicitly chose "Send to Build". Keep that intent while
      // Settings is open instead of silently dropping the idea when no key exists.
      setPendingBuildIdea(idea);
      setSettingsOpen(true);
      addAppLog({ level: "info", source: "Chat → Build", message: "Ide menunggu konfigurasi API key di Settings." });
      return;
    }
    setPendingBuildIdea(null);
    setTab("build");
    addAppLog({ level: "info", source: "Chat → Build", message: "Ide dikirim ke Build Agent." });
    try {
      const switched = await runtime.session.switchConversation(buildId);
      if (!switched.ok) {
        addAppLog({ level: "error", source: "Chat → Build", message: switched.error.message });
        return;
      }
      const run = services.agent.isRunning(buildId)
        ? services.agent.interruptAndRun.bind(services.agent)
        : services.agent.run.bind(services.agent);
      const result = await run(buildId, [{ type: "text", text: idea }]);
      if (!result.ok) {
        addAppLog({ level: "error", source: "Build Agent", message: result.error.message, detail: JSON.stringify(result.error) });
      }
    } catch (error) {
      addAppLog({
        level: "error",
        source: "Chat → Build",
        message: error instanceof Error ? error.message : String(error),
        detail: error instanceof Error ? error.stack : undefined,
      });
    }
  };

  useEffect(() => {
    if (!services || !pendingBuildIdea) return;
    const idea = pendingBuildIdea;
    setPendingBuildIdea(null);
    void sendIdeaToBuild(idea);
  }, [services, pendingBuildIdea, buildId]);

  const runAiRepair = async (projectId: ConversationId) => {
    if (!services) return;
    setTab("build");
    addAppLog({ level: "info", source: "AI Repair", message: "Audit dan perbaikan project dimulai." });
    try {
      const run = services.agent.isRunning(projectId)
        ? services.agent.interruptAndRun.bind(services.agent)
        : services.agent.run.bind(services.agent);
      const result = await run(projectId, [{ type: "text", text: "Audit project ini secara menyeluruh. Periksa struktur file, package.json, konfigurasi build, error TypeScript/JavaScript, dan penyebab Preview gagal. Jangan menghapus atau menulis ulang project secara keseluruhan. Perbaiki hanya masalah yang terbukti, pertahankan fitur dan desain yang ada, lalu laporkan file yang diubah serta hasil pemeriksaan." }]);
      if (!result.ok) addAppLog({ level: "error", source: "AI Repair", message: result.error.message, detail: JSON.stringify(result.error) });
      else addAppLog({ level: "info", source: "AI Repair", message: "Audit/perbaikan selesai. Periksa hasil dan Preview." });
    } catch (error) {
      addAppLog({ level: "error", source: "AI Repair", message: error instanceof Error ? error.message : String(error), detail: error instanceof Error ? error.stack : undefined });
    }
  };

  useEffect(() => {
    if (!services || !pendingRepairId) return;
    const projectId = pendingRepairId;
    setPendingRepairId(null);
    void runAiRepair(projectId);
  }, [services, pendingRepairId]);

  const tabs: { id: MainTab; label: string; icon: IconName }[] = [
    { id: "build", label: "Build", icon: "sparkles" },
    { id: "chat", label: "Chat", icon: "sparkles" },
    { id: "tools", label: "Tools", icon: "command" },
    { id: "preview", label: "Preview", icon: "eye" },
    { id: "logs", label: "Logs", icon: "terminal" },
  ];

  return (
    <div className={`ob-app ponyx3-app ${sidebarCollapsed ? "is-sidebar-collapsed" : ""} is-tab-${tab}`}>
      <SessionSidebar
        collapsed={sidebarCollapsed}
        onCollapsedChange={setSidebarCollapsed}
        onOpenSettings={() => setSettingsOpen(true)}
        hiddenConversationId={chatId}
        activeProjectId={buildId}
        onResetProject={(id) => void resetProject(id)}
        onConversationDeleted={(id) => {
          preview.clearConversation(id);
          setSelectedElements((current) => {
            const next = { ...current };
            delete next[id];
            return next;
          });
        }}
        onConversationSelected={(id) => {
          if (id === chatId) setTab("chat");
          else { setBuildId(id); window.localStorage.setItem("ponyx3.buildConversationId", id); setTab("build"); }
        }}
        onConversationCreated={openBuildConversation}
      />
      <main className="ponyx3-main">
        <header className="ponyx3-topbar">
          <div className="ponyx3-top-left">
            <button type="button" className="ob-icon-button" onClick={() => setSidebarCollapsed((value) => !value)} aria-label="Toggle projects" aria-expanded={!sidebarCollapsed} aria-controls="ponyx3-project-drawer"><Icon name="menu" size={17} /></button>
            <div className="ponyx3-brand"><img src="/logo.svg" alt="" /><strong>PONYX3</strong><span>{tab.toUpperCase()}</span></div>
          </div>
          <div className="ponyx3-top-actions">
            <button type="button" className="ob-icon-button" onClick={() => setSettingsOpen(true)} aria-label="Settings"><Icon name="settings" size={17} /></button>
          </div>
        </header>
        <section className={`ponyx3-panel ponyx3-chat-panel ${tab === "build" ? "is-visible" : "is-hidden"}`}>
          <ChatPanel isActive={tab === "build"} onConversationCreated={openBuildConversation} conversation={buildConversation ?? null} onOpenSettings={() => setSettingsOpen(true)} panelTitle="Build" buildMode composerAction={<label className="ponyx3-build-attach" aria-label="Import ZIP" title="Import ZIP"><Icon name="plus" size={19} /><input type="file" accept=".zip,application/zip" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void importZipFile(file, runtime.session, setBuildId, setTab, addAppLog); event.currentTarget.value = ""; }} /></label>} selectedElement={buildId ? selectedElements[buildId] ?? null : null} elementPromptRequest={buildId && elementPromptRequest?.conversationId === buildId ? elementPromptRequest : null} onElementPromptRequestConsumed={() => setElementPromptRequest(null)} onSelectedElementClear={() => { if (buildId) setSelectedElements((current) => ({ ...current, [buildId]: null })); }} />
        </section>
        <section className={`ponyx3-panel ponyx3-chat-panel ${tab === "chat" ? "is-visible" : "is-hidden"}`}>
          <ChatPanel isActive={tab === "chat"} conversation={chatConversation ?? null} onOpenSettings={() => setSettingsOpen(true)} panelTitle="Chat" chatOnly onSendToBuild={(idea) => void sendIdeaToBuild(idea)} />
        </section>
        <section className={`ponyx3-panel ponyx3-workspace-panel ${tab === "preview" ? "is-visible" : "is-hidden"}`}>
          <Suspense fallback={<div className="ob-center">Loading preview…</div>}>
            {buildConversation && hasWorkspace(buildConversation) ? (
              <WorkspacePanel active initialMode="preview" initialShowConsole={openRuntimeConsole} onConsoleVisibilityChange={setOpenRuntimeConsole} conversation={buildConversation} onElementSelected={(selection) => setSelectedElements((current) => ({ ...current, [selection.conversationId]: selection }))} onElementPrompt={(request) => { setSelectedElements((current) => ({ ...current, [request.conversationId]: null })); setElementPromptRequest(request); }} />
            ) : <div className="ob-center"><h2>Belum ada project</h2><p>Mulai dari tab Build untuk membuat project pertamamu.</p></div>}
          </Suspense>
        </section>
        <section className={`ponyx3-panel ponyx3-logs-panel ${tab === "logs" ? "is-visible" : "is-hidden"}`}><LogPanel conversation={buildConversation ?? null} preview={preview} appLogs={appLogs} onClear={() => { setAppLogs([]); window.localStorage.removeItem("ponyx3.logs.v1"); }} /></section>
        <section className={`ponyx3-panel ponyx3-tools-panel ${tab === "tools" ? "is-visible" : "is-hidden"}`}>
          <ToolsQuickLinks
            hasProject={Boolean(buildConversation && hasWorkspace(buildConversation))}
            editorOpen={toolsEditorOpen}
            onToggleEditor={() => setToolsEditorOpen((value) => !value)}
            onOpenPreview={() => setTab("preview")}
            onOpenConsole={() => { setOpenRuntimeConsole(true); setTab("preview"); }}
            onOpenLogs={() => setTab("logs")}
            onRepair={() => {
              if (!buildId) return;
              if (!services) {
                setPendingRepairId(buildId);
                setSettingsOpen(true);
                addAppLog({ level: "info", source: "AI Repair", message: "Permintaan Repair menunggu konfigurasi API key di Settings." });
                return;
              }
              void runAiRepair(buildId);
            }}
            onExport={() => { if (buildConversation) void new BrowserProjectArchive().download({ title: buildConversation.conversation.title, files: buildConversation.project.files }).catch((error: unknown) => addAppLog({ level: "error", source: "Export", message: error instanceof Error ? error.message : String(error) })); }}
            onImport={() => toolsImportInput.current?.click()}
            hasVirtualSelf={Boolean(virtualSelfId && database.conversations[virtualSelfId])}
            onOpenVirtualSelf={() => void openVirtualSelf()}
            onRestoreVirtualSelf={() => void restoreVirtualSelf()}
          />
          <input ref={toolsImportInput} className="ponyx3-tools-file-input" type="file" accept=".zip,application/zip" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void importZipFile(file, runtime.session, setBuildId, setTab, addAppLog); event.currentTarget.value = ""; }} />
          {toolsEditorOpen && buildConversation && hasWorkspace(buildConversation) ? (
            <div className="ponyx3-tools-editor"><Suspense fallback={<div className="ob-center">Loading editor…</div>}><WorkspacePanel active initialMode="code" toolsOnly conversation={buildConversation} /></Suspense></div>
          ) : null}
        </section>
        <nav className="ponyx3-bottom-nav" aria-label="Main navigation">
          {tabs.map((item) => <button key={item.id} type="button" className={tab === item.id ? "is-active" : ""} onClick={() => setTab(item.id)}><Icon name={item.icon} size={17} /><span>{item.label}</span></button>)}
        </nav>
      </main>
      {settingsOpen ? <SettingsPanel onClose={() => setSettingsOpen(false)} /> : null}
    </div>
  );
}

function ToolsQuickLinks({
  hasProject, editorOpen, onToggleEditor, onOpenPreview, onOpenConsole, onOpenLogs, onRepair, onExport, onImport, hasVirtualSelf, onOpenVirtualSelf, onRestoreVirtualSelf,
}: {
  readonly hasProject: boolean;
  readonly editorOpen: boolean;
  readonly onToggleEditor: () => void;
  readonly onOpenPreview: () => void;
  readonly onOpenConsole: () => void;
  readonly onOpenLogs: () => void;
  readonly onRepair: () => void;
  readonly onExport: () => void;
  readonly onImport: () => void;
  readonly hasVirtualSelf: boolean;
  readonly onOpenVirtualSelf: () => void;
  readonly onRestoreVirtualSelf: () => void;
}) {
  const tools = [
    { title: "Files & Code Editor", detail: "Lihat struktur folder dan edit file project.", icon: "code" as const, action: onToggleEditor, disabled: !hasProject, active: editorOpen },
    { title: "Preview", detail: "Buka hasil website dan kontrol ukuran layar.", icon: "eye" as const, action: onOpenPreview, disabled: !hasProject },
    { title: "Console & Runtime", detail: "Buka Preview untuk melihat console dan status runtime.", icon: "terminal" as const, action: onOpenConsole, disabled: !hasProject },
    { title: "Logs & Diagnostics", detail: "Lacak error, tool yang gagal, stack trace, dan lokasi file.", icon: "terminal" as const, action: onOpenLogs, disabled: false },
    { title: "AI Repair", detail: "Minta AI mengaudit dan memperbaiki error project tanpa rebuild total.", icon: "refresh" as const, action: onRepair, disabled: !hasProject },
    { title: "Import ZIP", detail: "Impor project website dari arsip ZIP.", icon: "folder" as const, action: onImport, disabled: false },
    { title: "Export Project", detail: "Unduh seluruh file project sebagai ZIP.", icon: "download" as const, action: onExport, disabled: !hasProject },
    { title: "Virtual Self", detail: "Buat atau buka salinan source PONYX3 yang terisolasi untuk diedit AI.", icon: "code" as const, action: onOpenVirtualSelf, disabled: false },
    { title: "Restore Virtual Self Seed", detail: "Pulihkan workspace Virtual Self ke source snapshot asli. Perubahan saat ini akan diganti.", icon: "refresh" as const, action: onRestoreVirtualSelf, disabled: !hasVirtualSelf },
  ];
  return <div className="ponyx3-tools-hub">
    <header><div><span className="ponyx3-tools-eyebrow">WORKSPACE UTILITIES</span><h1>Tools</h1><p>Akses alat project dari satu tempat. Setiap kartu di bawah ini bisa langsung digunakan.</p></div></header>
    {!hasProject ? <div className="ponyx3-tools-empty">Belum ada project. Buat project di Build atau impor ZIP untuk mulai menggunakan Tools.</div> : null}
    <div className="ponyx3-tools-grid">{tools.map((tool) => <button key={tool.title} type="button" className={`ponyx3-tool-card ${tool.active ? "is-active" : ""}`} onClick={tool.action} disabled={tool.disabled}>
      <span className="ponyx3-tool-icon"><Icon name={tool.icon} size={19} /></span><span className="ponyx3-tool-copy"><strong>{tool.title}</strong><small>{tool.detail}</small></span><Icon name="chevronRight" size={16} />
    </button>)}</div>
  </div>;
}

async function importZipFile(
  file: File,
  session: { createConversation: (options: Awaited<ReturnType<typeof readProjectArchive>>) => Promise<{ ok: true; value: ConversationId } | { ok: false; error: { message: string } }> },
  setBuildId: (id: ConversationId) => void,
  setTab: (tab: MainTab) => void,
  log: (entry: Omit<AppLogEntry, "id" | "time">) => void,
) {
  try {
    log({ level: "info", source: "ZIP Import", message: `Mulai membaca arsip ${file.name} (${file.size} bytes).` });
    const project = await readProjectArchive(file);
    const created = await session.createConversation(project);
    if (!created.ok) throw new Error(created.error.message);
    setBuildId(created.value);
    window.localStorage.setItem("ponyx3.buildConversationId", created.value);
    setTab("build");
    log({ level: "info", source: "ZIP Import", message: `Import berhasil: ${file.name}.` });
  } catch (error) {
    const message = error instanceof ProjectArchiveImportError ? error.message : error instanceof Error ? error.message : "ZIP import gagal";
    log({ level: "error", source: "ZIP Import", message, detail: error instanceof Error ? error.stack : undefined, file: error instanceof ProjectArchiveImportError ? error.path : undefined });
    window.alert(`Gagal import ZIP: ${message}`);
  }
}

function hasWorkspace(conversation: PersistedConversation | null | undefined): boolean {
  return Boolean(conversation && (conversation.project.initialized || Object.keys(conversation.project.files).length > 0));
}
