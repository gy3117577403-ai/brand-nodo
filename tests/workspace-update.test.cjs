const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const script = readFileSync(require.resolve("../workbench-update.js"), "utf8");
const old = "a".repeat(24), next = "b".repeat(24);

function tab() {
  const listeners = new EventTarget(), elements = {};
  function node() {
    return {
      style:{}, classList:{ toggle() {} }, setAttribute() {}, focus() {},
      querySelector: id => elements[id] ??= node(),
      insertBefore() {}, append() {}, addEventListener(name, fn) { this[name] = fn; },
    };
  }
  const rail=node(), main=".nu-actions button:last-child";
  const p = {
    now: 0, loads: 0, checks: 0, downloads: 0, identity: {id:"first", role:"sales"},
    server: {actor:"first", role:"sales", build:next}, fileSize:8,
    document: {
      body: node(), getElementById: () => ({textContent:JSON.stringify(p.identity)}),
      currentScript: {dataset:{build:old,workspace:"sales",preference:"tabPref"}}, createElement:node,
      querySelector:s=>s===".workspace-rail-tools"?rail:null, querySelectorAll:()=>[], addEventListener(){},
    },
    sessionStorage: {getItem:()=>p.marker, removeItem:()=>{p.marker=null;}, setItem:(k,v)=>{p.marker=v;}},
    location: {origin:"http://localhost",href:"http://localhost/project-workbench.html",reload:()=>p.loads++},
    navigator: {onLine:true}, innerWidth:1200,innerHeight:800,
    fetch: async (url,opts) => {
      if (opts?.method === "POST") return new Promise(done=>{ p.respond=done; });
      if (url.includes("/update-package")) {
        p.downloads++;
        if (p.pkg) return p.pkg();
        const file={url:"/bundle.js?nodo="+p.server.build,integrity:"sha256-"+"A".repeat(43)+"=",size:8};
        return {ok:true,json:async()=>({...p.server,files:[p.file||file]})};
      }
      if (url.includes("bundle.js")) {
        p.integrity=opts.integrity;
        return {ok:!p.fail,headers:{get:()=>p.server.build},arrayBuffer:async()=>new ArrayBuffer(p.fileSize)};
      }
      p.checks++;
      if (p.probe) return p.probe();
      return {ok:true,json:async()=>({...p.server})};
    },
    XMLHttpRequest: class { send(){} }, AbortSignal, Event, URL,
    addEventListener: listeners.addEventListener.bind(listeners),
    dispatchEvent: listeners.dispatchEvent.bind(listeners),
    setInterval: fn=>{p.tick=fn;},
    click:async()=>{elements[main].click(); await new Promise(setImmediate);},
    label:()=>elements[main]?.textContent,
    note:()=>elements[".nu-message"].textContent,
    edition:()=>elements[".nu-edition"].textContent,
    release:detail=>p.dispatchEvent(Object.assign(new Event("nodo:release-access"),{detail})),
  };
  p.window=p;
  vm.runInNewContext(script,p);
  return p;
}

async function ready(p) {
  await p.tick();
  assert.equal(p.label(),"下载更新");
  await p.click();
  assert.equal(p.label(),"立即更新");
  assert.equal(p.loads,0);
}

test("heartbeat and focus only offer an update, then two separate gestures download and apply",async()=>{
  const a=tab(), b=tab();
  b.server.actor="second";
  await a.tick(); await a.tick(); await b.tick();
  assert.equal(a.downloads+b.downloads,0);
  assert.equal(b.label(),undefined);
  a.nodoUpdate.register("cabinet",()=>({view:{mode:"cabinet"},verify:async()=>{}}));
  await ready(a);
  assert.ok(a.integrity.startsWith("sha256-"));
  await a.tick();
  a.dispatchEvent(new Event("online"));
  await new Promise(setImmediate);
  assert.equal(a.loads,0);
  await a.click();
  assert.equal(a.loads,1);
  assert.equal(b.loads,0);
  assert.equal(JSON.parse(a.marker).to,next);
  assert.deepEqual(JSON.parse(a.marker).views,{cabinet:{mode:"cabinet"}});
  assert.ok(a.document.cookie.startsWith("tabPref="+next));
});

test("typing while checking a draft cancels installation, retry requires another click",async()=>{
  const p=tab();
  await ready(p);
  const off=p.nodoUpdate.register("quote",()=>({verify:async()=>{p.dispatchEvent(new Event("keydown"));}}));
  await p.click(); off(); await p.tick();
  assert.equal(p.loads,0);
  await p.click();
  assert.equal(p.loads,1);
});

test("never install during conflict, trial, blocked unload, changed actor, storage failure or disconnection",async()=>{
  const p=tab();
  await ready(p);
  let status={hold:"trial"};
  p.nodoUpdate.register("editor",()=>status);
  await p.click();
  status={verify:async()=>"conflict"};
  await p.click();
  status={error:"failed"};
  await p.click();
  status={};
  p.document.hidden=true;
  await p.click();
  p.document.hidden=false;
  p.navigator.onLine=false;
  await p.click();
  assert.equal(p.label(),"重新检查");
  p.navigator.onLine=true;
  await ready(p);
  p.server.actor="other";
  await p.click();
  assert.equal(p.label(),"重新检查");
  p.server.actor="first";
  await ready(p);
  p.addEventListener("beforeunload",e=>e.preventDefault(),{once:true});
  await p.click();
  p.sessionStorage.setItem=()=>{throw Error("quota");};
  await p.click();
  assert.equal(p.loads,0);
  assert.ok(!p.marker && !p.document.cookie);
});

test("wait for uploads, tolerate message sync, abandon a superseded package",async()=>{
  const p=tab();
  await ready(p);
  const upload=p.fetch("/files",{method:"POST"});
  await p.click();
  assert.equal(p.loads,0);
  p.respond();await upload;
  const off=p.nodoUpdate.register("draft",()=>({verify:async()=>{p.server.build=old;}}));
  await p.click();off();
  assert.equal(p.loads,0);
  p.server.build="c".repeat(24);
  await ready(p);
  const wait=p.fetch("/api/workspace/messages",{method:"POST",body:JSON.stringify({op:"sync"})});
  await p.click();
  assert.equal(p.loads,1);
  p.respond();await wait;
});

test("failed download, truncated bytes and cross-origin resources never mark a package ready",async()=>{
  const p=tab(); await p.tick();
  p.fail=true; await p.click();
  assert.equal(p.label(),"下载更新");
  p.fail=false; p.fileSize=1; await p.click();
  assert.equal(p.label(),"下载更新");
  p.fileSize=8; p.file={url:"https://example.invalid/bundle.js?nodo="+next,size:8,integrity:p.integrity};
  await p.click();
  assert.equal(p.label(),"下载更新");
  p.file=null; await ready(p);
  assert.equal(p.downloads,4);
});

test("failed checks revoke the offer and recheck the same account without installing",async()=>{
  for (const [reply,message] of [
    [()=>({status:401}),/登录已过期/], [()=>({status:403}),/无权/], [()=>({status:503}),/服务暂不可用/],
    [()=>{throw Object.assign(Error(),{name:"TimeoutError"});},/超时/],
    [()=>{throw TypeError();},/无法连接/],
    [()=>({ok:true,json:async()=>({})}),/版本信息无效/],
    [()=>({ok:true,json:async()=>({actor:"first",role:"engineering",build:next})}),/岗位已切换/],
  ]) {
    const p=tab();
    Object.assign(p.server,{installed:"V1",version:"V2"});
    await ready(p);
    p.probe=reply;
    await p.tick();
    assert.equal(p.label(),"重新检查");
    assert.equal(p.edition(),"当前 V1");
    assert.match(p.note(),message);
    await p.click();
    assert.equal(p.downloads,1);
    p.probe=null;
    Object.assign(p.server,{build:"c".repeat(24),version:"V3"});
    await p.click();
    assert.equal(p.edition(),"当前 V1   →   V3");
    assert.equal(p.label(),"下载更新");
    assert.ok(!p.loads && !p.marker && !p.document.cookie);
  }
});

test("newer access and offline events invalidate delayed build, package and verification responses",async()=>{
  const p=tab();
  await p.tick();
  let complete;
  p.probe=()=>new Promise(resolve=>{complete=resolve;});
  const pending=p.tick();
  await p.click();
  assert.equal(p.downloads,0);
  p.release(409);
  p.probe=null;
  const newer="c".repeat(24);
  Object.assign(p.server,{build:newer,version:"V3"});
  p.release(200);
  await new Promise(setImmediate);
  complete({ok:true,json:async()=>({...p.server,build:next,version:"V2"})});
  await pending;
  assert.match(p.edition(),/V3$/);
  p.pkg=()=>new Promise(resolve=>{complete=resolve;});
  await p.click();
  p.release(401);
  complete({ok:true,json:async()=>({...p.server,files:[]})});
  await new Promise(setImmediate);
  assert.equal(p.label(),"重新检查");
  assert.match(p.note(),/登录已过期/);
  p.pkg=null;
  await ready(p);
  p.nodoUpdate.register("quote",()=>({verify:()=>new Promise(resolve=>{complete=resolve;})}));
  await p.click();
  p.dispatchEvent(new Event("offline"));
  complete();
  await new Promise(setImmediate);
  assert.equal(p.label(),"重新检查");
  assert.match(p.note(),/网络已断开/);
  assert.ok(!p.loads && !p.marker && !p.document.cookie);
});

test("a replaced package and a lost login are different errors, both require rechecking",async()=>{
  const p=tab();
  await p.tick();
  for (const [status,message] of [[409,/版本已变化/],[401,/登录已过期/],[403,/无权/]]) {
    p.pkg=()=>({status});
    await p.click();
    assert.equal(p.label(),"重新检查");
    assert.match(p.note(),message);
    await p.click();
    assert.equal(p.label(),"下载更新");
    assert.ok(!p.integrity && !p.loads);
  }
});
