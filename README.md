# dsh-plugin-jay-tool

DeepSeek Harness 自定义数据查询插件（工具名 `jay_data_query`）。

## 结构

- `index.js` — cordis 插件：`export const inject = ['tools']`，在 `apply(ctx)` 里 `ctx.tools.register({ name, description, parameters, output, execute })` 注册 `jay_data_query`
- `cordis.patch.yml` — bundle patch：`- insert: [{ id: tool-jay-data-query, name: dsh-plugin-jay-tool }]`
- `package.json` — `"type": "module"` + `dsh.bundle.patch` 指向 `./cordis.patch.yml`

## 数据源

`D:/claude code/data/knowledge.db`（可用环境变量 `JAY_DATA_DB` 覆盖）：FireKB 全文 kb_fts（FTS5）+ 法规/项目/客户/模板/快查卡/法规库/政府文件/文件索引/标讯/情报。

## 安装

DSH profile 的 `package.json`：`dependencies` 加 `"dsh-plugin-jay-tool": "link:<本目录>"`，`dsh.profile.bundles` 加 `"dsh-plugin-jay-tool"`，重启 DSH。

## 用法

在 DSH 里说：调用 jay_data_query 查询「灭火器」。
