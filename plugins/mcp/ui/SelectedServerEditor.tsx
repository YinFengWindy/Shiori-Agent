import { useEffect, useState, type ComponentProps } from "react";
import { compactGhostButtonClass, errorMessage, type PluginRpcClient } from "@yinfengwindy/shiori-sdk";
import { rpcMethods } from "../rpcMethods.generated";
import { ServerEditor } from "./ServerEditor";
import type { McpEditorCredentials, McpServer } from "./types";

/** Load the selected revision before presenting any editable credential fields. */
export function SelectedServerEditor({ client, instanceId, server, ...actions }: Omit<ComponentProps<typeof ServerEditor>, "credentials" | "server"> & {
  client: PluginRpcClient; instanceId: string; server: McpServer;
}) {
  const [credentials, setCredentials] = useState<McpEditorCredentials | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    client.call<McpEditorCredentials>(rpcMethods["servers.edit"], {
      instance_id: instanceId, server_id: server.id, expected_revision: server.revision,
    }).then(value => { if (active) setCredentials(value); }, cause => { if (active) setError(errorMessage(cause)); });
    return () => { active = false; };
  }, [client, instanceId, server.id, server.revision]);
  if (credentials) return <ServerEditor server={server} credentials={credentials} {...actions} />;
  return <div>
    {error ? <span role="alert">{error}</span> : <span role="status">正在读取服务器设置…</span>}
    <button type="button" className={compactGhostButtonClass} onClick={actions.cancel}>取消</button>
  </div>;
}
