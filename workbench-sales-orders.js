"use strict";

const contractCode = id => window.NodoOrders.contractCode(id);

const salesOrderStages = {
  sales: "已转单", technical: "技术处理中", production: "生产中",
  quality: "质检中", delivery: "交付处理中", closed: "已完成"
};

function mountSalesOrders(page, { formatAmount, textValue, people, href, refreshOrders, importOrders, onContracts }) {
  page.innerHTML = '<header class="page-heading queue-page-heading sales-heading">' +
    '<h1 id="sales-order-title">订单台账</h1><div class="sales-tools">' +
    '<input type="file" id="sales-order-file" accept=".json,application/json" hidden>' +
    '<button type="button" class="button" id="sales-order-import" hidden>导入订单</button>' +
    '<button type="button" class="button" id="sales-order-refresh">更新</button></div></header>' +
    '<section class="queue-panel">' +
    '<p class="sales-order-status" role="status" hidden></p>' +
    '<div class="sales-order-toolbar" id="sales-order-toolbar">' +
    '<label class="search"><span class="icon icon-search" aria-hidden="true"></span>' +
    '<input type="search" aria-label="搜索订单" placeholder="搜索单号、客户或来源报价" autocomplete="off"></label>' +
    '<select class="button" aria-label="业务阶段"><option value="">全部阶段</option></select></div>' +
    '<div class="queue-table-scroll sales-orders-table"><table aria-labelledby="sales-order-title">' +
    '<thead></thead><tbody></tbody></table></div>' +
    '<div class="sales-order-detail" hidden></div></section>';

  const title = page.querySelector("h1");
  const toolbar = page.querySelector("#sales-order-toolbar");
  const search = toolbar.querySelector("input");
  const stage = toolbar.querySelector("select");
  const table = page.querySelector(".sales-orders-table");
  const head = table.querySelector("thead");
  const body = table.querySelector("tbody");
  const detail = page.querySelector(".sales-order-detail");
  const refresh = page.querySelector("#sales-order-refresh");
  const importButton = page.querySelector("#sales-order-import");
  const importFile = page.querySelector("#sales-order-file");
  const feedback = page.querySelector(".sales-order-status");
  for (const [value, label] of Object.entries(salesOrderStages)) stage.add(new Option(label, value));

  let route;
  let orders = null;
  let orderState = "loading";
  let contracts;
  let contractRequest;
  let refreshing = false;
  let statusMessage = "";

  const show = value => textValue(value === undefined || value === null || value === "" ? "—" : value);
  const dateText = value => value && Number.isFinite(Date.parse(value))
    ? /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : workbenchDay.format(Date.parse(value)) : "";
  const money = value => formatAmount(Number.isFinite(value) ? value : null);
  const person = id => people[id]?.name ?? id;
  const link = (url, label, primary = false) => '<a' + (primary ? ' class="sales-order-link"' : "") +
    ' href="' + textValue(url) + '">' + show(label) + '</a>';
  const source = ref => {
    const label = [ref.code, ref.version].filter(Boolean).join(" · ");
    return link(salesRecordUrl({ id: ref.code, requestId: ref.quoteId, versionId: ref.versionId, version: ref.version }).href, label);
  };
  const orderHref = order => href({ view: "orders", order });
  const contractHref = contract => href({ view: "order-contracts", contract });
  const facts = rows => rows.length ? '<dl class="sales-order-meta">' + rows.map(([label, value]) =>
    '<div><dt>' + textValue(label) + '</dt><dd>' + value + '</dd></div>').join("") + '</dl>' : "";
  const recordSection = (label, content) => content
    ? '<section class="sales-order-section"><h3>' + textValue(label) + '</h3>' + content + '</section>' : "";
  const fields = (record, labels) => facts(labels.flatMap(([key, label, format]) => {
    const value = record?.[key];
    if (value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)) return [];
    const display = format ? format(value) : Array.isArray(value) ? value.join("、")
      : typeof value === "boolean" ? value ? "是" : "否" : value;
    return [[label, show(display)]];
  }));
  const detailTime = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short"
  });
  const timeText = value => value && Number.isFinite(Date.parse(value)) ? detailTime.format(Date.parse(value)) : "";
  const combine = (...values) => values.filter(Boolean).map(show).join(" · ");
  const timeline = (entries, renderEntry) => entries?.length
    ? '<ol class="sales-order-timeline">' + entries.map(row => '<li>' + renderEntry(row) + '</li>').join("") + '</ol>' : "";

  function extendedOrderDetails(order) {
    const activity = timeline(order.activity, row =>
      '<strong>' + show(row.label) + '</strong><small>' + combine(row.owner, row.action,
        row.startedAt && "开始 " + timeText(row.startedAt), row.completedAt && "完成 " + timeText(row.completedAt)) +
      '</small>' + (row.note ? '<p>' + show(row.note) + '</p>' : ""));
    const changes = timeline(order.changeLog, row =>
      '<strong>' + combine(row.action, row.owner, timeText(row.at)) + '</strong>' +
      (row.changes?.length ? '<ul>' + row.changes.map(field => '<li>' +
        show(field.label) + ' · ' + show(field.before) + ' → ' + show(field.after) + '</li>').join("") + '</ul>' : ""));
    const comments = timeline(order.comments, row =>
      '<strong>' + combine(row.owner, timeText(row.at)) + '</strong><p>' + show(row.text) + '</p>');
    return recordSection("合同条款", fields(order.contract, [
      ["customerReference", "客户合同编号"], ["registrant", "登记人"], ["registeredOn", "登记日期"],
      ["signedOn", "签订日期"], ["place", "签约地点"], ["amount", "合同金额", money], ["summary", "合同摘要"],
      ["taxBasis", "含税口径"], ["payment", "付款约定"], ["deliveryTerms", "交货约定"],
      ["freightTerms", "运输约定"], ["qualityTerms", "质量约定"], ["packaging", "包装要求"],
      ["breachTerms", "违约约定"], ["disputeTerms", "争议约定"], ["notes", "合同备注"]
    ])) + recordSection("签约单位", facts([
      ...(order.buyer?.name ? [["购方", show(order.buyer.name)]] : []),
      ...(order.supplier?.name ? [["供方", show(order.supplier.name)]] : [])
    ])) + recordSection("技术交接", fields(order.handoff, [
      ["technicalOwner", "技术负责人", person], ["needsDrawing", "需出图"], ["drawingDue", "出图期限"],
      ["drawingStatus", "图纸状态"], ["drawingNotes", "图纸要求"], ["assignedAt", "交接时间", timeText],
      ["noticeStatus", "通知状态"], ["noticeDate", "通知时间", timeText], ["notes", "交接说明"],
      ["drawings", "图纸资料"], ["contractFiles", "合同资料"], ["successor", "接办人", person]
    ]) + fields(order.proofreading, [
      ["result", "校对结论"], ["submittedAt", "校对提交时间", timeText]
    ])) + recordSection("排版与采购", fields(order.layout, [
      ["required", "需排版"], ["assignee", "排版人", person], ["status", "排版状态"],
      ["completedBy", "完成者", person], ["completedAt", "完成时间", timeText], ["attachments", "排版资料"]
    ]) + fields(order.handoff, [
      ["purchaseMaterials", "采购物料"], ["purchaseStatus", "采购状态"]
    ]) + fields(order.procurement, [
      ["nonStandardCoating", "非标喷涂"], ["advancePurchaseRequired", "需提前采购"],
      ["powderReceived", "粉末已到货"], ["stockConfirmed", "库存已确认"], ["noPurchaseReason", "采购说明"]
    ])) + recordSection("流转记录", activity) + recordSection("变更日志", changes) + recordSection("评论", comments);
  }

  function renderTable(columns, rows, emptyMessage) {
    head.innerHTML = "<tr>" + columns.map(column => '<th scope="col">' + textValue(column) + "</th>").join("") + "</tr>";
    body.innerHTML = rows.length ? rows.map(cells => "<tr>" + cells.map(cell => "<td>" + cell + "</td>").join("") + "</tr>").join("")
      : '<tr><td class="empty-table" colspan="' + columns.length + '">' + textValue(emptyMessage) + "</td></tr>";
  }

  function readContracts() {
    if (contractRequest) return contractRequest;
    contractRequest = fetch("/api/contracts", { cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error("合同资料读取失败");
      const data = await response.json();
      if (!Array.isArray(data.contracts)) throw new Error("合同资料格式无效");
      contracts = data.contracts;
      onContracts(contracts);
    }).catch(() => { contracts = null; }).finally(() => {
      contractRequest = null;
      render();
    });
    return contractRequest;
  }

  function render() {
    if (!route) return;
    const showingContracts = route.get("view") === "order-contracts";
    const orderId = showingContracts ? null : route.get("order");
    const contractId = showingContracts ? route.get("contract") : null;
    const selected = orderId && orders?.find(order => order.id === orderId);
    const selectedContract = contractId && contracts?.find(item => item.id === contractId);
    title.textContent = showingContracts ? contractId ? "合同详情" : "合同管理" : orderId ? "订单详情" : "订单台账";
    refresh.disabled = refreshing || (showingContracts && Boolean(contractRequest));
    refresh.textContent = refreshing ? "处理中…" : "更新";
    importButton.hidden = !importOrders || showingContracts || Boolean(orderId);
    importButton.disabled = refreshing;
    feedback.textContent = statusMessage;
    feedback.hidden = !statusMessage;
    toolbar.hidden = showingContracts || Boolean(orderId);
    table.hidden = Boolean(orderId || contractId);
    detail.hidden = !orderId && !contractId;
    if (showingContracts) {
      const contractStatus = contracts === undefined ? "正在读取合同资料…" : contracts === null
        ? "未能读取合同资料，请更新重试。" : "暂无合同记录";
      if (contractId) {
        const related = (orders ?? []).filter(order => order.contractNumber === contractId);
        detail.innerHTML = "<p>" + link(href({ view: "order-contracts" }), "返回合同管理") + "</p>" +
          (selectedContract
            ? "<h2>" + show(contractCode(selectedContract.id)) + "</h2>" + fields(selectedContract, [
              ["customer", "客户"], ["project", "项目"], ["sourceQuoteNumber", "来源报价号"], ["status", "合同状态"],
              ["signedOn", "签订日期", dateText], ["amount", "合同金额", money], ["owner", "负责人", person]
            ]) + recordSection("核对备注", selectedContract.reviewIssues?.length
              ? '<ul>' + selectedContract.reviewIssues.map(issue => "<li>" + show(issue) + "</li>").join("") + "</ul>"
              : "<p>暂无核对备注</p>") +
              recordSection("关联订单", related.length ? '<ul class="sales-order-related">' + related.map(order =>
                "<li>" + link(orderHref(order.id), order.id) + " · " + show(salesOrderStages[order.stage]) +
                (order.due ? " · 交货日期 " + show(order.due) : "") + "</li>").join("") + "</ul>" :
                "<p>暂无关联订单</p>")
            : '<p role="status">' + show(Array.isArray(contracts) ? "未找到该合同" : contractStatus) + "</p>");
        return;
      }
      renderTable(["合同编号", "客户", "合同项目", "来源报价号", "合同状态", "签订日期", "合同金额", "负责人", "核对备注"],
        (contracts ?? []).map(item => [link(contractHref(item.id), contractCode(item.id), true), show(item.customer), show(item.project), show(item.sourceQuoteNumber),
          show(item.status), show(dateText(item.signedOn)), show(money(item.amount)), show(person(item.owner)),
          show(item.reviewIssues?.join("；"))]), contractStatus);
      return;
    }
    const noOrders = {
      loading: "正在读取订单…", unconnected: "订单数据待接入",
      unavailable: "未能读取订单，请更新重试。", restricted: "当前岗位无权查看订单。", ready: "暂无订单记录"
    }[orderState];
    if (orderId) {
      detail.innerHTML = '<p>' + link(href({ view: "orders" }), "返回订单台账") + '</p>' + (selected ? (
        '<h2>' + show(selected.id) + ' · ' + show(selected.name) + '</h2><dl class="sales-order-meta">' +
        [
          ["客户", show(selected.customer)], ["业务阶段", show(salesOrderStages[selected.stage])],
          ["当前节点", show(selected.currentNode)], ["合同编号", show(contractCode(selected.contractNumber))],
          ["来源报价", source(selected.sourceQuote)], ["负责人", show(person(selected.owner))],
          ["确认日期", show(dateText(selected.confirmedOn))], ["交货日期", show(selected.due)],
          ["订单金额", show(money(selected.amount))],
          ["办理状态", show(selected.flowState)], ["当前办理人", show(person(selected.currentOwner))],
          ["登记时间", show(timeText(selected.createdAt))]
        ].map(([label, value]) => '<div><dt>' + label + '</dt><dd>' + value + '</dd></div>').join("") + '</dl>' +
        (selected.lines?.length ? '<h2>订货明细</h2><div class="queue-table-scroll"><table aria-label="订货明细">' +
          '<thead><tr><th scope="col">编号</th><th scope="col">名称</th><th scope="col">规格型号</th><th scope="col">材质</th>' +
          '<th scope="col">订单数量</th><th scope="col">图版</th></tr></thead><tbody>' +
          selected.lines.map(line => '<tr>' + [line.code, line.name, line.specification, line.material,
            [line.quantity, line.unit].filter(value => value !== undefined).join(" "), line.drawingVersion]
            .map(value => '<td>' + show(value) + '</td>').join("") + '</tr>').join("") + '</tbody></table></div>' : "") +
        extendedOrderDetails(selected)
      ) : '<p role="status">' + show(orderState === "ready" ? "未找到该订单" : noOrders) + '</p>');
      return;
    }
    const query = search.value.trim().toLocaleLowerCase("zh-CN");
    const from = route.get("orderFrom");
    const through = route.get("orderTo");
    const filtered = (orders ?? []).filter(order => {
      const date = dateText(order.confirmedOn);
      if ((stage.value && order.stage !== stage.value) || (from && date < from) || (through && date > through)) return false;
      return !query || [order.id, order.name, order.customer, order.contractNumber, order.sourceQuote.code]
        .some(value => String(value ?? "").toLocaleLowerCase("zh-CN").includes(query));
    });
    renderTable(["订单编号", "客户", "项目", "来源报价", "合同编号", "业务阶段", "确认日期", "交货日期", "金额", "负责人"],
      filtered.map(order => [link(orderHref(order.id), order.id, true), show(order.customer), show(order.name), source(order.sourceQuote),
        show(contractCode(order.contractNumber)), show(salesOrderStages[order.stage]), show(dateText(order.confirmedOn)), show(order.due),
        show(money(order.amount)), show(person(order.owner))]),
      orderState === "ready" && orders?.length ? "未找到符合条件的订单" : noOrders);
  }

  if (importOrders) {
    importButton.addEventListener("click", () => importFile.click());
    importFile.addEventListener("change", async () => {
      const [file] = importFile.files;
      importFile.value = "";
      if (!file || refreshing) return;
      refreshing = true;
      statusMessage = "正在导入订单…";
      render();
      try {
        if (file.size > 2 * 1024 * 1024) throw new Error("订单清单文件大小须在 2 MB 以内。");
        let manifest;
        try {
          manifest = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
        } catch {
          throw new Error("请选择有效的销售订单 JSON 清单。");
        }
        if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.orders))
          throw new Error("销售订单清单须包含 schemaVersion 和 orders。");
        const { count } = await importOrders(manifest);
        const updated = await refreshOrders();
        statusMessage = updated ? "已导入 " + count + " 张订单。" : "订单已保存，请更新列表。";
      } catch (error) {
        statusMessage = error instanceof Error ? error.message : "无法导入订单，请重试。";
      } finally {
        refreshing = false;
        render();
      }
    });
  }
  bindQueueRows(body, ".sales-order-link");
  search.addEventListener("input", render);
  stage.addEventListener("change", render);
  refresh.addEventListener("click", async () => {
    refreshing = true;
    statusMessage = "";
    render();
    try {
      if (route.get("view") === "order-contracts") await readContracts();
      else if (!await refreshOrders()) statusMessage = "未能更新订单，请重试。";
    } finally {
      refreshing = false;
      render();
    }
  });
  return (nextRoute, nextOrders, nextState) => {
    if (route?.get("view") !== nextRoute.get("view")) statusMessage = "";
    route = nextRoute;
    orders = nextOrders;
    orderState = nextState;
    if (route.get("view") === "order-contracts" && contracts === undefined) void readContracts();
    render();
  };
}

function salesReportRows(salesWorkbench, currentName) {
  const firstSent = new Map();
  for (const quote of salesWorkbench.sentQuotes) {
    const key = quote.requestId ?? quote.intake?.requestId ?? quote.id;
    const previous = firstSent.get(key);
    if (!previous || Date.parse(quote.issuedAt) < Date.parse(previous.issuedAt)) firstSent.set(key, quote);
  }
  const status = { selection: "草稿", costing: "待核算", approval: "待审批", revision: "待修改",
    approved: "已批准待发出", sent: "已发送报价单" };
  return salesWorkbench.reportQuotes.map(quote => {
    const key = quote.requestId ?? quote.intake?.requestId ?? quote.id;
    const value = salesQuoteAmount(quote);
    const kind = quote.reportProductKind;
    return {
      key, code: quote.id, customer: quote.customer, subject: quote.subject,
      owner: quote.owner ?? quote.intake?.owner ?? currentName, ownerId: quote.ownerId ?? quote.intake?.ownerId ?? "lin",
      customerId: quote.reportCustomerId, customerIndustry: quote.reportCustomerIndustry,
      productSeries: quote.reportProductSeries, productKind: kind,
      projectType: kind === "cabinet" || kind === "sheet" ? "钣金" : "",
      createdAt: quote.intake?.createdAt ?? quote.approved?.createdAt ?? quote.approved?.approvedAt ?? quote.updated,
      sentAt: firstSent.get(key)?.issuedAt, sentAmountCents: firstSent.get(key)?.amountCents,
      stage: quote.approved?.salesOrderId ? "已转订单" : quote.customerOutcome === "lost" ? "输单"
        : quote.approved?.customerHold ? "搁置" : status[quote.stage],
      validUntil: quote.approved?.validUntil ?? quote.validUntil,
      bidOutcome: quote.intake?.bid?.result ?? quote.selection?.bid?.result ?? quote.approved?.bidResult,
      lossReason: quote.customerOutcome === "lost" ? quote.approved?.customerOutcomeNote : undefined,
      holdReason: quote.approved?.customerHold?.note, recoveryReason: quote.approved?.customerRecovery?.note,
      amountCents: value === null ? null : Math.round(value * 100),
      outcome: quote.customerOutcome ?? undefined, outcomeNote: quote.approved?.customerOutcomeNote,
      firstFeedbackAt: quote.approved?.firstFeedbackAt, approvedVersions: quote.reportApprovedVersions,
      href: salesRecordUrl(quote).href
    };
  });
}
