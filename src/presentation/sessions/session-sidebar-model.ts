import type { PersistedConversation } from "@/infrastructure/persistence";

export function sortSidebarConversations(
  conversations: readonly PersistedConversation[],
): PersistedConversation[] {
  return [...conversations].sort((left, right) => {
    const pinOrder = Number(right.conversation.pinned) - Number(left.conversation.pinned);
    return pinOrder || right.conversation.updatedAt - left.conversation.updatedAt;
  });
}

export function groupSidebarConversations(conversations: readonly PersistedConversation[]) {
  const sorted = sortSidebarConversations(conversations);
  return {
    active: sorted.filter(({ conversation }) => !conversation.archived),
    archived: sorted.filter(({ conversation }) => conversation.archived),
  };
}
