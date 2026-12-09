# NODO 协同工作台

使用 Python 3.10 或更新版本运行本地预览。

```sh
python local-tools/start.py
```

入口为 [53252 工作台](http://127.0.0.1:53252/project-workbench.html?view=dashboard)。端口已占用时可传入 `--port`。技术和销售账号通过右上角菜单切换。报价、账号切换、合同及订单接口由本地服务提供。SQLite 数据保存在 `.local-data/`。

公开分支附带界面、构建产物和本地服务代码。产品目录和经验面价快照为空，销售订单、合同及其他本地业务数据需接入授权来源。

Node.js 24 用于安装 PDF 预览依赖、检查 TypeScript 和重新构建。

```sh
cd arc-segmented-control
npm ci --registry=https://registry.npmjs.org/ --replace-registry-host=always
npm run build
```
