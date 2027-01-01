import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ApprovalNotice } from "./approval-notice";
import { MessageCenter } from "./message-center";
import { FlowTrial, trialHome, useTrialNavigation } from "./flow-trial";
import { Bell, MessagesSquare, CalendarDays, Repeat2, UserRound, KeyRound, FlaskConical, LogOut, Pin, Settings2 } from "lucide-react";
import { FloatingButtonGroup } from "./arc/floating-button-group/floating-button-group";
import { NotificationCenter, type NotificationItem } from "./arc/notification-center/notification-center";
import { UserMenu, type ThemePreference } from "./arc/user-menu/user-menu";
import { WorkspaceMeetings } from "./meetings/workspace-meetings";
import { AccountSettings } from "./account-settings";
import { portraitSource } from "./portrait";
import { accountCaption, PreviewAccountSwitch, workspaceLogin } from "./preview-account-switch";

export interface WorkspaceToolsOptions {
  ownerId: string;
  name: string;
  previewRole?: boolean;
  meetingPeople?: readonly string[];
  notifications: NotificationItem[];
  directNotifications?: boolean;
  appearance: {
    preference: ThemePreference;
    select: (preference: ThemePreference) => void;
  };
  onProfile: () => void;
  onNavigate: (event: MouseEvent) => void;
}

type ToolSurface = "messages" | "account" | "account-switch" | "profile" | "security" | "notifications" | "meetings";

export function WorkspaceTools({ ownerId, name, previewRole = false, meetingPeople = [name], notifications, directNotifications, appearance,
  onProfile, onNavigate, collapsed, compact, managePins, openPrefs }: WorkspaceToolsOptions & { collapsed: boolean; compact: boolean; managePins: () => void; openPrefs: () => void }) {
  const [surface, setSurface] = useState<ToolSurface | null>(null);
  const account = workspaceLogin();
  const trialNav = useTrialNavigation();
  const trial = account?.flowTrial;
  const [messageCount, setMessageCount] = useState(0);
  const messageTrigger = useRef<HTMLButtonElement>(null);
  const attachMessage = useCallback((icon: HTMLSpanElement | null) => {
    messageTrigger.current = icon?.closest("button") ?? null;
  }, []);
  const showMessages = useCallback((open:boolean) => {
    setSurface(current => open ? "messages" : current === "messages" ? null : current);
  }, []);
  const [avatar, setAvatar] = useState<string>();
  const canSwitch = account?.previewAccountSwitch === true;
  const logout = account && document.querySelector<HTMLFormElement>('form[action="/logout"]');
  useEffect(() => {
    if (!account) return;
    // A document restored from browser history may belong to the previous account.
    const restore = (event: PageTransitionEvent) => { if (event.persisted) location.reload(); };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, [account?.id]);
  const calendarTrigger = useRef<HTMLButtonElement>(null);
  const notificationTrigger = useRef<HTMLButtonElement>(null);
  const storagePrefix = "brand-nodo.notifications.read." + ownerId + ".";
  const [noticeRevision, setNoticeRevision] = useState(0);
  const notificationVersion = JSON.stringify([storagePrefix, noticeRevision,
    notifications.map(item => directNotifications ? [item.id, item.href, item.approvalNotice, item.orderId] : item.id)]);
  useEffect(() => {
    if (!directNotifications) return;
    const onRead = (event: Event) => {
      const detail = (event as CustomEvent<{ownerId: string; id: string}>).detail;
      if (detail?.ownerId === ownerId && detail.id) setNoticeRevision(value => value + 1);
    };
    const onStorage = (event: StorageEvent) => {
      if (!event.key?.startsWith(storagePrefix)) return;
      setNoticeRevision(value => value + 1);
      if (event.newValue === "1" || event.newValue === "dismissed") {
        const id = event.key.slice(storagePrefix.length);
        window.dispatchEvent(new CustomEvent("nodo:notice-seen", { detail: { ownerId, id } }));
      }
    };
    window.addEventListener("nodo:notice-read", onRead);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("nodo:notice-read", onRead);
      window.removeEventListener("storage", onStorage);
    };
  }, [directNotifications, ownerId, storagePrefix]);
  const initialNotifications = useMemo(() => {
    try {
      return notifications.flatMap(item => {
        const saved = localStorage.getItem(storagePrefix + item.id);
        if (saved === "dismissed") return [];
        return [{ ...item, read: saved === null ? item.read : saved === "1" }];
      });
    } catch {
      return notifications;
    }
  }, [notificationVersion, storagePrefix]);
  const [unreadCount, setUnreadCount] = useState(() => initialNotifications.filter(item => !item.read).length);

  // Arc renders the icons inside its own buttons. Use those buttons as anchors without changing its renderer.
  const attachCalendar = useCallback((icon: HTMLSpanElement | null) => {
    calendarTrigger.current = icon?.closest("button") ?? null;
  }, []);
  const attachNotification = useCallback((icon: HTMLSpanElement | null) => {
    notificationTrigger.current = icon?.closest("button") ?? null;
  }, []);

  useLayoutEffect(() => {
    const message = messageTrigger.current;
    message?.setAttribute("data-message-toggle", "");
    message?.setAttribute("aria-label", messageCount ? "消息，" + messageCount + " 条未读" : "消息");
    message?.setAttribute("aria-haspopup", "dialog");
    message?.setAttribute("aria-expanded", String(surface === "messages"));
    const calendar = calendarTrigger.current;
    const notice = notificationTrigger.current;
    calendar?.setAttribute("aria-label", "会议日历");
    calendar?.setAttribute("aria-haspopup", "dialog");
    calendar?.setAttribute("aria-expanded", String(surface === "meetings"));
    notice?.setAttribute("aria-label", unreadCount ? "通知，" + unreadCount + " 条未读" : "通知");
    notice?.toggleAttribute("data-direct-notices", !!directNotifications);
    notice?.setAttribute("aria-haspopup", "dialog");
    notice?.setAttribute("aria-expanded", String(surface === "notifications"));
  }, [collapsed, surface, unreadCount, messageCount, directNotifications]);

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
    if (directNotifications && status !== "0") {
      window.dispatchEvent(new CustomEvent("nodo:notice-seen", { detail: { ownerId, id } }));
    }
  }

  return (
    <div className="workspace-rail-tools" aria-label="工作区工具">
      <FloatingButtonGroup
        className="workspace-rail-shortcuts arc-workbench-theme"
        label="工作区快捷工具"
        variant="muted"
        size="sm"
        orientation={collapsed ? "vertical" : "horizontal"}
        iconOnly
        items={[
          ...(account?.messages ? [{
            id: "messages", label: messageCount ? "消息，" + messageCount + " 条未读" : "消息", pressed: surface === "messages",
            icon: <span className="workspace-rail-tool-icon" ref={attachMessage}>
              <MessagesSquare />
              {messageCount > 0 && <span className="workspace-rail-unread">{messageCount > 9 ? "9+" : messageCount}</span>}
            </span>,
            onSelect: () => showMessages(true),
          }] : []),
          {
            id: "meetings", label: "日历", pressed: surface === "meetings",
            icon: <span className="workspace-rail-tool-icon" ref={attachCalendar}><CalendarDays /></span>,
            onSelect: () => changeSurface("meetings", true),
          },
          {
            id: "notifications", label: unreadCount ? "通知，" + unreadCount + " 条未读" : "通知", pressed: surface === "notifications",
            icon: <span className="workspace-rail-tool-icon" ref={attachNotification}>
              <Bell />
              {unreadCount > 0 && <span className="workspace-rail-unread">{unreadCount > 9 ? "9+" : unreadCount}</span>}
            </span>,
            onSelect: () => setSurface(current => current === "notifications" ? null : "notifications"),
          },
        ]}
      />
      {account?.messages && <MessageCenter key={account.id} me={account.id}
        open={surface === "messages"} show={showMessages} badge={setMessageCount}/>}
      <WorkspaceMeetings
        ownerId={ownerId}
        ownerName={name}
        people={meetingPeople}
        triggerRef={calendarTrigger}
        open={surface === "meetings"}
        onOpenChange={open => changeSurface("meetings", open)}
      />
      {directNotifications && <ApprovalNotice notifications={initialNotifications} ownerId={ownerId} onNavigate={onNavigate} />}
      <NotificationCenter key={notificationVersion}
        notifications={initialNotifications}
        direct={directNotifications}
        triggerRef={notificationTrigger}
        onUnreadCountChange={setUnreadCount}
        open={surface === "notifications"}
        onOpenChange={open => changeSurface("notifications", open)}
        onReadChange={(item, read) => rememberNotification(item.id, read ? "1" : "0")}
        onDismiss={item => rememberNotification(item.id, "dismissed")}
        onNavigate={onNavigate}
        placement="sidebar"
        side={compact ? "top" : "right"}
      />
      <div className="workspace-account" id="workspace-account">
        <UserMenu
          className="workspace-account-trigger"
          user={{ name, avatarSrc: account ? portraitSource(account.id, name, avatar) : undefined, caption: account ? accountCaption(account) : previewRole ? "岗位预览" : "当前账号" }}
          side="right"
          showName
          open={surface === "account"}
          onOpenChange={open => changeSurface("account", open)}
          defaultTheme={appearance.preference}
          onThemeChange={appearance.select}
          onSignOut={logout && !trial ? () => logout.requestSubmit() : undefined}
          items={trial ? [{
            label: "退出测试", icon: <LogOut size={16} strokeWidth={1.75} />,
            onSelect: () => trialNav.navigate("/"),
          }] : [
            ...(account?.flowTrialAvailable ? [{
              label: "全流程测试模式", icon: <FlaskConical size={16} strokeWidth={1.75}/>,
              onSelect: () => trialNav.navigate(trialHome("sales")),
            }] : []),
            { label: "侧栏偏好", icon: <Settings2 size={16} strokeWidth={1.75} />,
              onSelect: () => requestAnimationFrame(openPrefs) },
            { label: "管理常用入口", icon: <Pin size={16} strokeWidth={1.75} />,
              onSelect: () => requestAnimationFrame(managePins) },
            { label: "个人资料", icon: <UserRound size={16} strokeWidth={1.75} />,
              onSelect: account ? () => changeSurface("profile", true) : onProfile },
            ...(account ? [{label:"账号安全",icon:<KeyRound size={16} strokeWidth={1.75}/>,
              onSelect:()=>changeSurface("security", true)}]:[]),
            ...(canSwitch ? [{
              label: "切换账号", icon: <Repeat2 size={16} strokeWidth={1.75} />,
              onSelect: () => changeSurface("account-switch", true),
            }] : [])
          ]}
        />
      </div>
      {(trial || account?.flowTrialAvailable) && <FlowTrial trial={trial} {...trialNav} />}
      {account && (surface==="profile" || surface==="security") && <AccountSettings
        id={account.id} tab={surface} job={accountCaption({...account,number:undefined})}
        onPhoto={setAvatar} onClose={()=>changeSurface(surface,false)}/>}
      {canSwitch && <PreviewAccountSwitch ownerId={ownerId} open={surface === "account-switch"}
        onOpenChange={open => changeSurface("account-switch", open)} />}
    </div>
  );
}
