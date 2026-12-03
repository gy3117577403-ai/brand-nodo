"use strict";

const approvedQuoteExample = {
  id: "S00043", customer: "青汀成套", subject: "AE-202 光伏配电柜增补", stage: "approved",
  version: "V2", quantity: 8, unitPrice: 5360, specification: "1200 × 350 × 900 mm",
  drawing: { file: "AE-202-B1.pdf", revision: "B1" }, updated: "2026-12-03T10:42:00"
};

function mountSalesWorkbench(page, salesperson, formatAmount, onDraftCreated) {
  const stages = {
    selection: {
      label: "待选型", group: "mine", tone: "amber", step: 0,
      processor: salesperson, amountLabel: "对客报价", action: "查看选型资料",
      next: "核对原图、柜体规格和选配，确认后提交核算。"
    },
    approval: {
      label: "待批准", group: "internal", tone: "blue", step: 2,
      processor: "批准岗", amountLabel: "拟报价（含税）", action: "查看待批准报价",
      next: "批准岗核对本版报价、规格和图纸，批准后进入待发出。"
    },
    approved: {
      label: "已批准待发出", group: "mine", tone: "green", step: 3,
      processor: salesperson, amountLabel: "对客报价（含税）", action: "查看批准版",
      next: "核对批准版与原图，发送后在原报价登记发出。"
    }
  };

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
    approvedQuoteExample
  ];

  const search = page.querySelector("#sales-search");
  const filters = [...page.querySelectorAll("[data-sales-filter]")];
  const rows = page.querySelector("#sales-rows");
  const count = page.querySelector("#sales-count");
  const empty = page.querySelector("#sales-empty");
  const detail = page.querySelector("#sales-quote-detail");
  const announcement = page.querySelector("#sales-selection-status");
  const rowTemplate = page.querySelector("#sales-row-template").content;
  const detailTemplate = page.querySelector("#sales-detail-template").content;
  const quoteDialog = page.querySelector("#sales-quote-dialog");
  const createDialog = page.ownerDocument.getElementById("sales-create-dialog");
  const createTitle = createDialog.querySelector("h2");
  const createClose = createDialog.querySelector(".form-heading button");
  const createForm = createDialog.querySelector("form");
  const customerInput = createForm.elements.namedItem("customer");
  const subjectInput = createForm.elements.namedItem("subject");
  let filter = "all";
  let selected;
  let nextQuoteNumber = 44;

  function makeRow(quote) {
    const row = rowTemplate.firstElementChild.cloneNode(true);
    const stage = stages[quote.stage];
    row.dataset.quote = quote.id;
    fillQueueFields(row, {
      id: quote.id, customer: quote.customer, subject: quote.subject,
      version: quote.version ?? "草稿", processor: stage.processor,
      date: formatQueueDate(quote.updated)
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

  function selectQuote(quote) {
    if (quote === selected) return;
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
      revision, processor: stage.processor, action: stage.action, next: stage.next
    });
    setQueueStatus(content, stage);
    content.querySelector('[data-field="amount"]').toggleAttribute("data-unpriced", quote.unitPrice === null);
    for (const [index, step] of [...content.querySelectorAll(".sales-progress li")].entries()) {
      if (index < stage.step) step.dataset.complete = "";
      if (index === stage.step) step.setAttribute("aria-current", "step");
    }
    detail.replaceChildren(content);
    announcement.textContent = "已打开 " + quote.id + "，" + stage.label;
  }

  function renderQueue(preferred = selected) {
    const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const visible = quotes.filter(quote => {
      const stage = stages[quote.stage];
      if (filter !== "all" && stage.group !== filter) return false;
      const searchable = [quote.customer, quote.subject, quote.id, stage.label, "AE-202"].join(" ").toLowerCase();
      return terms.every(term => searchable.includes(term));
    });
    rows.replaceChildren(...visible.map(makeRow));
    count.textContent = visible.length + " 条";
    empty.hidden = visible.length > 0;
    empty.textContent = filter === "followup" && terms.length === 0 ? "暂无客户跟进待办" : "没有匹配的待办";
    selectQuote(visible.includes(preferred) ? preferred : visible[0] ?? null);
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

  detail.addEventListener("click", event => {
    if (!selected || !event.target.closest("[data-sales-open-quote]")) return;
    quoteDialog.querySelector("h2").textContent = stages[selected.stage].action;
    fillQueueFields(quoteDialog, quoteFields(selected));
    quoteDialog.showModal();
  });

  function openCreate(title = "新建报价") {
    createTitle.textContent = title;
    createClose.setAttribute("aria-label", "关闭" + title);
    createForm.reset();
    for (const input of [customerInput, subjectInput]) input.setCustomValidity("");
    createDialog.showModal();
  }
  page.querySelector("#sales-create-quote").addEventListener("click", () => openCreate());
  for (const button of createDialog.querySelectorAll("[data-sales-close-form]")) {
    button.addEventListener("click", () => createDialog.close());
  }
  for (const input of [customerInput, subjectInput]) {
    input.addEventListener("input", () => input.setCustomValidity(""));
  }
  createForm.addEventListener("submit", event => {
    event.preventDefault();
    for (const input of [customerInput, subjectInput]) {
      if (input.value.trim()) continue;
      input.setCustomValidity("请填写有效内容");
      input.reportValidity();
      return;
    }
    const quote = {
      id: "S" + String(nextQuoteNumber++).padStart(5, "0"),
      customer: customerInput.value.trim(), subject: subjectInput.value.trim(), stage: "selection",
      version: null, unitPrice: null, drawing: null, specification: "待选型",
      quantity: createForm.elements.namedItem("quantity").valueAsNumber, updated: new Date().toISOString()
    };
    quotes.unshift(quote);
    createDialog.close();
    search.value = "";
    applyFilter("all");
    renderQueue(quote);
    if (page.hidden) onDraftCreated(quote.id);
    else rows.firstElementChild.querySelector(".queue-row-trigger").focus();
  });

  renderQueue(approvedQuoteExample);
  return {
    openCreate,
    navigation: {
      filters: filters.map(button => ({ value: button.dataset.salesFilter, label: button.textContent.trim() })),
      get quotes() {
        return quotes.map(quote => ({
          id: quote.id, subject: quote.subject, stage: quote.stage,
          label: stages[quote.stage].label, description: quote.customer + " · " + quote.id
        }));
      },
      featuredQuote: {
        ...quoteFields(approvedQuoteExample), id: approvedQuoteExample.id,
        status: stages[approvedQuoteExample.stage].label, tone: stages[approvedQuoteExample.stage].tone
      }
    },
    openRoute(id, requestedFilter) {
      if (filters.some(button => button.dataset.salesFilter === requestedFilter)) {
        search.value = "";
        applyFilter(requestedFilter);
        renderQueue();
      }
      const quote = quotes.find(item => item.id === id);
      if (!quote) return false;
      const position = '[data-quote="' + quote.id + '"] .queue-row-trigger';
      if (rows.querySelector(position)) {
        selectQuote(quote);
      } else {
        search.value = "";
        applyFilter("all");
        renderQueue(quote);
      }
      rows.querySelector(position).focus({ preventScroll: true });
      return true;
    }
  };
}
