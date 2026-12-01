# FastHarness 接入

FastWrite 默认连接本机客户端 `http://127.0.0.1:4780/api/harness/v1`。到同级 Fastharness 仓库运行 `bun run setup:mcp`、`bun start` 和 `bun run setup:local` 后，在项目设置的“AI 与模型配置”检查连接。FastWrite 从 `~/.fastharness/client-token`、`FASTHARNESS_DATA` 指定的数据目录或 `FASTHARNESS_TOKEN_FILE` 读取凭据。

工作区 profile 由 `FASTHARNESS_CODEX_PROFILE` / `FASTHARNESS_CLAUDE_PROFILE` 指定，默认 `local-codex` / `local-claude`。本机 Codex 写作、补全、修订和审阅默认使用 `fastwrite-codex-review`，可用 `FASTWRITE_HARNESS_STRUCTURED_PROFILE` 指定。工作区会话通过文件快照上传和哈希冲突检查回写。旧版直连可通过 `FASTWRITE_AGENT_TRANSPORT=direct` 显式启用。

`mcp.catalog.json` 提供 FastWrite 本地写作技能和参考目录，支持通过 Crossref 查公开文献。Codex 工作区会话也可读取远程项目参考资料。在 FastWrite 项目设置的 MCP 面板签发只读令牌，并在本机 FastHarness 的 MCP 配置加入作用域限定为当前项目的 HTTPS 插件，URL 为 `https://<FastWrite 主机>/api/projects/<项目 ID>/mcp`。搜索项目内容仍使用该令牌的权限。结构化写作会话使用 FastWrite 已收集的项目上下文。

HTTPS 云端调用在已认证请求上下文中传递当前用户的 FastCAS access token，不使用共享管理员 token。FastCAS 客户端必须允许 harness:use，Runtime 的 FASTCAS_CLIENT_IDS 包含本产品 client ID，profile subjects 使用 issuer|sub。

凭据按独立登录会话族加密保存在会话记录中，应用 refresh 轮换只继承本会话族；后一次登录不会覆盖前一次。AES-256-GCM 密钥位于数据目录 `harness-session-vault.key`（0600），与数据库分开备份，不能放入工作区或发布包。重启后使用同一数据目录和密钥恢复；丢失密钥需要重新登录。

CAS 客户端允许 `offline_access` 与 `refresh_token` 后，设置 `FASTWRITE_FASTCAS_OFFLINE_ACCESS=true` 才申请离线授权。取得 refresh token 后在过期前刷新，同一会话族并发请求只刷新一次，并持久保存轮换后的令牌。未取得 refresh token 的会话到期后明确要求重新登录。FastCAS 暂时不可用返回可重试错误，invalid_grant、身份不符、注销、撤销或账户停用后拒绝访问；刷新途中注销不能恢复授权。

后台任务仍必须从具有有效用户身份的请求启动；长期后台授权与全入口统一另见总工作清单。当前持久层按单进程写入设计，不支持多个服务实例同时轮换同一 refresh token。

本地直连也支持环境变量 `FASTHARNESS_TOKEN`。HTTPS 云端连接使用 FastCAS 身份凭据。

生产标签发布连接 `https://agenthost.fastrd.io/api/harness/v1`，默认 Codex profile 为 `fastwrite-workspace`。profile 必须由云端管理员配置并授权；未配置或授权过期时拒绝执行，不回退到共享主机凭据。
