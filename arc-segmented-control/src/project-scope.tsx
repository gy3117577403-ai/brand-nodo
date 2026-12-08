import { Plus } from "lucide-react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import Button from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { WorkspaceNavigation, type WorkspaceNavigationViews } from "./workspace-navigation";
import "./arc/foundation.css";
import "./project-scope.css";

export { mountHomeWorkbench } from "./home-workbench";
export { mountEngineeringWorkspace } from "./engineering-workspace";
export { mountHomeKpis } from "./home-kpis";
export { mountHomeQuoteFollowup } from "./home-quote-followup";
export { mountHomeRecentQuotes } from "./home-recent-quotes";
export { mountHomePipeline } from "./home-pipeline";
export { parseQuoteSentRange } from "./recent-quote-data";
export { mountWorkspaceHeader } from "./workspace-header";
export { mountQuoteIntake } from "./quote-intake";
export { mountCustomerDirectory } from "./customer-directory";
export { mountPriceLibrary } from "./price-library";
export { mountQuoteSelection } from "./quote-selection";
export { mountQuoteFlow } from "./quote-flow";
export { listQuoteVersions } from "./quote-flow-api";
export { rememberQuoteCode } from "./quote-intake-store";
export { selectionQuotes, selectionFileUrl } from "./selection-api";
export { mountCostingInbox } from "./costing-inbox";

export function mountHomeInquiryButton(host: HTMLElement, onOpen: () => void) {
  createRoot(host).render(
    <Button
      className="arc-workbench-theme workspace-inquiry-button"
      variant="primary"
      size="md"
      type="button"
      aria-haspopup="dialog"
      aria-controls="sales-create-dialog"
      onClick={onOpen}
    >
      <Plus size={16} aria-hidden="true" />
      新建询价
    </Button>
  );
}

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

export function mountWorkspaceNav(host: HTMLElement, views: WorkspaceNavigationViews, currentViewHref: () => string) {
  const links = Array.from(host.querySelectorAll<HTMLAnchorElement>("[data-workspace-view]"), link => ({
    value: link.dataset.workspaceView!,
    label: (link.textContent ?? "").trim(),
    href: link.href
  }));
  const root = createRoot(host);
  const workspace = host.closest(".workspace");

  function syncCompact() {
    const page = workspace?.querySelector<HTMLElement>("main:not([hidden])");
    const table = page?.querySelector<HTMLElement>(".table-scroll, .queue-table-scroll");
    const scrollTop = Math.max(page?.scrollTop ?? 0, table?.scrollTop ?? 0);
    host.toggleAttribute("data-compact", scrollTop > 24);
  }

  workspace?.addEventListener("scroll", event => {
    if (event.target instanceof HTMLElement && event.target.matches("main, .table-scroll, .queue-table-scroll")) {
      syncCompact();
    }
  }, { capture: true, passive: true });

  return (current: string, dashboardHref: string) => {
    const items = links.map(link => link.value === "dashboard" ? { ...link, href: dashboardHref } : link);
    syncCompact();
    flushSync(() => root.render(<WorkspaceNavigation items={items} current={current} views={views} currentViewHref={currentViewHref} />));
  };
}

export { newRecordId } from "./record-id";
