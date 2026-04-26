# AssistFlow

AssistFlow 包含网站客服挂件和坐席工作台。访客可以先查 FAQ，需要人工时在对话里输入「转人工」。会话进入接待大厅，第一位回复的客服接手。

## 快速开始

需要 Node.js 22+。不需要 API Key。

```bash
npm install
npm run start -- demo
```

| 地址 | 说明 |
|---|---|
| http://localhost:3001/ | 演示站和挂件 |
| http://localhost:3001/workstation/ | 工作台。工号 `9527`，密码 `123456` |

`9527` 是管理员，`9528` 和 `9529` 是客服，密码都是 `123456`。`demo` 会打开 `ALLOW_DEMO_CREDENTIALS`。直接 `npm run start` 是生产模式，会拒绝这个口令。生产默认关闭示例项目进度和订单工具，可用 `INQUIRIES_FILE` [接入公开进度](docs/reference.md#接入公开进度)。

首次生产部署请在服务端设置 `ASSISTFLOW_INITIAL_ADMIN_PASSWORD`，用工号 `9527` 和新口令登录。该配置只对未改动的原厂账号文件生效。[首次部署与账号持久化](docs/reference.md#首次部署管理员)

## 从访客到坐席

1. 打开演示站，在挂件里询问报价。默认由本地 FAQ 按关键词和字符二元组匹配。只有开启 `AI_ENABLED` 并配置密钥后才会请求模型。
2. 发送「转人工」，工作台会新建跟进事项。用工号 `9528` 登录工作台，在接待大厅找到这条会话并回复。
3. 换一位普通客服回复同一条已认领的会话，接口会返回 409。管理员可以跨坐席处理会话，还能管理租户、模型和用户。

![客服工作台中的会话和跟进事项](docs/screenshots/highlight-desk.png)

[访客询价](docs/screenshots/highlight-faq.png) · [接待大厅](docs/screenshots/highlight-hall.png) · [手机端对话](docs/screenshots/highlight-mobile.png)

## 接入与会话管理

生产模式从 `/workstation/` 登录。在租户管理中新建站点，设置允许接入的域名，再复制对应挂件配置。生产新库默认不建演示租户，根路径也不托管演示站。升级已有数据库时请检查原来的 Demo 租户是否还在使用，不再使用时手动停用。切换环境不会改写已有租户。

- 用一行 script 嵌入挂件，Shadow DOM 隔离样式。服务端校验租户的 `data-key` 和 `data-name`，已配置域名时还会检查请求来源。
- 挂件和工作台通过 SSE 收消息。访客令牌、客服 JWT 和 SSE 票据用途不同。客服用 JWT 换取 60 秒有效的连接票据，URL 中不包含 JWT。每次请求都会检查账号状态和当前角色。
- API、演示站、挂件和工作台由同一个 NestJS 进程提供。使用 SQLite 或 PostgreSQL 时，服务保留会话归属和工单索引，完整会话写入数据库。消息缓存最多容纳 200 个会话，长对话按需读取。会话详情接口返回完整历史，实时推送和发送回包只带最近 80 条。纯内存模式仅供演示，每个会话保留最近 80 条消息，超过 200 个会话或工单后会淘汰旧记录。
- 工作台还提供会话标签与筛选、仅坐席可见的内部备注、结案后满意度评价（CSAT）以及知识库和数据概览。前端使用 React 18、Vite 5、TypeScript 5 和 ECharts，后端使用 NestJS 10，可接入兼容 OpenAI 的模型服务。

`npm test` 运行服务端测试，`npm run smoke` 检查登录、转人工和工单。CI 在 `main` 和 `develop` 上构建、运行测试并检查生产镜像的 `/api/health`。

## 目录

```
apps/server        API、SSE、FAQ 检索、静态托管
apps/widget        访客挂件
apps/workstation   客服工作台
apps/demo          演示站
packages/shared    共用类型
```

环境变量、部署和客服 Agent 的工具调用见 [docs/reference.md](./docs/reference.md)。

[MIT](./LICENSE)
