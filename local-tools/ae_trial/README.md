# AE 逐件装配实测

仅用于本机开发预览。需要有 CAD 生成环境的 Python、Node 24、仓库 Three.js 依赖，以及已校验的开发库备份。请把备份、模型、工作目录和报告放在仓库外。导出的 HTML 含三维模型，不应提交到公开仓库。

## 复现

在仓库根目录使用 PowerShell。以下变量均指独立路径。

- `$backup` 是开发库副本所在目录，含 `workspace.sqlite3`、`workspace.sqlite3.models` 和 `original`。后者存放从原 CAD 资源只读复制的所需 `meshes`。脚本以只读模式打开副本。
- `$out` 是预先创建的空白工作目录。`$dest` 用于交付物。`$cadSource` 是原 CAD 工作进程所需的本机项目根目录，`$python` 是带 CAD 依赖的解释器。
- 用 `fixtures.py` 核对五组宽、高、深和三种门向。柜型及材质资格以备份中的配置为准。使用普通 Python 模式以执行断言。

```powershell
$trial = 'local-tools/ae_trial'
& $python -B -X utf8 "$trial/bases.py" $backup $out $cadSource
if ($LASTEXITCODE) { throw '基柜生成失败' }
foreach ($phase in 'accessory','auxiliary','extra') {
  & $python -B -X utf8 "$trial/matrix.py" $backup $out $phase
  if ($LASTEXITCODE) { throw '清单生成失败' }
  node "$trial/run.mjs" $out $phase
  if ($LASTEXITCODE) { throw '三维生成失败' }
}
& $python -B -X utf8 "$trial/followup.py" $backup $out
if ($LASTEXITCODE) { throw '改尺寸或锁杆补测失败' }
node "$trial/run.mjs" $out trial
if ($LASTEXITCODE) { throw '调位试装失败' }
node "$trial/views.mjs" $out
if ($LASTEXITCODE) { throw '开关门投影检查失败' }
& $python -B -X utf8 "$trial/report.py" $out $dest
```

## 核对和复测

- 库内件通过实际清单命令添加、替换或恢复标配。成组物料保留装配前提，每次只测试一种目标。专项按单项设置生成。对照初始清单及孔位快照校验重置结果。
- 每组保存基柜 CAD、整柜试装网格与开关门位置。运动检查复用工作台的包络与轨迹规则。投影中橙色目标可透过柜板显示，使用报告的实心视图检查内外方向。保留原图待核项，不能以该结果代替生产出图或实物验收。
- 出现 `CHECK` 时核对 `results` 中的 `flags`、`faults` 及 `notes`。尺寸不适用和锁杆需调位均单列。补测沿用原价档与上下间隙，当前五组尺寸中对 550 mm 高柜试用大锁上移 15 mm。改变样本或库规则后要重新核对补测条件。
- 仅位置规则改变时，可给 `matrix.py` 和 `run.mjs` 在阶段后追加受影响的用例编号，给 `views.mjs` 在工作目录后追加同一组编号。零件顺序有变化时请重新生成矩阵。复测前保留原始结果。
- `report.py` 生成可独立打开的 HTML、三张 CSV 及证据 ZIP。如需展示在 61200，本机预览服务只从开发库工作区的同级目录读取 `<工作区名>-ae-trial.json.gz`，内容来自 `$out/report.json.gz`。以预览管理员打开 `/ae-trial.html`。此入口不在正式服务中启用。

## 组合装配复测

`$prior` 指上次逐件实测工作目录，`$out` 和 `$dest` 使用新的空目录。先核对 15 份基柜 CAD 与原报告的摘要，以及同版开发库备份。组合脚本只在内存副本验证模拟订单保存。没有用户确认时，真实工程不会自动套用测试中的调位。

```powershell
$trial = 'local-tools/ae_trial'
Copy-Item -LiteralPath (Join-Path $prior 'base') -Destination (Join-Path $out 'base') -Recurse
& $python -B -X utf8 "$trial/matrix.py" $backup $out catalog
if ($LASTEXITCODE) { throw '物料模型读取失败' }
node "$trial/screen.mjs" $prior $out
if ($LASTEXITCODE) { throw '原始选料对照失败' }
& $python -B -X utf8 "$trial/combinations.py" $backup $out
if ($LASTEXITCODE) { throw '组合生成失败' }
foreach ($pass in 1,2) {
  node "$trial/solve.mjs" $out
  if ($LASTEXITCODE) { throw '避让建议生成失败' }
  & $python -B -X utf8 "$trial/combinations.py" $backup $out
  if ($LASTEXITCODE) { throw '调位校验失败' }
}
foreach ($phase in 'combo','originals') {
  node "$trial/run.mjs" $out $phase
  if ($LASTEXITCODE) { throw '三维生成失败' }
}
node "$trial/views.mjs" $out combo
if ($LASTEXITCODE) { throw '开关门视图生成失败' }
& $python -B -X utf8 "$trial/combo_report.py" $out $dest
if ($LASTEXITCODE) { throw '报告核验失败' }
```

- 两次调位分别处理主冲突和联动后仍需调整的位置，例如矮柜的大锁和 A3 资料盒。原位置以 B 前缀留存，不计入通过数。受限组合保留冲突，替代订单另列。
- 逐项核查孔位表和焊点，非铰链孔另做三维射线贯通检查。折边铰链预留孔按左右孔组及高度核对。运动包络、试装模型及待核点均需结合图纸复核。
- 用 `$out/report.json.gz` 更新本机开发工作区同级的 `<工作区名>-ae-combo.json.gz`，预览管理员可打开 `/ae-combo.html`。与逐件报告分开保存。HTML、CSV、图片、模型及证据压缩包仅留本机。

## 内外门联动实测

沿用前述备份约定。`$prior` 指已核对的组合实测目录，使用独立空目录 `$out`、`$dest`，避免误用其他轮次的调位结果。先核对同版 15 份 CAD 基柜及原始物料摘要。保留左右开单门和双门的基柜回归，内门联动仅用于适配的单门，尺寸不足、手动锁定、开角和触发行程越界等场景应拦截。

```powershell
$trial = 'local-tools/ae_trial'
Copy-Item -LiteralPath (Join-Path $prior 'base') -Destination (Join-Path $out 'base') -Recurse
& $python -B -X utf8 "$trial/matrix.py" $backup $out catalog
if ($LASTEXITCODE) { throw '模型提取失败' }
& $python -B -X utf8 "$trial/door_trials.py" $backup $out
if ($LASTEXITCODE) { throw '原始清单生成失败' }
node "$trial/solve.mjs" $out
if ($LASTEXITCODE) { throw '避让建议生成失败' }
& $python -B -X utf8 "$trial/door_trials.py" $backup $out
if ($LASTEXITCODE) { throw '避让后重算失败' }
foreach ($phase in 'combo','originals') {
  node "$trial/run.mjs" $out $phase
  if ($LASTEXITCODE) { throw '门控三维检查失败' }
}
node "$trial/views.mjs" $out combo
if ($LASTEXITCODE) { throw '视图绘制失败' }
& $python -B -X utf8 "$trial/door_report.py" $out $dest
if ($LASTEXITCODE) { throw '联动证据核验失败' }
```

- 每个可用组合按 0.5° 采样，按实际三维部件的位置核查内门与门控包络、槽臂行程、开关压入、灯光及回程复位。目标开角和最低可开角分别验证。调整前对照以 B 开头，独立于主场景。保护性拦截只核对拒绝原因，不计为成功开合。
- O004 使用内存数据库核对保存重开。低矮导向座和开关支架仅定位。不能用包络检查代替制造公差或实物试验。
- 将核验过的 `$out/report.json.gz` 放入本机工作区同级的 `<工作区名>-ae-doors.json.gz`，开发预览管理员访问 `/ae-doors.html`。旧报告独立保留，所有导出物只留本机。

## AE 整柜装配复核

使用独立的本地输出目录，沿用上节的开发库备份、基柜复制和 `matrix.py ... catalog` 步骤。以下命令按主场景、避让前对照分别生成，保留原物料和价档。第二轮仅需重算同时涉及内门深度和开关、限位座的 O005。

```powershell
& $python -B -X utf8 "$trial/fit_trials.py" $backup $out
if ($LASTEXITCODE) { throw '整柜试装生成失败' }
node "$trial/solve.mjs" $out
if ($LASTEXITCODE) { throw '避让建议生成失败' }
& $python -B -X utf8 "$trial/fit_trials.py" $backup $out
if ($LASTEXITCODE) { throw '避让重算失败' }
node "$trial/solve.mjs" $out O005
if ($LASTEXITCODE) { throw '联动建议生成失败' }
& $python -B -X utf8 "$trial/fit_trials.py" $backup $out O005
if ($LASTEXITCODE) { throw '联动重算失败' }
foreach ($phase in 'combo','originals') {
  node "$trial/run.mjs" $out $phase
  if ($LASTEXITCODE) { throw '整柜三维检查失败' }
}
node "$trial/views.mjs" $out combo
if ($LASTEXITCODE) { throw '视图绘制失败' }
& $python -B -X utf8 "$trial/fit_report.py" $out $dest
if ($LASTEXITCODE) { throw '整柜验收核对失败' }
```

- 组合包括内门与资料盒、双门大锁、吊装与门控照明、底座与进线、风机与扩展轨、双锁与提升器。主场景含改尺寸、镜像、移除、撤孔、换装与故意冲突。B 开头的原始场景不重复计入。
- 轮廓检查使用三维板面穿透方向的射线，取轮廓内外样点，含两侧铰链折边孔。可开合场景验证解锁、外门主从顺序、复位与回锁，内门另按实际开角核对门控和资料盒网格包络。受阻只看两端试装快照。样点与包络核验仍需结合实物公差。
- 装配通过和调整后通过仅针对三维试装。技术待核单列中缝锁扣、低矮导向座和替代灯支承的机械配合。图纸审批与待核价配套另列。
- 离线报告、CSV、网格和证据包只留本机。核验后将 `$out/report.json.gz` 放到开发工作区同级的 `<工作区名>-ae-fit.json.gz`，本机预览管理员访问 `/ae-fit.html`。

## AE 多物料组合与干涉

沿用上文的独立备份、空输出目录和 CAD 解释器。每次复跑使用新的输出目录，避免混入以前的分片。以下命令假定工作树已经装好前端依赖。两两组合阶段的两个数字分别表示分片编号和总分片数，同一阶段可以按需切分并行执行。任何命令失败先核查日志，不能用缺少分片的结果交付。

```powershell
$trial = 'local-tools/ae_trial'
& $python -B -X utf8 "$trial/matrix.py" $backup $out catalog
& $python -B -X utf8 "$trial/support.py" $backup $out
& $python -B -X utf8 "$trial/bases.py" $backup $out $cadSource --installed
& $python -B -X utf8 "$trial/pairs.py" $backup $out
& $python -B -X utf8 "$trial/campaign.py" $backup $out
node "$trial/pair-check.mjs" $out pairs 0 1
node "$trial/pair-check.mjs" $out campaign 0 1
& $python -B -X utf8 "$trial/retest.py" $backup $out 3
node "$trial/candidate.mjs" $out
& $python -B -X utf8 "$trial/linked_cuts.py" $backup $out $cadSource --cad
& $python -B -X utf8 "$trial/check_linked.py" $out
& $python -B -X utf8 "$trial/dense.py" $backup $out $cadSource --cad
& $python -B -X utf8 "$trial/investigate.py" $backup $out
node "$trial/run.mjs" $out gallery
$images = Get-Content "$out/gallery.json" -Raw -Encoding utf8 | ConvertFrom-Json
node "$trial/views.mjs" $out @images
& $python -B -X utf8 "$trial/matrix_report.py" $out $dest
```

- 独立选料按柜型和价档穷举两两组合，内门总成、锁杆和加强板按依赖带入。互斥及材质不匹配分列。总成子件比对几何组成，门控检查原模型和联动，候选铰链只叠装比对。十二类额外工况包含密集整柜、先后顺序、换向和调整尺寸。
- 装配与运动检查使用工作台实际三维模块、真实网格和服务端 BOM。位姿采样和包络重叠不能替代实体加工及实物公差验证。仅对没有阻断项的场景统计完整开合。图集中的原位问题图用于对比，不计作通过。低矮导向座和短灯保留试装标识。
- 新柜单门只加工铰链侧。密集柜和移位对照使用隔离 CAD 任务，测试确认仅在合成计划中有效。比较孔坐标、归属板面、贯穿状态、切除体积，另检查 A4 位移前后的网格和 H71。禁止将测试凭据或样本写回业务库。
- 核对 CSV、证据包及浏览器筛选后，仅向本机开发工作区同级放置 `<工作区名>-ae-matrix.json.gz`，内容取自 `$out/matrix.json.gz`。管理员访问 `/ae-matrix.html`。离线版和 CAD 证据仍保留在仓库外。

## AE 组合推荐复测

用 `$previous` 指向完整的上一轮组合结果目录，含原始 cases 和 matrix.json.gz。为这轮分配独立的 `$out` 和 `$dest`。沿用只读备份、专用 CAD 解释器及前面的 catalog、support 和 bases --installed 步骤。此轮脚本核对上一轮 48 条复核场景及 25 条回归，任何条数或来源变化应先检查输入。

```powershell
& $python -B -X utf8 "$trial/layout_trials.py" $backup $out prepare $previous
node "$trial/layout_solve.mjs" $out
& $python -B -X utf8 "$trial/layout_trials.py" $backup $out apply
& $python -B -X utf8 "$trial/layout_trials.py" $backup $out scan layout-input
& $python -B -X utf8 "$trial/layout_trials.py" $backup $out scan layout-output
& $python -B -X utf8 "$trial/layout_cad.py" $backup $out $cadSource --cad
node "$trial/run.mjs" $out layout
$ids = Get-Content "$out/layout.json" -Raw -Encoding utf8 | ConvertFrom-Json
node "$trial/views.mjs" $out @ids
& $python -B -X utf8 "$trial/layout_report.py" $out $dest
```

核实方案、备选、锁定、取消、撤销重做和刷新后的草稿。逐个比对原位置和试装姿态，门控需另核对动态采样与模拟包络。仅在独立目录确认 27 例 CAD，并核对固定点、贯穿与顶板标记。离线报告、明细、模型及复测证据只留本机。管理员看板路径为 `/ae-layout.html`，读取本机开发工作区同级的 `<工作区名>-ae-layout.json.gz`，来自本次 `$out/layout.json.gz`。
