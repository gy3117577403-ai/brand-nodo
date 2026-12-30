import { useId } from "react";
import { pictureUrl, type Family } from "./series-data";
import { onSnapshotClear } from "./workspace-snapshot";

const previews = new Map<string,string>();
onSnapshotClear(()=>previews.clear());

// Sample the first already rendered frame. No model request, independent WebGL context or disk cache.
export function rememberEnclosure(source:HTMLCanvasElement, type:string) {
  if (previews.has(type) || !source.height || !source.width) return;
  try {
    const buffer=document.createElement("canvas"), ctx=buffer.getContext("2d");
    if (!ctx) return;
    buffer.width=360;buffer.height=206;
    const scale=Math.min(360/source.width,206/source.height);
    const w=scale*source.width, h=scale*source.height;
    ctx.drawImage(source,(360-w)/2,(206-h)/2,w,h);
    previews.set(type,buffer.toDataURL("image/png"));
  } catch { /* The line illustration is always available. */ }
}

export function SeriesCover({row,model}:{row:Family;model?:string}) {
  const id=useId().replace(/:/g,"");
  const code=row.value;
  const ae=code==="AE";
  const type=model==="AE_DOUBLE"||model==="AE-202"||model==="JE_DOUBLE" ? "AE-202":"AE-101";
  const image=row.profile.picture ? pictureUrl(row.profile.picture) :
    ae && row.technical.includes(type) ? previews.get(type) : "";
  if (image) return <img className="sc-image" loading="lazy" src={image} alt={row.label}/>;
  const desk=code==="OP_TABLE";
  const double=ae? type==="AE-202" : code.includes("WIDE") || code==="JS" || code==="JC:LUXURY";
  const width=double?74:ae?58:desk?80:46, height=ae?65:desk?55:83;
  const y=103-height, x=84-width/2, shade="url(#"+id+")";
  // Frame the illustrated enclosure rather than the full construction grid.
  const top=y-(desk?21:14);
  const frame=[x-18,top,width+55,114-top].join(" ");
  return <svg className="sc-image sc-ink" viewBox={frame} preserveAspectRatio="xMidYMid meet" aria-hidden>
    <defs><linearGradient id={id} x2="0.8" y2="1"><stop stopColor="#fff"/><stop offset="1" stopColor="#dbeaf0"/></linearGradient></defs>
    <g fill="none" stroke="#a7c5cd" strokeWidth=".65" opacity=".58">
      <path d="m16 90 75 22 76-26M24 99l64-23 71 20" strokeDasharray="3 4"/>
      <path d={`M${x-10} ${y}v${height}m-3 -1 6 2m-6 -${height+2} 6 2`}/>
    </g>
    <g transform={`translate(${x} ${y})`} strokeLinejoin="round" stroke="#517c8d" strokeWidth="1">
      <path d={`M0 ${height}l${width+12} 4 27-11 -${width+19}-4Z`} fill="#45889b" opacity=".12" stroke="none"/>
      <path fill="#adcbd6" d={`M${width} 0l19-9v${height}l-19 9Z`}/>
      <path fill="#f2fafc" d={`M0 0l19-9h${width}l-19 9Z`}/>
      <rect width={width} height={height} fill={shade}/>
      <g stroke="#779baa" fill="none" strokeWidth=".7">
        <rect x="3" y="3" width={width-6} height={height-6}/>
        {double && <path d={`M${width/2} 3v${height-6}`}/>}
        {desk && <path d={`M-4 -8h${width+8}l15-9v8l-15 12H-4Z M-4-8V3h${width+8}V-8`} fill={shade}/>}
        {!ae && !desk && <path d={`M3 14h${width-6}M0 ${height-7}h${width}`}/>}
        {code.startsWith("J") && [0,3,6].map(offset=><path key={offset} d={`M${width+5} ${height-16-offset}l9-4`}/>)}
      </g>
      <rect x={double?width/2-6:width-10} y={height*.45} width="3" height="10" rx="1" fill="#236679"/>
      <path stroke="#268e96" strokeWidth="2" d="M7 8h9"/>
    </g>
  </svg>;
}
