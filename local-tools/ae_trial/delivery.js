"use strict";
const $=id=>document.getElementById(id);
const make=(tag,text,cls="")=>{const n=document.createElement(tag);n.textContent=text;n.className=cls;return n};
const button=(label,run,pressed)=>{
  const el=make("button",label);el.onclick=run;
  if(pressed!=null)el.setAttribute("aria-pressed",String(pressed));
  return el;
};
const dims=values=>values.join(" × ");
const hand={L:"左开",R:"右开",D:"双门"};
const kinds=["全部","自制","采购","待核"];
let data,c,page,row,kind,zoom=1;
function panel(detail){
  $("viewer").hidden=detail;$("details").hidden=!detail;
  $("look").setAttribute("aria-pressed",String(!detail));$("all").setAttribute("aria-pressed",String(detail));
  if(!detail)resize();
}
function resize(){
  const box=$("canvas"),img=$("sheet");
  if(!img.naturalHeight||box.clientWidth<80)return;
  const scale=zoom*Math.min((box.clientWidth-36)/img.naturalWidth,(box.clientHeight-36)/img.naturalHeight);
  Object.assign($("paper").style,{width:img.naturalWidth*scale+"px",height:img.naturalHeight*scale+"px"});
  $("fit").textContent=zoom===1?"适应窗口":Math.round(zoom*100)+"%";
}
function draw(key){
  page=c.pages.find(p=>p.key===key)??c.pages[0];zoom=1;
  $("drawing").value=page.key;
  $("sheet").src="data:image/"+(page.photo?"png":"svg+xml")+";base64,"+page.image;
  $("legend").textContent=page.hits.length?"点击序号查看明细":page.note;
  $("canvas").scrollTo(0,0);marks();
}
function marks(){
  const el=$("paper");
  el.querySelectorAll("button,i").forEach(b=>b.remove());
  function point(n,x,y){Object.assign(n.style,{left:x+"%",top:y+"%"});el.append(n)}
  for(const h of page.hits){
    const part=c.rows.find(r=>r.no===h.no);
    const b=button(h.no,()=>{kind="全部";select(part,true)},part===row);
    b.title=h.no+" "+part.name;point(b,h.x,h.y);
    if(part===row)point(make("i",""),h.u,h.v);
  }
}
function select(item,ensure=false){
  row=item;
  $("kind").replaceChildren(...kinds.map(k=>button(k,()=>{kind=k;select(null)},kind===k)));
  function issues(r){return c.issues.filter(i=>i.no===r.no)}
  const rows=c.rows.filter(r=>kind==="全部"||r.kind===kind||(kind==="待核"&&issues(r).length));
  $("rows").replaceChildren(...rows.map(r=>{
    const b=button("",()=>select(row===r?null:r),r===row);
    b.append(make("small",r.no),make("span",r.name.replace("（图纸版）","")),make("span",r.per+" "+r.unit,issues(r).length?"flag":""));
    return b;
  }));
  const box=$("detail");box.hidden=!row;marks();
  if(!row)return;
  box.replaceChildren(make("h3",row.no+" · "+row.name),make("p",[row.code,row.spec,row.mark].filter(Boolean).join(" · "),"sub"));
  const pt=row.points[0];
  if(pt){
    const p=make("p","");
    const show=i=>{const v=row.points[i];p.textContent=[v.side,v.mode,"XYZ  "+v.xyz.join(" / ")+" mm"].filter(Boolean).join(" · ")};
    if(row.points.length>1){
      const choose=document.createElement("select");choose.setAttribute("aria-label","选择实例");
      row.points.forEach((pt,i)=>choose.add(new Option("第 "+(i+1)+" 处　"+pt.side,i)));
      choose.onchange=()=>show(Number(choose.value));box.append(choose);
    }
    show(0);box.append(p);
  }
  for(const i of issues(row))box.append(make("p",i.text,"issue"));
  const docs=make("div","","pills");
  for(const doc of c.pages.filter(p=>row.docs.includes(p.key)))docs.append(button(doc.name,()=>draw(doc.key)));
  box.append(docs);
  if(ensure)$("rows").querySelector("[aria-pressed=true]")?.scrollIntoView({block:"nearest"});
}
function load(key){
  c=data.cases.find(r=>r.key===key)??data.cases[0];row=null;kind="全部";
  $("hands").replaceChildren(...Object.keys(hand).map(h=>button(hand[h],()=>load(h+c.key[1]),c.key[0]===h)));
  $("sizes").replaceChildren(...data.cases.filter(t=>t.key[0]===c.key[0]).map(t=>{
    const b=button(t.key,()=>load(t.key),c===t);b.title=dims(t.size)+" mm";return b;
  }));
  $("size").textContent=c.model+"　"+dims(c.size)+" mm　·　"+c.rev;
  $("drawing").replaceChildren(...c.pages.map(p=>new Option(p.name,p.key)));
  $("drawing").onchange=e=>draw(e.target.value);
  $("downloads").replaceChildren(make("b","导出表格"),...Object.entries(c.books).map(([name,b64])=>{
    const a=make("a",name);a.href="data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,"+b64;
    a.download="AE_"+c.key+"_"+c.rev+"_"+name+".xlsx";return a;
  }));
  panel(false);draw(c.pages[0].key);
  select(c.rows.find(r=>r.name.includes("资料盒")),true);
}
function summary(){
  const el=$("content"),table=make("table","");
  $("stats").replaceChildren(...data.metrics.map(([n,l])=>{const tile=make("div","");tile.append(make("b",n),make("small",l));return tile}));
  el.append(make("p",data.intro,"intro"),make("h2","逐柜结果"),make("p","点击编号切换到该柜图纸。尺寸单位为 mm，螺柱数仅统计安装板，表中待核数按出图复核表计算。","sub"));
  const head=table.createTHead().insertRow();
  ["编号","开门","宽 × 高 × 深","安装板","基点","螺柱","铰链","选料","DWG","DXF","BOM 行","待核"].forEach(t=>head.append(make("th",t)));
  const tbody=table.createTBody();
  data.cases.forEach(t=>{
    const line=tbody.insertRow();line.insertCell().append(button(t.key,()=>{load(t.key);window.scrollTo(0,0)}));
    [hand[t.key[0]],dims(t.size),dims(t.mount),t.anchor,t.studs,t.hinges,t.box+" · "+t.lock,t.dwg,t.dxf,t.rows.length,t.issues.length].forEach(v=>line.insertCell().textContent=v);
  });
  const wrapper=make("div","","overflow");wrapper.append(table);el.append(wrapper);
  for(const [title,...paragraphs] of data.sections){
    el.append(make("h2",title));
    for(const p of paragraphs)el.append(make("p",p));
  }
}
async function start(){
  const bytes=Uint8Array.from(atob("__AE_PAYLOAD__"),c=>c.charCodeAt(0));
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  data=await new Response(stream).json();
  $("all").onclick=()=>panel(true);$("look").onclick=()=>panel(false);
  $("sheet").onload=resize;
  new ResizeObserver(resize).observe($("canvas"));
  $("less").onclick=()=>{zoom=Math.max(.5,zoom-.25);resize()};
  $("more").onclick=()=>{zoom=Math.min(5,zoom+.25);resize()};
  $("fit").onclick=()=>{zoom=1;resize()};
  $("pass").textContent=data.status;$("date").textContent=data.date;$("note").textContent=data.note;
  summary();load(data.default);
  if(location.hash==="#report")panel(true);
}
start().catch(()=>{$("date").textContent="无法读取本机实测记录，请用新版浏览器打开完整报告。"});
