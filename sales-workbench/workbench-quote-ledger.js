"use strict";

const ledgerEndpoint = "/api/workspace/quote-ledger";
const ledgerActions = { trash: "移入回收站", restore: "恢复草稿", archive: "归档报价", unarchive: "移出归档" };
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

async function quoteWorkspaceJson(path, { data, query, signal } = {}) {
  const url = new URL(path, location.origin);
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(name, value);
  }
  const response = await fetch(url, {
    cache: "no-store", signal,
    ...(data ? { method: "POST", body: JSON.stringify(data),
      headers: { "Content-Type": "application/json", "X-NODO-Request": "sales-workspace" } } : {})
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error ?? "报价服务暂时无法读取，请稍后重试。");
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

function ledgerDownload(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = ledgerElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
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

function mountQuoteLedger(page, options) {
  const drawer = page.querySelector("[data-ledger-drawer]");
  const operation = page.querySelector("[data-ledger-operation]");
  const drawerNode = name => drawer.querySelector("[data-ledger-" + name + "]");
  const operationNode = name => operation.querySelector("[data-ledger-" + name + "]");
  const toolbarButton = name => page.querySelector("[data-ledger-command=" + name + "]");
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
  const banner = page.querySelector("[data-ledger-notice]");
  const panel = page.querySelector(".quote-grid-panel");
  const read = (path = "", query, signal) => quoteWorkspaceJson(ledgerEndpoint + path, {
    query: { scope: options.scope(), ...query }, signal
  });
  const write = (path, data) => quoteWorkspaceJson(ledgerEndpoint + path, {
    data: { scope: options.scope(), ...data }
  });
  let mode = "active";
  let drawerRun;
  let drawerRecord;
  let drawerReview;
  let drawerVersion;
  let drawerIndex = -1;
  let operationRun = 0;
  let confirmAction;
  let busy = false;
  let drawerBusy = false;
  let focusSpace;

  page.querySelectorAll("[data-ledger-command], [data-ledger-office]").forEach(node => { node.hidden = false; });

  function note(host, message, error = false) {
    host.hidden = !message;
    host.textContent = message;
    host.toggleAttribute("data-error", error);
  }

  function notifyList(message, error = false) {
    note(banner, message, error);
  }

  function update(nextMode, picked) {
    mode = nextMode;
    for (const view of ["trash", "archived"]) toolbarButton(view).setAttribute("aria-pressed", String(view === mode));
    const active = mode === "active";
    const primary = toolbarButton("change");
    primary.textContent = active ? "删除" : ledgerActions[mode === "trash" ? "restore" : "unarchive"];
    primary.disabled = !picked;
    toolbarButton("archive").disabled = !picked || !active;
    toolbarButton("clear").disabled = !picked;
    toolbarButton("import").hidden = !active;
  }

  function closeMenu(button) {
    const details = button.closest("details");
    if (details) details.open = false;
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
  page.querySelectorAll(".quote-ledger-dialog [data-ledger-close]").forEach(button => {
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
    const [label, step] = ledgerStages[record.stage];
    const outcomes = { lost: "已失标", won: "客户已确认" };
    const activeStatus = record.salesOrder ? "已转单" : outcomes[record.approved?.versionOutcome] ?? label;
    drawerNode("stage").textContent = state === "active" ? activeStatus : ledgerStates[state];
    drawerNode("stage").dataset.stage = record.stage;
    drawerNode("owner").textContent = record.owner ? "经办人 " + record.owner : "";
    drawer.querySelectorAll(".quote-ledger-steps li").forEach((item, index) => {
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
    const available = options.visible();
    drawerIndex = available.findIndex(row => (row.requestId ?? row.intake?.requestId) === record.id);
    drawerNode("position").textContent = drawerIndex < 0 ? "" : (drawerIndex + 1) + " / " + available.length;
    drawerNode("previous").disabled = drawerIndex <= 0;
    drawerNode("next").disabled = drawerIndex < 0 || drawerIndex + 1 >= available.length;
    const versionGroup = drawerNode("version-label");
    versionGroup.hidden = false;
    versionSelect.replaceChildren(...(record.versions?.length
      ? record.versions.map(item => new Option(item.label, item.id, false, item.id === (drawerVersion ?? record.approved?.id)))
      : [new Option(version, "")]));
    versionSelect.disabled = versionSelect.options.length < 2;

    addFacts([
      ["提交时间", ledgerDateTime(record.approved?.submittedAt ?? record.submittedAt)],
      ["柜子数量", (record.approved?.cabinetQuantity ?? record.cabinetQuantity)?.toString()],
      ["报价金额", fmtCents(record.approved?.amountCents ?? record.amountCents)],
      ["销售订单", record.salesOrder], ["状态更新时间", ledgerDateTime(record.changedAt)]
    ]);
    const lines = drawerReview?.lines ?? record.lines ?? [];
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
        specification, amount, place];
    });
    drawerNode("lines").replaceChildren(...(lines.length
      ? [ledgerElement("h3", "报价明细"), ledgerTable(["产品", "数量", "规格", "报价单价", "原图"], lineColumns)]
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
    const stateButton = drawerNode("drawer-action");
    const drawerAction = record.state === "trash" ? "restore" : record.state === "archived" ? "unarchive" : "";
    stateButton.hidden = !drawerAction;
    stateButton.textContent = drawerAction ? ledgerActions[drawerAction] : "";
    stateButton.onclick = drawerAction ? () => void change(drawerAction, [record.id]) : null;
  }

  async function loadDrawer(record, versionId, { reset = true, switching = false } = {}) {
    drawerRun?.abort();
    const abort = new AbortController();
    drawerRun = abort;
    drawerVersion = versionId ?? null;
    if (reset) {
      drawerReview = undefined;
      returnFields.hidden = true;
      returnReason.value = "";
      returnButton.textContent = "退回修改";
    }
    const started = performance.now();
    drawerBody.setAttribute("aria-busy", "true");
    if (switching) drawerBody.scrollTop = 0;
    paintDrawer(record);
    note(drawerNote, "正在读取报价…");
    try {
      const result = await read("/" + encodeURIComponent(record.id), { version: drawerVersion }, abort.signal);
      const canReview = options.supervisor && mode === "active" && result.state === "active"
        && result.ownerId !== options.ownerId && result.stage === "approval";
      if (canReview) drawerReview = await quoteWorkspaceJson("/api/workspace/reviews/" + encodeURIComponent(record.id),
        { signal: abort.signal });
      if (abort.signal.aborted) return;
      paintDrawer(result);
      note(drawerNote, "");
    } catch (error) {
      if (abort.signal.aborted) return;
      note(drawerNote, error.message, true);
      drawerNote.append(" ", ledgerButton("重试", () => void loadDrawer(record, versionId)));
    } finally {
      if (!abort.signal.aborted) {
        drawerBody.removeAttribute("aria-busy");
        if (switching || performance.now() - started >= 200) {
          window.WorkbenchArcScope?.workspaceMotion?.change(drawerBody);
        }
      }
    }
  }

  function showQuote(quote) {
    if (!quote) return;
    const id = quote.requestId ?? quote.intake?.requestId;
    if (!id) return;
    const preview = { id, code: quote.id, subject: quote.subject, customer: quote.customer,
      ownerId: quote.ownerId ?? quote.intake?.ownerId ?? options.ownerId, owner: quote.owner ?? quote.intake?.owner,
      approved: quote.approved, version: quote.version, stage: quote.stage, state: mode };
    const switching = drawer.open && drawerRecord?.id !== id;
    if (!drawer.open) drawer.showModal();
    void loadDrawer(preview, quote.versionId, { switching });
  }

  drawer.addEventListener("close", () => {
    drawerRun?.abort();
    drawerBody.removeAttribute("aria-busy");
    drawerReview = undefined;
    const current = drawerRecord;
    requestAnimationFrame(() => { if (!page.hidden && current) options.focusRow(current.id); });
  });
  drawerNode("previous").addEventListener("click", () => showQuote(options.visible()[drawerIndex - 1]));
  drawerNode("next").addEventListener("click", () => showQuote(options.visible()[drawerIndex + 1]));
  drawerNode("drawer-history").addEventListener("click", () => void showHistory(drawerRecord.id));
  versionSelect.addEventListener("change", () => {
    void loadDrawer(drawerRecord, versionSelect.value, { switching: true });
  });
  openOriginal.addEventListener("click", () => drawer.close());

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
        const message = decision === "approve" ? "报价已批准" : "报价已退回修改";
        await options.onChanged();
        await loadDrawer(record, undefined);
        notifyList(message + " · " + record.code);
      } finally { drawerBusy = false; discuss.disabled = false; }
    });
  }
  approve.addEventListener("click", () => reviewDecision("approve"));
  returnButton.addEventListener("click", () => reviewDecision("return"));

  function showChangeResult(items, applied = false) {
    const count = items.filter(item => item.status === (applied ? "applied" : "ready")).length;
    note(operationNote, (applied ? "已处理 " : "可处理 ") + count + " 条 · 跳过 " + (items.length - count) + " 条");
    operationBody.replaceChildren(ledgerTable(["报价单号", "结果"], items.map(item => [
      item.code ?? "所选记录", item.reason ?? (applied ? "已完成" : "可执行")
    ])));
  }

  async function change(action, ids) {
    if (!ids.length) return;
    const run = openOperation(ledgerActions[action]);
    note(operationNote, "正在核对 " + ids.length + " 条报价…");
    await applyOperation(async () => {
      const { items } = await write("/changes", { action, items: ids.map(id => ({ id })) });
      if (run !== operationRun) return;
      showChangeResult(items);
      const ready = items.filter(item => item.status === "ready");
      if (!ready.length) return;
      setOperationAction("确认" + ledgerActions[action], async () => {
        const response = await write("/changes", { action, apply: true, items: ready.map(({ id, token }) => ({ id, token })) });
        const completed = new Map(response.items.map(item => [item.id, item]));
        showChangeResult(items.map(item => completed.get(item.id) ?? item), true);
        confirm.hidden = true;
        options.clearSelection();
        await options.onChanged();
        if (drawer.open) await loadDrawer(drawerRecord, drawerVersion);
      });
    });
  }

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

  const importFields = [
    ["code", "报价编号", ["报价编号", "报价单号"]],
    ["customer", "客户全称", ["客户全称", "客户"], true],
    ["subject", "项目名称", ["项目名称", "项目"], true],
    ["product", "产品名称", ["产品名称", "产品", "明细名称"], true],
    ["quantity", "数量", ["数量", "柜子数量", "产品数量"], true],
    ["unit", "单位", ["单位", "计量单位"], true]
  ];
  const excel = () => import("./arc-segmented-control/dist/quote-excel.js?v=ledger-1");

  function openImport() {
    const run = openOperation("导入报价");
    const sheet = ledgerElement("input");
    sheet.type = "file";
    sheet.accept = ".xlsx";
    sheet.setAttribute("aria-label", "选择 Excel 报价文件");
    const mapping = ledgerElement("div", undefined, "quote-ledger-mapping");
    const results = ledgerElement("div", undefined, "quote-ledger-import-results");
    const nextCode = new Set();
    let cols = [];
    let marked = [];
    let batch;
    let selections;
    let parsed;

    function inputRows() {
      return parsed.rows.map(row => ({
        line: row.line,
        ...Object.fromEntries(importFields.map(([key], index) => [
          key, selections[index].value === "" ? "" : row.cells[Number(selections[index].value)] ?? ""
        ])),
        newCode: nextCode.has(row.line)
      }));
    }

    function paintResults(items, applied = false) {
      const ready = items.filter(item => item.status === (applied ? "applied" : "ready")).length;
      note(operationNote, (applied ? "已导入 " : "可导入 ") + ready + " 行 · 跳过 " + (items.length - ready) + " 行");
      results.replaceChildren(ledgerTable(["Excel 行号", "客户", "项目", "报价编号", "结果", "同号处理"],
        items.map(item => {
          const duplicateChoice = ledgerElement("label");
          if (!applied && item.duplicate) {
            const check = ledgerElement("input");
            check.type = "checkbox";
            check.checked = nextCode.has(item.line);
            check.setAttribute("aria-label", "第 " + item.line + " 行使用新单号");
            check.addEventListener("change", () => {
              if (check.checked) nextCode.add(item.line);
              else nextCode.delete(item.line);
              void previewRows();
            });
            duplicateChoice.append(check, "用新单号");
          }
          return [item.line, item.customer, item.subject, item.code,
            item.reason ?? (applied ? "已建立草稿" : "可导入"), duplicateChoice];
        })));
    }

    async function previewRows() {
      if (busy) return;
      if (importFields.some(([, , , required], index) => required && selections[index].value === "")) {
        note(operationNote, "请映射客户全称、项目名称、产品、数量和单位。", true);
        return;
      }
      confirm.hidden = true;
      const rows = inputRows();
      await applyOperation(async () => {
        const response = await write("/import", { batch, rows });
        marked = response.items;
        paintResults(marked);
        if (!marked.some(item => item.status === "ready")) return;
        setOperationAction("确认导入草稿", async () => {
          const tokens = new Map(marked.filter(item => item.status === "ready").map(item => [item.line, item.token]));
          // Revalidate the whole file in order so duplicate rows are judged consistently.
          const data = rows.map(row => ({ ...row, token: tokens.get(row.line), skip: !tokens.has(row.line) }));
          const final = await write("/import", { batch, rows: data, apply: true });
          paintResults(final.items, true);
          confirm.hidden = true;
          await options.onChanged();
        });
      });
    }

    const template = ledgerButton("下载导入模板", () => void applyOperation(async () => {
      const { writeQuoteGridWorkbook } = await excel();
      const file = await writeQuoteGridWorkbook("报价导入", importFields.map(([, label]) => label), []);
      ledgerDownload(file, "报价导入模板.xlsx");
    }));
    const fileControls = ledgerElement("div", undefined, "quote-ledger-file-controls");
    fileControls.append(sheet, template);
    operationBody.append(fileControls, mapping, results);
    sheet.addEventListener("change", () => {
      confirm.hidden = true;
      mapping.replaceChildren();
      results.replaceChildren();
      nextCode.clear();
      if (!sheet.files[0]) return;
      void applyOperation(async () => {
        note(operationNote, "正在读取 Excel…");
        const file = sheet.files[0];
        if (!file.name.toLowerCase().endsWith(".xlsx") || file.size > 5 * 1024 * 1024) {
          throw new Error("请选择 5 MB 以内的 .xlsx 文件。");
        }
        const { readQuoteGridWorkbook } = await excel();
        parsed = await readQuoteGridWorkbook(await file.arrayBuffer());
        if (run !== operationRun) return;
        cols = parsed.headers;
        batch = crypto.randomUUID();
        selections = importFields.map(([key, label, aliases]) => {
          const select = ledgerElement("select");
          select.setAttribute("aria-label", label + "对应列");
          select.replaceChildren(new Option("未映射", ""), ...cols.map((value, index) => new Option(value, index)));
          const index = cols.findIndex(value => aliases.includes(value));
          select.value = index < 0 ? "" : String(index);
          select.addEventListener("change", () => { confirm.hidden = true; nextCode.clear(); results.replaceChildren(); });
          const field = ledgerElement("label", label);
          field.append(select);
          mapping.append(field);
          return select;
        });
        mapping.append(ledgerButton("校验导入", () => void previewRows()));
        note(operationNote, file.name + " · " + parsed.rows.length + " 行");
      });
    });
  }

  function exportQuotes() {
    openOperation("导出报价");
    const selected = options.selected();
    const visible = options.visible();
    const choices = ledgerElement("select");
    choices.setAttribute("aria-label", "导出范围");
    choices.append(new Option("筛选结果 · " + visible.length + " 条", "visible"));
    if (selected.length) choices.append(new Option("已勾选 · " + selected.length + " 条", "selected", false, true));
    const format = ledgerElement("select");
    format.setAttribute("aria-label", "导出格式");
    format.append(new Option("Excel 九列表格", "xlsx"), new Option("CSV 业务列表", "csv"));
    const scopeField = ledgerElement("label", "导出范围");
    const formatField = ledgerElement("label", "文件格式");
    scopeField.append(choices);
    formatField.append(format);
    const fields = ledgerElement("div", undefined, "quote-ledger-mapping");
    fields.append(scopeField, formatField);
    operationBody.append(fields);
    setOperationAction("导出", async () => {
      const rows = choices.value === "selected" ? selected : visible;
      if (!rows.length) return;
      if (format.value === "csv") options.exportCsv(rows);
      else {
        const { writeQuoteGridWorkbook } = await excel();
        const columns = ["customer", "alias", "subject", "assignee", "cost", "cabinetQuantity", "calculator", "price", "submitted"];
        const data = rows.map(quote => {
          const fields = options.fields(quote);
          return columns.map(key => key === "submitted" ? ledgerDateTime(fields[key]) : fields[key] ?? "");
        });
        const file = await writeQuoteGridWorkbook("报价管理",
          ["客户全称", "客户简称", "项目名称", "成本核算人员指定", "成本（元）", "柜子数量", "成本核算人", "报价（元）", "提交时间"], data);
        ledgerDownload(file, "报价管理-" + ledgerDateTime(new Date()).slice(0, 10) + ".xlsx");
      }
      operation.close();
    });
  }

  function toggleFocus(force = !page.hasAttribute("data-ledger-focus")) {
    page.toggleAttribute("data-ledger-focus", force);
    const button = toolbarButton("focus");
    button.setAttribute("aria-pressed", String(force));
    button.setAttribute("aria-label", force ? "退出全屏" : "全屏显示报价");
    button.title = button.getAttribute("aria-label");
    const sidebar = document.querySelector("#workspace-sidebar");
    if (force && sidebar && !sidebar.inert) {
      focusSpace = sidebar;
      sidebar.inert = true;
    } else if (!force && focusSpace) {
      focusSpace.inert = false;
      focusSpace = undefined;
    }
  }
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape" && page.hasAttribute("data-ledger-focus") && !panel.querySelector("details[open]")) {
      toggleFocus(false);
      toolbarButton("focus").focus();
    }
  });

  function chooseMode(view) {
    const next = mode === view ? "active" : view;
    notifyList("");
    options.setMode(next);
  }

  function pickedIds() {
    return [...new Set(options.selected().map(item => item.requestId ?? item.intake?.requestId).filter(Boolean))];
  }
  toolbarButton("import").addEventListener("click", openImport);
  toolbarButton("history").addEventListener("click", () => void showHistory());
  toolbarButton("trash").addEventListener("click", () => chooseMode("trash"));
  toolbarButton("archived").addEventListener("click", () => chooseMode("archived"));
  toolbarButton("change").addEventListener("click", () => void change(
    mode === "trash" ? "restore" : mode === "archived" ? "unarchive" : "trash", pickedIds()));
  toolbarButton("archive").addEventListener("click", event => { closeMenu(event.currentTarget); void change("archive", pickedIds()); });
  toolbarButton("clear").addEventListener("click", event => { closeMenu(event.currentTarget); options.clearSelection(); });
  toolbarButton("focus").addEventListener("click", () => toggleFocus());
  toolbarButton("refresh").addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      if (await options.onChanged() === false) throw new Error("部分报价数据未能刷新，请重试。");
      notifyList("报价已刷新");
    } catch (error) { notifyList(error.message, true); }
    finally { button.disabled = false; }
  });

  return { update, showQuote, exportQuotes, notifyList, leave: () => toggleFocus(false) };
}
