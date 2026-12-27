// python -B tests/customer_stage2_fixture.py --products
// Use the fixture's synthetic PDFs. NODO_PLAYWRIGHT, NODO_BROWSER and NODO_SHOTS are optional.
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");
const { NODO_FIXTURE_URL: origin, NODO_FIXTURE_PASSWORD: password, NODO_SHOTS: shots,
  NODO_DRAWING_FOLDER: folder, NODO_DRAWING_EXTRAS: extras, NODO_SYNTHETIC_DRAWINGS: synthetic } = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && password && folder && extras && synthetic === "1",
  "Run with --products and no external NODO_DRAWING_FOLDER");

async function run() {
  if (shots) {
    assert(path.relative(path.resolve(__dirname, ".."), path.resolve(shots)).startsWith(".." + path.sep),
      "Keep screenshots outside the checkout");
    await fs.mkdir(shots, { recursive: true });
  }
  const browser = await chromium.launch({ headless: true, executablePath: process.env.NODO_BROWSER || undefined });
  const errors = [];
  let page, quote;
  const shot = async (name, target = page) => {
    if (shots) await target.screenshot({ path: path.join(shots, "products-" + name + ".png"), animations: "disabled" });
  };
  const button = (host, name) => host.getByRole("button", { name, exact: true });
  const menuItem = name => page.getByRole("menuitem", { name, exact: true });
  const rail = () => page.locator("#sales-record .sel-product-rail");
  const card = key => rail().locator('button[data-product-key="' + key + '"]');
  const more = key => card(key).locator("..").locator(".quote-product-more");
  const inline = () => page.locator(".sel-form-title").getByRole("form", { name: "重命名产品" }).locator("input");
  const detail = () => page.locator(".sel-form-title .quote-product-name");
  const thickness = () => page.locator('.sel-specs [data-spec="thickness"] input:visible');
  const title = () => page.locator("#sales-record-line");
  async function read() {
    const response = await page.request.get(quote);
    assert(response.ok(), "Selection read returned " + response.status());
    return (await response.json()).lines;
  }
  async function selected(key, name) {
    await card(key).and(page.locator('[aria-pressed="true"]')).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("line"), key);
    assert.equal(await title().textContent(), name);
  }
  async function open(key) {
    await page.locator(".quote-product-menu").first().waitFor({ state: "detached" });
    await card(key).hover();
    await more(key).click();
    await menuItem("复制产品").waitFor();
    assert.equal(await rail().locator("[data-sorting]").count(), 0);
  }
  async function act(name, target, trigger) {
    const [response] = await Promise.all([page.waitForResponse(r => r.url() === quote + "/products" &&
      r.request().method() === "POST" && r.request().postDataJSON().action === name), trigger()]);
    assert.equal(response.request().postDataJSON().key, target);
    assert(response.ok(), name + " returned " + response.status());
    const { lines } = await response.json();
    if (lines.length) await card(lines[0].key).and(page.locator(":enabled")).waitFor({ state: "attached" });
    return lines;
  }
  async function move(key, command, position) {
    await open(key);
    const next = await act("move", key, () => menuItem(command).click());
    assert.equal(next.at(position).key, key);
    assert.deepEqual(await rail().locator("[data-product-key]").evaluateAll(nodes =>
      nodes.map(node => node.dataset.productKey)), next.map(item => item.key));
  }
  async function remove(key, name, count, confirm) {
    await open(key);
    await menuItem("删除产品").click();
    const dialog = page.getByRole("dialog", { name: "删除产品", exact: true });
    const message = await dialog.innerText();
    assert(message.includes(name) && message.includes(count), "Confirm the exact product and quantity");
    await button(dialog, "取消").and(page.locator(":focus")).waitFor();
    if (confirm) {
      const next = await act("delete", key, () => button(dialog, "确认删除").click());
      assert(!next.some(item => item.key === key));
    } else {
      await shot("confirm");
      await button(dialog, "取消").click();
    }
    await dialog.waitFor({ state: "hidden" });
  }

  try {
    const context = await browser.newContext({ viewport: { width: 1536, height: 970 }, locale: "zh-CN", reducedMotion: "reduce" });
    const login = await context.request.post(origin + "/login", { headers: { Origin: origin },
      form: { username: "crm-agent", password }, maxRedirects: 0 });
    assert.equal(login.status(), 303);
    page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin + "/project-workbench.html?role=sales&view=dashboard&newQuote=1");
    const intake = page.getByRole("dialog", { name: "新建报价", exact: true });
    await intake.getByRole("option", { name: "云砚成套协作组", exact: true }).click();
    await button(intake, "创建草稿").click();
    await page.locator("#sales-workspace-config-tab").waitFor();
    const details = page.getByRole("tablist", { name: "底部明细页签" });
    assert.equal(await details.count(), 0);
    assert.equal(await page.getByRole("tab", { name: "调价" }).count(), 0);
    assert.equal(await page.locator("#sales-output-progress").getByRole("button", { name: "调价" }).count(), 0);
    const rid = new URL(page.url()).searchParams.get("rid");
    assert(rid);
    quote = origin + "/api/selection/quotes/" + rid;
    const pdfs = (await fs.readdir(folder)).filter(name => /\.pdf$/i.test(name)).sort().slice(0, 3);
    await page.locator('.quote-folder-import input[aria-label="选择 PDF 图纸"]').setInputFiles(pdfs.map(file => path.join(folder, file)));
    await rail().locator("[data-product-key]").nth(2).waitFor({ timeout: 30000 });
    const [a, b, c] = await read();
    await selected(a.key, a.name);
    const pane = page.locator(".sel-form-pane");
    await button(pane, "保存并计算").click();
    await pane.locator(".sel-field-problem").getByText("请选择产品系列。").waitFor();
    await page.getByRole("tab", { name: "成本", exact: true }).click();
    assert.deepEqual(await pane.locator(".sel-sidebar-summary dt").allTextContents(),
      ["成本单价", "材料成本", "辅材成本", "人工成本", "喷涂费用", "附件成本", "制造成本", "管理费用", "税费", "成本运费", "成本总价"]);
    await pane.getByText("自制件重量", { exact: true }).waitFor();
    await page.getByRole("tab", { name: "选型配置", exact: true }).click();
    await page.locator("#sales-output-progress").getByRole("button", { name: "调价" }).click();
    for (const name of ["整单成本", "报价明细"]) {
      await page.getByRole("tab", { name, exact: true }).click();
      const header = page.getByRole("tabpanel", { name, exact: true }).locator(".quote-detail-table thead");
      await header.getByText("规格型号", { exact: true }).waitFor();
      assert.equal(await header.locator("button, .table-column-filter-heading").count(), 0, name);
    }
    const rate = page.locator(".quote-line-rate").first();
    await rate.fill("0.45");
    await rate.press("Enter");
    assert.equal(await page.getByText("折扣已修改，待保存", { exact: true }).count(), 0);
    assert.equal(await page.locator(".quote-terms").count(), 0);
    assert.equal(await button(page, "返回选型").count(), 0);
    assert.equal(await rate.inputValue(), "0.45");
    assert.equal(await page.locator('#sales-output-progress [aria-current="step"]').innerText(), "调价");
    await button(page, "撤销明细修改").click();
    await rate.fill("0.45");
    await page.locator("#quote-project-freight").fill("100.01");
    await page.locator(".quote-pricing-actions").getByRole("button", { name: "保存并计算" }).click();
    await page.locator(".quote-pricing-message").filter({ hasText: "选型配置" }).waitFor();
    assert.equal(await page.locator('#sales-output-progress [aria-current="step"]').innerText(), "调价");
    assert.equal(await page.locator(".quote-generate-actions button").isDisabled(), true);
    assert.equal(await page.locator("#quote-project-freight").inputValue(), "100.01");
    assert.equal(await rate.inputValue(), "0.45");
    assert.equal(await button(page, "撤销明细修改").count(), 0);
    const freightCells = await page.locator(".quote-detail-table:visible tbody tr td:nth-child(6)").allTextContents();
    assert.equal(freightCells.length, 3);
    assert.equal(freightCells.reduce((total, text) => total + Math.round(Number(text.replace(/[^0-9.]/g, "")) * 100), 0), 10001);
    await page.locator("#sales-output-progress").getByRole("button", { name: "选型配置", exact: true }).click();
    assert.equal(await rail().locator("header button").count(), 1);
    await button(rail(), "添加产品").waitFor();
    await thickness().fill("1.8");
    await card(b.key).click();
    await thickness().fill("2.4");
    await card(a.key).click();
    assert.equal(await thickness().inputValue(), "1.8");

    await card(a.key).locator("strong").dblclick();
    await inline().fill("未保存的名称");
    assert.equal(await rail().locator("input").count(), 0);
    const right = page.locator(".sel-form-title .quote-product-entry input");
    assert.equal(await right.inputValue(), "未保存的名称");
    await right.fill("右侧改名草稿");
    await card(a.key).press("F2");
    assert.equal(await inline().inputValue(), "右侧改名草稿");
    await card(b.key).click();
    await card(a.key).click();
    assert.equal(await inline().inputValue(), "右侧改名草稿");
    await inline().press("Escape");
    assert.equal((await read())[0].name, a.name);
    await card(a.key).press("F2");
    await inline().fill("   ");
    await inline().press("Enter");
    await page.locator(".sel-form-title").getByRole("alert").waitFor();
    const renamed = "一号柜 · 配电单元";
    await inline().fill(renamed);
    await act("rename", a.key, () => inline().press("Enter"));
    await card(a.key).locator("strong").filter({ hasText: renamed }).waitFor();
    await selected(a.key, renamed);
    assert((await detail().innerText()).includes(renamed));
    assert.equal(await thickness().inputValue(), "1.8");
    console.log("PASS double-click, F2, shared name draft, switching, Escape, validation and Enter");

    await open(b.key);
    await shot("menu");
    await selected(a.key, renamed);
    await menuItem("重命名").click();
    const second = "二号柜";
    await inline().fill(second);
    await act("rename", b.key, () => inline().press("Enter"));
    await card(b.key).locator("strong").filter({ hasText: second }).waitFor();
    await selected(b.key, second);
    await card(a.key).click();
    await selected(a.key, renamed);
    await open(b.key);
    const copied = await act("copy", b.key, () => menuItem("复制产品").click());
    assert.equal(copied.length, 4);
    const clone = copied[2];
    assert.equal(clone.name, second);
    assert.equal(clone.fields.thickness, "2.4");
    assert.notEqual(clone.files[0].id, b.files[0].id);
    assert.equal(clone.files[0].sha256, b.files[0].sha256);
    await selected(a.key, renamed);
    await move(clone.key, "置顶", 0);
    await open(clone.key);
    for (const name of ["上移", "置顶"]) assert(await menuItem(name).isDisabled());
    await page.keyboard.press("Escape");
    await move(clone.key, "下移", 1);
    await move(clone.key, "置底", -1);
    await move(clone.key, "上移", 2);
    await selected(a.key, renamed);
    assert.equal(await thickness().inputValue(), "1.8");
    console.log("PASS non-current rename, copy with draft and independent PDF, four movement commands");

    await open(b.key);
    const [download] = await Promise.all([page.waitForEvent("download"), menuItem("下载原图").click()]);
    assert.equal(download.suggestedFilename(), b.files[0].name);
    assert.deepEqual(await fs.readFile(await download.path()), await fs.readFile(path.join(folder, b.files[0].name)));
    await open(b.key);
    await menuItem("补充原图").click();
    const drawings = page.locator("#selection-dialog");
    await drawings.getByText(/二号柜/).first().waitFor();
    assert(await drawings.getByRole("combobox").isDisabled());
    await drawings.locator('input[type="file"]').setInputFiles(path.join(extras, "补充.pdf"));
    await button(drawings, "保存原图").click();
    await drawings.waitFor({ state: "hidden" });
    await selected(a.key, renamed);
    await open(b.key);
    await menuItem("替换图纸").hover();
    await menuItem("补充.pdf").click();
    await drawings.getByText(/补充\.pdf/).first().waitFor();
    await drawings.locator('input[type="file"]').setInputFiles(path.join(extras, "改版.pdf"));
    await button(drawings, "确认替换").click();
    await drawings.waitFor({ state: "hidden" });
    const after = await read();
    assert.deepEqual(after[0].files, a.files);
    assert.deepEqual(after[1].files.map(file => file.name), [b.files[0].name, "改版.pdf"]);
    assert.equal(after[1].previousDrawings.at(-1).name, "补充.pdf");
    assert.deepEqual(after[2].files, clone.files);
    await selected(a.key, renamed);
    await card(b.key).click();
    assert.equal(await thickness().inputValue(), "2.4");
    await card(a.key).click();
    console.log("PASS row-specific download, supplement and replacement, independent history and drafts");

    await remove(clone.key, second, "1 件", false);
    assert.equal((await read()).length, 4);
    await remove(clone.key, second, "1 件", true);
    await selected(a.key, renamed);
    const moved = await act("move", c.key, () => card(c.key).press("Alt+ArrowUp"));
    assert.equal(moved[1].key, c.key);
    await selected(a.key, renamed);
    const from = await card(c.key).boundingBox(), to = await card(b.key).boundingBox();
    await page.mouse.move(from.x + 12, from.y + from.height / 2);
    await page.mouse.down();
    await rail().locator('[data-sorting="true"]').waitFor();
    await page.mouse.move(to.x + 12, to.y + to.height - 4, { steps: 8 });
    const dropped = await act("move", c.key, () => page.mouse.up());
    assert.equal(dropped[2].key, c.key);
    await selected(a.key, renamed);
    console.log("PASS delete cancel/confirm, same-name identity, keyboard sorting, long press drag");

    const touch = await browser.newContext({ storageState: await context.storageState(), locale: "zh-CN",
      viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" });
    const phone = await touch.newPage();
    phone.setDefaultTimeout(10000);
    phone.on("pageerror", error => errors.push(error.message));
    await phone.goto(page.url());
    const trigger = phone.locator("#sales-record .quote-product-more").first();
    await trigger.waitFor();
    assert.equal(await trigger.evaluate(node => getComputedStyle(node).opacity), "1");
    await trigger.tap();
    await phone.getByRole("menuitem", { name: "删除产品" }).waitFor();
    await shot("touch", phone);
    await touch.close();

    await page.route(quote, async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), hasOfficialVersion: true } });
    });
    await page.reload();
    await card(a.key).waitFor();
    assert.equal(await rail().locator(".quote-product-more, .quote-product-add").count(), 0);
    await card(a.key).press("F2");
    await card(a.key).locator("strong").dblclick();
    assert.equal(await rail().locator("form").count(), 0);
    console.log("PASS touch visibility and simulated official-version lock");
    assert.deepEqual(errors, []);
  } catch (error) {
    if (page && !page.isClosed()) await shot("failure").catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
