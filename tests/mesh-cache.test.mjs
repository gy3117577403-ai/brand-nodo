import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Supply the browser origin without starting the workbench or a price database.
const hook = registerHooks({ resolve(name, ctx, next) {
  if (ctx.parentURL?.includes("/arc-segmented-control/src/")) {
    if (name === "./price-library-api") return {
      shortCircuit: true, url: "data:text/javascript,export const assetUrl = path => 'http://test.invalid' + path"
    };
    if (/^\.\/[\w-]+$/.test(name)) return next(name + ".ts", ctx);
  }
  return next(name, ctx);
} });
const { readAssetMesh } = await import("../arc-segmented-control/src/asset-mesh.ts");
const { readCabinetMesh } = await import("../arc-segmented-control/src/engineering-cabinet-mesh.ts");
const { meshCache } = await import("../arc-segmented-control/src/mesh-cache.ts");
const { clearWorkspaceSnapshots } = await import("../arc-segmented-control/src/workspace-snapshot.ts");
hook.deregister();

const signal = () => new AbortController().signal;
const body = JSON.stringify({parts:[{name:"门锁",vertices:[[0,0,0],[1,0,0],[0,1,0]],triangles:[[0,1,2]]}]});
const digest = createHash("sha256").update(body).digest("hex");
const gzip = () => new Response(body, { headers: { "Content-Encoding":"gzip", "Content-Length":"55" } });
const part = {id:"lock",meshUrl:"/api/asset/lock/mesh?scope=a&version=2",version:2,fitting:{digest}};
const archive = "/api/projects/a/previews/2/mesh";

test("compressed cabinet reads reuse decoded bytes by project, revision and resource type", async t => {
  clearWorkspaceSnapshots();
  const get = t.mock.method(globalThis, "fetch", async () => gzip());
  const first = await readCabinetMesh(archive, signal());
  assert.equal(first.parts[0].name, "门锁");
  assert.equal(await readCabinetMesh(archive, signal()), first);
  for (const url of [archive.replace("/2/", "/3/"), archive.replace("/a/", "/b/"),
    archive.replace("/previews/", "/plate-review/"), "/tmp/mesh", "/tmp/mesh"]) {
    assert.notEqual(await readCabinetMesh(url, signal()), first);
  }
  assert.equal(get.mock.callCount(), 6);
  clearWorkspaceSnapshots();
  assert.notEqual(await readCabinetMesh(archive, signal()), first);
});

test("shared readers, cancelled selection and new requests do not interfere", async () => {
  const read = meshCache(2, 10);
  const gate = Promise.withResolvers();
  let count = 0, request;
  const load = async s => { request = s; count++; await gate.promise; return {mesh: 1, bytes: 5}; };
  const one = new AbortController();
  const first = read("a", one.signal, load);
  const second = read("a", signal(), load);
  one.abort();
  await assert.rejects(first, {name:"AbortError"});
  assert.equal(request.aborted, false);
  gate.resolve();
  assert.equal(await second, 1);
  assert.equal(count, 1);
  const last = new AbortController();
  const pending = read("b", last.signal, async s => {
    request = s;
    return new Promise((_, reject) => s.addEventListener("abort", () => reject(s.reason)));
  });
  last.abort();
  await assert.rejects(pending, {name:"AbortError"});
  assert.equal(request.aborted, true);
  assert.equal(await read("b", signal(), load), 1);
});

test("evict least recently used, oversized, failed and late results after session changes", async () => {
  const read = meshCache(2, 10);
  let n=0;
  const get = (key, bytes=5) => read(key, signal(), async () => ({mesh:++n,bytes}));
  assert.equal(await get("a"),1);
  assert.equal(await get("b"),2);
  assert.equal(await get("a"),1);
  await get("c");
  assert.equal(await get("b"),4);
  assert.notEqual(await get("large",11),await get("large",11));
  assert.equal(await get("b"),4);
  await assert.rejects(read("e",signal(),async()=>{throw Error("offline");}),/offline/);
  assert.equal(await get("e"),7);
  const gate = Promise.withResolvers();
  const late = read("d",signal(),()=>gate.promise);
  clearWorkspaceSnapshots();
  const current = await get("d");
  gate.resolve({mesh:0,bytes:1});
  await late;
  assert.equal(await get("d"),current);
});

test("a model always uses its own scope, digest and historical version", async t => {
  clearWorkspaceSnapshots();
  const get=t.mock.method(globalThis,"fetch",async()=>gzip());
  const [a,b]=await Promise.all([readAssetMesh(part,signal()),readAssetMesh(part,signal())]);
  assert.equal(a,b);
  assert.equal(await readAssetMesh(part,signal()),a);
  assert.equal(get.mock.callCount(),1);
  await readAssetMesh({...part,meshUrl:part.meshUrl.replace("scope=a","scope=b")},signal());
  const other={...part, fitting:{digest:"0".repeat(64)},modelHistory:[{version:1,fitting:{digest}}]};
  await assert.rejects(readAssetMesh(other,signal()),/模型与定位版本不符/);
  await readAssetMesh(other,signal(),1);
  assert.equal(get.mock.calls.at(-1).arguments[0].search,"?scope=a&version=1");
  assert.equal(get.mock.callCount(),4);
  assert.equal(await readAssetMesh(part,signal()),a);
});

test("office HTTP reuses only matching digests and retries invalid data", async t => {
  clearWorkspaceSnapshots();
  const api=Object.getOwnPropertyDescriptor(globalThis,"crypto");
  Object.defineProperty(globalThis,"crypto",{configurable:true,value:{}});
  t.after(()=>Object.defineProperty(globalThis,"crypto",api));
  let header, data=body;
  const get=t.mock.method(globalThis,"fetch",async()=>new Response(data,{
    headers:header?{"X-Nodo-Mesh-Sha256":header}:{} }));
  assert.notEqual(await readAssetMesh(part,signal()),await readAssetMesh(part,signal()));
  header="0".repeat(64);
  await assert.rejects(readAssetMesh(part,signal()),/模型与定位版本不符/);
  header=digest;data='{"parts":[]}';
  await assert.rejects(readAssetMesh(part,signal()),/模型读取失败/);
  data=body;
  assert.equal(await readAssetMesh(part,signal()),await readAssetMesh(part,signal()));
  assert.equal(get.mock.callCount(),5);
});

test("reuse older inventory without fitting digests only for the same resolved model and revision", async t => {
  clearWorkspaceSnapshots();
  let header = digest;
  const get = t.mock.method(globalThis, "fetch", async () => new Response(body, {
    headers: header ? {"X-Nodo-Mesh-Sha256": header} : {}
  }));
  const row = {...part, revision:1, fitting:undefined, modelHistory:[{version:1, revision:4}]};
  const old = await readAssetMesh(row, signal(), 1);
  const current = await readAssetMesh(row, signal());
  assert.notEqual(old, current);
  assert.equal(await readAssetMesh(row, signal()), current);
  assert.equal(await readAssetMesh(row, signal(), 1), old);
  assert.notEqual(await readAssetMesh({...row, revision:2}, signal()), current);
  assert.notEqual(await readAssetMesh({...row, version:3}, signal()), current);
  assert.equal(get.mock.callCount(), 4);
  clearWorkspaceSnapshots();
  header = "0".repeat(64);
  await assert.rejects(readAssetMesh(row, signal()), /模型与定位版本不符/);
  header = undefined;
  assert.notEqual(await readAssetMesh(row, signal()), await readAssetMesh(row, signal()));
  header = digest;
  const transient = {...row, revision:undefined};
  assert.notEqual(await readAssetMesh(transient, signal()), await readAssetMesh(transient, signal()));
});
