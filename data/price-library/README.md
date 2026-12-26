# NODO 价格库数据

本目录保存 61201 销售工作台当前使用的价格档案、分类、柜型关联和成本公式。空缺价格保留为空，不能按零元报价。

| 价格库 | 档案数 |
| --- | ---: |
| 自制件 | 76 |
| 采购件 | 9 |
| 辅材（17 项采购、2 项自制） | 19 |
| 板料 | 6 |
| 喷涂 | 2 |
| 包装 | 0 |
| 合计 | 112 |

[面价库的 204 条经验报价](../../arc-segmented-control/src/price-experience-data.json)由应用直接读取，单独计数。已取消的目录面价和历史报价不在本次快照内。

## 数据说明

- [catalog.sql](catalog.sql) 包含 `price_catalog`、`material_first_categories`、`material_assignments`、`material_directory_entries` 和 `material_cost_library`。包含 83 条分类、75 条柜型关联、3 条目录配置和 30 条成本公式规则，其中 7 项物料绑定了公式。
- 辅材沿用原物料编号，按 `metadata.supplySource` 区分。按原库统计时，78 条自制件记录和 26 条采购件记录已经包含上述 19 项辅材。
- 自制件和采购件的销售价使用 `metadata.salesPrice`。有 4 项自制件已填销售价。成本、进价及参考价不能代替销售价。
- 仅保留模型标识和档案元数据。快照不含三维资源文件、装配试算记录、价格变更日志、客户、账号或单据。

## 在空白库中核对

先用工作台初始化一个独立的空白 SQLite 数据库。确认目标库没有价格档案或分类配置，再从仓库根目录依次运行以下命令。将文件名替换为该空白库的路径。第一步补齐旧版工作台缺少的分类表和成本公式表，第二步载入快照。

```sh
sqlite3 -bail empty-workspace.sqlite3 ".read data/price-library/prepare.sql"
sqlite3 -bail empty-workspace.sqlite3 ".read data/price-library/catalog.sql"
```

仅用于初始化或比对。主键冲突会回滚，不能用于覆盖已有价格库。拉取仓库不会自动改写运行中的数据库。
