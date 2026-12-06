import { describe, expect, it } from "vitest";
import type { ToolCallId } from "@/domain/conversation";
import { FixedClock } from "@/shared/clock";
import { SequentialIdGenerator } from "@/shared/id";
import {
  AppDatabaseRepository,
  InMemoryKeyValueStorage,
  createEmptyDatabase,
} from "@/infrastructure/persistence";
import type { KeyValueStorage } from "@/infrastructure/persistence";
import type {
  LanguageModelPort,
  ModelRequest,
  ModelStreamEvent,
} from "@/application/ports/language-model";
import { PreviewCoordinator } from "@/application/preview";
import { ApplicationSession } from "@/application/session";
import { CodingAgentService } from "./coding-agent-service";

class ScriptedModel implements LanguageModelPort {
  readonly requests: ModelRequest[] = [];

  constructor(private readonly scripts: readonly (readonly ModelStreamEvent[])[]) {}

  async *stream(request: ModelRequest): AsyncIterable<ModelStreamEvent> {
    this.requests.push(request);
    const script = this.scripts[this.requests.length - 1] ?? [];
    for (const event of script) yield event;
  }
}

describe("CodingAgentService persistence failures", () => {
  it("does not hide an earlier message write failure behind a later successful write", async () => {
    const backingStorage = new InMemoryKeyValueStorage();
    let writes = 0;
    const flakyStorage: KeyValueStorage = {
      get: (key) => backingStorage.get(key),
      set: async (key, value) => {
        writes += 1;
        if (writes === 3) throw new Error("simulated persistence failure");
        await backingStorage.set(key, value);
      },
      remove: (key) => backingStorage.remove(key),
    };
    const ids = new SequentialIdGenerator();
    const clock = new FixedClock(100);
    const session = new ApplicationSession(
      createEmptyDatabase(1),
      new AppDatabaseRepository(flakyStorage),
      ids,
      clock,
    );
    const created = await session.createConversation();
    if (!created.ok) throw new Error("create failed");

    const callId = ids.next("tool-call") as ToolCallId;
    const model = new ScriptedModel([
      [
        {
          type: "tool-call",
          callId,
          toolName: "write_file",
          input: { path: "index.html", content: "<h1>Saved</h1>" },
        },
        { type: "finish", reason: "tool-calls" },
      ],
      [
        { type: "text-delta", delta: "The file is ready." },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "text-delta", delta: "Build completed." },
        { type: "finish", reason: "stop" },
      ],
    ]);

    const preview = new PreviewCoordinator();
    preview.subscribeCommands((command) => {
      preview.markReady({
        conversationId: command.conversationId,
        revision: command.revision,
      });
    });
    const service = new CodingAgentService(session, model, preview, ids, clock);

    const result = await service.run(created.value, [
      { type: "text", text: "Create a simple HTML page." },
    ]);

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: "session-error",
        message: "simulated persistence failure",
      },
    });
    expect(session.snapshot().conversations[created.value].project.files).toEqual({
      "index.html": "<h1>Saved</h1>",
    });
    expect(session.snapshot().conversations[created.value].conversation.messages).toHaveLength(1);
    expect(writes).toBe(4);
  });
});
