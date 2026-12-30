export { contractCode } from "./contract-code";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { WorkspaceNavigation, type WorkspaceNavigationViews } from "./workspace-navigation";
import type { WorkspaceToolsOptions } from "./workspace-header";
import "./arc/foundation.css";
import "./arc/option-list.css";
import "./arc/workbench-segments.css";
import "./project-scope.css";
import "./drawing-threads.css";
import { mountNativeWorkbenchTables } from "./native-workbench-tables";

mountNativeWorkbenchTables();

export { mountHomeWorkbench } from "./home-workbench";
export { mountEngineeringWorkspace } from "./engineering-workspace";
export { mountHomeKpis } from "./home-kpis";
export { mountHomeQuoteFollowup } from "./home-quote-followup";
export { mountHomeRecentQuotes } from "./home-recent-quotes";
export { mountHomePipeline } from "./home-pipeline";
export { parseQuoteSentRange } from "./recent-quote-data";
export { mountQuoteIntake } from "./quote-intake";
export { mountCustomerDirectory } from "./customer-directory";
export { mountPriceLibrary } from "./price-library";
export { mountQuoteSelection } from "./quote-selection";
export { mountQuoteFlow } from "./quote-flow";
export { listQuoteVersions, readQuoteVersion, listSalesOrders, importSalesOrders } from "./quote-flow-api";
export { rememberQuoteCode, forgetQuoteDraft } from "./quote-intake-store";
export {
  appendQuoteProduct, openSelection, saveQuoteOutput, checkQuoteDraftDeletion, deletedQuoteDrafts, deleteQuoteDraft,
  draftDrawingHistory, draftQuoteDrawings, replaceDraftDrawing, selectionQuotes, selectionFileUrl, uploadDraftQuoteDrawing,
} from "./selection-api";
export { mountDrawingThreads } from "./drawing-threads";
export { attachDraftImageNavigation } from "./drawing-navigation";
export { mountDraftDrawingPreview } from "./draft-drawing-preview";
export { mountQuoteDetailTabs } from "./quote-detail-tabs";
export { mountQuoteCoefficients } from "./quote-coefficients";
export { mountInlineQuoteSelection, mountQuoteProductEntry } from "./quote-product-editors";
export { productDiscountType, mountQuoteProductDiscounts } from "./quote-product-discount";
export { quoteComponentPricing, quotePriceAuditTable } from "./quote-price-audit";
export { mountQuoteReport } from "./quote-report";
export { decideQuoteReview, mountSupervisorWorkbench } from "./supervisor-workbench";
export { mountCostingInbox } from "./costing-inbox";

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

export function mountWorkspaceNav(host: HTMLElement, views: WorkspaceNavigationViews, currentChildHref: () => string | null,
  tools?: WorkspaceToolsOptions) {
  const links = Array.from(host.querySelectorAll<HTMLAnchorElement>("[data-workspace-view]"), link => ({
    value: link.dataset.workspaceView!,
    label: (link.textContent ?? "").trim(),
    href: link.href
  }));
  const root = createRoot(host);

  return (current: string, dashboardHref: string) => {
    const items = links.map(link => link.value === "dashboard" ? { ...link, href: dashboardHref } : link);
    flushSync(() => root.render(<WorkspaceNavigation host={host} items={items} current={current}
      currentChildHref={currentChildHref()} dashboardHref={dashboardHref} views={views} tools={tools} />));
  };
}

export { newRecordId } from "./record-id";

// Import shared NODO tokens after page styles. Keep Arc sources unchanged.
import "./nodo-interface.css";
export { workspaceMotion } from "./workspace-motion";
import "./workspace-motion.css";

export { beginTask } from "./work-progress";
