"use strict";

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
  const dateText = value => value ? String(value).slice(0, 10) : "";
  const money = value => formatAmount(Number.isFinite(value) ? value : null);
  const person = id => people[id]?.name ?? id;
  const link = (url, label) => '<a href="' + textValue(url) + '">' + show(label) + '</a>';
  const source = ref => {
    const label = [ref.code, ref.version].filter(Boolean).join(" · ");
    return link(salesRecordUrl({ id: ref.code, requestId: ref.quoteId, versionId: ref.versionId, version: ref.version }).href, label);
  };
  const orderHref = order => href({ view: "orders", order });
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
    const orderId = route.get("order");
    const selected = orderId && orders?.find(order => order.id === orderId);
    title.textContent = showingContracts ? "合同管理" : orderId ? "订单详情" : "订单台账";
    refresh.disabled = refreshing || (showingContracts && Boolean(contractRequest));
    refresh.textContent = refreshing ? "处理中…" : "更新";
    importButton.hidden = !importOrders || showingContracts || Boolean(orderId);
    importButton.disabled = refreshing;
    feedback.textContent = statusMessage;
    feedback.hidden = !statusMessage;
    toolbar.hidden = showingContracts || Boolean(orderId);
    table.hidden = Boolean(orderId);
    detail.hidden = !orderId;
    if (showingContracts) {
      renderTable(["合同编号", "客户", "合同项目", "来源报价号", "合同状态", "签订日期", "合同金额", "负责人", "核对备注"],
        (contracts ?? []).map(item => [show(item.id), show(item.customer), show(item.project), show(item.sourceQuoteNumber),
          show(item.status), show(dateText(item.signedOn)), show(money(item.amount)), show(person(item.owner)),
          show(item.reviewIssues?.join("；"))]),
        contracts === undefined ? "正在读取合同资料…" : contracts === null ? "未能读取合同资料，请更新重试。" : "暂无合同记录");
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
          ["当前节点", show(selected.currentNode)], ["合同编号", show(selected.contractNumber)],
          ["来源报价", source(selected.sourceQuote)], ["负责人", show(person(selected.owner))],
          ["确认日期", show(dateText(selected.confirmedOn))], ["承诺交货日期", show(selected.due)],
          ["订单金额", show(money(selected.amount))]
        ].map(([label, value]) => '<div><dt>' + label + '</dt><dd>' + value + '</dd></div>').join("") + '</dl>' +
        (selected.lines?.length ? '<h2>订货明细</h2><div class="queue-table-scroll"><table aria-label="订货明细">' +
          '<thead><tr><th scope="col">编号</th><th scope="col">名称</th><th scope="col">规格</th><th scope="col">材质</th>' +
          '<th scope="col">数量</th><th scope="col">图版</th></tr></thead><tbody>' +
          selected.lines.map(line => '<tr>' + [line.code, line.name, line.specification, line.material,
            [line.quantity, line.unit].filter(value => value !== undefined).join(" "), line.drawingVersion]
            .map(value => '<td>' + show(value) + '</td>').join("") + '</tr>').join("") + '</tbody></table></div>' : "")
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
      filtered.map(order => [link(orderHref(order.id), order.id), show(order.customer), show(order.name), source(order.sourceQuote),
        show(order.contractNumber), show(salesOrderStages[order.stage]), show(dateText(order.confirmedOn)), show(order.due),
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
      stage: status[quote.stage], amountCents: value === null ? null : Math.round(value * 100),
      outcome: quote.customerOutcome ?? undefined, outcomeNote: quote.approved?.customerOutcomeNote,
      firstFeedbackAt: quote.approved?.firstFeedbackAt, approvedVersions: quote.reportApprovedVersions,
      href: salesRecordUrl(quote).href
    };
  });
}
