import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { CenteredNavigation } from "./arc/site-header/centered-navigation";
import "./arc/foundation.css";
import "./project-scope.css";

export { mountHomeWorkbench } from "./home-workbench";
export { mountWorkspaceHeader } from "./workspace-header";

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
