export const rowHeight=54;
export const overscan=3;

// Indices always refer to the complete, sorted directory. Narrow cards have
// variable heights, so they stay in the normal document flow.
export function windowRange(count:number, top:number, height:number, fixed:boolean, pin=-1, buffer=overscan, heightPerRow=rowHeight){
  const visible=Math.max(1,Math.ceil(height/heightPerRow));
  const offset=Math.max(0,Math.min(count-visible,Math.floor(top/heightPerRow)));
  const first=fixed?Math.max(0,offset-buffer):0;
  const end=fixed?Math.min(count,offset+visible+buffer+1):count;
  const indices=Array.from({length:end-first},(_,i)=>first+i);
  let before=first, after=count-end, shift=0;
  // Reserve one spacer row for a distant editor. Its real position and React
  // key stay unchanged, without mounting every row between it and the viewport.
  if(pin>=0&&pin<first){
    indices.unshift(pin);
    before--;
    shift=pin-before;
  }else if(pin>=end&&pin<count){
    indices.push(pin);
    after--;
    shift=pin-end;
  }
  return {indices,before,after,shift};
}
