from pathlib import Path
import subprocess,sys,json,shutil
src=Path(sys.argv[1]).resolve()
common=src/'arc-segmented-control'
sales=src/'sales-workbench/arc-segmented-control'
out=src/'releases/knowledge-9082'
out.mkdir(parents=True,exist_ok=True)
stage=Path(sys.argv[2]).resolve()
stage.mkdir(parents=True,exist_ok=True)
deps=Path(sys.argv[3]).resolve()
assert (common/'package-lock.json').read_text('utf8')==(deps/'package-lock.json').read_text('utf8')
for f in [*common.glob('*.ts'),*common.glob('package*.json')]:
 shutil.copyfile(f,stage/f.name)
for folder in (common/'src',sales/'src'):
 shutil.copytree(folder,stage/'src',dirs_exist_ok=True)
for css in (stage/'src').rglob('*.module.css'):
 css.write_bytes(css.read_bytes().replace(b'\r\n',b'\n').replace(b'\n',b'\r\n'))
cfg=json.loads((common/'tsconfig.json').read_text('utf8'))
cfg['include']=['src/price-library.tsx','src/**/*.d.ts']
(stage/'tsconfig.json').write_text(json.dumps(cfg),encoding='utf8')
v=(stage/'vite.config.ts').read_text('utf8').replace('src/project-scope.tsx','src/price-library.tsx').replace('WorkbenchArcScope','NodoKnowledge').replace('project-scope','knowledge')
(stage/'vite.config.ts').write_text(v,encoding='utf8')
if not (stage/'node_modules').exists():
 subprocess.run(['cmd','/d','/c','mklink','/J','node_modules',str(deps/'node_modules')],cwd=stage,check=True)
for args in [['tsc.cmd','--noEmit'],['vite.cmd','build']]:
 subprocess.run([str(deps/'node_modules'/'.bin'/args[0]),*args[1:]],cwd=stage,check=True)
for name in ('knowledge.js','knowledge.css'):
 shutil.copyfile(stage/'dist'/name,out/name)
