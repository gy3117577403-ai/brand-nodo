import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box, Check, CircleOff, FilePenLine, RefreshCw, Search, X } from "lucide-react";
import { assetUrl } from "./price-library-api";
import { rowHeight, windowRange } from "./table-window";
import { isDrawingLock, lockDirectory, type LockFilter, type LockOption } from "./assembly-locks";

const scopes = {all:"全部", catalog:"适配锁型", drawing:"图纸试装"} as const;

function Cover({option}: {option: LockOption}) {
  const url = option.article?.imageUrl;
  const [broken, setBroken] = useState("");
  return <span className="asm-lock-cover" aria-hidden="true">
    {url && broken !== url ?
      <img loading="lazy" decoding="async" alt="" src={assetUrl(url)} onError={() => setBroken(url)}/> :
      isDrawingLock(option.kind) ? <FilePenLine/> : <Box/>}
  </span>;
}

export function LockDirectory({variants, current, choice, choose}: {
  variants: LockOption[]; current?: string; choice?: LockOption; choose: (value:string) => void;
}) {
  const [query, search] = useState("");
  const [filter, setFilter] = useState<LockFilter>("all");
  const {rows, counts} = useMemo(() => lockDirectory(variants, query, filter), [variants, query, filter]);
  const searchBox = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const selected = choice?.value ?? current;
  const [initial] = useState(() => rows.findIndex(v => v.value === selected));
  const [cursor, setCursor] = useState(Math.max(0, initial));
  const [size, resize] = useState({top:0, height:rowHeight * 6});
  const focus = useRef(false);
  const {indices} = windowRange(rows.length, size.top, size.height, true, cursor < rows.length ? cursor : -1);
  useLayoutEffect(() => {
    const el = area.current!;
    if ((initial + 1) * rowHeight > el.clientHeight) el.scrollTop = (initial + 1) * rowHeight - el.clientHeight;
    const measure = () => resize({top:el.scrollTop, height:el.clientHeight});
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [initial]);
  function focusRow(index:number) {
    const el = area.current!;
    el.querySelector<HTMLButtonElement>('[data-row="' + index + '"]')?.focus({preventScroll:true});
    const top = index * rowHeight;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = top + rowHeight - el.clientHeight;
  }
  useLayoutEffect(() => {
    if (focus.current) focusRow(cursor);
    focus.current = false;
  }, [cursor]);
  function move(index: number) {
    if (!rows.length) return;
    const next = Math.max(0, Math.min(index, rows.length - 1));
    if (next === cursor) return focusRow(next);
    focus.current = true;
    setCursor(next);
  }
  function reset(text: string, scope: LockFilter) {
    search(text);
    setFilter(scope);
    setCursor(0);
    area.current!.scrollTop = 0;
  }
  return <section className="asm-lock-list" aria-label="锁型">
    <div className="asm-lock-search">
      <Search aria-hidden="true"/>
      <input ref={searchBox} aria-label="搜索锁型" placeholder="搜索型号、名称或物料号" autoComplete="off"
        value={query} onChange={e => reset(e.target.value, filter)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "ArrowDown" || e.key === "Enter") {
            e.preventDefault();
            if (e.key === "Enter" && rows.length === 1) choose(rows[0].value);
            else move(0);
          }
        }}/>
      {query && <button type="button" aria-label="清空搜索" onClick={() => {
        reset("", filter); searchBox.current?.focus();
      }}><X/></button>}
    </div>
    {variants.some(v=>isDrawingLock(v.kind))&&<div className="asm-lock-tabs" role="group" aria-label="筛选锁型">
      {(Object.keys(scopes) as LockFilter[]).map(key =>
        <button key={key} type="button" aria-pressed={filter === key} onClick={() => reset(query, key)}>
          {scopes[key]}<span>{counts[key]}</span>
        </button>)}
    </div>}
    <div className="asm-lock-results" ref={area} role="group" aria-label={"锁型方案，共 " + rows.length + " 项"}
      onScroll={e => resize({top:e.currentTarget.scrollTop, height:e.currentTarget.clientHeight})}>
      {rows.length ? <div style={{height:rows.length * rowHeight, position:"relative"}}>
        {indices.map(index => {
          const v = rows[index], active = current === v.value;
          const name = v.article?.name || v.label;
          return <button type="button" className="asm-lock-row" key={v.value} data-row={index}
            style={{top:index * rowHeight + 1, height:rowHeight - 2}}
            data-current={active || undefined} aria-pressed={selected === v.value}
            aria-label={v.label + " " + v.caption + (active ? "，在用" : "")}
            title={[name, v.caption, v.article?.code].filter(Boolean).join(" · ")}
            tabIndex={index === cursor ? 0 : -1} onFocus={() => setCursor(index)}
            onKeyDown={e => {
              if (e.key === "ArrowDown") move(index + 1);
              else if (e.key === "ArrowUp") index ? move(index - 1) : searchBox.current?.focus();
              else if (e.key === "Home") move(0);
              else if (e.key === "End") move(rows.length - 1);
              else return;
              e.preventDefault();
            }} onClick={() => choose(v.value)}>
            <Cover option={v}/>
            <span className="asm-lock-label"><b>{v.label}</b>
              <span>{v.caption}</span>
            </span>
            {active && <small>在用</small>}
            {selected === v.value && <Check aria-hidden="true"/>}
          </button>;
        })}
      </div> : <div className="asm-lock-empty" role="status">
        <span>{!query && filter === "catalog" ? "本柜暂无匹配的采购锁" : "未找到匹配的锁型"}</span>
        <button type="button" onClick={() => {reset("", "all"); searchBox.current?.focus();}}>查看全部</button>
      </div>}
    </div>
    <div className="asm-lock-modes">
      {variants.filter(v => v.kind === "stock" || v.kind === "none").map(v =>
        <button key={v.value} type="button" title={v.caption} data-current={v.value === current || undefined}
          aria-pressed={selected === v.value} onClick={() => choose(v.value)}>
          {v.kind === "stock" ? <RefreshCw/> : <CircleOff/>}{v.label}
        </button>)}
    </div>
  </section>;
}
