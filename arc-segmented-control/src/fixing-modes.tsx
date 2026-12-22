import {choice,selection} from "./ae-choice";
import {candidate,type Sheet,type Step} from "./bom-data";
import {outfitCodes,isRoof} from "./outfit-layout";
import {eyeCode,wallCodes} from "./fixing-layout";
import type {MaterialCatalog,PriceRecord} from "./price-library-api";

// The active mode is always derived from the actual rows, including manual overrides.
export function FixModes({sheet,items,info,change,disabled}:{
  sheet:Sheet;items:PriceRecord[];info:MaterialCatalog;change:(step:Step)=>void;disabled:boolean;
}) {
  const {spec,edits}=sheet;
  const rows=sheet.rows.filter(r=>!r.depth);
  const wall=rows.find(r=>wallCodes.includes(r.code));
  const ring=rows.find(r=>r.code===eyeCode);
  const pool=items.filter(p=>candidate(p,spec,info));
  const options=wallCodes.map(code=>pool.find(m=>m.code===code));
  const eye=pool.find(m=>m.code===eyeCode&&m.specification===(spec.material==="stainless"?"不锈钢配置":"普钢配置"));
  function toggle(id:string) {
    const active=wall?.id;
    if(!id&&active)return change({type:"remove",id:active});
    if(!id||id===active)return;
    if(wall)return change({type:"replace",id:wall.id,target:id,qty:wall.perUnit});
    const restore=edits["part:"+id]?.type==="remove"?"part:"+id:edits["group:壁挂件"]?"group:壁挂件":"";
    change(restore?{type:"restore",id:restore}:{type:"add",id});
  }
  function lift() {
    if(ring)return change({type:"remove",id:ring.id});
    if(!eye)return;
    if(rain)return change({type:"add",id:eye.id,qty:2});
    const key="part:"+eye.id;
    const restore=edits[key]?.type==="remove"?key:edits["group:吊环"]?"group:吊环":"";
    change(restore?{type:"restore",id:restore}:{type:"add",id:eye.id});
  }
  const foot=rows.find(m=>m.code===outfitCodes.base);
  const lid=rows.find(m=>m.code===outfitCodes.cover);
  const rain=rows.find(m=>isRoof(m.code));
  const base=pool.find(m=>m.code===outfitCodes.base);
  const cover=pool.find(m=>m.code===outfitCodes.cover);
  const roofs=pool.filter(m=>isRoof(m.code));
  const footChoice=!foot&&base?choice(sheet,base.code):undefined;
  const floor=!!foot || spec.baseHeight>0;
  const add=(id:string,qty=1)=>change({type:"add",id,qty});
  return <div className="fix-modes" role="group" aria-label="安装方式">
    <strong>{wall?(ring?"壁挂 + 吊装":"壁挂安装"):foot?"落地安装":floor?"落地预留":ring?"顶部吊装":"普通安装"}</strong>
    <select disabled={disabled} aria-label="背板壁挂件" value={wall?.id??""} onChange={e=>toggle(e.target.value)}>
      <option value="">无壁挂件</option>
      {options.map((m,i)=>m&&<option key={m.id} value={m.id}>{i===2?"小壁挂孔件":i?"蝴蝶型壁挂件 40":"蝴蝶型壁挂件"}</option>)}
    </select>
    {spec.model==="AE-101"&&<label title={!ring&&rain?"预览将防雨顶换为吊环":undefined}>
      <input type="checkbox" checked={!!ring} disabled={disabled||(!ring&&!eye)} onChange={lift}/>
      M12 吊环{ring?" × "+ring.perUnit:rain?" · 预览换装":""}
    </label>}
    {spec.model==="AE-101"&&<>
      {(base||foot)&&<label title={footChoice?.reason}><input type="checkbox" disabled={disabled||footChoice?.state==="blocked"} checked={!!foot}
        onChange={()=>foot?change({type:"remove",id:foot.id}):add(base!.id)}/>焊接底座</label>}
      {foot&&cover&&<select aria-label="底座盖板数量" disabled={disabled} value={lid?.perUnit??0}
        onChange={e=>{const qty=Number(e.target.value);if(lid)change({type:qty?"quantity":"remove",id:lid.id,qty});else if(qty)add(cover.id,qty);}}>
        {[0,1,2,3,4].map(n=><option value={n} key={n}>{n?n+" 块盖板":"无盖板"}</option>)}
      </select>}
      {!!roofs.length&&<select disabled={disabled} aria-label="防雨顶款式" value={rain?.id??""}
        onChange={e=>{const id=e.target.value;if(rain)change(id?{type:"replace",id:rain.id,target:id,qty:1}:{type:"remove",id:rain.id});else if(id)add(id);}}>
        <option value="">无防雨顶</option>
        {roofs.map(m=>{
          const hint=selection(sheet,m.code,rain?.id);
          const blocked=hint?.state==="blocked"&&m.id!==rain?.id;
          return <option key={m.id} value={m.id} disabled={blocked} title={hint?.reason}>
            {m.code===outfitCodes.weld?"焊接防雨顶":"FJD1 防雨顶"}{blocked?" · 尺寸不足":ring?" · 预览换装":""}
          </option>;
        })}
      </select>}
      {sheet.fixingPlan?.outfit&&<span>安装总高 {sheet.fixingPlan.outfit.totalHeight} mm</span>}
    </>}
    {floor&&!foot&&<span>底座预留 {spec.baseHeight} mm</span>}
    {wall&&(ring||floor)&&<small>组合安装 · 请核对安装空间</small>}
  </div>;
}
