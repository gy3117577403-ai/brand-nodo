// Resource scheduling only. Native scrolling and the windowed rows never wait for images.
let resumeAt=0;
const resumes=new WeakMap<HTMLElement,number>();

export function deferMaterialImages(area:HTMLElement){
  resumeAt=performance.now()+105;
  if(!resumes.has(area)) area.dataset.panning="true";
  window.clearTimeout(resumes.get(area));
  resumes.set(area,window.setTimeout(()=>{
    delete area.dataset.panning;
    resumes.delete(area);
  },125));
}

export function scrollDelay(){
  return Math.max(0,Math.ceil(resumeAt-performance.now()));
}

export async function nextImageSlice(signal:AbortSignal){
  do{
    signal.throwIfAborted();
    await new Promise<void>(resolve=>window.setTimeout(resolve,scrollDelay()));
    signal.throwIfAborted();
  }while(scrollDelay());
}
