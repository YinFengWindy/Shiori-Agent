import React from "react";
import { RoleMemoryPage } from "../../../../client/src/memory/RoleMemoryPage";
import { ReadStatusLine } from "../shared/feedback/ReadStatus";

/** Windows uses the same provider-scoped host page without a private roster dependency. */
export function RoleMemoryPanel({ roleId, bridgeReady }: { roleId: string; bridgeReady: boolean }) {
  return bridgeReady ? <RoleMemoryPage roleId={roleId} /> : <ReadStatusLine text="服务未连接" />;
}
