import { NotificationNavigation } from "./navigation.js";
import type { NotificationDestination } from "./contract.js";

/** Never place a role, message, path or executable argument in an OS activation. */
export function notificationActivationUrl(protocol: string, token: string) {
  return `${protocol}://notification/chat?token=${token}`;
}

/** Cold launches may precede both checkpoint loading and renderer initialization. */
export class NotificationActivation {
  readonly navigation = new NotificationNavigation();
  private ready = false;
  private revealRequested = false;
  private queuedToken: string | null = null;
  private receive: ((token: string) => void) | null = null;

  constructor(private readonly protocol: string | null, private readonly revealWindow: () => void) {}

  /** Legacy role-only URIs cannot authenticate a destination. Accept only canonical opaque IDs. */
  handleArguments(args: readonly string[]) {
    if (!this.protocol) return false;
    for (const arg of [...args].reverse()) {
      const token = arg.slice(-32);
      if (!/^[a-f0-9]{32}$/.test(token) || arg !== notificationActivationUrl(this.protocol, token)) continue;
      if (this.receive) this.receive(token);
      else this.queuedToken = token;
      return true;
    }
    return false;
  }

  /** Resolve saved IDs through the same consumer for both launch paths. */
  bind(receive: (token: string) => void) {
    this.receive = receive;
    if (this.queuedToken) receive(this.queuedToken);
    this.queuedToken = null;
    return () => { this.receive = null; };
  }

  /** Only called after checking the saved scope against the authenticated bridge. */
  openChat(destination: NotificationDestination) {
    this.navigation.select(destination);
    this.requestWindow();
  }

  /** Ordinary second launches also wait for main-process initialization before creating a window. */
  requestWindow() {
    this.revealRequested = true;
    this.flush();
  }

  /** Called only after the IPC handlers and desktop window dependencies have been installed. */
  markReady() {
    this.ready = true;
    this.flush();
  }

  private flush() {
    if (!this.ready || !this.revealRequested) return;
    this.revealWindow();
    this.revealRequested = false;
  }
}
