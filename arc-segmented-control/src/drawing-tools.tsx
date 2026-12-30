import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  ArrowUpRight, ChevronLeft, ChevronRight, Circle, Ellipsis, Eraser, Eye, EyeOff, Focus, GripVertical,
  Highlighter, List, Maximize2, Minimize2, PenLine, Printer, Redo2, RotateCcw, RotateCw, Save,
  Search, Square, Trash2, Type, Undo2, X, Minus, Plus, ScanSearch, FileUp, Download,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { ButtonGroup } from "./arc/button-group/button-group";
import type { Notes, Tool } from "./drawing-notes";
import type { PageViews } from "./drawing-view";
import { selectionFileUrl, type Original } from "./selection-api";
import "./drawing-tools.css";

type Host = RefObject<HTMLDivElement | null>;
export function useFocusView(host: Host, views?: PageViews) {
  const [focused, setFocused] = useState(false);
  const back = useRef<HTMLElement | null>(null);
  const oldBounds = useRef<DOMRect | null>(null);
  const restore = useRef<(() => void) | undefined>(undefined);
  const toggle = useCallback(() => {
    oldBounds.current = host.current?.getBoundingClientRect() ?? null;
    restore.current = views?.preservePosition();
    setFocused(value => !value);
  }, [views, host]);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || !focused) return;
    back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    el.dataset.expanded = "true";
    if (el.showPopover) {
      el.setAttribute("popover", "manual");
      try { el.showPopover(); } catch { el.removeAttribute("popover"); }
    }
    el.focus({preventScroll: true});
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const targets = [...el.querySelectorAll<HTMLElement>("button:enabled, a[href], input:enabled, [tabindex='0']")]
        .filter(n => n.getClientRects().length && n.tabIndex >= 0);
      if (!targets.length) return;
      if (!el.contains(document.activeElement) || document.activeElement === el ||
          document.activeElement === (event.shiftKey ? targets[0] : targets.at(-1))) {
        event.preventDefault();
        (event.shiftKey ? targets.at(-1) : targets[0])?.focus();
      }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      document.body.style.overflow = overflow;
      if (el.hasAttribute("popover")) {
        if (el.matches(":popover-open")) el.hidePopover();
        el.removeAttribute("popover");
      }
      delete el.dataset.expanded;
      back.current?.focus({preventScroll:true});
    };
  }, [focused, host]);
  useLayoutEffect(() => {
    restore.current?.();
    restore.current = undefined;
    const el = host.current, from = oldBounds.current;
    oldBounds.current = null;
    if (!el || !from || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const to = el.getBoundingClientRect();
    const start = focused
      ? "inset(" + [from.top, innerWidth-from.right, innerHeight-from.bottom, from.left].map(n=>Math.max(0,n)+"px").join(" ") + " round 14px)"
      : "inset(3% 4% round 14px)";
    if (!to.width) return;
    const motion = el.animate([{clipPath:start,opacity:0.84},{clipPath:"inset(0 round 0px)",opacity:1}],
      {duration:focused ? 255 : 225,easing:"cubic-bezier(.2,.76,.24,1)"});
    return () => motion.cancel();
  }, [focused,host]);
  return { focused, toggle };
}

export function FloatingDock({ host, pinned, children }: {host:Host; pinned:boolean; children:ReactNode}) {
  const toolbar = useRef<HTMLDivElement>(null);
  const drag = useRef<{id:number; x:number; y:number} | null>(null);
  const pos = useRef<{x:number; y:number} | null>(null);
  function align() {
    const el = toolbar.current, parent = host.current;
    if (!el || !parent || !parent.clientWidth) return;
    const w = parent.clientWidth, h = parent.clientHeight;
    const x = Math.max(6 + el.offsetWidth/2, Math.min(w - 6 - el.offsetWidth/2, w * (pos.current?.x ?? .5)));
    const y = Math.max(8 + el.offsetHeight/2, Math.min(h - 8 - el.offsetHeight/2,
      pos.current ? h * pos.current.y : h - 16 - el.offsetHeight/2));
    el.style.left = x + "px";
    el.style.top = y + "px";
  }
  useLayoutEffect(() => {
    const el = toolbar.current!, parent = host.current!;
    const resize = new ResizeObserver(align);
    resize.observe(parent); resize.observe(el);
    align();
    return () => resize.disconnect();
  }, [host]);
  useEffect(() => {
    const el = toolbar.current!, parent = host.current!;
    const abort = new AbortController();
    const opts = {signal: abort.signal};
    let timer = 0;
    const wake = () => {
      parent.dataset.tools = "visible";
      clearTimeout(timer);
      if (!pinned) timer = window.setTimeout(() => {
        if (!drag.current) delete parent.dataset.tools;
      }, 2200);
    };
    const leave = () => {
      if (pinned || drag.current) return;
      clearTimeout(timer);
      timer = window.setTimeout(() => { delete parent.dataset.tools; }, 340);
    };
    wake();
    for (const name of ["pointerenter","pointermove","pointerdown","focusin","keydown"]) parent.addEventListener(name, wake, opts);
    parent.addEventListener("pointerleave", leave, opts);
    el.addEventListener("pointerup", wake, opts);
    return () => { abort.abort(); clearTimeout(timer); delete parent.dataset.tools; };
  }, [host, pinned]);
  return <div className="drawing-dock drawing-glass" ref={toolbar} role="toolbar" aria-label="浮动阅图工具">
    <button type="button" className="drawing-grip" aria-label="拖动工具栏" title="拖动工具栏，双击归位"
      onPointerDown={e => {
        if (e.button !== 0) return;
        const r = toolbar.current!.getBoundingClientRect();
        drag.current = {id:e.pointerId, x:e.clientX-r.left-r.width/2, y:e.clientY-r.top-r.height/2};
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        const r = host.current!.getBoundingClientRect();
        pos.current = {x:(e.clientX-r.left-d.x)/r.width,y:(e.clientY-r.top-d.y)/r.height};
        align();
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onDoubleClick={() => { pos.current = null; align(); }}
      onKeyDown={e=>{
        if (e.key === "Enter" || e.key === "Home") { pos.current=null; align(); }
        if (!e.key.startsWith("Arrow")) return;
        e.preventDefault();
        const el=toolbar.current!, parent=host.current!;
        pos.current={x:(el.offsetLeft+(e.key==="ArrowRight"?16:e.key==="ArrowLeft"?-16:0))/parent.clientWidth,
          y:(el.offsetTop+(e.key==="ArrowDown"?16:e.key==="ArrowUp"?-16:0))/parent.clientHeight};
        align();
      }}><GripVertical size={15}/></button>
    {children}
  </div>;
}

export function Thumb({ pdf, n, views }: { pdf: PDFDocumentProxy; n:number; views:PageViews }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    let cancelled = false;
    let job: ReturnType<Awaited<ReturnType<PDFDocumentProxy["getPage"]>>["render"]> | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      void (async () => {
        const source = await pdf.getPage(n);
        const angle = source.rotate + await views.rotationFor(n);
        if (cancelled) return;
        const viewport = source.getViewport({scale:1, rotation:angle});
        const size = viewport.clone({scale: 196 / Math.max(viewport.width,viewport.height)});
        canvas.width = Math.ceil(size.width); canvas.height = Math.ceil(size.height);
        job = source.render({canvas,viewport:size});
        await job.promise;
      })().catch(() => { if (!cancelled) canvas.hidden = true; });
    });
    observer.observe(canvas);
    return () => { cancelled = true; observer.disconnect(); job?.cancel(); };
  }, [pdf,n,views]);
  return <canvas ref={ref} aria-hidden/>;
}

type Menu = "zoom" | "more" | "annotate" | "clear";
const brushes = [
  ["pen", "绘图", PenLine], ["arrow", "箭头", ArrowUpRight], ["box", "矩形", Square], ["circle", "圆圈", Circle],
  ["highlight", "高亮", Highlighter], ["text", "添加文字", Type], ["erase", "擦除批注", Eraser],
] as const;
const colors = [["红", "#db3e3e"],["蓝", "#1266d8"],["绿", "#08865d"],["黄", "#ffbd17"],["黑", "#1d2532"]] as const;
type Props = {
  host: Host; file: Original; page:number; count:number; percent:number; views: PageViews; notes:Notes;
  focus: ReturnType<typeof useFocusView>; busy:boolean; marking:boolean;
  panelOpen:boolean; panel:(type:"outline"|"search"|null)=>void;
  onPrint:()=>void; onSave:()=>void; onReplace?:(trigger:HTMLButtonElement)=>void;
};

export function DrawingTools({ host, file, page, count, percent, views, notes, focus, busy, marking,
  panelOpen, panel, onPrint, onSave, onReplace }: Props) {
  const [menu,setMenu] = useState<Menu|null>(null);
  const [anchor,setAnchor] = useState<{x:number;y:number}|null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const {tool, state} = notes;
  const brush = brushes.find(([key])=>key === tool);
  const ActiveIcon = brush?.[2] ?? ScanSearch;
  const open = (kind:Menu, point?:{x:number;y:number})=>{
    panel(null);
    trigger.current = document.activeElement as HTMLElement;
    setAnchor(point ?? null);
    setMenu(menu === kind && !point ? null : kind);
  };
  const hide = (restore=false)=>{
    setMenu(null);
    if (restore) (trigger.current?.isConnected ? trigger.current : host.current)?.focus({preventScroll:true});
  };
  function pick(t:Tool) { notes.select(t); hide(); host.current?.focus({preventScroll:true}); }
  const run = (fn:()=>void)=>{ hide(); fn(); };
  useLayoutEffect(() => {
    const node=menuRef.current, parent=host.current;
    if (!node || !parent) return;
    const align = () => {
      const dock=parent.querySelector<HTMLElement>(".drawing-dock");
      const w=parent.clientWidth,h=parent.clientHeight;
      const x=anchor?.x ?? ((dock?.offsetLeft ?? w/2)-node.offsetWidth/2);
      let y=anchor?.y ?? ((dock?.offsetTop ?? h)-node.offsetHeight-31);
      if (!anchor && y<6) y=(dock?.offsetTop??0)+31;
      node.style.left=Math.max(6,Math.min(x,w-node.offsetWidth-6))+"px";
      node.style.top=Math.max(6,Math.min(y,h-node.offsetHeight-6))+"px";
    };
    align();
    const size=new ResizeObserver(align); size.observe(node); size.observe(parent);
    if (menu==="zoom") { field.current?.focus({preventScroll:true}); field.current?.select(); }
    else node.querySelector<HTMLElement>("button:not(:disabled)")?.focus({preventScroll:true});
    return ()=>size.disconnect();
  },[menu,anchor,host]);
  useEffect(()=>{
    const parent=host.current!;
    const abort=new AbortController(), opts={signal:abort.signal};
    parent.addEventListener("contextmenu", e=>{
      if ((e.target as HTMLElement).closest("a,input,textarea,[contenteditable],.drawing-glass")) return;
      e.preventDefault();
      const rect=parent.getBoundingClientRect();
      open("more",{x:e.clientX-rect.left,y:e.clientY-rect.top});
    },opts);
    document.addEventListener("pointerdown", e=>{
      if (menu && !(e.target as HTMLElement).closest(".drawing-dock, .drawing-popover")) hide();
    },{...opts,capture:true});
    document.addEventListener("keydown", e=>{
      const target=e.target as HTMLElement;
      if (e.defaultPrevented || e.isComposing || target.closest(".drawing-note-input")) return;
      const inside=parent.contains(target);
      if (!inside && !focus.focused && !menu && !(target===document.body && parent.matches(":hover"))) return;
      if (e.key==="Escape") {
        if (menu) hide(true);
        else if (panelOpen) panel(null);
        else if (tool) pick("");
        else if (marking) return;
        else if (focus.focused) focus.toggle();
        else return;
        e.preventDefault(); e.stopImmediatePropagation(); return;
      }
      if (target.closest("input,textarea,select,[contenteditable=true]")) return;
      if (menu && ["ArrowDown","ArrowUp","Home","End"].includes(e.key)) {
        const list=[...menuRef.current!.querySelectorAll<HTMLElement>("button:not(:disabled),a[href]")];
        const at=list.indexOf(target);
        list[e.key==="Home"?0:e.key==="End"?list.length-1:(at+(e.key==="ArrowUp"?-1:1)+list.length)%list.length]?.focus();
      } else if (!menu && !panelOpen && !e.altKey) {
        if (!e.ctrlKey && !e.metaKey && e.key.toLowerCase()==="f") views.fitMode("page-fit");
        else if (!e.ctrlKey && !e.metaKey && ["+","=","-"].includes(e.key)) views.step(e.key==="-" ? 1/views.increment : views.increment);
        else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="z") e.shiftKey?notes.redo():notes.undo();
        else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="y") notes.redo();
        else return;
      } else return;
      e.preventDefault(); e.stopPropagation();
    },{...opts,capture:true});
    return ()=>abort.abort();
  });
  const submitZoom = ()=>{
    const n = Number(field.current?.value);
    if (Number.isFinite(n) && n>=10 && n<=2000) run(()=>views.percent(n));
    else field.current?.reportValidity();
  };
  return <>
    {focus.focused && <button className="drawing-exit drawing-glass" type="button" aria-label="退出全屏" title="退出全屏 (Esc)"
      onClick={focus.toggle}><Minimize2 size={17}/></button>}
    {count>1 && <div className="drawing-pages drawing-glass" aria-label="图纸翻页">
      <button type="button" aria-label="上一页" disabled={page<=1} onClick={()=>views.go(page-1)}><ChevronLeft size={16}/></button>
      <input key={page} aria-label="PDF 页码" inputMode="numeric" defaultValue={page}
        onFocus={e=>e.target.select()} onBlur={e=>{
          const next=Number(e.target.value); e.target.value=String(page); views.go(next);
        }} onKeyDown={e=>{if(e.key==="Enter") e.currentTarget.blur();}} />
      <button type="button" aria-label="页码和目录" onClick={()=>panel("outline")}>/ {count}</button>
      <button type="button" aria-label="下一页" disabled={page>=count} onClick={()=>views.go(page+1)}><ChevronRight size={16}/></button>
    </div>}
    <FloatingDock host={host} pinned={!!menu || !!tool || panelOpen || marking}>
      {tool ? <ButtonGroup label="当前工具" size="sm" collapseLabels={false} items={[
        {id:"active", label:brush?.[1] ?? "框选放大",icon:<ActiveIcon/>,onSelect:()=>tool==="zoom"?pick(""):open("annotate")},
        ...(tool==="zoom"?[]:[
          {id:"undo",label:"撤销",icon:<Undo2/>,iconOnly:true,disabled:!state.past.length,onSelect:notes.undo},
          {id:"redo",label:"恢复",icon:<Redo2/>,iconOnly:true,disabled:!state.future.length,onSelect:notes.redo},
        ]),
        {id:"done",label:"完成",icon:<X/>,onSelect:()=>pick("")},
      ]}/> : <div className="drawing-controls" onDoubleClick={e=>{
        if ((e.target as Element).closest('[data-key="percent"]')) run(views.reset);
      }}>
        <ButtonGroup label="原图工具" size="sm" items={[
          {id:"left", label:"向左旋转",icon:<RotateCcw/>,iconOnly:true,onSelect:()=>run(()=>views.rotate(-90))},
          {id:"rotate", label:"旋转原图",icon:<RotateCw/>,iconOnly:true,onSelect:()=>run(()=>views.rotate(90))},
          {id:"out", label:"缩小",icon:<Minus/>,iconOnly:true,onSelect:()=>run(()=>views.step(1/views.increment))},
          {id:"percent",label:"缩放比例",content:percent+"%",expanded:menu==="zoom",onSelect:()=>open("zoom")},
          {id:"in",label:"放大",icon:<Plus/>,iconOnly:true,onSelect:()=>run(()=>views.step(views.increment))},
          {id:"fit",label:"适合窗口",icon:<Focus/>,iconOnly:true,onSelect:()=>run(()=>views.fitMode("page-fit"))},
          {id:"annotate",label:"批注",icon:<PenLine/>,iconOnly:true,disabled:marking,expanded:menu==="annotate",onSelect:()=>open("annotate")},
          {id:"more",label:"更多阅图操作",icon:<Ellipsis/>,iconOnly:true,expanded:menu==="more",onSelect:()=>open("more")},
        ]}/>
      </div>}
    </FloatingDock>
    {menu && <div className="drawing-popover drawing-glass" ref={menuRef} role="group"
      aria-label={menu==="zoom"?"缩放和适配":menu==="annotate"?"批注工具":menu==="clear"?"清除确认":"阅图菜单"}>
      {menu==="zoom" ? <>
        <div className="drawing-factor">
          <input ref={field} type="number" aria-label="输入缩放比例" defaultValue={percent} min={10} max={2000} required
            onKeyDown={e=>{if(e.key==="Enter"){ e.preventDefault(); submitZoom(); }}}/> %
          <button type="button" onClick={submitZoom}>应用</button>
        </div>
        <div className="drawing-options">
          {([["page-fit","适应窗口"],["page-width","适应宽度"],["page-height","适应高度"],["page-actual","实际大小"]] as const)
            .map(([value,label])=><button type="button" key={value} onClick={()=>run(()=>views.fitMode(value))}>{label}</button>)}
          <button type="button" onClick={()=>pick("zoom")}>框选放大</button>
          <button type="button" onClick={()=>run(views.reset)}>默认视图</button>
        </div>
      </> : menu==="more" ? <>
        <div className="drawing-options">
          <button type="button" onClick={()=>run(()=>views.rotate(180))}><RotateCw/>旋转 180°</button>
          <button type="button" onClick={()=>run(()=>views.rotate("original"))}>原始方向</button>
          <button type="button" onClick={()=>pick("zoom")} disabled={marking}><ScanSearch/>框选放大</button>
          <button type="button" onClick={()=>run(focus.toggle)}><Maximize2/>{focus.focused?"退出全屏":"全屏阅图"}</button>
          <button type="button" onClick={()=>run(views.setDefault)}>设为默认视图</button>
          <button type="button" onClick={()=>run(views.reset)}>恢复默认视图</button>
        </div>
        <div className="drawing-options">
          <button type="button" onClick={()=>run(()=>panel("outline"))}><List/>页码和目录</button>
          <button type="button" onClick={()=>run(()=>panel("search"))}><Search/>搜索 PDF</button>
          <button type="button" disabled={marking} onClick={()=>open("annotate")}><PenLine/>批注工具</button>
          <button type="button" onClick={()=>run(onPrint)}><Printer/>打印</button>
        </div>
        <div className="drawing-options">
          <a aria-label="下载原图" href={selectionFileUrl(file.id)} download={file.name} onClick={()=>hide()}><Download/>下载原图</a>
          <button type="button" aria-label="保存 PDF 副本" onClick={()=>run(onSave)} disabled={busy}><Save/>{busy?"导出中…":"导出批注副本"}</button>
          {onReplace && !focus.focused && <button type="button" onClick={e=>{
            const button=host.current?.querySelector<HTMLButtonElement>('[data-key="more"]') ?? e.currentTarget;
            run(()=>onReplace(button));
          }}><FileUp/>替换图纸</button>}
        </div>
      </> : menu==="annotate" ? <>
        <div className="drawing-brushes">
          {brushes.map(([name,label,Icon])=><button type="button" key={name} aria-label={label} title={label}
            aria-pressed={tool===name} onClick={()=>pick(name)}><Icon/></button>)}
        </div>
        <div className="drawing-colors">
          {colors.map(([name,value])=><button type="button" key={name} title={name+"色"} aria-label={name+"色"}
            aria-pressed={notes.color===value} onClick={()=>notes.setColor(value)}><i style={{background:value}}/></button>)}
          <span/>
          {[1,2,4].map(n=><button type="button" key={n} aria-label={"线宽 "+n} title={"线宽 "+n}
            aria-pressed={notes.width===n} onClick={()=>notes.setWidth(n)}><b style={{height:n}}/></button>)}
        </div>
        <div className="drawing-options">
          <button type="button" onClick={notes.undo} disabled={!state.past.length}><Undo2/>撤销</button>
          <button type="button" onClick={notes.redo} disabled={!state.future.length}><Redo2/>恢复</button>
          <button type="button" onClick={()=>run(()=>{ notes.select(""); notes.setVisible(!notes.visible); })}>
            {notes.visible?<EyeOff/>:<Eye/>}{notes.visible?"隐藏批注":"显示批注"}</button>
          <button type="button" disabled={!state.current.length} onClick={()=>open("clear")}><Trash2/>清空本页</button>
        </div>
        <small>批注自动保存在本机，原图不变</small>
      </> : <>
        <p>清除当前页的全部批注？</p>
        <div className="drawing-options">
          <button type="button" onClick={()=>open("annotate")}>取消</button>
          <button type="button" className="drawing-danger" onClick={()=>run(()=>{ notes.change([]); notes.select(""); })}>确认清除</button>
        </div>
      </>}
    </div>}
  </>;
}
