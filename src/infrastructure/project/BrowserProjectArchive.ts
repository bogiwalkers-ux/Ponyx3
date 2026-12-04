import { decodeBinaryAsset } from "./read-project-archive";
import {
  projectArchiveFilename,
  type ProjectArchivePort,
  type ProjectExportRequest,
} from "@/application/project";

export class BrowserProjectArchive implements ProjectArchivePort {
  async download(request: ProjectExportRequest): Promise<void> {
    const [{ default: JSZip }, { saveAs }] = await Promise.all([
      import("jszip"),
      import("file-saver"),
    ]);
    const archive = new JSZip();
    for (const [path, content] of Object.entries(request.files)) {
      const binary = decodeBinaryAsset(content);
      if (binary) {
        const raw = atob(binary.base64);
        const bytes = new Uint8Array(raw.length);
        for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
        archive.file(path, bytes);
      } else archive.file(path, content);
    }
    saveAs(
      await archive.generateAsync({ type: "blob" }),
      projectArchiveFilename(request.title),
    );
  }
}
