// Run via order_review_inbox_fixture.py. Never sign in to a deployed workspace.
const assert = require("node:assert/strict");
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");
const { NODO_FIXTURE_URL: origin, NODO_FIXTURE_PASSWORD: password, NODO_TEST_ORDER: number } = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && password && number);

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.NODO_BROWSER });
  const errors = [];
  try {
    const dashboard = origin + "/project-workbench.html?view=dashboard";
    async function enter(username) {
      const ctx = await browser.newContext({ locale: "zh-CN", viewport: { width: 1707, height: 889 } });
      await ctx.route(/^https?:\/\//, route =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const login = await ctx.request.post(origin + "/login", {
        headers: { Origin: origin }, form: { username, password }, maxRedirects: 0
      });
      assert.equal(login.status(), 303);
      const page = await ctx.newPage();
      page.on("pageerror", e => { errors.push(e.message); console.log("ERROR", e.message); });
      page.setDefaultTimeout(8000);
      await page.goto(dashboard);
      return page;
    }
    const lead = await enter("grid-supervisor");
    const alert = lead.getByLabel("审批提醒", {exact:true});
    const rail = lead.locator("#workspace-sidebar button[aria-label^='通知']");
    const dialog = lead.locator("dialog[open] form[data-order-review]");
    const checkDialog = async () => {
      await dialog.waitFor();
      const text = await dialog.innerText();
      for (const fact of [number,"审批订单","交货日期","双门控制柜","审批通过","退回修改"]) assert(text.includes(fact),fact);
    };
    await alert.filter({hasText:number}).waitFor();
    await alert.getByRole("button",{name:"关闭审批提醒"}).click();
    await rail.click();
    const notice = lead.getByRole("link",{name:/订单待审批.*打开原单/});
    await notice.waitFor();
    assert.equal(await notice.count(),1);
    await notice.click();
    await checkDialog();
    console.log("PASS order notification opens the review directly");
    await lead.keyboard.press("Escape");
    await lead.goto(dashboard);
    const approvals = lead.getByRole("button",{name:/^审批/});
    await approvals.click();
    const task = lead.getByRole("link",{name:new RegExp(number+".*去审批")});
    await task.waitFor();
    assert.equal(await task.count(),1);
    assert.equal(await alert.count(),0);
    await rail.click();
    await notice.waitFor();
    assert(!/未读/.test(await notice.getAttribute("aria-label")));
    await lead.keyboard.press("Escape");
    await task.click();
    await checkDialog();
    console.log("PASS read state, reload dedup and pending homepage review");
    const sales = await enter("001");
    await sales.getByRole("button",{name:/^赢单/}).click();
    await sales.getByRole("link",{name:new RegExp(number+".*看进度")}).waitFor();
    assert.equal(await sales.getByRole("link",{name:/去审批/}).count(),0);
    assert.equal(await sales.getByLabel("审批提醒",{exact:true}).count(),0);
    await sales.getByText("订单进度",{exact:true}).click();
    await sales.getByText(number,{exact:true}).filter({visible:true}).first().waitFor();
    console.log("PASS sales progress and permission isolation");
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode=1; });
