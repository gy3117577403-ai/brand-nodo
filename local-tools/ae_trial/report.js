"use strict";
const $=id=>document.getElementById(id),T=window.THREE;
const esc=v=>String(v??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const category={accessory:"自制件",auxiliary:"采购件",extra:"AE 专项"};
const hand={L:"左开",R:"右开",D:"双门"};
const tone={"通过":"ok","需调位":"tune","尺寸受限":"warn","异常":"bad"};
const signs={"通过":"✓","需调位":"↕","尺寸受限":"!","异常":"×"};
const bases=Object.keys(hand).flatMap(h=>[1,2,3,4,5].map(i=>h+i));
const size=r=>[r.spec.width,r.spec.height,r.spec.depth].join(" × ");
const nameOf=r=>r.name.replace("AE 箱深度扩展轨","扩展轨").replace("（图纸版）","");
const count=(arr,field)=>new Set(arr.map(x=>x[field])).size;
const rows=(headers,body)=>"<table><thead><tr>"+headers.map(h=>"<th>"+esc(h)+"</th>").join("")+"</tr></thead><tbody>"+
  body.map(c=>"<tr>"+c.map(v=>"<td>"+esc(v)+"</td>").join("")+"</tr>").join("")+"</tbody></table>";
const points=a=>a.map(p=>p.join(" / ")).join(" · ");
let fit=false,combo=false,doors=false,outerOnly=false,selection=[];
let csv64,all,primary,adjusted,records,byBase,changes,store,current,active="",filter="",view=[],original,query="";
let opened=true,ghost=true,closeup=false,spin,elevation,z=1,turn=0,renderer,camera,world,frame,rendered;
const cache=new Map();
async function inflate(b64){
  const bin=atob(b64),src=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)src[i]=bin.charCodeAt(i);
  const stream=new Blob([src]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}
async function getShape(key){
  if(!cache.has(key))cache.set(key,(async()=>{
    const b=await inflate(store[key]),[n,m]=new Uint32Array(b,0,2);
    const g=new T.BufferGeometry();
    g.setAttribute("position",new T.BufferAttribute(new Float32Array(b,8,3*n),3));
    if(m)g.setIndex(new T.BufferAttribute(new Uint32Array(b,8+n*12,m),1));
    g.computeBoundingBox();
    return g;
  })());
  return cache.get(key);
}
function createRenderer(){
  try{
    renderer=new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));
    camera=new T.OrthographicCamera(-1,1,1,-1,.5,18000);
    const el=renderer.domElement;
    el.setAttribute("aria-label","实测三维装配模型");
    $("stage").prepend(el);
    let point;
    el.onpointerdown=e=>{point=[e.clientX,e.clientY];el.setPointerCapture(e.pointerId);};
    el.onlostpointercapture=()=>point=undefined;
    el.onpointermove=e=>{
      if(!point)return;
      spin-=(e.clientX-point[0])*.009;
      elevation=Math.max(-1.5,Math.min(1.5,elevation+(e.clientY-point[1])*.009));
      point=[e.clientX,e.clientY];paint();
    };
    el.onwheel=e=>{e.preventDefault();z=Math.min(10,Math.max(.5,z*Math.exp(-e.deltaY*.001)));paint();};
    el.ondblclick=resetCamera;
    new ResizeObserver(paint).observe($("stage"));
  }catch(e){
    renderer=null;
    for(const id of ["fade","focus","reset"])$(id).hidden=true;
  }
}
const materials=new Map();
function material(target,color){
  const key=target?"part":ghost?"ghost":color;
  if(!materials.has(key)){
    const faded=ghost&&!target;
    const mat=new T.MeshStandardMaterial({color:target?0xf38522:faded?0x7994a9:color,
      transparent:faded,opacity:faded?.16:1,depthWrite:!faded,roughness:.74,flatShading:true,side:T.DoubleSide});
    if(faded)mat.forceSinglePass=true;
    materials.set(key,mat);
  }
  return materials.get(key);
}
function orient(q){
  spin=(q.base[0]==="R"?-.52:.52)+(q.name.includes("壁挂")?Math.PI:0);
  elevation=/底部|凸台|底座|^安装条/.test(q.name)?-.48:.24;
  z=1;closeup=false;
}
function resetCamera(){
  if(!current)return;
  orient(current);buttons();paint();
}
function paint(){
  if(!renderer||!world||!frame||!rendered)return;
  const w=$("stage").clientWidth,h=$("stage").clientHeight;
  if(!w||!h)return;
  const aspect=w/h;
  renderer.setSize(w,h,false);
  let box=closeup&&!frame.part.isEmpty()?frame.part:frame.all;
  const near=closeup&&(doors||fit)&&current.motion;
  if(near){
    const {width:w,height:h}=current.spec;
    const reach=Math.max(125,near.sense??0),left=current.base[0]!=="R";
    const X=left?(reach+50)/2:w-(reach+50)/2;
    box=new T.Box3(new T.Vector3(X-reach/2-50,-50,h-100),new T.Vector3(X+reach/2+50,180,h+20));
  }
  const centre=box.getCenter(new T.Vector3());
  const forward=new T.Vector3(Math.sin(spin)*Math.cos(elevation),-Math.cos(spin)*Math.cos(elevation),Math.sin(elevation));
  camera.position.copy(centre).addScaledVector(forward,5000);camera.up.set(0,0,1);camera.lookAt(centre);
  camera.updateMatrixWorld(true);
  let vx=0,vy=0;
  const v=new T.Vector3();
  for(const obj of rendered){
    if(closeup&&!obj.userData.target)continue;
    const {min:a,max:b}=obj.geometry.boundingBox;
    for(let i=0;i<8;i++){
      v.set(i&1?a.x:b.x,i&2?a.y:b.y,i&4?a.z:b.z).applyMatrix4(obj.matrix).applyMatrix4(camera.matrixWorldInverse);
      vx=Math.max(vx,Math.abs(v.x));vy=Math.max(vy,Math.abs(v.y));
    }
  }
  const scale=(near?Math.max(160,box.getSize(v).x*.72/aspect):Math.max(50,vy,vx/aspect)*(closeup?1.55:1.1))/z;
  camera.left=-scale*aspect;camera.right=scale*aspect;camera.top=scale;camera.bottom=-scale;
  camera.updateProjectionMatrix();
  renderer.render(world,camera);
}
function buttons(){
  const cycle=renderer&&current?.motion?.inner;
  $("pose").textContent=cycle?(opened?outerOnly?"开内门":"关门":"开外门"):opened?"关门":"开门";
  if(doors||fit)$("focus").textContent=closeup?"看整柜":current?.motion?"门控近景":"聚焦组合";
  $("fade").setAttribute("aria-pressed",ghost);
  $("focus").setAttribute("aria-pressed",closeup);
  $("focus").disabled=!current?.shapes.some(a=>a[1]);
}
async function display(q){
  const token=++turn;
  buttons();
  const target=q.shapes.some(t=>t[1]);
  $("key").textContent=fit&&q.warnings.length?"受阻试装 · 仅供定位":target?(q.status==="尺寸受限"?"越界试装":"本次目标"):"仅显示基柜及配套";
  $("key").hidden=!target;
  $("fallback").src="data:image/png;base64,"+q.views[opened?1:0];
  $("fallback").hidden=false;
  $("gesture").textContent=renderer?"载入实测网格…":"实测投影 · 橙色为目标";
  if(!renderer)return;
  renderer.domElement.hidden=true;
  try{
    const mesh=await Promise.all(q.shapes.map(t=>getShape(t[0])));
    if(turn!==token)return;
    world=new T.Scene();
    world.add(new T.HemisphereLight(0xffffff,0xb1c1c9,1.75));
    const sun=new T.DirectionalLight(0xfff5ec,2.3);
    sun.position.set(350,-600,900);world.add(sun);
    const fill=new T.DirectionalLight(0xf1faff,1.25);
    fill.position.set(-750,300,-100);world.add(fill);
    frame={part:new T.Box3(),all:new T.Box3()};
    rendered=mesh.map((g,i)=>{
      const [,part,color,closed,open]=q.shapes[i];
      const obj=new T.Mesh(g,material(part,color));
      obj.matrixAutoUpdate=false;
      obj.matrix.fromArray(opened&&open?(outerOnly&&q.shapes[i][5]||open):closed);
      obj.matrixWorldNeedsUpdate=true;
      obj.userData.target=part;
      const bounds=g.boundingBox.clone().applyMatrix4(obj.matrix);
      frame.all.union(bounds);if(part)frame.part.union(bounds);
      world.add(obj);return obj;
    });
    renderer.domElement.hidden=false;paint();
    if(renderer.info.render.triangles<1)throw Error("空画面");
    $("fallback").hidden=true;
    $("gesture").textContent="拖动旋转 · 滚轮缩放";
  }catch(e){
    if(turn!==token)return;
    renderer.domElement.hidden=true;$("gesture").textContent="实测投影 · 橙色为目标";
  }
}
function option(label,pressed,select){
  const b=document.createElement("button");b.setAttribute("aria-pressed",pressed);
  b.innerHTML=label;b.onclick=select;return b;
}
function table(){
  const n=primary.length;
  const sum=k=>primary.filter(r=>r.status===k).length;
  const metrics=fit?[["",n,"主场景","15 组基柜 · 仅 AE"],...[
    ["装配通过","按所测配置"],["调整后通过","可对比原位置"],["技术待核","待确认机械配合"],["规格不适用","保留原规格"],["存在干涉","冲突已拦截"]
  ].map(([k,desc])=>[k,sum(k),k,desc])]:combo?[["",n,"三维场景","15 组基柜 · 仅 AE"],["直接通过",sum("直接通过"),"直接通过","按所测配置安装"],
    ["调整后通过",sum("调整后通过"),"调整后通过","可对比原位置"],["已拦截",sum("已拦截"),"已拦截",doors?"尺寸、锁位或干涉":"尺寸、互斥或干涉"]]:[["",n,"全部测试","库内 "+primary.filter(r=>r.phase!=="extra").length+" · 专项 "+primary.filter(r=>r.phase==="extra").length],
    ["通过",sum("通过"),"直接通过","含修复后复测"],["尺寸受限",sum("尺寸受限"),"尺寸受限","原规格无法安装"],
    ["需调位",sum("需调位"),"调位后通过","保留原默认尺寸"]];
  $("metrics").replaceChildren(...metrics.map(([k,total,title,caption])=>option(
    '<strong style="color:'+({"装配通过":"#08796b","技术待核":"#8b6408","规格不适用":"#ac590f","存在干涉":"#b43a25","直接通过":"#08796b","调整后通过":"#5b50a4","已拦截":"#ab590f","通过":"#08796b","尺寸受限":"#ab590f","需调位":"#5b50a4"}[k]||"#1e3844")+'">'+total+
    "</strong><span><b>"+title+"</b><small>"+caption+"</small></span>",filter===k,()=>{
      filter=k;active="";query="";$("search").value="";refresh();
    })));
  $("tabs").replaceChildren(...[["","全部"],...Object.entries(category)].map(([k,title])=>option(
      title+(k?" "+count(primary.filter(r=>r.phase===k),"item"):""),active===k,()=>{
        active=k;refresh();
      })));
  const found=primary.filter(q=>(!active||active===q.phase)&&(!filter||filter===q.status)&&
      (!query||[q.id,q.code,q.name,q.base,q.note,...(combo?q.byKind.flat():[])].join(" ").toLowerCase().includes(query)));
  const types=new Map();
  for(const q of found){
    if(!types.has(q.item))types.set(q.item,new Map());
    types.get(q.item).set(q.base,q);
  }
  view=[];
  let html='<thead><tr><th class="part" rowspan="2">'+(combo?'测试组合':'目标物料')+'</th><th colspan="5">AE-101 左开</th><th colspan="5">AE-101 右开</th><th colspan="5">AE-202 双门</th></tr><tr>';
  for(const key of bases)html+='<th title="'+size(byBase.get(key))+'">'+key+"</th>";
  html+="</tr></thead><tbody>";
  for(const [item,items] of types){
    const r=items.values().next().value;
    html+='<tr class="'+(original?.item===item?"active":"")+'"><th title="'+esc(r.code)+'">'+esc(nameOf(r))+"</th>";
    for(const b of bases){
      const q=items.get(b);
      if(!q){
        html+=primary.some(a=>a.item===item&&a.base===b)?'<td></td>':'<td><span class="na" title="'+(combo?'本组未安排':'当前柜型不适用')+'">–</span></td>';
        continue;
      }
      view.push(q);
      const label=esc((q.name.startsWith(q.id+" ")?q.name:q.id+" "+q.name)+" "+b+" "+size(q)+" "+q.status);
      html+='<td><button data-id="'+q.id+'" title="'+label+'" aria-label="'+label+'" class="'+tone[q.status]+
        '" aria-pressed="'+(original===q)+'">'+signs[q.status]+"</button></td>";
    }
    html+="</tr>";
  }
  $("matrix").innerHTML=html+"</tbody>";
  $("amount").textContent=types.size+" 项 · "+view.length+" 组";
  $("empty").hidden=!!view.length;
  document.querySelector(".preview").hidden=!view.length;
  $("next").disabled=$("prev").disabled=view.length<2;
}
function details(q){
  const trial=!!q.source,base=trial?records.get(q.source):q,other=trial?base:adjusted.get(q.id);
  $("name").textContent=q.name;
  $("identity").textContent=[q.id,q.base+" · "+hand[q.base[0]],size(q)+" mm",q.spec.material==="steel"?"普钢":"不锈钢"].join("　");
  $("pill").className=trial?"tune":tone[q.status];
  $("pill").textContent=trial&&!combo?"调位后通过":q.status;
  let text=combo?q.summary:trial?"试装上移 15 mm，锁孔同步移动。上下杆各 230.5 mm，原默认尺寸保留。":
    other?"原位置下杆需 215.5 mm，无法保留两端。试装时可将大锁上移 15 mm。":
    q.flags.length?q.flags[0]:q.before?.length?"已修复 · 上移 50 mm 时解锁仍有干涉，改为 75 mm 后复测通过。":
    q.before?"紧配合扩展轨上移 75 mm，已复测开关门。":"本次已生成目标模型，开关门检查与基柜恢复通过。";
  if(!q.shapes.some(t=>t[1]))text+=" 本组未生成目标模型。";
  let closest;
  if(q.status==="尺寸受限"||q.status==="已拦截"||fit&&q.status==="规格不适用"){
    const ok=primary.filter(r=>r.item===q.item&&(r.status.endsWith("通过")||fit&&r.saved));
    if(combo&&q.code==="order4")ok.push(records.get("O007"));
    closest=ok.find(r=>r.base[0]===q.base[0])||ok[0];
  }
  let info='<div class="message '+(trial?"tune":tone[q.status])+'">'+esc(text);
  if(other)info+='<br><button id="compare">'+(combo?(trial?"查看调整后":"对比调整前"):(trial?"返回原位置":"查看调位补测"))+" · "+other.id+"</button>";
  if(closest)info+='<br><button id="closest">'+(fit?"查看试装 "+closest.status+" · ":q.code==="order4"?"查看备选 O007 · ":"查看可安装的 ")+esc(closest.base+" · "+size(closest))+" mm</button>";
  info+="</div>";
  if(doors||fit&&q.motion){
    const m=q.motion;
    const bracket={bridge:"紧凑支架",jp:"原支架",side:"侧装支架",off:"未装开关"}[m.fit];
    if(m.inner)info+='<div class="note"><b>外门 '+m.minimum+'° 起可开内门</b>　内门 '+m.inner+'° · 目标外门 '+m.outer+'°</div>';
    if(m.inner)info+='<div class="note">内门'+(m.direction==="left"?"左轴":"右轴")+' · 进深 '+m.recess+' mm · 采样最小分离量 '+m.meshGap+' mm</div>';
    if(m.lights.length)info+='<div class="note">照明　'+m.lights.map(x=>x?"亮":"灭").join(" → ")+"　"+(m.press==null?"":"闭门压入 "+m.press+" mm")+'</div>';
    info+='<details><summary>联动检查与支架定位</summary>'+rows(["项目","试装结果"],[
      ["行程开关",bracket+(m.sense==null?"":" · 距铰链侧 "+m.sense+" mm")],
      ["限位器",m.arm?(m.low?"低矮导向座 · 原长槽臂":"原滑块"):"未装限位器"],
      ["门销到导向轴",m.guide.length?m.guide.join(" – ")+" mm":"—"],
      ["首次采样释放",m.released.length?m.released[0]+"°":"—"],
      ["三维姿态",m.poses||"已拦截，未执行联动"],
      ["网格包络对数",m.meshChecks.toLocaleString("zh-CN")]
    ])+(m.fixed.length?rows(["仅定位","X","Y","Z"],m.fixed.map(p=>[p.owner,...[p.x,p.y,p.z].map(x=>Math.round(x*100)/100)])):"")+
      '<p class="note">固定点为正视柜体的左、前、底坐标。试装件待确认，不自动加工。</p></details>';
  }
  const a=q.angles,angle=Math.max(a.left,a.right);
  const n=q.counts;
  info+='<div class="muted">'+esc(q.note)+"　·　"+esc(combo?category[q.phase]:q.code)+"　·　"+q.gross.toLocaleString("zh-CN")+" 个三角面<br>"+
    (fit&&!q.saved?"受阻 · 未强制开合":"开合检查至 "+angle+"°")+"　·　整柜开孔 "+n["开孔"]+"　种焊 "+n["种焊"]+"　定位 "+n["定位"]+"</div>";
  if(combo){
    if(fit)info+='<div class="note">'+(q.saved?"回锁复位 · "+q.pathCheck.poses+" 次姿态 · 清单重开一致":"已阻止保存")+
      "<br>轮廓核验 "+q.physical.checked+" 孔 · 含折边 "+q.physical.folds+" 孔 · 内外取样 "+(q.physical.inside+q.physical.outside)+" 点</div>";
    else info+='<div class="note">孔心检查 '+q.checked+' 处 · '+(q.saved?"隔离保存重开一致":q.warnings.length?"已阻止保存":"原价档与用量核对通过")+'</div>';
    info+="<details><summary>选配顺序与处理</summary>"+rows(["操作","清单行数","提示数"],q.trace)+"</details>";
  }
  const cautions=[...new Set([...q.flags,...q.faults,...q.notes])];
  const change=changes.get(base.id);
  if(cautions.length)info+="<details><summary>限制与待核事项（"+cautions.length+"）</summary>"+
    cautions.map(x=>'<div class="note">'+esc(x)+"</div>").join("")+"</details>";
  info+="<details><summary>安装位置与清单</summary>";
  if(q.positions.length)info+=rows(["基准侧","定位 X / Z（mm）","包络下限 → 上限（mm）"],q.positions.map(p=>[
    (combo?p.code+" · ":"")+(({left:"左",right:"右",both:"双侧"})[p.hand]||p.hand),p.anchor.join(" / "),p.bounds.slice(0,3).join(" / ")+" → "+p.bounds.slice(3).join(" / ")]));
  if(q.levels)info+='<div class="note">铰链高度　'+esc(q.levels.join(" / "))+" mm</div>";
  if(q.holes?.length)info+='<div class="note">锁具位置　'+esc(points(q.holes.map(a=>[a[0],a[2],a[3]])))+"</div>";
  info+=rows(["清单主项","编码","每台"],q.byKind.map(([code,title,num,target])=>[(target?"● ":"")+title,code,num]));
  if(combo)info+=rows(["编码","价格性质","价档检查"],q.prices.map(r=>[r[0],r[5],r[6]]));
  if(q.kit.length)info+=rows(["配套件","每台"],q.kit);
  info+='</details><details><summary>整柜加工点（'+q.cuts.length+"）</summary>"+
    rows(["面","工艺","物料","编号","U","V","规格","状态"],q.cuts.map(([f,...v])=>[
      ({top:"顶",bottom:"底",back:"后",left:"左",right:"右",door:"门",door_left:"左门",door_right:"右门",mount:"安装板"})[f]||f,...v]))+
    '<div class="note">含基础柜原有工艺，本表仅供核对。已知孔位按规则复算，不代替生产图。</div></details>';
  info+='<details><summary>复位与改尺寸检查</summary><p class="note">移除并恢复后的清单、孔位和联动配置与初始基柜一致。</p>';
  if(change)info+='<p class="note">保留原操作换至 '+esc(records.get(change[0]).base)+" · "+esc(change[1])+"</p>";
  if(q.before)info+='<p class="note">原位置　'+esc(q.before.join(" / ")||"无干涉提示")+"<br>上移 50 mm　"+esc(q.middle.join(" / ")||"无干涉提示")+"<br>上移 75 mm　已通过</p>";
  info+='<p class="muted" style="overflow-wrap:anywhere">基柜校验 SHA-256<br>'+esc(q.baseSha??q.baseline)+"</p></details>";
  $("facts").innerHTML=info;
  if(other)$("compare").onclick=()=>select(other);
  if(closest)$("closest").onclick=()=>{
    filter="";query="";$("search").value="";
    table();select(closest,true);
  };
}
function select(q,scroll=false){
  if(!q)return;
  if(doors||fit){outerOnly=false;opened=true;}
  current=q;original=q.source?records.get(q.source):q;
  const last=document.querySelector("#matrix button[aria-pressed=true]");
  if(last){last.setAttribute("aria-pressed",false);last.closest("tr").classList.remove("active");}
  const cell=document.querySelector('#matrix button[data-id="'+original.id+'"]');
  if(cell){
    cell.setAttribute("aria-pressed",true);cell.closest("tr").classList.add("active");
    const port=$("matrix").parentElement,rect=cell.getBoundingClientRect(),box=port.getBoundingClientRect();
    if(scroll&&(rect.top<box.top+60||rect.bottom>box.bottom))port.scrollTop+=rect.top-box.top-box.height/2;
  }
  orient(q);details(q);display(q);
}
function refresh(){
  table();
  if(view.length)select(view.includes(original)?current:view[0],true);
}
function step(n){
  if(!view.length)return;
  select(view[(view.indexOf(original)+n+view.length)%view.length],true);
}
function combinedInfo(){
  const counts=[...Object.entries(category)].map(([key,title])=>{
    const rows=primary.filter(r=>r.phase===key);
    return [title,rows.length,...["直接通过","调整后通过","已拦截"].map(s=>rows.filter(r=>r.status===s).length)];
  });
  const sum=f=>primary.reduce((n,q)=>n+f(q),0);
  const blocked=primary.filter(r=>r.status==="已拦截");
  const codes=[...new Set(blocked.map(r=>r.item))];
  if(fit){
    const passed=primary.filter(r=>r.saved),focus=primary.filter(r=>r.phase==="A");
    const summary=[...new Set(focus.map(q=>q.code))].sort().map(k=>{
      const subset=focus.filter(q=>q.code===k);
      return [subset[0].name,subset.length,...["装配通过","调整后通过","技术待核","规格不适用","存在干涉"].map(s=>subset.filter(q=>q.status===s).length)];
    });
    const issues=primary.filter(r=>!r.saved);
    return "<h3>AE 整柜装配 · 15 组基柜</h3>"+
      '<p>共 '+primary.length+' 个主场景。'+passed.length+' 个完成三维开合、回锁复位和隔离保存重开，另有 '+adjusted.size+' 份调位前对照。技术待核计入开合完成数，单列试装支承、低矮导向座和双门锁扣配合。</p>'+
      rows(["组合","场景","直接","调整","待核","规格","干涉"],summary)+
      '<p class="note">其余 '+(primary.length-focus.length)+' 个场景覆盖镜像、改尺寸、撤孔、换件、双门配套和干涉边界。横线代表未安排。吊环、底座与四窗内门沿用 AE-101 适用范围。</p>'+
      '<h3>未放行的组合</h3>'+rows(["编号","基柜","主要原因"],issues.map(q=>[q.id,q.base,q.summary]))+
      '<h3>开合与加工核验</h3><p>实测外门轨迹 '+sum(q=>q.pathCheck.poses).toLocaleString("zh-CN")+' 个姿态。以 0.5° 为最大步长，双门主动扇先开后合，含解锁与回锁。内门和门控另核对 '+sum(q=>q.motion?.meshChecks||0).toLocaleString("zh-CN")+' 组网格包络。拦截项仅显示两端试装快照。</p>'+
      '<p>核对现有板件和折边 '+sum(q=>q.physical.checked)+' 处孔，沿轮廓内外共 '+sum(q=>q.physical.inside+q.physical.outside).toLocaleString("zh-CN")+' 个采样点。孔组、种焊、仅定位分别统计。</p>'+
      '<p class="note">本报告为 CAD 模型与装配包络采样，未进行实物试制。配合待核、图纸差异、固定点和加工审批见每组详情。未确认孔位不出加工图。参考价与缺价不参与正式报价。</p>';
  }
  if(doors)return "<h3>AE 内外门联动 · 15 组基柜</h3>"+
    rows(["类别","场景","直接通过","调整后通过","已拦截"],counts)+
    '<p class="note">AE-101 左开、右开和 AE-202 双门各 5 组。双门按现有门控回归，不给双门强装内门。另有 '+adjusted.size+' 份原位置对照，未重复计入。</p>'+
    '<h3>O004 · 内门照明柜</h3><p>保留 80 mm 进深、原开关本体、2519.000 长槽臂和门座。将开关后置，以导向触片传递动作，限位器配独立低矮导向座。试装配套件单列，原图与原价保留。</p>'+
    '<h3>需要处理的约束</h3>'+rows(["组合","基柜","结果"],codes.map(k=>{
      const arr=blocked.filter(q=>q.item===k);return [arr[0].name,arr.map(q=>q.base).join("、"),arr[0].summary];
    }))+'<h3>核对方法</h3><ol><li>使用上一轮校验过的 CAD 基柜、物料模型与开发库备份，逐项生成三维装配。受阻场景保留原始快照和拒绝保存记录。</li>'+
    '<li>通过场景按 0.5° 步距开关门，核对限位臂、开关、触片、灯光和复位。内门在目标角与最小可开角各做一次往返。共 '+sum(q=>q.motion.poses).toLocaleString("zh-CN")+' 次姿态记录。</li>'+
    '<li>核对内门与门控网格的方向包围盒分离量，保留 3 mm 试装余量。图中可切换闭门、开外门和内外门全开快照。极限位置以模型沿各轴的采样结果为准。</li>'+
    '<li>核对原标配、价格档、开孔及种焊点。新配套件只定位，O004 在隔离内存中保存并重开。不含生产拆图、实物公差、线束弯曲、触点寿命及支架强度验证。</li></ol>';
  const orders=primary.filter(r=>r.phase==="O");
  return "<h3>AE 组合装配 · 15 组基柜</h3>"+
    rows(["类别","用例","直接通过","调整后通过","已拦截"],counts)+
    '<p class="note">每组以原有标配起步，按顺序加入选配，灰格未安排。主表包含六套模拟订单和一套备选。'+adjusted.size+' 份原位置快照只用于对比，不重复计数。调整含位置、支承或示意规格的试装，均不修改原库。</p>'+
    "<h3>需处理的组合</h3>"+rows(["组合","基柜","处理"],codes.map(k=>{
      const items=blocked.filter(q=>q.item===k);return [items[0].name,items.map(q=>q.base).join("、"),items[0].summary];
    }))+
    "<h3>模拟订单</h3>"+rows(["编号","配置","处理","清单"],orders.map(q=>[q.id+" · "+q.base,q.name,q.status,q.saved?"保存重开一致":"已阻止保存"]))+
    "<h3>验证范围</h3><ol>"+
    "<li>对照上轮 "+selection.length+" 条选料例外，核对尺寸、锁杆与照明建议。仅复核记录，不重复计入三维场景。</li>"+
    "<li>使用开发库只读备份和 15 台已校验 CAD 基柜，调用工作台装配、孔组及清单程序。八类组合逐步加件，使用实际网格和规则生成试装件。</li>"+
    "<li>按解锁、开门、关门、回锁顺序检查运动包络。右开镜像，双门右扇先开。内门独立核对 0–90° 行程。橙色为本次组合，可切换关闭和开至 90° 的快照。</li>"+
    "<li>逐组核对 "+sum(q=>q.cuts.length)+" 条开孔及种焊记录。对 "+sum(q=>q.checked)+" 处孔中心做射线穿透检查，铰链折边孔另按高度和数量核对。包含受限方案的未冲突点位。</li>"+
    "<li>变更和撤销时检查孔位、配套件和清单，按原操作改尺寸 15 次。逐行比对价档与用量，未定价配套单列。仅在内存副本保存，冲突方案验证保存被拒绝。</li>"+
    "<li>报告基于自动三维试装、运动采样与孔心检查。未穷举全部排列，未逐单重建生产实体。待核尺寸、焊接、原图差异和参考价均保留，不能据此直接出图或报价。</li></ol>"+
    "<details><summary>上轮选料例外核对（"+selection.length+"）</summary>"+rows(["编号","柜型","物料","结论","依据","建议"],selection)+"</details>";
}
function info(sizes){
  $("title").textContent=sizes?"15 组基柜 · 宽 × 高 × 深（mm）":"测试说明与结果";
  $("explain").innerHTML=combo&&!sizes?combinedInfo():sizes?rows(["组别","AE-101 左开","AE-101 右开","AE-202 双门"],
    [1,2,3,4,5].map(i=>[i,...Object.keys(hand).map(k=>k+i+"　"+size(byBase.get(k+i)))]))+
      '<p class="note">左右按铰链侧辨认。相同尺寸下对照单门镜像、双门中缝与开门方向。柜体参数以每组原始记录为准。</p>':
    '<h3>范围与结果</h3>'+rows(["类别","目标数","用例","直接通过","尺寸受限","调位后通过"],
      Object.entries(category).map(([key,title])=>{
        const a=primary.filter(r=>r.phase===key);
        return [title,count(a,"item"),a.length,...["通过","尺寸受限","需调位"].map(s=>a.filter(r=>r.status===s).length)];
      }))+
    '<p class="note">只计入 AE 可选自制件、采购件与 AE 联动专项。普钢与不锈钢价档分开。灰格不适用，不计入用例。调位补测单独编号，未重复计入主矩阵。</p>'+
    "<h3>逐件执行</h3><ol>"+
    "<li>读取开发库备份，以实际 CAD 引擎生成 15 台基础柜并校验实体。</li>"+
    "<li>通过物料清单命令添加、替换或移除再恢复一个自制件，保留必要依赖。</li>"+
    "<li>对采购件按同样流程核对原价档、数量、定位、门向及配套。</li>"+
    "<li>AE 专项逐项启用。整套内门、锁杆、双锁、灯具支座等按设计联动，未叠加无关选配。</li>"+
    "<li>生成真实三维网格，检查几何、解锁和开关门包络、回位以及孔位清单。移除目标并核对恢复。修复后复测。</li>"+
    "<li>核对模型与数据，归档每组闭门和开门投影。此页复现所存坐标，橙色突出目标，透视柜体便于看内部。</li></ol>"+
    "<h3>尺寸限制</h3>"+rows(["目标","受限组合数"],Array.from(new Set(primary.filter(r=>r.status==="尺寸受限").map(q=>q.name))).map(name=>[name,primary.filter(r=>r.name===name&&r.status==="尺寸受限").length]))+
    "<h3>关键结果</h3><p>贴近柜前沿的扩展轨初始避让 75 mm，已保存的位置维持原值。550 mm 高柜的 MS821 可试装上移 15 mm。保留原规则的改尺寸检查共 "+changes.size+" 次。</p>"+
    rows(["改尺寸结果","次数"],Array.from(new Set([...changes.values()].map(a=>a[1]))).map(t=>[t,[...changes.values()].filter(a=>a[1]===t).length]))+
    "<h3>验收边界</h3><p>开关门投影图以橙色透视显示目标，图中可见的锁舌与加强板可能位于板件背面。可在三维视图关闭「透视柜体」检查内外侧。通过表示所测组合在当前规则下生成目标几何，未发现阻断项。按原图待核的锁扣、焊接、支承、示意件与参考价格仍须核实。开关门按程序包络和运动轨迹校核，画面保留关门与开至 90° 两个状态。未逐件重建生产实体，未做实物试装、出图或混装验收。</p>";
  $("info").showModal();
}
function download(){
  const csv=Uint8Array.from(atob(csv64),c=>c.charCodeAt(0));
  const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");link.href=url;link.download=fit?"AE箱整柜装配复核实测-明细.csv":doors?"AE箱内外门联动实测-明细.csv":combo?"AE箱组合装配实测-明细.csv":"AE箱逐件装配结果.csv";
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
}
async function boot(){
  const data=JSON.parse(new TextDecoder().decode(await inflate(encoded)));
  fit=!!data.fit;
  doors=!!data.doors;
  combo=!!data.combo;selection=data.selection??[];
  if(combo){
    for(const key of Object.keys(category))delete category[key];
    Object.assign(category,doors?{O:"重点",C:"基柜",R:"联动",V:"边界"}:{C:"组合",V:"专项",R:"改尺寸",O:"订单"});
    Object.assign(tone,{"直接通过":"ok","调整后通过":"tune","已拦截":"warn","避让前":"warn"});
    Object.assign(signs,{"直接通过":"✓","调整后通过":"↕","已拦截":"!"});
  }
  if(fit){
    for(const k of Object.keys(category))delete category[k];
    Object.assign(category,{A:"六组组合",R:"变更",V:"撤孔与配套",O:"专项"});
    Object.assign(tone,{"装配通过":"ok","规格不适用":"warn","存在干涉":"bad","技术待核":"pending"});
    Object.assign(signs,{"装配通过":"✓","规格不适用":"–","存在干涉":"×","技术待核":"核"});
    $("metrics").classList.add("fit");
    $("legend").innerHTML=["装配通过","调整后通过","技术待核","规格不适用","存在干涉"].map(k=>'<span><mark class="'+tone[k]+'"></mark>'+k+'</span>').join("")+
      '<span>灰色未安排</span><span class="fill"></span><span id="amount"></span>';
  }
  all=data.rows;store=data.store;csv64=data.csv;
  primary=all.filter(q=>!q.source);
  if(fit){
    // Keep each A01–A06 family together even when the source is grouped by base.
    const order=Object.keys(category);
    primary.sort((a,b)=>order.indexOf(a.phase)-order.indexOf(b.phase)||
      (a.phase==="A"?a.code.localeCompare(b.code):0));
  }
  adjusted=new Map(all.filter(q=>q.source).map(q=>[q.source,q]));
  records=new Map(all.map(q=>[q.id,q]));
  changes=new Map(data.resize.map(([a,b,v])=>[a,[b,v]]));
  byBase=new Map(primary.map(q=>[q.base,q]));
  $("stamp").textContent=data.stamp.slice(0,16).replace("T"," ")+"　·　本机 61200";
  $("loading").hidden=true;$("root").hidden=false;
  $("search").oninput=e=>{query=e.target.value.trim().toLowerCase();refresh();};
  $("matrix").onclick=e=>{
    const id=e.target.closest("button")?.dataset.id;
    if(id){select(records.get(id));if(innerWidth<=1040)document.querySelector(".preview").scrollIntoView({block:"start"});}
  };
  $("prev").onclick=()=>step(-1);$("next").onclick=()=>step(1);
  $("pose").onclick=()=>{
    if(renderer&&current.motion?.inner&&!opened){opened=true;outerOnly=true;}
    else if(outerOnly){outerOnly=false;}
    else opened=!opened;
    display(current);
  };
  $("fade").onclick=()=>{ghost=!ghost;display(current);};
  $("focus").onclick=()=>{closeup=!closeup;z=1;paint();buttons();};
  $("reset").onclick=resetCamera;
  $("sizes").onclick=()=>info(true);$("method").onclick=()=>info(false);
  $("save").onclick=download;$("close").onclick=()=>$("info").close();
  createRenderer();table();
  select(records.get(fit?"A01L5":doors?"O004":combo?"O006":"A213")||view[0],true);
}
boot().catch(err=>{$("loading").hidden=false;$("loading").textContent="报告读取失败 · "+err.message;});
