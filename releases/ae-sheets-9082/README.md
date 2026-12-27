# AE 单门箱 A3 工程图

范围为 AE-SINGLE-02 的 400 × 570 × 250 mm 单开门工程。保存三维修订并在工程出图中生成该版图纸。总装、箱体焊接、门板焊接和顶板分别按 1∶6、1∶6、1∶8 和 1∶3 排版。图签和孔位跟随归档修订。使用横向 A3 和实际大小打印，局部放大图按图旁比例核对。签审前只供工程核对。

## 版本核对

技术分支和 V2026.12.27.14 的销售功能已有独立变更。manifest.json 的 files 记录现场程序变更前后的 SHA-256，新增文件的旧值为 null。uiSources 记录本次涉及的四个现场前端源文件在合入前后的 LF 文本摘要。

1. 从原版配套源码和依赖先构建工作台，执行 TypeScript 检查、Vite 构建和原有的 src/retained/attach.mjs 销售模块绑定。核对脚本和样式与基线完全相同。
2. 以 technicalBase 为共同来源，将本提交的四个工程出图前端源文件差异合入原版源码，保留原版销售接口。按相同步骤构建，核对两个产物的目标摘要。
3. 合入本批服务代码，保留原版 workbench.py 中其他入口。核对清单中的 13 个服务文件及其余文件无漂移。现场基线变化时重新比对并复测。
4. 通过隔离工程核对左右开门、手工孔和联动孔、图层显隐、DWG 回读、单页 PDF、合订本与整包。历史图纸继续读原归档，不回写旧工程。

测试入口包括 tests/test_ae_sheet_*.py、tests/test_assembly_layers.py、tests/test_drawing_runtime.py 和 tests/engineering-drawing-file.test.mjs。视图与 CAD 回读测试需配套 CAD 运行环境。
