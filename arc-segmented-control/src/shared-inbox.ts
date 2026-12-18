// Only a wake-up crosses tabs. Every view reads its own mail through the authenticated endpoint.
export function shareInbox(actor:string, role:(leader:boolean)=>void, refresh:()=>void) {
  const name="nodo.inbox.1."+actor;
  let channel:BroadcastChannel;
  try { channel=new BroadcastChannel(name); }
  catch { return {shared:false,notify(){},close(){}}; }
  const stop=new AbortController();
  const key=crypto.getRandomValues(new Uint32Array(4)).join(".");
  let leader=false;
  let timer=0;
  let lastSignal=0;
  const send=(op:string)=>{ if(!stop.signal.aborted)channel.postMessage({op,key}); };
  const change=(next:boolean)=>{
    if(leader===next||stop.signal.aborted)return;
    leader=next;
    role(next);
  };
  // For HTTP deployments without Web Locks, elect one listener by lease.
  // A suspended owner loses the lease and simultaneous elections resolve by key.
  function lease(){
    if(stop.signal.aborted)return;
    const check=()=>{
      if(!leader&&Date.now()-lastSignal>6500)change(true);
      if(leader)send("alive");
    };
    channel.onmessage=e=>{
      const msg=e.data;
      if(msg?.op==="wake"&&!leader)refresh();
      if(msg?.op==="hello"&&leader)send("alive");
      if(msg?.op==="leave"&&!leader)lastSignal=0;
      if(msg?.op==="alive"&&typeof msg.key==="string"){
        if(leader&&msg.key>key){send("alive");return;}
        lastSignal=Date.now();
        change(false);
      }
    };
    send("hello");
    timer=window.setTimeout(()=>{check();timer=window.setInterval(check,1800);},180);
  }
  channel.onmessage=e=>{if(!leader&&e.data?.op==="wake")refresh();};
  if(navigator.locks){
    void navigator.locks.request(name,{signal:stop.signal},async()=>{
      if(stop.signal.aborted)return;
      const held=new Promise<void>(done=>stop.signal.addEventListener("abort",()=>done(),{once:true}));
      change(true);
      await held;
    }).catch(lease);
  }else lease();
  return {
    shared:true,
    notify(){ if(leader)send("wake"); },
    close(){
      if(leader)send("leave");
      stop.abort();
      window.clearInterval(timer);
      channel.close();
    },
  };
}
