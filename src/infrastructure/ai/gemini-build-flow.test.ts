import { afterEach, describe, expect, it, vi } from "vitest";
import { FixedClock } from "@/shared/clock";
import { SequentialIdGenerator } from "@/shared/id";
import {
  AppDatabaseRepository,
  InMemoryKeyValueStorage,
  createEmptyDatabase,
} from "@/infrastructure/persistence";
import { PreviewCoordinator } from "@/application/preview";
import { ApplicationSession } from "@/application/session";
import { CodingAgentService } from "@/application/agent/coding-agent-service";
import { AiSdkLanguageModelAdapter } from "./ai-sdk-language-model";
import { createAiProviderRuntime } from "./provider-factory";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Gemini-backed Build flow", () => {
  it("runs a Build request through Gemini, executes write_file, and persists the project", async () => {
    const generatedHtml = "<!doctype html><html><body><h1>PONYX3 Build verified</h1></body></html>";
    const responses = [
      {
        candidates: [{
          content: {
            role: "model",
            parts: [{
              functionCall: {
                name: "write_file",
                args: { path: "index.html", content: generatedHtml },
              },
            }],
          },
          finishReason: "STOP",
          index: 0,
        }],
      },
      {
        candidates: [{
          content: {
            role: "model",
            parts: [{ text: "The page has been created and saved to the project." }],
          },
          finishReason: "STOP",
          index: 0,
        }],
      },
      {
        candidates: [{
          content: {
            role: "model",
            parts: [{ text: "The preview check is clear. Build completed successfully." }],
          },
          finishReason: "STOP",
          index: 0,
        }],
      },
    ];
    const fetchMock = vi.fn(async () => {
      const payload = responses.shift();
      if (!payload) throw new Error("Unexpected extra Gemini request");
      return new Response(
        `data: ${JSON.stringify(payload)}\n\n`,
        { status: 200, headers: { "content-type": "text/event-stream" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const provider = createAiProviderRuntime({
      type: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: "test-only-gemini-key",
      model: "gemini-3.5-flash-lite",
    });
    const model = new AiSdkLanguageModelAdapter({
      model: provider.model,
      providerType: "google",
      providerOptions: provider.providerOptions,
      providerTools: provider.providerTools,
      providerManagedToolNames: provider.providerManagedToolNames,
    });

    const ids = new SequentialIdGenerator();
    const clock = new FixedClock(100);
    const session = new ApplicationSession(
      createEmptyDatabase(1),
      new AppDatabaseRepository(new InMemoryKeyValueStorage()),
      ids,
      clock,
    );
    const created = await session.createConversation();
    if (!created.ok) throw new Error("Could not create test conversation");

    const preview = new PreviewCoordinator();
    preview.subscribeCommands((command) => {
      preview.markReady({
        conversationId: command.conversationId,
        revision: command.revision,
      });
    });
    const service = new CodingAgentService(session, model, preview, ids, clock);

    const result = await service.run(created.value, [{
      type: "text",
      text: "Build a simple HTML page with the heading PONYX3 Build verified.",
    }]);

    expect(result).toMatchObject({
      ok: true,
      value: { state: { status: "completed" } },
    });
    expect(session.snapshot().conversations[created.value].project.files).toEqual({
      "index.html": generatedHtml,
    });
    expect(session.snapshot().conversations[created.value].conversation.messages.map((message) => message.role))
      .toContain("tool");
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const firstCall = fetchMock.mock.calls[0] as unknown as [RequestInfo | URL, RequestInit];
    const secondCall = fetchMock.mock.calls[1] as unknown as [RequestInfo | URL, RequestInit];
    const firstBody = JSON.parse(String(firstCall[1]?.body)) as {
      contents: Array<{ role: string; parts: Array<{ text?: string }> }>;
      tools?: unknown[];
    };
    const secondBody = JSON.parse(String(secondCall[1]?.body)) as {
      contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    };
    expect(firstBody.contents[0]?.parts[0]?.text).toContain("Build a simple HTML page");
    expect(firstBody.tools).toBeDefined();
    expect(secondBody.contents.some((entry) =>
      entry.parts.some((part) => "functionCall" in part),
    )).toBe(true);
    expect(secondBody.contents.some((entry) =>
      entry.parts.some((part) => "functionResponse" in part),
    )).toBe(true);

    const [requestUrl, requestInit] = firstCall;
    expect(String(requestUrl)).toContain("/models/gemini-3.5-flash-lite:streamGenerateContent");
    expect(new Headers(requestInit.headers).get("x-goog-api-key")).toBe("test-only-gemini-key");
  });
});
