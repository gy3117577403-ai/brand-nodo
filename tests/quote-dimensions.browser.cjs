// Run with --dimensions, a private local NODO_DRAWING_FOLDER and NODO_DIMENSION_REGIONS.
// Rectangles are fractions of the upright page. No customer names or drawings are committed.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.NODO_PLAYWRIGHT || "playwright");
const {NODO_DRAWING_FOLDER: folder,NODO_DIMENSION_REGIONS: positions,NODO_FIXTURE_URL: origin,
  NODO_FIXTURE_PASSWORD: password,NODO_SHOTS: shots} = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && password && folder && positions, "Use an isolated fixture and local rectangles");

async function run() {
  const regions=JSON.parse(await fs.readFile(positions,"utf8"));
  assert(regions.length && regions[0].expected.length===3);
  if(shots) {
    assert(path.relative(path.resolve(__dirname,".."),path.resolve(shots)).startsWith(".."+path.sep));
    await fs.mkdir(shots,{recursive:true});
  }
  const browser=await chromium.launch({headless:true,executablePath:process.env.NODO_BROWSER||undefined});
  const ctx=await browser.newContext({locale:"zh-CN",viewport:{width:1536,height:970}});
  const page=await ctx.newPage();
  const errors=[];
  page.on("pageerror",err=>errors.push(err.message));
  const other=[];
  page.on("request",request=>{if(/^https?:/.test(request.url())&&new URL(request.url()).origin!==origin) other.push(new URL(request.url()).origin);});
  page.setDefaultTimeout(8000);
  const buttons=(name,inScope=page)=>inScope.getByRole("button",{name,exact:true});
  const field=name=>page.locator('.sel-specs [data-spec="'+name+'"] input:visible');
  const scan=buttons("框选识别");
  const view=page.locator("#sales-record .sel-viewer");
  const frame=view.locator(".draft-pdf-frame");
  const area=frame.locator(".dimension-box");
  const card=n=>page.locator('#sales-record button[data-product-key]').nth(n-1);
  const shot=async name=>{if(shots)await page.screenshot({path:path.join(shots,"size-"+name+".png")});};
  const values=()=>Promise.all(["width","height","depth"].map(name=>field(name).inputValue()));
  const ready=async(n=1)=>{
    await frame.locator('.page[data-loaded="true"][data-page-number="'+n+'"] canvas:visible').first().waitFor();
    await frame.and(page.locator('[data-placed="true"]')).waitFor();
    await frame.locator(".drawing-notes-layer:visible").waitFor();
  };
  const hoverViewer=async()=>{
    const r=await frame.boundingBox();
    await page.mouse.move(r.x+r.width*.6,Math.min(page.viewportSize().height-30,Math.max(180,r.y+r.height*.55)));
  };
  const usingD=async()=>{
    await hoverViewer();
    if (await page.locator("input:focus").count()) await page.locator("input:focus").blur();
    await page.keyboard.press("d");await area.waitFor();
  };
  const transform=async(name,vertical,z=100)=>{
    await hoverViewer();
    const target=buttons(name,frame);
    await target.waitFor();
    const pt=await target.boundingBox();
    await page.mouse.click(pt.x+pt.width/2,pt.y+pt.height/2);
    await page.waitForFunction(({vertical,z})=>{
      const viewer=document.querySelector(".sel-viewer .draft-pdf-frame");
      const sheet=viewer?.querySelector(".pdfViewer .page");
      const percent=viewer?.querySelector('[data-key="percent"]')?.textContent;
      return sheet && (sheet.clientWidth<sheet.clientHeight)===vertical &&
        (z===100 ? parseInt(percent,10)===100 : parseInt(percent,10)>100);
    },{vertical,z});
    await ready();
    await frame.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  };
  const drag=async(box,reverse=false,picture=false)=>{
    await area.waitFor();
    const r=await area.boundingBox();
    const pos=(x,y)=>[r.x+x*r.width,r.y+y*r.height];
    const a=pos(box.x,box.y),b=pos(box.x+box.width,box.y+box.height);
    const start=reverse?b:a;
    assert(await area.evaluate((el,p)=>el.contains(document.elementFromPoint(...p)),start),
      "The first corner must be on the visible drawing " + JSON.stringify({r,start,frame:await frame.boundingBox()}));
    await page.mouse.move(...(reverse?b:a));
    await page.mouse.down(); await page.mouse.move(...(reverse?a:b),{steps:10});
    if(picture)await shot("rectangle");
    await page.mouse.up();
  };
  async function outcome() {
    const dialog=page.getByRole("dialog",{name:/^(确认替换尺寸|选择一组尺寸|核对识别结果)$/});
    await Promise.race([area.waitFor({state:"hidden"}),dialog.waitFor(),
      frame.getByText(/未读到|识别失败/).waitFor()]);
    return await dialog.isVisible() ? "confirm" : await area.isVisible() ? "empty" : "auto";
  }
  const layout=async()=>Promise.all([".sel-product-rail",".sel-viewer",".sel-form-pane"].map(
    selector=>page.locator(selector).evaluate(el=>{ const r=el.getBoundingClientRect(); return [r.x,r.y,r.width,r.height]; })));
  const dimensions=async (reg,index) => {
    await card(reg.file).click();
    if(reg.page===2) {await ready();await hoverViewer();await buttons("下一页",frame).click();}
    await ready(reg.page);
    if(!await field("kind").inputValue()) {
      await field("kind").fill("AE");
      await page.getByRole("option",{name:/^AE$/}).click();
    }
    await scan.waitFor();
    await view.evaluate(el=>el.scrollIntoView({block:"start",behavior:"instant"}));
    assert.equal(await page.locator(".sel-dimensions .sel-field-tools").count(),0);
    assert.equal(await page.locator('.sel-specs svg.lucide-crosshair, .sel-specs [aria-label^="标记"]').count(),0);
    assert.equal(await page.locator(".sel-specs .dimension-scan").count(),1);
    const before=await values();
    const box=await layout();
    if(index%2) await usingD(); else await scan.click();
    await drag(reg,!!(index%2),!index);
    const result=await outcome();
    const actual=await values();
    console.log("Drawing",reg.file,"page",reg.page,result,actual.join("x"),reg.expected.length?"triplet":"no triplet");
    if(reg.expected.length) {
      assert.equal(result,"auto");
      assert.deepEqual(actual,reg.expected);
      assert.deepEqual(await layout(),box,"No shift while showing recognition");
      await buttons("查看尺寸依据").waitFor();
      await page.locator('.sel-page[data-backup="saved"]').waitFor();
      assert.equal(await page.locator(".nodo-recovery:visible").count(),0);
      if(!index) {
        await shot("filled");
        await buttons("撤销",page.locator(".quote-feedback")).click();
        assert.deepEqual(await values(),before);
        await usingD(); await drag(reg,true);
        assert.equal(await outcome(),"auto");
        assert.deepEqual(await values(),reg.expected);
      }
    } else {
      assert.equal(result,"empty");
      assert.deepEqual(actual,before);
      await page.keyboard.press("Escape");
      await area.waitFor({state:"hidden"});
    }
    assert.deepEqual(await layout(),box,"No shift in the three panels");
  };
  try {
    const login=await ctx.request.post(origin+"/login",{headers:{Origin:origin},form:{username:"crm-agent",password},maxRedirects:0});
    assert.equal(login.status(),303);
    await page.goto(origin+"/project-workbench.html?role=sales&view=dashboard&newQuote=1");
    const dialog=page.getByRole("dialog",{name:"新建报价",exact:true});
    await dialog.getByRole("option",{name:"云砚成套协作组",exact:true}).click();
    await buttons("创建草稿",dialog).click();
    await page.locator("#sales-record-line").filter({hasText:"待添加产品"}).waitFor();
    const [chooser]=await Promise.all([page.waitForEvent("filechooser"),buttons("上传图纸").click()]);
    await chooser.setFiles(folder);
    await card(Math.max(...regions.map(r=>r.file))).waitFor({timeout:60000});
    await page.locator(".quote-feedback").filter({hasText:/新增/}).waitFor();
    const id=new URL(page.url()).searchParams.get("rid");
    const data=async()=> (await page.request.get(origin+"/api/selection/quotes/"+id)).json();
    const old=await data();
    for(const [index,reg] of regions.entries()) await dimensions(reg,index);
    console.log("PASS actual mouse selection, D shortcut, untouched negatives, undo and no layout shift");
    await card(1).click();await ready();
    const reg=regions[0];
    assert.deepEqual(await values(),reg.expected);
    await field("width").fill("953");
    await field("width").press("d");
    assert.equal(await area.count(),0);
    await field("width").fill("953");
    await scan.click();await drag(reg);
    assert.equal(await outcome(),"confirm");
    await shot("confirm");
    await page.keyboard.press("Escape"); await area.waitFor({state:"hidden"});
    assert.equal(await field("width").inputValue(),"953");
    await scan.click();await drag(reg);
    await buttons("确认替换").click();
    assert.deepEqual(await values(),reg.expected);
    await buttons("查看尺寸依据").click();
    await frame.locator(".sel-pin").waitFor();
    await transform("向左旋转",true);
    await usingD();
    await drag({x:reg.y,y:1-reg.x-reg.width,width:reg.height,height:reg.width});
    const dimensionText=reg.expected.join(" × ");
    const candidate=()=>page.getByRole("group",{name:"候选尺寸"}).getByRole("button",{name:dimensionText});
    await candidate().waitFor();
    await buttons("重新框选").click();
    await buttons("取消框选",frame).click();
    await transform("旋转原图",false);
    await transform("放大",false,101);
    await usingD();await drag({...reg,width:reg.width*.76});await candidate().waitFor();
    await buttons("确认替换").click();
    await transform("适合窗口",false);
    console.log("PASS extra quarter turn, retry, zoomed crop");
    await page.locator('.sel-page[data-backup="saved"]').waitFor();
    await page.reload();await ready();
    assert.deepEqual(await values(),reg.expected);
    await buttons("查看尺寸依据").waitFor();
    await usingD();await card(2).click();await ready();
    assert.equal(await area.count(),0);
    assert.deepEqual(await values(),regions.find(e=>e.file===2).expected);
    await card(1).click();await ready();
    await buttons("全屏阅图",view).click();await buttons("退出全屏").waitFor();
    await usingD();await drag(reg);await buttons("确认替换").waitFor();
    await buttons("确认替换").click();
    await buttons("退出全屏").click();
    await scan.waitFor();
    await page.setViewportSize({width:390,height:844});
    await page.locator(".sel-mobile-nav").waitFor();
    await buttons("逐项选型").click();
    await scan.waitFor();
    await scan.scrollIntoViewIfNeeded();
    assert.equal(await page.locator('.sel-specs svg.lucide-crosshair, .sel-specs [aria-label^="标记"]').count(),0);
    assert(await page.locator(".dimension-heading").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await shot("narrow");
    await scan.click();
    await area.waitFor();
    await frame.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
    await drag(reg);
    await candidate().waitFor();
    await buttons("确认替换").click();
    await scan.waitFor();
    assert.deepEqual(await values(),reg.expected);
    console.log("PASS narrow layout, selection and return to fields");
    assert.deepEqual((await data()).lines,old.lines);
    assert.deepEqual(errors,[]);
    assert.deepEqual(other,[]);
    console.log("PASS replace, cancel, source, reload, switch, full screen, no quote writes or external requests");
  } catch(err) {
    console.log("page errors",errors.slice(0,4));
    await shot("failure");
    throw err;
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
