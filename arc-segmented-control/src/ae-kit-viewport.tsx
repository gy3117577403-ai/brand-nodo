import {useEffect,useState,type Ref} from "react";
import {RotateCcw} from "lucide-react";
import {MeshViewport} from "./price-model-viewer";
import {materialMeshKey, readMaterialMesh} from "./engineering-cabinet-mesh";
import {catalogMesh} from "./catalog-preview";
import type {CabinetMesh} from "./engineering-board-geometry";
import type {PriceGroup} from "./price-material-groups";
import "./ae-kit-detail.css";

type Pair=PriceGroup&{paired:true};
type Vector=[number,number,number];

// A rigid, side-by-side presentation of the two current meshes. No rescaling,
// fabricated geometry, assembly transform changes or writes to cached vertices.
function together(meshes:CabinetMesh[],ids:string[]):CabinetMesh{
  const bounds=meshes.map(mesh=>{
    const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
    for(const part of mesh.parts)for(const p of part.vertices??[])for(let i=0;i<3;i++){
      low[i]=Math.min(low[i],p[i]);high[i]=Math.max(high[i],p[i]);
    }
    const span=high.map((n,i)=>n-low[i]);
    if(!span.every(Number.isFinite))throw Error("套件模型缺少有效几何数据");
    return {span,centre:high.map((n,i)=>(n+low[i])/2)};
  });
  const width=Math.max(...bounds.flatMap(b=>b.span));
  let x=0;
  return {parts:meshes.flatMap((mesh,index)=>{
    const {span,centre}=bounds[index];
    const axis=span.indexOf(Math.max(...span));
    const horizontal=axis===0?span[2]:span[0];
    // Rotate about the part centre to put the long axis along Z.
    const offset=x+horizontal/2;
    x+=horizontal+width*.15;
    return mesh.parts.map((part,i)=>({...part,id:ids[index]+"."+i,
      vertices:part.vertices?.map(([a,b,c]):Vector=>{
        const [u,v,w]=[a-centre[0],b-centre[1],c-centre[2]];
        return axis===0?[offset-w,v,u]:axis===1?[offset+u,-w,v]:[offset+u,v,w];
      })}));
  })};
}

export function KitViewport({pair,viewportRef,traveling}:{
  pair:Pair;viewportRef?:Ref<HTMLDivElement>;traveling?:boolean;
}){
  const [mesh,setMesh]=useState<CabinetMesh>();
  const [error,fail]=useState("");
  const [retry,again]=useState(0);
  const key=pair.parts.map(materialMeshKey).join("/");
  useEffect(()=>{
    const job=new AbortController();
    setMesh(undefined);fail("");
    Promise.all(pair.parts.map(async p=>catalogMesh(await readMaterialMesh(p,job.signal),p)))
      .then(parts=>{if(!job.signal.aborted)setMesh(together(parts,pair.parts.map(p=>p.id)));})
      .catch(err=>{if(!job.signal.aborted)fail(err instanceof Error?err.message:"暂时无法读取套件模型");});
    return ()=>job.abort();
  },[key,retry]);
  return <MeshViewport name={pair.name} inspect mesh={mesh} meshUrl={mesh?key:null}
      emptyLabel={error||"正在读取套件模型"} viewportRef={viewportRef} traveling={traveling}>
    {error?<button type="button" className="ak-retry" onClick={()=>again(v=>v+1)}><RotateCcw size={14}/>重新载入</button>:
      mesh&&<span className="pc-model-caption">整套展示 · {pair.kitId.endsWith("rods")?"上、下各一根":"铰链侧、锁侧各一件"}</span>}
  </MeshViewport>;
}
