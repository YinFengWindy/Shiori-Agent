import { useEffect, useEffectEvent } from "react";
import { useClientResources } from "./useClientResources";

/** Restore metadata for pending journal/draft references without reuploading or sending. */
export function usePreparedAttachmentResources(references: readonly string[]) {
  const host = useClientResources();
  const missing = JSON.stringify(references.filter(reference => !host.mediaInfo(reference)));
  const restore = useEffectEvent(async (ids: string[]) => {
    try { await host.describeAttachments(ids); }
    catch (error) { host.reportError(error instanceof Error ? error.message : String(error)); }
  });
  useEffect(() => {
    const ids: string[] = JSON.parse(missing);
    if (ids.length) void restore(ids);
  }, [missing, host.draftScope]);
  return host;
}
