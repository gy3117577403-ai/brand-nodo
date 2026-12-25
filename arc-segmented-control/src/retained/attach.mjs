/**
 * Reuse the retained sales components with this build's React, store and AE
 * components. The released application contained compiled sales code only.
 * Fail the build on an unknown dependency rather than quietly shipping older UI.
 */
import {parseSync} from "rolldown/utils";
import {createHash} from "node:crypto";
import {readFileSync, writeFileSync} from "node:fs";
const read = path => readFileSync(path,"utf8");
const file = "dist/project-scope.js";
const source = read(file);
const parsed = parseSync(file,source);
if (parsed.errors.length) throw new Error("Invalid workbench bundle");
const entry = parsed.program.body[0].declarations[0].init.callee;
const fn = entry.expression ?? entry;
const body = fn.body.body;
const last = body.at(-1);
if(last.type!=="ReturnStatement" || !source.startsWith("return ",last.start))
  throw new Error("Workbench exports changed");
const locals = new Map();
const signatures = new Map();
function declare(node, binding){
  // Identifier names are generated per build. Link by declaration shape, plus
  // occurrence and arity for repeated declarations, e.g. icon factories.
  const raw = source.slice(node.start,node.end);
  const shape = raw.replace(/[$a-zA-Z_][$a-zA-Z0-9_]*/g,"@");
  const key = createHash("sha256").update(shape).digest("hex").slice(0,24);
  const list = signatures.get(key) ?? [];
  signatures.set(key,list);
  const occurrence = list.length;
  const names = [];
  function visit(p){
    if(!p)return;
    if(p.type==="Identifier")names.push(p.name);
    else if(p.type==="ArrayPattern")p.elements.forEach(visit);
    else if(p.type==="ObjectPattern")p.properties.forEach(prop=>visit(prop.value));
    else if(p.type==="AssignmentPattern")visit(p.left);
    else if(p.type==="RestElement")visit(p.argument);
  }
  visit(binding);
  list.push(names);
  names.forEach((name,index)=>locals.set(name,[key,occurrence,index]));
}
for(const node of body){
  if(node.type==="VariableDeclaration")node.declarations.forEach(d=>declare(d,d.id));
  else if(node.id)declare(node,node.id);
}
const map = JSON.parse(read("src/retained/bindings.json"));
const identifiers = map.map(([key,occurrence,index,count])=>{
  const hits = signatures.get(key);
  const name = hits?.[occurrence]?.[index];
  if(!name || count!==hits.length)throw new Error("Review retained sales binding "+key);
  return name;
});
const sales = read("src/retained/sales.js");
const runtime = source.slice(0,last.start)+"return (\n"+sales+"\n)("+[fn.params[0].name,...identifiers].join(",")+");"+source.slice(last.end);
if(parseSync(file,runtime).errors.length)throw new Error("Invalid sales compatibility module");
writeFileSync(file,runtime);
const css="dist/project-scope.css";
writeFileSync(css,read(css)+"\n"+read("src/retained/sales.css"));
