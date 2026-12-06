import { describe, expect, it, vi } from "vitest";
import type { ProjectPath } from "@/domain/project";

const { saveAs } = vi.hoisted(() => ({ saveAs: vi.fn() }));
vi.mock("file-saver", () => ({ saveAs }));

describe("BrowserProjectArchive", () => {
  it("exports text files and restores binary assets as original bytes", async () => {
    const [{ default: JSZip }, { BrowserProjectArchive }] = await Promise.all([
      import("jszip"),
      import("./BrowserProjectArchive"),
    ]);
    saveAs.mockClear();

    await new BrowserProjectArchive().download({
      title: "PONYX3 test",
      files: {
        "index.html": "<h1>hello</h1>",
        "assets/icon.png": "__PONYX3_BINARY__:image/png;base64,AQIDBA==",
      } as Record<ProjectPath, string>,
    });

    expect(saveAs).toHaveBeenCalledTimes(1);
    const [blob, filename] = saveAs.mock.calls[0] as [Blob, string];
    expect(filename).toBe("PONYX3 test.zip");
    const archive = await JSZip.loadAsync(blob);
    expect(await archive.file("index.html")?.async("string")).toBe("<h1>hello</h1>");
    expect([...await archive.file("assets/icon.png")!.async("uint8array")]).toEqual([1, 2, 3, 4]);
  });

  it("does not corrupt an ordinary text file that resembles neither a binary marker nor base64", async () => {
    const [{ default: JSZip }, { BrowserProjectArchive }] = await Promise.all([
      import("jszip"),
      import("./BrowserProjectArchive"),
    ]);

    await new BrowserProjectArchive().download({
      title: null,
      files: { "src/data.txt": "hello, world" } as Record<ProjectPath, string>,
    });

    const [blob, filename] = saveAs.mock.calls.at(-1) as [Blob, string];
    expect(filename).toBe("project.zip");
    const archive = await JSZip.loadAsync(blob);
    expect(await archive.file("src/data.txt")?.async("string")).toBe("hello, world");
  });
});
