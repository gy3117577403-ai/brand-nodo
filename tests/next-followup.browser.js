// Read the AE-202 service records using a fresh browser profile after quote-flow.browser.js.
async page => {
  const context = await page.context().browser().newContext({
    viewport: { width: 1440, height: 950 }, locale: "zh-CN", timezoneId: "America/Los_Angeles"
  });
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const errors = [];
  try {
    await context.addInitScript(() => {
      localStorage.setItem("brand-nodo.quote-flow.S00048.V1.sent", "2020-09-01T00:00:00Z");
      localStorage.setItem("brand-nodo.next-followup." + encodeURIComponent(JSON.stringify(["S00048", "V1"])), "2099-01-01");
    });
    const tab = await context.newPage();
    tab.setDefaultTimeout(6500);
    tab.on("pageerror", error => errors.push(error.message));
    await tab.goto(new URL("?view=dashboard", page.url()).href);
    const reminders = tab.getByRole("region", { name: "工作台预警", exact: true });
    const followup = reminders.getByRole("tab", { name: "客户预警" });
    await followup.click();
    const list = reminders.getByRole("region", { name: "下次跟进", exact: true });
    const todo = tab.getByRole("region", { name: "我的待办", exact: true });
    await todo.getByRole("link", { name: /S00048，V1，去办理/ }).waitFor();
    assert(await todo.locator("[data-finished]").count() === 0, "重新打开首页时旧发出回执无需再办");
    const first = list.getByRole("link", { name: /查看原报价 S00048 V1/ });
    const second = list.getByRole("link", { name: /查看原报价 S00048 V2/ });
    await first.waitFor();
    await second.waitFor();
    assert((await first.locator("time").getAttribute("datetime")).endsWith("08:00:00.000+00:00"),
      "第二浏览器使用服务端 V1 上约定的北京时间");
    assert((await second.locator("time").getAttribute("datetime")).endsWith("15:59:00.000+00:00"),
      "第二浏览器使用服务端 V2 上约定的北京时间");
    assert(!(await list.innerText()).includes("2099"), "旧本地日期不参与正式提醒");
    const firstUrl = await first.getAttribute("href");
    assert(new URL(firstUrl).searchParams.get("version") === "V1", "V1 提醒链接绑定版本");
    await first.click();
    const record = tab.getByRole("main", { name: "销售报价原单" });
    const history = record.getByRole("list", { name: "本版沟通记录" });
    await record.getByText("S00048 / V1", { exact: true }).waitFor();
    await history.getByText(/铭牌移至右门上沿/).waitFor();
    await record.locator(".quote-flow-dispatch-receipt").getByText("客户项目联系人", { exact: true }).waitFor();
    assert(!(await history.innerText()).includes("已转交采购"), "V1 记录未串到 V2");
    await record.getByRole("button", { name: "工作台", exact: true }).click();
    await second.click();
    await record.getByText("S00048 / V2", { exact: true }).waitFor();
    await history.getByText(/已转交采购核对/).waitFor();
    await record.locator(".quote-flow-dispatch-receipt").getByText("客户采购联系人", { exact: true }).waitFor();
    await record.getByRole("link", { name: "AE-202-B1.pdf", exact: true }).waitFor();
    assert(!await history.getByText(/铭牌移至右门上沿/).isVisible(), "V2 记录未串到 V1");
    assert(errors.length === 0, errors.join("\n"));
    return ["独立会话读取两版提醒和北京时间", "V1/V2 原图、收件人和沟通记录各归本版"];
  } finally {
    await context.close();
  }
}
