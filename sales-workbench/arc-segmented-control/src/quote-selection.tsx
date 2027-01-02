import { previewFreight } from "./quote-freight";
import { registerAccountSwitchDraft } from "./preview-account-drafts";
import { useSelectionBackup, useQuoteReadRetry } from "./draft-recovery";
import { cabinetSpecification, discountLabel } from "./quote-presentation";
import { QuoteFeedback, showQuoteToast } from "./quote-toast";
import { SelectionFinish } from "./selection-finish";
import { completedCount, nextProduct, quoteVisit, rememberProduct, validateFiles, type FinishMode } from "./sales-continuation";
import { workspaceLogin } from "./preview-account-switch";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Check,
  Info,
  Pencil,
  FileCheck2,
  MapPin,
  TriangleAlert,
} from "lucide-react";
import Button from "./arc/button/button";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { Root as ReviewDialog } from "@radix-ui/react-dialog";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Checkbox } from "./arc/checkbox/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { FileDropzone } from "./arc/file-dropzone/file-dropzone";
import { ResizablePanel, ResizablePanels } from "./arc/resizable-panels/resizable-panels";
import { DrawingViewer } from "./selection-drawing";
import { SavedPanels } from "./selection-panels";
import { SelectionImpact } from "./selection-impact";
import { SpecForm, DimensionOrigins, labels, findIssue, cabinetDoorFields, doorOptionLabel, doorValue,
  quantityIssue, hasCombinedDoorField, withCabinetUnit, dimensionKeys, isDimensionField, formatSelectionDimensions } from "./selection-specs";
import { cabinetCategory, cabinetLabel, draftCabinetFields, isSalesAE, mountingPlate } from "./selection-mount-material";
import { FitStudio } from "./fitting-studio";
import { isAE, type TrialItem } from "./fitting-layout";
import { loadPrices, modelKinds, type PriceList } from "./price-library-api";
import { withCableTrials } from "./attachment-trial";
import { aeKitPartName, kitEntries } from "./quote-kits";
import { QuoteBom, isBound, onCabinetChanged } from "./quote-bom";
import { readContractPdf } from "./contract-pdf";
import { saveBidTracking, sendToCosting } from "./selection-api";
import { bidDeadlineWarning } from "./sales-warning-rules";
import { useMaterialBook, useMaterialRefresh, materialProduct, materialSummary } from "./quote-material-book";
import { projectCost, productCostSections, margin, quoteWeight } from "./quote-project-cost";
import { CostProgress, TimedLoad } from "./quote-cost-progress";
import { QuotePricePanel } from "./quote-price-panel";
import { PlateCoating, type CoatingControl } from "./quote-coating-cost";
import { QuoteMaterials, type StandaloneAccessory } from "./quote-materials";
import { AccessoryPrices, type PriceChanges, type PriceGroup } from "./quote-accessory-prices";
import { OfficeEngineeringHandoff } from "./office-engineering-handoff";
import { QuoteTechnicalCostingDialog } from "./quote-technical-costing-dialog";
import { trialPrefix } from "./trial-route";
import { usePriceRevision, PriceRevisionCheck } from "./quote-reprice";
import { type QuoteCostLine, QuoteDetailTabs } from "./quote-detail-tabs";
import { QuoteProductList, type ProductProgress } from "./quote-product-list";
import { ProductAddMenu, ProductDeleteDialog, type ProductActions } from "./quote-product-menu";
import type { FolderImportProps } from "./quote-folder-import";
import type { PdfViewState } from "./draft-drawing-preview";
import type { Size } from "./selection-dimension-crop";
import { QuoteProductEntry } from "./quote-product-editors";
import { QuoteAccessorySpecs } from "./quote-accessory-specs";
import { calculateFreight, freightBasis } from "./quote-cost-freight";
import { legacyQuoteLineFactors, productDiscountType, QuoteDiscountCard } from "./quote-product-discount";
import { mergedSeries, selectedSeries, seriesLabel } from "./product-series";
import {
  appendQuoteProduct,
  changeQuoteProduct,
  type ProductAction,
  type ProductBatchAction,
  calculateSalesQuote,
  confirmSalesCalculation, finishDirectSelection,
  type QuoteOutputSettings,
  explain,
  generateRevisionQuoteSheet,
  getSelection, uncertainWrite,
  kindNames,
  markQuoteGenerated,
  openSelection,
  previewQuoteRemark,
  replaceDraftDrawing,
  resubmitQuoteReview,
  submitQuoteReview,
  saveSelection,
  saveQuotePricing,
  setCoating,
  setCostFreight,
  selectionFileUrl,
  supplement,
  type CalculationResult,
  type SalesPriceLine,
  type SalesPriceResult,
  type RevisionQuoteSheet,
  type Original,
  type SpecKey,
  type Specs,
  type Point,
  type SelectionDoc,
  type SelectionLine,
  type NewQuoteProduct,
  type NewQuoteAccessoryBatch,
  type QuotePricingSettings,
} from "./selection-api";
import type { SalesDraft } from "./quote-intake-store";
import { QuoteActivity } from "./quote-data-log";
import type { ProjectAudit } from "./quote-project-cost";
import { discountedCents, quoteComponentPricing, type QuotePriceAudit } from "./quote-price-audit";
import { SalesCanvas, SalesPreview, SalesPreviewPanel } from "./sales-preview";
import { reportSalesError, useSalesError } from "./sales-error";
import { formatQuoteTime, quoteConfirmedForOrder, type QuoteVersion } from "./quote-flow-api";
import { usePartDirectory } from "./quote-assembly";
import "./selection.css";
import { BatchPicker, BatchHistory, useBatchScope } from "./quote-batch";
import { MissingSupplyPrices, unpricedSupplyGroups, missingPriceList } from "./quote-supply-cost";
import { AdjustmentHeader, AdjustmentTabs, ProductPrices, RateField, factorNumber, previewComponents, checkBatchAmounts,
  type AdjustmentTab, type PriceInspection } from "./quote-adjustment";

type Editor = { fields: Specs; revision: number; unitPrice?: string; calculated?: boolean };
type SelectionActions = Partial<Record<"reload", () => void>>;
const draftSavedMessage = "已保存草稿";

type DraftQuoteSheet = {
  quoteId: string; code: string; customer: string; version: string; amountCents: number;
  freightCents?: number;
  productFreightCents?: Record<string, number>;
  quoteOutput?: QuoteOutputSettings;
  priceAudit: Record<string, QuotePriceAudit>;
  materialCheck?: ReturnType<typeof materialSummary>;
  supplyCheck?: ReturnType<typeof materialSummary>;
  laborCheck?: ReturnType<typeof materialSummary>;
  costSummary?: Record<string, number>;
  costs?: QuoteCostLine[];
  productDiscountFactors: Record<string, number>;
  lines: { key: string; revision: number; name: string; specification: string; quantity: number; unit: string;
    unitPriceCents: number; amountCents: number; note: string; componentPrices?: Record<string, number> }[];
};
type ContractMount = (host: HTMLElement, id: string) => () => void;

function QuoteContractStep({ id, mount }: { id: string; mount: ContractMount }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (host.current) return mount(host.current, id);
  }, [id, mount]);
  return <div className="quote-contract-step" ref={host} />;
}

type Props = {
  mountContract?: ContractMount;
  quote?: SalesDraft;
  approved?: QuoteVersion;
  canRevise?: boolean;
  orderLinked?: boolean;
  openSheetInitially?: boolean;
  openConfigInitially?: boolean;
  flowHistory?: ReactNode;
  readOnly?: boolean;
  direct?: boolean;
  initialLine: string;
  deskEntry?: { revision: string | null; scene: boolean };
  initialStagedDrawing?: string;
  onStagedDrawing?: (id: string) => void;
  openAccessoryInitially?: boolean;
  openTechnicalCostingInitially?: boolean;
  initialEngineeringChange?: string;
  formatAmount: (amount: number) => string;
  discountScope: string;
  onPreview?: () => void;
  onDirectCreated?: (result: { id: string; kind: "contract" | "order" }) => void;
  onReviewControls?: (controls: {
    reason: string;
    generateReason: string;
    generate?: () => Promise<RevisionQuoteSheet>;
    saveSheet?: (source: RevisionQuoteSheet["reviewSource"], edits: Parameters<typeof generateRevisionQuoteSheet>[2]) => Promise<RevisionQuoteSheet>;
    open?: (button: HTMLElement) => void;
    save?: () => void;
    feedback?: { text: string; error: boolean };
  }) => void;
  onSelectionControls?: (controls?: {
    draftOutput?: {
      reason: string;
      submitReason: string;
      currentSheet: boolean;
      checkFreight?: () => void;
      generate?: () => Promise<DraftQuoteSheet>;
      markGenerated?: (sheet: DraftQuoteSheet) => Promise<void>;
      submit?: (button: HTMLElement) => void;
      saved: (result: QuoteOutputSettings) => void;
    };
    inspectStep?: number; pendingRevision?: boolean;
    revisionSheet?: boolean;
    switchStep?: (step: number) => void;
    canCheck: boolean;
    actions: SelectionActions; currentProduct?: string; checkingData: boolean; feedback?: { text: string; error: boolean };
    notify: typeof showQuoteToast;
    technicalCosting?: () => void;
    technicalCostingReason?: string;
  }) => void;
  onChanged: (doc: SelectionDoc, notifyOtherTabs?: boolean) => void;
  onLine: (key: string) => void;
};
type DialogMode = "files" | "replace" | "associate" | null;
type Calculation<T extends SalesPriceResult> = { signature: string; result: T; reviewRound?: number };
function quoteProductSeries(fields: Specs) {
  if (fields.kind === "accessory") return "";
  const raw = fields.series || (fields.kind === "cabinet" ? fields.model : "");
  const series = raw.trim().toUpperCase().replace(/_(SINGLE|DOUBLE)$/, "");
  if (fields.series || mergedSeries(series) === "AE") return series;
  return selectedSeries(fields)?.value ?? series;
}

function fixedPriceAccessory(fields: Specs) {
  return fields.kind === "accessory" && !("accessoryDiscountable" in fields && fields.accessoryDiscountable);
}

function quotePricingGroup(fields: Specs) {
  return fields.kind === "accessory" ? "ACCESSORY" : mergedSeries(quoteProductSeries(fields));
}

function detailMaterial(fields: Specs, fallback = fields.material) {
  return {
    materialName: fields.kind === "cabinet" ? "柜体" : undefined,
    material: fields.cabinetMaterial === undefined && fields.mountMaterial === undefined ? fallback : fields.material,
    mountMaterial: fields.cabinetMaterial === undefined ? fields.mountMaterial : undefined,
  };
}

function innerPricingFields(fields: Specs) {
  if (!fields.innerEquipment) return undefined;
  const { hinges, lock, brace, strip, lift } = fields.innerEquipment;
  return { hinges, lock, brace, strip, lift };
}

function salesPricingFields(fields: Specs): SalesPriceLine["fields"] {
  const temporary = fields.temporaryPrices && Object.keys(fields.temporaryPrices).length
    ? { temporaryPrices: Object.fromEntries(Object.entries(fields.temporaryPrices).sort(([a], [b]) => a.localeCompare(b))) } : {};
  if (fields.kind === "accessory") {
    const catalogParts = Object.fromEntries((["accessory", "auxiliary"] as const).flatMap(kind => {
      const items = fields.catalogParts?.[kind];
      return items?.length ? [[kind, items.map(({ id, revision, perUnit }) => ({ id, revision, perUnit }))]] : [];
    }));
    return {
      kind: "accessory", quantity: fields.quantity.trim(), unit: fields.unit.trim(), model: fields.model.trim(),
      material: fields.material.trim(), width: "", height: "", depth: "", extras: [], catalogParts,
      accessoryFacePrice: (fields.accessoryFacePrice ?? "").trim(),
      ...temporary,
    };
  }
  return {
    series: quoteProductSeries(fields),
    quantity: fields.quantity,
    width: fields.width,
    height: fields.height,
    depth: fields.depth,
    material: fields.material,
    extras: fields.extras,
    model: fields.model,
    ...(isSalesAE(fields) && fields.cabinetMaterial !== undefined ? { cabinetMaterial: fields.cabinetMaterial, cabinetGrade: fields.cabinetGrade } : {}),
    ...(isSalesAE(fields) && fields.panelChoices ? { panelChoices: fields.panelChoices } : {}),
    ...(isSalesAE(fields) && fields.mountMaterial !== undefined ? { mountMaterial: fields.mountMaterial } : {}),
    ...(isSalesAE(fields) && fields.doorLock ? { doorLock: fields.doorLock } : {}),
    ...(isSalesAE(fields) && fields.innerEquipment ? { innerEquipment: innerPricingFields(fields) } : {}),
    ...(fields.kind === "cabinet" && (fields.mountMaterial !== undefined || fields.innerEquipment ||
      (fields.doorLock && fields.doorLock !== "stock") || modelKinds.some(kind => fields.catalogParts?.[kind]?.length)) ? {
      kind: fields.kind, frontDoor: fields.frontDoor, doorHinge: fields.doorHinge,
      baseHeight: fields.baseHeight, thickness: fields.thickness, unit: fields.unit,
    } : {}),
    purchased: (fields.catalogParts?.auxiliary ?? []).map(({ id, revision, perUnit }) => ({ id, revision, perUnit })),
    accessories: (fields.catalogParts?.accessory ?? []).map(({ id, revision, perUnit }) => ({ id, revision, perUnit })),
    ...temporary,
  };
}

// Fetch the new quote's live unit prices as one read-only preview. The original
// order is reference metadata only, never a price input or a confirmed calculation.
type OrderPriceRequest = { id: string; lines: SalesPriceLine[]; pending: Pick<SelectionLine, "key" | "revision">[] };
function useOrderPreview(request?: OrderPriceRequest) {
  const [attempt, retry] = useState(0);
  const [preview, setPreview] = useState<{
    request: OrderPriceRequest; attempt: number; result?: SalesPriceResult; error?: string;
  }>();
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void calculateSalesQuote(request.id, request.lines, request.pending, true, controller.signal).then(result => {
        if (!controller.signal.aborted) setPreview({ request, attempt, result });
      }).catch(reason => {
        if (!controller.signal.aborted) setPreview({ request, attempt, error: explain(reason) });
      });
    }, 220);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [request, attempt]);
  return (key: string, format: Props["formatAmount"]) => {
    if (!request?.lines.some(item => item.key === key)) return null;
    if (request !== preview?.request || attempt !== preview.attempt) return <TimedLoad compact label="读取单价" />;
    if (preview.error) return <Button type="button" size="sm" variant="ghost" title={preview.error}
      onClick={() => retry(n => n + 1)}>取价失败，重试</Button>;
    const price = preview.result?.lines.find(item => item.id === key)?.unitPrice;
    const pending = preview.result?.priceAudit?.[key]?.pending;
    if (price == null || (pending && price === 0)) return "待补价";
    return <>{pending ? "试算小计" : "试算单价"} <strong>{format(price)}</strong>{pending && " · 待补价"}</>;
  };
}

function OrderReference({ source, format, children }: {
  source: NonNullable<SelectionLine["sourceOrder"]>; format?: Props["formatAmount"]; children?: ReactNode;
}) {
  return <div className="sel-order-reference" aria-label="历史订单参考" role="group">
    <span>原单 {source.id}</span>
    {format && <span>原成交单价 <b>{source.unitPriceCents == null ? "—" : format(source.unitPriceCents / 100)}</b></span>}
    {children && <span aria-live="polite">{children}</span>}
  </div>;
}

// Keep draft overrides aligned with sales_lock_prices.price_changed.
const lockPricingKeys = ["series", "model", "frontDoor", "doorHinge", "width", "height", "depth",
  "material", "cabinetMaterial", "thickness"] as const;
function lockPriceChanged(before: Specs, after: Specs) {
  if (JSON.stringify(before.panelChoices??{})!==JSON.stringify(after.panelChoices??{})) return true;
  const innerPrices = (fields: Specs) => JSON.stringify([innerPricingFields(fields),
    (fields.salesAssembly?.innerHardware ?? []).filter(row => row.charged)
      .map(row => [row.id, row.kind, row.perUnit, row.pending])]);
  if (innerPrices(before) !== innerPrices(after)) return true;
  const choice = after.doorLock ?? "stock";
  if (choice !== (before.doorLock ?? "stock")) return true;
  if (choice === "stock") return false;
  if (lockPricingKeys.some(key => before[key] !== after[key])) return true;
  const prior = before.salesAssembly?.doorLock;
  const next = after.salesAssembly?.doorLock;
  return Boolean(prior && next && (prior.deltaCents ?? null) !== (next.deltaCents ?? null));
}

function quoteSalesSignature(lines: SalesPriceLine[], audit?: SalesPriceResult["priceAudit"]) {
  // "stock" is a reset command. The server removes it after restoring the default.
  return JSON.stringify(lines.map(({ key, fields, factor }) => ({
    key, fields: fields.doorLock === "stock" ? { ...fields, doorLock: undefined } : fields,
    factor: fields.kind === "accessory" ? factor : audit?.[key]?.factor ?? factor,
  })));
}

function matchesLegacyAttachmentSignature(signature: string, lines: SalesPriceLine[], saved: SelectionLine[]) {
  // Only unchanged pre-assembly sheets omitted these six cabinet fields. Never send
  // this shorter shape to pricing or use it to validate a live calculation.
  if (!lines.some(line => line.fields.kind === "cabinet") || saved.some(({ fields }) =>
    fields.doorLock || fields.cabinetMaterial !== undefined || fields.mountMaterial !== undefined ||
    fields.salesAssembly || fields.materialBom || isBound(fields) ||
    modelKinds.some(kind => fields.catalogParts?.[kind]?.some(part => "assemblyScope" in part)))) return false;
  return signature === quoteSalesSignature(lines.map(line => {
    if (line.fields.kind !== "cabinet") return line;
    const { kind, frontDoor, doorHinge, baseHeight, thickness, unit, ...fields } = line.fields;
    return { ...line, fields };
  }));
}

// Output-only price edits advance the output revision without changing the saved selection.
function matchesOutputRates(signature: string, lines: SalesPriceLine[], output?: QuoteOutputSettings) {
  if (!output?.productDiscountFactors) return false;
  try {
    const saved = JSON.parse(signature);
    if (!Array.isArray(saved) || saved.length !== lines.length) return false;
    for (const row of saved) {
      const rate = output.productDiscountFactors[row.key];
      if (rate !== undefined && output.edits[row.key]?.unitPriceCents !== undefined) row.factor = rate;
    }
    return JSON.stringify(saved) === quoteSalesSignature(lines);
  } catch { return false; }
}

function PendingPricingGuard() {
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  return null;
}

function priceInCents(value: string) {
  const amount = Number(value);
  return /^(?:\d{1,10}(?:\.\d{0,2})?|\.\d{1,2})$/.test(value) && amount <= 1_000_000_000
    ? Math.round(amount * 100)
    : undefined;
}
const salesCalculationKey = (id: string) => "nodo.quote.sales-calculation." + id;
function recentCalculation<T extends SalesPriceResult>(key: string): Calculation<T> | null {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function reviewCache(key: string, legacy?: string): Record<string, Editor> {
  try {
    return JSON.parse(sessionStorage.getItem(key) || (legacy && sessionStorage.getItem(legacy)) || "{}") || {};
  } catch {
    return {};
  }
}
function frozenSelection(version: QuoteVersion): SelectionDoc {
  const saved = new Map(version.selection?.map(item => [item.key, item]));
  const lines = version.lines.map((item, index): SelectionLine => {
    const configuration = saved.get(item.lineId);
    const fields = { ...Object.fromEntries(Object.keys(labels).map(name => [name, ""])),
      extras: [], evidence: {}, material: version.material, requirements: item.specification,
      ...configuration?.fields, quantity: String(item.quantity), unit: item.unit, quoteRemark: item.note } as Specs;
    const files = configuration?.files?.filter(file => file.id === item.fileId) ?? [];
    if (item.fileId && !files.length) {
      files.push({ id: item.fileId, name: item.drawing, revisionLabel: item.revision, size: 0, sha256: "" });
    }
    return {
      key: item.lineId, number: index + 1, name: item.name, fields, files, revisionLabel: item.revision,
      material: fields.material, thickness: fields.thickness, quantity: fields.quantity, unit: fields.unit,
      requirements: fields.requirements, revision: 0, updated: version.approvedAt, reason: "", status: "submitted",
      unitPriceCents: item.unitPriceCents, receipt: null
    };
  });
  return {
    quoteFamily: version.quoteFamily, relatedQuotes: version.relatedQuotes,
    id: version.quoteId, code: version.code, subject: version.subject, customer: version.customer,
    owner: version.owner, ownerId: version.ownerId ?? "", createdAt: version.approvedAt,
    source: "", company: "", companyId: "", due: "", lines
  };
}

export function QuoteSelectionScreen({ quote, approved, mountContract, canRevise, orderLinked, openSheetInitially, openConfigInitially, flowHistory, readOnly = false, direct = false, initialLine, deskEntry, initialStagedDrawing, onStagedDrawing, openAccessoryInitially, openTechnicalCostingInitially, initialEngineeringChange, formatAmount, discountScope, onPreview, onDirectCreated, onReviewControls, onSelectionControls, onChanged, onLine }: Props) {
  const id = approved?.quoteId ?? quote!.intake.requestId;
  const [doc, setDoc] = useState<SelectionDoc | null>(() => approved ? frozenSelection(approved) : null),
    [key, setKey] = useState(initialLine);
  const login = workspaceLogin();
  const savingSelection = useRef(false);
  const lastFinish = useRef(-Infinity);
  const [depart, setDepart] = useState(false);
  const [endOfQueue, setEndOfQueue] = useState("");
  const unresolved = useRef("");
  const [check, setCheck] = useState<"reading" | "offline" | "conflict" | "">("");
  const visit = useMemo(() => doc && !readOnly && !approved && !doc.review && !doc.hasOfficialVersion &&
    !doc.directFlow && (!login || login.id === doc.ownerId)
    ? quoteVisit(doc.ownerId, id, doc.draftVersion) : undefined,
    [id, doc?.ownerId, doc?.draftVersion, doc?.review, doc?.hasOfficialVersion, doc?.directFlow, readOnly, approved, login?.id]);
  const continuous = !!visit && history.state?.salesOrigin === "todo";
  const legacyDraftKey = "nodo.selection.edit." + id;
  const draftKey = login?.previewAccountSwitch ? legacyDraftKey + "." + login.id : legacyDraftKey;
  const recoverLegacy = login?.previewAccountSwitch && login.role === "sales" && !readOnly;
  const [edits, setEdits] = useState<Record<string, Editor>>(() => approved ? {} : reviewCache(draftKey, recoverLegacy ? legacyDraftKey : undefined));
  const [loadError, setLoadError] = useSalesError(),
    [attempt, retry] = useState(0),
    [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(""),
    [error, setError] = useSalesError(),
    [problem, setProblem] = useState<{field: SpecKey; message: string} | null>(null);
  const [reviewDialog, setReviewDialog] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [reviewNature, setReviewNature] = useState<QuoteOutputSettings["orderNature"]>();
  function openReviewDialog(button: HTMLElement) {
    reviewTrigger.current = button;
    setReviewNature(doc?.draftQuoteOutput?.orderNature);
    setReviewError("");
    setError("");
    setReviewDialog(true);
  }
  const [modal, setModal] = useState<DialogMode>(null);
  const [addProductOpen, setAddProductOpen] = useState(false);
  const pendingProduct = useRef("");
  const [inlineName, setInlineName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [clearing, setClearing] = useState<string>();
  const [deleting, setDeleting] = useState<string | string[]>();
  const [batchKeys, setBatchKeys] = useState<Set<string>>();
  const [copyingBatch, setCopyingBatch] = useState(false);
  const batchButton = useRef<HTMLButtonElement>(null);
  const pendingNames = useRef(new Map<string, string>());
  const productViews = useRef(new Map<string, {tab: string; top: number; side: "spec" | "drawing"}>());
  const drawingViews = useRef(new Map<string, PdfViewState>());
  const activeFiles = useRef(new Map<string, string>());
  const addButton = useRef<HTMLButtonElement>(null);
  const standaloneSequence = useRef(0);
  const [standaloneRequest, requestStandalone] = useState<{ line: string; revision: number; sequence: number }>();
  const [standaloneReady, setStandaloneReady] = useState<string>();
  const onStandaloneReady = useCallback((ready: boolean) => setStandaloneReady(ready ? key : undefined), [key]);
  const onStandaloneConsumed = useCallback(() => requestStandalone(undefined), []);
  const preferredStagedDrawing = useRef(initialStagedDrawing);
  const [previewLine,setPreviewLine] = useState<{key:string;items?:TrialItem[]}>();
  const [openAccessory, setOpenAccessory] = useState(openAccessoryInitially);
  const previewPending = useRef(false);
  const adjustmentMemory = visit ? visit.position + ":adjust" : undefined;
  const [totalVisible, setTotalVisible] = useState(true);
  const [priceTab, setPriceTab] = useState<AdjustmentTab>("quote");
  const [basisAttempt, setBasisAttempt] = useState(0);
  const [basisError, setBasisError] = useState("");
  const [partEdits, setPartEdits] = useState(false);
  const [unified, setUnified] = useState<Record<string, boolean>>({});
  const [followSeries, setFollowSeries] = useState<Record<string, boolean>>({});
  const [showPreview, setShowPreview] = useState(false);
  const [priceFocus, setPriceFocus] = useState<string>();
  const [pricesVisited, setPricesVisited] = useState(false);
  const [pendingFocus, setPendingFocus] = useState(0);
  function switchPriceTab(tab: AdjustmentTab) {
    if (adjustmentMemory) try { sessionStorage.setItem(adjustmentMemory + ":tab", tab); } catch { /* Memory only. */ }
    setPriceTab(tab);
    if (tab === "prices") setPricesVisited(true);
  }
  function locatePrice(key: string) {
    switchPriceTab("prices");
    setPriceFocus(key);
    setPendingFocus(seq => seq + 1);
  }
  const postingPricing = useRef(false);
  useEffect(() => {
    if (!priceFocus || priceTab !== "prices") return;
    const frame = requestAnimationFrame(() => {
      const area = Array.from(document.querySelectorAll<HTMLElement>(".accessory-prices [data-price-product]"))
        .find(el => el.dataset.priceProduct === priceFocus);
      const target = area?.querySelector<HTMLElement>('[data-source="pending"] input') ?? area;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "center", inline: "nearest" });
      setPriceFocus(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [priceTab, priceFocus]);
  const finishing = useRef(false);
  const [contractUpload, setContractUpload] = useState(false);
  const [contractFile, setContractFile] = useState<File>();
  const resumed = useRef(false);
  const [pastStep, setPastStep] = useState<3 | 4 | 5>();
  const [inspecting, setInspecting] = useState(false);
  const [studioLine] = useState(() => initialLine && new URLSearchParams(location.search).get("studioTodo") === initialLine && !direct && !approved ? initialLine : "");
  const [workspaceTab, setWorkspaceTab] = useState(studioLine ? "preview" : "configuration");
  const [revealSpec, setRevealSpec] = useState(false);
  const reprice = usePriceRevision(canRevise ? approved : undefined);
  const checkingData = workspaceTab === "pricing";
  const [missingSuppliesOpen, setMissingSuppliesOpen] = useState(false);
  const batches = useBatchScope(doc, Boolean(approved || readOnly || doc?.review || (login && login.id !== doc?.ownerId)), adjustmentMemory);
  const scoped = checkingData && batches.enabled;
  const [marginLine, setMarginLine] = useState<string>();
  useLayoutEffect(() => {
    setMarginLine(undefined);
    setMissingSuppliesOpen(false);
    let tab: AdjustmentTab = "quote";
    if (checkingData && adjustmentMemory) try {
      const saved = sessionStorage.getItem(adjustmentMemory + ":tab");
      if (saved === "cost" || saved === "prices") tab = saved;
    } catch { /* Memory only. */ }
    if (!checkingData) setPartEdits(false);
    setPricesVisited(tab === "prices");
    setPriceTab(tab);
  }, [id, checkingData, adjustmentMemory]);
  const partDirectory = usePartDirectory(checkingData);
  const [costTarget, setCostTarget] = useState<PriceInspection>();
  const [coatingSave, setCoatingSave] = useState<{ key: string; issue?: string }>();
  const costDialogOpen = Boolean(costTarget);
  const [legacyCalculation, setLegacyCalculation] = useState(() => approved ? null : recentCalculation<CalculationResult>("nodo.quote.calculation." + id));
  const [calculation, setCalculation] = useState(() => approved ? null : recentCalculation<SalesPriceResult>(salesCalculationKey(id)));
  const lastCalculation = useRef(-Infinity);
  const [calculating, setCalculating] = useState(false);
  const [calculationError, setCalculationError] = useSalesError();
  const [freightEdit, setFreightEdit] = useState<string>();
  const [lineRates, setLineRates] = useState<Record<string, string>>({});
  const [discountEdits, setDiscountEdits] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<File[]>([]),
    [version, setVersion] = useState("");
  const [drawingTarget, setDrawingTarget] = useState("");
  const [drawingFromList, setDrawingFromList] = useState(false);
  const [replacement, setReplacement] = useState<Original | null>(null);
  const [replacedStagedDrawing, setReplacedStagedDrawing] = useState<string>();
  const [stagedDrawingIds, setStagedDrawingIds] = useState<string[]>([]);
  const [captureKey, setCaptureKey] = useState("");
  const [locate, setLocate] = useState<{ point: Point; label: string; seq: number } | null>(null);
  const [compact, setCompact] = useState(() => matchMedia("(max-width: 1000px)").matches),
    [side, setSide] = useState<"spec" | "drawing">("spec");
  const trigger = useRef<HTMLElement | null>(null),
    section = useRef<HTMLDivElement>(null),
    alive = useRef(true);
  const productsHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    setBatchKeys(undefined);
    setDeleting(undefined);
  }, [id, checkingData, doc?.lines]);
  const reviewTrigger = useRef<HTMLElement | null>(null);
  const reviewChoice = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (reviewError) reviewChoice.current?.focus({ preventScroll: true });
  }, [reviewError]);
  const review = doc?.review;
  const reviewReason = review?.reason?.trim();
  const revising = !readOnly && review?.status === "revision";
  const awaitingReview = review?.status === "approval";
  useEffect(() => {
    if (workspaceTab !== "configuration" || (compact && side === "drawing") || addProductOpen ||
        readOnly || approved || awaitingReview) {
      requestStandalone(undefined);
      setStandaloneReady(undefined);
    }
  }, [workspaceTab, compact, side, addProductOpen, readOnly, approved, awaitingReview]);
  const trialKey = checkingData && !approved && !awaitingReview && !readOnly &&
    doc?.lines.some(l => l.fields.catalogParts?.accessory?.some(p => p.name === "绑线条")) ? id : "";
  const trialRefresh = useMaterialRefresh(Boolean(trialKey));
  const [trialCatalog, setTrialCatalog] = useState<{ key: string; prices: PriceList }>();
  useEffect(() => {
    setTrialCatalog(undefined);
    if (!trialKey) return;
    const controller = new AbortController();
    loadPrices("accessory", undefined, controller.signal).then(prices => {
      if (!controller.signal.aborted) setTrialCatalog({ key: trialKey, prices });
    }).catch(() => { /* Missing rates remain unpriced. */ });
    return () => controller.abort();
  }, [trialKey, trialRefresh]);
  const revisionGenerateReason = !revising ? "当前报价不能重新生成待审核报价单。"
    : busy || calculating ? "请等待当前操作完成。"
      : review.totalCents === null || !doc?.lines.length || doc.lines.some(row => !["confirmed", "submitted"].includes(row.status))
        ? "请核对并保存各产品的选型与拟报单价。"
          : "";

  const recovery=useSelectionBackup<Editor>(id,readOnly||approved?null:doc,busy,edits,setEdits);
  useLayoutEffect(() => {
    if (section.current) section.current.scrollTop = productViews.current.get(key)?.top ?? 0;
  }, [key]);
  const retryReadOnly=useRef(false);
  useQuoteReadRetry(id,!!quote,loadError,()=>{retryReadOnly.current=true;retry(n=>n+1);});
  const reviewBlockReason = !revising ? "当前报价不能再次提交审核。"
    : busy ? "请等待当前操作完成。"
      : Object.keys(edits).length ? "请先保存修改。"
        : !review.changed ? "请根据退回意见修改并保存原报价。"
          : !review.ready ? "请核对并保存各产品的选型与拟报单价。"
            : !review.generationId ? "请重新生成并核对待审核报价单。"
              : "";
  useEffect(() => {
    const pendingPricing = doc && selectedLine ? pricingIssue : "";
    const reason = pendingPricing || reviewBlockReason;
    const generateReason = pendingPricing || (Object.keys(edits).length ? "请先保存修改。" : revisionGenerateReason);
    onReviewControls?.({
      reason,
      generateReason,
      generate: generateReason ? undefined : () => generateSavedRevisionSheet(),
      saveSheet: generateReason ? undefined : generateSavedRevisionSheet,
      save: revising && !busy && Object.keys(edits).length ? saveReviewEdits : undefined,
      feedback: review && !reviewDialog && !modal ? {
        text: error || notice,
        error: Boolean(error),
      } : undefined,
      open: reason ? undefined : openReviewDialog,
    });
  });

  async function generateSavedRevisionSheet(source?: RevisionQuoteSheet["reviewSource"],
    changes?: Parameters<typeof generateRevisionQuoteSheet>[2]) {
    if (!doc || !review || revisionGenerateReason) throw new Error(revisionGenerateReason);
    const { sheet, generationId, document } = await generateRevisionQuoteSheet(id, source ?? {
      round: review.round, lines: doc.lines.map(({ key, revision }) => ({ key, revision })),
      outputRevision: doc.draftQuoteOutput?.revision ?? 0,
    }, changes);
    if (alive.current) {
      setDoc(current => current === doc ? document ?? { ...doc, review: { ...review, generationId } } : current);
      if (document) onChanged(document, true);
    }
    return sheet;
  }
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!quote) return;
    let current = true;
    setLoadError("");
    const request=retryReadOnly.current?getSelection(id):openSelection(quote);
    retryReadOnly.current=false;
    request
      .then((value) => {
        if (current) {
          setDoc(value);
          onChanged(value);
        }
      })
      .catch((err) => {
        if (current) setLoadError(explain(err));
      });
    return () => {
      current = false;
    };
  }, [id, attempt]);
  useEffect(() => {
    // Switching panel trees would destroy the open dialog and any expanded formulas.
    // The dialog has its own responsive layout. Reflow the workspace after it closes.
    if (costDialogOpen) return;
    const mq = matchMedia("(max-width: 1000px)");
    const update = () => setCompact(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [costDialogOpen]);
  useEffect(() => {
    if (approved) return;
    try {
      if (Object.keys(edits).length) {
        sessionStorage.setItem(draftKey, JSON.stringify(edits));
        if (recoverLegacy) sessionStorage.removeItem(legacyDraftKey);
      } else sessionStorage.removeItem(draftKey);
    } catch {
      /* Optional recovery in this tab. */
    }
  }, [draftKey, edits, legacyDraftKey, recoverLegacy, Boolean(approved)]);

  useEffect(() => {
    if ((!trialPrefix && !login?.previewAccountSwitch) || readOnly || Boolean(approved)) return;
    return registerAccountSwitchDraft({
      pending: () => busy || Object.keys(edits).length > 0,
      save: async () => {
        if (busy) return false;
        try {
          sessionStorage.setItem(draftKey, JSON.stringify(edits));
          return true;
        } catch {
          return false;
        }
      },
    });
  }, [busy, draftKey, edits, login?.previewAccountSwitch, readOnly, Boolean(approved)]);

  useEffect(() => {
    if (doc) productsHeading.current?.focus({ preventScroll: true });
  }, [Boolean(doc)]);
  useEffect(() => {
    const sheet = doc?.draftQuoteGenerated;
    const output = doc?.draftQuoteOutput;
    // Editable quotes load through the adjustment effect below. Keep frozen readers independent.
    if (!doc || !selectedLine || (!readOnly && !doc.hasOfficialVersion) || !sheet ||
        doc.review || approved || calculation || !matchesGeneratedSheet) return;
    if (sheet.lines.length !== doc.lines.length ||
        !sheet.lines.every((line, index) => line.key === doc.lines[index].key && line.revision === doc.lines[index].revision)) return;
    let current = true;
    const inheritedFactors = legacyQuoteLineFactors(discountScope, doc.lines);
    const lines = doc.lines.map(line => {
      const fields = withCabinetUnit(line.fields);
      const series = quoteProductSeries(fields);
      const factor = output?.seriesDiscountFactors?.[quotePricingGroup(fields)] ?? output?.seriesDiscountFactors?.[series]
        ?? output?.productDiscountFactors?.[line.key] ?? output?.discountFactor
        ?? inheritedFactors.get(line.key) ?? 1;
      return { key: line.key, revision: line.revision, factor, fields: salesPricingFields(fields) };
    });
    void calculateSalesQuote(id, lines).then(result => {
      if (current) setCalculation({ signature: quoteSalesSignature(lines, result.priceAudit), result });
    }).catch(() => { /* Keep the saved line amounts when a new price audit is unavailable. */ });
    return () => { current = false; };
  }, [approved, calculation, discountScope, doc, id, readOnly]);

  const selectedLine = doc?.lines.find((item) => item.key === key);
  useLayoutEffect(() => {
    if (!visit || !selectedLine || !doc) return;
    validateFiles(visit, selectedLine.key, selectedLine.files);
    rememberProduct(visit, selectedLine);
    if (deskEntry) visit.focus = selectedLine.key;
  }, [visit, selectedLine, deskEntry, doc]);
  useEffect(() => {
    if (!depart || calculating || busy) return;
    setDepart(false);
    if (Object.keys(edits).length || pendingNames.current.size || check ||
        ["blocked", "conflict", "offline", "volatile"].includes(recovery.state)) {
      setEndOfQueue("其他修改尚未保存，请先核对。");
      return;
    }
    document.getElementById("sales-record-back")?.click();
  }, [depart, calculating, busy, edits, check, recovery.state]);
  useLayoutEffect(() => {
    if (check || endOfQueue) section.current?.querySelector(".selection-next")?.scrollIntoView({ block: "nearest" });
  }, [check, endOfQueue]);
  const storedCabinets = useMemo(() => doc && !readOnly ? draftCabinetFields(doc, {}) : new Map<string, Specs>(), [doc, readOnly]);
  const migrated = useMemo(() => doc && !readOnly && Object.keys(edits).length ? draftCabinetFields(doc, edits) : storedCabinets,
    [doc, edits, readOnly, storedCabinets]);
  const orderRequest = useMemo<OrderPriceRequest | undefined>(() => {
    if (!doc || readOnly || doc.review || doc.hasOfficialVersion || !doc.lines.some(item =>
      item.sourceOrder && (item.status === "draft" || edits[item.key]))) return;
    const request: OrderPriceRequest = { id: doc.id, lines: [], pending: [] };
    for (const item of doc.lines) {
      const fields = selectionFields(item);
      const ready = !findIssue(fields) && (fields.kind === "accessory" || (fields.kind === "cabinet" &&
        !isAE(fields.model) && mergedSeries(quoteProductSeries(fields)) === "AE" && cabinetCategory(fields) !== "galvanized"));
      // The pricing API accepts skipped drafts, but always requires every confirmed product.
      if (item.status === "draft" || item.status === "missing") {
        if (!item.sourceOrder || !ready) {
          request.pending.push({ key: item.key, revision: item.revision });
          continue;
        }
      } else if (!ready) return;
      request.lines.push({ key: item.key, revision: edits[item.key]?.revision ?? item.revision,
        fields: salesPricingFields(fields), factor: 1 });
    }
    return request.lines.length ? request : undefined;
  }, [doc, edits, migrated, readOnly]);
  const previewOrderPrice = useOrderPreview(checkingData ? orderRequest : undefined);
  const materialBook = useMaterialBook(id,
    !approved && !doc?.review && !doc?.hasOfficialVersion && !readOnly ? doc ?? undefined : undefined,
    edits, migrated, checkingData);
  const [technicalCostingOpen, setTechnicalCostingOpen] = useState(Boolean(openTechnicalCostingInitially));
  const canRequestCosting = !readOnly && !approved && !awaitingReview && !busy && !Object.keys(edits).length;
  const [requestedChange, setRequestedChange] = useState(initialEngineeringChange);
  useEffect(() => { if (key !== initialLine) setRequestedChange(undefined); }, [initialLine, key]);
  useEffect(() => {
    if (!doc || !selectedLine) {
      onSelectionControls?.();
      return;
    }
    if (!resumed.current) {
      resumed.current = true;
      if (deskEntry && visit && initialLine === selectedLine.key) {
        if (deskEntry.revision !== null && String(selectedLine.revision) !== deskEntry.revision) {
          setNotice("产品已有更新，已打开最新版本，请重新核对。");
        } else if (deskEntry.scene && isSalesAE(selectedLine.fields)) {
          setWorkspaceTab("preview");
        }
      }
      if (!review && !readOnly && !openConfigInitially && !openAccessoryInitially && !openTechnicalCostingInitially && !aeOnly &&
          resumePricing) {
        setWorkspaceTab("pricing");
        if (openSheetInitially && (hasCurrentSheet || (generated?.pendingLines?.length && savedKeys))) previewPending.current = true;
      }
    }
    onSelectionControls?.({
      notify: showQuoteToast,
      technicalCosting: canRequestCosting
        ? () => setTechnicalCostingOpen(true) : undefined,
      technicalCostingReason: Object.keys(edits).length ? "请先保存当前明细。" : undefined,
      checkingData,
      currentProduct: addProductOpen ? "新增产品" : ("第 " + (currentIndex + 1) + " / " + doc.lines.length + " 项 · " + line.name),
      pendingRevision: reprice.state?.pending,
      inspectStep: showReceipt && inspecting ? (checkingData ? reprice.show ? 2 : 1 : 0) : pastStep,
      revisionSheet: reprice.state && inspecting && checkingData ? Boolean(reprice.sheet && !reprice.needsGeneration) : undefined,
      canCheck: canAdjust && !addProductOpen && !renaming,
      switchStep: reprice.busy || busy || calculating || reviewDialog || modal || deleting ? undefined : step => {
        if (step === 1 && !canAdjust) return;
        const tab = step === 1 ? "pricing" : "configuration";
        if (step === 2 && reprice.state && checkingData && inspecting) { reprice.preview(true); return; }
        if (showReceipt) {
          setPastStep(step === 3 && approved && !reprice.state?.pending ? 3 :
            step === 4 && (ordered || approved?.contractId) ? 4 :
            step === 5 && ordered && approved?.contractId ? 5 : undefined);
          inspectTab(step > 1 ? undefined : tab);
        }
        else openWorkspaceTab(tab);
      },
      draftOutput: !review && !readOnly ? {
        reason: draftOutputReason,
        submitReason: draftSubmitReason,
        currentSheet: hasCurrentSheet,
        checkFreight: migrateFreight && canAdjust ? focusProjectFreight : undefined,
        generate: draftOutputReason ? undefined : generateDraftSheet,
        markGenerated: async sheet => {
          const saved = await markQuoteGenerated(id, salesSignature,
            salesLines.map(({ key, revision, factor, fields }, index) => ({
              key, revision, factor, configuration: { ...calculationLines[index].fields, series: fields.series },
            })), sheet.quoteOutput?.revision ?? 0, batchPreview ? pendingRows : undefined).then(result => {
            if (result?.id !== id || result.ownerId !== doc.ownerId || result.draftQuoteGenerated?.signature !== salesSignature ||
                !Array.isArray(result.lines) || result.lines.length !== doc.lines.length ||
                result.draftQuoteGenerated.lines.length !== sheet.lines.length ||
                result.draftQuoteGenerated.lines.some((item, i) => item.key !== sheet.lines[i].key)) throw new Error("选型回执不完整。");
            return result;
          }).catch(error => {
            if (uncertainWrite(error)) void checkSaved();
            throw error;
          });
          const revisions = new Map(saved.lines.map(item => [item.key, item.revision]));
          sheet.lines = sheet.lines.map(item => ({ ...item, revision: revisions.get(item.key) ?? item.revision }));
          if (alive.current) {
            setDoc(saved);
            setEdits(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => skippedKeys.has(key))));
            onChanged(saved, true);
          }
        },
        submit: draftSubmitReason ? undefined : openReviewDialog,
        saved: result => {
          // A saved product discount can differ from its siblings in the same series.
          if (salesLines.some(row => result.productDiscountFactors?.[row.key] !== undefined &&
              result.productDiscountFactors[row.key] !== row.factor)) {
            try { sessionStorage.removeItem(salesCalculationKey(id)); } catch { /* storage unavailable */ }
            setCalculation(null);
          }
          setDoc(current => current && {
            ...current, draftQuoteOutput: result,
            draftQuoteGenerated: current.draftQuoteGenerated && { ...current.draftQuoteGenerated, outputRevision: result.revision },
          });
        },
      } : undefined,
      actions: {
        reload: !busy && error && !modal && !reviewDialog ? reloadSelection : undefined,
      },
      feedback: !review && !modal && !deleting
        ? { text: error || notice, error: Boolean(error) } : undefined,
    });
    // The host now holds the controls for the saved revisions, including any new rates.
    if ((previewPending.current || showPreview) && checkingData && !busy && !calculating &&
        (!basisNeeded || basisError || !previewPending.current)) {
      previewPending.current = false;
      setShowPreview(false);
      if (!draftOutputReason) onPreview?.();
      else if (draftOutputReason) setCalculationError(draftOutputReason);
    }
  });
  // Load the saved, pre-discount components once. Changing terms does not fetch or persist anything.
  useEffect(() => {
    if (!doc || !selectedLine || !checkingData || busy || calculating || approved || review || readOnly ||
        aeOnly || doc.hasOfficialVersion || !salesLines.length || check ||
        (currentCalculation && !calculationStale && salesLines.every(item => currentCalculation.result.priceAudit?.[item.key])) ||
        !includedLines.length) return;
    const controller = new AbortController();
    setBasisError("");
    void calculateSalesQuote(id, salesLines, partial ? pendingRows : undefined, false,
      AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])).then(result => {
      if (controller.signal.aborted) return;
      if (!matchesList(result.lines) || !result.lines.every(row => Number.isFinite(row.amount) && Number(row.quantity) > 0) ||
          !salesLines.every(item => result.priceAudit?.[item.key]) ||
          quoteSalesSignature(salesLines, result.priceAudit) !== salesSignature) {
        setBasisError("报价依据有变化，请重新取价。");
        return;
      }
      setCalculation({ signature: salesSignature, result });
    }).catch(error => { if (!controller.signal.aborted) setBasisError(explain(error)); });
    return () => controller.abort();
  }, [id, doc, checkingData, busy, calculating, approved, review, readOnly, edits, calculation, basisAttempt, check, batches.signature]);
  if (!doc)
    return (
      <section className="sel-page arc-workbench-theme sel-load">
        <h1>报价选型</h1>
        <p role={loadError ? "alert" : "status"}>{loadError || <TimedLoad label="读取报价与原图" />}</p>
        {loadError && <Button onClick={() => retry((a) => a + 1)}>重新连接</Button>}
      </section>
    );
  if (!selectedLine) return (
    <section className="sel-page arc-workbench-theme sel-load">
      <h1>{doc.code}</h1>
      <p role="alert">这张报价中找不到指定明细。</p>
    </section>
  );
  // Keep the active editor (including unsaved fields) intact while pricing saved products.
  const pendingSelection = scoped ? doc.lines.filter(item => !batches.chosen.has(item.key))
    : !approved && !review && !doc.hasOfficialVersion
      ? doc.lines.filter(item => item.status === "draft" || item.status === "missing" ||
          (batches.enabled && item.quoteDisposition && item.key !== selectedLine.key)) : [];
  const line = checkingData && pendingSelection.includes(selectedLine)
    ? doc.lines.find(item => !pendingSelection.includes(item) && item.status === "confirmed") ?? selectedLine : selectedLine;
  const locked = readOnly || awaitingReview || (line.status === "submitted" && !revising);
  const buffer = locked ? undefined : edits[line.key];
  const savedFields = migrated.get(line.key) ?? buffer?.fields ?? line.fields;
  function selectionFields(item: SelectionLine) {
    if (readOnly || awaitingReview || (item.status === "submitted" && !revising)) return item.fields;
    const pending = edits[item.key]?.fields;
    const fields = withCabinetUnit(migrated.get(item.key) ?? pending ?? item.fields);
    if (pending) return fields;
    return fields.kind === "accessory" || fields.thickness?.trim() ? fields : { ...fields, thickness: "1.5" };
  }
  const f = selectionFields(line);
  const activeTab = workspaceTab;
  const legacyPlate = isSalesAE(f) && f.cabinetMaterial === undefined && f.mountMaterial !== undefined;
  const confirmForEngineering = isSalesAE(f) && cabinetCategory(f) === "galvanized";
  const unitPrice = buffer?.unitPrice ?? (line.unitPriceCents === undefined ? "" : (line.unitPriceCents / 100).toFixed(2));
  const unitPriceCents = priceInCents(unitPrice);
  const drawingLine = doc.lines.find(item => item.key === drawingTarget && (revising || item.status !== "submitted"));
  const replacing = modal === "replace" ? replacement : null;
  const stagedDrawings = doc.draftDrawings ?? [];
  const replacingStaged = Boolean(replacing && stagedDrawings.some(file => file.id === replacing.id));
  const previousDrawings = [...(drawingLine?.previousDrawings ?? []), ...(doc.previousDraftDrawings ?? [])];
  const associating = modal === "associate";
  const stagedFile = associating ? stagedDrawings.find(file => file.id === stagedDrawingIds[0]) : undefined;
  // In configuration, keep the existing batch save for other fully filled products.
  // In pricing, only rows that have been confirmed can contribute to the subtotal.
  const skipped = pendingSelection.filter(item => {
    if (checkingData || item.quoteDisposition) return true;
    if (item.key === line.key) return false;
    const fields = selectionFields(item);
    return quantityIssue(fields) || findIssue(fields) ||
      (isSalesAE(fields) && cabinetCategory(fields) === "galvanized") ||
      (fields.kind !== "accessory" && mergedSeries(quoteProductSeries(fields)) !== "AE");
  });
  const pendingRows = skipped.map(({ key, revision }) => ({ key, revision }));
  const skippedKeys = new Set(skipped.map(item => item.key));
  const includedLines = doc.lines.filter(item => !skippedKeys.has(item.key));
  const partial = pendingRows.length > 0;
  const batchPreview = scoped && partial;
  const remainingForQuote = reviewDialog && batchPreview ? skipped.filter(item => !item.quoteDisposition).length : 0;
  const directReview = direct && !review;
  const savedKeys = doc.draftQuoteOutput?.batchLineKeys;
  const scopeChanged = scoped && (partial || !!savedKeys) && (!savedKeys ||
    includedLines.length !== savedKeys.length || includedLines.some((item, i) => savedKeys[i] !== item.key));
  const nextSelection = skipped.find(item => !item.quoteDisposition && item.status !== "confirmed");
  const calculationLines = includedLines.map(item => ({
    ...item, fields: selectionFields(item)
  }));
  function costProgress(key: string, row = false) {
    const jobs = materialBook.job(key);
    const stage = jobs.material?.timing ? "material" : "labor";
    const timing = jobs[stage]?.timing;
    if (!timing) return null;
    const compact = timing.state === "failed" ? "取量失败" : timing.state === "offline" ? "正在重连"
      : stage === "material" ? "板件" : "净重";
    return <span className="quote-current-progress" data-row={row || undefined}>
      <CostProgress timing={row ? { ...timing, stage: compact, issue: undefined } : timing} compact />
      {timing.state === "failed" && <Button size="sm" type="button" variant="ghost"
        onClick={event => { event.stopPropagation(); materialBook.retry(key, stage); }}>重试</Button>}
    </span>;
  }
  const settings = doc.draftQuoteOutput;
  const discountSettings = approved ?? settings;
  const inheritedFactors = approved ? undefined : legacyQuoteLineFactors(discountScope, calculationLines);
  const savedSeriesDiscount = (series: string) => approved ? undefined : settings?.seriesDiscountFactors?.[series];
  const savedProductDiscount = (productKey: string) => discountSettings?.productDiscountFactors?.[productKey]
    ?? discountSettings?.discountFactor;
  const previousDiscount = (item: (typeof calculationLines)[number]) =>
    savedSeriesDiscount(quotePricingGroup(item.fields)) ?? savedSeriesDiscount(quoteProductSeries(item.fields))
      ?? savedProductDiscount(item.key) ?? inheritedFactors?.get(item.key);
  const productsBySeries = new Map<string, { label: string; count: number; factors: Set<number> }>();
  for (const item of calculationLines) {
    const series = quotePricingGroup(item.fields);
    if (!series || fixedPriceAccessory(item.fields)) continue;
    const option = selectedSeries(item.fields);
    const label = series === "ACCESSORY" ? "独立附件（适用类别）" : option && option.label !== series ? option.label : series + " 系列";
    const group = productsBySeries.get(series) ?? { label, count: 0, factors: new Set<number>() };
    group.count++;
    const factor = previousDiscount(item);
    if (factor !== undefined) group.factors.add(factor);
    else if (series === "AE" && !approved) group.factors.add(1);
    productsBySeries.set(series, group);
  }
  const seriesDiscounts = [...productsBySeries].map(([series, group]) => {
    const saved = savedSeriesDiscount(series);
    const mixed = saved === undefined && group.factors.size > 1;
    const factor = saved ?? (mixed ? undefined : group.factors.values().next().value ?? (approved ? undefined : 1));
    const value = discountEdits[series] ?? (factor === undefined ? "" : String(factor));
    const draft = factorNumber(value);
    const changed = discountEdits[series] !== undefined && draft !== factor;
    return { series, ...group, mixed, factor, value, draft, changed };
  });
  const factorBySeries = new Map(seriesDiscounts.map(group => [group.series, group.factor]));
  const salesLines: SalesPriceLine[] = calculationLines.map(item => ({
    key: item.key,
    revision: (item.status !== "submitted" || revising) ? edits[item.key]?.revision ?? item.revision : item.revision,
    factor: fixedPriceAccessory(item.fields) ? 1 : factorBySeries.get(quotePricingGroup(item.fields)) ?? previousDiscount(item) ?? 1,
    fields: salesPricingFields(item.fields),
  }));
  const aeOnly=calculationLines.some(v=>v.fields.kind==="cabinet"&&isAE(v.fields.model))&&!approved;
  const aeReason="本单含 AE 箱，仅交物料清单，暂不计算报价。";
  const salesSignature = quoteSalesSignature(salesLines);
  const matchesList = (rows?: { id: string }[]) => Array.isArray(rows) && rows.length === salesLines.length &&
    rows.every((row, index) => row.id === salesLines[index].key);
  const costResult = !aeOnly && !approved && !review && !Object.keys(edits).length &&
    matchesList(legacyCalculation?.result.lines) && legacyCalculation?.result.lines.every((row, i) =>
      Number(row.quantity) === Number(calculationLines[i].fields.quantity))
    ? legacyCalculation.result : undefined;
  const currentCalculation = !aeOnly && calculation?.reviewRound === review?.round && matchesList(calculation?.result.lines)
    ? calculation : null;
  const materialView = !approved && !doc.hasOfficialVersion && !readOnly && !review
    ? materialBook.projection(calculationLines) : undefined;
  const freightBases = materialView && !costResult ? calculationLines.map(item => freightBasis(
    item.key, item.name, Number(item.fields.quantity), item.fields.kind === "accessory",
    materialBook.job(item.key).material?.data)) : [];
  if (materialView && freightBases.length) {
    const estimates = calculateFreight(freightBases, doc.costFreightSetting, partial);
    for (const [key, costFreight] of estimates) {
      // Manual freight also works for a draft without an AE material calculator.
      const estimate = materialView[key] ?? { subtotal: null, complete: false, trial: false, partIds: [] };
      materialView[key] = { ...estimate, costFreight };
    }
  }
  const quoteResult = currentCalculation?.result ?? costResult;
  const attachmentAudit: Record<string, import("./selection-api").AccessoryPriceAudit> | undefined =
    approved?.priceAudit ?? quoteResult?.priceAudit;
  const awaitingPrice = new Set(Object.entries(attachmentAudit ?? {}).filter(([, audit]) =>
    audit.pending || audit.priceDetails?.some(row => row.source === "pending")).map(([key]) => key));
  // A copied unit price includes its original fittings. Mirror the server's invalidation.
  const fittings = (fields: Specs) => JSON.stringify([fields.extras, ...modelKinds.map(kind =>
    (fields.catalogParts?.[kind] ?? []).map(part => [part.id, Number(part.perUnit)]).sort())]);
  const changedLocks = new Set(calculationLines.filter((item, index) =>
    lockPriceChanged(includedLines[index].fields, item.fields) || doc.copiedVersionId &&
      fittings(includedLines[index].fields) !== fittings(item.fields)).map(item => item.key));
  const outputPrice = (key: string) => review || approved || changedLocks.has(key) ? undefined : settings?.edits[key];
  const componentPricing = new Map<string, ReturnType<typeof quoteComponentPricing>>();
  for (const [key, audit] of Object.entries(currentCalculation?.result.priceAudit ?? {})) {
    const prices = outputPrice(key)?.componentPrices;
    if (prices) componentPricing.set(key, quoteComponentPricing(audit, prices));
  }
  const quoteLines = currentCalculation?.result.lines.map(row => {
    const previous = costResult?.lines.find(line => line.id === row.id);
    const override = outputPrice(row.id)?.unitPriceCents;
    const amount = override === undefined ? row.amount : discountedCents(override, Number(row.quantity)) / 100;
    const pricing = componentPricing.get(row.id);
    return { ...row, amount, unitPrice: pricing ? pricing.originalUnitCents / 100 : row.unitPrice,
      costUnit: previous?.costUnit, costTotal: previous?.costTotal };
  }) ?? quoteResult?.lines;
  const pricingReadOnly = aeOnly || readOnly || awaitingReview || Boolean(approved);
  const adjusting = checkingData && !review && !approved && !readOnly && !doc.hasOfficialVersion && !aeOnly;
  const coating: CoatingControl | undefined = checkingData && materialView && !costResult && !pricingReadOnly &&
    !locked && !line.receipt && isSalesAE(f) && !!f.model && (!login || login.id === doc.ownerId) ? {
    mode: line.coatingSetting?.mode ?? "off", finish: f.finish, disabled: busy || calculating,
    saving: coatingSave?.key === line.key && !coatingSave.issue,
    issue: coatingSave?.key === line.key ? coatingSave.issue : undefined,
    async change(mode) {
      if (busy || calculating || mode === (line.coatingSetting?.mode ?? "off")) return;
      setCoatingSave({ key: line.key });
      setBusy(true);
      try {
        const { setting } = await setCoating(id, line.key, {
          revision: line.revision, version: line.coatingSetting?.version ?? 0, mode,
          fields: buffer || migrated.has(line.key) ? f : undefined,
        });
        if (!alive.current) return;
        const next = { ...doc, lines: doc.lines.map(item => item.key === line.key ? { ...item, coatingSetting: setting } : item) };
        setDoc(next);
        onChanged(next, true);
        setCoatingSave(undefined);
      } catch (err) {
        if (alive.current) setCoatingSave({ key: line.key, issue: explain(err) });
      } finally {
        if (alive.current) setBusy(false);
      }
    },
  } : undefined;
  const savedProductFreight = (approved ?? settings)?.productFreightCents ?? {};
  const allocatedFreight = Object.values(savedProductFreight).reduce((sum, cents) => sum + cents, 0);
  const freightCents = approved ? approved.freightCents ?? allocatedFreight
    : settings?.projectFreightCents ?? (allocatedFreight + (settings?.freightCents ?? 0));
  const freightText = freightEdit ?? (freightCents ? (freightCents / 100).toFixed(2) : "");
  const freightDraft = freightText.trim() ? priceInCents(freightText.trim()) : 0;
  const migrateFreight = !pricingReadOnly && freightCents > 0 && settings?.projectFreightCents === undefined;
  const sharesMismatch = adjusting && (!partial || scoped) && freightCents !==
    calculationLines.reduce((sum, item) => sum + (savedProductFreight[item.key] ?? 0), 0);
  const pendingFreight = migrateFreight || sharesMismatch || freightDraft !== freightCents;
  const products = calculationLines.filter(item => item.fields.kind !== "accessory");
  const freightItems = products.length ? products : calculationLines;
  const unitCount = freightItems.reduce((sum, item) => {
    const quantity = Number(item.fields.quantity || item.quantity);
    return Number.isSafeInteger(quantity) && quantity > 0 ? sum + quantity : NaN;
  }, 0);
  const previewShares = (pendingFreight || partial) && freightDraft !== undefined
    ? previewFreight(freightDraft, freightItems) : undefined;
  const displayedShares = pendingFreight || partial ? previewShares ?? {} : savedProductFreight;
  const productFreight = displayedShares[line.key] ?? 0;
  const freightUnit = products.length ? "台" : "件";
  const freightHint = freightDraft === undefined ? "请填写非负金额，最多两位小数。"
    : pricingReadOnly && (approved || settings?.projectFreightCents === undefined) ? "已按当前版本记录计入报价。"
    : !unitCount ? "填写产品数量后自动平摊。"
    : !freightDraft ? "共 " + unitCount + " " + freightUnit + "，按数量平摊。"
    : "共 " + unitCount + " " + freightUnit + "，每" + freightUnit + (freightDraft % unitCount ? "约 " : " ")
      + formatAmount(freightDraft / unitCount / 100)
      + (products.length && products.length !== calculationLines.length ? "，附件不参与分摊" : "")
      + (pendingFreight && !previewShares ? "，核算后生效" : "，本产品分摊 " + formatAmount(productFreight / 100));
  const pendingDiscounts = seriesDiscounts.filter(group => group.changed);
  const rates = new Map(calculationLines.map((item, index) => {
    const key = item.key;
    const group = seriesDiscounts.find(g => g.series === quotePricingGroup(item.fields));
    const fixed = fixedPriceAccessory(item.fields);
    const original = salesLines[index].factor;
    // A legacy mixed series has no recorded default. Never infer one from the first product.
    const preserved = !!group?.mixed && !unified[group.series] && !followSeries[key];
    const separate = !fixed && (lineRates[key] !== undefined || preserved);
    const baseline = group?.changed ? group.draft : original;
    const value = fixed ? "1" : lineRates[key] ?? (preserved ? String(original) : group?.changed ? group.value : String(original));
    const factor = factorNumber(value);
    const valid = Number.isFinite(factor);
    const changed = !fixed && separate && factor !== baseline;
    return [key, { key, series: group?.series, fixed, value, factor, valid, separate, changed, original }];
  }));
  const pendingLines = [...rates.values()].filter(row => row.changed);
  const invalidRates = pendingLines.some(row => !row.valid) || pendingDiscounts.some(group => !Number.isFinite(group.draft));
  const pricingConfirmation = revising ? "「保存折扣和运费」" : (partial && !scoped) || doc.directFlow ? "「保存调价」" : "「保存并预览」";
  const pricingIssue = partEdits ? "请先应用或取消附件临时价。"
    : scopeChanged || pendingLines.length || pendingFreight || pendingDiscounts.length
      ? "请使用" + pricingConfirmation + "确认折扣和项目运费。" : "";
  const merchandiseTotal = currentCalculation && quoteLines
    ? quoteLines.reduce((sum, row) => sum + Math.round((row.amount ?? 0) * 100), 0) / 100
    : quoteResult?.total;
  const draftQuoteTotal = merchandiseTotal === undefined ? undefined : freightCents
    ? Math.round((merchandiseTotal - (currentCalculation ? 0 : quoteResult?.freight ?? 0)) * 100 + freightCents) / 100
    : merchandiseTotal;
  const detailLines = calculationLines.map((item, index) => {
    const discountFactor = approved || review
      ? savedSeriesDiscount(quotePricingGroup(item.fields)) ?? previousDiscount(item) ?? 1
      : salesLines[index].factor;
    const finalLine = approved?.lines.find(row => row.lineId === item.key);
    if (finalLine) return {
      id: item.key, number: item.number, name: finalLine.name, specification: cabinetSpecification(finalLine.specification, item.fields.kind),
      ...detailMaterial(item.fields), unit: finalLine.unit, quantity: finalLine.quantity,
      type: item.fields.kind === "accessory" ? "独立附件" : undefined,
      unitPrice: finalLine.unitPriceCents / 100, amount: finalLine.amountCents / 100, discountFactor,
    };
    const fields = item.key === line.key ? f : item.fields;
    const sizes = [fields.width, fields.depth, fields.height];
    const cabinetSize = fields.kind === "cabinet" && sizes.every(Boolean) ? formatSelectionDimensions(fields) + " mm" : undefined;
    const priced = review ? undefined : quoteLines?.find(row => row.id === item.key);
    if (priced) return { ...priced, number: item.number, name: item.name,
      // Only reformat a size generated by the calculator. Preserve custom specifications.
      specification: cabinetSize && priced.specification === sizes.map(Number).join(" × ") + " mm"
        ? cabinetSize : priced.specification,
      discountFactor: item.fields.kind === "accessory" && priced.discount === false ? 1 : discountFactor,
      ...detailMaterial(fields, priced.material) };
    const quantity = Number(item.fields.quantity);
    const pendingPrice = revising ? edits[item.key]?.unitPrice : undefined;
    const price = aeOnly ? undefined : pendingPrice === undefined
      ? outputPrice(item.key)?.unitPriceCents ?? (changedLocks.has(item.key) ? undefined : item.unitPriceCents)
      : priceInCents(pendingPrice);
    return {
      id: item.key, number: item.number, name: item.name, ...detailMaterial(fields, fields.material || item.material),
      specification: fields.kind === "accessory" ? fields.model : cabinetSize ?? (sizes.every(Boolean) ? sizes.join(" × ") + " mm" : undefined),
      unit: fields.unit || item.unit,
      quantity: fields.quantity || item.quantity, type: fields.kind === "accessory" ? "独立附件"
        : productDiscountType(fields, item.name)?.label, discountFactor,
      unitPrice: price === undefined ? undefined : price / 100,
      amount: price !== undefined && Number.isFinite(quantity) && quantity > 0
        ? Math.round(price * quantity) / 100 : undefined,
    };
  });
  const calculationStale = currentCalculation ? currentCalculation.signature !== salesSignature : Boolean(legacyCalculation);
  const freshBasis = currentCalculation && !calculationStale ? currentCalculation.result.priceAudit : undefined;
  const basisNeeded = adjusting && calculationLines.some(item => !freshBasis?.[item.key]);
  const missingSale = adjusting && !basisNeeded && awaitingPrice.size > 0;
  const liveComponents = new Map<string, ReturnType<typeof quoteComponentPricing>>();
  // Row amounts exclude the separately allocated project freight. Apply discounts once, per eligible component.
  const displayLines = detailLines.map((row, index) => {
    const item = calculationLines[index];
    const series = quotePricingGroup(item.fields);
    const rate = rates.get(row.id)!;
    const changed = !rate.fixed && rate.factor !== rate.original;
    const audit = freshBasis?.[row.id];
    const quantity = Number(row.quantity);
    const components = rate.valid && audit && !awaitingPrice.has(row.id)
      ? previewComponents(audit, outputPrice(row.id)?.componentPrices, rate.factor) : undefined;
    if (components) liveComponents.set(row.id, components);
    const unknown = adjusting && (basisNeeded || awaitingPrice.has(row.id) || !rate.valid);
    const amount = unknown ? undefined : !changed ? row.amount
      : components && Number.isFinite(quantity) && quantity > 0 ? discountedCents(components.finalUnitCents, quantity) / 100 : undefined;
    const unitPrice = amount !== undefined && quantity > 0 ? Math.round(Math.round(amount * 100) / quantity) / 100
      : changed || unknown ? undefined : row.unitPrice;
    return { ...row, series: series === "ACCESSORY" ? "独立附件" : selectedSeries(item.fields)?.label ?? series,
      unitPrice, amount, discountFactor: rate.fixed ? 1 : rate.valid ? rate.factor : undefined };
  });
  const amounts = checkBatchAmounts(displayLines, freightDraft,
    pendingFreight || partial ? previewShares : displayedShares);
  const amountIssue = adjusting && !basisNeeded && !invalidRates && !missingSale ? amounts.issue : undefined;
  const previewTotal = invalidRates ? undefined : amounts.total;
  const productAmount = displayLines.find(item => item.id === line.key)?.amount;
  const productSubtotal = productAmount === undefined ? undefined : Math.round(productAmount * 100 + productFreight) / 100;
  const revisionTotal = detailLines.every(item => item.amount !== undefined)
    ? detailLines.reduce((sum, item) => sum + Math.round((item.amount ?? 0) * 100), freightCents) / 100 : undefined;
  const pricedAccessories = new Map(quoteResult?.accessories.map(part => [part.id, part]));
  const detailAccessories = calculationLines.flatMap<SalesPriceResult["accessories"][number]>(item => {
    const fields = item.key === line.key ? f : item.fields;
    if(isBound(fields)){
      if(fields.bomPlan||edits[item.key]&&item.status!=="submitted")return [];
      return (fields.materialBom?.rows??[]).filter(row=>!row.depth).map(row=>({
        id:item.key+":"+row.id,lineId:item.key,name:row.name,
        type:row.kind==="accessory"?"自制件" as const:"采购件" as const,
        specification:row.specification, quantity:row.quantity, perUnit:row.perUnit,
        cost:row.unitCost != null ? Number(row.unitCost) : undefined, included:row.standard && !row.charged,
      }));
    }
    const configured = [
      ...fields.extras.flatMap((part, index) => part.name.trim() ? [{ id: item.key + ":" + index, name: part.name, perUnit: part.perUnit, type: "自制件" as const }] : []),
      ...(["accessory", "auxiliary"] as const).flatMap(kind => (fields.catalogParts?.[kind] ?? []).map(part => ({
        id: item.key + ":" + part.id, name: part.name, specification: part.specification, perUnit: part.perUnit,
        type: kind === "accessory" ? "自制件" as const : "采购件" as const,
      }))),
    ];
    const prices = outputPrice(item.key)?.componentPrices;
    const adjustedPartPrices = new Map(modelKinds.flatMap(kind => (fields.catalogParts?.[kind] ?? []).flatMap(part => {
      const price = prices?.["attachment:" + part.id];
      return price === undefined ? [] : [[item.key + ":" + part.id, price / 100 / part.perUnit] as const];
    })));
    return configured.map(part => {
      const priced = pricedAccessories.get(part.id);
      return { ...part, ...priced, lineId: item.key, price: adjustedPartPrices.get(part.id) ?? priced?.price };
    });
  });
  // Standard fittings can have a signed sale of their own on an older quote.
  const allAccessories: SalesPriceResult["accessories"] = [...detailAccessories, ...calculationLines.flatMap(item => {
    const fields = item.key === line.key ? f : item.fields;
    return isBound(fields) ? [] : (fields.salesAssembly?.standard ?? []).map(part => ({
      id: item.key + ":" + part.id, lineId: item.key, name: part.name, included: true,
      perUnit: part.perUnit, specification: part.specification,
      type: part.kind === "accessory" ? "自制件" as const : "采购件" as const,
    }));
  })];

  const costAudit = approved?.priceAudit ?? (calculationStale ? undefined : withCableTrials(
    currentCalculation?.result.priceAudit, calculationLines, trialCatalog?.key === trialKey ? trialCatalog.prices : undefined));
  // Audit amounts are per cabinet and already include the quantity of each part.
  // Included fittings belong to the cabinet. Do not create a second sale from a current catalogue rate.
  const pricedParts: SalesPriceResult["accessories"] = allAccessories.filter(part => {
    if (!part.included || pricedAccessories.has(part.id)) return true;
    const key = part.lineId;
    return key && costAudit?.[key]?.attachments.some(row => key + ":" + row.id === part.id);
  }).map(part => {
    const key = part.lineId;
    if (!key || !part.perUnit) return part;
    const audit: ProjectAudit | undefined = costAudit?.[key];
    const quantity = Number(displayLines.find(row => row.id === key)?.quantity);
    const item = audit?.attachments.find(row => key + ":" + row.id === part.id);
    if (!(quantity > 0)) return part;
    const live = !costResult && materialView?.[key];
    const partKey = part.id.slice(key.length + 1);
    const estimate = live ? live.partCosts?.[partKey] : undefined;
    const liveType = live && live.currentKinds?.[partKey];
    const type = liveType || part.type;
    // A saved sale can outlive a purchase price or a move to in-house production.
    // Only its selling terms are reusable on a live selection.
    const useLiveCost = live && Boolean(liveType || live.lookup || live.partIds.includes(partKey));
    const value = useLiveCost ? estimate : item?.costCents == null ? undefined : item.costCents / 100;
    const authoritative = useLiveCost || Boolean(audit?.finishedOptions);
    const resolvedCost = value == null ? undefined : value / part.perUnit;
    const resolvedTotal = value == null ? undefined : Math.round(value * 100) * quantity / 100;
    if (attachmentAudit?.[key]?.priceDetails?.some(row => row.key === partKey && row.source === "pending")) {
      return { ...part, type, price: undefined, quoteTotal: undefined, referencePrice: false,
        cost: authoritative ? resolvedCost : part.cost, costTotal: authoritative ? resolvedTotal : part.costTotal };
    }
    if (!item) {
      const catalog = partDirectory?.get(part.id.slice(key.length + 1));
      const current = catalog && !catalog.priceHidden &&
        (catalog.name === part.name || aeKitPartName(undefined,part.name) === catalog.name) &&
        (!part.specification || part.specification === catalog.specification) ? catalog : undefined;
      const factor = part.factor ?? (approved || review ? audit?.factor : rates.get(key)?.factor)
        ?? displayLines.find(row => row.id === key)?.discountFactor ?? 1;
      const cost = useLiveCost ? resolvedCost : part.cost ??
        (current?.kind === "auxiliary" && current.price ? Number(current.price) : undefined);
      // Display only. Never add a standard part to the quoted cabinet amount a second time.
      const face = !part.included && current?.salesPrice && !current.facePriceIssue ? Number(current.salesPrice) : undefined;
      const price = part.price ?? (face != null && face > 0 && Number.isFinite(factor)
        ? discountedCents(Math.round(face * 100), factor) / 100 : undefined);
      return { ...part, type, factor: Number.isFinite(factor) ? factor : undefined, cost, price,
        referencePrice: part.price == null && price != null,
        costTotal: useLiveCost ? resolvedTotal : part.costTotal };
    }
    const component = item as ProjectAudit["attachments"][number] & Partial<QuotePriceAudit["attachments"][number]>;
    const rate = rates.get(key);
    const factor = component.discountable === false ? 1 : approved || review ? audit?.factor : rate?.factor;
    const base = outputPrice(key)?.componentPrices?.["attachment:" + item.id] ?? component.amountCents;
    const price = factor === audit?.factor && base === component.amountCents && component.discountedCents != null
      ? component.discountedCents : base != null && factor != null && Number.isFinite(factor)
        ? discountedCents(base, factor) : undefined;
    return {...part, type, included: part.included && price == null, factor: Number.isFinite(factor) ? factor : undefined,
      cost: authoritative ? resolvedCost : resolvedCost ?? part.cost,
      costTotal: resolvedTotal,
      price: price == null ? part.price : price / 100 / part.perUnit,
      quoteTotal: price == null ? undefined : price * quantity / 100};
  });
  // Display only. Aggregate after the two original IDs have been priced and audited.
  const tableAccessories: SalesPriceResult["accessories"] = kitEntries(pricedParts.map(part => {
    const record = partDirectory?.get(part.id.slice((part.lineId?.length ?? 0) + 1));
    return { ...part, code: record?.code, kitId: record?.kitId, kitRole: record?.kitRole,
      unit: record?.unit ?? "件", group: [part.type, !!part.included, part.factor].join(":") };
  })).map(entry => {
    const first = entry.first;
    if (!entry.kit) return { ...first, name: aeKitPartName(first.code, first.name) };
    const [a,b] = entry.members;
    const sum = (key: "cost" | "price" | "costTotal" | "quoteTotal") =>
      a[key] == null || b[key] == null ? undefined : a[key] + b[key];
    return { ...first, name: entry.kit.name, specification: "套", price: sum("price"), cost: sum("cost"),
      quoteTotal: sum("quoteTotal"), costTotal: sum("costTotal"), referencePrice: a.referencePrice || b.referencePrice };
  });
  // Inner fittings are already in the quoted amount. Resolve each installation
  // once, without borrowing a price or a cost from an outer door with the same SKU.
  const innerPrices = new Map<string, Map<string, SalesPriceResult["accessories"][number]>>();
  if (!calculationStale) for (const item of pricedAccessories.values()) {
    if (!item.lineId) continue;
    const prefix = item.lineId + ":inner-";
    if (!item.id.startsWith(prefix)) continue;
    const [kind] = item.id.slice(prefix.length).split("-");
    const installed = innerPrices.get(item.lineId) ?? new Map();
    installed.set(kind, item);
    innerPrices.set(item.lineId, installed);
  }
  for (const { key, fields } of calculationLines) {
    const prefix = key + ":inner-";
    const frozen = edits[key] ? [] : fields.salesAssembly?.innerHardware ?? [];
    const actual = new Map(frozen.filter(row => row.charged).map(row => [row.kind, row]));
    const priced = innerPrices.get(key);
    if (!actual.size && !priced) continue;
    const costs = materialView && materialBook.job(key).material?.data?.supplies?.rows;
    const quantity = Number(fields.quantity);
    const rows = [...new Set([...actual.keys(), ...(priced?.keys() ?? [])])].flatMap(kind => {
      const record = actual.get(kind);
      const result = priced?.get(kind);
      const perUnit = result?.perUnit ?? record?.perUnit;
      if (!perUnit) return [];
      const partId = result?.id.slice(prefix.length + kind.length + 1) ?? record?.id;
      const id = result?.id ?? prefix + kind + "-" + (partId ?? "pending");
      const catalog = partId ? partDirectory?.get(partId) : undefined;
      const auditId = id.slice(key.length + 1);
      const audit = costAudit?.[key]?.attachments.find(item => item.id === auditId) as
        Partial<QuotePriceAudit["attachments"][number]> | undefined;
      const pending = attachmentAudit?.[key]?.priceDetails?.some(row => row.source === "pending" &&
        row.key.startsWith("inner:" + kind + ":"));
      const price = pending ? undefined : outputPrice(key)?.componentPrices?.["attachment:" + auditId] ?? audit?.amountCents ??
        (result?.price != null ? Math.round(result.price * perUnit * 100) : undefined);
      const cost = costs?.find(row => row.key === "inner:" + kind && (!partId || row.id === partId))?.amount;
      return [{ id, name: result?.name ?? record!.name, code: record?.code ?? catalog?.code,
        specification: result?.specification ?? [record?.specification, record?.lengthMm && record.lengthMm + " mm"].filter(Boolean).join(" · "),
        perUnit, unit: record?.unit ?? "件", price, cost,
        type: catalog?.kind === "accessory" ? "自制件" as const : "采购件" as const }];
    });
    for (const group of kitEntries(rows)) {
      const members = group.kit ? group.members : [group.first];
      const { id, perUnit, type } = group.first;
      const name = group.kit?.name ?? aeKitPartName(group.first.code,group.first.name);
      const price = members.every(row => row.price != null) ? members.reduce((sum, row) => sum + row.price!, 0) / 100 : undefined;
      const cost = members.every(row => row.cost != null) ? members.reduce((sum, row) => sum + row.cost!, 0) : undefined;
      tableAccessories.push({ id, lineId: key, name: name.startsWith("内门") ? name : "内门 · " + name,
        specification: group.kit ? "套" : members.map(row => row.specification).filter(Boolean).join(" / "),
        perUnit, type, factor: 1, price: price == null ? undefined : price / perUnit,
        quoteTotal: price == null || !(quantity > 0) ? undefined : price * quantity,
        cost: cost == null ? undefined : cost / perUnit,
        costTotal: cost == null || !(quantity > 0) ? undefined : cost * quantity });
    }
  }
  // A copied draft has prices for every confirmed line, but must be recalculated before issue.
  const copiedPrices = doc.copiedVersionId && !Object.keys(edits).length && doc.lines.length > 0 &&
    doc.lines.every(item => item.status === "confirmed" &&
      outputPrice(item.key)?.unitPriceCents != null);
  const pendingPrices = Boolean(scopeChanged || pendingLines.length || pendingDiscounts.length || pendingFreight);
  const checkTotal = (adjusting || pendingPrices) ? previewTotal : approved ? approved.amountCents / 100 : revising ? revisionTotal : review ? (review.totalCents === null ? undefined : review.totalCents / 100) : draftQuoteTotal ?? (copiedPrices ? previewTotal : undefined);
  const costStale = Boolean(currentCalculation && calculationStale || pendingPrices && previewTotal === undefined);
  // Table, detail, margin and submission must all use the same allocated freight
  // and the same live costs, including when the quote sheet is already open.
  const costReport = projectCost(displayLines, costResult?.costs ?? [], costAudit ?? {},
    displayedShares, checkTotal, costResult || costStale ? undefined : materialView);
  const priceRow = checkingData && costTarget?.lineId === line.key && costReport.rows.find(row => row.line.id === line.key);
  const calculationAmount = (value?: number) => typeof value === "number" ? formatAmount(value) : "—";

  const generated = doc.draftQuoteGenerated;
  const matchesGeneratedSheet = (!partial || scoped) && !includedLines.some(item => edits[item.key]) && !!generated &&
    (generated.pendingLines?.length ?? 0) === pendingRows.length &&
    generated.lines.length === salesLines.length &&
    generated.lines.every((line, index) => line.key === salesLines[index].key && line.revision === salesLines[index].revision) &&
    (generated.signature === salesSignature || matchesOutputRates(generated.signature, salesLines, settings) ||
      matchesLegacyAttachmentSignature(generated.signature, salesLines, doc.lines));
  const hasCurrentSheet = matchesGeneratedSheet && (generated?.outputRevision ?? 0) === (settings?.revision ?? 0) &&
    !pricingIssue;
  // Opening an unfinished quote still takes the salesperson to the outstanding selection.
  const resumePricing = copiedPrices || matchesGeneratedSheet || !!(savedKeys && generated && batches.enabled) ||
    (currentCalculation && !calculationStale && !Object.keys(edits).length &&
      doc.lines.every(item => item.status === "confirmed"));
  // A pending edit invalidates only that product. Engineering-only confirmations have no sales price.
  const hasCalculatedProduct = doc.lines.some(item => item.status === "confirmed" &&
    !edits[item.key] && !migrated.has(item.key) &&
    (!isSalesAE(item.fields) || cabinetCategory(item.fields) !== "galvanized"));
  const canAdjust = Boolean(approved || review || (!aeOnly && (resumePricing || hasCalculatedProduct)));
  const draftOutputReason = aeOnly ? aeReason : busy || calculating ? "请等待当前操作完成。"
    : check ? "请先核对服务端的保存结果。" : missingSale ? "请先补齐附件销售单价。"
    : basisNeeded ? basisError || "正在读取报价依据，请稍候。"
    : scoped && !salesLines.length ? "请勾选本次报价产品。"
    : amountIssue ? amountIssue
    : adjusting && (!partial || scoped) && !pricingIssue && checkTotal == null ? "请核对产品数量和分摊运费。"
    : partial && !scoped ? "还有 " + pendingRows.length + " 项产品未完成选型，请完成各项选型后再生成报价单。"
    : pricingIssue ? pricingIssue
    : matchesGeneratedSheet ? ""
    : !currentCalculation ? "请先完成整单核算，再生成报价单。"
    : calculationStale ? "报价数据已更改，请重新核算。"
    : "";
  const readyToPreview = !revising && onPreview && !draftOutputReason && (hasCurrentSheet || !!currentCalculation);
  const checkingTax = costReport.rows.some(row => {
    if (awaitingPrice.has(row.line.id)) return false;
    if (row.material?.lookup === "checking") return true;
    if (!row.material?.partsOnly) return false;
    const state = materialBook.job(row.line.id).material?.timing?.state;
    return state === "queued" || state === "running";
  });
  const negative = costReport.rows.find(row => !awaitingPrice.has(row.line.id) && row.material?.tax?.negative);
  const taxCheck = negative ? negative.line.name + " 的税基为负，请核对报价和扣减项。"
    : checkingTax ? "正在核对税费，请稍候。" : "";
  const draftSubmitReason = draftOutputReason || taxCheck ||
    (batchPreview && skipped.some(row => edits[row.key]) ? "请先暂存剩余产品的修改，再提交本批。" : "") ||
    (hasCurrentSheet ? "" : "请先按当前报价生成报价单。");

  const directLabel = doc?.directFlow?.kind === "contract" ? "生成合同" : "生成销售订单";
  const directReason = draftOutputReason.replaceAll("生成报价单", directLabel);
  async function finishSelection(file?: File) {
    if (!doc?.directFlow || !onDirectCreated || finishing.current) return;
    if (directReason || !currentCalculation || draftQuoteTotal === undefined) {
      setCalculationError(directReason || "请先保存并计算。");
      return;
    }
    finishing.current = true;
    setBusy(true);
    try {
      const upload = file ? await readContractPdf(file) : undefined;
      const result = await finishDirectSelection(id, salesLines.map((item, index) => ({
        key: item.key, revision: item.revision, factor: item.factor,
        configuration: { ...calculationLines[index].fields, series: item.fields.series },
      })), settings?.revision ?? 0, Math.round(draftQuoteTotal * 100), upload);
      if (alive.current) onDirectCreated(result);
    } catch (error) {
      finishing.current = false;
      if (alive.current) { setBusy(false); setCalculationError(explain(error)); }
    }
  }

  async function generateDraftSheet(): Promise<DraftQuoteSheet> {
    if (!doc || draftOutputReason) throw new Error(draftOutputReason || "请先完成整单报价核算。");
    // Check the live line revisions and prices before using this tab's calculation.
    const verifySignal = AbortSignal.timeout(45000);
    const [checked, current] = await Promise.all([
      calculateSalesQuote(id, salesLines, batchPreview ? pendingRows : undefined, false, verifySignal), getSelection(id, verifySignal),
    ]);
    if (current.id !== doc.id || current.ownerId !== doc.ownerId || current.review || current.hasOfficialVersion ||
        current.lines.length !== doc.lines.length || current.lines.some((item, index) =>
          item.key !== doc.lines[index].key || item.revision !== doc.lines[index].revision || item.status !== doc.lines[index].status)) {
      if (alive.current) setCheck("conflict");
      throw new Error("报价选型已变化，请先核对最新版本。");
    }
    const quoteOutput = current.draftQuoteOutput;
    if ((quoteOutput?.revision ?? 0) !== (settings?.revision ?? 0)) {
      if (alive.current) setCheck("conflict");
      throw new Error("报价设置已更新，请核对折扣和项目总运费后重新生成。");
    }
    if (salesLines.some(line => !checked.priceAudit?.[line.key] || checked.priceAudit[line.key].pending ||
        checked.priceAudit[line.key].priceDetails?.some(item => item.source === "pending"))) {
      if (alive.current) setCalculation({ signature: quoteSalesSignature(salesLines, checked.priceAudit), result: checked });
      throw new Error("请先在附件价格明细补齐销售单价。");
    }
    if (currentCalculation && !calculationStale &&
      (checked.total !== currentCalculation.result.total || JSON.stringify(checked.lines) !== JSON.stringify(currentCalculation.result.lines))) {
      if (alive.current) setCalculation({ signature: quoteSalesSignature(salesLines, checked.priceAudit), result: checked });
      throw new Error("报价明细已变化，请核对更新后的金额再预览。");
    }
    const rows = new Map(checked.lines.map(row => [row.id, row]));
    const lines = await Promise.all(calculationLines.map(async item => {
      const row = rows.get(item.key);
      const quantity = Number(row?.quantity);
      if (!row?.unit || !Number.isSafeInteger(quantity) || quantity <= 0 || typeof row.amount !== "number") {
        throw new Error(item.name + "的核算明细不完整，请在调价页重新计算报价。");
      }
      const override = quoteOutput?.edits[item.key];
      const amountCents = override?.unitPriceCents === undefined ? Math.round(row.amount * 100) : override.unitPriceCents * quantity;
      const fields = item.fields;
      const manual = fields.quoteRemarkManual ?? (fields.quoteRemark !== undefined);
      const note = override?.note ?? (!manual && edits[item.key] && item.status !== "submitted"
        ? (await previewQuoteRemark(id, item.key, edits[item.key].revision, fields)).remark
        : fields.quoteRemark ?? item.suggestedQuoteRemark ?? "");
      return {
        key: item.key, revision: item.revision, name: item.name, specification: row.specification ?? "",
        quantity, unit: row.unit, unitPriceCents: override?.unitPriceCents ?? Math.round(amountCents / quantity), amountCents, note,
        componentPrices: override?.componentPrices,
        productKind: fields.kind,
      };
    }));
    if (alive.current) setCalculation({ signature: quoteSalesSignature(salesLines, checked.priceAudit), result: checked });
    return { quoteId: id, code: doc.code, customer: doc.customer, version: "未送审", freightCents,
      productFreightCents: savedProductFreight,
      productDiscountFactors: Object.fromEntries(salesLines.map(({ key, factor }) => [key, checked.priceAudit?.[key]?.factor ?? factor])),
      amountCents: lines.reduce((sum, item) => sum + item.amountCents, freightCents), quoteOutput, lines,
      materialCheck: costResult ? undefined : materialSummary(calculationLines, materialView),
      supplyCheck: costResult ? undefined : materialSummary(calculationLines, materialView, "supplies"),
      laborCheck: costResult ? undefined : materialSummary(calculationLines, materialView, "labor"),
      costSummary: costResult?.costSummary, costs: costResult?.costs,
      priceAudit: checked.priceAudit ?? {} };
  }

  function showConfigurationIssue(item: SelectionLine, field: SpecKey, message: string) {
    choose(item.key);
    setAddProductOpen(false);
    // The field itself reports the issue. A separate toast would survive correction.
    setError("");
    setNotice("");
    setProblem({field, message});
    reportSalesError(message);
    setCalculationError("");
    setWorkspaceTab("configuration");
    if (compact) setSide("spec");
    const control = field === "material" && isSalesAE(selectionFields(item)) ? "cabinetMaterial" : field;
    requestAnimationFrame(() => section.current?.querySelector<HTMLElement>(
      '[data-spec~="' + control + '"] :is(input, textarea, button[role="combobox"])',
    )?.focus());
  }

  function focusProjectFreight() {
    if (!checkingData && !canAdjust) return;
    setWorkspaceTab("pricing");
    if (compact) setSide("spec");
    requestAnimationFrame(() => section.current?.querySelector<HTMLInputElement>("#quote-project-freight")?.focus());
  }

  function collectPricingUpdate(): QuotePricingSettings | undefined {
    if (pendingLines.some(row => !row.valid)) {
      setCalculationError("请在报价明细中填写 0 到 1 之间的折扣系数。");
      return;
    }
    const invalid = pendingDiscounts.find(group => !(group.draft >= 0 && group.draft <= 1));
    if (invalid) {
      setCalculationError(invalid.label + "折扣系数须在 0 到 1 之间。");
      return;
    }
    if (freightDraft === undefined) {
      setCalculationError("项目总运费须为非负金额，最多两位小数。");
      focusProjectFreight();
      return;
    }
    const pricing: QuotePricingSettings = { revision: settings?.revision ?? 0 };
    if (pendingDiscounts.length) {
      pricing.seriesDiscountFactors = Object.fromEntries(pendingDiscounts.map(group => [group.series, group.draft]));
    }
    if (pendingLines.length) pricing.lineDiscountFactors = Object.fromEntries(pendingLines.map(row => [row.key, row.factor]));
    if (scoped && (partial || savedKeys)) {
      pricing.batchLineKeys = includedLines.map(row => row.key);
      // While splitting, persist a series edit only on participating products.
      // Keep the original series rates on products still awaiting a quote.
      if (partial) {
        delete pricing.seriesDiscountFactors;
        pricing.lineDiscountFactors = Object.fromEntries([...rates.values()]
          .filter(rate => !rate.fixed && rate.valid && rate.original !== rate.factor)
          .map(rate => [rate.key, rate.factor]));
      }
    }
    if (pendingFreight || scopeChanged) pricing.projectFreightCents = freightDraft;
    return pricing;
  }

  function clearPricingEdits() {
    setFreightEdit(undefined);
    setLineRates({});
    setDiscountEdits({});
    setUnified({});
    setFollowSeries({});
  }

  // An interrupted write may have committed. Compare server revisions, never replay a write.
  async function checkSaved() {
    if (!doc || !alive.current) return;
    if (!unresolved.current) unresolved.current = line.key;
    setCheck("reading");
    try {
      const current = await getSelection(id, AbortSignal.timeout(12000));
      if (!alive.current) return;
      if (current.id !== id || !Array.isArray(current.lines)) throw new Error();
      const changed = current.ownerId !== doc.ownerId || current.review || current.hasOfficialVersion ||
        current.draftVersion !== doc.draftVersion || current.lines.length !== doc.lines.length ||
        current.draftQuoteOutput?.revision !== doc.draftQuoteOutput?.revision ||
        current.draftQuoteGenerated?.at !== doc.draftQuoteGenerated?.at ||
        current.lines.some((row, i) => {
          const old = doc!.lines[i];
          return row.key !== old.key || row.revision !== old.revision || row.status !== old.status ||
            row.engineering?.version !== old.engineering?.version;
        });
      setCheck(changed ? "conflict" : "");
      if (!changed) {
        unresolved.current = "";
        setError("");
        setCalculationError("");
        setNotice("服务器上的版本未变，已保留输入，请核对后再保存。");
      }
    } catch {
      if (alive.current) setCheck("offline");
    }
  }
  function acknowledge(saved: SelectionDoc) {
    if (!doc || saved?.id !== id || saved.ownerId !== doc.ownerId || !Array.isArray(saved.lines) ||
        !saved.lines.some(row => row.key === line.key && row.status === "confirmed") ||
        saved.lines.some(row => !row.fields || !Array.isArray(row.files))) throw new Error("选型回执不完整。");
  }
  function afterFinish(saved: SelectionDoc, mode: FinishMode) {
    lastFinish.current = performance.now();
    if (mode === "stay" || !visit) return;
    if (mode === "return") {
      setDepart(true);
      return;
    }
    const count = completedCount(saved);
    const next = nextProduct(saved, line.key);
    if (next && !saved.review && !saved.hasOfficialVersion && !saved.directFlow &&
        (!edits[next.key] || edits[next.key].revision === next.revision)) {
      productViews.current.delete(next.key);
      choose(next.key);
      setNotice("已完成 " + count + " / " + saved.lines.length + " 项，继续第 " +
        (saved.lines.indexOf(next) + 1) + " 项「" + next.name + "」。");
      return;
    }
    const missing = saved.lines.filter(item => item.status === "missing").length;
    const waiting = saved.lines.filter(item => item.status === "submitted").length;
    setEndOfQueue(count === saved.lines.length ? "本单 " + count + " 项选型已完成" :
      ["已完成 " + count + " / " + saved.lines.length + " 项", missing && missing + " 项待补件",
        waiting && waiting + " 项待核算", count + missing + waiting < saved.lines.length && "其余产品请单独核对"].filter(Boolean).join(" · "));
  }
  function finish(mode: FinishMode) {
    if (busy || calculating || locked || check || savingSelection.current || depart ||
        performance.now() - lastFinish.current < 600) return;
    setEndOfQueue("");
    if (!continuous) {
      if (confirmForEngineering) store("confirmed");
      else void submitCalculation(true);
      return;
    }
    if (confirmForEngineering) store("confirmed", undefined, mode);
    else void submitCalculation(true, mode);
  }
  async function submitCalculation(confirm = false, mode?: FinishMode, preview = false) {
    if (busy || calculating || pricingReadOnly || savingSelection.current || postingPricing.current || (confirm && check)) return;
    if (checkingData && amountIssue) { setCalculationError(amountIssue); return; }
    if (checkingData && !salesLines.length) { setCalculationError("请先勾选本次报价产品。"); return; }
    if (partEdits) { switchPriceTab("prices"); setCalculationError("请先应用或取消附件临时价。"); return; }
    // Very fast responses can re-enable the button between the two clicks.
    if (!pricingIssue && !Object.keys(edits).length && performance.now() - lastCalculation.current < 600) return;
    setCalculationError("");
    setError("");
    setNotice("");
    const pricing = confirm && pricingIssue ? collectPricingUpdate() : undefined;
    if (pricingIssue && !pricing) {
      if (!confirm) setCalculationError(pricingIssue);
      return;
    }
    if (pricing) {
      const zeroRows = displayLines.filter(row => {
        const rate = rates.get(row.id)!;
        return !rate.fixed && rate.factor === 0 && rate.original !== 0;
      });
      if (zeroRows.length) {
        const sample = zeroRows.slice(0, 3).map(row => row.name).join("、");
        const total = previewTotal === undefined ? "整单金额待重新计算。" : "预计含运费合计 " + formatAmount(previewTotal) + "。";
        if (!window.confirm("确认使用零折扣？\n" + sample + (zeroRows.length > 3 ? "等" : "") +
          "共 " + zeroRows.length + " 项的可折扣部分将按 0 元计价。固定价部分与运费不打折。\n" + total)) return;
      }
    }
    if (revising && pricing) {
      void change(() => saveQuotePricing(id, pricing), () => {
        clearPricingEdits();
        resetPricing();
        setNotice("折扣和运费已确认，待审金额已更新。");
      });
      return;
    }
    function incomplete(item: SelectionLine, field: SpecKey, message: string) {
      if (!checkingData) return showConfigurationIssue(item, field, message);
      const reason = "第 " + item.number + " 项「" + item.name + "」：" + message + " 请在选型配置中补齐后再计算。";
      if (pricing && !preview) persistTerms(pricing, reason);
      else setCalculationError(reason);
    }
    for (const [index, item] of calculationLines.entries()) {
      const quantityError = quantityIssue(item.fields);
      if (quantityError) return showConfigurationIssue(item, "quantity", quantityError);
      const series = salesLines[index].fields.series?.replace(/_(SINGLE|DOUBLE)$/, "");
      if (item.fields.kind !== "accessory" && mergedSeries(series ?? "") !== "AE") {
        incomplete(item, "kind", series ? "当前核算支持 AE，请核对产品系列。" : "请选择产品系列。");
        return;
      }
      const issue = confirm && item.status !== "submitted" ? findIssue(item.fields) : null;
      if (issue) {
        incomplete(item, ...issue);
        return;
      }
    }
    if (mode) savingSelection.current = true;
    if (confirm) postingPricing.current = true;
    setCalculating(true);
    const lockDuringCalculation = revising || confirm;
    if (lockDuringCalculation) setBusy(true);
    try {
      const completed = confirm ? await confirmSalesCalculation(id, salesLines.map((item, index) => ({
        key: item.key, revision: item.revision, factor: rates.get(item.key)?.factor ?? item.factor,
        configuration: { ...calculationLines[index].fields, series: item.fields.series,
          extras: calculationLines[index].fields.extras.filter(part => part.name.trim()) },
      })), pricing, partial ? pendingRows : undefined, AbortSignal.timeout(120000)) : undefined;
      if (confirm) {
        if (!completed?.selection || !Array.isArray(completed.selection.lines) ||
            !Array.isArray(completed.result?.lines) || !completed.result.lines.every(row => Number.isFinite(row.amount)))
          throw new Error("选型回执不完整。");
        if (mode) acknowledge(completed.selection);
        if (checkingData && (completed.selection.id !== id || completed.selection.ownerId !== doc?.ownerId ||
            !matchesList(completed.result.lines) || !completed.result.lines.every(row => completed.result.priceAudit?.[row.id]))) throw new Error("选型回执不完整。");
      }
      const result = completed?.result ?? await calculateSalesQuote(id, salesLines);
      if (!alive.current) return;
      if (completed) {
        if (Object.keys(edits).length || migrated.size) clearRecordedCosts();
        setDoc(completed.selection);
        setEdits(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => skippedKeys.has(key))));
        if (pricing) clearPricingEdits();
        onChanged(completed.selection, true);
        setNotice(partial || preview ? "" : pricing ? "报价设置已保存，整单报价已核算。" : "选型已确认，整单报价已核算。");
      }
      if (revising) {
        const calculatedLines = result.lines.map(row => {
          const quantity = Number(row.quantity);
          if (typeof row.amount !== "number" || !Number.isSafeInteger(quantity) || quantity <= 0)
            throw new Error("报价明细不完整，请核对产品数量后重新核算。");
          return [row.id, Math.round(Math.round(row.amount * 100) / quantity)] as const;
        });
        const prices = new Map(calculatedLines);
        setEdits(previous => {
          const next = { ...previous };
          for (const item of calculationLines) {
            const price = prices.get(item.key);
            if (price === undefined || (price === item.unitPriceCents && previous[item.key]?.unitPrice === undefined)) continue;
            next[item.key] = { fields: item.fields,
              revision: previous[item.key]?.revision ?? item.revision, unitPrice: (price / 100).toFixed(2), calculated: true };
          }
          return next;
        });
      }
      const savedFields = new Map(completed?.selection.lines.map(row => [row.key, row.fields]));
      const snapshot = { signature: quoteSalesSignature(salesLines.map(row => {
        const current = savedFields.get(row.key);
        return { ...row, factor: rates.get(row.key)?.factor ?? row.factor,
          fields: current && row.fields.temporaryPrices ? salesPricingFields(current) : row.fields };
      }), result.priceAudit), result, reviewRound: review?.round };
      lastCalculation.current = performance.now();
      setCalculation(snapshot);
      if (!checkingData && (!mode || mode === "stay")) {
        openWorkspaceTab("pricing");
        if (compact) setSide("spec");
      }
      try { sessionStorage.setItem(salesCalculationKey(id), JSON.stringify(snapshot)); }
      catch { /* Keep the result in the active workspace. */ }
      if (preview && completed && (!partial || scoped) && checkingData) {
        const saved = completed.selection.draftQuoteOutput;
        const drift = result.lines.length !== displayLines.length || result.lines.some((row, index) => {
          if (row.id !== displayLines[index]?.id) return true;
          const unit = saved?.edits[row.id]?.unitPriceCents;
          const cents = unit == null ? Math.round((row.amount ?? NaN) * 100) : discountedCents(unit, Number(row.quantity));
          const audit = result.priceAudit?.[row.id];
          return !audit || audit.pending || audit.factor !== rates.get(row.id)?.factor ||
            cents !== Math.round((displayLines[index].amount ?? NaN) * 100) ||
            (saved?.productFreightCents?.[row.id] ?? 0) !== (displayedShares[row.id] ?? 0);
        });
        if (drift || (saved?.projectFreightCents ?? 0) !== freightDraft) {
          setCalculationError("已保存，最新价格或分摊有变动，请核对后再预览。");
        } else setShowPreview(true);
      }
      if (mode && completed) afterFinish(completed.selection, mode);
    } catch (error) {
      if (alive.current) {
        setCalculationError(explain(error));
        if (confirm && (mode || checkingData) && (uncertainWrite(error) || error instanceof DOMException)) void checkSaved();
      }
    } finally {
      if (confirm) postingPricing.current = false;
      if (mode) savingSelection.current = false;
      if (alive.current) {
        setCalculating(false);
        if (lockDuringCalculation) setBusy(false);
      }
    }
  }
  function edit(fields: Specs, price?: string) {
    setEndOfQueue("");
    setCalculationError("");
    const reprice = revising && lockPriceChanged(f, fields);
    setEdits((v) => ({
      ...v,
      [line.key]: {
        fields,
        revision: v[line.key]?.revision ?? line.revision,
        unitPrice: reprice ? "" : price ?? v[line.key]?.unitPrice,
        calculated: reprice || (price === undefined && v[line.key]?.calculated),
      },
    }));
    setProblem(old => {
      if (!old) return null;
      const issue = findIssue(fields);
      if (issue?.[0] === old.field) return { field: old.field, message: issue[1] };
      return old.field === "kind" && fields.series === f.series && fields.kind === f.kind ? old : null;
    });
    setError("");
    setNotice("");
  }
  function forget(k: string) {
    setEdits((prev) => {
      const next = { ...prev };
      delete next[k];
      return next;
    });
  }
  function choose(k: string, removedCurrent = false) {
    if (busy) return;
    setEndOfQueue("");
    if (k !== line.key || renaming !== k) {
      setRenaming(pendingNames.current.has(k) ? k : null);
    }
    if (k !== line.key) {
      requestStandalone(undefined);
      setStandaloneReady(undefined);
      setCostTarget(undefined);
      if (recovery.state === "pending" || recovery.state === "offline") recovery.ref.current?.wake();
      if (!checkingData && !removedCurrent) productViews.current.set(line.key, { tab: workspaceTab, top: section.current?.scrollTop ?? 0, side });
      const view = productViews.current.get(k);
      if (!checkingData) setWorkspaceTab(view?.tab ?? "configuration");
      setSide(view?.side ?? "spec");
      setAddProductOpen(false);
    }
    setKey(k);
    setCaptureKey("");
    setOpenAccessory(false);
    onLine(k);
    setLocate(null);
    setReplacedStagedDrawing(undefined);
    setError("");
    setNotice("");
    setProblem(null);
  }

  function productProgress(item: SelectionLine): ProductProgress {
    const draft = !readOnly && !awaitingReview && edits[item.key];
    if (draft) return draft.revision !== item.revision || ["offline", "volatile", "blocked", "conflict"].includes(recovery.state)
      ? "error" : "editing";
    if (item.status === "confirmed" || item.status === "submitted") return "confirmed";
    // Renaming or supplementing a drawing also increments the revision.
    const data = item.fields;
    const configured = data.kind || data.series || data.model || data.width || data.height || data.depth ||
      data.finish || data.color || data.frontDoor || data.rearDoor || data.drawingNo || data.structure ||
      data.baseHeight || data.quoteRemarkManual || data.materialBom || data.extras?.length ||
      Object.keys(data.evidence ?? {}).length ||
      (["quantity", "unit", "material", "thickness", "requirements"] as const)
        .some(field => (data[field] || "") !== (item[field] || ""));
    return item.status === "draft" && configured ? "editing" : "idle";
  }

  const editableProducts = !readOnly && !approved && !awaitingReview && !doc.hasOfficialVersion &&
    doc.lines.every(item => !item.receipt && (revising || item.status !== "submitted"));
  const productBusy = busy || calculating;
  const hasCabinetAttachmentPicker = f.kind !== "accessory" && !isBound(f) && (!line.fields.materialBom || f.detachBom);
  const canAddStandaloneAccessory = editableProducts && !locked && hasCabinetAttachmentPicker && isSalesAE(f);
  const standalonePending = standaloneRequest?.line === line.key && standaloneRequest.revision === line.revision;
  const assemblyMounted = activeTab === "configuration" && (!compact || side === "spec");
  const accessoryBlock = addProductOpen || renaming ? "请先完成产品编辑" :
    f.kind !== "cabinet" ? "请先选择柜体产品" : !canAddStandaloneAccessory ? "当前柜体暂无适配附件" :
    !f.model || !f.frontDoor || ![f.width, f.height, f.depth, f.thickness, f.quantity].every(v => Number(v) > 0) ||
      (!cabinetCategory(f) && !f.material) ? "请先完成柜体选型" :
    assemblyMounted && standaloneReady !== line.key ? "当前暂无可独立添加的适配件" : "";
  function openStandaloneAccessory() {
    if (accessoryBlock || productBusy || standalonePending || !canAddStandaloneAccessory) return;
    setCaptureKey("");
    setOpenAccessory(false);
    setWorkspaceTab("configuration");
    setSide("spec");
    requestStandalone({ line: line.key, revision: line.revision, sequence: ++standaloneSequence.current });
  }
  const picked = batchKeys ? doc.lines.filter(item => batchKeys.has(item.key)) : [];
  const deletingBatch = Array.isArray(deleting);
  const deleteKeys = new Set(deletingBatch ? deleting : deleting ? [deleting] : []);
  const deleteTargets = deleting ? doc.lines.filter(item => deleteKeys.has(item.key)) : [];
  const cabinets = doc.lines.filter(item => item.fields.kind === "cabinet").length;
  const productLines = doc.lines;
  function copyBlock(item: SelectionLine) {
    if (edits[item.key] && edits[item.key].revision !== item.revision) return "产品已变化，请核对选型草稿后再复制";
    if (item.fields.kind === "accessory" && item.fields.accessorySource) return "独立报价的附件请在原行调整数量";
    if (item.fields.kind === "accessory" && !cabinets) return "请先添加柜体";
    return "";
  }
  function deleteBlock(items: SelectionLine[]) {
    if (items.some(item => item.engineering)) return "已有技术交接记录，不能删除";
    if (!items.some(item => item.fields.kind === "cabinet")) return "";
    const removing = new Set(items.map(item => item.key));
    const kept = productLines.filter(item => !removing.has(item.key));
    if (kept.some(item => item.fields.accessorySource && removing.has(item.fields.accessorySource))) {
      return "请同时选中该柜体的独立附件，或先删除附件";
    }
    if (kept.some(item => item.fields.kind === "accessory") && !kept.some(item => item.fields.kind === "cabinet"))
      return "还有单独报价的附件，请保留至少一个柜体";
    return "";
  }
  const batchCopyBlock = productLines.length + picked.length > 1000 ? "复制后将超过 1000 项产品上限" :
    picked.map(copyBlock).find(Boolean) || "";
  const batchDeleteBlock = deleteBlock(picked);
  function focusProduct(key?: string) {
    requestAnimationFrame(() => productsHeading.current?.closest(".sel-product-rail")
      ?.querySelector<HTMLButtonElement>(key ? '[data-product-key="' + CSS.escape(key) + '"]' :
        '[data-product-key][aria-pressed="true"]')?.focus());
  }
  function openProductEditor(item?: SelectionLine, inPlace=false) {
    if (!editableProducts || productBusy) return;
    if (item && item.key !== line.key) choose(item.key);
    setAddProductOpen(!item);
    setRenaming(item?.key ?? null);
    setInlineName(inPlace&&item?item.key:"");
    if(inPlace)return;
    requestAnimationFrame(() => {
      const rail = productsHeading.current?.closest(".sel-product-rail");
      rail?.scrollTo(0, 0);
      rail?.querySelector<HTMLInputElement>(".quote-product-entry input")?.focus({ preventScroll: true });
    });
  }
  function nameEditor(item: SelectionLine) {
    if (!editableProducts || renaming !== item.key) return null;
    return <QuoteProductEntry key={item.key} open disabled={productBusy} initialName={item.name}
      draftName={pendingNames.current.get(item.key)}
      onNameChange={name => {
        if (name === item.name) pendingNames.current.delete(item.key);
        else pendingNames.current.set(item.key, name);
      }}
      onClose={() => {
        pendingNames.current.delete(item.key);
        setRenaming(null);
        setInlineName("");
        if(inlineName===item.key)
          requestAnimationFrame(()=>section.current?.querySelector<HTMLButtonElement>(".quote-product-name")?.focus({preventScroll:true}));
        else focusProduct(item.key);
      }}
      onSave={product => updateProduct({ action: "rename", key: item.key, name: product.name })} />;
  }
  // Old per-line cost snapshots have no revision check. Once a different selection
  // is saved, the old amounts must not reappear when the editor buffer is dropped.
  function clearRecordedCosts() {
    if (!legacyCalculation) return;
    setLegacyCalculation(null);
    try { sessionStorage.removeItem("nodo.quote.calculation." + id); } catch { /* Session storage is optional. */ }
  }
  function resetPricing() {
    setCalculation(null);
    clearRecordedCosts();
    setCalculationError("");
    try {
      sessionStorage.removeItem(salesCalculationKey(id));
    } catch { /* The in-memory calculation has already been cleared. */ }
  }
  async function updateProduct(action: ProductAction | ProductBatchAction) {
    if (!doc || !editableProducts || productBusy) return;
    const many = "items" in action;
    const removing = action.action === "delete" || action.action === "deleteMany";
    if (many && (!picked.length || (removing ? batchDeleteBlock : batchCopyBlock))) return;
    const first = many ? picked[0].key : action.key;
    const index = doc.lines.findIndex(item => item.key === first);
    if (index < 0) return;
    const target = doc.lines[index];
    const affected = many ? picked : [target];
    if (removing && (deleteKeys.size !== affected.length || affected.some(item => !deleteKeys.has(item.key))
      || deleteBlock(affected))) return;
    if (action.action === "disposition" && doc.lines.some(item =>
        (item.fields.accessorySource || item.key) === (target.fields.accessorySource || target.key) && edits[item.key])) {
      setError("请先暂存该产品或关联附件的修改。");
      return;
    }
    if (action.action === "copyMany") setCopyingBatch(true);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = await changeQuoteProduct(doc, action);
      if (!alive.current) return;
      resetPricing();
      if (many) setBatchKeys(undefined);
      if (removing) {
        setDeleting(undefined);
        if (renaming && deleteKeys.has(renaming)) setRenaming(null);
        for (const item of affected) {
          pendingNames.current.delete(item.key);
          productViews.current.delete(item.key);
          activeFiles.current.delete(item.key);
          for (const file of item.files) drawingViews.current.delete(file.id);
        }
        setEdits(old => {
          const kept = { ...old };
          for (const key of deleteKeys) delete kept[key];
          return kept;
        });
      }
      if (action.action === "disposition") {
        batches.reset();
        setDoc(next);
        onChanged(next, true);
        setNotice(action.state === "active" ? "已恢复报价" : action.state === "later" ? "已暂缓报价" : "已取消该项报价，可随时恢复");
        return;
      }
      if (action.action === "rename") {
        const renamed = next.lines[index];
        setEdits(old => old[action.key]?.revision === target.revision
          ? { ...old, [action.key]: { ...old[action.key], revision: renamed.revision } } : old);
        setDoc(next);
        onChanged(next, true);
        setNotice("产品名称已更新");
        return;
      }
      setDoc(next);
      onChanged(next, true);
      const removedCurrent = removing && deleteKeys.has(line.key);
      const selected = removedCurrent
        ? doc.lines.slice(doc.lines.indexOf(line) + 1).find(row => !deleteKeys.has(row.key)) ?? next.lines.at(-1)
        : action.action === "copy" && target.key === line.key ? next.lines[index + 1] : line;
      if (!selected) return;
      if (selected.key !== line.key) choose(selected.key, removedCurrent);
      setNotice(many ? `已${removing ? "删除" : "复制"} ${affected.length} 项产品` :
        action.action === "copy" ? "已复制「" + target.name + "」。" :
        action.action === "delete" ? "已删除「" + target.name + "」。" : "已调整产品顺序。");
      if (!removing) focusProduct(action.action === "move" ? target.key : selected.key);
    } catch (err) {
      if (action.action === "rename") throw err;
      if (alive.current) setError(explain(err));
    } finally {
      if (alive.current && action.action === "copyMany") setCopyingBatch(false);
      if (alive.current) setBusy(false);
    }
  }
  async function addProduct(product: NewQuoteProduct | NewQuoteAccessoryBatch) {
    setBusy(true);
    try {
      const next = await appendQuoteProduct(id, product);
      if (!alive.current) return;
      resetPricing();
      if (product.cabinetSource?.fields) forget(product.cabinetSource.key);
      setDoc(next);
      onChanged(next, true);
      choose("products" in product ? product.products[0].key : product.key);
      setWorkspaceTab("configuration");
      if (compact) setSide("spec");
      if (!("products" in product)) setNotice("已添加「" + product.name + "」。");
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function addStandaloneAccessory(items: StandaloneAccessory[]) {
    if (!canAddStandaloneAccessory || productBusy || addProductOpen || selectedLine?.key !== line.key) {
      throw new Error("当前柜体暂不能新增单独报价的附件。");
    }
    if (!items.length) throw new Error("请选择独立附件。");
    if (productLines.length + items.length > 1000) throw new Error("本报价最多支持 1000 项产品。");
    const partIds = (parts: Specs["catalogParts"]) => modelKinds.flatMap(kind => parts?.[kind]?.map(p => p.id) ?? []);
    const used = new Set(partIds(f.catalogParts));
    for (const row of productLines) {
      if (row.fields.accessorySource === line.key) partIds(row.fields.catalogParts).forEach(id => used.add(id));
    }
    const products = items.map(({ key, name, specification, quantity, unit, catalogParts }) => {
      const ids = partIds(catalogParts);
      if (ids.length !== 1) throw new Error("请重新选择「" + name + "」的适配规格。");
      if (used.has(ids[0])) throw new Error("「" + name + "」已选，请调整原有数量。");
      used.add(ids[0]);
      const selectionFields: Specs = {
        kind: "accessory", model: specification, quantity, unit, catalogParts,
        material: "", thickness: "", finish: "", color: "", frontDoor: "", rearDoor: "",
        width: "", depth: "", height: "", requirements: "", drawingNo: "", baseHeight: "",
        doorHinge: "", structure: "", extras: [], evidence: {},
      };
      return { key, name, quantity, unit, selectionFields };
    });
    await addProduct({
      products,
      cabinetSource: {
        key: line.key, revision: buffer?.revision ?? line.revision,
        ...(buffer || line.fields.kind !== "cabinet" ? { fields: f } : {}),
      },
    });
    requestAnimationFrame(() => productsHeading.current?.closest(".sel-product-rail")
      ?.querySelector<HTMLButtonElement>('[data-product-key="' + CSS.escape(products[0].key) + '"]')?.focus({ preventScroll: true }));
  }

  async function change(action: () => Promise<SelectionDoc>, done: (result: SelectionDoc) => void,
    mode?: FinishMode, reportError = setError) {
    if (busy || savingSelection.current) return;
    if (mode) savingSelection.current = true;
    setBusy(true);
    reportError("");
    setNotice("");
    try {
      const value = await action();
      if (!alive.current) return;
      if (mode) acknowledge(value);
      setDoc(value);
      done(value);
      onChanged(value, true);
      if (mode) afterFinish(value, mode);
    } catch (err) {
      if (alive.current) {
        reportError(explain(err));
        if (mode && uncertainWrite(err)) void checkSaved();
      }
    } finally {
      if (mode) savingSelection.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function reloadSelection() {
    const target = unresolved.current || line.key;
    const targetName = doc?.lines.find(item => item.key === target)?.name;
    if ((edits[target] || pricingIssue) && !window.confirm("重新载入会放弃「" + (targetName || "此项") + "」在本页的修改，继续吗？")) return;
    void change(async () => {
      const latest = await getSelection(id, AbortSignal.timeout(12000));
      if (!doc || latest?.id !== id || latest.ownerId !== doc.ownerId || !Array.isArray(latest.lines) ||
          !latest.lines.some(row => row.key === line.key)) throw new Error("单据已变化，请返回工作台重新打开。");
      return latest;
    }, () => {
      forget(target);
      clearPricingEdits();
      resetPricing();
      setPartEdits(false);
      setPriceTab("quote");
      setPricesVisited(false);
      unresolved.current = "";
      setCheck("");
      setCalculationError("");
      setNotice("已载入最新选型。");
    });
  }
  function saveReviewEdits() {
    if (!doc || busy || !revising) return;
    for (const item of calculationLines) {
      const message = quantityIssue(item.fields);
      if (message) return showConfigurationIssue(item, "quantity", message);
    }
    if (Object.values(edits).some(item => item.calculated) && (!currentCalculation || calculationStale)) {
      setWorkspaceTab("pricing");
      setError("报价数据已修改，请在调价页重新计算后保存。");
      return;
    }
    const original = doc;
    const changes = doc.lines.flatMap(item => {
      const pending = edits[item.key];
      if (!pending) return [];
      const price = pending.unitPrice === undefined ? item.unitPriceCents : priceInCents(pending.unitPrice);
      return [{ item, pending, price }];
    });
    const invalid = changes.find(({ price }) => price === undefined);
    if (invalid) {
      choose(invalid.item.key);
      setWorkspaceTab("pricing");
      setError("请填写有效的拟报价单价，最多保留两位小数。");
      return;
    }
    void change(async () => {
      let current = original;
      try {
        for (const { item, pending, price } of changes) {
          const fields = withCabinetUnit(pending.fields);
          current = await saveSelection(id, item, { ...fields, extras: fields.extras.filter(part => part.name.trim()) },
            "confirmed", pending.revision, price);
          if (!alive.current) return current;
          setDoc(current);
          forget(item.key);
        }
      } catch (error) {
        if (current !== original && alive.current) onChanged(current, true);
        throw error;
      }
      return current;
    }, () => setNotice("修改已保存。"));
  }
  function openWorkspaceTab(value: string) {
    if (checkingData && value !== "pricing" && partEdits) {
      switchPriceTab("prices");
      setCalculationError("请先应用或取消附件临时价。");
      return;
    }
    setRevealSpec(workspaceTab === "preview" && value === "configuration");
    setCaptureKey("");
    setOpenAccessory(false);
    setCostTarget(undefined);
    setWorkspaceTab(value);
    if (checkingData || value === "pricing") {
      section.current?.closest("#sales-record-body")?.scrollTo(0, 0);
      requestAnimationFrame(() => {
        const control = value === "pricing" ? section.current?.querySelector<HTMLElement>(".qa-header, #quote-project-freight")
          : section.current?.closest(".sel-workspace-tabs")?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
        if (control && !control.matches(":disabled")) control.focus({ preventScroll: true });
      });
    }
    section.current?.scrollTo(0, 0);
  }

  const currentIndex = doc.lines.indexOf(line);
  const issueNumber = /^第 (\d+) 项/.exec(calculationError)?.[1];
  const issueProduct = doc.lines.find(item => String(item.number) === issueNumber);
  function store(status: "draft" | "confirmed", afterSave?: () => void, mode?: FinishMode) {
    if (check || savingSelection.current) return;
    const quantityError = quantityIssue(f);
    if (quantityError) return showConfigurationIssue(line, "quantity", quantityError);
    if (revising && buffer?.calculated && (!currentCalculation || calculationStale)) {
      setWorkspaceTab("pricing");
      setError("报价数据已修改，请在调价页重新计算后保存。");
      return;
    }
    if (revising && unitPriceCents === undefined) {
      setWorkspaceTab("pricing");
      setError("请填写有效的拟报价单价，最多保留两位小数。");
      return;
    }
    if (status === "confirmed" && !review?.quick) {
      const issue = findIssue(f);
      if (issue) {
        showConfigurationIssue(line, ...issue);
        return;
      }
    }
    void change(
      () =>
        saveSelection(
          id,
          line,
          status === "confirmed" ? { ...f, extras: f.extras.filter(part => part.name.trim()) } : f,
          status,
          buffer?.revision,
          revising ? unitPriceCents : undefined,
          mode ? AbortSignal.timeout(60000) : undefined,
        ),
      () => {
        if (buffer || migrated.has(line.key)) clearRecordedCosts();
        forget(line.key);
        setModal(null);
        setNotice(
          revising ? "修改已保存。"
            : status === "draft"
            ? draftSavedMessage
            : confirmForEngineering ? "选型已确认，可交技术核对。"
            : isAE(f.model) ? "明细已确认，可交核算岗。" : "选型已保存。",
        );
        afterSave?.();
      },
      mode,
    );
  }
  function highlight(k: SpecKey) {
    setCaptureKey("");
    const p = f.evidence[k];
    if (p) {
      setLocate({ point: p, label: labels[k], seq: performance.now() });
      if (compact) setSide("drawing");
    }
  }
  function resetDialog(mode: DialogMode, target = line, button?: HTMLButtonElement) {
    trigger.current = button ?? document.activeElement as HTMLElement;
    setDrawingFromList(Boolean(button));
    setError("");
    setModal(mode);
    if (mode === "files") {
      setFiles([]);
      setStagedDrawingIds([]);
      setDrawingTarget(target.key);
      setVersion(target.revisionLabel);
    }
  }
  function openReplacement(file: Original, button: HTMLButtonElement, target?: SelectionLine) {
    if (locked || busy) return;
    trigger.current = button;
    setDrawingFromList(Boolean(target));
    setError("");
    setFiles([]);
    setStagedDrawingIds([]);
    setDrawingTarget((target ?? line).key);
    setReplacement(file);
    setVersion(file.revisionLabel || (target ?? line).revisionLabel);
    setModal("replace");
  }
  function associateDrawing(file: Original, button: HTMLButtonElement) {
    trigger.current = button;
    setDrawingFromList(false);
    setError("");
    setFiles([]);
    setStagedDrawingIds([file.id]);
    setDrawingTarget("");
    setVersion("");
    setModal("associate");
  }
  function saveDrawings() {
    if (replacing && replacingStaged && files.length === 1) {
      void change(async () => {
        const result = await replaceDraftDrawing(id, replacing, files[0], version);
        preferredStagedDrawing.current = result.uploaded;
        onStagedDrawing?.(result.uploaded);
        if (alive.current) setReplacedStagedDrawing(result.uploaded);
        return { ...doc!, draftDrawings: result.files, previousDraftDrawings: result.previousDrawings };
      }, () => {
        setModal(null);
        setNotice("已替换待关联图纸。");
      });
      return;
    }
    if (!drawingLine || (replacing ? files.length !== 1 : !files.length && !stagedDrawingIds.length)) return;
    const targetBuffer = edits[drawingLine.key];
    void change(
      () => supplement(id, drawingLine, files, version, stagedDrawingIds, replacing?.id),
      (result) => {
        const updated = result.lines.find(item => item.key === drawingLine.key)!;
        if (targetBuffer && targetBuffer.revision === drawingLine.revision) {
          setEdits(old => ({
            ...old,
            [drawingLine.key]: {
              ...targetBuffer,
              fields: {
                ...targetBuffer.fields,
                evidence: replacing
                  ? Object.fromEntries(Object.entries(targetBuffer.fields.evidence).filter(([, point]) => point.file !== replacing.id))
                  : version && version !== drawingLine.revisionLabel ? {} : targetBuffer.fields.evidence,
              },
              revision: updated.revision,
            },
          }));
        }
        const newest = updated.files.at(-1);
        if (newest) activeFiles.current.set(updated.key, newest.id);
        if (!drawingFromList || drawingLine.key === line.key) {
          choose(drawingLine.key);
          if (compact) setSide("drawing");
        }
        setModal(null);
        setNotice(replacing ? "已替换「" + updated.name + "」的图纸。" :
          associating ? "已将图纸关联至「" + updated.name + "」。" : "已保存原图至「" + updated.name + "」。");
      },
    );
  }
  const finishDrawingImport: FolderImportProps["onComplete"] = async counts => {
    const next = await getSelection(id);
    if (!alive.current) return;
    if (counts.added || counts.replaced) resetPricing();
    if (counts.changes?.length) setEdits(previous => {
      const updated = { ...previous };
      for (const { key, revision, removed } of counts.changes ?? []) {
        const draft = updated[key];
        if (!draft || draft.revision !== revision - 1) continue;
        const evidence = Object.fromEntries(Object.entries(draft.fields.evidence).filter(([, p]) => p.file !== removed));
        updated[key] = { ...draft, revision, fields: { ...draft.fields, evidence } };
      }
      return updated;
    });
    setDoc(next);
    onChanged(next, true);
    setNotice(counts.detail || "图纸已导入。");
  };
  const capturing = captureKey === line.key;
  function cancelSize() {
    setCaptureKey("");
    if (compact) setSide("spec");
  }
  function startSize() {
    if (productBusy || locked || f.kind !== "cabinet") return;
    setLocate(null);
    setCaptureKey(line.key);
    if (compact) setSide("drawing");
  }
  function applySize({width,height,depth}: Size, point: Point) {
    if (locked || productBusy || !capturing || !line.files.some(file => file.id === point.file)) return;
    const values = {width,height,depth};
    const evidence = {...f.evidence, width:point, height:point, depth:point};
    const applied = onCabinetChanged(f,{ ...f, ...values, evidence, drawingCheck:{...(f.drawingCheck?.file===point.file?f.drawingCheck:{}),...values,file:point.file} });
    edit(applied);
    cancelSize();
    showQuoteToast({message:"已填入 " + formatSelectionDimensions(values) + " mm",action:{
      label:"撤销", onClick:() => setEdits(current => {
        const active = current[line.key];
        if (!active || active.revision !== line.revision || active.fields.kind !== "cabinet") return current;
        const next = { ...current };
        if (active.fields === applied) {
          if (buffer) next[line.key] = buffer;
          else delete next[line.key];
        } else {
          // Preserve unrelated edits and never overwrite a later manual correction.
          const fields = { ...active.fields, evidence:{ ...active.fields.evidence } };
          if (fields.drawingCheck===applied.drawingCheck) fields.drawingCheck=f.drawingCheck;
          for (const k of dimensionKeys) {
            if (fields[k] !== values[k] || fields.evidence[k] !== point) continue;
            fields[k] = f[k];
            if (f.evidence[k]) fields.evidence[k] = f.evidence[k];
            else delete fields.evidence[k];
          }
          next[line.key] = {...active,fields};
        }
        return next;
      }),
    }});
  }
  const viewer = (
    <SalesCanvas><DrawingViewer
      key={line.key}
      line={line}
      stagedDrawings={stagedDrawings}
      drawingViews={visit?.drawingViews ?? drawingViews.current}
      activeFiles={visit?.activeFiles ?? activeFiles.current}
      folderImport={editableProducts ? {id, disabled: productBusy, onBusy: setBusy, onComplete: finishDrawingImport} : undefined}
      initialStagedDrawing={preferredStagedDrawing.current}
      replacedStagedDrawing={replacedStagedDrawing}
      onStagedDrawing={id => {
        preferredStagedDrawing.current = id;
        onStagedDrawing?.(id);
      }}
      onAssociate={associateDrawing}
      locate={locate}
      dimensions={f.kind === "cabinet" && workspaceTab === "configuration" && !locked && !productBusy
        ? { active:capturing, values:f, start:startSize, cancel:cancelSize, apply:applySize } : undefined}
      replaceDisabled={locked || busy}
      onReplace={openReplacement}
      onUpload={() => resetDialog("files")}
    /></SalesCanvas>
  );
  const cabinetSurfaceFields = ["material", "finish", "color"] as const;
  const combinedDoor = f.kind === "cabinet" && hasCombinedDoorField(f);
  function savedSelectionRow(key: SpecKey) {
    const label = combinedDoor && key === "frontDoor" ? "门型"
      : key === "thickness" && f.kind === "cabinet" ? "箱体料厚（mm）" : labels[key];
    const value = key === "kind" ? seriesLabel(f) || kindNames[f.kind]
      : key === "frontDoor" || key === "rearDoor" ? doorOptionLabel(combinedDoor ? doorValue(f) : f[key], combinedDoor) : f[key];
    return <div key={key} data-spec={key}>
      <dt>{key === "material" && isSalesAE(f) ? "柜体材质" : label}</dt>
      <dd>{value || (key === "material" && legacyPlate ? "待定" : "—")}{" "}
        {f.evidence[key] && <button aria-label={"查看" + label + "依据"} onClick={() => highlight(key)}>
          <MapPin size={13} />
        </button>}
      </dd>
    </div>;
  }
  function editRate(key: string, raw: string) {
    const value = raw.trim().replace("。", ".");
    setLineRates(previous => ({ ...previous, [key]: value }));
    setCalculationError("");
  }
  function persistTerms(pricing: QuotePricingSettings, issue?: string) {
    void change(() => saveQuotePricing(id, pricing), () => {
      clearPricingEdits();
      resetPricing();
      if (issue) setCalculationError(issue);
      setNotice("折扣和项目运费已保存。");
    });
  }
  const freightInput = (
    <Input id="quote-project-freight" label="项目总运费（元）" inputMode="decimal" value={freightText} placeholder="0.00"
      description={freightHint} disabled={pricingReadOnly || busy || calculating}
      aria-invalid={freightDraft === undefined}
      onChange={event => {
        setFreightEdit(event.currentTarget.value);
        setCalculationError("");
      }} />
  );
  const summary = checkingData && !calculationStale && checkTotal != null ? costReport : undefined;
  const rateLocked = productBusy || !!check || pricingReadOnly;
  const unpricedSupplies = adjusting ? costReport.rows.map(row => ({
    key: row.line.id, name: row.line.name, model: row.line.specification,
    unit: row.line.unit || "台", groups: unpricedSupplyGroups(materialBook.job(row.line.id).material?.data?.supplies),
  })).filter(row => row.groups.length) : [];
  const priceGaps = missingPriceList(unpricedSupplies);
  const missingSupplyCount = priceGaps.count;
  const costIssue = costReport.rows.find(row => row.material?.tax?.negative)
    ?? costReport.rows.find(row => row.material?.supplies?.complete === false)
    ?? costReport.rows.find(row => row.cost == null || row.conflict);
  const firstMissing = displayLines.find(row => awaitingPrice.has(row.id));
  const jumpToCost = (target: PriceInspection) => {
    if (rateLocked) return;
    selectPricingProduct(target.lineId);
    setCostTarget(target);
  };
  const priceWarnings = <div className="qa-warning">
    {check && <div role="alert">
      {check === "reading" ? "正在核对保存结果…" : check === "conflict" ? "服务端已有更新，当前输入仍保留。" : "保存结果未确认，当前输入仍保留。"}
      {check === "conflict" && <button type="button" className="qa-text" onClick={reloadSelection}>载入最新</button>}
      {check === "offline" && <button type="button" className="qa-text" onClick={() => void checkSaved()}>重新核对</button>}
    </div>}
    {!check && basisNeeded && basisError && <div role="alert">{basisError}
      <button type="button" className="qa-text" onClick={() => setBasisAttempt(n => n + 1)}>重新取价</button></div>}
    {!check && calculationError && <div role="alert">{calculationError}
      {issueProduct && <button type="button" className="qa-text" onClick={() => {
        choose(issueProduct.key); openWorkspaceTab("configuration"); if (compact) setSide("spec");
      }}>查看第 {issueProduct.number} 项选型</button>}
    </div>}
    {amountIssue && <span role="alert">{amountIssue}</span>}
    {invalidRates && <span role="alert">折扣系数须为 0 到 1 之间的数字。</span>}
    {freightDraft === undefined && <span role="alert">运费须为非负金额，最多两位小数。</span>}
  </div>;
  function editSeries(key: string, value: string) {
    setDiscountEdits(previous => ({ ...previous, [key]: value }));
    setCalculationError("");
  }
  function resetRate(key: string) {
    setLineRates(previous => {
      const next = { ...previous };
      delete next[key];
      return next;
    });
    setFollowSeries(old => ({ ...old, [key]: true }));
    setCalculationError("");
  }
  function unifySeries(series: string) {
    setUnified(old => ({ ...old, [series]: true }));
    setLineRates(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => rates.get(key)?.series !== series)));
    setCalculationError("");
  }
  const changedInputs = pendingDiscounts.length > 0 || pendingLines.length > 0 || freightEdit !== undefined ||
    Object.keys(lineRates).length > 0 || Object.keys(discountEdits).length > 0;
  const adjustmentHeader = adjusting && <AdjustmentHeader format={formatAmount} total={checkTotal} freight={freightDraft}
    product={invalidRates ? undefined : amounts.products} totalVisible={setTotalVisible}
    freightText={freightText} freightHint={freightHint} disabled={rateLocked} partial={partial} batch={batchPreview || !!doc.quoteFamily}
    scope={scoped && <BatchPicker rows={doc.lines} batch={batches} disabled={rateLocked || partEdits}
      change={keys => {
        setMarginLine(undefined); setCalculationError(""); setBasisError(""); setCostTarget(undefined);
        batches.pick(keys);
      }} continueAt={key => { choose(key); openWorkspaceTab("configuration"); }} />}
    history={<BatchHistory doc={doc} />}
    groups={seriesDiscounts.map(group => ({ ...group,
      separate: [...rates.values()].filter(row => row.series === group.series && row.separate).length }))}
    gross={margin(summary?.revenue, summary?.grossCost)} net={margin(summary?.revenue, summary?.cost)}
    problem={missingSale && firstMissing ?
      <button className="qa-text qa-error" type="button" onClick={() => locatePrice(firstMissing.id)}>
        {awaitingPrice.size} 项待补销售单价 →</button>
      : missingSupplyCount > 0 && !basisNeeded && !costIssue?.material?.tax?.negative ?
        <button className="qa-text qa-warn" type="button" disabled={rateLocked} aria-haspopup="dialog"
          onClick={() => setMissingSuppliesOpen(true)}>待补辅材单价 · {missingSupplyCount} 项 →</button>
      : costIssue && !basisNeeded && <button className="qa-text qa-warn" type="button" disabled={rateLocked}
        onClick={event => jumpToCost({ lineId: costIssue.line.id, trigger: event.currentTarget,
          category: costIssue.material?.tax?.negative ? "税费" : costIssue.material?.supplies?.complete === false ? "辅材成本" : undefined })}>
        {costIssue.material?.tax?.negative ? "税基为负" : "成本待核对"} →</button>}
    changed={changedInputs} undo={() => { clearPricingEdits(); setCalculationError(""); }}
    onRate={editSeries} unify={unifySeries} warning={priceWarnings}
    onFreight={value => { setFreightEdit(value); setCalculationError(""); }} />;
  // Opening the selector never confirms its draft. An explicit edit includes
  // just this draft and the saved products required by the quote API.
  const priceScope = scoped ? includedLines : doc.lines.filter(item => item.status === "confirmed" || item.status === "submitted"
    || (!checkingData && item.key === line.key) || approved || review);
  const priceKeys = new Set(priceScope.map(row => row.key));
  const unpricedDrafts = doc.lines.filter(item => !priceKeys.has(item.key)).map(({ key, revision }) => ({ key, revision }));
  const canChangePrices = !pricingReadOnly && !review && !doc.hasOfficialVersion && (!login || login.id === doc.ownerId);
  const priceBlocked = canChangePrices && priceScope.some(item => edits[item.key] && (checkingData || item.key !== line.key))
    ? "请先保存已修改的产品选型。" : "";
  const priceGroups = (rows: SelectionLine[], audit = attachmentAudit): PriceGroup[] =>
    rows.filter(row => priceKeys.has(row.key) && (checkingData || row.key === line.key))
      .map(row => ({ line: row, details: audit?.[row.key]?.priceDetails ?? [] }));
  function pricingScope(changes?: PriceChanges) {
    return priceScope.map(item => {
      const current = !checkingData && item.key === line.key;
      const fields = current ? f : item.fields;
      const price = salesLines.find(row => row.key === item.key);
      return { key: item.key, revision: current && buffer ? buffer.revision : item.revision,
        factor: price?.factor ?? 1, fields: salesPricingFields(fields),
        configuration: { ...fields, series: quoteProductSeries(fields), extras: fields.extras.filter(part => part.name.trim()),
          ...(changes?.has(item.key) ? { temporaryPrices: changes.get(item.key) } : {}) } };
    });
  }
  async function priceAttachments(changes?: PriceChanges): Promise<PriceGroup[]> {
    if (!doc || busy || calculating || !canChangePrices || priceBlocked) throw new Error(priceBlocked || "当前报价不可修改。");
    const scope=pricingScope(changes);
    const excluded = unpricedDrafts.length ? unpricedDrafts : undefined;
    if (!changes) {
      const result = await calculateSalesQuote(id, scope.map(({ configuration, ...item }) => item), excluded, true, AbortSignal.timeout(45000));
      return priceGroups(priceScope.map(item => item.key === line.key ? { ...item, fields: f } : item), result.priceAudit);
    }
    setBusy(true);
    try {
      const { selection, result } = await confirmSalesCalculation(id,
        scope.map(({ fields, ...entry }) => entry), undefined, excluded, AbortSignal.timeout(120000));
      if (selection?.id !== id || selection.ownerId !== doc.ownerId || result?.lines?.length !== scope.length)
        throw new Error("选型回执不完整。");
      const confirmed = new Map(selection.lines.map(row => [row.key, row]));
      const lines = scope.map(item => ({ ...item, fields: salesPricingFields(confirmed.get(item.key)!.fields) }));
      const snapshot = { signature: quoteSalesSignature(lines, result.priceAudit), result };
      if (alive.current) {
        clearRecordedCosts();
        setCalculation(snapshot);
        try { sessionStorage.setItem(salesCalculationKey(id), JSON.stringify(snapshot)); } catch { /* Keep in memory. */ }
        setDoc(selection);
        if (!checkingData) forget(line.key);
        setCalculationError("");
        onChanged(selection, true);
      }
      return priceGroups(selection.lines, result.priceAudit);
    } catch (error) {
      if (checkingData && uncertainWrite(error)) void checkSaved();
      throw error;
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const pricesButton = <AccessoryPrices groups={priceGroups(priceScope)} compact={!checkingData}
    busy={productBusy || !!check || (adjusting && basisNeeded)} blocked={priceBlocked} apply={canChangePrices ? priceAttachments : undefined}
    adjustment={adjusting ? { rates, components: liveComponents, audits: freshBasis, onDirty: setPartEdits, pendingFocus } : undefined} />;
  const selectedProduct = displayLines.find(product => product.id === marginLine);
  const selectedSource = (marginLine ? doc.lines.find(row => row.key === marginLine)
    : displayLines.length === 1 ? calculationLines[0] : undefined)?.sourceOrder;
  const metrics = summary?.rows.find(row => row.line.id === marginLine) ?? summary;
  const pendingSupplies = costReport.rows.some(row => (!selectedProduct || row.line.id === marginLine)
    && row.material?.supplies?.complete === false);
  function selectPricingProduct(key?: string) {
    if (busy || calculating) return;
    if (key && key !== line.key) choose(key);
    setMarginLine(key);
  }
  const editingTitle=editableProducts && renaming===line.key && inlineName===line.key;
  const right = (
    <section className="sel-form-pane" aria-label={checkingData ? "调价" : "逐项选型"}>
      <Tabs className="sel-workspace-tabs" value={activeTab} onValueChange={openWorkspaceTab}>
        {!checkingData && <TabsList aria-label="报价单明细">
          <TabsTrigger value="configuration">选型配置</TabsTrigger>
          <TabsTrigger value="preview">三维预览</TabsTrigger>
        </TabsList>}
        <div className="sel-form-scroll" ref={section} inert={editableProducts && addProductOpen}>
          <TabsContent value="configuration" key={line.key}>
        <div className="sel-form-title">
          {editingTitle ? nameEditor(line) : <h3 title={line.name}>{editableProducts ?
            <button type="button" className="quote-product-name" disabled={productBusy||addProductOpen}
              title={line.name+" · 双击名称或按 F2 修改"} aria-label={"编辑产品名称 "+line.name} aria-keyshortcuts="F2"
              onKeyDown={e=>{if(e.key==="F2"){e.preventDefault();openProductEditor(line,true);}}}
              onClick={e=>{if(!e.detail||e.detail===2||e.currentTarget.lastElementChild?.contains(e.target as Node)
                ||window.matchMedia("(hover: none)").matches)openProductEditor(line,true);}}>
              <span>{line.name}</span><span><Pencil aria-hidden size={12} strokeWidth={1.65}/></span>
            </button> : line.name}</h3>}
          {costProgress(line.key)}
          {line.status === "submitted" && line.fields.materialBom && <span className="sel-badge">已交核算</span>}
        </div>
        {line.sourceOrder && <OrderReference source={line.sourceOrder} />}
        {line.status === "missing" && <p className="sel-reason">待补资料 · {line.reason}</p>}
        {f.kind === "accessory" && !locked ? (
          <fieldset disabled={busy}><QuoteAccessorySpecs key={line.key} quoteId={id} lineId={line.key}
            fields={f} onChange={edit} problem={problem} />
          </fieldset>
        ) : locked ? (
          <div className="sel-read">
            {awaitingReview && <p><FileCheck2 size={16} />已提交销售主管审核</p>}
            <dl>
              {f.kind === "cabinet" && dimensionKeys.some(key => f[key]) && <div>
                <dt>宽 × 高 × 深（mm）</dt>
                <dd>{formatSelectionDimensions(f)} <DimensionOrigins fields={f} preview={highlight}/></dd>
              </div>}
              {f.kind === "accessory" && <>
                <div><dt>规格型号</dt><dd>{f.model || "—"}</dd></div>
                <div><dt>单位</dt><dd>{f.unit || "—"}</dd></div>
                {f.requirements && <div><dt>加工要求</dt><dd>{f.requirements}</dd></div>}
              </>}
              {(Object.keys(labels) as SpecKey[]).filter(key => Boolean(f[key]) &&
                !["unit", "drawingNo", "structure", "baseHeight", "model"].includes(key) &&
                !(key === "requirements" && f.kind !== "sheet") &&
                !(f.kind === "cabinet" && (isDimensionField(key) || [...cabinetSurfaceFields, ...cabinetDoorFields].some(field => field === key))))
                .map(savedSelectionRow)}
            </dl>
            {f.kind === "cabinet" && <section className="sel-surface-fields" aria-label="材质 / 表面处理 / 颜色">
              <dl>{legacyPlate && <div data-spec="mountMaterial"><dt>安装板材质</dt>
                <dd>{cabinetLabel(f.mountMaterial) || "待选"}</dd></div>}
                {cabinetSurfaceFields.map(savedSelectionRow)}</dl>
            </section>}
            {isSalesAE(f)&&<SavedPanels fields={f}/>}
            {f.kind === "cabinet" && <section className="sel-surface-fields" aria-label="门型">
              {!combinedDoor && <h3>门型</h3>}
              <dl>{(combinedDoor ? ["frontDoor"] as const : cabinetDoorFields).map(savedSelectionRow)}</dl>
            </section>}
          </div>
        ) : (
          <fieldset disabled={busy}>
            <SpecForm key={line.key+":"+line.revision} quote={id} line={line}
              previous={currentIndex>0?selectionFields(doc.lines[currentIndex-1]):undefined}
              others={doc.lines.filter(item=>item.key!==line.key).map(selectionFields)}
              fields={f}
              savedFields={storedCabinets.get(line.key) ?? line.fields}
              plate={mountingPlate(line)}
              productKey={line.key}
              onChange={value => {
                const next = onCabinetChanged(f, value);
                if (isSalesAE(next) && next.frontDoor === "DOUBLE" && f.frontDoor !== "DOUBLE" && next.doorLock === "MS813") {
                  edit({ ...next, doorLock: "stock" });
                  showQuoteToast({ message: "双开门不适用单把 MS813，已按规格恢复标配门锁。" });
                } else edit(next);
              }}
              readOnly={false}
              preview={highlight}
              capturing={capturing}
              captureSize={capturing ? cancelSize : startSize}
              hasDrawing={line.files.some((v) => /\.(pdf|png|jpe?g|webp|gif|bmp|avif)$/i.test(v.name))}
              problem={problem?.field ?? null} issueMessage={problem?.message}
            />
          </fieldset>
        )}
        {f.kind !== "accessory" && <QuoteBom key={"bom-"+line.key} quote={id} fields={f} line={line} disabled={busy} edit={edit}
          locked={locked||!!review||!!line.engineering&&["pending","working","supplement"].includes(line.engineering.state)}
          unsaved={!!buffer} confirm={()=>store("confirmed")} fit={items=>setPreviewLine({key:line.key,items})}
          send={readOnly||review?undefined:()=>void change(()=>sendToCosting(id,[line]),()=>setNotice("核算岗已收到物料清单。"))}/>}
        {hasCabinetAttachmentPicker && <QuoteMaterials key={"materials-"+line.key}
          fields={f} revision={line.revision}
          onPreview={hasCabinetAttachmentPicker && isAE(f.model) ? ()=>setPreviewLine({key:line.key}) : undefined}
          parts={hasCabinetAttachmentPicker ? f.catalogParts : undefined}
          context={{ quote: id, line: line.key, model: f.model, series: f.series }}
          base={f.unit || line.unit || "台"} disabled={productBusy} openAccessoryInitially={openAccessory}
          onAddStandalone={canAddStandaloneAccessory ? addStandaloneAccessory : undefined}
          standaloneRequest={canAddStandaloneAccessory && standalonePending ? standaloneRequest?.sequence : undefined}
          standaloneTrigger={addButton.current ?? undefined} onStandaloneConsumed={onStandaloneConsumed}
          onStandaloneReady={onStandaloneReady}
          onDoorLock={locked || !hasCabinetAttachmentPicker || !isSalesAE(f) ? undefined : doorLock => edit({ ...f, doorLock })}
          onChange={locked || busy || !hasCabinetAttachmentPicker ? undefined
            : (catalogParts, innerEquipment) => edit({ ...f, catalogParts, innerEquipment })} />}
        {!checkingData && calculationError && <div className="quote-pricing-message" role="alert">{calculationError}</div>}
            {!approved && (line.engineering || line.files.length > 0 || confirmForEngineering) && <OfficeEngineeringHandoff key={"handoff:" + line.key} quoteId={id} line={line}
              initialChange={line.key === initialLine ? requestedChange : undefined}
              disabled={locked || busy || Boolean(buffer)}
              onChanged={updated => { setDoc(updated); onChanged(updated, true); }} />}
        {!!check && <div className="selection-next selection-unverified" role="alert">
          {check === "reading" ? "正在核对服务端保存结果…" : check === "conflict" ?
            "服务端已有更新，输入仍保留。请核对后载入最新版本。" : "保存结果尚未确认，已保留输入。"}
          {check === "conflict" ? <button disabled={busy} onClick={reloadSelection}>载入最新</button>
            : check === "offline" && <button onClick={() => void checkSaved()}>重新核对</button>}
        </div>}
        {endOfQueue && <div className="selection-next" role="status">
          <span>{endOfQueue}</span>
          <button type="button" disabled={productBusy || !!check || pendingNames.current.size > 0 || !!Object.keys(edits).length}
            onClick={() => setDepart(true)}>返回工作台</button>
          {canAdjust && (batches.enabled || (!partial && doc.lines.every(row => row.status === "confirmed"))) &&
            <button type="button" disabled={productBusy} onClick={() => openWorkspaceTab("pricing")}>进入调价</button>}
        </div>}
        {(revising || (!locked && !approved)) && <div className="sel-save-actions selection-footer">
          {revising ? <Button className="quote-primary-action" type="button" size="sm" variant="primary" disabled={busy || calculating}
            onClick={() => openWorkspaceTab("pricing")}>进入调价</Button> : <>
            <Button type="button" size="sm" variant="ghost" disabled={productBusy}
              onClick={() => setClearing(line.key)}>清空</Button>
            <Button type="button" size="sm" variant={aeOnly ? "primary" : "secondary"}
              disabled={!buffer || busy || calculating || !!check} onClick={() => store("draft")}>暂存</Button>
            {(confirmForEngineering || !aeOnly) && <SelectionFinish key={doc.ownerId} actor={doc.ownerId}
              disabled={busy || calculating || !!check || depart || (confirmForEngineering && !buffer && line.status === "confirmed")}
              saving={busy && savingSelection.current} confirmOnly={confirmForEngineering} continuous={continuous} submit={finish}/>}
          </>}
        </div>}
          </TabsContent>
          {checkingData && <section className="sales-quote-side-panel" aria-label="核对报价数据">
            {aeOnly?<section className="bound-bom-card">
              <strong>AE 箱 · 物料核对</strong>
              <small>本单包含 AE 箱，暂不计算整单报价。</small>
              {pendingSupplies && <small>辅材成本有缺项，仅汇总已核算金额。</small>}
              <Button type="button" size="sm" variant="secondary" onClick={()=>setWorkspaceTab("configuration")}>返回选型配置</Button>
            </section>:adjusting ? adjustmentHeader : <>
            <div className="quote-check-panel">
            <div className="quote-check-fields">
              <div className="quote-pricing-settings">
                {canChangePrices && !line.receipt && line.status === "confirmed" && isSalesAE(f) && !findIssue(f)
                  && (marginLine === line.key || (displayLines.length === 1 && calculationLines[0]?.key === line.key))
                  && <SelectionImpact key={line.key} quote={id} line={line} f={f} disabled={priceBlocked} pending={unpricedDrafts}
                    scope={pricingScope().map(({ configuration, ...entry }) => entry)}
                    previous={isSalesAE(line.fields) && !findIssue(line.fields) ? salesPricingFields(line.fields) : undefined} />}
                {selectedSource && <OrderReference source={selectedSource} format={formatAmount}>
                  {previewOrderPrice(marginLine || calculationLines[0]?.key || line.key, formatAmount)}
                </OrderReference>}
                {seriesDiscounts.length > 0 && <section className="quote-product-discount" aria-label="折扣系数">
                  <h3>折扣系数</h3>
                  {seriesDiscounts.map(group => <QuoteDiscountCard key={group.series} label={group.label}
                    factorLabel={pendingLines.some(row => row.series === group.series)
                      ? "明细已单独调整" : ""}
                    count={group.count} selected={quotePricingGroup(f) === group.series} mixed={group.mixed && !group.changed}
                    value={group.value} disabled={pricingReadOnly || busy || calculating}
                    onChange={value => {
                      setLineRates(previous => {
                        const next = { ...previous };
                        for (const item of calculationLines) if (quotePricingGroup(item.fields) === group.series) delete next[item.key];
                        return next;
                      });
                      setDiscountEdits(previous => ({ ...previous, [group.series]: value }));
                      setCalculationError("");
                    }} />)}
                  <small className="sel-muted">折扣系数仅用于可折扣项，运费按原额计入。</small>
                </section>}
                {freightInput}
                <dl className="quote-check-metrics" aria-live="polite"
                  aria-label={selectedProduct ? selectedProduct.name + "利润率" : "整单利润率"}>
                  <div><dt>毛利率</dt><dd>{margin(metrics?.revenue, metrics?.grossCost)}</dd></div>
                  <div><dt>净利率</dt><dd>{margin(metrics?.revenue, metrics?.cost)}</dd></div>
                  <div><dt>自制件重量</dt><dd>{quoteWeight(displayLines, materialView)}</dd></div>
                </dl>
              </div>
              {pendingSupplies && <small className="sel-muted">辅材成本尚未核全，利润率待核算。</small>}
              {(includedLines.length > 1 || review || coating) && <div className="quote-check-product">
                {includedLines.length > 1 && <Select label="当前产品" value={line.key} disabled={busy || calculating}
                  onValueChange={selectPricingProduct} options={includedLines.map(item => ({
                    value: item.key, label: item.number + " · " + item.name,
                  }))} />}
                {coating && <PlateCoating control={coating} plate={materialView?.[line.key]?.coating?.rows.find(row => row.key === "mount")} />}
                {review ? <>
                  <fieldset disabled={busy || locked}>
                    <Input label={includedLines.length > 1 ? line.name + " · 拟报价单价（元）" : "拟报价单价（元）"} type="number" inputMode="decimal" min={0}
                      max={1_000_000_000} step="0.01" value={unitPrice} onChange={event => edit(f, event.currentTarget.value)} />
                  </fieldset>
                  {awaitingReview && <dl className="sales-workspace-summary sel-sidebar-summary">
                    <div className="sales-workspace-summary-total"><dt>本产品已保存报价</dt>
                      <dd className="tabular">{calculationAmount(productSubtotal)}</dd></div>
                  </dl>}
                </> : null}
              </div>}
            </div>
            {!awaitingReview && <>
            {!pricingReadOnly && <div className="quote-pricing-actions">
              <Button className="quote-primary-action" type="button" size="sm" variant="primary" disabled={readOnly || busy || calculating}
                aria-busy={calculating} onClick={() => {
                  if (revising && pricingIssue && Object.keys(edits).length) saveReviewEdits();
                  else void submitCalculation(!revising || Boolean(pricingIssue));
                }}>
                {calculating ? <TimedLoad compact label="计算" /> : revising ? pricingIssue ? Object.keys(edits).length ? "保存产品修改" : "保存折扣和运费" : "重新计算报价"
                  : "保存并计算"}
              </Button>
              {calculationStale && <span role="status">数据已修改，待重新核算</span>}
            </div>}
            {calculationError && <div className="quote-pricing-message" role="alert">
              {calculationError}
              {issueProduct && <Button type="button" size="sm" variant="secondary" onClick={() => {
                choose(issueProduct.key);
                openWorkspaceTab("configuration");
                if (compact) setSide("spec");
              }}>查看第 {issueProduct.number} 项选型</Button>}
            </div>}
            </>}
            </div>
            </>}
          </section>}
          <TabsContent value="preview">
            {activeTab === "preview" && <SalesPreviewPanel/>}
          </TabsContent>
        </div>
      </Tabs>
    </section>
  );
  const productActions: ProductActions | undefined = editableProducts ? {
    disposition: batches.enabled ? (item, state) => void updateProduct({ action: "disposition", key: item.key, state }) : undefined,
    rename: item => openProductEditor(item),
    copyBlock: item => doc.lines.length >= 1000 ? "本报价最多支持 1000 项产品" : copyBlock(item),
    copy: item => void updateProduct({ action: "copy", key: item.key, fields: selectionFields(item) }),
    supplement: (item, button) => resetDialog("files", item, button),
    replace: (item, file, button) => openReplacement(file, button, item),
    deleteBlock: item => deleteBlock([item]),
    remove: (item, button) => {
      trigger.current = button;
      setError("");
      setDeleting(item.key);
    },
  } : undefined;
  const completedProducts = doc.lines.reduce((total, item) => total + Number(productProgress(item) === "confirmed"), 0);
  const editingName = editableProducts && (addProductOpen || renaming === line.key);
  const productRail = (
    <aside className="sel-product-rail" aria-label="产品">
      {(!batchKeys || !editableProducts) && <div className="sel-product-head">
        <header>
          <h2 ref={productsHeading} tabIndex={-1}>产品</h2>
          <span className="sel-product-count" aria-label={doc.lines.length + " 项产品"}>{doc.lines.length}</span>
          {editableProducts && <div className="quote-product-tools">
            <Button ref={batchButton} type="button" variant="ghost" size="sm" className="quote-batch-enter"
              disabled={productBusy || standalonePending || editingName} onClick={() => { setError(""); setBatchKeys(new Set()); }}>多选</Button>
            <ProductAddMenu key={line.key} button={addButton} accessoryBlock={accessoryBlock}
              disabled={productBusy || standalonePending || editingName || doc.lines.length >= 1000}
              addCabinet={() => openProductEditor()} addAccessory={openStandaloneAccessory}/>
          </div>}
        </header>
        <div className="sel-product-progress" role="status">
          <span>已完成</span><span>{completedProducts} / {doc.lines.length}</span>
          <span aria-hidden="true"><i style={{ transform: "scaleX(" + completedProducts / doc.lines.length + ")" }} /></span>
        </div>
        {editableProducts && addProductOpen ? <QuoteProductEntry open disabled={productBusy}
          draftName={pendingProduct.current} onNameChange={name => { pendingProduct.current = name; }}
          onClose={() => {
            pendingProduct.current = "";
            setAddProductOpen(false);
            requestAnimationFrame(() => addButton.current?.focus({ preventScroll: true }));
          }} onSave={addProduct} /> : editingTitle ? null : nameEditor(line)}
      </div>}
      <BatchHistory doc={doc} />
      <QuoteProductList lines={doc.lines} selected={line.key} disabled={productBusy}
        actions={productActions}
        batch={editableProducts && batchKeys ? {
          keys: batchKeys, setKeys: setBatchKeys, copying: copyingBatch,
          copyBlock: batchCopyBlock, deleteBlock: batchDeleteBlock,
          close: () => {
            setBatchKeys(undefined);
            requestAnimationFrame(() => batchButton.current?.focus());
          },
          copy: () => void updateProduct({ action: "copyMany",
            items: picked.map(item => ({ key: item.key, fields: selectionFields(item) })) }),
          remove: button => {
            trigger.current = button;
            setError("");
            setDeleting(picked.map(item => item.key));
          },
        } : undefined}
        progress={productProgress} drafts={readOnly || awaitingReview ? {} : edits}
        onSelect={choose} onMove={(key, index) => updateProduct({ action: "move", key, index })} />
    </aside>
  );
  // Keep the original selection available for inspection without reopening the editing workflow.
  const ordered = orderLinked || approved?.salesOrderId;
  const stage = pastStep === 3 || reprice.state?.pending ? "审核" : pastStep === 4 ? "报价中"
    : pastStep === 5 ? "合同单" : ordered ? "订单" : approved?.contractId ? "合同单" : approved ? "报价中" : "审核";
  const showReceipt = approved || awaitingReview;
  function inspectTab(value?: string) {
    reprice.preview(false);
    setInspecting(Boolean(value));
    if (value) setWorkspaceTab(value);
    requestAnimationFrame(() => {
      document.getElementById("sales-record-body")?.scrollTo(0, 0);
      document.querySelector<HTMLElement>("#sales-record-content [data-stage-focus]")?.focus({ preventScroll: true });
    });
  }
  if (showReceipt && !inspecting) {
    if (stage === "合同单" && approved?.contractId && mountContract) {
      return <section className="quote-receipt arc-workbench-theme" aria-label="合同单" tabIndex={-1} data-stage-focus>
        <QuoteContractStep id={approved.contractId} mount={mountContract} />
      </section>;
    }
    const pending = reprice.state?.pending ? reprice.state : undefined;
    const amount = pending?.sheet?.amountCents ?? approved?.amountCents ?? review?.totalCents;
    const finalized = approved?.approvalRequired === false;
    const title = reprice.state?.pending ? reprice.state.version + " 待审核"
      : pastStep === 3 ? (finalized ? "报价已定稿" : "审核已通过")
      : pastStep === 4 ? "报价跟进记录" : ordered ? (orderLinked ? "已生成销售订单" : "本报价已关联订单") : approved?.contractId ? "已生成合同"
      : !approved ? "等待主管审核" : approved.customerOutcome === "lost" ? "已输单"
      : approved.customerHold ? "已搁置" : quoteConfirmedForOrder(approved) ? "客户已确认报价"
      : approved.dispatch ? "报价跟进中" : "报价待发出";
    const hint = pastStep === 3 ? "本版审核已完成，发出与客户反馈记录请查看「报价中」。"
      : pastStep === 4 ? ""
      : reprice.state?.sheet ? reprice.state.version + (reprice.state.pending ? " 已提交审核。" :
      reprice.state.reason ? " 已退回，请进入调价页修改并重新生成报价单。" : " 已生成，请进入调价页查看并提交新版。")
      : ordered ? "交期、生产及发货进度以销售订单为准。"
      : approved?.contractId ? "合同审核、签章和转订单在合同中办理。"
      : !approved ? "本轮报价已提交，审核期间只读。审核人可在工作台的「审批」中办理。"
      : approved.customerOutcome === "lost" ? approved.customerOutcomeNote
      : approved.customerHold ? approved.customerHold.note
      : trialPrefix ? (quoteConfirmedForOrder(approved) ? "已登记模拟客户确认，可生成测试合同。"
        : approved.dispatch ? "已模拟登记发出。请在「报价跟进」中登记模拟客户反馈。"
        : "仅供测试，无需外发。请在「报价跟进」中模拟登记发出信息。")
      : quoteConfirmedForOrder(approved) ? "客户已确认本版报价，可据此生成合同。"
      : approved.dispatch ? "报价已发出，客户反馈和下次联系时间记录在报价跟进中。"
      : "核对正式报价单，发给客户后在报价跟进中登记发出信息。";
    const time = approved?.approvedAt ?? review?.submittedAt;
    const activity = stage === "审核" || stage === "报价中";
    return <div className={activity ? "quote-receipt-layout" : undefined}>
      <section className="quote-receipt arc-workbench-theme" aria-label={stage + "进度"}>
      <header>
        <div><h2 tabIndex={-1} data-stage-focus>{title}</h2>{hint && <p>{hint}</p>}</div>
        {doc.quoteFamily && <div className="qa-next-batch">
          <BatchHistory doc={doc} resume={!login || login.id === doc.ownerId} />
        </div>}
      </header>
      <dl>
        <div><dt>报价版本</dt><dd>{pending?.version ?? approved?.version ?? review?.version}{!approved && review && " · 第 " + review.round + " 轮"}</dd></div>
        <div><dt>产品</dt><dd>{doc.lines.length} 项</dd></div>
        <div><dt>报价合计</dt><dd>{amount == null ? "—" : formatAmount(amount / 100)}</dd></div>
        {approved && !pending && <div><dt>{finalized ? "定稿人" : "审核人"}</dt><dd>{approved.approvedBy || "—"}</dd></div>}
        {pending ? <div><dt>审核状态</dt><dd>审核中</dd></div> : <div><dt>{!approved ? "提交时间" : finalized ? "定稿时间" : "通过时间"}</dt><dd>{time && Number.isFinite(Date.parse(time)) ? formatQuoteTime(time) : "—"}</dd></div>}
      </dl>
      {stage === "报价中" && flowHistory}
      </section>
      {activity && <QuoteActivity key={id + ":" + stage + ":" + title} quoteId={id} owner={doc.owner}
        current={ordered ? "订单" : approved?.contractId ? "合同单" : pending || !approved ? "审核" : "报价中"} />}
    </div>;
  }
  if (approved && reprice.state && inspecting && checkingData)
    return <PriceRevisionCheck version={approved} edit={reprice} lines={detailLines} accessories={tableAccessories}
      formatAmount={formatAmount} />;
  const bidWarning = !doc.bid?.submitted && !doc.bid?.result ? bidDeadlineWarning(doc.bid?.deadline) : "";
  return <>
    {!pricingReadOnly && (partEdits || pendingLines.length > 0 || pendingDiscounts.length > 0 || (pendingFreight && freightEdit !== undefined)) && <PendingPricingGuard />}
    {technicalCostingOpen && <QuoteTechnicalCostingDialog quoteId={id} code={doc.code} canRequest={!readOnly && !approved && !awaitingReview}
      onClose={() => {
        setTechnicalCostingOpen(false);
        const url = new URL(location.href);
        if (url.searchParams.has("technicalCosting")) {
          url.searchParams.delete("technicalCosting");
          history.replaceState(history.state, "", url);
        }
        requestAnimationFrame(() => document.getElementById("sales-output-technical-costing")?.focus());
      }} />}
    {previewLine?.key===line.key && <FitStudio close={()=>setPreviewLine(undefined)}
      context={{quote:id,line:line.key,model:f.model,series:f.series}}
      source={{model:f.model,doorHinge:"doorHinge" in f ? String(f.doorHinge) : undefined,
        dimensions:{width:f.width,height:f.height,depth:f.depth}}}
      items={previewLine.items??modelKinds.flatMap(kind=>f.catalogParts?.[kind]??[])}/>}
    <section className="sel-page arc-workbench-theme" aria-label="报价选型" data-backup={recovery.state}>
      <h1 className="sr-only" tabIndex={-1} data-stage-focus>{checkingData ? "调价" : "报价选型"} · {doc.code}</h1>
      <div>
        <QuoteFeedback recovery={recovery} product={line.key} reconnect={() => recovery.ref.current?.wake()} />
        {doc.bid && <details className="sel-card">
          <summary>投标资料 · 截标 {doc.bid.deadline.replace("T", " ")}
            {bidWarning && " · " + bidWarning}
          </summary>
          <form className="sel-fields" key={JSON.stringify(doc.bid)} onSubmit={event => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const value = (key: string) => String(fields.get(key) ?? "");
            const bid = { deadline: value("deadline"), opening: value("opening"), submitted: value("submitted"),
              result: value("result"), lossReason: value("lossReason") };
            void change(() => saveBidTracking(id, doc.bid, bid), () => setNotice("投标资料已保存。"));
          }}>
            <Input label="截标时间（北京时间）" name="deadline" type="datetime-local" defaultValue={doc.bid.deadline} required disabled={readOnly || busy}/>
            <Input label="开标时间（北京时间）" name="opening" type="datetime-local" defaultValue={doc.bid.opening} required disabled={readOnly || busy}/>
            <Input label="投标提交时间（北京时间）" name="submitted" type="datetime-local" defaultValue={doc.bid.submitted} disabled={readOnly || busy}/>
            <label>投标结果<select name="result" defaultValue={doc.bid.result || ""} disabled={readOnly || busy}>
              <option value="">待记录</option><option>中标</option><option>未中标</option><option>弃标</option>
            </select></label>
            <label>未中标原因<select name="lossReason" defaultValue={doc.bid.lossReason || ""} disabled={readOnly || busy}>
              <option value="">请选择</option><option>价格</option><option>资质</option><option>技术方案</option><option>商务条款</option>
            </select></label>
            {!readOnly && <Button type="submit" disabled={busy}>保存投标资料</Button>}
          </form>
        </details>}
        {review && reviewReason && (
          <section className="sales-review-return" aria-labelledby="sales-review-return-title">
            <TriangleAlert size={18} aria-hidden="true" />
            <div>
              <h2 id="sales-review-return-title">{review.reviewer}退回意见</h2>
              <p>{reviewReason}</p>
            </div>
          </section>
        )}
        {compact && !checkingData && (
          <div className="sel-mobile-nav">
            <button aria-pressed={side === "drawing" && activeTab !== "preview"} onClick={() => { openWorkspaceTab("configuration"); setSide("drawing"); }}>
              核对原图
            </button>
            <button aria-pressed={side === "spec" && activeTab !== "preview"} onClick={() => { openWorkspaceTab("configuration"); cancelSize(); }}>
              选型配置
            </button>
            <button aria-pressed={activeTab === "preview"} onClick={() => openWorkspaceTab("preview")}>三维预览</button>
          </div>
        )}
      </div>
      <SalesPreview quote={id} models={visit?.models} lines={doc.lines} customer={doc.customer} seller={doc.owner} actor={login?.id || ""} line={line} fields={f} active={activeTab === "preview"} enabled={!checkingData}
        inbox={!!studioLine && studioLine === line.key}
        adopt={editableProducts && !locked && !review && !productBusy && !orderLinked && !direct &&
          !doc.directFlow && !line.receipt && !line.engineering && line.status !== "submitted" && login?.id === doc.ownerId
          ? fields => {
              edit(onCabinetChanged(f, fields), "");
              openWorkspaceTab("configuration");
              if (compact) setSide("spec");
              setNotice("方案已带入本产品草稿，请核对分色和附件后点击「完成选型」。");
            } : undefined}
        draft={!!(buffer || migrated.has(line.key)) && !locked && !doc.hasOfficialVersion && !line.receipt}
        drawing={!!(line.files.length || stagedDrawings.length)}
        configure={() => { openWorkspaceTab("configuration"); if (compact) setSide("spec"); }}>
      <div className="sel-workspace sel-workspace-with-products" data-checking={checkingData || undefined}>
        {checkingData ? right : compact ? <>{productRail}{side === "drawing" || activeTab === "preview" ? viewer : right}</> : (
          <div className="sel-product-workspace" data-fixed-drawing>
            <ResizablePanels key={id} layoutKey={"quote." + id} reveal={editingTitle ? "specification" : editingName ? "products" : revealSpec ? "specification" : undefined} label="调整产品、图纸与选型栏宽度">
              <ResizablePanel id="products" label="产品" defaultSize={16} minSize={216} maxSize={278} collapsible>
                {productRail}
              </ResizablePanel>
              <ResizablePanel id="original" label="核对原图" defaultSize={62} minSize={330}>
                {viewer}
              </ResizablePanel>
              <ResizablePanel id="specification" label="选型" defaultSize={22} minSize={256} collapsible>
                {right}
              </ResizablePanel>
            </ResizablePanels>
          </div>
        )}
      </div>
      </SalesPreview>
      <ProductDeleteDialog items={deleteTargets} batch={deletingBatch} error={error} busy={productBusy}
        quantity={item => [selectionFields(item).quantity || item.quantity, selectionFields(item).unit || item.unit].join(" ")}
        onCancel={() => { setDeleting(undefined); setError(""); }}
        onConfirm={() => {
          if (deletingBatch) void updateProduct({ action: "deleteMany", items: deleting.map(key => ({ key })) });
          else if (deleting) void updateProduct({ action: "delete", key: deleting });
        }}
        restoreFocus={() => {
          if (trigger.current?.isConnected && !trigger.current.matches(":disabled")) trigger.current.focus();
          else focusProduct();
        }} />
      <Dialog open={clearing === line.key} onOpenChange={open => { if (!open) setClearing(undefined); }}>
        <DialogContent className="arc-workbench-theme sel-dialog" title="清空当前产品的选型？" closeLabel="关闭">
          <p>将重置「{line.name}」的规格、数量和附件。产品名称、图纸、折扣、项目运费及其他产品保持不变。保存后生效。</p>
          <div className="sel-save-actions">
            <Button type="button" variant="secondary" size="sm" onClick={() => setClearing(undefined)}>取消</Button>
            <Button className="quote-primary-action" type="button" variant="primary" size="sm" disabled={locked || productBusy} onClick={() => {
              edit({
                kind: f.kind === "accessory" ? "accessory" : "", model: "", quantity: "1",
                unit: f.kind === "accessory" ? f.unit : "件", material: "", thickness: f.kind === "accessory" ? "" : "1.5", finish: "", color: "",
                frontDoor: "", rearDoor: "", width: "", height: "", depth: "", doorHinge: "",
                requirements: "", drawingNo: f.drawingNo, baseHeight: "", structure: "", extras: [], evidence: {},
                quoteRemark: f.quoteRemark, quoteRemarkManual: f.quoteRemarkManual,
              });
              setProblem(null);
              setCaptureKey("");
              setOpenAccessory(false);
              setClearing(undefined);
              setNotice("已清空当前选型，尚未保存。");
              section.current?.scrollTo(0, 0);
            }}>确认清空</Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(modal)}
        onOpenChange={(open) => {
          if (!open && !busy) setModal(null);
        }}
      >
        <DialogContent
          id="selection-dialog"
          className="arc-workbench-theme sel-dialog"
          title={replacing ? "替换图纸" : associating ? "关联图纸" : "补充原图"}
          description={replacing ? (replacingStaged ? `将待关联图纸「${replacing.name}」替换为新文件。原文件将保留。` :
            `将「${drawingLine?.name ?? line.name}」的图纸「${replacing.name}」替换为新文件。原文件将保留。`) : stagedFile?.name}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (trigger.current?.isConnected && !trigger.current.matches(":disabled"))
              trigger.current.focus();
            else productsHeading.current?.focus();
          }}
          onOpenAutoFocus={(event) => {
            const d = document.getElementById("selection-dialog");
            d?.querySelector('button[aria-label="Close dialog"]')?.setAttribute("aria-label", "关闭弹窗");
            const first = d?.querySelector<HTMLElement>("textarea,input:not([type=hidden]),[role=checkbox],[role=combobox]");
            if (first) {
              event.preventDefault();
              first.focus();
            }
          }}
        >
          {(modal === "files" || replacing || associating) && (
            <>
              {!replacing && <Select
                label="关联产品明细"
                placeholder="选择要关联的产品明细"
                value={drawingTarget}
                disabled={busy || drawingFromList}
                onValueChange={key => {
                  setDrawingTarget(key);
                  setVersion(doc.lines.find(item => item.key === key)?.revisionLabel ?? "");
                }}
                options={doc.lines.filter(item => revising || item.status !== "submitted").map(item => ({
                  value: item.key,
                  label: String(item.number).padStart(2, "0") + " · " + item.name,
                }))}
              />}
              <Input
                label="图版"
                value={version}
                placeholder="如：B2"
                onChange={(e) => setVersion(e.target.value)}
              />
              {modal === "files" && stagedDrawings.length > 0 && <div className="sel-checklist" aria-label="待关联图纸" role="group">
                <p>待关联图纸</p>
                {stagedDrawings.map(drawing => <div className="sel-check-row" key={drawing.id}>
                  <Checkbox label={drawing.name} disabled={busy} checked={stagedDrawingIds.includes(drawing.id)}
                    onCheckedChange={value => setStagedDrawingIds(old => value === true
                      ? [...old, drawing.id] : old.filter(id => id !== drawing.id))}/>
                  <a href={selectionFileUrl(drawing.id)} download={drawing.name} aria-label={"下载 " + drawing.name}>下载</a>
                </div>)}
              </div>}
              {previousDrawings.length > 0 && <>
                <h3>历史图纸</h3>
                <ul className="sel-version-list">
                  {[...previousDrawings].reverse().map(file => <li key={file.id}>
                    <a href={selectionFileUrl(file.id)} download={file.name}>{[file.name, file.revisionLabel].filter(Boolean).join(" · ")}</a>
                  </li>)}
                </ul>
              </>}
              {!associating && <FileDropzone
                label={replacing ? "选择或拖入新图纸" : "选择或拖入补充原图"}
                description="PDF、图片或 CAD 原件"
                dropLabel={replacing ? "松开选择新图纸" : "松开添加原图"}
                note="每份最多 50 MB"
                accept=".pdf,.dwg,.dxf,.step,.stp,.png,.jpg,.jpeg,.webp"
                multiple={!replacing}
                maxSize={50 * 1024 * 1024}
                maxFiles={replacing ? 1 : 20}
                onFilesChange={setFiles}
              />}
            </>
          )}
          {modal && error && <p role="alert">{error}</p>}
          <div className="sel-dialog-actions">
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => setModal(null)}>
              取消
            </Button>
            <Button
              aria-busy={busy}
              size="sm"
              disabled={busy ||
                (modal === "files" && (!drawingLine || (!files.length && !stagedDrawingIds.length))) ||
                (modal === "replace" && ((!drawingLine && !replacingStaged) || !replacing || files.length !== 1)) ||
                (associating && (!drawingLine || !stagedFile))}
              onClick={saveDrawings}
            >
              {busy ? <TimedLoad compact label="保存" /> : replacing ? "确认替换" : associating ? "确认关联" : "保存原图"}
              {!busy && <ArrowRight size={14} />}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {/* Use Arc's native keyframe entrance for the short confirmation. */}
      <ReviewDialog open={reviewDialog} onOpenChange={open => { if (!busy) setReviewDialog(open); }}>
        <DialogContent className="arc-workbench-theme sel-dialog qa-review" closeLabel="关闭" aria-busy={busy}
          title={review ? "重新提交审核" : directReview ? "确认报价" : "提交审核"}
          description={doc.code + " · " + (review?.version ?? doc.draftVersion ?? "V1")}
          onOpenAutoFocus={event => { event.preventDefault(); reviewChoice.current?.focus({ preventScroll: true }); }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            const trigger = reviewTrigger.current;
            if (trigger?.isConnected && !trigger.matches(":disabled")) trigger.focus({ preventScroll: true });
            else productsHeading.current?.focus({ preventScroll: true });
          }}>
          <div className="qa-review-summary">
            <div>本批 <b>{salesLines.length}</b> 项
              {remainingForQuote > 0 && <small>剩余 {remainingForQuote} 项待报价</small>}
            </div>
            <strong><span className="sr-only">含运费合计</span>{calculationAmount(checkTotal)}</strong>
          </div>
          <div className="qa-review-nature">
            <span id="qa-order-nature">订单性质</span>
            <div role="radiogroup" aria-labelledby="qa-order-nature" aria-required="true" data-value={reviewNature}>
              {(["INTERNAL", "EXTERNAL"] as const).map(nature => <label key={nature}>
                <input type="radio" name="reviewOrderNature" required value={nature} disabled={busy}
                  ref={nature === (reviewNature ?? "INTERNAL") ? reviewChoice : undefined}
                  checked={reviewNature === nature} onChange={() => setReviewNature(nature)} />
                <span><Check size={14} strokeWidth={2.4} aria-hidden="true" />{nature === "INTERNAL" ? "内部" : "外部"}</span>
              </label>)}
            </div>
          </div>
          {(reviewError || (!review && taxCheck)) && <p role="alert">{reviewError || taxCheck}</p>}
          <div className="qa-review-actions">
            {directReview ? <span>确认后待发出</span> :
              <span className="qa-review-route">
                <button type="button" aria-describedby="qa-review-hint" onClick={event => event.currentTarget.focus()}>
                  销售主管审核<Info size={14} aria-hidden="true" />
                </button>
                <span role="tooltip" id="qa-review-hint">审核期间报价内容只读</span>
              </span>}
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setReviewDialog(false)}>取消</Button>
            <Button type="button" variant="primary" size="sm" aria-busy={busy}
              disabled={busy || !reviewNature || (review ? !revising : Boolean(draftSubmitReason))} onClick={() => void change(
              async () => {
                if (!reviewNature) throw new Error("请选择内部或外部。");
                if (review) return resubmitQuoteReview(id, review.round, doc.lines, reviewNature, review.generationId);
                const sheet = await generateDraftSheet();
                return submitQuoteReview(id, sheet.quoteOutput?.revision ?? 0, salesLines.map((item, index) => ({
                  ...item, configuration: { ...calculationLines[index].fields, series: item.fields.series },
                })), reviewNature, direct, generated?.at);
              },
              () => {
                for (const item of includedLines) forget(item.key);
                if (batchPreview && skippedKeys.has(key)) {
                  setKey(includedLines[0].key);
                  onLine(includedLines[0].key);
                }
                batches.reset();
                setReviewDialog(false);
                setNotice(directReview ? "审核已通过，可以发出报价。" : review ? "已重新提交，等待销售主管审核。" : "已提交，等待销售主管审核。");
              },
              // This dialog owns its error and retry action. Avoid stacking the global sales alert above it.
              undefined, setReviewError,
            )}>{busy ? "提交中…" : review ? "重新提交" : directReview ? "提交并确认" : "确认提交"}</Button>
          </div>
        </DialogContent>
      </ReviewDialog>
    </section>
    {priceRow && costTarget && !pricingReadOnly &&
      <QuotePricePanel key={line.key + ":" + line.revision} quote={id} line={line} fields={f}
        sections={productCostSections(priceRow)} coating={coating}
        freight={priceRow.material && freightBases.length ? {
          bases: freightBases, setting: doc.costFreightSetting, partial, quotedCents: priceRow.shipping,
          editable: !locked && !line.receipt && (!login || login.id === doc.ownerId),
          frozenProject: doc.lines.some(item => item.status === "submitted" || !!item.receipt),
          async save(mode, cents) {
            const { setting } = await setCostFreight(id, {
              version: doc.costFreightSetting?.version ?? 0, lineId: line.key, revision: line.revision, mode, cents,
            });
            if (!alive.current) return;
            const next = { ...doc, costFreightSetting: setting };
            setDoc(next);
            onChanged(next, true);
          },
        } : undefined}
        preview={Boolean(materialView && !costResult && (priceRow.material || materialProduct(f)))}
        target={costTarget} unit={priceRow.line.unit || f.unit || line.unit}
        draft={Boolean(buffer || migrated.has(line.key))} book={materialBook}
        laborEditable={!locked && !line.receipt && (!login || login.id === doc.ownerId)}
        onLaborSaved={setting => {
          if (!alive.current) return;
          const saved = { ...line, laborSetting: setting };
          const next = { ...doc, lines: doc.lines.map(item => item.key === saved.key ? saved : item) };
          setDoc(next);
          onChanged(next, true);
        }}
        onClose={() => setCostTarget(undefined)} />}
    {adjusting && <MissingSupplyPrices open={missingSuppliesOpen} list={priceGaps} directory={partDirectory}
      book={materialBook} close={() => setMissingSuppliesOpen(false)} />}
    {adjusting && <AdjustmentTabs tab={priceTab} onTab={switchPriceTab} visited={pricesVisited}
      prices={pricesButton} costs={{ data: costReport, format: formatAmount, weight: quoteWeight(displayLines, materialView),
        inspect: jumpToCost, progress: row => costProgress(row.id, true), disabled: rateLocked, partial,
        current: marginLine ?? line.key, select: selectPricingProduct, invalid: checkTotal == null }}
      products={<ProductPrices format={formatAmount} memory={adjustmentMemory} selected={marginLine} select={selectPricingProduct}
        missing={locatePrice} loading={basisNeeded && !basisError} accessories={tableAccessories}
        lines={displayLines.map(row => {
          const rate = rates.get(row.id)!;
          const base = liveComponents.get(row.id);
          const mixed = seriesDiscounts.some(group => group.series === rate.series && group.mixed && !group.changed);
          const manual = outputPrice(row.id)?.unitPriceCents != null && base && row.unitPrice !== base.finalUnitCents / 100;
          return { ...row, original: base ? base.originalUnitCents / 100 : undefined,
            components: manual ? undefined : base, pending: !basisNeeded && awaitingPrice.has(row.id),
            share: amountIssue || (pendingFreight || partial) && !previewShares ? undefined : displayedShares[row.id] ?? 0,
            factorControl: rate.fixed ? <span className="qa-fixed">固定价</span>
              : <RateField name={row.name} value={rate.value} disabled={rateLocked} separate={rate.separate}
                onChange={value => editRate(row.id, value)} resetLabel={mixed ? "恢复已存系数" : "跟随系列折扣"}
                onReset={rate.separate && (!mixed || lineRates[row.id] !== undefined) ? () => resetRate(row.id) : undefined} /> };
        })}
        extra={selectedSource && <OrderReference source={selectedSource} format={formatAmount}>
          {previewOrderPrice(marginLine || calculationLines[0]?.key || line.key, formatAmount)}
        </OrderReference>}
        more={canChangePrices && !line.receipt && line.status === "confirmed" && isSalesAE(f) && !findIssue(f) &&
          <SelectionImpact key={line.key} quote={id} line={line} f={f} disabled={priceBlocked || (invalidRates ? "请先核对折扣" : "")}
            pending={unpricedDrafts} scope={pricingScope().map(({ configuration, ...entry }) => ({ ...entry,
              factor: rates.get(entry.key)?.valid ? rates.get(entry.key)!.factor : entry.factor }))}
            previous={isSalesAE(line.fields) && !findIssue(line.fields) ? salesPricingFields(line.fields) : undefined} />}
      />} />}
    {checkingData && !adjusting && <QuoteDetailTabs className="quote-selection-detail-section" formatAmount={formatAmount}
      lines={displayLines.map(row => awaitingPrice.has(row.id) && row.type === "独立附件" && !row.amount
        ? { ...row, unitPrice: undefined, amount: undefined } : row)}
      costs={costResult?.costs} freight={pendingFreight || partial ? 0 : Math.max(0, freightCents - allocatedFreight) / 100} productFreightCents={displayedShares}
      salesDetail={{
        partial, showParts: true, audit: costAudit, costReport,
        selectedId: selectedProduct?.id,
        onSelectProduct: selectPricingProduct,
        materials: materialView,
        activeLineId: line.key,
        renderCostProgress: row => costProgress(row.id, true),
        onCost: pricingReadOnly || busy ? undefined : target => {
          choose(target.lineId);
          if (marginLine && marginLine !== target.lineId) setMarginLine(target.lineId);
          setCostTarget(target);
        },
        freightPending: pendingFreight && !previewShares,
        costStatus: approved || review ? "未记录" : calculationStale ? "待重算" : currentCalculation ? "未核算" : "待计算",
        stale: costStale,
        renderFactor: row => {
          const rate = rates.get(row.id)!;
          if (pricingReadOnly || rate.fixed) return discountLabel(row.discountFactor ?? 1);
          return <div className="quote-factor-value"><input className="quote-line-rate" inputMode="decimal" aria-label={row.name + "折扣系数"}
            value={rate.value} aria-invalid={!rate.valid} disabled={busy || calculating}
            title="0 到 1，0.9 表示九折。按回车结束输入，点击保存并计算后生效。"
            onChange={event => {
              editRate(row.id, event.currentTarget.value);
            }}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.stopPropagation();
                if (rate.valid) event.currentTarget.blur();
                else setCalculationError("折扣系数须在 0 到 1 之间。");
              }
            }} /></div>;
        },
        accessoryPrices: pricesButton,
        actions: pendingLines.length > 0 && <div className="quote-line-actions">
          {pendingLines.some(r => !r.valid) && <span role="alert">折扣系数须在 0 到 1 之间</span>}
          <button type="button" className="button" disabled={busy || calculating} onClick={() => setLineRates({})}>撤销明细修改</button>
          {revising && <button type="button" className="button primary" disabled={busy || calculating || pendingLines.some(r => !r.valid)}
            onClick={() => void submitCalculation(true)}>保存并计算</button>}
        </div>,
      }}
      total={checkTotal}
      accessories={tableAccessories} />}
    {checkingData && !pricingReadOnly && !review && (doc?.directFlow ? onDirectCreated : onPreview) && (
      <div className={"quote-generate-actions arc-workbench-theme" + (adjusting ? " qa-footer" : "")}>
        {adjusting && <div className="qa-foot-summary" role="status">
          <span>{displayLines.length} 项产品</span>
          {!totalVisible && <strong data-money="total">{batchPreview || doc.quoteFamily ? "本批含运费" : partial ? "已选型小计" : "含运费合计"}　{calculationAmount(checkTotal)}</strong>}
          <span>{check ? "保存待核对" : partEdits ? "附件临时价未应用" : missingSale ? "待补销售单价"
            : basisNeeded ? basisError ? "取价失败" : "正在取价" : pendingPrices ? "未保存" : "已保存"}</span>
        </div>}
        {trialPrefix && !doc?.directFlow && !approved && !awaitingReview &&
          <Button id="sales-output-technical-costing" type="button" variant="secondary" size="sm"
            disabled={!canRequestCosting || calculating} aria-haspopup="dialog"
            onClick={() => setTechnicalCostingOpen(true)}>技术协同</Button>}
        {doc?.directFlow?.kind === "contract" && <>
          <Button type="button" variant="secondary" size="sm" disabled={busy || calculating}
            onClick={() => {
              if (directReason) return setCalculationError(directReason);
              setContractFile(undefined);
              setContractUpload(true);
            }}>上传合同</Button>
          <Dialog open={contractUpload} onOpenChange={open => { if (!busy) setContractUpload(open); }}>
            <DialogContent className="arc-workbench-theme sel-dialog" title="上传合同" closeLabel="关闭"
              description="请核对客户合同与调价明细。确认后将按调价结果提交合同审核。">
              <p>合同金额　¥{draftQuoteTotal?.toFixed(2)}</p>
              <label className="quote-flow-field">客户合同 PDF（最多 10 MB）
                <input type="file" accept=".pdf,application/pdf" disabled={busy} aria-label="客户合同 PDF"
                  onChange={event => setContractFile(event.currentTarget.files?.[0])} />
              </label>
              <div className="sel-save-actions">
                <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => setContractUpload(false)}>取消</Button>
                <Button type="button" variant="primary" size="sm" disabled={busy || calculating || !contractFile}
                  onClick={() => {
                    if (!contractFile) return;
                    setContractUpload(false);
                    void finishSelection(contractFile);
                  }}>确认上传</Button>
              </div>
            </DialogContent>
          </Dialog>
        </>}
        {batchPreview && nextSelection && <Button variant="ghost" type="button" size="sm"
          disabled={productBusy || partEdits} onClick={() => { choose(nextSelection.key); openWorkspaceTab("configuration"); }}>继续选型</Button>}
        <Button className="quote-primary-action" type="button" size="sm" variant="primary"
          aria-busy={calculating || undefined}
          disabled={busy || calculating || !!check || (scoped && !salesLines.length) || (basisNeeded && !basisError) ||
            (!partEdits && !missingSale && (invalidRates || freightDraft === undefined || !!amountIssue))}
          onClick={() => {
            if (partEdits) { switchPriceTab("prices"); return; }
            if (basisNeeded && basisError) { setBasisAttempt(n => n + 1); return; }
            if (missingSale && firstMissing) { locatePrice(firstMissing.id); return; }
            if (pricingIssue || (adjusting && (!partial || scoped) && !readyToPreview && !doc.directFlow && !hasCurrentSheet)) {
              void submitCalculation(true, undefined, (!partial || scoped) && !doc.directFlow);
            } else if (partial && !scoped) {
              choose(skipped[0].key); openWorkspaceTab("configuration");
            } else if (doc.directFlow) void finishSelection();
            else if (readyToPreview) onPreview?.();
            else setCalculationError(draftOutputReason || "请先核对报价。");
          }}>{calculating ? "正在核算…" : partEdits ? "查看未应用价格" : basisNeeded ? basisError ? "重新取价" : "正在核算…"
            : missingSale ? "查看缺价项" : batchPreview ? (hasCurrentSheet ? "查看报价单" : "生成报价单") + "（" + salesLines.length + " 项）"
            : pricingIssue ? partial || doc.directFlow ? "保存调价" : "保存并预览"
            : partial ? "继续选型" : doc.directFlow ? directLabel : hasCurrentSheet ? "查看报价单" : "生成报价单"}</Button>
      </div>
    )}
  </>;
}
export function mountQuoteSelection(host: HTMLElement, props: Props) {
  const root = createRoot(host);
  root.render(<QuoteSelectionScreen {...props} />);
  return () => root.unmount();
}
