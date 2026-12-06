import { describe, expect, it, vi } from "vitest";
import { exportLegacyProjectFiles, importLegacyProjectFiles } from "./legacy";
import { ProjectWorkspace } from "./workspace";

describe("ProjectWorkspace", () => {
  it("treats an empty file as valid content", () => {
    const workspace = new ProjectWorkspace();
    expect(workspace.apply([{ type: "write-file", path: "src/empty.ts", content: "" }]).ok).toBe(true);
    expect(workspace.read("src/empty.ts")).toEqual({ ok: true, value: "" });
  });

  it("does not advance the revision for an identical write", () => {
    const workspace = new ProjectWorkspace();
    workspace.apply([{ type: "write-file", path: "src/App.tsx", content: "hello" }]);
    const listener = vi.fn();
    workspace.subscribe(listener);
    const result = workspace.apply([{ type: "write-file", path: "src/App.tsx", content: "hello" }]);
    expect(result).toEqual({
      ok: true,
      value: { previousRevision: 1, revision: 1, changes: [] },
    });
    expect(listener).not.toHaveBeenCalled();
  });

  it("rejects writing beneath a path that is already a file", () => {
    const workspace = new ProjectWorkspace();
    workspace.apply([{ type: "write-file", path: "src", content: "file" }]);

    const result = workspace.apply([
      { type: "write-file", path: "src/App.tsx", content: "app" },
    ]);

    expect(result).toMatchObject({ ok: false, error: { code: "already-exists" } });
    expect(workspace.read("src")).toEqual({ ok: true, value: "file" });
    expect(workspace.read("src/App.tsx").ok).toBe(false);
    expect(workspace.revision).toBe(1);
  });

  it("rejects creating a directory beneath a path that is already a file", () => {
    const workspace = new ProjectWorkspace();
    workspace.apply([{ type: "write-file", path: "assets", content: "file" }]);

    const result = workspace.apply([
      { type: "create-directory", path: "assets/images" },
    ]);

    expect(result).toMatchObject({ ok: false, error: { code: "already-exists" } });
    expect(workspace.snapshot().directories.has("assets/images" as never)).toBe(false);
    expect(workspace.revision).toBe(1);
  });

  it("rejects moving a file beneath a path that is already a file", () => {
    const workspace = new ProjectWorkspace();
    workspace.apply([
      { type: "write-file", path: "README.md", content: "readme" },
      { type: "write-file", path: "assets", content: "file" },
    ]);

    const result = workspace.apply([
      { type: "move", source: "README.md", destination: "assets/README.md" },
    ]);

    expect(result).toMatchObject({ ok: false, error: { code: "already-exists" } });
    expect(workspace.read("README.md")).toEqual({ ok: true, value: "readme" });
    expect(workspace.read("assets")).toEqual({ ok: true, value: "file" });
    expect(workspace.revision).toBe(1);
  });

  it("rejects a patch search that matches more than one location", () => {
    const workspace = new ProjectWorkspace();
    workspace.apply([{ type: "write-file", path: "src/App.tsx", content: "const a = 1;\\nconst b = 1;" }]);

    const result = workspace.apply([
      { type: "patch-file", path: "src/App.tsx", patches: [{ search: "1", replace: "2" }] },
    ]);

    expect(result).toMatchObject({ ok: false, error: { code: "patch-ambiguous" } });
    expect(workspace.read("src/App.tsx")).toEqual({ ok: true, value: "const a = 1;\\nconst b = 1;" });
    expect(workspace.revision).toBe(1);
  });

  it("rejects an empty patch search without changing the file", () => {
    const workspace = new ProjectWorkspace();
    workspace.apply([{ type: "write-file", path: "src/App.tsx", content: "existing" }]);

    const result = workspace.apply([
      { type: "patch-file", path: "src/App.tsx", patches: [{ search: "", replace: "new" }] },
    ]);

    expect(result).toMatchObject({ ok: false, error: { code: "empty-search" } });
    expect(workspace.read("src/App.tsx")).toEqual({ ok: true, value: "existing" });
    expect(workspace.revision).toBe(1);
  });

  it("rolls back the complete operation batch when a patch fails", () => {
    const workspace = new ProjectWorkspace();
    workspace.apply([{ type: "write-file", path: "src/App.tsx", content: "old" }]);
    const listener = vi.fn();
    workspace.subscribe(listener);

    const result = workspace.apply([
      { type: "write-file", path: "src/created.ts", content: "temporary" },
      {
        type: "patch-file",
        path: "src/App.tsx",
        patches: [{ search: "missing", replace: "new" }],
      },
    ]);

    expect(result.ok).toBe(false);
    expect(workspace.revision).toBe(1);
    expect(workspace.read("src/created.ts").ok).toBe(false);
    expect(workspace.read("src/App.tsx")).toEqual({ ok: true, value: "old" });
    expect(listener).not.toHaveBeenCalled();
  });

  it("rejects an oversized file without changing the workspace", () => {
    const workspace = new ProjectWorkspace();
    const result = workspace.apply([
      { type: "write-file", path: "assets/huge.txt", content: "x".repeat(24 * 1024 * 1024 + 1) },
    ]);
    expect(result).toMatchObject({ ok: false, error: { code: "file-too-large" } });
    expect(workspace.revision).toBe(0);
    expect(workspace.snapshot().files.size).toBe(0);
  });

  it("rejects a project over 32 MiB atomically", () => {
    const workspace = new ProjectWorkspace();
    const content = "x".repeat(16 * 1024 * 1024);
    const result = workspace.apply([
      { type: "write-file", path: "assets/one.bin", content },
      { type: "write-file", path: "assets/two.bin", content },
      { type: "write-file", path: "assets/three.bin", content },
    ]);
    expect(result).toMatchObject({ ok: false, error: { code: "project-too-large" } });
    expect(workspace.revision).toBe(0);
    expect(workspace.snapshot().files.size).toBe(0);
  });

  it("rejects projects with more than 1,000 files atomically", () => {
    const workspace = new ProjectWorkspace();
    const operations = Array.from({ length: 1_001 }, (_, index) => ({
      type: "write-file" as const,
      path: `src/file-${index}.ts`,
      content: "export {}",
    }));
    const result = workspace.apply(operations);
    expect(result).toMatchObject({ ok: false, error: { code: "too-many-files" } });
    expect(workspace.revision).toBe(0);
    expect(workspace.snapshot().files.size).toBe(0);
  });

  it("keeps empty directories as directories instead of fake files", () => {
    const imported = importLegacyProjectFiles({
      "src/components/": "",
      "src/App.tsx": "export default null",
    });
    if (!imported.ok) throw new Error(imported.error.message);
    expect(imported.value.directories.has("src/components" as never)).toBe(true);
    expect(imported.value.files.has("src/components" as never)).toBe(false);
    expect(exportLegacyProjectFiles(imported.value)).toEqual({
      "src/App.tsx": "export default null",
    });
  });

  it("moves a directory and all descendants atomically", () => {
    const workspace = new ProjectWorkspace();
    workspace.apply([
      { type: "write-file", path: "src/components/Button.tsx", content: "button" },
      { type: "write-file", path: "src/components/forms/Input.tsx", content: "input" },
    ]);
    const result = workspace.apply([
      { type: "move", source: "src/components", destination: "src/ui" },
    ]);
    expect(result.ok).toBe(true);
    expect(workspace.read("src/ui/Button.tsx")).toEqual({ ok: true, value: "button" });
    expect(workspace.read("src/ui/forms/Input.tsx")).toEqual({ ok: true, value: "input" });
    expect(workspace.read("src/components/Button.tsx").ok).toBe(false);
  });

  it("rejects moving a directory into itself", () => {
    const workspace = new ProjectWorkspace();
    workspace.apply([{ type: "create-directory", path: "src/components" }]);
    const result = workspace.apply([
      { type: "move", source: "src/components", destination: "src/components/nested" },
    ]);
    expect(result).toMatchObject({ ok: false, error: { code: "recursive-move" } });
  });
});
