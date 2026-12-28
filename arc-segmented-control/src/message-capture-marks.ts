import { makeCanvas } from "./message-capture-source";

export type Tool="rect"|"ellipse"|"arrow"|"pen"|"text"|"mosaic";
export type Point={ x:number; y:number };
export type Mark={ tool:Tool; points:Point[]; color:string; weight:number; text?:string };

export function bounds(a:Point,b:Point) {
  return { x:Math.min(a.x,b.x), y:Math.min(a.y,b.y), width:Math.abs(a.x-b.x), height:Math.abs(a.y-b.y) };
}

function drawMark(ctx:CanvasRenderingContext2D,mark:Mark) {
  const {tool,points,color,weight}=mark;
  const a=points[0],b=points[points.length-1];
  const {x,y,width,height}=bounds(a,b);
  ctx.strokeStyle=ctx.fillStyle=color;
  ctx.lineWidth=weight;
  ctx.lineJoin=ctx.lineCap="round";
  ctx.beginPath();
  switch(tool) {
    case "mosaic": {
      if (!width || !height) break;
      const pixels=makeCanvas(width/(weight*4),height/(weight*4));
      pixels.getContext("2d")!.drawImage(ctx.canvas,x,y,width,height,0,0,pixels.width,pixels.height);
      ctx.save();
      ctx.imageSmoothingEnabled=false;
      ctx.drawImage(pixels,x,y,width,height);
      ctx.restore();
      break;
    }
    case "ellipse":
      ctx.ellipse(x+width/2,y+height/2,width/2,height/2,0,0,2*Math.PI);
      ctx.stroke();
      break;
    case "rect":
      ctx.strokeRect(x,y,width,height);
      break;
    case "arrow": {
      const angle=Math.atan2(b.y-a.y,b.x-a.x),len=Math.min(weight*5,Math.hypot(width,height)*.65);
      ctx.moveTo(a.x,a.y);
      ctx.lineTo(b.x,b.y);
      for (const delta of [.48,-.48]) {
        ctx.moveTo(b.x,b.y);
        ctx.lineTo(b.x-len*Math.cos(angle+delta),b.y-len*Math.sin(angle+delta));
      }
      ctx.stroke();
      break;
    }
    case "pen":
      ctx.moveTo(a.x,a.y);
      for (const pt of points) ctx.lineTo(pt.x,pt.y);
      ctx.stroke();
      break;
    case "text": {
      ctx.font="600 "+weight*6+"px 'Microsoft YaHei',sans-serif";
      ctx.textBaseline="top";
      ctx.strokeStyle=color==="#ffffff"?"#20273b":"white";
      ctx.lineWidth=weight*.9;
      const text=mark.text || "";
      const left=Math.max(0,Math.min(a.x,ctx.canvas.width-ctx.measureText(text).width));
      ctx.strokeText(text,left,a.y,ctx.canvas.width);
      ctx.fillText(text,left,a.y,ctx.canvas.width);
      break;
    }
  }
}

export function renderMarks(canvas:HTMLCanvasElement,base:HTMLCanvasElement,marks:Mark[]) {
  const ctx=canvas.getContext("2d")!;
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(base,0,0);
  for (const mark of marks) drawMark(ctx,mark);
}