// Use the same proposal function as the editor. Never alter an original case.
import {read,resources,smart,build} from "./scene.mjs";
import {existsSync,writeFileSync} from "node:fs";

const [root,...keys]=process.argv.slice(2);
const assets=resources(root);
const file=root+"/moves.json",moves=existsSync(file)?read(file):{};
const pending=[];
for(const key of keys.length?keys:read(root+"/combo.json")){
  const row=read(root+"/cases/"+key+".json");
  if(!row.warnings.length)continue;
  const scene=build(row,assets);
  try{
    const recent=row.note?.split(" ").reverse().find(t=>t==="A4"||t==="A3"||t==="轨道"||t==="安装条");
    const code=recent==="A4"?"FJ.A4":recent==="A3"?"JN-ATT-010":"";
    const change=smart.suggest(row.plan,assets.records,scene.plan,[],code);
    if(!change){pending.push(key);continue;}
    (moves[key]??=[]).push(change);
    console.log(key,change.label);
  }finally{scene.dispose();}
}
writeFileSync(file,JSON.stringify(moves));
console.log("Proposed",Object.keys(moves).length,"unresolved",pending.join(" "));
