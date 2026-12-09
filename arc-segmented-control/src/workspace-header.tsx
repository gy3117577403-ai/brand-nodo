import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeftRight, CreditCard, Settings, UserRound } from "lucide-react";
import { NotificationCenter, type NotificationItem } from "./arc/notification-center/notification-center";
import { UserMenu, type ThemePreference } from "./arc/user-menu/user-menu";
import { WorkspaceMeetings } from "./meetings/workspace-meetings";

const workspaceRoleLabels = {
  sales: "销售人员",
  supervisor: "销售主管",
  engineering: "技术人员",
  "engineering-supervisor": "技术主管",
} as const;

export type WorkspaceRole = keyof typeof workspaceRoleLabels;

interface WorkspaceHeaderOptions {
  ownerId: string;
  name: string;
  meetingPeople?: readonly string[];
  notifications: NotificationItem[];
  appearance: {
    preference: ThemePreference;
    select: (preference: ThemePreference) => void;
  };
  onProfile: () => void;
  onNavigate: (event: MouseEvent) => void;
  workspaceRole?: WorkspaceRole;
  onRoleChange?: (role: WorkspaceRole) => Promise<void>;
}

type HeaderSurface = "account" | "notifications" | "meetings";

function WorkspaceHeader({ ownerId, name, meetingPeople = [name], notifications, appearance, onProfile, onNavigate,
  workspaceRole, onRoleChange }: WorkspaceHeaderOptions) {
  const [surface, setSurface] = useState<HeaderSurface | null>(null);
  const [switching, setSwitching] = useState(false);
  const [roleError, setRoleError] = useState("");
  async function switchRole(nextRole: WorkspaceRole) {
    if (!onRoleChange || switching) return;
    setRoleError("");
    setSwitching(true);
    try {
      await onRoleChange(nextRole);
    } catch (error) {
      setRoleError(error instanceof Error ? error.message : "角色切换失败，请重试。");
      setSwitching(false);
    }
  }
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

  function changeSurface(next: HeaderSurface, open: boolean) {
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
    <>
      <WorkspaceMeetings
        ownerId={ownerId}
        ownerName={name}
        people={meetingPeople}
        open={surface === "meetings"}
        onOpenChange={open => changeSurface("meetings", open)}
      />
      <NotificationCenter
        notifications={initialNotifications}
        open={surface === "notifications"}
        onOpenChange={open => changeSurface("notifications", open)}
        onReadChange={(item, read) => rememberNotification(item.id, read ? "1" : "0")}
        onDismiss={item => rememberNotification(item.id, "dismissed")}
        onNavigate={onNavigate}
      >
        <div className="workspace-account" id="workspace-account">
          <UserMenu
            className="workspace-account-trigger"
            user={{ name, caption: workspaceRole ? "当前账号 · " + workspaceRoleLabels[workspaceRole] : "当前账号" }}
            showName
            open={surface === "account"}
            onOpenChange={open => changeSurface("account", open)}
            defaultTheme={appearance.preference}
            onThemeChange={appearance.select}
            showSignOut
            items={[
              ...(onRoleChange ? (Object.keys(workspaceRoleLabels) as WorkspaceRole[]).filter(role => role !== workspaceRole).map(role => ({
                label: "切换为" + workspaceRoleLabels[role],
                icon: <ArrowLeftRight size={16} strokeWidth={1.75} aria-hidden="true" />,
                onSelect: () => void switchRole(role),
                disabled: switching,
              })) : []),
              { label: "个人资料", icon: <UserRound size={16} strokeWidth={1.75} />, onSelect: onProfile },
              { label: "设置", icon: <Settings size={16} strokeWidth={1.75} />, disabled: true, title: "设置功能待接入" },
              { label: "账单", icon: <CreditCard size={16} strokeWidth={1.75} />, disabled: true, title: "账单功能待接入" }
            ]}
          />
          {roleError && <span className="workspace-role-error" role="alert">{roleError}</span>}
        </div>
      </NotificationCenter>
    </>
  );
}

export function mountWorkspaceHeader(host: HTMLElement, options: WorkspaceHeaderOptions) {
  createRoot(host).render(<WorkspaceHeader {...options} />);
}
