-- 为尚未包含分类和成本公式表的空白价格库补齐结构。
-- 与开发分支 server/price_library.py 的定义一致，不修改已有表和数据。
PRAGMA foreign_keys = ON;
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS material_cost_library(
 company TEXT PRIMARY KEY, payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS material_first_categories(
 company TEXT NOT NULL, item TEXT NOT NULL, identity TEXT NOT NULL, category TEXT NOT NULL,
 PRIMARY KEY(company,item), FOREIGN KEY(company,item) REFERENCES price_catalog(company,id) ON DELETE CASCADE
);
COMMIT;
