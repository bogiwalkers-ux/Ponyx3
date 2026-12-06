import { describe, expect, it, vi } from "vitest";
import type { ConversationId, MessageId } from "@/domain/conversation";
import type { ProjectPath } from "@/domain/project";
import { DEFAULT_SETTINGS } from "@/domain/settings";
import { FixedClock } from "@/shared/clock";
import { SequentialIdGenerator } from "@/shared/id";
import {
  AppDatabaseRepository,
  InMemoryKeyValueStorage,
  createEmptyDatabase,
  type KeyValueStorage,
} from "@/infrastructure/persistence";
import { ApplicationSession } from "./application-session";

describe("ApplicationSession", () => {
  it("serializes conversation commands and persists their project revisions", async () => {
    const storage = new InMemoryKeyValueStorage();
    const repository = new AppDatabaseRepository(storage);
    const clock = new FixedClock(100);
    const session = new ApplicationSession(
      createEmptyDatabase(1),
      repository,
      new SequentialIdGenerator(),
      clock,
    );
    const listener = vi.fn();
    session.subscribe(listener);

    const created = await session.createConversation("vite-vue-ts");
    if (!created.ok) throw new Error(created.error.message);
    const id = created.value;
    const changed = await session.applyProjectOperations(id, [
      { type: "write-file", path: "src/App.vue", content: "<template />" },
    ]);
    expect(changed).toMatchObject({ ok: true, value: { revision: 1 } });
    const persisted = session.snapshot().conversations[id];
    expect(persisted.conversation).toMatchObject({
      id,
      template: "vite-vue-ts",
      projectRevision: 1,
    });
    expect(persisted.project.files).toEqual({ "src/App.vue": "<template />" });
    expect(listener).toHaveBeenCalledTimes(2);

    const loaded = await repository.load();
    expect(loaded).toMatchObject({
      ok: true,
      value: { activeConversationId: id },
    });
  });

  it("resets one conversation's files, messages, and project history without deleting the project", async () => {
    const session = new ApplicationSession(
      createEmptyDatabase(1),
      new AppDatabaseRepository(new InMemoryKeyValueStorage()),
      new SequentialIdGenerator(),
      new FixedClock(200),
    );
    const created = await session.createConversation({ title: "Project A" });
    if (!created.ok) throw new Error("create failed");
    const id = created.value;
    const message = {
      id: "message-1" as MessageId,
      role: "user" as const,
      createdAt: 100,
      content: [{ type: "text" as const, text: "Build a site" }],
    };
    await session.appendConversationMessages(id, [message]);
    await session.applyProjectOperations(id, [
      { type: "write-file", path: "index.html", content: "<h1>Result</h1>" },
    ]);

    expect(await session.resetConversation(id)).toEqual({ ok: true, value: undefined });
    const reset = session.snapshot().conversations[id];
    expect(reset.conversation).toMatchObject({
      id,
      title: "Project A",
      messages: [],
      projectRevision: 0,
    });
    expect(reset.project).toEqual({
      revision: 0,
      files: {},
      directories: [],
      initialized: false,
    });
    expect(session.snapshot().snapshots[id]).toEqual([]);
  });

  it("resets only the selected project and preserves every other project's files and messages", async () => {
    const session = new ApplicationSession(
      createEmptyDatabase(1),
      new AppDatabaseRepository(new InMemoryKeyValueStorage()),
      new SequentialIdGenerator(),
      new FixedClock(300),
    );
    const first = await session.createConversation({ title: "Project A" });
    const second = await session.createConversation({ title: "Project B" });
    if (!first.ok || !second.ok) throw new Error("create failed");

    await session.appendConversationMessages(first.value, [{
      id: "message-a" as MessageId,
      role: "user",
      createdAt: 100,
      content: [{ type: "text", text: "A history" }],
    }]);
    await session.appendConversationMessages(second.value, [{
      id: "message-b" as MessageId,
      role: "user",
      createdAt: 200,
      content: [{ type: "text", text: "B history" }],
    }]);
    await session.applyProjectOperations(first.value, [
      { type: "write-file", path: "index.html", content: "<h1>A</h1>" },
    ]);
    await session.applyProjectOperations(second.value, [
      { type: "write-file", path: "index.html", content: "<h1>B</h1>" },
    ]);

    expect(await session.resetConversation(first.value)).toEqual({ ok: true, value: undefined });
    const database = session.snapshot();
    expect(database.conversations[first.value].conversation.messages).toEqual([]);
    expect(database.conversations[first.value].project.files).toEqual({});
    expect(database.snapshots[first.value]).toEqual([]);
    expect(database.conversations[second.value].conversation.messages).toHaveLength(1);
    expect(database.conversations[second.value].conversation.messages[0]).toMatchObject({
      role: "user",
      content: [{ type: "text", text: "B history" }],
    });
    expect(database.conversations[second.value].project.files).toEqual({
      "index.html": "<h1>B</h1>",
    });
  });

  it("resets Build and Chat together while preserving unrelated projects", async () => {
    const session = new ApplicationSession(
      createEmptyDatabase(1),
      new AppDatabaseRepository(new InMemoryKeyValueStorage()),
      new SequentialIdGenerator(),
      new FixedClock(400),
    );
    const build = await session.createConversation({ title: "Build" });
    const chat = await session.createConversation({ title: "Chat" });
    const other = await session.createConversation({ title: "Other project" });
    if (!build.ok || !chat.ok || !other.ok) throw new Error("create failed");
    for (const [id, text] of [[build.value, "build"], [chat.value, "chat"], [other.value, "other"]] as const) {
      await session.appendConversationMessages(id, [{
        id: `message-${text}` as MessageId,
        role: "user",
        createdAt: 100,
        content: [{ type: "text", text }],
      }]);
      await session.applyProjectOperations(id, [
        { type: "write-file", path: "index.html", content: text },
      ]);
    }

    expect(await session.resetConversations([build.value, chat.value, build.value])).toEqual({
      ok: true,
      value: undefined,
    });
    const database = session.snapshot();
    for (const id of [build.value, chat.value]) {
      expect(database.conversations[id].conversation.messages).toEqual([]);
      expect(database.conversations[id].project.files).toEqual({});
      expect(database.snapshots[id]).toEqual([]);
    }
    expect(database.conversations[other.value].conversation.messages).toHaveLength(1);
    expect(database.conversations[other.value].project.files).toEqual({ "index.html": "other" });
  });

  it("does not partially reset Build and Chat when the atomic reset cannot persist", async () => {
    const storage = new InMemoryKeyValueStorage();
    const initial = new ApplicationSession(
      createEmptyDatabase(1),
      new AppDatabaseRepository(storage),
      new SequentialIdGenerator(),
      new FixedClock(500),
    );
    const build = await initial.createConversation({ title: "Build" });
    const chat = await initial.createConversation({ title: "Chat" });
    if (!build.ok || !chat.ok) throw new Error("create failed");
    for (const id of [build.value, chat.value]) {
      await initial.appendConversationMessages(id, [{
        id: `message-${id}` as MessageId,
        role: "user",
        createdAt: 100,
        content: [{ type: "text", text: "keep this history" }],
      }]);
      await initial.applyProjectOperations(id, [
        { type: "write-file", path: "index.html", content: "keep this file" },
      ]);
    }
    const before = initial.snapshot();
    const failingStorage: KeyValueStorage = {
      get: (key) => storage.get(key),
      set: async () => { throw new Error("disk full"); },
      remove: (key) => storage.remove(key),
    };
    const failingSession = new ApplicationSession(
      before,
      new AppDatabaseRepository(failingStorage),
      new SequentialIdGenerator(),
      new FixedClock(600),
    );

    expect(await failingSession.resetConversations([build.value, chat.value])).toEqual({
      ok: false,
      error: { code: "persistence-error", message: "disk full" },
    });
    for (const id of [build.value, chat.value]) {
      expect(failingSession.snapshot().conversations[id].conversation.messages).toHaveLength(1);
      expect(failingSession.snapshot().conversations[id].project.files).toEqual({
        "index.html": "keep this file",
      });
    }
  });

  it("keeps conversation and snapshot deletion in one commit", async () => {
    const session = new ApplicationSession(
      createEmptyDatabase(1),
      new AppDatabaseRepository(new InMemoryKeyValueStorage()),
      new SequentialIdGenerator(),
      new FixedClock(100),
    );
    const first = await session.createConversation();
    const second = await session.createConversation();
    if (!first.ok || !second.ok) throw new Error("create failed");
    expect(session.snapshot().activeConversationId).toBe(second.value);
    expect(await session.deleteConversation(second.value)).toEqual({ ok: true, value: undefined });
    expect(session.snapshot().activeConversationId).toBe(first.value);
    expect(session.snapshot().conversations[second.value]).toBeUndefined();
    expect(session.snapshot().snapshots[second.value]).toBeUndefined();
  });

  it("keeps pin and archive states mutually exclusive", async () => {
    const session = new ApplicationSession(
      createEmptyDatabase(1),
      new AppDatabaseRepository(new InMemoryKeyValueStorage()),
      new SequentialIdGenerator(),
      new FixedClock(150),
    );
    const created = await session.createConversation({ title: "Project" });
    if (!created.ok) throw new Error("create failed");

    await session.updateConversation(created.value, { pinned: true });
    expect(session.snapshot().conversations[created.value].conversation).toMatchObject({
      pinned: true,
      archived: false,
    });

    await session.updateConversation(created.value, { archived: true });
    expect(session.snapshot().conversations[created.value].conversation).toMatchObject({
      pinned: false,
      archived: true,
    });

    await session.updateConversation(created.value, { pinned: true });
    expect(session.snapshot().conversations[created.value].conversation).toMatchObject({
      pinned: true,
      archived: false,
    });
  });

  it("duplicates an archived project into an independent active project", async () => {
    const session = new ApplicationSession(
      createEmptyDatabase(1),
      new AppDatabaseRepository(new InMemoryKeyValueStorage()),
      new SequentialIdGenerator(),
      new FixedClock(250),
    );
    const source = await session.createConversation({ title: "Source project", template: "vite-vue-ts" });
    if (!source.ok) throw new Error("create failed");
    await session.appendConversationMessages(source.value, [{
      id: "source-message" as MessageId,
      role: "user",
      createdAt: 100,
      content: [{ type: "text", text: "Keep this project history" }],
    }]);
    await session.applyProjectOperations(source.value, [
      { type: "write-file", path: "src/App.vue", content: "<template>Source</template>" },
    ]);
    await session.updateConversation(source.value, { archived: true });

    const forked = await session.forkConversation(source.value);
    if (!forked.ok) throw new Error("fork failed");

    const database = session.snapshot();
    const sourceRecord = database.conversations[source.value];
    const forkRecord = database.conversations[forked.value];
    expect(forkRecord.conversation).toMatchObject({
      id: forked.value,
      title: "Source project",
      template: "vite-vue-ts",
      pinned: false,
      archived: false,
      messages: sourceRecord.conversation.messages,
    });
    expect(forkRecord.project).toEqual(sourceRecord.project);
    expect(database.activeConversationId).toBe(forked.value);
    expect(database.snapshots[forked.value]).toEqual([]);

    await session.applyProjectOperations(forked.value, [
      { type: "write-file", path: "src/App.vue", content: "<template>Fork</template>" },
    ]);
    expect(session.snapshot().conversations[source.value].project.files["src/App.vue" as ProjectPath])
      .toBe("<template>Source</template>");
    expect(session.snapshot().conversations[forked.value].project.files["src/App.vue" as ProjectPath])
      .toBe("<template>Fork</template>");
  });

  it("chooses a pinned active project when deleting the current project and skips archived projects", async () => {
    const clock = new FixedClock(100);
    const session = new ApplicationSession(
      createEmptyDatabase(1),
      new AppDatabaseRepository(new InMemoryKeyValueStorage()),
      new SequentialIdGenerator(),
      clock,
    );
    const deleting = await session.createConversation({ title: "Current project" });
    if (!deleting.ok) throw new Error("create failed");

    clock.set(200);
    const pinned = await session.createConversation({ title: "Pinned project" });
    if (!pinned.ok) throw new Error("create failed");
    clock.set(300);
    const recent = await session.createConversation({ title: "Recent project" });
    if (!recent.ok) throw new Error("create failed");
    clock.set(400);
    const archived = await session.createConversation({ title: "Archived project" });
    if (!archived.ok) throw new Error("create failed");

    clock.set(500);
    await session.updateConversation(pinned.value, { pinned: true });
    clock.set(600);
    await session.updateConversation(archived.value, { archived: true });
    clock.set(700);
    await session.updateConversation(recent.value, { title: "Most recent project" });
    await session.switchConversation(deleting.value);

    expect(await session.deleteConversation(deleting.value)).toEqual({ ok: true, value: undefined });
    expect(session.snapshot().activeConversationId).toBe(pinned.value);
    expect(session.snapshot().conversations[archived.value].conversation.archived).toBe(true);
  });

  it("clears active conversation when deleting the last non-archived project", async () => {
    const clock = new FixedClock(100);
    const session = new ApplicationSession(
      createEmptyDatabase(1),
      new AppDatabaseRepository(new InMemoryKeyValueStorage()),
      new SequentialIdGenerator(),
      clock,
    );
    const current = await session.createConversation({ title: "Current project" });
    const archived = await session.createConversation({ title: "Archived project" });
    if (!current.ok || !archived.ok) throw new Error("create failed");
    await session.updateConversation(archived.value, { archived: true });
    await session.switchConversation(current.value);

    expect(await session.deleteConversation(current.value)).toEqual({ ok: true, value: undefined });
    expect(session.snapshot().activeConversationId).toBeNull();
  });

  it("rolls back workspace state when persistence fails", async () => {
    const workingStorage = new InMemoryKeyValueStorage();
    const session = new ApplicationSession(
      createEmptyDatabase(1),
      new AppDatabaseRepository(workingStorage),
      new SequentialIdGenerator(),
      new FixedClock(100),
    );
    const created = await session.createConversation();
    if (!created.ok) throw new Error("create failed");

    const failing: KeyValueStorage = {
      get: (key) => workingStorage.get(key),
      set: async () => {
        throw new Error("disk full");
      },
      remove: (key) => workingStorage.remove(key),
    };
    const failingSession = new ApplicationSession(
      session.snapshot(),
      new AppDatabaseRepository(failing),
      new SequentialIdGenerator(),
      new FixedClock(100),
    );
    const result = await failingSession.applyProjectOperations(created.value, [
      { type: "write-file", path: "src/App.tsx", content: "not persisted" },
    ]);
    expect(result).toEqual({
      ok: false,
      error: { code: "persistence-error", message: "disk full" },
    });
    expect(failingSession.snapshot().conversations[created.value].project.files).toEqual({});
  });

  it("stores stable messages and applies the privacy-controlled memory book", async () => {
    const ids = new SequentialIdGenerator();
    const session = new ApplicationSession(
      createEmptyDatabase(1),
      new AppDatabaseRepository(new InMemoryKeyValueStorage()),
      ids,
      new FixedClock(100),
    );
    const created = await session.createConversation();
    if (!created.ok) throw new Error("create failed");
    const message = {
      id: ids.next("message") as MessageId,
      role: "user" as const,
      createdAt: 100,
      content: [{ type: "text" as const, text: "Use React" }],
    };
    expect(await session.appendConversationMessages(created.value, [message])).toEqual({
      ok: true,
      value: undefined,
    });
    expect(session.snapshot().conversations[created.value].conversation.messages[0].id).toBe(
      message.id,
    );

    expect(
      await session.applyMemoryOperations([
        { type: "add", content: "The user prefers React", category: "preference" },
      ]),
    ).toEqual({ ok: true, value: undefined });
    expect(session.memoryPrompt()).toContain("prefers React");

    await session.updateSettings({
      ...DEFAULT_SETTINGS,
      privacy: { memoryEnabled: false },
    });
    expect(session.memoryPrompt()).toBe("");
    expect(
      await session.applyMemoryOperations([
        { type: "add", content: "Use Vue", category: "preference" },
      ]),
    ).toMatchObject({ ok: false, error: { code: "memory-error" } });
  });

  it("notifies the UI when a stale tab write is rejected", async () => {
    const storage = new InMemoryKeyValueStorage();
    const firstRepository = new AppDatabaseRepository(storage);
    const secondRepository = new AppDatabaseRepository(storage);
    expect(await firstRepository.load()).toMatchObject({ ok: true, value: null });
    expect(await secondRepository.load()).toMatchObject({ ok: true, value: null });

    const firstTab = new ApplicationSession(
      createEmptyDatabase(1),
      firstRepository,
      new SequentialIdGenerator(),
      new FixedClock(100),
    );
    const secondTab = new ApplicationSession(
      createEmptyDatabase(1),
      secondRepository,
      new SequentialIdGenerator(),
      new FixedClock(200),
    );
    const conflicts: string[] = [];
    secondTab.subscribePersistenceConflicts((message) => conflicts.push(message));

    expect((await firstTab.createConversation({ title: "Latest tab" })).ok).toBe(true);
    const staleWrite = await secondTab.createConversation({ title: "Stale tab" });

    expect(staleWrite).toMatchObject({
      ok: false,
      error: { code: "persistence-error", message: expect.stringContaining("another tab") },
    });
    expect(conflicts).toEqual([
      expect.stringContaining("Database changed in another tab"),
    ]);
    expect(Object.values(secondTab.snapshot().conversations)).toHaveLength(0);
  });

  it("rejects unknown conversation ids without persisting", async () => {
    const session = new ApplicationSession(
      createEmptyDatabase(1),
      new AppDatabaseRepository(new InMemoryKeyValueStorage()),
      new SequentialIdGenerator(),
      new FixedClock(100),
    );
    expect(await session.switchConversation("missing" as ConversationId)).toMatchObject({
      ok: false,
      error: { code: "conversation-not-found" },
    });
  });
});
