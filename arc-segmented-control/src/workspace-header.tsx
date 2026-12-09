import { useEffect, useState } from "react";
import { CreditCard, Settings, UserRound } from "lucide-react";
import { NotificationCenter, type NotificationItem } from "./arc/notification-center/notification-center";
import { UserMenu, type ThemePreference } from "./arc/user-menu/user-menu";
import { WorkspaceMeetings } from "./meetings/workspace-meetings";

export interface WorkspaceToolsOptions {
  ownerId: string;
  name: string;
  previewRole?: boolean;
  meetingPeople?: readonly string[];
  notifications: NotificationItem[];
  appearance: {
    preference: ThemePreference;
    select: (preference: ThemePreference) => void;
  };
  onProfile: () => void;
  onNavigate: (event: MouseEvent) => void;
}

type ToolSurface = "account" | "notifications" | "meetings";

export function WorkspaceTools({ ownerId, name, previewRole = false, meetingPeople = [name], notifications, appearance, onProfile, onNavigate }: WorkspaceToolsOptions) {
  const [surface, setSurface] = useState<ToolSurface | null>(null);
  const storagePrefix = "brand-nodo.notifications.read." + ownerId + ".";
  const [initialNotifications] = useState(() => {
    try {
      return notifications.flatMap(item => {
        const saved = localStorage.getItem(storagePrefix + item.id);
        if (saved === "dismissed") return [];
        return [{ ...item, read: saved === null ? item.read : saved === "1" }];
      });
    } catch {
      return notifications;
    }
  });

  useEffect(() => {
    const close = () => setSurface(null);
    window.addEventListener("popstate", close);
    return () => window.removeEventListener("popstate", close);
  }, []);

  function changeSurface(next: ToolSurface, open: boolean) {
    if (open) setSurface(next);
    else setSurface(current => current === next ? null : current);
  }

  function rememberNotification(id: string, status: "0" | "1" | "dismissed") {
    try {
      localStorage.setItem(storagePrefix + id, status);
    } catch {
      // Arc still retains the notification state for this page.
    }
  }

  return (
    <div className="workspace-rail-tools" aria-label="工作区工具">
      <div className="workspace-rail-shortcuts">
        <WorkspaceMeetings
          ownerId={ownerId}
          ownerName={name}
          people={meetingPeople}
          open={surface === "meetings"}
          onOpenChange={open => changeSurface("meetings", open)}
        />
        <div className="workspace-rail-notifications">
          <NotificationCenter
            notifications={initialNotifications}
            open={surface === "notifications"}
            onOpenChange={open => changeSurface("notifications", open)}
            onReadChange={(item, read) => rememberNotification(item.id, read ? "1" : "0")}
            onDismiss={item => rememberNotification(item.id, "dismissed")}
            onNavigate={onNavigate}
            placement="sidebar"
          />
        </div>
      </div>
      <div className="workspace-account" id="workspace-account">
        <UserMenu
          className="workspace-account-trigger"
          user={{ name, caption: previewRole ? "岗位预览" : "当前账号" }}
          side="right"
          showName
          open={surface === "account"}
          onOpenChange={open => changeSurface("account", open)}
          defaultTheme={appearance.preference}
          onThemeChange={appearance.select}
          showSignOut={!previewRole}
          items={[
            { label: "个人资料", icon: <UserRound size={16} strokeWidth={1.75} />, onSelect: onProfile },
            { label: "设置", icon: <Settings size={16} strokeWidth={1.75} />, disabled: true, title: "设置功能待接入" },
            { label: "账单", icon: <CreditCard size={16} strokeWidth={1.75} />, disabled: true, title: "账单功能待接入" }
          ]}
        />
      </div>
    </div>
  );
}
