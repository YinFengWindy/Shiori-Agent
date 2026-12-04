/** Actual generated document names and read results from the active provider. */
export type RoleMemoryDocumentName = import("../api/responses.generated").ClientMemoryDocument["name"];
export type RoleMemoryDocument = import("../api/responses.generated").ClientMemoryDocument;
export type RoleMemoryDocumentsPayload = import("../api/responses.generated").ClientMemoryDocuments;
/** A memory page tab: the semantic timeline or one Markdown document. */
export type MemoryTab = "timeline" | RoleMemoryDocumentName;

/** Document tabs in navigation order, after the timeline. */
export const memoryDocumentTabs: ReadonlyArray<{ name: RoleMemoryDocumentName; label: string }> = [
  { name: "SELF.md", label: "自我" },
  { name: "MEMORY.md", label: "长期" },
  { name: "HISTORY.md", label: "经历" },
  { name: "RECENT_CONTEXT.md", label: "近期" },
  { name: "PENDING.md", label: "待整理" },
];
