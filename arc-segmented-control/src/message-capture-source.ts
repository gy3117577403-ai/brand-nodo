export type Rect = { x:number; y:number; width:number; height:number };
export const fallback = "请按 Win + Shift + S 截图，回到这里按 Ctrl + V 粘贴。";

export function makeCanvas(width:number,height:number) {
  const canvas=document.createElement("canvas");
  canvas.width=Math.max(1,Math.round(width));
  canvas.height=Math.max(1,Math.round(height));
  return canvas;
}

function intersects(a:Rect,b:Rect) {
  return a.x < b.x+b.width && a.y < b.y+b.height && b.x < a.x+a.width && b.y < a.y+a.height;
}

function unavailable() {
  return new Error("这块画面无法安全读取。" + fallback);
}

function imageLayer(node:HTMLCanvasElement|HTMLImageElement,box:Rect,area:Rect,ratio:number) {
  if (node instanceof HTMLImageElement) {
    const src=node.currentSrc || node.src;
    if (!node.complete || !node.naturalWidth || !src || (new URL(src,location.href).origin!==location.origin && !src.startsWith("data:image/"))) throw unavailable();
  }
  const x=Math.max(box.x,area.x),y=Math.max(box.y,area.y);
  const width=Math.min(area.x+area.width,box.x+box.width)-x;
  const height=Math.min(area.y+area.height,box.y+box.height)-y;
  const img=makeCanvas(width*ratio,height*ratio);
  const ctx=img.getContext("2d")!;
  try {
    ctx.drawImage(node,(box.x-x)*ratio,(box.y-y)*ratio,box.width*ratio,box.height*ratio);
    // Read back the crop alone. Browsers may clear WebGL's drawing buffer between frames.
    const pixels=ctx.getImageData(0,0,img.width,img.height).data;
    if (node instanceof HTMLCanvasElement && !pixels.some((v,i)=>i%4===3 && v>0)) throw unavailable();
  } catch { throw unavailable(); }
  return {x,y,width,height,img};
}

function textLayer(text:Text,style:CSSStyleDeclaration,origin:Rect) {
  const range=document.createRange();
  range.selectNodeContents(text);
  const lines=[...range.getClientRects()].filter(r=>r.height>0 && r.width>0);
  if (!lines.length) return;
  const layer=document.createElement("span");
  const rect=range.getBoundingClientRect();
  const line=lines[0];
  Object.assign(layer.style,{
    position:"absolute",left:(rect.x-origin.x)+"px",top:(line.y-origin.y)+"px",
    whiteSpace:lines.length===1 ? "pre" : "pre-wrap",width:lines.length===1 ? "auto" : (rect.width+1)+"px",
    lineHeight:(lines.length===1 ? line.height : lines[1].y-line.y || line.height)+"px",
    fontFamily:style.fontFamily,fontSize:style.fontSize,fontWeight:style.fontWeight,fontStyle:style.fontStyle,
    letterSpacing:style.letterSpacing,color:style.color,textDecoration:style.textDecoration,
    textTransform:style.textTransform,wordBreak:style.wordBreak,textAlign:style.textAlign
  });
  layer.textContent=style.whiteSpace.startsWith("pre") ? text.data : text.data.replace(/\s+/g," ").trim();
  return layer;
}

// Render only local, visible pixels and text. No DOM cloning, page HTML, remote
// styles, event handlers, or media URLs are copied into the generated document.
export async function captureWorkspace(area:Rect) {
  const ratio=Math.min(Math.max(1,devicePixelRatio),2,4096/area.width,4096/area.height);
  const result=makeCanvas(area.width*ratio,area.height*ratio);
  const root=document.createElement("div");
  Object.assign(root.style,{position:"relative",width:area.width+"px",height:area.height+"px",overflow:"hidden",background:"#fff"});
  function render(node:Element,parent:HTMLElement,origin:Rect) {
    if (node.matches("script,style,template,link,meta,noscript,.mc-ui,.mc-scrim,.mc-capture,[data-order-chat-host],[data-capture-private]")) return;
    const style=getComputedStyle(node);
    if (style.display==="none" || style.visibility!=="visible" || style.opacity==="0") return;
    const rect=node.getBoundingClientRect();
    const visible=rect.width>0 && rect.height>0 && intersects(rect,area);
    if (!visible && style.overflow!=="visible" && node!==document.body) return;
    if (visible && node.matches("iframe,object,embed,video,input[type=password]")) throw unavailable();
    const box=document.createElement("div");
    Object.assign(box.style,{
      position:"absolute",left:(rect.x-origin.x)+"px",top:(rect.y-origin.y)+"px",width:rect.width+"px",height:rect.height+"px",
      overflowX:style.overflowX==="visible"?"visible":"hidden",overflowY:style.overflowY==="visible"?"visible":"hidden",
      borderRadius:style.borderRadius,backgroundColor:style.backgroundColor,opacity:style.opacity,boxShadow:style.boxShadow,
      zIndex:node.matches(":modal") ? "2147483647" : style.zIndex
    });
    if (visible) {
      if (style.backgroundImage.includes("url(")) throw unavailable();
      box.style.backgroundImage=style.backgroundImage;
      if ([style.borderTopWidth,style.borderRightWidth,style.borderBottomWidth,style.borderLeftWidth].some(v=>parseFloat(v))) {
        const edges=document.createElement("div");
        Object.assign(edges.style,{position:"absolute",inset:"0",borderRadius:style.borderRadius,borderTop:style.borderTop,
          borderRight:style.borderRight,borderBottom:style.borderBottom,borderLeft:style.borderLeft});
        box.append(edges);
      }
    }
    if (node instanceof HTMLCanvasElement || node instanceof HTMLImageElement) {
      if (!visible) return;
      const layer=imageLayer(node,rect,area,ratio);
      const img=document.createElement("img");
      img.src=layer.img.toDataURL();
      Object.assign(img.style,{position:"absolute",left:(layer.x-rect.x)+"px",top:(layer.y-rect.y)+"px",
        width:layer.width+"px",height:layer.height+"px"});
      box.append(img);
    } else if (node instanceof SVGSVGElement) {
      if (!visible) return;
      const svg=node.cloneNode(true) as SVGSVGElement;
      for (const el of [svg,...svg.querySelectorAll("*")]) {
        if (!/^(svg|g|path|rect|polyline|polygon|circle|ellipse|line|text|tspan|defs|clipPath|marker)$/.test(el.localName)) {
          el.remove();continue;
        }
        for (const attr of [...el.attributes]) {
          if (/^on|href|^style$|^id$|^src/i.test(attr.name) || /url\s*\(/i.test(attr.value)) el.removeAttribute(attr.name);
        }
      }
      Object.assign(svg.style,{color:style.color,width:"100%",height:"100%"});
      box.append(svg);
    } else if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement) {
      if (!visible) return;
      const value=document.createElement("span");
      const label=node instanceof HTMLSelectElement ? node.selectedOptions[0]?.text : node.value;
      value.textContent=node instanceof HTMLInputElement && /checkbox|radio/.test(node.type) ? node.checked?"✓":"" : label || "";
      Object.assign(value.style,{display:"block",font:style.font,color:style.color,padding:style.padding,textAlign:style.textAlign,
        lineHeight:node instanceof HTMLTextAreaElement?style.lineHeight:(rect.height-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom))+"px"});
      box.append(value);
    } else {
      for (const child of node.childNodes) {
        if (child instanceof Element) render(child,box,rect);
        else if (visible && child instanceof Text && child.data.trim()) {
          const label=textLayer(child,style,rect);
          if (label) box.append(label);
        }
      }
    }
    if (visible || box.childNodes.length) parent.append(box);
  }
  const active=document.querySelectorAll("dialog:modal:not(.mc-capture)");
  render(active[active.length-1] || document.body,root,area);
  const content=new XMLSerializer().serializeToString(root);
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+result.width+'" height="'+result.height+'" viewBox="0 0 '+area.width+' '+area.height+'"><foreignObject width="100%" height="100%">'+content+"</foreignObject></svg>";
  const photo=new Image();
  photo.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
  try {
    await photo.decode();
    const ctx=result.getContext("2d")!;
    ctx.drawImage(photo,0,0);
    const pixels=ctx.getImageData(0,0,result.width,result.height).data;
    if (!pixels.some((v,i)=>v!==pixels[i%4])) throw unavailable();
  } catch { throw unavailable(); }
  return result;
}

export async function readCapture(file:File) {
  const src=URL.createObjectURL(file);
  try {
    const img=new Image();
    img.src=src;
    await img.decode();
    const scale=Math.min(1,4096/img.naturalWidth,4096/img.naturalHeight);
    const canvas=makeCanvas(img.naturalWidth*scale,img.naturalHeight*scale);
    canvas.getContext("2d")!.drawImage(img,0,0,canvas.width,canvas.height);
    return canvas;
  } finally { URL.revokeObjectURL(src); }
}