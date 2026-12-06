import { useEffect, useRef, useState, type ChangeEvent } from "react";
import type { ConversationId } from "@/domain/conversation";
import { ProjectArchiveImportError, readProjectArchive } from "@/infrastructure/project/read-project-archive";
import { useApplication } from "../runtime";
import { interpolate, useT } from "../i18n";
import { Icon } from "../icons";
import { sortSidebarConversations } from "./session-sidebar-model";

export function SessionSidebar({
  collapsed,
  onCollapsedChange,
  onOpenSettings,
  onConversationSelected,
  onConversationCreated,
  hiddenConversationId,
  activeProjectId,
  onResetProject,
  onConversationDeleted,
}: {
  readonly collapsed: boolean;
  readonly onCollapsedChange: (collapsed: boolean) => void;
  readonly onOpenSettings: () => void;
  readonly onConversationSelected?: (id: ConversationId) => void;
  readonly onConversationCreated?: (id: ConversationId) => void;
  readonly hiddenConversationId?: ConversationId | null;
  readonly activeProjectId?: ConversationId | null;
  readonly onResetProject?: (id: ConversationId) => void;
  readonly onConversationDeleted?: (id: ConversationId) => void;
}) {
  const { database, runtime } = useApplication();
  const t = useT();
  const sidebarRef = useRef<HTMLElement>(null);
  const projectFileInput = useRef<HTMLInputElement>(null);
  const [importingProject, setImportingProject] = useState(false);
  const [projectImportError, setProjectImportError] = useState("");
  const [openMenuId, setOpenMenuId] = useState<ConversationId | null>(null);
  const conversations = sortSidebarConversations(
    Object.values(database.conversations).filter(({ conversation }) => conversation.id !== hiddenConversationId),
  );
  const activeConversations = conversations.filter(({ conversation }) => !conversation.archived);
  const archivedConversations = conversations.filter(({ conversation }) => conversation.archived);

  useEffect(() => {
    if (collapsed) setOpenMenuId(null);
  }, [collapsed]);

  useEffect(() => {
    if (!openMenuId) return undefined;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && sidebarRef.current?.contains(target)) return;
      setOpenMenuId(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenuId(null);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [openMenuId]);

  async function importProject(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || importingProject) return;
    setImportingProject(true);
    setProjectImportError("");
    try {
      const project = await readProjectArchive(file);
      const created = await runtime.session.createConversation(project);
      if (!created.ok) throw new Error(created.error.message);
      onConversationCreated?.(created.value);
    } catch (error) {
      const message = error instanceof ProjectArchiveImportError
        ? interpolate(t.sidebar.projectImportErrors[error.code], { path: error.path ?? "" })
        : t.sidebar.projectImportErrors.storage;
      setProjectImportError(message);
      onCollapsedChange(false);
    } finally {
      setImportingProject(false);
    }
  }

  const importLabel = importingProject ? t.sidebar.importingProject : t.sidebar.importProject;
  async function createNewConversation() {
    try {
      const created = await runtime.session.createConversation();
      if (created.ok) onConversationCreated?.(created.value);
      else window.alert(`Could not create project: ${created.error.message}`);
    } catch (error) {
      window.alert(`Could not create project: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function updateProject(id: ConversationId, update: Parameters<typeof runtime.session.updateConversation>[1]) {
    try {
      const result = await runtime.session.updateConversation(id, update);
      if (!result.ok) window.alert(`Could not update project: ${result.error.message}`);
    } catch (error) {
      window.alert(`Could not update project: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const importInput = (
    <input
      type="file"
      ref={projectFileInput}
      accept=".zip,application/zip"
      aria-label={t.sidebar.importProject}
      onChange={(event) => void importProject(event)}
      hidden
    />
  );

  if (collapsed) {
    return (
      <aside className="ob-sidebar ob-sidebar-collapsed" ref={sidebarRef}>
        <div className="ob-sidebar-collapsed-top">
          <button className="ob-icon-button" onClick={() => onCollapsedChange(false)} aria-label={t.sidebar.openSessions}>
            <Icon name="menu" />
          </button>
          <button className="ob-icon-button" onClick={() => void createNewConversation()} aria-label={t.sidebar.newApplication}>
            <Icon name="plus" />
          </button>
          <button
            type="button"
            className="ob-icon-button"
            onClick={() => projectFileInput.current?.click()}
            disabled={importingProject}
            aria-label={importLabel}
            title={importLabel}
          >
            <Icon name="folderPlus" />
          </button>
        </div>
        {importInput}
        <div className="ob-sidebar-collapsed-bottom">
          <button className="ob-icon-button" onClick={onOpenSettings} aria-label={t.sidebar.settings}>
            <Icon name="settings" />
          </button>
        </div>
      </aside>
    );
  }

  const select = (id: ConversationId) => {
    setOpenMenuId(null);
    if (onConversationSelected) onConversationSelected(id);
    else void runtime.session.switchConversation(id);
  };
  const renderConversation = ({ conversation }: (typeof conversations)[number]) => (
    <div
      className={`ob-session ${conversation.id === (activeProjectId ?? database.activeConversationId) ? "is-active" : ""}`}
      key={conversation.id}
    >
      <button
        className="ob-session-main"
        onClick={() => select(conversation.id)}
        title={conversation.title || t.sidebar.untitled}
      >
        <span className={`ob-pin ${conversation.pinned ? "is-on" : ""}`}>
          <Icon name={conversation.pinned ? "pinFilled" : "pin"} size={11} />
        </span>
        <span>{conversation.title || t.sidebar.untitled}</span>
      </button>
      <details className="ob-session-menu" open={openMenuId === conversation.id}>
        <summary
          aria-label={t.sidebar.actions}
          onClick={(event) => {
            event.preventDefault();
            setOpenMenuId((current) => current === conversation.id ? null : conversation.id);
          }}
        >
          <Icon name="more" size={16} />
        </summary>
        <div className="ob-popover">
          <button onClick={() => {
            setOpenMenuId(null);
            void rename(conversation.id, conversation.title, runtime.session, t.sidebar.titlePrompt);
          }}>
            <Icon name="pencil" size={15} />{t.sidebar.rename}
          </button>
          <button
            onClick={() => {
              setOpenMenuId(null);
              void updateProject(conversation.id, {
                pinned: !conversation.pinned,
              });
            }}
          >
            <Icon name={conversation.pinned ? "pin" : "pinFilled"} size={15} />
            {conversation.pinned ? t.sidebar.unpin : t.sidebar.pin}
          </button>
          <button
            onClick={() => {
              setOpenMenuId(null);
              void updateProject(conversation.id, {
                archived: !conversation.archived,
              });
            }}
          >
            <Icon name="folder" size={15} />{conversation.archived ? t.sidebar.restore : t.sidebar.archive}
          </button>
          <button className="is-danger" onClick={() => {
            setOpenMenuId(null);
            onResetProject?.(conversation.id);
          }}>
            <Icon name="refresh" size={15} />Reset Project
          </button>
          <button onClick={() => {
            setOpenMenuId(null);
            void runtime.session.forkConversation(conversation.id).then((forked) => {
              if (forked.ok) onConversationCreated?.(forked.value);
              else window.alert(`Could not duplicate project: ${forked.error.message}`);
            }).catch((error: unknown) => {
              window.alert(`Could not duplicate project: ${error instanceof Error ? error.message : String(error)}`);
            });
          }}>
            <Icon name="code" size={15} />{t.sidebar.fork}
          </button>
          <button className="is-danger" onClick={() => {
            setOpenMenuId(null);
            void runtime.session.deleteConversation(conversation.id).then((result) => {
              if (result.ok) onConversationDeleted?.(conversation.id);
              else window.alert(`Could not delete project: ${result.error.message}`);
            }).catch((error: unknown) => {
              window.alert(`Could not delete project: ${error instanceof Error ? error.message : String(error)}`);
            });
          }}>
            <Icon name="trash" size={15} />{t.sidebar.delete}
          </button>
        </div>
      </details>
    </div>
  );
  return (
    <aside className="ob-sidebar" ref={sidebarRef}>
      <header className="ob-sidebar-header">
        <div className="ob-sidebar-title-row">
          <BrandLogo />
          <strong>{t.app.name}</strong>
        </div>
        <button className="ob-icon-button" onClick={() => onCollapsedChange(true)} aria-label={t.sidebar.collapseSessions}>
          <Icon name="chevronLeft" />
        </button>
      </header>
      <button className="ob-primary-button ob-new-button" onClick={() => void createNewConversation()} aria-label={t.sidebar.newApplication} title={t.sidebar.newApplication}>
        <Icon name="plus" size={16} />
        {t.sidebar.newApplication}
      </button>
      <div className="ob-project-import">
        <button
          type="button"
          className="ob-secondary-button"
          onClick={() => projectFileInput.current?.click()}
          disabled={importingProject}
        >
          <Icon name="folderPlus" size={16} />
          {importLabel}
        </button>
        {projectImportError ? <p role="alert">{projectImportError}</p> : null}
      </div>
      {importInput}
      <nav className="ob-session-list" aria-label={t.sidebar.conversations}>
        {activeConversations.map(renderConversation)}
        {archivedConversations.length > 0 ? (
          <details className="ob-archived-projects">
            <summary>{t.sidebar.archived} ({archivedConversations.length})</summary>
            <div className="ob-archived-project-list">
              {archivedConversations.map(renderConversation)}
            </div>
          </details>
        ) : null}
      </nav>
      <footer className="ob-sidebar-footer">
        <button className="ob-secondary-button" onClick={onOpenSettings} aria-label={t.sidebar.settings} title={t.sidebar.settings}>
          <Icon name="settings" />
        </button>
      </footer>
    </aside>
  );
}

function BrandLogo() {
  return <img className="ob-brand-mark" src="/logo.svg" alt="" />;
}

async function rename(
  id: ConversationId,
  current: string | null,
  session: ReturnType<typeof useApplication>["runtime"]["session"],
  titlePrompt: string,
) {
  const title = window.prompt(titlePrompt, current ?? "");
  if (!title?.trim()) return;
  try {
    const result = await session.updateConversation(id, { title: title.trim() });
    if (!result.ok) window.alert(`Could not rename project: ${result.error.message}`);
  } catch (error) {
    window.alert(`Could not rename project: ${error instanceof Error ? error.message : String(error)}`);
  }
}
