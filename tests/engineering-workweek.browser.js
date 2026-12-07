// Use engineering_homepage_fixture.py --ready on fresh engineering and sales ports.
async page => {
  const start = new URL(page.url());
  const salesPort = Number(start.searchParams.get("salesPort"));
  const salesOrigin = "http://127.0.0.1:" + salesPort;
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  assert(start.hostname === "127.0.0.1" && start.searchParams.get("engineeringWorkweekFixture") === "1" &&
    salesPort > 1024 && salesPort !== Number(start.port), "必须使用独立的交期与补件验收库");
  const context = await page.context().browser().newContext({
    viewport: { width: 1440, height: 950 }, locale: "zh-CN", timezoneId: "Asia/Shanghai",
  });
  const live = await context.newPage();
  live.setDefaultTimeout(7500);
  const errors = [];
  live.on("pageerror", error => errors.push(error.message));
  const exact = name => ({ name, exact: true });
  const api = start.origin + "/api/engineering";
  const headers = origin => ({ Origin: origin, "X-NODO-Request": "engineering" });
  const focused = locator => locator.evaluate(button => button === document.activeElement);
  const week = live.getByRole("region", exact("未来 7 天核对交期"));
  const tracking = live.getByRole("region", exact("补件追踪"));
  const queue = live.getByRole("region", exact("技术待办"));
  const drawer = live.getByRole("dialog", exact("任务详情"));
  const activeDay = week.locator('[role="tabpanel"][data-state="active"]');
  const refresh = () => queue.getByRole("button", exact("刷新技术待办")).click();
  let stage = "读取验收任务";
  try {
    const response = await live.request.get(api);
    assert(response.ok(), "技术队列可读取");
    const { tasks } = await response.json();
    const first = tasks.find(task => task.quoteCode === "S00048" && task.lineNumber === 1);
    const second = tasks.find(task => task.quoteCode === "S00048" && task.lineNumber === 2);
    const a4 = first?.supplements.find(file => file.name.includes("A4"));
    assert(first?.state === "pending" && first.resubmitted && first.drawingRevision === "B1" &&
      !first.returnPoint && second?.state === "pending" && first.due < second.due && a4, "验收应从全新 B1、A1 两条明细开始");
    await live.goto(start.origin + "/project-workbench.html?view=dashboard");
    const dayTab = date => week.locator('[role="tab"][data-value="' + date + '"]');

    stage = "七天连续、日期计数与键盘/鼠标筛选";
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date());
    const days = Array.from({ length: 7 }, (_, step) =>
      new Date(Date.parse(today) + step * 86_400_000).toISOString().slice(0, 10));
    await dayTab(first.due).getByText("1 项", { exact: true }).waitFor();
    await dayTab(second.due).getByText("1 项", { exact: true }).waitFor();
    assert((await week.getByRole("tab").evaluateAll(tabs => tabs.map(tab => tab.dataset.value))).join() === days.join(),
      "上海时间从今天起只显示连续七天");
    await dayTab(first.due).click();
    const cabinet = activeDay.getByRole("button", { name: /AE-202.*S00048.*B1.*明细 01/ });
    await cabinet.waitFor();
    await dayTab(first.due).press("ArrowRight");
    await activeDay.getByRole("status").getByText(/没有.*核对任务/).waitFor();
    assert(await dayTab(days[days.indexOf(first.due) + 1]).getAttribute("aria-selected") === "true", "方向键切换日期并显示空状态");
    await dayTab(second.due).click();
    const panel = activeDay.getByRole("button", { name: /端子安装板.*S00048.*A1.*明细 02/ });
    await panel.waitFor();
    assert(await activeDay.getByRole("button").count() === 1, "只显示当日到期的明细");

    stage = "两种入口打开相同的任务抽屉并回位";
    const search = queue.getByRole("searchbox");
    await search.fill("AE-202");
    await panel.click();
    await drawer.getByText("S00048 · A1 · 明细 02", { exact: true }).waitFor();
    await drawer.getByRole("button", exact("关闭任务详情")).click();
    await drawer.waitFor({ state: "hidden" });
    assert(await focused(panel) && await search.inputValue() === "AE-202" &&
      await dayTab(second.due).getAttribute("aria-selected") === "true", "从交期返回保留原日期及待办搜索");
    const repliedRecord = tracking.getByRole("button", { name: /S00048 · B1 · 明细 01.*待复核/ });
    await repliedRecord.waitFor();
    const trackOpen = tracking.getByRole("button", exact("打开明细"));
    await trackOpen.click();
    await drawer.getByText("S00048 · B1 · 明细 01", { exact: true }).waitFor();
    await drawer.getByRole("button", exact("关闭任务详情")).press("Escape");
    await drawer.waitFor({ state: "hidden" });
    assert(await focused(trackOpen), "从补件明细返回原入口");
    await search.clear();
    await dayTab(first.due).click();

    stage = "真实退回、折叠切换及同一份 A4 的标注定位";
    const endpoint = api + "/" + first.id;
    const claimed = await live.request.post(endpoint + "/claim", {
      headers: headers(start.origin), data: { version: first.version },
    });
    assert(claimed.ok(), "验收任务接单成功");
    const claim = await claimed.json();
    const point = { file: a4.id, page: 1, x: .3525, y: .6455 };
    const note = "补充右门 A4 安装孔至折边的定位尺寸。";
    const returned = await live.request.post(endpoint + "/return", {
      headers: headers(start.origin), data: { version: claim.version, reason: "details", note, point },
    });
    assert(returned.ok(), "A4 标注及退回说明实际保存");
    const returnedTask = await returned.json();
    await refresh();
    const record = tracking.getByRole("button", { name: /AE-202.*待销售补资料/ });
    await record.waitFor();
    assert(await tracking.getByText("1 待补", { exact: true }).isVisible(), "追踪计数随真实退回刷新");
    await record.press("Enter");
    assert(await record.getAttribute("aria-expanded") === "false", "任务可用键盘收起");
    await record.press("Space");
    const locate = tracking.getByRole("button", exact("定位图纸标注"));
    await locate.hover();
    await week.getByRole("heading", exact("未来 7 天核对交期")).click();
    const cards = live.locator(".eng-workweek");
    await live.waitForFunction(() => {
      const tab = document.querySelector('.eng-workweek-days [aria-selected="true"]');
      const highlight = tab?.querySelector(':scope > [aria-hidden="true"]');
      return tab && highlight &&
        Math.abs(tab.getBoundingClientRect().left - highlight.getBoundingClientRect().left) < 1;
    });
    const requirement = tracking.locator(".eng-supplement-message");
    const steps = tracking.getByRole("list", exact("补件进度"));
    const activeStep = steps.locator('[aria-current="step"]');
    assert(await requirement.innerText() === note && await record.evaluate(button => {
      const title = getComputedStyle(button.querySelector(".eng-supplement-identity strong"));
      const reference = getComputedStyle(button.querySelector(".eng-supplement-reference"));
      return parseFloat(title.fontSize) > parseFloat(reference.fontSize) && Number(title.fontWeight) >= 600;
    }) && await activeStep.innerText() === "销售补件", "退回时销售补件为当前节点，显示实际目标");
    assert(await steps.locator('[data-state="upcoming"]').count() === 2 &&
      await tracking.locator("time").count() === 1 &&
      await tracking.getByText("销售 · " + first.salesperson, { exact: true }).isVisible(), "未来节点未点亮，待补任务展示一次时间和销售负责人");
    await live.screenshot({ path: "output/playwright/engineering-workweek.png", animations: "disabled" });
    await tracking.screenshot({ path: "output/playwright/engineering-supplement-waiting.png", animations: "disabled" });
    await locate.click();
    const drawing = live.getByRole("dialog", exact("AE-202 双门控制柜 · B1"));
    const paper = drawing.locator(".sel-paper:not([hidden])");
    const canvas = paper.locator("canvas");
    await canvas.waitFor();
    const pin = paper.locator(".sel-pin");
    const xy = await pin.evaluate(el => [parseFloat(el.style.left), parseFloat(el.style.top)]);
    assert(await canvas.getAttribute("aria-label") === a4.name + " 第 1 页" &&
      Math.abs(xy[0] - returnedTask.returnPoint.x * 100) < .01 &&
      Math.abs(xy[1] - returnedTask.returnPoint.y * 100) < .01, "打开的是实际保存的同一份 A4、同页与同坐标");
    await live.screenshot({ path: "output/playwright/engineering-workweek-point.png", animations: "disabled" });
    await live.keyboard.press("Escape");
    await drawing.waitFor({ state: "hidden" });
    await live.waitForFunction(() => document.activeElement?.textContent?.trim() === "定位图纸标注");

    stage = "销售重提和技术接单推动同一条任务进度";
    const fileResponse = await live.request.get(endpoint + "/files/" + a4.id);
    assert(fileResponse.ok(), "验收原补件可下载");
    const responseNote = "已补齐 A4 孔位到折边尺寸。";
    const resubmit = await live.request.post(salesOrigin + "/api/engineering/" + first.id + "/supplement", {
      headers: headers(salesOrigin), multipart: {
        quote: JSON.stringify({ version: returnedTask.version, note: responseNote, files: [{ part: "f0", name: a4.name }] }),
        f0: { name: a4.name, mimeType: "application/pdf", buffer: await fileResponse.body() },
      },
    });
    assert(resubmit.ok(), "销售在原单成功重提");
    await refresh();
    await repliedRecord.waitFor();
    assert(await tracking.getByText("1 已补回", { exact: true }).isVisible() &&
      await activeStep.innerText() === "技术复核" &&
      (await steps.locator('[data-state="complete"]').innerText()).includes("销售补件") &&
      await requirement.innerText() === first.request &&
      await tracking.getByText(responseNote, { exact: true }).isVisible() && await locate.isVisible(),
      "重提后销售节点打勾，技术节点启用，展示核对目标、补件说明和原标注");
    const afterReply = (await (await live.request.get(api)).json()).tasks.find(task => task.id === first.id);
    const startReview = await live.request.post(endpoint + "/claim", {
      headers: headers(start.origin), data: { version: afterReply.version },
    });
    assert(startReview.ok(), "接收重提资料后开始复核");
    await refresh();
    await tracking.getByRole("button", { name: /AE-202.*复核中/ }).waitFor();
    assert(await activeStep.innerText() === "技术复核" &&
      await tracking.getByText("技术 · 周临", { exact: true }).isVisible(), "接单更新复核状态和经办人");
    await tracking.screenshot({ path: "output/playwright/engineering-supplement-review.png", animations: "disabled" });

    stage = "两栏、窄屏和日期收口";
    const wideLayout = await cards.evaluate(el => [...el.children].map(card => ({
      x: card.getBoundingClientRect().x, y: card.getBoundingClientRect().y,
    })));
    assert(wideLayout[0].y === wideLayout[1].y && wideLayout[0].x < wideLayout[1].x, "桌面两个模块顶端对齐");
    await live.setViewportSize({ width: 428, height: 860 });
    const narrowLayout = await cards.evaluate(el => [...el.children].map(card => ({
      x: card.getBoundingClientRect().x, y: card.getBoundingClientRect().y,
    })));
    assert(narrowLayout[0].x === narrowLayout[1].x && narrowLayout[0].y < narrowLayout[1].y &&
      await week.getByRole("tablist").evaluate(el => el.scrollWidth <= el.clientWidth + 1), "窄屏卡片上下排列，七格保持完整");
    await live.route("**/api/engineering", async route => {
      if (route.request().method() !== "GET") return route.continue();
      const queueResponse = await route.fetch();
      const queueData = await queueResponse.json();
      const fixtures = [
        { ...first, id: "outside-week", name: "下周任务", due: new Date(Date.parse(today) + 7 * 86_400_000).toISOString().slice(0, 10), events: [] },
        { ...second, id: "undated", name: "未定交期", due: "", events: [] },
        { ...afterReply, id: "closed", name: "已完成核对", state: "done" },
      ];
      await route.fulfill({ response: queueResponse, json: { ...queueData, tasks: fixtures } });
    });
    await live.reload();
    await dayTab(today).getByText("—", { exact: true }).waitFor();
    await activeDay.getByRole("status").getByText(/没有.*核对任务/).waitFor();
    assert(await week.getByRole("tab").count() === 7 && await activeDay.getByRole("button").count() === 0 &&
      await tracking.getByRole("status").getByText("暂无待补资料或复核的记录").isVisible(), "范围外、无交期和已完结任务不会被计入");
    assert(errors.length === 0, errors.join("\n"));
    return { checks: [
      "按上海日期显示连续七天，支持点选、方向键、真实计数和空状态",
      "S00048 两条明细独立，返回恢复焦点、日期和待办筛选",
      "真实退回后正确渲染 A4，文件、页码和坐标一致",
      "退回、重提和接单推动任务进度，显示阶段目标及原标注",
      "桌面两栏、窄屏完整七格与日期边界",
    ] };
  } catch (error) {
    throw new Error(stage + " · " + error.message, { cause: error });
  } finally {
    await context.close();
  }
}
