// python tests/customer_stage2_fixture.py --folder uses temporary synthetic PDFs by default.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");

const { NODO_FIXTURE_URL: origin, NODO_FIXTURE_PASSWORD: password, NODO_DRAWING_FOLDER: folder,
  NODO_DRAWING_EXTRAS: extras, NODO_SHOTS: shots } = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && password && folder && extras, "Use the isolated --folder fixture");
const home = origin + "/project-workbench.html?role=sales&view=dashboard&newQuote=1";
const synthetic = process.env.NODO_SYNTHETIC_DRAWINGS === "1";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

async function drawings(dir) {
  const list = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) list.push(...await drawings(file));
    if (entry.isFile() && /\.pdf$/i.test(entry.name)) {
      const product = path.parse(entry.name).name.trim().replace(/\s*\.\s*/g, ".");
      list.push({ name: entry.name, product, digest: hash(await fs.readFile(file)) });
    }
  }
  return list;
}

async function run() {
  const originals = await drawings(folder);
  assert.equal(originals.length, 10, "Expected ten distinct PDF drawings");
  assert.equal(new Set(originals.map(f => f.product)).size, 10);
  if (shots) {
    assert(path.relative(path.resolve(__dirname, ".."), path.resolve(shots)).startsWith(".." + path.sep),
      "Keep screenshots outside the checkout");
    await fs.mkdir(shots, { recursive: true });
  }
  const browser = await chromium.launch({ headless: true, executablePath: process.env.NODO_BROWSER || undefined });
  let page, quote, code, rid;
  const errors = [];
  const shot = async name => {
    if (!shots) return;
    if (["import", "rapid-switch", "fresh-login", "mixed"].includes(name)) {
      await rail().locator("header").scrollIntoViewIfNeeded();
      await rendered();
    }
    await page.screenshot({ path: path.join(shots, "folder-" + name + ".png"), animations: "disabled" });
  };
  async function login() {
    const context = await browser.newContext({ viewport: { width: 1536, height: 970 }, locale: "zh-CN", reducedMotion: "reduce" });
    const response = await context.request.post(origin + "/login", { headers: { Origin: origin },
      form: { username: "crm-agent", password }, maxRedirects: 0 });
    assert.equal(response.status(), 303);
    page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", error => errors.push(error.message));
  }
  const rail = () => page.locator("#sales-record .sel-product-rail");
  const cards = () => rail().locator("button[data-product-key]");
  const card = i => cards().nth(i);
  const input = spec => page.locator('.sel-specs [data-spec="' + spec + '"] input:visible');
  const viewer = () => page.locator(".sel-viewer");
  async function rendered() {
    await viewer().locator('.draft-pdf-frame[data-placed="true"] .pdfViewer .page[data-loaded="true"]').waitFor();
    await viewer().locator(".pdfViewer canvas:visible").first().waitFor();
  }
  const button = (host, name) => host.getByRole("button", { name, exact: true });
  const saved = () => page.locator('.sel-page[data-backup="saved"]').waitFor();
  async function read() {
    const response = await page.request.get(quote);
    assert(response.ok(), "Selection read returned " + response.status());
    const doc = await response.json();
    assert.equal(doc.code, code);
    assert.equal(doc.id, rid);
    assert.equal(doc.lines.length, 10);
    return doc.lines;
  }
  async function pickerTargets() {
    const host = page.locator("#sales-record .quote-folder-import:visible");
    const primary = button(host, "上传图纸");
    await primary.scrollIntoViewIfNeeded();
    const { width, height } = await primary.boundingBox();
    const clickAt = x => primary.click({ position: { x, y: height / 2 } });
    for (const activate of [() => clickAt(4), () => clickAt(16), () => clickAt(width - 8),
      () => primary.press("Enter"), () => primary.press("Space")]) {
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), activate()]);
      assert(await chooser.element().evaluate(el => el.webkitdirectory));
      await chooser.element().dispose();
    }
    await button(host, "更多上传方式").click();
    const [files] = await Promise.all([page.waitForEvent("filechooser"),
      page.getByText("选择 PDF 文件", { exact: true }).click()]);
    assert.equal(await files.element().getAttribute("aria-label"), "选择 PDF 图纸");
    assert(files.isMultiple());
    await files.setFiles([]);
  }
  async function upload(status) {
    const widget = page.locator("#sales-record .quote-folder-import:visible");
    const endpoint = quote + "/import-drawing";
    const retry = synthetic && status === "duplicate";
    if (retry) await page.route(endpoint, route => route.fulfill({
      status: 503, json: { error: "模拟一次导入失败" },
    }), { times: 1 });
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button(widget, "上传图纸").click()]);
    assert.equal(await chooser.element().getAttribute("aria-label"), "选择图纸文件夹");
    assert(await chooser.element().evaluate(el => el.webkitdirectory));
    const dialog = page.getByRole("dialog", { name: "导入图纸" });
    const responses = [];
    const isUpload = r => r.url() === endpoint && r.request().method() === "POST";
    await Promise.all([page.waitForResponse(r => isUpload(r) && responses.push(r) === 10, { timeout: 60000 }),
      chooser.setFiles(folder)]);
    if (retry) {
      assert.equal(responses.shift().status(), 503);
      await dialog.getByText("模拟一次导入失败").waitFor();
      await shot("retry-import");
      const [retried] = await Promise.all([page.waitForResponse(isUpload), button(dialog, "重试失败").click()]);
      responses.push(retried);
      console.log("PASS interrupted import reports one failure and accepts retry");
    }
    for (const response of responses) {
      assert(response.ok(), "Import returned " + response.status());
      assert.equal((await response.json()).status, status);
    }
    await dialog.waitFor({ state: "hidden" });
    await card(9).waitFor();
    assert.equal(await cards().count(), 10);
  }
  async function choose(i) {
    await card(i).click();
    await card(i).and(page.locator('[aria-pressed="true"]')).waitFor();
  }
  async function state(i, progress, text) {
    await card(i).and(page.locator('[data-progress="' + progress + '"]')).waitFor();
    if (text) assert((await card(i).innerText()).includes(text), "Unexpected product state at " + (i + 1));
  }
  async function progress(n) {
    await rail().locator(".sel-product-progress").filter({ hasText: "已完成 " + n + "/10" }).waitFor();
  }
  async function desktopLayout() {
    const panes = [rail(), viewer(), page.locator(".sel-form-pane")];
    const [left, center, right] = await Promise.all(panes.map(pane => pane.boundingBox()));
    assert(left && center && right);
    assert(left.x + left.width <= center.x + 1 && center.x + center.width <= right.x + 1,
      "Product list, drawing and configuration must be in left-to-right order");
    assert(right.x + right.width <= page.viewportSize().width + 1);
    assert(await input("kind").isVisible(), "Product series must remain usable");
    console.log("PASS 1536px columns (left, width)", [left, center, right].map(b => [Math.round(b.x), Math.round(b.width)]));
  }
  async function verifyDrawings(lines) {
    assert.equal(new Set(lines.map(l => l.key)).size, 10);
    assert.deepEqual(lines.map(l => l.name).sort(), originals.map(o => o.product).sort());
    for (const [i, line] of lines.entries()) {
      const source = originals.find(o => o.product === line.name);
      assert.equal(line.files.length, 1);
      const [file] = line.files;
      assert.equal(file.name, source.name);
      assert.equal(file.sha256, source.digest);
      assert.equal(await card(i).getAttribute("data-product-key"), line.key);
      assert.equal(await card(i).locator("strong").textContent(), source.product);
      assert.equal((await card(i).getAttribute("title")).split("\n")[0], source.product);
      await choose(i);
      await rendered();
      assert.equal(new URL(page.url()).searchParams.get("line"), line.key);
      assert.equal(await page.locator("#sales-record-line").textContent(), source.product);
      const link = viewer().getByRole("link", { name: "下载原图" });
      assert.equal(await link.getAttribute("download"), source.name);
      const url = new URL(await link.getAttribute("href"), origin);
      assert.equal(url.href, origin + "/api/selection/files/" + file.id);
      const downloaded = await page.request.get(url.href);
      assert(downloaded.ok());
      assert.equal(hash(await downloaded.body()), source.digest);
      await downloaded.dispose();
    }
  }
  async function option(spec, term, label) {
    await input(spec).fill(term);
    await page.getByRole("option", { name: label }).click();
  }
  const dimensions = { width: "612", height: "815", depth: "364", thickness: "1.6" };
  async function configure() {
    await option("kind", "AE", /^AE$/);
    await page.locator('[data-spec="frontDoor"] [role="combobox"]').click();
    await page.getByRole("option", { name: "双开门", exact: true }).click();
    await page.locator('[data-spec="cabinetMaterial"] [role="combobox"]').click();
    await page.getByRole("option", { name: "镀锌板", exact: true }).click();
    await option("finish", "平光", /平光/);
    for (const [spec, value] of Object.entries(dimensions)) await input(spec).fill(value);
    // Switch before the debounced draft write, then make a distinct edit on the next product.
    await choose(1);
    assert.equal(await input("thickness").inputValue(), "1.5");
    await input("thickness").fill("2.4");
    await choose(0);
  }
  async function checkEdits() {
    await choose(0);
    assert.equal(await input("kind").inputValue(), "AE");
    assert.match(await page.locator('[data-spec="frontDoor"] [role="combobox"]').innerText(), /双开门/);
    for (const [spec, value] of Object.entries(dimensions)) assert.equal(await input(spec).inputValue(), value);
    assert.match(await page.locator('[data-spec="cabinetMaterial"] [role="combobox"]').innerText(), /镀锌板/);
    assert.equal(await input("finish").inputValue(), "平光");
    await choose(1);
    assert.equal(await input("thickness").inputValue(), "2.4");
    await choose(2);
    assert.equal(await input("thickness").inputValue(), "1.5");
    await choose(0);
  }
  async function editName(lines) {
    await choose(0);
    const title = page.locator(".sel-form-title .quote-product-name");
    const editor = page.getByRole("form", { name: "重命名产品" });
    const field = editor.locator("input");
    await title.click();
    await field.fill("   ");
    await field.press("Enter");
    await editor.getByRole("alert").waitFor();
    await field.press("Escape");
    assert((await title.innerText()).includes(lines[0].name));
    const name = "主柜一号 · 现场配置";
    await title.press("Enter");
    await field.fill(name);
    await choose(1);
    assert((await title.innerText()).includes(lines[1].name));
    await choose(0);
    assert.equal(await field.inputValue(), name);
    await shot("edit");
    await field.press("Enter");
    await card(0).locator("strong").filter({ hasText: name }).waitFor();
    await page.locator("#sales-record-line").filter({ hasText: name }).waitFor();
    await saved();
    await page.reload();
    await checkEdits();
    await rendered();
    const after = await read();
    assert.equal(after[0].name, name);
    assert.equal(after[0].key, lines[0].key);
    assert.deepEqual(after[0].files, lines[0].files);
    assert.deepEqual(after.slice(1), lines.slice(1));
    assert.equal(await viewer().getByRole("link", { name: "下载原图" }).getAttribute("download"), lines[0].files[0].name);
    await shot("renamed");
    console.log("PASS rename validation, cancel, unfinished name switch, Enter, reload, draft fields and originals");
    await page.route(origin + "/api/selection/files/" + lines[1].files[0].id,
      route => route.fulfill({ status: 503, body: "" }), { times: 1 });
    await choose(1);
    const retry = button(viewer(), "重试预览");
    await retry.waitFor();
    await shot("retry");
    await retry.click();
    await rendered();
    assert.equal(await input("thickness").inputValue(), "2.4");
    await choose(0);
    console.log("PASS interrupted PDF preview and retry without new upload");
  }
  async function retryBackup(line) {
    const endpoint = origin + "/api/workspace/draft-recovery";
    const offline = route => route.request().postDataJSON().edit?.value?.[line.key]
      ? route.fulfill({ status: 503, json: { error: "模拟断线" } }) : route.continue();
    await choose(2);
    await page.route(endpoint, offline);
    await input("thickness").fill("3.2");
    const reconnect = button(page.locator(".quote-feedback"), "重新连接");
    await reconnect.waitFor();
    await state(2, "error");
    await shot("offline");
    const copies = button(page.locator(".sel-product-progress"), "其他草稿");
    if (await copies.isVisible()) {
      await copies.click();
      const review = page.getByRole("dialog", { name: "核对选型草稿" });
      await review.getByText(/保留的其他草稿/).waitFor();
      await page.keyboard.press("Escape");
      await review.waitFor({ state: "hidden" });
      await reconnect.waitFor();
      console.log("PASS other draft copies stay accessible without masking reconnect");
    }
    await page.unroute(endpoint, offline);
    await reconnect.click();
    await saved();
    await state(2, "editing");
    await choose(3);
    await choose(2);
    assert.equal(await input("thickness").inputValue(), "3.2");
    console.log("PASS simulated backup outage, visible error, reconnect and retained edit");
  }
  async function changeDrawing(i, replace) {
    const file = replace ? "改版.pdf" : "补充.pdf";
    await choose(i);
    if (replace) {
      await button(viewer(), "更多阅图操作").click();
      await button(viewer(), "替换图纸").click();
    } else {
      await button(page.locator(".quote-folder-import:visible"), "更多上传方式").click();
      await page.getByText("给当前产品补图", { exact: true }).click();
    }
    const dialog = page.locator("#selection-dialog");
    await dialog.locator('input[type="file"]').setInputFiles(path.join(extras, file));
    await button(dialog, replace ? "确认替换" : "保存原图").click();
    await dialog.waitFor({ state: "hidden" });
    const download = viewer().getByRole("link", { name: "下载原图" });
    assert.equal(await download.getAttribute("download"), file);
    await rendered();
  }
  async function manualDrawingChecks() {
    const before = await read();
    await changeDrawing(3, false);
    await changeDrawing(4, true);
    await state(3, "idle", "待配置");
    await state(4, "idle", "待配置");
    const after = await read();
    for (const [i, line] of before.entries()) {
      assert.equal(after[i].name, line.name);
      if (i === 3) {
        assert.deepEqual(after[i].files.map(f => f.name), [line.files[0].name, "补充.pdf"]);
        assert.deepEqual(after[i].files[0], line.files[0]);
      } else if (i === 4) {
        assert.deepEqual(after[i].files.map(f => f.name), ["改版.pdf"]);
        assert.equal(after[i].previousDrawings[0].id, line.files[0].id);
      } else assert.deepEqual(after[i], line);
    }
    console.log("PASS supplement on product four, replacement and history on five, other products unchanged");
  }
  async function mixedProgress(line) {
    await choose(0);
    const endpoint = quote + "/lines/" + line.key;
    const response = page.waitForResponse(r => r.url() === endpoint && r.request().method() === "PUT");
    await button(page.locator(".sel-page"), "保存选型").click();
    assert((await response).ok());
    const [draft, ...others] = await read();
    assert.equal(draft.status, "draft");
    assert.equal(draft.fields.cabinetMaterial, "galvanized");
    assert.equal(draft.fields.mountMaterial, "galvanized");
    assert.equal(draft.fields.material, "镀锌板");
    await state(0, "editing", "配置中");
    for (const [key, value] of Object.entries(dimensions)) assert.equal(draft.fields[key], value);
    await progress(0);
    await saved();
    const [confirmed] = await Promise.all([
      page.waitForResponse(r => r.url() === endpoint && r.request().method() === "PUT"),
      button(page.locator(".sel-page"), "确认选型").click(),
    ]);
    assert(confirmed.ok(), "Selection confirmation returned " + confirmed.status());
    await page.getByRole("tab", { name: "版本记录", exact: true, selected: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("line"), line.key);
    await page.locator('[data-product-key="' + line.key + '"][aria-pressed="true"]').waitFor();
    assert.deepEqual((await read()).slice(1), others);
    await page.reload();
    await progress(1);
    await state(0, "confirmed", "已确认");
    await state(1, "editing", "配置中");
    await state(9, "idle", "待配置");
    await shot("mixed");
    console.log("PASS UI draft save and confirmation, active product preserved, mixed progress and count 1/10");
  }
  try {
    await login();
    await page.goto(home);
    const dialog = page.getByRole("dialog", { name: "新建报价", exact: true });
    await dialog.getByRole("option", { name: "云砚成套协作组", exact: true }).click();
    const created = page.waitForResponse(r => r.url() === origin + "/api/customers/quote" && r.request().method() === "POST");
    await button(dialog, "创建草稿").click();
    const result = await created;
    assert(result.ok());
    rid = result.request().postDataJSON().requestId;
    code = (await result.json()).code;
    quote = origin + "/api/selection/quotes/" + rid;
    await page.locator("#sales-record-line").filter({ hasText: "待添加产品" }).waitFor();
    await pickerTargets();
    await upload("added");
    const lines = await read();
    await state(0, "idle", "待配置");
    await progress(0);
    assert.equal(await card(0).getAttribute("aria-pressed"), "true");
    await desktopLayout();
    await shot("import");
    await verifyDrawings(lines);
    await pickerTargets();
    console.log("PASS folder chooser, ten products, matching names, selected PDF previews and original bytes");
    await choose(0);
    await configure();
    await checkEdits();
    await state(0, "editing", "配置中");
    await state(1, "editing", "配置中");
    await state(2, "idle", "待配置");
    await saved();
    await shot("rapid-switch");
    await page.reload();
    await state(0, "editing");
    await checkEdits();
    const url = page.url();
    await page.context().close();
    await login();
    await page.goto(url);
    await state(0, "editing");
    await checkEdits();
    await shot("fresh-login");
    console.log("PASS rapid switching before sync, independent edits, refresh, fresh same-account login");
    await upload("duplicate");
    assert.deepEqual(await read(), lines, "Reimport must not mutate product revisions, attachments or order");
    await checkEdits();
    console.log("PASS duplicate folder import preserves products and unsaved configurations");
    await editName(lines);
    if (synthetic) {
      await retryBackup(lines[2]);
      await manualDrawingChecks();
      await mixedProgress(lines[0]);
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    if (page && !page.isClosed()) await shot("failure").catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
