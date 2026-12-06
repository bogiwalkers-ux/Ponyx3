import { describe, expect, it, vi } from "vitest";
import type { ToolCallId, UserMessage } from "@/domain/conversation";
import { FixedClock } from "@/shared/clock";
import { SequentialIdGenerator } from "@/shared/id";
import { ToolRegistry, type AgentTool, type ToolExecutionResult } from "../ports/agent-tool";
import type {
  LanguageModelPort,
  ModelRequest,
  ModelStreamEvent,
} from "../ports/language-model";
import { ACTION_TIMEOUT_MS, AgentRunController } from "./agent-run-controller";

class ScriptedModel implements LanguageModelPort {
  readonly requests: ModelRequest[] = [];

  constructor(private readonly scripts: readonly (readonly ModelStreamEvent[])[]) {}

  async *stream(request: ModelRequest): AsyncIterable<ModelStreamEvent> {
    this.requests.push(request);
    const script = this.scripts[this.requests.length - 1];
    if (!script) throw new Error("No model script configured");
    for (const event of script) yield event;
  }
}

describe("AgentRunController", () => {
  it("uses a five-minute deadline for each individual action", () => {
    expect(ACTION_TIMEOUT_MS).toBe(5 * 60 * 1000);
  });

  it("gives every tool action its own five-minute deadline", async () => {
    vi.useFakeTimers();
    try {
      const ids = new SequentialIdGenerator();
      const model = new ScriptedModel([
        [
          { type: "tool-call", callId: ids.next("tool-call"), toolName: "slow", input: {} },
          { type: "tool-call", callId: ids.next("tool-call"), toolName: "slow", input: {} },
          { type: "finish", reason: "tool-calls" },
        ],
        [{ type: "text-delta", delta: "Completed both actions" }, { type: "finish", reason: "stop" }],
      ]);
      const slowTool: AgentTool = {
        definition: { name: "slow", description: "Takes two minutes per action", inputSchema: {} },
        execute: vi.fn(() => new Promise<ToolExecutionResult>((resolve) => {
          setTimeout(() => resolve({ ok: true, value: "done" }), 120_000);
        })),
      };
      const controller = new AgentRunController(
        model, new ToolRegistry([slowTool]), ids, new FixedClock(100),
      );

      const run = controller.run([]);
      await vi.advanceTimersByTimeAsync(120_000);
      await vi.advanceTimersByTimeAsync(120_000);
      const result = await run;

      expect(slowTool.execute).toHaveBeenCalledTimes(2);
      expect(result.state).toMatchObject({ status: "completed" });
      expect(result.messages.at(-1)).toMatchObject({
        role: "assistant",
        content: [{ type: "text", text: "Completed both actions" }],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops an individual model request after five minutes when the provider ignores abort", async () => {
    vi.useFakeTimers();
    try {
      let markStarted!: () => void;
      const started = new Promise<void>((resolve) => { markStarted = resolve; });
      let modelSignal: AbortSignal | undefined;
      const model: LanguageModelPort = {
        async *stream(request) {
          markStarted();
          modelSignal = request.signal;
          await new Promise<void>(() => {});
          yield { type: "finish", reason: "stop" };
        },
      };
      const controller = new AgentRunController(
        model, new ToolRegistry(), new SequentialIdGenerator(), new FixedClock(100),
      );
      const run = controller.run([]);
      await started;
      await vi.advanceTimersByTimeAsync(ACTION_TIMEOUT_MS);
      const result = await run;
      expect(result.state).toMatchObject({
        status: "failed",
        error: { code: "action-timeout" },
      });
      expect(modelSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops an individual tool action after five minutes when the tool ignores abort", async () => {
    vi.useFakeTimers();
    try {
      const ids = new SequentialIdGenerator();
      const model = new ScriptedModel([[
        { type: "tool-call", callId: ids.next("tool-call"), toolName: "stuck", input: {} },
        { type: "finish", reason: "tool-calls" },
      ]]);
      let markStarted!: () => void;
      const started = new Promise<void>((resolve) => { markStarted = resolve; });
      let toolSignal: AbortSignal | undefined;
      const stuckTool: AgentTool = {
        definition: { name: "stuck", description: "Never resolves", inputSchema: {} },
        execute: vi.fn((_input, context) => {
          markStarted();
          toolSignal = context.signal;
          return new Promise<ToolExecutionResult>(() => {});
        }),
      };
      const controller = new AgentRunController(
        model, new ToolRegistry([stuckTool]), ids, new FixedClock(100),
      );
      const run = controller.run([]);
      await started;
      await vi.advanceTimersByTimeAsync(ACTION_TIMEOUT_MS);
      const result = await run;
      expect(stuckTool.execute).toHaveBeenCalledOnce();
      expect(result.state).toMatchObject({
        status: "failed",
        error: { code: "action-timeout" },
      });
      expect(toolSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("honors cancellation while the run is waiting to start", async () => {
    const model = new ScriptedModel([]);
    const controller = new AgentRunController(model, new ToolRegistry(), new SequentialIdGenerator(), new FixedClock(100));

    controller.cancel();

    await expect(controller.run([])).resolves.toMatchObject({ state: { status: "cancelled" } });
    expect(model.requests).toEqual([]);
  });

  it("runs provider-neutral tool loops with stable messages", async () => {
    const ids = new SequentialIdGenerator();
    const callId = ids.next("tool-call");
    const model = new ScriptedModel([
      [
        { type: "reasoning-delta", delta: "Need " },
        { type: "reasoning-delta", delta: "files" },
        { type: "tool-call", callId, toolName: "list_files", input: {} },
        { type: "finish", reason: "tool-calls" },
      ],
      [
        { type: "text-delta", delta: "Done" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const execute = vi.fn(async () => ({ ok: true as const, value: ["src/App.tsx"] }));
    const tool: AgentTool = {
      definition: { name: "list_files", description: "List files", inputSchema: {} },
      execute,
    };
    const controller = new AgentRunController(
      model,
      new ToolRegistry([tool]),
      ids,
      new FixedClock(100),
    );
    const user: UserMessage = {
      id: ids.next("message"),
      role: "user",
      createdAt: 100,
      content: [{ type: "text", text: "Build" }],
    };
    const states: string[] = [];
    const result = await controller.run([user], {
      onStateChange: (state) => states.push(state.status),
    });

    expect(result.state).toMatchObject({ status: "completed", iterations: 2 });
    expect(states).toEqual([
      "preparing",
      "streaming",
      "executing-tools",
      "preparing",
      "streaming",
      "completed",
    ]);
    expect(execute).toHaveBeenCalledOnce();
    expect(model.requests[1].messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "tool",
    ]);
    const assistant = result.messages.at(-1);
    expect(assistant).toMatchObject({ role: "assistant", content: [{ type: "text", text: "Done" }] });
    expect(new Set(result.messages.map((message) => message.id)).size).toBe(result.messages.length);
  });

  it("fails instead of reporting success when the provider ends without a finish event", async () => {
    const model = new ScriptedModel([[
      { type: "text-delta", delta: "Partial answer before stream ended" },
    ]]);
    const controller = new AgentRunController(
      model,
      new ToolRegistry(),
      new SequentialIdGenerator(),
      new FixedClock(100),
    );
    const persistedMessages: unknown[] = [];

    const result = await controller.run([], {
      onMessage: (message) => persistedMessages.push(message),
    });

    expect(result.state).toMatchObject({
      status: "failed",
      error: {
        code: "agent-run-failed",
        message: "The AI provider ended the response without a finish event.",
      },
    });
    expect(result.messages[0]).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "Partial answer before stream ended" }],
    });
    expect(persistedMessages).toEqual(result.messages);
  });

  it("preserves partial assistant output when the provider stream throws", async () => {
    const model: LanguageModelPort = {
      async *stream() {
        yield { type: "text-delta" as const, delta: "The provider started an answer" };
        throw new Error("connection reset");
      },
    };
    const controller = new AgentRunController(
      model,
      new ToolRegistry(),
      new SequentialIdGenerator(),
      new FixedClock(100),
    );
    const persistedMessages: unknown[] = [];

    const result = await controller.run([], {
      onMessage: (message) => persistedMessages.push(message),
    });

    expect(result.state).toMatchObject({
      status: "failed",
      error: { message: "connection reset" },
    });
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "The provider started an answer" }],
    });
    expect(persistedMessages).toEqual(result.messages);
  });

  it("fails instead of reporting success when the provider reaches its token limit", async () => {
    const model = new ScriptedModel([[
      { type: "text-delta", delta: "The page has been partially" },
      { type: "finish", reason: "length" },
    ]]);
    const controller = new AgentRunController(
      model,
      new ToolRegistry(),
      new SequentialIdGenerator(),
      new FixedClock(100),
    );
    const persistedMessages: unknown[] = [];

    const result = await controller.run([], {
      onMessage: (message) => persistedMessages.push(message),
    });

    expect(result.state).toMatchObject({
      status: "failed",
      error: {
        code: "agent-run-failed",
        message: "The AI provider reached its response token limit before finishing. Continue with a shorter request.",
      },
    });
    expect(result.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "The page has been partially" }],
    });
    expect(persistedMessages).toHaveLength(1);
  });

  it("fails and preserves partial output when the provider filters a response", async () => {
    const model = new ScriptedModel([[
      { type: "text-delta", delta: "Partial response" },
      { type: "finish", reason: "error" },
    ]]);
    const controller = new AgentRunController(
      model,
      new ToolRegistry(),
      new SequentialIdGenerator(),
      new FixedClock(100),
    );
    const persisted: unknown[] = [];
    const result = await controller.run([], { onMessage: (message) => persisted.push(message) });

    expect(result.state).toMatchObject({
      status: "failed",
      error: {
        code: "agent-run-failed",
        message: "The AI provider stopped the response before completion.",
      },
    });
    expect(result.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "Partial response" }],
    });
    expect(persisted).toHaveLength(1);
  });

  it("returns structured errors for unregistered tools", async () => {
    const ids = new SequentialIdGenerator();
    const callId = ids.next("tool-call") as ToolCallId;
    const model = new ScriptedModel([
      [
        { type: "tool-call", callId, toolName: "missing", input: null },
        { type: "finish", reason: "tool-calls" },
      ],
      [{ type: "finish", reason: "stop" }],
    ]);
    const controller = new AgentRunController(
      model,
      new ToolRegistry(),
      ids,
      new FixedClock(100),
    );
    const result = await controller.run([]);
    expect(result.messages.find((message) => message.role === "tool")).toMatchObject({
      output: { ok: false, error: { code: "unknown-tool" } },
    });
  });

  it("forces a console check after project mutations before completing", async () => {
    const ids = new SequentialIdGenerator();
    const writeCallId = ids.next("tool-call");
    const model = new ScriptedModel([
      [
        { type: "tool-call", callId: writeCallId, toolName: "write_file", input: { path: "src/App.tsx", content: "ok" } },
        { type: "finish", reason: "tool-calls" },
      ],
      [
        { type: "text-delta", delta: "Done" },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "text-delta", delta: "Ready" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const writeTool: AgentTool = {
      definition: { name: "write_file", description: "Write", inputSchema: {} },
      execute: vi.fn(async () => ({ ok: true as const, value: { revision: 2, changes: [] } })),
    };
    const consoleTool: AgentTool = {
      definition: { name: "get_console_logs", description: "Console", inputSchema: {} },
      execute: vi.fn(async () => ({
        ok: true as const,
        value: { revision: 2, status: "ready", logs: [] },
      })),
    };
    const controller = new AgentRunController(
      model,
      new ToolRegistry([writeTool, consoleTool]),
      ids,
      new FixedClock(100),
    );
    const result = await controller.run([]);

    expect(consoleTool.execute).toHaveBeenCalledOnce();
    expect(result.messages.map((message) => message.role)).toEqual([
      "assistant",
      "tool",
      "assistant",
      "tool",
      "assistant",
    ]);
    expect(result.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "Ready" }],
    });
  });

  it("lets the assistant report preview availability without forcing a source rewrite", async () => {
    const ids = new SequentialIdGenerator();
    const model = new ScriptedModel([
      [
        { type: "tool-call", callId: ids.next("tool-call"), toolName: "write_file", input: {} },
        { type: "finish", reason: "tool-calls" },
      ],
      [{ type: "finish", reason: "stop" }],
      [{ type: "text-delta", delta: "Saved the page. Preview verification was unavailable." }, { type: "finish", reason: "stop" }],
    ]);
    const writeFile = vi.fn(async () => ({ ok: true as const, value: { revision: 2 } }));
    const checkConsole = vi.fn(async () => ({
      ok: false as const,
      error: { code: "preview.unavailable", message: "The preview service did not respond" },
    }));
    const tools = new ToolRegistry([
      { definition: { name: "write_file", description: "Write", inputSchema: {} }, execute: writeFile },
      { definition: { name: "get_console_logs", description: "Console", inputSchema: {} }, execute: checkConsole },
    ]);

    const result = await new AgentRunController(model, tools, ids, new FixedClock(100)).run([]);
    expect(result.state.status).toBe("completed");
    expect(writeFile).toHaveBeenCalledOnce();
    expect(checkConsole).toHaveBeenCalledOnce();
  });

  it("keeps running when the forced console check reports errors", async () => {
    const ids = new SequentialIdGenerator();
    const writeCallId = ids.next("tool-call");
    const fixCallId = ids.next("tool-call");
    const model = new ScriptedModel([
      [
        { type: "tool-call", callId: writeCallId, toolName: "write_file", input: { path: "src/App.tsx", content: "bad" } },
        { type: "finish", reason: "tool-calls" },
      ],
      [
        { type: "text-delta", delta: "Done" },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "tool-call", callId: fixCallId, toolName: "patch_file", input: { path: "src/App.tsx", patches: [] } },
        { type: "finish", reason: "tool-calls" },
      ],
      [
        { type: "text-delta", delta: "Fixed" },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "text-delta", delta: "Ready" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    let consoleChecks = 0;
    const mutationTool: AgentTool = {
      definition: { name: "write_file", description: "Write", inputSchema: {} },
      execute: vi.fn(async () => ({ ok: true as const, value: { revision: 2, changes: [] } })),
    };
    const patchTool: AgentTool = {
      definition: { name: "patch_file", description: "Patch", inputSchema: {} },
      execute: vi.fn(async () => ({ ok: true as const, value: { revision: 3, changes: [] } })),
    };
    const consoleTool: AgentTool = {
      definition: { name: "get_console_logs", description: "Console", inputSchema: {} },
      execute: vi.fn(async () => {
        consoleChecks += 1;
        return {
          ok: true as const,
          value: {
            revision: consoleChecks === 1 ? 2 : 3,
            status: "ready",
            logs: consoleChecks === 1 ? [{ method: "error", data: ["Boom"] }] : [],
          },
        };
      }),
    };
    const controller = new AgentRunController(
      model,
      new ToolRegistry([mutationTool, patchTool, consoleTool]),
      ids,
      new FixedClock(100),
    );
    const result = await controller.run([]);

    expect(consoleTool.execute).toHaveBeenCalledTimes(2);
    expect(patchTool.execute).toHaveBeenCalledOnce();
    expect(result.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "Ready" }],
    });
  });

  it("adds a browser entry when the forced console check reports none", async () => {
    const ids = new SequentialIdGenerator();
    const initialWriteId = ids.next("tool-call");
    const entryWriteId = ids.next("tool-call");
    const model = new ScriptedModel([
      [
        { type: "tool-call", callId: initialWriteId, toolName: "write_file", input: { path: "src/App.tsx", content: "export default function App(){return null}" } },
        { type: "finish", reason: "tool-calls" },
      ],
      [
        { type: "text-delta", delta: "The app files are ready." },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "tool-call", callId: entryWriteId, toolName: "write_file", input: { path: "index.html", content: "<div id=\"root\"></div>" } },
        { type: "finish", reason: "tool-calls" },
      ],
      [
        { type: "text-delta", delta: "Added the browser entry." },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "text-delta", delta: "Preview is ready." },
        { type: "finish", reason: "stop" },
      ],
    ]);
    const writes: unknown[] = [];
    const writeTool: AgentTool = {
      definition: { name: "write_file", description: "Write", inputSchema: {} },
      execute: vi.fn(async (input) => {
        writes.push(input);
        return { ok: true as const, value: { revision: writes.length + 1, changes: [] } };
      }),
    };
    let consoleChecks = 0;
    const consoleTool: AgentTool = {
      definition: { name: "get_console_logs", description: "Console", inputSchema: {} },
      execute: vi.fn(async () => {
        consoleChecks += 1;
        return consoleChecks === 1
          ? { ok: false as const, error: { code: "preview.no-entry", message: "No browser entry page exists." } }
          : { ok: true as const, value: { revision: 3, status: "ready", logs: [] } };
      }),
    };
    const controller = new AgentRunController(
      model,
      new ToolRegistry([writeTool, consoleTool]),
      ids,
      new FixedClock(100),
    );
    const result = await controller.run([]);

    expect(consoleTool.execute).toHaveBeenCalledTimes(2);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toMatchObject({ path: "index.html" });
    expect(result.state.status).toBe("completed");
    expect(result.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "Preview is ready." }],
    });
  });

  it("treats plain terminal server error text as a console problem", async () => {
    const ids = new SequentialIdGenerator();
    const writeCallId = ids.next("tool-call");
    const fixCallId = ids.next("tool-call");
    const model = new ScriptedModel([
      [
        { type: "tool-call", callId: writeCallId, toolName: "write_file", input: { path: "src/App.tsx", content: "bad" } },
        { type: "finish", reason: "tool-calls" },
      ],
      [
        { type: "text-delta", delta: "Done" },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "tool-call", callId: fixCallId, toolName: "patch_file", input: { path: "src/App.tsx", patches: [] } },
        { type: "finish", reason: "tool-calls" },
      ],
      [
        { type: "text-delta", delta: "Fixed" },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "text-delta", delta: "Ready" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    let consoleChecks = 0;
    const mutationTool: AgentTool = {
      definition: { name: "write_file", description: "Write", inputSchema: {} },
      execute: vi.fn(async () => ({ ok: true as const, value: { revision: 2, changes: [] } })),
    };
    const patchTool: AgentTool = {
      definition: { name: "patch_file", description: "Patch", inputSchema: {} },
      execute: vi.fn(async () => ({ ok: true as const, value: { revision: 3, changes: [] } })),
    };
    const consoleTool: AgentTool = {
      definition: { name: "get_console_logs", description: "Console", inputSchema: {} },
      execute: vi.fn(async () => {
        consoleChecks += 1;
        return {
          ok: true as const,
          value: {
            revision: consoleChecks === 1 ? 2 : 3,
            status: "ready",
            logs: consoleChecks === 1
              ? [{
                  method: "log",
                  data: [
                    '"clearScreenDown" is not yet implemented.',
                    "[vite] Internal server error: The service is no longer running\nPlugin: vite:esbuild\nFile: /src/App.tsx",
                  ],
                }]
              : [],
          },
        };
      }),
    };
    const controller = new AgentRunController(
      model,
      new ToolRegistry([mutationTool, patchTool, consoleTool]),
      ids,
      new FixedClock(100),
    );
    const result = await controller.run([]);

    expect(consoleTool.execute).toHaveBeenCalledTimes(2);
    expect(patchTool.execute).toHaveBeenCalledOnce();
    expect(result.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "Ready" }],
    });
  });

  it("re-enters preparing after a text-only turn when console errors still need fixing", async () => {
    const ids = new SequentialIdGenerator();
    const writeCallId = ids.next("tool-call");
    const fixCallId = ids.next("tool-call");
    const model = new ScriptedModel([
      [
        { type: "tool-call", callId: writeCallId, toolName: "write_file", input: { path: "src/App.tsx", content: "bad" } },
        { type: "finish", reason: "tool-calls" },
      ],
      [
        { type: "text-delta", delta: "Done" },
        { type: "finish", reason: "stop" },
      ],
      // Text-only acknowledgment after console errors — previously left state as
      // "streaming" and crashed on the next stream-started transition.
      [
        { type: "text-delta", delta: "I see the crash, fixing next." },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "tool-call", callId: fixCallId, toolName: "patch_file", input: { path: "src/App.tsx", patches: [] } },
        { type: "finish", reason: "tool-calls" },
      ],
      [
        { type: "text-delta", delta: "Fixed" },
        { type: "finish", reason: "stop" },
      ],
      [
        { type: "text-delta", delta: "Ready" },
        { type: "finish", reason: "stop" },
      ],
    ]);
    let consoleChecks = 0;
    const mutationTool: AgentTool = {
      definition: { name: "write_file", description: "Write", inputSchema: {} },
      execute: vi.fn(async () => ({ ok: true as const, value: { revision: 2, changes: [] } })),
    };
    const patchTool: AgentTool = {
      definition: { name: "patch_file", description: "Patch", inputSchema: {} },
      execute: vi.fn(async () => ({ ok: true as const, value: { revision: 3, changes: [] } })),
    };
    const consoleTool: AgentTool = {
      definition: { name: "get_console_logs", description: "Console", inputSchema: {} },
      execute: vi.fn(async () => {
        consoleChecks += 1;
        return {
          ok: true as const,
          value: {
            revision: consoleChecks === 1 ? 2 : 3,
            status: "ready",
            logs: consoleChecks === 1
              ? [{ method: "error", data: ["An error occurred in the <App> component."] }]
              : [],
          },
        };
      }),
    };
    const controller = new AgentRunController(
      model,
      new ToolRegistry([mutationTool, patchTool, consoleTool]),
      ids,
      new FixedClock(100),
    );
    const states: string[] = [];
    const result = await controller.run([], {
      onStateChange: (state) => states.push(state.status),
    });

    expect(result.state).toMatchObject({ status: "completed" });
    expect(states).not.toContain("failed");
    expect(patchTool.execute).toHaveBeenCalledOnce();
    expect(result.messages.some((message) => (
      message.role === "user" &&
      message.content.some((block) => (
        block.type === "text" && block.text.includes("preview console still reports errors")
      ))
    ))).toBe(true);
    expect(result.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "Ready" }],
    });
  });

  it("stops a model request after five minutes when the provider ignores abort", async () => {
    vi.useFakeTimers();
    try {
      let markStarted!: () => void;
      const started = new Promise<void>((resolve) => { markStarted = resolve; });
      let modelSignal: AbortSignal | undefined;
      const model: LanguageModelPort = {
        async *stream(request) {
          markStarted();
          modelSignal = request.signal;
          await new Promise<void>(() => {});
          yield { type: "finish", reason: "stop" };
        },
      };
      const controller = new AgentRunController(
        model, new ToolRegistry(), new SequentialIdGenerator(), new FixedClock(100),
      );
      const run = controller.run([]);
      await started;
      await vi.advanceTimersByTimeAsync(ACTION_TIMEOUT_MS);
      const result = await run;
      expect(result.state).toMatchObject({
        status: "failed",
        error: { code: "action-timeout" },
      });
      expect(modelSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops a tool action after five minutes when the tool ignores abort", async () => {
    vi.useFakeTimers();
    try {
      const ids = new SequentialIdGenerator();
      const model = new ScriptedModel([[
        { type: "tool-call", callId: ids.next("tool-call"), toolName: "stuck", input: {} },
        { type: "finish", reason: "tool-calls" },
      ]]);
      let markStarted!: () => void;
      const started = new Promise<void>((resolve) => { markStarted = resolve; });
      let toolSignal: AbortSignal | undefined;
      const stuckTool: AgentTool = {
        definition: { name: "stuck", description: "Never resolves", inputSchema: {} },
        execute: vi.fn((_input, context) => {
          markStarted();
          toolSignal = context.signal;
          return new Promise<ToolExecutionResult>(() => {});
        }),
      };
      const controller = new AgentRunController(
        model, new ToolRegistry([stuckTool]), ids, new FixedClock(100),
      );
      const run = controller.run([]);
      await started;
      await vi.advanceTimersByTimeAsync(ACTION_TIMEOUT_MS);
      const result = await run;
      expect(stuckTool.execute).toHaveBeenCalledOnce();
      expect(result.state).toMatchObject({
        status: "failed",
        error: { code: "action-timeout" },
      });
      expect(toolSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
