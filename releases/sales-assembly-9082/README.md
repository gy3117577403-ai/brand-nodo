# AE 销售选型与技术装配同步

本目录用于在 V2026.12.27.10 的程序副本上复现本次交付。该版本已独立更新销售选型、安装板材质和工作台资源。直接用技术分支整包覆盖会丢失这些更新。

## 重现方法

在干净检出本提交的目录中执行下列命令，需要 Python 3.10 及以上和 Git。基线目录应包含原始 REVISION 和清单列出的程序文件。输出目录必须是尚未创建的新目录。

```sh
python releases/sales-assembly-9082/prepare.py <原版本程序副本> <新输出目录>
```

脚本校验基线版本和 12 个输入文件的 SHA-256，生成 9 个共用模块与 3 个基于原版本的增量。工作台脚本使用 Git 二进制差异，保留该版本单独构建的销售绑定。服务入口和价格库只应用本批装配、主图和凭据查询的改动。脚本逐一校验输出，不连接业务库或切换服务。基线变化时停止并重新比对。

## 验收范围

- 已匹配的 AE 销售选型保留标配、选配与联动件，技术端沿用单台用量、合计数量、安装规则和开孔。独立工程与未绑定的历史选型沿用原流程。
- 同一型号的结构件在装配视图中只显示一次。BOM 保留配套件。技术提出的变更经销售批准并通过模型校验后生效。
- 主图根据当前图版和技术核对结果冻结。新版核算保留前版凭据，同版退回调价保留主图。原有报价、成本公式、历史 BOM 和原始图纸不批量改写。
- 回归入口见 tests/test_quote_main_drawing.py、tests/test_sales_engineering_freeze.py、tests/test_ae_sales_transfer.py、tests/test_sales_assembly_settings.py、tests/test_sales_assembly_prices.py 和 tests/cabinet-supplements.test.mjs。
