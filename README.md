# Hexathon · Hex Casting 社区法术与文档大赛平台

基于 **Cloudflare Pages + Pages Functions (Hono + Zod) + D1 + Turnstile** 构建的零密码、无 R2（免绑卡）赛事平台，原生复用 `hexcasting.cn/editor/` 的 `@hexcasting-cn/hex-renderer` 图案渲染引擎。

## 核心特性

- **图案密钥与公私分离**：支持在 WebGL2 法杖画板中手绘自定义图案、随机生成或粘贴 `hexcasting.cn/editor/` 笔顺；前后端同口径校验（8 个及以上、去重 ≥ 6 种、合法无重叠边 `[qwead]+`）；单向派生鉴权哈希与圆形多层原版图案公开印记法阵（`6 + 10 + 16 = 32`），服务端不存明文密钥。
- **防丢凭证卡 PNG**：前端本地 Canvas 绘制凭证卡，将私钥角序列写入 PNG `tEXt` 元数据块，支持直接拖入改稿、评分或 `/verify` 领奖核验。
- **无绑定投稿 + 评议时按需绑定 QQ 号**：投稿直接上传作品名、Markdown 文档（`.md`）与法术文件（`.txt` / `.hexparse`）即可参赛；进入评议期打分时再通过 6 位一次性短码在指定咒法学主群发送 `@小羊毛团 /绑定 <短码>` 完成 QQ 号绑定，私钥全程不进群聊。
- **4 阶段状态机与防偏置评分**：`PREP` → `SUBMISSION`（截稿前隐藏正文防抄袭）→ `VOTING`（锁定稿件 + 三类角色双维度盲评 + 允许选手自评 + 同组满 5 票截尾平均）→ `ARCHIVED`（揭榜 + `/verify` 核验 + 一键导出 `hexcasting.cn` 标准 Markdown 包）。
- **Markdown 驱动首页与后台配置**：管理员可在 `/admin` 直接上传或编辑 Markdown 更新首页比赛规则、期数主题与赛程时间点。

## 本地开发与联调

```bash
# 1. 安装依赖
pnpm install

# 2. 复制本地环境变量（填随机开发密钥；TURNSTILE 留空则本地免人机校验）
cp .dev.vars.example .dev.vars

# 3. 构建前端并初始化本地 D1 数据库
pnpm build
pnpm db:init:local

# 4. 启动 Cloudflare Pages + Functions + 本地 D1（默认 http://127.0.0.1:8788）
pnpm dev:cf
```

运行单元测试与全周期集成测试：

```bash
pnpm test
```

如需重新生成原版基础图案词表（开赛后请锁定 `src/shared/vocab256.json` 顺序与版本号）：

```bash
pnpm vocab:export
```

## 生产部署（Cloudflare Pages，免绑卡）

1. 在 Cloudflare 控制台创建 D1 数据库 `hexathon-db`（或执行 `npx wrangler d1 create hexathon-db`），将生成的 `database_id` 填入 `wrangler.toml`，然后执行远端建表：
   ```bash
   pnpm db:init:remote
   ```
2. 在 Cloudflare Pages 创建项目并连接本仓库：
   - **Build command**: `pnpm build`
   - **Build output directory**: `dist`
   - **Build environment variable**: `NODE_VERSION=20`
   - 在 **Settings → Bindings** 中添加 D1 绑定：变量名 `DB` → `hexathon-db`
   - 在 **Settings → Variables and Secrets** 中配置：
     - `CONTEST_SALT`（必填 Secret，赛前固定随机盐，**开赛后勿改**）
     - `BOT_SHARED_SECRET`（必填 Secret，与 QQ 机器人 `HEXATHON_BOT_SECRET` 一致）
     - `ADMIN_SECRET`（必填 Secret，访问 `/admin` 管理面板的口令）
     - `ALLOWED_GROUP_OPENIDS`（必填 Variable，主群 `group_openid` 逗号分隔白名单，与机器人双重校验）
     - `VITE_TURNSTILE_SITE_KEY` 与 `TURNSTILE_SECRET_KEY`（Cloudflare Turnstile 免费密钥）
     - `PRESET_JUDGE_OPENIDS`（可选，预设特邀评委 `open_id` 列表）
3. 自定义域名配置：
   - 在 Cloudflare Pages 项目 **Custom domains** 中添加 `contest.hexcasting.cn`
   - 在 `hexcasting.cn` 的 DNS 中添加一条 **DNS-only（灰云）CNAME** 指向 `<project>.pages.dev`
4. QQ 机器人（`qqbot-xiaoyang`）环境变量配置：
   - `HEXATHON_API_BASE=https://contest.hexcasting.cn`
   - `HEXATHON_BOT_SECRET=<与 BOT_SHARED_SECRET 一致>`
   - `HEXATHON_GROUP_OPENIDS=<咒法学主群 group_openid>`

## License

[MIT](./LICENSE)
