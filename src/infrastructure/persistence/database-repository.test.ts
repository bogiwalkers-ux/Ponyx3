import { describe, expect, it } from "vitest";
import { AppDatabaseRepository } from "./database-repository";
import { CURRENT_DATABASE_VERSION, DATABASE_STORAGE_KEY, type AppDatabase } from "./schema";
import { InMemoryKeyValueStorage, type KeyValueStorage } from "./storage";
import { DEFAULT_SETTINGS } from "@/domain/settings";

const database: AppDatabase = {
  schemaVersion: CURRENT_DATABASE_VERSION,
  migratedAt: 1,
  activeConversationId: null,
  settings: DEFAULT_SETTINGS,
  conversations: {},
  snapshots: {},
  memories: [],
};

describe("AppDatabaseRepository", () => {
  it("writes directly and only clears its own namespace", async () => {
    const storage = new InMemoryKeyValueStorage({ unrelated: "keep" });
    const repository = new AppDatabaseRepository(storage);
    expect(await repository.save(database)).toEqual({ ok: true, value: undefined });
    expect(await repository.load()).toEqual({ ok: true, value: database });
    expect(storage.snapshot()[`${DATABASE_STORAGE_KEY}:staging`]).toBeUndefined();

    await repository.clear();
    expect(storage.snapshot()).toEqual({ unrelated: "keep" });
  });

  it("rejects stale writes from a second repository instead of overwriting newer data", async () => {
    const storage = new InMemoryKeyValueStorage();
    const firstTab = new AppDatabaseRepository(storage);
    const secondTab = new AppDatabaseRepository(storage);
    expect(await firstTab.load()).toEqual({ ok: true, value: null });
    expect(await secondTab.load()).toEqual({ ok: true, value: null });

    const newer = { ...database, migratedAt: 2 };
    const stale = { ...database, migratedAt: 3 };
    expect(await firstTab.save(newer)).toEqual({ ok: true, value: undefined });
    expect(await secondTab.save(stale)).toMatchObject({
      ok: false,
      error: {
        code: "conflict",
        message: "Database changed in another tab. Reload the latest project data before saving again.",
      },
    });
    expect(await firstTab.load()).toEqual({ ok: true, value: newer });
  });

  it("does not report success when a different valid database replaces the requested write", async () => {
    const competingDatabase = { ...database, migratedAt: 2 };
    const storage: KeyValueStorage = {
      async get(key) {
        return key === DATABASE_STORAGE_KEY ? JSON.stringify(competingDatabase) : null;
      },
      async set() {
        // Simulate another tab winning the shared IndexedDB write.
      },
      async remove() {},
    };

    const result = await new AppDatabaseRepository(storage).save(database);

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: "invalid-data",
        message: "Database write verification failed",
      },
    });
  });

  it("rejects an unsupported persisted schema", async () => {
    const storage = new InMemoryKeyValueStorage({
      [DATABASE_STORAGE_KEY]: JSON.stringify({ schemaVersion: 999 }),
    });
    const result = await new AppDatabaseRepository(storage).load();
    expect(result).toMatchObject({ ok: false, error: { code: "invalid-data" } });
  });
});
