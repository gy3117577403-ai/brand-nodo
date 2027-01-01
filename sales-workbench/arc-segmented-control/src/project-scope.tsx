export * as salesTracking from "./sales-tracking";
export { contractCode } from "./contract-code";
export { mountStaffEditor, mountStaffSearch } from "./staff-editor";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { WorkspaceCreateButton } from "./workspace-create-button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { WorkspaceNavigation, type WorkspaceNavigationViews } from "./workspace-navigation";
import type { WorkspaceToolsOptions } from "./workspace-header";
import "./arc/foundation.css";
import "./arc/option-list.css";
import "./project-scope.css";
import "./drawing-threads.css";
import { mountNativeWorkbenchTables } from "./native-workbench-tables";

mountNativeWorkbenchTables();

// Let the browser dismiss the select before the containing dialog or floating panel handles Escape.
if (CSS.supports("appearance", "base-select") && CSS.supports("selector(select:open)")) {
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && document.querySelector("select:open")) event.stopPropagation();
  }, { capture: true });
}

export { mountHomeWorkbench } from "./home-workbench";
export { salesWarningSla, salesWarningThreshold } from "./sales-warning-rules";
export { mountHomeKpis } from "./home-kpis";
export { openDirectEntry } from "./order-business-actions";
export { mountHomePipeline } from "./home-pipeline";
export { parseQuoteSentRange } from "./recent-quote-data";
export { switchWorkspaceRole, decideQuoteReview } from "./supervisor-workbench";
export { mountQuoteReport } from "./quote-report";
export { mountDocumentTemplates } from "./document-templates";
export { mountQuoteIntake } from "./quote-intake";
export { mountCustomerDirectory } from "./customer-directory";
export { mountPriceLibrary } from "./price-library";
export { quoteCostRows } from "./quote-project-cost";
export { mountQuoteSelection } from "./quote-selection";
export { attachDraftImageNavigation } from "./drawing-navigation";
export { mountDraftDrawingPreview } from "./selection-drawing";
export { mountDrawingThreads } from "./drawing-threads";
export { mountQuoteFlow, restoreQuoteSimulation } from "./quote-flow";
export { cabinetSpecification, discountLabel } from "./quote-presentation";
export { mountQuoteDetailTabs } from "./quote-detail-tabs";
export { mountQuoteCoefficients } from "./quote-coefficients";
export { mountInlineQuoteSelection, mountQuoteProductEntry } from "./quote-product-editors";
export { mountQuoteFolderImport } from "./quote-folder-import";
export { appendQuoteProduct, getSelection, openSelection, saveQuoteOutput } from "./selection-api";
export { productDiscountType } from "./quote-product-discount";
export { quoteComponentPricing, quoteDeliveredUnitCents, quotePriceAuditTable } from "./quote-price-audit";
export { confirmedOrderDay } from "./home-order-data";
export { listQuoteVersions, readQuoteVersion, listSalesOrders, importSalesOrders, quoteConfirmedForOrder } from "./quote-flow-api";
export { rememberQuoteCode } from "./quote-intake-store";
export {
  checkQuoteDraftDeletion, deletedQuoteDrafts, deleteQuoteDraft,
  draftDrawingHistory, draftQuoteDrawings, replaceDraftDrawing, selectionQuotes, selectionFileUrl, uploadDraftQuoteDrawing,
} from "./selection-api";
export { forgetQuoteDraft } from "./quote-intake-store";
export { mountCostingInbox } from "./costing-inbox";

export function mountHomeCreateButton(host: HTMLElement, label: string, onOpen: () => void, disabled = false) {
  createRoot(host).render(
    <WorkspaceCreateButton label={label} dialogId="sales-create-dialog" disabled={disabled} onOpen={onOpen} />
  );
}

export function mountComplaintTrigger(host: HTMLElement, onOpen: () => void) {
  const root = createRoot(host);
  return (disabledReason: string) => {
    host.title = disabledReason;
    root.render(<WorkspaceCreateButton label="登记客诉" dialogId="ow-dialog"
      disabled={Boolean(disabledReason)} disabledReason={disabledReason} onOpen={onOpen} />);
  };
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
    flushSync(() => root.render(<WorkspaceNavigation flat host={host} items={items} current={current}
      currentChildHref={currentChildHref()} dashboardHref={dashboardHref} views={views} tools={tools} />));
  };
}

// Import shared NODO tokens after page styles. Keep Arc sources unchanged.
import "./nodo-interface.css";
export * as orderDesk from "./order-ledger";
export { workspaceMotion } from "./workspace-motion";
import "./workspace-motion.css";

export { beginTask } from "./work-progress";

export { renderContractPdf, readContractPdf } from "./contract-pdf";
export { mountQuoteDataLog } from "./quote-data-log";
