# NODO 协同工作台

使用 Python 3.10 或更新版本运行本地预览。

```sh
python local-tools/start.py
```

入口为 [53252 工作台](http://127.0.0.1:53252/project-workbench.html?view=dashboard)。端口已占用时可传入 `--port`。技术和销售账号通过右上角菜单切换。报价、账号切换、合同及订单接口由本地服务提供。SQLite 数据保存在 `.local-data/`。

公开分支附带界面、构建产物和本地服务代码。销售账号可在「价格库 → 面价库 → 经验报价」查看 48 条柜体面价，其中 JA 系列 32 条、JE 系列 16 条。面价表和柜体核价共用随仓库提供的数据。附件价格、产品目录及报价、合同、订单等业务记录来自各自接入的数据源。

Node.js 24 用于安装 PDF 预览依赖、检查 TypeScript 和重新构建。

```sh
cd arc-segmented-control
npm ci --registry=https://registry.npmjs.org/ --replace-registry-host=always
npm run build
```
