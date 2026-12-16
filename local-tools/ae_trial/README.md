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
