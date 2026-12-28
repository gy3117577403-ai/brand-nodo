// Run python tests/home_selection_fixture.py with the same Playwright environment as quote-folder.browser.cjs.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");
const { NODO_FIXTURE_URL: origin, NODO_FIXTURE_PASSWORD: password, NODO_SHOTS: shots } = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && password, "Use the disposable home selection fixture");

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.NODO_BROWSER });
  try {
    const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1707, height: 889 } });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await context.route(/^https?:\/\//, route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const login = await context.request.post(origin + "/login", {
      headers: { Origin: origin }, form: { username: "crm-admin", password }, maxRedirects: 0
    });
    assert.equal(login.status(), 303);
    const url = origin + "/project-workbench.html?view=dashboard";
    await page.goto(url);
    const table = page.getByRole("table", { name: "待办事项" });
    const button = name => page.getByRole("button", { name, exact: true });
    const snapshot = async name => {
      if (shots) await page.screenshot({ path: path.join(shots, name + ".png"), animations: "disabled" });
    };
    const ids = JSON.parse(process.env.NODO_HOME_QUOTES);
    const ledger = origin + "/api/workspace/quote-ledger";
    const headers = { Origin: origin, "X-NODO-Request": "sales-workspace" };
    const checkCrossOwner = async () => {
      const response = await context.request.post(ledger + "/changes", {
        headers, data: { action: "trash", scope: "all", items: [{ id: ids.S90105 }] }
      });
      assert.equal(response.status(), 200);
      assert.equal((await response.json()).items[0].status, "skipped", "管理员也不能回收他人报价");
    };
    const trash = async () => {
      const out = await context.request.get(ledger, { headers });
      assert.equal(out.status(), 200);
      return (await out.json()).records.filter(r => r.state === "trash").map(r => r.code).sort();
    };
    const otherUser = await browser.newContext();
    const signedIn = await otherUser.request.post(origin + "/login", {
      headers: { Origin: origin }, form: { username: "crm-other", password }, maxRedirects: 0
    });
    assert.equal(signedIn.status(), 303);
    const changes = [], previews = [];
    page.on("request", r => {
      if (r.url() !== ledger + "/changes" || r.method() !== "POST") return;
      const body = r.postDataJSON();
      (body.apply ? changes : previews).push(body.items.map(row => row.id).sort());
    });
    const dialog = page.getByRole("dialog");
    const pick = name => table.getByRole("checkbox", { name, exact: true });
    const all = pick("全选当前筛选结果");
    const mark = code => pick("选择 " + code);
    const announced = count => page.getByRole("status")
      .filter({ hasText: "已选 " + count + " 行" }).waitFor({ state: "attached" });
    const rows = table.getByRole("checkbox", { name: /^选择 S/ });
    const codes = async () => rows.evaluateAll(items => items.map(el => el.closest("tr").innerText.match(/S\d{5}/)[0]));
    const selected = async () => rows.evaluateAll(items => items.map(el =>
      el.checked || el.getAttribute("aria-checked") === "true" ? el.closest("tr").innerText.match(/S\d{5}/)[0] : null
    ).filter(Boolean));
    const clickDelete = async () => {
      await button("批量删除").click();
      await dialog.waitFor();
    };
    const waitForRows = async () => {
      try {
        for (const code of ["S90101", "S90102", "S90103", "S90104"]) await mark(code).waitFor();
      } catch (error) {
        await snapshot("missing-rows");
        console.error(errors, await page.title(), await page.locator("body").innerText().then(text => text.slice(0, 450)));
        throw error;
      }
      assert.equal(await rows.count(), 4);
    };
    const fit = async locator => {
      const fits = await locator.evaluate(e => {
        const box = e.getBoundingClientRect();
        return box.left >= -1 && box.right <= innerWidth + 1 && box.top >= -1 && box.bottom <= innerHeight + 1;
      });
      assert(fits, "操作控件超出视口");
    };
    const filter = async value => {
      await button("筛选状态").click();
      await page.getByRole("menuitemradio", { name: value, exact: true }).click();
    };
    await checkCrossOwner();
    await waitForRows();
    const home = page.url();
    await snapshot("dashboard");
    // Verify the copied text without writing to the operator's system clipboard.
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true, value: { writeText: async text => { window.testCopy = text; } }
      });
    });
    const copied = async values => {
      await page.evaluate(() => { window.testCopy = null; });
      await button("复制单号").click();
      await page.waitForFunction(() => Boolean(window.testCopy));
      assert.deepEqual((await page.evaluate(() => window.testCopy)).trim().split(/\r?\n/), values);
    };
    const order = await codes();
    await mark(order[0]).click();
    assert.deepEqual(await selected(), order.slice(0, 1));
    assert(await all.evaluate(el => el.indeterminate || el.getAttribute("aria-checked") === "mixed"));
    await mark(order[2]).click({ modifiers: ["Shift"] });
    assert.deepEqual(await selected(), order.slice(0, 3), "Shift 按当前表格顺序连续选择");
    await copied(order.slice(0, 3));
    await announced(3);
    await snapshot("selection");
    await button("取消选择").click();
    assert.deepEqual(await selected(), []);
    await announced(0);
    await all.click();
    assert.deepEqual(await selected(), order);
    await all.click();
    assert.deepEqual(await selected(), []);
    await mark(order[1]).press("Space");
    assert.deepEqual(await selected(), order.slice(1, 2));
    await button("取消选择").click();
    assert.equal(page.url(), home);
    assert.equal(context.pages().length, 1);
    await all.click();
    assert.deepEqual(await selected(), order);
    await filter("待选型");
    await mark("S90104").waitFor({ state: "hidden" });
    assert.deepEqual((await selected()).sort(), ["S90101", "S90102", "S90103"]);
    await announced(3);
    await clickDelete();
    const confirm3 = button("移入回收站（3 单）");
    await confirm3.waitFor();
    assert.deepEqual(previews.at(-1), [ids.S90101, ids.S90102, ids.S90103].sort());
    assert.doesNotMatch(await dialog.innerText(), /S90104/);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(changes, []);
    await button("取消选择").click();
    await all.click();
    assert.deepEqual((await selected()).sort(), ["S90101", "S90102", "S90103"]);
    // The HTTP intranet can lack the Clipboard API or reject both copy methods.
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { value: undefined });
      document.execCommand = command => {
        const field = document.activeElement;
        if (command !== "copy" || !(field instanceof HTMLTextAreaElement)) return false;
        window.testCopy = field.value.slice(field.selectionStart, field.selectionEnd);
        return true;
      };
    });
    const filtered = await codes();
    await copied(filtered);
    await page.evaluate(() => { document.execCommand = () => false; });
    await button("复制单号").click();
    assert.equal(await dialog.getByLabel("所选单号").inputValue(), filtered.join("\n"));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await button("取消选择").click();
    await filter("全部状态");
    await waitForRows();
    console.log("PASS multiple products, owner guard, row isolation, selection, range, keyboard, filtering, clipboard");

    await all.click();
    await clickDelete();
    await confirm3.waitFor();
    assert.match(await dialog.innerText(), /S90104/);
    assert.match(await dialog.innerText(), /审核/);
    assert.deepEqual(await trash(), []);
    assert.deepEqual(changes, []);
    await snapshot("mixed");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(await trash(), []);
    assert.deepEqual(changes, []);
    if (!(await selected()).length) await all.click();
    await clickDelete();
    await confirm3.click();
    await button("撤销").waitFor();
    assert.deepEqual(changes, [[ids.S90101, ids.S90102, ids.S90103].sort()]);
    assert.deepEqual(await trash(), ["S90101", "S90102", "S90103"]);
    await mark("S90104").waitFor();
    await mark("S90101").waitFor({ state: "hidden" });
    await snapshot("undo");
    await button("撤销").click();
    await waitForRows();
    assert.deepEqual(await trash(), []);
    assert.deepEqual(changes[1], changes[0]);
    console.log("PASS mixed selection, preview, Escape, protected approval, undo");

    await page.reload();
    await waitForRows();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 720, height: 820 });
    await mark("S90101").click();
    await mark("S90103").click();
    await fit(button("批量删除"));
    await snapshot("narrow-selected");
    await clickDelete();
    const confirm2 = button("移入回收站（2 单）");
    await confirm2.waitFor();
    await fit(confirm2);
    await snapshot("narrow-confirm");
    await confirm2.click();
    await mark("S90101").waitFor({ state: "hidden" });
    await page.reload();
    await mark("S90102").waitFor();
    assert.deepEqual((await codes()).sort(), ["S90102", "S90104"]);
    assert.deepEqual(await trash(), ["S90101", "S90103"]);
    const otherTrash = await otherUser.request.get(ledger, { headers });
    assert.deepEqual((await otherTrash.json()).records, []);
    const foreignRestore = await otherUser.request.post(ledger + "/changes", {
      headers, data: { action: "restore", items: [{ id: ids.S90101 }] }
    });
    assert.equal((await foreignRestore.json()).items[0].status, "skipped", "销售不可恢复他人草稿");
    await otherUser.close();
    await button("报价回收站").click();
    const search = dialog.getByLabel("搜索单号或客户");
    const binPick = code => dialog.getByRole("checkbox", { name: "选择 " + code, exact: true });
    await binPick("S90103").waitFor();
    await search.fill("S90101");
    await binPick("S90103").waitFor({ state: "hidden" });
    await binPick("S90101").waitFor();
    await search.fill("");
    for (const code of ["S90101", "S90103"]) await binPick(code).click();
    const restore = dialog.getByRole("button", { name: /^恢复所选/ });
    await fit(restore);
    await snapshot("narrow-bin");
    await restore.click();
    await dialog.waitFor({ state: "hidden" });
    await waitForRows();
    await page.reload();
    await waitForRows();
    assert.deepEqual(await trash(), []);
    assert.deepEqual(changes.slice(2), [[ids.S90101, ids.S90103].sort(), [ids.S90101, ids.S90103].sort()]);
    console.log("PASS narrow viewport, reduced motion, reload, restore and persistence");

    await page.setViewportSize({ width: 1707, height: 889 });
    await mark("S90101").click();
    assert.deepEqual(await selected(), ["S90101"]);
    const writes = changes.length;
    await table.getByText("S90101", { exact: true }).click();
    await page.waitForURL(url => url.searchParams.get("rid") === ids.S90101);
    const products = page.locator("#sales-record .sel-product-rail button[data-product-key]");
    await products.nth(2).waitFor();
    assert.equal(await products.count(), 3);
    await page.locator("#sales-record-back").click();
    await waitForRows();
    assert.equal(changes.length, writes);
    assert.deepEqual(await trash(), []);
    console.log("PASS normal row navigation to three products and back without writes");
    // Simulate the next release in this disposable origin. A normal editable
    // checkbox must still block installation, unlike the list's temporary picks.
    const build = "b".repeat(24);
    const css = "/* isolated update fixture */";
    const integrity = "sha256-" + require("node:crypto").createHash("sha256").update(css).digest("base64");
    let offer;
    await page.route("**/api/workspace/build?*", async route => {
      const response = await route.fetch();
      offer = { ...await response.json(), build };
      await route.fulfill({ json: offer });
    });
    await page.route("**/api/workspace/update-package?*", route => route.fulfill({ json: {
      ...offer, files: [{ url: "/test-selection.css?nodo=" + build, integrity, size: css.length }]
    } }));
    await page.route("**/test-selection.css?*", route => route.fulfill({
      body: css, contentType: "text/css", headers: { "X-Nodo-Build": build }
    }));
    await page.reload();
    await waitForRows();
    await mark("S90102").click();
    await all.click();
    await button("取消选择").click();
    await announced(0);
    await page.evaluate(() => {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.id = "editable-field";
      document.body.appendChild(input);
      input.click();
    });
    await page.locator("#nodo-update-status").click();
    await button("下载更新").click();
    await button("立即更新").click();
    await page.getByText("请先保存或结束本页编辑。", { exact: true }).waitFor();
    await page.locator("#editable-field").evaluate(field => field.remove());
    await Promise.all([page.waitForEvent("load"), button("立即更新").click()]);
    await waitForRows();
    assert.equal(changes.length, writes);
    console.log("PASS transient picks allow an update and unrelated edits still block it");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
