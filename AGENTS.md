# AGENTS.md — 麻将重制项目工程铁律与协作规范

本文件为所有参与本仓库开发、测试与重构的 Agent 提供强制性行为护栏。动手修改代码前必须遵守以下全部规则。

---

## 1. 唯一事实来源与只读边界

- `docs/SPEC.md` **绝对只读**，严禁任何修改、删减或擅自变更规则口径。
- `docs/ARCHITECTURE.md` 与 `docs/CONTRACTS.md` 为架构与接口契约蓝图；Wave 1 冻结后，任何跨层契约变更必须先由协调者统一评审并同步更新文档，禁止子 Agent 私自修改 `src/core/**` 或其他层的 `types.ts`。

---

## 2. 严格单向分层依赖（自动护栏）

由 `scripts/check-deps.mjs`（`npm run check:deps`）强制校验，违者直接失败：

| 层级 | 目录 | 仅允许依赖的 `src/*` 层 | 严禁依赖 |
| :--- | :--- | :--- | :--- |
| L0 | `src/core` | （无） | 任何其他 `src/*`、`react`、`react-dom`、`zustand` |
| L1 | `src/algo` | `core` | `rules`、`engine`、`ai`、`session`、`ui`、React/DOM |
| L2 | `src/rules` | `core`, `algo` | `engine`、`ai`、`session`、`ui`、React/DOM |
| L3 | `src/engine` | `core`, `algo`, `rules` | `ai`、`session`、`ui`、React/DOM |
| L4 | `src/ai` | `core`, `algo` | `engine`、`rules`、`session`、`ui`、React/DOM |
| L5 | `src/session` | `core`, `algo`, `rules`, `engine`, `ai` | `ui`、React/DOM |
| L6 | `src/ui`、`src/App.tsx`、`src/main.tsx` | `core`, `rules`（仅预设元数据）, `session` | `engine`、`algo`、`ai` |

核心铁律：
1. **核心零 UI 依赖**：`core / algo / rules / engine / ai / session` 严禁导入 `react`、`react-dom`、`zustand`、`window`、`document`。
2. **信息隔离**：UI 与 AI 严禁直接读取完整 `GameState`，必须且仅能消费经脱敏的 `PlayerView`。
3. **回放隔离**：UI 仅通过 `GameSession.createReplayController(record)` 获取 `ReplayController`，严禁直接导入 `src/engine`。

---

## 3. 各 Wave 目录所有权（并行零冲突边界）

| Wave / Agent | 允许写入的目录/文件 | 禁止触碰 |
| :--- | :--- | :--- |
| **Wave 1**（地基与契约） | 根配置、`scripts/check-deps.mjs`、`AGENTS.md`、`src/core/**`、`src/{algo,rules,ai,session}/types.ts`、`tests/core/**` | `docs/SPEC.md`、Wave 2/3 具体业务实现 |
| **Wave 2A**（算法 `algo`） | `src/algo/**`（`types.ts` 只读）、`tests/algo/**` | 其他层源码与冻结契约 |
| **Wave 2B**（规则 `rules`） | `src/rules/**`（`types.ts` 只读）、`tests/rules/**` | 其他层源码与冻结契约 |
| **Wave 2C**（引擎 `engine`） | `src/engine/**`、`tests/engine/**` | 其他层源码与冻结契约 |
| **Wave 2D**（本地 AI `ai`） | `src/ai/**`（`types.ts` 只读）、`tests/ai/**` | 其他层源码与冻结契约 |
| **Wave 3A**（会话/集成/压测） | `src/session/**`（`types.ts` 只读）、`tests/integration/**`、`tests/stress/**` | `docs/SPEC.md`、`src/ui/**` |
| **Wave 3B**（Web UI） | `src/ui/**`、`src/App.tsx`、`src/main.tsx`、`src/index.css` | `src/core/**`、`src/engine/**`、`src/algo/**`、`src/ai/**` |

---

## 4. Wave 2 并行测试规范（防阻塞）

- **Wave 2C（`engine`）测试规范**：Wave 2A/2B/2C/2D 并行开发期间，Wave 2C 在编写 `tests/engine/**` 时，**必须使用基于 `src/rules/types.ts` 与 `src/algo/types.ts` 契约构造的 Mock / Stub `RuleSet`（含 Mock `HuEvaluator`、`ScoreCalculator`、`DealerRotationPolicy`）**，严禁等待或硬耦合尚未合入的 `src/rules/henan` 或 `src/algo` 具体实现。
- 真实 `HenanRuleSet` + `algo` + `engine` + `ai` 的全链路联调与 SPEC 4.8 全部 11 项边界验收由 Wave 3A 在 `tests/integration/**` 与 `tests/stress/**` 中完成。

---

## 5. 提交前强制验收命令

任何 Wave 交付或提交代码前，必须确保以下对应命令全部以退出码 `0` 通过：

- **通用必跑（所有 Wave）**：
  ```bash
  npm run typecheck && npm run check:deps
  ```
- **按模块单测**：
  - Wave 1：`npm run test -- tests/core`
  - Wave 2A：`npm run test -- tests/algo`
  - Wave 2B：`npm run test -- tests/rules`
  - Wave 2C：`npm run test -- tests/engine`
  - Wave 2D：`npm run test -- tests/ai`
  - Wave 3A：`npm run test -- tests/integration && npm run test:stress`
  - Wave 3B：`npm run build`
- **全量回归门禁（Release Gate）**：
  ```bash
  npm run typecheck && npm run check:deps && npm run test && npm run test:stress && npm run build
  ```

---

## 6. v2.0 增量工程规范（Wave 4A 起生效）

以下规范在完整保留第 1–5 节 v1.0 铁律的基础上，追加 v2.0 联机大厅、后台管理、音乐与合成音效全栈改造的强制护栏。

### 6.1 v2.0 只读事实来源与冻结契约边界

- `docs/SPEC.md` 与 `docs/SPEC_V2.md` **绝对只读**，严禁任何修改、删减或擅自变更规则口径。
- `docs/ARCHITECTURE_V2.md` 与 `docs/PROTOCOL_V2.md` 为 v2.0 架构与 HTTP/WebSocket 协议蓝图。
- **Wave 4A 冻结契约**（Wave 4B 与 Wave 5 期间只读，任何跨层修改必须由协调者统一评审并同步更新文档）：
  - `src/protocol/**`（`errors.ts`、`http.ts`、`ws.ts`、`index.ts`）
  - `src/audio/types.ts`
  - `src/session/remote-types.ts`
  - `src/server/types.ts`
- **v1.0 核心资产零回归保护**：`src/core/**`、`src/algo/**`、`src/rules/**`、`src/engine/**`、`src/ai/**` 以及 `src/session/local-session.ts`、`src/session/types.ts` 保持只读、零修改，原有 104+ 用例与千局压测必须持续 100% 通过。

### 6.2 v2.0 严格单向分层依赖（10 层矩阵）

由升级后的 `scripts/check-deps.mjs`（`npm run check:deps`）强制校验：

| 层级 | 目录 | 仅允许依赖的 `src/*` 层 | 严禁依赖 |
| :--- | :--- | :--- | :--- |
| L0 | `src/core` | （无） | 任何其他 `src/*`、`react`/`react-dom`/`zustand`、`express`/`ws`/`multer`/`node:*` |
| L0.5 | `src/protocol` | `core` | 任何业务实现层、`react`/`react-dom`/`zustand`、`express`/`ws`/`multer`/`node:*` |
| L1 | `src/algo` | `core` | 其他层、`react`/`react-dom`/`zustand`、后端库/Node 内置模块 |
| L2 | `src/rules` | `core`, `algo` | 其他层、`react`/`react-dom`/`zustand`、后端库/Node 内置模块 |
| L3 | `src/engine` | `core`, `algo`, `rules` | `ai`、`session`、`server`、`audio`、`ui`、`react`/`react-dom`/`zustand`、后端库/Node 内置模块 |
| L4 | `src/ai` | `core`, `algo` | `engine`、`rules`、`session`、`server`、`audio`、`ui`、`react`/`react-dom`/`zustand`、后端库/Node 内置模块 |
| L5-Audio | `src/audio` | `core`, `protocol` | `algo`、`rules`、`engine`、`ai`、`session`、`server`、`ui`、`react`/`react-dom`/`zustand`、后端库/Node 内置模块 |
| L5-Session | `src/session` | `core`, `protocol`, `algo`, `rules`, `engine`, `ai` | `server`、`audio`、`ui`、`react`/`react-dom`/`zustand`、后端库/Node 内置模块 |
| L5-Server | `src/server` | `core`, `protocol`, `algo`, `rules`, `engine`, `ai` | `session`、`audio`、`ui`、`react`/`react-dom`/`zustand` |
| L6 | `src/ui`、`src/App.tsx`、`src/main.tsx` | `core`, `protocol`, `rules`（仅预设元数据）, `session`, `audio` | `engine`、`algo`、`ai`、`server`、`express`/`ws`/`multer`/`node:*` |

v2.0 核心不变量：
1. **UI 零泄露与零渲染库污染**：非 `ui` 层（含 `protocol`、`audio`、`session`、`server`）严禁导入 `react`、`react-dom`、`zustand`。
2. **前后端运行时严格隔离**：非 `server` 层严禁导入 `express`、`ws`、`multer`、任何 `node:*` 模块或 Node 内置模块（`fs`、`http`、`https`、`http2`、`net`、`path`、`crypto`、`child_process`、`os`、`stream`、`url`、`zlib`、`events`、`buffer` 等）。
3. **联机隔离与回放隔离**：`ui` 严禁导入 `src/server`、`src/engine`、`src/algo`、`src/ai`；回放仅能通过 `session.createReplayController(record)` 获取；多人联机下禁止发送或启用 `godMode`，客户端仅消费脱敏 `PlayerView` 与脱敏 `AudioCueEvent`。

### 6.3 v2.0 各 Wave 目录所有权（并行零冲突边界）

| Wave / Agent | 允许写入的目录/文件 | 禁止触碰 |
| :--- | :--- | :--- |
| **Wave 4A**（契约与脚手架） | `package.json`、`package-lock.json`、`vite.config.ts`、`.gitignore`、`scripts/check-deps.mjs`、`AGENTS.md`、`src/protocol/**`、`src/audio/types.ts`、`src/session/remote-types.ts`、`src/server/types.ts` | `docs/SPEC*.md`、v1.0 核心与会话/UI 文件、Wave 4B/5 业务实现与测试 |
| **Wave 4B-1**（后端存储与 Admin API） | `src/server/storage/**`、`src/server/auth/**`、`src/server/routes/**`、`src/server/app.ts`、`tests/server/storage.test.ts`、`tests/server/admin-api.test.ts` | `src/server/rooms/**`、`src/server/ws/**`、`src/server/index.ts`、冻结契约与前端目录 |
| **Wave 4B-2**（后端 WS 房间与托管引擎） | `src/server/rooms/**`、`src/server/ws/**`、`src/server/index.ts`、`tests/server/room-manager.test.ts`、`tests/server/ws-protocol.test.ts` | `src/server/storage/**`、`src/server/auth/**`、`src/server/routes/**`、`src/server/app.ts`、冻结契约与前端目录 |
| **Wave 4B-3**（前端 Audio + SFX 引擎） | `src/audio/**`（除只读 `src/audio/types.ts`）、`tests/audio/**` | `src/server/**`、`src/session/**`、`src/ui/**`、冻结契约及 v1.0 核心层 |
| **Wave 4B-4**（RemoteSession + Lobby + Admin + UI） | `src/session/api-client.ts`、`src/session/remote-session.ts`、`src/session/index.ts`（仅追加导出）、`src/ui/**`、`src/App.tsx`、`src/main.tsx`、`src/index.css` | `src/session/local-session.ts`、`src/session/types.ts`、`src/server/**`、`src/audio/**`、冻结契约及 v1.0 核心层 |
| **Wave 5**（全栈 E2E 联调与 Release Gate） | `tests/e2e/**`（及经协调者批准的跨层修复） | `docs/SPEC.md`、`docs/SPEC_V2.md` |

### 6.4 Wave 4B 并行契约纪律与跨 Wave 导出约定

- Wave 4B 四个并行 Agent 必须严格面向 `src/protocol/**`、`src/audio/types.ts`、`src/session/remote-types.ts`、`src/server/types.ts` 冻结接口开发，单元测试中使用基于冻结接口的 Mock/Stub 隔离验证，严禁跨边界修改他人目录或冻结契约。
- **跨 Wave 导出约定**（供 Wave 4B-2 `src/server/index.ts` 组装 Wave 4B-1 与 4B-2）：
  - `src/server/storage/atomic-json.ts`（Wave 4B-1）：导出 `resolveStoragePaths: ResolveStoragePathsFn`
  - `src/server/storage/preset-store.ts`（Wave 4B-1）：导出 `createPresetStore: CreatePresetStoreFn`
  - `src/server/storage/bgm-store.ts`（Wave 4B-1）：导出 `createBgmStore: CreateBgmStoreFn`
  - `src/server/auth/admin-auth.ts`（Wave 4B-1）：导出 `createAdminAuth: CreateAdminAuthFn`
  - `src/server/app.ts`（Wave 4B-1）：导出 `createApp: CreateAppFn`
  - `src/server/ws/ws-server.ts`（Wave 4B-2）：导出 `attachWsServer: AttachWsServerFn`

### 6.5 v2.0 验收与 Release Gate 命令

- **通用必跑（所有 Wave）**：
  ```bash
  npm run typecheck && npm run check:deps
  ```
- **按 Wave 验收**：
  - **Wave 4A**：`npm run typecheck && npm run check:deps && npm run test`
  - **Wave 4B-1**：`npm run typecheck && npm run check:deps && npm run test -- tests/server/storage.test.ts tests/server/admin-api.test.ts`
  - **Wave 4B-2**：`npm run typecheck && npm run check:deps && npm run test -- tests/server/room-manager.test.ts tests/server/ws-protocol.test.ts`
  - **Wave 4B-3**：`npm run typecheck && npm run check:deps && npm run test:audio`
  - **Wave 4B-4**：`npm run typecheck && npm run check:deps && npm run build`
- **Wave 5 全栈 E2E 与 Release Gate**：
  ```bash
  npm run typecheck && npm run check:deps && npm run test && npm run test:stress && npm run build && npm run test:e2e
  ```
  （注：基线全量回归门禁 `npm run typecheck && npm run check:deps && npm run test && npm run test:stress && npm run build` 亦须全部退出码 `0`。）

---

## 7. v3.0 增量工程规范（Wave 6A 起生效）

以下规范在完整保留第 1–6 节 v1.0/v2.0 铁律的基础上，追加 v3.0 国标麻将（MCR，国家体育总局 1998 版）双玩法接入的强制护栏。

### 7.1 v3.0 只读事实来源与零回归保护

- `docs/SPEC.md`、`docs/SPEC_V2.md` 与 `docs/SPEC_V3.md` **绝对只读**，严禁任何修改、删减或擅自变更规则口径。
- `docs/ARCHITECTURE_V3.md` 为 v3.0 增量架构设计与施工蓝图。
- **Wave 6A 冻结契约**（Wave 6B、Wave 6C 与 Wave 7 期间只读，任何跨层修改必须由协调者统一评审并同步更新文档）：
  - `src/core/types.ts`、`src/core/presets.ts`、`src/core/index.ts`
  - `src/algo/types.ts`
  - `src/rules/types.ts`
  - `src/protocol/ws.ts`
- **v1.0 河南与 v2.0 资产零回归保护**：`src/rules/henan/**`、`src/ai/basic-ai.ts`、`src/ai/evaluator.ts` 保持零回归，原有河南 104+ 用例、千局河南压测与 v2.0 联机 E2E 必须持续 100% 通过；全站默认预设仍为 `HENAN_HUN_PRESET`（`henan_hun`）。

### 7.2 分层依赖矩阵（保持 10 层零放宽）

严格维持第 6.2 节的 10 层单向依赖矩阵，`scripts/check-deps.mjs`（`npm run check:deps`）保持 0 违规：
- 不新增任何层级或依赖边。
- `src/ai`（L4）严禁导入 `src/rules` 或 `src/engine`。
- 核心层（`core / protocol / algo / rules / engine / ai`）严禁导入 `react`、`react-dom`、`zustand`、`window`、`document` 或后端库/Node 内置模块。

### 7.3 v3.0 各 Wave 目录所有权（并行零冲突边界）

| Wave / Agent | 允许写入的目录/文件 | 禁止触碰 |
| :--- | :--- | :--- |
| **Wave 6A**（契约与护栏） | `src/core/types.ts`、`src/core/presets.ts`、`src/core/index.ts`、`src/algo/types.ts`、`src/rules/types.ts`、`src/protocol/ws.ts`、最小编译守卫（`src/audio/sfx-synth.ts` 1 行占位、`src/engine/replay.ts` `replacementTile !== null` 守卫、`src/ui/components/SetupPanel.tsx` 类型收窄放宽为 `BuiltinPresetId`）、`tests/core/**`、`AGENTS.md`（仅追加第 7 节） | `docs/SPEC*.md`、v1.0/v2.0 业务实现 |
| **Wave 6B-1**（算法 `algo` 扩展） | `src/algo/**`（除只读 `src/algo/types.ts`）、`tests/algo/**` | 其他 `src/*` 与 `tests/*` 目录、`docs/SPEC*.md` |
| **Wave 6B-2**（国标 81 番 `rules/mcr`） | `src/rules/mcr/**`、`src/rules/index.ts`、`tests/rules/mcr-*.test.ts` | `src/rules/types.ts`、`src/rules/henan/**`、其他层目录、`docs/SPEC*.md` |
| **Wave 6B-3**（引擎 `engine` 吃与补花） | `src/engine/**`、`tests/engine/**` | 其他层目录与冻结契约、`docs/SPEC*.md` |
| **Wave 6B-4**（国标 AI `ai`） | `src/ai/mcr-evaluator.ts`、`src/ai/mcr-ai.ts`、`src/ai/index.ts`、`tests/ai/mcr-ai.test.ts` | `src/ai/types.ts`、`src/ai/basic-ai.ts`、`src/ai/evaluator.ts`、其他层目录、`docs/SPEC*.md` |
| **Wave 6C-1**（Server + Session + Audio 接入） | `src/server/**`、`src/session/**`（除只读 `types.ts` / `remote-types.ts`）、`src/audio/**`（除只读 `types.ts`）、`tests/server/**`、`tests/audio/**` | `src/core/**`、`src/algo/**`、`src/rules/**`、`src/engine/**`、`src/ai/**`、`src/ui/**`、`docs/SPEC*.md` |
| **Wave 6C-2**（Web UI 升级） | `src/ui/**`、`src/App.tsx`、`src/main.tsx`、`src/index.css` | 所有非 UI 层目录、`docs/SPEC*.md` |
| **Wave 7**（集成、压测与 E2E） | `tests/integration/mcr-*.test.ts`、`tests/stress/mcr-*.test.ts`、`tests/e2e/mcr-*.test.ts`（及经协调者批准的跨层修复） | `docs/SPEC.md`、`docs/SPEC_V2.md`、`docs/SPEC_V3.md` |

### 7.4 Wave 6B 并行契约纪律与跨 Wave 导出约定

- **Wave 6B-1 `src/algo/index.ts` 导出约定**（Wave 6B-1 与 Wave 6B-2 解耦点）：
  - `createMcrHuEvaluator(): HuEvaluator`
  - `decomposeMcrHand(hand: readonly TileId[], melds: readonly Meld[]): readonly HandDecomposition[]`
  - `canFormThirteenOrphans`、`canFormSevenStarsKnitted`、`canFormAllUnmatched`、`canFormKnittedStraight`
- **零阻塞真并行策略**：
  - **Wave 6B-2（`rules/mcr`）**：在 6B-1 未合入前，`McrFanEngine` 与 `McrRuleSet` 通过依赖注入接收 `decomposeHand` 与 `HuEvaluator`（单元测试中使用测试 Stub/辅助函数构造 `HandDecomposition` 与 `HuEvaluator`），零阻塞并行开发。
  - **Wave 6B-3（`engine`）**：`tests/engine/**` 继续使用基于 `src/rules/types.ts` 构造的 Mock `RuleSet`（含 `includeFlowers`、`allowChi` 与 `estimateWaitFan` Mock），严禁耦合未合入的 `McrRuleSet`。
  - **Wave 6B-4（`ai`）**：`McrAIPlayer` 仅消费 `PlayerView` 与 `src/algo`，在 `tests/ai/mcr-ai.test.ts` 中构造国标 `PlayerView` 独立验证，零依赖 `src/rules/mcr` 与 `src/engine`。

### 7.5 v3.0 验收与 Release Gate 命令

- **通用必跑（所有 Wave）**：
  ```bash
  npm run typecheck && npm run check:deps
  ```
- **按 Wave 验收**：
  - **Wave 6A**：`npm run typecheck && npm run check:deps && npm run test -- tests/core`
  - **Wave 6B-1**：`npm run typecheck && npm run check:deps && npm run test -- tests/algo`
  - **Wave 6B-2**：`npm run typecheck && npm run check:deps && npm run test -- tests/rules`
  - **Wave 6B-3**：`npm run typecheck && npm run check:deps && npm run test -- tests/engine`
  - **Wave 6B-4**：`npm run typecheck && npm run check:deps && npm run test -- tests/ai`
  - **Wave 6C-1**：`npm run typecheck && npm run check:deps && npm run test:server && npm run test:audio`
  - **Wave 6C-2**：`npm run typecheck && npm run check:deps && npm run build`
- **Wave 7 全量 Release Gate**：
  ```bash
  npm run typecheck && npm run check:deps && npm run test && npm run test:stress && npm run build && npm run test:e2e
  ```
