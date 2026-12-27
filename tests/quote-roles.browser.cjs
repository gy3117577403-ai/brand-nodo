// python tests/customer_stage2_fixture.py --roles. All records are local to the temporary office.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");

const { NODO_FIXTURE_URL: origin, NODO_FIXTURE_PASSWORD: password, NODO_DRAWING_FOLDER: folder, NODO_SHOTS: shots } = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && password && folder, "Use the isolated --roles fixture");
const selection = origin + "/api/selection";
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

async function run() {
  const originals = new Map();
  for (const relative of await fs.readdir(folder, { recursive: true })) {
    if (/\.pdf$/i.test(relative)) originals.set(path.basename(relative), digest(await fs.readFile(path.join(folder, relative))));
  }
  assert.equal(originals.size, 10);
  if (shots) {
    assert(path.relative(path.resolve(__dirname, ".."), path.resolve(shots)).startsWith(".." + path.sep),
      "Keep screenshots outside the checkout");
    await fs.mkdir(shots, { recursive: true });
  }
  const browser = await chromium.launch({ headless: true, executablePath: process.env.NODO_BROWSER || undefined });
  const errors = [];
  let active;
  async function shot(page, name) {
    if (shots) await page.screenshot({ path: path.join(shots, "roles-" + name + ".png"), animations: "disabled" });
  }
  async function login(member, role) {
    const context = await browser.newContext({ viewport: { width: 1536, height: 970 }, locale: "zh-CN", reducedMotion: "reduce" });
    const page = active = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin + "/login");
    await page.locator('input[name="username"]').fill("crm-" + member);
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await page.waitForURL(url => url.pathname !== "/login");
    assert.equal(await page.locator("#nodo-account").evaluate(el => JSON.parse(el.textContent).role), role);
    return page;
  }
  async function original(page, url, name) {
    const response = await page.request.get(url);
    assert(response.ok(), "Original read returned " + response.status());
    assert.equal(digest(await response.body()), originals.get(name));
    await response.dispose();
  }
  async function preview(page, host, link, seen) {
    const name = await link.getAttribute("download");
    assert(originals.has(name) && !seen.has(name), "Each PDF must appear exactly once");
    const url = new URL(await link.getAttribute("href"), origin);
    assert.equal(url.origin, origin);
    assert.match(url.pathname, /^\/api\/selection\/files\/[\da-f-]+$/i);
    await host.locator('.draft-pdf-frame[data-placed="true"] .pdfViewer .page[data-loaded="true"]').waitFor();
    await host.locator(".pdfViewer canvas:visible").first().waitFor();
    await original(page, url.href, name);
    seen.set(name, url.href);
  }
  async function sales(page, role) {
    await page.goto(origin + "/project-workbench.html?role=sales&view=dashboard&newQuote=1");
    const dialog = page.getByRole("dialog", { name: "新建报价", exact: true });
    const customer = role === "admin" ? "北岫装配一组" : "云砚成套协作组";
    await dialog.locator("#quote-customer").fill(customer);
    await dialog.getByRole("option", { name: customer, exact: true }).click();
    await dialog.getByRole("button", { name: "创建草稿", exact: true }).click();
    const record = page.locator("#sales-record");
    await record.locator("#sales-record-line").filter({ hasText: "待添加产品" }).waitFor();
    const rid = new URL(page.url()).searchParams.get("rid");
    assert(rid);
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"),
      record.getByRole("button", { name: "上传图纸", exact: true }).click()]);
    assert(await chooser.element().evaluate(el => el.webkitdirectory));
    await chooser.setFiles(folder);
    const cards = record.locator("button[data-product-key]");
    await cards.nth(9).waitFor({ timeout: 60000 });
    assert.equal(await cards.count(), 10);
    const viewer = record.locator(".sel-viewer");
    const files = new Map();
    for (let i = 0; i < 10; i++) {
      await cards.nth(i).click();
      const line = await cards.nth(i).getAttribute("data-product-key");
      await page.waitForURL(url => url.searchParams.get("rid") === rid && url.searchParams.get("line") === line);
      const link = viewer.getByRole("link", { name: "下载原图" });
      await preview(page, viewer, link, files);
      const name = path.parse(await link.getAttribute("download")).name.trim().replace(/\s*\.\s*/g, ".");
      assert.equal(await cards.nth(i).locator("strong").textContent(), name);
      if (i === 0 || i === 9) await shot(page, role + "-" + (i + 1));
    }
    assert.equal(files.size, 10);
    console.log("PASS", role, "signed in, imported folder, selected ten products, rendered all PDFs and verified bytes");
    return { rid, files };
  }
  async function costing(page) {
    await page.goto(origin + "/costing");
    await page.getByRole("heading", { name: "核算收件", exact: true }).waitFor();
    const rows = page.locator("#costing details.cost-record");
    await rows.nth(9).waitFor();
    assert.equal(await rows.count(), 10, "Only the ten receipts for this team should be visible");
    const plate = page.getByText("安装板材质", { exact: true });
    const cabinet = page.getByText("柜体材质", { exact: true });
    const cabinets = rows.locator("dl div").filter({ has: cabinet });
    assert.deepEqual((await cabinets.locator("dd").allTextContents()).sort(), ["冷轧板", "镀锌板", "不锈钢板"].sort());
    assert.equal(await rows.filter({ has: cabinet }).filter({ has: plate }).count(), 0);
    const legacy = rows.locator("dl div").filter({ has: plate });
    assert.deepEqual(await legacy.locator("dd").allTextContents(), ["不锈钢板"]);
    const seen = new Map();
    for (let i = 0; i < 10; i++) {
      const row = rows.nth(i);
      await row.locator("summary").click();
      const link = row.locator("a[download]");
      const show = row.getByRole("button", { name: /^预览 / });
      assert.equal(await show.getAttribute("aria-label"), "预览 " + await link.getAttribute("download"));
      await show.click();
      const dialog = page.getByRole("dialog");
      await preview(page, dialog, link, seen);
      if (i === 0 || i === 9) await shot(page, "costing-" + (i + 1));
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await show.and(page.locator(":focus")).waitFor();
      await row.locator("summary").click();
    }
    assert.equal(seen.size, 10);
    console.log("PASS costing signed in, ten team receipts, ten PDF dialogs, original bytes and Escape focus return");
    await page.locator("#costing-prices-link").click();
    await page.waitForURL(url => url.searchParams.get("view") === "prices");
    await page.locator("#costing .price-library").getByRole("tablist", { name: "价格资料分类" }).waitFor();
    assert.equal(await page.locator("#costing-prices-link").getAttribute("aria-current"), "page");
    await shot(page, "costing-prices");
    await page.locator("#costing-inbox-link").click();
    await rows.nth(9).waitFor();
    assert.equal(await rows.count(), 10);
    assert.equal(await page.locator("#costing-inbox-link").getAttribute("aria-current"), "page");
    console.log("PASS costing price library and return to team inbox");
  }
  try {
    const admin = await login("admin", "admin");
    const managed = await sales(admin, "admin");
    const agent = await login("agent", "sales");
    const owned = await sales(agent, "sales");
    assert.notEqual(managed.rid, owned.rid);
    for (const [name, url] of owned.files) {
      assert.notEqual(url, managed.files.get(name));
      await original(admin, url, name);
      await original(agent, managed.files.get(name), name);
    }
    assert.equal((await agent.request.get(selection + "/quotes/" + managed.rid)).status(), 404);
    console.log("PASS known original links across owners, other sales draft remains private");
    const reviewer = await login("costing", "costing");
    assert.equal((await reviewer.request.get(owned.files.values().next().value)).status(), 404,
      "A draft drawing has not been sent to costing");
    await costing(reviewer);
    assert.deepEqual(errors, []);
  } catch (error) {
    if (active && !active.isClosed()) await shot(active, "failure").catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
