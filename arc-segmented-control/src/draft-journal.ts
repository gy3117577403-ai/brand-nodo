/** Authenticated office and local preview use disjoint actor and workspace scopes. */
export type DraftScope = { actor:string; role:string; space:string; kind:"cabinet"|"selection"|"intake"; document:string };
export type Copy<T> = { writer:string; seq:number; time:number; value:T|null; confirmed?:boolean };
export type RecoveryState = "idle"|"pending"|"cached"|"offline"|"restored"|"saved"|"blocked"|"conflict"|"volatile";

export function draftScope(kind:DraftScope["kind"], id:string):DraftScope|null {
  if(typeof document==="undefined"||!id)return null;
  const tag=document.getElementById("nodo-account");
  const user=JSON.parse(tag?.textContent||"null");
  const space=user?.previewAccountSwitch?user.previewDraftSpace:user?.draftSpace;
  return space&&user.id?{actor:String(user.id),role:user.role,space,kind,document:id}:null;
}

export class DraftFailure extends Error {
  constructor(public status:number,message:string){super(message);}
}

let opening:Promise<IDBDatabase>|undefined;
function database(){
  return opening??=new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open("nodo.preview.recovery",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("edits",{keyPath:["scope","writer"]}).createIndex("scope","scope");
    req.onsuccess=()=>{
      req.result.onversionchange=()=>{req.result.close();opening=undefined;};
      resolve(req.result);
    };
    req.onerror=()=>reject(req.error);
  }).catch(err=>{opening=undefined;throw err;});
}

async function local<T>(scope:string,edit?:Copy<T>):Promise<Copy<T>[]>{
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("edits",edit?"readwrite":"readonly");
    const store=tx.objectStore("edits");
    let result:Copy<T>[]=[];
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(tx.error);
    if(edit){
      const get=store.get([scope,edit.writer]);
      // Earlier asynchronous writes and late acknowledgements cannot roll a page backwards.
      get.onsuccess=()=>{if(!get.result||get.result.seq<edit.seq)store.put({...edit,scope});};
    }else{
      const get=store.index("scope").getAll(scope);
      get.onsuccess=()=>{result=get.result;};
    }
  });
}

async function remote<T>(scope:DraftScope,edit?:Copy<T>):Promise<Copy<T>[]>{
  const endpoint=scope.space.startsWith("office-")?"/api/workspace/draft-recovery":"/api/preview/draft-recovery";
  const request=await fetch(endpoint,{
    method:"POST",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(8000),
    headers:{"Content-Type":"application/json","X-NODO-Draft-Actor":scope.actor},
    body:JSON.stringify({...scope,edit}),
  });
  if(!request.ok)throw new DraftFailure(request.status,"备份未同步");
  const data=await request.json();
  if(edit?data.seq!==edit.seq:!Array.isArray(data.copies))throw new TypeError("未确认备份版本");
  return data.copies??[];
}

export function recoverable(error:unknown){
  return error instanceof TypeError || (error instanceof DOMException&&["AbortError","TimeoutError"].includes(error.name))
    || (error instanceof DraftFailure && (error.status>=500||error.status===408||error.status===429));
}

export function historyKey(scope:DraftScope){return "nodo.pending."+JSON.stringify(scope);}

export function newest<T>(rows:Copy<T>[]){
  const byId=new Map<string,Copy<T>>();
  for(const row of rows)if((byId.get(row.writer)?.seq??-1)<row.seq)byId.set(row.writer,row);
  return [...byId.values()].sort((a,b)=>b.time-a.time);
}

// The lock is held only while editing this document. Duplicate tabs can inherit sessionStorage,
// so a sessionStorage id by itself does not confer permission to update another writer's copy.
function claim(name:string):Promise<(()=>void)|null>{
  // HTTP office pages have no Web Locks. A live tab retains its writer and
  // simultaneous claims elect one owner without publishing any draft content.
  if(!navigator.locks){
    if(typeof BroadcastChannel==="undefined")return Promise.resolve(null);
    return new Promise(resolve=>{
      const channel=new BroadcastChannel(name);
      const id=crypto.randomUUID();
      let held=false;
      const timer=window.setTimeout(()=>{held=true;resolve(()=>channel.close());},125);
      channel.onmessage=({data})=>{
        if(data?.request){
          if(held||id<data.request)channel.postMessage({busy:data.request});
          else channel.postMessage({request:id});
        }else if(data?.busy===id&&!held){
          clearTimeout(timer);channel.close();resolve(null);
        }
      };
      channel.postMessage({request:id});
    });
  }
  return new Promise((resolve,reject)=>{
    navigator.locks.request(name,{ifAvailable:true},lock=>{
      if(!lock){resolve(null);return;}
      return new Promise<void>(release=>resolve(release));
    }).catch(reject);
  });
}

export class DraftJournal<T extends object>{
  private writer=crypto.randomUUID() as string;
  private seq=0;
  private key:string;
  private mirror:boolean;
  private release?:()=>void;
  private retry?:number;
  private last?:Copy<T>;
  private failureCount=0;
  private active=true;
  private localFailure=false;
  private restoring=false;
  private localWriters=new Set<string>();
  constructor(private scope:DraftScope,private status:(state:RecoveryState)=>void,
              private restore:(value:T)=>boolean, private offer:(copies:Copy<T>[])=>void){
    this.key=historyKey(scope);this.mirror=scope.kind!=="cabinet";
  }

  private report(state:RecoveryState){
    if(this.active)this.status(this.localFailure&&state!=="conflict"?"volatile":state);
  }

  private async lock(writer:string){
    const before=this.last;
    const release=await claim(this.key+"."+writer);
    if(!this.active||!release||(writer!==this.writer&&before!==this.last)){release?.();return false;}
    this.release?.();this.release=release;
    this.writer=writer;
    return true;
  }
  private cache(copy:Copy<T>){
    this.last=copy;
    // A small synchronous journal bridges a reload while an IndexedDB transaction is pending.
    try{sessionStorage.setItem(this.key,JSON.stringify(copy));}catch{/* IndexedDB remains primary. */}
    void local(this.key,copy).then(()=>{
      if(this.last!==copy)return;
      this.localFailure=false;
    }).catch(()=>{
      if(this.last===copy&&copy.value!==null){this.localFailure=true;this.report("volatile");}
    });
  }

  async start(){
    let session:Copy<T>|undefined;
    try{session=JSON.parse(sessionStorage.getItem(this.key)||"null")??undefined;}catch{/* use IndexedDB */}
    await this.lock(this.writer);
    if(!this.active)return;
    await this.read(session);
  }

  private async read(session?:Copy<T>){
    let server:Copy<T>[]=[];
    let disconnected=false;
    const here=await local<T>(this.key).catch(()=>{this.localFailure=true;return [];});
    this.localWriters=new Set(here.map(copy=>copy.writer));
    if(session)this.localWriters.add(session.writer);
    if(this.mirror){
      try{server=await remote<T>(this.scope);}
      catch(err){
        disconnected=true;
        if(recoverable(err))this.later();else this.report("blocked");
      }
    }
    if(!this.active||this.last)return;
    const copies=newest([...here,...server,...(session?[session]:[])]);
    const pending=copies.filter(c=>c.value!==null&&!c.confirmed);
    // Only resume an abandoned copy. Other open pages keep their own live edits.
    const live=navigator.locks?await navigator.locks.query():undefined;
    if(!this.active||this.last)return;
    const choices=pending.filter(c=>!live?.held?.some(l=>l.name===this.key+"."+c.writer));
    const preferred=choices.find(c=>c.writer===session?.writer)??(!session&&choices.length===1?choices[0]:undefined);
    if(preferred&&await this.resume(preferred)){
      this.offer(choices.filter(c=>c!==preferred));
    }else if(choices.length)this.offer(choices);
    if(!this.active||!this.mirror||disconnected)return;
    // A close/submit while offline must also clear the corresponding online recovery copy.
    for(const row of copies)if(row.value===null&&server.some(c=>c.writer===row.writer&&c.seq<row.seq)){
      void remote(this.scope,row).catch(()=>{});
    }
  }

  async resume(copy:Copy<T>){
    if(!this.active||this.last?.value||!copy.value||this.restoring)return false;
    this.restoring=true;
    try{
      // Web Locks coordinate tabs within one profile only. A different browser
      // must branch a server-only copy instead of taking over the original.
      const coordinated=!!navigator.locks||typeof BroadcastChannel!=="undefined";
      const localWriter=coordinated&&this.localWriters.has(copy.writer);
      const writer=localWriter?copy.writer:crypto.randomUUID();
      if(coordinated){
        if(!await this.lock(writer))return false;
      }else this.writer=writer;
      if(!this.active||this.last?.value)return false;
      this.seq=localWriter?copy.seq:1;
      if(!this.restore(copy.value)){
        this.release?.();this.release=undefined;
        this.writer=crypto.randomUUID();this.seq=0;
        await this.lock(this.writer);
        this.report("conflict");return false;
      }
      this.cache({...copy,writer,seq:this.seq});this.report("restored");
      if(this.mirror)this.later(100);
      return true;
    }finally{this.restoring=false;}
  }

  put(value:T|null,confirmed=false){
    if(!this.active||(!value&&!this.last?.value))return;
    const row={writer:this.writer,seq:++this.seq,time:Date.now(),value,confirmed};
    this.cache(row);
    if(this.mirror){
      this.report(value?"pending":"idle");
      this.later(value?400:0);
    }else if(!value||confirmed)this.report("idle");
  }
  current(){return this.last?.value;}
  private later(delay?:number){
    if(!this.active)return;
    clearTimeout(this.retry);
    this.retry=window.setTimeout(this.wake,delay??Math.min(10000,1500*2**Math.min(3,this.failureCount++)));
  }
  wake=()=>{
    if(!this.active||!this.mirror)return;
    clearTimeout(this.retry);
    if(this.last)void this.send(this.last);
    else void this.read();
  };
  private async send(row:Copy<T>){
    try{
      await remote(this.scope,row);
      if(this.last!==row)return;
      this.failureCount=0;this.report(row.value?"saved":"idle");
    }catch(error){
      if(this.last!==row||!this.active)return;
      if(recoverable(error)){this.report("offline");this.later();}
      else this.report(error instanceof DraftFailure&&error.status===409?"conflict":"blocked");
    }
  }
  close(){
    this.active=false;
    clearTimeout(this.retry);
    if(this.mirror&&this.last)void this.send(this.last);
    this.release?.();
  }
}
