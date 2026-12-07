// The sales and engineering ports must share the fresh AE-202 handoff fixture.
async page => {
  const startingUrl = new URL(page.url());
  const salesOrigin = startingUrl.origin;
  const engineeringOrigin = "http://127.0.0.1:53262";
  const peerOrigin = "http://127.0.0.1:53263";
  const supplementPath = startingUrl.searchParams.get("supplement");
  const dashboard = salesOrigin + "/project-workbench.html?view=dashboard";
  const drawingName = "AE-202-B1.pdf";
  const supplementName = "AE-202-B1-A4安装孔位.pdf";
  const requirements = "核对右门 A4 安装孔距和定位基准。";
  const missing = "请补 A4 安装孔距和右门定位基准。";
  const conclusion = "已核对 B1 原图及 A4 孔位补图，孔距 160 × 120 mm，可提交核算。";
  const exact = name => ({ name, exact: true });
  const assert = (truthy, message) => { if (!truthy) throw new Error(message); };
  const post = (tab, origin, path, data, kind) => tab.request.post(origin + path, {
    data, headers: { Origin: origin, "X-NODO-Request": kind }
  });
  const checks = [];
  const errors = [];
  const browser = page.context().browser();
  const salesProfile = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", reducedMotion: "reduce" });
  const engineeringProfile = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", reducedMotion: "reduce" });
  const sales = await salesProfile.newPage();
  const engineer = await engineeringProfile.newPage();
  for (const tab of [sales, engineer]) {
    tab.setDefaultTimeout(8000);
    tab.on("pageerror", error => errors.push(error.message));
  }
  try {
    const docs = await (await sales.request.get(salesOrigin + "/api/selection/quotes")).json();
    const draft = docs[0], line = draft?.lines[0], other = draft?.lines[1];
    assert(supplementPath && docs.length === 1 && draft.code === "S00048" &&
      line.revisionLabel === "B1" && !line.engineering && line.status === "confirmed" && other.status === "draft",
    "使用未流转的 AE-202 B1 独立验收库");
    const mainOriginal = line.files.find(file => file.name === drawingName);
    const oldOriginal = line.files.find(file => file.revisionLabel === "A0");
    const actor = await (await engineer.request.get(engineeringOrigin + "/api/engineering")).json();
    assert(actor.member === "周临" && actor.tasks.length === 0, "技术工作台初始状态");

    await sales.goto(dashboard);
    const home = sales.getByRole("main", exact("工作台"));
    const todo = home.getByRole("region", { name: /我的待办/ });
    await todo.getByRole("link", { name: /S00048.*AE-202.*去办理/ }).click();
    const quote = sales.getByRole("region", exact("报价选型"));
    await quote.getByRole("heading", exact("AE-202 双门控制柜")).waitFor();
    const lineAddress = new URL(sales.url());
    assert(lineAddress.searchParams.get("line") === line.key &&
      lineAddress.searchParams.get("rid") === draft.id, "销售从待办打开原报价明细");
    await quote.getByRole("button", exact("交技术核对")).click();
    const dispatch = sales.getByRole("dialog", exact("交技术核对"));
    assert((await dispatch.getByRole("combobox", exact("本次主原图")).textContent()).includes(drawingName + " · B1"),
      "交接表单预选 B1 主原图");
    await dispatch.getByLabel("核对要求", { exact: true }).fill(requirements);
    await dispatch.getByLabel("核对期限（选填）").fill("2026-12-09");
    await dispatch.getByRole("button", exact("确认交接")).click();
    await quote.getByText("待技术接收", { exact: true }).waitFor();
    assert(await quote.getByRole("button", exact("提交核算")).isDisabled(), "技术完成前不能提交该明细核算");
    assert((await post(sales, salesOrigin, "/api/selection/quotes/" + draft.id + "/submit",
      { lines: [{ key: line.key, revision: line.revision }] }, "selection")).status() === 409, "服务端同时阻止提前交核算");
    checks.push("销售原单选择 B1 发起交接，资料就绪前锁住本行核算");

    await engineer.goto(engineeringOrigin + "/");
    const tech = engineer.getByRole("main", exact("技术工作台"));
    const detail = engineer.getByRole("dialog", exact("任务详情"));
    const cabinetRow = tech.getByRole("table", exact("技术任务列表")).getByRole("button", { name: /AE-202 双门控制柜/ });
    await cabinetRow.click();
    await detail.getByRole("heading", exact("AE-202 双门控制柜")).waitFor();
    await detail.getByText(requirements, { exact: true }).first().waitFor();
    await detail.getByRole("button", { name: /AE-202-B1\.pdf/ }).click();
    const originalViewer = engineer.getByRole("dialog", { name: /AE-202 双门控制柜.*B1/ });
    await originalViewer.locator(".sel-paper:not([hidden]) canvas").waitFor();
    await originalViewer.getByRole("link", exact("下载原图")).waitFor();
    const url = await originalViewer.getByRole("link", exact("下载原图")).getAttribute("href");
    const bytes = await (await engineer.request.get(url)).body();
    assert(bytes.includes(Buffer.from("(B1) Tj")), "服务端交接的是含 B1 图签的实际 PDF");
    const taskId = url.split("/").at(-3);
    assert((await engineer.request.get(engineeringOrigin + "/api/selection/quotes")).status() === 403 &&
      (await engineer.request.get(engineeringOrigin + "/api/engineering/" + taskId + "/files/" + oldOriginal.id)).status() === 404,
    "技术只能通过交接读取 B1，销售列表和 A0 旧图仍独立授权");
    await engineer.keyboard.press("Escape");
    await detail.getByRole("button", exact("接单")).click();
    await detail.locator(".eng-detail-customer").getByText(/周临/).waitFor();
    const secondClaim = await post(engineer, peerOrigin, "/api/engineering/" + taskId + "/claim",
      { version: 1 }, "engineering");
    assert(secondClaim.status() === 409, "另一技术员的旧视图接单失败");
    assert((await post(sales, salesOrigin, "/api/engineering/" + taskId + "/complete",
      { version: 2, note: conclusion }, "engineering")).status() === 403, "销售不能代替技术核对");
    checks.push("技术岗位查看真实两页 B1，接单归属和跨岗位权限正确");

    await detail.getByRole("button", exact("退回补资料")).click();
    const returned = engineer.getByRole("dialog", exact("退回补资料"));
    await returned.getByLabel("需要补充的资料").fill(missing);
    await returned.getByRole("button", exact("确认退回")).click();
    await detail.getByText(missing, { exact: true }).waitFor();
    await sales.goto(dashboard);
    const needsFiles = todo.getByRole("link", { name: /S00048.*AE-202.*去补资料/ });
    await needsFiles.waitFor();
    await sales.screenshot({ path: "output/playwright/engineering-handoff-sales.png", animations: "disabled" });
    await needsFiles.click();
    assert(new URL(sales.url()).searchParams.get("line") === line.key, "补件跳到同一条报价明细");
    await quote.getByRole("button", exact("补资料并重提")).click();
    const supplement = sales.getByRole("dialog", exact("补资料并重提"));
    await supplement.getByLabel("补件说明").fill("已补 A4 孔距 160 × 120 mm 与右门定位基准，主图仍为 B1。");
    await supplement.locator('input[type="file"]').setInputFiles(supplementPath);
    await supplement.getByText(supplementName, { exact: true }).waitFor();
    await supplement.getByRole("button", exact("提交补件")).click();
    await quote.getByText("补件待复核", { exact: true }).waitFor();
    checks.push("技术退回生成销售去补资料，从原明细提交 B1 孔位补图");

    await engineer.getByRole("button", exact("刷新技术待办")).click();
    await tech.getByRole("button", exact("待接收")).click();
    await cabinetRow.click();
    await detail.getByText("补件待复核", { exact: true }).waitFor();
    await detail.getByRole("button", { name: /AE-202-B1-A4安装孔位\.pdf/ }).click();
    await originalViewer.locator(".sel-paper:not([hidden]) canvas").waitFor();
    await engineer.keyboard.press("Escape");
    await detail.getByRole("button", exact("接单")).click();
    await detail.getByRole("button", exact("完成核对")).click();
    const finish = engineer.getByRole("dialog", exact("完成核对"));
    await finish.getByLabel("核对结论").fill(conclusion);
    await finish.getByRole("button", exact("保存结论")).click();
    await detail.getByText(conclusion, { exact: true }).first().waitFor();
    await engineer.reload();
    await cabinetRow.click();
    await detail.getByText(conclusion, { exact: true }).first().waitFor();
    const summary = await (await engineer.request.get(engineeringOrigin + "/api/engineering")).json();
    assert(summary.tasks.length === 1 && summary.tasks[0].id === taskId && summary.tasks[0].events.length === 6
      && summary.tasks[0].original.id === mainOriginal.id && summary.tasks[0].supplements.length === 1,
    "刷新后仍是同一条 B1 任务，接单退回和结论均可追溯");
    await engineer.screenshot({ path: "output/playwright/engineering-handoff-workbench.png", animations: "disabled" });
    checks.push("技术复核同版补图，完成后重开仍可查全部交接记录");

    await sales.reload();
    await quote.getByText("技术已核对", { exact: true }).waitFor();
    const submit = quote.getByRole("button", exact("提交核算（1）"));
    await submit.click();
    const confirmation = sales.getByRole("dialog", exact("提交核算"));
    await confirmation.getByRole("checkbox", exact("AE-202 双门控制柜")).waitFor();
    await confirmation.getByRole("button", exact("确认提交 1 项")).click();
    const receiptLink = quote.getByRole("link", { name: "查看回执", exact: false });
    await receiptLink.waitFor();
    const receiptAddress = await receiptLink.getAttribute("href");
    const receipt = await salesProfile.newPage();
    await receipt.goto(receiptAddress);
    await receipt.getByRole("heading", exact("技术核对 · B1")).waitFor();
    await receipt.getByText("周临 · " + conclusion, { exact: true }).waitFor();
    await receipt.getByRole("link", exact(drawingName)).waitFor();
    await receipt.getByRole("link", exact(supplementName)).waitFor();
    assert(await receipt.getByRole("link", exact("AE-202-A0.pdf")).count() === 0, "核算仅收到本次 B1 原图和补件");
    const updated = await (await sales.request.get(salesOrigin + "/api/selection/quotes/" + draft.id)).json();
    assert(updated.lines[0].receipt && updated.lines[1].status === other.status && !updated.lines[1].receipt,
      "本次只提交 AE-202，其他明细原样保留");
    await receipt.screenshot({ path: "output/playwright/engineering-handoff-costing.png", animations: "disabled" });
    checks.push("原明细恢复提交核算，核算真实收件到本版原图、补图和结论");
    assert(errors.length === 0, errors.join("\n"));
    return checks;
  } finally {
    await salesProfile.close();
    await engineeringProfile.close();
  }
}
