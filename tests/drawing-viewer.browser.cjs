// python -B tests/customer_stage2_fixture.py --viewer
// Point NODO_DRAWING_FOLDER to an optional ten-PDF drawing set. Never upload to a real quote.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");
const { PDFDocument } = require(require.resolve("pdf-lib", {paths:[path.join(__dirname,"../arc-segmented-control")]}));
const { NODO_FIXTURE_URL: origin, NODO_FIXTURE_PASSWORD: password, NODO_DRAWING_FOLDER: folder,
  NODO_SHOTS: shots, NODO_SYNTHETIC_DRAWINGS: synthetic } = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && password && folder);
async function run() {
  if (shots) {
    assert(path.relative(path.resolve(__dirname, ".."), path.resolve(shots)).startsWith(".." + path.sep));
    await fs.mkdir(shots,{recursive:true});
  }
  const browser = await chromium.launch({headless:true, executablePath:process.env.NODO_BROWSER || undefined});
  const context = await browser.newContext({viewport:{width:1380,height:880},locale:"zh-CN",reducedMotion:"no-preference"});
  const page = await context.newPage();
  const errors=[];
  page.on("pageerror",err=>errors.push(err.message));
  page.setDefaultTimeout(8000);
  const viewer=page.locator("#sales-record .sel-viewer");
  const frame=viewer.locator(".draft-pdf-frame");
  const dock=frame.locator(".drawing-dock");
  const sheet=frame.locator(".pdfViewer .page");
  const notes=frame.locator(".drawing-notes-layer");
  const btn=(name,host=viewer)=>host.getByRole("button",{name,exact:true});
  const click=async name=>{await frame.hover({position:{x:25,y:18}});await btn(name).click();};
  const card=i=>page.locator("#sales-record button[data-product-key]").nth(i);
  const shot=async name=>{ if(shots) await page.screenshot({path:path.join(shots,"drawing-"+name+".png")}); };
  const ready=async()=>{await frame.locator('.pdfViewer .page[data-loaded="true"] canvas:visible').first().waitFor();
    await frame.and(page.locator('[data-placed="true"]')).waitFor();await dock.waitFor();};
  const bounds=async locator=>{const box=await locator.boundingBox();assert(box);return box;};
  const ink=async()=>notes.evaluate(el=>{
    const a=el.getContext("2d").getImageData(0,0,el.width,el.height).data;
    let n=0,x=0,y=0;
    for(let j=3;j<a.length;j+=4) if(a[j]>0){n++;x+=((j-3)/4)%el.width;y+=Math.floor((j-3)/4/el.width);}
    return {n,x:n?x/n/el.width:0,y:n?y/n/el.height:0};
  });
  const drag=async (locator, x,y,u,v)=>{
    const r=await bounds(locator);
    await page.mouse.move(r.x+x*r.width,r.y+y*r.height); await page.mouse.down();
    await page.mouse.move(r.x+u*r.width,r.y+v*r.height,{steps:8}); await page.mouse.up();
  };
  const screenshotDelay=async()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const scale=async()=>parseInt(await dock.locator('[data-key="percent"]').innerText(),10);
  const sizes=async()=>{const r=await bounds(sheet), f=await bounds(frame);
    return [r.width,r.height,r.x+r.width/2-f.x-f.width/2,r.y+r.height/2-f.y-f.height/2].map(Math.round);};
  async function login() {
    const r=await context.request.post(origin+"/login",{headers:{Origin:origin},
      form:{username:"crm-agent", password},maxRedirects:0});
    assert.equal(r.status(),303);
  }
  try {
    await login();
    await page.goto(origin+"/project-workbench.html?role=sales&view=dashboard&newQuote=1");
    const dialog=page.getByRole("dialog",{name:"新建报价",exact:true});
    await dialog.getByRole("option",{name:"云砚成套协作组",exact:true}).click();
    await btn("创建草稿",dialog).click();
    await page.locator("#sales-record-line").filter({hasText:"待添加产品"}).waitFor();
    const [chooser]=await Promise.all([page.waitForEvent("filechooser"),btn("上传图纸",page).click()]);
    await chooser.setFiles(folder);
    await card(9).waitFor({timeout:60000});
    await ready();
    const rid=new URL(page.url()).searchParams.get("rid");
    const read=async()=> (await page.request.get(origin+"/api/selection/quotes/"+rid)).json();
    const initial=(await read()).lines;
    assert.equal(initial.length,10);
    await page.mouse.move(4,4);
    await page.waitForFunction(()=>getComputedStyle(document.querySelector(".drawing-dock")).opacity==="0",null,{timeout:5000});
    await shot("rest");
    await frame.hover();
    await page.waitForFunction(()=>getComputedStyle(document.querySelector(".drawing-dock")).opacity==="1");
    const [w,h,dx,dy]=await sizes();
    console.log("Drawing and offsets",w,h,dx,dy);
    assert(Math.abs(dx)<=4 && Math.abs(dy)<=4, "fit must be centered");
    if (synthetic!=="1") {
      assert(w>h,"First local drawing should be upright");
      assert.equal(await frame.locator(".drawing-pages").count(),0);
    }
    await shot("toolbar");
    const grip=dock.getByRole("button",{name:"拖动工具栏"});
    const start=await bounds(grip);
    await page.mouse.move(start.x+6,start.y+13);await page.mouse.down();
    await page.mouse.move(start.x+35,start.y-132,{steps:10});await page.mouse.up();
    assert((await bounds(grip)).y<start.y-90);
    await grip.dblclick();assert(Math.abs((await bounds(grip)).y-start.y)<3);
    await click("向左旋转");
    await screenshotDelay();
    assert((await bounds(sheet)).width<(await bounds(sheet)).height);
    await click("旋转原图");await screenshotDelay();
    await click("放大"); assert((await scale())>100);
    await click("缩小");assert(Math.abs(await scale()-100)<=2);
    await click("适合窗口");
    await click("缩放比例");
    const factor=viewer.getByRole("spinbutton",{name:"输入缩放比例"});
    await factor.fill("178");await factor.press("Enter");
    assert(Math.abs(await scale()-178)<3);
    await drag(frame,.55,.50,.43,.39);
    const custom=await sizes();
    assert(Math.abs(custom[2])>25 || Math.abs(custom[3])>25);
    await click("更多阅图操作"); await btn("设为默认视图").click();
    await click("适合窗口");
    await click("更多阅图操作");await btn("恢复默认视图").click();
    await screenshotDelay();
    const restored=await sizes();
    assert(restored.every((n,i)=>Math.abs(n-custom[i])<=5), "default view "+restored+" "+custom);
    await card(1).click();await ready();
    await card(0).click();await ready();
    assert(Math.abs(await scale()-178)<3);
    console.log("PASS dock fade, movement, rotation, zoom, pan, default and product view");
    await page.reload();await ready();
    assert(Math.abs(await scale()-178)<3);
    const refreshed=await sizes();
    assert(refreshed.every((n,i)=>Math.abs(n-custom[i])<=5),"reload "+refreshed+" "+custom);
    await btn("全屏阅图").click();await btn("退出全屏").waitFor();await screenshotDelay();
    const enlarged=await sizes();
    assert(enlarged.every((n,i)=>Math.abs(n-refreshed[i])<=5),"fullscreen focal point "+enlarged+" "+refreshed);
    await page.keyboard.press("Escape");await btn("退出全屏").waitFor({state:"hidden"});await screenshotDelay();
    const back=await sizes();
    assert(back.every((n,i)=>Math.abs(n-refreshed[i])<=5),"restore focal point "+back+" "+refreshed);
    await frame.click({position:{x:15,y:50}});await page.keyboard.press("f");await screenshotDelay();
    assert.equal(await scale(),100);
    await frame.dblclick(); await screenshotDelay(); assert((await scale())>160);
    await frame.dblclick(); await screenshotDelay();assert.equal(await scale(),100);
    await frame.hover();await page.mouse.wheel(0,-120);
    await page.waitForFunction(()=>parseInt(document.querySelector('.drawing-dock [data-key="percent"]').innerText)>100);
    await click("适合窗口");
    await frame.click({button:"right"});await btn("框选放大").click();
    await frame.locator('[data-tool="zoom"]').waitFor();
    await screenshotDelay();
    const paper=await bounds(sheet), surface=await bounds(notes);
    assert(Object.keys(paper).every(k=>Math.abs(surface[k]-paper[k])<1), "Overlay must follow the page");
    await drag(notes,.25,.32,.7,.6);await screenshotDelay();
    assert((await scale())>150,"Zoom to selection");
    await click("适合窗口");
    await btn("全屏阅图").click();await btn("退出全屏").waitFor();
    await screenshotDelay();
    const full=await bounds(frame);
    assert(full.width>1360 && full.height>870,JSON.stringify(full));
    await shot("focus");
    await page.keyboard.press("Escape");await btn("退出全屏").waitFor({state:"hidden"});
    await click("批注");await shot("pen");
    await btn("蓝色").click();await btn("线宽 4").click();await btn("矩形").click();
    await drag(notes,.12,.24,.42,.52);await screenshotDelay();const before=await ink();
    assert(before.n>40,JSON.stringify(before));
    await click("撤销");assert.equal((await ink()).n,0);
    await click("恢复");assert((await ink()).n>40);
    await click("完成");
    await click("批注");await btn("擦除批注").click();
    const area=await bounds(notes);
    await notes.click({position:{x:area.width*.12,y:area.height*.4}});
    assert.equal((await ink()).n,0);
    await click("撤销");await click("完成");
    await click("旋转原图");await screenshotDelay();
    const turned=await ink();
    assert(Math.abs(1-before.y-turned.x)<.04 && Math.abs(before.x-turned.y)<.04);
    await click("向左旋转");await screenshotDelay();
    await card(1).click(); await ready(); assert.equal((await ink()).n,0);
    await card(0).click(); await ready(); assert((await ink()).n>40);
    for (const name of ["箭头","圆圈","高亮","绘图"]) {
      await click("批注"); await btn(name).click();
      await drag(notes,.45,.6,.67,.46);await click("完成");
    }
    await click("批注"); await btn("添加文字").click();
    await notes.click({position:{x:150,y:130}});
    const entry=page.getByRole("textbox",{name:"批注文字"});
    await entry.fill("复核板厚"); await entry.press("Enter");await click("完成");
    await shot("marked");
    await click("批注");await btn("隐藏批注").click();assert.equal((await ink()).n,0);
    await click("批注");await btn("显示批注").click();assert((await ink()).n>40);
    await page.evaluate(()=>{
      const open=window.open.bind(window);
      window.open=(...args)=>{
        window.open=open;
        const popup=open(...args);
        if (popup) popup.print=()=>{popup.document.body.dataset.printReady="true";};
        return popup;
      };
    });
    await click("更多阅图操作");
    const [print]=await Promise.all([page.waitForEvent("popup"), btn("打印").click()]);
    await print.locator('body[data-print-ready="true"] img').first().waitFor();
    assert(await print.locator('img').first().evaluate(img=>img.naturalWidth>img.naturalHeight));
    await print.close();
    await click("更多阅图操作");await btn("搜索 PDF").click();
    const find=frame.getByLabel("查找图纸文字");
    await find.fill("noSuchEntry1234567");await find.press("Enter");
    await frame.getByText("没有找到匹配文字",{exact:true}).waitFor();
    await btn("关闭图纸面板").click();
    console.log("PASS erasing and undo, print preview prepared (printer stubbed) and PDF search");
    await click("更多阅图操作");
    const [download]=await Promise.all([page.waitForEvent("download"), btn("保存 PDF 副本").click()]);
    assert(download.suggestedFilename().endsWith("-批注.pdf"));
    const changed=await PDFDocument.load(await fs.readFile(await download.path()));
    const pdf=await PDFDocument.load(await (await page.request.get(origin+"/api/selection/files/"+initial[0].files[0].id)).body());
    assert.equal(changed.getPageCount(),pdf.getPageCount());
    assert(changed.getPages()[0].node.Resources().lookup(require(require.resolve("pdf-lib",{paths:[path.join(__dirname,"../arc-segmented-control")]})).PDFName.of("XObject")).keys().length>0);
    await page.reload();await ready();assert((await ink()).n>40);
    await click("批注");await btn("清空本页").click();await btn("确认清除").click();
    assert.equal((await ink()).n,0);
    await page.keyboard.press("Control+z"); await screenshotDelay();assert((await ink()).n>40);
    await page.keyboard.press("Control+y");await screenshotDelay();assert.equal((await ink()).n,0);
    console.log("PASS focus, double click, wheel, area, annotations, undo, redo, rotate, persistence and exported PDF");
    const multipage=synthetic==="1"?1:6;
    await card(multipage).click();await ready();
    await click("下一页");await frame.locator('.page[data-page-number="2"][data-loaded="true"]').waitFor();await ready();
    await click("页码和目录");await frame.locator(".drawing-thumbs button").nth(1).waitFor();
    await shot("pages");await btn("关闭图纸面板").click();
    await card(0).click();await ready();await card(multipage).click();await ready();
    assert.equal(await frame.getByLabel("PDF 页码").inputValue(),"2");
    await page.reload();await ready();assert.equal(await frame.getByLabel("PDF 页码").inputValue(),"2");
    for(const width of [1280,390]) {
      await page.setViewportSize({width,height:820});
      if(width<900) await btn("核对原图",page.locator(".sel-mobile-nav")).click();
      await ready();await frame.scrollIntoViewIfNeeded();await frame.hover();await screenshotDelay();
      assert(await dock.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.querySelector('[role="group"]').scrollWidth<=el.querySelector('[role="group"]').clientWidth+1));
      const tools=await bounds(dock);
      assert(tools.y>=0 && tools.y+tools.height<=820, "Visible controls at "+width+" "+JSON.stringify(tools));
      await shot("layout-"+width);
    }
    assert.deepEqual((await read()).lines,initial);
    assert.deepEqual(errors,[]);
    console.log("PASS multipage switch, refresh, thumbnail list, responsive fit and no quote data changes");
  } catch(err) {
    console.log("page errors",errors.slice(0,4));await shot("failure");throw err;
  } finally {await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
