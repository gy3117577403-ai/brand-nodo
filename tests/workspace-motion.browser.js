// Open tests/workspace_motion_fixture.py's URL with playwright-cli, then run-code --filename.
// Optional ?part=menu|orders|records|access|other|forms|theme selects one group.
async page => {
  const ctx = await page.context().browser().newContext({
    viewport: { width: 1366, height: 820 }, locale: "zh-CN", reducedMotion: "no-preference"
  });
  const tab = await ctx.newPage();
  const checks = [], errors = [], writes = [];
  tab.setDefaultTimeout(4500);
  const base = page.url().split("?")[0];
  const part = page.url().split("part=")[1];
  const run = name => !part || part === name;
  const assert = (ok, label) => { if (!ok) throw new Error(label + " / " + tab.url()); };
  const by = selector => tab.locator(selector);
  const button = name => tab.getByRole("button", { name, exact: true });
  const nav = tab.getByRole("navigation", { name: "工作台模块" });
  const link = name => nav.getByRole("link", { name, exact: true });
  const logs = () => tab.evaluate(() => window.visits.splice(0));
  const settled = () => tab.evaluate(() => Promise.allSettled(document.getAnimations()
    .filter(a => a.id.startsWith("nodo-")).map(a => a.finished)).then(() => true));
  const screenshot = async name => {
    await settled();
    await tab.screenshot({ path: "motion-" + name + ".jpg", quality: 90 });
  };
  const visit = async query => {
    await tab.goto(base + "?" + query);
    await nav.waitFor();
  };
  const shortcut = async name => {
    if (!await by("#home-workbench").isVisible()) await link("工作台").click();
    await by("#home-quote-tools").getByRole("link", { name, exact: true }).click();
  };
  const open = async (parent, child) => {
    const rail = nav.getByRole("button", { name: parent, exact: true });
    if (await rail.getAttribute("aria-expanded") !== "true") await rail.click();
    await link(child).click();
    assert(await link(child).getAttribute("aria-current") === "page", "选中" + child);
  };
  const expect = async (name, duration, target = "") => {
    const entries = await logs();
    assert(entries.some(e => e.name === name && e.ms === duration && (!target || target === e.target)),
      "应出现 " + name + " " + duration + "ms " + target + " / " + JSON.stringify(entries));
    return entries;
  };
  tab.on("pageerror", error => errors.push(error.message));
  tab.on("request", req => { if (req.method() !== "GET") writes.push(req.method()); });
  try {
    // Observe real animations without substituting them or changing their clock.
    await tab.addInitScript(() => {
      window.visits = [];
      window.stopped = 0;
      const native = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        const a = native.call(this, frames, options);
        if (a.id.startsWith("nodo-")) {
          window.visits.push({ name: a.id.slice(5), target: this.id || this.className || this.tagName,
            ms: a.effect.getTiming().duration, delay: a.effect.getTiming().delay, y: frames[0].translate });
          a.addEventListener("cancel", () => { window.stopped++; });
        }
        return a;
      };
    });
    if (run("menu")) {
      await visit("view=dashboard");
      const welcome = await expect("welcome", 200, "home-workbench-todos");
      assert(new Set(welcome.map(a => a.delay)).size === 4, "工作台四组依次进入");
      checks.push("首页首次分组");
      await shortcut("销售报价");
      await by("#sales-rows tr").first().waitFor();
      await expect("page", 200, "sales-workbench");
      await by("#quote-grid-next").click();
      await expect("change", 120, "sales-rows");
      await by("#sales-search").pressSequentially("abc");
      assert(!(await logs()).length, "输入不重播");
      await by("#sales-search").fill("");
      await link("工作台").click();
      await expect("page", 200, "home-workbench");
      await link("工作台").click();
      assert(!(await logs()).length, "重复点击不重播");
      checks.push("报价快捷入口、翻页、搜索和重复点击");
      await by("#home-quote-tools").getByRole("link", { name: "全部订单", exact: true }).click();
      await expect("page", 200, "project-workbench");
      await link("工作台").click();
      await by("#home-pipeline").getByRole("tab", { name: "订单流转", exact: true }).click();
      await by("#home-order-slot #project-rows").waitFor();
      await screenshot("menu");
      await open("价格库", "自制件库");
      await expect("page", 200, "price-library");
      await open("价格库", "采购件库");
      assert(!(await logs()).some(a => a.target === "price-library"), "保留价格库自身过渡");
      assert(!await nav.locator('[data-workspace-view="buy"],a[href*="role=buy"]').count(), "销售导航无采购视图");
      checks.push("跨模块、二级视图和价格库不叠加动效");
      await link("工作台").click();
      await expect("page", 200, "home-workbench");
      await by("#home-workbench-todos").waitFor();
      checks.push("返回首页及待办定位");
    }
    if (run("orders")) {
      await visit("scope=all");
      const rows = by("#project-rows tr[data-project]");
      await rows.nth(29).waitFor();
      await logs();
      const quick = async text => {
        await by("#order-ledger-tools").getByRole("button", { name: "筛选" }).click();
        await by(".ol-panel").getByRole("button", { name: new RegExp("^" + text) }).click();
        await by(".ol-panel").getByRole("button", { name: "应用筛选" }).click();
      };
      await quick("待我处理");
      await expect("change", 100, "project-rows");
      await quick("全部");
      await rows.first().locator(".ol-preview").click();
      await by(".ol-drawer").waitFor();
      await logs();
      await tab.keyboard.press("ArrowDown");
      await by(".ol-drawer").getByText("PO-2612-117", { exact: true }).waitFor();
      await expect("change", 150, "ol-drawer-content");
      await tab.keyboard.press("Escape");
      await rows.nth(1).locator(".ol-preview:focus").waitFor();
      checks.push("筛选和快览切单、Esc 原位回焦");
      const row = rows.nth(19);
      await row.scrollIntoViewIfNeeded();
      const top = () => by("#table-scroll").evaluate(el => el.scrollTop);
      const previous = await top();
      await row.locator("a").click();
      await expect("detail", 220, "order-record");
      await tab.getByRole("tab", { name: "产品明细", exact: true }).click();
      await expect("change", 150, "detail-body");
      await screenshot("detail");
      await button("下一张").click();
      await expect("change", 150, "detail-body");
      await by("#order-record-list").click();
      await row.locator("a:focus").waitFor();
      const back = await expect("return", 180, "project-workbench");
      assert(back.some(a => a.name === "return-row" && a.ms === 600), "订单返回高亮");
      assert(previous > 0 && previous === await top(), "订单滚动位置");
      checks.push("详情前进、标签、下一张、面包屑返回、原行定位");
      await shortcut("合同管理");
      await by("#contract-record-bar").waitFor();
      await tab.waitForURL(url => url.searchParams.has("contract"));
      assert(!await by("#order-business").isVisible(), "合同管理直接进入详情");
      assert(!await by("#business-record-summary").isVisible(), "合同详情只显示面包屑和操作栏");
      const firstContract = await by("#business-record-code").innerText();
      await button("下一张合同").click();
      assert(await by("#business-record-code").innerText() !== firstContract, "合同翻页更新详情");
      await button("合同列表").click();
      await by("#document-picker").getByText(firstContract, { exact: true }).click();
      assert(await by("#business-record-code").innerText() === firstContract, "合同下拉可切回原单");
      assert(await button("更新合同").locator("svg").isVisible(), "合同更新使用图标");
      await by("#business-record-back").click();
      await by("#home-quote-tools").waitFor();
      await tab.goBack();
      await by("#contract-record-bar").waitFor();
      assert(await by("#business-record-code").innerText() === firstContract, "浏览器返回保留合同");
      await shortcut("开票管理");
      await expect("page", 200, "order-business");
      await shortcut("客诉处理");
      await expect("page", 200, "order-business");
      await link("数据报表").click();
      await expect("change", 150, "order-sales-report");
      checks.push("合同直达、翻页、下拉切换及返回工作台");
    }
    if (run("records")) {
      await visit("role=sales&view=customers");
      const table = by(".customer-table");
      const client = table.locator("[data-customer]").nth(22);
      await client.waitFor();
      await table.locator("thead button").first().click();
      const sortState = () => table.locator("th[aria-sort=descending]").count();
      assert(await sortState(), "客户倒序");
      await client.scrollIntoViewIfNeeded();
      const id = await client.getAttribute("data-customer");
      const position = () => table.evaluate(el => el.scrollTop);
      const before = await position();
      await logs();
      await client.click();
      await by(".customer-profile").waitFor();
      await expect("detail", 220, "customer-directory");
      await by("#customer-directory .sales-record-path a").click();
      await table.locator('[data-customer="' + id + '"]:focus').waitFor();
      const back = await expect("return", 180, "customer-directory");
      assert(back.some(a => a.name === "return-row"), "客户回焦高亮");
      assert(await sortState() && before > 0 && Math.abs(await position() - before) < 2, "客户目录滚动和排序 " + before + " → " + await position());
      checks.push("客户目录排序、详情、返回定位和焦点");
      let releaseQuote;
      const delay = new Promise(resolve => { releaseQuote = resolve; });
      let reads = 0;
      await tab.route("**/api/workspace/quote-ledger/quote-*", async route => {
        if (++reads === 2) await delay;
        const id = route.request().url().split("/").pop().split("?")[0];
        return route.fulfill({ json: { id, code: "S83190", stage: "selection", state: "active",
          customer: "榕影机柜", subject: "控制柜", ownerId: "lin", owner: "林予安" } });
      });
      await shortcut("销售报价");
      await by("#sales-rows .queue-row-trigger").first().click();
      const drawer = by("[data-ledger-drawer]");
      await drawer.waitFor();
      const style = await drawer.evaluate(el => getComputedStyle(el).transitionProperty);
      assert(style.includes("translate"), "原生抽屉动效");
      const busy = drawer.locator('.quote-ledger-dialog-body[aria-busy="true"]');
      await busy.waitFor({ state: "detached" });
      await logs();
      await button("下一条报价").click();
      await busy.waitFor();
      assert(!(await logs()).length, "切单时不对旧报价播放动画");
      releaseQuote();
      await busy.waitFor({ state: "detached" });
      await expect("change", 150, "quote-ledger-dialog-body");
      await tab.keyboard.press("Escape");
      await by("[data-ledger-drawer][open]").waitFor({ state: "detached" });
      await by("#sales-rows .queue-row-trigger:focus").waitFor();
      checks.push("报价详情切换及关闭");
      const line = { lineId: "l0", name: "双门控制柜", specification: "AE-202", quantity: 12, unit: "台",
        unitPriceCents: 189000, amountCents: 2268000, drawing: "", revision: "V2", fileId: null };
      const version = { id: "v0", quoteId: "q0", version: "V2", number: 2, code: "S83048",
        owner: "销售主管", ownerId: "sales-supervisor", customer: "榕影机柜", subject: "光伏并网改造",
        approvedAt: "2026-12-12T01:00:00Z", approvedBy: "经办人", firstLine: line, lines: [line],
        amountCents: 2268000, lineCount: 1, followups: [], material: "", process: "", validUntil: null };
      await tab.route("**/api/quote-flow/versions", route => route.fulfill({ json: [version] }));
      await tab.route("**/api/quote-flow/versions/v0", route => route.fulfill({ json: version }));
      await visit("scope=all");
      const row = by("#project-rows tr[data-project]").first();
      await row.waitFor();
      await row.locator("a").click();
      await by("#order-record").waitFor();
      await tab.getByRole("tab", { name: "产品明细", exact: true }).click();
      const quote = by("#detail-body a").first();
      await quote.waitFor();
      await logs();
      await quote.click();
      await by("#sales-record").waitFor();
      await expect("detail", 220, "sales-record");
      await by("#sales-record").getByText("双门控制柜", { exact: true }).first().waitFor();
      await by("#sales-record-back").click();
      await by('#order-record #tab-products[aria-selected="true"]').waitFor();
      await expect("return", 180, "order-record");
      await by('#detail-body a:focus').waitFor();
      checks.push("订单进入相关报价原单再返回原产品标签");
    }
    if (run("access")) {
      await visit("scope=all");
      await by("#project-rows .project-trigger").first().waitFor();
      await settled();
      await logs();
      const interrupted = await tab.evaluate(async () => {
        const menu = document.querySelector("#workspace-navigation");
        const items = [...menu.querySelectorAll('a[data-workspace-view="dashboard"], a[data-workspace-view="reports"]')];
        for (let i = 0; i < 8; i++) items[(i + 1) % 2].click();
        const live = () => document.getAnimations().filter(a => a.id.startsWith("nodo-"));
        const during = live().map(a => a.id);
        await Promise.allSettled(live().map(a => a.finished));
        return { during, stopped: window.stopped, after: live().length };
      });
      assert(interrupted.during.filter(id => id === "nodo-page").length === 1 &&
        interrupted.stopped >= 7 && !interrupted.after, "快速切换 " + JSON.stringify(interrupted));
      assert(await link("工作台").getAttribute("aria-current") === "page", "末次选择生效");
      checks.push("连续 8 次切换取消旧动画、末次生效");
      await tab.emulateMedia({ reducedMotion: "reduce" });
      await logs();
      await link("数据报表").click();
      await link("工作台").click();
      const origin = by("#project-rows .project-trigger").first();
      await origin.press("Enter");
      await by("#order-record").waitFor();
      await tab.goBack();
      await by("#project-rows .project-trigger:focus").waitFor();
      assert(!(await logs()).length, "减少动效不播放新增动画");
      checks.push("运行中开启减少动效及键盘返回");
      await tab.emulateMedia({ reducedMotion: "no-preference", colorScheme: "dark" });
      await tab.setViewportSize({ width: 740, height: 820 });
      await button("展开侧栏").click();
      await link("数据报表").click();
      await button("展开侧栏").waitFor();
      await expect("page", 200, "order-sales-report");
      await settled();
      assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "窄屏无横向溢出");
      checks.push("窄屏菜单关闭与内容切换");
      await tab.setViewportSize({ width: 1366, height: 820 });
      await tab.emulateMedia({ colorScheme: "light" });
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      await tab.route("**/api/contracts", async route => { await gate; await route.continue(); });
      await shortcut("合同管理");
      await by('#order-business-table[aria-busy="true"] .business-empty').waitFor();
      await settled();
      await tab.evaluate(() => new Promise(resolve => setTimeout(resolve, 230)));
      await logs();
      release();
      await by("#order-business-table tr[data-business-id]").first().waitFor();
      await expect("change", 150, "TBODY");
      assert(!await by('#order-business-table[aria-busy]').count(), "加载状态解除");
      checks.push("慢请求仅在加载完成时渐显合同表格");
    }
    if (run("other")) {
      await visit("workspace=engineering&clerk=1");
      await by("#engineering-tasks").getByText("暂无待接收任务").waitFor();
      await expect("page", 200, "engineering-workspace");
      await button("处理中").click();
      await expect("change", 100, "TBODY");
      await button("办理记录").click();
      await expect("change", 100, "TBODY");
      await button("返回待办").click();
      await nav.getByText("3D 模型配置", { exact: true }).first().click();
      await tab.getByRole("heading", { name: "工程配置", exact: true }).waitFor();
      await expect("page", 200, "engineering-workspace");
      await open("价格库", "自制件库");
      await expect("page", 200, "price-library");
      await tab.goBack();
      await by("#engineering-workspace").waitFor();
      await expect("page", 200, "engineering-workspace");
      checks.push("技术待办、办理记录、模型配置与价格库");
      await tab.goto(base.split("/project-workbench")[0] + "/costing");
      await by(".cost-content").waitFor();
      await expect("page", 200, "costing");
      await tab.goto(base.split("/project-workbench")[0] + "/costing?view=prices");
      await by("#costing .price-library").waitFor();
      await expect("page", 200, "costing");
      checks.push("核算收件与价格库独立页面");
    }
    if (run("forms")) {
      const origin = base.split("/project-workbench")[0];
      for (const path of ["/login", "/account/password"]) {
        await tab.goto(origin + path);
        const name = await by("main").evaluate(node => getComputedStyle(node).animationName);
        assert(name === "nodo-form-enter", "表单进入 " + path);
      }
      await tab.emulateMedia({ reducedMotion: "reduce" });
      assert(await by("main").evaluate(node => getComputedStyle(node).animationName === "none"), "表单减少动效");
      await tab.emulateMedia({ reducedMotion: "no-preference" });
      checks.push("登录与改密表单只读进入、减少动效");
      // Mock the entire identity endpoint locally. No account change or request reaches the server.
      await tab.addInitScript(() => {
        const fetch = window.fetch;
        window.fetch = (input, init) => {
          if (!String(input).endsWith("/api/workspace/preview-accounts")) return fetch(input, init);
          const account = { id: "another", name: "销售三", number: "005", role: "sales", direct: true };
          if (init?.method !== "POST") return Promise.resolve(Response.json({ accounts: [account] }));
          sessionStorage.setItem("nodo.preview.return.another", location.href + "#home-workbench-todos");
          window.addEventListener("pagehide", () => sessionStorage.setItem("motion-mask",
            getComputedStyle(document.body).display), { once: true });
          return Promise.resolve(Response.json(account));
        };
      });
      await visit("view=dashboard&accounts=1");
      await tab.getByRole("group", { name: "待办分类" }).getByRole("button", { name: /待审批/ }).click();
      await expect("change", 100);
      checks.push("待办分类局部更新");
      await button("账号菜单，销售主管").click();
      await tab.getByText("切换账号", { exact: true }).click();
      await by(".preview-account-option").filter({ hasText: "销售三" }).click();
      await tab.waitForURL("**#home-workbench-todos");
      await by("#home-todo-title").waitFor();
      assert(await tab.evaluate(() => sessionStorage.getItem("motion-mask") === "none" &&
        getComputedStyle(document.body).display !== "none"), "换号前隐藏旧内容，锚点变化也重新加载");
      checks.push("模拟切换身份，阻止上一账号页面残留");
    }
    if (run("theme")) {
      await tab.addInitScript(() => localStorage.setItem("brand-nodo.theme.sales-supervisor", "dark"));
      await visit("scope=all");
      await by("#project-rows tr[data-project]").nth(15).waitFor();
      await link("工作台").click();
      assert(await by("html").getAttribute("data-theme") === "dark", "应用深色主题");
      await shortcut("全部订单");
      await by("#project-rows tr[data-project]").nth(2).locator(".project-trigger").click();
      await by("#order-record-list").click();
      await by("#project-rows .project-trigger:focus").waitFor();
      assert((await logs()).some(a => a.name === "return-row"), "深色返回高亮");
      await screenshot("dark");
      await tab.setViewportSize({ width: 740, height: 820 });
      await button("展开侧栏").click();
      await link("工作台").click();
      await button("展开侧栏").waitFor();
      await screenshot("narrow");
      checks.push("深色列表、返回定位与窄屏显示");
    }
    assert(!errors.length && !writes.length, JSON.stringify({ errors, writes }));
    return { checks, errors, writes };
  } catch (error) {
    await tab.screenshot({ path: "motion-issue.jpg", quality: 85 });
    throw new Error(error.message + " / " + JSON.stringify({ errors, writes }));
  } finally {
    await ctx.close();
  }
}
