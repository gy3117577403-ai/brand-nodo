// Only run on the disposable staff_accounts_fixture.py. Never visit a real personnel store.
async page=>{
  const url=new URL(page.url()),o=url.origin;
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(o)||o.endsWith(":61101")||
      (await (await page.request.get(o+"/staff-fixture")).json()).fixture!=="staff-accounts")
    throw Error("需要独立的虚构账号准备库");
  const section=url.hash.slice(1),run=key=>!section||section.split(",").includes(key);
  const checks=[],errors=[],writes=[];
  page.setDefaultTimeout(4000);
  page.on("pageerror",err=>errors.push(err.message));
  page.on("request",r=>{
    if(r.method()==="POST")writes.push(r.url().endsWith("/staff-directory/manage")?r.postDataJSON().action:r.url());
  });
  const root=page.locator("#staff-directory"),d=root.locator(".mg-dialog[open]");
  const rows=root.locator(".aa-page tbody tr");
  const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
  const btn=(name,scope=root)=>scope.getByRole("button",{name,exact:true});
  const click=(label,scope=root)=>btn(label,scope).first().click();
  const tab=name=>d.getByRole("tab",{name,exact:true});
  const query=root.getByRole("searchbox",{name:"搜索姓名、工号、岗位或角色"});
  const filter=(key,label)=>root.locator(`select[data-aa-filter="${key}"]`).selectOption({label});
  const has=async (label,scope=root)=>{await scope.getByText(label,{exact:false}).first().waitFor();checks.push(label);};
  const close=async()=>{await page.keyboard.press("Escape");await d.waitFor({state:"hidden"});};
  const safe=async label=>{
    const issues=await root.evaluate(el=>[el,...el.querySelectorAll(".aa-page,.ac-grid,.mg-formbody,.mg-dialog[open],#aa-panel,.aa-surface,.aa-tools,.ac-foot")].filter(x=>x.scrollWidth>x.clientWidth+1).map(x=>[x.className,x.scrollWidth,x.clientWidth]));
    check(!issues.length,label+JSON.stringify(issues));
  };
  const resize=(width,height)=>page.setViewportSize({width,height});
  const shot=async name=>{
    await root.locator(".mg-toast").waitFor({state:"hidden",timeout:5000});
    await page.mouse.move(1,1);
    await page.screenshot({path:"staff-account-"+name+".jpg",quality:93,animations:"disabled"});
  };
  const save=async text=>{
    const wait=page.waitForResponse(r=>r.url().endsWith("/staff-directory/manage")&&r.request().method()==="POST"&&r.request().postDataJSON().action==="accountDraft");
    await click(text,d);
    const res=await wait;if(!res.ok())throw Error((await res.json()).error);
    await d.waitFor({state:"hidden"});checks.push(text);
  };
  const go=async()=>{
    await page.goto(o+"/project-workbench.html?view=staff&tab=accounts");
    await query.waitFor();
  };
  await resize(1440,908);
  await page.goto(o+"/start");
  await go();
  if(run("list")){
    await has("已开通 0");
    check(await page.title()==="账号管理 · NODO","管理页标题");
    check(await rows.count()===20,"初始每页 20 份");
    await safe("宽屏布局");
    await shot("list");
    await click("待激活 0");
    await has("暂无待激活的个人账号");
    await click("清除筛选");
    await click("暂不办理 1");
    check(await rows.count()===1&&await btn("开通预演").count()===0,"停用档案不能预演");
    await click("全部员工 48");
    await filter("role","建议 · 技术设计人员");
    check(await rows.count()>0&&await rows.first().getByText("建议 · 技术设计人员").count()===1,"单独筛选未采纳建议");
    await click("重置");
    await filter("dept","运营中心 / 图纸中心");
    await filter("job","电气设计");await filter("role","技术设计人员");
    check(await rows.count()===2,"部门包含子级并组合筛选岗位角色");
    await query.fill("Ａ-104");
    check(await rows.count()===1,"工号归一化");
    await rows.first().getByRole("checkbox").check();
    await has("已选 1 份");
    await query.fill("");
    check(await btn("批量检查").isDisabled(),"搜索清空选择");
    await click("重置");
    await root.locator("[data-aa-all]").check();
    await click("下一页");await rows.first().getByRole("checkbox").check();
    await has("已选 21 份");
    await click("选择全部 48 份");await has("已选 48 份");
    await click("取消选择");
    await root.locator("[name=aaSize]").selectOption("50");
    check(await rows.count()===48,"每页人数切换");
    await root.getByRole("button",{name:/^工号待处理 /}).click();
    check(await root.locator('[data-aa-filter=flag]').inputValue()==="number","工号问题快捷筛选");
    await query.fill("001");
    await click("检查姚初月的开通条件");
    await has("工号已被现有账号占用",d);
    await click("完善",d.locator(".aa-checks li").nth(1));
    check(await d.locator('[name="number"]').evaluate(x=>x===document.activeElement),"直达工号输入");
    await close();
    await click("重置");
  }
  if(run("drawer")){
    await click("查看卢南禾的账号详情");
    await has("已满足 8 / 8 项",d);
    await safe("抽屉布局");await shot("drawer");
    await tab("账号信息").press("ArrowRight");
    await has("兼任岗位共用主档案",d);
    await click("下一位",d);
    check(await tab("岗位与角色").getAttribute("aria-selected")==="true","下一位保留当前页签");
    await page.keyboard.press("ArrowLeft");
    await has("卢南禾",d);
    await tab("权限明细").click();await has("技术交接",d);
    await tab("业务关系").click();await has("图纸设计",d);
    await tab("变更记录").click();await has("确认岗位权限",d);
    await close();
    await click("权限预览");await has("仅预览配置",d);await close();
    await click("查看林栖远的账号详情");await click("核对",d.locator(".aa-checks li").first());
    await has("同名",d);await close();
  }
  if(run("preview")){
    await query.fill("A-111");await click("开通预演");await has("已确认权限",d);
    const sim=d.locator(".aa-surface"),scene=d.locator("[name=aaCase]");
    await click("订单管理",sim);await click("审批",sim);
    await has("审批时的敏感字段",sim);await safe("预演布局");await shot("preview");
    await scene.selectOption("self");await has("不可操作",sim);
    check(!await btn("审批",sim).count(),"本人提交不能审批");
    await scene.selectOption("other");await has("此场景没有可见菜单",d);
    await scene.selectOption("mine");await has("可见菜单",d);
    await click("账号详情",d);await has("开通条件",d);await close();
    await query.fill("电气设计");await rows.last().getByRole("button",{name:"开通预演"}).click();
    await has("建议角色推演",d);await close();
    check(writes.every(x=>x==="accountPreview"),"预演无业务提交");
    await query.fill("");
  }
  if(run("batch")){
    await click("选择全部 48 份");await click("批量检查");
    await has("拟保存 4 份",d);await has("涉及的菜单与数据范围",d);
    await safe("混合批次检查");await shot("batch");
    await d.locator(".aa-range summary").first().click();await has("敏感字段",d);
    await save("保存 4 份准备方案");
    check(await root.evaluate(el=>el.querySelector(".mg-toast").getBoundingClientRect().bottom<
      el.querySelector(".ac-foot").getBoundingClientRect().top),"提示不遮住分页");
    await has("已保存准备 4");await has("已开通 0");
    await page.reload();await has("已保存准备 4");
    await filter("flag","已保存准备");check(await rows.count()===4,"已保存筛选");
    await click("查看卢南禾的账号详情");await click("撤回准备",d);
    await d.locator("[name=reason]").fill("核对调整范围");
    await save("确认撤回");await has("已保存准备 3");
    await click("重置");
  }
  if(run("single")){
    await query.fill("A-109");await click("查看宋映川的账号详情");
    await click("核对准备方案",d);await has("逐人核对依据",d);
    await click("保存准备方案",d);
    check(await d.isVisible()&&await d.locator("input:invalid,select:invalid").count()>0,"逐人准备校验");
    await d.locator("[name=entry]").selectOption("技术工作台");
    await d.locator("[name=reason]").fill("职责和范围已逐人核实");
    await page.keyboard.press("Escape");await has("有尚未保存的修改",d);
    await click("继续编辑",d);await save("保存准备方案");
    await click("查看宋映川的账号详情");await has("技术工作台",d);
    await tab("变更记录").click();await has("职责和范围已逐人核实",d);await close();
    await query.fill("");
  }
  if(run("sizes")){
    await resize(900,860);await safe("平板布局");
    await resize(430,875);await safe("窄窗口列表");
    await filter("state","具备开通条件 7");await shot("small");
    check(await rows.count()===7,"小屏状态筛选");
    await click("查看卢南禾的账号详情");await safe("小屏详情");
    await click("开通预演",d);await has("权限来源",d);await safe("小屏预演");
    await shot("small-preview");await close();
    await click("选择全部 7 份");await click("批量检查");await has("暂不符合",d);await safe("小屏批量检查");await close();
    await resize(360,740);await safe("最窄列表");
    await resize(1440,908);
    await go();
  }
  if(run("privacy")){
    await click("查看卢南禾的账号详情");await click("开通预演",d);await has("权限来源",d);
    await page.evaluate(()=>{
      Object.defineProperty(document,"hidden",{configurable:true,value:true});
      document.dispatchEvent(new Event("visibilitychange"));
    });
    check(!await root.locator("dialog,table").count()&&!(await root.textContent()).includes("卢南禾"),"隐藏后清空");
    check(await page.evaluate(()=>![location.href,JSON.stringify(localStorage),JSON.stringify(sessionStorage)].some(s=>s.includes("卢南禾")||s.includes("A-104"))),"无身份信息持久化");
    await go();await has("已开通 0");
  }
  check(!errors.length,"脚本异常 "+errors.join("，"));
  check(writes.every(x=>["accountCheck","accountPreview","accountDraft"].includes(x)),"无其他接口提交");
  return {count:checks.length,checks,writes};
}
