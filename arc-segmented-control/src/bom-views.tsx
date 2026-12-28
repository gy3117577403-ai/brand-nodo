import {aeKitPartName,aeMountedPartName} from "./ae-kits";
import {parameter,stockName} from "./assembly-mass";
import {braceVariant} from "./door-brace";
import {modes} from "./profile-geometry";
import {seatName,memberLocation,isFace} from "./window-attachment";
import {originalPair} from "./base-rule-data";
import {boardNames,faceTitle} from "./mount-faces";
import {hostTitle} from "./mount-parents";
import { WorkbenchTable } from "./workbench-table";
import { rodNote } from "./ae-linkage";
import { Fragment, useState } from "react";
import { bomKitRows, kitRows, type TechnicalPair } from "./assembly-kits";

function kitAmount(pair:TechnicalPair<BomRow>,key:"unitCost"|"subtotal"|"total"){
  if(!pair.parts[0].charged)return "仅展开";
  const values=pair.parts.map(p=>p[key]);
  return values.some(v=>v==null)?"待补价":amount(values.reduce((sum,v)=>sum+Math.round(Number(v)*10000),0)/10000);
}
import { ArrowLeftRight, ChevronRight, Layers3, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import Button from "./arc/button/button";
import { amount, priceLabels, type PriceRecord } from "./price-library-api";
import { describeRule } from "./standard-config";
import { actions, dateLabel, sections, type BomRow, type LineChange, type Panel, type Price, type Sheet, type Version } from "./bom-data";

type ViewProps={sheet:Sheet;items:PriceRecord[];edit?:(panel:Panel)=>void};
const money = (v?: Price)=>amount(v??null);
const difference = (s:Price)=>s===null?"待核齐":(Number(s)>0?"+":"")+amount(s);
export function Summary({sheet:s}:{sheet:Sheet}){
  const roots=s.rows.filter(r=>!r.depth);
  const invalid=s.warnings.length>0;
  return <div className="bom-summary" role="status">
    <div><small>实际物料 · {s.units} 台</small><strong>{bomKitRows(s,roots).length} 项</strong></div>
    {s.total!==undefined&&<>
      <div><small>单台物料</small><strong>{invalid?"待核对":money(s.cost)}</strong></div>
      <div><small>单台较标配</small><strong>{invalid||s.difference==null?"—":difference(s.difference)}</strong></div>
      <div><small>物料合计{s.reference?" · 含参考价":""}</small>
        <strong>{invalid?"待核对":s.total==null?"待补价":money(s.total)}</strong></div>
    </>}
    {!!s.missing&&<div className="bom-missing">缺价 {s.missing} 项{s.known!=null?" · 已知金额 "+money(s.known):""}</div>}
  </div>;
}

import {mountLabel} from "./inner-door-layout";
import {crossLabel} from "./crossbar-layout";
import {faceNames,kit} from "./interior-layout";
import {sides} from "./outfit-layout";

function Details({row:r,items,sheet}:{row:BomRow;items:PriceRecord[];sheet:Sheet}){
  const parts=!r.depth?sheet.fixingPlan?.outfit?.parts.filter(p=>p.item===r.id&&(!r.coverFaces||!!p.side&&r.coverFaces.includes(p.side))):undefined;
  const p=parts?.[0];
  const titles:Record<string,string>={lid:"防雨顶板",left:"左固定板",right:"右固定板",one:"焊件 1",two:"焊件 2",
    "window/front":"前窗","window/back":"后窗","window/left":"左窗","window/right":"右窗"};
  const sites=Object.entries(r.mountEdition?.sites??{}).filter(([slot])=>
    !slot.startsWith("window/")||parts?.some(p=>"window/"+p.side===slot)).map(([k,{placement:v}])=>
    [(titles[k]??(r.perUnit>1?(Number(k)+1)+" 号":""))+"安装面",v.host?hostTitle(v.host):boardNames[v.board]+faceTitle(v)]);
  const custom=!!sites.length;
  const turn=(id?:string)=>sheet.rows.find(a=>!a.depth&&a.id===id)?.mountEdition?.moves?.[0]?.[5]??0;
  const canopy=p?.kind==="weld"?p:r.fitting?.canopy;
  const inside=!r.depth?sheet.fixingPlan?.interior?.parts.filter(v=>v.item===r.id):undefined;
  const bars=!r.depth?sheet.fixingPlan?.crossbars?.parts.filter(v=>v.item===r.id):undefined;
  const door=sheet.fixingPlan?.innerDoor;
  const inner=!r.depth?door?.parts.find(p=>p.item===r.id):undefined;
  const fitted=bars?.length?(bars.length>1?"柜内横装 · 每台 "+bars.length+" 排":crossLabel(bars[0])):inner?mountLabel(inner)+" · 厚 "+inner.gauge+" mm":inside?.length?"安装面 · "+inside.map(i=>faceNames[i.position.face]).join("、"):p?.side?(p.seat?[p.width,p.height,p.depth].join(" × ")+" mm · ":"安装面 · ")+parts!.map(a=>a.seat?seatName(a.seat.side,turn(a.seat.host)):sides[a.side!]).join("、"):
    p?.kind==="base"&&!p.invalid?"本柜宽 × 高 × 深 · "+[p.width,p.height,p.depth].join(" × ")+" mm":
    p&&!p.invalid?"本柜宽 × 深 × 高 · "+[p.width,p.depth,p.height].join(" × ")+" mm":"";
  const paired=r.companions?.map(v=>(sheet.rows.find(p=>!p.depth&&p.id===v.id)?.name??v.id)+" × "+v.count);
  const components=r.mountEdition?.profile?.links;
  const readings=r.mountLink?.instances?.flatMap((m,i)=>m.profile?[
    ["随动尺寸 "+(i+1),m.profile.spans.map(n=>Number(n.toFixed(3))).join(" × ")+" mm · 拟装 "+m.profile.holes+" 孔"]]:[])??[];
  const explanation=r.innerFollower?"随内门板带入":r.lockFollower?"随 MS821 大锁带入":r.rule?describeRule(r.rule,r.dependencies??items):"";
  const data = [
    ["库别",priceLabels[r.kind]],["物料编码",r.code],["图号",r.drawing],
    ["模型",r.modelCode+(r.modelVersion?" · V"+r.modelVersion:"")],
    ...(r.mountEdition?[["装配规则","V"+r.mountEdition.number+" · "+(sheet.spec.model==="AE-202"?"双门":sheet.spec.hinge==="left"?"单门左开":"单门右开")]]:[]),
    ...(paired?.length?[["配套来源",paired.join(" · ")]]:[]),
    ...(components?.map(v=>[modes[v.mode],(items.find(p=>p.id===v.id)?.name??v.id)+(["exclude","optional"].includes(v.mode)?"":" × "+v.qty)])??[]),
    ...readings,
    ...sites,
    ...(p?.kind==="base"&&!p.invalid?[["总成内含","底座焊件 1 × 1 · 底座焊件 2 × 1"],
      ["前后孔距",p.pitchY+" mm"],["前沿缩进",p.front+" mm"],
      ...(["one","two"] as const).map((role,i)=>{
        const pair=p.members??originalPair,v=pair[role];
        return ["焊件 "+(i+1),(r.mountEdition?.sites?.[role]?"自定义":memberLocation(pair.front===role,turn(r.id)))+
          " · "+[p.width,p.height,Number((p.depth-2).toFixed(2))].join(" × ")+" mm"+
          (p.windows?"":" · 窗口 "+v.windowWidth+" × "+v.windowHeight+" mm")+" · 翻边 "+v.flange+" mm"];
      }),...(p.windows??[]).map(c=>[isFace(c.side)?seatName(c.side,turn(r.id)):c.side,c.width+" × "+c.height+" mm"+
        (c.pitch?" · 孔距 "+c.pitch.join(" × ")+" mm":"")])]:[]),
    ...(p?.kind==="cover"?parts!.flatMap(panel=>{
      const s=panel.seat;
      return s&&!r.mountEdition?.sites?.["window/"+s.side]?[["焊件 "+(s.member==="one"?1:2)+" · "+seatName(s.side,turn(s.host)),
        [panel.width,panel.height,panel.depth].join(" × ")+" mm"+(panel.issue?" · "+panel.issue:"")]]:[];
    }):[]),
    ...(canopy&&!canopy.invalid?[["总成内含","防雨顶板 × 1 · 顶盖固定板 × 2（左、右各 1）"],
      ...(canopy.structure?.plates.map(q=>[q.role==="left"?"左固定板":"右固定板",
        [q.length,q.width,q.height].join(" × ")+" mm · 侧边距 "+Number(q.edge.toFixed(3))+" mm"])??[])]:[]),
    ["规格",parameter(r.specification)],["物料材质",stockName(r.code,r.modelVersion,r.material)],["配置",r.ruleVersion?"V"+r.ruleVersion:r.rule?"沿用原标配":"本柜选择"],
    ...(!custom&&bars?.length?[["柜内横装",bars.map(b=>crossLabel(b)+(b.issue?" · "+b.issue:"")).join("、")],
      ["安装点","每件 4 处 · 476 × 25 mm · 固定支承待核，柜板不开孔"]]:[]),
    ...(!custom&&inner&&door?[["装配尺寸",inner.size.join(" × ")+" mm"],["内门进深",door.config.recess+" mm"],
      inner.kind==="leaf"?["板面开孔",inner.cuts===undefined?"原图四窗及锁孔":inner.cuts.length?inner.cuts.length+" 孔":"完整无孔板"]:["种焊定位",inner.studs.map(v=>v[2]).join(" / ")+" mm（距底）"]]:[]),
    ...(!custom&&inside?.length?[["柜内定位",inside.map(i=>faceNames[i.position.face]+" "+i.u+" × "+i.y+" mm"+(i.position.pair?" 对称":"")+(i.issue?" · "+i.issue:"")).join("、")],
      ...(r.code===kit.lamp?[["固定点","每件两处 · 间距 367 mm · 焊钉待核"]]:[])]:[]),
    ...(r.priceVersion?[["价格",money(r.price)+" / "+r.unit+" · "+r.basis+" · V"+r.priceVersion]]:[]),
    ...(!custom&&r.mountEdition?.placement?.kind==="panel"&&r.mountEdition.placement.host?[
      ["安装到",hostTitle(r.mountEdition.placement.host)],
      ["父件实例",r.mountLink?.issue||r.mountLink?.instances?.map(a=>"第 "+(Number(a.frame.parent.split("/").at(-1))+1)+" 件").join("、")||"待定位"]
    ]:[]),
    ...(r.depth?[["每套用量",r.factor+" "+r.unit]]:[]),
    ...(r.mode==="children"&&r.fee?[["每套加工费",money(r.fee)]]:[]),
    ...(explanation?[["带入依据",explanation]]:[]),
  ];
  return <details className="bom-row-detail">
    <summary><ChevronRight size={14}/><span><strong>{aeMountedPartName(r)}</strong><small>{custom?r.mountLink?.issue||sites.map(([k,v])=>k+" · "+v).join("、"):r.mountEdition?.placement?.kind==="panel"&&r.mountEdition.placement.host?r.mountLink?.issue||"装于 "+hostTitle(r.mountEdition.placement.host):fitted||r.specification||r.code}
      {r.modelStatus==="unmatched"?" · 模型待核对":""}</small></span></summary>
    <dl>{data.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
  </details>;
}

export function Actual({sheet,items,edit}:ViewProps){
  const rows=sheet.rows.filter(r=>!r.depth);
  return <>
    <div className="bom-line bom-tools">
      <strong>每台配置</strong>
      {edit&&<>
        <Button type="button" size="sm" variant="ghost" disabled={!Object.keys(sheet.edits).length}
          onClick={()=>edit({type:"reset"})}><RotateCcw size={14}/>恢复标配</Button>
        <Button type="button" size="sm" variant="secondary" onClick={()=>edit({type:"add"})}><Plus size={15}/>添加物料</Button>
      </>}
    </div>
    {!rows.length&&<p className="rate-empty">当前条件下没有物料</p>}
    {bomKitRows(sheet,rows).map(({row,pair})=>{
      const part=(r:BomRow)=><div key={r.id} className="bom-actual">
      <div className="bom-name"><Details row={r} items={items} sheet={sheet}/>
        <small>{r.kind==="accessory"?"自制":"采购"} · {r.source}{r.mode!=="leaf"?" · 总成":""}</small>
      </div>
      {edit&&!r.assemblyCount?<button className="bom-qty" type="button" aria-label={"修改用量 "+aeMountedPartName(r)} onClick={()=>edit({type:"quantity",row:r})}>
        × {r.perUnit} {r.unit} <Pencil size={12}/></button>:<span>× {r.perUnit} {r.unit}</span>}
      {sheet.total!==undefined&&<b>{money(r.subtotal)}</b>}
      {edit&&<div className="bom-line bom-row-tools">
        <button type="button" aria-label={"更换 "+aeMountedPartName(r)} onClick={()=>edit({type:"replace",row:r})}><ArrowLeftRight size={14}/>更换</button>
        <button type="button" aria-label={"移除 "+aeMountedPartName(r)} onClick={()=>edit({type:"remove",row:r})}><Trash2 size={14}/>移除</button>
      </div>}
    </div>;
      if(!pair)return part(row);
      return <details key={pair.key}>
        <summary className="bom-actual" style={{cursor:"pointer"}} title={pair.kit.codes.join(" / ")}>
          <strong className="bom-name"><ChevronRight size={14}/>{pair.kit.name}</strong>
          <span>× {row.perUnit} 套</span>
          {sheet.total!==undefined&&<b>{kitAmount(pair,"subtotal")}</b>}
        </summary>
        <div style={{paddingInlineStart:16}}>{pair.parts.map(part)}</div>
      </details>;
    })}
    {Object.entries(sheet.edits).filter(([,e])=>e.type==="remove"||e.type==="group").map(([key,e])=>
      <div className="bom-line bom-removed" key={key}>
        <span className="bom-fill">{e.type==="group"?"本柜不配":"已移除 · "}{e.label}</span>
        {edit&&<Button size="sm" variant="ghost" type="button" onClick={()=>edit({type:"restore",slot:key})}>恢复</Button>}
      </div>)}
  </>;
}

export function Tree({sheet,items,edit}:ViewProps){
  const [expanded,setExpanded]=useState<Record<string,boolean>>({});
  const price=sheet.total!==undefined;
  const panels=sheet.structurePlan?.panels;
  const brace=panels&&!panels.config.braceDisabled?panels.brace:undefined;
  const drawing=braceVariant(panels?.config.braceVariant),count=brace?.perUnit??(sheet.spec.model==="AE-202"?4:2);
  return <div className="bom-tree">
    <div className="bom-line bom-title"><Layers3 size={17}/><strong>{sheet.spec.model} 柜体总成</strong>
      <small>柜体本体 × {sheet.units} 台{price?" · 本体费用另计":""}</small></div>
    {sheet.structurePlan&&<div className="bom-line link-length">安装板 · {sheet.structurePlan.width} × {sheet.structurePlan.height} × {sheet.structurePlan.gauge.mount} mm · {sheet.structurePlan.folded?"双侧折边 "+sheet.structurePlan.config.lip+" mm":"平板"} · 每台 1 块 · 合计 {sheet.units} 块</div>}
    {sheet.structurePlan?.panels?.strips&&sheet.structurePlan.doorStripRule&&!sheet.rows.some(r=>r.assemblyRole==="strip")&&
      <div className="bom-line link-length">门安装条 · {sheet.structurePlan.panels.strips.length} × {sheet.structurePlan.doorStripRule.width} × {sheet.structurePlan.doorStripRule.depth} mm · {sheet.structurePlan.doorStripRule.material} {sheet.structurePlan.doorStripRule.thickness} mm · 每台 {sheet.structurePlan.panels.strips.perUnit} 根 · 合计 {sheet.structurePlan.panels.strips.perUnit*sheet.units} 根</div>}
    {brace&&<div className="bom-line link-length">弯角件 · {drawing?.code??"FJ.WJJ."+brace.length}
      {drawing&&<> · {drawing.material} {drawing.thickness} mm · {drawing.profile} 型 · 排孔 {drawing.count} × Ø{drawing.bore}
        {drawing.unitKg!=null&&<> · 单重 {drawing.unitKg} kg</>}</>}
      {" · 每台 "}{count} 根 · 合计 {count*sheet.units} 根 · 端孔 Ø{brace.endBore}
      {drawing?" · 试装件，加工待核":brace.endPending&&" 试装待核"} · 随门板列示</div>}
    {sheet.structurePlan?.fastening?.kits.map(kit=><div className="bom-line link-length" key={"fastening-"+kit.name}>
      {kit.name} · 每台 {kit.perUnit} {kit.unit} · 合计 {sheet.units*kit.perUnit} {kit.unit} · 待核价，未计入金额</div>)}
    {sheet.structurePlan?.entry?.kits.map(kit=><div className="bom-line link-length" key={"entry-"+kit.name}>
      {kit.name} · 每台 {kit.perUnit} {kit.unit} · 合计 {sheet.units*kit.perUnit} {kit.unit} · 待核价，未计入金额</div>)}
    {sheet.structurePlan?.controls?.kits.filter(k=>!sheet.rows.some(r=>r.assemblyKit===k.name)).map(kit=><div className="bom-line link-length" key={"control-"+kit.name}>
      {kit.name}{kit.code&&!kit.name.includes(kit.code)?" · "+kit.code:""} · 每台 {kit.perUnit} {kit.unit} · 合计 {sheet.units*kit.perUnit} {kit.unit} · 待核价，未计入金额</div>)}
    {sheet.structurePlan?.panels?.kits.map(kit=><div className="bom-line link-length" key={kit.name}>
      {kit.name} · 每台 {kit.perUnit} {kit.unit} · 合计 {sheet.units*kit.perUnit} {kit.unit} · 待核价，未计入金额</div>)}
    {sheet.structurePlan?.kits.map(kit=><div className="bom-line link-length" key={kit.name}>
      {kit.name} · 每台 {kit.perUnit} {kit.unit} · 合计 {sheet.units*kit.perUnit} {kit.unit} · 待核价，未计入金额</div>)}
    {sheet.fixingPlan?.crossbars?.kits?.map(kit=><div className="bom-line link-length" key={"cross-"+kit.name}>
      {kit.name} · 每台 {kit.perUnit} {kit.unit} · 合计 {sheet.units*kit.perUnit} {kit.unit} · 待核价，未计入金额</div>)}
    {kitRows(sheet.fixingPlan?.innerDoor?.kits??[],k=>k.code?{id:k.kind??k.name,code:k.code}:undefined,
      ()=>"inner",(a,b)=>a.unit===b.unit&&a.perUnit===b.perUnit&&Number.isInteger(a.perUnit)&&a.perUnit>0).map(({row,pair})=>{
      const line=(kit:typeof row)=><div className="bom-line link-length" key={kit.name}>
      {aeKitPartName(kit.code,kit.name)}{kit.code&&" · "+kit.code}{kit.length!=null&&" · "+kit.length+" mm"} · 每台 {kit.perUnit} {kit.unit} · 合计 {sheet.units*kit.perUnit} {kit.unit} · 待核价，未计入金额</div>;
      return pair?<details key={pair.key}><summary style={{cursor:"pointer"}}>内门 · {pair.kit.name} · 每台 {row.perUnit} 套 · 合计 {sheet.units*row.perUnit} 套 · 待核价，未计入金额</summary>
        {pair.parts.map(line)}</details>:line(row);
    })}
    {sheet.fixingPlan?.outfit?.kits.map(kit=><div className="bom-line link-length" key={kit.name}>
      {kit.name}{kit.specification&&" · "+kit.specification} · 每台 {kit.perUnit} 套 · 合计 {sheet.units*kit.perUnit} 套{kit.pending&&" · 长度及锁紧待核"} · 待核价，未计入金额</div>)}
    {sheet.hingePlan?.joint&&<div className="bom-line link-length">
      动铰链管 {sheet.hingePlan.joint.length} mm ＋ 插销 · 每台各 {sheet.hingePlan.count} 根 · 合计各 {sheet.units*sheet.hingePlan.count} 根 · 试装待核，未另计价</div>}
    {sheet.linkage?.foam&&<div className="bom-line link-length">
      {sheet.linkage.settings.foamRule?.name??"发泡条"} R{sheet.linkage.settings.radius} · {sheet.linkage.foam.issue ||
        (sheet.linkage.foam.strip!=null?(sheet.linkage.foam.openRuns===2?"左三边 ":"左圈 ")+sheet.linkage.foam.left+(sheet.linkage.foam.openRuns?" mm · 右三边 ":" mm · 右圈 ")+sheet.linkage.foam.right+" mm · 左搭边纵条 "+sheet.linkage.foam.strip+" mm":"每扇 "+sheet.linkage.foam.perDoor+" mm")+" · 每台 "+sheet.linkage.foam.perUnit+" mm · 合计 "+sheet.linkage.foam.totalLength+" mm · "+(sheet.linkage.settings.foamRule?"试装待核":"仅计长度")}
    </div>}
    <WorkbenchTable>
      <thead><tr><th>序号 / 物料</th><th>来源</th><th>单台</th><th>总数</th>
        {price&&<><th>物料单价</th><th>金额</th></>}{edit&&<th>总成</th>}</tr></thead>
      <tbody>
        {Array.from(sections(sheet.rows)).map(([name,rows],index)=>{
          let i=0;
          const path:number[]=[];
          const lines=price||edit?rows:rows.flatMap(r=>r.coverSizes?.map(v=>({...r,...v,coverFaces:v.sides,path:r.path+"/"+v.sides[0]}))??[r]);
          return <Fragment key={name}>
            <tr className="bom-category"><th scope="rowgroup" colSpan={4+Number(!!edit)+Number(price)*2}>{name}</th></tr>
            {bomKitRows(sheet,lines).map(({row:r,pair})=>{
              if(!r.depth)i++;
              path.length=r.depth+1;
              path[r.depth]=r.depth?(path[r.depth]||0)+1:i;
              const part=(r:BomRow,member?:number)=><tr key={r.path} className={r.depth||member?"bom-child":""}>
                <td><div className="bom-tree-name" style={{paddingLeft:Math.min(45,r.depth*13)}}>
                  <small>{index+1}.{path.join(".")}{member?"."+member:""}</small>
                  <div><Details row={r} items={items} sheet={sheet}/><small>{r.code} · {r.kind==="accessory"?"自制":"采购"}</small>
                    {r.rod?.length!=null&&<small>装配长度 {r.rod.length} mm</small>}
                    {rodNote(r.rod)&&<small className="link-alert">{rodNote(r.rod)}</small>}
                    {r.seal&&<small className={r.seal.issue?"link-alert":""}>{r.seal.issue||"上下各一件 · 示意 "+r.seal.size.join(" × ")+" mm"}</small>}
                  </div>
                </div></td>
                <td>{r.source}{r.mode!=="leaf"&&<small>{r.mode==="children"?"子件汇总":"总成核价"}</small>}</td>
                <td>{r.perUnit} {r.unit}</td><td>{r.quantity} {r.unit}</td>
                {price&&<><td>{r.charged?money(r.unitCost):"—"}
                  {r.charged&&r.mode!=="children"&&<small>{r.unitCost==null?"缺价":r.basis}</small>}</td>
                  <td>{!r.charged?"仅展开":money(r.total)}{r.charged&&r.mode==="children"&&<small>汇总值</small>}</td></>}
                {edit&&<td>{r.measure!=="metre"&&<button type="button" className="bom-text"
                  onClick={()=>edit({type:"assembly",row:r})} aria-label={"设置组成 "+aeMountedPartName(r)}>
                  {r.mode==="leaf"?"＋ 组成":"编辑"}</button>}</td>}
              </tr>;
              if(!pair)return part(r);
              const open=!!expanded[pair.key];
              return <Fragment key={pair.key}>
                <tr><td><div className="bom-tree-name"><small>{index+1}.{path.join(".")}</small>
                  <button type="button" className="bom-text" title={pair.kit.codes.join(" / ")} aria-expanded={open}
                    onClick={()=>setExpanded(old=>({...old,[pair.key]:!open}))}>
                    <ChevronRight size={14} style={{transform:open?"rotate(90deg)":undefined}}/>{pair.kit.name}
                  </button></div></td>
                  <td>{r.source}</td><td>{r.perUnit} 套</td><td>{r.quantity} 套</td>
                  {price&&<><td>{kitAmount(pair,"unitCost")}</td><td>{kitAmount(pair,"total")}</td></>}
                  {edit&&<td/>}
                </tr>
                {open&&pair.parts.map((p,n)=>part(p,n+1))}
              </Fragment>;
            })}
          </Fragment>;
        })}
      </tbody>
    </WorkbenchTable>
    {!sheet.rows.length&&<p className="rate-empty">清单为空，可在实际配置添加物料</p>}
  </div>;
}

function Diff({rows}:{rows:LineChange[]}){
  return <div className="bom-diff">
    {rows.map(c=><div key={c.path}>
      <span>{aeKitPartName(c.code,c.name)}<small>{c.specification||c.code}</small></span>
      <span>{c.oldCount} → {c.newCount} {c.unit}</span>
      {c.oldCost!==undefined&&<span>{c.oldCost===null?"—":money(c.oldCost)} → {c.newCost===null?"—":money(c.newCost)}</span>}
    </div>)}
  </div>;
}

export function Log({sheet,edit}:ViewProps){
  const entries=Object.entries(sheet.edits);
  return <div className="bom-log">
    <strong>当前调整 · {entries.length}</strong>
    {entries.map(([key,e])=><div className="bom-line" key={key}>
      <span className="bom-fill">{actions[e.type]} · {e.label}{e.qty?" × "+e.qty:""}
        {sheet.dormant.includes(key)&&<small>当前条件未启用</small>}</span>
      {edit&&<Button size="sm" type="button" variant="ghost" onClick={()=>edit({type:"restore",slot:key})}>恢复</Button>}
    </div>)}
    {!!sheet.comparison.length&&<details open><summary>与上一版对比 · {sheet.comparison.length} 项</summary>
      <Diff rows={sheet.comparison}/></details>}
    {!!sheet.changes.length&&<details open><summary>与当前标配对比 · {sheet.changes.length} 项</summary>
      <Diff rows={sheet.changes}/></details>}
    <strong>本版操作 · {sheet.events.length}</strong>
    {sheet.events.map((e,i)=><details key={i} className="bom-event">
      <summary>{i+1}. {actions[e.type]}　{e.label}{e.difference!=null?"　单台 "+difference(e.difference):""}</summary>
      <small>{e.actor||sheet.actor} · {e.performed?dateLabel(e.performed):e.created?dateLabel(e.created):"未保存"} · {e.spec.model} · {e.spec.width} × {e.spec.height} × {e.spec.depth} mm · {e.units} 台</small>
      <p>{e.reason}</p><Diff rows={e.changes}/></details>)}
    {!entries.length&&!sheet.events.length&&!sheet.comparison.length&&<p className="rate-empty">当前沿用标配</p>}
  </div>;
}

export function HistoryList({versions,load,busy}:{versions:Version[];load:(v:Version)=>void;busy:boolean}){
  return <div className="bom-history">
    <strong>我的清单 · {versions.length} 个版本</strong>
    {!versions.length&&<p className="rate-empty">保存后的版本会出现在这里</p>}
    {versions.map(v=><button key={v.document+":"+v.revision} type="button" disabled={busy} onClick={()=>load(v)}>
      <span><strong>{v.title} · V{v.revision}</strong><small>{v.actor} · {dateLabel(v.created)}</small></span>
      <span>查看 <ChevronRight size={15}/></span></button>)}
  </div>;
}
