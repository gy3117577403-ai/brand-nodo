import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { CreditCard, Settings, UserRound } from "lucide-react";
import { NotificationCenter, type NotificationItem } from "./arc/notification-center/notification-center";
import { UserMenu, type ThemePreference } from "./arc/user-menu/user-menu";

interface WorkspaceHeaderOptions {
  ownerId: string;
  name: string;
  notifications: NotificationItem[];
  appearance: {
    preference: ThemePreference;
    select: (preference: ThemePreference) => void;
  };
  onProfile: () => void;
  onNavigate: (event: MouseEvent) => void;
}

type HeaderSurface = "account" | "notifications";

function WorkspaceHeader({ ownerId, name, notifications, appearance, onProfile, onNavigate }: WorkspaceHeaderOptions) {
  const [surface, setSurface] = useState<HeaderSurface | null>(null);
  const storagePrefix = "brand-nodo.notifications.read." + ownerId + ".";
  const [readIds, setReadIds] = useState(() => {
    const initial = new Set(notifications.filter(item => item.read).map(item => item.id));
    try {
      for (const item of notifications) {
        if (localStorage.getItem(storagePrefix + item.id) === "1") initial.add(item.id);
      }
    } catch {
      // Notifications remain usable when local storage is unavailable.
    }
    return initial;
  });

  useEffect(() => {
    const close = () => setSurface(null);
    window.addEventListener("popstate", close);
    return () => window.removeEventListener("popstate", close);
  }, []);

  function changeSurface(next: HeaderSurface, open: boolean) {
    if (open) setSurface(next);
    else setSurface(current => current === next ? null : current);
  }

  function markRead(ids: string[]) {
    setReadIds(current => new Set([...current, ...ids]));
    try {
      for (const id of ids) localStorage.setItem(storagePrefix + id, "1");
    } catch {
      // Keep the read state in the current page.
    }
  }

  return (
    <NotificationCenter
      notifications={notifications.map(item => ({ ...item, read: readIds.has(item.id) }))}
      open={surface === "notifications"}
      onOpenChange={open => changeSurface("notifications", open)}
      onRead={markRead}
      onNavigate={onNavigate}
    >
      <div className="workspace-account" id="workspace-account">
        <UserMenu
          className="workspace-account-trigger"
          user={{ name, caption: "当前账号" }}
          showName
          open={surface === "account"}
          onOpenChange={open => changeSurface("account", open)}
          defaultTheme={appearance.preference}
          onThemeChange={appearance.select}
          showSignOut
          items={[
            { label: "个人资料", icon: <UserRound size={16} strokeWidth={1.75} />, onSelect: onProfile },
            { label: "设置", icon: <Settings size={16} strokeWidth={1.75} />, disabled: true, title: "设置功能待接入" },
            { label: "账单", icon: <CreditCard size={16} strokeWidth={1.75} />, disabled: true, title: "账单功能待接入" }
          ]}
        />
      </div>
    </NotificationCenter>
  );
}

export function mountWorkspaceHeader(host: HTMLElement, options: WorkspaceHeaderOptions) {
  createRoot(host).render(<WorkspaceHeader {...options} />);
}
