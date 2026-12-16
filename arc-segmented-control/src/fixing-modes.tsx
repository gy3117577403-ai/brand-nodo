import {candidate,type Sheet,type Step} from "./bom-data";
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
    const key="part:"+eye.id;
    const restore=edits[key]?.type==="remove"?key:edits["group:吊环"]?"group:吊环":"";
    change(restore?{type:"restore",id:restore}:{type:"add",id:eye.id});
  }
  const floor=spec.baseHeight>0;
  return <div className="fix-modes" role="group" aria-label="安装方式">
    <strong>{wall?(ring?"壁挂 + 吊装":"壁挂安装"):floor?"落地预留":ring?"顶部吊装":"普通安装"}</strong>
    <select disabled={disabled} aria-label="背板壁挂件" value={wall?.id??""} onChange={e=>toggle(e.target.value)}>
      <option value="">无壁挂件</option>
      {options.map((m,i)=>m&&<option key={m.id} value={m.id}>{i?"蝴蝶型壁挂件 40":"蝴蝶型壁挂件"}</option>)}
    </select>
    {spec.model==="AE-101"&&<label>
      <input type="checkbox" checked={!!ring} disabled={disabled||(!eye&&!ring)} onChange={lift}/>
      M12 吊环{ring?" × "+ring.perUnit:""}
    </label>}
    {floor&&<span>底座预留 {spec.baseHeight} mm</span>}
    {wall&&(ring||floor)&&<small>组合安装 · 请核对安装空间</small>}
  </div>;
}
