"use strict";
const $=id=>document.getElementById(id), T=window.THREE;
const pressed=(el,on)=>el.setAttribute("aria-pressed",String(!!on));
const el=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text});
const num=n=>n.toLocaleString("zh-CN");
const children=id=>Array.from($(id).children);
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
const bytes=s=>{
  const raw=atob(s),a=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)a[i]=raw.charCodeAt(i);
  return a;
};
const inflate=s=>new Response(new Blob([bytes(s)]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
const geometry=new Map(),materials=new Map();
let data,filter="original",rows,cur,idx=0,old=false,pose=1;
let renderer,camera,scene,focus=false,fade=true,spin,pitch,zoom,run=0;

function shape(code){
  if(!geometry.has(code))geometry.set(code,inflate(data.store[code]).then(buf=>{
    const [n,m]=new Uint32Array(buf,0,2),g=new T.BufferGeometry();
    g.setAttribute("position",new T.BufferAttribute(new Float32Array(buf,8,3*n),3));
    if(m)g.setIndex(new T.BufferAttribute(new Uint32Array(buf,8+12*n,m),1));
    g.computeBoundingBox();
    return g;
  }));
  return geometry.get(code);
}
function mat(part,color){
  const faint=fade&&!part;
  const key=part?(old?"conflict":"option"):faint?"faded":color;
  if(!materials.has(key)){
    const m=new T.MeshStandardMaterial({color:part?(old?0xe25432:0x018785):faint?0x7890a6:color,
      transparent:faint,opacity:faint?.16:1,depthWrite:!faint,roughness:.76,flatShading:true,side:T.DoubleSide});
    m.forceSinglePass=faint;
    materials.set(key,m);
  }
  return materials.get(key);
}
function fallback(){
  renderer?.domElement.remove();renderer=null;
  for(const k of ["fade","focus","reset"])$(k).hidden=true;
  $("gesture").textContent="当前设备显示采样投影，可切换关门和开门";
}
function setup(){
  try{
    renderer=new T.WebGLRenderer({antialias:true,alpha:true});
    renderer.setPixelRatio(Math.min(2,devicePixelRatio));
    camera=new T.OrthographicCamera(-1,1,1,-1,.1,12000);
    const node=renderer.domElement;
    $("stage").prepend(node);
    node.setAttribute("aria-label","复测三维模型，拖动旋转，滚轮缩放");
    node.addEventListener("webglcontextlost",()=>{fallback();draw()});
    let anchor;
    node.onpointerdown=e=>{node.setPointerCapture(e.pointerId);anchor=e};
    node.onlostpointercapture=()=>anchor=null;
    node.onpointermove=e=>{
      if(!anchor)return;
      spin-=(e.clientX-anchor.clientX)*.009;
      pitch=clamp(pitch+(e.clientY-anchor.clientY)*.009,-1.5,1.5);
      anchor=e;paint();
    };
    node.onwheel=e=>{e.preventDefault();zoom=clamp(zoom*Math.exp(-e.deltaY*.001),.4,15);paint()};
    node.ondblclick=reset;
    new ResizeObserver(paint).observe($("stage"));
    $("gesture").textContent="拖动旋转 · 滚轮缩放 · 双击复位";
  }catch{fallback()}
}
function paint(){
  if(!renderer||!scene)return;
  const w=$("stage").clientWidth,h=$("stage").clientHeight;
  if(!w||!h)return;
  renderer.setSize(w,h,false);
  const boxes=scene.children.filter(o=>o.isMesh&&(!focus||o.userData.part));
  if(!boxes.length)return;
  const centre=new T.Box3(),v=new T.Vector3();
  for(const o of boxes)centre.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrix));
  const target=centre.getCenter(v);
  camera.up.set(0,0,1);
  camera.position.set(Math.sin(spin)*Math.cos(pitch),-Math.cos(spin)*Math.cos(pitch),Math.sin(pitch))
    .multiplyScalar(4800).add(target);
  camera.lookAt(target);camera.updateMatrixWorld();
  const aspect=w/h;
  let span=55;
  for(const o of boxes){
    const {min:a,max:b}=o.geometry.boundingBox;
    for(let i=0;i<8;i++){
      v.set(i&1?a.x:b.x,i&2?a.y:b.y,i&4?a.z:b.z).applyMatrix4(o.matrix).applyMatrix4(camera.matrixWorldInverse);
      span=Math.max(span,Math.abs(v.x)/aspect,Math.abs(v.y));
    }
  }
  const scale=span*1.14/zoom;
  camera.left=-scale*aspect;camera.right=scale*aspect;camera.top=scale;camera.bottom=-scale;
  camera.updateProjectionMatrix();renderer.render(scene,camera);
}
function orient(){
  spin=cur.base[0]==="R"?-.37:.37;pitch=cur.group==="control"?.32:.19;zoom=1;focus=false;
  pressed($("focus"),false);
}
function reset(){orient();paint()}
async function draw(){
  const stamp=++run,p=cur.plans[idx],q=data.scenes[old?cur.id:p.uid],a=q.angles;
  const outer=Math.max(a.left,a.right);
  if(!outer)pose=0;
  if(pose===2&&!a.inner)pose=1;
  if(!renderer&&pose&&a.inner)pose=2;
  pressed($("before"),old);pressed($("after"),!old);pressed($("fade"),fade);
  children("pose").forEach((b,i)=>{
    b.disabled=!!i&&(!outer||(i===2?!a.inner:!renderer&&a.inner));
    pressed(b,i===pose);
  });
  $("caption").classList.toggle("old",old);
  $("caption").textContent=(old?"原装配":"方案 "+(idx+1))+" · "+(!outer?"原位受阻":!pose?"已关门":"外门 "+outer+"°"+(pose===2?" · 内门 "+a.inner+"°":""));
  if(!renderer){
    $("fallback").src="data:image/png;base64,"+q.views[+!!pose];
    $("fallback").hidden=false;return;
  }
  try{
    const gs=await Promise.all(q.shapes.map(s=>shape(s[0])));
    if(run!==stamp)return;
    scene=new T.Scene();
    scene.add(new T.HemisphereLight(0xffffff,0xe5ecf6,1.65));
    for(const [x,y,z,s] of [[2,-4,5,2.15],[-3,4,1,1.1]]){
      const l=new T.DirectionalLight(0xffffff,s);l.position.set(x,y,z);scene.add(l);
    }
    q.shapes.forEach(([,part,col,closed,open,mid],i)=>{
      const o=new T.Mesh(gs[i],mat(part,col));
      o.matrixAutoUpdate=false;o.matrix.fromArray((pose===2?open:pose===1?mid??open:null)??closed);
      o.userData.part=part;scene.add(o);
    });
    paint();
  }catch(e){if(stamp===run){console.warn(e);fallback();draw()}}
}
function detail(){
  const p=cur.plans[idx],q=data.scenes[p.uid],c=p.ctrl,root=$("facts");
  $("tag").textContent=[cur.id,cur.hand,p.result].join(" · ");
  $("name").textContent=cur.name;
  $("problem").textContent="原柜 "+cur.before+" mm。"+cur.reason;
  $("choices").replaceChildren(...cur.plans.map((opt,i)=>{
    const b=el("button",opt.title);pressed(b,idx===i);
    b.onclick=()=>{idx=i;old=false;detail();draw();$("choices").children[i].focus({preventScroll:true})};
    return b;
  }));
  $("action").textContent=p.action;
  $("note").textContent=p.trial||(cur.original?(cur.group==="rail"?
    "需确认换轨。按目标料号核价，原料号和价格保留。":"保留双盒需更改柜体。原柜不自动删件，取放空间需实物核对。"):"保留原柜，应用前核对固定位置。");
  root.replaceChildren();
  const fact=(label,value)=>{
    const d=el("div","");d.append(el("span",label),el("b",value));root.append(d);
  };
  fact("方案柜体",p.base+" · "+p.size);
  if(c.poses){
    fact("允许开内门","外门 ≥ "+c.minimum+"°");
    fact("门控最小间隙",c.meshGap+" mm · 模拟");
    fact("行程开关","释放 "+c.released.join(" / ")+"°");
    fact("灯光","熄 → 亮 → 熄");
  }
  fact("运动采样",num(p.motion)+" 外门"+(p.inner?" / "+num(p.inner)+" 内门":""));
  fact("闭合回锁","通过");
  fact("三角面",num(q.triangles));
  fact("CAD 实测",!p.cad?"本方案未单独出图":p.cad.through?p.cad.through+" 孔贯穿":"无新增孔");
  if(p.cad?.marks)fact("确认后顶板标记",p.cad.marks+" 处");
  const lines=[...new Set(cur.issues),"清单主项（料号 × 数量）",p.bom];
  if(p.notes.length)lines.push("试装时的加工与核价提示",...p.notes);
  if(p.kits.length)lines.push("门控配套",...p.kits);
  if(c.poses)lines.push("试制配套单列待核价，未自动加工。门控采样 "+num(c.poses)+"，网格包络检查 "+num(c.meshChecks)+" 次。");
  if(p.cad?.centres.length)lines.push("确认加工后的孔心（板面坐标，mm）",...p.cad.centres.map(([face,x,y])=>[face,x,y].join(" / ")));
  $("detail").replaceChildren(...lines.map(v=>el("p",v)));
}
function select(index){
  cur=rows[index];idx=0;old=false;pose=1;
  $("prev").disabled=index===0;$("next").disabled=index===rows.length-1;
  $("count").textContent=(index+1)+" / "+rows.length;
  children("list").forEach((b,i)=>pressed(b,i===index));
  const item=$("list").children[index],list=$("list");
  const rect=item.getBoundingClientRect(),bounds=list.getBoundingClientRect();
  if(rect.top<bounds.top||rect.bottom>bounds.bottom)list.scrollTop+=rect.top-bounds.top;
  if(rect.left<bounds.left||rect.right>bounds.right)list.scrollLeft+=rect.left-bounds.left;
  $("more").open=false;$("name").parentElement.scrollTop=0;
  orient();detail();draw();
}
function filterList(){
  const term=$("search").value.trim().toLowerCase(),code=$("base").value;
  rows=data.rows.filter(r=>(filter==="extra"?!r.original:r.original&&(filter==="original"||filter===r.group))
    &&(!code||r.base===code)&&[r.id,r.base,r.name,r.reason,r.hand,r.before,...r.plans.map(p=>p.title)].join(" ").toLowerCase().includes(term));
  $("list").replaceChildren(...rows.map((r,i)=>{
    const b=el("button",r.name);
    b.append(el("span",r.id+" · "+r.hand+" · "+r.before.replaceAll(" ","")));
    b.onclick=()=>select(i);
    return b;
  }));
  $("main").classList.toggle("no-result",!rows.length);
  if(rows.length)select(0);
  else{
    $("list").append(el("p","没有匹配项，请更改筛选"));
    $("count").textContent="0 / 0";$("prev").disabled=$("next").disabled=true;
  }
}
function init(){
  const s=data.stats;
  $("state").textContent="15 组柜体 · "+num(s.plans)+" 个方案完成三维复测";
  $("status").textContent=s.cad+" 次 CAD 生成 · "+s.holes+" 个实孔 · "+num(s.poses)+" 个外门采样姿态 · "+data.date.slice(0,16).replace("T"," ");
  $("metrics").textContent="共 "+s.total+" 条输入。48 条原例复测 "+s.focus+" 个推荐方案，25 条回归复测 "+(s.plans-s.focus)+" 个方案。全部完成闭合回锁，门控专项采样 "+num(s.rig)+" 个姿态，完成 "+num(s.meshes)+" 次网格包络检查。";
  $("method").onclick=()=>{$("basis").open=true;$("basis").scrollIntoView({block:"start"});$("basis").firstElementChild.focus({preventScroll:true})};
  $("export").disabled=false;
  $("export").onclick=()=>{
    const a=el("a",""),url=URL.createObjectURL(new Blob([bytes(data.csv)],{type:"text/csv;charset=utf-8"}));
    a.download="AE-逐方案明细.csv";a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
  };
  for(const code of new Set(data.rows.map(r=>r.base).sort())){
    const r=data.rows.find(v=>v.base===code);
    $("base").add(new Option(code+" · "+r.hand,code));
  }
  for(const [k,title,note] of [["original","原复核场景","按原编号逐项对照"],["rail","扩展轨","同柜换短轨"],["box","双资料盒","换柜保留两盒"],["control","门控全套","试装待技术核对"],["extra","补充回归","同柜与双门对照"]]){
    const b=el("button","");
    const count=data.rows.filter(r=>k==="extra"?!r.original:r.original&&(k==="original"||k===r.group)).length;
    b.append(el("strong",title),el("small",note),el("b",count));
    $("tabs").append(b);pressed(b,k===filter);
    b.onclick=()=>{
      filter=k;children("tabs").forEach(t=>pressed(t,t===b));
      $("base").value="";$("search").value="";filterList();
    };
  }
  $("base").onchange=$("search").oninput=filterList;
  $("prev").onclick=()=>select(rows.indexOf(cur)-1);$("next").onclick=()=>select(rows.indexOf(cur)+1);
  $("before").onclick=()=>{old=true;draw()};
  $("after").onclick=()=>{if(old&&!pose&&!data.scenes[cur.id].angles.release)pose=1;old=false;draw()};
  $("fade").onclick=()=>{fade=!fade;draw()};
  $("focus").onclick=()=>{focus=!focus;zoom=1;pressed($("focus"),focus);paint()};
  $("reset").onclick=reset;
  children("pose").forEach((b,i)=>b.onclick=()=>{pose=i;draw()});
  $("main").hidden=false;setup();filterList();
}
inflate(encoded).then(b=>{data=JSON.parse(new TextDecoder().decode(b));init()}).catch(e=>{
  $("state").textContent="报告加载失败，请重新打开本机报告或使用离线明细。";console.error(e);
});
