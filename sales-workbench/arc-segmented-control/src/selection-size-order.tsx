import { useState } from "react";
import type { Size } from "./selection-dimension-crop";

export const axes=["width","height","depth"] as const;
export const axisNames=["宽","高","深"];
export const measured=(size:Size)=>axes.map(k=>size[k]).join(" × ");
export const validSize=(size:Size)=>axes.every(k=>/^\d{1,8}(?:\.\d{1,8})?$/.test(size[k])&&Number(size[k])>0);
export function parseSize(raw:string){
  const text=raw.normalize("NFKC").replace(/毫米|mm/gi,"").trim();
  const name="宽高深whd";
  const labels=Array.from(text.toLowerCase().matchAll(/([宽高深whd])\s*[=:]?\s*(\d+(?:\.\d+)?)/g));
  if(labels.length===3){
    const result={width:"",height:"",depth:""};
    for(const [,code,value] of labels)result[axes[name.indexOf(code)%3]]=value;
    if(validSize(result))return {result,explicit:true};
  }
  const values=(/^\d+\.\d+\.\d+$/.test(text)?text.split("."):text.split(/\s*[×✖xX*+。,]\s*|\s+/)).map(v=>v.trim());
  if(values.length!==3)return;
  const [width,height,depth]=values;
  const result={width,height,depth};
  if(validSize(result))return {result,explicit:false};
}

export function SizeOrder({size,update}:{size:Size;update:(value:Size)=>void}){
  const [order,choose]=useState(0);
  const orders=["012","021","102","120","201","210"];
  const reassign=(index:number)=>{
    const [width,height,depth]=axes.map((_,i)=>size[axes[orders[index].indexOf(String(i))]]);
    return {width,height,depth};
  };
  return <div className="tune-axis-order">
    <label>原文顺序
      <select value={order} onChange={e=>{
        const index=Number(e.currentTarget.value);
        choose(index);
        update(reassign(index));
      }}>
        {orders.map((v,i)=><option key={v} value={i}>{[...v].map(n=>axisNames[+n]).join(" × ")}</option>)}
      </select>
    </label>
    <strong>{axes.map((k,i)=>axisNames[i]+" "+reassign(order)[k]).join("　")}</strong>
  </div>;
}