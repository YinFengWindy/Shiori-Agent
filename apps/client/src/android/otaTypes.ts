/** The native owner reports installed code separately from the APK and selected backend. */
export type AndroidBundleVersion = {
  id: string;
  sourceRevision: string;
  sequence: number;
  embedded: boolean;
};

/** Read-only native update state; web code never chooses an archive or download URL. */
export type AndroidUpdateSnapshot = {
  enabled: boolean;
  channel: "preview" | "stable";
  runtime: number;
  clientApi: number;
  storageEpoch: number;
  current: AndroidBundleVersion;
  staged: AndroidBundleVersion | null;
  phase: "idle" | "checking" | "downloading" | "ready" | "error" | "rolled-back";
  error: string | null;
  bootToken: string | null;
  trial: boolean;
};
