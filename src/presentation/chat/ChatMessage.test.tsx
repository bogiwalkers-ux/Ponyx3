import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AssistantMessage, MessageId, ToolMessage, UserMessage } from "@/domain/conversation";
import { ChatMessage } from "./ChatMessage";

vi.mock("../runtime", () => ({
  useApplication: () => ({
    database: { settings: { system: { language: "en" } } },
  }),
}));

const toolResults = new Map<string, ToolMessage>();

describe("ChatMessage Send to Build action", () => {
  it("does not render the action on user messages", () => {
    const message: UserMessage = {
      id: "user-message" as MessageId,
      role: "user",
      createdAt: 1,
      content: [{ type: "text", text: "Build a landing page" }],
    };

    const html = renderToStaticMarkup(
      createElement(ChatMessage, {
        message,
        toolResults,
        onSendToBuild: () => undefined,
      }),
    );

    expect(html).toContain("Build a landing page");
    expect(html).not.toContain("Kirim ke Build");
  });

  it("renders the action on non-empty assistant replies", () => {
    const message: AssistantMessage = {
      id: "assistant-message" as MessageId,
      role: "assistant",
      createdAt: 2,
      content: [{ type: "text", text: "Here is the generated plan." }],
    };

    const html = renderToStaticMarkup(
      createElement(ChatMessage, {
        message,
        toolResults,
        onSendToBuild: () => undefined,
      }),
    );

    expect(html).toContain("Here is the generated plan.");
    expect(html).toContain("Kirim ke Build");
  });

  it("does not render the action for an empty assistant reply", () => {
    const message: AssistantMessage = {
      id: "assistant-empty" as MessageId,
      role: "assistant",
      createdAt: 3,
      content: [{ type: "text", text: "  \n  " }],
    };

    const html = renderToStaticMarkup(
      createElement(ChatMessage, {
        message,
        toolResults,
        onSendToBuild: () => undefined,
      }),
    );

    expect(html).not.toContain("Kirim ke Build");
  });
});
