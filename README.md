# 河南麻将 · Mahjong

一款基于 TypeScript 全栈架构打造的 Web 端**河南麻将**对战平台，支持单人 AI 对局、多人 WebSocket 实时联机、自定义规则预设、对局回放、Web Audio 合成音效与背景音乐，以及内置后台管理系统。

## 功能特性

- **完整河南麻将规则引擎**
  - 内置三种开箱即用的规则预设：
    - **郑州带混标准**（`henan_hun`）：136 张带风、带混儿、自摸胡（支持抢杠胡）、开启下跑、荒庄不荒杠、定局 8 局
    - **纯素推倒胡**（`henan_plain`）：136 张带风、不带混儿、允许点炮（一炮多响）、开启下跑、定局 8 局
    - **无风推倒胡**（`henan_nowind`）：108 张无风、不带混儿、允许点炮（一炮多响）、关闭下跑、自由局
  - 支持高度可定制的规则参数（混牌规则、胡牌方式、抢杠胡、一炮多响、过水限制、下跑倍数、底分与庄家加底、局数模式等），并基于规则注册表预留其他麻将变体（如 MCR 国标麻将）的扩展能力。
  - 算法引擎支持标准胡牌、七对子、带混（赖子）胡牌判定、实时听牌提示与向听数计算。
- **实时联机与 AI 对战**
  - 大厅与房间管理：创建/加入房间、房间号邀请、自由增删或一键补齐 AI 机器人、房主实时调整规则。
  - 服务端权威状态机与防作弊视角隔离：客户端仅接收脱敏后的玩家视角（`PlayerView`），多人模式下禁止上帝视角。
  - 支持断线重连与托管接管机制。
- **对局回放与交互体验**
  - 完整记录每局操作流，支持回放步进、关键帧跳转、自动播放、视角切换与复盘上帝视角。
  - 听牌提示浮层与吃碰杠胡动作特效。
- **音乐与合成音效**
  - 内置背景音乐（BGM）播放器，支持播放/暂停、切歌、进度调节、循环模式切换与独立音量控制。
  - 基于 Web Audio API 的零依赖合成音效（SFX），无需外部音效文件即可播放出牌、碰杠胡等牌桌反馈音效。
- **内置管理后台（`/admin`）**
  - 可视化管理自定义规则预设与背景音乐曲库（支持音频上传与删除），采用原子 JSON 持久化存储在本地 `data/` 目录。
  - 支持通过环境变量 `ADMIN_PASSWORD` 开启后台密码鉴权（未配置时默认免密）。

## 技术栈

- **前端**：React 19、TypeScript 5.8、Vite 6、Tailwind CSS 4、Zustand 5
- **后端**：Node.js、Express 5、ws（WebSocket）、Multer、tsx
- **测试与质量门禁**：Vitest 3、自定义单向分层依赖校验脚本（`scripts/check-deps.mjs`）

## 目录结构

项目采用严格的单向分层架构，核心引擎零 UI/运行时耦合：

```text
src/
├── core/        # L0: 牌型定义、规则配置、内置预设、确定性 RNG、错误类型
├── protocol/    # L0.5: 前后端共享 HTTP / WebSocket 协议与错误码
├── algo/        # L1: 胡牌判定（含混牌/七对）、听牌分析、向听数计算
├── rules/       # L2: 规则抽象层、河南麻将规则与计分/轮庄实现、规则注册表
├── engine/      # L3: 状态机、动作校验、优先级仲裁、视角脱敏与回放引擎
├── ai/          # L4: 基于脱敏视角的本地麻将 AI
├── audio/       # L5-Audio: BGM 播放器、Web Audio 合成音效与偏好存储
├── session/     # L5-Session: 本地会话（LocalSession）与联机会话（RemoteSession）
├── server/      # L5-Server: Express REST API、WS 房间管理、原子 JSON 存储、后台鉴权
└── ui/          # L6: React 界面（大厅、等待室、牌桌、回放、音频栏、管理后台）
tests/
├── core/        # 核心层单测
├── algo/        # 算法层单测
├── rules/       # 规则层单测
├── engine/      # 引擎层单测
├── ai/          # AI 单测
├── audio/       # 音频与合成音效单测
├── server/      # 存储、Admin API、房间与 WS 协议单测
├── integration/ # 全链路本地会话与边界规则集成测试
├── stress/      # 千局自动对局稳定性压测
└── e2e/         # 全栈联机、防作弊、断线重连与后台 E2E 测试
```

## 快速开始

### 环境要求

- Node.js >= 20
- npm >= 10

### 安装依赖

```bash
npm install
```

### 开发模式运行

同时启动前端 Vite 开发服务器（默认 `http://localhost:5173`，自动代理 `/api` 与 `/ws`）和后端服务（默认 `http://localhost:3001`）：

```bash
npm run dev
```

也可以分别单独启动：

```bash
npm run dev:client   # 仅启动前端
npm run dev:server   # 仅启动后端（tsx watch 热重载）
```

### 生产构建与启动

```bash
npm run build
npm start
```

构建产物位于 `dist/`，后端服务启动后会自动托管静态前端页面，访问 `http://localhost:3001` 即可使用（管理后台入口为 `http://localhost:3001/admin`）。

### 环境变量

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `PORT` | `3001` | 后端 HTTP / WebSocket 监听端口 |
| `HOST` | `0.0.0.0` | 后端监听地址 |
| `DATA_DIR` | `./data` | 预设配置与上传 BGM 的本地持久化目录 |
| `ADMIN_PASSWORD` | （空） | 管理后台访问密码；留空则关闭后台鉴权 |

## 常用脚本与测试

```bash
npm run typecheck      # TypeScript 类型检查
npm run check:deps     # 分层架构依赖方向校验
npm run test           # 运行全部单元测试、集成测试与 E2E 测试
npm run test:audio     # 运行音频与合成音效测试
npm run test:server    # 运行后端存储、API 与 WS 测试
npm run test:stress    # 运行千局稳定性压测
npm run test:e2e       # 运行全栈 E2E 测试
npm run build          # 类型检查并构建前端生产包
```

完整质量门禁校验：

```bash
npm run typecheck && npm run check:deps && npm run test && npm run test:stress && npm run build
```
