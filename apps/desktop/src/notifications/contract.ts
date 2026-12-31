/** The loaded conversation, not merely the selected role or focused window. */
export type NotificationViewing = {
  roleId: string;
  sessionKey: string;
};

/** Only main resolves the opaque OS activation into this exact persisted destination. */
export type NotificationDestination = NotificationViewing & {
  instanceId: string;
  generation: string;
  messageId: string;
};

/** Retained through renderer startup and reload, until successfully opened. */
export type NotificationChatTarget = NotificationDestination & { id: number };

/** Main-window notification navigation, including clicks received during reload. */
export type DesktopNotificationsApi = {
  setViewing(scope: NotificationViewing | null): void;
  getPending(): Promise<NotificationChatTarget | null>;
  acknowledge(id: number): Promise<void>;
  onClicked(listener: () => void): () => void;
};

/** Private main/preload channels for notification click delivery. */
export const notificationChannels = {
  viewing: "desktop:notification-viewing",
  pending: "desktop:notification-pending",
  acknowledge: "desktop:notification-acknowledge",
  clicked: "desktop:notification-clicked",
} as const;
