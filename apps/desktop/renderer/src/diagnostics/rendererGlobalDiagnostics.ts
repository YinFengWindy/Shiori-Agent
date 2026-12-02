type RendererGlobalError = {
  kind: "error" | "unhandledrejection";
  message: string;
  stack?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
  details?: Record<string, unknown>;
};

function reportRendererGlobalError(payload: RendererGlobalError): void {
  const safe = redactDiagnosticPayload(payload);
  window.miraDesktop.reportRendererDiagnostic({ ...payload,
    message: typeof safe.message === "string" ? safe.message : "renderer error",
    stack: typeof safe.stack === "string" ? safe.stack : undefined,
    filename: typeof safe.filename === "string" ? safe.filename : undefined,
    details: safe,
  });
}

/** Registers process-wide renderer error reporting before React mounts. */
export function registerRendererGlobalDiagnostics(): void {
  window.addEventListener("error", (event) => {
    reportRendererGlobalError({
      kind: "error",
      message: event.message || "renderer error",
      stack: event.error instanceof Error ? event.error.stack : undefined,
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
      details: { error: event.error },
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    reportRendererGlobalError({
      kind: "unhandledrejection",
      message: reason instanceof Error
        ? reason.message
        : String(reason ?? "renderer unhandled rejection"),
      stack: reason instanceof Error ? reason.stack : undefined,
      details: { reason },
    });
  });
}
import { redactDiagnosticPayload } from "../../../src/diagnosticRedaction";
