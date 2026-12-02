import { useRef, useState } from "react";
import { useClientResources } from "../resources/useClientResources";

/** Renew expired grants once per URL; permanent failures retain an explicit retry action. */
export function useChatMediaSource(reference: string) {
  const host = useClientResources();
  const url = host.assetUrl(reference);
  const renewed = useRef("");
  const [attempt, setAttempt] = useState(0);
  const [failedUrl, setFailedUrl] = useState("");
  const failed = !url || failedUrl === url;
  async function retry() {
    try {
      if (host.refreshMedia) await host.refreshMedia([reference]);
      setFailedUrl("");
      setAttempt(value => value + 1);
    } catch (error) {
      host.reportError(error instanceof Error ? error.message : String(error));
    }
  }
  function onError() {
    setFailedUrl(url);
    if (renewed.current === url || !host.refreshMedia) return;
    renewed.current = url;
    void retry();
  }
  return { url, attempt, failed, onError, onLoad: () => setFailedUrl(""), retry };
}
