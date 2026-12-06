import { describe, expect, it } from "vitest";
import {
  canCommitPreviewDocument,
  fingerprintPreviewFiles,
  infraRetryDelayMs,
  PREVIEW_INFRA_MAX_RETRIES,
  PREVIEW_INFRA_RETRY_BACKOFF_MS,
  shouldRetryPreviewStartup,
} from "./preview-stability";

describe("preview stability helpers", () => {
  it("exposes bounded exponential infra retry delays", () => {
    expect(PREVIEW_INFRA_RETRY_BACKOFF_MS).toHaveLength(PREVIEW_INFRA_MAX_RETRIES);
    expect(infraRetryDelayMs(0)).toBe(700);
    expect(infraRetryDelayMs(1)).toBe(1_600);
    expect(infraRetryDelayMs(2)).toBe(3_200);
    expect(infraRetryDelayMs(3)).toBeNull();
  });


  it("rejects late compiler results after preview timeout or settlement", () => {
    expect(canCommitPreviewDocument("queued")).toBe(true);
    expect(canCommitPreviewDocument("compiling")).toBe(true);
    expect(canCommitPreviewDocument("failed")).toBe(false);
    expect(canCommitPreviewDocument("ready")).toBe(false);
    expect(canCommitPreviewDocument(undefined)).toBe(false);
  });

  it("allows one silent startup retry for each new preview revision", () => {
    expect(shouldRetryPreviewStartup(1, null)).toBe(true);
    expect(shouldRetryPreviewStartup(1, 1)).toBe(false);
    expect(shouldRetryPreviewStartup(2, 1)).toBe(true);
    expect(shouldRetryPreviewStartup(2, 2)).toBe(false);
  });

  it("fingerprints file maps by path and content", () => {
    const first = fingerprintPreviewFiles({
      "/src/App.tsx": { code: "export default function App(){return null}" },
      "/package.json": { code: "{\"name\":\"demo\"}" },
    });
    const same = fingerprintPreviewFiles({
      "/package.json": { code: "{\"name\":\"demo\"}" },
      "/src/App.tsx": { code: "export default function App(){return null}" },
    });
    const changed = fingerprintPreviewFiles({
      "/src/App.tsx": { code: "export default function App(){return 1}" },
      "/package.json": { code: "{\"name\":\"demo\"}" },
    });
    expect(first).toBe(same);
    expect(first).not.toBe(changed);
  });
});
