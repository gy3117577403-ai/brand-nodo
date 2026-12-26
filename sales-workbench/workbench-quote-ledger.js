"use strict";

const ledgerEndpoint = "/api/workspace/quote-ledger";
const ledgerStates = { active: "日常报价", trash: "回收站", archived: "已归档" };
const ledgerStages = {
  selection: ["待选型", 0], costing: ["待核算", 1], revision: ["待修改", 2],
  approval: ["待审批", 2], approved: ["待发出", 3], sent: ["已发出", 4]
};
const ledgerDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
});
const ledgerMoney = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });

async function quoteWorkspaceJson(path, { query, signal, selectionWrite, customerWrite } = {}) {
  const url = new URL(path, location.origin);
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(name, value);
  }
  const response = await fetch(url, {
    cache: "no-store", signal,
    ...(selectionWrite || customerWrite ? {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-NODO-Request": customerWrite ? "customers" : "selection" },
      body: JSON.stringify(customerWrite ?? selectionWrite),
    } : {}),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error ?? "报价服务暂时不可用，请稍后重试。");
  return result;
}

function ledgerElement(tag, text, className) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
}

function ledgerButton(label, click) {
  const button = ledgerElement("button", label, "button");
  button.type = "button";
  button.addEventListener("click", click);
  return button;
}

function ledgerTable(columns, data) {
  const table = ledgerElement("table", undefined, "quote-ledger-data-table");
  const header = table.createTHead().insertRow();
  for (const title of columns) {
    const cell = ledgerElement("th", title);
    cell.scope = "col";
    header.append(cell);
  }
  const body = table.createTBody();
  for (const row of data) {
    const line = body.insertRow();
    for (const value of row) line.insertCell().append(value ?? "");
  }
  return table;
}

function ledgerDateTime(value) {
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) ? ledgerDate.format(stamp) : "";
}

function mountQuoteDetails(options) {
  const drawer = document.querySelector("[data-ledger-drawer]");
  const operation = document.querySelector("[data-ledger-operation]");
  const drawerNode = name => drawer.querySelector("[data-ledger-" + name + "]");
  const operationNode = name => operation.querySelector("[data-ledger-" + name + "]");
  const operationBody = operationNode("operation-body");
  const operationNote = operationNode("operation-note");
  const drawerNote = drawerNode("drawer-note");
  const drawerBody = drawer.querySelector(".quote-ledger-dialog-body");
  const confirm = operationNode("confirm");
  const openOriginal = drawerNode("open");
  const discuss = document.createElement("button");
  if (JSON.parse(document.getElementById("nodo-account")?.textContent || "{}").messages) {
    discuss.type = "button";
    discuss.className = "button";
    discuss.textContent = "发起讨论";
    discuss.dataset.chatKind = "quote";
    drawerNode("owner").after(discuss);
  }
  const approve = drawerNode("approve");
  const returnButton = drawerNode("return");
  const returnFields = drawer.querySelector(".quote-ledger-return");
  const returnReason = drawerNode("review-reason");
  const versionSelect = drawerNode("version");
  const read = (path, query, signal) => quoteWorkspaceJson(ledgerEndpoint + path, {
    query: { scope: options.supervisor ? "all" : "mine", ...query }, signal
  });
  let activeId;
  let drawerRun;
  let drawerRecord;
  let drawerReview;
  let drawerVersion;
  let operationRun = 0;
  let confirmAction;
  let busy = false;
  let drawerBusy = false;
  function note(host, message, error = false) {
    host.hidden = !message;
    host.textContent = message;
    host.toggleAttribute("data-error", error);
  }

  function openOperation(title) {
    operationRun += 1;
    operation.querySelector("h2").textContent = title;
    operationBody.replaceChildren();
    note(operationNote, "");
    confirm.hidden = true;
    confirm.disabled = false;
    confirmAction = undefined;
    if (!operation.open) operation.showModal();
    return operationRun;
  }

  function setOperationAction(label, action) {
    confirm.textContent = label;
    confirm.hidden = false;
    confirmAction = action;
  }

  function setOperationBusy(value) {
    busy = value;
    operation.setAttribute("aria-busy", String(value));
    operation.querySelectorAll("[data-ledger-close], [data-ledger-confirm]").forEach(button => { button.disabled = value; });
  }

  async function applyOperation(action) {
    setOperationBusy(true);
    try { await action(); }
    catch (error) { note(operationNote, error.message, true); }
    finally { setOperationBusy(false); }
  }

  confirm.addEventListener("click", () => { if (confirmAction && !busy) void applyOperation(confirmAction); });
  operation.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  operation.addEventListener("close", () => { operationRun += 1; });
  drawer.addEventListener("cancel", event => { if (drawerBusy) event.preventDefault(); });
  document.querySelectorAll(".quote-ledger-dialog [data-ledger-close]").forEach(button => {
    button.addEventListener("click", () => button.closest("dialog").close());
  });

  function fmtCents(value) {
    return typeof value === "number" ? ledgerMoney.format(value / 100) + " 元" : "";
  }

  function addFacts(entries) {
    const values = [];
    for (const [label, value] of entries) {
      if (value === "" || value == null) continue;
      const group = ledgerElement("div");
      group.append(ledgerElement("dt", label), ledgerElement("dd", value));
      values.push(group);
    }
    drawerNode("facts").replaceChildren(...values);
  }

  function drawerStatus(record) {
    const state = record.state ?? "active";
    const emptyDraft = record.stage === "selection" && (record.lineCount ?? record.lines?.length) === 0;
    const [label, step] = emptyDraft ? ["待添加产品", 0] : ledgerStages[record.stage];
    const outcomes = { lost: "已失标", won: "客户已确认" };
    const activeStatus = record.salesOrder ? "已转单" : outcomes[record.approved?.versionOutcome] ?? label;
    drawerNode("stage").textContent = state === "active" ? activeStatus : ledgerStates[state];
    drawerNode("stage").dataset.stage = record.stage;
    drawerNode("owner").textContent = record.owner ? "经办人 " + record.owner : "";
    drawer.querySelectorAll(".quote-ledger-steps li").forEach((item, index) => {
      if (index === 0) item.textContent = emptyDraft ? "添加产品" : "选型";
      item.toggleAttribute("data-done", index < step);
      if (index === Math.min(step, 3)) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
  }

  function paintDrawer(record) {
    drawerRecord = record;
    drawerNode("drawer-code").textContent = record.code;
    drawer.querySelector("h2").textContent = record.subject || "报价详情";
    drawerNode("drawer-customer").textContent = record.customer;
    drawerStatus(record);
    discuss.dataset.chatRef = record.id;
    discuss.hidden = record.state === "trash" || !returnFields.hidden;
    const version = record.approved?.version ?? record.version ?? "草稿";
    const versionGroup = drawerNode("version-label");
    versionGroup.hidden = false;
    versionSelect.replaceChildren(...(record.versions?.length
      ? record.versions.map(item => new Option(item.label, item.id, false, item.id === (drawerVersion ?? record.approved?.id)))
      : [new Option(version, "")]));
    versionSelect.disabled = versionSelect.options.length < 2;

    const freight = record.approved?.freightCents ?? record.freightCents;
    addFacts([
      ["提交时间", ledgerDateTime(record.approved?.submittedAt ?? record.submittedAt)],
      ["柜子数量", (record.approved?.cabinetQuantity ?? record.cabinetQuantity)?.toString()],
      ["报价金额", fmtCents(record.approved?.amountCents ?? record.amountCents)],
      ["运费", freight ? fmtCents(freight) : ""],
      ["销售订单", record.salesOrder], ["状态更新时间", ledgerDateTime(record.changedAt)]
    ]);
    const lines = drawerReview?.lines ?? record.lines ?? [];
    const productFreight = drawerReview?.productFreightCents ?? record.approved?.productFreightCents ?? record.productFreightCents;
    const lineColumns = lines.map(line => {
      const drawings = drawerReview ? (line.files ?? []).map(file => {
        const link = ledgerElement("a", file.name);
        link.href = "/api/workspace/reviews/" + encodeURIComponent(record.id) + "/drawings/" + encodeURIComponent(file.id);
        link.download = file.name;
        return link;
      }) : [];
      const data = line.fields ?? line;
      const amount = line.unitPriceCents == null ? "" : fmtCents(line.unitPriceCents);
      const place = ledgerElement("span", undefined, "quote-ledger-drawing-links");
      place.append(...drawings);
      if (!drawings.length) place.textContent = line.drawing ?? "";
      const sizes = [data.width, data.height, data.depth];
      const dimensions = sizes.every(Boolean) ? sizes.join(" × ") + " mm" : "";
      const specification = line.specification || [data.model, dimensions, data.material].filter(Boolean).join(" · ");
      return [line.name, [data.quantity, data.unit].filter(value => value !== undefined && value !== "").join(" "),
        specification, amount, ...(productFreight ? [fmtCents(productFreight[line.key])] : []), place];
    });
    const columns = ["产品", "数量", "规格", "报价单价", ...(productFreight ? ["产品运费"] : []), "原图"];
    drawerNode("lines").replaceChildren(...(lines.length
      ? [ledgerElement("h3", "报价明细"), ledgerTable(columns, lineColumns)]
      : []));
    const owned = record.ownerId === options.ownerId;
    const active = record.state !== "trash" && record.state !== "archived";
    const review = Boolean(drawerReview && active);
    const canOpen = owned && record.state !== "trash";
    returnButton.hidden = approve.hidden = !review;
    drawerNode("review").hidden = !review;
    openOriginal.hidden = !canOpen;
    if (canOpen) {
      const target = options.original(record);
      openOriginal.href = target.href;
      openOriginal.textContent = target.label;
    }
  }

  function clearDrawer() {
    drawerRecord = drawerReview = undefined;
    returnFields.hidden = true;
    returnReason.value = "";
    returnButton.textContent = "退回修改";
    for (const name of ["drawer-code", "drawer-customer", "stage", "owner", "facts", "lines"]) {
      drawerNode(name).replaceChildren();
    }
    drawer.querySelector("h2").textContent = "报价详情";
    drawerNode("version-label").hidden = true;
    drawerNode("review").hidden = true;
    drawerNode("drawer-history").disabled = true;
    openOriginal.hidden = returnButton.hidden = approve.hidden = discuss.hidden = true;
    drawer.querySelectorAll(".quote-ledger-steps li").forEach(item => {
      item.removeAttribute("aria-current");
      item.removeAttribute("data-done");
    });
  }

  async function loadDrawer(id, versionId = null) {
    drawerRun?.abort();
    const abort = new AbortController();
    drawerRun = abort;
    drawerVersion = versionId;
    clearDrawer();
    drawerBody.scrollTop = 0;
    drawerBody.setAttribute("aria-busy", "true");
    note(drawerNote, "正在读取报价…");
    try {
      const record = await read("/" + encodeURIComponent(id), { version: versionId }, abort.signal);
      const canReview = options.supervisor && record.state === "active"
        && record.ownerId !== options.ownerId && record.stage === "approval";
      const review = canReview ? await quoteWorkspaceJson("/api/workspace/reviews/" + encodeURIComponent(id),
        { signal: abort.signal }) : undefined;
      if (abort.signal.aborted) return;
      drawerReview = review;
      paintDrawer(record);
      drawerNode("drawer-history").disabled = false;
      note(drawerNote, "");
    } catch (error) {
      if (abort.signal.aborted) return;
      note(drawerNote, error.message, true);
      drawerNote.append(" ", ledgerButton("重试", () => void loadDrawer(id, versionId)));
    } finally {
      if (!abort.signal.aborted) drawerBody.removeAttribute("aria-busy");
    }
  }

  function closeDrawer() {
    drawerRun?.abort();
    if (operation.open) operation.close();
    drawerBody.removeAttribute("aria-busy");
    clearDrawer();
    activeId = null;
  }

  function sync(id) {
    if (id === activeId) return;
    if (!id) {
      if (drawer.open) {
        drawer.close();
        closeDrawer();
      }
      return;
    }
    activeId = id;
    if (!drawer.open) drawer.showModal();
    void loadDrawer(id);
  }

  drawer.addEventListener("close", () => {
    if (drawer.open || !activeId) return;
    const closedId = activeId;
    closeDrawer();
    options.onClose(closedId);
  });
  drawerNode("drawer-history").addEventListener("click", () => {
    if (drawerRecord) void showHistory(drawerRecord.id);
  });
  versionSelect.addEventListener("change", () => {
    if (drawerRecord) void loadDrawer(drawerRecord.id, versionSelect.value);
  });

  function reviewDecision(decision) {
    const record = drawerRecord;
    const review = drawerReview;
    if (!record || !review || drawerBusy) return;
    if (decision === "return" && returnFields.hidden) {
      returnFields.hidden = false;
      discuss.hidden = true;
      returnButton.textContent = "确认退回";
      returnReason.focus();
      return;
    }
    const reason = returnReason.value.trim();
    if (decision === "return" && !reason) {
      returnReason.focus();
      note(drawerNote, "请填写退回原因。", true);
      return;
    }
    openOperation(decision === "approve" ? "确认批准报价" : "确认退回修改");
    operationBody.append(ledgerElement("p", [record.code, review.version, fmtCents(review.amountCents)].filter(Boolean).join(" · ")));
    if (reason && decision === "return") operationBody.append(ledgerElement("p", reason));
    setOperationAction(decision === "approve" ? "确认批准" : "确认退回", async () => {
      drawerBusy = true;
      discuss.disabled = true;
      try {
        await window.WorkbenchArcScope.decideQuoteReview(record.id, review.round, decision, reason);
        operation.close();
        await options.onChanged(record.id);
        if (drawer.open && activeId === record.id) await loadDrawer(record.id);
      } finally { drawerBusy = false; discuss.disabled = false; }
    });
  }
  approve.addEventListener("click", () => reviewDecision("approve"));
  returnButton.addEventListener("click", () => reviewDecision("return"));

  async function showHistory(quote) {
    const run = openOperation("操作记录");
    let offset = 0;
    let entries = [];
    const more = ledgerButton("加载更多", () => void load());
    async function load() {
      await applyOperation(async () => {
        const result = await read("/history", { quote, offset });
        if (run !== operationRun) return;
        entries = [...entries, ...result.items];
        offset = entries.length;
        const label = value => ledgerStates[value] ?? value;
        operationBody.replaceChildren(entries.length ? ledgerTable(["时间", "单号", "操作人", "操作", "变更"],
          entries.map(item => [ledgerDateTime(item.at), item.code, item.actor, item.action,
            item.before ? label(item.before) + " → " + label(item.after) : label(item.after)]))
          : ledgerElement("p", "暂无操作记录。"));
        if (result.more) operationBody.append(more);
      });
    }
    await load();
  }

  return { sync, showHistory };
}
