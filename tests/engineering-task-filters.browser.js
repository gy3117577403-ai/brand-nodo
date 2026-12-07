// Use a fresh engineering_recent_resources_fixture.py database on two engineering preview ports.
async page => {
  const start = new URL(page.url());
  const peerPort = Number(start.searchParams.get("peerPort"));
  const assert = (passed, message) => { if (!passed) throw new Error(message); };
  assert(start.hostname === "127.0.0.1" && start.searchParams.get("taskFilterFixture") === "1" &&
    Number.isInteger(peerPort) && peerPort > 1024 && peerPort !== Number(start.port), "必须使用专用的双账号验收预览");

  const peerOrigin = "http://127.0.0.1:" + peerPort;
  const context = await page.context().browser().newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
  const live = await context.newPage();
  live.setDefaultTimeout(7000);
  const exact = name => ({ name, exact: true });
  const queue = live.getByRole("region", exact("技术待办"));
  const search = queue.getByRole("searchbox", exact("搜索技术待办"));
  const clear = queue.getByRole("button", exact("清空搜索"));
  const assignee = queue.getByRole("combobox", exact("经办人"));
  const drawer = live.locator("#engineering-task-detail[data-state='open']");
  const row = task => queue.locator(`.eng-task-row[data-task-key="${task.id}"]`);
  const waitForCount = count => live.waitForFunction(expected =>
    document.querySelectorAll("#engineering-tasks .eng-task-row").length === expected, count);
  const reference = task => `${task.quoteCode} · ${task.drawingRevision} · 明细 ${String(task.lineNumber).padStart(2, "0")}`;
  const errors = [];
  live.on("pageerror", error => errors.push(error.message));

  try {
    const requestQueue = async origin => (await live.request.get(origin + "/api/engineering")).json();
    const initial = await requestQueue(start.origin);
    const peerInitial = await requestQueue(peerOrigin);
    const pending = initial.tasks.filter(task => task.state === "pending");
    const [first, second] = pending.filter(task => task.quoteCode === "S00050").sort((a, b) => a.lineNumber - b.lineNumber);
    assert(initial.member === "周临" && peerInitial.member === "许棠" &&
      initial.tasks.every(task => task.state !== "working") && pending.length === 3 && first?.lineNumber === 1 &&
      second?.lineNumber === 2 && first.drawingRevision !== second.drawingRevision &&
      peerInitial.tasks.some(task => task.id === second.id && task.state === "pending"), "必须使用全新的同单两条明细验收库");

    await live.goto(start.origin + "/project-workbench.html?view=dashboard");
    await waitForCount(3);
    const searchWidth = (await search.boundingBox()).width;
    await search.fill(" ｓ０００５０ ");
    await waitForCount(2);
    assert(await row(first).isVisible() && await row(second).isVisible() &&
      Math.abs((await search.boundingBox()).width - searchWidth) < 1, "同单两条独立命中，清空按钮不挤压输入区");
    await search.fill(first.quoteCode + " " + second.drawingRevision);
    await row(second).waitFor();
    await waitForCount(1);
    await search.fill(first.quoteCode + " " + first.customer + " " + first.name);
    await row(first).waitFor();
    await waitForCount(1);
    await search.fill("S00050");
    await row(second).click();
    await drawer.getByText(reference(second), exact(reference(second))).waitFor();
    await drawer.getByRole("button", exact("关闭任务详情")).click();
    await drawer.waitFor({ state: "hidden" });
    await live.waitForFunction(id => document.activeElement?.dataset.taskKey === id, second.id);
    assert(await search.inputValue() === "S00050" && await row(first).isVisible() && await row(second).isVisible(),
      "关闭后恢复原行焦点和搜索词");
    await search.fill("无匹配的型号");
    await queue.getByText("没有符合条件的任务", exact("没有符合条件的任务")).waitFor();
    await clear.click();
    await waitForCount(3);
    assert(await search.inputValue() === "" && await search.evaluate(input => input === document.activeElement), "清空按钮返回输入框");
    await search.fill("S00050");
    await search.press("Escape");
    await waitForCount(3);
    assert(await search.inputValue() === "", "原版搜索支持 Esc 清空");

    for (const [origin, task] of [[start.origin, first], [peerOrigin, second]]) {
      const result = await live.request.post(`${origin}/api/engineering/${task.id}/claim`, {
        headers: { "X-NODO-Request": "engineering", "Origin": origin }, data: { version: task.version },
      });
      assert(result.ok(), "隔离预览中的两位经办人可分别接单");
    }
    await queue.getByRole("button", exact("刷新技术待办")).click();
    await waitForCount(1);
    const selectStatus = name => queue.getByRole("button", exact(name)).click();
    await selectStatus("处理中");
    await waitForCount(2);
    const ownerCell = task => row(task).locator("xpath=ancestor::tr").locator(".eng-task-state small");
    assert(await ownerCell(first).textContent() === "我" && await ownerCell(second).textContent() === "许棠", "经办人取自现有接口");
    await search.fill("S00050");
    const toolbarHeight = (await queue.locator(".eng-queue-heading").boundingBox()).height;
    const selectHeight = (await assignee.boundingBox()).height;
    await assignee.click();
    const listbox = live.getByRole("listbox");
    await listbox.getByRole("option", exact("只看我的")).waitFor();
    const menuStyle = await listbox.evaluate(menu => getComputedStyle(menu).backgroundColor);
    assert(Math.abs(toolbarHeight - 56) <= 1 && Math.abs(selectHeight - 32) <= 1 && menuStyle === "rgb(255, 255, 255)",
      "桌面工具栏仍为 56px，32px 下拉以独立白底显示");
    await live.waitForFunction(() => {
      const button = document.querySelector('.engineering-task-filter [data-value="working"]');
      const selection = button?.querySelector('span[aria-hidden="true"]');
      if (!button || !selection) return false;
      const center = element => { const bounds = element.getBoundingClientRect(); return bounds.x + bounds.width / 2; };
      return Math.abs(center(button) - center(selection)) < 1;
    });
    await live.screenshot({ path: "output/playwright/engineering-task-filters.png", animations: "disabled" });
    await live.keyboard.press("Escape");
    await listbox.waitFor({ state: "hidden" });
    assert(await row(second).isVisible() && await assignee.evaluate(button => button === document.activeElement), "Esc 关闭下拉并返回焦点");
    await assignee.press("Enter");
    await listbox.waitFor();
    await live.keyboard.press("ArrowDown");
    await listbox.getByRole("option", exact("只看我的")).and(live.locator(":focus")).waitFor();
    await live.keyboard.press("Enter");
    await listbox.waitFor({ state: "hidden" });
    await waitForCount(1);
    await row(first).waitFor();
    assert(await row(first).isVisible() && !await row(second).count(), "键盘选中只看我的后只剩本人任务");
    await row(first).press("Enter");
    await drawer.getByText(reference(first), exact(reference(first))).waitFor();
    assert(await drawer.getByRole("button", exact("下一条")).isDisabled(), "下一条遵循筛选后的结果");
    await live.keyboard.press("Escape");
    await drawer.waitFor({ state: "hidden" });
    await live.waitForFunction(id => document.activeElement?.dataset.taskKey === id, first.id);
    assert(await search.inputValue() === "S00050" && !await row(second).count(), "关闭后同时保留搜索和经办人筛选");

    await search.fill(second.name);
    await queue.getByText("没有符合条件的任务", exact("没有符合条件的任务")).waitFor();
    await assignee.click();
    await listbox.getByRole("option", exact("全部经办人")).click();
    await row(second).waitFor();
    await waitForCount(1);
    await clear.click();
    await assignee.click();
    await listbox.getByRole("option", exact("只看我的")).click();
    await selectStatus("待接收");
    await row(pending.find(task => task.quoteCode !== "S00050")).waitFor();
    assert(await assignee.count() === 0, "待接收保留共享队列");
    await selectStatus("待补资料");
    assert(await assignee.count() === 0, "待补资料不出现经办人筛选");
    await selectStatus("处理中");
    await row(first).waitFor();
    assert(!await row(second).count(), "回到处理中保留个人筛选");

    const toolsGroup = queue.getByRole("group", exact("技术待办筛选"));
    await live.setViewportSize({ width: 900, height: 780 });
    const mediumTools = await toolsGroup.boundingBox();
    const art = await queue.locator(".eng-card-art").boundingBox();
    assert(art && art.y + art.height < mediumTools.y &&
      mediumTools.x + mediumTools.width <= (await queue.boundingBox()).x + (await queue.boundingBox()).width,
      "900 px 下控件换行，线稿留在标题行");
    await live.setViewportSize({ width: 390, height: 780 });
    const tools = await toolsGroup.boundingBox();
    const card = await queue.boundingBox();
    const selectBounds = await assignee.boundingBox();
    assert(tools.x >= card.x && tools.x + tools.width <= card.x + card.width &&
      (await search.boundingBox()).width > 80 && selectBounds.x + selectBounds.width <= card.x + card.width, "390 px 下筛选控件完整落在卡片内");
    await live.evaluate(() => workbenchAppearance.select("dark"));
    await assignee.click();
    await listbox.getByRole("option", exact("只看我的")).waitFor();
    assert(await listbox.evaluate(menu => getComputedStyle(menu).backgroundColor) !== menuStyle, "下拉跟随深色主题");
    assert(errors.length === 0, errors.join("\n"));
    return [
      "同单两条明细、单号全角与大小写、型号客户组合、图版搜索、无命中、清空与 Esc",
      "两位经办人、键盘和鼠标切换、搜索与经办人取交集、待接收共享和待补资料",
      "关闭详情恢复原行和两项筛选、上一条下一条按筛选结果",
      "桌面单行和 390px 换行、下拉浮层浅色和深色主题",
    ];
  } finally {
    await context.close();
  }
}
