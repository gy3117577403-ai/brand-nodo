// nodo · Only runs on the loopback disposable database from messages_fixture.py.
async page=>{
  const {origin,searchParams}=new URL(page.url());
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)||/:6110[123]$/.test(origin)||
     (await(await page.request.get(origin+"/messages-fixture")).json()).fixture!=="messages")throw Error("仅能在虚构消息库运行");
  const results=[],errors=[],part=searchParams.get("part");
  const run=k=>!part||part.split(",").includes(k);
  const ok=(v,m)=>{if(!v)throw Error(m);results.push(m)};
  const btn=(p,name)=>p.getByRole("button",{name,exact:true});
  const room=(p,text)=>p.locator(".mc-conversation").filter({has:p.locator("strong").filter({hasText:text})}).first();
  const open=async(p,text)=>{
    await room(p,text).click();
    await p.locator(".mc-room-name").filter({hasText:text}).waitFor();
  };
  const frame=p=>p.locator(".mc-shell");
  const modal=p=>p.locator(".mc-modal").last();
  const gone=loc=>loc.waitFor({state:"hidden"});
  const ready=p=>room(p,"公司公告").waitFor();
  const go=async(p,start="/start")=>{await p.goto(origin+start);await ready(p)};
  const close=async p=>{await btn(p,"关闭消息").click();await gone(frame(p))};
  const field=p=>p.getByLabel("消息内容",{exact:true});
  const body=(p,text)=>p.locator(".mc-body").filter({hasText:text}).last();
  const send=async(p,s)=>{
    await field(p).fill(s);await field(p).press("Enter");
    await body(p,s).waitFor();
  };
  const shot=async(name,p=page)=>{
    await p.mouse.move(0,0);await p.waitForTimeout(300);
    await p.screenshot({path:"messages-"+name+".jpg",quality:94,animations:"disabled"});
  };
  const watch=p=>{p.setDefaultTimeout(5400);p.on("pageerror",e=>errors.push(e.message))};
  const fits=async(p,label)=>{
    await p.locator(".mc-shell").evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))));
    ok(await p.locator(".mc-shell,.mc-side,.mc-main,.mc-compose,.mc-modal,.mc-stream").evaluateAll(els=>
    els.every(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth+1)),label)};
  const choose=(p,name)=>modal(p).locator(".mc-row").filter({hasText:name}).first().click();
  const fresh=String(Date.now()).slice(-6);
  const another=async(start)=>{
    const ctx=await page.context().browser().newContext({viewport:{width:1320,height:874}});
    const other=await ctx.newPage();watch(other);await go(other,start);
    return other;
  };
  watch(page);
  await page.setViewportSize({width:1440,height:946});
  await go(page);
  if(part==="operator"){
    await go(page,"/start-tech");
    await open(page,"订单 · PO-");
    await page.locator(".mc-source").click();
    const queue=page.locator(".fo-assignment[open]");
    await queue.waitFor();
    ok(page.url().includes("view=order-delivery")&&!page.url().includes("project="),"销售兼岗只打开交付管理任务");
    await queue.locator("[data-chat-kind=exception]").click();
    await modal(page).getByText("沈砚秋").waitFor();
    ok(!errors.length,"可从获派任务发起异常讨论");
    return results;
  }
  if(run("home")){
    await fits(page,"桌面布局");
    await shot("home");
    await open(page,"订单 · PO-");
    await body(page,"核对好后").waitFor();
    await gone(room(page,"订单 · PO-").locator("b"));
    ok((await page.locator(".mc-source").innerText()).includes("PO-2612-048"),"业务卡片及已读");
    await shot("order");
    const downloaded=page.waitForEvent("download");
    await page.locator(".mc-file").first().click();
    ok((await downloaded).suggestedFilename().endsWith(".txt"),"文件下载");
    await btn(page,"会话详情").click();
    await btn(page,"共享文件").click();
    await page.locator(".mc-result").first().click();
    await page.locator(".mc-stream [data-lit]").waitFor();
    ok(await page.locator(".mc-stream [data-lit] .mc-file").count()===1,"共享文件定位");
    await page.locator(".mc-quote").filter({hasText:"开孔位置不变"}).first().click();
    await page.locator("[data-lit] .mc-body").filter({hasText:"开孔位置不变"}).waitFor();
    await page.locator(".mc-side .mc-filter input").fill("门板变更");
    await page.locator(".mc-side .mc-result").first().click();
    await page.locator(".mc-stream [data-lit] .mc-file").waitFor();
    ok(true,"引用及全局搜索定位");
    await btn(page.locator(".mc-shell"),"业务讨论").first().click();
    await modal(page).locator(".mc-picker .mc-row").nth(3).waitFor();
    await shot("project");
    await btn(modal(page),"报价").click();
    await choose(page,"S00048");
    await modal(page).getByText("林映川").waitFor();
    ok(!await modal(page).getByText("卢南禾").count(),"报价成员过滤");
    await page.keyboard.press("Escape");await gone(modal(page));
    ok(await frame(page).isVisible(),"Esc 只关闭最上层");
    await close(page);
    await page.locator("[data-message-toggle]").click();await ready(page);
    ok(await page.locator(".mc-source").count()===1,"侧栏再次打开保留会话");
  }
  if(run("direct")){
    await open(page,"卢南禾");
    await field(page).fill("临时记录");
    await field(page).press("Shift+Enter");
    await field(page).pressSequentially("B2");
    await open(page,"销售与技术协作");
    ok(await field(page).inputValue()==="","草稿隔离");
    await open(page,"卢南禾");
    ok(await field(page).inputValue()==="临时记录\nB2","换行并保留草稿");
    await field(page).fill("");
    const tech=await another("/start-tech");
    try{
      await open(tech,"沈砚秋");
      const phrase="交付清单 "+fresh;
      await send(page,phrase);
      await body(tech,phrase).waitFor();
      await body(tech,phrase).locator("../..").locator("..").getByRole("button").click();
      await tech.locator(".mc-reference").waitFor();
      await send(tech,"已核对 "+fresh);
      await body(page,"已核对 "+fresh).waitFor();
      ok((await page.locator(".mc-quote").last().innerText()).includes(phrase),"双端实时私聊及引用");
      await btn(page,"提及成员").click();
      await page.locator(".mc-suggest").getByText("卢南禾").click();
      await field(page).pressSequentially("B2-"+fresh);
      await btn(page,"发送").click();
      await body(tech,"B2-"+fresh).locator("mark").waitFor();
      ok(true,"提及成员自动提醒");
      await btn(page,"会话详情").click();
      for(const name of ["置顶会话","消息免打扰"]){
        const toggle=page.getByRole("switch",{name});
        if(await toggle.getAttribute("aria-checked")==="false")await toggle.click();
      }
      await page.locator('.mc-details [aria-checked="true"]').nth(1).waitFor();
      ok((await room(page,"卢南禾").locator("svg").count())>=2,"置顶及免打扰");
      await btn(page,"收起详情").click();
      await page.getByLabel("选择附件").setInputFiles({name:"drawings.exe",mimeType:"application/octet-stream",buffer:Buffer.from("x")});
      await page.locator(".mc-error").waitFor();
      const jpg=await page.locator(".mc-room-name").screenshot({type:"jpeg"});
      await page.getByLabel("选择图片").setInputFiles({name:"门板.jpg",mimeType:"image/jpeg",buffer:jpg});
      await page.locator(".mc-pending img").waitFor();
      await btn(page,"发送").click();
      await tech.locator(".mc-image img").last().click();
      await tech.locator(".mc-viewer img").waitFor();
      ok(await tech.locator(".mc-viewer img").evaluate(i=>i.naturalWidth>0),"无效附件拦截、缩略图及原图");
    }finally{await tech.context().close()}
  }
  if(run("group")){
    const name="交付协调 "+fresh;
    await btn(page,"新建会话").click();await btn(modal(page),"群聊").click();
    await page.getByLabel("群名称",{exact:true}).fill(name);
    await choose(page,"卢南禾");
    await choose(page,"林映川");
    await btn(modal(page),"创建群聊").click();
    await page.locator(".mc-room-name").filter({hasText:name}).waitFor();
    await send(page,"按最新清单复核");
    await btn(page,"会话详情").click();
    await btn(page,"管理").click();
    await page.getByLabel("群名称",{exact:true}).fill("交付计划 "+fresh);
    await choose(page,"林映川");
    await btn(page,"保存修改").click();
    await page.locator(".mc-room-name").filter({hasText:"交付计划 "+fresh}).waitFor();
    ok((await page.locator(".mc-room-name").innerText()).includes("2 位成员"),"建群、改名及移除成员");
    await btn(page,"会话详情").click();await btn(page,"退出群聊").click();await btn(page,"确认退出").click();
    await gone(room(page,"交付计划 "+fresh));
    ok(true,"群主退出");
  }
  if(run("notice")){
    await open(page,"公司公告");
    ok(await page.locator(".mc-readonly").isVisible()&&!await page.locator(".mc-compose").count(),"销售公告只读");
    const outside=await another("/start-outside");
    try{
      await open(outside,"公司公告");
      ok(await outside.locator(".mc-conversation").count()===1&&!await outside.locator(".mc-side .mc-row").count(),"跨组不可见其他会话和联系人");
      for(const start of ["/start-lead","/start-admin"]){
        await go(page,start);await open(page,"公司公告");
        const text="请核对最新交付日期 "+start.slice(7)+fresh;
        await page.getByLabel("公告内容").fill(text);
        await btn(page,"发布公告").click();
        await btn(page,"返回编辑").click();
        ok(await page.getByLabel("公告内容").inputValue()===text,"取消发布保留内容");
        await btn(page,"发布公告").click();await btn(page,"确认发布").click();
        await body(outside,text).waitFor();
        ok(true,start+" 全员公告");
      }
    }finally{await outside.context().close()}
    await go(page);
  }
  if(run("narrow")){
    await close(page);
    await page.locator(".workspace-account-trigger").first().click();
    await page.getByRole("menuitemradio",{name:"深色"}).click();
    await page.waitForFunction(()=>document.documentElement.dataset.theme==="dark");
    await page.keyboard.press("Escape");
    await page.locator("[data-message-toggle]").click();
    await open(page,"订单 · PO-");
    await body(page,"核对好后").waitFor();
    await btn(page,"会话详情").click();
    ok(await frame(page).evaluate(el=>getComputedStyle(el).colorScheme==="dark"),"弹窗跟随深色主题");
    await fits(page,"深色会话及详情");
    await shot("dark");
    await btn(page,"收起详情").click();
    await page.setViewportSize({width:390,height:844});
    await fits(page,"窄屏订单讨论");
    await shot("mobile");
    await btn(page,"返回会话列表").click();
    await btn(page,"建群").click();await fits(page,"窄屏建群");
    await page.setViewportSize({width:320,height:650});
    await btn(modal(page),"业务讨论").click();
    await fits(page,"小屏业务选择");
    await page.keyboard.press("Escape");
    await open(page,"订单 · PO-");
    await fits(page,"小屏订单");
    await page.setViewportSize({width:1440,height:946});
    await close(page);
    await page.locator(".workspace-account-trigger").first().click();
    await page.getByRole("menuitemradio",{name:"浅色"}).click();
    await page.keyboard.press("Escape");
    await go(page);
  }
  for(const [code,label,name] of [["order","订单","卢南禾"],["quote","报价","林映川"],
      ["handoff","技术交接","卢南禾"],["exception","生产异常","卢南禾"]]){
    if(!run(code))continue;
    await btn(page.locator(".mc-shell"),"业务讨论").first().click();
    await btn(modal(page),label).click();
    await choose(page,label+" · ");
    await choose(page,name);
    await btn(modal(page),"发起讨论").click();
    await page.locator(".mc-source").filter({hasText:"查看"+label}).waitFor();
    await page.locator(".mc-source").click();
    const entry=page.locator('[data-chat-kind="'+code+'"]:visible').first();
    await entry.waitFor();
    ok(true,label+"原单入口");
    await entry.click();
    if(code==="order"){
      await modal(page).getByText("选择讨论组").waitFor();
      ok(await modal(page).locator(".mc-row").count()===2,"同单多群须选择成员");
      await modal(page).getByText("卢南禾",{exact:true}).click();
    }
    await page.locator(".mc-source").filter({hasText:"查看"+label}).waitFor();
    ok(true,label+"回到讨论");
  }
  if(run("reviewer")){
    await go(page,"/start-lead");
    await open(page,"报价 · ");
    await page.locator(".mc-source").click();
    const entry=page.locator("[data-ledger-drawer][open] [data-chat-kind=quote]");
    await entry.waitFor();
    await entry.click();
    await page.locator(".mc-source").filter({hasText:"查看报价"}).waitFor();
    ok(!await page.locator("[data-ledger-drawer][open]").count(),"主管从报价抽屉返回讨论");
  }
  if(run("tech")){
    await go(page,"/start-tech");
    for(const [label,code] of [["技术交接","handoff"],["生产异常","exception"]]){
      await open(page,label+" · ");
      await page.locator(".mc-source").click();
      const row=page.locator('[data-chat-kind="'+code+'"]').first();
      await row.waitFor();
      ok(true,"技术岗定位"+label);
      await row.click();
      await page.locator(".mc-source").filter({hasText:"查看"+label}).waitFor();
      ok(true,"技术岗返回"+label+"讨论");
    }
  }
  ok(!errors.length,"无页面脚本异常 "+errors.join(" "));
  return {passed:results.length,results};
}
