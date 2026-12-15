import { registerAccountSwitchDraft } from "./preview-account-drafts";
import { workspaceLogin } from "./preview-account-switch";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  ChevronDown,
  ClipboardCheck,
  FileCheck2,
  MapPin,
  TriangleAlert,
} from "lucide-react";
import Button from "./arc/button/button";
import { Input } from "./arc/input/input";
import { Select } from "./arc/select/select";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Checkbox } from "./arc/checkbox/checkbox";
import { Textarea } from "./arc/textarea/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { FileDropzone } from "./arc/file-dropzone/file-dropzone";
import { ResizablePanel, ResizablePanels } from "./arc/resizable-panels/resizable-panels";
import { DrawingViewer } from "./sales-drawing";
import { SpecForm, labels, findIssue, surfaceFinishLabel, cabinetDoorFields, doorOptionLabel, withCabinetUnit } from "./selection-specs";
import { FitStudio } from "./fitting-studio";
import { isAE, type TrialItem } from "./fitting-layout";
import { modelKinds } from "./price-library-api";
import { QuoteBom, isBound, onCabinetChanged } from "./quote-bom";
import { QuoteMaterials } from "./quote-materials";
import { hingeName, resubmitEngineering, salesReviewLabel, sendEngineeringReview } from "./engineering-api";
import { QuoteConfigurationReview } from "./quote-configuration-review";
import { costCategories, QuoteDetailTabs } from "./quote-detail-tabs";
import { QuoteCoefficients } from "./quote-coefficients";
import { QuoteProductEntry } from "./quote-product-editors";
import { productDiscountType, quoteLineFactors, QuoteProductDiscounts } from "./quote-product-discount";
import { selectedSeries, seriesLabel } from "./product-series";
import {
  appendQuoteProduct,
  calculateSalesQuote,
  costingUrl,
  type QuoteOutputSettings,
  explain,
  getSelection,
  kindNames,
  openSelection,
  previewQuoteRemark,
  replaceDraftDrawing,
  resubmitQuoteReview,
  submitQuoteReview,
  saveSelection,
  sendToCosting,
  selectionFileUrl,
  statusNames,
  supplement,
  type CalculationResult,
  type SalesPriceLine,
  type SalesPriceResult,
  type Original,
  type SpecKey,
  type Specs,
  type Point,
  type SelectionDoc,
  type SelectionLine,
  type NewQuoteProduct,
} from "./selection-api";
import type { SalesDraft } from "./quote-intake-store";
import type { QuotePriceAudit } from "./quote-price-audit";
import "./selection.css";

type Editor = { fields: Specs; reason: string; revision: number; unitPrice?: string; calculated?: boolean };
type SelectionActions = Partial<Record<"save" | "missing" | "confirm" | "reload", () => void>>;
type DraftQuoteSheet = {
  quoteId: string; code: string; customer: string; version: string; amountCents: number;
  quoteOutput?: QuoteOutputSettings;
  priceAudit: Record<string, QuotePriceAudit>;
  lines: { key: string; revision: number; name: string; specification: string; quantity: number; unit: string;
    unitPriceCents: number; amountCents: number; note: string; componentPrices?: Record<string, number> }[];
};
type Props = {
  quote: SalesDraft;
  readOnly?: boolean;
  initialLine: string;
  initialStagedDrawing?: string;
  onStagedDrawing?: (id: string) => void;
  openAccessoryInitially?: boolean;
  versions: { label: string; href: string }[];
  formatAmount: (amount: number) => string;
  discountScope: string;
  onReviewControls?: (controls: {
    reason: string;
    open?: (button: HTMLElement) => void;
    save?: () => void;
    feedback?: { text: string; error: boolean };
  }) => void;
  onSelectionControls?: (controls?: {
    draftOutput?: {
      reason: string;
      generate?: () => Promise<DraftQuoteSheet>;
      submit?: (button: HTMLElement) => void;
      saved: (result: QuoteOutputSettings) => void;
    };
    actions: SelectionActions; feedback?: { text: string; error: boolean };
  }) => void;
  onChanged: (doc: SelectionDoc, notifyOtherTabs?: boolean) => void;
  onLine: (key: string) => void;
};
type DialogMode = "missing" | "files" | "replace" | "associate" | "engineering" | "eng-supplement" | "send" | null;
type Calculation<T extends SalesPriceResult> = { signature: string; result: T; reviewRound?: number };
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

function ProductRemark({ quoteId, line, fields, preview, disabled, onChange }: {
  quoteId: string; line: SelectionLine; fields: Specs; preview: boolean;
  disabled: boolean; onChange: (remark: string) => void;
}) {
  const manual = fields.quoteRemarkManual ?? (fields.quoteRemark !== undefined);
  const requested = preview && !manual;
  const [result, setResult] = useState<{ fields: Specs; remark: string; error?: string }>();
  const { key, revision } = line;
  useEffect(() => {
    if (!requested) return;
    let current = true;
    previewQuoteRemark(quoteId, key, revision, fields).then(
      ({ remark }) => { if (current) setResult({ fields, remark }); },
      error => { if (current) setResult({ fields, remark: "", error: explain(error) }); },
    );
    return () => { current = false; };
  }, [quoteId, key, revision, fields, requested]);
  const latest = result?.fields === fields ? result : undefined;
  const text = requested ? latest?.remark ?? "" : fields.quoteRemark ?? line.suggestedQuoteRemark ?? "";
  return <div className="quote-product-remark">
    <Textarea label="报价单备注" rows={3} value={text} disabled={disabled}
      aria-busy={requested && !latest} onChange={event => onChange(event.currentTarget.value)} />
    {requested && latest?.error && <p role="alert">{latest.error}</p>}
  </div>;
}

function PriceBreakdown({ label, rows, formatAmount }: {
  label: string; rows?: SalesPriceResult["fixed"]; formatAmount: (amount: number) => string;
}) {
  return <details className="quote-pricing-details">
    <summary><span>{label}</span><ChevronDown size={15} aria-hidden="true"/></summary>
    {rows?.length ? <ul>{rows.map((row, index) => <li key={index}>
      <div><strong>{row.name}</strong>{row.specification && <small>{row.specification}</small>}</div>
      <span className="tabular">{typeof row.amount === "number" ? formatAmount(row.amount) : "—"}</span>
    </li>)}</ul> : <p>{rows ? "暂无明细" : "核算后显示明细"}</p>}
  </details>;
}

function reviewCache(key: string, legacy?: string): Record<string, Editor> {
  try {
    return JSON.parse(sessionStorage.getItem(key) || (legacy && sessionStorage.getItem(legacy)) || "{}") || {};
  } catch {
    return {};
  }
}
function Screen({ quote, readOnly = false, initialLine, initialStagedDrawing, onStagedDrawing, openAccessoryInitially, versions, formatAmount, discountScope, onReviewControls, onSelectionControls, onChanged, onLine }: Props) {
  const id = quote.intake.requestId;
  const [doc, setDoc] = useState<SelectionDoc | null>(null),
    [key, setKey] = useState(initialLine);
  const login = workspaceLogin();
  const legacyDraftKey = "nodo.selection.edit." + id;
  const draftKey = login?.previewAccountSwitch ? legacyDraftKey + "." + login.id : legacyDraftKey;
  const recoverLegacy = login?.previewAccountSwitch && login.role === "sales" && !readOnly;
  const [edits, setEdits] = useState<Record<string, Editor>>(() => reviewCache(draftKey, recoverLegacy ? legacyDraftKey : undefined));
  const [loadError, setLoadError] = useState(""),
    [attempt, retry] = useState(0),
    [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(""),
    [error, setError] = useState(""),
    [problem, setProblem] = useState<SpecKey | null>(null);
  const [reviewDialog, setReviewDialog] = useState(false);
  const [modal, setModal] = useState<DialogMode>(null);
  const [addProductOpen, setAddProductOpen] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const preferredStagedDrawing = useRef(initialStagedDrawing);
  const [previewLine,setPreviewLine] = useState<{key:string;items?:TrialItem[]}>();
  const [openAccessory, setOpenAccessory] = useState(openAccessoryInitially);
  const [workspaceTab, setWorkspaceTab] = useState("configuration");
  const [, refreshPricingInputs] = useState(0);
  const [legacyCalculation] = useState(() => recentCalculation<CalculationResult>("nodo.quote.calculation." + id));
  const [calculation, setCalculation] = useState(() => recentCalculation<SalesPriceResult>(salesCalculationKey(id)));
  const [calculating, setCalculating] = useState(false);
  const [calculationError, setCalculationError] = useState("");
  const [reason, setReason] = useState(""),
    [files, setFiles] = useState<File[]>([]),
    [version, setVersion] = useState("");
  const [primaryDrawing, setPrimaryDrawing] = useState("");
  const [reviewDue, setReviewDue] = useState("");
  const [costingLines, setCostingLines] = useState<string[]>([]);
  const [drawingTarget, setDrawingTarget] = useState("");
  const [replacement, setReplacement] = useState<Original | null>(null);
  const [replacedStagedDrawing, setReplacedStagedDrawing] = useState<string>();
  const [stagedDrawingIds, setStagedDrawingIds] = useState<string[]>([]);
  const [markKey, setMark] = useState<SpecKey | null>(null),
    [locate, setLocate] = useState<{ point: Point; label: string; seq: number } | null>(null);
  const [compact, setCompact] = useState(() => matchMedia("(max-width: 820px)").matches),
    [side, setSide] = useState<"spec" | "drawing">("spec");
  const trigger = useRef<HTMLElement | null>(null),
    section = useRef<HTMLDivElement>(null),
    alive = useRef(true);
  const productsHeading = useRef<HTMLHeadingElement>(null);
  const reviewTrigger = useRef<HTMLElement | null>(null);
  const reviewCancel = useRef<HTMLButtonElement>(null);
  const review = doc?.review;
  const reviewReason = review?.reason?.trim();
  const revising = !readOnly && review?.status === "revision";
  const awaitingReview = review?.status === "approval";
  const reviewBlockReason = !revising ? "当前报价不能再次提交审核。"
    : busy ? "请等待当前操作完成。"
      : Object.keys(edits).length ? "请先保存修改。"
        : !review.changed ? "请根据退回意见修改并保存原报价。"
          : !review.ready ? "请核对并保存各产品的选型与拟报单价。"
            : "";
  useEffect(() => {
    onReviewControls?.({
      reason: reviewBlockReason,
      save: revising && !busy && Object.keys(edits).length ? saveReviewEdits : undefined,
      feedback: review && !reviewDialog && !modal ? {
        text: error || notice || (revising && Object.keys(edits).length ? "有未保存更改" : ""),
        error: Boolean(error),
      } : undefined,
      open: reviewBlockReason ? undefined : button => {
        reviewTrigger.current = button;
        setError("");
        setReviewDialog(true);
      },
    });
  });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    let current = true;
    setLoadError("");
    openSelection(quote)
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
    const mq = matchMedia("(max-width: 820px)");
    const update = () => setCompact(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    try {
      if (Object.keys(edits).length) {
        sessionStorage.setItem(draftKey, JSON.stringify(edits));
        if (recoverLegacy) sessionStorage.removeItem(legacyDraftKey);
      } else sessionStorage.removeItem(draftKey);
    } catch {
      /* Optional recovery in this tab. */
    }
  }, [draftKey, edits, legacyDraftKey, recoverLegacy]);

  useEffect(() => {
    if (!login?.previewAccountSwitch || readOnly) return;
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
  }, [busy, draftKey, edits, login?.previewAccountSwitch, readOnly]);

  useEffect(() => {
    if (doc) productsHeading.current?.focus({ preventScroll: true });
  }, [Boolean(doc)]);
  const selectedLine = doc?.lines.find((item) => item.key === key);
  useEffect(() => {
    if (!selectedLine) {
      onSelectionControls?.();
      return;
    }
    const canEdit = !readOnly && !awaitingReview && (revising || selectedLine.status !== "submitted") && !busy;
    const hasEdits = Boolean(edits[key]);
    onSelectionControls?.({
      draftOutput: !review && !readOnly ? {
        reason: draftOutputReason,
        generate: draftOutputReason ? undefined : generateDraftSheet,
        submit: draftOutputReason ? undefined : button => {
          reviewTrigger.current = button;
          setError("");
          setReviewDialog(true);
        },
        saved: result => setDoc(current => current && { ...current, draftQuoteOutput: result }),
      } : undefined,
      actions: {
        save: canEdit && !revising && hasEdits ? () => store("draft") : undefined,
        missing: canEdit ? () => resetDialog("missing") : undefined,
        confirm: canEdit && (selectedLine.status !== "confirmed" || hasEdits) ? () => store("confirmed") : undefined,
        reload: !busy && error && !modal && !reviewDialog ? reloadSelection : undefined,
      },
      feedback: !review && !modal ? { text: error || notice || (hasEdits ? "有未保存更改" : ""), error: Boolean(error) } : undefined,
    });
  });
  if (!doc)
    return (
      <section className="sel-page arc-workbench-theme sel-load">
        <h1>报价选型</h1>
        <p role={loadError ? "alert" : "status"}>{loadError || "正在读取报价与原图…"}</p>
        {loadError && <Button onClick={() => retry((a) => a + 1)}>重新连接</Button>}
      </section>
    );
  if (!selectedLine) return (
    <section className="sel-page arc-workbench-theme sel-load">
      <h1>{doc.code}</h1>
      <p role="alert">这张报价中找不到指定明细。</p>
    </section>
  );
  const line = selectedLine;
  const locked = readOnly || awaitingReview || (line.status === "submitted" && !revising);
  const buffer = locked ? undefined : edits[line.key];
  const technical = line.engineering;
  const technicalOriginals = line.files.filter(file => !file.engineeringSupplement && line.revisionLabel &&
    file.revisionLabel?.toUpperCase() === line.revisionLabel.toUpperCase());
  const canSendTechnical = !locked && !review && line.status === "confirmed" && (!technical || technical.state === "superseded");
  const canResubmitTechnical = !locked && !review && technical?.state === "supplement" && technical.returnKind !== "revision";
  const returnPoint = technical?.state === "supplement" ? technical.returnPoint : null;
  const eligibleForCosting = !locked && !review ? doc.lines.filter(item => item.status === "confirmed" && !edits[item.key] &&
    (!item.engineering || (item.engineering.state === "done" && item.engineering.inputRevision === item.revision))) : [];
  const savedFields = buffer?.fields || line.fields;
  const f = locked ? savedFields : withCabinetUnit(savedFields);
  const unitPrice = buffer?.unitPrice ?? (line.unitPriceCents === undefined ? "" : (line.unitPriceCents / 100).toFixed(2));
  const unitPriceCents = priceInCents(unitPrice);
  const drawingLine = doc.lines.find(item => item.key === drawingTarget && (revising || item.status !== "submitted"));
  const replacing = modal === "replace" ? replacement : null;
  const stagedDrawings = doc.draftDrawings ?? [];
  const replacingStaged = Boolean(replacing && stagedDrawings.some(file => file.id === replacing.id));
  const previousDrawings = [...(line.previousDrawings ?? []), ...(doc.previousDraftDrawings ?? [])];
  const associating = modal === "associate";
  const stagedFile = associating ? stagedDrawings.find(file => file.id === stagedDrawingIds[0]) : undefined;
  const calculationLines = doc.lines.map(item => ({
    ...item, fields: item.status === "submitted" && !revising ? item.fields : withCabinetUnit(edits[item.key]?.fields ?? item.fields)
  }));
  const factors = quoteLineFactors(discountScope, calculationLines);
  const salesLines: SalesPriceLine[] = calculationLines.map(item => ({
    key: item.key,
    revision: (item.status !== "submitted" || revising) ? edits[item.key]?.revision ?? item.revision : item.revision,
    factor: factors.get(item.key) ?? 1,
    fields: {
      series: item.fields.series || (item.fields.kind === "cabinet" ? selectedSeries(item.fields)?.value || item.fields.model : ""),
      quantity: item.fields.quantity,
      width: item.fields.width,
      height: item.fields.height,
      depth: item.fields.depth,
      material: item.fields.material,
      extras: item.fields.extras,
      model: item.fields.model,
      purchased: (item.fields.catalogParts?.auxiliary ?? []).map(({ id, revision, perUnit }) => ({ id, revision, perUnit })),
      accessories: (item.fields.catalogParts?.accessory ?? []).map(({ id, revision, perUnit }) => ({ id, revision, perUnit })),
    },
  }));
  const salesSignature = JSON.stringify(salesLines.map(({ key, fields, factor }) => ({ key, fields, factor })));
  const aeOnly=calculationLines.some(v=>v.fields.kind==="cabinet"&&isAE(v.fields.model))&&!doc.hasOfficialVersion;
  const costResult = aeOnly ? undefined : legacyCalculation?.result;
  const currentCalculation = !aeOnly && calculation?.reviewRound === review?.round ? calculation : null;
  const aeReason="本单含 AE 箱，仅交物料清单，暂不计算报价。";
  const quoteResult = aeOnly?undefined:currentCalculation?.result ?? costResult;
  const quoteLines = currentCalculation?.result.lines.map(row => {
    const previous = costResult?.lines.find(line => line.id === row.id);
    const override = review ? undefined : doc.draftQuoteOutput?.edits[row.id]?.unitPriceCents;
    const amount = override === undefined ? row.amount : Math.round(override * Number(row.quantity)) / 100;
    return { ...row, amount, costUnit: previous?.costUnit, costTotal: previous?.costTotal };
  }) ?? quoteResult?.lines;
  const productPrice = quoteLines?.find(row => row.id === line.key);
  const draftQuoteTotal = calculation && quoteLines
    ? quoteLines.reduce((sum, row) => sum + Math.round((row.amount ?? 0) * 100), 0) / 100
    : quoteResult?.total;
  const selectedProduct = `${line.number}. ${line.name}`;
  const productPriceRows = (rows: SalesPriceResult["fixed"] | undefined) =>
    rows?.every(row => Boolean(row.lineId)) ? rows.filter(row => row.lineId === line.key) : undefined;
  const detailLines = calculationLines.map(item => {
    const priced = review ? undefined : quoteLines?.find(row => row.id === item.key);
    if (priced) return { ...priced, number: item.number, name: item.name };
    const fields = item.key === line.key ? f : item.fields;
    const sizes = [fields.width, fields.depth, fields.height];
    const quantity = Number(item.fields.quantity);
    const pendingPrice = revising ? edits[item.key]?.unitPrice : undefined;
    const price = aeOnly ? undefined : pendingPrice === undefined ? item.unitPriceCents : priceInCents(pendingPrice);
    return {
      id: item.key, number: item.number, name: item.name,
      specification: sizes.every(Boolean) ? sizes.join(" × ") + " mm" : undefined,
      material: fields.material || item.material, unit: fields.unit || item.unit,
      quantity: fields.quantity || item.quantity, type: productDiscountType(fields, item.name)?.label,
      unitPrice: price === undefined ? undefined : price / 100,
      amount: price !== undefined && Number.isFinite(quantity) && quantity > 0
        ? Math.round(price * quantity) / 100 : undefined,
    };
  });
  const productReviewAmount = detailLines.find(item => item.id === line.key)?.amount;
  const revisionTotal = detailLines.every(item => item.amount !== undefined)
    ? detailLines.reduce((sum, item) => sum + Math.round((item.amount ?? 0) * 100), 0) / 100 : undefined;
  const pricedAccessories = new Map(quoteResult?.accessories.map(part => [part.id, part]));
  const detailAccessories = calculationLines.flatMap(item => {
    const fields = item.key === line.key ? f : item.fields;
    if(isBound(fields)){
      if(fields.bomPlan||edits[item.key]&&item.status!=="submitted")return [];
      return (fields.materialBom?.rows??[]).filter(row=>!row.depth).map(row=>({
        id:item.key+":"+row.id,lineId:item.key,name:row.name,
        type:row.kind==="accessory"?"自制件" as const:"采购件" as const,
        specification:[row.specification,row.source,"共 "+row.quantity+" "+row.unit].filter(Boolean).join(" · "),
      }));
    }
    const configured = [
      ...fields.extras.flatMap((part, index) => part.name.trim() ? [{ id: item.key + ":" + index, name: part.name }] : []),
      ...(["accessory", "auxiliary"] as const).flatMap(kind => (fields.catalogParts?.[kind] ?? []).map(part => ({
        id: item.key + ":" + part.id, name: part.name, specification: part.specification,
        type: kind === "accessory" ? "自制件" as const : "采购件" as const,
      }))),
    ];
    return configured.map(part => ({ ...(pricedAccessories.get(part.id) ?? part), lineId: item.key }));
  });
  const selectedAccessories = detailAccessories.filter(part => part.lineId === line.key);
  const calculationStale = currentCalculation ? currentCalculation.signature !== salesSignature : Boolean(legacyCalculation);
  const needsProductBreakdown = Boolean(quoteResult &&
    [...quoteResult.fixed, ...quoteResult.discounted].some(row => !row.lineId));
  const calculationAmount = (value?: number) => typeof value === "number" ? formatAmount(value) : "—";

  const missingDiscount = salesLines.some(item => !factors.has(item.key) && ["JA", "JE"].includes(item.fields.series ?? ""));
  const draftOutputReason = aeOnly ? aeReason : busy || calculating ? "请等待当前操作完成。"
    : missingDiscount ? "请先确认各产品系列的折扣系数。"
    : !calculation ? "请在「报价」页签提交整单核算，再生成报价单。"
    : calculationStale ? "报价数据已更改，请在「报价」页签重新提交核算。"
    : "";

  async function generateDraftSheet(): Promise<DraftQuoteSheet> {
    if (!doc || !calculation || draftOutputReason) throw new Error(draftOutputReason || "请先完成整单报价核算。");
    // Check the live line revisions and prices before using this tab's calculation.
    const [checked, current] = await Promise.all([calculateSalesQuote(id, salesLines), getSelection(id)]);
    const quoteOutput = current.draftQuoteOutput;
    if (alive.current) setDoc(previous => previous && { ...previous, draftQuoteOutput: quoteOutput });
    if (checked.total !== calculation.result.total || JSON.stringify(checked.lines) !== JSON.stringify(calculation.result.lines)) {
      throw new Error("报价明细已变化，请重新提交核算后生成。");
    }
    const rows = new Map(checked.lines.map(row => [row.id, row]));
    const lines = await Promise.all(calculationLines.map(async item => {
      const row = rows.get(item.key);
      const quantity = Number(row?.quantity);
      if (!row?.unit || !Number.isSafeInteger(quantity) || quantity <= 0 || typeof row.amount !== "number") {
        throw new Error(item.name + "的核算明细不完整，请重新提交核算。");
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
      };
    }));
    return { quoteId: id, code: doc.code, customer: doc.customer, version: "草稿（未审核）",
      amountCents: lines.reduce((sum, item) => sum + item.amountCents, 0), quoteOutput, lines, priceAudit: checked.priceAudit ?? {} };
  }

  async function submitCalculation() {
    if (busy || calculating || readOnly || awaitingReview) return;
    setCalculationError("");
    if (missingDiscount) {
      setCalculationError("请确认同系列产品的折扣系数。");
      return;
    }
    setCalculating(true);
    if (revising) setBusy(true);
    try {
      const result = await calculateSalesQuote(id, salesLines);
      if (!alive.current) return;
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
            next[item.key] = { fields: item.fields, reason: item.reason,
              revision: previous[item.key]?.revision ?? item.revision, unitPrice: (price / 100).toFixed(2), calculated: true };
          }
          return next;
        });
      }
      const snapshot = { signature: salesSignature, result, reviewRound: review?.round };
      setCalculation(snapshot);
      try { sessionStorage.setItem(salesCalculationKey(id), JSON.stringify(snapshot)); }
      catch { /* Keep the result in the active workspace. */ }
    } catch (error) {
      if (alive.current) setCalculationError(explain(error));
    } finally {
      if (alive.current) {
        setCalculating(false);
        if (revising) setBusy(false);
      }
    }
  }
  function edit(fields: Specs, price?: string) {
    setEdits((v) => ({
      ...v,
      [line.key]: {
        fields,
        reason: v[line.key]?.reason ?? line.reason,
        revision: v[line.key]?.revision ?? line.revision,
        unitPrice: price ?? v[line.key]?.unitPrice,
        calculated: price === undefined && v[line.key]?.calculated,
      },
    }));
    setProblem(null);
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
  function choose(k: string) {
    if (busy) return;
    setKey(k);
    setOpenAccessory(false);
    onLine(k);
    setMark(null);
    setLocate(null);
    setReplacedStagedDrawing(undefined);
    setError("");
    setNotice("");
    setProblem(null);
    section.current?.scrollTo(0, 0);
  }
  async function addProduct(product: NewQuoteProduct) {
    setBusy(true);
    try {
      const next = await appendQuoteProduct(id, product);
      if (!alive.current) return;
      setDoc(next);
      onChanged(next, true);
      choose(product.key);
      setWorkspaceTab("configuration");
      if (compact) setSide("spec");
      setNotice("已添加「" + product.name + "」。");
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function change(action: () => Promise<SelectionDoc>, done: (result: SelectionDoc) => void) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const value = await action();
      if (!alive.current) return;
      setDoc(value);
      done(value);
      onChanged(value, true);
    } catch (err) {
      if (alive.current) setError(explain(err));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  function reloadSelection() {
    if (buffer && !window.confirm("重新载入会放弃此项在本页的修改，继续吗？")) return;
    void change(() => getSelection(id), () => {
      forget(line.key);
      setNotice("已载入最新选型。");
    });
  }
  function saveReviewEdits() {
    if (!doc || busy || !revising) return;
    if (Object.values(edits).some(item => item.calculated) && (!currentCalculation || calculationStale)) {
      setWorkspaceTab("pricing");
      setError("报价数据已修改，请重新提交核算后保存。");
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
            "confirmed", "", pending.revision, price);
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
  function store(status: "draft" | "confirmed" | "missing") {
    if (revising && buffer?.calculated && (!currentCalculation || calculationStale)) {
      setWorkspaceTab("pricing");
      setError("报价数据已修改，请重新提交核算后保存。");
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
        setError(issue[1]);
        setProblem(issue[0]);
        setWorkspaceTab("configuration");
        if (compact) setSide("spec");
        requestAnimationFrame(() => section.current?.querySelector<HTMLElement>(
          '[data-spec="' + issue[0] + '"] input, [data-spec="' + issue[0] + '"] textarea',
        )?.focus());
        return;
      }
    }
    if (status === "missing" && !reason.trim()) {
      setError("请填写需要补充的资料。");
      return;
    }
    const keepMissing = status === "draft" && line.status === "missing";
    void change(
      () =>
        saveSelection(
          id,
          line,
          status === "confirmed" ? { ...f, extras: f.extras.filter(part => part.name.trim()) } : f,
          keepMissing ? "missing" : status,
          keepMissing ? line.reason : reason,
          buffer?.revision,
          revising ? unitPriceCents : undefined,
        ),
      () => {
        forget(line.key);
        setModal(null);
        setMark(null);
        setNotice(
          revising ? "修改已保存。"
            : status === "draft"
            ? "已保存草稿"
            : status === "confirmed"
              ? isAE(f.model)?"明细已确认，可交核算岗。":"明细已确认，可在「报价」页签提交核算。"
              : "已保留在我的待办，等待补件。",
        );
      },
    );
  }
  function mark(k: SpecKey) {
    setMark(k);
    setLocate(null);
    if (compact) setSide("drawing");
  }
  function highlight(k: SpecKey) {
    const p = f.evidence[k];
    if (p) {
      setMark(null);
      setLocate({ point: p, label: labels[k], seq: performance.now() });
      if (compact) setSide("drawing");
    }
  }
  function resetDialog(mode: DialogMode) {
    trigger.current = document.activeElement as HTMLElement;
    setError("");
    setModal(mode);
    if (mode === "missing") setReason(buffer?.reason || line.reason);
    if (mode === "engineering") {
      setReason("");
      setReviewDue("");
      setPrimaryDrawing(technicalOriginals.at(-1)?.id ?? "");
    }
    if (mode === "eng-supplement") {
      setReason("");
      setFiles([]);
    }
    if (mode === "send") setCostingLines(eligibleForCosting.map(item => item.key));
    if (mode === "files") {
      setFiles([]);
      setStagedDrawingIds([]);
      setDrawingTarget(doc?.lines.length === 1 ? line.key : "");
      setVersion(doc?.lines.length === 1 ? line.revisionLabel : "");
    }
  }
  function openReplacement(file: Original, button: HTMLButtonElement) {
    if (locked || busy) return;
    trigger.current = button;
    setError("");
    setFiles([]);
    setStagedDrawingIds([]);
    setDrawingTarget(line.key);
    setReplacement(file);
    setVersion(file.revisionLabel || line.revisionLabel);
    setModal("replace");
  }
  function associateDrawing(file: Original, button: HTMLButtonElement) {
    trigger.current = button;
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
        if (targetBuffer) {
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
        choose(drawingLine.key);
        if (compact) setSide("drawing");
        setModal(null);
        setNotice(replacing ? "已替换「" + updated.name + "」的图纸。" :
          associating ? "已将图纸关联至「" + updated.name + "」。" : "已保存原图至「" + updated.name + "」。");
      },
    );
  }
  const viewer = (
    <DrawingViewer
      key={line.key}
      line={line}
      stagedDrawings={stagedDrawings}
      initialStagedDrawing={preferredStagedDrawing.current}
      replacedStagedDrawing={replacedStagedDrawing}
      onStagedDrawing={id => {
        preferredStagedDrawing.current = id;
        onStagedDrawing?.(id);
      }}
      onAssociate={associateDrawing}
      locate={locate}
      marking={markKey ? labels[markKey] : ""}
      onCancel={() => setMark(null)}
      replaceDisabled={locked || busy}
      onReplace={openReplacement}
      onUpload={() => resetDialog("files")}
      onMark={(p) => {
        if (!markKey) return;
        edit({ ...f, evidence: { ...f.evidence, [markKey]: p } });
        setLocate({ point: p, label: labels[markKey], seq: performance.now() });
        setMark(null);
        if (compact) setSide("spec");
      }}
    />
  );
  const cabinetSurfaceFields = ["material", "finish", "color"] as const;
  function savedSelectionRow(key: SpecKey) {
    const label = key === "thickness" && f.kind === "cabinet" ? "箱体料厚（mm）" : labels[key];
    const value = key === "doorHinge" ? hingeName(f.doorHinge)
      : key === "kind" ? seriesLabel(f) || kindNames[f.kind] : key === "finish" ? surfaceFinishLabel(f.finish)
      : key === "frontDoor" || key === "rearDoor" ? doorOptionLabel(f[key]) : f[key];
    return <div key={key} data-spec={key}>
      <dt>{label}</dt>
      <dd>{value || "—"}{" "}
        {f.evidence[key] && <button aria-label={"查看" + label + "依据"} onClick={() => highlight(key)}>
          <MapPin size={13} />
        </button>}
      </dd>
    </div>;
  }
  const right = (
    <section className="sel-form-pane" aria-label="逐项选型">
      <Tabs className="sel-workspace-tabs" value={workspaceTab} onValueChange={value => {
        setOpenAccessory(false);
        setWorkspaceTab(value);
        section.current?.scrollTo(0, 0);
      }}>
        <TabsList aria-label="报价单明细">
          <TabsTrigger value="configuration">选型配置</TabsTrigger>
          <TabsTrigger value="coefficients">系数</TabsTrigger>
          <TabsTrigger value="pricing">报价</TabsTrigger>
          <TabsTrigger value="cost">成本</TabsTrigger>
          <TabsTrigger value="versions">版本记录</TabsTrigger>
        </TabsList>
        <div className="sel-form-scroll" ref={section}>
          <TabsContent value="configuration">
        <div className="sel-form-title">
          <h3>{line.name}</h3>
          <span className="sel-badge" data-tone={line.status}>
            {line.status==="submitted"&&line.fields.materialBom?"已交核算":statusNames[line.status]}
          </span>
        </div>
        {line.status === "missing" && <p className="sel-reason">待补资料 · {line.reason}</p>}
        {(technical || canSendTechnical || line.receipt || eligibleForCosting.length > 0) && <section className="sel-engineering" aria-label="技术核对">
          <div className="sel-engineering-heading">
            <h4><ClipboardCheck size={15} aria-hidden="true" />技术核对</h4>
            {technical && <small>{technical.drawingRevision} · {salesReviewLabel(technical)}{technical.assignee && " · " + technical.assignee}</small>}
            {canSendTechnical && <Button variant="secondary" size="sm"
              disabled={busy || Boolean(buffer) || !technicalOriginals.length} onClick={() => resetDialog("engineering")}>交技术核对</Button>}
          </div>
          {canSendTechnical && !technicalOriginals.length && <p>上传带图版的主原图后即可交接。</p>}
          {canSendTechnical && buffer && <p>请先确认本次选型修改。</p>}
          {technical?.returnNote && <p className="sel-eng-return"><strong>退回原因</strong>{technical.returnNote}</p>}
          {returnPoint && line.files.some(file => file.id === returnPoint.file) && <Button variant="secondary" size="sm"
            onClick={() => {
              setMark(null);
              setLocate({ point: returnPoint, label: "补件问题", seq: performance.now() });
              if (compact) setSide("drawing");
            }}>定位图纸标注 · 第 {returnPoint.page} 页</Button>}
          {technical?.conclusion && <p><strong>核对结论</strong>{technical.conclusion}</p>}
          {technical && <QuoteConfigurationReview key={technical.id} review={technical} readOnly={readOnly || awaitingReview}
            onDecided={next => { setDoc(next); onChanged(next); }} />}
          {technical?.state === "superseded" && <p>请确认当前选型后重新交技术核对。</p>}
          {technical?.state === "supplement" && technical.returnKind === "revision" && <p>上传新版主原图后，重新确认并发起核对。</p>}
          {canResubmitTechnical && <div className="sel-engineering-actions"><Button variant="primary" size="sm"
            disabled={busy} onClick={() => resetDialog("eng-supplement")}>补资料并重提</Button></div>}
          {Boolean(line.engineeringHistory?.length) && <details>
            <summary>历史技术核对</summary>
            <ul>{line.engineeringHistory?.map(previous => <li key={previous.id}>
              {previous.drawingRevision} · 已换版{previous.assignee && " · " + previous.assignee}
              {previous.conclusion && <p>{previous.conclusion}</p>}
            </li>)}</ul>
          </details>}
          {line.receipt && <p><a href={costingUrl(line.receipt)} target="_blank" rel="noreferrer">查看核算回执</a></p>}
          {eligibleForCosting.length > 0 && <div className="sel-engineering-actions"><Button size="sm" variant="secondary"
            disabled={busy} onClick={() => resetDialog("send")}>交核算岗</Button></div>}
        </section>}
        {(Number(f.quantity) !== Number(line.quantity) || f.unit !== line.unit) && (
          <p className="sel-quantity-source">原需求 {line.quantity} {line.unit}{f.kind === "cabinet" && line.unit !== "台" ? "，请核对换算后的台数。" : ""}</p>
        )}
        {locked ? (
          <div className="sel-read">
            {awaitingReview && <p><FileCheck2 size={16} />已提交销售主管审核</p>}
            <dl>
              {(Object.keys(labels) as SpecKey[]).filter(key => Boolean(f[key]) &&
                !["unit", "drawingNo", "structure", "baseHeight"].includes(key) &&
                !(key === "requirements" && f.kind !== "sheet") &&
                !(f.kind === "cabinet" && (key === "model" || [...cabinetSurfaceFields, ...cabinetDoorFields].some(field => field === key))))
                .map(savedSelectionRow)}
            </dl>
            {f.kind === "cabinet" && <section className="sel-surface-fields" aria-label="材质 / 表面处理 / 颜色">
              <dl>{cabinetSurfaceFields.map(savedSelectionRow)}</dl>
            </section>}
            {f.kind === "cabinet" && <section className="sel-surface-fields" aria-label="门型">
              <h3>门型</h3>
              <dl>{cabinetDoorFields.map(savedSelectionRow)}</dl>
            </section>}
          </div>
        ) : (
          <fieldset disabled={busy}>
            <SpecForm
              fields={f}
              savedFields={line.fields}
              onChange={v=>edit(onCabinetChanged(f,v))}
              readOnly={false}
              mark={mark}
              preview={highlight}
              canMark={line.files.some((v) => /\.(pdf|png|jpe?g|webp|gif|bmp|avif)$/i.test(v.name))}
              problem={problem}
            />
          </fieldset>
        )}
        <QuoteBom key={"bom-"+line.key} quote={id} fields={f} line={line} disabled={busy} edit={edit}
          locked={locked||!!review||!!line.engineering&&["pending","working","supplement"].includes(line.engineering.state)}
          unsaved={!!buffer} fit={items=>setPreviewLine({key:line.key,items})}/>
        {!isBound(f)&&(!line.fields.materialBom||f.detachBom)&&<QuoteMaterials key={"materials-"+line.key}
          onPreview={isAE(f.model) ? ()=>setPreviewLine({key:line.key}) : undefined}
          parts={f.catalogParts} context={{ quote: id, line: line.key, model: f.model, series: f.series }}
          base={f.unit || line.unit || "台"} disabled={busy} openAccessoryInitially={openAccessory}
          onChange={locked ? undefined : (catalogParts) => edit({ ...f, catalogParts })} />}
          </TabsContent>
          <TabsContent value="coefficients" className="sales-quote-side-panel" forceMount hidden={workspaceTab !== "coefficients"}>
            <fieldset disabled={readOnly || awaitingReview || busy}><QuoteCoefficients quoteId={id} /></fieldset>
          </TabsContent>
          <TabsContent value="pricing" className="sales-quote-side-panel">
            {aeOnly?<section className="bound-bom-card">
              <strong>AE 箱 · 物料核对</strong>
              <small>本单包含 AE 箱，暂不计算整单报价。</small>
              <Button type="button" size="sm" variant="secondary" onClick={()=>setWorkspaceTab("configuration")}>返回选型配置</Button>
            </section>:<>
            {review ? <>
              <fieldset disabled={busy || locked}>
                <Input label="拟报价单价（元）" type="number" inputMode="decimal" min={0}
                  max={1_000_000_000} step="0.01" value={unitPrice} onChange={event => edit(f, event.currentTarget.value)} />
              </fieldset>
              {awaitingReview && <dl className="sales-workspace-summary sel-sidebar-summary">
                <div className="sales-workspace-summary-total"><dt>本产品已保存报价</dt>
                  <dd className="tabular">{calculationAmount(productReviewAmount)}</dd></div>
              </dl>}
            </> : null}
            {!awaitingReview && <>
            <fieldset disabled={readOnly || busy}>
              <QuoteProductDiscounts quoteKey={discountScope} selectedKey={line.key} lines={calculationLines}
                onSaved={() => refreshPricingInputs(value => value + 1)} />
            </fieldset>
            <section className="quote-pricing-breakdowns" aria-label={selectedProduct + "的报价明细"}>
              <div className="quote-product-pricing-summary">
                <div><h3>{selectedProduct}</h3><small>{selectedAccessories.length ? selectedAccessories.length + " 项选配零件" : "无选配零件"}</small></div>
                <div><small>本产品小计</small><strong className="tabular">{calculationAmount(review ? productReviewAmount : productPrice?.amount)}</strong></div>
              </div>
              <PriceBreakdown label="固定报价" rows={productPriceRows(quoteResult?.fixed)} formatAmount={formatAmount}/>
              <PriceBreakdown label="折扣面价" rows={productPriceRows(quoteResult?.discounted)} formatAmount={formatAmount}/>
            </section>
            <div className="quote-pricing-actions">
              <Button className="quote-pricing-run" type="button" size="sm" variant="primary" disabled={readOnly || busy || calculating}
                loading={calculating} onClick={() => void submitCalculation()}>{calculating ? "核算中…" : "提交核算"}</Button>
              {needsProductBreakdown ? <span role="status">重新核算后显示各产品的报价明细</span>
                : calculationStale && <span role="status">数据已修改，待重新核算</span>}
            </div>
            {calculationError && <p className="quote-pricing-message" role="alert">{calculationError}</p>}
            </>}
            </>}
            <ProductRemark key={line.key} quoteId={id} line={line} fields={savedFields}
              preview={!!buffer && !locked && workspaceTab === "pricing"} disabled={locked || busy}
              onChange={quoteRemark => edit({ ...f, quoteRemark, quoteRemarkManual: true })} />
          </TabsContent>
          <TabsContent value="cost" className="sales-quote-side-panel">
            <dl className="sales-workspace-summary sel-sidebar-summary">
              {["成本单价", ...costCategories, "成本总价"].map(label => <div key={label} className={label === "成本总价" ? "sales-workspace-summary-total" : undefined}>
                <dt>{label}</dt><dd className="tabular">{calculationAmount(costResult?.costSummary[label])}</dd>
              </div>)}
            </dl>
            <dl className="sales-workspace-summary sales-cost-metrics" aria-label="成本补充指标">
              <div><dt>自制件重量</dt><dd className="tabular">—</dd></div>
              <div><dt>毛利率</dt><dd className="tabular">—</dd></div>
              <div><dt>净利率</dt><dd className="tabular">—</dd></div>
            </dl>
          </TabsContent>
          <TabsContent value="versions" className="sales-quote-side-panel">
            <dl className="sales-workspace-summary sel-sidebar-summary">
              <div><dt>当前版本</dt><dd>{review?.version ?? "草稿"}</dd></div>
              <div><dt>当前环节</dt><dd>{review ? review.status === "revision" ? "待修改" : "待审批" : statusNames[line.status]}</dd></div>
              <div><dt>负责人</dt><dd>{doc.owner || "—"}</dd></div>
            </dl>
            {versions.length > 0 && <ul className="sel-version-list">
              {versions.map(version => <li key={version.href}><a href={version.href}>{version.label}</a></li>)}
            </ul>}
            {previousDrawings.length > 0 && <>
              <h3>历史图纸</h3>
              <ul className="sel-version-list">
                {[...previousDrawings].reverse().map(file => <li key={file.id}>
                  <a href={selectionFileUrl(file.id)} download={file.name}>{[file.name, file.revisionLabel].filter(Boolean).join(" · ")}</a>
                </li>)}
              </ul>
            </>}
          </TabsContent>
        </div>
      </Tabs>
    </section>
  );
  return <>
    {previewLine?.key===line.key && <FitStudio close={()=>setPreviewLine(undefined)}
      context={{quote:id,line:line.key,model:f.model,series:f.series}}
      source={{model:f.model,doorHinge:"doorHinge" in f ? String(f.doorHinge) : undefined,
        dimensions:{width:f.width,height:f.height,depth:f.depth}}}
      items={previewLine.items??modelKinds.flatMap(kind=>f.catalogParts?.[kind]??[])}/>}
    <section className="sel-page arc-workbench-theme" aria-label="报价选型">
      <h1 className="sr-only">报价选型 · {doc.code}</h1>
      <div>
        {review && reviewReason && (
          <section className="sales-review-return" aria-labelledby="sales-review-return-title">
            <TriangleAlert size={18} aria-hidden="true" />
            <div>
              <h2 id="sales-review-return-title">{review.reviewer}退回意见</h2>
              <p>{reviewReason}</p>
            </div>
          </section>
        )}
        {compact && (
          <div className="sel-mobile-nav">
            <button aria-pressed={side === "drawing"} onClick={() => setSide("drawing")}>
              核对原图
            </button>
            <button aria-pressed={side === "spec"} onClick={() => setSide("spec")}>
              逐项选型
            </button>
          </div>
        )}
      </div>
      <div className="sel-workspace sel-workspace-with-products">
        <aside className="sel-product-rail" aria-label="报价产品">
          <header>
            <h2 ref={productsHeading} tabIndex={-1}>报价产品</h2>
            <span className="sel-muted">{doc.lines.length} 项</span>
            {!readOnly && !awaitingReview && <button ref={addButton} type="button" className="button quote-product-add" aria-label="添加产品" title="添加产品"
              aria-expanded={addProductOpen} disabled={busy} onClick={() => setAddProductOpen(true)}>＋</button>}
          </header>
          <div className="sel-product-list">
            {doc.lines.map(item => <button type="button" key={item.key} aria-pressed={item.key === line.key}
              disabled={busy} onClick={() => choose(item.key)}>
              <strong>{item.name}</strong>
              <span>{item.fields.quantity || item.quantity} {item.fields.unit || item.unit} · {statusNames[item.status]}</span>
            </button>)}
          </div>
          {!readOnly && !awaitingReview && <QuoteProductEntry open={addProductOpen} disabled={busy}
            onClose={() => {
              setAddProductOpen(false);
              requestAnimationFrame(() => addButton.current?.focus({ preventScroll: true }));
            }} onSave={addProduct} />}
        </aside>
        <div className="sel-product-workspace" data-fixed-drawing={!compact && (line.files.length > 0 || stagedDrawings.length > 0) || undefined}>
        {compact ? (
          <>{side === "drawing" ? viewer : right}</>
        ) : (
          <ResizablePanels label="调整原图与选型栏宽度">
            <ResizablePanel id="original" label="核对原图" defaultSize={68} minSize={330}>
              {viewer}
            </ResizablePanel>
            <ResizablePanel id="specification" label="逐项选型" defaultSize={32} minSize={350}>
              {right}
            </ResizablePanel>
          </ResizablePanels>
        )}
        </div>
      </div>
      <Dialog
        open={modal === "files" || modal === "replace" || modal === "missing" || modal === "associate"}
        onOpenChange={(open) => {
          if (!open && !busy) setModal(null);
        }}
      >
        <DialogContent
          id="selection-dialog"
          className="arc-workbench-theme sel-dialog"
          title={modal === "missing" ? "标记待补件" :
            replacing ? "替换图纸" : associating ? "关联图纸" : "补充原图"}
          description={replacing ? (replacingStaged ? `将待关联图纸「${replacing.name}」替换为新文件。原文件保留在版本记录中。` :
            `将「${drawingLine?.name ?? line.name}」的图纸「${replacing.name}」替换为新文件。原文件保留在版本记录中。`) : stagedFile?.name}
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
          {modal === "missing" && (
            <Textarea
              label="待补资料"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="写明缺少的图版、尺寸或客户确认事项"
            />
          )}
          {(modal === "files" || replacing || associating) && (
            <>
              {!replacing && <Select
                label="关联产品明细"
                placeholder="选择要关联的产品明细"
                value={drawingTarget}
                disabled={busy}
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
              loading={busy}
              size="sm"
              disabled={busy ||
                (modal === "files" && (!drawingLine || (!files.length && !stagedDrawingIds.length))) ||
                (modal === "replace" && ((!drawingLine && !replacingStaged) || !replacing || files.length !== 1)) ||
                (associating && (!drawingLine || !stagedFile))}
              onClick={() => {
                if (modal === "missing") {
                  store("missing");
                  return;
                }
                saveDrawings();
              }}
            >
              {modal === "missing" ? "保存待补件" : replacing ? "确认替换" : associating ? "确认关联" : "保存原图"}
              <ArrowRight size={14} />
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={modal === "engineering" || modal === "eng-supplement" || modal === "send"}
        onOpenChange={open => { if (!open && !busy) setModal(null); }}>
        <DialogContent className="arc-workbench-theme sel-dialog"
          title={modal === "engineering" ? "交技术核对" : modal === "eng-supplement" ? "补资料并重提" : "交核算岗"}
          description={doc.code + " · " + line.name}
          onCloseAutoFocus={event => {
            event.preventDefault();
            if (trigger.current?.isConnected && !trigger.current.matches(":disabled"))
              trigger.current.focus();
            else productsHeading.current?.focus();
          }}>
          {modal === "engineering" && <>
            <Select label="主原图" options={technicalOriginals.map(file => ({ value: file.id, label: file.name }))}
              value={primaryDrawing} disabled={busy} onValueChange={setPrimaryDrawing} />
            <Input label="核对期限（选填）" type="date" value={reviewDue} disabled={busy}
              onChange={event => setReviewDue(event.target.value)} />
          </>}
          {modal === "eng-supplement" && <FileDropzone label="选择或拖入补充资料"
            description="PDF、图片或 CAD 原件" accept=".pdf,.dwg,.dxf,.step,.stp,.png,.jpg,.jpeg,.webp"
            multiple maxSize={50 * 1024 * 1024} maxFiles={20} onFilesChange={setFiles} />}
          {modal === "send" ? <div className="sel-checklist" aria-label="交核算岗的明细" role="group">
            {eligibleForCosting.map(item => <Checkbox key={item.key} label={item.name} disabled={busy}
              checked={costingLines.includes(item.key)} onCheckedChange={checked => setCostingLines(keys => checked === true
                ? [...keys, item.key] : keys.filter(key => key !== item.key))} />)}
          </div> : <Textarea label={modal === "engineering" ? "核对要求" : "补充说明"} rows={3}
            value={reason} disabled={busy} maxLength={1600} onChange={event => setReason(event.target.value)} />}
          {error && <p role="alert">{error}</p>}
          <div className="sel-dialog-actions">
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => setModal(null)}>取消</Button>
            <Button variant="primary" size="sm" loading={busy}
              disabled={busy || (modal === "engineering" && !primaryDrawing) ||
                (modal === "eng-supplement" && !reason.trim() && !files.length) ||
                (modal === "send" && !costingLines.length)}
              onClick={() => {
                const close = (message: string) => { setModal(null); setNotice(message); };
                if (modal === "engineering") void change(() => sendEngineeringReview(id, line, primaryDrawing, reason, reviewDue),
                  () => close("已交技术核对。"));
                else if (modal === "eng-supplement" && technical) void change(() => resubmitEngineering(technical, reason, files),
                  () => close("补充资料已交技术复核。"));
                else if (modal === "send") {
                  const selected = eligibleForCosting.filter(item => costingLines.includes(item.key));
                  void change(() => sendToCosting(id, selected), () => close("核算岗已收到 " + selected.length + " 项明细。"));
                }
              }}>确认提交</Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={reviewDialog} onOpenChange={open => { if (!busy) setReviewDialog(open); }}>
        <DialogContent className="arc-workbench-theme sel-dialog" title={review ? "重新提交审核" : "提交审核"}
          description={doc.code + " · " + (review?.version ?? "V1") + " 将提交给销售主管审核，送审期间报价内容只读。"}
          onOpenAutoFocus={event => { event.preventDefault(); reviewCancel.current?.focus(); }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            if (reviewTrigger.current && !reviewTrigger.current.matches(":disabled")) reviewTrigger.current.focus();
            else productsHeading.current?.focus();
          }}>
          {error && <p role="alert">{error}</p>}
          <div className="sel-dialog-actions">
            <Button ref={reviewCancel} type="button" variant="secondary" disabled={busy} onClick={() => setReviewDialog(false)}>取消</Button>
            <Button type="button" variant="primary" disabled={busy || (review ? !revising : Boolean(draftOutputReason))} onClick={() => void change(
              async () => {
                if (review) return resubmitQuoteReview(id, review.round, doc.lines);
                const sheet = await generateDraftSheet();
                return submitQuoteReview(id, sheet.quoteOutput?.revision ?? 0, salesLines.map((item, index) => ({
                  ...item, configuration: { ...calculationLines[index].fields, series: item.fields.series },
                })));
              },
              () => {
                for (const item of doc.lines) forget(item.key);
                setReviewDialog(false);
                setNotice(review ? "已重新提交，等待销售主管审核。" : "已提交，等待销售主管审核。");
              },
            )}>{busy ? "提交中…" : "确认提交审核"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
    <QuoteDetailTabs className="quote-selection-detail-section" formatAmount={formatAmount}
      lines={detailLines} costs={costResult?.costs}
      total={revising ? revisionTotal : review ? (review.totalCents === null ? undefined : review.totalCents / 100) : draftQuoteTotal}
      accessories={detailAccessories} />
  </>;
}
export function mountQuoteSelection(host: HTMLElement, props: Props) {
  const root = createRoot(host);
  root.render(<Screen {...props} />);
  return () => root.unmount();
}
