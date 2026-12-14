"use strict";

const approvedQuoteExample = {
  id: "S00043", customer: "青汀成套", subject: "AE-202 光伏配电柜增补", stage: "approved",
  product: "AE-202 双门柜", version: "V2", quantity: 8, unitPrice: 5360, specification: "1200 × 350 × 900 mm",
  drawing: { file: "AE-202-B1.pdf", revision: "B1" }, updated: "2026-12-03T10:42:00"
};

const salesQuoteSteps = ["选型", "核算", "批准", "发出"];
const completedQuoteSteps = { selection: 0, costing: 1, approval: 2, approved: 3, sent: 4 };
const issuedQuoteDateFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});
const salesDayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });
const salesFeedbackLabels = {
  received: "客户已收到", negotiating: "议价中", drawing_change: "要求改图", price_change: "要求改价",
  won: "中标", lost: "失标", other: "其他反馈"
};

function getSalesQuoteFlow(stage) {
  if (stage === "revision") {
    return { steps: ["选型", "核算", "修改", "批准", "发出"], current: 2, completed: 2 };
  }
  const completed = completedQuoteSteps[stage];
  if (!Number.isInteger(completed)) return null;
  return { steps: salesQuoteSteps, current: Math.min(completed, salesQuoteSteps.length - 1), completed };
}

function salesRecordUrl(quote, lineKey, followup = false) {
  const url = new URL("?role=sales", location.href);
  url.searchParams.set("quote", quote.id);
  const requestId = quote.requestId ?? quote.intake?.requestId;
  if (requestId) url.searchParams.set("rid", requestId);
  if (quote.versionId) {
    url.searchParams.set("version", quote.version);
    if (followup) url.hash = "customer-followup";
  } else {
    const line = lineKey ?? firstOpenLine(selectionLines(quote))?.key;
    if (line) url.searchParams.set("line", line);
  }
  url.searchParams.set("task", "current");
  return url;
}

function projectApprovedQuote(approved) {
  const first = approved.firstLine;
  const single = approved.lineCount === 1;
  return {
    id: approved.code, requestId: approved.quoteId, versionId: approved.id, version: approved.version,
    customer: approved.customer, subject: approved.subject, owner: approved.owner, ownerId: approved.ownerId,
    isTask: true, isExample: Boolean(approved.isExample),
    stage: approved.dispatch ? "sent" : "approved", updated: approved.dispatch?.occurredAt ?? approved.approvedAt,
    lastPendingUpdate: approved.approvedAt, issuedAt: approved.dispatch?.occurredAt,
    quantity: single ? first.quantity : null, unit: single ? first.unit : undefined,
    quantityLabel: single ? first.quantity + " " + first.unit : approved.lineCount + " 项明细",
    product: first.name, specification: first.specification, drawing: { file: first.drawing, revision: first.revision },
    unitPrice: single ? first.unitPriceCents / 100 : null, amountCents: approved.amountCents,
    material: approved.material, process: approved.process, validUntil: approved.validUntil,
    nextFollowup: approved.nextFollowup, customerOutcome: approved.customerOutcome, approved,
  };
}

function previewQuoteVersion(quote) {
  const approvedAt = quote.stage === "sent" ? "2026-11-27T11:00:00+08:00" : quote.updated + "+08:00";
  const requestId = "preview-" + quote.id;
  const amountCents = quote.quantity * quote.unitPrice * 100;
  const firstLine = {
    lineId: requestId + "-1", name: quote.product ?? quote.subject, specification: quote.specification,
    quantity: quote.quantity, unit: "件", unitPriceCents: quote.unitPrice * 100, amountCents,
    drawing: quote.drawing?.file ?? "", revision: quote.drawing?.revision ?? "", fileId: null
  };
  const dispatch = quote.stage === "sent"
    ? { occurredAt: quote.updated, channel: "wecom", recipient: "企业微信模拟会话" } : null;
  const nextFollowup = dispatch ? {
    id: requestId + "-followup", lineId: null, outcome: "received", note: "确认客户对本版报价的反馈。",
    nextAt: salesDayFormat.format(Date.now()) + "T23:59:00+08:00", recordedAt: "2026-12-09T15:00:00+08:00"
  } : null;
  const detail = {
    id: requestId + "-" + quote.version, quoteId: requestId, number: Number(quote.version.slice(1)),
    code: quote.id, version: quote.version, customer: quote.customer, subject: quote.subject,
    owner: quote.owner, ownerId: quote.ownerId, amountCents, validUntil: null,
    material: quote.material ?? "", process: quote.process ?? "",
    approvedAt, approvedBy: "销售主管", approvalRef: "DEMO-" + quote.id, firstLine, lineCount: 1,
    dispatch, nextFollowup, lines: [firstLine], followups: nextFollowup ? [nextFollowup] : []
  };
  const preview = window.WorkbenchArcScope.restoreQuoteSimulation?.(detail) ?? detail;
  return { ...projectApprovedQuote(preview), isExample: true, previewRecord: detail };
}

function salesQuoteAmount(quote) {
  if (quote.amountCents !== undefined) return quote.amountCents / 100;
  return quote.unitPrice === null || quote.quantity === null ? null : quote.unitPrice * quote.quantity;
}

function selectionLines(quote) {
  return quote.intake?.kind === "quote" && (quote.selection?.review || ["selection", "costing"].includes(quote.stage))
    ? quote.selection?.lines ?? quote.intake.lines : null;
}

function firstOpenLine(lines) {
  return lines?.find(line => line.status !== "submitted") ?? lines?.[0];
}

function exampleRequestId(code) {
  return "f5e21d49-9249-4b4a-a90e-" + code.slice(1).padStart(12, "0");
}

function mountSalesWorkbench(page, salesperson, formatAmount, onDraftCreated, onQuoteChanged, intakeOptions) {
  const supervisor = Boolean(intakeOptions.supervisor);
  const feedback = window.WorkbenchArcScope?.workspaceMotion;
  const canUseSales = intakeOptions.canUseSales !== false;
  let salesScope = supervisor ? "all" : "mine";
  const ownsQuote = quote => Boolean(quote) &&
    (quote.selection?.ownerId ?? quote.intake?.ownerId ?? quote.ownerId ?? intakeOptions.ownerId) === intakeOptions.ownerId;
  const inScope = quote => salesScope === "all" || ownsQuote(quote);
  const stages = {
    selection: {
      label: "待选型", taskTitle: "报价选型", group: "mine", tone: "amber",
      processor: salesperson, amountLabel: "对客报价",
      next: "核对原图、柜体规格和选配，确认后提交核算。"
    },
    costing: {
      label: "待核算", taskTitle: "报价核算", group: "internal", tone: "blue",
      processor: salesperson, amountLabel: "拟报价（含税）",
      next: "在「报价」页签提交核算，计算报价。"
    },
    approval: {
      label: "待批准", taskTitle: "报价审批进度", group: "internal", tone: "blue",
      processor: "批准岗", amountLabel: "拟报价（含税）",
      next: "批准岗核对本版报价、规格和图纸，批准后进入待发出。"
    },
    revision: {
      label: "待修改", group: "mine", tone: "amber", amountLabel: "拟报价（含税）"
    },
    approved: {
      label: "已批准待发出", taskTitle: "报价发出登记", group: "mine", tone: "green",
      processor: salesperson, amountLabel: "对客报价（含税）",
      next: "核对批准版与原图，发送后在原报价登记发出。"
    },
    sent: {
      label: "已发出", taskTitle: "报价发出记录", group: "followup", tone: "green",
      processor: salesperson, amountLabel: "对客报价（含税）",
      next: "报价已登记发出，跟进客户反馈。"
    }
  };

  const trackedQuote = { ...approvedQuoteExample, isTask: true };
  const quotes = canUseSales && !intakeOptions.office ? [
    {
      id: "S00041", customer: "栖岚集成", subject: "AE-202 园区配电柜询价", stage: "selection",
      product: "AE-202 双门柜", version: null, quantity: 4, unitPrice: null, specification: "1000 × 300 × 801 mm，待核对",
      drawing: { file: "AE-202-A0.pdf", revision: "A0" }, updated: "2026-12-03T09:18:00"
    },
    {
      id: "S00042", customer: "砚屿机电", subject: "AE-202 设备控制柜配套", stage: "approval",
      product: "AE-202 双门柜", version: "V1", quantity: 6, unitPrice: 4780, specification: "1000 × 350 × 850 mm",
      drawing: { file: "AE-202-A0.pdf", revision: "A0" }, updated: "2026-12-03T10:16:00"
    },
    trackedQuote,
    {
      id: "S00039", customer: "临湾成套", subject: "机架钣金件", stage: "sent",
      version: "V1", quantity: 32, unitPrice: 2700, specification: "M-240 · 2.0 mm",
      material: "Q235B 碳钢", process: "激光切割、折弯、喷粉",
      updated: "2026-11-27T15:30:00+08:00", validUntil: "2026-12-04T18:00:00+08:00"
    },
    {
      id: "S00040", customer: "森浦工控", subject: "变频器散热罩", stage: "sent",
      version: "V1", quantity: 40, unitPrice: 2800, specification: "VF-180 · 1.5 mm",
      material: "5052 铝板", process: "冲孔、折弯、阳极氧化",
      updated: "2026-11-28T16:10:00+08:00", validUntil: "2026-12-05T18:00:00+08:00"
    }
  ] : [];
  for (const example of quotes) {
    example.isExample = true;
    example.owner = "林予安";
    example.ownerId = "lin";
  }
  if (canUseSales && intakeOptions.allowQuoteSimulation) {
    for (const code of ["S00043", "S00039"]) {
      const index = quotes.findIndex(quote => quote.id === code);
      quotes[index] = previewQuoteVersion(quotes[index]);
    }
  }
  const deletedDrafts = new Set();
  let published = [];
  let publishedRun = 0;
  let publishedSignature = "";
  let quoteServiceUnavailable = !canUseSales;

  function workingQuotes() {
    return quotes.filter(quote => !quote.selection?.hasOfficialVersion && !published.some(version =>
      quote.isExample ? version.id === quote.id : version.requestId === quote.intake?.requestId && quote.stage !== "selection"
    ));
  }

  function currentQuotes() {
    const latest = new Map();
    for (const version of published) {
      const existing = latest.get(version.requestId);
      if (!existing || version.approved.number > existing.approved.number) latest.set(version.requestId, version);
    }
    return [...latest.values(), ...workingQuotes()];
  }

  function currentSentQuotes() {
    return workbenchRecords([...published, ...workingQuotes()])
      .filter(quote => quote.stage === "sent" && salesQuoteAmount(quote) !== null)
      .sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated))
      .map(quote => ({ ...quote, issuedAt: quote.updated }));
  }

  const search = page.querySelector("#sales-search");
  const ownerFilter = page.querySelector("#sales-owner");
  const period = page.querySelector("#sales-period");
  const exportButton = page.querySelector("#sales-export");
  const filters = [
    { value: "all", label: "全部" },
    { value: "draft", label: "草稿" },
    { value: "approval", label: "待审批" },
    { value: "revision", label: stages.revision.label },
    { value: "sent", label: "已发送" },
    { value: "pending", label: "待反馈" },
    { value: "lost", label: "失标" },
    { value: "mine", label: "需我处理", routeOnly: true },
    { value: "internal", label: "等待内部处理", routeOnly: true },
    { value: "followup", label: "客户跟进", routeOnly: true },
  ];
  const isSalesFilter = value => filters.some(option => option.value === value && !option.disabled);
  const renderFilters = window.WorkbenchArcScope?.mount(page.querySelector("#sales-filters"), filterQuotes, {
    label: "报价状态筛选", controls: "sales-rows", fullWidth: false, variant: "workbench",
  });
  const rows = page.querySelector("#sales-rows");
  const count = page.querySelector("#sales-count");
  const queueTitle = page.querySelector("#sales-queue-title");
  const gridTable = rows.closest("table");
  const gridScroll = gridTable.closest(".queue-table-scroll");
  const gridPageSize = page.querySelector("#quote-grid-page-size");
  const gridPrevious = page.querySelector("#quote-grid-previous");
  const gridNext = page.querySelector("#quote-grid-next");
  const gridPageInput = page.querySelector("#quote-grid-page");
  const gridPageTotal = page.querySelector("#quote-grid-page-total");
  const selectPage = page.querySelector("#quote-grid-select-page");
  const pickedCount = page.querySelector("#quote-grid-picked");
  const filterCount = page.querySelector("#quote-grid-filter-count");
  const clearFilters = page.querySelector("#quote-grid-clear-filters");
  const gridMenus = [...page.querySelectorAll(".quote-grid-menu")];
  const gridColumns = [...gridTable.querySelectorAll("col[data-quote-column]")].map(col => {
    const key = col.dataset.quoteColumn;
    const head = gridTable.tHead.querySelector('[data-quote-column="' + key + '"]');
    return { key, col, head, initialWidth: parseInt(col.style.width, 10),
      resize: head.querySelector(".quote-grid-resize"),
      mark: head.querySelector(".quote-grid-sort-mark"),
      visible: page.querySelector('[data-quote-visible="' + key + '"]') };
  });
  const gridCurrency = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
  const gridQuantity = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 6 });
  const gridDateTime = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const gridCollator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
  const sentRangePanel = page.querySelector("#sales-sent-range");
  const sentRangeText = page.querySelector("#sales-sent-range-text");
  const empty = page.querySelector("#sales-empty");
  const announcement = page.querySelector("#sales-list-status");
  const rowTemplate = page.querySelector("#sales-row-template").content;
  const quoteSheetTemplate = page.querySelector("#sales-quote-sheet-template").content;
  const workspaceTemplate = page.querySelector("#sales-workspace-template").content;
  const recordPage = document.getElementById("sales-record");
  const recordBody = recordPage.querySelector("#sales-record-body");
  new ResizeObserver(() => {
    recordPage.style.setProperty("--sales-record-scrollbar", (recordBody.offsetWidth - recordBody.clientWidth) + "px");
  }).observe(recordBody);
  const recordContent = recordPage.querySelector("#sales-record-content");
  const recordCode = recordPage.querySelector("#sales-record-code");
  const recordLine = recordPage.querySelector("#sales-record-line");
  const recordLineSeparator = recordPage.querySelector("[data-record-line]");
  const previewBackLink = document.createElement("a");
  previewBackLink.title = "报价详情";
  const outputBar = recordPage.querySelector("#sales-output-bar");
  const outputGenerate = recordPage.querySelector("#sales-output-generate");
  const outputPrintMenu = recordPage.querySelector("#sales-output-print-menu");
  const outputReview = recordPage.querySelector("#sales-output-review");
  const outputReviewButton = outputReview.querySelector("button");
  const approveQuote = recordPage.querySelector("#sales-review-approve");
  const returnQuote = recordPage.querySelector("#sales-review-return");
  const approvalDialog = recordPage.querySelector("#sales-approval-dialog");
  let approvalAction;
  let approvalPending = false;
  const outputSaveReview = recordPage.querySelector("#sales-output-save-review");
  const outputProgress = recordPage.querySelector("#sales-output-progress");
  const outputStage = outputProgress.closest(".sales-output-stage") ?? outputProgress;
  const outputState = recordPage.querySelector("#sales-output-state");
  const outputDispatch = recordPage.querySelector("#sales-output-dispatch");
  const outputFeedback = recordPage.querySelector("#sales-output-feedback");
  const outputContract = recordPage.querySelector("#sales-output-contract");
  const outputOrder = recordPage.querySelector("#sales-output-order");
  const outputNavigation = [...recordPage.querySelectorAll("[data-output-nav]")];
  const outputMenus = [...recordPage.querySelectorAll(".sales-output-menu")];
  const outputRelated = recordPage.querySelector("#sales-output-related-dialog");
  const outputDelete = recordPage.querySelector("#sales-output-delete");
  const deleteDialog = recordPage.querySelector("#sales-output-delete-dialog");
  const deleteCancel = deleteDialog.querySelector("#sales-output-delete-cancel");
  const deleteConfirm = deleteDialog.querySelector("#sales-output-delete-confirm");
  const deleteStatus = deleteDialog.querySelector("#sales-output-delete-status");
  const outputRefresh = recordPage.querySelector("#sales-output-refresh");
  const outputMessage = recordPage.querySelector("#sales-output-message");
  const selectionItems = [...recordPage.querySelectorAll("[data-selection-action]")];
  const outputDocument = recordPage.querySelector("#sales-output-document");
  const outputBack = recordPage.querySelector("#sales-output-back");
  const outputSend = recordPage.querySelector("#sales-output-send");
  const outputSave = recordPage.querySelector("#sales-output-save");
  const outputSaveStatus = recordPage.querySelector("#sales-output-save-status");
  const outputPrint = recordPage.querySelector("#sales-output-print");
  const outputExport = recordPage.querySelector("#sales-output-export");
  const outputNatureDialog = recordPage.querySelector("#sales-output-nature");
  const outputNatureForm = outputNatureDialog?.querySelector("form");
  const outputNatureMessage = outputNatureDialog?.querySelector("#sales-output-nature-message");
  const outputNatureConfirm = outputNatureDialog?.querySelector("#sales-output-nature-confirm");
  const outputNatureCancel = outputNatureDialog?.querySelector("#sales-output-nature-cancel");
  const outputTitle = recordPage.querySelector("#sales-output-title");
  const outputMeta = recordPage.querySelector("#sales-output-meta");
  const outputLines = recordPage.querySelector("#sales-output-lines");
  const outputTotal = recordPage.querySelector("#sales-output-total");
  const outputAudit = recordPage.querySelector("#sales-output-audit");
  const auditFactorFormat = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const documentSheet = createQuoteSheet();
  let activeRecordKey = null;
  let activeReviewStatus;
  let reviewControls;
  let selectionControls;
  let quoteFlowControls;
  let disposeRecord;
  let outputQuote = null;
  let deleteTarget = null;
  let deletingDraft = false;
  let outputPrecheck;
  let outputError = "";
  let outputScrollTop = 0;
  let outputSheet;
  let outputEditors = [];
  let outputNatureAction;
  let savingOutput = false;
  let exportingOutput = false;
  let recordPath = { code: "", label: "" };
  let disposeDrawing;
  const stagedPreviewByQuote = new Map();
  let recordsLoaded = !canUseSales;
  let restoreFailed = false;
  let filter = "all";
  let sentRange = null;
  let selected;
  let visibleQuotes = [];
  let gridSelection = new Set();
  let gridPage = 1;
  let gridSort = null;
  let gridQuery = "";
  let checkedFileLocation;
  let quoteLedger;
  let ledgerMode = "active";
  let managedQuotes = [];
  let teamQuotes = [];
  let teamVersions = [];
  let lastLedgerRoute = "";
  const ledgerEnabled = Boolean(intakeOptions.office && canUseSales && typeof mountQuoteLedger === "function");

  function useLocalQuoteService(noticeHost) {
    if (location.protocol !== "file:" || checkedFileLocation === location.href) return;
    const source = new URL(location.href);
    if (source.searchParams.has("layout")) return;
    checkedFileLocation = source.href;
    const local = new URL("http://127.0.0.1:53252/project-workbench.html");
    local.search = source.search;
    local.hash = source.hash;

    // Probe a public page before navigating. Quote data is fetched only from the app's own origin.
    fetch(local, { method: "HEAD", mode: "no-cors", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(2500) })
      .then(() => {
        if (location.href === source.href) location.replace(local.href);
      })
      .catch(() => {
        if (location.href !== source.href) return;
        if (noticeHost.querySelector("[data-local-quote-service-notice]")) return;
        const note = document.createElement("p");
        note.className = "sales-sent-range";
        note.dataset.localQuoteServiceNotice = "";
        note.textContent = "当前显示文件预览。启动本地服务后即可查看实时报价。";
        const link = document.createElement("a");
        link.href = local.href;
        link.textContent = "打开本地报价";
        note.append(" ", link);
        noticeHost.prepend(note);
      });
  }

  function feedbackFor(quote) {
    if (quote.stage !== "sent" || !quote.versionId) return { label: "—" };
    if (quote.customerOutcome) return { label: salesFeedbackLabels[quote.customerOutcome],
      tone: quote.customerOutcome === "won" ? "teal" : "amber" };
    const followup = quote.nextFollowup;
    if (!followup) return { label: "待反馈", tone: "amber" };
    return { label: salesFeedbackLabels[followup.outcome] ?? "已记录反馈", tone: "blue" };
  }

  function matchesFilter(quote, scope) {
    if (scope === "all") return true;
    if (scope === "draft") return quote.stage === "selection";
    if (scope === "approval") return quote.stage === "approval";
    if (scope === "revision") return quote.stage === "revision";
    if (scope === "sent") return quote.stage === "sent";
    if (scope === "lost") return quote.customerOutcome === "lost";
    if (scope === "pending") return quote.stage === "sent" && Boolean(quote.versionId) && !quote.nextFollowup;
    return stages[quote.stage].group === scope;
  }

  function listFields(quote, showSentDate = false) {
    const timestamp = showSentDate ? quote.updated : quote.intake?.createdAt ?? quote.approved?.approvedAt ?? quote.updated;
    const when = new Date(timestamp);
    return {
      id: quote.id, customer: quote.customer, subject: quote.subject, version: quote.version ?? "草稿",
      date: !Number.isFinite(when.valueOf()) ? "" : showSentDate
        ? issuedQuoteDateFormat.format(when).replaceAll("/", "-") : salesDayFormat.format(when),
      stageNote: quote.stage === "selection" ? stages.selection.label : "",
      feedback: feedbackFor(quote).label, owner: quote.owner ?? salesperson,
      amount: salesQuoteAmount(quote) === null ? "—" : formatAmount(salesQuoteAmount(quote)),
      timestamp
    };
  }

  function listStage(quote) {
    if (quote.stage === "selection") return { label: "草稿", tone: "gray" };
    if (quote.stage === "approval") return { label: "待审批", tone: "violet" };
    if (quote.stage === "approved") return { label: quote.approved?.approvalRequired === false ? "已定稿待发出" : stages.approved.label, tone: "teal" };
    if (quote.stage === "sent") return { label: "已发送报价单", tone: "teal" };
    return stages[quote.stage];
  }

  function renderStatistics() {
    const now = Date.now();
    const today = salesDayFormat.format(now);
    const from = period.value === "week" ? salesDayFormat.format(now - 6 * 86_400_000)
      : period.value === "month" ? today.slice(0, 7) + "-01" : "";
    const sent = currentSentQuotes().filter(quote => {
      if (!inScope(quote)) return false;
      const day = salesDayFormat.format(new Date(quote.issuedAt));
      return day >= from && day <= today;
    }).length;
    page.querySelector("#sales-conversion-base").textContent = recordsLoaded && !quoteServiceUnavailable ? "已发出 " + sent + " 份" : "订单待接入";
  }

  function exportList(exported = checkedQuotes().length ? checkedQuotes() : visibleQuotes) {
    const escapeCell = value => '"' + String(value ?? "").replace(/^(?=\s*[=+@-])/u, "'").replaceAll('"', '""') + '"';
    const headers = ["报价编号", "版本", "客户", "项目", sentRange ? "发出时间" : "报价日期", "报价阶段", "客户反馈", "报价金额", "负责人"];
    const data = exported.map(quote => {
      const fields = listFields(quote, Boolean(sentRange));
      return [fields.id, fields.version, fields.customer, fields.subject, fields.date, listStage(quote).label,
        fields.feedback === "—" ? "" : fields.feedback, salesQuoteAmount(quote), fields.owner];
    });
    const url = URL.createObjectURL(new Blob(["\uFEFF" + [headers, ...data].map(row => row.map(escapeCell).join(",")).join("\r\n")],
      { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "报价列表-" + salesDayFormat.format(Date.now()) + ".csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function quoteGridFields(quote) {
    const detail = quote.approved ?? quote.selection ?? quote.ledgerCard ?? quote.intake;
    const price = salesQuoteAmount(quote);
    const sent = quote.approved?.submittedAt ?? quote.selection?.review?.submittedAt ?? quote.ledgerCard?.submittedAt;
    return {
      customer: quote.customer ?? "", alias: detail?.customerAlias ?? "", subject: quote.subject ?? "",
      assignee: "", cost: null, cabinetQuantity: detail?.cabinetQuantity ?? null, calculator: "",
      price: Number.isFinite(price) ? price : null,
      submitted: sent && Number.isFinite(Date.parse(sent)) ? sent : "",
    };
  }

  function quoteGridKey(quote) {
    return JSON.stringify([quote.requestId ?? quote.intake?.requestId ?? quote.id, quote.versionId ?? null]);
  }

  function makeRow(quote) {
    const row = rowTemplate.firstElementChild.cloneNode(true);
    row.dataset.quote = quote.id;
    row.dataset.quoteGridKey = quoteGridKey(quote);
    const requestId = quote.requestId ?? quote.intake?.requestId;
    if (requestId) row.dataset.requestId = requestId;
    if (quote.versionId) row.dataset.version = quote.version;

    const fields = quoteGridFields(quote);
    fillQueueFields(row, {
      ...fields,
      cost: fields.cost === null ? "" : gridCurrency.format(fields.cost),
      cabinetQuantity: fields.cabinetQuantity === null ? "" : gridQuantity.format(fields.cabinetQuantity),
      price: fields.price === null ? "" : gridCurrency.format(fields.price),
      submitted: fields.submitted ? gridDateTime.format(new Date(fields.submitted)) : "",
    });
    const link = row.querySelector(".queue-row-trigger");
    link.href = quoteLedger && (ledgerMode !== "active" || quote.teamRead)
      ? ledgerQuoteUrl(quote).href : salesRecordUrl(quote).href;
    link.setAttribute("aria-label", "查看 " + quote.id + (fields.subject ? "，" + fields.subject : ""));
    link.title = [fields.subject, quote.id, quote.version].filter(Boolean).join(" · ");
    row.querySelector("[data-quote-check]").setAttribute("aria-label", "勾选 " + quote.id);
    for (const cell of row.querySelectorAll("td[data-field]")) {
      if (cell.textContent) cell.title = cell.textContent;
    }
    const owner = quote.ownerId || quote.intake?.ownerId;
    if (owner) row.querySelector('[data-field="owner"]')?.insertAdjacentHTML("afterbegin",
      window.NodoPortrait?.(owner,fields.owner,22)||"");
    return row;
  }

  function sizeQuoteGrid() {
    const width = gridColumns.reduce((total, column) =>
      total + (column.visible.checked ? parseInt(column.col.style.width, 10) : 0), 42);
    gridTable.style.setProperty("--quote-grid-min", width + "px");
  }

  function showQuoteColumns() {
    for (const column of gridColumns) {
      for (const cell of gridTable.querySelectorAll('[data-quote-column="' + column.key + '"]')) {
        cell.hidden = !column.visible.checked;
      }
    }
    sizeQuoteGrid();
  }

  function setQuoteColumnWidth(column, width) {
    const next = Math.min(520, Math.max(64, Math.round(width)));
    column.col.style.width = next + "px";
    column.resize.setAttribute("aria-valuenow", String(next));
    sizeQuoteGrid();
  }

  function paintQuoteChecks() {
    let picked = 0;
    for (const row of rows.children) {
      const checked = gridSelection.has(row.dataset.quoteGridKey);
      row.querySelector("[data-quote-check]").checked = checked;
      row.toggleAttribute("data-quote-checked", checked);
      picked += Number(checked);
    }
    selectPage.disabled = !rows.childElementCount;
    selectPage.checked = picked > 0 && picked === rows.childElementCount;
    selectPage.indeterminate = picked > 0 && picked < rows.childElementCount;
    pickedCount.hidden = !gridSelection.size;
    pickedCount.textContent = "已选 " + gridSelection.size + " 条";
    exportButton.textContent = gridSelection.size ? "导出所选" : "导出列表";
    quoteLedger?.update(ledgerMode, gridSelection.size);
  }

  function renderQuoteGrid(visible, reveal, restorePage) {
    const perPage = Number(gridPageSize.value);
    const pages = Math.max(1, Math.ceil(visible.length / perPage));
    const requested = reveal ? Math.floor(visible.indexOf(reveal) / perPage) + 1 : restorePage ?? gridPage;
    gridPage = Math.min(pages, Math.max(1, requested));
    const offset = (gridPage - 1) * perPage;
    rows.replaceChildren(...visible.slice(offset, offset + perPage).map(makeRow));
    count.textContent = recordsLoaded ? "共 " + visible.length + " 条报价" : "正在读取报价…";
    gridPageInput.value = gridPage;
    gridPageTotal.textContent = "/ " + pages;
    gridPrevious.disabled = gridPage <= 1;
    gridNext.disabled = gridPage >= pages;

    const selectedFilters = Number(filter !== "all") + Number(Boolean(ownerFilter.value));
    filterCount.hidden = !selectedFilters;
    clearFilters.hidden = !selectedFilters;
    filterCount.textContent = selectedFilters;
    for (const column of gridColumns) {
      const direction = gridSort?.key === column.key ? gridSort.direction : "none";
      column.head.setAttribute("aria-sort", direction);
      column.mark.textContent = direction === "ascending" ? "↑" : direction === "descending" ? "↓" : "";
    }
    showQuoteColumns();
    paintQuoteChecks();
  }

  function moveQuoteGridPage(next, duration) {
    if (!Number.isSafeInteger(next)) {
      gridPageInput.value = gridPage;
      return;
    }
    const previous = gridPage;
    gridPage = next;
    gridScroll.scrollTop = 0;
    renderQueue();
    if (duration || previous !== gridPage) feedback?.change(empty.hidden ? rows : empty, duration ?? 120);
  }

  function sortQuoteGrid(visible) {
    if (!gridSort) return;
    const { key, direction } = gridSort;
    const values = new Map(visible.map(quote => [quote, quoteGridFields(quote)[key]]));
    visible.sort((left, right) => {
      const a = values.get(left), b = values.get(right);
      const emptyA = a === null || a === "", emptyB = b === null || b === "";
      if (emptyA || emptyB) return Number(emptyA) - Number(emptyB);
      const order = key === "submitted" ? Date.parse(a) - Date.parse(b)
        : typeof a === "number" ? a - b : gridCollator.compare(a, b);
      return direction === "ascending" ? order : -order;
    });
  }

  for (const menu of gridMenus) {
    menu.addEventListener("toggle", () => {
      if (menu.open) for (const other of gridMenus) if (other !== menu) other.open = false;
    });
  }
  document.addEventListener("click", event => {
    for (const menu of gridMenus) if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  page.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    const menu = gridMenus.find(item => item.open && item.contains(event.target));
    if (menu) {
      event.preventDefault();
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });

  for (const column of gridColumns) {
    column.visible.addEventListener("change", showQuoteColumns);
    column.head.querySelector(".quote-grid-sort").addEventListener("click", () => {
      gridSort = { key: column.key, direction: gridSort?.key === column.key && gridSort.direction === "ascending" ? "descending" : "ascending" };
      moveQuoteGridPage(1, 100);
    });
    column.resize.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      setQuoteColumnWidth(column, parseInt(column.col.style.width, 10) + (event.key === "ArrowLeft" ? -10 : 10));
    });
    column.resize.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX, width = parseInt(column.col.style.width, 10);
      column.resize.setPointerCapture(event.pointerId);
      column.resize.toggleAttribute("data-dragging", true);
      gridTable.toggleAttribute("data-resizing", true);
      const drag = next => setQuoteColumnWidth(column, width + next.clientX - startX);
      column.resize.addEventListener("pointermove", drag);
      column.resize.addEventListener("lostpointercapture", () => {
        column.resize.removeEventListener("pointermove", drag);
        column.resize.removeAttribute("data-dragging");
        gridTable.removeAttribute("data-resizing");
      }, { once: true });
    });
  }
  page.querySelector("#quote-grid-reset-columns").addEventListener("click", () => {
    for (const column of gridColumns) {
      column.visible.checked = true;
      column.col.style.width = column.initialWidth + "px";
      column.resize.setAttribute("aria-valuenow", String(column.initialWidth));
    }
    showQuoteColumns();
  });
  clearFilters.addEventListener("click", () => {
    ownerFilter.value = "";
    filter = "all";
    moveQuoteGridPage(1, 100);
    clearFilters.closest("details").querySelector("summary").focus();
  });
  gridPageSize.addEventListener("change", () => moveQuoteGridPage(1, 120));
  gridPrevious.addEventListener("click", () => moveQuoteGridPage(gridPage - 1));
  gridNext.addEventListener("click", () => moveQuoteGridPage(gridPage + 1));
  function commitQuotePage() {
    const value = gridPageInput.value.trim();
    moveQuoteGridPage(/^\d+$/.test(value) ? Number(value) : gridPage);
  }
  gridPageInput.addEventListener("change", commitQuotePage);
  gridPageInput.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitQuotePage();
    }
  });
  selectPage.addEventListener("change", () => {
    for (const row of rows.children) {
      if (selectPage.checked) gridSelection.add(row.dataset.quoteGridKey);
      else gridSelection.delete(row.dataset.quoteGridKey);
    }
    paintQuoteChecks();
  });
  rows.addEventListener("change", event => {
    if (!event.target.matches("[data-quote-check]")) return;
    const key = event.target.closest("tr").dataset.quoteGridKey;
    if (event.target.checked) gridSelection.add(key);
    else gridSelection.delete(key);
    paintQuoteChecks();
  });

  function quoteFields(quote) {
    const stage = stages[quote.stage];
    const amount = salesQuoteAmount(quote);
    return {
      customer: quote.customer, subject: quote.subject, version: quote.version ?? "草稿",
      drawing: quote.drawing?.file ?? "未上传原图",
      specification: quote.specification, product: quote.product || "待选型",
      amountLabel: stage.amountLabel,
      amount: amount === null ? "待核算" : formatAmount(amount),
      unitPrice: quote.unitPrice === null ? (amount === null ? "待核算" : "见报价明细") : formatAmount(quote.unitPrice)
    };
  }

  function appendIntakeContext(panel, record) {
    if (record.customerId) {
      const masterLink = document.createElement("a");
      masterLink.href = workspaceDestination({ role:"sales", view:"customers", customer:record.customerId });
      masterLink.textContent = "查看客户档案";
      panel.append(masterLink);
    }
    const context = document.createElement("p");
    const customerContact = record.customerSnapshot?.contact;
    context.textContent = [customerContact && "本单联系人 " + [customerContact.name, customerContact.phone].filter(Boolean).join(" · "),
      record.originInquiryId && "来源询价 " + record.originInquiryId, record.project && "关联项目 " + record.project.id + " · " + record.project.name,
      record.source && "来源 " + record.source, record.due && "期望交期 " + record.due].filter(Boolean).join("　/　");
    if (context.textContent) panel.append(context);
  }

  function addIntakeDetails(panel, record) {
    panel.hidden = !record;
    panel.replaceChildren();
    if (!record) return;
    const title = document.createElement("h3");
    title.textContent = "需求明细与原图";
    panel.append(title);
    appendIntakeContext(panel, record);
    const list = document.createElement("ul");
    for (const line of record.lines) {
      const row = document.createElement("li");
      const name = document.createElement("strong");
      name.textContent = String(line.number).padStart(2, "0") + "　" + line.name + "　·　" + line.quantity + " " + line.unit;
      row.append(name);
      const specs = [line.material, line.thickness && line.thickness + " mm", line.requirements,
        line.revision && "图版 " + line.revision].filter(Boolean);
      if (specs.length) {
        const note = document.createElement("small");
        note.textContent = specs.join(" · ");
        row.append(note);
      }
      for (const file of line.files) {
        const download = document.createElement("button");
        download.type = "button";
        download.textContent = "下载 " + file.name;
        download.addEventListener("click", () => {
          const link = document.createElement("a");
          link.href = file.remoteFileId ? window.WorkbenchArcScope.selectionFileUrl(file.remoteFileId) : URL.createObjectURL(file);
          link.download = file.name;
          link.click();
          if (!file.remoteFileId) setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        });
        row.append(download);
      }
      list.append(row);
    }
    panel.append(list);
  }

  function selectQuote(quote) {
    selected = quote;
    for (const row of rows.children) {
      setQueueRowSelection(row, row.dataset.quote === quote?.id
        && row.dataset.requestId === (quote?.requestId ?? quote?.intake?.requestId)
        && row.dataset.version === (quote?.versionId ? quote.version : undefined));
    }
  }

  function checkedQuotes() {
    return visibleQuotes.filter(quote => gridSelection.has(quoteGridKey(quote)));
  }

  function ledgerQuoteId(quote) {
    return quote.requestId ?? quote.intake?.requestId;
  }

  function ledgerQuoteUrl(quote) {
    const url = new URL("?role=sales", location.href);
    url.searchParams.set("scope", salesScope);
    if (filter !== "all") url.searchParams.set("queue", filter);
    if (ledgerMode !== "active") url.searchParams.set("quoteView", ledgerMode);
    url.searchParams.set("ledgerQuote", ledgerQuoteId(quote));
    return url;
  }

  function ledgerProjection(card, teamRead = false) {
    if (card.approved) return { ...projectApprovedQuote(card.approved), teamRead, ledgerCard: card };
    return { id: card.code, requestId: card.id ?? card.key, customer: card.customer, subject: card.subject,
      owner: card.owner, ownerId: card.ownerId, stage: card.stage, version: card.version,
      updated: card.updated ?? card.createdAt, unitPrice: null, amountCents: card.amountCents ?? undefined,
      teamRead, ledgerCard: card };
  }

  function acceptTeamQuotes(team) {
    const scope = team.quotes.filter(record => record.ownerId !== intakeOptions.ownerId);
    const reviews = new Map(team.reviews.map(item => [item.id, item]));
    const publishedIds = new Set(team.versions.map(version => version.quoteId));
    teamQuotes = scope.filter(record => !publishedIds.has(record.key)).map(record => {
      const review = reviews.get(record.key);
      return ledgerProjection({ ...record, id: record.key, amountCents: review?.amountCents,
        version: review?.version, submittedAt: review?.submittedAt,
        updated: review?.submittedAt ?? review?.returnedAt ?? record.createdAt,
        stage: review?.status ?? (record.stage === "待核算" ? "costing" : "selection") }, true);
    });
    teamVersions = team.versions.filter(version => version.ownerId !== intakeOptions.ownerId)
      .map(version => ({ ...projectApprovedQuote(version), teamRead: true }));
  }

  function quoteGridSource(range = null, includePast = false) {
    if (ledgerMode !== "active") return managedQuotes.filter(quote => quote.ledgerCard.state === ledgerMode);
    const hide = new Set(managedQuotes.map(ledgerQuoteId));
    const own = range ? currentSentQuotes() : includePast ? [...published, ...workingQuotes()] : currentQuotes();
    const versions = new Map();
    for (const quote of teamVersions) {
      if (!versions.has(quote.requestId) || quote.approved.number > versions.get(quote.requestId).approved.number) {
        versions.set(quote.requestId, quote);
      }
    }
    const others = salesScope === "all" ? [...(range || includePast ? teamVersions : versions.values()), ...teamQuotes] : [];
    return [...own, ...others].filter(quote => !hide.has(ledgerQuoteId(quote)) && (!range || quote.stage === "sent"));
  }

  function applyLedgerMode(next) {
    if (next === ledgerMode) return;
    ledgerMode = next;
    const url = new URL(location.href);
    if (next === "active") url.searchParams.delete("quoteView");
    else url.searchParams.set("quoteView", next);
    url.searchParams.delete("ledgerQuote");
    url.searchParams.set("queue", "all");
    history.replaceState(history.state, "", url);
    filter = "all";
    search.value = "";
    ownerFilter.value = "";
    sentRange = null;
    renderQueue();
    intakeOptions.onListModeChanged?.(url.searchParams);
  }

  function renderQueue(preferred = selected, { reveal = false, restorePage } = {}) {
    const focused = rows.contains(document.activeElement) && document.activeElement;
    const focusedHref = focused?.href;
    const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const range = filter === "followup" ? sentRange : null;
    const source = quoteGridSource(range, filter === "followup");
    const owner = ownerFilter.value;
    const availableOwners = [...new Set(quoteGridSource(null, true).filter(inScope).map(quote => quote.owner ?? quote.intake?.owner ?? salesperson))]
      .sort((a, b) => a.localeCompare(b, "zh-CN"));
    if (availableOwners.join() !== [...ownerFilter.options].slice(1).map(option => option.value).join()) {
      ownerFilter.replaceChildren(new Option("全部负责人", ""), ...availableOwners.map(name => new Option(name, name)));
      if (availableOwners.includes(owner)) ownerFilter.value = owner;
    }
    const visible = source.filter(quote => {
      if (!inScope(quote)) return false;
      if (!matchesFilter(quote, filter)) return false;
      if (ledgerEnabled && ledgerMode === "active" && salesScope === "all" && filter === "approval" && ownsQuote(quote)) return false;
      if (ownerFilter.value && ownerFilter.value !== (quote.owner ?? quote.intake?.owner ?? salesperson)) return false;
      if (range) {
        const issuedAt = Date.parse(quote.updated);
        if (!(issuedAt >= range.start && issuedAt < range.end)) return false;
      }
      const searchable = [quote.customer, quoteGridFields(quote).alias, quote.subject, quote.id, quote.version,
        stages[quote.stage].label, quote.product].join(" ").toLowerCase();
      return terms.every(term => searchable.includes(term));
    });
    visible.sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated) || a.id.localeCompare(b.id));
    sortQuoteGrid(visible);
    visibleQuotes = visible;
    const approvalView = ledgerEnabled && salesScope === "all" && filter === "approval";
    const tableTitle = ledgerMode === "trash" ? "回收站" : ledgerMode === "archived" ? "数据归档"
      : approvalView ? "待我审批" : range ? "已发出报价" : salesScope === "all" ? "全部报价" : "我的报价";
    queueTitle.textContent = tableTitle;
    page.querySelector("#sales-title").textContent = ledgerMode !== "active" || approvalView ? tableTitle : "报价管理";
    page.querySelector("#sales-create-quote").hidden = ledgerMode !== "active";
    const query = JSON.stringify([ledgerMode, salesScope, filter, ownerFilter.value, terms, range?.from, range?.through]);
    if (query !== gridQuery) {
      gridQuery = query;
      gridPage = 1;
      gridSelection.clear();
      gridScroll.scrollTop = 0;
    } else if (gridSelection.size) {
      const allowed = new Set(visible.map(quoteGridKey));
      for (const key of gridSelection) if (!allowed.has(key)) gridSelection.delete(key);
    }
    const choice = preferred && visible.find(quote => quoteGridKey(quote) === quoteGridKey(preferred));
    renderQuoteGrid(visible, reveal ? choice : null, restorePage);
    sentRangePanel.hidden = !range;
    if (range) sentRangeText.textContent = "发出时间 · " +
      (range.from === range.through ? range.from : range.from + " 至 " + range.through);
    empty.hidden = visible.length > 0;
    feedback?.loading(gridScroll, !recordsLoaded && !visible.length, empty.hidden ? rows : empty);
    const inactiveEmpty = ledgerMode === "trash" ? "回收站中没有匹配的草稿" : "归档中没有匹配的报价";
    empty.textContent = !canUseSales ? "当前账号无权查看销售报价" : !recordsLoaded ? "正在读取报价…"
      : ledgerMode !== "active" ? inactiveEmpty : range
      ? (terms.length === 0 ? "这段时间暂无已发出报价" : "这段时间没有匹配的报价")
      : (filter === "followup" && terms.length === 0 ? "暂无客户跟进待办" : "没有匹配的报价");
    if (renderFilters) {
      const quotes = quoteGridSource();
      renderFilters(filter, filters.filter(option => !option.routeOnly || option.value === filter)
        .map(({ routeOnly, ...option }) => {
          const counted = option.value === "followup" ? quoteGridSource(null, true) : quotes;
          return { ...option, count: option.disabled ? "—" : counted.filter(quote => inScope(quote)
            && matchesFilter(quote, option.value)
            && !(ledgerEnabled && ledgerMode === "active" && salesScope === "all" && option.value === "approval" && ownsQuote(quote))).length };
        }));
    }
    exportButton.disabled = !visible.length;
    renderStatistics();
    selectQuote(choice);
    if (ledgerEnabled && recordsLoaded) openLedgerRoute();
    if (focusedHref) {
      const link = [...rows.querySelectorAll(".queue-row-trigger")].find(item => item.href === focusedHref);
      (link ?? search).focus({ preventScroll: true });
    }
  }

  function filterQuotes(next) {
    if (next === filter || !isSalesFilter(next)) return;
    filter = next;
    renderQueue();
    feedback?.change(empty.hidden ? rows : empty, 100);
  }

  search.addEventListener("input", () => renderQueue());
  ownerFilter.addEventListener("change", () => {
    renderQueue();
    feedback?.change(empty.hidden ? rows : empty, 100);
  });
  period.addEventListener("change", renderStatistics);
  exportButton.addEventListener("click", () => quoteLedger ? quoteLedger.exportQuotes() : exportList());
  function findQuote(id, requestId, version = null) {
    if (version) {
      const matches = item => item.id === id && item.version === version && (!requestId || item.requestId === requestId);
      return published.find(matches) ?? workingQuotes().find(item =>
        item.previewRecord && matches(item) && (supervisor || ownsQuote(item)));
    }
    return currentQuotes().find(item => requestId ? (item.requestId ?? item.intake?.requestId) === requestId : item.id === id);
  }
  function findDraft(id, requestId) {
    return quotes.find(item => requestId ? item.intake?.requestId === requestId : item.id === id);
  }

  bindQueueRows(rows);
  rows.addEventListener("click", event => {
    if (!quoteLedger || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const row = event.target.closest(".queue-row-trigger")?.closest("tr");
    const quote = row && visibleQuotes.find(item => quoteGridKey(item) === row.dataset.quoteGridKey);
    if (!quote || !ledgerQuoteId(quote) || !(quote.selection || quote.versionId || quote.ledgerCard)) return;
    event.preventDefault();
    quoteLedger.showQuote(quote);
  });

  function openLedgerRoute() {
    if (page.hidden || !quoteLedger) return;
    const id = new URLSearchParams(location.search).get("ledgerQuote");
    if (!id) { lastLedgerRoute = ""; return; }
    if (lastLedgerRoute === location.href) return;
    const requested = visibleQuotes.find(quote => ledgerQuoteId(quote) === id);
    if (!requested) return;
    lastLedgerRoute = location.href;
    quoteLedger.showQuote(requested);
  }

  function createQuoteSheet() {
    const element = quoteSheetTemplate.firstElementChild.cloneNode(true);
    const message = element.querySelector("[data-sales-dispatch-status]");

    function render(quote) {
      const stage = stages[quote.stage];
      const fields = quoteFields(quote);
      if (quote.drawing?.revision) fields.drawing += " · 图版 " + quote.drawing.revision;
      fillQueueFields(element, { ...fields, id: quote.id, stageLabel: stage.label,
        quantityTitle: quote.intake ? "需求数量" : "柜体数量", quantity: quote.quantityLabel ?? (quote.quantity === null ? "—" : quote.quantity + " 台") });
      addIntakeDetails(element.querySelector("[data-intake-summary]"), quote.intake);
      for (const field of ["product", "specification", "drawing"]) {
        const value = element.querySelector('[data-field="' + field + '"]');
        value.parentElement.hidden = Boolean(quote.intake);
        if (quote.intake) value.textContent = "";
      }
      const isInquiry = quote.intake?.kind === "inquiry";
      element.querySelector('[data-field="id"]').previousElementSibling.textContent = isInquiry ? "询价单号" : "报价单号";
      element.querySelector('[data-field="version"]').parentElement.hidden = isInquiry;
      element.querySelector('[data-field="subject"]').previousElementSibling.textContent = quote.intake ? "需求主题" : "商机";
      element.querySelector("[data-sales-record-title]").textContent = isInquiry ? "询价选型" : stage.taskTitle;
      message.textContent = ["approved", "sent"].includes(quote.stage) ? "此报价尚无可核验的服务端批准版本。" : stage.next;
    }

    return { element, render };
  }

  function mountWorkspaceDrawings(element, quote, addProduct) {
    const api = window.WorkbenchArcScope;
    // Example quotes have no intake UUID. Give them a stable identity distinct from saved drafts.
    const drawingKey = quote.intake?.requestId ?? exampleRequestId(quote.id);
    const choose = element.querySelector("[data-workspace-drawing-choose]");
    const addFromPanel = element.querySelector("[data-workspace-config-add]");
    const input = element.querySelector("[data-workspace-drawing-input]");
    const download = element.querySelector("[data-workspace-drawing-download]");
    const replace = element.querySelector("[data-workspace-drawing-replace]");
    const history = element.querySelector("[data-workspace-drawing-history]");
    const select = element.querySelector("[data-workspace-drawing-select]");
    const status = element.querySelector("[data-workspace-drawing-status]");
    const label = element.querySelector("[data-workspace-drawing-label]");
    const empty = element.querySelector("[data-workspace-drawing-empty]");
    const notice = empty.querySelector("[data-field=drawingNotice]");
    const pdf = element.querySelector("[data-workspace-drawing-pdf]");
    const drawingView = empty.parentElement;
    const image = element.querySelector("[data-workspace-drawing-image]");
    const types = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
    let drawings = [];
    let replacement;
    let objectUrl;
    let preview;
    let disposePdf;
    let disposeImage;
    let disposed = false;

    function showHistory(files) {
      if (!history) return;
      history.hidden = files.length === 0;
      history.querySelector("ul").replaceChildren(...[...files].reverse().map(file => {
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.href = api.selectionFileUrl(file.id);
        link.download = file.name;
        link.textContent = [file.name, file.revisionLabel].filter(Boolean).join(" · ");
        item.append(link);
        return item;
      }));
    }

    function showPdf(file) {
      pdf.hidden = false;
      drawingView.hidden = true;
      disposePdf = api.mountDraftDrawingPreview(pdf, file, notice.textContent);
    }

    function report(message, error = false) {
      status.textContent = message;
      status.toggleAttribute("data-error", error);
    }

    function clearPreview() {
      preview?.abort();
      disposePdf?.();
      disposePdf = undefined;
      disposeImage?.();
      disposeImage = undefined;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = undefined;
      pdf.hidden = true;
      drawingView.hidden = false;
      image.hidden = true;
      image.removeAttribute("src");
    }

    async function showDrawing(file) {
      clearPreview();
      stagedPreviewByQuote.set(drawingKey, file.id);
      label.textContent = file.name;
      download.href = api.selectionFileUrl(file.id);
      download.download = file.name;
      download.hidden = false;
      if (replace) replace.hidden = false;
      const ext = file.name.split(".").pop().toLowerCase();
      if (ext === "pdf") {
        showPdf(file);
        return;
      }
      const load = new AbortController();
      preview = load;
      empty.hidden = false;
      notice.textContent = "正在载入图纸…";
      try {
        const response = await fetch(api.selectionFileUrl(file.id), { signal: load.signal });
        if (!response.ok) throw new Error("图纸读取失败");
        const blob = await response.blob();
        if (load.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob.slice(0, blob.size, types[ext]));
        image.src = objectUrl;
        await image.decode();
        if (load.signal.aborted) return;
        image.hidden = false;
        disposeImage = api.attachDraftImageNavigation(image);
        empty.hidden = true;
      } catch {
        if (!load.signal.aborted) notice.textContent = "图纸已保存，暂时无法预览。";
      }
    }

    function setDrawings(files, selected = files.at(-1)?.id) {
      drawings = files;
      select.replaceChildren(...files.map(file => new Option(file.name, file.id)));
      select.hidden = files.length < 2;
      if (selected) {
        select.value = selected;
        void showDrawing(files.find(file => file.id === selected));
      } else {
        download.hidden = true;
        download.removeAttribute("href");
        if (replace) replace.hidden = true;
      }
    }

    if (quote.intake && !quote.intake.lines.length) showPdf();
    choose.disabled = true;
    void api.draftQuoteDrawings(drawingKey).then(files => {
      if (!disposed) setDrawings(files);
    }).catch(() => {
      if (!disposed) report("暂时无法读取已上传的图纸。", true);
    }).finally(() => { if (!disposed) choose.disabled = false; });
    void api.draftDrawingHistory(drawingKey).then(files => { if (!disposed) showHistory(files); }).catch(() => {});
    select.addEventListener("change", () => void showDrawing(drawings.find(file => file.id === select.value)));
    choose.addEventListener("click", () => { replacement = undefined; input.click(); });
    replace?.addEventListener("click", () => {
      replacement = drawings.find(file => file.id === select.value);
      if (replacement) input.click();
    });
    input.addEventListener("change", async () => {
      const file = input.files[0];
      const previous = replacement;
      replacement = undefined;
      input.value = "";
      if (!file || choose.disabled) return;
      choose.disabled = addProduct.disabled = true;
      if (replace) replace.disabled = true;
      if (addFromPanel) addFromPanel.disabled = true;
      report(previous ? "正在替换图纸…" : "正在上传图纸…");
      try {
        const result = await (previous ? api.replaceDraftDrawing(drawingKey, previous, file) : api.uploadDraftQuoteDrawing(drawingKey, file));
        if (!disposed) {
          setDrawings(result.files, result.uploaded);
          if (result.previousDrawings) showHistory(result.previousDrawings);
          report(previous ? "已替换图纸，旧版可从版本记录下载。" :
            quote.intake ? "图纸已保存。添加产品后可在图纸窗口关联。" : "图纸已保存到当前报价。");
        }
      } catch (error) {
        if (!disposed) report(error.message || "图纸上传失败，请重试。", true);
      } finally {
        if (!disposed) {
          choose.disabled = addProduct.disabled = false;
          if (replace) replace.disabled = false;
          if (addFromPanel) addFromPanel.disabled = false;
        }
      }
    });
    return () => {
      disposed = true;
      clearPreview();
    };
  }

  function showLegacyWorkspace(quote, openAccessoryInitially) {
    const api = window.WorkbenchArcScope;
    const element = workspaceTemplate.firstElementChild.cloneNode(true);
    const panels = [...element.querySelectorAll("[role=tabpanel]")];
    const tabs = [...element.querySelectorAll("[role=tab]")];
    const base = quoteFields(quote);
    const emptyDraft = quote.intake?.kind === "quote" && quote.intake.lines.length === 0;
    const dimensions = quote.specification?.match(/(\d+(?:\.\d+)?)\s*×\s*(\d+(?:\.\d+)?)\s*×\s*(\d+(?:\.\d+)?)\s*mm/i);
    const model = quote.product?.match(/\bAE-(101|202)\b/)?.[1];
    const editableExample = quote.isExample && quote.stage === "selection" && Boolean(model);
    const calculation = element.querySelector("[data-legacy-calculation]");
    if (calculation) calculation.hidden = !emptyDraft && !editableExample;
    const initialSelection = {
      kind: model ? "cabinet" : "", model: model ? "AE-" + model : "",
      width: dimensions?.[1] ?? "", depth: dimensions?.[2] ?? "", height: dimensions?.[3] ?? "",
      quantity: String(quote.quantity ?? 1), unit: quote.unit ?? "台",
      material: quote.material ?? "", thickness: "", finish: "", color: "", frontDoor: "", rearDoor: "",
      drawingNo: "", baseHeight: "", structure: "", requirements: "", evidence: {}, extras: [],
    };
    const amount = salesQuoteAmount(quote);
    const fields = { ...base, lineCount: emptyDraft ? "0 项" : "1 项", owner: quote.owner ?? salesperson, stageLabel: stages[quote.stage].label,
      quantity: quote.quantityLabel ?? (quote.quantity === null ? "—" : quote.quantity + " " + (quote.unit ?? "台")),
      drawing: base.drawing + (quote.drawing?.revision ? " · 图版 " + quote.drawing.revision : ""),
      drawingNotice: quote.drawing?.file ? "当前记录只有图纸名称，文件待接入。" : "暂无图纸",
      series: model ? "AE（历史产品）" : "—", configQuantity: quote.quantity ?? "—",
      width: dimensions?.[1] ?? "—", depth: dimensions?.[2] ?? "—", height: dimensions?.[3] ?? "—",
      configMaterial: quote.material || "—",
      thickness: quote.specification?.match(/·\s*(\d+(?:\.\d+)?)\s*mm/i)?.[1] ?? "—",
      configColor: quote.color || "—", configFrontDoor: "—", configRearDoor: "—",
      finish: quote.process?.split("、").find(step => /^(喷粉|喷塑|喷漆)$/.test(step)) ?? "—",
      quoteTotal: amount === null ? "—" : formatAmount(amount) };
    fillQueueFields(element, fields);
    element.querySelector("[data-workspace-config-empty]").hidden = !emptyDraft;
    if (emptyDraft) element.querySelector("[data-workspace-config-readout]").hidden = true;
    element.querySelector("[data-workspace-product]").hidden = emptyDraft;
    const addProduct = element.querySelector("[data-workspace-add-product]");
    addProduct.hidden = !emptyDraft && !editableExample;
    const addFromPanel = element.querySelector("[data-workspace-config-add]");
    const productRail = element.querySelector(".sales-workspace-products");
    let productEntry;
    let disposeConfig;
    const originalKey = "ab81ab67-1462-451f-a81d-" + quote.id.slice(1).padStart(12, "0");
    const openSavedQuote = (doc, lineKey, picker) => {
      const saved = acceptSelection(doc);
      renderQueue(saved);
      onQuoteChanged();
      onDraftCreated(saved.id, doc.id, "quote", lineKey, picker);
      try { localStorage.setItem(selectionSignal, crypto.randomUUID()); }
      catch { /* Other tabs can refresh from the service. */ }
    };
    if (emptyDraft || editableExample) {
      const host = productRail.querySelector("[data-workspace-product-entry]") ?? productRail.appendChild(document.createElement("div"));
      productEntry = api.mountQuoteProductEntry(host, async product => {
        if (addProduct.disabled) throw new Error("请等待当前图纸上传完成。");
        const doc = await (emptyDraft ? api.openSelection({
          id: quote.id, customer: quote.customer, subject: quote.intake.project?.name || product.name,
          intake: { ...quote.intake, drawingAssignments: [],
            lines: [{ ...product, number: 1, revision: "", files: [] }],
          },
        }) : prepareExample(initialSelection));
        const saved = doc.lines.some(item => item.key === product.key) ? doc : await api.appendQuoteProduct(doc.id, product);
        openSavedQuote(saved, product.key);
      });
    }
    function prepareExample(configuration) {
      const requestId = exampleRequestId(quote.id);
      return api.openSelection({
        id: quote.id, customer: quote.customer, subject: quote.subject,
        intake: {
          requestId, kind: "quote", companyId: intakeOptions.companyId, ownerId: intakeOptions.ownerId,
          owner: salesperson, company: intakeOptions.company, customer: quote.customer,
          createdAt: quote.updated, source: "", project: null, due: "",
          lines: [{
            key: originalKey, number: 1, name: quote.product, quantity: String(quote.quantity), unit: initialSelection.unit,
            material: initialSelection.material, thickness: initialSelection.thickness, requirements: "",
            revision: quote.drawing?.revision ?? "", files: [], selectionFields: configuration,
          }],
        },
      });
    }
    if (editableExample) {
      element.querySelector("[data-workspace-config-readout]").hidden = true;
      async function saveConfiguration(configuration, picker) {
        const doc = await prepareExample(configuration);
        const saved = doc.lines.find(line => line.key === originalKey);
        if (!saved || (!openAccessoryInitially && Object.entries(configuration).some(([field, value]) =>
          typeof value === "string" && (saved.fields[field] ?? "") !== value.trim()))) {
          throw new Error("这张报价已有选型记录，请刷新后继续编辑。");
        }
        openSavedQuote(doc, originalKey, picker);
      }
      const accessoryHref = location.protocol === "file:" ? new URL("/project-workbench.html", "http://127.0.0.1:53252") : null;
      if (accessoryHref) {
        accessoryHref.search = salesRecordUrl(quote).search;
        accessoryHref.searchParams.set("picker", "accessory");
      }
      disposeConfig = api.mountInlineQuoteSelection(element.querySelector("[data-workspace-config-editor]"), initialSelection, {
        onSave: configuration => saveConfiguration(configuration),
        onAddAccessory: configuration => saveConfiguration(configuration, "accessory"),
        accessoryHref: accessoryHref?.href,
        openAccessoryInitially: openAccessoryInitially && !accessoryHref,
      });
    }
    addProduct.addEventListener("click", () => productEntry?.open(addProduct));
    addFromPanel?.addEventListener("click", () => productEntry?.open(addFromPanel));

    const quoteKey = quote.discountScope ?? quote.intake?.requestId ?? "example-" + quote.id;
    const productType = api.productDiscountType(initialSelection);
    const disposeDiscounts = api.mountQuoteProductDiscounts(element.querySelector("[data-workspace-discounts]"), {
      quoteKey, selectedKey: originalKey,
      lines: emptyDraft ? [] : [{ key: originalKey, name: quote.product, fields: initialSelection }],
    });
    const details = window.WorkbenchArcScope.mountQuoteDetailTabs(element.querySelector("[data-workspace-line-details]"), {
      lines: emptyDraft ? [] : [{
        id: quote.id, name: quote.product || quote.subject, specification: quote.specification,
        material: initialSelection.material || quote.material,
        unit: quote.unit ?? "台", quantity: quote.quantity ?? undefined,
        type: productType?.label,
        unitPrice: quote.unitPrice ?? undefined, amount: amount ?? undefined,
      }],
      total: amount ?? undefined, formatAmount,
    });
    const disposeCoefficients = window.WorkbenchArcScope.mountQuoteCoefficients(
      element.querySelector("[data-workspace-coefficients]"), quoteKey
    );
    disposeRecord = () => {
      productEntry?.dispose();
      disposeConfig?.();
      disposeDiscounts();
      disposeCoefficients();
      details.dispose();
    };
    disposeDrawing = mountWorkspaceDrawings(element, quote, addProduct);

    const selectWorkspaceTab = active => {
      tabs.forEach((tab, index) => {
        const selected = tab === active;
        tab.setAttribute("aria-selected", selected);
        tab.tabIndex = selected ? 0 : -1;
        panels[index].hidden = !selected;
      });
    };
    tabs.forEach(tab => {
      tab.addEventListener("click", () => selectWorkspaceTab(tab));
    });
    bindWorkspaceTabKeys(tabs[0].parentElement);
    recordContent.append(element);
    element.querySelector(".sales-workspace-products h2").focus({ preventScroll: true });
    renderOutputAvailability();
  }

  function rememberDraft(draft) {
    if (deletedDrafts.has(draft.intake.requestId)) return false;
    const existing = quotes.find(item => item.intake?.requestId === draft.intake.requestId);
    if (existing) {
      if (existing.intake.lines.length || !draft.intake.lines.length) return false;
      Object.assign(existing, draft);
      return true;
    }
    quotes.unshift(draft);
    return true;
  }

  function acceptSelection(doc) {
    let quote = quotes.find(item => item.intake?.requestId === doc.id);
    const lines = doc.lines.map(line => ({ ...line, revision:line.revisionLabel,
      files:line.files.map(file=>({ ...file, remoteFileId:file.id })) }));
    if (!quote) {
      const example = quotes.find(item => item.isExample && item.stage === "selection" && exampleRequestId(item.id) === doc.id);
      const first = lines[0];
      const sameUnit = lines.every(l=>l.unit===first.unit);
      const quantity = sameUnit ? lines.reduce((n,l)=>n+Number(l.quantity),0) : null;
      quote = { id:doc.code,isTask:true,customer:doc.customer,subject:doc.subject,product:first.name,version:null,unitPrice:null,
        quantity, quantityLabel:sameUnit?quantity+" "+first.unit:lines.length+" 项明细",
        drawing:first.files[0]?{file:first.files[0].name,revision:first.revision}:null, specification:[first.material,first.thickness&&first.thickness+" mm"].filter(Boolean).join(" · ") || "待确认",
        intake:{ ...doc,requestId:doc.id,kind:"quote" }, stage:"selection",updated:doc.createdAt };
      if (example) {
        Object.assign(example, quote, { isExample: false, discountScope: "example-" + example.id });
        quote = example;
      } else {
        rememberDraft(quote);
      }
    }
    if (quote.id !== doc.code && quote.intake.key) {
      void window.WorkbenchArcScope.rememberQuoteCode(quote.intake, doc.code).catch(() => {});
    }
    quote.id = doc.code;
    quote.customer = doc.customer;
    if (!quote.intake.lines.length && lines.length) {
      quote.subject = doc.subject;
      quote.product = lines[0].name;
    }
    if (doc.customerId) Object.assign(quote.intake, { customer:doc.customer, customerId:doc.customerId,
      contactId:doc.contactId, customerSnapshot:doc.customerSnapshot });
    quote.intake.lines = lines;
    quote.owner = doc.owner;
    quote.ownerId = doc.ownerId;
    quote.selection = doc;
    quote.version = doc.review?.version ?? null;
    quote.amountCents = doc.review?.totalCents ?? undefined;
    quote.stage = doc.review?.status ?? (doc.lines.every(l=>l.status==="submitted") ? "costing" : "selection");
    quote.updated = doc.lines.reduce((time,l)=>Date.parse(l.updated)>Date.parse(time)?l.updated:time,doc.createdAt);
    if (doc.review) {
      quote.version = doc.review.version;
      quote.amountCents = doc.review.totalCents ?? undefined;
      quote.updated = [doc.review.submittedAt, doc.review.returnedAt].reduce((time, stamp) =>
        Date.parse(stamp) > Date.parse(time) ? stamp : time, quote.updated);
      quote.isExample = ["本地演示", "本地退回示例"].includes(doc.source);
    }
    return quote;
  }
  const draftSignal = "brand-nodo.intake.changed";
  const intake = canUseSales ? window.WorkbenchArcScope.mountQuoteIntake(page.ownerDocument.getElementById("quote-intake-root"), {
    company: intakeOptions.company, companyId: intakeOptions.companyId,
    owner: salesperson, ownerId: intakeOptions.ownerId,
    getInquiries: () => quotes.filter(item => item.intake?.kind === "inquiry"),
    getProjects: intakeOptions.getProjects,
    onCreated(draft, selection) {
      rememberDraft(draft);
      const created = selection ? acceptSelection(selection) : draft;
      search.value = "";
      ownerFilter.value = "";
      filter = "all";
      renderQueue(created);
      onQuoteChanged();
      onDraftCreated(created.id, created.intake.requestId, created.intake.kind);
      try { localStorage.setItem(draftSignal, draft.intake.requestId); }
      catch { /* The IndexedDB transaction already committed. */ }
    }
  }) : null;

  const selectionSignal = "brand-nodo.selection.changed";
  let restoreRun = 0;
  let orderRun = 0;
  let orderSourceState = canUseSales ? "loading" : "restricted";

  async function refreshOrders() {
    if (!canUseSales) return false;
    const run = ++orderRun;
    try {
      const { orders } = await window.WorkbenchArcScope.listSalesOrders();
      if (run !== orderRun) return false;
      workbenchData.salesOrders = orders;
      orderSourceState = orders === null ? "unconnected" : "ready";
    } catch {
      if (run !== orderRun) return false;
      orderSourceState = "unavailable";
    }
    renderStatistics();
    if (outputQuote) renderOutputAvailability();
    intakeOptions.onOrdersChanged?.();
    return orderSourceState !== "unavailable";
  }

  async function readPublished() {
    if (!canUseSales) return false;
    const run = ++publishedRun;
    try {
      const versions = await window.WorkbenchArcScope.listQuoteVersions();
      if (run !== publishedRun) return false;
      const signature = JSON.stringify(versions);
      const changed = quoteServiceUnavailable || signature !== publishedSignature;
      quoteServiceUnavailable = false;
      if (changed) {
        publishedSignature = signature;
        published = versions.map(projectApprovedQuote);
      }
      return changed;
    } catch {
      if (run !== publishedRun || quoteServiceUnavailable) return false;
      quoteServiceUnavailable = true;
      return true;
    }
  }

  function publishChange(detail) {
    const { lines, followups, ...summary } = detail;
    ++publishedRun;
    publishedSignature = "";
    quoteServiceUnavailable = false;
    const changed = projectApprovedQuote(summary);
    published = published.map(quote => quote.versionId === changed.versionId ? changed :
      quote.requestId === changed.requestId ? { ...quote, customerOutcome: changed.customerOutcome,
        approved: { ...quote.approved, customerOutcome: changed.customerOutcome,
          customerOutcomeNote: changed.approved.customerOutcomeNote, firstFeedbackAt: changed.approved.firstFeedbackAt } } : quote);
    renderQueue();
    if (activeRecordKey === changed.versionId) {
      setRecordPath(changed.id, changed.version + " · " + listStage(changed).label);
      showOutputActions(changed);
    }
    onQuoteChanged();
  }

  async function restoreDrafts() {
    if (!intake) return false;
    const run = ++restoreRun;
    const [local, shared, releases, deleted, orders, managed, team] = await Promise.allSettled([
      intake.load(), window.WorkbenchArcScope.selectionQuotes(), readPublished(),
      window.WorkbenchArcScope.deletedQuoteDrafts(), refreshOrders(),
      ledgerEnabled && quoteWorkspaceJson(ledgerEndpoint, { query: { scope: supervisor ? "all" : "mine" } }),
      ledgerEnabled && supervisor && quoteWorkspaceJson("/api/workspace/supervisor")
    ]);
    if (run !== restoreRun) return;
    let added = releases.status === "fulfilled" && releases.value;
    if (deleted.status === "fulfilled") {
      deletedDrafts.clear();
      for (const id of deleted.value) deletedDrafts.add(id);
      for (let i = quotes.length - 1; i >= 0; i--) {
        if (!deletedDrafts.has(draftDeletionId(quotes[i]))) continue;
        quotes.splice(i, 1);
        added = true;
      }
    }
    if (local.status === "fulfilled") {
      for (const draft of local.value.reverse()) if (rememberDraft(draft)) added = true;
    } else {
      announcement.textContent = "无法读取此浏览器保存的报价草稿";
    }
    if (shared.status === "fulfilled") {
      for (const doc of shared.value) {
        if (deletedDrafts.has(doc.id)) continue;
        acceptSelection(doc);
        added = true;
      }
    }
    if (managed.status === "fulfilled" && managed.value) {
      managedQuotes = managed.value.records.map(card => ledgerProjection(card, card.ownerId !== intakeOptions.ownerId));
      added = true;
    }
    if (team.status === "fulfilled" && team.value) {
      acceptTeamQuotes(team.value);
      added = true;
    }
    if (managed.status === "rejected" || team.status === "rejected") {
      quoteLedger?.notifyList("部分报价视图暂时无法读取，请点刷新重试。", true);
    }
    restoreFailed = shared.status === "rejected" || local.status === "rejected";
    recordsLoaded = true;
    if (added) {
      renderQueue();
      onQuoteChanged();
    }
    renderStatistics();
    intakeOptions.onRestored();
    renderOutputAvailability();
    return !restoreFailed && !quoteServiceUnavailable && orders.status === "fulfilled" && orders.value
      && managed.status === "fulfilled" && team.status === "fulfilled";
  }

  function setRecordPath(code, label) {
    recordPath = { code, label };
    renderRecordPath();
  }

  function renderRecordPath() {
    const { code, label } = recordPath;
    const preview = !outputDocument.hidden;
    if (preview) {
      previewBackLink.href = location.href;
      previewBackLink.textContent = code;
      previewBackLink.setAttribute("aria-label", code + "，报价详情");
      if (previewBackLink.parentElement !== recordCode) recordCode.replaceChildren(previewBackLink);
    } else {
      recordCode.textContent = code;
    }
    const current = preview ? ["报价单", outputSheet?.version].filter(Boolean).join(" · ") : label;
    recordLine.textContent = current;
    if (current || !code) recordCode.removeAttribute("aria-current");
    else recordCode.setAttribute("aria-current", "page");
    recordLine.hidden = !current;
    recordLineSeparator.hidden = !current;
    recordPage.querySelector("[data-chat-kind=quote]")?.remove();
    const ref = new URLSearchParams(location.search).get("rid");
    if (!preview && ref && JSON.parse(document.getElementById("nodo-account")?.textContent || "{}").messages &&
        currentQuotes().some(q=>q.id===code && !q.isExample && (q.requestId ?? q.intake?.requestId)===ref)) {
      const discuss = document.createElement("button");
      discuss.type = "button";
      discuss.className = "ow-btn";
      discuss.textContent = "发起讨论";
      discuss.dataset.chatKind = "quote";
      discuss.dataset.chatRef = ref;
      recordLine.after(discuss);
    }
    document.title = [current, code, "销售报价", "NODO"].filter(Boolean).join(" · ");
  }

  function linkedSalesOrder(quote) {
    if (!quote?.versionId) return;
    return workbenchData.salesOrders?.find(order => order.sourceQuote?.versionId === quote.versionId);
  }

  function quoteRecordState(quote) {
    if (linkedSalesOrder(quote)) return { step: "order", label: "销售订单" };
    const version = quote?.approved;
    if (version?.contractId) return { step: "contract", label: version.simulation ? "模拟合同已生成" : "合同草稿已生成" };
    if (version?.dispatch) {
      const prefix = version.simulation || quote.previewRecord ? "企业微信模拟 · " : "";
      const failure = version.versionOutcome === "lost";
      return { step: "dispatched", label: prefix + (failure ? "报价失败" : version.versionOutcome === "won"
        ? "客户已确认" : "待客户反馈"), failure };
    }
    if (version) return {
      step: "review", label: "待发出",
      reviewLabel: version.approvalRequired === false ? "已定稿" : "已批准"
    };
    if (quote?.stage === "approval") return { step: "review", label: "待审批" };
    if (quote?.stage === "revision") return { step: "revision", label: "待修改" };
    return { step: quote?.selection?.draftQuoteGenerated ? "quotation" : "draft",
      label: quote?.stage === "costing" ? "待核算" : quote ? "待选型" : "" };
  }

  function editQuoteCustomer(quote) {
    if (!intake || quote !== outputQuote || !ownsQuote(quote)) return;
    intake.editCustomer(quote.intake, quote.id, party => {
      Object.assign(quote.intake, party);
      quote.customer = party.customer;
      if (quote.selection) Object.assign(quote.selection, party, { draftQuoteGenerated:false });
      renderOutputAvailability();
      onQuoteChanged();
      try { localStorage.setItem(draftSignal, quote.intake.requestId); } catch { /* Same-tab view is current. */ }
      const notice = document.createElement("div");
      notice.className = "quote-party-ack";
      notice.setAttribute("role","status");
      notice.textContent = "已同步到客户管理和本单";
      document.body.append(notice);
      setTimeout(() => notice.remove(), 2600);
    });
  }

  function renderOutputAvailability() {
    const approved = Boolean(outputQuote?.versionId && outputQuote.approved.lineCount > 0 &&
      (!outputQuote.previewRecord || intakeOptions.allowQuoteSimulation));
    const draft = !outputQuote?.versionId && outputQuote?.intake?.kind === "quote" &&
      !outputQuote.selection?.review && !outputQuote.selection?.hasOfficialVersion
      ? selectionControls?.draftOutput : undefined;
    const readable = approved || Boolean(draft?.generate);
    const generateReason = readable || !outputQuote ? "" : outputQuote.previewRecord ? "本地演示报价，发出与反馈均为模拟操作。" : draft?.reason
      || (outputQuote.stage === "approval" ? "本版正在审核，批准后可生成正式报价单。"
        : outputQuote.stage === "revision" ? "本版已退回，请修改并重新提交审核。"
        : outputQuote.intake?.kind === "quote" && !outputQuote.intake.lines.length ? "请先添加产品，再提交报价核算。"
        : "当前还没有可生成报价单的整单核算结果或批准版本。");
    const busy = Boolean(outputPrecheck);
    const writable = ownsQuote(outputQuote);
    const canApprove = supervisor && !writable && outputQuote?.selection?.review?.status === "approval";
    if (approveQuote) approveQuote.hidden = returnQuote.hidden = !canApprove;
    outputBar.hidden = !outputQuote;
    outputStage.hidden = outputBar.hidden;
    const deleteReason = draftDeletionReason(outputQuote);
    outputDelete.disabled = Boolean(deleteReason) || deletingDraft;
    outputDelete.parentElement.title = deleteReason || "删除报价草稿";
    recordPage.querySelector("#sales-output-delete-reason").textContent = deleteReason;
    outputGenerate.disabled = !readable || busy || !outputDocument.hidden;
    outputGenerate.title = generateReason || (approved ? "生成已批准的报价单" : "生成未审核的报价单草稿");
    outputPrintMenu.title = outputGenerate.title;
    outputPrintMenu.disabled = outputGenerate.disabled;
    const revising = outputQuote?.stage === "revision";
    outputSaveReview.hidden = !revising || !writable;
    outputSaveReview.disabled = !reviewControls?.save;
    outputReview.hidden = Boolean(supervisor && !writable);
    outputReviewButton.disabled = busy || !writable || (revising ? !reviewControls?.open : !draft?.submit);
    outputReview.title = revising ? reviewControls?.reason ?? "正在读取退回报价。"
      : outputQuote?.stage === "approval" ? "本版已提交，等待销售主管审核。"
        : !outputQuote?.versionId
          ? draft?.submitReason || (draft ? "提交审核" : "正在读取报价。")
          : "当前版本已批准。";
    outputGenerate.textContent = outputPrecheck ? "生成中…" : "生成报价单";
    const { step, label, failure, reviewLabel } = quoteRecordState(outputQuote);
    for (const item of outputProgress.children) {
      if (item.dataset.quoteStep === "review") item.textContent = reviewLabel ?? "审核中";
      if (item.dataset.quoteStep === step) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    }
    if (outputState) {
      outputState.hidden = !label;
      outputState.textContent = label ?? "";
      outputState.toggleAttribute("data-failure", Boolean(failure));
    }
    const metadata = recordPage.querySelector("#sales-output-record-meta");
    metadata.hidden = !outputQuote;
    metadata.textContent = outputQuote ? [outputQuote.version ?? "草稿", outputQuote.owner ?? outputQuote.intake?.owner].filter(Boolean).join(" · ") : "";
    if (writable && outputQuote.intake?.customerId && outputQuote.stage === "selection" &&
        !outputQuote.versionId && !outputQuote.selection?.review && !outputQuote.selection?.hasOfficialVersion &&
        !outputQuote.selection?.lines.some(line => line.status === "submitted" || line.receipt)) {
      const current = outputQuote;
      const action = document.createElement("button");
      action.type = "button";
      action.className = "quote-party-edit";
      action.title = current.customer + " · 编辑客户资料";
      action.textContent = "编辑客户资料";
      action.disabled = busy;
      action.addEventListener("click", () => editQuoteCustomer(current));
      metadata.append(action);
    }
    const order = linkedSalesOrder(outputQuote);
    const version = outputQuote?.approved;
    if (outputDispatch) {
      const reason = version?.dispatch ? "本版报价已发出"
        : !writable ? "仅报价负责人可发出报价"
          : !version ? "报价审核通过后可发出" : "通过企业微信模拟发出";
      outputDispatch.disabled = !quoteFlowControls?.dispatch || busy || Boolean(order) || Boolean(version?.dispatch);
      outputDispatch.parentElement.title = reason;
      if (outputSend) {
        outputSend.disabled = outputDispatch.disabled || !outputSheet?.id;
        outputSend.title = outputSend.disabled ? reason : "发送报价单 · 企业微信模拟";
      }
    }
    if (outputFeedback) {
      outputFeedback.disabled = !quoteFlowControls?.feedback || busy || Boolean(order);
      outputFeedback.parentElement.title = !writable ? "仅报价负责人可登记客户反馈"
        : version?.contractId ? "本版已生成合同" : "记录本版报价的客户反馈";
    }
    const demonstration = outputQuote?.isExample || outputQuote?.previewRecord;
    outputContract.disabled = !quoteFlowControls?.contract || busy;
    outputContract.parentElement.title = !writable ? "仅报价负责人可生成合同"
      : demonstration ? "演示报价不能生成合同"
      : version?.contractId ? "本版已生成合同" : "客户确认本版报价后可生成合同";
    outputOrder.disabled = !order && (!quoteFlowControls?.order || busy);
    outputOrder.textContent = order ? "查看销售订单" : "转为销售订单";
    outputOrder.parentElement.title = order ? "查看已关联的销售订单"
      : !writable ? "仅报价负责人可转单"
      : demonstration ? "演示报价不能转为销售订单"
      : quoteFlowControls?.order ? "核对来源订单信息后转单" : "登记实际发出和客户确认后可转单";
    renderOutputNavigation(busy);
    const inReview = Boolean(outputQuote?.selection?.review);
    for (const item of selectionItems) {
      const key = item.dataset.selectionAction;
      const action = selectionControls?.actions[key];
      item.hidden = !selectionControls || (key === "reload" ? !action : inReview && (!revising || !writable || key === "save"));
      item.disabled = !action;
    }
    const feedback = inReview ? reviewControls?.feedback : selectionControls?.feedback;
    outputMessage.toggleAttribute("data-error", Boolean(outputError || feedback?.error));
    outputMessage.textContent = outputError || (outputPrecheck ? "正在预检整单报价…"
      : [feedback?.text, generateReason].filter(Boolean).join(" "));
  }

  function renderOutputNavigation(busy) {
    const available = currentQuotes().filter(quote => quote.intake?.kind !== "inquiry")
      .sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
    const requestId = outputQuote?.requestId ?? outputQuote?.intake?.requestId;
    const index = available.findIndex(quote => requestId
      ? (quote.requestId ?? quote.intake?.requestId) === requestId
      : quote.id === outputQuote?.id);
    recordPage.querySelector("#sales-output-position").textContent = index < 0 ? "—" : (index + 1) + " / " + available.length;
    const positions = { first: 0, previous: index - 1, next: index + 1, last: available.length - 1 };
    for (const entry of outputNavigation) {
      const target = positions[entry.dataset.outputNav];
      const valid = !busy && index >= 0 && target !== index && Boolean(available[target]);
      if (valid) entry.href = salesRecordUrl(available[target]).href;
      else entry.removeAttribute("href");
      entry.setAttribute("aria-disabled", String(!valid));
    }
  }

  function showOutputActions(quote) {
    outputQuote = quote.intake?.kind === "inquiry" ? null : quote;
    renderOutputAvailability();
  }

  outputReviewButton.addEventListener("click", () => {
    if (!outputDocument.hidden) {
      try {
        if (collectQuoteOutputEdits().length) {
          outputSaveStatus.textContent = "请先保存报价单修改，再提交审核。";
          outputSave.focus();
          return;
        }
      } catch (error) {
        outputSaveStatus.textContent = error.message;
        return;
      }
      returnToQuoteDetails();
    }
    if (outputQuote?.stage === "revision") reviewControls?.open?.(outputReviewButton);
    else selectionControls?.draftOutput?.submit?.(outputReviewButton);
  });
  outputSaveReview.addEventListener("click", () => reviewControls?.save?.());
  outputDispatch?.addEventListener("click", () => {
    if (outputDocument.hidden) void generateOutput("send");
    else sendQuoteOutput();
  });
  outputFeedback?.addEventListener("click", () => quoteFlowControls?.feedback?.());
  outputContract.addEventListener("click", () => quoteFlowControls?.contract?.());
  outputOrder.addEventListener("click", () => {
    const order = linkedSalesOrder(outputQuote);
    if (order) location.assign(workspaceDestination({ project: order.id }));
    else quoteFlowControls?.order?.();
  });

  if (approvalDialog) {
    const form = approvalDialog.querySelector("form");
    const reason = form.elements.namedItem("reason");
    const summary = approvalDialog.querySelector("#sales-approval-summary");
    const confirmation = approvalDialog.querySelector("#sales-approval-confirm");
    const cancel = approvalDialog.querySelector("#sales-approval-cancel");
    const error = approvalDialog.querySelector("#sales-approval-error");
    const openApproval = decision => {
      const review = outputQuote?.selection?.review;
      if (!supervisor || ownsQuote(outputQuote) || review?.status !== "approval" || approvalPending) return;
      approvalAction = { id: outputQuote.selection.id, round: review.round, decision };
      const returning = decision === "return";
      approvalDialog.querySelector("#sales-approval-title").textContent = returning ? "退回修改" : "批准报价";
      summary.textContent = outputQuote.id + " · " + review.version + " · " + outputQuote.customer;
      reason.closest("label").hidden = !returning;
      reason.required = returning;
      reason.value = error.textContent = "";
      confirmation.textContent = returning ? "确认退回" : "确认批准";
      confirmation.disabled = returning;
      approvalDialog.showModal();
      (returning ? reason : cancel).focus();
    };
    approveQuote.addEventListener("click", () => openApproval("approve"));
    returnQuote.addEventListener("click", () => openApproval("return"));
    cancel.addEventListener("click", () => { if (!approvalPending) approvalDialog.close(); });
    approvalDialog.addEventListener("cancel", event => { if (approvalPending) event.preventDefault(); });
    reason.addEventListener("input", () => { confirmation.disabled = !reason.value.trim() || approvalPending; });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const action = approvalAction;
      if (!action || approvalPending || (action.decision === "return" && !reason.value.trim())) return;
      approvalPending = confirmation.disabled = cancel.disabled = true;
      error.textContent = "";
      try {
        await window.WorkbenchArcScope.decideQuoteReview(action.id, action.round, action.decision, reason.value.trim());
        approvalDialog.close();
        try { localStorage.setItem(selectionSignal, crypto.randomUUID()); } catch { /* Other tabs can refresh manually. */ }
        await restoreDrafts();
      } catch (failure) {
        error.textContent = failure.message || "审批暂时无法提交，请重试。";
      } finally {
        approvalPending = confirmation.disabled = cancel.disabled = false;
      }
    });
  }

  function draftDeletionId(quote) {
    return quote.intake?.requestId ?? (quote.isExample ? exampleRequestId(quote.id) : null);
  }

  function draftDeletionReason(quote) {
    if (!quote) return "仅未使用的报价草稿可删除。";
    if (!ownsQuote(quote)) return "只能删除自己建立的报价草稿。";
    if (quote.intake?.requestId && (quote.selection?.lines.some(line => line.status === "submitted" || line.receipt)
      || quote.stage === "costing")) return "已有明细提交核算，不能删除整份报价。";
    const id = draftDeletionId(quote);
    if (quote.stage !== "selection" || quote.version || !id || published.some(item => item.requestId === id)) {
      return "仅未使用的报价草稿可删除。";
    }
    return "";
  }

  function reportDeletion(message, error = false) {
    deleteStatus.textContent = message;
    deleteStatus.toggleAttribute("data-error", error);
  }

  function dismissDeleteDialog() {
    deleteTarget = null;
    if (deleteDialog.open) deleteDialog.close();
  }

  outputDelete.addEventListener("click", async () => {
    const quote = outputQuote;
    if (draftDeletionReason(quote) || deletingDraft || deleteDialog.open) return;
    const target = { id: draftDeletionId(quote), code: quote.id };
    deleteTarget = target;
    deleteConfirm.disabled = true;
    deleteConfirm.textContent = intakeOptions.office ? "移入回收站" : "删除草稿";
    deleteCancel.disabled = false;
    deleteDialog.querySelector("#sales-output-delete-code").textContent = target.code;
    const impact = deleteDialog.querySelector("#sales-output-delete-impact");
    impact.textContent = "";
    reportDeletion("正在核对草稿状态…");
    deleteDialog.showModal();
    try {
      const check = await window.WorkbenchArcScope.checkQuoteDraftDeletion(target.id);
      if (deleteTarget !== target) return;
      const displayed = quote.selection?.lines ?? [];
      if (check.lines.length !== displayed.length || check.lines.some(({ key, revision }) =>
        !displayed.some(line => line.key === key && line.revision === revision)
      )) {
        reportDeletion("报价已更新，请刷新后重新确认删除。", true);
        return;
      }
      target.token = check.token;
      target.recoverable = check.recoverable;
      impact.textContent = check.recoverable ? " 将进入回收站，可恢复草稿和原图。" : " 仅保存在本机。删除后无法恢复。";
      deleteConfirm.textContent = check.recoverable ? "移入回收站" : "删除本机草稿";
      deleteConfirm.disabled = false;
      reportDeletion("");
    } catch (error) {
      if (deleteTarget === target) reportDeletion(error.message, true);
    }
  });

  deleteCancel.addEventListener("click", dismissDeleteDialog);
  deleteDialog.addEventListener("cancel", event => {
    event.preventDefault();
    if (!deletingDraft) dismissDeleteDialog();
  });
  deleteConfirm.addEventListener("click", async () => {
    const target = deleteTarget;
    if (!target?.token || deletingDraft) return;
    deletingDraft = true;
    deleteCancel.disabled = true;
    deleteConfirm.disabled = true;
    deleteConfirm.textContent = "删除中…";
    reportDeletion("正在删除报价草稿…");
    const api = window.WorkbenchArcScope;
    try {
      await api.deleteQuoteDraft(target.id, target.token);
    } catch (error) {
      if (deleteTarget === target) {
        deleteCancel.disabled = false;
        deleteConfirm.disabled = [403, 409, 410].includes(error.status);
        deleteConfirm.textContent = target.recoverable ? "移入回收站" : "删除本机草稿";
        reportDeletion(error.message, true);
        deleteCancel.focus();
      }
      return;
    } finally {
      deletingDraft = false;
    }

    deletedDrafts.add(target.id);
    const index = quotes.findIndex(quote => draftDeletionId(quote) === target.id);
    if (index >= 0) quotes.splice(index, 1);
    try { localStorage.setItem(selectionSignal, crypto.randomUUID()); }
    catch { /* The service already recorded the deletion. */ }
    const workspace = { ...intakeOptions, owner: salesperson };
    void api.forgetQuoteDraft(workspace, target.id).catch(() => {
      // The server prevents a stale copy from reappearing or being saved again.
    });
    const returnToList = deleteTarget === target;
    dismissDeleteDialog();
    renderQueue();
    onQuoteChanged();
    if (returnToList) intakeOptions.onDeleted();
    if (quoteLedger) void restoreDrafts();
    announcement.textContent = "已删除报价草稿 " + target.code;
  });

  function renderOutputAudit(sheet) {
    if (!outputAudit) return;
    const { headings, rows, incomplete } = window.WorkbenchArcScope.quotePriceAuditTable(sheet);
    const table = outputAudit.querySelector("table");
    const header = table.tHead.rows[0];
    const body = table.tBodies[0];
    outputAudit.querySelector("#sales-output-audit-status").hidden = !incomplete;
    outputAudit.querySelector("#sales-output-audit-edit-hint").hidden =
      !outputEditors.some(({ line }) => sheet.priceAudit?.[line.key]);
    table.style.setProperty("--audit-products", headings.length);
    while (header.cells.length > 1) header.deleteCell(-1);
    for (const name of headings) {
      const title = document.createElement("th");
      title.scope = "col";
      title.textContent = name;
      header.append(title);
    }
    body.replaceChildren();
    for (const { label, kind, component, values } of rows) {
      const row = body.insertRow();
      row.toggleAttribute("data-sale-unit", kind === "sale-unit");
      const title = document.createElement("th");
      title.scope = "row";
      title.textContent = label;
      row.append(title);
      for (let index = 0; index < headings.length; index++) {
        const value = values[index];
        const cell = row.insertCell();
        cell.className = "tabular";
        cell.textContent = value === undefined ? "—"
          : kind === "factor" ? auditFactorFormat.format(value) : formatAmount(value / 100);
        const editor = outputEditors[index];
        if (!editor) continue;
        if (kind === "sale-unit") editor.auditUnit = cell;
        if (kind === "original-unit") editor.auditOriginal = cell;
        if (!component || value === undefined) continue;
        const input = document.createElement("input");
        input.type = "text";
        input.inputMode = "decimal";
        input.className = "sales-output-edit-control";
        input.value = (value / 100).toFixed(2);
        input.setAttribute("aria-label", headings[index] + " " + label + "金额");
        cell.replaceChildren(input);
        editor.components.push({ key: component, input, saved: value, label });
        input.addEventListener("input", () => {
          editor.priceSource = "components";
          updateQuoteOutputPreview();
        });
      }
    }
  }

  function showGeneratedQuote(version, draft, reveal = true) {
    version = { ...version, lines: version.lines.map(line => ({
      ...line, specification: line.specification?.replace(/(?<=\d)\s*mm\s*$/i, ""),
    })) };
    outputSheet = version;
    outputEditors = [];
    if (outputBack) outputBack.hidden = false;
    if (outputSave) outputSave.hidden = !ownsQuote(outputQuote);
    if (outputSaveStatus) outputSaveStatus.textContent = "";
    outputTitle.textContent = "报价单详情 · " + version.version;
    recordPage.querySelector("#sales-output-code").textContent = version.code;
    recordPage.querySelector("#sales-output-customer").textContent = version.customer;
    const dateField = recordPage.querySelector("#sales-output-date");
    if (dateField) {
      const stamp = draft ? (outputQuote.selection?.createdAt ?? outputQuote.intake?.createdAt) : version.approvedAt;
      const date = new Date(stamp ?? "");
      dateField.textContent = Number.isFinite(date.getTime()) ? salesDayFormat.format(date) : "—";
    } else {
      // The archived workbench layouts use the same script with their original sheet.
      outputMeta.textContent = version.code + " · " + version.customer;
      const supplier = recordPage.querySelector("#sales-output-supplier");
      if (supplier) supplier.textContent = intakeOptions.company;
      const validUntil = recordPage.querySelector("#sales-output-valid-until");
      if (validUntil) validUntil.textContent = version.validUntil ? salesDayFormat.format(new Date(version.validUntil)) : "—";
      recordPage.querySelector(".sales-output-total > span").textContent = draft ? "整单报价合计" : "整单含税合计";
    }
    outputTotal.textContent = formatAmount(version.amountCents / 100);
    outputLines.replaceChildren();
    for (const [index, line] of version.lines.entries()) {
      const row = outputLines.insertRow();
      row.insertCell().textContent = index + 1;
      const product = document.createElement("th");
      product.scope = "row";
      product.textContent = line.name;
      row.append(product);
      row.insertCell().textContent = line.specification || "—";
      row.insertCell().textContent = line.quantity;
      row.cells[3].className = "tabular";
      row.insertCell().textContent = line.unit;
      const priceCell = row.insertCell();
      const amountCell = row.insertCell();
      const noteCell = row.insertCell();
      priceCell.className = amountCell.className = "tabular";
      priceCell.textContent = formatAmount(line.unitPriceCents / 100);
      amountCell.textContent = formatAmount(line.amountCents / 100);
      noteCell.textContent = line.note || "—";
      if (draft && outputNatureDialog) {
        const price = document.createElement("input");
        price.type = "text";
        price.inputMode = "decimal";
        price.value = (line.unitPriceCents / 100).toFixed(2);
        price.setAttribute("aria-label", "第 " + (index + 1) + " 项 " + line.name + "折后单价");
        const note = document.createElement("textarea");
        note.rows = 2;
        note.value = line.note ?? "";
        note.setAttribute("aria-label", "第 " + (index + 1) + " 项 " + line.name + "备注");
        const editor = { line, price, note, amountCell, components: [] };
        price.addEventListener("input", () => { editor.priceSource = "unit"; });
        const priceText = mountQuoteOutputEditor(priceCell, price);
        const noteText = mountQuoteOutputEditor(noteCell, note);
        outputEditors.push(Object.assign(editor, { priceText, noteText }));
      }
    }
    renderOutputAudit(version);
    if (!reveal) return;
    outputScrollTop = recordBody.scrollTop;
    recordContent.hidden = true;
    outputDocument.hidden = false;
    renderRecordPath();
    recordBody.scrollTop = 0;
    outputTitle.focus({ preventScroll: true });
  }

  async function generateOutput(action) {
    if (outputGenerate.disabled || !outputQuote) return;
    const quote = outputQuote;
    const draft = !quote.versionId;
    const draftControls = selectionControls?.draftOutput;
    const precheck = new AbortController();
    outputPrecheck = precheck;
    outputError = "";
    recordContent.inert = true;
    renderOutputAvailability();
    try {
      const version = draft ? await draftControls.generate()
        : quote.previewRecord ?? await window.WorkbenchArcScope.readQuoteVersion(quote.versionId, precheck.signal);
      if (outputPrecheck !== precheck) return;
      if ((!draft && version.id !== quote.versionId) || version.quoteId !== (quote.requestId ?? quote.intake?.requestId) || !version.lines?.length) {
        throw new Error("未读取到本报价版本的完整明细。");
      }
      const invalid = version.lines.find(line => !line.name || !line.unit || !Number.isFinite(line.quantity) || line.quantity <= 0
        || !Number.isSafeInteger(line.unitPriceCents) || line.unitPriceCents < 0
        || !Number.isSafeInteger(line.amountCents) || line.amountCents < 0);
      if (invalid) throw new Error((invalid.name || "报价明细") + "的数量、单位或金额待核对。");
      if (version.lines.reduce((total, line) => total + line.amountCents, 0) !== version.amountCents) {
        throw new Error("报价明细金额与整单合计不一致，请核对本版报价。");
      }
      if (draft) await draftControls.markGenerated(version);
      if (outputPrecheck !== precheck) return;
      showGeneratedQuote(version, draft, action !== "send");
      if (action === "print") printQuoteOutput();
      if (action === "send") {
        sendQuoteOutput();
        outputSheet = undefined;
        outputEditors = [];
      }
    } catch (error) {
      if (outputPrecheck === precheck) outputError = error instanceof Error ? error.message : "预检失败，请重试。";
    } finally {
      if (outputPrecheck === precheck) {
        outputPrecheck = undefined;
        recordContent.inert = false;
        renderOutputAvailability();
        if (outputError) outputGenerate.focus();
      }
    }
  }
  outputGenerate.addEventListener("click", () => void generateOutput());
  outputPrintMenu.addEventListener("click", () => void generateOutput("print"));
  for (const item of selectionItems) {
    item.addEventListener("click", () => selectionControls?.actions[item.dataset.selectionAction]?.());
  }
  outputBar.addEventListener("click", event => {
    if (event.target.closest(".sales-output-menu > div button")) {
      const menu = event.target.closest(".sales-output-menu");
      menu.open = false;
      menu.querySelector("summary").focus({ preventScroll: true });
    }
  }, { capture: true });
  for (const menu of outputMenus) {
    menu.addEventListener("toggle", () => {
      if (!menu.open) return;
      for (const other of outputMenus) if (other !== menu) other.open = false;
      const panel = menu.lastElementChild;
      panel.style.translate = "";
      const width = panel.getBoundingClientRect().right - innerWidth + 8;
      if (width > 0) panel.style.translate = -width + "px";
    });
    menu.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      menu.open = false;
      menu.querySelector("summary").focus();
    });
  }
  recordPage.addEventListener("pointerdown", event => {
    if (!event.target.closest(".sales-output-menu")) outputMenus.forEach(menu => { menu.open = false; });
  });
  recordPage.querySelector("#sales-output-related").addEventListener("click", () => {
    if (!outputQuote) return;
    const facts = outputRelated.querySelector("#sales-output-related-facts");
    const intake = outputQuote.intake;
    const contact = intake?.customerSnapshot?.contact;
    const order = linkedSalesOrder(outputQuote);
    const version = outputQuote.approved;
    facts.replaceChildren();
    for (const [name, value] of [["报价单号", outputQuote.id], ["客户", outputQuote.customer],
      ["项目", outputQuote.subject], ["负责人", outputQuote.owner ?? salesperson],
      ["报价版本", outputQuote.version ?? "草稿"], ["合同", version?.contractId], ["销售订单", order?.id ?? "未转单"],
      ["需求来源", intake?.source], ["期望交期", intake?.due],
      ["本单联系人", contact && [contact.name, contact.phone].filter(Boolean).join(" · ")],
      ["来源询价", intake?.originInquiryId], ["关联项目", intake?.project?.name]]) {
      if (!value) continue;
      const row = document.createElement("div");
      const label = document.createElement("dt");
      const detail = document.createElement("dd");
      label.textContent = name;
      detail.textContent = value;
      const href = name === "客户" && intake?.customerId
        ? workspaceDestination({ role:"sales", view:"customers", customer:intake.customerId })
        : name === "合同" && !version?.simulation ? workspaceDestination({ view:"order-contracts", contract:value })
          : name === "销售订单" && order ? workspaceDestination({ project:order.id }) : "";
      if (href) {
        const link = document.createElement("a");
        link.href = href;
        link.textContent = value;
        detail.replaceChildren(link);
      }
      row.append(label, detail);
      facts.append(row);
    }
    outputRelated.showModal();
  });
  recordPage.querySelector("#sales-output-close-related").addEventListener("click", () => outputRelated.close());
  outputRefresh.addEventListener("click", async () => {
    outputRefresh.disabled = true;
    try { await restoreDrafts(); }
    finally { outputRefresh.disabled = false; }
  });

  function returnToQuoteDetails() {
    outputDocument.hidden = true;
    outputSheet = undefined;
    outputEditors = [];
    recordContent.hidden = false;
    renderRecordPath();
    renderOutputAvailability();
    recordBody.scrollTop = outputScrollTop;
    outputGenerate.focus({ preventScroll: true });
  }
  previewBackLink.addEventListener("click", event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    returnToQuoteDetails();
  });
  outputBack?.addEventListener("click", returnToQuoteDetails);
  outputSend?.addEventListener("click", sendQuoteOutput);
  outputPrint.addEventListener("click", printQuoteOutput);
  outputExport?.addEventListener("click", () => {
    if (!outputSheet || savingOutput || exportingOutput) return;
    try {
      if (collectQuoteOutputEdits().length) {
        outputSaveStatus.textContent = "请先保存修改，再导出 Excel。";
        outputSave.focus();
        return;
      }
      if (outputSheet.quoteOutput?.orderNature) void exportQuoteOutput(outputSheet);
      else openOrderNature("export");
    } catch (error) {
      outputSaveStatus.textContent = error.message;
    }
  });
  outputSave?.addEventListener("click", () => openOrderNature("save"));
  outputNatureCancel?.addEventListener("click", () => outputNatureDialog.close());
  outputNatureDialog?.addEventListener("cancel", event => {
    if (savingOutput) event.preventDefault();
  });
  outputNatureForm?.addEventListener("submit", event => {
    event.preventDefault();
    if (!savingOutput) void confirmQuoteOutput();
  });

  function mountQuoteOutputEditor(cell, control) {
    const printValue = document.createElement("span");
    printValue.className = "sales-output-edit-value";
    printValue.textContent = cell.textContent;
    control.className = "sales-output-edit-control";
    cell.replaceChildren(control, printValue);
    control.addEventListener("input", updateQuoteOutputPreview);
    return printValue;
  }

  function updateQuoteOutputPreview() {
    outputSaveStatus.textContent = "";
    try { collectQuoteOutputEdits(); }
    catch { /* Save validates prices after the user finishes editing. */ }
  }

  function readQuotePrice(input, label) {
    const value = input.value.trim();
    if (!/^(?:[0-9]{1,10}(?:\.[0-9]{0,2})?|\.[0-9]{1,2})$/.test(value) || Number(value) > 1_000_000_000) {
      throw new Error(label + "无效，请输入最多两位小数的非负金额。");
    }
    return Math.round(Number(value) * 100);
  }

  function collectQuoteOutputEdits() {
    const edits = [];
    let total = 0;
    for (const editor of outputEditors) {
      const { line, price, note, amountCell } = editor;
      const change = { key: line.key, revision: line.revision };
      const componentPrices = {};
      let componentsChanged = false;
      for (const component of editor.components) {
        const cents = readQuotePrice(component.input, line.name + "的" + component.label + "金额");
        componentsChanged ||= cents !== component.saved;
        if (cents !== component.saved || line.componentPrices?.[component.key] !== undefined) {
          componentPrices[component.key] = cents;
        }
      }
      if (componentsChanged) change.componentPrices = componentPrices;
      const audit = outputSheet.priceAudit?.[line.key];
      const calculated = audit && window.WorkbenchArcScope.quoteComponentPricing(audit, change.componentPrices ?? line.componentPrices);
      if (editor.priceSource === "components") {
        const cents = componentsChanged ? calculated.finalUnitCents : line.unitPriceCents;
        price.value = (cents / 100).toFixed(2);
      }
      const cents = readQuotePrice(price, line.name + "的折后单价");
      const amount = cents === line.unitPriceCents ? line.amountCents : Math.round(cents * line.quantity);
      total += amount;
      amountCell.textContent = formatAmount(amount / 100);
      if (editor.auditUnit) editor.auditUnit.textContent = formatAmount(cents / 100);
      if (calculated && editor.auditOriginal) editor.auditOriginal.textContent = formatAmount(calculated.originalUnitCents / 100);
      if (cents !== line.unitPriceCents || change.componentPrices) change.unitPriceCents = cents;
      if (note.value !== (line.note ?? "")) change.note = note.value;
      if ("unitPriceCents" in change || "note" in change) edits.push(change);
    }
    if (!Number.isSafeInteger(total)) throw new Error("整单报价金额超出可保存范围，请核对单价。");
    if (outputEditors.length) outputTotal.textContent = formatAmount(total / 100);
    return edits;
  }

  function openOrderNature(action) {
    if (!outputSheet || !outputNatureDialog || outputNatureDialog.open || savingOutput) return;
    outputNatureAction = action;
    outputNatureMessage.textContent = "";
    const previous = outputSheet.quoteOutput?.orderNature;
    for (const option of outputNatureForm.elements.orderNature) option.checked = option.value === previous;
    outputNatureConfirm.textContent = { print: "确认并打印", export: "确认并导出" }[action] ?? "保存";
    outputNatureDialog.showModal();
  }

  function printQuoteOutput() {
    if (!outputNatureDialog || outputQuote?.previewRecord) {
      window.print();
      return;
    }
    if (!outputSheet || savingOutput) return;
    try {
      if (collectQuoteOutputEdits().length) {
        outputSaveStatus.textContent = "请先保存修改，再打印报价单。";
        outputSave.focus();
        return;
      }
      if (outputSheet.quoteOutput?.orderNature) window.print();
      else openOrderNature("print");
    } catch (error) {
      outputSaveStatus.textContent = error.message;
    }
  }

  function printableQuoteAttachment() {
    const sheet = outputDocument.querySelector(".sales-output-sheet");
    const stylesheet = document.querySelector("#sales-output-styles, link[href*='workbench-sales.css']")?.sheet;
    const rules = Array.from(stylesheet?.cssRules ?? []);
    const print = rules.find(rule => rule instanceof CSSMediaRule && rule.conditionText === "print");
    if (!sheet || !print) throw new Error("无法读取报价单打印模板，请刷新后重试。");
    const sheetRule = rule => rule instanceof CSSStyleRule &&
      /\.sales-output-(sheet|parties|table|total)\b/.test(rule.selectorText);
    const layout = [...rules.filter(sheetRule), ...Array.from(print.cssRules).filter(sheetRule)]
      .map(rule => rule.cssText).join("\n");
    const paper = rules.find(rule => rule instanceof CSSPageRule && rule.selectorText === "sales-quotation");
    const typography = getComputedStyle(sheet);
    return [
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">',
      '<title>报价单</title><style>',
      ':root { font-family: ' + typography.fontFamily + '; font-size: ' + typography.fontSize +
        '; line-height: ' + typography.lineHeight + '; font-synthesis: none;',
      '--workspace-caption-size: ' + typography.getPropertyValue("--workspace-caption-size") + ';',
      '--row-height: ' + typography.getPropertyValue("--row-height") + '; }',
      '*, *::before, *::after { box-sizing: border-box; }',
      'body { margin: 0; background: white; page: sales-quotation; }',
      '@media screen { body { max-width: 210mm; margin-inline: auto; padding-inline: 11mm; } }',
      'h2, h3, dl, dd { margin: 0; }',
      '.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }',
      '.tabular { font-variant-numeric: tabular-nums; }',
      'table { width: 100%; border-collapse: separate; border-spacing: 0; table-layout: fixed; }',
      'th, td { border-bottom: 1px solid var(--line); }',
      'th { height: 36px; line-height: 16px; font-weight: 500; }',
      'td { height: var(--row-height); vertical-align: middle; }',
      paper?.cssText,
      layout,
      '</style></head><body><main id="sales-record"><div id="sales-output-document">' +
        sheet.outerHTML + '</div></main></body></html>',
    ].join("\n");
  }

  function sendQuoteOutput() {
    const quote = outputQuote;
    const dispatch = quoteFlowControls?.dispatch;
    if (!dispatch || !outputSheet?.id || outputSheet.id !== quote?.versionId ||
      !ownsQuote(quote) || quote.approved.dispatch || linkedSalesOrder(quote)) return;
    try {
      if (dispatch(printableQuoteAttachment()) && !outputDocument.hidden) outputSaveStatus.textContent = "已通过企业微信模拟发出。";
    } catch (error) {
      const message = error instanceof Error ? error.message : "暂时无法发送报价单，请重试。";
      if (outputDocument.hidden) outputError = message;
      else outputSaveStatus.textContent = message;
    }
  }

  function downloadQuoteFile(data, type, filename) {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const download = document.createElement("a");
    download.href = url;
    download.download = filename;
    document.body.append(download);
    download.click();
    download.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  const quoteExcelMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

  async function exportQuoteOutput(sheet) {
    exportingOutput = true;
    outputExport.disabled = true;
    outputSaveStatus.textContent = "正在导出 Excel…";
    const date = recordPage.querySelector("#sales-output-date")?.textContent;
    const snapshot = { ...sheet, date, lines: sheet.lines.map(line => ({ ...line })) };
    try {
      const { buildQuoteExcel, quoteExcelFilename } = await import("./arc-segmented-control/dist/quote-excel.js?v=4");
      if (outputSheet !== sheet) return;
      const data = await buildQuoteExcel(snapshot);
      if (outputSheet !== sheet) return;
      downloadQuoteFile(data, quoteExcelMime, quoteExcelFilename(snapshot));
      outputSaveStatus.textContent = "已生成 Excel 文件。";
    } catch (error) {
      if (outputSheet === sheet) outputSaveStatus.textContent = "无法导出 Excel，请重试。";
      console.error("Quote Excel export failed", error);
    } finally {
      exportingOutput = false;
      outputExport.disabled = false;
    }
  }

  async function confirmQuoteOutput() {
    const sheet = outputSheet;
    if (!sheet) return;
    const printing = outputNatureAction === "print";
    const exporting = outputNatureAction === "export";
    const data = new FormData(outputNatureForm);
    const orderNature = data.get("orderNature");
    savingOutput = true;
    const controls = [outputNatureConfirm, outputNatureCancel];
    controls.forEach(control => { control.disabled = true; });
    outputNatureMessage.textContent = "";
    try {
      const edits = collectQuoteOutputEdits();
      const result = await window.WorkbenchArcScope.saveQuoteOutput(sheet.quoteId, {
        versionId: sheet.id ?? null, revision: sheet.quoteOutput?.revision ?? 0, orderNature, edits,
      });
      if (outputSheet !== sheet) return;
      sheet.quoteOutput = result;
      const changes = new Map(edits.map(edit => [edit.key, edit]));
      for (const editor of outputEditors) {
        const { line, priceText, noteText, components } = editor;
        const edit = changes.get(line.key);
        if (edit?.unitPriceCents !== undefined) {
          if (line.unitPriceCents !== edit.unitPriceCents) line.amountCents = Math.round(edit.unitPriceCents * line.quantity);
          line.unitPriceCents = edit.unitPriceCents;
        }
        if (edit?.componentPrices) {
          line.componentPrices = edit.componentPrices;
          for (const component of components) {
            component.saved = edit.componentPrices[component.key] ?? component.saved;
          }
        }
        editor.priceSource = undefined;
        if (edit?.note !== undefined) line.note = edit.note;
        priceText.textContent = formatAmount(line.unitPriceCents / 100);
        noteText.textContent = line.note || "—";
      }
      if (outputEditors.length) sheet.amountCents = sheet.lines.reduce((sum, line) => sum + line.amountCents, 0);
      if (!sheet.id) selectionControls?.draftOutput?.saved(result);
      outputNatureDialog.close();
      outputSaveStatus.textContent = printing || exporting ? "" : "报价单已保存。";
      if (printing) window.print();
      if (exporting) void exportQuoteOutput(sheet);
    } catch (error) {
      if (outputSheet !== sheet) return;
      if (outputNatureDialog.open) outputNatureMessage.textContent = error instanceof Error ? error.message : "暂时无法保存报价单。";
      else outputSaveStatus.textContent = "暂时无法打开打印窗口，请重试。";
    } finally {
      savingOutput = false;
      controls.forEach(control => { control.disabled = false; });
    }
  }

  function closeRecord() {
    activeRecordKey = null;
    disposeRecord?.();
    disposeRecord = undefined;
    activeReviewStatus = undefined;
    reviewControls = undefined;
    selectionControls = undefined;
    quoteFlowControls = undefined;
    outputPrecheck?.abort();
    outputPrecheck = undefined;
    outputQuote = null;
    outputError = "";
    outputSheet = undefined;
    outputEditors = [];
    if (outputNatureDialog?.open) outputNatureDialog.close();
    if (approvalDialog?.open && !approvalPending) approvalDialog.close();
    disposeDrawing?.();
    disposeDrawing = undefined;
    if (outputRelated.open) outputRelated.close();
    dismissDeleteDialog();
    outputMenus.forEach(menu => { menu.open = false; });
    if (!outputDocument.hidden) {
      outputDocument.hidden = true;
      renderRecordPath();
    }
    outputLines.replaceChildren();
    recordContent.hidden = false;
    recordContent.inert = false;
    recordContent.replaceChildren();
    renderOutputAvailability();
  }

  function openRecord(route) {
    useLocalQuoteService(recordBody);
    const id = route.get("quote");
    const requestId = route.get("rid");
    const version = route.get("version");
    const official = requestId && published.find(item => item.requestId === requestId);
    const draft = route.has("line") && !version ? findDraft(id, requestId) : undefined;
    const quote = draft ? (draft.selection?.hasOfficialVersion ? official : draft) : findQuote(id, requestId, version);
    const lines = quote && selectionLines(quote);
    const line = route.has("line") ? lines?.find(item => item.key === route.get("line"))
      : firstOpenLine(lines);
    if (!quote || (route.has("line") && !line && !quote.versionId)) {
      closeRecord();
      setRecordPath(id, "");
      const message = document.createElement("p");
      message.className = "sales-record-notice";
      message.setAttribute("role", "status");
      message.textContent = !canUseSales ? "当前账号无权查看销售报价"
        : !recordsLoaded ? "正在读取报价…" : !quote && (version ? quoteServiceUnavailable : restoreFailed)
        ? "暂时无法读取这张报价，请恢复连接后刷新。" : quote ? "这张报价中找不到指定明细。"
          : version ? "找不到指定的报价版本。" : "找不到这张报价。";
      recordContent.append(message);
      return;
    }

    if (quote.versionId) {
      if (activeRecordKey === quote.versionId) return;
      closeRecord();
      activeRecordKey = quote.versionId;
      setRecordPath(quote.id, quote.version);
      recordBody.scrollTop = 0;
      showOutputActions(quote);
      const focusFollowup = location.hash === "#customer-followup";
      disposeRecord = window.WorkbenchArcScope.mountQuoteFlow(recordContent, {
        version: quote.approved,
        previewRecord: quote.previewRecord,
        versions: published.filter(item => item.requestId === quote.requestId)
          .sort((a, b) => a.approved.number - b.approved.number).map(item => ({
            label: item.version, href: salesRecordUrl(item, undefined, focusFollowup).href,
            current: item.versionId === quote.versionId
          })),
        focusFollowup, formatAmount, allowSimulation: Boolean(intakeOptions.allowQuoteSimulation), readOnly: !ownsQuote(quote),
        onActions(controls) {
          if (activeRecordKey !== quote.versionId) return;
          quoteFlowControls = controls;
          renderOutputAvailability();
        },
        onDestination(kind, id) {
          if (activeRecordKey !== quote.versionId) return;
          location.assign(workspaceDestination(kind === "contract" ? { view: "order-contracts", contract: id } : { project: id }));
        },
        onChanged(detail) {
          if (activeRecordKey !== quote.versionId) return;
          const projected = { ...quote, ...projectApprovedQuote(detail), isExample: Boolean(quote.isExample || detail.isExample) };
          if (detail.simulation && quote.previewRecord) {
            Object.assign(quote, projected);
            renderQueue(selected);
            onQuoteChanged();
          }
          showOutputActions(projected);
          if (!detail.simulation) {
            if (detail.contractId) intakeOptions.onContractsChanged?.();
            publishChange(detail);
          }
        }
      });
      return;
    }

    const keyFor = lineKey => (quote.intake?.requestId ?? quote.id) + "." + (lineKey ?? "");
    function syncAddress(currentLine) {
      const address = salesRecordUrl(quote, currentLine?.key);
      if (address.href !== location.href) history.replaceState(history.state, "", address);
      setRecordPath(quote.id, quote.selection?.review ? listStage(quote).label : currentLine?.name ?? stages[quote.stage].label);
    }
    const openAccessoryInitially = route.get("picker") === "accessory";
    syncAddress(line);
    const reviewStatus = quote.selection?.review?.status;
    if (activeRecordKey === keyFor(line?.key) && activeReviewStatus === reviewStatus) return;
    closeRecord();
    activeRecordKey = keyFor(line?.key);
    activeReviewStatus = reviewStatus;
    showOutputActions(quote);
    if (!line) {
      if (quote.intake?.kind !== "inquiry") {
        showLegacyWorkspace(quote, openAccessoryInitially);
        return;
      }
      documentSheet.render(quote);
      recordContent.append(documentSheet.element);
      documentSheet.element.querySelector("h1").focus({ preventScroll: true });
      return;
    }
    disposeRecord = window.WorkbenchArcScope.mountQuoteSelection(recordContent, {
      quote, initialLine: line.key, openAccessoryInitially, formatAmount, discountScope: quote.discountScope ?? quote.intake.requestId,
      readOnly: !ownsQuote(quote), direct: !intakeOptions.office && supervisor && ownsQuote(quote),
      initialStagedDrawing: stagedPreviewByQuote.get(quote.intake.requestId),
      onStagedDrawing: id => stagedPreviewByQuote.set(quote.intake.requestId, id),
      versions: published.filter(item => item.requestId === quote.intake.requestId)
        .sort((a, b) => b.approved.number - a.approved.number)
        .map(item => ({ label: item.version, href: salesRecordUrl(item).href })),
      onReviewControls(controls) {
        reviewControls = controls;
        renderOutputAvailability();
      },
      onSelectionControls(controls) {
        selectionControls = controls;
        renderOutputAvailability();
      },
      onChanged(doc, notifyOtherTabs) {
        const updated = acceptSelection(doc);
        activeReviewStatus = doc.review?.status;
        const currentLine = doc.lines.find(item => keyFor(item.key) === activeRecordKey);
        if (currentLine) syncAddress(currentLine);
        else setRecordPath(quote.id, "");
        showOutputActions(updated);
        renderQueue(selected || updated);
        onQuoteChanged();
        if (notifyOtherTabs) {
          try { localStorage.setItem(selectionSignal, crypto.randomUUID()); }
          catch { /* Other tabs can refresh from the service. */ }
        }
        if (doc.hasOfficialVersion) void restoreDrafts();
      },
      onLine(key) {
        const nextLine = selectionLines(quote)?.find(item => item.key === key);
        if (!nextLine) return;
        activeRecordKey = keyFor(key);
        syncAddress(nextLine);
      }
    });
  }

  function openCreate({ inquiry = false, customer, customerName } = {}) {
    intake?.open(inquiry ? "inquiry" : "quote", customer, customerName);
  }
  const createQuote = page.querySelector("#sales-create-quote");
  createQuote.disabled = !canUseSales;
  if (!canUseSales) createQuote.title = "当前账号无权新建报价";
  createQuote.addEventListener("click", () => openCreate());
  window.addEventListener("storage", event => {
    if (event.key === draftSignal || event.key === selectionSignal) void restoreDrafts();
  });
  window.addEventListener("focus", async () => {
    if (ledgerEnabled && recordsLoaded) { void restoreDrafts(); return; }
    if (!recordsLoaded || !await readPublished()) return;
    renderQueue();
    onQuoteChanged();
    intakeOptions.onRestored();
  });
  if (ledgerEnabled) {
    const initialView = new URLSearchParams(location.search).get("quoteView");
    if (initialView === "trash" || initialView === "archived") ledgerMode = initialView;
    quoteLedger = mountQuoteLedger(page, {
      ownerId: intakeOptions.ownerId, supervisor,
      scope: () => salesScope, setMode: applyLedgerMode,
      visible: () => visibleQuotes, selected: checkedQuotes, fields: quoteGridFields, exportCsv: exportList,
      onChanged: restoreDrafts,
      clearSelection() { gridSelection.clear(); paintQuoteChecks(); },
      focusRow(id) {
        const match = [...rows.children].find(row => row.dataset.requestId === id);
        if (match) { match.querySelector(".queue-row-trigger").focus({ preventScroll: true }); return; }
        const target = visibleQuotes.find(quote => ledgerQuoteId(quote) === id);
        if (target) renderQueue(target, { reveal: true });
        ([...rows.children].find(row => row.dataset.requestId === id)?.querySelector(".queue-row-trigger") ?? search).focus();
      },
      original(record) {
        if (record.salesOrder && record.state === "active") {
          return { href: workspaceDestination({ project: record.salesOrder }), label: "查看销售订单" };
        }
        const released = record.approved;
        const quote = released ? projectApprovedQuote(released)
          : { id: record.code, requestId: record.id, intake: { kind: "quote", lines: [] } };
        const labels = { selection: "办理选型", costing: "查看核算", revision: "继续修改",
          approval: "查看审批进度", approved: "查看并发出", sent: "登记客户反馈" };
        return { href: salesRecordUrl(quote, record.firstLineId, record.state === "active" && record.stage === "sent"),
          label: record.state === "archived" ? "查看报价原单" : labels[record.stage] };
      }
    });
  }
  void restoreDrafts();

  renderQueue();
  return {
    openCreate, openRecord, closeRecord, leaveList: () => quoteLedger?.leave(),
    refresh: restoreDrafts, refreshOrders,
    get orderSourceState() { return orderSourceState; },
    get recordsLoaded() { return recordsLoaded; },
    get quoteServiceUnavailable() { return quoteServiceUnavailable; },
    closeCreate: () => intake?.close(),
    get homeQuotes() { return workbenchRecords(currentQuotes()).filter(quote => quote.isTask); },
    get localTodoQuotes() {
      return currentQuotes().filter(quote => quote.isExample && quote.isTask &&
        (quote.stage === "approved" || quote.stage !== "sent" && Boolean(quote.selection)));
    },
    get localTodoSentQuotes() { return currentQuotes().filter(quote => quote.isExample && quote.stage === "sent"); },
    get reportQuotes() {
      const sources = new Map(quotes.filter(quote => quote.selection?.id).map(quote => [quote.selection.id, quote.selection]));
      const records = new Map();
      const versions = new Map();
      for (const quote of workbenchRecords(published)) {
        const count = versions.get(quote.requestId) ?? 0;
        versions.set(quote.requestId, count + 1);
      }
      for (const quote of workbenchRecords(currentQuotes())) {
        const key = quote.requestId ?? quote.selection?.id;
        if (key && (quote.versionId || quote.selection) && !records.has(key)) records.set(key, quote);
      }
      return [...records].map(([key, quote]) => {
        const source = sources.get(key);
        const fields = source?.lines[0]?.fields;
        return { ...quote, reportProductKind: fields?.kind, reportProductSeries: fields?.series,
          reportCustomerId: source?.customerId, reportCustomerIndustry: source?.customerIndustry,
          reportApprovedVersions: versions.get(key) };
      });
    },
    get pipelineQuotes() {
      const byRequest = new Map(workbenchRecords(currentQuotes()).map(quote => [
        quote.requestId ?? quote.intake?.requestId ?? quote.id, quote
      ]));
      return [...byRequest.values()].map(quote => ({
        ...quote, statusLabel: stages[quote.stage].label, statusTone: stages[quote.stage].tone,
        customerId: quote.intake?.customerId ?? quote.approved?.customerId ??
          (quote.requestId && findDraft(quote.id, quote.requestId)?.intake?.customerId)
      }));
    },
    get sentQuotes() { return currentSentQuotes(); },
    get currentFilter() { return filter; },
    get currentScope() { return salesScope; },
    listPosition(link) {
      const row = link?.closest("#sales-rows tr");
      const scroll = rows.closest(".queue-table-scroll");
      return { filter, search: search.value, owner: ownerFilter.value, id: row?.dataset.quote ?? selected?.id,
        requestId: row ? row.dataset.requestId : selected?.requestId ?? selected?.intake?.requestId,
        version: row ? row.dataset.version : selected?.versionId ? selected.version : null,
        quotePage: gridPage,
        top: scroll.scrollTop, left: scroll.scrollLeft, pageTop: page.scrollTop };
    },
    restoreList(position) {
      if (isSalesFilter(position.filter)) filter = position.filter;
      search.value = position.search;
      ownerFilter.value = position.owner ?? "";
      renderQueue(findQuote(position.id, position.requestId, position.version), { restorePage: position.quotePage });
      gridScroll.scrollTo(position.left ?? 0, position.top);
      page.scrollTop = position.pageTop;
      const source = rows.querySelector('tr[data-selected="true"] .queue-row-trigger');
      (source ?? search).focus({ preventScroll: true });
      feedback?.highlight(source);
    },
    openRoute(id, requestedFilter, range = null, requestId = null, scope = null) {
      useLocalQuoteService(rows.closest(".queue-panel"));
      const nextScope = supervisor && scope !== "mine" ? "all" : "mine";
      const view = quoteLedger ? new URLSearchParams(location.search).get("quoteView") : "";
      const nextMode = view === "trash" || view === "archived" ? view : "active";
      const scopeChanged = nextScope !== salesScope || nextMode !== ledgerMode;
      ledgerMode = nextMode;
      salesScope = nextScope;
      const rangeChanged = range?.from !== sentRange?.from || range?.through !== sentRange?.through;
      sentRange = range;
      const routeFilter = range ? "followup" : requestedFilter;
      const validFilter = isSalesFilter(routeFilter);
      if (scopeChanged || rangeChanged || (validFilter && routeFilter !== filter)) {
        search.value = "";
        ownerFilter.value = "";
        filter = validFilter ? routeFilter : "all";
        renderQueue();
      }
      openLedgerRoute();
      const quote = findQuote(id, requestId);
      if (!quote || !inScope(quote)) return false;
      const requestKey = quote.requestId ?? quote.intake?.requestId;
      const rowSelector = (requestKey ? '[data-request-id="' + CSS.escape(requestKey) + '"]'
        : '[data-quote="' + CSS.escape(quote.id) + '"]')
        + (quote.versionId ? '[data-version="' + CSS.escape(quote.version) + '"]' : ':not([data-version])');
      const position = rowSelector + ' .queue-row-trigger';
      if (rows.querySelector(position)) {
        selectQuote(quote);
      } else {
        if (sentRange) return false;
        search.value = "";
        ownerFilter.value = "";
        filter = "all";
        renderQueue(quote, { reveal: true });
      }
      rows.querySelector(position)?.focus({ preventScroll: true });
      return true;
    }
  };
}
