import { useCallback, useRef, type PointerEvent, type ReactNode } from "react";

const clamp = (x:number, min:number, max:number) => Math.max(min, Math.min(max,x));

// Keep the Arc controls in charge of clicks, keyboard navigation and disabled states.
// The lens follows a drag without changing the quote until the pointer is released.
export function QuoteSwitch({ second, disabled, children, placement }: {
  second:boolean; disabled:boolean; children:ReactNode; placement:"method"|"kind";
}) {
  const drag=useRef<{id:number; start:number; moved:boolean}|null>(null);
  function stop(e:PointerEvent<HTMLDivElement>) {
    const state=drag.current;
    if(!state || state.id!==e.pointerId)return;
    const track=e.currentTarget;
    drag.current=null;
    track.removeAttribute("data-held");
    track.style.removeProperty("--slide");
    if(state.moved && !disabled && e.type==="pointerup"){
      const box=track.getBoundingClientRect();
      const index=e.clientX<box.left+box.width/2 ? 0 : 1;
      const target=track.querySelectorAll<HTMLElement>('[role="radio"],button')[index];
      if(target && !target.matches(':disabled,[aria-disabled="true"]')){
        target.focus({preventScroll:true});
        target.click();
      }
    }
  }
  return <div className={"quote-switch quote-switch-"+placement} data-second={second||undefined}
    onPointerDown={e=>{
      if(disabled || !e.isPrimary || e.button!==0)return;
      drag.current={id:e.pointerId,start:e.clientX,moved:false};
      e.currentTarget.dataset.held="";
      // Keep ordinary clicks on the original Arc option, even on touch screens.
      (e.target as Element).setPointerCapture(e.pointerId);
    }}
    onPointerMove={e=>{
      const state=drag.current;
      if(!state || state.id!==e.pointerId || disabled)return;
      if(!state.moved && Math.abs(e.clientX-state.start)<4)return;
      const track=e.currentTarget;
      if(!state.moved){
        state.moved=true;
        track.setPointerCapture(e.pointerId);
      }
      const box=track.getBoundingClientRect();
      const position=clamp(2*(e.clientX-box.left)/box.width-.5,0,1);
      track.style.setProperty("--slide",position*100+"%");
    }}
    onPointerUp={stop} onPointerCancel={stop}
    onLostPointerCapture={e=>{if(e.target===e.currentTarget || !drag.current?.moved)stop(e);}}>
    {children}
  </div>;
}

// Use translate independently of the Arc dialog's open/close transform.
export function useQuoteGlass(){
  const held=useRef<{id:number; x:number; y:number; left:number; top:number}|null>(null);
  const offset=useRef({x:0,y:0});
  const position=useCallback((box:HTMLDivElement,x:number,y:number)=>{
    const maxX=Math.max(0,(window.innerWidth-box.offsetWidth)/2-8);
    const maxY=Math.max(0,(window.innerHeight-box.offsetHeight)/2-8);
    offset.current={x:clamp(x,-maxX,maxX),y:clamp(y,-maxY,maxY)};
    box.style.translate=offset.current.x+"px "+offset.current.y+"px";
  },[]);
  function release(e:PointerEvent<HTMLDivElement>){
    if(e.pointerId!==held.current?.id)return;
    held.current=null;
    e.currentTarget.removeAttribute("data-moving");
  }
  return {
    onPointerDown(e:PointerEvent<HTMLDivElement>){
      const target=e.target as Element;
      if(e.button!==0 || !e.isPrimary || target.closest("button") || !e.currentTarget.firstElementChild?.contains(target))return;
      const {x,y}=offset.current;
      held.current={id:e.pointerId,x:e.clientX,y:e.clientY,left:x,top:y};
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.dataset.moving="";
    },
    onPointerMove(e:PointerEvent<HTMLDivElement>){
      const box=e.currentTarget, drag=held.current;
      if(drag?.id===e.pointerId)position(box,drag.left+e.clientX-drag.x,drag.top+e.clientY-drag.y);
      if(e.pointerType==="touch" || window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
      const rect=box.getBoundingClientRect();
      const x=(e.clientX-rect.left)/rect.width,y=(e.clientY-rect.top)/rect.height;
      box.style.setProperty("--light-x",Math.round(x*100)+"%");
      box.style.setProperty("--light-y",Math.round(y*100)+"%");
      box.style.setProperty("--light-angle",Math.round(220+x*74-y*45)+"deg");
    },
    onPointerUp:release,onPointerCancel:release,onLostPointerCapture:release,
    // Radix portals may mount after the parent effect. Attach once the form itself is present.
    observeForm:useCallback((form:HTMLFormElement|null)=>{
      const box=form?.closest<HTMLDivElement>('[role="dialog"]');
      if(!box)return;
      const fit=()=>position(box,offset.current.x,offset.current.y);
      const observer=new ResizeObserver(fit);
      observer.observe(box);
      window.addEventListener("resize",fit);
      return ()=>{observer.disconnect();window.removeEventListener("resize",fit);};
    },[position])
  };
}
