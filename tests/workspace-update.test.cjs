const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const script = readFileSync(require.resolve("../workbench-update.js"), "utf8");
const old = "a".repeat(24), next = "b".repeat(24);

function tab() {
  const listeners = new EventTarget(), element = { style: {} };
  const page = {
    now: 0, loads: 0, checks: 0, identity: {id:"first", role:"sales"},
    server: {actor:"first", role:"sales", build:next},
    document: {
      body: {append() {}}, getElementById: () => ({textContent:JSON.stringify(page.identity)}),
      currentScript: {dataset:{build:old}}, createElement:()=>element,
      querySelector:()=>null, querySelectorAll:()=>[], addEventListener(){},
    },
    sessionStorage: {getItem:()=>page.marker, removeItem:()=>{}, setItem:(k,v)=>{page.marker=v;}},
    location: {href:"http://localhost/project-workbench.html",reload:()=>page.loads++},
    navigator: {onLine:true}, performance: {now:()=>page.now}, innerWidth:1200,innerHeight:800,
    fetch: async (_,opts) => {
      if (opts?.method === "POST") return new Promise(done=>{ page.respond=done; });
      page.checks++;
      return { ok:true, json:async()=>page.server };
    },
    XMLHttpRequest: class {send(){}}, AbortSignal, Event,
    addEventListener: listeners.addEventListener.bind(listeners),
    dispatchEvent: listeners.dispatchEvent.bind(listeners),
    setInterval: fn=>{page.tick=fn;}, setTimeout:(fn,delay)=>{page.delay=delay;}, clearTimeout(){},
  };
  page.window=page;
  vm.runInNewContext(script,page);
  page.now=5001;
  return page;
}

test("only a ready release for the same user can reload, with a single-use view marker",async()=>{
  const a=tab(), b=tab();
  a.server.build=old;
  b.server.actor="second";
  await a.tick(); await b.tick();
  assert.equal(a.loads+b.loads,0);
  a.server.build=next;
  a.nodoUpdate.register("cabinet",()=>({view:{mode:"cabinet"},verify:async()=>{}}));
  await a.tick(); await a.tick();
  assert.equal(a.loads,1);
  assert.equal(b.loads,0);
  assert.deepEqual(JSON.parse(a.marker).views,{cabinet:{mode:"cabinet"}});
});

test("typing during the draft check cancels the pending reload",async()=>{
  const p=tab();
  const off=p.nodoUpdate.register("quote",()=>({verify:async()=>{p.dispatchEvent(new Event("keydown"));return "old conflict";}}));
  await p.tick();
  assert.equal(p.delay,5000);
  off();
  await p.tick();
  assert.equal(p.loads,0);
  p.now+=5001;
  await p.tick();
  assert.equal(p.loads,1);
});

test("never refresh during a conflict, trial, blocked unload, storage failure or disconnection", async()=>{
  const p=tab();
  let status={hold:"trial"};
  p.nodoUpdate.register("editor",()=>status);
  await p.tick();
  status={verify:async()=>"conflict"};
  await p.tick();
  status={error:"failed"};
  await p.tick();
  status={};
  p.document.hidden=true;
  await p.tick();
  p.document.hidden=false;
  p.navigator.onLine=false;
  await p.tick();
  p.navigator.onLine=true;
  p.addEventListener("beforeunload",e=>e.preventDefault(),{once:true});
  await p.tick();
  p.sessionStorage.setItem=()=>{throw Error("quota");};
  await p.tick();
  assert.equal(p.loads,0);
  assert.equal(p.marker,undefined);
});

test("wait for uploads but allow long polling and cancel if the release rolls back during verification",async()=>{
  const p=tab();
  const upload=p.fetch("/files",{method:"POST"});
  await p.tick();
  assert.equal(p.loads,0);
  p.respond();await upload;
  const off=p.nodoUpdate.register("draft",()=>({verify:async()=>{p.server.build=old;}}));
  await p.tick();off();
  assert.equal(p.loads,0);
  p.server.build=next;
  const wait=p.fetch("/api/workspace/messages",{method:"POST",body:JSON.stringify({op:"sync"})});
  await p.tick();
  assert.equal(p.loads,1);
  p.respond();await wait;
});
