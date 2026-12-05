import { useMemo, useState, useSyncExternalStore } from "react";
import type { PersistedConversation } from "@/infrastructure/persistence";
import type { PreviewCoordinator, PreviewRevisionState } from "@/application/preview";
import { Icon } from "../icons";

export interface AppLogEntry {
  readonly id: string;
  readonly time: number;
  readonly level: "error" | "warn" | "info";
  readonly source: string;
  readonly message: string;
  readonly detail?: string;
  readonly file?: string;
  readonly line?: number;
}

export function LogPanel({ conversation, preview, appLogs, onClear }: {
  readonly conversation: PersistedConversation | null;
  readonly preview: PreviewCoordinator | undefined;
  readonly appLogs: readonly AppLogEntry[];
  readonly onClear: () => void;
}) {
  const revision = conversation?.project.revision ?? 0;
  const conversationId = conversation?.conversation.id;
  const subscribe = (listener: () => void) => preview?.subscribeState(() => listener()) ?? (() => {});
  const getSnapshot = () => preview && conversationId ? preview.state({ conversationId, revision }) : null;
  const state = useSyncExternalStore(subscribe, getSnapshot, () => null) as PreviewRevisionState | null;
  const previewLogs = useMemo<AppLogEntry[]>(() => {
    const entries = (state?.logs ?? []).map((entry) => {
    const data = entry.data.map((value) => typeof value === "string" ? value : safeStringify(value)).join(" ");
    const location = extractLocation(data);
      return { id: `preview-${entry.id}`, time: entry.timestamp ?? Date.now(), level: entry.method === "error" ? "error" as const : entry.method === "warn" ? "warn" as const : "info" as const, source: "Preview Console", message: data || "(empty log)", detail: location.stack, file: location.file, line: location.line };
    });
    if (state?.status === "failed") entries.push({ id: `preview-failed-${state.revision}`, time: Date.now(), level: "error", source: "Preview Compiler", message: state.error, detail: `Revision: ${state.revision}\nFailure: ${state.failureCode}`, file: undefined, line: undefined });
    return entries;
  }, [state]);
  const toolLogs = useMemo<AppLogEntry[]>(() => {
    const messages = conversation?.conversation.messages ?? [];
    const toolResults = new Map(messages.filter((message) => message.role === "tool").map((message) => [message.callId, message]));
    return messages.flatMap((message) => {
      if (message.role !== "assistant") return [];
      return message.content.flatMap((block) => {
        if (block.type !== "tool-call") return [];
        const result = toolResults.get(block.callId);
        const input = safeStringify(block.input);
        const failed = result?.role === "tool" && !result.output.ok;
        const output = result?.role === "tool" ? (result.output.ok ? safeStringify(result.output.value) : result.output.error.message) : "Tool belum mengirim hasil.";
        const details = `INPUT\n${input}\n\nOUTPUT\n${output}`;
        const location = extractLocation(`${input} ${output}`);
        return [{ id: `tool-${block.callId}`, time: result?.createdAt ?? message.createdAt, level: failed ? "error" as const : "info" as const, source: `Build Tool · ${block.toolName}`, message: failed ? output : result ? `Berhasil dijalankan: ${block.toolName}` : `Sedang / belum selesai: ${block.toolName}`, detail: details, file: location.file, line: location.line }];
      });
    });
  }, [conversation?.conversation.messages]);
  const rows = useMemo(() => [...appLogs, ...previewLogs, ...toolLogs].sort((a, b) => b.time - a.time), [appLogs, previewLogs, toolLogs]);
  const [filter, setFilter] = useState<"all" | "error" | "warn" | "info">("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyFailedId, setCopyFailedId] = useState<string | null>(null);
  const copyEntry = async (row: AppLogEntry) => {
    const text = [
      `[\${row.level.toUpperCase()}] \${row.source}`,
      `Time: \${new Date(row.time).toISOString()}`,
      row.file ? `Location: \${row.file}\${row.line ? `:\${row.line}` : ""}` : "",
      "",
      row.message,
      row.detail ? `\nDETAIL / STACK TRACE\n\${row.detail}` : "",
    ].filter(Boolean).join("\n");
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.setAttribute("readonly", "");
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        const copied = document.execCommand("copy");
        textarea.remove();
        if (!copied) throw new Error("Clipboard copy was unavailable");
      }
      setCopiedId(row.id);
      setCopyFailedId(null);
    } catch {
      setCopiedId(null);
      setCopyFailedId(row.id);
    }
  };
  const visible = rows.filter((row) => filter === "all" || row.level === filter);
  const counts = { error: rows.filter((row) => row.level === "error").length, warn: rows.filter((row) => row.level === "warn").length, info: rows.filter((row) => row.level === "info").length };
  return <div className="ponyx3-log-panel">
    <header className="ponyx3-log-header"><div><span className="ponyx3-tools-eyebrow">DIAGNOSTICS CENTER</span><h1>Logs</h1><p>Catatan error aplikasi, proses preview, dan lokasi sumber masalah.</p></div><button type="button" className="ponyx3-log-clear" onClick={onClear}><Icon name="trash" size={15}/> Bersihkan log aplikasi</button></header>
    <div className="ponyx3-log-summary"><div><strong>{counts.error}</strong><span>Error</span></div><div><strong>{counts.warn}</strong><span>Warning</span></div><div><strong>{counts.info}</strong><span>Info</span></div><div><strong>{state?.status ?? "idle"}</strong><span>Preview status</span></div></div>
    <div className="ponyx3-log-toolbar"><div className="ponyx3-log-filters">{(["all", "error", "warn", "info"] as const).map((item) => <button key={item} type="button" className={filter === item ? "is-active" : ""} onClick={() => setFilter(item)}>{item === "all" ? "Semua" : item === "warn" ? "Warning" : item === "error" ? "Error" : "Info"}</button>)}</div><span>{visible.length} catatan</span></div>
    <div className="ponyx3-log-list">{visible.length ? visible.map((row) => <article className={`ponyx3-log-row is-${row.level}`} key={row.id}><span className="ponyx3-log-level">{row.level.toUpperCase()}</span><div className="ponyx3-log-body"><div className="ponyx3-log-card-header"><div className="ponyx3-log-meta"><strong>{row.source}</strong><time>{new Date(row.time).toLocaleString()}</time></div><button type="button" className="ponyx3-log-copy" onClick={() => void copyEntry(row)} aria-label={`Salin log ${row.source}`} title={copyFailedId === row.id ? "Gagal menyalin" : copiedId === row.id ? "Log tersalin" : "Salin log ini"}><Icon name={copyFailedId === row.id ? "alertCircle" : copiedId === row.id ? "check" : "copy"} size={13}/><span>{copyFailedId === row.id ? "Gagal" : copiedId === row.id ? "Tersalin" : "Salin"}</span></button></div><pre>{row.message}</pre>{row.file ? <div className="ponyx3-log-location"><Icon name="file" size={13}/><code>{row.file}{row.line ? `:${row.line}` : ""}</code></div> : null}{row.detail ? <details><summary>Stack trace / detail</summary><pre>{row.detail}</pre></details> : null}</div></article>) : <div className="ponyx3-log-empty"><Icon name="check" size={25}/><strong>Belum ada log untuk filter ini</strong><span>Error Preview dan error aplikasi akan muncul di sini.</span></div>}</div>
    <footer className="ponyx3-log-footnote">Log browser dan preview dikumpulkan selama aplikasi terbuka. Informasi stack trace membantu melacak file dan baris sumber jika tersedia.</footer>
  </div>;
}

function safeStringify(value: unknown): string { try { return JSON.stringify(value); } catch { return String(value); } }
function extractLocation(value: string): { file?: string; line?: number; stack?: string } {
  // Built with RegExp so slashes inside character classes stay valid.
  const match = value.match(new RegExp("((?:https?:\\/\\/[^\\s)]+|\\/[^\\s):]+|[\\w.-]+\\.(?:tsx?|jsx?|css|html))):(\\d+)(?::\\d+)?"));
  return { file: match?.[1], line: match ? Number(match[2]) : undefined, stack: value.includes("\n") ? value : undefined };
}
