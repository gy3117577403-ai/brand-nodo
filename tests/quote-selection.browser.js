// Run on an isolated service seeded by selection_fixture.py. Pass ?receiverPort=... to exercise a separate read-only receiver.
async (page) => {
  const base = new URL(page.url());
  const browser = page.context().browser();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  const receiverContext = await browser.newContext({ locale: "zh-CN" });
  const tab = await context.newPage();
  tab.setDefaultTimeout(7000);
  const errors = [],
    passed = [];
  tab.on("pageerror", (error) => errors.push(error.message));
  const assert = (condition, reason) => {
    if (!condition) throw Error(reason);
  };
  const dash = base.origin + "/project-workbench.html?view=dashboard";
  const body = tab.locator(".sel-page");
  const button = (name) => body.getByRole("button", { name, exact: true });
  const dialog = tab.locator("#selection-dialog");
  const spec = (key) => body.locator('[data-spec="' + key + '"] input').first();
  const record = (id) => tab.evaluate(async (id) => (await fetch("/api/selection/quotes/" + id)).json(), id);
  try {
    await tab.goto(dash);
    const { id, keys, code } = await tab.evaluate(async () => {
      const reference = await (
        await fetch("/api/selection/quotes/ebba9d04-7156-44cf-9cf7-4f57222b63af")
      ).json();
      if (!reference.lines) throw Error("Run against the isolated selection fixture.");
      const id = crypto.randomUUID(),
        keys = reference.lines.map(() => crypto.randomUUID());
      const form = new FormData();
      const lines = [];
      for (const [i, l] of reference.lines.entries()) {
        const files = [];
        for (const [j, f] of l.files.entries()) {
          const part = "f" + i + "_" + j;
          form.append(part, await (await fetch("/api/selection/files/" + f.id)).blob(), f.name);
          files.push({ part, name: f.name });
        }
        lines.push({ ...l, key: keys[i], files });
      }
      form.append("quote", JSON.stringify({ ...reference, id, code: "S00981", kind: "quote", lines }));
      const hdr = { "X-NODO-Request": "selection" };
      const response = await fetch("/api/selection/quotes", { method: "POST", headers: hdr, body: form });
      const created = await response.json();
      if (!response.ok) throw Error(created.error);
      for (const i of [0, 2]) {
        const l = created.lines[i];
        const fields = { ...reference.lines[i].fields, evidence: {} };
        if (i === 0) fields.evidence.width = { file: l.files[0].id, page: 1, x: 0.314, y: 0.25 };
        const res = await fetch("/api/selection/quotes/" + id + "/lines/" + l.key, {
          method: "PUT",
          headers: { ...hdr, "Content-Type": "application/json" },
          body: JSON.stringify({
            revision: l.revision,
            status: i === 2 ? "confirmed" : "draft",
            fields,
            reason: "",
          }),
        });
        if (!res.ok) throw Error((await res.json()).error);
      }
      return { id, keys, code: created.code };
    });
    await tab.reload();
    const row = (i) => tab.locator('a[data-task-id="' + id + "." + keys[i] + '"]');
    const mine = tab.locator("#home-workbench-todos").getByRole("button", { name: /^待我处理/ });
    await mine.click();
    await row(0).locator("xpath=ancestor::tr").getByText(code, { exact: true }).click();
    await body.getByRole("heading", { name: "AE-202 双门控制柜", exact: true }).waitFor();
    await body.locator(".sel-paper:visible").waitFor();
    assert(new URL(tab.url()).searchParams.get("line") === keys[0], "整行进入对应报价明细");
    await button("下一页").click();
    await body.locator(".sel-pagination").getByText("2 / 2", { exact: true }).waitFor();
    await body.locator(".sel-paper:visible").waitFor();
    await button("放大").click();
    await body.getByText("125%", { exact: true }).waitFor();
    await button("旋转原图").click();
    await body.locator(".sel-paper:visible").waitFor();
    await button("适合窗口").click();
    await body.getByText("100%", { exact: true }).waitFor();
    await button("查看宽依据").click();
    await body.locator(".sel-pin").waitFor();
    await body.locator(".sel-pagination").getByText("1 / 2", { exact: true }).waitFor();
    const separator = body.getByRole("separator", { name: "核对原图" });
    const old = await separator.getAttribute("aria-valuenow");
    await separator.focus();
    await separator.press("ArrowRight");
    await tab.waitForFunction(
      (v) => document.querySelector(".sel-page [role=separator]").getAttribute("aria-valuenow") !== v,
      old,
    );
    const box = await separator.boundingBox();
    await tab.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await tab.mouse.down();
    await tab.mouse.move(box.x - 70, box.y + box.height / 2, { steps: 8 });
    await tab.mouse.up();
    passed.push("整行直达、PDF 双页、放大与适配、旋转及证据回定位、键盘与拖拽分栏");

    await spec("material").fill("");
    await button("确认此项").click();
    assert(await spec("material").evaluate((el) => document.activeElement === el), "缺材质聚焦字段");
    await spec("material").fill("SECC");
    const model = body.getByRole("combobox", { name: "柜型", exact: true });
    await model.fill("AE-101");
    await model.press("ArrowDown");
    await model.press("Enter");
    await spec("height").fill("800");
    await body.getByRole("button", { name: /柜型基准与其他选配/ }).click();
    await body.getByText("MS813 小方锁", { exact: true }).waitFor();
    await spec("height").fill("801");
    await body.getByText("MS821 大锁", { exact: true }).waitFor();
    await body.getByText("配套锁杆（156）", { exact: true }).waitFor();
    await button("标记柜体高依据").click();
    const paper = body.locator(".sel-paper");
    await paper.waitFor({ state: "visible" });
    const r = await paper.boundingBox();
    await paper.click({ position: { x: r.width * 0.33, y: r.height * 0.43 } });
    await body.locator(".sel-pin").getByText("柜体高", { exact: true }).waitFor();
    await button("下一项明细").click();
    await body.getByText("请下载原件核对", { exact: true }).waitFor();
    await body.getByRole("link", { name: "下载 端子安装板.dxf" }).waitFor();
    await button("标记待补件").click();
    await dialog.getByRole("button", { name: "保存待补件" }).click();
    await dialog.getByRole("alert").filter({ hasText: "请填写需要补充的资料" }).waitFor();
    await dialog.getByLabel("待补资料").fill("缺少安装孔距，请补 B2 版");
    await dialog.getByRole("button", { name: "保存待补件" }).click();
    await dialog.waitFor({ state: "hidden" });
    await body
      .locator(".sel-reason")
      .getByText(/安装孔距/)
      .waitFor();
    await button("上一项明细").click();
    assert((await spec("height").inputValue()) === "801", "跨行保留本行修改");
    await tab.reload();
    await body.locator(".sel-paper:visible").waitFor();
    assert((await model.inputValue()) === "AE-101 · 单开门", "刷新恢复该行未保存的修改");
    await button("确认此项").click();
    await body.locator(".sel-form-title").getByText("已确认", { exact: true }).waitFor();
    const confirmed = await record(id);
    assert(
      confirmed.lines[0].fields.evidence.height.file === confirmed.lines[0].files[0].id,
      "原图证据绑定到正确文件",
    );
    assert(
      confirmed.lines[1].status === "missing" && confirmed.lines[1].reason.includes("孔距"),
      "补件独立保留",
    );
    passed.push("必填定位、键盘搜索选型、800/801 mm 分界、原图标点、缺项理由与跨行草稿恢复");

    const select = body.getByRole("combobox", { name: "当前明细" });
    await select.click();
    await tab.getByRole("option", { name: /端子安装板/ }).click();
    await button("补充原图").click();
    await dialog.getByLabel("图版", { exact: true }).fill("B2");
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "补充尺寸.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        await tab.evaluate(() => {
          const c = document.createElement("canvas");
          c.width = 72;
          c.height = 48;
          const ctx = c.getContext("2d");
          ctx.fillStyle = "#315c50";
          ctx.fillRect(9, 9, 54, 30);
          return c.toDataURL("image/png").split(",")[1];
        }),
        "base64",
      ),
    });
    await dialog.getByRole("button", { name: "保存原图" }).click();
    await dialog.waitFor({ state: "hidden" });
    await body.locator(".sel-paper:visible").waitFor();
    assert((await record(id)).lines[1].status === "missing", "补原件后仍由经办人确认");
    await button("上一项明细").click();
    await body.locator(".sel-paper:visible").waitFor();
    await body.getByRole("button", { name: /提交核算.*2/ }).click();
    await dialog.getByRole("checkbox", { name: "线槽固定支架" }).uncheck();
    const confirmation = dialog.getByRole("button", { name: "确认提交 1 项" });
    await tab.route("**/api/selection/quotes/*/submit", (route) => route.abort("failed"));
    await confirmation.click();
    await dialog.getByRole("alert").filter({ hasText: "未连接" }).waitFor();
    assert((await record(id)).lines[0].status === "confirmed", "离线未假报完成");
    await tab.unroute("**/api/selection/quotes/*/submit");
    await confirmation.click();
    await dialog.waitFor({ state: "hidden" });
    await body.getByText("核算岗已收件", { exact: false }).first().waitFor();
    const sent = await record(id);
    assert(sent.lines.map((l) => l.status).join() === "submitted,missing,confirmed", "仅勾选的一项提交");
    const rx = await receiverContext.newPage();
    const receiver = base.searchParams.has("receiverPort")
      ? "http://127.0.0.1:" + base.searchParams.get("receiverPort")
      : base.origin;
    await rx.goto(receiver + "/costing?receipt=" + sent.lines[0].receipt);
    const receipt = rx.locator("details[open]").filter({ hasText: code });
    await receipt.getByText("MS821 大锁", { exact: false }).waitFor();
    const original = receipt.getByRole("link", { name: "AE-202-GA.pdf" });
    const bytes = await rx.request.get(await original.getAttribute("href"));
    assert((await bytes.body()).toString("ascii", 0, 8).startsWith("%PDF-1.4"), "独立核算端收到原件");
    if (receiver !== base.origin)
      assert(
        (await rx.request.get(receiver + "/api/selection/quotes")).status() === 403,
        "核算端不能改选型或读取销售草稿",
      );
    passed.push("CAD 下载、图片补件、Arc 勾选提交、离线失败后重试、独立核算收件与原件读取");

    await tab.getByRole("button", { name: "返回我的待办", exact: true }).click();
    await row(1).waitFor();
    assert(await mine.getAttribute("aria-pressed") === "true", "办结后仍回到待我处理筛选");
    assert(await row(0).count() === 0 && await row(2).isVisible(), "已提交项离开销售待办，未提交项保留");
    await row(1).click();
    await body
      .locator(".sel-reason")
      .getByText(/安装孔距/)
      .waitFor();
    await tab.setViewportSize({ width: 390, height: 760 });
    const mobile = body.locator(".sel-mobile-nav");
    await mobile.getByRole("button", { name: "核对原图" }).click();
    await body.locator(".sel-paper:visible").waitFor();
    await mobile.getByRole("button", { name: "逐项选型" }).click();
    await body.getByRole("combobox", { name: "当前明细" }).waitFor();
    assert(await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "窄屏不溢出");
    assert(errors.length === 0, errors.join(" / "));
    passed.push("返回待办、直接重开待补件明细、窄屏原图与表单切换");
    return { passed: passed.length, checks: passed, quote: code };
  } catch (failure) {
    throw new Error(
      String(failure) +
        " at " +
        tab.url() +
        " after " +
        passed.length +
        " groups; " +
        (await body.innerText({ timeout: 500 }).catch(() => tab.title())).slice(0, 1200) +
        " / " +
        errors.join(", "),
    );
  } finally {
    await receiverContext.close();
    await context.close();
  }
}
