import {useEffect,useState} from "react";
import {axes,mm,type BaseCheck,type Metric} from "./base-rule-data";
import {details,step,type Reason} from "./rule-feedback";
import {materialRequest} from "./price-library-api";
import {errorText} from "./standard-config";

// Read the same rule at the drawing's size only when the user asks. Its token
// and result never replace those of the editor, including on a late response.
export function useSampleCheck(request:string|undefined){
  const [result,set]=useState<{key:string;check?:BaseCheck;error?:string}>();
  useEffect(()=>{
    if(!request){set(undefined);return;}
    const ctl=new AbortController();
    materialRequest<{baseCheck?:BaseCheck}>("mount-trial",JSON.parse(request),ctl.signal).then(sheet=>{
      if(!ctl.signal.aborted)set({key:request,check:sheet.baseCheck});
    }).catch(e=>{if(!ctl.signal.aborted)set({key:request,error:errorText(e)});});
    return ()=>ctl.abort();
  },[request]);
  return request&&result?.key===request?result:undefined;
}

export function drawingDifferences(source:BaseCheck,locate:(field:Metric)=>void,drawings:()=>void):Reason[]{
  const {drawing,original,differences}=source;
  if(!drawing||!differences)return [];
  return (Object.keys(axes) as Metric[]).flatMap(field=>{
    const delta=differences[field];
    if(!delta)return [];
    const side=delta>0?"大":"小";
    return [details(axes[field]+"比总装图"+side+" "+mm(Math.abs(delta)),
      <><dl className="rf-values">
        <div><dt>总装图</dt><dd>{mm(drawing[field])}</dd></div>
        <div><dt>校正模型</dt><dd>{original?mm(original[field]):"缺少匹配版本"}</dd></div>
        <div><dt>原规格试装</dt><dd>{mm(drawing[field]+delta)}</dd></div>
        <div><dt>试装偏差</dt><dd data-diff>{delta>0?"+":"−"}{mm(Math.abs(delta))}</dd></div>
      </dl><div>请核实{axes[field]}的取值依据，再决定是否调整规则。</div></>,
      step("查看原图",drawings),step("定位到尺寸规则",()=>locate(field)))];
  });
}
