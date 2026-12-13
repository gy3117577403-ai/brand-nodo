/* Employee records are loaded only while the authorized workspace page is visible.
   No personnel data, names or searches belong in history, client storage or telemetry. */
window.NodoStaffDirectory = function (host,navigate) {
  "use strict";
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[c]);
  const glyphs = {
    edit:'<path d="m14 5 5 5M4 20l5-1L20 8a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15Z"/>',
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
  const normal = s => s.normalize("NFKC").toLowerCase().trim();
  const identity = p => `<span aria-hidden="true" class="sd-avatar" data-color="${p.department%5}">${escape([...p.name][0])}</span>`;
  let active=false, controller, expiry, data, root, people=[], units=[];
  const admin=window.NodoStaffManagement(host,{escape,icon,identity,submit,apply,reload:load,navigate});
  function section(){
    const tab=new URLSearchParams(location.search).get("tab");
    return ["access","match","identity","tree","units","jobs","roles","plans","log"].includes(tab)?tab:"accounts";
  }
  host.addEventListener("click",ev=>{
    if(ev.target.closest('[data-action="refresh"]'))load();
  });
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
    admin.attach(data,units,people,section());
  }
  let heldEditor=false,forgetTimer;
  function clear() {
    heldEditor=false;clearTimeout(forgetTimer);
    clearInterval(expiry);
    controller?.abort();
    admin.reset();
    host.replaceChildren();
    data=root=null;
    units=[];people=[];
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
    admin.render();
  }
  function apply(payload) {
    index(payload);
    display();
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
