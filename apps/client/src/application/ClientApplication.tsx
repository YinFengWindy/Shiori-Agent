import React, { createContext, useContext, type ReactNode } from "react";
import type { ChatContextOwner } from "../chat/chatContextOwner";
import type { SubscribeClientEvents } from "../api/clientEvents";
import type { ClientRequest } from "../api/clientApi";
import type { createClientResources } from "../resources/clientResources";
import type { ClientSessionStore } from "../session/clientSessionStore";

/** Existing connection owners, created by the shell outside navigable views. */
export type ClientApplicationServices = Readonly<{
  context: ChatContextOwner;
  request: ClientRequest;
  subscribeEvents: SubscribeClientEvents;
  sessions: ClientSessionStore;
  resources: ReturnType<typeof createClientResources>;
}>;

const ApplicationContext = createContext<ClientApplicationServices | null>(null);

/** Inject stable business owners without creating another state snapshot. */
export function ClientApplicationProvider({ services, children }: { services: ClientApplicationServices; children: ReactNode }) {
  return <ApplicationContext.Provider value={services}>{children}</ApplicationContext.Provider>;
}

/** Read the business connection installed by the current shell. */
export function useClientApplication(): ClientApplicationServices {
  const services = useContext(ApplicationContext);
  if (!services) throw new Error("ClientApplicationProvider is required");
  return services;
}
