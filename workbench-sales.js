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

function getSalesQuoteFlow(stage) {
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
    customer: approved.customer, subject: approved.subject, owner: approved.owner, isTask: true,
    stage: approved.dispatch ? "sent" : "approved", updated: approved.dispatch?.occurredAt ?? approved.approvedAt,
    lastPendingUpdate: approved.approvedAt, issuedAt: approved.dispatch?.occurredAt,
    quantity: single ? first.quantity : null, unit: single ? first.unit : undefined,
    quantityLabel: single ? first.quantity + " " + first.unit : approved.lineCount + " 项明细",
    product: first.name, specification: first.specification, drawing: { file: first.drawing, revision: first.revision },
    unitPrice: single ? first.unitPriceCents / 100 : null, amountCents: approved.amountCents,
    material: approved.material, process: approved.process, validUntil: approved.validUntil,
    nextFollowup: approved.nextFollowup, approved,
  };
}

function salesQuoteAmount(quote) {
  if (quote.amountCents !== undefined) return quote.amountCents / 100;
  return quote.unitPrice === null || quote.quantity === null ? null : quote.unitPrice * quote.quantity;
}

function selectionLines(quote) {
  return quote.intake?.kind === "quote" && ["selection", "costing"].includes(quote.stage)
    ? quote.selection?.lines ?? quote.intake.lines : null;
}

function firstOpenLine(lines) {
  return lines?.find(line => line.status !== "submitted") ?? lines?.[0];
}

function mountSalesWorkbench(page, salesperson, formatAmount, onDraftCreated, onQuoteChanged, intakeOptions) {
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
      processor: "批准岗", amountLabel: "拟报价（含税）", action: "查看待批准报价",
      next: "批准岗核对本版报价、规格和图纸，批准后进入待发出。"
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

  const trackedQuote = { ...approvedQuoteExample, isTask: true };
  const quotes = [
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
  ];
  for (const example of quotes) example.isExample = true;
  let published = [];
  let publishedRun = 0;
  let publishedSignature = "";
  let quoteServiceUnavailable = false;

  function workingQuotes() {
    return quotes.filter(quote => !published.some(version =>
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
    return [...published, ...workbenchRecords(workingQuotes())]
      .filter(quote => quote.stage === "sent" && salesQuoteAmount(quote) !== null)
      .sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated))
      .map(quote => ({ ...quote, issuedAt: quote.updated }));
  }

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
  const recordPage = document.getElementById("sales-record");
  const recordBody = recordPage.querySelector("#sales-record-body");
  const recordLine = recordPage.querySelector("#sales-record-line");
  const documentSheet = createQuoteSheet();
  let activeRecordKey = null;
  let disposeRecord;
  let recordsLoaded = false;
  let restoreFailed = false;
  let filter = "all";
  let sentRange = null;
  let selected;

  function makeRow(quote, showSentDate) {
    const row = rowTemplate.firstElementChild.cloneNode(true);
    const stage = stages[quote.stage];
    row.dataset.quote = quote.id;
    const requestId = quote.requestId ?? quote.intake?.requestId;
    if (requestId) row.dataset.requestId = requestId;
    if (quote.versionId) row.dataset.version = quote.version;
    row.querySelector(".sales-line-link").href = salesRecordUrl(quote).href;
    fillQueueFields(row, {
      id: quote.id, customer: quote.customer, subject: quote.subject,
      version: quote.version ?? "草稿", processor: quote.owner ?? stage.processor,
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

  function addIntakeDetails(panel, record, quote) {
    panel.hidden = !record;
    panel.replaceChildren();
    if (!record) return;
    const title = document.createElement("h3");
    title.textContent = "需求明细与原图";
    const context = document.createElement("p");
    const customerContact = record.customerSnapshot?.contact;
    context.textContent = [customerContact && "本单联系人 " + [customerContact.name, customerContact.phone].filter(Boolean).join(" · "),
      record.originInquiryId && "来源询价 " + record.originInquiryId, record.project && "关联项目 " + record.project.id + " · " + record.project.name,
      record.source && "来源 " + record.source, record.due && "期望交期 " + record.due].filter(Boolean).join("　/　");
    const list = document.createElement("ul");
    for (const line of record.lines) {
      const row = document.createElement("li");
      const name = document.createElement("strong");
      name.textContent = String(line.number).padStart(2, "0") + "　" + line.name + "　·　" + line.quantity + " " + line.unit;
      if (quote && selectionLines(quote)) {
        const link = document.createElement("a");
        link.className = "sales-line-link";
        link.href = salesRecordUrl(quote, line.key).href;
        link.setAttribute("aria-label", "打开明细：" + line.name);
        link.append(name);
        row.append(link);
      } else {
        row.append(name);
      }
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
    panel.append(title);
    if (record.customerId) {
      const masterLink = document.createElement("a");
      masterLink.href = workspaceDestination({ role:"sales", view:"customers", customer:record.customerId });
      masterLink.textContent = "查看客户档案";
      panel.append(masterLink);
    }
    if (context.textContent) panel.append(context);
    panel.append(list);
  }

  function selectQuote(quote, refresh = false) {
    if (quote === selected && !refresh) return;
    selected = quote;
    for (const row of rows.children) {
      setQueueRowSelection(row, row.dataset.quote === quote?.id
        && row.dataset.requestId === (quote?.requestId ?? quote?.intake?.requestId)
        && row.dataset.version === (quote?.versionId ? quote.version : undefined));
    }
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
      revision = quote.drawing.revision ? "图版 " + quote.drawing.revision : "图版待确认";
      if (quote.version) revision += " · 对应报价 " + quote.version;
    }
    fillQueueFields(content, {
      ...quoteFields(quote),
      reference: quote.id + " / " + (quote.version ?? "草稿"),
      customer: quote.customer + " · 销售 " + (quote.owner ?? salesperson),
      quantityTitle: quote.intake ? "需求数量" : "柜体数量", quantity: quote.quantityLabel ?? quote.quantity + " 台",
      revision, processor: stage.processor, action: stage.action, next: quote.intake ? "核对各项需求的数量、规格和客户原图，再进入核算。" : stage.next
    });
    setQueueStatus(content, stage);
    content.querySelector('[data-field="amount"]').toggleAttribute("data-unpriced", salesQuoteAmount(quote) === null);
    const flow = getSalesQuoteFlow(quote.stage);
    content.querySelector(".sales-progress").replaceChildren(...flow.steps.map((name, index) => {
      const step = document.createElement("li");
      step.textContent = name;
      if (index < flow.completed) step.dataset.complete = "";
      else if (index === flow.current) step.setAttribute("aria-current", "step");
      return step;
    }));
    addIntakeDetails(content.querySelector("[data-intake-summary]"), quote.intake, quote);
    content.querySelector(".queue-document-section").hidden = Boolean(quote.intake);
    detail.replaceChildren(content);
    announcement.textContent = "已打开 " + quote.id + "，" + stage.label;
  }

  function renderQueue(preferred = selected, refresh = false) {
    const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const range = filter === "followup" ? sentRange : null;
    const source = range ? currentSentQuotes()
      : filter === "followup" ? [...published, ...workingQuotes()] : currentQuotes();
    const visible = source.filter(quote => {
      const stage = stages[quote.stage];
      if (filter !== "all" && stage.group !== filter) return false;
      if (range) {
        const issuedAt = Date.parse(quote.updated);
        if (!(issuedAt >= range.start && issuedAt < range.end)) return false;
      }
      const searchable = [quote.customer, quote.subject, quote.id, quote.version, stage.label, quote.product].join(" ").toLowerCase();
      return terms.every(term => searchable.includes(term));
    });
    if (range) visible.sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
    rows.replaceChildren(...visible.map(quote => makeRow(quote, Boolean(range))));
    count.textContent = visible.length + " 条";
    queueTitle.textContent = range ? "已发出报价" : "报价列表";
    dateColumn.textContent = range ? "发出时间" : "最近更新";
    sentRangePanel.hidden = !range;
    if (range) sentRangeText.textContent = "发出时间 · " +
      (range.from === range.through ? range.from : range.from + " 至 " + range.through);
    empty.hidden = visible.length > 0;
    empty.textContent = range
      ? (terms.length === 0 ? "这段时间暂无已发出报价" : "这段时间没有匹配的报价")
      : (filter === "followup" && terms.length === 0 ? "暂无客户跟进待办" : "没有匹配的待办");
    const choice = preferred && visible.find(quote => preferred.versionId ? quote.versionId === preferred.versionId : quote === preferred);
    selectQuote(choice ?? visible[0] ?? null, refresh);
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
  function findQuote(id, requestId, version = null) {
    if (version) return published.find(item => item.id === id && item.version === version && (!requestId || item.requestId === requestId));
    return currentQuotes().find(item => requestId ? (item.requestId ?? item.intake?.requestId) === requestId : item.id === id);
  }
  function findDraft(id, requestId) {
    return quotes.find(item => requestId ? item.intake?.requestId === requestId : item.id === id);
  }

  bindQueueRows(rows, row => selectQuote(row.dataset.version
    ? findQuote(row.dataset.quote, row.dataset.requestId, row.dataset.version)
    : findDraft(row.dataset.quote, row.dataset.requestId)));

  function createQuoteSheet() {
    const element = quoteSheetTemplate.firstElementChild.cloneNode(true);
    const message = element.querySelector("[data-sales-dispatch-status]");

    function render(quote) {
      const stage = stages[quote.stage];
      fillQueueFields(element, { ...quoteFields(quote), id: quote.id, stageLabel: stage.label });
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

  detail.addEventListener("click", event => {
    if (!selected || !event.target.closest("[data-sales-open-quote]")) return;
    openWorkspaceDestination(salesRecordUrl(selected));
  });
  function rememberDraft(draft) {
    if (quotes.some(item => item.intake?.requestId === draft.intake.requestId)) return false;
    quotes.unshift(draft);
    return true;
  }

  function acceptSelection(doc) {
    let quote = quotes.find(item => item.intake?.requestId === doc.id);
    const lines = doc.lines.map(line => ({ ...line, revision:line.revisionLabel,
      files:line.files.map(file=>({ ...file, remoteFileId:file.id })) }));
    if (!quote) {
      const first = lines[0];
      const sameUnit = lines.every(l=>l.unit===first.unit);
      const quantity = sameUnit ? lines.reduce((n,l)=>n+Number(l.quantity),0) : null;
      quote = { id:doc.code,isTask:true,customer:doc.customer,subject:doc.subject,product:first.name,version:null,unitPrice:null,
        quantity, quantityLabel:sameUnit?quantity+" "+first.unit:lines.length+" 项明细",
        drawing:first.files[0]?{file:first.files[0].name,revision:first.revision}:null, specification:[first.material,first.thickness&&first.thickness+" mm"].filter(Boolean).join(" · ") || "待确认",
        intake:{ ...doc,requestId:doc.id,kind:"quote" }, stage:"selection",updated:doc.createdAt };
      rememberDraft(quote);
    }
    if (quote.id !== doc.code && quote.intake.key) {
      void window.WorkbenchArcScope.rememberQuoteCode(quote.intake, doc.code).catch(() => {});
    }
    quote.id = doc.code;
    quote.customer = doc.customer;
    if (doc.customerId) Object.assign(quote.intake, { customer:doc.customer, customerId:doc.customerId,
      contactId:doc.contactId, customerSnapshot:doc.customerSnapshot });
    quote.intake.lines = lines;
    quote.selection = doc;
    quote.stage = doc.lines.every(l=>l.status==="submitted") ? "costing" : "selection";
    quote.updated = doc.lines.reduce((time,l)=>Date.parse(l.updated)>Date.parse(time)?l.updated:time,doc.createdAt);
    return quote;
  }
  const draftSignal = "brand-nodo.intake.changed";
  const intake = window.WorkbenchArcScope.mountQuoteIntake(page.ownerDocument.getElementById("quote-intake-root"), {
    company: intakeOptions.company, companyId: intakeOptions.companyId,
    owner: salesperson, ownerId: intakeOptions.ownerId,
    getInquiries: () => quotes.filter(item => item.intake?.kind === "inquiry"),
    getProjects: intakeOptions.getProjects,
    onCreated(draft, selection) {
      rememberDraft(draft);
      const created = selection ? acceptSelection(selection) : draft;
      search.value = "";
      applyFilter("all");
      renderQueue(created);
      onQuoteChanged();
      onDraftCreated(created.id);
      try { localStorage.setItem(draftSignal, draft.intake.requestId); }
      catch { /* The IndexedDB transaction already committed. */ }
    }
  });

  const selectionSignal = "brand-nodo.selection.changed";
  let restoreRun = 0;

  async function readPublished() {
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
    published = published.map(quote => quote.versionId === changed.versionId ? changed : quote);
    renderQueue(selected, true);
    if (activeRecordKey === changed.versionId) {
      setRecordPath(changed.id, changed.version + " · " + stages[changed.stage].label);
    }
    onQuoteChanged();
  }

  async function restoreDrafts() {
    const run = ++restoreRun;
    const [local, shared, releases] = await Promise.allSettled([
      intake.load(), window.WorkbenchArcScope.selectionQuotes(), readPublished()
    ]);
    if (run !== restoreRun) return;
    let added = releases.status === "fulfilled" && releases.value;
    if (local.status === "fulfilled") {
      for (const draft of local.value.reverse()) if (rememberDraft(draft)) added = true;
    } else {
      announcement.textContent = "无法读取此浏览器保存的报价草稿";
    }
    if (shared.status === "fulfilled") {
      for (const doc of shared.value) { acceptSelection(doc); added = true; }
    }
    restoreFailed = shared.status === "rejected" || local.status === "rejected";
    recordsLoaded = true;
    if (added) {
      renderQueue(selected, true);
      onQuoteChanged();
    }
    intakeOptions.onRestored();
  }

  function setRecordPath(code, label) {
    recordPage.querySelector("#sales-record-code").textContent = code;
    recordLine.textContent = label;
    recordLine.hidden = !label;
    recordPage.querySelector("[data-record-line]").hidden = !label;
    document.title = [label, code, "销售报价", "NODO"].filter(Boolean).join(" · ");
  }

  function closeRecord() {
    disposeRecord?.();
    disposeRecord = undefined;
    activeRecordKey = null;
    recordBody.replaceChildren();
  }

  function openRecord(route) {
    const id = route.get("quote");
    const requestId = route.get("rid");
    const version = route.get("version");
    const quote = route.has("line") && !version ? findDraft(id, requestId) : findQuote(id, requestId, version);
    const lines = quote && selectionLines(quote);
    const line = route.has("line") ? lines?.find(item => item.key === route.get("line"))
      : firstOpenLine(lines);
    if (!quote || (route.has("line") && !line)) {
      closeRecord();
      setRecordPath(id, "");
      const message = document.createElement("p");
      message.className = "sales-record-notice";
      message.setAttribute("role", "status");
      message.textContent = !recordsLoaded ? "正在读取报价…" : !quote && (version ? quoteServiceUnavailable : restoreFailed)
        ? "暂时无法读取这张报价，请恢复连接后刷新。" : quote ? "这张报价中找不到指定明细。"
          : version ? "找不到指定的报价版本。" : "找不到这张报价。";
      recordBody.append(message);
      return;
    }

    if (quote.versionId) {
      setRecordPath(quote.id, quote.version + " · " + stages[quote.stage].label);
      if (activeRecordKey === quote.versionId) return;
      closeRecord();
      activeRecordKey = quote.versionId;
      recordBody.scrollTop = 0;
      const focusFollowup = location.hash === "#customer-followup";
      disposeRecord = window.WorkbenchArcScope.mountQuoteFlow(recordBody, {
        version: quote.approved,
        versions: published.filter(item => item.requestId === quote.requestId)
          .sort((a, b) => a.approved.number - b.approved.number).map(item => ({
            label: item.version, href: salesRecordUrl(item, undefined, focusFollowup).href,
            current: item.versionId === quote.versionId
          })),
        focusFollowup, formatAmount, onChanged: publishChange
      });
      return;
    }

    const keyFor = lineKey => (quote.intake?.requestId ?? quote.id) + "." + (lineKey ?? "");
    function syncAddress(currentLine) {
      const address = salesRecordUrl(quote, currentLine?.key);
      if (address.href !== location.href) history.replaceState(history.state, "", address);
      setRecordPath(quote.id, currentLine?.name ?? stages[quote.stage].label);
    }
    syncAddress(line);
    if (activeRecordKey === keyFor(line?.key)) return;
    closeRecord();
    activeRecordKey = keyFor(line?.key);
    if (!line) {
      documentSheet.render(quote);
      recordBody.append(documentSheet.element);
      documentSheet.element.querySelector("h1").focus({ preventScroll: true });
      return;
    }
    disposeRecord = window.WorkbenchArcScope.mountQuoteSelection(recordBody, {
      quote, initialLine: line.key,
      onChanged(doc, notifyOtherTabs) {
        const updated = acceptSelection(doc);
        const currentLine = doc.lines.find(item => keyFor(item.key) === activeRecordKey);
        if (currentLine) syncAddress(currentLine);
        else setRecordPath(quote.id, "");
        renderQueue(selected || updated, true);
        onQuoteChanged();
        if (notifyOtherTabs) {
          try { localStorage.setItem(selectionSignal, crypto.randomUUID()); }
          catch { /* Other tabs can refresh from the service. */ }
        }
      },
      onLine(key) {
        const nextLine = selectionLines(quote)?.find(item => item.key === key);
        if (!nextLine) return;
        activeRecordKey = keyFor(key);
        syncAddress(nextLine);
      }
    });
  }

  function openCreate({ inquiry = false, customer } = {}) { intake.open(inquiry ? "inquiry" : "quote", customer); }
  page.querySelector("#sales-create-quote").addEventListener("click", () => openCreate());
  window.addEventListener("storage", event => {
    if (event.key === draftSignal || event.key === selectionSignal) void restoreDrafts();
  });
  window.addEventListener("focus", async () => {
    if (!recordsLoaded || !await readPublished()) return;
    renderQueue(selected, true);
    onQuoteChanged();
    intakeOptions.onRestored();
  });
  void restoreDrafts();

  renderQueue(trackedQuote);
  return {
    openCreate, openRecord, closeRecord,
    get recordsLoaded() { return recordsLoaded; },
    get quoteServiceUnavailable() { return quoteServiceUnavailable; },
    closeCreate: intake.close,
    get homeQuotes() { return workbenchRecords(currentQuotes()).filter(quote => quote.isTask); },
    get pipelineQuotes() {
      const byCode = new Map(workbenchRecords(currentQuotes()).map(quote => [quote.id, quote]));
      return [...byCode.values()].map(quote => ({
        ...quote, statusLabel: stages[quote.stage].label, statusTone: stages[quote.stage].tone,
        customerId: quote.intake?.customerId ?? (quote.requestId && findDraft(quote.id, quote.requestId)?.intake?.customerId)
      }));
    },
    get sentQuotes() { return currentSentQuotes(); },
    get currentFilter() { return filter; },
    listPosition() {
      return { filter, search: search.value, id: selected?.id, requestId: selected?.requestId ?? selected?.intake?.requestId,
        version: selected?.versionId ? selected.version : null,
        top: rows.closest(".queue-table-scroll").scrollTop, pageTop: page.scrollTop };
    },
    restoreList(position) {
      if (filters.some(button => button.dataset.salesFilter === position.filter)) applyFilter(position.filter);
      search.value = position.search;
      renderQueue(findQuote(position.id, position.requestId, position.version));
      rows.closest(".queue-table-scroll").scrollTop = position.top;
      page.scrollTop = position.pageTop;
      rows.querySelector('.queue-row-trigger[aria-pressed="true"]')?.focus({ preventScroll: true });
    },
    openRoute(id, requestedFilter, range = null, requestId = null) {
      const hadRange = Boolean(sentRange);
      sentRange = range;
      const routeFilter = range ? "followup" : requestedFilter;
      const validFilter = filters.some(button => button.dataset.salesFilter === routeFilter);
      if (validFilter || hadRange) {
        search.value = "";
        applyFilter(validFilter ? routeFilter : "all");
        renderQueue();
      }
      const quote = findQuote(id, requestId);
      if (!quote) return false;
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
        applyFilter("all");
        renderQueue(quote);
      }
      rows.querySelector(position)?.focus({ preventScroll: true });
      return true;
    }
  };
}
