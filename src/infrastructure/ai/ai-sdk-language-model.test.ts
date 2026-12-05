import { afterEach, describe, expect, it, vi } from "vitest";
import type { MessageId } from "@/domain/conversation";
import type { ModelRequest } from "@/application/ports/language-model";
import { AiSdkLanguageModelAdapter } from "./ai-sdk-language-model";
import { createAiProviderRuntime } from "./provider-factory";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Gemini provider integration", () => {
  it("sends a model request through the Google provider and streams its response", async () => {
    const fetchMock = vi.fn(async () => new Response(
      [
        'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Gemini integration "}]},"index":0}]}',
        'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"passed."}]},"finishReason":"STOP","index":0}]}',
        "",
      ].join("\n\n"),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    ));
    vi.stubGlobal("fetch", fetchMock);

    const provider = createAiProviderRuntime({
      type: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: "test-gemini-key",
      model: "gemini-3.5-flash-lite",
    });
    const adapter = new AiSdkLanguageModelAdapter({
      model: provider.model,
      providerType: "google",
      providerOptions: provider.providerOptions,
      providerTools: provider.providerTools,
      providerManagedToolNames: provider.providerManagedToolNames,
    });
    const request: ModelRequest = {
      messages: [{
        id: "gemini-integration-user" as MessageId,
        role: "user",
        createdAt: 1,
        content: [{ type: "text", text: "Reply with a short integration test confirmation." }],
      }],
      tools: [],
      signal: new AbortController().signal,
    };

    const events = [];
    for await (const event of adapter.stream(request)) events.push(event);

    expect(events).toEqual([
      { type: "text-delta", delta: "Gemini integration " },
      { type: "text-delta", delta: "passed." },
      { type: "finish", reason: "stop" },
    ]);
    expect(fetchMock).toHaveBeenCalledOnce();

    const [input, init] = fetchMock.mock.calls[0] as unknown as [RequestInfo | URL, RequestInit];
    const url = String(input);
    expect(url).toContain("/models/gemini-3.5-flash-lite:streamGenerateContent");
    expect(new Headers(init.headers).get("x-goog-api-key")).toBe("test-gemini-key");
    const body = JSON.parse(String(init.body)) as {
      contents: Array<{ role: string; parts: Array<{ text: string }> }>;
    };
    expect(body.contents).toEqual([{
      role: "user",
      parts: [{ text: "Reply with a short integration test confirmation." }],
    }]);
  });
});
