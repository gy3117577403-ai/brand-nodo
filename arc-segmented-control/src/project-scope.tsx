import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { CreditCard, Settings, UserRound } from "lucide-react";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { CenteredNavigation } from "./arc/site-header/centered-navigation";
import { UserMenu, type ThemePreference } from "./arc/user-menu/user-menu";
import "./arc/foundation.css";
import "./project-scope.css";

export { mountHomeWorkbench } from "./home-workbench";

interface ScopeOption {
  value: string;
  label: string;
  count: number;
}

export function mount(host: HTMLElement, onValueChange: (value: string) => void) {
  const root = createRoot(host);

  return (value: string, options: ScopeOption[]) => {
    root.render(
      <SegmentedControl
        className="arc-workbench-theme arc-project-scope"
        label="项目状态筛选"
        value={value}
        onValueChange={onValueChange}
        fullWidth
        options={options.map(option => ({
          value: option.value,
          label: option.label,
          accessory: <span className="arc-scope-count">{option.count}</span>
        }))}
      />
    );
  };
}

export function mountCenteredNav(host: HTMLElement) {
  const links = Array.from(host.querySelectorAll<HTMLAnchorElement>("[data-workspace-view]"), link => ({
    value: link.dataset.workspaceView!,
    label: (link.textContent ?? "").trim(),
    href: link.href
  }));
  const root = createRoot(host);

  return (current: string, dashboardHref: string) => {
    const items = links.map(link => link.value === "dashboard" ? { ...link, href: dashboardHref } : link);
    flushSync(() => root.render(<CenteredNavigation items={items} current={current} />));
  };
}

interface WorkbenchAppearance {
  preference: ThemePreference;
  select: (preference: ThemePreference) => void;
}

export function mountUserMenu(host: HTMLElement, name: string, onProfile: () => void, appearance: WorkbenchAppearance) {
  createRoot(host).render(
    <UserMenu
      className="workspace-account-trigger"
      user={{ name, caption: "当前账号" }}
      showName
      defaultTheme={appearance.preference}
      onThemeChange={appearance.select}
      showSignOut
      items={[
        { label: "个人资料", icon: <UserRound size={16} strokeWidth={1.75} />, onSelect: onProfile },
        { label: "设置", icon: <Settings size={16} strokeWidth={1.75} />, disabled: true, title: "设置功能待接入" },
        { label: "账单", icon: <CreditCard size={16} strokeWidth={1.75} />, disabled: true, title: "账单功能待接入" }
      ]}
    />
  );
}
