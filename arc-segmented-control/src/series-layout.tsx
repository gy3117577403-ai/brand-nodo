import { useState } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, Grid3X3, LayoutGrid, List, ListOrdered } from "lucide-react";
import type { Book, Family } from "./series-data";

const views = {
  list: ["列表", List], cards: ["标准卡片", LayoutGrid], compact: ["紧凑卡片", Grid3X3],
} as const;
const sorts = {
  initial:"默认顺序", asc:"系列编码 A–Z", desc:"系列编码 Z–A", recent:"最近使用优先",
  favorite:"收藏优先", custom:"自定义拖动",
};
type View=keyof typeof views;
type Sort=keyof typeof sorts;
type Layout={view:View; sort:Sort; order:string[]};
const defaults:Layout={view:"list",sort:"initial",order:[]};
const compare=new Intl.Collator("zh-CN",{numeric:true,sensitivity:"base"}).compare;

// Store presentation only. Never put selection, quote contents or pictures in this key.
function restore(key:string,initial:View):Layout {
  try {
    const data=key && JSON.parse(localStorage.getItem(key)||"null");
    if(data && Object.hasOwn(views,data.view) && Object.hasOwn(sorts,data.sort)
      && Array.isArray(data.order) && data.order.every((k:unknown)=>typeof k==="string"))
      return {view:data.view,sort:data.sort,order:data.order};
  } catch { /* Storage is optional on restricted devices. */ }
  return {...defaults,view:initial};
}
export function useSeriesLayout(book:Pick<Book,"preferenceKey"|"favorites"|"recent">,initial:View="list") {
  const key=book.preferenceKey?"nodo.series.layout.v1."+book.preferenceKey:"";
  const [layout,set]=useState(()=>restore(key,initial));
  function update(change:Partial<Layout>) {
    const next={...layout,...change};
    set(next);
    try {if(key)localStorage.setItem(key,JSON.stringify(next));} catch { /* Keep in memory. */ }
  }
  function arrange<T extends Pick<Family,"value"|"code">>(items:T[],publicOrder:boolean) {
    if(publicOrder || layout.sort==="initial")return items;
    const {sort}=layout;
    const favorites=new Set(book.favorites);
    const positions=new Map((sort==="recent"?book.recent:layout.order).map((key,i)=>[key,i]));
    const rank=(r:Pick<Family,"value">)=>positions.get(r.value)??Number.MAX_SAFE_INTEGER;
    // Equal ranks keep the directory or filter order, including newly added series.
    return [...items].sort((a,b)=>{
      if(sort==="asc"||sort==="desc")return compare(a.code,b.code)*(sort==="asc"?1:-1);
      if(sort==="favorite")return Number(favorites.has(b.value))-Number(favorites.has(a.value));
      return rank(a)-rank(b);
    });
  }
  return {key,layout,update,arrange};
}

export function LayoutMenu({layout,update,manage,disabled,noun="系列"}:{
  noun?:string;layout:Layout;update:(change:Partial<Layout>)=>void;manage?:(()=>void);disabled:boolean;
}) {
  const [label,Icon]=views[layout.view];
  return <Menu.Root>
    <Menu.Trigger asChild disabled={disabled}>
      <button type="button" className="sc-link sc-arrange" aria-label="排列" title={label+" · "+sorts[layout.sort].replace("系列",noun)}>
        <Icon size={15}/>排列<ChevronDown size={12}/>
      </button>
    </Menu.Trigger>
    <Menu.Portal>
      <Menu.Content className="sc-layout-menu" align="end" sideOffset={6} collisionPadding={10} loop>
        <Menu.Label>排列方式</Menu.Label>
        <Menu.RadioGroup value={layout.view} onValueChange={view=>update({view:view as View})}>
          {Object.entries(views).map(([key,[name,Glyph]])=>
            <Menu.RadioItem key={key} value={key}><Glyph size={15}/>{name}<Tick/></Menu.RadioItem>)}
        </Menu.RadioGroup>
        <Menu.Separator/>
        <Menu.Label>排序</Menu.Label>
        <Menu.RadioGroup value={layout.sort} onValueChange={sort=>update({sort:sort as Sort})}>
          {Object.entries(sorts).map(([key,name])=>
            <Menu.RadioItem key={key} value={key}>{name.replace("系列",noun)}<Tick/></Menu.RadioItem>)}
        </Menu.RadioGroup>
        {manage&&<><Menu.Separator/><Menu.Item onSelect={manage}><ListOrdered size={15}/>管理公共顺序</Menu.Item></>}
      </Menu.Content>
    </Menu.Portal>
  </Menu.Root>;
}
function Tick() {
  return <Menu.ItemIndicator><Check size={15}/></Menu.ItemIndicator>;
}
