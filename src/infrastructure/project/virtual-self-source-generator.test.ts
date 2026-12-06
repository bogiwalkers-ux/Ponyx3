import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("Virtual Self source generator", () => {
  it("creates a safe source seed from an exported folder without Git metadata", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "ponyx3-virtual-self-"));
    const scriptDirectory = join(temporaryRoot, "scripts");
    const sourceDirectory = join(temporaryRoot, "src");
    const publicDirectory = join(temporaryRoot, "public");
    const tauriDirectory = join(temporaryRoot, "src-tauri");
    const modulesDirectory = join(temporaryRoot, "node_modules");

    try {
      for (const directory of [scriptDirectory, sourceDirectory, publicDirectory, tauriDirectory, modulesDirectory]) {
        mkdirSync(directory, { recursive: true });
      }
      copyFileSync(
        join(process.cwd(), "scripts/generate-virtual-self-source.mjs"),
        join(scriptDirectory, "generate-virtual-self-source.mjs"),
      );
      writeFileSync(join(temporaryRoot, "package.json"), '{"name":"ponyx3-copy"}');
      writeFileSync(join(temporaryRoot, "package-lock.json"), '{"lockfileVersion":3}');
      writeFileSync(join(sourceDirectory, "main.tsx"), "export {};");
      writeFileSync(join(sourceDirectory, "credentials.json"), '{"token":"must-not-ship"}');
      writeFileSync(join(temporaryRoot, ".env"), "API_KEY=must-not-ship");
      writeFileSync(join(tauriDirectory, "Cargo.lock"), "# cargo lock");
      writeFileSync(join(modulesDirectory, "leaked.ts"), "export const leaked = true;");
      let symlinkCreated = false;
      try {
        symlinkSync(join(sourceDirectory, "main.tsx"), join(sourceDirectory, "linked.tsx"));
        symlinkCreated = true;
      } catch {
        // Symlink creation can be unavailable on some developer machines.
      }

      execFileSync(
        process.execPath,
        [join(scriptDirectory, "generate-virtual-self-source.mjs")],
        { cwd: temporaryRoot, stdio: "pipe" },
      );

      const seed = JSON.parse(readFileSync(join(publicDirectory, "virtual-self-source.json"), "utf8"));
      expect(seed.version).toBe(1);
      expect(seed.files["package.json"]).toContain("ponyx3-copy");
      expect(seed.files["package-lock.json"]).toContain("lockfileVersion");
      expect(seed.files["src/main.tsx"]).toBe("export {};");
      expect(seed.files["src-tauri/Cargo.lock"]).toContain("cargo lock");
      expect(seed.files[".env"]).toBeUndefined();
      expect(seed.files["src/credentials.json"]).toBeUndefined();
      expect(seed.files["node_modules/leaked.ts"]).toBeUndefined();
      expect(seed.files["public/virtual-self-source.json"]).toBeUndefined();
      if (symlinkCreated) expect(seed.files["src/linked.tsx"]).toBeUndefined();
      expect(existsSync(join(temporaryRoot, ".git"))).toBe(false);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });
});
