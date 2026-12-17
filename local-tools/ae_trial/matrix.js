"use strict";
const $=id=>document.getElementById(id);
const elem=(tag,cls="",text)=>{const v=document.createElement(tag);if(cls)v.className=cls;if(text!=null)v.textContent=text;return v};
const line=(cls,...items)=>{const box=elem("div",cls);box.append(...items);return box};
const button=(label,handler,cls="")=>{const b=elem("button",cls,label);b.type="button";b.onclick=handler;return b};
const press=(b,on)=>{b.setAttribute("aria-pressed",String(on));return b};
const fmt=n=>n.toLocaleString("en-US");
const icons={
 all:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
 pass:"M8 12l3 3 5-6M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0",
 move:"M4 6h15m-4-4 4 4-4 4M20 18H5l4-4m-4 4 4 4",
 lamp:"M9 18h6m-5 3h4M9 15c0-3-4-3-4-7a7 7 0 0 1 14 0c0 4-4 4-4 7Z",
 stop:"M7 3h10l4 4v10l-4 4H7l-4-4V7zM8 12h8",
 review:"M12 9v4m0 3v.2M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3Z"
};
function symbol(key){
 const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
 svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");
 const p=document.createElementNS(svg.namespaceURI,"path");p.setAttribute("d",icons[key]);svg.append(p);return svg;
}
async function openMatrix(){
 const raw=Uint8Array.from(atob(payload),c=>c.charCodeAt(0));
 const D=await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
 const {rows,stock,specs,labels,photos,dense,cad,stats:s}=D;
 const headers=["ledger","coverage","cuts","methods"],bases=Object.keys(specs);
 const hand=b=>({L:"左开",R:"右开",D:"双门"})[b[0]];
 const size=b=>{const q=specs[b];return [q.width,q.height,q.depth].join(" × ")};
 const baseName=b=>b+" "+hand(b)+" · "+size(b);
 const part=k=>[stock[k].name,stock[k].specification].filter(Boolean).join(" · ");
 const status=r=>elem("span","tag "+r.status,labels[r.status]);
 const info=(a,b)=>line("",elem("small","",a),elem("strong","",b));
 const section=(title,text)=>{const node=line("section",elem("h3","",title));if(text)node.append(elem("p","",text));return node};
 const fold=(title,strings)=>{const el=elem("details");el.append(elem("summary","",title),...strings.map(t=>elem("p","",t)));return el};
 const keyOf=r=>r.name==="高密度试装"?0:r.alias?1:r.status==="review"?2:r.actions.length?3:4;
 rows.sort((a,b)=>keyOf(a)-keyOf(b)||bases.indexOf(a.base)-bases.indexOf(b.base)||a.id.localeCompare(b.id));
 const records=new Map(rows.map(r=>[r.id,r]));
 const lookup=r=>[r.id,r.alias,r.base,r.name,r.group,r.note,r.tip,r.reason,...r.before,...r.actions,
    ...[...r.targets,...r.aids].map(k=>part(k)+" "+stock[k].code)].filter(Boolean).join(" ").toLowerCase();
 const search=new Map(rows.map(r=>[r.id,lookup(r)]));
 const addOptions=(id,pairs)=>pairs.forEach(([value,name])=>$(id).add(new Option(name,value)));
 addOptions("base",[["","全部柜体"],...bases.map(b=>[b,baseName(b)])]);
 addOptions("group",[["","全部组合"],...["两两组合",...new Set(rows.map(r=>r.group).filter(x=>x!=="两两组合"))].map(n=>[n,n])]);
 addOptions("status",[["","全部结果"],...Object.entries(labels),["constraints","规格与互斥"],["trial","低矮座试装"]]);
 $("stamp").textContent=D.stamp;
 $("subtitle").textContent=bases.length+" 组柜体　·　"+s.tiers+" 条物料记录　·　"+fmt(s.pairs)+" 组两两组合　·　"+s.orders+" 组整柜工况";
 document.querySelector(".local").textContent=location.port?"本机 "+location.port:"离线报告";
 if(location.hostname==="127.0.0.1"||location.hostname==="localhost"){
   $("back").hidden=false;$("back").onclick=()=>location.assign("/project-workbench.html?view=models");
 }
 let sectionId="",filter="",tier="",visible=[],active,page=0,prior=null;
 const count=12;
 const options=[
  ["","全部场景",s.total,"覆盖单门左开、右开及双门","all","#304965"],
  ["direct","原位通过",s.direct,"无需调整位置","pass","#086966"],
  ["moved","避让通过",s.moved,"含 "+s.guide+" 组低矮座试装","move","#6244aa"],
  ["lamp","短灯示意",s.lamp,"原长灯不适用","lamp","#80560b"],
  ["constraints","规格与互斥",s.split+s.exclusive+s.limit,fmt(s.limit)+" 受限 · "+(s.exclusive+s.split)+" 互斥或分选","stop","#516884"],
  ["review","需技术复核",s.review,"扩展轨 · 资料盒 · 门控","review","#a9490e"]
 ];
 function show(id){
  sectionId=id;
  for(const key of headers)$(key).hidden=key!==id;
  for(const b of $("tabs").children)press(b,b.dataset.id===id);
  $("export").lastChild.textContent=id==="ledger"?"导出当前明细":"导出全部明细";
  $("export").disabled=id==="ledger"&&!visible.length;
 }
 for(const [id,label,n] of [["ledger","测试明细",s.total],["coverage","物料覆盖",s.tiers],["cuts","开孔实测",s.dense+s.cad],["methods","结果说明"]]){
  const b=button(label,()=>show(id));b.dataset.id=id;
  if(n)b.append(elem("small","",fmt(n)));$("tabs").append(b);
 }
 function reset(){
  for(const k of ["query","status","group","base"])$(k).value="";
  tier=filter="";prior=null;
 }
 function apply(key="",nav=false){
  reset();show("ledger");
  if(["dense","alias","photos","bars","boxes","controls"].includes(key))filter=key;
  else $("status").value=key;
  refresh();if(nav)$("tabs").scrollIntoView({block:"start"});
 }
 for(const [id,name,n,detail,icon,color] of options){
   const b=button("",()=>apply(id),"stat");b.dataset.id=id;b.style.setProperty("--accent",color);
   b.append(line("numline",elem("span","",name),symbol(icon)),elem("b","",fmt(n)),elem("small","",detail));
   $("stats").append(b);
 }
 const tags=[["dense","高密度整柜"],["review","需复核 "+s.review],["alias","O004 对照"],["trial","低矮座试装"],["photos","有实测图"]];
 const isReview=(r,what)=>r.status==="review"&&(what==="bars"?r.name.includes("扩展轨"):what==="boxes"?r.name.includes("A3")||r.name.includes("A4"):what==="controls"&&!!r.probe);
 function chips(){
  const extra=$("status").value==="review"||["bars","boxes","controls"].includes(filter);
  const buttons=extra?[["review","全部复核"],...["bars","boxes","controls"].map((k,i)=>[k,["内门与轨道","资料盒","内门与门控"][i]+" "+rows.filter(r=>isReview(r,k)).length])]:tags;
  $("shortcuts").replaceChildren();
  if(tier)$("shortcuts").append(button(part(tier)+" ×",()=>{tier="";refresh()},"alert"));
  for(const [key,label] of buttons){
    const on=filter===key||$("status").value===key;
    const b=press(button(label,()=>apply(on?"":key)),on);$("shortcuts").append(b);
  }
  if(filter||tier||["query","group","base","status"].some(k=>$(k).value))$("shortcuts").append(button("清空筛选 ×",()=>apply(""),"link"));
  for(const b of $("stats").children)press(b,(!filter&&b.dataset.id===$("status").value)||(["bars","boxes","controls"].includes(filter)&&b.dataset.id==="review"));
 }
 function refresh(){
  const query=$("query").value.trim().toLowerCase().split(/\s+/),group=$("group").value,base=$("base").value,state=$("status").value;
  visible=rows.filter(r=>(!group||r.group===group)&&(!base||r.base===base)&&
    (!tier||r.targets.includes(tier)||r.aids.includes(tier))&&
    (!state||r.status===state||state==="constraints"&&["limit","exclusive","split"].includes(r.status)||state==="trial"&&r.guide)&&
    (!filter||filter==="dense"&&r.name==="高密度试装"||filter==="alias"&&r.alias||filter==="photos"&&photos[r.id]||isReview(r,filter))&&
    query.every(q=>search.get(r.id).includes(q)));
  page=0;prior=null;active=visible[0];chips();render();
 }
 function render(){
  const pages=Math.max(1,Math.ceil(visible.length/count)),list=visible.slice(page*count,page*count+count);
  $("body").replaceChildren();
  for(const r of list){
   const row=elem("tr",r===active?"selected":"");
   row.onclick=()=>{active=r;render();if(matchMedia("(max-width:940px)").matches)$("detail").scrollIntoView()};
   const label=button(r.name,()=>{});label.setAttribute("aria-pressed",String(r===active));
   label.onclick=e=>{e.stopPropagation();active=r;render();const selected=$("body").querySelector(".selected button");
     selected?.focus({preventScroll:true});if(matchMedia("(max-width:940px)").matches)$("detail").scrollIntoView()};
   const title=elem("td","title");title.append(label,elem("small","",r.alias||r.group+(r.material==="stainless"?" · 不锈钢":"")));
   const cell=elem("td","nw");cell.append(status(r));
   const b=elem("td","nw",r.base+" "+hand(r.base));b.title=baseName(r.base);
   row.append(elem("td","code opt",r.id),b,title,elem("td","optional",r.path?fmt(r.path.poses):"—"),cell);$("body").append(row);
  }
  $("count").textContent="共 "+fmt(visible.length)+" 条";
  $("empty").hidden=!!list.length;$("page").textContent=(page+1)+" / "+pages;
  $("prev").disabled=!page;$("next").disabled=page>=pages-1;
  $("export").disabled=!visible.length&&sectionId==="ledger";
  detail(active);
 }
 function move(by){page+=by;active=visible[page*count];render();$("tabs").scrollIntoView()}
 $("prev").onclick=()=>move(-1);$("next").onclick=()=>move(1);
 $("clear").onclick=()=>apply("");
 $("query").oninput=refresh;
 $("base").onchange=$("group").onchange=refresh;
 $("status").onchange=()=>{filter="";refresh()};
 function compare(r){
  if(!prior)prior={visible,page,active};visible=[prior.active,r];page=0;active=r;render();
 }
 function restore(){
  ({visible,page,active}=prior);prior=null;render();
 }
 function graphic(r){
  const image=elem("img");image.width=360;image.style.objectFit="contain";
  let opened=true,after=true;
  const pane=elem("div","shot"),ctrl=line("between"),a=line("pills"),b=line("pills");
  const changes=r.id!==r.case&&photos[r.id]&&photos[r.case];
  function swap(){
   const k=(!after&&changes||!photos[r.case])?r.id:r.case;
   image.src="data:image/png;base64,"+photos[k][+opened];image.alt=r.name+(opened?"开门":"关门")+"实测投影";
   [...a.children].forEach((v,i)=>press(v,!!i===after));[...b.children].forEach((v,i)=>press(v,!!i===opened));
  }
  if(changes)a.append(button("原位",()=>{after=false;swap()}),button("调整后",()=>{after=true;swap()}));
  else a.append(elem("small","","三维投影"));
  b.append(button("关门",()=>{opened=false;swap()}),button("开门",()=>{opened=true;swap()}));
  ctrl.append(a,b);pane.append(ctrl,image,elem("p","","橙色为试装件 · 透视定位图"));swap();return pane;
 }
 const pose=t=>"左 "+t.left+"° / 右 "+t.right+"°"+(t.release<1?" · 解锁 "+Math.round(t.release*100)+"%":"");
 function detail(r){
  const p=$("detail");p.replaceChildren();
  if(!r){p.append(elem("p","empty","选择记录查看验证详情"));return}
  if(prior)p.append(button("← 返回原筛选",restore,"link"));
  const top=line("caption",line("between",elem("small","",r.id+(r.alias?"  ·  "+r.alias:"")+"　"+r.base+" "+hand(r.base)),status(r)),
     elem("h2","",r.name),elem("p","",specs[r.base].model+"　"+size(r.base)+" mm"+(r.material==="stainless"?" · 不锈钢":"")));
  p.append(top);
  if(photos[r.id]||photos[r.case])p.append(graphic(r));
  if(r.path)p.append(line("facts",info("外门开角",Math.max(r.end.left,r.end.right)+"°"),
    info(r.swing?"内门开角":"开合采样",r.swing?r.swing.limit+"°":fmt(r.path.poses)),
    info("孔轮廓",r.survey.checked)));
  if(r.actions.length){
   const node=section("避让记录"),ol=elem("ol");
   for(const t of r.actions)ol.append(elem("li","",t));
   node.append(ol);p.append(node);
  }
  if(r.tip||r.guide||r.sample){
   const box=elem("div","notice");
   if(r.tip)box.append(elem("p","",r.tip));
   if(r.guide)box.append(elem("p","","保留原长槽臂，使用低矮导向座试装。尺寸和价格待核，未自动加工。"));
   if(r.sample)box.append(elem("p","","另以 CL253-1 在该柜上做候选叠装，保持标配铰链。轴线和叶片孔距仍需确认。"));
   if(r.alternative)box.append(button("查看对照 "+r.alternative+" ↗",()=>compare(records.get(r.alternative))));
   p.append(box);
  }
  if(r.probe)p.append(fold("提升座追加复测 · "+r.probe.length+" 个位置",r.probe.map(t=>"距锁边 "+t.x+" mm，距底 "+t.y+" mm。"+t.issues.join(" / "))));
  if(r.reason)p.append(section("选配边界",r.reason+"。未强行合装或计入开合通过。"));
  if(r.issues.length||r.before.length){
    const list=r.issues.length?r.issues:r.before;
    const node=section(r.issues.length?"当前问题":"初始问题");
    const ul=elem("ul");for(const t of list.slice(0,3))ul.append(elem("li","",t));node.append(ul);
    if(list.length>3)node.append(fold("另有 "+(list.length-3)+" 条提示",list.slice(3)));p.append(node);
  }
  if(r.contacts.length)p.append(fold("初始接触位置与重叠估算",r.contacts.map(c=>c.text+"　"+pose(c.pose)+
    (c.inner!=null?" · 内门 "+c.inner+"°":"")+(c.spot?" · 坐标 ("+c.spot.join(", ")+") mm":"")+
    (c.peak?" · 最大包络重叠约 "+c.peak.mm+" mm，"+pose(c.peak.pose):""))));
  if(r.path){
    const c=r.control,notes=[fmt(r.triangles)+" 个三角面，关门和回锁后复位。"];
    if(c?.minimum!=null)notes.push("外门至少打开 "+c.minimum+"° 可开启内门。"+(c.meshGap!=null?"实测最小包络间隙约 "+c.meshGap+" mm。":""));
    if(c?.released?.length)notes.push("开关释放角 "+c.released[0]+"°。");
    if(r.name==="高密度试装")notes.push("本柜 CAD 另核实 "+dense[r.base].through+" 个贯穿孔，含进线口、风口与固定孔。");
    if(r.saved)notes.push("已在隔离清单中验证保存与读回。");
    p.append(section("开合与加工",notes.join(" ")));
  }
  const quantities=(r.qty||[]).map(([k,n])=>(stock[k]?.name||k)+" × "+n);
  if(!quantities.length)quantities.push(...r.targets.map(part));
  p.append(fold(r.qty?"物料清单 · "+quantities.length+" 项":"目标物料",quantities.concat(r.aids.map(k=>part(k)+" · "+stock[k].mode))));
  if(r.holes?.length)p.append(fold("孔位清单 · "+r.holes.length+" 处",r.holes.map(([f,name,id,u,v])=>id+" · "+name+" · "+({door:"门板",door_right:"右门",returns:"围板折边",bottom:"底板",left:"左侧",right:"右侧",top:"顶板",back:"背板"}[f]||f)+"　"+u+" / "+v+" mm")));
  if(r.technical?.length)p.append(fold("技术与计价备注",r.technical));
 }
 function grid(host,head,title,text){
  const box=$(host),table=elem("table"),tr=elem("tr"),body=elem("tbody");
  const h=elem("thead");tr.append(...head.map(t=>elem("th","",t)));h.append(tr);table.append(h,body);
  box.append(line("block",elem("h2","",title),elem("p","",text)),line("scroll",table));return body;
 }
 const coverage=grid("coverage",["物料 / 价档",...bases],"39 条 AE 物料 · 点击单元格看对应组合",
   "独立选配件显示通过的两两组合数。紫色为随总成、门控或候选叠装的关联场景。0 表示有记录但未通过，横线表示不适用。");
 const items=Object.entries(stock).sort(([,a],[,b])=>a.kind.localeCompare(b.kind)||+!!a.mode-+!!b.mode||a.code.localeCompare(b.code));
 for(const [k,v] of items){
   const tr=elem("tr"),name=elem("td","",v.name);
   name.append(elem("small","",v.code),elem("small","",(v.kind==="accessory"?"自制件":"采购件")+" · "+(v.mode||v.specification||"独立选配")));tr.append(name);
   for(const b of bases){
     const stat=v.grid[b],cell=elem("td");
     if(stat){
       const label=v.mode?stat.total:stat.good;
       const a=button(label,()=>{reset();tier=k;$("base").value=b;if(!v.mode)$("group").value="两两组合";show("ledger");refresh();$("tabs").scrollIntoView()},"cell"+(v.mode?" ref":!label?" zero":""));
       a.title=baseName(b)+" · "+v.name+" · "+stat.total+" 组"+(v.mode?"对照":"中通过 "+stat.good+" 组");a.setAttribute("aria-label",a.title);
       cell.append(a);
     }else cell.textContent="—";
     tr.append(cell);
   }
   coverage.append(tr);
 }
 const board=grid("cuts",["柜体","宽 × 高 × 深 mm","门板","侧板","底板","密集组合贯穿","铰链实孔 左 / 右","移位对照贯穿","旧位有料","手工孔"],
   "实体加工验证 · "+fmt(s.dense+s.cad)+" 个贯穿孔",
   "15 份密集组合核对门板、侧板、底板共 "+s.dense+" 孔。另用 "+cad.length+" 份模型核对 "+s.cad+" 孔，含 L3、R3、D3 移动前后的实体。各柜都复用 4 个壁挂原孔。铰链围板孔另列，未计入贯穿孔合计。");
 for(const b of bases){
   const d=dense[b],c=d.counts,rows=cad.filter(q=>q.key.startsWith(b)),x=rows[0],tr=elem("tr");
   const a=button(b+" "+hand(b),()=>{reset();$("base").value=b;filter="dense";show("ledger");refresh();$("tabs").scrollIntoView()},"link");
   const td=elem("td");td.append(a);tr.append(td);
   tr.append(...[size(b),c.door||c.door_right,c.left||c.right,c.bottom,d.through,x.hinge.join(" / "),
    rows.map(q=>q.through).join(" + "),rows.map(q=>q.filled).join(" + "),"H71 保留"].map(v=>elem("td","nw",v)));
   board.append(tr);
 }
 $("cuts").append(line("block",elem("h3","","移位规则"),elem("p","","A4 资料盒上移 20 mm，四个关联螺钉孔随动。所有对照模型逐孔检查贯穿状态和切除体积，另在网格上验证旧位有料，手工孔 H71 保留。仅在隔离样本确认已知孔组。")));
 function explain(title,text,key,action){
   const p=line("panel block",elem("h2","",title),elem("p","",text));
   if(key)p.append(button(action,()=>apply(key,true),"link"));$("methods").append(p);
 }
 explain("结果如何理解","本轮共 "+fmt(s.total)+" 条，"+fmt(s.total-s.split)+" 条进入三维装配与检查。"+fmt(s.direct)+" 条原位通过，"+s.moved+" 条避让通过，其中 "+s.guide+" 条用低矮导向座。另有 "+s.lamp+" 条原长灯未通过，单列短灯示意。三维通过没有替代技术确认和生产验收。","trial","查看低矮导向座试装");
 const nReview=k=>rows.filter(r=>isReview(r,k)).length;
 explain(s.review+" 个待复核场景",nReview("bars")+" 组扩展轨碰内门立柱，"+nReview("boxes")+" 组小柜门无法同时容纳 A3、A4 资料盒，"+nReview("controls")+" 组内门与门控全套需核对提升座等位置。数量包含左右开、选配顺序及配套件的重复验证。","review","查看三类问题");
 explain("选料范围","按当前 AE 适用关系有 25 条自制件、14 条采购件。"+s.active+" 条可独立选配，覆盖 "+s.sizeTier+" 个适用柜体与价档组合。4 个底座及防雨顶子件随总成核对，2 个门控配件随机构验证。CL253-1 仅在标配保留的情况下叠装比较，未确认轴线、孔距或替换关系。");
 explain("组合与拦截","按价档穷举同柜型内两两搭配，并测 12 类整柜工况。"+s.split+" 条材质或锁位不匹配，在选料阶段分开。另有 "+s.limit+" 条规格受限、"+s.exclusive+" 条互斥。拦截场景没有计入开合通过，部分目标件因不适用未生成。","constraints","查看规格与互斥");
 explain("开合与干涉","复用 15 套真实基础 CAD，用工作台三维引擎逐例装配。完成 "+fmt(s.poses)+" 次外门和解锁行程采样，角度步长不大于 0.5°。"+s.inner+" 组检查内门，"+s.rigs+" 组检查门控。重叠量取采样时的包络估算，不能作为实际金属切削量。","alias","查看 O004 对照");
 explain("联动与保留","装配默认不追加选配孔，已打开的加工组单独核对。"+fmt(s.holes)+" 处孔轮廓完成三维网格检查。"+s.saved+" 组隔离清单完成保存读回。调位复算前后核对价档、数量和价格，未知配套不猜价。","dense","查看高密度组合");
 $("export").onclick=()=>{
  const records=sectionId==="ledger"?visible:rows;
  const field=v=>{let t=String(v??"");if(/^[\s]*[=+\-@]/.test(t))t="'"+t;return '"'+t.replaceAll('"','""')+'"'};
  const file=[["编号","柜体","尺寸 mm","类别","组合","物料","结果","初始问题","避让记录","待复核","建议","对照","外门采样","孔轮廓","技术备注"],
    ...records.map(r=>[r.id,r.base,size(r.base),r.group,r.name,r.targets.map(part).join(" / "),labels[r.status],r.reason||r.before.join(" / "),r.actions.join(" / "),
    r.issues.join(" / "),r.tip,r.alternative,r.path?.poses,r.survey?.checked,r.technical?.join(" / ")])];
  const url=URL.createObjectURL(new Blob(["\ufeff",file.map(r=>r.map(field).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=url;a.download="AE-测试明细-"+records.length+".csv";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
 };
 show("ledger");refresh();
}
openMatrix().catch(e=>{$("subtitle").textContent="无法读取本机报告，请用当前版本的浏览器重新打开。";console.error(e)});
