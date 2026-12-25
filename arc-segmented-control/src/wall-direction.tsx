import {useEffect, useRef} from "react";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import type {WallDirection} from "./fixing-layout";
import "./fixing.css";

const choices = [
  {value:"vertical", label:"上下安装", title:"上排向上，下排向下"},
  {value:"horizontal", label:"左右安装", title:"左列向左，右列向右"},
];

type Props = {value:WallDirection; change?:(next:WallDirection)=>void; actions?:React.ReactNode};

export function WallDirectionSwitch({value, change, actions}:Props) {
  const root=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!change)return;
    const press=(event:KeyboardEvent)=>{
      if(event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey ||
         event.metaKey || event.shiftKey || event.key.toLowerCase()!=="r")return;
      const el=root.current, target=event.target;
      if(!el || !el.getClientRects().length || el.closest('[inert],[aria-hidden="true"]'))return;
      if(target instanceof HTMLElement && (target.isContentEditable ||
        target.closest('input,textarea,select,[role="textbox"],[role="combobox"],[role="spinbutton"],[role="searchbox"]')))return;
      // Only the active picker (or the unobscured cabinet) owns this shortcut.
      const dialogs=document.querySelectorAll<HTMLElement>('dialog[open],[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]');
      const active=Array.from(dialogs).reverse().find(d=>d.getClientRects().length && !d.closest('[inert],[aria-hidden="true"]'));
      if(active && !active.contains(el))return;
      event.preventDefault();
      change(value==="vertical"?"horizontal":"vertical");
    };
    window.addEventListener("keydown",press);
    return ()=>window.removeEventListener("keydown",press);
  },[value,change]);
  return <div ref={root} className="wall-direction" aria-keyshortcuts={change?"R":undefined}>
    <div className="wall-direction-label">安装方向{change?<kbd title="按 R 切换四件安装方向">R</kbd>:
      <span>{value==="horizontal"?"左右安装":"上下安装"}</span>}{actions}</div>
    {change&&<SegmentedControl fullWidth label="壁挂件安装方向" options={choices} value={value}
      onValueChange={next=>{if(next!==value && (next==="horizontal"||next==="vertical"))change(next);}}/>}
  </div>;
}
