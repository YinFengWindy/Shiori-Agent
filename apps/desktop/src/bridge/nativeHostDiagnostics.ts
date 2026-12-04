import type { DesktopBridgeClient } from "./bridgeClient.js";
import type { DesktopUpdateController } from "../updateController.js";
import type { NativeDiagnosticResult } from "./nativeProtocol.generated.js";

/** Collects only fixed, safe facts from the actual main owners, never log files or paths. */
export function collectNativeDiagnostics(bridge: Pick<DesktopBridgeClient, "isRunning">, updater: DesktopUpdateController): NativeDiagnosticResult {
  const state = updater.getState();
  return { truncated: false, rows: [
    { component: "host", code: "platform", value: process.platform },
    { component: "host", code: "architecture", value: process.arch },
    { component: "host", code: "uptime_seconds", value: Math.floor(process.uptime()) },
    { component: "host", code: "heap_used_bytes", value: process.memoryUsage().heapUsed },
    { component: "transport", code: "backend_running", value: bridge.isRunning() },
    { component: "updater", code: "phase", value: state.phase },
    { component: "updater", code: "revision", value: state.revision },
    { component: "updater", code: "progress", value: Math.round(state.progress) },
  ] };
}
