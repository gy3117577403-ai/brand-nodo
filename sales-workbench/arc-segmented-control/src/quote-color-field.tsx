import { useEffect, useState } from "react";
import { workspaceLogin } from "./preview-account-switch";
import { workspaceApiOrigin } from "./selection-api";

type Choices = { saved: string[]; hidden: string[] };

export async function readChoices(change?: {action: "save" | "remove"; color: string}): Promise<Choices> {
  const reply = await fetch(workspaceApiOrigin + "/api/quote-color-options", change ? {
    method: "POST", headers: { "Content-Type": "application/json", "X-NODO-Request": "sales-workspace" },
    body: JSON.stringify(change),
  } : { cache: "no-store" });
  if (!reply.ok) throw new Error("色号选项暂时无法保存或读取。");
  return reply.json();
}

// Existing private colours stay private. New free text belongs only to the edited line.
export function usePersonalColors(enabled:boolean) {
  const account=workspaceLogin()?.id;
  const [personal,set]=useState<{owner:string;colors:string[]}>();
  useEffect(()=>{
    if(!enabled||!account)return;
    let live=true;
    const key=(v:string)=>v.normalize("NFKC").replace(/\s+/g,"").toUpperCase();
    void readChoices().then(({saved,hidden})=>{
      const skip=new Set(hidden.map(key));
      if(live)set({owner:account,colors:saved.filter(v=>!skip.has(key(v)))});
    }).catch(()=>{ /* Company options still work if private history is unavailable. */ });
    return ()=>{live=false;};
  },[account,enabled]);
  return personal&&personal.owner===account?personal.colors:undefined;
}
