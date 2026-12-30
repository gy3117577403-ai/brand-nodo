import type {MobileMesh} from "./sales-mobile-mesh";
import {details,designation,doorText,headings,materials,numeral,type Gallery} from "./sales-gallery";
import {book,clip,decode,format,photograph,publication,save,type RenderClip} from "./sales-gallery-media";

type Manifest=Gallery & {thumbs:string[]};
type Viewer={dispose:()=>void;inspect:(n:number,spot?:number[])=>void;draw:RenderClip;pause:()=>void};
type Payload=string|MobileMesh;
type Action="pdf"|"contact"|"door"|"explode";
type Events=Record<Action,number>&{views:number[];seconds:number};
const by=(id:string)=>document.getElementById(id)!;
const btn=(id:string)=>by(id) as HTMLButtonElement;
const image=(id:string)=>by(id) as HTMLImageElement;
const reduced=matchMedia("(prefers-reduced-motion:reduce)");
function make<K extends keyof HTMLElementTagNameMap>(tag:K,text="",style=""){
  const e=document.createElement(tag);e.textContent=text;if(style)e.className=style;return e;
}
function action(name:string,onClick:()=>void,style=""){
  const element=make("button",name,style);element.onclick=onClick;return element;
}
async function copy(s:string,target:HTMLElement){
  try{await navigator.clipboard.writeText(s);return true;}catch{
    const el=make("textarea");el.value=s;target.append(el);el.select();
    try{return document.execCommand("copy");}catch{return false;}finally{el.remove();}
  }
}
const connection=(navigator as Navigator&{connection?:{saveData?:boolean;effectiveType?:string};deviceMemory?:number});
function economical(){
  return connection.connection?.saveData||/2g|3g/.test(connection.connection?.effectiveType||"")||
    (connection.deviceMemory||8)<=2||(navigator.hardwareConcurrency||8)<3;
}

export function galleryPhone(initial:Manifest,load:(slot:number,piece:number)=>Promise<Payload>,
  mount:(m:MobileMesh,spots:number[][],select:(feature:number)=>void)=>Viewer,report?:(events:Events)=>void){
  const hall=by("hall"),dock=by("dock"),rail=by("strip"),sheet=by("sheet") as HTMLDialogElement,content=by("content");
  const life=new AbortController(),{signal}=life;
  let info=initial,index=0,serial=0,drawer=0,active:Viewer|undefined,easy=!!economical(),isLite=false;
  let fade=0,tips=0,slow=0,focusTimer=0,first=true,stage=-1,video:AbortController|undefined;
  let last=performance.now(),touched=last;
  const cache=new Map<string,Promise<Payload>>(),photos=new Map<string,Promise<string>>();
  const urls:string[]=[];
  const data=(slot:number,part:number)=>{
    const id=slot+"/"+part;
    if(!cache.has(id))cache.set(id,load(slot,part).catch(e=>{cache.delete(id);throw e;}));
    return cache.get(id)!;
  };
  const current=()=>info.products[index];
  const asset=(slot:number,n:number)=>{
    const mark=info.mark,key=slot+"/"+n+"/"+mark;
    if(!photos.has(key))photos.set(key,data(slot,n+1).then(url=>photograph(url as string,mark)).catch(e=>{photos.delete(key);throw e;}));
    return photos.get(key)!;
  };
  function blank():Events{return {seconds:0,views:info.products.map(()=>0),door:0,explode:0,pdf:0,contact:0};}
  let log=blank();
  function count(k:Action){if(report)log[k]=Math.min(60,log[k]+1);}
  function visit(){if(report)log.views[index]=Math.min(60,log.views[index]+1);}
  function flush(){
    if(!report||!(log.seconds||log.door||log.explode||log.contact||log.pdf||log.views.some(Boolean)))return;
    report(log);log=blank();
  }
  const interval=report?window.setInterval(()=>{
    const now=performance.now();
    if(!document.hidden&&now-touched<=45000)log.seconds=Math.min(60,log.seconds+Math.min(2,Math.round((now-last)/1000)));
    last=now;
    if(log.seconds>=20)flush();
  },1000):0;
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden){flush();video?.abort();}
    last=touched=performance.now();
  },{signal});
  window.addEventListener("pagehide",flush,{signal});
  function wake(){
    touched=performance.now();clearTimeout(fade);hall.classList.remove("reading");
    fade=window.setTimeout(()=>{
      if(sheet.open||!by("guide").hidden||!by("details").hidden||!by("spread").hidden||
        btn("play").getAttribute("aria-pressed")==="true")return;
      hall.classList.add("reading");
    },5200);
  }
  for(const e of ["pointerdown","keydown","focusin","wheel"])hall.addEventListener(e,wake,{signal,passive:true});
  for(const k of ["door","explode"] as const)btn(k).addEventListener("click",()=>{
    if(btn(k).getAttribute("aria-pressed")!=="true")count(k);
  },{signal,capture:true});
  let step=0;
  function dismiss(){clearTimeout(tips);clearTimeout(focusTimer);by("guide").hidden=true;wake();}
  function guide(n=0){
    clearTimeout(tips);clearTimeout(focusTimer);step=n;
    if(n>=3){dismiss();return;}
    by("guide").hidden=false;
    by("guide").dataset.step=String(n);
    const lines=isLite?["轻点切换四种视图","左右滑动选择柜体","点击加载三维可自由旋转"]:
      ["单指旋转，双指缩放","点「开门」查看内部","点「爆炸图」查看装配"];
    if(isLite&&info.products.length<2)lines[1]="轻点配置查看附件";
    by("tip").textContent=lines[n];btn("next").textContent=n===2?"完成":"下一步";
    tips=window.setTimeout(()=>guide(n+1),2800);
  }
  btn("next").onclick=()=>guide(step+1);btn("dismiss").onclick=dismiss;
  btn("help").hidden=false;btn("help").onclick=()=>guide();
  by("stage").addEventListener("pointerdown",dismiss,{signal});
  dock.addEventListener("pointerdown",dismiss,{signal});
  function clear(){
    drawer++;video?.abort();video=undefined;
    for(const url of urls)URL.revokeObjectURL(url);
    urls.length=0;
    content.querySelectorAll("video").forEach(e=>{e.pause();e.removeAttribute("src");e.load();});
    content.replaceChildren();
  }
  function close(){if(sheet.open)sheet.close();clear();wake();}
  btn("shut").onclick=close;
  sheet.oncancel=e=>{e.preventDefault();close();};
  sheet.onclick=e=>{if(e.target===sheet&&e.clientY<sheet.getBoundingClientRect().top)close();};
  function panel(title:string){
    clear();active?.pause();dismiss();by("caption").textContent=title;
    if(!sheet.open)sheet.showModal();sheet.scrollTop=0;return drawer;
  }
  function reveal(){
    if(!reduced.matches)by(isLite?"poster":"stage").animate(
      [{opacity:.55,transform:"translateY(4px)"},{opacity:1,transform:"none"}],{duration:300,easing:"ease-out"});
    if(first){first=false;guide();}wake();
  }
  function heading(){
    const p=current();
    by("title").textContent=p.name;by("project").textContent=info.title;
    const logo=image("logo");logo.hidden=!info.brand?.logo;
    if(info.brand?.logo)logo.src=info.brand.logo;else logo.removeAttribute("src");
    by("order").textContent=numeral(index+1)+" / "+numeral(info.products.length);
    by("outline").textContent=p.size.join(" × ")+" mm"+(p.name===designation(p.door)?"":"  ·  "+doorText(p.door));
    by("foot").textContent=p.partial?"部分附件未展示 · 以双方确认图纸为准":"选型示意 · 以双方确认图纸为准";
    by("mark").hidden=!info.mark;by("mark").textContent=info.mark;
    by("tools").hidden=false;btn("sheets").hidden=!info.permissions.some(Boolean);
    btn("reach").hidden=!info.contact;btn("compare").hidden=info.products.length<2;
    rail.hidden=info.products.length<2;
    rail.replaceChildren();
    info.products.forEach((item,i)=>{
      const control=action("",()=>{if(i!==index)void enter(i);});
      control.setAttribute("aria-pressed",String(i===index));control.setAttribute("aria-label","查看 "+item.name);
      const thumb=make("img");thumb.alt="";thumb.src=info.thumbs[item.slot];
      control.append(thumb,make("span",numeral(i+1)+" "+item.name));rail.append(control);
    });
    const node=rail.children[index] as HTMLElement;
    rail.scrollTo({left:node.offsetLeft-(rail.clientWidth-node.offsetWidth)/2,
      top:node.offsetTop-(rail.clientHeight-node.offsetHeight)/2,behavior:reduced.matches?"auto":"smooth"});
    if(active)window.dispatchEvent(new Event("resize"));
  }
  function poster(url:string){
    const el=image("poster");el.src=url;by("posterview").hidden=false;
    by("stage").hidden=by("labels").hidden=true;by("hint").classList.add("dim");
  }
  async function still(n:number){
    const id=serial;stage=n;
    const row=by("liteviews");row.replaceChildren();
    ["整柜","开门","爆炸图","尺寸"].forEach((s,i)=>{
      const b=action(s,()=>{if(i===1)count("door");if(i===2)count("explode");void still(i);});
      b.setAttribute("aria-pressed",String(i===n));row.append(b);
    });
    try{
      const photo=await asset(current().slot,n);
      if(id===serial&&stage===n&&isLite){poster(photo);by("mark").hidden=true;reveal();}
    }catch{if(id===serial)by("foot").textContent="图片暂未载入，点视图可重试";}
  }
  function light(reason=""){
    serial++;clearTimeout(slow);active?.dispose();active=undefined;isLite=true;
    by("controls").hidden=true;by("lite").hidden=false;poster(info.thumbs[current().slot]);
    if(reason)by("foot").textContent=reason;
    void still(0);
  }
  function lost(){easy=true;light("当前设备已切换至图片预览");}
  by("stage").addEventListener("webglcontextlost",lost,{signal});
  async function enter(next:number,reload=false){
    const p=info.products[next];if(!p||signal.aborted)return;
    const id=++serial;
    clearTimeout(slow);dismiss();close();index=next;
    if(!reload)visit();
    active?.dispose();active=undefined;
    by("details").hidden=by("spread").hidden=true;by("chapter").textContent="";
    (by("amount") as HTMLInputElement).value="83";
    heading();
    if(easy){light("轻量模式 · 可切换为三维");return;}
    isLite=false;by("lite").hidden=true;by("controls").hidden=true;
    poster(info.thumbs[p.slot]);by("foot").textContent="正在载入三维…";
    slow=window.setTimeout(()=>{if(id===serial&&!active)light("网络较慢 · 已切换为图片预览");},6500);
    try{
      const mesh=await data(p.slot,0) as MobileMesh;
      if(id!==serial||signal.aborted)return;
      clearTimeout(slow);
      by("posterview").hidden=true;by("controls").hidden=false;by("stage").hidden=false;
      active=mount(mesh,p.spots,select);heading();reveal();
    }catch{if(id===serial&&!signal.aborted)light("三维暂不可用 · 已切换为图片预览");}
  }
  btn("restore").onclick=()=>{easy=false;void enter(index,true);};
  // Swiping the strip or product header never steals rotation on the model.
  let down:number|undefined;
  const keyline=document.querySelector<HTMLElement>("header .brand")!;
  for(const el of [keyline,by("posterview")]){
    el.onpointerdown=e=>{el.setPointerCapture(e.pointerId);down=e.clientX;};
    el.onpointerup=e=>{
      if(down!=null&&Math.abs(e.clientX-down)>42)void enter(index+(e.clientX<down?1:-1));
      down=undefined;
    };
  }

  function select(id:number){
    const spot=current().spots.find(s=>s[0]===id);
    if(!spot)return;
    close();clearTimeout(focusTimer);
    if(isLite)void still([2,3,9].includes(id)?1:0);
    else active?.inspect(spot[1],spot);
    by("tip").textContent=details[id][0]+" · "+details[id][1];
    by("guide").hidden=false;by("guide").dataset.step="info";step=2;
    btn("next").textContent="知道了";focusTimer=window.setTimeout(dismiss,5600);
  }
  function featureList(){
    panel("配置与结构");
    const p=current();
    const description=make("div","","spec");
    description.append(make("b",p.name),make("p",[designation(p.door),materials[p.metal]].filter(Boolean).join("　")),
      make("p","宽 × 高 × 深　"+p.size.join(" × ")+" mm"));
    if(info.brand?.company)description.append(make("p",info.brand.company));
    content.append(description);
    for(const id of p.features){
      const row=action("",()=>select(id),"feature");
      row.append(make("b",details[id][0]+"　›"),make("span",details[id][1]));content.append(row);
    }
    content.append(action(isLite?"加载三维":"切换图片模式",()=>{
      close();easy=!isLite;void enter(index,true);
    },"primary"));
    if(p.partial)content.append(make("p","部分附件未展示，以双方确认图纸为准。"));
  }
  btn("features").onclick=featureList;
  btn("compare").onclick=()=>{
    panel("产品对比");
    const area=make("div","","versus");
    const pair=[index,index===0?1:0];
    function compare(){
      area.replaceChildren();
      for(const [i,n] of pair.entries()){
        const p=info.products[n],other=info.products[pair[1-i]],col=make("section");
        const select=make("select");select.setAttribute("aria-label",i?"右侧产品":"左侧产品");
        info.products.forEach((entry,k)=>{
          const option=make("option",numeral(k+1)+" "+entry.name);
          option.value=String(k);option.selected=k===n;option.disabled=k===pair[1-i];select.append(option);
        });
        select.onchange=()=>{pair[i]=Number(select.value);compare();};
        const art=make("img");art.alt=p.name;art.src=info.thumbs[p.slot];
        void asset(p.slot,0).then(url=>{if(art.isConnected)art.src=url;}).catch(()=>{});
        col.append(select,art);
        const facts=(m:typeof p)=>[doorText(m.door),materials[m.metal]||"—",...m.size.map(v=>v+" mm")];
        const values=facts(p),ref=facts(other);
        for(const [k,label] of ["门型","板材","宽","高","深"].entries()){
          const row=make("p","",values[k]===ref[k]?"":"different");
          row.append(make("span",label),make("b",values[k]));col.append(row);
        }
        const list=make("div","","tags");
        for(const f of p.features)list.append(make("span",details[f][0],other.features.includes(f)?"":"different"));
        col.append(list);
        if(p.partial)col.append(make("small","部分附件未展示"));
        col.append(action("查看此柜",()=>void enter(n)));area.append(col);
      }
    }
    compare();content.append(area,make("p","青色标出不同项。对比仅列出本次展示的配置。"));
  };
  btn("reach").onclick=()=>{
    const c=info.contact;if(!c)return;
    panel("联系销售");count("contact");
    const section=make("div","","contact");
    const result=make("p");result.setAttribute("role","status");
    section.append(make("h3",c.name),make("p",info.brand?.company||info.title));
    for(const [name,value] of [["电话",c.phone],["微信号",c.wechat]]){
      if(!value)continue;
      const row=make("div","","contact-row");
      row.append(make("span",name+"　"+value),action("复制",async()=>{
        result.textContent=await copy(value,content)?"已复制"+name:"请长按上方"+name+"复制。";
      }));
      section.append(row);
    }
    if(c.phone){
      const dial=make("a","拨打电话","primary");
      dial.href="tel:"+c.phone.replace(/[ -]/g,"");
      if(window.parent===window)section.append(dial);
      else section.append(make("small","内部预览仅展示号码，不发起拨号。"));
    }
    if(c.qr){
      const picture=make("img","","qr");picture.src=c.qr;picture.alt="微信名片二维码";
      const open=action("",()=>{picture.classList.toggle("zoom");},"zoom-button");
      open.append(picture);section.append(open,action("保存微信二维码",()=>save(c.qr,"微信名片.jpg")));
    }
    section.append(result);content.append(section);
  };
  const videos=new Map<string,Blob>(),books=new Map<string,string[]>();
  const urlFor=(file:Blob)=>{const url=URL.createObjectURL(file);urls.push(url);return url;};
  function library(){
    panel("方案资料");
    const p=current(),id=index;
    content.append(make("p",p.name+"　·　"+doorText(p.door)));
    const idFor=(category:number)=>numeral(id+1)+"-"+["图片","演示","方案"][category];
    function exhibit(kind:number){
      const flag=info.permissions[kind];if(!flag)return;
      const caption=["高清图片","演示视频","PDF 方案书"][kind];
      const sequence=panel(caption);
      const valid=()=>drawer===sequence&&id===index&&!signal.aborted;
      const msg=make("p","正在准备 "+p.name+"…");msg.setAttribute("role","status");
      content.append(action("‹ 全部资料",library,"back"),msg);
      const source=(i:number)=>asset(p.slot,i);
      const file="AE-"+idFor(kind);
      async function get(){
        if(kind===0){
          for(const [n,s] of headings.entries()){
            const url=await source(n);if(!valid())return;
            const title=make("div","","media-title"),img=make("img","","photo");img.alt=s;img.src=url;
            title.append(make("b",s));
            if(flag===2)title.append(action("保存图片",()=>save(url,file+"-"+s+".jpg")));
            content.append(title,img);
          }
          msg.remove();return;
        }
        const tag=JSON.stringify([id,info.title,info.mark,p]);
        if(kind===2){
          let pages=books.get(tag);
          if(!pages){
            pages=[];
            for(let k=0;k<4;k++){
              const url=await source(k);if(!valid())return;
              pages.push(await publication(info,p,k,url));if(!valid())return;
              msg.textContent="方案书　"+(k+1)+" / 4";
            }
            books.clear();books.set(tag,pages);
          }
          if(!valid())return;
          msg.textContent="共 4 页　·　"+p.name;
          if(flag===2){
            const fileData=await book(pages);if(!valid())return;
            const url=urlFor(fileData);
            content.append(action("下载 PDF",()=>{save(url,file+".pdf");count("pdf");flush();},"primary"));
          }
          for(const [n,url] of pages.entries()){
            const img=make("img","","photo");img.src=url;img.alt=headings[n];content.append(img);
          }
          return;
        }
        const pics=await Promise.all(headings.map(async(_,i)=>decode(await source(i))));
        if(!valid())return;
        const preview=make("div","","film");
        pics.forEach((img,i)=>{img.alt=headings[i];img.style.animationDelay=i*3.5+"s";preview.append(img);});
        content.append(preview);
        if(!format()){
          msg.textContent="当前浏览器仅支持轮播预览。请用系统浏览器打开，或联系销售获取视频。";
          return;
        }
        let fileData=videos.get(tag);
        if(!fileData){
          video=new AbortController();
          const data=await clip(p,pics,info.mark,active?.draw,video.signal,n=>{
            if(valid())msg.textContent="正在生成演示视频　"+n+"%";
          });
          if(!valid())return;
          videos.clear();videos.set(tag,data);fileData=data;
        }
        const url=urlFor(fileData);
        const player=make("video");player.src=url;player.controls=true;player.playsInline=true;
        player.muted=true;player.loop=true;player.poster=pics[0].src;
        if(flag===1){player.setAttribute("controlsList","nodownload");player.oncontextmenu=e=>e.preventDefault();}
        preview.replaceWith(player);msg.textContent=p.name;
        void player.play().catch(()=>{});
        if(flag===2)content.append(action("保存视频",()=>save(url,file+(fileData.type==="video/mp4"?".mp4":".webm")),"primary"));
      }
      void get().catch(()=>{if(valid()){
        msg.textContent="资料未能完整载入，请回到此页重试。";
        content.append(action("重试",()=>exhibit(kind)));
      }});
    }
    for(const [n,label] of ["高清图片","演示视频","PDF 方案书"].entries()){
      const flag=info.permissions[n];
      if(!flag)continue;
      const row=action("",()=>exhibit(n),"resource");
      row.append(make("b",label),make("span",flag===1?"在线查看　›":"查看与下载　›"));content.append(row);
    }
    content.append(make("small","资料与当前展示版本一致。实际生产以双方确认图纸为准。"));
  }
  btn("sheets").onclick=library;
  void enter(0);
  return {
    revise(next:Manifest){
      const reset=next.products.length!==info.products.length||next.products.some((p,i)=>p.slot!==info.products[i]?.slot);
      close();books.clear();videos.clear();photos.clear();info=next;
      if(reset){void enter(0);return;}
      heading();if(isLite)void still(stage<0?0:stage);
    },
    dispose(){
      if(signal.aborted)return;
      serial++;life.abort();flush();clearInterval(interval);
      close();dismiss();clearTimeout(fade);clearTimeout(focusTimer);clearTimeout(slow);
      active?.dispose();cache.clear();photos.clear();videos.clear();books.clear();
      by("posterview").hidden=true;image("poster").removeAttribute("src");
      rail.replaceChildren();by("liteviews").replaceChildren();image("logo").removeAttribute("src");
      sheet.oncancel=sheet.onclick=null;
      for(const el of [keyline,by("posterview")])el.onpointerup=el.onpointerdown=null;
      for(const id of ["project","title","outline","mark","order"])by(id).textContent="";
      for(const id of ["help","restore","compare","features","sheets","reach","next","dismiss","shut"])btn(id).onclick=null;
      hall.classList.remove("reading");
    }
  };
}
