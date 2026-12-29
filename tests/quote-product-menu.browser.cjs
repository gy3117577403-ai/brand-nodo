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
  async function createQuote() {
    await page.goto(origin + "/project-workbench.html?role=sales&view=dashboard&newQuote=1");
    const intake = page.getByRole("dialog", { name: "发起报价", exact: true });
    await intake.getByRole("option", { name: "云砚成套协作组", exact: true }).click();
    await button(intake, "开始报价").click();
    await page.locator("#sales-workspace-config-tab").waitFor();
    const rid = new URL(page.url()).searchParams.get("rid");
    assert(rid);
    const next = origin + "/api/selection/quotes/" + rid;
    assert.notEqual(next, quote);
    quote = next;
  }
  async function importPdfs(count) {
    const pdfs = (await fs.readdir(folder)).filter(name => /\.pdf$/i.test(name)).sort().slice(0, count);
    assert.equal(pdfs.length, count);
    await page.locator('.quote-folder-import input[aria-label="选择 PDF 图纸"]').setInputFiles(pdfs.map(file => path.join(folder, file)));
    await rail().locator("[data-product-key]").nth(count - 1).waitFor({ timeout: 30000 });
    const lines = await read();
    assert.equal(lines.length, count);
    return lines;
  }
  async function read() {
    const response = await page.request.get(quote);
    assert(response.ok(), "Selection read returned " + response.status());
    return (await response.json()).lines;
  }
  async function selected(key, name) {
    await card(key).and(page.locator('[aria-pressed="true"]')).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("line"), key);
    assert((await page.title()).startsWith(name + " · "), "The active product must match the quotation title");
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
    const payload = response.request().postDataJSON();
    if (Array.isArray(target)) assert.deepEqual(payload.items.map(item => item.key), target);
    else assert.equal(payload.key, target);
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
  async function checkBatch() {
    await createQuote();
    const originals = await importPdfs(10);
    const [a, b, c] = originals;
    const enter = button(rail(), "多选");
    const all = rail().getByRole("checkbox", { name: "全选产品", exact: true });
    const boxes = rail().locator('.sel-product-list [role="checkbox"]');
    const copy = button(rail(), "批量复制");
    const remove = button(rail(), "批量删除");
    const dialog = page.getByRole("dialog", { name: "批量删除产品", exact: true });
    const keys = lines => lines.map(line => line.key);
    async function checked(indices) {
      const selected = await boxes.evaluateAll(nodes => nodes.flatMap((node, i) =>
        node.getAttribute("aria-checked") === "true" ? [i] : []));
      assert.deepEqual(selected, indices);
      assert.equal(await all.getAttribute("aria-checked"), !indices.length ? "false" :
        indices.length === await boxes.count() ? "true" : "mixed");
    }
    await selected(a.key, a.name);
    await thickness().fill("1.8");
    await card(b.key).click();
    await thickness().fill("2.2");
    await card(c.key).click();
    await thickness().fill("2.4");
    await card(a.key).click();
    await enter.click();
    assert.equal(await boxes.count(), 10);
    assert(await copy.isDisabled() && await remove.isDisabled());
    await boxes.nth(1).click();
    await checked([1]);
    await all.click();
    await checked([...originals.keys()]);
    await all.click();
    await checked([]);
    await boxes.first().click();
    await button(rail(), "取消").click();
    await selected(a.key, a.name);
    await enter.click();
    await checked([]);
    await boxes.nth(4).click();
    await boxes.nth(2).click({ modifiers: ["Shift"] });
    await boxes.first().click();
    const indices = [0, 2, 3, 4];
    await checked(indices);
    await shot("batch");
    const copied = await act("copyMany", indices.map(i => originals[i].key), () => copy.click());
    assert.equal(copied.length, 14);
    assert.equal(new Set(keys(copied)).size, 14);
    assert.equal(new Set(copied.map(line => line.files[0].id)).size, 14);
    const clones = indices.map((index, offset) => copied[index + offset + 1]);
    assert.deepEqual(keys(copied.filter(line => !clones.includes(line))), keys(originals));
    for (const [i, clone] of clones.entries()) {
      const source = originals[indices[i]];
      assert.equal(clone.name, source.name);
      assert.equal(clone.files[0].sha256, source.files[0].sha256);
    }
    assert.equal(clones[0].fields.thickness, "1.8");
    assert.equal(clones[1].fields.thickness, "2.4");
    await selected(a.key, a.name);
    assert.equal(await thickness().inputValue(), "1.8");
    const preview = page.locator(".sel-viewer").getByRole("link", { name: "下载原图" });
    assert.equal(new URL(await preview.getAttribute("href"), origin).pathname, "/api/selection/files/" + a.files[0].id);
    console.log("PASS mixed selection, toggle all, cancel, Shift range, ordered copies with drafts and original preview");

    // Remove two originals, keeping their identically named copies and an unselected draft.
    await enter.click();
    await boxes.nth(0).click();
    await boxes.nth(3).click();
    await remove.click();
    await button(dialog, "取消").and(page.locator(":focus")).waitFor();
    assert.deepEqual(await dialog.locator("li strong").allTextContents(), [a.name, c.name]);
    await shot("batch-confirm");
    await button(dialog, "取消").click();
    await dialog.waitFor({ state: "hidden" });
    await checked([0, 3]);
    assert.deepEqual(keys(await read()), keys(copied));
    await remove.click();
    const removed = [a.key, c.key];
    const kept = await act("deleteMany", removed, () => button(dialog, "确认删除").click());
    assert.deepEqual(keys(kept), keys(copied).filter(key => !removed.includes(key)));
    await selected(clones[0].key, a.name);
    const file = clones[0].files[0];
    const download = await page.request.get(origin + "/api/selection/files/" + file.id);
    assert(download.ok());
    assert.deepEqual(await download.body(), await fs.readFile(path.join(folder, file.name)));
    await card(b.key).click();
    assert.equal(await thickness().inputValue(), "2.2");
    await page.locator('.sel-page[data-backup="saved"]').waitFor();
    await page.reload();
    await selected(b.key, b.name);
    assert.equal(await thickness().inputValue(), "2.2");
    assert.deepEqual(await rail().locator("[data-product-key]").evaluateAll(nodes =>
      nodes.map(node => node.dataset.productKey)), keys(kept));
    await enter.click();
    await all.click();
    await checked([...kept.keys()]);
    await remove.click();
    assert.deepEqual(await act("deleteMany", keys(kept), () => button(dialog, "确认删除").click()), []);
    await page.locator('#sales-record .quote-folder-import:visible').waitFor();
    assert((await page.title()).startsWith("待添加产品 · "));
    assert.equal(await rail().locator("[data-product-key]").count(), 0);
    assert.deepEqual(await read(), []);
    console.log("PASS cancel/confirm batch deletion, independent PDF, retained draft on reload and empty quote");
  }

  try {
    const context = await browser.newContext({ viewport: { width: 1536, height: 970 }, locale: "zh-CN", reducedMotion: "reduce" });
    const login = await context.request.post(origin + "/login", { headers: { Origin: origin },
      form: { username: "crm-agent", password }, maxRedirects: 0 });
    assert.equal(login.status(), 303);
    page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", error => errors.push(error.message));
    await createQuote();
    const selectionTabs = page.getByRole("tablist", { name: "报价单明细", exact: true });
    assert.deepEqual(await page.locator(".sales-workspace-tabs [role=tab]:visible").allTextContents(), ["选型配置", "历史订单匹配"]);
    const details = page.getByRole("tablist", { name: "底部明细页签" });
    assert.equal(await details.count(), 0);
    assert.equal(await page.getByRole("tab", { name: "调价" }).count(), 0);
    const adjust = page.locator("#sales-output-progress button:not(.sales-step-help)").filter({ hasText: /^价格调整$/ });
    assert.equal(await adjust.count(), 0);
    const [a, b, c] = await importPdfs(3);
    await selected(a.key, a.name);
    const pane = page.locator(".sel-form-pane");
    await button(pane, "保存并计算").click();
    await pane.locator(".sel-field-problem").getByText("请选择产品系列。").waitFor();
    await button(page.locator("#sales-error-dialog"), "知道了").click();
    assert.deepEqual(await selectionTabs.getByRole("tab").allTextContents(), ["选型配置", "历史订单匹配"]);
    await selectionTabs.getByRole("tab", { name: "历史订单匹配" }).click();
    await pane.getByRole("tabpanel", { name: "历史订单匹配" }).waitFor();
    await page.getByRole("tab", { name: "选型配置", exact: true }).click();
    assert.equal(await adjust.count(), 0);
    assert.equal(await details.count(), 0);
    assert.equal(await rail().locator("header button").count(), 2);
    const addProduct = button(rail(), "添加产品");
    await addProduct.click();
    await menuItem("新增柜体产品").waitFor();
    assert.equal(await menuItem("新增独立附件").getAttribute("aria-disabled"), "true");
    await menuItem("新增柜体产品").click();
    const addName = pane.getByRole("form", { name: "新增产品", exact: true }).getByRole("textbox");
    await addName.waitFor();
    await addName.fill("取消新增不改变当前产品");
    await addName.press("Escape");
    await addName.waitFor({ state: "hidden" });
    await rail().locator(".quote-product-add:focus").waitFor();
    await selected(a.key, a.name);
    assert.equal(await rail().locator("[data-product-key]").count(), 3);
    await button(rail(), "多选").waitFor();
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
    await button(phone.locator("#sales-record .sel-product-rail"), "添加产品").tap();
    const addMenu = phone.getByRole("menu", { name: "添加产品", exact: true });
    await addMenu.getByRole("menuitem", { name: "新增柜体产品" }).waitFor();
    const bounds = await addMenu.boundingBox();
    assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 391);
    await phone.keyboard.press("Escape");
    await addMenu.waitFor({ state: "hidden" });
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
    assert.equal(await button(rail(), "多选").count(), 0);
    await card(a.key).press("F2");
    await card(a.key).locator("strong").dblclick();
    assert.equal(await rail().locator("form").count(), 0);
    console.log("PASS touch visibility and simulated official-version lock");
    await page.unroute(quote);
    await checkBatch();
    assert.deepEqual(errors, []);
  } catch (error) {
    if (page && !page.isClosed()) await shot("failure").catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
