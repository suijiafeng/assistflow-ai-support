# 配置、部署与客服 Agent

给要改代码或自己部署的人。产品介绍在仓库根目录的 README。

## 演示账号

种子在 `apps/server/data/agents.json`。三个工号的口令都是 `123456`，`9527` 是管理员，`9528` 和 `9529` 是客服。

`npm run start -- demo` 会打开 `ALLOW_DEMO_CREDENTIALS`。正式部署保持该开关关闭。修改密码后旧令牌失效。

## 首次部署管理员

1. 将可写的 `DATA_DIR` 放在持久存储中。Docker Compose 已将 `server_data` 挂载到 `/data`。直接运行时，请将完整的 `apps/server/data` 初始配置复制到独立目录并设为 `DATA_DIR`，避免把运营账号写进源码。
2. 在服务端密钥设置中加入 `ASSISTFLOW_INITIAL_ADMIN_PASSWORD`，使用独立随机口令，长度为 12 至 128 位，首尾不能有空白。Compose 只向 server 容器传入该值。不要添加 `VITE_` 前缀，也不要把口令写进镜像或提交到仓库。
3. 启动生产服务，以工号 `9527` 和设置的口令登录。确认数据卷在重建后仍然有效，再移除初始口令变量。其余演示口令仍不能登录。可在用户管理中创建客服账号或更换密码。

仅在 `NODE_ENV=production`、演示口令关闭且 `agents.json` 与原厂文件逐字节一致时才初始化。缺省不写入。文件有任何变化时会忽略初始口令，包括已改密、停用、新增或删除用户、格式变化。此配置不能用于重置密码。首次写入需要目录可写，初始化失败时保留原文件。若上次异常退出遗留 `agents.json.initializing`，请停掉所有实例并核对原文件和暂存文件后再处理。

**Render Free 使用临时磁盘。** 重建时即使配置了外部 PostgreSQL，账号也会回到原厂文件。保留初始口令变量会重新初始化原厂管理员，移除该变量则无法靠初始口令登录。正式部署请将持久卷挂载到 `/data`，并保留账号文件备份。

## 本地开发

`npm run start -- dev` 启动 API 和本地预览。工作台在 http://localhost:5174/ ，挂件源码预览在 http://localhost:5173/ ，预构建挂件在 http://localhost:3001/widget/ 。后两页都使用本地演示租户。用已有库开发时，先核对演示租户是否存在并已启用。

```bash
npm test
npm run build
npm run smoke          # 需要服务已在运行，默认 http://localhost:3001
node scripts/dialog-test.js
```

## 环境变量

不创建 env 文件也能启动。缺省值在 `apps/server/src/config.ts`。加载顺序：进程环境变量 > `.env.local` > `.env`。

布尔开关空值用默认；`1` / `true` / `yes` / `on` 为开，其余为关。

| 变量 | 默认 | 含义 |
|---|---|---|
| `PORT` | `3001` | 监听端口 |
| `NODE_ENV` | 空 | `production` 时收紧错误详情，默认拒绝演示口令，存储初始化失败时停止启动 |
| `ASSISTFLOW_INITIAL_ADMIN_PASSWORD` | 空 | 首次生产部署时初始化原厂管理员 9527 |
| `ALLOW_DEMO_CREDENTIALS` | 生产关闭 | 生产环境允许 `123456` 登录 |
| `ALLOW_DEMO_BUSINESS_DATA` | 生产关闭，开发和本地演示开启 | 允许加载示例进度和模拟订单工具。独立于演示站和演示口令开关 |
| `INQUIRIES_FILE` | 空 | 公开进度 JSON 文件路径，绝对路径或相对 `DATA_DIR` |
| `AUTH_SECRET` | 自动生成 | JWT、SSE 票据、访客令牌的 HMAC 密钥。多实例必须相同 |
| `AI_ENABLED` | `false` | 关闭或没有 Key 时只用本地 FAQ |
| `AI_PROVIDER` | 按地址推断，否则 `openai` | 厂商预设 |
| `AI_API_KEY` | 空 | 也认 `OPENAI_API_KEY`、`DEEPSEEK_API_KEY`。`<PROVIDER>_API_KEY` 优先 |
| `AI_BASE_URL` / `AI_MODEL` | 预设 | 地址不是任何预设时按 `custom` 处理，直接用这个地址和 `AI_MODEL` |
| `HANDOFF_IDLE_RELEASE_MINUTES` | `10` | 人工静默多久交还 AI。`0` 为永不交还 |
| `DB_DRIVER` | 有 `DATABASE_URL` 则 postgres，否则 sqlite | `sqlite` / `postgres` / `memory` |
| `DATABASE_URL` | 空 | Postgres 连接串 |
| `SQLITE_PATH` | `DATA_DIR/assistflow.db` | Docker 镜像里是 `/data/assistflow.db` |
| `DATA_DIR` | `apps/server/data` | FAQ、账号、话术、模型配置。Docker 使用 `/data/config` |
| `TRUST_PROXY` | 不信任转发头 | `render.yaml` 设为 `1` |
| `CORS_ORIGINS` | 空（允许任意来源） | 逗号分隔。设置后允许 `Authorization`、`Content-Type`、`x-visitor-token` |
| `DEMO_ENABLED` | 生产关闭，开发及本机演示开启 | 托管根路径演示站，空库启动时创建演示租户。关闭后不会停用已有租户 |
| `WIDGET_ENABLED` / `WORKSTATION_ENABLED` | 开 | 是否托管 `/widget/widget.js` 和 `/workstation/` |

厂商预设和「自定义地址必须自带 Key」的规则在 `apps/server/src/config.ts` 与模型管理里。服务器不会把环境变量中的 Key 发到管理员填写的任意地址。

## 客服 Agent

办事类的话进入 `apps/server/src/agent/loop.ts`。没配 Key 或关掉 AI 时，用 `planner.ts` 的本地规则选工具，不发起付费请求。

生产默认提供 `create_ticket`、`transfer_human`。本地演示还提供 `query_order`、`query_logistics`、`change_address`、`request_refund`，使用 `DemoCommerce` 生成订单。`change_address` 和 `request_refund` 先在挂件里出确认卡片，访客点确认才执行。调用写进 `agent_audit`，客服可看 `GET /api/sessions/:id/agent-audit`。

### 接入公开进度

生产模式忽略旧卷中的示例 `inquiries.json`。只有明确设置 `INQUIRIES_FILE` 才加载指定文件。未导入或查无记录时，访客可转人工核对。正式进度直接按编号查询，跳过模型和工具。该文件是所有接入站点共用的公开信息，请勿存放个人资料、内部备注或需要身份核验的业务记录。

文件使用 JSON 数组。每项的 `id` 是一个英文字母和至少四位数字，大小写不区分且不能重复。`type`、`title`、`statusText`、`nextStep`、`eta` 均为非空字符串。文件不存在或格式有误时阻止启动。运行中重载失败会记录错误并继续使用最近一次成功加载的版本。

### 消息路由

访客的一条消息在 `apps/server/src/chat/chat.service.ts` 里按下面的顺序处理，前一步接手了就不再往下走：

1. **重复消息**：同一个 `clientMessageId` 已处理过，直接返回已有结果。
2. **人工接管中**：AI 让位，只记录消息；访客主动切回 AI 或客服超时未回时交还 AI。
3. **寒暄**：命中 `small-talk.json` 的内置回复。
4. **明确要人工**（转人工 / 找人工 / 真人沟通…）：规则直接建跟进事项、进入接待大厅，**不经过 Agent**。
5. **客服 Agent**：只有模型（或本地规则）真的调用了工具，才算 Agent 接手。模型只回了文字，或者第一步就超时、报错，都交回第 6 步。
6. **普通回复**：FAQ 检索 → `ai-persona.txt` 人设 + 最近对话 → 模型流式回答；模型不可用时用 FAQ 答案或兜底话术。转人工规则在这一步也会再判断一次。

这样设计的原因：Agent 是「办事路由」，不负责一般问答。让它的纯文字回复直接发给访客，会绕开知识库、人设、流式输出和转人工规则。代价是开着 AI 时，非办事类的消息会多一次不带流式的模型调用（Agent 判断要不要调工具）。

## 部署

仓库里没有写公开的在线地址。三种走法都在代码里：

1. 根目录 `Dockerfile` 同时装入 API、演示站、挂件和工作台。将可写持久卷挂载到 `/data`，容器启动时仅从镜像复制缺失的配置文件到 `/data/config`，已有文件保留。
2. `docker-compose.yml` 默认启动 Postgres、API、工作台和挂件。仅在空测试库需要演示站时运行 `DEMO_ENABLED=true docker compose --profile demo up`。不要把演示站接到真实业务库。
3. `render.yaml` 用 Docker，`healthCheckPath` 为 `/api/health`。Free 实例磁盘不持久。配置 PostgreSQL 可以保留会话和工单，账号、FAQ 和模型设置仍需持久卷。

升级时先备份原来的 `DATA_DIR`，将需要保留的账号和配置迁移到新卷的 `config` 目录。镜像从项目中复制种子文件，请从干净的代码检出构建。不要把运营数据写回源码目录。

建议单实例部署。PostgreSQL 按调用顺序写入同一记录，关闭时等待排队的快照写完。写入失败会计入 `/api/health` 的 `persistence.writeErrors`，可配置 `ALERT_WEBHOOK_URL` 接收告警。显式选择 `DB_DRIVER=memory` 时，重启会丢失数据。

访客发消息、转人工、确认操作，以及客服回复、改工单、做备注和结案，都会等待本次会话、消息和工单的关联写入，最多等 1.5 秒。响应字段 `saveWarning` 为 `failed` 时，至少有一项写入失败。值为 `pending` 时，写入尚未确认。记录在内存中已经变更，各表分开保存，没有跨表回滚。请按会话和工单号核对记录，避免重复提交。

首次流式发送时，服务端接收消息后先发 `received` 事件，包含会话编号和访客令牌。挂件用它在断线后读回原会话。最终结果和保存状态以 `done` 为准。如果只收到接收回执，挂件等待同步，未能核对时保留原消息和附件。不要把访客令牌写入日志。即使重启后只恢复了会话、消息或工单中的一项，继续发送仍须原令牌，除非显式开启兼容开关。

## 权限与安全

客服身份、会话归属和租户都以服务端「当前」状态为准，不只在登录或建连时检查一次。

- **令牌**：登录 JWT 和 60 秒的 SSE 票据都带账号的 `tokenVersion`（`tv`）。改密码时版本号加 1，旧令牌、旧票据立刻作废。停用、删除的账号每次请求都会被拒。管理员改自己的密码时，响应里带一枚新令牌，工作台换上后不会掉线。
- **身份同步**：`GET /api/auth/me` 返回账号当前的角色。工作台在加载、窗口重新聚焦、遇到 403、SSE 推来 `role` / `revoked` 时都会调一次。降级后管理菜单立刻消失，令牌失效就回到登录页。
- **SSE 复核**（`SseService.live`）：客服的队列和会话长连接在每条推送（含心跳）前，以及账号被修改的当下，都按当前账号重新核对。
  - 账号停用、删除或改了密码：推一条 `revoked {reason:'account_changed'}`，然后服务端断开。
  - 角色变化：推 `role {role}`，再按新权限补发一次队列快照。降级后就收不到别人名下的会话了。
  - 会话被别的客服认领、当前客服已无权查看：推 `revoked {reason:'session_reassigned'}` 后断开，认领那条回复也不会推给他。
- **SSE 的 HTTP 状态码**：单会话 `GET` 和 SSE 的准入放在 `SessionAccessGuard` 里，守卫在写响应头之前执行。客服凭证失效返回 401，无权查看或访客令牌不对返回 403，不再出现「200 + `event: error`」让 EventSource 无限重连。
- **租户绑定**：会话在第一条消息时绑定租户（`session.tenantKey`），之后不会被消息改写。用别的租户的 `siteKey` 调 `/api/chat`、`/api/chat/stream`、`/api/chat/agent-action` 一律返回 `403 session_tenant_mismatch`。会话读取时如果显式带了 `x-site-key` 头或 `?siteKey=`，也要和会话所属租户一致。模型和工具开关都按会话自己的租户来判断。
- **访客视图白名单**（`sessions/visitor-view.ts`）：访客读会话（GET / SSE）和对话接口返回的 `session` / `messages` 只带挂件需要的字段：状态、排队、客服显示名，以及消息的内容、附件、时间和确认卡片。情绪、优先级、意图、客服 id、完整跟进事项、模型厂商与型号、检索分数、工具调用轨迹都不下发。对话响应的 `ticket` 只保留 `id` 和 `status`，`ai` 只保留 `used` 和 `fallback`，`sources` 去掉 `score`。
- **消息署名**：客服消息记录发送者的 `agentRole`。工作台里只有自己发的消息显示「本」，管理员插话显示「管理员 · 客服9527」。
- **「急」**：`session.priority` 和工作台的「急」用同一条规则（`@assistflow/shared` 的 `isUrgentSession`）：有关联跟进事项就看它的优先级，没有就看访客原话是否明确催促。普通转人工不再一律算高优先级。

## 已知限制

- FAQ 是关键词和 bigram，不是语义检索。
- 热数据集在内存里。多实例不会互相广播 SSE。账号变更通知（`AuthService.changes$`）同样只在单个进程内有效：多实例时，别的实例上的长连接要等到下一条推送或下一次心跳（最长 30 秒）才会被复核断开。
- 普通客服能看到所有租户的会话，这是当前的产品设定，尚未按租户隔离客服。
- 访客令牌（7 天）无法单独吊销。它只能读写自己那一个会话，租户被停用后也不能再发消息。
- 角色变化靠 SSE `role` 事件、窗口聚焦和 403 触发同步。SSE 断开又没有其他操作时，菜单要到下次聚焦才会更新，不过服务端接口本身始终按当前角色鉴权。
- 同一会话的消息按顺序串行处理（`common/keyed-lock.ts`），锁只在单个进程内有效，多实例需要换成 Redis 之类的分布式锁。
- 每日趋势大约 30 分钟写一次。`DB_DRIVER=memory` 时重启即清空。
- 访客挂件默认关闭图片发送。工作台每条消息最多 4 张，每张原图不超过 750 KB。服务端限制每张图片的 data URL 不超过 2 MiB，并核对 Base64 编码与 PNG、JPEG、WebP、GIF、BMP 或 AVIF 文件头。任何一张不符合要求，整条消息都会被拒绝。
- `docs/ARCHITECTURE.md` 写的是更早的 Socket.IO / Prisma 方案，文件开头已标明过时。`docs/FEATURE-IDEAS.md` 不是已排期的功能。
