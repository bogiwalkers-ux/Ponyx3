import { describe, expect, it } from "vitest";
import { FixedClock } from "@/shared/clock";
import { SequentialIdGenerator } from "@/shared/id";
import {
  InMemoryKeyValueStorage,
  type BrowserPersistenceStores,
} from "@/infrastructure/persistence";
import { bootstrapApplication } from "./bootstrap";

function stores(conversations = new InMemoryKeyValueStorage()): BrowserPersistenceStores {
  return {
    target: new InMemoryKeyValueStorage(),
    legacy: {
      currentDatabase: new InMemoryKeyValueStorage(),
      settings: new InMemoryKeyValueStorage(),
      conversations,
      snapshots: new InMemoryKeyValueStorage(),
      memories: new InMemoryKeyValueStorage(),
    },
  };
}

describe("application bootstrap", () => {
  it("migrates once and returns a ready application session", async () => {
    const persistence = stores();
    const dependencies = {
      stores: persistence,
      ids: new SequentialIdGenerator(),
      clock: new FixedClock(100),
    };
    const first = await bootstrapApplication(dependencies);
    expect(first.migrated).toBe(true);
    expect(first.session.snapshot()).toMatchObject({ schemaVersion: 1, migratedAt: 100 });
    const created = await first.session.createConversation();
    expect(created.ok).toBe(true);

    const second = await bootstrapApplication({
      ...dependencies,
      ids: new SequentialIdGenerator(),
      clock: new FixedClock(999),
    });
    expect(second.migrated).toBe(false);
    expect(Object.keys(second.session.snapshot().conversations)).toHaveLength(1);
    expect(second.session.snapshot().migratedAt).toBe(100);
  });

  it("prevents a session bootstrapped in another tab from overwriting a newer database", async () => {
    const persistence = stores();
    const dependencies = {
      stores: persistence,
      ids: new SequentialIdGenerator(),
      clock: new FixedClock(100),
    };
    const [firstTab, secondTab] = await Promise.all([
      bootstrapApplication(dependencies),
      bootstrapApplication(dependencies),
    ]);

    const firstCreated = await firstTab.session.createConversation({ title: "First tab" });
    expect(firstCreated.ok).toBe(true);
    const secondCreated = await secondTab.session.createConversation({ title: "Stale second tab" });
    expect(secondCreated).toMatchObject({
      ok: false,
      error: {
        code: "persistence-error",
        message: "Database changed in another tab. Reload the latest project data before saving again.",
      },
    });
    expect(Object.values(secondTab.session.snapshot().conversations)).toHaveLength(0);

    const reopened = await bootstrapApplication({
      ...dependencies,
      ids: new SequentialIdGenerator(),
    });
    expect(Object.values(reopened.session.snapshot().conversations)).toHaveLength(1);
    expect(Object.values(reopened.session.snapshot().conversations)[0].conversation.title).toBe("First tab");
  });

  it("surfaces a recoverable error and leaves corrupt legacy data untouched", async () => {
    const legacyConversationsKey = "open-vibe-coding-conversations";
    const legacy = new InMemoryKeyValueStorage({
      [legacyConversationsKey]: "{broken",
    });
    const persistence = stores(legacy);
    await expect(
      bootstrapApplication({
        stores: persistence,
        ids: new SequentialIdGenerator(),
        clock: new FixedClock(100),
      }),
    ).rejects.toMatchObject({
      name: "ApplicationBootstrapError",
      code: "invalid-json",
      source: "conversations",
    });
    expect(legacy.snapshot()[legacyConversationsKey]).toBe("{broken");
    expect((persistence.target as InMemoryKeyValueStorage).snapshot()).toEqual({});
  });
});
