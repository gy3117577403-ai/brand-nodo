import { useEffect, useState } from "react";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { AssemblyScene } from "./automatic-assembly";
import { CabinetBar } from "./fitting-controls";
import { materialRequest, type PriceRecord } from "./price-library-api";
import type { LinkSettings, Linkage } from "./ae-linkage";
import type { Sheet } from "./bom-data";
import type { Spec } from "./fitting-layout";

export function LinkageStudio({initial,records,close,hinges}:{initial:Spec;hinges?:boolean;records:PriceRecord[];close:()=>void}) {
  const [spec,setSpec]=useState<Spec>({...initial,height:hinges?initial.height:Math.max(initial.height,1100)});
  const [sheet,setSheet]=useState<Sheet>();
  const [draft,setDraft]=useState<Pick<Linkage,"settings"|"revision">>();
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try {
        const result=await materialRequest<Sheet>("bom",{document:crypto.randomUUID(),revision:0,steps:[],units:1,
          spec:{model:spec.model,hinge:spec.hinge,door:spec.model==="AE-202"?"double":"single",
            width:spec.width,height:spec.height,depth:spec.depth,material:"steel",thickness:spec.gauge||1.5,baseHeight:0}},controller.signal);
        if(controller.signal.aborted)return;
        if(!result.linkage)throw new Error("请核对柜型联动规则");
        setSheet(result);setLoading(false);
      } catch(e){
        if(!controller.signal.aborted)setError(e instanceof Error?e.message:"读取失败");
      }
    },110);
    return ()=>{controller.abort();clearTimeout(timer);};
  },[spec]);
  const current=draft??sheet?.linkage;
  const leave=()=>!draft||window.confirm("放弃当前未保存的联动尺寸？");
  function update(next:Spec) {
    if(saving)return;
    if(next.model!==spec.model){
      if(!leave())return;
      setDraft(undefined);setSheet(undefined);
      next={...next,height:spec.height};
    }
    setLoading(true);setError("");setMessage("");setSpec(next);
  }
  const back=()=>{if(!saving&&leave())close();};
  function edit(settings?:LinkSettings) {
    if(!settings){back();return;}
    if(!current||saving)return;
    setMessage("");setError("");
    setDraft({revision:current.revision,settings});
  }
  async function save() {
    if(!sheet||!current||saving||loading)return;
    if(!window.confirm("将这些尺寸设为 "+spec.model+" 的默认值？已保存的清单保持原样。"))return;
    setSaving(true);setError("");
    try {
      const saved=await materialRequest<Pick<Linkage,"revision"|"settings">>("linkage",{
        action:"linkage",model:spec.model,revision:current.revision,settings:current.settings});
      setDraft(undefined);setSheet({...sheet,linkage:{...sheet.linkage!,...saved}});
      setMessage("已保存 "+spec.model+" 默认值 · V"+saved.revision);
      window.dispatchEvent(new Event("nodo-materials-changed"));
    } catch(e) {setError(e instanceof Error?e.message:"保存失败");}
    finally {setSaving(false);}
  }
  return <Dialog open onOpenChange={v=>{if(!v)back();}}>
    <DialogContent className="arc-workbench-theme fit-dialog" title="装配联动 · 柜型默认值" closeLabel="返回安装规则">
      <div className="fit-layout link-studio">
        <CabinetBar spec={spec} update={update}/>
        {sheet&&current?<AssemblyScene key={spec.model} sheet={sheet} records={records} refreshing={loading||saving}
          tune={{value:current.settings,edit,apply:save,busy:saving,global:true,start:hinges?"hinges":undefined}}/>:<div/>}
        <div className="link-status" role="status">
          {error?<span className="link-alert">{error}</span>:message||(loading?"正在试装…":saving?"正在保存…":
            spec.model+" · "+(draft?"未保存":current?.revision?"默认 V"+current.revision:"示例尺寸")+" · 仅试装，不生成加工图")}
          {error&&<button type="button" onClick={()=>update({...spec})}>重新读取</button>}
        </div>
      </div>
    </DialogContent>
  </Dialog>;
}
