// Open the URL printed by tests/order_ledger_fixture.py, then run with playwright-cli run-code --filename.
async page => {
  const ctx = await page.context().browser().newContext({
    viewport: { width: 1366, height: 820 }, locale: "zh-CN", reducedMotion: "reduce"
  });
  try {
    const tab = await ctx.newPage();
    const checks = [], writes = [], errors = [];
    tab.setDefaultTimeout(4000);
    tab.on("pageerror", error => errors.push(error.message));
    tab.on("request", req => { if (req.method() !== "GET") writes.push(req.method()); });
    await tab.clock.setFixedTime(new Date("2026-12-13T02:00:00Z"));
    const url = page.url().split("?")[0];
    const assert = (ok, label) => { if (!ok) throw new Error(label + " / " + tab.url()); };
    const button = name => tab.getByRole("button", { name, exact: true });
    const click = async name => button(name).click();
    const rows = tab.locator("#project-rows tr[data-project]");
    const field = tab.locator("#order-fields");
    const search = tab.locator("#project-search");
    const scroll = tab.locator("#table-scroll");
    const sort = key => tab.locator('[data-ol-sort="' + key + '"]');
    const quick = async text => {
      await click("筛选");
      await tab.locator(".ol-panel fieldset button").filter({ hasText: text }).click();
      await click("应用筛选");
    };
    const ids = () => rows.evaluateAll(items => items.map(item => item.dataset.project));
    const count = async n => assert(await rows.count() === n, "订单行数应为 " + n + "，实际 " + await rows.count());
    const visit = async (query, n) => {
      await tab.goto(url + "?" + query);
      await rows.nth(n - 1).waitFor();
      await count(n);
    };
    const start = page.url().split("part=")[1] || "all";
    if (start === "all" || start === "filters") {
      await visit("scope=all", 33);
      const fields = await field.locator("option").allTextContents();
      assert(fields.length === 7 && new Set(fields).size === 7, "七个字段组各一项");
      await search.fill("榕影 ae-202 S83048");
      await count(1);
      assert((await ids())[0] === "PO-2612-118", "跨字段搜索");
      await click("清除筛选");
      await quick("待我处理");
      await count(6);
      await quick("交期待确认");
      await count(6);
      await quick("7 天内到期");
      await count(11);
      await quick("交期超期");
      await count(6);
      await quick("全部");
      await count(33);
      checks.push("七个字段组、多词搜索和四个快捷状态");
      await click("筛选");
      await tab.locator("#order-actor").selectOption("zhou");
      await tab.locator("#order-owner").selectOption("lin");
      await tab.locator("#order-node").selectOption("图纸复核");
      await tab.getByLabel("交货日期从").fill("2026-12-15");
      await tab.getByLabel("交货日期至").fill("2026-12-14");
      assert(await button("应用筛选").isDisabled(), "结束日期早于开始日期");
      await tab.getByLabel("交货日期至").fill("2026-12-15");
      await click("应用筛选");
      await count(6);
      await click("移除筛选 交期从 2026-12-15");
      await click("清除筛选");
      await click("筛选");
      await tab.locator(".ol-panel fieldset button").filter({ hasText: "待开票" }).click();
      await click("应用筛选");
      assert((await rows.count()) === 0 && (await tab.locator("#project-rows").innerText()).includes("暂无可判断"), "开票状态未知");
      await click("清除筛选");
      checks.push("组合条件、起止日期校验、移除单个条件、状态数据未接入");
      await sort("amount").click();
      const amounts = await rows.locator(".ol-money").allTextContents();
      const values = amounts.map(text => Number(text.replace(/[^.0-9]/g, "")));
      assert(values.every((v,i) => !i || v >= values[i-1]), "金额升序");
      await sort("amount").click();
      assert((await rows.locator(".ol-money").first().textContent()) === amounts.at(-1), "降序");
      await sort("amount").click();
      assert((await ids())[0] === "PO-2612-118", "还原原始顺序");
      await visit("view=dashboard#home-pipeline", 33);
      const section = tab.locator("#home-pipeline");
      const view = section.getByRole("group", { name: "订单进度视图" });
      const cards = section.locator(".order-flow-card");
      const seller = section.getByRole("combobox", { name: "销售视图" });
      await seller.selectOption("lin");
      await count(11);
      const expected = (await ids()).sort();
      assert(!await section.locator(".order-summary").count(), "工作台无统计行");
      await view.getByRole("button", { name: "看板" }).click();
      await cards.first().waitFor();
      const actual = await cards.evaluateAll(list => list.map(card => card.dataset.orderId).sort());
      assert(JSON.stringify(actual) === JSON.stringify(expected), "表格与看板订单一致");
      await search.fill(expected[0]);
      await cards.nth(1).waitFor({ state: "detached" });
      assert(await cards.first().getAttribute("data-order-id") === expected[0], "看板搜索");
      await cards.first().click();
      await tab.keyboard.press("Escape");
      await section.locator(".order-flow-card:focus").waitFor();
      await view.getByRole("button", { name: "表格" }).click();
      await count(1);
      assert(await search.inputValue() === expected[0], "看板返回后保留查询");
      assert(await seller.inputValue() === "lin", "看板返回后保留销售范围");
      await click("清除筛选");
      await count(11);
      await search.fill("没有匹配项");
      await count(0);
      await click("清除筛选");
      await count(11);
      assert(await tab.locator("#order-list-title").innerText() === "订单列表" && tab.url().includes("view=dashboard"), "清除不越界");
      checks.push("三态金额排序，主管切换看板后保留个人订单范围");
    }
    if (start === "all" || start === "navigation") {
      await visit("scope=all", 33);
      await rows.first().locator(".ol-preview").click();
      const drawer = tab.locator(".ol-drawer");
      await drawer.waitFor();
      assert(await button("上一张订单").isDisabled(), "第一张禁止向前");
      await tab.keyboard.press("ArrowDown");
      await drawer.getByText("PO-2612-117", { exact: true }).waitFor();
      await tab.keyboard.press("Escape");
      await drawer.waitFor({ state: "hidden" });
      await tab.locator('[data-project="PO-2612-117"] .ol-preview:focus').waitFor();
      await rows.nth(1).locator("a").press("Space");
      await drawer.waitFor();
      await click("下一张订单");
      await click("打开订单详情");
      await tab.locator("#order-record-code").getByText("PO-2612-116", { exact: true }).waitFor();
      await drawer.waitFor({ state: "hidden" });
      const detail = tab.locator("#detail-body");
      await click("查看订单审核");
      await detail.getByText("是否通过", { exact: true }).or(detail.getByText("订单审核", { exact: true })).first().waitFor();
      for (const [id, label, content] of [
        ["agreement","合同履约","合同信息"], ["products","流程明细","订货明细"],
        ["design","设计任务分配","设计任务分配"], ["execution","生产与交付","交付进度"],
        ["finance","财务登记","财务登记"], ["updates","动态与附件","随单附件"], ["overview","概览","来源报价"]
      ]) {
        const action = tab.locator("#tab-" + id);
        assert(await action.innerText() === label, label + "入口");
        await action.click();
        await detail.getByText(content, { exact: true }).first().waitFor();
      }
      assert(await tab.locator("#order-lines-scroll [data-field=code]").first().isVisible(), "默认显示全部订货字段");
      assert(await tab.locator("#detail-body [data-order-line-fields]").count() === 0, "已去掉订货明细展开按钮");
      await click("下一张");
      assert(await tab.locator("#order-record-code").innerText() === "PO-2612-115", "详情翻页");
      await tab.keyboard.press("Escape");
      await rows.nth(2).locator(".ol-preview:focus").waitFor();
      checks.push("行预览、键盘切单、Esc 回焦、空格、订单详情和专项视图、完整字段及切单、键盘返回");
      await field.selectOption("lines");
      await sort("id").click();
      await count(66);
      assert(await tab.locator("#result-count").innerText() === "33 张订单", "统计不重复");
      const entry = rows.nth(35);
      await entry.scrollIntoViewIfNeeded();
      const pos = await scroll.evaluate(el => { el.scrollLeft = 348; return [el.scrollTop, el.scrollLeft]; });
      assert(pos[0] > 0 && pos[1] > 0, "双向滚动");
      await entry.locator("a").click();
      await tab.locator(".order-record-heading #order-record-picker").waitFor();
      assert(await tab.locator("#order-page-actions, [data-order-nav]").count() === 0, "订单详情不再显示底部翻页栏");
      await tab.goBack();
      await entry.locator("a:focus").waitFor();
      const back = await scroll.evaluate(el => [el.scrollTop, el.scrollLeft]);
      assert(pos.join() === back.join() && await field.inputValue() === "lines", "恢复原明细行和滚动位置 " + pos + " -> " + back);
      await entry.locator(".ol-preview").click();
      await click("下一张订单");
      await drawer.getByText("19 / 33").waitFor();
      await drawer.getByRole("button", { name: "关闭详情" }).click();
      await drawer.waitFor({ state: "hidden" });
      await field.selectOption("overview");
      await count(33);
      checks.push("多产品每单只统计一次、按订单切换、浏览器后退恢复明细行和双向滚动");
    }

    if (start === "all" || start === "views") {
      await visit("scope=all", 33);
      const widthHandle = tab.getByRole("separator", { name: "调整交货日期列宽" });
      const width = () => sort("due").locator("..").evaluate(cell => Math.round(cell.getBoundingClientRect().width));
      const initialWidth = await width();
      await widthHandle.press("ArrowRight");
      assert(await width() === initialWidth + 10, "键盘可调整列宽");
      await click("列设置");
      assert(!await tab.getByRole("dialog", { name: "列设置" }).locator("input[type=number]").count(), "列设置省去像素输入");
      await tab.getByRole("checkbox", { name: "当前负责人" }).uncheck();
      await click("上移交货日期");
      await click("应用列设置");
      assert(!await sort("actor").count() && (await sort("due").boundingBox()).width > 0, "隐藏与显示");
      await tab.reload();
      await rows.nth(32).waitFor();
      assert(!await sort("actor").count() && await width() === initialWidth + 10, "刷新保留列与宽度");
      await click("列设置");
      await click("恢复默认");
      await click("应用列设置");
      await sort("actor").waitFor();
      assert(await width() === initialWidth, "恢复默认宽度");
      await click("筛选客户");
      await tab.locator("#order-customer-column").selectOption("榕影机柜");
      await click("应用筛选");
      assert((await rows.locator(".order-ledger-customer").allTextContents()).every(value => value === "榕影机柜"), "客户表头筛选");
      await click("清除筛选");
      const seller = tab.getByRole("combobox", { name: "销售视图" });
      await seller.selectOption("lin");
      await count(11);
      await seller.selectOption("song");
      await count(11);
      await seller.selectOption("");
      await count(33);
      assert(!await button("个人视图").count(), "销售主管按销售人员切换");
      await search.fill("光伏");
      await count(6);
      await field.selectOption("all");
      await count(12);
      assert(await button("列设置").isDisabled(), "完整视图保留全部字段");
      await visit("scope=mine&clerk=1", 11);
      assert(await tab.locator("#order-import").isHidden() && (await ids())[0] === "PO-2612-118", "普通销售不显示导入");
      await sort("actor").waitFor();
      assert(!await seller.count() && !await button("个人视图").count(), "普通销售使用个人视图");
      await search.fill("PO-2612-117");
      await count(0);
      checks.push("列宽调整与保存、客户表头筛选、主管视图切换及销售个人范围");
    }
    if (start === "all" || start === "states") {
      await visit("scope=all&clerk=1", 11);
      assert(!await tab.getByRole("link", { name: "全部订单" }).count(), "普通销售只有本人范围");
      await visit("scope=all&orderFrom=2026-12-08&orderTo=2026-12-09", 2);
      await search.fill("图纸复核");
      await count(1);
      await tab.locator("#order-confirmed-range").click();
      await count(6);
      assert(await search.inputValue() === "图纸复核", "清除确认日期保留关键词");
      await click("清除筛选");
      await count(33);
      assert(!tab.url().includes("orderFrom"), "确认日期清除同步网址");
      await tab.route("**/api/quote-flow/orders", route => route.fulfill({ json: { orders: null } }));
      await tab.reload();
      await tab.getByText("订单记录尚未接入").waitFor();
      assert(await tab.locator("#result-count").innerText() === "", "未接入");
      await tab.route("**/api/quote-flow/orders", route => route.fulfill({ json: { orders: [] } }));
      await click("更新");
      await tab.getByText("暂无已转单的销售订单").waitFor();
      assert(await tab.locator("#result-count").innerText() === "0 张订单", "已接入无记录");
      await tab.route("**/api/quote-flow/orders", route => route.fulfill({ status: 503, json: {} }));
      await click("更新");
      await button("重新读取").waitFor();
      await tab.unroute("**/api/quote-flow/orders");
      await click("重新读取");
      await rows.nth(32).waitFor();
      checks.push("普通销售访问范围、确认日期、未接入、空白、失败重试");
    }
    if (start === "all" || start === "copy") {
      // Avoid reading or replacing the user's system clipboard.
      await tab.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", { value: { writeText: async id => {
          if (id !== "PO-2612-118") throw new Error("clipboard denied");
          window.copiedOrder = id;
        } } });
      });
      await visit("scope=all", 33);
      await rows.first().locator(".ol-preview").click();
      await click("复制订单编号");
      await tab.locator(".ol-copy").getByText("已复制").waitFor();
      assert(await tab.evaluate(() => window.copiedOrder === "PO-2612-118"), "仅复制编号");
      await click("下一张订单");
      await tab.locator(".ol-drawer").getByText("PO-2612-117", { exact: true }).waitFor();
      await click("打开订单详情");
      await tab.locator(".ol-drawer").waitFor({ state: "hidden" });
      await tab.locator("#order-record-code").getByText("PO-2612-117", { exact: true }).waitFor();
      assert(await tab.locator("#order-record .sales-output-actions").getByRole("button", { name: "复制编号", exact: true }).count() === 0, "订单详情无复制编号");
      checks.push("订单快览复制订单号，订单详情操作栏无复制入口");
    }
    if (start === "all" || start === "wide") {
      await visit("scope=all", 33);
      await field.selectOption("handoff");
      const right = sort("handoff.successor");
      await right.scrollIntoViewIfNeeded();
      const left = await scroll.evaluate(el => el.scrollLeft);
      assert(left > 0, "右侧交接负责人");
      await right.click();
      assert(await scroll.evaluate(el => el.scrollLeft) === left, "右侧字段排序不回跳");
      await rows.first().locator("a").click();
      await tab.keyboard.press("Escape");
      await rows.first().locator("a:focus").waitFor();
      assert(await scroll.evaluate(el => el.scrollLeft) === left, "返回宽表仍在原位置");
      await field.selectOption("overview");
      assert(await scroll.evaluate(el => !el.scrollLeft), "切换分组时才回到左侧");
      checks.push("右侧字段排序和详情返回保留横向位置，切换字段组重置");
    }
    if (start === "all" || start === "layout") {
      await visit("scope=all", 33);
      // A previous view test may have deliberately saved a non-default set of columns.
      if (!await sort("actor").count()) {
        await click("列设置");
        await click("恢复默认");
        await click("应用列设置");
      }
      for (const width of [1366, 1172, 896]) {
        await tab.setViewportSize({ width, height: 820 });
        const key = width === 1366 ? "full" : width === 896 ? "split" : "laptop";
        await tab.locator('table[data-density="' + key + '"]').waitFor();
        const scrollBox = await scroll.boundingBox();
        const settingsBox = await button("列设置").boundingBox();
        assert(settingsBox.x + settingsBox.width <= scrollBox.x + scrollBox.width, "设置图标保持在表头右侧 " + width);
        for (const field of ["due", "actor", "amount"]) assert(await sort(field).isVisible(), field + " 可见");
      }
      await rows.nth(3).locator(".ol-preview").click();
      const overlayDialog = tab.locator(".ol-drawer");
      await overlayDialog.waitFor();
      const bounds = await overlayDialog.boundingBox();
      assert(bounds && bounds.x > 0, "预览左侧应能点击遮罩");
      await tab.mouse.click(bounds.x / 2, bounds.y + bounds.height / 2);
      await tab.locator(".ol-drawer").waitFor({ state: "hidden" });
      await rows.nth(3).locator(".ol-preview:focus").waitFor();
      checks.push("1366、1172、896 宽度下表头设置入口可见，遮罩关闭并回焦");
    }
    assert(!errors.length && !writes.length, "页面错误或写请求 " + errors + writes);
    return checks;
  } finally {
    await ctx.close();
  }
}
