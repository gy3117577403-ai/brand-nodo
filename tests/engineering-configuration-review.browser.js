// Run with Playwright CLI against an isolated engineering and sales pair sharing one fixture DB.
async page => {
  const address = new URL(page.url());
  const taskId = address.searchParams.get("cabinetTask");
  const salesPort = address.searchParams.get("salesPort");
  const evidenceDir = address.searchParams.get("evidenceDir");
  const exact = name => ({ name, exact: true });
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  assert(address.hostname === "127.0.0.1" && address.searchParams.get("configurationReviewFixture") === "1"
    && /^\d+$/.test(salesPort) && taskId, "需要隔离的柜体验收数据和销售端口");
  const options = { viewport: { width: 1655, height: 881 }, locale: "zh-CN", reducedMotion: "reduce" };
  const browser = page.context().browser();
  const [engineerContext, salesContext] = await Promise.all([browser.newContext(options), browser.newContext(options)]);
  const [engineer, sales] = await Promise.all([engineerContext.newPage(), salesContext.newPage()]);
  const errors = [];
  for (const tab of [engineer, sales]) {
    tab.setDefaultTimeout(12000);
    tab.on("pageerror", error => errors.push(error.message));
    tab.on("response", response => {
      if (response.status() === 422) errors.push("422 " + new URL(response.url()).pathname);
    });
  }
  const engineeringApi = address.origin + "/api/engineering/" + taskId + "/cabinet";
  engineer.on("request", request => {
    if (new URL(request.url()).pathname === "/api/engineering/model-projects/" + taskId + "/bom") {
      errors.push("报价任务不应调用本地建模工程的 BOM 接口");
    }
  });
  const salesOrigin = "http://127.0.0.1:" + salesPort;
  const salesApi = salesOrigin + "/api/selection/quotes/" + address.searchParams.get("quoteId");
  const dashboard = salesOrigin + "/project-workbench.html?view=dashboard";
  const route = new URL(address.pathname, address.origin);
  route.searchParams.set("view", "models");
  route.searchParams.set("cabinetTask", taskId);
  const main = engineer.getByRole("main", exact("3D 模型配置"));
  const basics = main.getByRole("region", exact("基础规格和用料"));
  const canvas = main.locator(".price-viewport-host canvas:visible, .auto-canvas .fit-stage > canvas:first-child:visible");
  const assembly = main.getByRole("region", exact("装配清单"));
  const material = name => basics.getByRole("button", { name: new RegExp("^" + name + " ") });
  const button = (tab, name) => tab.getByRole("button", exact(name));
  const dialog = (tab, name) => tab.getByRole("dialog", exact(name));
  const capture = async (tab, name) => {
    if (evidenceDir) await tab.screenshot({ path: evidenceDir + "/" + name, quality: 90, animations: "disabled" });
  };
  const readJson = async (tab, target) => {
    const response = await tab.request.get(target);
    assert(response.ok(), "资料读取失败 " + response.status());
    return response.json();
  };
  const choose = async (name, option) => {
    await main.getByRole("combobox", exact(name)).click();
    await engineer.getByRole("option", exact(option)).click();
  };
  const originalButton = button(main, "核对原图");
  const stage = text => main.getByText(text, { exact: true }).waitFor();
  const publish = async reason => {
    await button(main, "保存并送审").click();
    const entry = dialog(engineer, "送销售审批");
    await entry.getByLabel("变更原因").fill(reason);
    await button(entry, "确认送审").click();
    await stage("待销售审批");
  };
  const approvalLink = code => sales.getByRole("row").filter({ hasText: code }).getByRole("link", { name: /审批变更/ });
  const openApproval = async (quote, direct) => {
    if (!direct) await sales.goto(dashboard);
    const link = approvalLink(quote.code);
    await link.waitFor({ timeout: 20000 });
    const href = new URL(await link.getAttribute("href"), sales.url());
    const current = await readJson(sales, salesApi);
    const change = current.lines[0].engineering.change;
    assert(change.state === "pending" && href.searchParams.get("engineeringChange") === change.id &&
      href.searchParams.get("quote") === quote.code && href.searchParams.get("quoteStep") === "configuration" &&
      href.searchParams.get("line") === quote.lines[0].key && href.searchParams.get("rid") === quote.id,
      "销售待办直接指向该报价第一项的当前待审批变更");
    await link.click();
    const review = dialog(sales, "工程变更");
    await review.waitFor();
    assert(new URL(sales.url()).searchParams.get("line") === quote.lines[0].key, "审批自动打开原报价的第一项");
    return review;
  };
  try {
    const initial = await readJson(engineer, engineeringApi);
    const quote = await readJson(sales, salesApi);
    assert(/^S\d+$/.test(quote.code) && initial.task.quoteCode === quote.code && initial.task.id === taskId && initial.task.drawingRevision === "B2"
      && initial.activeRevision === 1 && initial.previews.some(item => item.revision === 3)
      && initial.task.state === "working" && !quote.lines[0].engineering.change, "需要尚未送审的 B2 基线和 V03 历史");
    const original = initial.task.originalFileId;
    assert(quote.lines[0].engineering.id === taskId && !quote.lines[0].receipt && !quote.lines[1].receipt, "工程对应首项，两项均未交核算");
    await sales.goto(dashboard);
    const quoteRow = sales.getByRole("row").filter({ hasText: quote.code }).first();
    await quoteRow.waitFor();
    assert(!await approvalLink(quote.code).count(), "送审前没有审批变更待办");
    await engineer.goto(route.href);
    await button(basics, "基础规格").waitFor();
    assert(await button(basics, "基础规格").getAttribute("aria-pressed") === "false", "首次进入时收起基础规格");
    await button(basics, "基础规格").click();
    await basics.getByText("AE-202 · 双开门", { exact: true }).waitFor();
    await canvas.waitFor();
    assert((await basics.getByRole("definition").allTextContents()).join("/") === "1000/700/300",
      "基础规格按宽、高、深展示原始销售配置");
    assert(!(await basics.getByRole("spinbutton").count()), "销售交接配置默认只读");
    await capture(engineer, "engineering-config-review.jpg");

    await button(basics, "用料").click();
    assert(await basics.getByRole("list", exact("各板件用料")).getByRole("listitem").count() === 6, "六类板件用料");
    await material("顶板").click();
    const board = dialog(engineer, "顶板用料");
    await board.getByText("材料来源", { exact: true }).waitFor();
    await board.getByText("1.5 mm", { exact: true }).waitFor();
    assert(!(await board.getByRole("spinbutton").count()), "只读用料弹窗");
    await engineer.keyboard.press("Escape");
    assert(await material("顶板").evaluate(node => document.activeElement === node), "关闭用料详情回到原行");

    await choose("工程修订", "V03");
    const accessory = assembly.locator("button.cabinet-material-row[aria-pressed]")
      .filter({ hasText: /A3.*资料盒|资料盒.*A3/ });
    await accessory.waitFor();
    const caption = await accessory.innerText();
    assert(!/工程试配|JN-ATT-010|\d+\s*件/.test(caption), "清单只显示名称，型号和用量放入悬浮详情");
    await accessory.hover();
    const facts = engineer.getByRole("tooltip", exact(caption.trim() + "参数"));
    await facts.getByText("JN-ATT-010", { exact: true }).waitFor();
    await facts.getByText("每台用量", { exact: true }).waitFor();
    await canvas.waitFor();
    await capture(engineer, "engineering-config-stock.jpg");
    await accessory.click();
    await main.getByRole("button", { name: /^(关闭柜门|关门|关外门)$/ }).waitFor();
    assert(await accessory.getAttribute("aria-pressed") === "true", "点选资料盒后定位三维并保持清单高亮");
    await choose("客户图版", "B1 · 历史");
    await originalButton.waitFor();
    await main.getByRole("combobox", exact("客户图版")).filter({ hasText: "B1" }).waitFor();
    await material("顶板").waitFor();
    assert(await material("顶板").isVisible(), "切图版时留在用料并更新到该版");
    await originalButton.click();
    await main.getByRole("region", exact("客户原图 B1")).getByLabel("AE-202-B1.pdf 第 1 页", { exact: true }).waitFor();
    await assembly.waitFor();
    await button(main, "返回三维").click();
    await choose("客户图版", "B2");
    await originalButton.waitFor();
    await main.getByRole("combobox", exact("客户图版")).filter({ hasText: "B2" }).waitFor();
    await button(basics, "基础规格").click();
    await button(main, "申请变更").click();
    await button(basics, "用料").click();
    await material("顶板").click();
    const stock = board.getByRole("combobox", exact("库内材质"));
    const gauge = board.getByRole("spinbutton", exact("板厚（mm）"));
    await stock.click();
    await engineer.getByRole("option", exact("镀锌板 · SECC · 常规镀层")).click();
    assert(await gauge.inputValue() === "1.5", "选择材质保留顶板原厚度");
    await gauge.fill("1.8");
    assert((await stock.innerText()).includes("SECC"), "调整工程板厚保留材质档案");
    await button(board, "应用到配置").click();
    await publish("复核装配间隙后，顶板改为 1.8 mm。");

    let review = await openApproval(quote, true);
    await review.getByRole("rowheader", exact("顶板")).waitFor();
    const diff = await review.getByRole("row").filter({ has: sales.getByRole("rowheader", exact("顶板")) }).innerText();
    assert(diff.includes("1.5 mm") && diff.includes("1.8 mm"), "审批区可对照顶板新旧用料");
    assert(await review.getByRole("table").evaluate(table =>
      table.getBoundingClientRect().right <= table.closest('[role="dialog"]').getBoundingClientRect().right
      && table.scrollWidth <= table.clientWidth + 1), "审批对照表完整显示在弹窗中");
    await capture(sales, "engineering-config-approval.jpg");
    await button(review, "退回修改").click();
    await review.getByLabel("退回原因").fill("请补充顶板板厚调整依据。");
    await button(review, "确认退回").click();
    await stage("销售退回");
    await button(main, "修改变更").click();
    assert((await material("顶板").innerText()).includes("1.8 mm"), "退回后恢复原改动待重提");
    await publish("已核对装配间隙，保留原图版并采用 1.8 mm 顶板。");
    review = await openApproval(quote, false);
    const approvalResponse = sales.waitForResponse(response =>
      response.ok() && response.request().method() === "POST" && response.url().includes("/changes/"));
    await button(review, "同意变更").click();
    const approving = await (await approvalResponse).json();
    const candidate = approving.lines[0].engineering.change.revision;
    assert(approving.lines[0].revision === quote.lines[0].revision && candidate > 3,
      "CAD 尚在生成时，销售原明细保持批准前版本");

    await main.getByText("变更已生效", { exact: true }).waitFor({ timeout: 180000 });
    const applied = await readJson(engineer, engineeringApi);
    assert(applied.activeRevision === candidate && applied.task.originalFileId === original
      && applied.previews.some(item => item.revision === 3),
      "模型生成后同图版内新修订生效，旧修订可查");
    const active = applied.previews.find(item => item.revision === candidate);
    const model = await readJson(engineer, address.origin + active.meshUrl);
    assert(model.parts.find(item => item.id === "top")?.thickness === 1.8
      && active.boards.find(item => item.key === "top")?.thickness === 1.8, "CAD 返回顶板实体及 1.8 mm 材料快照");
    const published = await readJson(sales, salesApi);
    assert(published.lines[0].fields.sheetStock.top.thickness === 1.8
      && published.lines[0].revision === quote.lines[0].revision + 1
      && published.lines[1].revision === quote.lines[1].revision, "只回写销售原单的对应明细");

    await button(main, "完成核对").click();
    const finish = dialog(engineer, "完成技术核对");
    await finish.getByLabel("核对结论").fill("已核对 B2 原图与新修订顶板，可提交核算。");
    await button(finish, "保存结论").click();
    await finish.waitFor({ state: "hidden" });
    const completed = await readJson(engineer, engineeringApi);
    const receipt = await readJson(sales, salesApi);
    const [first, second] = receipt.lines;
    assert(completed.task.state === "done" && first.status === "submitted" && first.receipt
      && first.engineering.change.state === "applied" && first.revision === published.lines[0].revision
      && first.fields.sheetStock.top.thickness === 1.8, "技术完成后首项按生效版自动提交核算");
    assert(second.status === "draft" && second.revision === quote.lines[1].revision && !second.receipt, "第二项保留原草稿");
    await sales.goto(dashboard);
    await quoteRow.waitFor();
    assert(!await approvalLink(quote.code).count(), "核算后待审批变更已清除");
    const originalQuote = new URL("/project-workbench.html", salesOrigin);
    originalQuote.search = new URLSearchParams({ role: "sales", quote: quote.code, rid: quote.id, line: first.key, task: "current" });
    await sales.goto(originalQuote.href);
    await button(sales, "查看变更").click();
    const viewer = dialog(sales, "工程变更");
    await viewer.getByRole("rowheader", exact("顶板")).waitFor();
    assert((await viewer.innerText()).includes("1.8 mm") && !await button(viewer, "同意变更").count(),
      "生效后的顶板变更只读，不能再次审批");
    await capture(sales, "engineering-config-applied.jpg");
    assert(!errors.length, errors.join("\n"));
    return [
      "B2/V01 只读规格、用料详情、V03 装配定位、B1 原图与跨版保留页签",
      "销售待办直达原明细，审批对照、退回、重提",
      "真实 CAD 板厚核对，批准版本生效，原图和历史工程修订可查",
      "技术完成核对，原报价首项自动交核算，第二项保留草稿，已生效变更只读",
    ];
  } finally {
    await Promise.all([engineerContext.close(), salesContext.close()]);
  }
}
