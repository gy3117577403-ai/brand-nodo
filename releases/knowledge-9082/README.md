# 9082 知识库单独更新

这次仅更新销售工作台的知识库。保留现场的报价、客户和订单页面、附件核价和送审逻辑。发布清单见 manifest.json，现场工作台包含客户授权等定制，必须先核对实际文件摘要。

- 用 Git 取出 manifest.json 的 source 提交，在独立工作树执行 `git apply <catalog.patch的绝对路径>`，再运行 `python build.py <该工作树> <空的构建目录> <已安装依赖的arc-segmented-control目录>`。构建使用 Windows、锁定的依赖和原销售端 Vite 配置，入口仅为 price-library.tsx。将生成的 knowledge.js 和 knowledge.css 放到 sales-workbench/arc-segmented-control/dist 目录，核对摘要。
- 运行 `python prepare.py <现场程序的离线副本> <不存在的输出目录>`。程序只在临时副本上应用补丁，输出七个待验文件。工作台 Python 补丁仅登记知识库静态资源，HTML 补丁增加辅材入口并挂载独立的价格库。服务器需已完成价格档案同步，准备程序不处理业务数据库。
- 检查原分支及 main 都已合入同一份知识库更新，逐文件验证摘要一致后，由更新中心按计划预检、备份和发布。不要把整个工作树覆盖到服务器上。
