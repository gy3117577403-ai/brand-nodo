// Open the isolated selection_fixture.py workbench, then use playwright-cli run-code --filename.
async page => {
  const context = await page.context().browser().newContext({
    viewport: { width: 1440, height: 800 }, locale: "zh-CN", reducedMotion: "reduce"
  });
  try {
    const tab = await context.newPage();
    tab.setDefaultTimeout(6000);
    const errors = [];
    const writes = [];
    tab.on("pageerror", error => errors.push(error.message));
    tab.on("request", request => {
      if (request.url().includes("/api/selection/") && request.method() !== "GET") writes.push(request.method());
    });
    const assert = (value, reason) => { if (!value) throw new Error(reason); };
    const checks = [];
    const root = new URL("project-workbench.html", page.url());
    const dashboard = new URL("?view=dashboard#home-workbench-todos", root).href;
    const workbench = tab.locator("#home-workbench");
    const record = tab.getByRole("main", { name: "销售报价原单" });
    const scope = workbench.getByRole("combobox", { name: "待办范围" });
    const todo = workbench.getByRole("link", { name: /端子安装板，去办理/ });
    const list = tab.locator("#sales-workbench");
    const salesNav = tab.locator('[data-workspace-view="sales"][aria-current="page"]:visible');
    const scroller = workbench.locator("#home-workbench-scroll");
    const showLine = async name => {
      await record.getByRole("heading", { name, exact: true }).waitFor();
      assert(await record.locator("#sales-record-line").innerText() === name, "面包屑与当前明细一致");
      assert(await workbench.isHidden() && await list.isHidden() && await salesNav.count() === 1, "只有销售原单可见且销售报价高亮");
    };
    await tab.goto(dashboard);
    await todo.waitFor();
    await scope.selectOption("mine");
    const top = await scroller.evaluate(el => { el.scrollTop = 104; return el.scrollTop; });
    assert(top > 0, "从已滚动的列表进入");
    const href = await todo.getAttribute("href");
    await todo.click();
    await showLine("端子安装板");
    const canonical = tab.url();
    assert(canonical === href && await record.locator(".sel-reason").isVisible(), "打开点击的补件项和缺件原因");
    await record.getByRole("link", { name: /下载 端子安装板.dxf/ }).waitFor();
    checks.push("去办理进入销售报价、定位第二条明细、读取该项原件和补件原因");

    await tab.reload();
    await showLine("端子安装板");
    await record.getByRole("button", { name: "我的待办", exact: true }).click();
    await todo.and(tab.locator(":focus")).waitFor();
    assert(tab.url() === dashboard && await scope.inputValue() === "mine" && await scroller.evaluate(el => el.scrollTop) === top, "刷新后返回，保留原筛选、锚点、滚动位置及焦点");
    await todo.press("Enter");
    await showLine("端子安装板");
    await record.getByRole("button", { name: "下一项明细" }).click();
    await showLine("线槽固定支架");
    await tab.goBack();
    await todo.and(tab.locator(":focus")).waitFor();
    assert(await scope.inputValue() === "mine" && await scroller.evaluate(el => el.scrollTop) === top, "内部换项后浏览器后退仍回原行");
    await tab.goForward();
    await showLine("线槽固定支架");
    checks.push("刷新、页内返回、键盘进入、内部换项、浏览器后退和前进");

    await tab.goto(new URL("?role=sales&queue=all", root).href);
    const search = list.getByRole("searchbox");
    await list.locator('[data-quote="S00048"]').waitFor();
    await search.fill("岫汀");
    const number = list.getByRole("link", { name: "S00048", exact: true });
    await number.waitFor();
    assert(await list.getByRole("complementary", { name: "报价详情" }).count() === 0, "销售报价列表无右侧快览");
    await number.press("Enter");
    await showLine("AE-202 双门控制柜");
    const firstLineUrl = tab.url();
    const breadcrumb = record.getByRole("link", { name: "销售报价", exact: true });
    assert(await record.getByRole("button", { name: "返回报价列表" }).count() === 0, "独立的返回列表按钮已移除");
    await breadcrumb.click();
    await number.and(tab.locator(":focus")).waitFor();
    assert(await search.inputValue() === "岫汀", "返回报价列表保留原查询");
    await list.locator('[data-quote="S00048"] .queue-customer').click();
    await showLine("AE-202 双门控制柜");
    assert(tab.url() === firstLineUrl, "点击行和单号直接到同一个首个待处理项");
    await record.getByRole("button", { name: "下一项明细" }).click();
    await showLine("端子安装板");
    assert(tab.url() === canonical, "原单可定位到同一待办明细");
    checks.push("销售列表整宽、单号和点击行直达、返回原查询及焦点、原单可切换明细");

    const direct = await context.newPage();
    await direct.setViewportSize({ width: 390, height: 760 });
    await direct.goto(canonical);
    await direct.getByRole("heading", { name: "端子安装板", exact: true }).waitFor();
    await direct.getByRole("main", { name: "销售报价原单" }).getByRole("link", { name: "销售报价", exact: true }).press("Enter");
    await direct.locator('#sales-rows tr[data-selected="true"][data-quote="S00048"]').waitFor();
    const invalid = new URL(canonical);
    invalid.searchParams.set("line", "missing-line");
    await direct.goto(invalid.href);
    await direct.getByText("这张报价中找不到指定明细。").waitFor();
    assert(await direct.locator(".sel-page").count() === 0, "过期链接不会误开其他明细");
    const params = new URL(canonical).searchParams;
    await direct.route("**/api/selection/quotes/" + params.get("rid"), async route => {
      const response = await route.fetch();
      const doc = await response.json();
      doc.lines = doc.lines.filter(item => item.key !== params.get("line"));
      await route.fulfill({ response, json: doc });
    });
    await direct.goto(canonical);
    await direct.getByRole("alert").filter({ hasText: "这张报价中找不到指定明细。" }).waitFor();
    assert(await direct.getByRole("combobox", { name: "当前明细" }).count() === 0, "服务端已移除的明细不能改办其他项");
    assert(errors.length === 0 && writes.length === 0, "纯导航无错误且不会写入业务数据");
    checks.push("窄屏独立链接、默认返回报价列表、无效明细明确提示、导航不修改报价");
    return checks;
  } finally {
    await context.close();
  }
}
