import {useEffect,useMemo,useState} from "react";
import Button from "./arc/button/button";
import {materialRequest} from "./price-library-api";
import {errorText} from "./standard-config";
import type {OpenScope} from "./mount-scope";
import {canTrial,trialScopesFor} from "./mount-scope-data";
import {subjects,type Data,type TrialRequest,type Subject,type ReviewCase,type RecordEntry} from "./mount-review";
import {RuleDetail} from "./mount-review-detail";
import "./scope-trial.css";

type Props={
  request:TrialRequest; data:Data;list:Subject[];leave:()=>void;guard:(go?:()=>void)=>void;
  selectScope:(scope:string)=>void;editScope:OpenScope;
  drafted:(key:string,scope:string,entry:ReviewCase)=>void;
  busy:boolean;wait:(v:boolean)=>void;change:(v:boolean)=>void;
  done:(key:string,log:RecordEntry)=>void;refresh:()=>void;
};

// A trial lives outside the directory. The extra case must never affect the review counts.
export function ScopeTrial({request,data,list,leave,guard,selectScope,editScope,drafted,busy,wait,change,done,refresh}:Props){
  const {scope,project}=request;
  const id=request.id??project?.itemId;
  // Keep the previous shell inert during a switch. Never put its pose under the next label.
  const [prepared,update]=useState<{scope:string;entry:ReviewCase}>();
  const entry=prepared?.entry,shown=prepared?.scope;
  const switching=!!shown&&shown!==scope;
  const [message,fail]=useState("");
  const [retry,again]=useState(0);
  const matches=data.items.filter(i=>(!id||i.id===id)&&canTrial(i,scope.split(":")[0]));
  const item=matches.length===1?matches[0]:undefined;
  useEffect(()=>{
    if(!item)return;
    const ctl=new AbortController();
    fail("");
    materialRequest<{entry:ReviewCase}>("mount-trial",{id:item.id,scope,operation:"prepare",
      managementVersion:item.managementVersion??0},ctl.signal).then(r=>{
      if(!ctl.signal.aborted)update({scope,entry:r.entry});
    }).catch(e=>{if(!ctl.signal.aborted)fail(errorText(e));});
    return ()=>ctl.abort();
  },[item,scope,retry]);
  const sample=useMemo(()=>{
    if(!entry||!item||!shown)return;
    const q=subjects({...data,items:[item],index:{[item.id]:{[shown]:entry}}})[0];
    if(!q)return;
    return {...q,tryScope:true,project};
  },[data,item,entry,shown,project]);
  if(!item||message)return <div className="mr-message" role="alert">
    {message||"找不到唯一的焊接式防雨顶模型，请核对自制件库。"}
    <Button size="sm" variant="secondary" onClick={leave}>返回</Button>
    {message&&<Button size="sm" onClick={()=>{again(v=>v+1);refresh();}}>重新读取</Button>}
  </div>;
  if(!sample||!entry)return <div className="mr-message" role="status"><span className="mr-spin"/>准备试装柜体…</div>;
  function saved(log:RecordEntry){
    if(!entry||!sample||switching)return;
    change(false);
    if(log.placementChange){done(sample.key,log);return;}
    if(log.state==="confirmed"){
      // Continue in the same editor after saving. The directory refresh reconciles this snapshot.
      if(log.selected&&log.edition){
        const draft=log.remainingDraft?{...log.remainingDraft,actor:log.actor,created:log.created,
          revision:log.revision,matches:true}:undefined;
        update({scope,entry:{...entry,active:log.edition,revision:log.revision,parameterDraft:draft,
          parameterHistory:draft?[draft,...(entry.parameterHistory??[])].slice(0,10):entry.parameterHistory,
          history:[log,...entry.history]}});
      }
      done(sample.key,log);return;
    }
    const next=log.parameterDraft?{...entry,revision:log.revision,parameterDraft:log,
      parameterHistory:[log,...(entry.parameterHistory??[])].slice(0,10)}:
      {...entry,revision:log.revision,history:[log,...entry.history]};
    update({scope,entry:next});
    drafted(sample.item.id,scope,next);
  }
  return <RuleDetail key={sample.key+":"+entry.stamp+":"+entry.revision} subject={sample} data={data}
    siblings={list.filter(r=>r.item.id===item.id)} projectSize={project?.dims} advance={false}
    trialSwitch={project?undefined:{options:trialScopesFor(item,data.info),select:selectScope}}
    editScope={editScope} guard={guard} visit={()=>guard(leave)} save={saved}
    busy={busy||switching} wait={wait} onDirty={change} refresh={refresh}/>;
}
