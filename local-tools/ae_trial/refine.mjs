// Retry only unresolved cases, using the latest server-recalculated state for each step.
import {read,resources,planAssembly,smart} from "./scene.mjs";
import {writeFileSync} from "node:fs";
const [root,queue,output]=process.argv.slice(2);
const {records}=resources(root),moves={};
for(const [key,prior] of Object.entries(read(root+"/"+queue+".json"))){
  const row=read(root+"/cases/"+(prior.length?"M":"")+key+".json"),s=row.plan;
  const plan=planAssembly(s,records);
  const move=smart.suggest(s,records,plan,[],row.note);
  if(move&&!prior.some(p=>JSON.stringify(p.settings)===JSON.stringify(move.settings)))moves[key]=[...prior,move];
}
writeFileSync(root+"/"+output+".json",JSON.stringify(moves));
writeFileSync(root+"/"+output+"-ids.json",JSON.stringify(Object.keys(moves).map(k=>"M"+k)));
console.log(Object.keys(moves).length);
