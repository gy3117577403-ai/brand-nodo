// Display-only hierarchy. All picks, quantities and ownership keep their original material IDs.
export type MaterialSection="standard"|"optional"|"structure"|"hardware";
export const materialSections:readonly [MaterialSection,string][]=[
  ["standard","标配"],["optional","选配"],["structure","柜体结构"],["hardware","待核对"],
];
type Item={id:string;name:string;qty:string;standard:boolean;section?:MaterialSection;owner?:string;risk?:string};
export type Group<T>={row:T;pair?:{kit:{name:string};key:string;parts:readonly T[]}};
export type MaterialNode<T extends Item>={
  key:string;name:string;qty:string;line?:T;children:MaterialNode<T>[];risk?:string;parent?:MaterialNode<T>;
};

export function materialOutline<T extends Item>(groups:Group<T>[]) {
  type Node=MaterialNode<T>;
  const roots:Node[]=materialSections.map(([key,name])=>({name,key:"section/"+key,children:[],qty:""}));
  const index=new Map<string,Node>();
  function material(line:T):Node {
    const node:Node={key:"item/"+line.id,line,name:line.name,qty:line.qty,risk:line.risk,children:[]};
    index.set(line.id,node);
    return node;
  }
  const ordered=groups.map(({row,pair})=>{
    if(!pair)return {row,node:material(row)};
    const node:Node={key:"kit/"+pair.key,name:pair.kit.name,qty:parseFloat(row.qty)+" 套",children:pair.parts.map(material)};
    for(const member of node.children)member.parent=node;
    return {row,node};
  });
  const heading=(section:MaterialSection)=>roots.find(r=>r.key==="section/"+section)!;
  for(const {row,node} of ordered){
    const owner=row.owner?index.get(row.owner):undefined;
    let parent=owner??heading(row.section??(row.standard?"standard":"optional"));
    // Bad historical ownership must leave a visible row, never recurse or drop it.
    for(let ancestor:Node|undefined=parent;ancestor;ancestor=ancestor.parent){
      if(ancestor===node){parent=heading("hardware");break;}
    }
    parent.children.push(node);
    node.parent=parent;
  }
  function propagate(node:Node) {
    for(const child of node.children){
      propagate(child);
      node.risk??=child.risk;
    }
  }
  const sections=roots.filter(root=>root.children.length);
  for(const root of sections){root.qty=String(root.children.length);propagate(root);}
  return {sections,index};
}

export function ancestors<T extends Item>(node:MaterialNode<T>|undefined){
  const keys:string[]=[];
  for(let p=node?.parent;p;p=p.parent)keys.push(p.key);
  return keys;
}
