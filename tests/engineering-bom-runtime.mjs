import { createRequire, registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const require = createRequire(new URL("../arc-segmented-control/package.json", import.meta.url));
export const hook=registerHooks({
  resolve(name,context,next){
    if(name==="./assembly-kits")return next("./assembly-kits.tsx",context);
    if(name==="three"||name.startsWith("react/"))return next(pathToFileURL(require.resolve(name)).href,context);
    if(context.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name))return next(name+".ts",context);
    return next(name,context);
  },
  load(url,context,next){
    if(url.endsWith("/assembly-kits.tsx")){
      const {transformSync}=require("rolldown/utils");
      const source=transformSync("assembly-kits.tsx", readFileSync(new URL(url),"utf8")).code;
      return {format:"module",source,shortCircuit:true};
    }
    return next(url,context);
  },
});
