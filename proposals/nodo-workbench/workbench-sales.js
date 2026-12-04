"use strict";

const approvedQuoteExample = {
  id: "S00043", customer: "青汀成套", subject: "AE-202 光伏配电柜增补", stage: "approved",
  version: "V2", quantity: 8, unitPrice: 5360, specification: "1200 × 350 × 900 mm",
  drawing: { file: "AE-202-B1.pdf", revision: "B1" }, updated: "2026-12-03T10:42:00"
};

const salesQuoteSteps = ["选型", "核算", "批准", "发出"];
const completedQuoteSteps = { selection: 0, costing: 1, approval: 2, approved: 3, sent: 4 };
const issuedQuoteDateFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

function getSalesQuoteFlow(stage) {
  const completed = completedQuoteSteps[stage];
  if (!Number.isInteger(completed)) return null;
  return { steps: salesQuoteSteps, current: Math.min(completed, salesQuoteSteps.length - 1), completed };
}

function quoteResultPrefix(quote) {
  return "brand-nodo.quote-flow." + quote.id + "." + quote.version + ".";
}

function readQuoteResult(quote, initialStage) {
  for (const stage of Object.keys(completedQuoteSteps).reverse()) {
    if (completedQuoteSteps[stage] < completedQuoteSteps[initialStage]) break;
    const updated = localStorage.getItem(quoteResultPrefix(quote) + stage);
    if (updated && Number.isFinite(Date.parse(updated))) return { stage, updated };
  }
  return null;
}

// Keep confirmed stages separate so a delayed approval cannot overwrite a dispatch in another tab.
function recordQuoteResult(quote, result) {
  if (!quote.version || result.id !== quote.id || result.version !== quote.version || !Object.hasOwn(completedQuoteSteps, result.stage)
    || completedQuoteSteps[result.stage] < completedQuoteSteps[quote.stage] || !Number.isFinite(Date.parse(result.updated))
    || (result.stage === quote.stage && Date.parse(result.updated) < Date.parse(quote.updated))
    || (result.stage === "sent" && quote.stage !== "approved" && quote.stage !== "sent")) return false;
  const key = quoteResultPrefix(quote) + result.stage;
  const saved = localStorage.getItem(key);
  if (!saved || !Number.isFinite(Date.parse(saved)) || (result.stage !== "sent" && Date.parse(saved) < Date.parse(result.updated))) {
    localStorage.setItem(key, result.updated);
  }
  return true;
}

function mountSalesWorkbench(page, salesperson, formatAmount, onDraftCreated, onQuoteChanged) {
  const stages = {
    selection: {
      label: "待选型", taskTitle: "报价选型", group: "mine", tone: "amber",
      processor: salesperson, amountLabel: "对客报价", action: "查看选型资料",
      next: "核对原图、柜体规格和选配，确认后提交核算。"
    },
    costing: {
      label: "待核算", taskTitle: "报价核算", group: "internal", tone: "blue",
      processor: "核算岗", amountLabel: "拟报价（含税）", action: "查看核算资料",
      next: "等待核对成本和拟报价。"
    },
    approval: {
      label: "待批准", taskTitle: "报价审批进度", group: "internal", tone: "blue",
      processor: "销售主管", amountLabel: "拟报价（含税）", action: "查看待批准报价",
      next: "销售主管核对本版报价、规格和图纸，批准后进入待发出。"
    },
    approved: {
      label: "已批准待发出", taskTitle: "报价发出登记", group: "mine", tone: "green",
      processor: salesperson, amountLabel: "对客报价（含税）", action: "查看批准版",
      next: "核对批准版与原图，发送后在原报价登记发出。"
    },
    sent: {
      label: "已发出", taskTitle: "报价发出记录", group: "followup", tone: "green",
      processor: salesperson, amountLabel: "对客报价（含税）", action: "查看已发出报价",
      next: "报价已登记发出，跟进客户反馈。"
    }
  };

  const trackedQuote = { ...approvedQuoteExample };
  const quotes = [
    {
      id: "S00041", customer: "栖岚集成", subject: "AE-202 园区配电柜询价", stage: "selection",
      version: null, quantity: 4, unitPrice: null, specification: "1000 × 300 × 801 mm，待核对",
      drawing: { file: "AE-202-A0.pdf", revision: "A0" }, updated: "2026-12-03T09:18:00"
    },
    {
      id: "S00042", customer: "砚屿机电", subject: "AE-202 设备控制柜配套", stage: "approval",
      version: "V1", quantity: 6, unitPrice: 4780, specification: "1000 × 350 × 850 mm",
      drawing: { file: "AE-202-A0.pdf", revision: "A0" }, updated: "2026-12-03T10:16:00"
    },
    trackedQuote,
    {
      id: "S00039", customer: "临湾成套", subject: "机架钣金件", stage: "sent",
      version: "V1", quantity: 32, unitPrice: 2700, specification: "M-240 · 2.0 mm",
      material: "Q235B 碳钢", process: "激光切割、折弯、喷粉",
      customerFeedback: "pending",
      updated: "2026-11-27T15:30:00+08:00", validUntil: "2026-12-04T18:00:00+08:00"
    },
    {
      id: "S00040", customer: "森浦工控", subject: "变频器散热罩", stage: "sent",
      version: "V1", quantity: 40, unitPrice: 2800, specification: "VF-180 · 1.5 mm",
      material: "5052 铝板", process: "冲孔、折弯、阳极氧化",
      customerFeedback: "pending",
      updated: "2026-11-28T16:10:00+08:00", validUntil: "2026-12-05T18:00:00+08:00"
    }
  ];
  for (const quote of quotes) quote.owner ??= salesperson;
  const initialStages = new Map(quotes.map(quote => [quote.id, { stage: quote.stage, updated: quote.updated }]));
  const recordedIds = new Set();
  function syncQuoteResult(quote) {
    const initial = initialStages.get(quote.id);
    if (!initial) return false;
    const saved = quote.version && readQuoteResult(quote, initial.stage);
    const wasRecorded = recordedIds.has(quote.id);
    if (saved) recordedIds.add(quote.id);
    else recordedIds.delete(quote.id);
    const { stage, updated } = saved || initial;
    if (quote.stage === stage && quote.updated === updated) return wasRecorded !== !!saved;
    if (stage === "sent" && quote.stage !== "sent") {
      quote.lastPendingUpdate = quote.updated;
      quote.customerFeedback ??= "pending";
    }
    Object.assign(quote, { stage, updated });
    return true;
  }
  try { quotes.forEach(syncQuoteResult); }
  catch { /* A read-only session can still show the original quotes. */ }

  const search = page.querySelector("#sales-search");
  const filters = [...page.querySelectorAll("[data-sales-filter]")];
  const rows = page.querySelector("#sales-rows");
  const count = page.querySelector("#sales-count");
  const queueTitle = page.querySelector("#sales-queue-title");
  const dateColumn = page.querySelector("#sales-date-column");
  const sentRangePanel = page.querySelector("#sales-sent-range");
  const sentRangeText = page.querySelector("#sales-sent-range-text");
  const empty = page.querySelector("#sales-empty");
  const detail = page.querySelector("#sales-quote-detail");
  const announcement = page.querySelector("#sales-selection-status");
  const rowTemplate = page.querySelector("#sales-row-template").content;
  const detailTemplate = page.querySelector("#sales-detail-template").content;
  const quoteSheetTemplate = page.querySelector("#sales-quote-sheet-template").content;
  const quoteDialog = page.querySelector("#sales-quote-dialog");
  const dialogSheet = createQuoteSheet(false);
  const taskSheet = createQuoteSheet(true);
  quoteDialog.querySelector("form").append(dialogSheet.element);
  const createDialog = page.ownerDocument.getElementById("sales-create-dialog");
  const createTitle = createDialog.querySelector("h2");
  const createClose = createDialog.querySelector(".form-heading button");
  const createForm = createDialog.querySelector("form");
  const customerInput = createForm.elements.namedItem("customer");
  const productInput = createForm.elements.namedItem("product");
  let filter = "all";
  let sentRange = null;
  let selected;
  let actionTask;
  let nextQuoteNumber = 44;

  function makeRow(quote, showSentDate) {
    const row = rowTemplate.firstElementChild.cloneNode(true);
    const stage = stages[quote.stage];
    row.dataset.quote = quote.id;
    fillQueueFields(row, {
      id: quote.id, customer: quote.customer, subject: quote.subject,
      version: quote.version ?? "草稿", processor: stage.processor,
      date: showSentDate
        ? issuedQuoteDateFormat.format(new Date(quote.updated)).replaceAll("/", "-")
        : formatQueueDate(quote.updated)
    });
    row.querySelector("time").dateTime = quote.updated;
    row.querySelector(".queue-row-trigger").title = quote.customer + " · " + quote.subject;
    setQueueStatus(row, stage);
    setQueueRowSelection(row, quote === selected);
    return row;
  }

  function quoteFields(quote) {
    const stage = stages[quote.stage];
    return {
      customer: quote.customer, subject: quote.subject, version: quote.version ?? "草稿",
      drawing: quote.drawing?.file ?? "未上传原图",
      specification: quote.specification,
      amountLabel: stage.amountLabel,
      amount: quote.unitPrice === null ? "待核算" : formatAmount(quote.unitPrice * quote.quantity),
      unitPrice: quote.unitPrice === null ? "待核算" : formatAmount(quote.unitPrice)
    };
  }

  function selectQuote(quote, refresh = false) {
    if (quote === selected && !refresh) return;
    selected = quote;
    for (const row of rows.children) setQueueRowSelection(row, row.dataset.quote === quote?.id);
    if (!quote) {
      const message = document.createElement("p");
      message.className = "queue-empty";
      message.textContent = "当前没有可查看的报价";
      detail.replaceChildren(message);
      announcement.textContent = "";
      return;
    }

    const stage = stages[quote.stage];
    const content = detailTemplate.cloneNode(true);
    let revision = "等待补齐图纸资料";
    if (quote.drawing) {
      revision = "图版 " + quote.drawing.revision;
      if (quote.version) revision += " · 对应报价 " + quote.version;
    }
    fillQueueFields(content, {
      ...quoteFields(quote),
      reference: quote.id + " / " + (quote.version ?? "草稿"),
      customer: quote.customer + " · 销售 " + salesperson,
      quantity: quote.quantity + " 台",
      revision, processor: stage.processor, action: stage.action,
      next: actionTask?.id === quote.id && actionTask.todoKinds.includes("followup") ? actionTask.next : stage.next
    });
    setQueueStatus(content, stage);
    content.querySelector('[data-field="amount"]').toggleAttribute("data-unpriced", quote.unitPrice === null);
    const flow = getSalesQuoteFlow(quote.stage);
    content.querySelector(".sales-progress").replaceChildren(...flow.steps.map((name, index) => {
      const step = document.createElement("li");
      step.textContent = name;
      if (index < flow.completed) step.dataset.complete = "";
      else if (index === flow.current) step.setAttribute("aria-current", "step");
      return step;
    }));
    detail.replaceChildren(content);
    announcement.textContent = "已打开 " + quote.id + "，" + stage.label;
  }

  function renderQueue(preferred = selected, refresh = false) {
    const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const range = filter === "followup" ? sentRange : null;
    const visible = quotes.filter(quote => {
      const stage = stages[quote.stage];
      if (filter !== "all" && stage.group !== filter) return false;
      if (range) {
        const issuedAt = Date.parse(quote.updated);
        if (quote.unitPrice === null || !(issuedAt >= range.start && issuedAt < range.end)) return false;
      }
      const searchable = [quote.customer, quote.subject, quote.id, stage.label, "AE-202"].join(" ").toLowerCase();
      return terms.every(term => searchable.includes(term));
    });
    if (range) visible.sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
    rows.replaceChildren(...visible.map(quote => makeRow(quote, Boolean(range))));
    count.textContent = visible.length + " 条";
    queueTitle.textContent = range ? "已发出报价" : "我的待办";
    dateColumn.textContent = range ? "发出时间" : "最近更新";
    sentRangePanel.hidden = !range;
    if (range) sentRangeText.textContent = "发出时间 · " + range.from + " 至 " + range.through;
    empty.hidden = visible.length > 0;
    empty.textContent = range
      ? (terms.length === 0 ? "这段时间暂无已发出报价" : "这段时间没有匹配的报价")
      : (filter === "followup" && terms.length === 0 ? "暂无客户跟进待办" : "没有匹配的待办");
    selectQuote(visible.includes(preferred) ? preferred : visible[0] ?? null, refresh);
  }

  function applyFilter(next) {
    filter = next;
    for (const button of filters) {
      button.setAttribute("aria-pressed", String(button.dataset.salesFilter === filter));
    }
  }

  for (const button of filters) {
    button.addEventListener("click", () => {
      if (button.dataset.salesFilter === filter) return;
      applyFilter(button.dataset.salesFilter);
      renderQueue();
    });
  }
  search.addEventListener("input", () => renderQueue());
  bindQueueRows(rows, row => selectQuote(quotes.find(quote => quote.id === row.dataset.quote)));

  function createQuoteSheet(inWorkbench) {
    const element = quoteSheetTemplate.firstElementChild.cloneNode(true);
    const dispatch = element.querySelector("[data-sales-dispatch]");
    const message = element.querySelector("[data-sales-dispatch-status]");
    const returnButton = element.querySelector("[data-sales-return-home]");
    let quote;
    if (inWorkbench) {
      returnButton.type = "button";
      returnButton.dataset.returnToTodos = "";
    }

    function render(nextQuote) {
      quote = nextQuote;
      const stage = stages[quote.stage];
      fillQueueFields(element, { ...quoteFields(quote), id: quote.id, stageLabel: stage.label });
      if (!inWorkbench) quoteDialog.querySelector("h2").textContent = stage.action;
      dispatch.hidden = quote.stage !== "approved";
      returnButton.textContent = inWorkbench || quote.stage === "sent" || isTaskRoute() ? "返回工作台" : "返回待办";
      message.textContent = quote.stage === "sent" ? "已登记发出 · " + formatQueueDate(quote.updated) :
        quote.stage === "approved" ? "向客户发送批准版报价后，在这里登记。" : inWorkbench ? stage.next : "";
    }

    dispatch.addEventListener("click", () => {
      if (quote?.stage !== "approved" || !element.isConnected) return;
      if (inWorkbench ? element.closest("[inert]") : !quoteDialog.open) return;
      try {
        if (!receiveQuoteResult({ id: quote.id, version: quote.version, stage: "sent", updated: new Date().toISOString() })) return;
      } catch {
        message.textContent = "未能保存发出记录，请检查浏览器存储后重试。";
        return;
      }
      returnButton.focus();
    });

    return { element, render, get quote() { return quote; } };
  }

  function openQuoteDialog(quote) {
    dialogSheet.render(quote);
    if (!quoteDialog.open) quoteDialog.showModal();
  }

  detail.addEventListener("click", event => {
    if (!selected || !event.target.closest("[data-sales-open-quote]")) return;
    openQuoteDialog(selected);
  });
  function refreshQuote(quote) {
    if (!syncQuoteResult(quote)) return;
    renderQueue(selected, true);
    if (quoteDialog.open && dialogSheet.quote === quote) dialogSheet.render(quote);
    if (taskSheet.element.isConnected && taskSheet.quote === quote) taskSheet.render(quote);
    onQuoteChanged();
  }
  // An upstream approval result and the local dispatch receipt share this read-model update.
  function receiveQuoteResult(result) {
    const quote = quotes.find(item => item.id === result.id);
    if (!quote || !recordQuoteResult(quote, result)) return false;
    refreshQuote(quote);
    return true;
  }
  quoteDialog.addEventListener("submit", event => {
    if (!event.submitter?.hasAttribute("data-sales-return-home")) return;
    if (!isTaskRoute() && dialogSheet.quote?.stage !== "sent") return;
    event.preventDefault();
    quoteDialog.close();
    returnFromTodoStage();
  });
  function isTaskRoute() {
    return new URLSearchParams(location.search).get("tab") === "task";
  }
  window.addEventListener("storage", event => {
    try {
      for (const quote of quotes) {
        if (quote.version && (event.key === null || event.key.startsWith(quoteResultPrefix(quote)))) refreshQuote(quote);
      }
    }
    catch { /* Keep the last confirmed version until the store can be read. */ }
  });

  function openCreate(title = "新建报价") {
    createTitle.textContent = title;
    createClose.setAttribute("aria-label", "关闭" + title);
    createForm.reset();
    customerInput.setCustomValidity("");
    createDialog.showModal();
  }
  page.querySelector("#sales-create-quote").addEventListener("click", () => openCreate());
  for (const button of createDialog.querySelectorAll("[data-sales-close-form]")) {
    button.addEventListener("click", () => createDialog.close());
  }
  customerInput.addEventListener("input", () => customerInput.setCustomValidity(""));
  createForm.addEventListener("submit", event => {
    event.preventDefault();
    const customer = customerInput.value.trim();
    if (!customer) {
      customerInput.setCustomValidity("请填写客户名称");
      customerInput.reportValidity();
      return;
    }
    const quote = {
      id: "S" + String(nextQuoteNumber++).padStart(5, "0"),
      customer, subject: productInput.value + " 报价", stage: "selection", owner: salesperson,
      version: null, unitPrice: null, drawing: null, specification: "待选型",
      quantity: createForm.elements.namedItem("quantity").valueAsNumber, updated: new Date().toISOString()
    };
    quotes.unshift(quote);
    initialStages.set(quote.id, { stage: quote.stage, updated: quote.updated });
    createDialog.close();
    search.value = "";
    applyFilter("all");
    renderQueue(quote);
    if (page.hidden) onDraftCreated(quote.id);
    else rows.firstElementChild.querySelector(".queue-row-trigger").focus();
  });

  renderQueue(trackedQuote);
  return {
    openCreate,
    receiveQuoteResult,
    get homeQuotes() {
      return quotes.filter(quote => quote === trackedQuote || recordedIds.has(quote.id) ||
        quote.stage === "approval" || (quote.stage === "sent" && quote.customerFeedback === "pending"));
    },
    get sentQuotes() {
      return quotes.filter(quote => quote.stage === "sent" && quote.unitPrice !== null)
        .sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated))
        .map(quote => ({ ...quote, issuedAt: quote.updated }));
    },
    navigation: {
      filters: filters.map(button => ({ value: button.dataset.salesFilter, label: button.textContent.trim() })),
      get quotes() {
        return quotes.map(quote => ({
          id: quote.id, subject: quote.subject, stage: quote.stage,
          label: stages[quote.stage].label, description: quote.customer + " · " + quote.id
        }));
      },
      get featuredQuote() {
        return { ...quoteFields(trackedQuote), id: trackedQuote.id,
          status: stages[trackedQuote.stage].label, tone: stages[trackedQuote.stage].tone };
      }
    },
    taskStage(id) {
      const quote = quotes.find(item => item.id === id);
      if (!quote) return null;
      const stage = stages[quote.stage];
      return { id, title: stage.taskTitle, label: quote.stage === "approved" ? "待发出" : stage.label, tone: stage.tone };
    },
    renderTask(id, body, task) {
      const quote = quotes.find(item => item.id === id);
      if (!quote) return;
      taskSheet.render(quote);
      if (task?.todoKinds.includes("followup")) {
        taskSheet.element.querySelector("[data-sales-dispatch-status]").textContent = task.next;
      }
      body.append(taskSheet.element);
    },
    openRoute(id, requestedFilter, range = null, task) {
      const hadRange = Boolean(sentRange);
      const refreshTask = actionTask?.id !== task?.id || actionTask?.next !== task?.next;
      actionTask = task;
      sentRange = range;
      const routeFilter = range ? "followup" : requestedFilter;
      const validFilter = filters.some(button => button.dataset.salesFilter === routeFilter);
      if (validFilter || hadRange) {
        search.value = "";
        applyFilter(validFilter ? routeFilter : "all");
        renderQueue();
      }
      const quote = quotes.find(item => item.id === id);
      if (!quote) {
        if (refreshTask) selectQuote(selected, true);
        return false;
      }
      const position = '[data-quote="' + quote.id + '"] .queue-row-trigger';
      if (rows.querySelector(position)) {
        selectQuote(quote, refreshTask);
      } else {
        if (sentRange) return false;
        search.value = "";
        applyFilter("all");
        renderQueue(quote);
      }
      rows.querySelector(position).focus({ preventScroll: true });
      if (actionTask && quote.stage === "approved") openQuoteDialog(quote);
      return true;
    }
  };
}
