// Run from staff_workspace_fixture.py, with its disposable database and loopback server.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");
const { NODO_FIXTURE_URL: origin, NODO_FIXTURE_PASSWORD: password, NODO_SHOTS: shots } = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && password);

async function check(browser, slot, expected) {
  const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1600, height: 900 } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(12500);
    const errors = [], denied = new Set();
    page.on("pageerror", e => errors.push(e.message));
    page.on("response", r => {
      const url = new URL(r.url());
      if (url.origin === origin && r.status() >= 400) denied.add(r.status() + " " + url.pathname);
    });
    await context.route(/^https?:\/\//, route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(origin + "/login");
    await page.locator('[name="username"]').fill("TEST-" + slot);
    await page.locator('[name="password"]').fill(password);
    await page.getByRole("button").click();
    await page.waitForURL(origin + "/account/password");
    await page.locator('[name="password"]').fill(password);
    const next = randomUUID();
    await page.locator('[name="new_password"]').fill(next);
    await page.locator('[name="confirmation"]').fill(next);
    await page.getByRole("button", { name:"保存密码" }).click();
    await page.waitForURL(url => !url.pathname.includes("password"));
    await page.getByRole("button", { name: /账号菜单/ }).waitFor();
    const identity = await page.locator("#nodo-account").textContent().then(JSON.parse);
    assert.equal(identity.role, expected);
    assert.equal(identity.canReviewQuotes, slot === 1);
    assert.equal(identity.technicalSupervisor, slot === 3);
    assert(!identity.previewAccountSwitch && !identity.staffDirectory);
    if (expected === "sales") {
      await page.getByRole("heading", {name:"我的待办"}).waitFor();
      assert.equal(await page.locator("html").getAttribute("data-workspace-role"), slot === 1 ? "supervisor" : "sales");
    } else {
      const result = await context.request.get(origin + "/api/workspace/order-work");
      assert.equal(result.status(), 200);
      assert.equal((await result.json()).supervisor, slot === 3);
    }
    if (shots) await page.screenshot({ path:path.join(shots, "staff-" + slot + ".png"), animations:"disabled" });
    console.log("Opened", slot, await page.title(), "denied", [...denied], "errors", errors);
    assert.deepEqual(errors, []);
    assert.deepEqual([...denied], []);
  } finally {
    await context.close();
  }
}
async function checkAdmin(browser, state) {
  const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1600, height: 900 } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(9500);
    await context.route(/^https?:\/\//, route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const login = await context.request.post(origin + "/login", {
      headers:{Origin: origin}, form:{username:"000", password:"local-check"}, maxRedirects:0
    });
    assert.equal(login.status(),303);
    await page.goto(origin + "/project-workbench.html?view=staff");
    const search = page.getByRole("searchbox", {name:"搜索员工"});
    await search.fill("TEST-");
    const table = page.getByRole("table", {name:"员工账号名单"});
    await table.getByText(state, {exact:true}).first().waitFor();
    assert.equal(await table.getByText(state, {exact:true}).count(), 4);
    const manager = table.getByRole("row").filter({hasText: /TEST-1\b/});
    await manager.getByRole("button", {name:/编辑.*的账号/}).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("个人登录" + state, {exact:true}).waitFor();
    assert(!/已被现有账号占用|个人登录未开通/.test(await dialog.innerText()));
    console.log("Verified administrator view", state, "x4");
  } finally {
    await context.close();
  }
}
async function run() {
  const browser = await chromium.launch({ executablePath: process.env.NODO_BROWSER });
  try {
    await checkAdmin(browser, "待首次改密");
    for (const [slot, role] of [[1, "sales"], [2, "sales"], [3, "engineering"], [12, "engineering"]]) {
      await check(browser, slot, role);
    }
    await checkAdmin(browser, "已启用");
  } finally {
    await browser.close();
  }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
