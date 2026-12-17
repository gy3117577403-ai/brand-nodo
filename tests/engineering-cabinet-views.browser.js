// Run on a disposable loopback CAD workspace, signed in with ?view=models&viewsFixture=1.
// The two projects are created here. Never generate a revision on the project at launch.
async page => {
  const launch = new URL(page.url());
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  assert(launch.hostname === "127.0.0.1" && launch.port !== "61200" && launch.port !== "9082"
    && launch.searchParams.get("viewsFixture") === "1", "仅在独立的 CAD 验收库运行");
  const exact = name => ({ name, exact: true });
  const button = (name, scope = page) => scope.getByRole("button", exact(name));
  const views = page.getByRole("group", exact("工程视图"));
  const view = name => button(name, views);
  const prompt = page.getByRole("dialog", exact("先生成三维"));
  const plate = page.getByRole("region", exact("二维板面画布"));
  const drawing = button("图纸与版本");
  const errors = [], requests = [], results = [];
  const onError = e => errors.push(e.message);
  const onRequest = req => {
    if (req.method() === "POST" && req.url().endsWith("/generate")) requests.push(req.url());
  };
  page.on("pageerror", onError);
  page.on("request", onRequest);
  async function visibleViews() {
    const names = await views.getByRole("button").allTextContents();
    assert(names.join("/") === "三维装配/板面开孔/工程出图/整柜检查", "常驻入口缺失或重复");
    assert(await views.evaluate(el => [...el.children].every(btn => {
      const r = btn.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && btn.scrollWidth <= btn.clientWidth;
    })), "入口超出可见区域或按钮文本被裁切");
  }
  try {
    for (const dual of [false, true]) {
      const model = dual ? "AE-202" : "AE-101";
      const name = "工程视图验收-" + model + "-" + Date.now();
      const target = dual ? "工程出图" : "板面开孔";
      const other = dual ? "板面开孔" : "工程出图";
      const initialCount = requests.length;
      await page.setViewportSize({ width: 1655, height: 881 });
      await button("新建本地").click();
      const form = page.getByRole("dialog", exact("新建本地工程"));
      await form.getByRole("textbox", exact("工程名称")).fill(name);
      await form.getByRole("radio", exact(dual ? model : "左开门")).click();
      if (dual) await form.getByRole("spinbutton", exact("高")).fill("1000");
      await button("创建工程", form).click();
      await page.getByRole("heading", exact(name)).waitFor();
      const id = new URL(page.url()).searchParams.get("cabinetProject");
      assert(id && id !== launch.searchParams.get("cabinetProject"), "未切到新建的样例");
      await page.getByText("待生成", exact("待生成")).waitFor();
      await visibleViews();
      await view(other).press("Enter");
      await prompt.getByText("完成后自动进入" + other, { exact: false }).waitFor();
      await page.keyboard.press("Escape");
      await prompt.waitFor({ state: "hidden" });
      await view("整柜检查").click();
      await button("关闭整柜检查").click();
      await view(target).click();
      await prompt.getByText("完成后自动进入" + target, { exact: false }).waitFor();
      assert(requests.length === initialCount, "选择、取消或检查时不应生成三维");
      const path = launch.origin + "/api/engineering/model-projects/" + id;
      const [response] = await Promise.all([
        page.waitForResponse(res => res.url() === path + "/generate"),
        button("一键生成三维", prompt).click(),
      ]);
      assert(response.ok(), model + " 生成失败 " + response.status());
      if (dual && await view(target).getAttribute("aria-busy") === "true") {
        await view(other).click();
        await view(target).click();
      }
      await (dual ? drawing : plate).waitFor({ timeout: 120000 });
      await visibleViews();
      assert(await view(target).getAttribute("aria-pressed") === "true", "没有进入目标视图");
      await view("整柜检查").click();
      await button("关闭整柜检查").click();
      await (dual ? drawing : plate).waitFor();
      await view(other).click();
      await (dual ? plate : drawing).waitFor();
      await view("三维装配").click();
      await button("查看原模型").click();
      await button("返回装配").waitFor();
      await view("三维装配").click();
      await page.getByRole("region", exact("整柜自动装配")).waitFor();
      for (const width of [1366, 1024, 390]) {
        await page.setViewportSize({ width, height: 820 });
        await visibleViews();
      }
      const saved = await (await page.request.get(path)).json();
      assert(saved.activeRevision === 1 && saved.previews.length === 1 && saved.previews[0].model === model
        && saved.previews[0].state === "ready" && saved.previews[0].meshUrl, "未得到唯一的归档三维");
      assert(requests.length === initialCount + 1 && requests.at(-1) === path + "/generate", "重复生成或生成了其他工程");
      results.push({ model, target, revision: saved.activeRevision });
    }
    assert(!errors.length, errors.join("\n"));
    return { results, requests: requests.length };
  } finally {
    page.off("pageerror", onError);
    page.off("request", onRequest);
  }
}
