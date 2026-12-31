// Memory only, scoped to this signed-in document. Never put prices, drafts, or viewer
// URLs into localStorage or the cross-tab notification channel.
type Snapshot={value:unknown;at:number};
type Pending={promise:Promise<unknown>;controller:AbortController;readers:number};
const snapshots=new Map<string,Snapshot>();
const pending=new Map<string,Pending>();
let channel:BroadcastChannel|undefined;
const listeners=new Set<()=>void>();
export function onSnapshotClear(fn:()=>void){
  listeners.add(fn);
  return ()=>{listeners.delete(fn);};
}
function drop(){
  snapshots.clear();
  // In-flight readers still own their response, but it can no longer fill the cache.
  pending.clear();
  listeners.forEach(f=>f());
}
// Assignment changes do not replace image or mesh data. Invalidate eligibility
// snapshots and detach outdated in-flight reads without clearing poster caches.
function dropScopes(){
  for(const key of ["price:accessory","price:auxiliary","price:assembly:accessory","price:assembly:auxiliary",
      "engineering-adaptations","material-assembly","mount-directory","material-directory"]){
    snapshots.delete(key);
    pending.delete(key);
  }
}
export function invalidateMaterialScopes(){
  dropScopes();
  try { channel?.postMessage("scope"); } catch { /* The local invalidation still applies. */ }
}
export function clearWorkspaceSnapshots(){
  drop();
  channel?.postMessage("clear");
}
if(typeof window!=="undefined"){
  window.addEventListener("pagehide",drop);
  window.addEventListener("nodo-session-expired",drop);
  if(typeof BroadcastChannel!=="undefined"){
    try{
      channel=new BroadcastChannel("nodo.workspace.refresh.1");
      channel.onmessage=e=>{if(e.data==="clear")drop();else if(e.data==="scope")dropScopes();};
    }catch{/* private browsing can deny cross-tab access */}
  }
}
export function recent<T>(key:string,maxAge=30000):T|undefined {
  const entry=snapshots.get(key);
  return entry&&Date.now()-entry.at<maxAge?entry.value as T:undefined;
}
export function remember<T>(key:string,value:T){
  snapshots.delete(key);
  if(snapshots.size>=16)snapshots.delete(snapshots.keys().next().value!);
  snapshots.set(key,{value,at:Date.now()});
  return value;
}

// Always revalidate. Readers of the same endpoint share an in-flight request,
// but closing one tab panel cannot cancel a subscriber still reading the list.
export function refreshSnapshot<T>(key:string,read:(signal:AbortSignal)=>Promise<T>,signal?:AbortSignal):Promise<T>{
  if(signal?.aborted)return Promise.reject(signal.reason);
  let active=pending.get(key);
  if(!active){
    const controller=new AbortController();
    const request:Pending={controller,readers:0,promise:Promise.resolve()};
    pending.set(key,request);
    // An old tab may still hold a connection per inbox. Yield a slot only
    // when a foreground read stalls, never for every click or image fetch.
    const waiting=typeof window==="undefined"?undefined:window.setTimeout(()=>{
      if(pending.get(key)===request)window.dispatchEvent(new Event("nodo-workspace-wait"));
    },300);
    request.promise=Promise.resolve().then(()=>read(controller.signal)).then(value=>{
      if(pending.get(key)!==request||controller.signal.aborted)return value;
      const old=recent<T>(key);
      return remember(key,old!==undefined&&JSON.stringify(old)===JSON.stringify(value)?old:value);
    }).catch(error=>{
      if(pending.get(key)===request)snapshots.delete(key);
      throw error;
    }).finally(()=>{
      clearTimeout(waiting);
      if(pending.get(key)===request)pending.delete(key);
    });
    active=request;
  }
  const request=active;
  request.readers++;
  return new Promise<T>((resolve,reject)=>{
    const abort=()=>{
      if(--request.readers===0){
        if(pending.get(key)===request)pending.delete(key);
        request.controller.abort();
      }
      reject(signal?.reason);
    };
    signal?.addEventListener("abort",abort,{once:true});
    request.promise.then(item=>resolve(item as T),reject).finally(()=>{
      signal?.removeEventListener("abort",abort);
      if(!signal?.aborted)request.readers--;
    });
  });
}
