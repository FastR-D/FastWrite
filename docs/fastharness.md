# FastHarness 接入

设置 FASTHARNESS_URL 为本机客户端或云端 AgentHost `/api/harness/v1`。提供商 profile 由 FASTHARNESS_CODEX_PROFILE / FASTHARNESS_CLAUDE_PROFILE 指定；默认 local-codex / local-claude。模型、技能及权限由 FastHarness profile 管理。云端 workspace 会话使用文件快照上传和哈希冲突检查回写。

HTTPS 云端调用在已认证请求上下文中传递当前用户的 FastCAS access token，不使用共享管理员 token。FastCAS 客户端必须允许 harness:use，Runtime 的 FASTCAS_CLIENT_IDS 包含本产品 client ID，profile subjects 使用 issuer|sub。

凭据按独立登录会话族加密保存在会话记录中，应用 refresh 轮换只继承本会话族；后一次登录不会覆盖前一次。AES-256-GCM 密钥位于数据目录 `harness-session-vault.key`（0600），与数据库分开备份，不能放入工作区或发布包。重启后使用同一数据目录和密钥恢复；丢失密钥需要重新登录。

CAS 客户端允许 `offline_access` 与 `refresh_token` 后，设置 `FASTWRITE_FASTCAS_OFFLINE_ACCESS=true` 才申请离线授权。取得 refresh token 后在过期前刷新，同一会话族并发请求只刷新一次，并持久保存轮换后的令牌。未取得 refresh token 的会话到期后明确要求重新登录。FastCAS 暂时不可用返回可重试错误，invalid_grant、身份不符、注销、撤销或账户停用后拒绝访问；刷新途中注销不能恢复授权。

后台任务仍必须从具有有效用户身份的请求启动；长期后台授权与全入口统一另见总工作清单。当前持久层按单进程写入设计，不支持多个服务实例同时轮换同一 refresh token。

本地运行使用本机 token 文件（默认 ~/.fastharness/client-token）或 FASTHARNESS_TOKEN。该共享本地凭据不能用于 HTTPS 云端环境。

生产标签发布连接 `https://agenthost.fastrd.io/api/harness/v1`，默认 Codex profile 为 `fastwrite-workspace`。profile 必须由云端管理员配置并授权；未配置或授权过期时拒绝执行，不回退到共享主机凭据。
