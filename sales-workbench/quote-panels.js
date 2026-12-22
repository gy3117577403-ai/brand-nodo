"use strict";
window.quoteDiscussion=async function quoteDiscussion(root,{id,read,write,href,escape:e,modified,onRead,lock,person}){
  const q=s=>root.querySelector(s), button=(name,key)=>`<button type="button" data-note="${key}">${e(name)}</button>`;
  root.innerHTML=`<div class="notes-list"></div><p role="alert" class="notes-status">正在读取评论…</p><div class="notes-compose"></div>`;
  const list=q(".notes-list"),box=q(".notes-compose"),status=q(".notes-status");
  let tags=new Map(),key="",last="",pending=false;
  let reply="";
  list.onclick=ev=>{
    const b=ev.target.closest("[data-reply]");
    if(!b||pending)return;
    q("[data-note=start]")?.click();
    const editor=q("textarea"),quote=q(".notes-reply");
    if(!editor||!quote)return;
    reply=b.dataset.reply;
    quote.hidden=false;quote.firstElementChild.textContent=reply;
    editor.dispatchEvent(new Event("input"));editor.focus();
  };
  const warn=error=>{status.textContent=error.message;};
  function draw(data,append=false){
    if(!root.isConnected)return;
    const items=data.items;
    status.textContent="";
    if(!append)list.replaceChildren();
    q("[data-note=more]")?.remove();
    list.insertAdjacentHTML("beforeend",items.map(m=>`<article class="notes-item">
      <strong>${person?person(m.author):e(m.author)}</strong>${m.mentioned?"<b>提到了我</b>":""}
      <time>${e(new Date(m.at).toLocaleString("zh-CN",{hour12:false}))}</time>
      <div>${m.mentions.map(n=>`<b>@${e(n)}</b> `).join("")}${e(m.body)}</div>
      ${m.file?(data.files===false?`附件 · ${e(m.file)}`:`<a href="${e(href(m.id))}" download>${e(m.file)}</a>`):""}
      ${person&&data.writable?`<button type="button" data-reply="${e("回复 "+m.author+"「"+Array.from((m.body||m.file||"").replace(/\s+/g," ")).slice(0,60).join("")+"」")}">回复</button>`:""}
      </article>`).join("")||'<p class="notes-empty">暂无评论</p>');
    if(data.more){
      list.insertAdjacentHTML("beforeend",button("加载更多","more"));
      q("[data-note=more]").onclick=async ev=>{
        const b=ev.currentTarget;b.disabled=true;
        try{const next=await read(items.at(-1).id);if(b.isConnected)draw(next,true);}
        catch(err){warn(err);b.disabled=false;}
      };
    }
    const unread=items.filter(m=>m.unread).map(m=>m.id);
    if(unread.length&&onRead)write({id,action:"readComments",ids:unread}).then(r=>{if(root.isConnected)onRead(r.unread);}).catch(warn);
  }
  function compose(data){
    reply="";
    if(!data.writable){box.textContent="归档评论仅供查看";return;}
    box.innerHTML=button("发表评论","start");
    q("[data-note=start]").onclick=()=>{
      box.innerHTML=`${person?'<div class="notes-reply" hidden><span></span>'+button("取消回复","unquote")+'</div>':""}<div class="notes-tags"></div><textarea maxlength="2000" aria-label="评论内容" placeholder="Ctrl+Enter 发送评论，支持 @成员"></textarea>
        <div class="notes-pick" hidden><input type="search" aria-label="搜索可见成员" placeholder="搜索可见成员"><div></div></div>
        <div class="notes-controls">${button("@成员","people")}${data.files===false?"":`<label>添加附件<input type="file" accept=".png,.jpeg,.jpg,.webp,.dwg,.dxf,.pdf,.stp,.step" aria-label="评论附件"></label>`}
        ${button("取消","cancel")}${button("发送","send")}</div><div class="notes-file"></div>`;
      const editor=q("textarea"), send=q("[data-note=send]"), file=q("input[type=file]"), picker=q(".notes-pick"), search=q("input[type=search]");
      if(person)q("[data-note=unquote]").onclick=()=>{reply="";q(".notes-reply").hidden=true;refresh();editor.focus();};
      function refresh(){
        const selected=file?.files[0];
        editor.maxLength=2000-(reply?reply.length+1:0);
        send.disabled=pending||(!editor.value.trim()&&!selected);
        q(".notes-file").innerHTML=selected?e(selected.name)+" "+button("移除","remove"):"";
        if(selected)q("[data-note=remove]").onclick=()=>{file.value="";refresh();};
        q(".notes-tags").innerHTML=[...tags].map(([k,n])=>`<button type="button" data-tag="${e(k)}">@${e(n)} ×</button>`).join("");
        modified(!!(editor.value.trim()||selected||tags.size||reply));
      }
      function find(){
        const rows=Object.entries(data.choices).filter(([k,n])=>!tags.has(k)&&n.toLowerCase().includes(search.value.trim().toLowerCase()));
        picker.lastElementChild.innerHTML=rows.map(([k,n])=>`<button type="button" data-person="${e(k)}">${e(n)}</button>`).join("")||"没有可提及的成员";
      }
      function choose(){picker.hidden=false;search.value="";find();search.focus();}
      q("[data-note=people]").onclick=()=>picker.hidden?choose():(picker.hidden=true);
      q(".notes-tags").onclick=ev=>{if(ev.target.dataset.tag){tags.delete(ev.target.dataset.tag);find();refresh();}};
      search.oninput=find;
      picker.onclick=ev=>{
        const k=ev.target.dataset.person;if(!k)return;
        if(tags.size>=20){status.textContent="每条评论最多提及 20 人。";return;}
        tags.set(k,data.choices[k]);picker.hidden=true;editor.value=editor.value.replace(/@$/,"");refresh();editor.focus();
      };
      box.onkeydown=ev=>{
        if(ev.isComposing)return;
        if(ev.key==="Escape"&&!picker.hidden){ev.preventDefault();picker.hidden=true;editor.focus();}
        if(ev.key==="Enter"&&ev.ctrlKey){ev.preventDefault();send.click();}
        if(ev.key==="Enter"&&ev.target===search){ev.preventDefault();picker.querySelector("button")?.click();}
      };
      editor.oninput=ev=>{refresh();if(ev.data==="@")choose();};
      if(file)file.onchange=refresh;
      q("[data-note=cancel]").onclick=()=>{tags.clear();modified(false);status.textContent="";compose(data);};
      send.onclick=async()=>{
        if(pending)return;
        pending=true;lock(true);box.inert=true;send.disabled=true;status.textContent="正在发送…";
        try{
          const body=((reply?reply+"\n":"")+editor.value.trim()).trim(),mentions=[...tags.keys()],f=file?.files[0];
          if(body.length>2000)throw new Error("评论连同引用最多 2000 字，请缩短后发送。");
          let attachment;
          if(f){
            if(!f.size||f.size>4*1024*1024)throw new Error("请添加不超过 4 MB 的非空文件。");
            const content=await new Promise((resolve,reject)=>{
              const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(",")[1]);
              reader.onerror=()=>reject(new Error("文件无法读取，请重新选择。"));reader.readAsDataURL(f);
            });
            attachment={name:f.name,size:f.size,content};
          }
          if(!root.isConnected)return;
          const stamp=JSON.stringify([body,mentions,f?.name,f?.size,f?.lastModified]);
          if(stamp!==last){key=crypto.randomUUID();last=stamp;}
          const next=await write({id,action:"comment",commentId:key,body,mentions,file:attachment});
          if(root.isConnected){
            last="";tags.clear();modified(false);draw(next);compose(next);list.scrollTop=0;
          }
        }catch(err){warn(err);}
        finally{pending=false;lock(false);box.inert=false;if(send.isConnected)refresh();}
      };
      refresh();editor.focus();
    };
  }
  try{const data=await read("");if(root.isConnected){draw(data);compose(data);}}
  catch(err){warn(err);}
};

window.quotePrint={
  page(layout={}){
    const paper=["A3","A4","A5"].includes(layout.paper)?layout.paper:"A4";
    const direction=layout.orientation==="landscape"?"landscape":"portrait";
    return `@page{size:${paper} ${direction};margin:14mm} .quote-output{color:#222;font:14px/1.6 "Microsoft YaHei",sans-serif}.quote-output table{width:100%;border-collapse:collapse}.quote-output h1{font-size:19px;margin:8px 0 20px}.quote-output th,.quote-output td{text-align:left;border:1px solid #c4cbd1;padding:8px;white-space:pre-wrap;overflow-wrap:anywhere}.quote-output th{width:30%}.quote-output tr{break-inside:avoid}.quote-output p{font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}`;
  },
  markup(tool,labels,value,escape){
    const layout=tool.layout||{};
    const rows=tool.fields.map(k=>[labels[k],value(k)]).filter(([,v])=>!layout.hideEmpty||!(v==null||v===""||v==="—"));
    return `<article class="quote-output"><h1>${escape(layout.title||tool.name)}</h1><table>${rows.map(([n,v])=>`<tr><th>${escape(n)}</th><td>${escape(v??"—")}</td></tr>`).join("")}</table>${layout.footer?`<p>${escape(layout.footer)}</p>`:""}</article>`;
  }
};
document.addEventListener("click",ev=>{
  const action=ev.composedPath()[0]?.closest?.("[data-tree-open]");
  if(!action)return;
  for(const item of action.closest(".q-levels").querySelectorAll("details"))item.open=action.dataset.treeOpen==="yes";
});
window.quotePanels=Object.freeze({
  passes:(values,where=[],logic="all")=>!where.length||where[logic==="any"?"some":"every"](({key,op,value})=>{
    if(!Object.hasOwn(values,key))return false;
    const raw=values[key],actual=String(raw??"").trim().toLocaleLowerCase(),target=value.toLocaleLowerCase();
    if(op==="empty")return !actual;
    if(op==="filled")return !!actual;
    const isAmount=key.endsWith("Cents"),numeric=isAmount||key==="progress",date=["createdAt","submittedAt","updated","due"].includes(key);
    const src=numeric&&actual?String(Number(actual)/(isAmount?100:1)):date&&target.length===10?actual.slice(0,10):actual;
    if(op==="has"||op==="lacks")return src.includes(target)===(op==="has");
    if(op==="starts")return src.startsWith(target);
    if(op==="ends")return src.endsWith(target);
    if(numeric&&(!actual||!Number.isFinite(Number(target))))return false;
    const cmp=numeric?Number(src)-Number(target):src.localeCompare(target,"zh-CN",{numeric:true});
    return {eq:cmp===0,ne:cmp!==0,gt:cmp>0,ge:cmp>=0,lt:cmp<0,le:cmp<=0}[op];
  }),
  compare:(a,b,rules)=>{
    for(const {key,order} of rules){
      if(!key)continue;
      const diff=String(a[key]??"").localeCompare(String(b[key]??""),"zh-CN",{numeric:true});
      if(diff)return order==="desc"?-diff:diff;
    }
    return 0;
  },
  groupRules(style,group,columns){
    const rules=style.groupRules??(group?[{key:group,order:"asc"}]:[]);
    return rules.filter(r=>columns.includes(r.key));
  },
  summaryRules(style,columns){
    const rules=style.summaries??(style.summary?[{key:style.summary,metric:style.metric||"sum"}]:[]);
    return rules.filter(r=>columns.includes(r.key));
  },
  summarize(rows,rules,labels,get,display,e){
    const metrics={filled:"已填写",empty:"未填写",sum:"求和",avg:"平均值",min:"最小值",max:"最大值"};
    return rules.map(({key,metric})=>{
      const allowed=rows.map(get).filter(r=>Object.hasOwn(r,key)).map(r=>r[key]);
      if(!allowed.length)return "";
      const supplied=allowed.filter(v=>v!=null&&v!==""&&(!Array.isArray(v)||v.length));
      let value;
      if(metric==="filled")value=supplied.length;
      else if(metric==="empty")value=allowed.length-supplied.length;
      else{
        const nums=supplied.filter(Number.isFinite);
        if(!nums.length)value="—";
        else{
          let result=metric==="max"||metric==="min"?nums.reduce((a,b)=>Math[metric](a,b)):
            nums.reduce((a,b)=>a+b,0)/(metric==="avg"?nums.length:1);
          if(key==="progress")result=Math.round(result*100)/100;
          value=display(key,result);
        }
      }
      return `<span>${e(labels[key])}　${metrics[metric]} ${e(String(value))}</span>`;
    }).filter(Boolean).join("　　");
  },
  grouped(rows,rules,options,read,header,leaf){
    function branch(items,depth){
      const rule=rules[depth];
      if(!rule)return leaf(items);
      const {key,order}=rule,groups=new Map();
      for(const r of items){
        const name=String(read(r,key)??"");
        if(!groups.has(name))groups.set(name,[]);
        groups.get(name).push(r);
      }
      const entries=[...groups],choices=options[key]||[];
      if(order!=="default")entries.sort(([a],[b])=>(order==="desc"?-1:1)*a.localeCompare(b,"zh-CN",{numeric:true}));
      else if(choices.length){
        const rank=x=>choices.includes(x)?choices.indexOf(x):choices.length;
        entries.sort(([a],[b])=>rank(a)-rank(b));
      }
      return entries.map(([name,children])=>header(key,name,depth,children)+branch(children,depth+1)).join("");
    }
    return branch(rows,0);
  },
  levels(items,style,fields,format,render,e){
    const tools='<div class="q-tree-tools"><button type="button" data-tree-open="yes">全部展开</button><button type="button" data-tree-open="no">全部收起</button></div>';
    if(style.treeSource==="parent"){
      const ids=new Set(items.map(r=>r.id)),seen=new Set(),children=new Map();
      for(const r of items){
        const key=ids.has(r.parentId)?r.parentId:null;
        if(!children.has(key))children.set(key,[]);
        children.get(key).push(r);
      }
      function draw(r,depth){
        if(seen.has(r.id))return "";
        seen.add(r.id);
        const sub=children.get(r.id);
        if(!sub?.length)return render(r);
        const caption=format(r,style.label||style.head);
        return `<details ${style.expanded?"open":""}><summary>${e(caption||"上级报价")} <em>${sub.length} 份下级</em></summary>${render(r)}
          <div class="q-subtree">${depth<80?sub.map(t=>draw(t,depth+1)).join(""):""}</div></details>`;
      }
      return `<div class="q-levels q-related">${tools}${[...(children.get(null)||[]),...items].map(r=>draw(r,0)).join("")}</div>`;
    }
    function branch(rows,depth){
      const key=style.levels[depth];
      if(!key)return rows.map(render).join("");
      const groups=new Map();
      for(const r of rows){
        const name=format(r,key);
        if(!groups.has(name))groups.set(name,[]);
        groups.get(name).push(r);
      }
      return [...groups].map(([name,list])=>`<details ${style.expanded?"open":""}>
        <summary><small>${e(fields[key])}</small> ${e(name||"未分类")} <em>${list.length}</em></summary>${branch(list,depth+1)}</details>`).join("");
    }
    return `<div class="q-levels">${tools}${branch(items,0)}</div>`;
  },
  cover(row,source,url,e){
    if(!source||!row.covers?.length||(source!=="first"&&!row.covers.includes(source)))return "";
    return `<img referrerpolicy="same-origin" alt="项目原始资料封面" loading="lazy" class="q-cover" src="${e(url)}">`;
  },
  progress(row,style){
    const value=row[style.progress];
    return style.progress&&Number.isInteger(value)&&value>=0&&value<=100?value+"%":"";
  }
});
