import {useEffect,useState,type ReactNode} from "react";
import type {Inspector} from "./mount-face-controls";
import {materialRequest,type PriceRecord} from "./price-library-api";
import {outfitCodes} from "./outfit-layout";
import type {Changes} from "./review-pose";
import type {Dims,Subject} from "./mount-review";
import type {Trial} from "./mount-trial";
import type {Originals} from "./roof-viewers";

export const roofSample=(p:PriceRecord)=>p.code===outfitCodes.weld&&p.selectable!==false;
export type ReviewProps={
  boardView:Inspector;
  scopeName:string;
  s:Subject;items:PriceRecord[];dims:Dims;trial?:Trial;moves:Changes;edit:(moves:Changes,first?:boolean)=>void;
  editing:boolean;preview:boolean;linked:boolean;original:boolean;dirty:boolean;restore?:number;
  select:(mode:string)=>void;note:string;source:[string,string][];adjacent:ReactNode;
};

export function useOriginals(s:Subject){
  const query=new URLSearchParams({id:s.item.id,scope:s.scope,stamp:s.entry.stamp,...(s.tryScope?{tryScope:"1"}:{})}).toString();
  const [count,again]=useState(0);
  const [result,set]=useState<Originals & {query:string;failed?:boolean}>();
  useEffect(()=>{
    const request=new AbortController();
    materialRequest<Originals>("review-sheets?"+query,undefined,request.signal)
      .then(data=>{if(!request.signal.aborted)set({query,...data});})
      .catch(()=>{if(!request.signal.aborted)set({query,sheets:[],included:[],failed:true});});
    return ()=>request.abort();
  },[query,count]);
  return {query,files:result?.query===query?result:undefined,retry:()=>{set(undefined);again(n=>n+1);}};
}
