/* Employee records are loaded only while the authorized workspace page is visible.
   No personnel data, names or searches belong in history, client storage or telemetry. */
window.NodoStaffDirectory = function (host,navigate) {
  "use strict";
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[c]);
  const glyphs = {
    search:'<circle cx="10.5" cy="10.5" r="6.7"/><path d="m16 16 5 5"/>',
    refresh:'<path d="M20 11a8 8 0 0 0-14-4L3.5 10M3.5 4v6h6M4 13a8 8 0 0 0 14 4l2.5-3M20.5 20v-6h-6"/>',
    right:'<path d="m9 6 6 6-6 6"/>',left:'<path d="m15 6-6 6 6 6"/>',
    group:'<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 8v4m-6 4v-4h12v4"/>',
    lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
    close:'<path d="m6 6 12 12M6 18 18 6"/>',sort:'<path d="m7 9 5-5 5 5m0 6-5 5-5-5"/>',
    up:'<path d="m6 15 6-6 6 6"/>',down:'<path d="m6 9 6 6 6-6"/>'
  };
  const icon = key => `<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" fill="none"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyphs[key]}</svg>`;
  const collator = new Intl.Collator("zh-CN", {numeric:true});
  const filters = [
    ["all","全部",()=>true], ["review","待复核",p=>p.review==="待复核"],
    ["vacant","岗位未填",p=>!p.title], ["same","同名",p=>p.same], ["unknown","暂无复核记录",p=>p.review==="暂无复核记录"], ["checked","已复核",p=>p.review==="已复核"]
  ];
  const find = selector => host.querySelector(selector);
  const normal = s => s.normalize("NFKC").toLowerCase().trim();
  const identity = p => `<span aria-hidden="true" class="sd-avatar" data-color="${p.department%5}">${escape([...p.name][0])}</span>`;
  const review = p => `<span class="sd-status" data-approved="${p.review==="已复核"}" data-pending="${p.review==="待复核"}">${escape(p.review)}</span>`;
  const job = p => escape(p.title) || '<span class="sd-unset">待补充</span>';
  const personLabel = p => `${escape(p.name)}${p.same?'<span class="sd-same">同名</span>':""}`;
  let active=false, controller, expiry, dialog, data, root, people=[], units=[], rows=[], expanded, state, trigger;
  const admin=window.NodoStaffManagement(host,{escape,icon,identity,submit,apply,reload:load,navigate,rows:()=>rows,unit:()=>state?.unit});
  const section=()=>new URLSearchParams(location.search).get("tab")||"directory";
  function resetState() {
    state={unit:root.id,query:"",filter:0,page:1,size:20,sort:"default",direction:1};
    expanded=new Set(units.filter(u=>u.path.length<=2).map(u=>u.id));
  }
  function index(payload) {
    data=payload;
    units=data.units.map((u,id)=>({...u,id,children:[],count:0}));
    root=units.find(u=>u.parent===null);
    for(const u of units) {
      if (u!==root) units[u.parent].children.push(u);
      u.path=[];
      for(let t=u;t!==root;t=units[t.parent]) u.path.unshift(t);
    }
    const same=new Map();
    for(const p of data.people) same.set(p.name,(same.get(p.name)||0)+1);
    people=data.people.map((p,id)=>{
      const dept=units[p.department], path=dept.path.map(x=>x.name);
      for(const u of [root,...dept.path]) u.count++;
      return {...p,id,dept,path,same:same.get(p.name)>1,search:normal([p.name,...path,p.title,...p.extra.map(key=>data.jobs[key]?.name),p.number].join(" "))};
    });
    resetState();
    admin.attach(data,units,people,section());
  }
  const label = u => u===root?"全部员工":u.name;
  const deep = u => u.children.flatMap(c=>[c,...deep(c)]);
  const pathText = p => p.path.join(" / ");
  function renderTree() {
    function node(u) {
      const branch=u.children.length>0, open=expanded.has(u.id);
      const full=u.path.map(x=>x.name).join(" / ")||label(u);
      return `<li><div class="sd-node" data-active="${u.id===state.unit}" style="--depth:${Math.max(0,u.path.length-1)}">
        ${branch&&u!==root?`<button class="sd-icon" type="button" data-expand="${u.id}" aria-expanded="${open}"
          aria-label="${open?"收起":"展开"}${escape(u.name)}">${icon("right")}</button>`:'<span class="sd-spacer"></span>'}
        <button type="button" class="sd-branch" data-unit="${u.id}" aria-pressed="${u.id===state.unit}" title="${escape(full)}">
          <span>${escape(label(u))}</span><small>${u.count}</small></button></div>
        ${branch&&(open||u===root)?`<ul>${u.children.map(node).join("")}</ul>`:""}</li>`;
    }
    const tree=find(".sd-tree"), top=tree.scrollTop;
    tree.innerHTML=`<ul>${node(root)}</ul>`;
    tree.scrollTop=top;
    const allOpen=units.every(u=>!u.children.length||expanded.has(u.id));
    find("[data-action=expand]").textContent=allOpen?"全部收起":"全部展开";
    find("[data-dept]").value=String(state.unit);
  }
  function shell() {
    host.innerHTML=`<div class="sd-wrap">
      ${admin.render()}
      <div class="sd-layout">
        <aside class="sd-panel sd-org" aria-label="组织架构">
          <header><h2>${icon("group")}组织架构</h2><button class="sd-link" type="button" data-action="expand">全部展开</button></header>
          <nav class="sd-tree" aria-label="按部门筛选"></nav>
          <footer>人数含下级部门</footer>
        </aside>
        <section class="sd-panel sd-list" aria-label="员工名单">
          <div class="sd-tools">
            <div class="sd-scope"><h2></h2><span aria-live="polite"></span></div>
            <select data-dept aria-label="选择部门">${[root,...deep(root)].map(u=>`<option value="${u.id}">${escape(u.path.map(a=>a.name).join(" / ")||"全部员工")}（${u.count}）</option>`).join("")}</select>
            <label class="sd-search">${icon("search")}<input type="search" aria-label="搜索员工" maxlength="100" placeholder="搜索姓名、部门或岗位"
               autocomplete="off" spellcheck="false" autocapitalize="off"></label>
          </div>
          <div class="sd-bar"><div class="sd-filters" role="group" aria-label="筛选员工"></div>
            <button class="sd-link" type="button" data-action="reset">重置</button></div>
          <div class="mg-selected" hidden></div>
          <div class="sd-grid" tabindex="0" aria-label="员工名单表格">
            <table aria-label="员工目录"><thead><tr></tr></thead><tbody></tbody></table>
            <div class="sd-empty" hidden><h3>没有匹配的员工</h3><p>请更换关键词或调整部门与筛选条件。</p>
              <button type="button" class="sd-button" data-action="reset">查看全部员工</button></div>
          </div>
          <footer class="sd-footer">
            <span class="sd-summary"></span>
            <div><select aria-label="每页人数" data-size>${[20,50,100].map(n=>`<option value="${n}">每页 ${n} 人</option>`).join("")}</select>
            <button class="sd-icon" type="button" data-page="-1" aria-label="上一页">${icon("left")}</button>
            <span class="sd-pages"></span><button class="sd-icon" type="button" data-page="1" aria-label="下一页">${icon("right")}</button></div>
          </footer>
        </section>
      </div>
    </div>
    <dialog class="sd-dialog" aria-label="员工档案"></dialog>`;
    dialog=find("dialog");
    dialog.addEventListener("close",()=>{if(trigger?.isConnected) trigger.focus({preventScroll:true});trigger=null;});
    dialog.addEventListener("keydown",ev=>{
      if(!ev.altKey&&!ev.ctrlKey&&!ev.metaKey&&["ArrowLeft","ArrowRight"].includes(ev.key)) {
        ev.preventDefault();moveProfile(ev.key==="ArrowRight"?1:-1);
      }
    });
    renderTree(); draw();
  }

  const fields=[["name","姓名"],["department","所属部门"],["title","岗位"],["review","复核状态"]];
  function draw() {
    const u=units[state.unit], words=normal(state.query).split(/\s+/);
    const scope=people.filter(p=>(u===root||p.dept.path.includes(u))&&words.every(w=>p.search.includes(w)));
    rows=scope.filter(filters[state.filter][2]);
    if (state.sort!=="default") {
      const val=p=>state.sort==="department"?pathText(p):p[state.sort];
      rows.sort((a,b)=>Number(!val(a))-Number(!val(b))||collator.compare(val(a),val(b))*state.direction||a.id-b.id);
    }
    const pages=Math.max(1,Math.ceil(rows.length/state.size));
    state.page=Math.min(pages,Math.max(1,state.page));
    const start=(state.page-1)*state.size, visible=rows.slice(start,start+state.size);
    find(".sd-scope h2").textContent=label(u);
    find(".sd-scope h2").title=u.path.map(x=>x.name).join(" / ")||label(u);
    find(".sd-scope span").textContent=rows.length+" 人";
    find(".sd-filters").innerHTML=filters.map(([,title,fn],i)=>`<button type="button" data-filter="${i}"
      aria-pressed="${i===state.filter}">${title}<span>${scope.filter(fn).length}</span></button>`).join("");
    find(".sd-bar [data-action=reset]").disabled=!state.query&&u===root&&!state.filter&&state.sort==="default";
    find("thead tr").innerHTML=fields.map(([key,label])=>{
      const sorted=state.sort===key, asc=state.direction===1;
      return `<th scope="col" aria-sort="${sorted?asc?"ascending":"descending":"none"}">
        ${key==="name"?admin.selectStaff():""}<button type="button" data-sort="${key}">${label}${icon(sorted?asc?"up":"down":"sort")}</button></th>`;
    }).join("")+'<th scope="col"><span class="sr-only">详情</span></th>';
    find("tbody").innerHTML=visible.map(p=>{
      const trail=p.path.slice(0,-1).join(" / ");
      return `<tr data-person="${p.id}">
        <th scope="row">${admin.checkbox(p)}<button type="button" aria-label="查看${escape(p.name)}的档案，${escape(pathText(p))}">
          ${identity(p)}<span>${personLabel(p)}${p.active?"":'<small class="mg-muted">'+escape(p.status)+'</small>'}</span></button></th>
        <td title="${escape(pathText(p))}"><b>${escape(p.dept.name)}</b>${trail?`<small>${escape(trail)}</small>`:""}</td>
        <td>${job(p)}</td><td>${review(p)}</td><td>${icon("right")}</td>
      </tr>`;
    }).join("");
    admin.selection(visible);
    find(".sd-empty").hidden=!!visible.length;
    find(".sd-summary").textContent=rows.length?`第 ${start+1}–${start+visible.length} 名，共 ${rows.length} 人`:"共 0 人";
    find(".sd-pages").textContent=state.page+" / "+pages;
    find('[data-page="-1"]').disabled=state.page===1;
    find('[data-page="1"]').disabled=state.page===pages;
    find("[data-size]").value=String(state.size);
    find(".sd-grid").scrollTop=0;
  }
  function profile(p,tab=0) {
    const index=rows.indexOf(p);
    const names=p.same?people.filter(x=>x!==p&&x.name===p.name):[];
    const prev=dialog.querySelector(":focus")?.dataset.move;
    dialog.dataset.person=String(p.id);
    dialog.innerHTML=`<div class="sd-sheet">
      <header><strong>员工档案</strong><button type="button" class="sd-icon" aria-label="关闭员工档案" data-action="close" autofocus>${icon("close")}</button></header>
      <div class="sd-detail">
        <div class="sd-id">${identity(p)}<div><h2>${personLabel(p)}</h2><p>${escape(p.dept.name)}　·　${job(p)}</p></div></div>
        ${admin.detail(p,tab)}
        ${names.length?`<div class="sd-note"><strong>另有 ${names.length} 名同名员工</strong>
          ${names.map(x=>`<p>${escape(pathText(x))}　·　${job(x)}</p>`).join("")}</div>`:""}
      </div>
      <footer><span>第 ${index+1} 名，共 ${rows.length} 人</span><div>
        <button type="button" class="sd-button" data-move="-1" ${index===0?"disabled":""}>${icon("left")}上一位</button>
        <button type="button" class="sd-button" data-move="1" ${index+1===rows.length?"disabled":""}>下一位${icon("right")}</button>
      </div></footer>
    </div>`;
    if (!dialog.open) dialog.showModal();
    else (dialog.querySelector(`[data-move="${prev}"]:enabled`)||dialog.querySelector(`[data-profile-tab="${tab}"]`)).focus({preventScroll:true});
  }
  function moveProfile(step) {
    const index=rows.indexOf(people[Number(dialog.dataset.person)])+step;
    if (!rows[index]) return;
    const page=Math.floor(index/state.size)+1;
    if (page!==state.page) {state.page=page;draw();}
    trigger=find(`tr[data-person="${rows[index].id}"] button`);
    trigger?.scrollIntoView({block:"nearest"});
    profile(rows[index],Number(dialog.querySelector("[data-profile-tab][aria-pressed=true]")?.dataset.profileTab)||0);
  }
  function chooseUnit(id) {
    state.unit=id;state.page=1;
    for (const u of units[id].path) expanded.add(u.id);
    renderTree();draw();
  }
  host.addEventListener("input",ev=>{
    if (!ev.target.matches(".sd-tools input[type=search]")) return;
    state.query=ev.target.value; state.page=1; draw();
  });
  host.addEventListener("change",ev=>{
    if(ev.target.hasAttribute("data-dept")) chooseUnit(Number(ev.target.value));
    if(ev.target.hasAttribute("data-size")) {
      state.size=Number(ev.target.value); state.page=1; draw();
    }
  });
  host.addEventListener("click",ev=>{
    if(ev.target.closest(".mg-check,.mg-dialog,.mg-layout,[data-mg],.mg-person-picker"))return;
    const tab=ev.target.closest("[data-profile-tab]");
    if(tab)return profile(people[Number(dialog.dataset.person)],Number(tab.dataset.profileTab));
    if(ev.target===dialog) {dialog.close();return;}
    const row=ev.target.closest("tr[data-person]");
    if(row) {
      trigger=row.querySelector("button");
      profile(people[Number(row.dataset.person)]);
      return;
    }
    const b=ev.target.closest("button");
    if (!b) return;
    const {action,move,expand,unit,filter,page,sort}=b.dataset;
    if(action==="refresh") return load();
    if(action==="close") return dialog.close();
    if(move) return moveProfile(Number(move));
    if(action==="reset") {
      const size=state.size;
      resetState(); admin.resetChosen();state.size=size;
      find("input").value="";
      renderTree();draw();find("input").focus();return;
    }
    if(action==="expand") {
      const all=units.every(u=>!u.children.length||expanded.has(u.id));
      expanded=new Set(all?[root.id]:units.map(u=>u.id));
      renderTree();return;
    }
    if(expand!=null) {
      const i=Number(expand);
      if(expanded.has(i)) expanded.delete(i); else expanded.add(i);
      renderTree();find(`[data-expand="${i}"]`)?.focus({preventScroll:true});return;
    }
    if(unit!=null) {
      chooseUnit(Number(unit));find(`[data-unit="${unit}"]`)?.focus({preventScroll:true});return;
    }
    if(filter!=null) {
      state.filter=Number(filter);state.page=1;draw();
      find(`[data-filter="${filter}"]`).focus({preventScroll:true});return;
    }
    if(sort) {
      if(state.sort!==sort) {state.sort=sort;state.direction=1;}
      else if (state.direction===1) state.direction=-1;
      else {state.sort="default"; state.direction=1;}
      state.page=1;draw();find(`[data-sort="${sort}"]`).focus({preventScroll:true});return;
    }
    if(page) {
      state.page+=Number(page);draw();
      if(b.disabled)find(`[data-page="${-Number(page)}"]`)?.focus({preventScroll:true});
    }
  });

  let heldEditor=false,forgetTimer;
  function clear() {
    heldEditor=false;clearTimeout(forgetTimer);
    clearInterval(expiry);
    controller?.abort();
    if(dialog?.open)dialog.close();
    admin.reset();
    host.replaceChildren();
    data=root=trigger=expanded=state=dialog=null;
    units=[];people=[];rows=[];
  }
  function unavailable(status) {
    clear();
    host.innerHTML=`<div class="sd-message" role="status"><h2>员工目录暂不可用</h2><p>${status===401||status===403?
      "请使用管理员账号登录。通过预览切换的账号无法查看员工档案。":"请检查服务连接，或联系管理员核对人员库。"}</p>
      <button type="button" class="sd-button" data-action="refresh">重新读取</button></div>`;
  }
  const request=(signal,method="GET",body)=>fetch("/api/workspace/staff-directory/manage",{
    signal,method,cache:"no-store",credentials:"same-origin",headers:{"X-NODO-Request":"staff-directory",
      ...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined
  });
  async function submit(body) {
    const signal=controller.signal;
    const inspect=["accountCheck","accountPreview","verify"].includes(body.action);
    let response;
    try {response=await request(signal,"POST",body);}
    catch {throw new Error(inspect?"连接中断，请重新检查。":"连接中断，请刷新核对保存结果。");}
    if(signal.aborted)return;
    if(response.status===401||response.status===403){unavailable(response.status);return;}
    const payload=await response.json();
    if(!response.ok)throw Object.assign(new Error(payload.error||(inspect?"检查失败，请重试。":"保存失败，请重试。")),{status:response.status});
    if(!signal.aborted)return payload;
  }
  function display() {
    document.title=admin.title+" · NODO";
    host.setAttribute("aria-label",admin.title);
    host.dataset.section=admin.section;
    if(admin.section==="directory")shell();
    else admin.render();
  }
  function apply(payload) {
    const previous=state;
    const openUnits=expanded;
    const top=find(".sd-grid")?.scrollTop;
    index(payload);
    if(previous&&units[previous.unit]){
      state=previous;expanded=openUnits;
    }
    display();
    if(find(".sd-tools input")){
      find(".sd-tools input").value=state.query;
      find(".sd-grid").scrollTop=top||0;
    }
  }
  async function checkAccess() {
    if(!active || !data || heldEditor || document.hidden)return;
    const signal=controller.signal;
    try {
      const response=await request(signal,"HEAD");
      if(!signal.aborted&&(!response.ok||response.headers.get("X-NODO-Editor")!==data.editor))unavailable(response.ok?403:response.status);
    } catch { if(!signal.aborted) unavailable(); }
  }
  async function load() {
    clear();
    if (!active||document.hidden) return;
    controller=new AbortController();
    const signal=controller.signal;
    host.innerHTML='<div class="sd-message" role="status">正在读取员工目录…</div>';
    try {
      const response=await request(signal);
      if(signal.aborted)return;
      if(!response.ok)return unavailable(response.status);
      const payload=await response.json();
      if(signal.aborted)return;
      index(payload);display();
      expiry=setInterval(checkAccess,60000);
    } catch {
      if(!signal.aborted)unavailable();
    }
  }
  function leave(){active=false;clear();}
  function enter(){
    if(!active){active=true;load();}
    else if(data&&section()!==admin.section){
      if(dialog?.open)dialog.close();
      admin.go(section());display();
    }
    else if(data)document.title=admin.title+" · NODO";
  }
  window.addEventListener("beforeunload",ev=>{
    if(active&&(admin.dirty||admin.busy)){ev.preventDefault();ev.returnValue="";}
  });
  // Preserve only an unsaved editor in memory during a short tab switch.
  // A fresh password-authorized request must confirm the same session first.
  document.addEventListener("visibilitychange",async()=>{
    if(!active)return;
    if(document.hidden) {
      if(!admin.dirty||admin.busy)return clear();
      if(heldEditor)return;
      heldEditor=true;
      clearInterval(expiry);controller.abort();admin.pauseEditor();host.replaceChildren();
      forgetTimer=setTimeout(clear,300000);
      return;
    }
    if(!heldEditor)return load();
    controller=new AbortController();
    const signal=controller.signal;
    try{
      const response=await request(signal,"HEAD");
      if(signal.aborted||!active||document.hidden)return;
      if(!response.ok)return unavailable(response.status);
      if(response.headers.get("X-NODO-Editor")!==data.editor)return load();
      clearTimeout(forgetTimer);heldEditor=false;display();admin.restoreEditor();
      expiry=setInterval(checkAccess,60000);
    }catch{if(!signal.aborted)unavailable();}
  });
  window.addEventListener("focus",checkAccess);
  window.addEventListener("pagehide",clear);
  window.addEventListener("pageshow",event=>{if(active&&event.persisted)load();});
  return {enter,leave};
};
