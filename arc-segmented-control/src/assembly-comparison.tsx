import {useEffect,useState} from "react";
import {Box,Check} from "lucide-react";
import {actualLines,directory,detailKey,unique,type Line} from "./assembly-directory";
import {doors,failed,forDoor,hands,inspect,modelOf,rowsFor,type Hand,type Report} from "./assembly-readout";
import {loadBook,type ConfigBook,type ConfigSpec} from "./standard-api";

type Column={rows:Line[];error?:string};
function position(row:Line,hand:Hand){
  // The hand names the hinge edge. The latch is on the opposite edge.
  const hinge=row.node==="hinges"||row.name.includes("铰链");
  const lock=row.node==="lock"||row.node==="rods"||row.name.includes("锁");
  if(!hinge&&!lock)return "";
  if(hand==="both")return hinge?"两侧":"中缝";
  return (hand==="left")===hinge?"左侧":"右侧";
}
function signature(r:Line|undefined,h:Hand){
  if(!r)return "";
  const spec=r.rule?unique(r.items.map(i=>i.code+" "+i.specification)).sort().join("|"):r.spec;
  return JSON.stringify([r.name,r.qty,spec,position(r,h)]);
}
export function DoorMatrix({book,spec,measured,locate}:{book:ConfigBook;spec:ConfigSpec;measured:boolean;locate:(h:Hand,key:string)=>void}){
  const [data,set]=useState<Partial<Record<Hand,Column>>>({});
  const [diff,toggle]=useState(true);
  useEffect(()=>{
    const stop=new AbortController();
    set({});
    const other=modelOf(spec.hinge==="both"?"left":"both");
    const alternate=loadBook(other,stop.signal);
    for(const hand of hands){
      const target=modelOf(hand);
      const request=async()=>{
        const source=target===book.target?book:await alternate;
        if(!measured)return {rows:directory(source,hand).filter(r=>!r.extra)};
        const report=await inspect<Report>("report",{target,spec:forDoor(spec,hand),picks:[]},stop.signal);
        if(report.configured&&(report.revision!==source.live||report.source!==source.source))throw new Error("生效版本已变更，请重新读取");
        return {rows:actualLines(source,rowsFor(source,report,[])).filter(r=>r.installed&&!r.extra),error:report.issues.join(" · ")};
      };
      const save=(v:Column)=>{if(!stop.signal.aborted)set(prev=>({...prev,[hand]:v}));};
      request().then(save,e=>save({rows:[],error:failed(e)}));
    }
    return ()=>stop.abort();
  },[book,spec,measured]);
  // Node ids are local to each published tree. Align the same stock position
  // even when one door type was created by copying a different tree.
  const key=(r:Line)=>{
    if(r.id.startsWith("@"))return r.id;
    if(r.node==="lock"||r.name==="门锁"||/^MS\d+.*锁$/.test(r.name))return "door-lock";
    if(r.node==="hinges"||r.name.includes("铰链"))return "hinges";
    return r.rule?r.items.map(i=>i.id).sort().join("/")||r.name:r.id;
  };
  const all=hands.flatMap(h=>data[h]?.rows??[]);
  const duplicates=new Set(hands.flatMap(h=>{
    const seen=new Set<string>();
    return (data[h]?.rows??[]).map(key).filter(k=>{const repeated=seen.has(k);seen.add(k);return repeated;});
  }));
  const positionKey=(r:Line)=>duplicates.has(key(r))?key(r)+"/"+detailKey(r):key(r);
  const keys=unique(all.map(positionKey));
  const ready=hands.every(h=>data[h]&&!data[h]?.error);
  const lines=keys.map(id=>{
    const entries=hands.map(h=>data[h]?.rows.find(r=>positionKey(r)===id));
    const different=unique(entries.map((r,i)=>signature(r,hands[i]))).length>1;
    return {id,entries,different};
  }).filter(line=>!diff||line.different);
  return <div className="ab-scroll ab-matrix">
    <div className="std-head"><strong>{measured?"同参数标配对比":"标配规则对比"}</strong>
      <button className="ab-action" aria-pressed={diff} onClick={()=>toggle(!diff)}>{diff&&<Check/>}只看差异</button></div>
    {hands.map(h=>data[h]?.error&&<p role="alert" className="std-warn" key={h}>{doors[h]} · {data[h]?.error}</p>)}
    {!ready?hands.some(h=>!data[h])&&<p role="status">正在读取各门型…</p>:<>
      <table><thead><tr><th>物料 / 套件</th>{hands.map(h=><th key={h}>{doors[h]}</th>)}</tr></thead>
        <tbody>{lines.map(({id,entries})=>{
          const first=entries.find(Boolean)!;
          const mixed=unique(entries.flatMap(r=>r?[r.name]:[])).length>1;
          const specs=entries.map(r=>r?.rule?unique(r.items.map(i=>i.specification).filter(Boolean)).sort().join("、"):r?.spec);
          const showSpecs=unique(specs.filter(Boolean)).length>1;
          const values=entries.map((r,i)=>signature(r,hands[i]));
          return <tr key={id}><th>{mixed?(first.node==="lock"?"门锁":first.name):first.name}</th>
            {hands.map((h,i)=>{
              const r=entries[i];
              return <td key={h} data-diff={values.filter(v=>v===values[i]).length===1}>
                {r?<button disabled={!book.previewModels} onClick={()=>locate(h,detailKey(r))} title={book.previewModels?"在"+doors[h]+"预览中定位":undefined}>
                  <span>{mixed?r.name+"　":""}{r.qty}{position(r,h)&&<em>{position(r,h)}</em>}
                  {showSpecs&&specs[i]&&<small>{specs[i]}</small>}</span>{book.previewModels&&<Box size={15}/>}</button>:<span>—</span>}
              </td>;
            })}</tr>;
        })}</tbody></table>
      {!lines.length&&<p>三个门型的标配、用量和安装位置一致</p>}
    </>}
  </div>;
}
