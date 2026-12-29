// Run via python tests/customer_stage2_fixture.py --picker. All data lives in its temporary office.
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

const origin = process.env.NODO_FIXTURE_URL;
const password = process.env.NODO_FIXTURE_PASSWORD;
const shots = process.env.NODO_SHOTS;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && password, "Use the isolated customer fixture");
const customers = origin + "/api/customers";
const createUrl = origin + "/project-workbench.html?role=sales&view=dashboard&newQuote=1";

async function run() {
  const launch = () => chromium.launch({ headless: true, executablePath: process.env.NODO_BROWSER || undefined });
  const browser = await launch();
  const errors = [];
  try {
    if (shots) await fs.mkdir(shots, { recursive: true });
    async function login(member, host = browser) {
      const context = await host.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", reducedMotion: "reduce" });
      const result = await context.request.post(origin + "/login", { headers: { Origin: origin },
        form: { username: "crm-" + member, password }, maxRedirects: 0 });
      assert.equal(result.status(), 303);
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      page.on("pageerror", error => errors.push(error.message));
      return page;
    }
    async function api(page, suffix = "", data) {
      const response = await page.request.fetch(customers + suffix, {
        method: data ? "POST" : "GET", data, headers: { Origin: origin, "X-NODO-Request": "customers" },
      });
      assert(response.ok(), "Fixture customer API " + suffix + " returned " + response.status());
      return response.json();
    }
    function picker(page) {
      const dialog = page.getByRole("dialog", { name: "发起报价", exact: true });
      const input = dialog.locator("#quote-customer");
      const list = dialog.locator("#quote-customer-listbox");
      const rows = list.locator('[role="option"][id^="quote-customer-option-customer-"]');
      const option = name => list.getByRole("option", { name, exact: true });
      const add = list.getByRole("option", { name: /^新建客户「/ });
      const button = name => dialog.getByRole("button", { name, exact: true });
      const submit = button("开始报价");
      const writes = [];
      page.on("request", request => {
        if (request.url().startsWith(customers) && request.method() !== "GET") writes.push(request.url());
      });
      async function open() {
        await page.goto(createUrl);
        await dialog.getByRole("combobox", { name: "客户名称", exact: true }).waitFor();
        assert(await dialog.getByText("选择客户", { exact: true }).isVisible());
        // An account with neither recent nor private customers starts with an empty result pane.
        await dialog.locator('#quote-customer-listbox [role="option"], .start-result-status > [role="status"]').first().waitFor();
        assert(await dialog.getByRole("radio", { name: "全新报价", exact: true }).isChecked());
        assert(!(await dialog.getByRole("radio", { name: "历史订单报价", exact: true }).isChecked()));
        assert.equal(await button("常规报价").getAttribute("aria-pressed"), "true");
        assert.equal(await button("投标报价").getAttribute("aria-pressed"), "false");
        assert.equal(await input.getAttribute("aria-controls"), "quote-customer-listbox");
        assert.equal(await input.getAttribute("aria-expanded"), "true");
        assert(await input.evaluate(el => el === document.activeElement));
        assert(await submit.isDisabled());
      }
      async function shot(name) {
        await page.waitForFunction(() => {
          const host = document.querySelector("#sales-create-dialog");
          const pane = host?.querySelector(".start-results");
          if (!pane || pane.clientHeight === 0 || pane.scrollWidth > pane.clientWidth + 1) return false;
          const box = host.getBoundingClientRect(), results = pane.getBoundingClientRect();
          return results.left >= box.left - 1 && results.right <= box.right + 1 &&
            results.bottom <= box.bottom + 1 && results.top >= box.top - 1;
        }, undefined, { timeout: 2000 });
        assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "No horizontal overflow");
        assert(await dialog.getByRole("radio").evaluateAll(radios => {
          const [fresh, history] = radios.map(el => el.getBoundingClientRect());
          return radios.length === 2 && Math.abs(fresh.top - history.top) <= 1 && fresh.right <= history.left + 1;
        }), "Quote methods must fit side by side without overlap: " + name);
        if (shots) await dialog.screenshot({ path: path.join(shots, "quote-picker-" + name + ".png"), animations: "disabled" });
      }
      async function selected(name, query = name) {
        const checked = list.getByRole("option", { selected: true });
        await checked.waitFor();
        assert([name, "新建客户「" + name + "」"].includes(await checked.getAttribute("aria-label")));
        assert.equal(await input.inputValue(), query, "Choosing a row must preserve the search query");
        assert(await checked.evaluate(row => {
          const label = row.querySelector(".start-name").getBoundingClientRect();
          const mark = row.querySelector(".start-customer-icon").getBoundingClientRect();
          return mark.width > 0 && mark.left >= label.right - 1 && mark.right <= row.getBoundingClientRect().right + 1;
        }), "The selection mark must fit beside the customer name on the right");
        assert(await submit.isEnabled());
        assert.doesNotMatch(await dialog.innerText(), /KH-\d+|客户 ID|待分配|客户负责人|本单联系人|补充资料|已选客户|同步新客户/);
        assert.equal(await dialog.locator("select").count(), 0);
        assert.equal(await dialog.getByRole("group", { name: "报价类型" }).getByRole("button").count(), 2);
      }
      async function cancel() {
        await button("关闭发起报价").click();
        await dialog.waitFor({ state: "hidden" });
      }
      async function save(shortcut = false) {
        const result = page.waitForResponse(r => r.url() === customers + "/quote" && r.request().method() === "POST");
        if (shortcut) await input.press("Control+Enter");
        else await submit.click();
        const response = await result;
        assert(response.ok(), "Save quote customer returned " + response.status());
        const { party, code } = await response.json();
        const payload = response.request().postDataJSON();
        assert.equal(party.customerId, payload.customerId);
        assert.match(code, /^S\d+$/);
        await page.waitForURL(url => url.searchParams.get("rid") === payload.requestId);
        assert.equal(new URL(page.url()).searchParams.get("quote"), code);
        await page.locator("#sales-record:visible").waitFor();
        return party;
      }
      return { dialog, input, list, rows, option, add, button, submit, writes, open, shot, selected, cancel, save };
    }

    const adminPage = await login("admin");
    const admin = picker(adminPage);
    const seed = await api(adminPage);
    const contact = seed.find(c => c.name === "北岫装配一组");
    const repeated = seed.find(c => c.name === "辰岚装配组");
    const pending = seed.find(c => c.name === "云岫资料组0800");
    assert(contact && repeated && pending?.pendingOwner);
    await api(adminPage, "", { id: randomUUID(), name: repeated.name, allowSameName: true });
    const removed = await api(adminPage, "", { id: randomUUID(), name: "临溪回收示例组" });
    await api(adminPage, "/recycle", { action: "trash", items: [{ id: removed.id, revision: removed.revision }] });
    const before = await api(adminPage);
    const customer = id => api(adminPage, "/" + id);
    const adminNew = "岚川盘柜协作组";

    await admin.open();
    const person = contact.contacts[0];
    for (const term of [contact.name.slice(0, 2), contact.code, contact.code.replace("-", ""), contact.sourceCode,
      person.name, person.phone.replaceAll("-", ""), contact.alias + " " + person.name, person.mobile]) {
      await admin.input.fill(term);
      await admin.option(contact.name).waitFor();
      assert.equal(await admin.option(contact.name).innerText(), contact.name, "Search metadata must stay out of labels");
    }
    await admin.shot("phone");
    assert.equal(await admin.add.count(), 0);
    await admin.input.fill(contact.code.replace("-", ""));
    await admin.input.press("Enter");
    await admin.selected(contact.name, contact.code.replace("-", ""));
    await admin.shot("contact");
    await admin.input.fill(repeated.name);
    await admin.dialog.getByText(/同名/).first().waitFor();
    await admin.input.press("Enter");
    assert(await admin.submit.isDisabled(), "An ambiguous name must never silently pick a customer");
    assert.equal(await admin.add.count(), 0);
    await admin.shot("namesakes");
    await admin.input.fill(repeated.code);
    await admin.option(repeated.name).click();
    await admin.selected(repeated.name, repeated.code);
    for (const term of [removed.name, removed.code]) {
      await admin.input.fill(term);
      await admin.dialog.getByText(/回收站/).first().waitFor();
      assert(await admin.submit.isDisabled());
      assert.equal(await admin.add.count(), 0);
    }
    await admin.input.fill(adminNew);
    await admin.add.waitFor();
    assert(await admin.submit.isDisabled(), "Typing alone must not create a customer");
    await admin.input.dispatchEvent("keydown", { key: "Enter", code: "Enter", keyCode: 229, isComposing: true });
    assert(await admin.submit.isDisabled(), "Confirming an IME composition must not commit a new customer");
    await admin.shot("no-result");
    await admin.add.click();
    await admin.selected(adminNew);
    await admin.cancel();
    assert.deepEqual(admin.writes, []);
    assert.deepEqual(await api(adminPage), before);
    console.log("PASS name-only search, duplicate and recycle checks, cancellation");

    for (const endpoint of [customers, customers + "/quote"]) {
      await adminPage.route(endpoint, route => route.fulfill({ status: 503, json: { error: "模拟断线" } }));
      await adminPage.goto(createUrl);
      const retry = admin.dialog.getByRole("button", { name: "重新读取" });
      await retry.waitFor();
      await admin.input.fill(adminNew);
      assert.equal(await admin.add.count(), 0);
      assert(await admin.submit.isDisabled());
      await adminPage.unroute(endpoint);
      await retry.click();
      await admin.add.waitFor();
      assert.equal(await admin.input.inputValue(), adminNew);
      if (endpoint === customers) await admin.cancel();
    }
    await admin.add.click();
    const created = await admin.save();
    const firstAdminQuote = new URL(adminPage.url()).searchParams;
    assert(created.customerCreatedForQuote && created.customer === adminNew);
    const unassigned = await customer(created.customerId);
    assert(unassigned.pendingOwner && !unassigned.ownerId, "Admin-created customer must be unassigned");
    await admin.open();
    await admin.input.fill(pending.name);
    await admin.option(pending.name).click();
    await admin.selected(pending.name);
    assert.equal((await admin.save()).customerId, pending.id);
    const unchanged = await customer(pending.id);
    assert(unchanged.pendingOwner && !unchanged.ownerId && unchanged.revision === pending.revision);
    console.log("PASS retry and administrator creation and selection without taking ownership");

    async function openQuoteList(tab) {
      const trigger = tab.locator("#quote-record-picker");
      await trigger.locator("#sales-record-code").click();
      const menu = tab.locator("#document-picker");
      await menu.waitFor();
      assert.equal(await trigger.getAttribute("aria-expanded"), "true");
      assert.equal(await tab.locator("#sales-toolbar-delete, #sales-output-delete, #document-picker-draft-actions").count(), 0);
      assert.equal(await menu.getByRole("button", { name: /删除|回收站/ }).count(), 0);
      const search = menu.locator("input");
      assert(await search.evaluate(el => document.activeElement === el));
      assert(await menu.evaluate(el => {
        const panel = el.getBoundingClientRect();
        const field = el.querySelector("input").getBoundingClientRect();
        const list = el.querySelector("ul").getBoundingClientRect();
        return field.top >= panel.top && field.bottom <= list.top && list.bottom <= panel.bottom + 1 &&
          [...el.querySelectorAll("a")].some(a => {
            const box = a.getBoundingClientRect();
            return box.height > 0 && box.top >= list.top - 1 && box.bottom <= list.bottom + 1;
          });
      }), "The search box and a full result must be on screen, not clipped inside the popover");
      return { trigger, menu, search };
    }
    const secondCode = new URL(adminPage.url()).searchParams.get("quote");
    const switcher = await openQuoteList(adminPage);
    const entries = switcher.menu.locator(".document-picker-entry:visible");
    assert((await switcher.menu.locator('.document-picker-entry[aria-current="page"]').innerText()).includes(secondCode));
    await switcher.search.fill("没有这份报价");
    assert.equal(await entries.count(), 0);
    const firstCode = firstAdminQuote.get("quote");
    await switcher.search.fill(adminNew + " " + firstCode);
    assert.equal(await entries.count(), 1);
    await switcher.search.press("ArrowDown");
    assert(await entries.evaluate(el => document.activeElement === el));
    await adminPage.keyboard.press("Enter");
    await adminPage.waitForURL(url => url.searchParams.get("rid") === firstAdminQuote.get("rid"));
    await switcher.menu.waitFor({ state: "hidden" });
    await switcher.trigger.getByText(firstCode, { exact: true }).waitFor();
    assert.equal(await adminPage.locator("#sales-record-customer").innerText(), adminNew);
    console.log("PASS quote number opens search, keyboard switches quotes and neither surface offers draft deletion");

    const firstPage = await login("other");
    const first = picker(firstPage);
    const firstId = (await api(firstPage, "/options")).me;
    await first.open();
    assert.equal(await first.button("最近使用").getAttribute("aria-pressed"), "true");
    assert.equal(await first.rows.count(), 0, "Do not list all unassigned records on open");
    await first.button("我的客户").click();
    assert.equal(await first.button("我的客户").getAttribute("aria-pressed"), "true");
    assert.equal(await first.rows.count(), 0);
    await first.input.fill("云岫资料组000");
    await first.option("云岫资料组0001").waitFor();
    const available = new Set((await api(firstPage)).map(c => c.name));
    assert((await first.rows.allInnerTexts()).every(label => available.has(label)));
    await first.shot("pending");
    async function selectUnassigned() {
      await first.input.fill(adminNew);
      await first.option(adminNew).waitFor();
      await first.input.press("ArrowDown");
      await first.input.press("Enter");
      await first.selected(adminNew);
      assert.deepEqual(await customer(unassigned.id), unassigned, "Selecting must not assign the customer");
    }
    await selectUnassigned();
    await first.cancel();
    assert.deepEqual(first.writes, []);
    assert.deepEqual(await customer(unassigned.id), unassigned);
    await first.open();
    await selectUnassigned();
    assert.equal((await first.save(true)).customerId, unassigned.id);
    assert.deepEqual(first.writes, [customers + "/quote"], "Ctrl+Enter must create exactly one draft");
    const assigned = await customer(unassigned.id);
    assert.equal(assigned.ownerId, firstId);
    assert(!assigned.pendingOwner);
    await first.open();
    assert.equal(await first.button("最近使用").getAttribute("aria-pressed"), "true");
    assert.equal(await first.option(adminNew).count(), 1);
    await first.cancel();
    console.log("PASS empty lists, keyboard search, cancelled and completed first claim, recent history");

    const page = await login("agent");
    const { dialog, input, list, rows, option, add, button, submit, writes, open, shot, selected, cancel, save } = picker(page);
    const me = (await api(page, "/options")).me;
    const mine = (await api(page)).filter(c => c.ownerId === me && !c.paused);
    await open();
    assert.equal(await button("我的客户").getAttribute("aria-pressed"), "true");
    assert.equal(await button("最近使用").getAttribute("aria-pressed"), "false");
    assert.deepEqual((await rows.allInnerTexts()).sort(), mine.map(c => c.name).sort());
    await input.fill("yyctxzz");
    await option("云砚成套协作组").waitFor();
    await input.fill(adminNew);
    assert.equal(await rows.count(), 0, "Unapproved sales cannot select another owner's customer");
    assert(await submit.isDisabled());
    const ownName = "青峦多项目联合钣金箱体与光伏高低压成套配电设备制造协作长名称组";
    await input.fill(ownName);
    await add.click();
    await selected(ownName);
    assert.equal((await customer(unassigned.id)).ownerId, firstId);
    const mineNew = await save();
    assert(mineNew.customerCreatedForQuote);
    assert.equal((await customer(mineNew.customerId)).ownerId, me);
    assert.equal((await api(page, "/quote")).recent[0], mineNew.customerId);

    const blank = new URL(page.url());
    const code = blank.searchParams.get("quote");
    const rid = blank.searchParams.get("rid");
    async function checkQuote(tab, line = "待添加产品") {
      const nav = tab.locator("#sales-record .sales-record-path");
      // The product is in the document title. The extra line under the breadcrumb is inquiry-only.
      await tab.waitForFunction(expected => document.title.split(" · ")[0] === expected, line, { timeout: 7000 });
      assert(await tab.locator("#sales-record-line").isHidden());
      if (line === "待添加产品") await tab.locator("#sales-record [data-workspace-add-product]").waitFor();
      else await tab.locator("#sales-record [data-product-key]").filter({ hasText: line }).waitFor();
      assert.doesNotMatch(await nav.innerText(), /工作台/);
      assert.deepEqual(await nav.locator(".sales-record-kind, #sales-record-customer").allTextContents(), ["销售报价", ownName]);
      assert(await tab.locator("#sales-record-back").isVisible());
      assert.equal(await nav.locator("#quote-record-picker #sales-record-code").innerText(), code);
      const header = tab.locator("#sales-record .quote-compact");
      await header.locator("#sales-output-discuss").waitFor();
      assert.deepEqual(await header.locator(".quote-info button:visible").evaluateAll(nodes => nodes.map(el => el.id)),
        ["sales-output-discuss"], "Discussion must stay directly accessible even on a narrow screen");
      assert(await header.evaluate(el => {
        const picker = el.querySelector("#quote-record-picker").getBoundingClientRect();
        const copy = el.querySelector("#sales-record-copy").getBoundingClientRect();
        return copy.width > 0 && picker.width > 0 && copy.left >= picker.right - 1 && copy.left - picker.right <= 12;
      }), "Quote number and its separate copy control must stay together");
      assert(await header.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const parts = [...el.querySelectorAll("button, .sales-record-kind")]
          .filter(item => item.offsetWidth && !item.closest("[popover]"));
        return rect.height <= 44 && el.scrollWidth <= el.clientWidth && parts.every(item => {
          const box = item.getBoundingClientRect();
          return box.left >= rect.left && box.right <= rect.right &&
            Math.abs(box.top + box.height / 2 - (rect.top + rect.height / 2)) < 1;
        });
      }), "Quote heading should keep one row, including long customer names");
      const rail = tab.locator("#sales-output-progress");
      assert.deepEqual(await rail.locator("li").allTextContents(),
        ["产品选型", "价格调整", "报价预览", "内部审核", "报价跟进", "销售合同", "销售订单"]);
      assert.equal(await rail.locator('[aria-current="step"]').innerText(), "产品选型");
      assert(await rail.evaluate(el => {
        const band = el.getBoundingClientRect();
        const byline = el.parentElement.querySelector(".quote-byline").getBoundingClientRect();
        const items = [...el.children].map(item => item.getBoundingClientRect());
        const words = [...el.querySelectorAll(".quote-word")].map(word => word.getBoundingClientRect());
        const lens = el.parentElement.querySelector(".quote-crystal").getBoundingClientRect();
        return band.width <= 696 && (!byline.width || band.right < byline.left)
          && items.length === words.length && items.every((item, i) =>
          item.top === items[0].top && words[i].left >= item.left - 1 && words[i].right <= item.right + 1)
          && Math.abs(lens.left + lens.width / 2 - items[0].left - items[0].width / 2) < 1;
      }), "All seven labels and the selected glass should fit on one line");
      const url = new URL(tab.url());
      assert.equal(url.searchParams.get("quote"), code);
      assert.equal(url.searchParams.get("rid"), rid);
    }
    await checkQuote(page);
    // The quote content column drives the rail. Extra desktop space belongs
    // between the controls and the owner, never between individual labels.
    const initialSize = page.viewportSize();
    for (const width of [1707, 2560]) {
      await page.setViewportSize({ width, height: 889 });
      await page.waitForFunction(() => document.querySelector(".quote-crystal").offsetWidth === 84);
      await checkQuote(page);
      assert.deepEqual(await page.locator("#sales-output-progress").evaluate(el => [
        el.offsetWidth, el.offsetHeight, el.firstElementChild.offsetWidth,
        el.parentElement.querySelector(".quote-crystal").offsetHeight,
      ]), [696, 34, 98, 28]);
    }
    await page.setViewportSize(initialSize);
    const stages = page.locator("#sales-output-progress button");
    const hint = page.locator("#quote-step-tip");
    await stages.first().press("End");
    assert(await stages.last().evaluate(el => el === document.activeElement));
    await stages.last().press("Enter");
    await hint.waitFor();
    assert.match(await hint.innerText(), /添加产品/);
    await page.keyboard.press("Escape");
    await hint.waitFor({ state: "hidden" });
    assert.equal(await page.locator('#sales-output-progress [aria-current="step"]').innerText(), "产品选型");
    const nameButton = page.locator("#sales-record-customer button");
    const card = page.locator("#quote-header-card");
    await nameButton.press("Enter");
    await card.waitFor();
    assert.equal(await card.locator("strong").innerText(), ownName);
    assert.equal(new URL(await card.locator("a").evaluate(a => a.href)).searchParams.get("customer"), mineNew.customerId);
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "hidden" });
    assert(await nameButton.evaluate(el => document.activeElement === el));
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    await page.bringToFront();
    await page.locator("#sales-record-copy").click();
    await page.locator("#sales-record-copy-status").filter({ hasText: "已复制" }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), code);
    assert(await page.locator("#document-picker").isHidden(), "Copy must not open the quote selector");
    await page.reload();
    await checkQuote(page);
    if (shots) await page.screenshot({ path: path.join(shots, "quote-number.png"), animations: "disabled" });

    const independent = await launch();
    try {
      const other = await login("agent", independent);
      await other.setViewportSize({ width: 390, height: 768 });
      await other.goto(blank.href);
      await checkQuote(other);
      await other.locator("#sales-record-customer button").click();
      assert.equal(await other.locator("#quote-header-name").innerText(), ownName);
      await other.keyboard.press("Escape");
      for (const id of ["sales-record-customer", "quote-record-picker", "sales-record-code", "sales-record-copy"]) {
        const box = await other.locator("#" + id).boundingBox();
        assert(box && box.width > 0 && box.x >= 0 && box.x + box.width <= 391, id + " must fit at 390px");
      }
      if (shots) await other.screenshot({ path: path.join(shots, "quote-number-narrow.png"), animations: "disabled" });
      const compact = await openQuoteList(other);
      assert(await compact.menu.evaluate(el => {
        const box = el.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && el.scrollWidth <= el.clientWidth + 1;
      }), "Quote selector must fit the narrow viewport");
      await compact.search.press("Escape");
      await compact.menu.waitFor({ state: "hidden" });
      assert(await compact.trigger.evaluate(el => document.activeElement === el));
      assert.equal(new URL(other.url()).searchParams.get("rid"), rid);
      await other.setViewportSize({ width: 1440, height: 900 });
      await other.locator("#sales-record [data-workspace-add-product]").click();
      const entry = other.getByRole("form", { name: "新增产品" });
      const product = "青峦测试箱体";
      await entry.getByRole("textbox").fill(product);
      await entry.getByRole("button", { name: "添加", exact: true }).click();
      await other.waitForURL(url => Boolean(url.searchParams.get("line")));
      await checkQuote(other, product);
      await other.reload();
      await checkQuote(other, product);
    } finally {
      await independent.close();
    }
    console.log("PASS quote header, clipboard, reload, 390px long customer, independent login and first product keep server number");

    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 1280, height: 720 });
    await open();
    assert.equal(await button("最近使用").getAttribute("aria-pressed"), "true");
    assert.deepEqual(await rows.allInnerTexts(), [ownName]);
    await shot("default");
    await option(ownName).click();
    await selected(ownName, "");
    await option(ownName).click();
    assert.equal(await list.getByRole("option", { selected: true }).count(), 0);
    assert(await submit.isDisabled(), "A second click should deselect the customer");
    await button("我的客户").click();
    assert.equal(await button("我的客户").getAttribute("aria-pressed"), "true");
    assert.deepEqual((await rows.allInnerTexts()).sort(), [ownName, ...mine.map(c => c.name)].sort());
    const privateNames = await rows.allInnerTexts();
    await option(privateNames[0]).click();
    await selected(privateNames[0], "");
    await option(privateNames[1]).click();
    await selected(privateNames[1], "");
    assert.deepEqual(await rows.allInnerTexts(), privateNames, "Picking another customer must preserve the list and order");
    assert.equal(await button("我的客户").getAttribute("aria-pressed"), "true");
    await shot("my-customers");
    await button("最近使用").click();
    assert(await submit.isDisabled(), "Changing the customer group must clear the previous selection");
    assert.deepEqual(await rows.allInnerTexts(), [ownName]);
    console.log("PASS sales ownership, pinyin search, deselection and independent recent/private groups");

    await input.press("ArrowDown");
    assert.equal(await input.getAttribute("aria-activedescendant"), "quote-customer-option-customer-" + mineNew.customerId);
    await input.press("Enter");
    await selected(ownName, "");
    const methods = dialog.getByRole("radiogroup", { name: "报价方式" });
    assert.deepEqual(await methods.getByRole("radio").allTextContents(), ["全新报价", "历史订单报价"],
      "Quote methods must only display their names");
    const fresh = methods.getByRole("radio", { name: "全新报价", exact: true });
    const history = methods.getByRole("radio", { name: "历史订单报价", exact: true });
    await fresh.press("ArrowRight");
    await dialog.getByRole("combobox", { name: "历史订单", exact: true }).waitFor();
    assert(await history.isChecked());
    assert(await submit.isDisabled(), "The recent customer alone cannot submit a historical order");
    await history.press("ArrowLeft");
    assert(await fresh.isChecked());
    await selected(ownName, "");
    assert.equal(await button("最近使用").getAttribute("aria-pressed"), "true");
    assert.deepEqual(await rows.allInnerTexts(), [ownName]);
    await input.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await open();
    await input.fill("云岫资料组");
    await rows.nth(29).waitFor();
    assert.equal(await rows.count(), 30, "Search must only render the first batch");
    await button("加载更多").waitFor();
    const pane = dialog.locator(".start-results");
    for (let count = 30; count < 801; count += 30) {
      await pane.evaluate(el => { el.scrollTop = el.scrollHeight; });
      await rows.nth(Math.min(801, count + 30) - 1).waitFor();
    }
    assert.equal(new Set(await rows.allInnerTexts()).size, 801, "All 801 matches must remain reachable");
    assert.equal(await rows.count(), 801);
    assert.equal(await option(pending.name).count(), 1);
    assert.equal(await button("加载更多").count(), 0);
    const savedRow = rows.nth(42);
    const savedName = await savedRow.getAttribute("aria-label");
    await savedRow.click();
    await dialog.locator('.nodo-recovery[data-state="saved"]').waitFor({ state: "attached" });
    await page.goto(createUrl);
    await selected(savedName, "云岫资料组");
    assert(await option(savedName).evaluate(row => {
      const pane = row.closest(".start-results").getBoundingClientRect(), box = row.getBoundingClientRect();
      return box.top >= pane.top - 1 && box.bottom <= pane.bottom + 1;
    }), "A restored selection outside the first batch must be in view before submitting");
    assert(await rows.count() <= 31, "Recovery must not load every previous batch");
    await input.fill("云岫资料组000");
    await option("云岫资料组0001").waitFor();
    assert.equal(await pane.evaluate(el => el.scrollTop), 0, "A new query must reset scroll position");
    await shot("medium");
    await page.setViewportSize({ width: 390, height: 768 });
    await input.fill("青峦多项目");
    await option(ownName).waitFor();
    await option(ownName).click();
    await selected(ownName, "青峦多项目");
    assert(await option(ownName).locator(".start-name").evaluate(el =>
      el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1
    ), "The full customer name must wrap at 390px");
    await shot("narrow");
    await button("清除选择").click();
    assert(await submit.isDisabled(), "Clearing a query must also clear the selected customer");
    assert.equal(await button("最近使用").getAttribute("aria-pressed"), "true");
    assert.equal(await input.inputValue(), "");
    assert(await input.evaluate(el => document.activeElement === el));
    await shot("narrow-default");
    await history.click();
    await dialog.getByText("暂无可复用的历史订单", { exact: true }).waitFor();
    assert(await submit.isDisabled());
    await shot("narrow-history");
    await fresh.click();
    await option(ownName).waitFor();
    assert.equal(await input.inputValue(), "");
    const newBid = "岚川装配工坊新客户";
    await input.fill(newBid);
    await add.waitFor();
    await input.press("Enter");
    await selected(newBid);
    await button("投标报价").click();
    assert.equal(await button("投标报价").getAttribute("aria-pressed"), "true");
    const dates = dialog.locator('input[type="datetime-local"]');
    await dates.nth(0).fill("2031-01-01T09:00");
    await dates.nth(1).fill("2031-01-01T10:00");
    await dialog.locator('.nodo-recovery[data-state="saved"]').waitFor({ state: "attached" });
    await page.goto(createUrl);
    await dates.nth(0).waitFor();
    await dialog.locator('button[type="submit"]:enabled').waitFor();
    assert.equal(await button("投标报价").getAttribute("aria-pressed"), "true");
    assert.equal(await input.inputValue(), newBid);
    assert.equal(await dates.nth(0).inputValue(), "2031-01-01T09:00");
    assert.equal(await dates.nth(1).inputValue(), "2031-01-01T10:00");
    assert(await submit.isEnabled());
    await cancel();
    assert.equal(writes.length, 1);
    console.log("PASS keyboard, filtering 801 pending records, clear, 390px, interrupted transitions and bid recovery");

    async function grants(profilePage) {
      await profilePage.goto(origin + "/project-workbench.html?role=sales&view=customers&customer=" + mineNew.customerId);
      await profilePage.getByRole("button", { name: "报价授权", exact: true }).click();
      const panel = profilePage.getByRole("dialog", { name: "报价授权", exact: true });
      await panel.getByText(ownName, { exact: false }).first().waitFor();
      return panel;
    }
    await page.setViewportSize({ width: 1375, height: 810 });
    const ownerPanel = await grants(page);
    const staff = ownerPanel.getByRole("combobox", { name: "销售人员" });
    await staff.fill("许澄");
    await ownerPanel.getByRole("option").filter({ hasText: "许澄" }).waitFor();
    await staff.press("ArrowDown");
    await staff.press("Enter");
    await ownerPanel.getByRole("button", { name: "确认授权" }).click();
    await ownerPanel.getByRole("list", { name: "已授权销售" }).getByText(/许澄/).waitFor();
    const leadPage = await login("lead");
    const delegated = picker(leadPage);
    assert.equal((await leadPage.request.get(customers + "/" + mineNew.customerId)).status(), 404);
    await delegated.open();
    await delegated.input.fill(ownName);
    await delegated.option(ownName).click();
    const grantedParty = await delegated.save();
    assert.equal(grantedParty.customerId, mineNew.customerId);
    assert.equal(grantedParty.customerSnapshot.contact, null);
    assert.deepEqual(grantedParty.customerSnapshot.addresses, []);
    await delegated.open();
    await delegated.option(ownName).click();
    await adminPage.setViewportSize({ width: 390, height: 780 });
    const adminPanel = await grants(adminPage);
    await adminPanel.getByRole("button", { name: /撤销.*许澄.*的报价权限/ }).click();
    await adminPanel.getByText("尚未授权其他销售。").waitFor();
    const denied = leadPage.waitForResponse(r => r.url() === customers + "/quote" && r.request().method() === "POST");
    await delegated.submit.click();
    assert.equal((await denied).status(), 404);
    await delegated.dialog.getByRole("alert").filter({ hasText: /授权/ }).first().waitFor();
    assert.equal((await customer(mineNew.customerId)).ownerId, me);
    assert.equal((await api(leadPage, "/quote")).recent.includes(mineNew.customerId), false);
    assert.deepEqual(errors, []);
    console.log("PASS regular owner grants quote-only access, administrator revokes, stale selection is rejected");
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
