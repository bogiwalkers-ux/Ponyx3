import { describe, expect, it } from "vitest";
import type { ConversationId } from "@/domain/conversation";
import type { PersistedConversation } from "@/infrastructure/persistence";
import { groupSidebarConversations, sortSidebarConversations } from "./session-sidebar-model";

function project(id: string, pinned: boolean, updatedAt: number): PersistedConversation {
  return {
    conversation: {
      id: id as ConversationId,
      title: id,
      messages: [],
      projectRevision: 0,
      template: "vite-react-ts",
      pinned,
      archived: false,
      createdAt: 1,
      updatedAt,
    },
    project: { revision: 0, files: {}, directories: [], initialized: false },
  };
}

describe("sortSidebarConversations", () => {
  it("puts pinned projects first, then sorts each group by recent activity", () => {
    const result = sortSidebarConversations([
      project("recent", false, 30),
      project("pinned-old", true, 10),
      project("old", false, 5),
      project("pinned-new", true, 20),
    ]);

    expect(result.map((item) => item.conversation.id)).toEqual([
      "pinned-new",
      "pinned-old",
      "recent",
      "old",
    ]);
  });

  it("does not mutate the source array", () => {
    const source = [project("a", false, 1), project("b", true, 2)];
    const original = [...source];

    sortSidebarConversations(source);

    expect(source).toEqual(original);
  });
});

describe("groupSidebarConversations", () => {
  it("keeps archived projects out of the active list and available in the archive list", () => {
    const groups = groupSidebarConversations([
      project("active", false, 10),
      { ...project("archived", false, 20), conversation: { ...project("archived", false, 20).conversation, archived: true } },
    ]);

    expect(groups.active.map((item) => item.conversation.id)).toEqual(["active"]);
    expect(groups.archived.map((item) => item.conversation.id)).toEqual(["archived"]);
  });
});
