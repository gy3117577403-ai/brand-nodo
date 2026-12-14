# NODO · 本机开发环境

页面开发请从 [`codex/preview-account-switch`](https://github.com/gy3117577403-ai/brand-nodo/tree/codex/preview-account-switch) 开始。仓库默认分支 `main` 仍是较早版本。

## 在 Windows 上打开

1. 解压整个开发包，或克隆上面的分支。保留原有目录结构。
2. 双击 **Start-NODO.cmd**，保留命令窗口。浏览器会打开[本机登录页](http://127.0.0.1:61200/login)。
3. 第一次启动会同时打开本机账号文件。用 `dev-admin` 和对应的随机密码登录，在左下角头像菜单中切换岗位。以后可双击 **Accounts-NODO.cmd** 再次查看初始账号。
4. 进入 **订单管理 → 全部订单**，或打开[订单列表](http://127.0.0.1:61200/project-workbench.html?scope=all)。按 Ctrl+C 停止服务。

Windows x64 离线包内置运行环境。GitHub 源码版可用 Python 3.12 及以上版本。若本机缺少 Python，按启动器提示输入 `Y`，即可下载并校验 [Python 3.14.11 官方嵌入包](https://www.python.org/downloads/release/python-31411/)，仅放在项目目录内。

**请从登录页进入。** 直接双击 HTML 会缺少根路径样式、脚本和登录信息。预览使用已构建的前端，无需先装 Node.js 或 Git。

![登录后显示的订单列表](docs/手册/本机开发环境/订单页.png)

## 和同事协作

```powershell
git clone --branch codex/preview-account-switch --single-branch https://github.com/gy3117577403-ai/brand-nodo.git
cd brand-nodo
git switch -c codex/ui-my-page
.\Start-NODO.cmd
```

- 改销售页面外框、普通 CSS 或 JS 后刷新浏览器即可。改 React 组件后运行 `.\Build-NODO.cmd`，修改共用组件时用 `.\Build-NODO.cmd --target all`。重建需要 Node.js 与 npm，首次自动按锁文件安装依赖。
- 提交自己的分支，向 `codex/preview-account-switch` 提交草稿 PR，由项目负责人审核、合并和安排部署。
- 所有开发账号、业务样本和本地修改的数据独立保存在本机。不要提交密码、数据库、客户原表或生产图纸。

[查看岗位、开发目录、构建与提交流程](docs/手册/本机开发环境.md)
