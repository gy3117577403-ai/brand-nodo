import {useState} from "react";
import {Crosshair} from "lucide-react";
import type {PriceRecord} from "./price-library-api";
import {presets} from "./fitting-layout";
import {InnerDoorStudio} from "./inner-door-studio";
import type {InnerPostRule} from "./inner-door-layout";

export function InnerPostLibrary({records,rule,scopes,alone}:{
  records:PriceRecord[];rule:InnerPostRule;scopes:string[];alone:boolean
}){
  const [open,expand]=useState(false);
  const hinge=scopes.includes("AE-101:right")&&!scopes.includes("AE-101:left")?"right":"left";
  const studio=<InnerDoorStudio key={hinge} initial={{...presets["AE-101"],hinge}} records={records}
    embedded={rule} close={()=>expand(false)}/>;
  if(alone)return studio;
  return <details name="mount-structure-rule" className="stud-result" onToggle={e=>expand(e.currentTarget.open)}>
    <summary><Crosshair size={16}/>{rule.name} · {rule.code} · 进深待核</summary>
    {open&&studio}
  </details>;
}
