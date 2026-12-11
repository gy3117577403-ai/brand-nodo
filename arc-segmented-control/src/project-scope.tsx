import { Plus } from "lucide-react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import Button from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { WorkspaceNavigation, type WorkspaceNavigationViews } from "./workspace-navigation";
import "./arc/foundation.css";
import "./arc/option-list.css";
import "./project-scope.css";

// Let the browser dismiss the select before the containing dialog or floating panel handles Escape.
if (CSS.supports("appearance", "base-select") && CSS.supports("selector(select:open)")) {
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && document.querySelector("select:open")) event.stopPropagation();
  }, { capture: true });
}

export { mountHomeWorkbench } from "./home-workbench";
export { mountHomeKpis } from "./home-kpis";
export { mountHomeQuoteFollowup } from "./home-quote-followup";
export { mountHomeRecentQuotes } from "./home-recent-quotes";
export { mountHomePipeline } from "./home-pipeline";
export { parseQuoteSentRange } from "./recent-quote-data";
export { mountWorkspaceHeader } from "./workspace-header";
export { switchWorkspaceRole, decideQuoteReview } from "./supervisor-workbench";
export { mountQuoteReport } from "./quote-report";
export { mountQuoteIntake } from "./quote-intake";
export { mountCustomerDirectory } from "./customer-directory";
export { mountPriceLibrary } from "./price-library";
export { mountQuoteSelection } from "./quote-selection";
export { attachDraftImageNavigation } from "./drawing-navigation";
export { mountDraftDrawingPreview } from "./draft-drawing-preview";
export { mountQuoteFlow, restoreQuoteSimulation } from "./quote-flow";
export { mountQuoteDetailTabs } from "./quote-detail-tabs";
export { mountQuoteCoefficients } from "./quote-coefficients";
export { mountInlineQuoteSelection, mountQuoteProductEntry } from "./quote-product-editors";
export { appendQuoteProduct, openSelection, saveQuoteOutput } from "./selection-api";
export { productDiscountType, mountQuoteProductDiscounts } from "./quote-product-discount";
export { quoteComponentPricing, quotePriceAuditTable } from "./quote-price-audit";
export { confirmedOrderDay } from "./home-order-data";
export { listQuoteVersions, readQuoteVersion, listSalesOrders, importSalesOrders } from "./quote-flow-api";
export { rememberQuoteCode } from "./quote-intake-store";
export {
  checkQuoteDraftDeletion, deletedQuoteDrafts, deleteQuoteDraft,
  draftDrawingHistory, draftQuoteDrawings, replaceDraftDrawing, selectionQuotes, selectionFileUrl, uploadDraftQuoteDrawing,
} from "./selection-api";
export { forgetQuoteDraft } from "./quote-intake-store";
export { mountCostingInbox } from "./costing-inbox";

export function mountHomeCreateButton(host: HTMLElement, label: string, onOpen: () => void, disabled = false) {
  createRoot(host).render(
    <Button
      className="arc-workbench-theme workspace-inquiry-button"
      variant="primary"
      size="md"
      type="button"
      disabled={disabled}
      title={disabled ? "当前账号无权" + label : undefined}
      aria-haspopup="dialog"
      aria-controls="sales-create-dialog"
      onClick={onOpen}
    >
      <Plus size={16} aria-hidden="true" />
      {label}
    </Button>
  );
}

export function mountHomeInquiryButton(host: HTMLElement, onOpen: () => void, disabled = false) {
  mountHomeCreateButton(host, "新建询价", onOpen, disabled);
}

interface ScopeOption {
  value: string;
  label: string;
  count: number | string;
  disabled?: boolean;
  title?: string;
}

export function mount(host: HTMLElement, onValueChange: (value: string) => void, {
  label = "项目状态筛选",
  controls,
  fullWidth = true,
  variant,
}: { label?: string; controls?: string; fullWidth?: boolean; variant?: "workbench" } = {}) {
  const root = createRoot(host);

  return (value: string, options: ScopeOption[]) => {
    root.render(
      <SegmentedControl
        className={variant ? "arc-workbench-theme" : "arc-workbench-theme arc-project-scope"}
        variant={variant}
        label={label}
        controls={controls}
        value={value}
        onValueChange={onValueChange}
        fullWidth={fullWidth}
        options={options.map(({ count, ...option }) => ({
          ...option,
          accessory: <span className={variant ? "nodo-segment-count" : "arc-scope-count"}>{count}</span>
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
