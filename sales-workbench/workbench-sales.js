"use strict";

function showSalesError(message) {
  const dialog = document.getElementById("sales-error-dialog");
  if (!dialog || !message) return;
  dialog.querySelector("p").textContent = message;
  if (dialog.open) return;
  // A parent form can hide sibling nodes from assistive technology.
  dialog.removeAttribute("aria-hidden");
  dialog.showModal();
}

const approvedQuoteExample = {
  id: "S00043", customer: "青汀成套", subject: "AE-202 光伏配电柜增补", stage: "approved",
  product: "AE-202 双门柜", version: "V2", quantity: 8, unitPrice: 5360, specification: "1200 × 350 × 900 mm",
  drawing: { file: "AE-202-B1.pdf", revision: "B1" }, updated: "2026-12-03T10:42:00"
};

const salesQuoteSteps = ["选型配置", "调价", "报价单", "审核", "报价中", "合同单", "订单"];
const salesDayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });

function isEmptySalesDraft(quote) {
  return quote?.intake?.kind === "quote" && ["selection", "costing"].includes(quote.stage)
    && !quote.selection?.review && !quote.selection?.draftQuoteGenerated
    && (quote.selection?.lines ?? quote.intake.lines)?.length === 0;
}

function quoteDraftStep(quote) {
  const selection = quote?.selection;
  const lines = selection?.lines ?? [];
  const sheet = selection?.draftQuoteGenerated;
  if (sheet && (!sheet.lines || (sheet.lines.length === lines.length &&
      sheet.lines.every((item, i) => item.key === lines[i].key && item.revision === lines[i].revision) &&
      (sheet.outputRevision ?? 0) === (selection.draftQuoteOutput?.revision ?? 0)))) return 2;
  return lines.length && lines.every(line => line.status === "confirmed") ? 1 : 0;
}

// Keep the complete identifier for lookups and issued documents.
function salesContractCode(id) {
  return window.WorkbenchArcScope.contractCode(id);
}

function salesDocumentPath(step, quoteCode, version, order) {
  const orderId = order?.id || version?.salesOrderId;
  if (step === 6 && orderId) return { kind: "订单", code: orderId };
  if (step === 5 && version?.contractId) return { kind: "合同", code: salesContractCode(version.contractId), full: version.contractId };
  return { kind: "销售报价", code: quoteCode };
}

function getSalesQuoteFlow(stage, quote, page, linkedOrder = false) {
  const version = quote?.approved;
  const current = linkedOrder || version?.salesOrderId ? 6
    : version?.contractId ? 5
    : stage === "approval" ? 3
    : version || ["approved", "sent"].includes(stage) ? 4
    : page ?? (stage === "revision" ? 0 : quoteDraftStep(quote));
  return { steps: salesQuoteSteps, current, completed: current };
}

// An order created directly starts at 订单. Only a quote-backed order has quote history.
const quoteHistorySteps = ["selection", "pricing", "sheet", "approval", "followup", "contract"];

function contractHistoryLabels(record) {
  return !record || record.origin === "direct" ? [] : salesQuoteSteps.slice(0, 5);
}

function orderStageLabels(order) {
  if (order.origin === "direct-order") return salesQuoteSteps.slice(6);
  if (order.origin === "direct-contract") return salesQuoteSteps.slice(5);
  return order.sourceQuote?.code && order.sourceQuote.version && !order.isDemo ? salesQuoteSteps : [];
}

function salesStepHelp(label, message) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "sales-step-help";
  button.textContent = label;
  button.setAttribute("aria-label", label + "，查看进入条件");
  button.onclick = () => showSalesError(message);
  return button;
}

function blockedSalesStep(step, reached, hasProducts) {
  if (step <= reached) return "";
  if (!reached) return hasProducts ? "请在选型配置中完成所有产品的「保存并计算」，再进入调价。"
    : "请先添加产品，完成选型配置并点击「保存并计算」。";
  return ["", "请在调价页保存并计算，再点击「生成报价单」。", "请在报价单页确认并提交审核。",
    "请等待报价审核通过。", "客户确认报价后，请在报价中生成合同。", "请先在合同单中生成销售订单。"][reached] || "";
}

function reachedQuoteStep(stage, controls) {
  if (stage >= 3) return stage;
  if (controls?.draftOutput?.currentSheet || controls?.revisionSheet) return 2;
  return controls?.canCheck ? Math.max(stage, 1) : stage;
}

function legacyAEQuote(quote) {
  return Boolean(quote?.versionId ? quote.approved?.legacyAEQuote : quote?.selection?.legacyAEQuote);
}

function salesRecordUrl(quote, lineKey, followup = false, historical = false) {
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
    if (!lineKey && !historical && !quote.selection?.review && quoteDraftStep(quote) === 2)
      url.searchParams.set("quoteStep", "sheet");
  }
  url.searchParams.set("task", "current");
  if (historical || legacyAEQuote(quote)) url.searchParams.set("quoteHistory", "1");
  return url;
}


function openDocumentRelations(current, branches, facts) {
  const dialog = document.getElementById("sales-output-related-dialog");
  const node = (label, { value, href }) => {
    const element = document.createElement(href ? "a" : "div");
    element.className = "sales-related-node";
    if (href) element.href = href;
    const kind = document.createElement("span");
    kind.textContent = label;
    const name = document.createElement("strong");
    name.textContent = value;
    element.append(kind, name);
    return element;
  };
  dialog.querySelector("#sales-related-root").replaceChildren(node(current.label, current));
  dialog.querySelector("#sales-related-branches").replaceChildren(...branches.map(({ label, records }) => {
    const branch = document.createElement("div");
    branch.className = "sales-related-branch";
    branch.append(...records.map(record => node(label, record)));
    return branch;
  }));
  const list = dialog.querySelector("#sales-output-related-facts");
  list.replaceChildren();
  for (const [name, value, href] of facts) {
    if (!value) continue;
    const row = document.createElement("div");
    const label = document.createElement("dt");
    const detail = document.createElement("dd");
    label.textContent = name;
    if (href) {
      const link = document.createElement("a");
      link.href = href;
      link.textContent = value;
      detail.append(link);
    } else {
      detail.textContent = value;
    }
    row.append(label, detail);
    list.append(row);
  }
  dialog.showModal();
}

const documentPicker = document.getElementById("document-picker");
let documentPickerTrigger;
documentPicker.addEventListener("beforetoggle", event => {
  if (event.newState !== "closed") return;
  documentPickerTrigger?.setAttribute("aria-expanded", "false");
  documentPickerTrigger = null;
});

documentPicker.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  event.preventDefault();
  const trigger = documentPickerTrigger;
  documentPicker.hidePopover();
  trigger?.focus({ preventScroll: true });
});

function setDocumentPicker(trigger, records, { disabled = false, canDeleteDraft = false } = {}) {
  trigger.disabled = disabled || !records.length;
  trigger.onclick = () => {
    if (documentPicker.matches(":popover-open")) {
      const sameTrigger = documentPickerTrigger === trigger;
      documentPicker.hidePopover();
      if (sameTrigger) return;
    }
    const label = trigger.getAttribute("aria-label");
    const search = documentPicker.querySelector("input");
    const list = documentPicker.querySelector("ul");
    documentPicker.setAttribute("aria-label", label);
    search.setAttribute("aria-label", "搜索" + label.replace("列表", ""));
    search.value = "";
    documentPicker.querySelector("#document-picker-draft-actions").hidden = !canDeleteDraft;

    const items = records.map(record => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.className = "document-picker-entry";
      link.href = record.href;
      if (record.current) link.setAttribute("aria-current", "page");
      const label = document.createElement("strong");
      label.textContent = record.code;
      const subject = document.createElement("span");
      subject.textContent = record.subject || "";
      link.append(label, subject);
      if (record.context) {
        const context = document.createElement("small");
        context.textContent = record.context;
        link.append(context);
      }
      link.addEventListener("click", event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        documentPicker.hidePopover();
        trigger.focus({ preventScroll: true });
        if (record.select) {
          event.preventDefault();
          record.select();
        }
      });
      item.append(link);
      return item;
    });
    const empty = document.createElement("li");
    empty.className = "document-picker-empty";
    empty.textContent = "没有匹配的记录";
    empty.hidden = true;
    list.replaceChildren(...items, empty);
    search.oninput = () => {
      const terms = search.value.trim().toLowerCase().split(/\s+/);
      let matches = 0;
      for (const item of items) {
        item.hidden = !terms.every(term => item.textContent.toLowerCase().includes(term));
        if (!item.hidden) matches++;
      }
      empty.hidden = matches > 0;
      list.scrollTop = 0;
    };
    documentPickerTrigger = trigger;
    trigger.setAttribute("aria-expanded", "true");
    documentPicker.showPopover({ source: trigger });
    search.focus({ preventScroll: true });
    const current = list.querySelector('[aria-current="page"]');
    if (current) list.scrollTop = current.offsetTop - list.offsetTop - current.offsetHeight;
    else list.scrollTop = 0;
  };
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
  return lines?.find(line => !["confirmed", "submitted"].includes(line.status)) ?? lines?.[0];
}

function exampleRequestId(code) {
  return "f5e21d49-9249-4b4a-a90e-" + code.slice(1).padStart(12, "0");
}

function mountSalesWorkbench(recordPage, salesperson, formatAmount, onDraftCreated, onQuoteChanged, intakeOptions) {
  const supervisor = Boolean(intakeOptions.supervisor);
  const canUseSales = intakeOptions.canUseSales !== false;
  const ownsQuote = quote => Boolean(quote) &&
    (quote.selection?.ownerId ?? quote.intake?.ownerId ?? quote.ownerId ?? intakeOptions.ownerId) === intakeOptions.ownerId;
  const stages = {
    selection: {
      label: "待选型", taskTitle: "报价选型", group: "mine", tone: "amber",
      processor: salesperson, amountLabel: "对客报价",
      next: "核对原图、柜体规格和选配，保存选型后进入调价。"
    },
    costing: {
      label: "待核算", taskTitle: "报价核算", group: "internal", tone: "blue",
      processor: salesperson, amountLabel: "拟报价（含税）",
      next: "在「调价」页核对折扣和运费，再计算报价。"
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
      id: "S00041", customer: "栖岚集成", subject: "AE-202 园区配电柜", stage: "selection",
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

  const quoteSheetTemplate = recordPage.querySelector("#sales-quote-sheet-template").content;
  window.addEventListener("nodo:sales-error", event => showSalesError(event.detail));
  document.addEventListener("invalid", event => {
    const input = event.target;
    if (!input.closest("#sales-record, .business-action-dialog, #ow-dialog, #order-record, #order-contract-dialog, #contract-review-dialog, #contract-send-dialog, .sel-dialog")) return;
    event.preventDefault();
    const dialog = document.getElementById("sales-error-dialog");
    if (!dialog || dialog.open) return;
    const label = input.labels?.[0]?.querySelector("span")?.textContent || input.getAttribute("aria-label") || input.placeholder;
    showSalesError((label ? label + "：" : "") + (input.validity.valueMissing ? "请填写必填项。" : input.validationMessage));
    dialog.addEventListener("close", () => input.focus(), { once: true });
  }, true);
  const workspaceTemplate = recordPage.querySelector("#sales-workspace-template").content;
  const recordBody = recordPage.querySelector("#sales-record-body");
  new ResizeObserver(() => {
    recordPage.style.setProperty("--sales-record-scrollbar", (recordBody.offsetWidth - recordBody.clientWidth) + "px");
  }).observe(recordBody);
  const recordContent = recordPage.querySelector("#sales-record-content");
  const recordCustomer = recordPage.querySelector("#sales-record-customer");
  const recordCustomerSeparator = recordPage.querySelector("[data-record-customer-separator]");
  const recordCode = recordPage.querySelector("#sales-record-code");
  const recordCopy = recordPage.querySelector("#sales-record-copy");
  const copyStatus = recordPage.querySelector("#sales-record-copy-status");
  const recordStage = recordPage.querySelector("#sales-record-stage");
  const recordLine = recordPage.querySelector("#sales-record-line");
  const discuss = recordPage.querySelector("#sales-output-discuss");
  const quoteInfo = recordPage.querySelector(".quote-info");
  const stepActions = recordPage.querySelector(".quote-step-actions");
  const outputBar = recordPage.querySelector("#sales-output-bar");
  const outputGenerate = recordPage.querySelector("#sales-output-generate");
  const outputPreviousReview = recordPage.querySelector("#sales-output-previous-review");
  const outputCheckFreight = recordPage.querySelector("#sales-output-check-freight");

  const outputReview = recordPage.querySelector("#sales-output-review");
  const outputReviewButton = outputReview.querySelector("button");
  const reviewDetailsButton = recordPage.querySelector("#sales-review-details");
  const approveQuote = recordPage.querySelector("#sales-review-approve");
  const returnQuote = recordPage.querySelector("#sales-review-return");
  const approvalDialog = recordPage.querySelector("#sales-approval-dialog");
  let approvalAction;
  let approvalPending = false;
  const outputSaveReview = recordPage.querySelector("#sales-output-save-review");
  const outputProgress = recordPage.querySelector("#sales-output-progress");

  const outputFollowup = recordPage.querySelector("#sales-output-followup");
  const outputHistory = recordPage.querySelector("#sales-output-history");
  const outputContract = recordPage.querySelector("#sales-output-contract");
  const outputOrder = recordPage.querySelector("#sales-output-order");

  const outputRelated = document.getElementById("sales-output-related-dialog");
  const outputDelete = document.getElementById("sales-output-delete");
  const toolbarDelete = recordPage.querySelector("#sales-toolbar-delete");
  const deleteDialog = recordPage.querySelector("#sales-output-delete-dialog");
  const deleteCancel = deleteDialog.querySelector("#sales-output-delete-cancel");
  const deleteConfirm = deleteDialog.querySelector("#sales-output-delete-confirm");
  const deleteStatus = deleteDialog.querySelector("#sales-output-delete-status");
  const outputClear = recordPage.querySelector("#sales-output-clear");
  const clearDialog = recordPage.querySelector("#sales-output-clear-dialog");
  const clearCancel = clearDialog.querySelector("#sales-output-clear-cancel");
  const clearConfirm = clearDialog.querySelector("#sales-output-clear-confirm");
  const clearStatus = clearDialog.querySelector("#sales-output-clear-status");
  let clearTarget;
  let clearingDraft = false;
  const outputRefresh = recordPage.querySelector("#sales-output-refresh");
  let lastOutputFeedback = "";
  const selectionItems = [...recordPage.querySelectorAll("[data-selection-action]")];
  const outputDocument = recordPage.querySelector("#sales-output-document");
  const outputBack = recordPage.querySelector("#sales-output-back");
  const outputSend = recordPage.querySelector("#sales-output-send");
  const outputSave = recordPage.querySelector("#sales-output-save");
  const outputSaveStatus = recordPage.querySelector("#sales-output-save-status");
  function showOutputFailure(message) {
    outputSaveStatus.textContent = message;
    showSalesError(message);
  }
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
  const documentSheet = createQuoteSheet();
  let activeRecordKey = null;
  let activeReviewStatus;
  let reviewControls;
  let selectionControls;
  let importReceipt;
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
  // Selection drafts belong to this tab. The update coordinator must never
  // invoke a quote's save, confirm, review or submit action.
  const draftFields = new Set();
  recordContent.addEventListener("input", e => {
    if (e.target.closest(".sel-page [data-spec]")) draftFields.add(e.target);
  }, true);
  window.nodoUpdate?.register("quote", () => {
    if (savingOutput || exportingOutput || deletingDraft || outputSheet) return { hold: "完成报价操作后更新" };
    const selection = recordContent.querySelector(".sel-page");
    if (!selection) return {};
    if (!selectionControls) return { hold: "正在读取报价" };
    if (selectionControls.actions?.reload || selectionControls.feedback?.error || reviewControls?.feedback?.error)
      return { error: "请先核对报价，已保留本页" };
    const route = new URLSearchParams(location.search);
    const id = route.get("rid"), line = route.get("line");
    if (!id || !line || !activeRecordKey?.startsWith(id + ".")) return {hold: "等待报价定位"};
    const actor = JSON.parse(document.getElementById("nodo-account").textContent);
    const key = "nodo.selection.edit." + id + (actor.previewAccountSwitch ? "." + actor.id : "");
    let raw, edits;
    try {
      raw = sessionStorage.getItem(key);
      edits = JSON.parse(raw || "{}");
    } catch { return {error:"报价暂存不可用，已暂停更新"}; }
    const current = edits[line];
    if (selectionControls.actions?.save && !current) return {error:"报价未暂存，已暂停更新"};
    for (const field of draftFields) {
      if (!field.isConnected) { draftFields.delete(field); continue; }
      const keys = field.closest("[data-spec]")?.dataset.spec?.split(" ");
      if (!keys || !current) return {hold:"等待报价编辑完成"};
      const values = keys.map(k => String(current.fields[k] ?? ""));
      const value = field.value;
      const same = keys.length > 1 ? values.every(Boolean) && values.join("×") === value.replace(/[\sxX*]/g, c => c.trim() ? "×" : "")
        : keys[0] === "quantity" ? value.trim() && Number(value.replaceAll(",", "")) === Number(values[0])
        : value === values[0];
      if (!same || field.validity?.badInput) return {hold:"等待当前输入完成"};
    }
    if (!Object.keys(edits).length) return {};
    return {
      verify: async signal => {
        const response = await fetch("/api/selection/quotes/" + encodeURIComponent(id),
          {cache:"no-store",redirect:"error",signal});
        if (!response.ok) return "无法核对报价，已保留本页";
        const doc = await response.json();
        if (doc.id !== id || doc.hasOfficialVersion || doc.review?.status === "approval" ||
            Object.entries(edits).some(([k, row]) => !doc.lines.some(l =>
              l.key === k && l.revision === row.revision && (l.status !== "submitted" || doc.review))))
          return "另一页已更新报价，已保留本页";
        if (sessionStorage.getItem(key) !== raw) return "报价正在变化，已暂停更新";
      },
    };
  });
  let recordPath = { code: "", label: "" };
  let disposeDrawing;
  const stagedPreviewByQuote = new Map();
  let recordsLoaded = !canUseSales;
  let restoreFailed = false;
  let teamReviews = [];
  let teamReviewsRequest;
  let ownReviewsRequest;
  const officeSales = Boolean(intakeOptions.office && canUseSales);

  let checkedFileLocation;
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

  function listStage(quote) {
    if (isEmptySalesDraft(quote)) return { label: "待添加产品", tone: "amber" };
    const step = getSalesQuoteFlow(quote.stage, quote).current;
    if (step === 6) return { label: "已转订单", tone: "teal" };
    if (step === 5) return { label: "已生成合同", tone: "teal" };
    if (step === 2) return { label: "待核对报价单", tone: "violet" };
    if (step === 1) return { label: "待调价", tone: "blue" };
    if (quote.stage === "selection") return { label: "草稿", tone: "gray" };
    if (quote.stage === "approval") return { label: "审核中", tone: "violet" };
    if (quote.stage === "approved") return { label: quote.approved?.approvalRequired === false ? "已定稿待发出" : stages.approved.label, tone: "teal" };
    if (quote.stage === "sent") return { label: "已发送报价单", tone: "teal" };
    return stages[quote.stage];
  }

  function quoteFields(quote) {
    const stage = stages[quote.stage];
    const amount = salesQuoteAmount(quote);
    return {
      customer: quote.customer, subject: quote.subject,
      version: quote.version ?? (quote.selection?.draftQuoteGenerated ? "未送审" : "草稿"),
      drawing: quote.drawing?.file ?? "未上传原图",
      specification: quote.specification, product: quote.product || (isEmptySalesDraft(quote) ? "待添加产品" : "待选型"),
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
      record.project && "关联项目 " + record.project.id + " · " + record.project.name,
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

  function ledgerQuoteId(quote) {
    return quote.requestId ?? quote.intake?.requestId;
  }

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
      element.querySelector('[data-field="id"]').previousElementSibling.textContent = "报价编号";
      element.querySelector('[data-field="version"]').parentElement.hidden = isInquiry;
      element.querySelector('[data-field="subject"]').previousElementSibling.textContent = quote.intake ? "需求主题" : "商机";
      element.querySelector("[data-sales-record-title]").textContent = isInquiry ? "报价选型" : stage.taskTitle;
      message.textContent = ["approved", "sent"].includes(quote.stage) ? "此报价尚无可核验的服务端批准版本。" : stage.next;
    }

    return { element, render };
  }

  function mountWorkspaceDrawings(element, quote, addProduct, canAdd, openSavedQuote) {
    const api = window.WorkbenchArcScope;
    // Example quotes have no intake UUID. Give them a stable identity distinct from saved drafts.
    const drawingKey = quote.intake?.requestId ?? exampleRequestId(quote.id);
    const choose = element.querySelector("[data-workspace-drawing-choose]");
    const importer = element.querySelector("[data-workspace-folder-import]");
    const emptyDraft = isEmptySalesDraft(quote);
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
    let loading = true;
    let uploading = false;
    let importing = false;
    let disposeImport;
    let productObserver;

    function updateDrawingControls() {
      if (disposed) return;
      const adding = emptyDraft && addProduct.getAttribute("aria-expanded") === "true";
      const busy = uploading || importing;
      addProduct.disabled = busy || !canAdd;
      choose.disabled = busy || loading || adding || (emptyDraft && !canAdd);
      if (replace) replace.disabled = choose.disabled;
      importer.disabled = uploading || adding;
    }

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
      if (error) showSalesError(message);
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

    const fileTypes = input.accept;
    if (emptyDraft) {
      const available = canAdd && Boolean(quote.intake.officialCode);
      choose.hidden = true;
      importer.hidden = false;
      if (available) notice.textContent = "拖入文件夹或多份 PDF，每份图纸生成一个产品。";
      else if (canAdd) importer.title = "请先同步报价草稿。";
      disposeImport = api.mountQuoteFolderImport(importer, {
        id: drawingKey,
        disabled: !available,
        onBusy(busy) { importing = busy; updateDrawingControls(); },
        onImage() {
          if (choose.disabled) return;
          replacement = undefined;
          input.accept = ".png,.jpg,.jpeg,.webp";
          input.click();
        },
        async onComplete(counts) {
          const doc = await api.getSelection(drawingKey);
          if (disposed) return;
          if (doc.id !== drawingKey || !doc.lines.some(line => line.key === counts.firstKey)) {
            throw new Error("产品已发生变化，请重新读取报价。");
          }
          importReceipt = { id: doc.id, message: counts.detail, time: Date.now() };
          openSavedQuote(doc, counts.firstKey);
        }
      });
      productObserver = new MutationObserver(updateDrawingControls);
      productObserver.observe(addProduct, { attributes: true, attributeFilter: ["aria-expanded"] });
      showPdf();
    }
    updateDrawingControls();
    void api.draftQuoteDrawings(drawingKey).then(files => {
      if (!disposed) setDrawings(files);
    }).catch(() => {
      if (!disposed) report("暂时无法读取已上传的图纸。", true);
    }).finally(() => { loading = false; updateDrawingControls(); });
    void api.draftDrawingHistory(drawingKey).then(files => { if (!disposed) showHistory(files); }).catch(() => {});
    select.addEventListener("change", () => void showDrawing(drawings.find(file => file.id === select.value)));
    choose.addEventListener("click", () => { replacement = undefined; input.accept = fileTypes; input.click(); });
    replace?.addEventListener("click", () => {
      replacement = drawings.find(file => file.id === select.value);
      input.accept = fileTypes;
      if (replacement) input.click();
    });
    input.addEventListener("change", async () => {
      const file = input.files[0];
      const previous = replacement;
      replacement = undefined;
      input.value = "";
      if (!file || choose.disabled) return;
      if (emptyDraft && !previous && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
        report("请选择一张图片。导入 PDF 请使用「选择 PDF 文件」。", true);
        return;
      }
      uploading = true;
      updateDrawingControls();
      report(previous ? "正在替换图纸…" : "正在上传图纸…");
      try {
        const result = await (previous ? api.replaceDraftDrawing(drawingKey, previous, file) : api.uploadDraftQuoteDrawing(drawingKey, file));
        if (!disposed) {
          setDrawings(result.files, result.uploaded);
          if (result.previousDrawings) showHistory(result.previousDrawings);
          report(previous ? "已替换图纸，旧版可从数据日志下载。" :
            quote.intake ? "图纸已保存。添加产品后可在图纸窗口关联。" : "图纸已保存到当前报价。");
        }
      } catch (error) {
        if (!disposed) report(error.message || "图纸上传失败，请重试。", true);
      } finally {
        uploading = false;
        updateDrawingControls();
      }
    });
    return () => {
      disposed = true;
      productObserver?.disconnect();
      disposeImport?.();
      clearPreview();
    };
  }

  function showLegacyWorkspace(quote, openAccessoryInitially) {
    const api = window.WorkbenchArcScope;
    const element = workspaceTemplate.firstElementChild.cloneNode(true);
    const tabs = [...element.querySelectorAll("[role=tab]")];
    const panels = tabs.map(tab => element.querySelector("#" + tab.getAttribute("aria-controls")));
    const base = quoteFields(quote);
    const emptyDraft = isEmptySalesDraft(quote);
    const dimensions = quote.specification?.match(/(\d+(?:\.\d+)?)\s*×\s*(\d+(?:\.\d+)?)\s*×\s*(\d+(?:\.\d+)?)\s*mm/i);
    const model = quote.product?.match(/\bAE-(101|202)\b/)?.[1];
    const editableExample = quote.isExample && quote.stage === "selection" && Boolean(model);
    const calculation = element.querySelector("[data-legacy-calculation]");
    if (calculation) calculation.hidden = !emptyDraft && !editableExample;
    const initialSelection = {
      kind: model ? "cabinet" : "", model: model ? "AE-" + model : "",
      width: dimensions?.[1] ?? "", depth: dimensions?.[2] ?? "", height: dimensions?.[3] ?? "",
      quantity: String(quote.quantity ?? 1), unit: quote.unit ?? "台",
      material: quote.material ?? "", thickness: quote.thickness || "1.5", finish: "", color: "", frontDoor: "", rearDoor: "",
      drawingNo: "", baseHeight: "", structure: "", requirements: "", evidence: {}, extras: [],
    };
    const amount = salesQuoteAmount(quote);
    const fields = { ...base, lineCount: emptyDraft ? "0 项" : "1 项", owner: quote.owner ?? salesperson,
      stageLabel: emptyDraft ? listStage(quote).label : stages[quote.stage].label,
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
    const emptyConfig = emptyDraft && element.querySelector("#sales-workspace-config");
    if (emptyConfig) emptyConfig.querySelector("[data-workspace-config-readout]").hidden = true;
    element.querySelector("#sales-workspace-pricing-tab").disabled = emptyDraft || !Number.isFinite(amount);
    element.querySelector("[data-workspace-product]").hidden = emptyDraft;
    const addProduct = element.querySelector("[data-workspace-add-product]");
    const canAdd = ownsQuote(quote) && (emptyDraft || editableExample) && quote.stage !== "approval"
      && recordPage.dataset.quoteHistory !== "true";
    addProduct.parentElement.hidden = !canAdd;
    if (emptyConfig) emptyConfig.hidden = !canAdd;
    let productEntry;
    let disposeConfig;
    const originalKey = "ab81ab67-1462-451f-a81d-" + quote.id.slice(1).padStart(12, "0");
    const openSavedQuote = (doc, lineKey, picker) => {
      const saved = acceptSelection(doc);

      onQuoteChanged();
      onDraftCreated(saved.id, doc.id, "quote", lineKey, picker);
      try { localStorage.setItem(selectionSignal, crypto.randomUUID()); }
      catch { /* Other tabs can refresh from the service. */ }
    };
    if (canAdd) {
      const host = element.querySelector("[data-workspace-product-entry]");
      if (emptyConfig) {
        const start = document.createElement("button");
        start.type = "button";
        start.className = "button";
        start.textContent = "新增产品";
        host.before(start);
        start.addEventListener("click", () => addProduct.click());
      }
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
    addProduct.addEventListener("click", () => {
      selectWorkspaceTab(tabs[0]);
      productEntry?.open(addProduct);
    });

    const quoteKey = quote.discountScope ?? quote.intake?.requestId ?? "example-" + quote.id;
    const disposeLog = api.mountQuoteDataLog(element.querySelector("[data-quote-log]"), quote.intake?.requestId);
    const productType = api.productDiscountType(initialSelection);
    const lineDetails = element.querySelector("[data-workspace-line-details]");
    const details = window.WorkbenchArcScope.mountQuoteDetailTabs(lineDetails, {
      salesDetail: { costStatus: "未记录", renderFactor: row => window.WorkbenchArcScope.discountLabel(row.discountFactor ?? 1) },
      lines: emptyDraft ? [] : [{
        id: quote.id, name: quote.product || quote.subject, specification: window.WorkbenchArcScope.cabinetSpecification(quote.specification, initialSelection.kind),
        material: initialSelection.material || quote.material,
        unit: quote.unit ?? "台", quantity: quote.quantity ?? undefined,
        type: productType?.label, discountFactor: quote.discountFactor ?? 1,
        unitPrice: quote.unitPrice ?? undefined, amount: amount ?? undefined,
      }],
      total: amount ?? undefined, formatAmount,
    });
    disposeRecord = () => {
      productEntry?.dispose();
      disposeConfig?.();
      disposeLog();
      details.dispose();
    };
    disposeDrawing = mountWorkspaceDrawings(element, quote, addProduct, canAdd, openSavedQuote);

    const selectWorkspaceTab = active => {
      lineDetails.hidden = active.id !== "sales-workspace-pricing-tab";
      element.classList.toggle("is-data-check", !lineDetails.hidden);
      active.parentElement.hidden = !lineDetails.hidden;
      renderQuoteProgress(quote);
      tabs.forEach((tab, index) => {
        const selected = tab === active;
        tab.setAttribute("aria-selected", selected);
        tab.tabIndex = selected ? 0 : -1;
        panels[index].hidden = !selected || (panels[index] === emptyConfig && !canAdd);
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
      const first = lines[0] ?? { name: "", files: [] };
      const sameUnit = lines.length > 0 && lines.every(l=>l.unit===first.unit);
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
    Object.assign(quote.intake, { officialCode:doc.code, createdAt:doc.createdAt,
      inquiryType:doc.inquiryType, bid:doc.bid, customerCreatedForQuote:doc.customerCreatedForQuote });
    quote.customer = doc.customer;
    quote.subject = doc.subject;
    quote.product = lines[0]?.name ?? "";
    if (!lines.length) {
      quote.drawing = null;
      quote.quantity = 0;
      quote.quantityLabel = "0 项明细";
    }
    if (doc.customerId) Object.assign(quote.intake, { customer:doc.customer, customerId:doc.customerId,
      contactId:doc.contactId, customerSnapshot:doc.customerSnapshot });
    quote.intake.lines = lines;
    quote.owner = doc.owner;
    quote.ownerId = doc.ownerId;
    quote.selection = doc;
    quote.version = doc.review?.version ?? null;
    quote.amountCents = doc.review?.totalCents ?? undefined;
    quote.stage = doc.review?.status ?? (doc.lines.length && doc.lines.every(l=>l.status==="submitted") ? "costing" : "selection");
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
  const intake = canUseSales ? window.WorkbenchArcScope.mountQuoteIntake(document.getElementById("quote-intake-root"), {
    company: intakeOptions.company, companyId: intakeOptions.companyId,
    owner: salesperson, ownerId: intakeOptions.ownerId,
    getProjects: intakeOptions.getProjects,
    onCreated(draft, selection) {
      rememberDraft(draft);
      const created = selection ? acceptSelection(selection) : draft;

      onQuoteChanged();
      onDraftCreated(created.id, created.intake.requestId, created.intake.kind);
      try { localStorage.setItem(draftSignal, draft.intake.requestId); }
      catch { /* The draft has already been saved. */ }
    }
  }) : null;

  const selectionSignal = "brand-nodo.selection.changed";
  let restoreRun = 0;
  let orderRun = 0;
  let orderSignature;
  let orderSourceState = canUseSales ? "loading" : "restricted";

  async function refreshOrders() {
    if (!canUseSales) return false;
    const run = ++orderRun;
    try {
      const { orders } = await window.WorkbenchArcScope.listSalesOrders();
      if (run !== orderRun) return false;
      const nextState = orders === null ? "unconnected" : "ready";
      const signature = JSON.stringify(orders);
      if (orderSourceState === nextState && orderSignature === signature) return true;
      workbenchData.salesOrders = orders?.map(salesInvoiceOrder) ?? null;
      orderSignature = signature;
      orderSourceState = nextState;
    } catch {
      if (run !== orderRun) return false;
      if (orderSourceState === "unavailable") return false;
      orderSourceState = "unavailable";
    }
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
          customerOutcomeNote: changed.approved.customerOutcomeNote, customerOutcomeAt: changed.approved.customerOutcomeAt,
          customerHold: changed.approved.customerHold, customerRecovery: changed.approved.customerRecovery,
          firstFeedbackAt: changed.approved.firstFeedbackAt } } : quote);

    if (activeRecordKey === changed.versionId) {
      setRecordPath(changed.id, changed.version + " · " + listStage(changed).label, changed);
      showOutputActions(changed);
    }
    onQuoteChanged();
  }

  function refreshTeamReviews() {
    if (!officeSales || !supervisor) return Promise.resolve(true);
    if (teamReviewsRequest) return teamReviewsRequest.result;

    const controller = new AbortController();
    const result = quoteWorkspaceJson("/api/workspace/supervisor", {
      query: { queue: "approval" }, signal: controller.signal,
    }).then(({ reviews }) => {
      if (controller.signal.aborted) return false;
      const current = reviews.filter(review => review.status === "approval" && review.ownerId !== intakeOptions.ownerId)
        .map(review => ({
          id: review.code, requestId: review.id, customer: review.customer, subject: review.subject,
          owner: review.owner, ownerId: review.ownerId, stage: "approval", teamRead: true,
          version: review.version, amountCents: review.amountCents, updated: review.submittedAt,
          reviewHref: workspaceDestination({ role: "sales", quote: review.code, rid: review.id, review: "1", task: "current" }),
        }));
      if (JSON.stringify(current) !== JSON.stringify(teamReviews)) {
        teamReviews = current;
        onQuoteChanged();
      }
      return true;
    }).catch(() => false).finally(() => {
      if (teamReviewsRequest?.controller === controller) teamReviewsRequest = undefined;
    });
    teamReviewsRequest = { controller, result };
    return result;
  }

  function refreshOwnQuoteReviews() {
    if (!officeSales || !recordsLoaded || ownReviewsRequest) return;
    ownReviewsRequest = quoteWorkspaceJson("/api/selection/quotes", { query: { review: "status" } })
      .then(({ reviews }) => {
        if (!recordPage.hidden) return;
        const selections = new Map(quotes.filter(quote => quote.selection).map(quote => [quote.selection.id, quote.selection]));
        const changed = reviews.some(({ id, round, status }) => {
          const selection = selections.get(id);
          return status === "approved" ? !selection?.hasOfficialVersion
            : selection?.review?.round !== round || selection.review.status !== status;
        });
        if (changed) return restoreDrafts();
      }).catch(() => {}).finally(() => { ownReviewsRequest = undefined; });
  }

  function finishTeamReview(id) {
    teamReviewsRequest?.controller.abort();
    teamReviewsRequest = undefined;
    teamReviews = teamReviews.filter(review => review.requestId !== id);
    onQuoteChanged();
    return restoreDrafts();
  }

  // Older browsers saved the blank quote locally and only its customer link on the server.
  // Match the original request and account first. A display number is never a record identity.
  async function recoverLinkedDrafts(local, shared, run) {
    const present = new Set(shared.map(doc => doc.id));
    for (const item of local) {
      if (run !== restoreRun) return;
      const record = item.intake;
      const { requestId, customerId, contactId, key } = record;
      if (record.kind !== "quote" || !customerId || record.officialCode || record.pendingLink ||
          !Number.isSafeInteger(key) || record.lines.length || present.has(requestId) || deletedDrafts.has(requestId) ||
          record.ownerId !== intakeOptions.ownerId || record.companyId !== intakeOptions.companyId) continue;
      try {
        const link = await quoteWorkspaceJson("/api/customers/quote/" + encodeURIComponent(requestId));
        if (run !== restoreRun || link.customerId !== customerId || link.code) continue;
        const { inquiryType, bid, project, due, source, originOpportunityId, originInquiryId } = record;
        const receipt = await quoteWorkspaceJson("/api/customers/quote", { customerWrite: {
          requestId, customerId, contactId, recover:true, legacyKey:key,
          draft:{ inquiryType, bid, project, due, source, originOpportunityId, originInquiryId }
        } });
        if (receipt.selection?.id === requestId && receipt.customerId === customerId) {
          shared.push(receipt.selection);
          present.add(requestId);
        }
      } catch { /* Keep the local draft pending for the next successful refresh. */ }
    }
  }

  async function restoreDrafts() {
    if (!intake) return false;
    const run = ++restoreRun;
    const [local, shared, releases, deleted, orders, team] = await Promise.allSettled([
      intake.load(), window.WorkbenchArcScope.selectionQuotes(), readPublished(),
      window.WorkbenchArcScope.deletedQuoteDrafts(), refreshOrders(),
      refreshTeamReviews()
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
    if (officeSales && local.status === "fulfilled" && shared.status === "fulfilled" && deleted.status === "fulfilled") {
      await recoverLinkedDrafts(local.value, shared.value, run);
      if (run !== restoreRun) return;
    }
    if (local.status === "fulfilled") {
      for (const draft of local.value.reverse()) if (rememberDraft(draft)) added = true;
    }
    if (shared.status === "fulfilled") {
      for (const doc of shared.value) {
        if (deletedDrafts.has(doc.id)) continue;
        acceptSelection(doc);
        added = true;
      }
    }
    restoreFailed = shared.status === "rejected" || local.status === "rejected";
    recordsLoaded = true;
    if (added) onQuoteChanged();
    intakeOptions.onRestored();
    renderOutputAvailability();
    return !restoreFailed && !quoteServiceUnavailable && orders.status === "fulfilled" && orders.value
      && team.status === "fulfilled" && team.value;
  }

  let copyFeedbackTimer;
  recordCopy.addEventListener("click", async () => {
    const source = recordPath;
    const code = recordCode.textContent;
    if (!code) return;
    let copied = false;
    try {
      await navigator.clipboard.writeText(code);
      copied = true;
    } catch {
      if (recordPath !== source || recordCode.textContent !== code) return;
      // The office workbench can run over HTTP without the Clipboard API.
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(recordCode);
      selection?.removeAllRanges();
      selection?.addRange(range);
      try { copied = document.execCommand("copy"); } catch { /* Leave the code selected. */ }
      if (copied) selection?.removeAllRanges();
    }
    if (recordPath !== source || recordCode.textContent !== code) return;
    clearTimeout(copyFeedbackTimer);
    copyStatus.textContent = copied ? "已复制" : "请手动复制单号";
    copyFeedbackTimer = setTimeout(() => { copyStatus.textContent = ""; }, 2200);
  });

  function quoteType(quote) {
    const requestId = ledgerQuoteId(quote);
    const source = quote.intake ?? (requestId && findDraft(quote.id, requestId)?.intake);
    return source?.inquiryType || quote.selection?.inquiryType || quote.approved?.inquiryType
      || (source?.bid || quote.selection?.bid || quote.approved?.bidResult ? "投标" : "常规");
  }

  function setRecordPath(code, label, quote, stage = "") {
    clearTimeout(copyFeedbackTimer);
    copyStatus.textContent = "";
    recordPath = { code, label, quote, stage };
    renderRecordPath();
  }

  function renderRecordPath() {
    const { code, label, quote, stage } = recordPath;
    const preview = !outputDocument.hidden;
    const customer = quote?.customer || quote?.intake?.customer || "";
    recordCustomer.textContent = customer;
    recordCustomer.title = customer;
    recordCustomerSeparator.hidden = !customer;
    const path = salesDocumentPath(preview ? 2 : recordPath.step, code, quote?.approved, linkedSalesOrder(quote));
    const kind = path.kind === "销售报价" ? "报价" : path.kind;
    recordPage.querySelector(".sales-record-kind").textContent = path.kind;
    recordPage.querySelector(".sales-record-path").setAttribute("aria-label", kind + "位置");
    recordPage.setAttribute("aria-label", path.kind + "原单");
    if (recordCode.textContent !== path.code) copyStatus.textContent = "";
    recordCode.textContent = path.code;
    recordCode.title = path.code || "";
    recordCopy.hidden = recordPage.querySelector("[data-code-separator]").hidden = !path.code;
    recordCopy.disabled = path.code === "待同步";
    recordCopy.title = recordCopy.disabled ? "等待服务器确认单号" : "复制" + kind + (kind === "报价" ? "单号" : "编号");
    recordCopy.setAttribute("aria-label", recordCopy.title);
    // Only an inquiry needs a separate product label below the breadcrumb.
    const inquiry = !preview && quote?.intake?.kind === "inquiry";
    recordStage.textContent = inquiry ? stage : "";
    recordStage.hidden = !recordStage.textContent;
    recordLine.textContent = inquiry ? label : "";
    recordLine.title = recordLine.textContent;
    recordLine.hidden = !recordLine.textContent;
    const ref = quote && ledgerQuoteId(quote);
    discuss.hidden = preview || !ref || ref !== new URLSearchParams(location.search).get("rid") ||
      !JSON.parse(document.getElementById("nodo-account")?.textContent || "{}").messages ||
      !currentQuotes().some(q => q.id === code && !q.isExample && ledgerQuoteId(q) === ref);
    if (!discuss.hidden) {
      discuss.dataset.chatKind = "quote";
      discuss.dataset.chatRef = ref;
    } else {
      delete discuss.dataset.chatKind;
      delete discuss.dataset.chatRef;
    }
    const current = preview ? ["报价单", sheetVersionLabel(outputSheet)].filter(Boolean).join(" · ") : label;
    document.title = [path.kind === "销售报价" ? current : "", customer, path.code, path.kind, "NODO"].filter(Boolean).join(" · ");
  }

  function sheetVersionLabel(sheet) {
    const round = sheet?.round && (sheet.status === "revision-preview" || sheet.status === "review-history");
    const state = { approval: "待主管审核", "revision-preview": "待审核", "review-history": "已送审记录" }[sheet?.status];
    return [sheet?.version, round ? "第 " + sheet.round + " 轮" : "", state].filter(Boolean).join(" · ");
  }

  function linkedSalesOrder(quote) {
    if (!quote?.versionId) return;
    return workbenchData.salesOrders?.find(order => !order.cancelled && order.sourceQuote?.versionId === quote.versionId);
  }

  let newOrderRequest = 0;
  function openNewOrder() {
    const dialog = document.getElementById("new-sales-order-dialog");
    if (!officeSales || !dialog || dialog.open) return;
    const choice = dialog.querySelector("#new-sales-order-choice");
    const quotes = dialog.querySelector("#new-sales-order-quote");
    choice.hidden = false;
    quotes.hidden = true;
    const direct = choice.querySelector("#new-sales-order-direct");
    direct.onclick = () => {
      dialog.close();
      window.WorkbenchArcScope.openDirectOrderEntry(document.getElementById("direct-sales-order-root"),
        id => location.assign(workspaceDestination({ project: id }, location.pathname)));
    };
    choice.querySelector("#new-sales-order-from-quote").onclick = () => {
      choice.hidden = true;
      quotes.hidden = false;
      void loadNewOrderQuotes(dialog);
    };
    dialog.showModal();
    direct.focus();
  }
  async function loadNewOrderQuotes(dialog) {
    const request = ++newOrderRequest;
    const search = dialog.querySelector("input");
    const list = dialog.querySelector("ul");
    const status = dialog.querySelector('[role="status"]');
    search.value = "";
    search.oninput = null;
    search.onkeydown = event => { if (event.key === "Enter") event.preventDefault(); };
    list.replaceChildren();
    status.textContent = "正在读取可转单报价…";
    status.hidden = false;
    search.focus();
    await readPublished();
    if (!dialog.open || request !== newOrderRequest) return;
    if (quoteServiceUnavailable) {
      status.textContent = "暂时无法读取报价，请关闭后重试。";
      return;
    }
    const records = published.filter(quote => ownsQuote(quote) && !legacyAEQuote(quote) &&
      !quote.approved.salesOrderId && !linkedSalesOrder(quote) &&
      window.WorkbenchArcScope.quoteConfirmedForOrder(quote.approved));
    const items = records.map(quote => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      const destination = salesRecordUrl(quote);
      destination.searchParams.set("action", "convert");
      link.href = destination.href;
      link.className = "document-picker-entry";
      const code = document.createElement("strong");
      const subject = document.createElement("span");
      const customer = document.createElement("small");
      code.textContent = quote.id + " · " + quote.version;
      subject.textContent = quote.subject;
      customer.textContent = quote.customer;
      link.append(code, subject, customer);
      link.addEventListener("click", event => {
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) dialog.close();
      });
      item.append(link);
      return item;
    });
    list.replaceChildren(...items);
    const filter = () => {
      const terms = search.value.trim().toLowerCase().split(/\s+/);
      for (const item of items) item.hidden = !terms.every(term => item.textContent.toLowerCase().includes(term));
      status.hidden = items.some(item => !item.hidden);
      status.textContent = items.length ? "没有匹配的报价" : "暂无已确认且未转单的报价";
    };
    search.oninput = filter;
    filter();
  }

  function renderQuoteProgress(quote) {
    if (!quote) return;
    const version = quote.approved;
    const checkingData = selectionControls?.checkingData ??
      Boolean(recordContent.querySelector(".sales-workspace.is-data-check"));
    const preview = !outputDocument.hidden && outputSheet?.status !== "review-history";
    const { steps: labels, current } = getSalesQuoteFlow(quote.stage, quote,
      preview ? 2 : checkingData ? 1 : 0, Boolean(linkedSalesOrder(quote)));
    const stage = selectionControls?.pendingRevision ? 3 : current;
    const inspecting = selectionControls?.inspectStep;
    const index = preview ? (version ? 2 : stage) : inspecting ?? stage;
    if (recordPath.quote === quote && recordPath.step !== index) {
      recordPath.step = index;
      renderRecordPath();
    }
    const product = recordPage.querySelector("#quote-current-product");
    product.textContent = index === 0 ? selectionControls?.currentProduct ?? "" : "";
    product.title = product.textContent;
    product.hidden = !product.textContent;
    const draft = selectionControls?.draftOutput;
    const legacy = !preview && recordContent.querySelector("#sales-workspace-pricing-tab:not(:disabled)");
    const enabled = labels.map((_, i) => {
      if (legacy) return i === (checkingData ? 0 : 1);
      if (i === index || outputPrecheck || savingOutput || !selectionControls?.switchStep) return false;
      if (i === 0) return true;
      if (i === 1) return selectionControls.canCheck;
      if (i === 2 && selectionControls.revisionSheet !== undefined) return selectionControls.revisionSheet;
      if (i === 2) return Boolean(version || (draft?.currentSheet && draft.generate));
      return i === stage && stage >= 3 || Boolean(version && i < stage &&
        (i === 3 || i === 4 || (i === 5 && version.contractId)));
    });
    // Viewing an earlier step does not undo progress on the document.
    const reached = reachedQuoteStep(stage, selectionControls);
    const hasProducts = Boolean((quote.selection?.lines ?? quote.intake?.lines)?.length);
    const stamp = JSON.stringify([labels, index, reached, enabled, Boolean(legacy), quote.id, hasProducts]);
    if (outputProgress.dataset.state !== stamp) {
      outputProgress.dataset.state = stamp;
      outputProgress.replaceChildren(...labels.map((text, i) => {
        const item = document.createElement("li");
        if (i === index) item.setAttribute("aria-current", "step");
        else if (i <= reached) item.className = "complete";
        if (enabled[i]) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = text;
          button.addEventListener("click", () => {
            if (legacy) {
              const tab = recordContent.querySelector(i === 0 ? "#sales-workspace-config-tab" : "#sales-workspace-pricing-tab");
              tab?.click();
              recordContent.querySelector(i === 0 ? "#sales-workspace-config-tab" : "#sales-workspace-pricing")?.focus();
              return;
            }
            if (outputPrecheck || savingOutput || !selectionControls?.switchStep) return;
            if (!outputDocument.hidden) {
              returnToQuoteDetails();
              if (!outputDocument.hidden) return;
            }
            if (i === 2 && selectionControls.revisionSheet) return selectionControls.switchStep(2);
            if (i === 2) {
              if (!outputQuote?.approved) selectionControls.switchStep(1);
              void generateOutput();
            } else if (i === 6 && linkedSalesOrder(outputQuote)) {
              location.assign(workspaceDestination({ project: linkedSalesOrder(outputQuote).id }, location.pathname));
            } else selectionControls.switchStep(i);
          });
          item.append(button);
        } else if (i > reached && i !== index) {
          item.append(salesStepHelp(text, blockedSalesStep(i, reached, hasProducts)));
        } else item.textContent = text;
        return item;
      }));
    }
    const owner = quote.owner || quote.selection?.owner || quote.intake?.owner || (ownsQuote(quote) ? salesperson : "");
    const person = recordPage.querySelector("#quote-owner");
    person.hidden = !owner;
    person.querySelector("strong").textContent = owner;
  }

  function editQuoteCustomer(quote) {
    if (!intake || quote !== outputQuote || !ownsQuote(quote)) return;
    intake.editCustomer(quote.intake, quote.id, party => {
      Object.assign(quote.intake, party);
      quote.customer = party.customer;
      if (quote.selection) Object.assign(quote.selection, party, { draftQuoteGenerated:false });
      if (recordPath.quote === quote) renderRecordPath();
      renderOutputAvailability();
      onQuoteChanged();
      try { localStorage.setItem(draftSignal, quote.intake.requestId); } catch { /* Same-tab view is current. */ }
      const message = "已同步到客户管理和本单";
      if (selectionControls?.notify) selectionControls.notify({ message });
      else window.NodoOrders.notify(message);
    });
  }

  function renderOutputAvailability() {
    const approved = Boolean(outputQuote?.versionId && outputQuote.approved.lineCount > 0 &&
      (!outputQuote.previewRecord || intakeOptions.allowQuoteSimulation));
    const draft = !outputQuote?.versionId && outputQuote?.intake?.kind === "quote" &&
      !outputQuote.selection?.review && !outputQuote.selection?.hasOfficialVersion
      ? selectionControls?.draftOutput : undefined;
    const revising = outputQuote?.stage === "revision";
    const revision = revising ? reviewControls : undefined;
    const readable = approved || Boolean(draft?.generate || revision?.generate);
    const generateReason = readable || !outputQuote ? "" : outputQuote.previewRecord ? "本地演示报价，发出与反馈均为模拟操作。" : draft?.reason
      || revision?.generateReason
      || (outputQuote.stage === "approval" ? "本版正在审核，批准后可生成正式报价单。"
        : outputQuote.stage === "revision" ? "本版已退回，请修改并重新提交审核。"
        : outputQuote.intake?.kind === "quote" && !outputQuote.intake.lines.length ? "请先添加产品，再提交报价核算。"
        : "当前还没有可生成报价单的整单核算结果或批准版本。");
    const busy = Boolean(outputPrecheck);
    const historical = recordPage.dataset.quoteHistory === "true";
    const writable = ownsQuote(outputQuote) && !historical;
    const canApprove = supervisor && !writable && outputQuote?.selection?.review?.status === "approval";
    if (approveQuote) approveQuote.hidden = returnQuote.hidden = !canApprove;
    if (reviewDetailsButton) {
      const canViewDetails = canApprove && outputSheet?.status === "approval";
      const detailsOpen = Boolean(canViewDetails && outputDocument.hidden);
      reviewDetailsButton.hidden = !canViewDetails;
      reviewDetailsButton.textContent = detailsOpen ? "返回报价单" : "报价详情";
      reviewDetailsButton.setAttribute("aria-expanded", String(detailsOpen));
    }
    outputBar.hidden = !outputQuote;
    quoteInfo.hidden = outputBar.hidden;
    const preview = !outputDocument.hidden;
    renderQuoteProgress(outputQuote);
    const deleteReason = draftDeletionReason(outputQuote);
    toolbarDelete.disabled = outputDelete.disabled = historical || Boolean(deleteReason) || deletingDraft;
    toolbarDelete.title = deleteReason || "删除报价草稿";
    const clearReason = draftClearReason(outputQuote);
    outputClear.disabled = historical || Boolean(clearReason) || clearingDraft;
    outputClear.title = clearReason || "清空报价内容";
    toolbarDelete.hidden = preview || toolbarDelete.disabled;
    outputClear.hidden = preview || outputClear.disabled;
    outputGenerate.disabled = !readable || busy || !outputDocument.hidden;
    if (outputPreviousReview) {
      const requestId = outputQuote?.requestId ?? outputQuote?.intake?.requestId;
      const selection = outputQuote?.selection ?? (requestId && findDraft(outputQuote.id, requestId)?.selection);
      outputPreviousReview.hidden = preview || !(writable && selection?.previousReviewRound);
      outputPreviousReview.disabled = busy || !outputDocument.hidden;
    }
    if (outputCheckFreight) {
      outputCheckFreight.hidden = !draft?.checkFreight || !writable || !outputDocument.hidden;
      outputCheckFreight.title = generateReason;
    }
    outputGenerate.title = generateReason || (revising ? "按已保存的修改重新生成待审核报价单"
      : approved ? "生成已批准的报价单" : "生成未审核的报价单草稿");
    outputSaveReview.hidden = !revising || !writable || preview || !reviewControls?.save;
    outputSaveReview.disabled = !reviewControls?.save;
    outputReview.hidden = !preview || !writable || !(draft || revision) || outputSheet?.status === "review-history";
    const viewingPriorReview = outputSheet?.status === "review-history";
    outputReviewButton.disabled = busy || !writable || viewingPriorReview || (revising ? !reviewControls?.open : !draft?.submit);
    outputReview.title = revising ? reviewControls?.reason ?? "正在读取退回报价。"
      : outputQuote?.stage === "approval" ? "本版已提交，等待销售主管审核。"
        : !outputQuote?.versionId
          ? draft?.submitReason || (draft ? "提交审核" : "正在读取报价。")
          : "当前版本已批准。";
    outputGenerate.hidden = selectionControls?.revisionSheet !== undefined || preview || !readable || !revising || !selectionControls?.checkingData;
    outputGenerate.textContent = busy ? "正在生成…" : "重新生成并核对";
    outputBack.hidden = !preview || outputSheet?.status === "approval"
      || (approved && !viewingPriorReview && Boolean(outputProgress.querySelector("button:not(.sales-step-help)")));
    outputBack.textContent = viewingPriorReview || approved || !writable ? "返回报价详情" : "返回修改";
    if (preview) outputPrint.hidden = outputExport.hidden = !approved;
    const editCustomer = recordPage.querySelector("#sales-output-customer-edit");
    const customerCreatedForQuote = outputQuote?.selection?.customerCreatedForQuote ?? outputQuote?.intake?.customerCreatedForQuote;
    editCustomer.hidden = preview || !(writable && customerCreatedForQuote && outputQuote?.intake?.customerId && outputQuote.stage === "selection" &&
      !outputQuote.versionId && !outputQuote.selection?.review && !outputQuote.selection?.hasOfficialVersion &&
      !outputQuote.selection?.lines.some(line => line.status === "submitted" || line.receipt));
    editCustomer.disabled = busy;
    editCustomer.onclick = editCustomer.hidden ? null : () => editQuoteCustomer(outputQuote);
    const order = linkedSalesOrder(outputQuote);
    const version = outputQuote?.approved;
    outputHistory.hidden = !quoteDetails || !outputQuote || outputQuote.isExample || !ledgerQuoteId(outputQuote);
    const locked = !writable || busy || !version || Boolean(order || version.contractId);
    const followupLabel = outputQuote?.customerOutcome === "lost" || version?.customerHold ? "恢复跟进" : "报价跟进";
    outputFollowup.textContent = followupLabel;
    outputFollowup.disabled = locked || !quoteFlowControls?.followup;
    outputFollowup.parentElement.title = !version ? "报价审核通过后可跟进"
      : !writable ? "仅报价负责人可跟进" : order ? "本版已转为销售订单" : version.contractId ? "本版已有合同"
      : followupLabel === "恢复跟进" ? "恢复本报价的跟进"
        : version.dispatch ? "登记客户反馈、输单或搁置" : "登记报价发出与客户反馈";
    if (outputSend) {
      outputSend.disabled = locked || !quoteFlowControls?.dispatch || !outputSheet?.id || Boolean(version?.dispatch);
      outputSend.hidden = outputSend.disabled;
      outputSend.title = version?.dispatch ? "本版报价已发出" : outputSend.disabled
        ? "请在报价跟进中登记实际发出信息" : "发送报价单 · 企业微信模拟";
    }
    const demonstration = outputQuote?.isExample || outputQuote?.previewRecord;
    outputContract.disabled = !quoteFlowControls?.contract || busy;
    outputContract.textContent = version?.contractId ? "查看合同" : "生成合同";
    outputContract.parentElement.title = version?.contractId ? "查看合同和审核状态"
      : !ownsQuote(outputQuote) ? "仅报价负责人可生成合同"
      : demonstration ? "演示报价不能生成合同"
      : "客户确认本版报价后可生成合同";
    const receipt = selectionControls?.inspectStep;
    outputFollowup.parentElement.hidden = preview || receipt != null || selectionControls?.pendingRevision === true || outputFollowup.disabled;
    outputContract.parentElement.hidden = Boolean(version?.contractId) || receipt != null || selectionControls?.pendingRevision === true || preview || outputContract.disabled;
    const followupStage = approved && outputContract.disabled && !order;
    outputGenerate.classList.toggle("primary", revising);
    outputFollowup.classList.toggle("primary", followupStage);
    outputContract.classList.toggle("primary", Boolean(version?.dispatch && !order));
    outputOrder.classList.toggle("primary", Boolean(order));
    outputOrder.parentElement.hidden = receipt != null || preview || !order;
    outputOrder.disabled = !order || busy;
    renderOutputNavigation(busy);
    const inReview = Boolean(outputQuote?.selection?.review);
    for (const item of selectionItems) {
      const key = item.dataset.selectionAction;
      const action = selectionControls?.actions[key];
      item.hidden = preview || !action;
      item.disabled = !action;
    }
    stepActions.hidden = !outputQuote || !stepActions.querySelector(":scope > :is(button,span):not([hidden])");
    const feedback = inReview ? reviewControls?.feedback : selectionControls?.feedback;
    const message = outputError || feedback?.text || "";
    if (message && message !== lastOutputFeedback && outputQuote) {
      if (outputError || feedback?.error) showSalesError(message);
      else if (selectionControls?.notify) selectionControls.notify({ message, tone: "success" });
      else window.NodoOrders.notify(message);
    }
    lastOutputFeedback = message;
  }

  function activeQuotes() {
    return currentQuotes().filter(quote => !legacyAEQuote(quote) && !quote.approved?.salesOrderId
      && !linkedSalesOrder(quote) && quote.customerOutcome !== "lost" && !quote.approved?.customerHold);
  }

  function renderOutputNavigation(busy) {
    const available = activeQuotes().filter(quote => quote.intake?.kind !== "inquiry")
      .sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
    const requestId = outputQuote?.requestId ?? outputQuote?.intake?.requestId;
    const index = available.findIndex(quote => requestId
      ? (quote.requestId ?? quote.intake?.requestId) === requestId
      : quote.id === outputQuote?.id);
    setDocumentPicker(recordPage.querySelector("#quote-record-picker"), available.map((quote, position) => ({
      code: [quote.id, quote.version].filter(Boolean).join(" · "),
      subject: isEmptySalesDraft(quote) ? [quote.intake.project?.name, listStage(quote).label].filter(Boolean).join(" · ") : quote.subject,
      context: quote.customer, current: position === index,
      href: salesRecordUrl(quote).href
    })), { disabled: busy, canDeleteDraft: !outputDelete.disabled });
  }

  function showOutputActions(quote) {
    outputQuote = quote.intake?.kind === "inquiry" ? null : quote;
    renderOutputAvailability();
  }

  outputReviewButton.addEventListener("click", () => {
    if (!outputDocument.hidden) {
      try {
        if (outputHasChanges()) {
          showOutputFailure("请先保存报价单修改，再提交审核。");
          outputSave.focus();
          return;
        }
      } catch (error) {
        showOutputFailure(error.message);
        return;
      }
    }
    if (outputQuote?.stage === "revision") reviewControls?.open?.(outputReviewButton);
    else selectionControls?.draftOutput?.submit?.(outputReviewButton);
  });
  outputSaveReview.addEventListener("click", () => reviewControls?.save?.());
  outputHistory.addEventListener("click", () => {
    if (!outputQuote || outputHistory.hidden) return;
    void quoteDetails.showHistory(ledgerQuoteId(outputQuote));
  });
  outputFollowup.addEventListener("click", () => quoteFlowControls?.followup?.());
  outputContract.addEventListener("click", () => quoteFlowControls?.contract?.());
  outputOrder.addEventListener("click", () => {
    const order = linkedSalesOrder(outputQuote);
    if (order) location.assign(workspaceDestination({ project: order.id }));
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
        await finishTeamReview(action.id);
        if (new URLSearchParams(location.search).get("review") === "1")
          location.assign(workspaceDestination({ view: "dashboard", todo: "approval" }) + "#home-workbench-todos");
      } catch (failure) {
        error.textContent = failure.message || "审批暂时无法提交，请重试。";
        showSalesError(error.textContent);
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
    if (error) showSalesError(message);
  }

  function draftClearReason(quote) {
    const doc = quote?.selection;
    if (!doc || quote.isExample) return "仅已保存的报价草稿可以清空内容。";
    if (draftDeletionReason(quote)) return "仅本人未提交的报价草稿可以清空内容。";
    if (!outputDocument.hidden) return "请返回报价详情后清空内容。";
    const { revision, edits, ...pricing } = doc.draftQuoteOutput ?? {};
    return doc.lines.length || doc.draftDrawings?.length || doc.previousDraftDrawings?.length ||
      Object.keys(edits ?? {}).length || Object.keys(pricing).length ? "" : "当前报价没有待清空的内容。";
  }

  outputClear.addEventListener("click", async () => {
    const quote = outputQuote;
    if (outputClear.disabled || clearDialog.open) return;
    const target = { id: draftDeletionId(quote), scope: quote.discountScope, lines: quote.selection.lines };
    clearTarget = target;
    clearStatus.textContent = "";
    clearConfirm.disabled = true;
    clearDialog.querySelector("#sales-output-clear-code").textContent = quote.id;
    clearDialog.showModal();
    try {
      const check = await window.WorkbenchArcScope.checkQuoteDraftDeletion(target.id);
      if (clearTarget !== target) return;
      if (check.lines.length !== target.lines.length || check.lines.some(({ key, revision }, index) =>
        key !== target.lines[index].key || revision !== target.lines[index].revision
      )) throw new Error("报价已更新，请刷新后重新确认清空。");
      target.token = check.token;
      clearConfirm.disabled = false;
    } catch (error) {
      if (clearTarget === target) {
        clearStatus.textContent = error.message;
        showSalesError(error.message);
      }
    }
  });

  clearCancel.addEventListener("click", () => clearDialog.close());
  clearDialog.addEventListener("close", () => { clearTarget = undefined; });
  clearDialog.addEventListener("cancel", event => {
    if (clearingDraft) event.preventDefault();
  });
  clearConfirm.addEventListener("click", async () => {
    const target = clearTarget;
    if (!target?.token || clearingDraft) return;
    clearingDraft = true;
    clearConfirm.disabled = clearCancel.disabled = true;
    clearConfirm.textContent = "正在清空…";
    clearStatus.textContent = "";
    let cleared;
    try {
      cleared = await quoteWorkspaceJson("/api/selection/quotes/" + encodeURIComponent(target.id) + "/clear-draft", {
        selectionWrite: { token: target.token },
      });
    } catch (error) {
      if (clearTarget === target) {
        clearStatus.textContent = error.message;
        showSalesError(error.message);
        clearConfirm.disabled = false;
      }
    } finally {
      clearingDraft = false;
      clearCancel.disabled = false;
      clearConfirm.textContent = "确认清空";
    }
    if (!cleared) return;

    const reopen = outputQuote?.selection?.id === target.id;
    if (reopen) closeRecord();
    stagedPreviewByQuote.delete(target.id);
    const editKey = "nodo.selection.edit." + target.id;
    try {
      sessionStorage.removeItem(editKey);
      sessionStorage.removeItem(editKey + "." + intakeOptions.ownerId);
      sessionStorage.removeItem("nodo.quote.calculation." + target.id);
      sessionStorage.removeItem("nodo.quote.sales-calculation." + target.id);
      localStorage.removeItem("nodo.quote.coefficients." + (target.scope ?? target.id));
      localStorage.setItem(selectionSignal, crypto.randomUUID());
    } catch { /* The service already cleared the quote. */ }
    const updated = acceptSelection(cleared);
    if (reopen) {
      const address = salesRecordUrl(updated);
      history.replaceState(history.state, "", address);
      openRecord(address.searchParams);
    }
    onQuoteChanged();
  });

  function dismissDeleteDialog() {
    deleteTarget = null;
    if (deleteDialog.open) deleteDialog.close();
  }

  async function openDeleteDialog(event) {
    const quote = outputQuote;
    if (draftDeletionReason(quote) || deletingDraft || deleteDialog.open) return;
    if (event.currentTarget === outputDelete) {
      documentPicker.hidePopover();
      recordPage.querySelector("#quote-record-picker").focus({ preventScroll: true });
    }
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
  }

  outputDelete.addEventListener("click", openDeleteDialog);
  toolbarDelete.addEventListener("click", openDeleteDialog);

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

    onQuoteChanged();
    if (returnToList) intakeOptions.onDeleted();
  });

  function discountInput(label, saved) {
    const input = document.createElement("input");
    input.type = "text";
    input.inputMode = "decimal";
    input.className = "sales-output-edit-control";
    input.setAttribute("aria-label", label + " 折扣");
    input.placeholder = "输入折扣";
    input.title = "请输入 0 至 1 的折扣，例：0.9 为九折";
    input.value = saved == null ? "" : String(saved);
    return input;
  }

  function readDiscount(input) {
    const value = input.value.trim();
    const valid = /^(?:0(?:\.\d{0,4})?|1(?:\.0{0,4})?|\.\d{1,4})$/.test(value);
    input.setAttribute("aria-invalid", String(!valid));
    if (!valid) throw new Error("折扣应为 0 至 1 的数字，最多四位小数。");
    return Number(value);
  }

  let projectFreightInput;

  function allocateAuditFreight(lines, cents) {
    // Match quote_flow.allocate_project_freight down to the last cent.
    const cabinets = lines.filter(line => line.productKind !== "accessory");
    const products = (cabinets.length ? cabinets : lines).filter(line => Number.isSafeInteger(line.quantity) && line.quantity > 0);
    const count = products.reduce((sum, line) => sum + BigInt(line.quantity), 0n);
    if (!count && cents) throw new Error("请先填写产品数量。");
    const shares = {};
    let remaining = cents;
    const remainders = products.map(line => {
      const key = line.lineId ?? line.key;
      const value = BigInt(cents) * BigInt(line.quantity);
      shares[key] = Number(value / count);
      remaining -= shares[key];
      return { key, remainder: value % count };
    });
    remainders.sort((a, b) => Number(b.remainder - a.remainder));
    for (const { key } of remainders.slice(0, remaining)) shares[key]++;
    return shares;
  }

  function freightChange() {
    if (!projectFreightInput) return {};
    const cents = readQuotePrice(projectFreightInput, "项目总运费");
    if (cents === (outputSheet.freightCents ?? 0)) return {};
    return { projectFreightCents: cents, freightLines: outputEditors.map(({ line }) => ({ key: line.key, revision: line.revision })) };
  }

  function outputHasChanges() {
    return collectQuoteOutputEdits().length > 0 || freightChange().projectFreightCents !== undefined;
  }

  function auditInput(label, cents) {
    const input = document.createElement("input");
    input.type = "text";
    input.inputMode = "decimal";
    input.className = "sales-output-edit-control";
    input.setAttribute("aria-label", label);
    input.value = (cents / 100).toFixed(2);
    return input;
  }

  function auditEntry(list, title, value) {
    const row = document.createElement("div");
    const label = document.createElement("dt");
    label.textContent = title;
    const amount = document.createElement("dd");
    amount.className = "tabular";
    amount.textContent = value;
    row.append(label, amount);
    list.append(row);
    return amount;
  }

  function renderAuditCosts(list, sheet, lines = sheet.lines) {
    const expanded = new Set(Array.from(list.querySelectorAll("details[open] summary"), node => node.textContent));
    list.replaceChildren();
    const money = amount => Number.isFinite(amount) ? formatAmount(amount) : "—";
    const rows = window.WorkbenchArcScope.quoteCostRows(sheet.costSummary, sheet.costs, lines);
    for (const { label, amount, details: items } of rows) {
      const estimate = amount === undefined && !items?.length &&
        (label === "材料成本" ? sheet.materialCheck : label === "辅材成本" ? sheet.supplyCheck :
          label === "人工成本" ? sheet.laborCheck : undefined);
      const cell = auditEntry(list, label, estimate
        ? (estimate.trial ? "试算" : "") + (estimate.partial ? "小计" : "") + " " + money(estimate.amount)
        : amount === undefined ? "未核算" : money(amount));
      if (!items?.length) continue;
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = label;
      details.open = expanded.has(label);
      details.append(summary);
      for (const item of items) {
        const description = document.createElement("div");
        const product = sheet.lines.find(line => (line.lineId ?? line.key) === item.lineId);
        description.textContent = [product?.name, item.name, item.specification, item.formula,
          item.unitPrice == null ? null : money(item.unitPrice) + (item.unit ? "/" + item.unit : ""),
          money(item.amount), item.note].filter(Boolean).join(" · ");
        details.append(description);
      }
      cell.previousElementSibling.replaceChildren(details);
    }
  }

  if (outputAudit) {
    const viewport = outputAudit.querySelector(".sales-output-audit-scroll");
    const nav = outputAudit.querySelector(".audit-navigation");
    const [back, next] = nav.querySelectorAll("button");
    const position = nav.querySelector("span");
    const columns = viewport.querySelector("thead tr").cells;
    function updateColumns() {
      const count = columns.length - 1;
      const end = viewport.scrollWidth - viewport.clientWidth;
      nav.hidden = count < 2 || end <= 1;
      if (nav.hidden) return;
      const width = columns[1].getBoundingClientRect().width;
      const first = Math.round(viewport.scrollLeft / width) + 1;
      const last = Math.min(count, Math.max(first, Math.round((viewport.scrollLeft + viewport.clientWidth - columns[0].offsetWidth) / width)));
      position.textContent = (first === last ? first : first + "–" + last) + " / " + count;
      back.disabled = viewport.scrollLeft <= 1;
      next.disabled = viewport.scrollLeft >= end - 1;
    }
    back.addEventListener("click", () => { viewport.scrollLeft -= columns[1].offsetWidth; });
    next.addEventListener("click", () => { viewport.scrollLeft += columns[1].offsetWidth; });
    viewport.addEventListener("scroll", updateColumns, { passive: true });
    const observer = new ResizeObserver(updateColumns);
    observer.observe(viewport);
    observer.observe(viewport.querySelector("table"));
  }

  function renderOutputAudit(sheet) {
    projectFreightInput = undefined;
    if (!outputAudit) return;
    outputAudit.querySelector(".sales-discount-trial")?.remove();
    const draft = outputEditors.length > 0;
    const review = ["review-history", "revision-preview"].includes(sheet.status);
    const trial = !draft && canUseSales && intakeOptions.ownerId && recordPage.dataset.quoteHistory !== "true"
      && (review || (sheet.id && sheet.id === outputQuote?.versionId && !sheet.contractId && !sheet.salesOrderId));
    const { headings, incomplete } = window.WorkbenchArcScope.quotePriceAuditTable(sheet);
    const table = outputAudit.querySelector("table");
    const freight = outputAudit.querySelector(".audit-project-freight");
    const freightInput = auditInput("项目总运费（元）", sheet.freightCents ?? 0);
    freight.replaceChildren("项目总运费（元）", draft || trial ? freightInput : formatAmount((sheet.freightCents ?? 0) / 100));
    if (draft) {
      projectFreightInput = freightInput;
      freightInput.addEventListener("input", updateQuoteOutputPreview);
    }
    const hint = outputAudit.querySelector("#sales-output-audit-edit-hint");
    hint.hidden = false;
    hint.textContent = "产品分项为单件面价。" + (draft || trial ? "1 不打折，0.9 打九折。运费按数量分摊，不打折。" : "") +
      (trial ? (incomplete ? "缺少面价时按送审净单价试算。" : "") + "试算不改原单。" : "");
    if (!Number.isFinite(sheet.costSummary?.["成本总价"])) hint.textContent += "成本记录不完整，暂不能计算利润。";
    const header = table.tHead.rows[0];
    header.replaceChildren();
    const body = table.tBodies[0];
    body.replaceChildren();
    const row = body.insertRow();
    table.style.setProperty("--audit-products", sheet.lines.length);
    table.parentElement.scrollLeft = 0;
    function column(title, caption) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = title;
      if (caption) {
        const small = document.createElement("small");
        small.textContent = caption;
        th.append(small);
      }
      header.append(th);
      const list = document.createElement("dl");
      row.insertCell().append(list);
      return list;
    }
    const costColumn = column("成本");
    renderAuditCosts(costColumn, sheet);
    const money = cents => cents == null ? "—" : formatAmount(cents / 100);
    const products = sheet.lines.map((line, index) => {
      const key = line.lineId ?? line.key;
      const audit = sheet.priceAudit?.[key];
      const editor = outputEditors[index];
      const label = headings[index];
      const list = column(label, line.quantity + " " + line.unit);
      const factor = audit?.factor ?? sheet.productDiscountFactors?.[key] ?? sheet.discountFactor;
      const fixed = (audit?.standalone || line.productKind === "accessory") && (line.discountable ?? audit?.discountable) === false;
      const rate = auditEntry(list, "折扣", fixed ? "不打折" : factor == null ? "—" : window.WorkbenchArcScope.discountLabel(factor) || String(factor));
      let input;
      if (!fixed && (trial || (editor && audit))) {
        const saved = audit && window.WorkbenchArcScope.quoteComponentPricing(audit, line.componentPrices).finalUnitCents === line.unitPriceCents
          ? audit.factor : undefined;
        input = discountInput(label, saved ?? (trial ? 1 : undefined));
        input.placeholder = trial ? "1" : "手动单价";
        const meaning = document.createElement("small");
        const describe = () => { meaning.textContent = window.WorkbenchArcScope.discountLabel(input.value); };
        describe();
        input.addEventListener("input", describe);
        rate.replaceChildren(input, meaning);
        if (editor) editor.describeFactor = describe;
        if (editor) {
          editor.factor = input;
          input.addEventListener("input", () => {
            editor.priceSource = "factor";
            updateQuoteOutputPreview();
          });
        }
      }
      const freightCell = auditEntry(list, "运费", money(sheet.productFreightCents?.[key] ?? 0));
      if (editor) editor.freightCell = freightCell;
      const standalone = audit?.standalone || line.productKind === "accessory";
      const name = standalone ? "附件" : line.productKind === "sheet" ? line.name : "柜体";
      auditEntry(list, name, money(line.componentPrices?.cabinet ?? audit?.cabinetCents));
      for (const part of audit?.attachments ?? []) {
        const title = [part.name, part.specification].filter(Boolean).join(" · ");
        auditEntry(list, title, money(line.componentPrices?.["attachment:" + part.id] ?? part.amountCents));
      }
      if (!standalone && line.productKind !== "sheet" && !audit?.attachments?.length) auditEntry(list, "附件", audit ? "无" : "—");
      return { key, line, input, audit, freightCell };
    });
    if (trial) renderAuditTrial(sheet, products, freightInput, costColumn);
  }

  function renderAuditTrial(sheet, products, freightInput, costColumn) {
    const storageKey = JSON.stringify(["nodo.audit.v2", intakeOptions.companyId, intakeOptions.ownerId,
      sheet.quoteId, sheet.id ?? sheet.status, sheet.round, sheet.reviewSource]);
    const controls = document.createElement("div");
    controls.className = "sales-discount-trial";
    const total = document.createElement("strong");
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    const actions = document.createElement("div");
    controls.append(total, actions, status);
    outputAudit.append(controls);
    const inputs = [freightInput, ...products.map(item => item.input).filter(Boolean)];
    const values = () => inputs.map(input => input.value.trim());
    const initial = values();
    function action(name, handler) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button";
      button.textContent = name;
      button.addEventListener("click", handler);
      actions.append(button);
      return button;
    }
    const source = sheet.reviewSource;
    const apply = source && ownsQuote(outputQuote) && action("应用到当前修改稿", async () => {
      const change = refresh();
      if (!change || apply.disabled) return;
      apply.disabled = true;
      try {
        await window.WorkbenchArcScope.saveQuoteOutput(sheet.quoteId, change);
      } catch (error) {
        status.textContent = error.message;
        showSalesError(error.message);
        apply.disabled = false;
        return;
      }
      status.textContent = "已保存，请重新生成报价单。";
      if (outputSheet === sheet) location.reload();
    });
    const save = action("保存试算", () => {
      try {
        localStorage.setItem(storageKey, JSON.stringify(values()));
        restore.disabled = false;
        status.textContent = "试算已保存到本机。";
      } catch { showSalesError("浏览器未能保存试算。"); }
    });
    const restore = action("恢复试算", () => {
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey));
        if (!Array.isArray(saved) || saved.length !== inputs.length) throw new Error();
        inputs.forEach((input, i) => { input.value = saved[i]; });
        refresh();
      } catch { showSalesError("未找到可恢复的本机试算。"); }
    });
    const reset = action("撤销试算", () => {
      inputs.forEach((input, i) => { input.value = initial[i]; });
      refresh();
    });
    try { restore.disabled = !localStorage.getItem(storageKey); }
    catch { restore.disabled = true; }
    function refresh() {
      const changed = values().some((v, i) => v !== initial[i]);
      reset.disabled = !changed;
      save.disabled = true;
      if (apply) apply.disabled = true;
      status.textContent = "";
      try {
        const cents = readQuotePrice(freightInput, "项目总运费");
        const freightChanged = cents !== (sheet.freightCents ?? 0);
        const shares = freightChanged ? allocateAuditFreight(sheet.lines, cents) : sheet.productFreightCents ?? {};
        const edits = [];
        let sum = cents;
        const trialLines = [];
        for (const { line, key, input, audit, freightCell } of products) {
          const share = shares[key] ?? 0;
          freightCell.textContent = formatAmount(share / 100);
          let unit = line.unitPriceCents;
          if (input && input.value.trim() !== input.defaultValue) {
            const factor = readDiscount(input);
            unit = audit && window.WorkbenchArcScope.quoteComponentPricing(audit, line.componentPrices).finalUnitCents === line.unitPriceCents
              ? window.WorkbenchArcScope.quoteComponentPricing(audit, line.componentPrices, factor).finalUnitCents
              : Math.round(line.unitPriceCents * Math.round(factor * 10000) / 10000);
            edits.push({ key, revision: source?.lines.find(item => item.key === key)?.revision, unitPriceCents: unit, discountFactor: factor });
          }
          const amount = unit === line.unitPriceCents ? line.amountCents : Math.round(unit * line.quantity);
          sum += amount;
          trialLines.push({ ...line, unitPriceCents: unit });
        }
        renderAuditCosts(costColumn, sheet, trialLines);
        total.textContent = changed ? "试算合计 " + formatAmount(sum / 100) : "";
        save.disabled = !changed;
        if (apply) apply.disabled = !edits.length && !freightChanged;
        return { versionId: null, reviewSource: source, revision: source?.outputRevision, edits,
          ...(freightChanged ? { projectFreightCents: cents, freightLines: source?.lines } : {}) };
      } catch (error) {
        status.textContent = error.message;
        total.textContent = "";
      }
    }
    inputs.forEach(input => {
      input.defaultValue = input.value;
      input.addEventListener("input", refresh);
      input.addEventListener("change", () => {
        if (input.getAttribute("aria-invalid") === "true") showSalesError(status.textContent);
      });
    });
    refresh();
  }

  function showGeneratedQuote(version, draft, reveal = true) {
    version = { ...version, lines: version.lines.map(line => ({
      ...line, specification: line.productKind === "accessory" || version.priceAudit?.[line.lineId]?.standalone
        ? line.specification : window.WorkbenchArcScope.cabinetSpecification(line.specification, line.productKind)?.replace(/(?<=\d)\s*mm\s*$/i, ""),
    })) };
    outputSheet = version;
    outputEditors = [];
    const reviewCopy = version.status === "revision-preview" || version.status === "review-history";
    if (outputSave) outputSave.hidden = reviewCopy || !ownsQuote(outputQuote) || recordPage.dataset.quoteHistory === "true";
    if (outputExport) outputExport.hidden = reviewCopy;
    if (outputSaveStatus) outputSaveStatus.textContent = "";
    outputTitle.textContent = ["报价单详情", reviewCopy ? sheetVersionLabel(version) : version.version].filter(Boolean).join(" · ");
    recordPage.querySelector("#sales-output-code").textContent = version.code;
    recordPage.querySelector("#sales-output-customer").textContent = version.customer;
    const dateField = recordPage.querySelector("#sales-output-date");
    if (dateField) {
      const stamp = reviewCopy ? version.date : draft ? (outputQuote.selection?.createdAt ?? outputQuote.intake?.createdAt) : version.approvedAt;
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
    const productFreight = version.productFreightCents ?? {};
    const unallocatedFreight = (version.freightCents ?? 0) - Object.values(productFreight).reduce((sum, cents) => sum + cents, 0);
    const freightRow = recordPage.querySelector("#sales-output-freight-row");
    if (freightRow) {
      freightRow.hidden = unallocatedFreight <= 0;
      freightRow.querySelector("#sales-output-freight").textContent = formatAmount(unallocatedFreight / 100);
    }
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
      const freightCents = productFreight[line.lineId ?? line.key] ?? 0;
      const delivered = deliveredUnit(line, freightCents);
      priceCell.textContent = formatAmount(delivered / 100);
      amountCell.textContent = formatAmount((line.amountCents + freightCents) / 100);
      noteCell.textContent = line.note || "—";
      if (draft && outputNatureDialog) {
        const price = document.createElement("input");
        price.type = "text";
        price.inputMode = "decimal";
        price.value = (delivered / 100).toFixed(2);
        price.setAttribute("aria-label", "第 " + (index + 1) + " 项 " + line.name + "折后单价");
        const note = document.createElement("textarea");
        note.rows = 2;
        note.value = line.note ?? "";
        note.setAttribute("aria-label", "第 " + (index + 1) + " 项 " + line.name + "备注");
        const editor = { line, price, note, amountCell, freightCents };
        price.addEventListener("input", () => {
          editor.priceSource = "unit";
          if (editor.factor) {
            editor.factor.value = "";
            editor.describeFactor();
            editor.factor.placeholder = "手动单价";
            editor.factor.removeAttribute("aria-invalid");
          }
        });
        const priceText = mountQuoteOutputEditor(priceCell, price);
        const noteText = mountQuoteOutputEditor(noteCell, note);
        outputEditors.push(Object.assign(editor, { priceText, noteText }));
      }
    }
    renderOutputAudit(version);
    if (!reveal) return;
    if (draft && !outputQuote?.selection?.review) setDraftPreviewAddress(true);
    outputScrollTop = recordBody.scrollTop;
    recordContent.hidden = true;
    outputDocument.hidden = false;
    renderRecordPath();
    recordBody.scrollTop = 0;
    outputTitle.focus({ preventScroll: true });
  }

  function sheetOpener() {
    if (!outputGenerate.hidden) return outputGenerate;
    return outputProgress.children[2]?.querySelector("button:not(.sales-step-help)")
      ?? recordContent.querySelector(".quote-generate-actions button:enabled")
      ?? recordContent.querySelector(".quote-pricing-actions .quote-primary-action");
  }

  async function generateOutput(action) {
    const previousReview = action === "previous-review";
    if (!outputQuote || (previousReview ? !outputPreviousReview || outputPreviousReview.disabled || outputPreviousReview.hidden
      : outputGenerate.disabled)) return;
    const quote = outputQuote;
    const revision = !previousReview && quote.stage === "revision";
    const draft = !previousReview && !revision && !quote.versionId;
    const draftControls = selectionControls?.draftOutput;
    const precheck = new AbortController();
    outputPrecheck = precheck;
    outputError = "";
    recordContent.inert = true;
    renderOutputAvailability();
    try {
      const requestId = quote.requestId ?? quote.intake?.requestId;
      const version = previousReview ? await quoteWorkspaceJson(
        "/api/selection/quotes/" + encodeURIComponent(requestId) + "/previous-review-sheet", { signal: precheck.signal },
      ) : revision ? await reviewControls.generate()
        : draft ? await draftControls.generate()
        : quote.previewRecord ?? await window.WorkbenchArcScope.readQuoteVersion(quote.versionId, precheck.signal);
      if (outputPrecheck !== precheck) return;
      if ((!previousReview && !revision && !draft && version.id !== quote.versionId) ||
        version.quoteId !== requestId || !version.lines?.length) {
        throw new Error("未读取到本报价版本的完整明细。");
      }
      const invalid = version.lines.find(line => !line.name || !line.unit || !Number.isFinite(line.quantity) || line.quantity <= 0
        || !Number.isSafeInteger(line.unitPriceCents) || line.unitPriceCents < 0
        || !Number.isSafeInteger(line.amountCents) || line.amountCents < 0);
      if (invalid) throw new Error((invalid.name || "报价明细") + "的数量、单位或金额待核对。");
      if (version.lines.reduce((total, line) => total + line.amountCents, version.freightCents ?? 0) !== version.amountCents) {
        throw new Error("报价明细金额与整单合计不一致，请核对本版报价。");
      }
      if (draft && !draftControls.currentSheet) await draftControls.markGenerated(version);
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
        if (outputError) (previousReview ? outputPreviousReview : sheetOpener())?.focus();
      }
    }
  }
  reviewDetailsButton?.addEventListener("click", () => {
    if (reviewDetailsButton.hidden) return;
    const showDetails = !outputDocument.hidden;
    outputDocument.hidden = showDetails;
    recordContent.hidden = !showDetails;
    renderRecordPath();
    renderOutputAvailability();
    recordBody.scrollTop = 0;
  });
  outputGenerate.addEventListener("click", () => void generateOutput());
  outputPreviousReview?.addEventListener("click", () => void generateOutput("previous-review"));
  outputCheckFreight?.addEventListener("click", () => selectionControls?.draftOutput?.checkFreight?.());
  for (const item of selectionItems) {
    item.addEventListener("click", () => selectionControls?.actions[item.dataset.selectionAction]?.());
  }
  recordPage.querySelector("#sales-output-related").addEventListener("click", () => {
    if (!outputQuote) return;
    const intake = outputQuote.intake;
    const contact = intake?.customerSnapshot?.contact;
    const order = linkedSalesOrder(outputQuote);
    const version = outputQuote.approved;
    const contract = version?.contractId;
    const customerHref = intake?.customerId
      ? workspaceDestination({ role: "sales", view: "customers", customer: intake.customerId }) : null;
    openDocumentRelations(
      { label: version ? "报价单 · " + version.version : "报价单", value: outputQuote.id },
      [
        { label: "合同", records: [{
          value: salesContractCode(contract) || "未关联合同",
          href: contract && !version?.simulation
            ? workspaceDestination({ view: "order-contracts", contract, from: "quote" }) : null
        }] },
        { label: "销售订单", records: [{
          value: order?.id || "未转单",
          href: order ? workspaceDestination({ project: order.id }) : null
        }] }
      ],
      [["客户", outputQuote.customer, customerHref], ["项目", outputQuote.subject],
        ["负责人", outputQuote.owner ?? salesperson], ["需求来源", intake?.source],
        ["期望交期", intake?.due], ["本单联系人", contact && [contact.name, contact.phone].filter(Boolean).join(" · ")],
        ["报价类型", quoteType(outputQuote)], ["关联项目", intake?.project?.name]]
    );
  });
  outputRefresh.addEventListener("click", async () => {
    outputRefresh.disabled = true;
    try { await restoreDrafts(); }
    finally { outputRefresh.disabled = false; }
  });

  function setDraftPreviewAddress(preview) {
    const url = new URL(location.href);
    if (preview) url.searchParams.set("quoteStep", "sheet");
    else url.searchParams.delete("quoteStep");
    if (url.href !== location.href) history.replaceState(history.state, "", url);
  }

  function returnToQuoteDetails() {
    if (savingOutput) return;
    try {
      if (outputHasChanges() && !window.confirm("尚未保存核对页的修改，放弃这些修改并返回吗？")) return;
    } catch (error) {
      if (!window.confirm(error.message + " 放弃核对页的修改并返回吗？")) return;
    }
    const viewingPriorReview = outputSheet?.status === "review-history";
    setDraftPreviewAddress(false);
    outputDocument.hidden = true;
    outputSheet = undefined;
    outputEditors = [];
    recordContent.hidden = false;
    renderRecordPath();
    renderOutputAvailability();
    recordBody.scrollTop = outputScrollTop;
    const focus = viewingPriorReview ? outputPreviousReview : sheetOpener();
    focus?.focus({ preventScroll: true });
  }
  outputBack?.addEventListener("click", returnToQuoteDetails);
  outputSend?.addEventListener("click", sendQuoteOutput);
  outputPrint.addEventListener("click", printQuoteOutput);
  outputExport?.addEventListener("click", () => {
    if (!outputSheet || savingOutput || exportingOutput) return;
    try {
      if (outputHasChanges()) {
        showOutputFailure("请先保存修改，再导出 Excel。");
        outputSave.focus();
        return;
      }
      if (outputSheet.quoteOutput?.orderNature) void exportQuoteOutput(outputSheet);
      else openOrderNature("export");
    } catch (error) {
      showOutputFailure(error.message);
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
    try {
      const edits = collectQuoteOutputEdits();
      const list = outputAudit?.querySelector("tbody td:first-child dl");
      if (list && outputSheet) {
        const prices = new Map(edits.map(edit => [edit.key, edit.unitPriceCents]));
        renderAuditCosts(list, outputSheet, outputSheet.lines.map(line => ({
          ...line, unitPriceCents: prices.get(line.key) ?? line.unitPriceCents
        })));
      }
    }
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
    if (!outputEditors.length) return edits;
    const { projectFreightCents } = freightChange();
    const shares = projectFreightCents === undefined ? outputSheet.productFreightCents ?? {}
      : allocateAuditFreight(outputSheet.lines, projectFreightCents);
    let total = projectFreightCents ?? outputSheet.freightCents ?? 0;
    const freightRow = recordPage.querySelector("#sales-output-freight-row");
    if (freightRow) freightRow.hidden = total <= Object.values(shares).reduce((sum, amount) => sum + amount, 0);
    for (const editor of outputEditors) {
      const { line, price, note, amountCell } = editor;
      const freightCents = shares[line.key] ?? 0;
      const change = { key: line.key, revision: line.revision };
      const audit = outputSheet.priceAudit?.[line.key];
      const factor = editor.factor && editor.priceSource !== "unit" && (editor.factor.value || editor.priceSource === "factor")
        ? readDiscount(editor.factor) : audit?.factor;
      let cents = line.unitPriceCents;
      if (editor.priceSource === "factor") {
        cents = window.WorkbenchArcScope.quoteComponentPricing(audit, line.componentPrices, factor).finalUnitCents;
        if (factor !== audit.factor) change.discountFactor = factor;
      } else if (editor.priceSource === "unit") {
        const entered = readQuotePrice(price, line.name + "的折后单价");
        cents = entered === deliveredUnit(line, editor.freightCents) ? line.unitPriceCents
          : entered - Math.round(editor.freightCents / line.quantity);
        if (cents < 0) throw new Error(line.name + "的折后单价不能低于每件分摊的运费。");
      }
      const amount = cents === line.unitPriceCents ? line.amountCents : Math.round(cents * line.quantity);
      const delivered = window.WorkbenchArcScope.quoteDeliveredUnitCents(cents, line.quantity, amount, freightCents);
      if (editor.priceSource !== "unit" || editor.freightCents !== freightCents) price.value = (delivered / 100).toFixed(2);
      editor.freightCents = freightCents;
      editor.freightCell.textContent = formatAmount(freightCents / 100);
      total += amount;
      amountCell.textContent = formatAmount((amount + freightCents) / 100);
      if (cents !== line.unitPriceCents || change.discountFactor !== undefined) change.unitPriceCents = cents;
      if (note.value !== (line.note ?? "")) change.note = note.value;
      if ("unitPriceCents" in change || "note" in change) edits.push(change);
    }
    if (!Number.isSafeInteger(total)) throw new Error("整单报价金额超出可保存范围，请核对单价。");
    outputTotal.textContent = formatAmount(total / 100);
    return edits;
  }

  function deliveredUnit(line, freightCents) {
    return window.WorkbenchArcScope.quoteDeliveredUnitCents(line.unitPriceCents, line.quantity, line.amountCents, freightCents);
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
    if (!outputSheet || savingOutput) return;
    try {
      if (!outputNatureDialog || outputQuote?.previewRecord || recordPage.dataset.quoteHistory === "true" ||
          outputSheet.status === "revision-preview" || outputSheet.status === "review-history") {
        printQuoteSheet();
        return;
      }
      if (outputHasChanges()) {
        showOutputFailure("请先保存修改，再打印报价单。");
        outputSave.focus();
        return;
      }
      if (outputSheet.quoteOutput?.orderNature) printQuoteSheet();
      else openOrderNature("print");
    } catch (error) {
      showOutputFailure(error.message);
    }
  }

  function printQuoteSheet() {
    const markup = printableQuoteAttachment();
    recordPage.querySelector(".sales-quote-print-frame")?.remove();
    const frame = document.createElement("iframe");
    frame.className = "sales-quote-print-frame";
    frame.title = "报价单打印";
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    frame.addEventListener("load", () => {
      const printWindow = frame.contentWindow;
      if (!printWindow) {
        frame.remove();
        return;
      }
      printWindow.addEventListener("afterprint", () => frame.remove(), { once: true });
      try {
        printWindow.focus();
        printWindow.print();
      } catch {
        frame.remove();
        showOutputFailure("暂时无法打开打印窗口，请重试。");
      }
    }, { once: true });
    frame.srcdoc = markup;
    recordPage.append(frame);
  }

  function printableQuoteAttachment() {
    const sheet = outputDocument.querySelector(".sales-output-sheet");
    const stylesheet = document.querySelector("#sales-output-styles, link[href*='workbench-sales.css']")?.sheet;
    const rules = Array.from(stylesheet?.cssRules ?? []);
    const print = rules.find(rule => rule instanceof CSSMediaRule && rule.conditionText === "print");
    const paper = rules.find(rule => /^@page\s+sales-quotation\b/.test(rule.cssText));
    if (!sheet || !print || !paper) throw new Error("无法读取报价单打印模板，请刷新后重试。");
    const sheetRule = rule => rule instanceof CSSStyleRule &&
      /\.sales-output-(sheet|parties|table|total|freight|edit)\b/.test(rule.selectorText);
    const layout = [...rules.filter(sheetRule), ...Array.from(print.cssRules).filter(sheetRule)]
      .map(rule => rule.cssText).join("\n");
    const typography = getComputedStyle(sheet);
    return [
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">',
      '<title>报价单</title><style>',
      ':root { font-family: ' + (typography.fontFamily || 'sans-serif') + '; font-size: ' + (typography.fontSize || '14px') +
        '; line-height: ' + (typography.lineHeight || '1.4') + '; font-synthesis: none;',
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
      paper.cssText,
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
      else showOutputFailure(message);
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
    const task = window.WorkbenchArcScope?.beginTask?.("导出报价 Excel", "加载工作簿");
    const date = recordPage.querySelector("#sales-output-date")?.textContent;
    const snapshot = { ...sheet, date, salesSizeOrder: "WHD" };
    try {
      const { buildQuoteExcel, quoteExcelFilename } = await import("./arc-segmented-control/dist/quote-excel.js?v=sales-whd");
      if (outputSheet !== sheet) return;
      task?.update(0, "整理报价与成本明细");
      const data = await buildQuoteExcel(snapshot);
      if (outputSheet !== sheet) return;
      downloadQuoteFile(data, quoteExcelMime, quoteExcelFilename(snapshot));
      outputSaveStatus.textContent = "已生成 Excel 文件。";
    } catch (error) {
      if (outputSheet === sheet) showOutputFailure("无法导出 Excel，请重试。");
      console.error("Quote Excel export failed", error);
    } finally {
      task?.end();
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
        versionId: sheet.id ?? null, revision: sheet.quoteOutput?.revision ?? 0, orderNature, edits, ...freightChange(),
      });
      if (outputSheet !== sheet) return;
      sheet.quoteOutput = result;
      if (result.projectFreightCents !== undefined) {
        sheet.freightCents = result.projectFreightCents;
        sheet.productFreightCents = result.productFreightCents ?? {};
      }
      const changes = new Map(edits.map(edit => [edit.key, edit]));
      for (const editor of outputEditors) {
        const { line, priceText, noteText } = editor;
        const edit = changes.get(line.key);
        if (edit?.unitPriceCents !== undefined) {
          if (line.unitPriceCents !== edit.unitPriceCents) line.amountCents = Math.round(edit.unitPriceCents * line.quantity);
          line.unitPriceCents = edit.unitPriceCents;
        }
        if (edit?.discountFactor !== undefined) {
          const audit = sheet.priceAudit[line.key];
          const repriced = window.WorkbenchArcScope.quoteComponentPricing(audit, undefined, edit.discountFactor);
          Object.assign(audit, { factor: edit.discountFactor, cabinetDiscountedCents: repriced.cabinetDiscountedCents,
            attachments: repriced.attachments });
          sheet.productDiscountFactors[line.key] = edit.discountFactor;
        }
        editor.priceSource = undefined;
        if (edit?.note !== undefined) line.note = edit.note;
        priceText.textContent = formatAmount(deliveredUnit(line, editor.freightCents) / 100);
        noteText.textContent = line.note || "—";
      }
      if (outputEditors.length) sheet.amountCents = sheet.lines.reduce((sum, line) => sum + line.amountCents, sheet.freightCents ?? 0);
      if (!sheet.id) selectionControls?.draftOutput?.saved(result);
      outputNatureDialog.close();
      outputSaveStatus.textContent = printing || exporting ? "" : "报价单已保存。";
      if (printing) printQuoteSheet();
      if (exporting) void exportQuoteOutput(sheet);
    } catch (error) {
      if (outputSheet !== sheet) return;
      if (outputNatureDialog.open) outputNatureMessage.textContent = error instanceof Error ? error.message : "暂时无法保存报价单。";
      else showOutputFailure("暂时无法打开打印窗口，请重试。");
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
    if (outputRelated.open && !recordPage.hidden) outputRelated.close();
    if (clearDialog.open) clearDialog.close();
    dismissDeleteDialog();
    lastOutputFeedback = "";
    if (!outputDocument.hidden) {
      outputDocument.hidden = true;
      renderRecordPath();
    }
    outputLines.replaceChildren();
    outputDocument.querySelector("[data-review-drawings]")?.remove();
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
    if (route.get("review") === "1" && supervisor && requestId) {
      void openTeamApproval(id, requestId);
      return;
    }
    const official = requestId && published.find(item => item.requestId === requestId);
    const draft = route.has("line") && !version ? findDraft(id, requestId) : undefined;
    const quote = draft ? (draft.selection?.hasOfficialVersion ? official : draft) : findQuote(id, requestId, version);
    const lines = quote && selectionLines(quote);
    const line = route.has("line") ? lines?.find(item => item.key === route.get("line"))
      : firstOpenLine(lines);
    if (!quote || (route.has("line") && !line && !quote.versionId)) {
      closeRecord();
      setRecordPath("", "");
      const message = document.createElement("p");
      message.className = "sales-record-notice";
      message.setAttribute("role", "status");
      message.textContent = !canUseSales ? "当前账号无权查看销售报价"
        : !recordsLoaded ? "正在读取报价…" : !quote && (version ? quoteServiceUnavailable : restoreFailed)
        ? "暂时无法读取这张报价，请恢复连接后刷新。" : quote ? "这张报价中找不到指定明细。"
          : version ? "找不到指定的报价版本。" : "找不到这张报价。";
      recordContent.append(message);
      if (!canUseSales || recordsLoaded) showSalesError(message.textContent);
      return;
    }

    const hasOrder = quote.approved?.salesOrderId || linkedSalesOrder(quote);
    const historical = route.get("quoteHistory") === "1" || legacyAEQuote(quote) || Boolean(hasOrder);
    if (quote.versionId) {
      if (activeRecordKey === quote.versionId && recordPage.dataset.quoteHistory === String(historical)) return;
      closeRecord();
      activeRecordKey = quote.versionId;
      recordPage.dataset.quoteHistory = String(historical);
      if (historical && !route.has("quoteHistory")) {
        history.replaceState(history.state, "", salesRecordUrl(quote, undefined, location.hash === "#customer-followup", true));
      }
      setRecordPath(quote.id, historical ? quote.version + " · 历史报价" : quote.version, quote,
        historical ? "" : listStage(quote).label);
      recordBody.scrollTop = 0;
      showOutputActions(quote);
      const focusFollowup = location.hash === "#customer-followup";
      let requestedStep = historical ? quoteHistorySteps.indexOf(route.get("quoteStep")) : -1;
      disposeRecord = window.WorkbenchArcScope.mountQuoteFlow(recordContent, {
        version: quote.approved,
        mountContract: intakeOptions.mountContract,
        orderLinked: Boolean(linkedSalesOrder(quote)),
        onSelectionControls(controls) {
          if (activeRecordKey !== quote.versionId) return;
          selectionControls = controls;
          renderOutputAvailability();
          // Use the same availability and version checks as the visible stage buttons.
          if (requestedStep >= 0 && controls?.switchStep) {
            const step = requestedStep;
            requestedStep = -1;
            requestAnimationFrame(() => {
              if (activeRecordKey !== quote.versionId) return;
              const address = new URL(location.href);
              address.searchParams.delete("quoteStep");
              history.replaceState(history.state, "", address);
              outputProgress.children[step]?.querySelector("button:not(.sales-step-help)")?.click();
            });
          }
        },
        previewRecord: quote.previewRecord,
        versions: published.filter(item => item.requestId === quote.requestId)
          .sort((a, b) => a.approved.number - b.approved.number).map(item => ({
            label: item.version, href: salesRecordUrl(item, undefined, focusFollowup, historical).href,
            current: item.versionId === quote.versionId
          })),
        focusFollowup, formatAmount, allowSimulation: Boolean(intakeOptions.allowQuoteSimulation),
        readOnly: historical || !ownsQuote(quote),
        allowLinkedOrderContract: ownsQuote(quote) && !legacyAEQuote(quote) && Boolean(linkedSalesOrder(quote)),
        onSimulateDispatch() {
          if (activeRecordKey !== quote.versionId || outputFollowup.disabled || !quoteFlowControls?.dispatch) return;
          if (outputDocument.hidden) void generateOutput("send");
          else sendQuoteOutput();
        },
        onActions(controls) {
          if (activeRecordKey !== quote.versionId) return;
          quoteFlowControls = controls;
          renderOutputAvailability();
          const next = new URL(location.href);
          if (controls?.contract && !linkedSalesOrder(quote) && next.searchParams.get("action") === "convert") {
            next.searchParams.delete("action");
            history.replaceState(history.state, "", next);
            controls.contract();
          }
        },
        onDestination(kind, id) {
          if (activeRecordKey !== quote.versionId) return;
          if (kind === "contract") {
            selectionControls?.switchStep?.(5);
            recordBody.scrollTop = 0;
            return;
          }
          location.assign(workspaceDestination({ project: id }, location.pathname));
        },
        onChanged(detail) {
          if (activeRecordKey !== quote.versionId) return;
          const projected = { ...quote, ...projectApprovedQuote(detail), isExample: Boolean(quote.isExample || detail.isExample) };
          if (detail.simulation && quote.previewRecord) {
            Object.assign(quote, projected);

            onQuoteChanged();
          }
          showOutputActions(projected);
          if (!detail.simulation) {
            if (detail.contractId) intakeOptions.onContractsChanged?.();
            publishChange(detail);
            if (!historical && detail.customerOutcome === "lost") {
              location.replace(workspaceDestination({ view: "order-sales", analysis: "quotes", quoteStatus: "lost" }, location.pathname));
            }
          }
        }
      });
      return;
    }

    const keyFor = lineKey => (quote.intake?.requestId ?? quote.id) + "." + (lineKey ?? "") + (historical ? ".history" : "");
    function syncAddress(currentLine) {
      const address = salesRecordUrl(quote, currentLine?.key, false, historical);
      if (address.href !== location.href) history.replaceState(history.state, "", address);
      const product = !historical && !quote.selection?.review && currentLine?.name;
      const stage = product ? (quoteDraftStep(quote) ? listStage(quote).label : salesLineStageLabel(currentLine))
        : quote.selection?.review || isEmptySalesDraft(quote) ? listStage(quote).label : stages[quote.stage].label;
      setRecordPath(quote.id, historical ? "历史报价" : product || stage, quote, product ? stage : "");
    }
    const openSheetInitially = route.get("quoteStep") === "sheet";
    const openAccessoryInitially = route.get("picker") === "accessory";
    syncAddress(line);
    const reviewStatus = quote.selection?.review?.status;
    if (activeRecordKey === keyFor(line?.key) && activeReviewStatus === reviewStatus) return;
    closeRecord();
    recordPage.dataset.quoteHistory = String(historical);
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
      quote, initialLine: line.key, openAccessoryInitially, openSheetInitially, formatAmount, discountScope: quote.discountScope ?? quote.intake.requestId,
      openTechnicalCostingInitially: route.get("technicalCosting") === "1",
      readOnly: historical || !ownsQuote(quote), direct: !intakeOptions.office && supervisor && ownsQuote(quote),
      initialStagedDrawing: stagedPreviewByQuote.get(quote.intake.requestId),
      onStagedDrawing: id => stagedPreviewByQuote.set(quote.intake.requestId, id),
      versions: published.filter(item => item.requestId === quote.intake.requestId)
        .sort((a, b) => b.approved.number - a.approved.number)
        .map(item => ({ label: item.version, href: salesRecordUrl(item).href })),
      onPreview() {
        if (outputQuote?.intake?.requestId === quote.intake.requestId && outputDocument.hidden) void generateOutput();
      },
      onDiscuss: discuss.hidden ? undefined : () => discuss.click(),
      onReviewControls(controls) {
        reviewControls = controls;
        renderOutputAvailability();
      },
      onSelectionControls(controls) {
        selectionControls = controls;
        if (controls && importReceipt?.id === quote.intake.requestId) {
          if (Date.now() - importReceipt.time < 15000) controls.notify({ message: importReceipt.message });
          importReceipt = undefined;
        }
        renderOutputAvailability();
      },
      onChanged(doc, notifyOtherTabs) {
        const updated = acceptSelection(doc);
        if (!outputDocument.hidden && (doc.review?.status === "approval" || doc.hasOfficialVersion)) {
          outputDocument.hidden = true;
          outputSheet = undefined;
          outputEditors = [];
          recordContent.hidden = false;
          recordBody.scrollTop = 0;
        }
        activeReviewStatus = doc.review?.status;
        const currentLine = doc.lines.find(item => keyFor(item.key) === activeRecordKey);
        syncAddress(currentLine ?? firstOpenLine(doc.lines));
        if (!doc.lines.length) {
          const emptyUrl = location.href;
          requestAnimationFrame(() => {
            if (location.href === emptyUrl) openRecord(new URL(emptyUrl).searchParams);
          });
        }
        showOutputActions(updated);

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

  async function openTeamApproval(code, id) {
    const key = "approval:" + id;
    if (activeRecordKey === key) return;
    closeRecord();
    recordPage.dataset.quoteHistory = "false";
    activeRecordKey = key;
    setRecordPath("", "待主管审核");
    const message = document.createElement("p");
    message.className = "sales-record-notice";
    message.setAttribute("role", "status");
    message.textContent = "正在读取送审报价…";
    recordContent.append(message);
    try {
      const review = await quoteWorkspaceJson("/api/workspace/reviews/" + encodeURIComponent(id));
      if (activeRecordKey !== key) return;
      if (review.code !== code || review.status !== "approval") throw new Error("该报价已处理，请返回待办。");
      const lines = review.lines.map(({ key, name, fields, unitPriceCents }) => ({
        key, name, unitPriceCents, productKind: fields.kind, unit: fields.unit,
        specification: [fields.width, fields.depth, fields.height].every(Boolean)
          ? [fields.width, fields.depth, fields.height].join(" × ") : fields.model || "",
        note: fields.quoteRemark, quantity: Number(fields.quantity),
        amountCents: Math.round(unitPriceCents * Number(fields.quantity)),
      }));
      outputQuote = { id: code, customer: review.customer, subject: review.subject, requestId: id, stage: "approval",
        ownerId: review.ownerId, selection: { id, review: { round: review.round, version: review.version, status: "approval" } } };
      message.remove();
      setRecordPath(code, "报价详情 · " + review.version + " · 待主管审核", outputQuote);
      showGeneratedQuote({ ...review, quoteId: id, lines, approvedAt: review.submittedAt }, false);
      const detail = document.createElement("div");
      detail.className = "sales-quote-document";
      const table = document.createElement("div");
      detail.append(table);
      recordContent.append(detail);
      const savedAccessories = new Map((review.accessories ?? []).map(item => [item.id, item]));
      const accessories = review.lines.flatMap(({ key, fields }) => [
        ...(fields.extras ?? []).flatMap((part, index) => part.name?.trim()
          ? [{ id: key + ":" + index, name: part.name, type: "自制件" }] : []),
        ...["accessory", "auxiliary"].flatMap(kind => (fields.catalogParts?.[kind] ?? []).map(part => ({
          id: key + ":" + part.id, name: part.name, specification: part.specification,
          price: part.price == null || part.price === "" ? undefined : Number(part.price),
          type: kind === "accessory" ? "自制件" : "采购件",
        }))),
      ].map(part => ({ ...part, ...savedAccessories.get(part.id), lineId: key })));
      const { dispose } = window.WorkbenchArcScope.mountQuoteDetailTabs(table, {
        salesDetail: { audit: review.priceAudit, costStatus: "未记录",
          renderFactor: row => window.WorkbenchArcScope.discountLabel(row.discountFactor ?? 1) },
        formatAmount, total: review.amountCents / 100,
        lines: lines.map((line, index) => {
          const fields = review.lines[index].fields;
          return {
            id: line.key, name: line.name, specification: window.WorkbenchArcScope.cabinetSpecification(line.specification, fields.kind),
            material: fields.material, cabinetMaterial: fields.cabinetMaterial, mountMaterial: fields.mountMaterial,
            quantity: line.quantity, unit: line.unit,
            type: window.WorkbenchArcScope.productDiscountType({ ...fields, model: fields.model ?? "" }, line.name)?.label
              ?? fields.series,
            discountFactor: review.productDiscountFactors?.[line.key] ?? review.discountFactor ?? 1,
            unitPrice: line.unitPriceCents / 100, amount: line.amountCents / 100,
          };
        }),
        costs: review.costs ?? [], costEmptyMessage: "该送审版本未保存成本明细。",
        accessories, productFreightCents: review.productFreightCents,
        freight: Math.max(0, (review.freightCents ?? 0) -
          Object.values(review.productFreightCents ?? {}).reduce((sum, cents) => sum + cents, 0)) / 100,
      });
      disposeRecord = dispose;
      const files = review.lines.flatMap(item => item.files.map(file => {
        const link = document.createElement("a");
        link.className = "ow-link";
        link.href = "/api/workspace/reviews/" + encodeURIComponent(id) + "/drawings/" + encodeURIComponent(file.id);
        link.textContent = item.name + " · " + file.name;
        return link;
      }));
      if (files.length) {
        const section = document.createElement("section");
        section.className = "fo-stack";
        section.dataset.reviewDrawings = "";
        const heading = document.createElement("h2");
        heading.textContent = "送审原图";
        section.append(heading, ...files);
        outputDocument.append(section);
        detail.append(section.cloneNode(true));
      }
      renderOutputAvailability();
    } catch (error) {
      if (activeRecordKey === key) message.textContent = error.message;
    }
  }

  function openCreate({ customer, customerName, opportunity } = {}) {
    intake?.open(customer, customerName, opportunity);
  }
  window.addEventListener("storage", event => {
    if (event.key === draftSignal || event.key === selectionSignal) void restoreDrafts();
  });
  window.addEventListener("focus", async () => {
    if (officeSales && recordsLoaded) { void restoreDrafts(); return; }
    if (!recordsLoaded || !await readPublished()) return;

    onQuoteChanged();
    intakeOptions.onRestored();
  });
  const quoteDetails = officeSales ? mountQuoteDetails({
    ownerId: intakeOptions.ownerId, supervisor,
    onChanged: finishTeamReview,
    onClose: intakeOptions.onDetailClosed,
    original(record) {
      if (record.salesOrder && record.state === "active") {
        return { href: workspaceDestination({ project: record.salesOrder }), label: "查看销售订单" };
      }
      const quote = record.approved ? projectApprovedQuote(record.approved)
        : { id: record.code, requestId: record.id };
      return { href: salesRecordUrl(quote, record.firstLineId, record.stage === "sent",
        Boolean(record.approved?.salesOrderId || record.approved?.customerOutcome === "lost")), label: "查看报价原单" };
    }
  }) : null;
  void restoreDrafts();

  return {
    openCreate, openNewOrder, openRecord, closeRecord, syncDetails: id => quoteDetails?.sync(id),
    refresh: restoreDrafts, refreshOrders, refreshTeamReviews, refreshOwnQuoteReviews,
    get orderSourceState() { return orderSourceState; },
    get recordsLoaded() { return recordsLoaded; },
    get quoteServiceUnavailable() { return quoteServiceUnavailable; },
    closeCreate: () => intake?.close(),
    get homeQuotes() {
      const own = workbenchRecords(activeQuotes()).filter(quote => quote.isTask);
      return [...own, ...teamReviews];
    },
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
        return { ...quote, reportProductKind: fields?.kind, reportProductSeries: fields?.series, reportProductModel: fields?.model,
          reportCustomerId: source?.customerId, reportCustomerIndustry: source?.customerIndustry,
          reportApprovedVersions: versions.get(key) };
      });
    },
    get pipelineQuotes() {
      const byRequest = new Map(workbenchRecords(currentQuotes()).map(quote => [
        quote.requestId ?? quote.intake?.requestId ?? quote.id, quote
      ]));
      return [...byRequest.values()].map(quote => ({
        ...quote, statusLabel: listStage(quote).label,
        statusTone: stages[quote.stage].tone,
        customerId: quote.intake?.customerId ?? quote.approved?.customerId ??
          (quote.requestId && findDraft(quote.id, quote.requestId)?.intake?.customerId)
      }));
    },
    get sentQuotes() { return currentSentQuotes().filter(quote => !legacyAEQuote(quote)); },
    get sentQuoteHistory() { return currentSentQuotes(); }
  };
}
