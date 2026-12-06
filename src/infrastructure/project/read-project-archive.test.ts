import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { ApplicationSession } from "@/application/session";
import { AppDatabaseRepository, createEmptyDatabase, InMemoryKeyValueStorage } from "@/infrastructure/persistence";
import { FixedClock } from "@/shared/clock";
import { SequentialIdGenerator } from "@/shared/id";
import { binaryAssetDataUrl, isBinaryAsset, readProjectArchive } from "./read-project-archive";
import type { ProjectPath } from "@/domain/project";

async function zipFile(zip: JSZip, name = "原作品.zip"): Promise<File> {
  return new File([await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE", platform: "UNIX" })], name);
}

describe("importing a project archive", () => {
  it("opens export-format files in a separate persisted coding conversation for editing", async () => {
    const repository = new AppDatabaseRepository(new InMemoryKeyValueStorage());
    const session = new ApplicationSession(createEmptyDatabase(1), repository, new SequentialIdGenerator(), new FixedClock(10));
    const original = await session.createConversation("static");
    if (!original.ok) throw new Error(original.error.message);
    const html = '<h1>原作品</h1><script src="src/app.js"></script>';
    await session.applyProjectOperations(original.value, [{ type: "write-file", path: "index.html", content: html }]);

    const zip = new JSZip();
    zip.file("index.html", html);
    zip.file("src/app.js", 'const title = "原作品";\n');
    const imported = await session.createConversation(await readProjectArchive(await zipFile(zip)));
    if (!imported.ok) throw new Error(imported.error.message);

    const loaded = await repository.load();
    expect(loaded).toMatchObject({
      ok: true,
      value: {
        activeConversationId: imported.value,
        conversations: {
          [imported.value]: {
            conversation: { title: "原作品", template: "static", projectRevision: 1 },
            project: { files: { "index.html": html, "src/app.js": 'const title = "原作品";\n' }, directories: ["src"], initialized: true },
          },
        },
      },
    });

    expect(await session.applyProjectOperations(imported.value, [
      { type: "patch-file", path: "index.html", patches: [{ search: "原作品", replace: "修改后的作品" }] },
    ])).toMatchObject({ ok: true, value: { revision: 2 } });
    expect(session.snapshot().conversations[original.value].project.files).toEqual({ "index.html": html });
  });

  it("finds the entrypoint inside a ZIP with a single project folder", async () => {
    const zip = new JSZip();
    zip.file("lesson/index.html", '<div id="root"></div><script type="module" src="/src/main.tsx"></script>');
    zip.file("lesson/src/main.tsx", "export {};");
    zip.file("lesson/node_modules/temp/vendor.bin", new Uint8Array([0, 255]));
    zip.file("__MACOSX/metadata", "metadata");
    const imported = await readProjectArchive(await zipFile(zip, "lesson.zip"));
    expect(imported.template).toBe("vite-react-ts");
    expect([...imported.project.files.keys()]).toEqual(["index.html", "src/main.tsx"]);
    expect([...imported.project.directories]).toEqual(["src"]);
  });

  it("rejects corrupt archives and traversing paths while preserving binary assets", async () => {
    await expect(readProjectArchive(new File(["broken"], "broken.zip"))).rejects.toMatchObject({ code: "invalidZip" });
    const unsafe = new JSZip().file("../outside.js", "code", { createFolders: false });
    await expect(readProjectArchive(await zipFile(unsafe))).rejects.toMatchObject({ code: "invalidPath", path: "../outside.js" });
    const binary = new JSZip().file("index.html", '<img src="/sample.png">').file("sample.png", new Uint8Array([0, 255]));
    const importedBinary = await readProjectArchive(await zipFile(binary));
    const image = importedBinary.project.files.get("sample.png" as ProjectPath);
    expect(image).toBeTruthy();
    expect(isBinaryAsset(image!)).toBe(true);
    expect(binaryAssetDataUrl(image!)).toBe("data:image/png;base64,AP8=");
  });

  it("rejects symbolic links and file-directory collisions", async () => {
    const symlink = new JSZip().file("shortcut.ts", "target.ts", { unixPermissions: 0o120777 });
    await expect(readProjectArchive(await zipFile(symlink))).rejects.toMatchObject({
      code: "invalidPath",
      path: "shortcut.ts",
    });

    const collision = new JSZip()
      .file("src", "this is a file", { createFolders: false })
      .file("src/App.tsx", "nested file", { createFolders: false });
    await expect(readProjectArchive(await zipFile(collision))).rejects.toMatchObject({
      code: "invalidPath",
      path: "src",
    });
  });

  it("rejects archives with more than the supported number of entries", async () => {
    const zip = new JSZip();
    for (let index = 0; index < 1_001; index += 1) {
      zip.file(`files/file-${index}.txt`, "x");
    }
    await expect(readProjectArchive(await zipFile(zip))).rejects.toMatchObject({
      code: "tooLarge",
    });
  });

  it("counts ignored dependency entries toward the ZIP entry limit", async () => {
    const zip = new JSZip();
    for (let index = 0; index < 1_001; index += 1) {
      zip.file(`node_modules/vendor/file-${index}.js`, "x");
    }
    await expect(readProjectArchive(await zipFile(zip))).rejects.toMatchObject({
      code: "tooLarge",
    });
  });

  it("caps total decompressed content even for a small ZIP file", async () => {
    const zip = new JSZip().file("large.txt", "a".repeat(16 * 1024 * 1024 + 1));
    const file = await zipFile(zip);
    expect(file.size).toBeLessThan(100_000);
    await expect(readProjectArchive(file)).rejects.toMatchObject({ code: "tooLarge" });
  });

  it("enforces the decompressed size limit across multiple entries", async () => {
    const zip = new JSZip()
      .file("first.txt", "a".repeat(9 * 1024 * 1024))
      .file("second.txt", "b".repeat(9 * 1024 * 1024));
    const file = await zipFile(zip);
    expect(file.size).toBeLessThan(100_000);
    await expect(readProjectArchive(file)).rejects.toMatchObject({ code: "tooLarge" });
  });
});
