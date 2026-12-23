import type {Proof} from "./assembly-evidence";
import Tooltip from "./arc/tooltip/tooltip";
import "./assembly-register.css";

export function EvidenceTag({value,label,onClick}:{value:Proof;label?:string;onClick?:()=>void}){
  const text=[label,value.label,value.detail].filter(Boolean).join(" · ");
  const tag=<span className="ae-evidence" data-grade={value.grade}>{value.label}</span>;
  return onClick?<Tooltip content={<span className="ae-evidence-tip">{text}</span>}>
    <button className="ae-link" type="button" aria-label={text} onClick={e=>{e.stopPropagation();onClick();}}>{tag}</button>
  </Tooltip>:<span title={text} aria-label={text}>{tag}</span>;
}
