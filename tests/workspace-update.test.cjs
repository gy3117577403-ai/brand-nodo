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
        const file={url:"/bundle.js?nodo="+p.server.build,integrity:"sha256-"+"A".repeat(43)+"=",size:8};
        return {ok:true,json:async()=>({...p.server,files:[p.file||file]})};
      }
      if (url.includes("bundle.js")) {
        p.integrity=opts.integrity;
        return {ok:!p.fail,headers:{get:()=>p.server.build},arrayBuffer:async()=>new ArrayBuffer(p.fileSize)};
      }
      p.checks++;
      return {ok:true,json:async()=>({...p.server})};
    },
    XMLHttpRequest: class { send(){} }, AbortSignal, Event, URL,
    addEventListener: listeners.addEventListener.bind(listeners),
    dispatchEvent: listeners.dispatchEvent.bind(listeners),
    setInterval: fn=>{p.tick=fn;},
    click:async()=>{elements[main].click(); await new Promise(setImmediate);},
    label:()=>elements[main]?.textContent,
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
  p.navigator.onLine=true;
  p.server.actor="other";
  await p.click();
  p.server.actor="first";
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
