import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { win32 } from "node:path";
import type { ResolveClientResource } from "../assets/clientResourceIO.js";
import type { ToastContent, ToastGroup, ToastHost } from "./groups.js";
import type { WindowsNotificationIdentity } from "./windowsIdentity.js";
import { windowsNotificationToast } from "./windowsToast.js";

// Electron's Notification history/removal by ID is macOS-only. Windows PowerShell
// provides the OS WinRT projection without shipping a native module or executing
// writable scripts. This command is constant: even XML is data on stdin, not argv.
const toastCommand = String.raw`
$ErrorActionPreference = 'Stop'
$operation = [Console]::ReadLine()
$appId = [Console]::ReadLine()
$group = [Console]::ReadLine()
$tag = [Console]::ReadLine()
$manager = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime]
if ($operation -ceq 'remove') {
  $manager::History.Remove($tag, $group, $appId)
} elseif ($operation -ceq 'contains' -or $operation -ceq 'refresh') {
  $present = $false
  foreach ($entry in $manager::History.GetHistory($appId)) {
    if ($entry.Group -ceq $group -and $entry.Tag -ceq $tag) { $present = $true; break }
  }
  if (!$present) { [Console]::Write('absent'); exit 0 }
}
if ($operation -ceq 'post' -or $operation -ceq 'refresh') {
  $notifier = $manager::CreateToastNotifier($appId)
  if ($notifier.Setting -ne [Windows.UI.Notifications.NotificationSetting]::Enabled) { exit 2 }
  [Console]::Write('!')
  $content = [Console]::ReadLine()
  if (!$content) { [Console]::Write('cancelled'); exit 0 }
  $xml = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType=WindowsRuntime]::new()
  $xml.LoadXml([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($content)))
  $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
  $toast.Group = $group
  $toast.Tag = $tag
  $toast.SuppressPopup = $operation -ceq 'refresh'
  $notifier.Show($toast)
}
[Console]::Write('ok')
`;

type NativeToast = {
  operation: "contains" | "remove" | "post" | "refresh";
  appId: string;
  group: string;
  tag: string;
  xml?: string;
  current?: () => boolean;
};

function runToast(request: NativeToast) {
  const root = process.env.SystemRoot;
  if (!root || !/^[a-z]:\\/i.test(root)) throw new Error("Missing Windows system directory");
  const executable = win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return new Promise<boolean>((resolve, reject) => {
    const { operation, appId, group, tag, xml } = request;
    const failed = () => reject(new Error(`Windows notification ${operation} failed`));
    const child = execFile(executable, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", toastCommand],
      { windowsHide: true, timeout: 10_000, maxBuffer: 8192, encoding: "utf8" }, (error, stdout) => {
        if (error) failed();
        else if (stdout === "!cancelled" || stdout === "absent") resolve(false);
        else if (stdout === (xml ? "!ok" : "ok")) resolve(true);
        else failed();
      });
    child.stdin!.once("error", failed);
    const address = [operation, appId, group, tag, ""].join("\n");
    if (!xml) {
      child.stdin!.end(address);
      return;
    }
    // WinRT startup can outlast a read, navigation or disconnect. Do not send
    // content until the worker is ready and main has rechecked the live lease.
    child.stdout!.once("data", chunk => {
      if (chunk.toString() !== "!") return;
      try {
        child.stdin!.end(request.current?.() ? Buffer.from(xml, "utf8").toString("base64") + "\n" : "\n");
      } catch (error) {
        child.stdin!.end();
        reject(error);
      }
    });
    child.stdin!.write(address);
  });
}

function key(...parts: string[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 16);
}

async function avatarPath(avatar: ToastContent["avatar"], resolve: ResolveClientResource) {
  if (avatar?.kind !== "image" || avatar.availability !== "available") return null;
  try {
    // No URL loading, UNC paths, device names, data streams or renderer-provided paths.
    const local = await resolve(avatar.id);
    if (local.version !== avatar.version || !["image/png", "image/jpeg"].includes(local.mime_type)
      || local.size_bytes > local.read_limit_bytes || !/^[a-z]:\\[^:]+\.(png|jpg|jpeg)$/i.test(local.canonical_path)) return null;
    return local.canonical_path;
  } catch {
    // Avatar revocation or deletion must not prevent delivery of the text preview.
    return null;
  }
}

/** Scope every operation to this installed identity, local profile, instance and role. */
export function windowsToasts(
  identity: WindowsNotificationIdentity, resolve: ResolveClientResource, run = runToast,
): ToastHost {
  function address({ instanceId, roleId }: ToastGroup) {
    return { appId: identity.appId, group: key(...identity.arguments, instanceId), tag: key(instanceId, roleId) };
  }
  return {
    contains: group => run({ operation: "contains", ...address(group) }),
    async remove(group) {
      await run({ operation: "remove", ...address(group) });
    },
    async show(group, { token, title, body, quiet, avatar }, current) {
      const iconPath = await avatarPath(avatar, resolve) ?? identity.iconPath;
      if (!current()) return undefined;
      const xml = windowsNotificationToast({ protocol: identity.protocol, token, title, body, quiet, iconPath });
      let cancelled = false;
      const submitted = await run({ operation: quiet ? "refresh" : "post", ...address(group), xml,
        current: () => {
          cancelled = !current();
          return !cancelled;
        },
      });
      return cancelled ? undefined : submitted;
    },
  };
}
