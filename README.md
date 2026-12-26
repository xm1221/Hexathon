# Hexathon · Hex Casting 社区法术与文档大赛平台

基于 **Cloudflare Pages + Pages Functions (Hono + Zod) + D1 + Turnstile** 构建的零密码、无 R2（免绑卡）赛事平台，原生复用 `hexcasting.cn/editor/` 的 `@hexcasting-cn/hex-renderer` 与 `@hexcasting-cn/hex-editor`。

## 核心特性

- **图案凭证与公私分离**：支持随机生成 8–12 枚图案、粘贴 `hexcasting.cn/editor/` 导出序列或六边形画板手绘；前后端同口径校验复杂度底线（长度 `8–32`、去重 ≥ 6、仅含合法无重叠边 `q/w/e/a/d`）；经 `PBKDF2-SHA256`（10 万次迭代）单向派生 `auth_hash` 与 32 字节 `8×4` 公开图案阵，服务端立刻丢弃私钥原文。
- **防丢凭证卡 PNG**：前端本地 Canvas 绘制黑底暗纹凭证卡，将私钥角序列写入 PNG `tEXt` 元数据块，支持直接拖入改稿、评分或 `/verify` 领奖核验。
- **QQ 群 Bot 反向短码绑定（方案 A）**：网页申请 6 位一次性短码（剔除 `0/O/1/I/L`，5 分钟有效），在指定咒法学主群发送 `@小羊毛团 /绑定 <短码>` 完成绑定，私钥全程不进群聊。
- **4 阶段状态机与防偏置评分**：`PREP` → `SUBMISSION`（防抄袭隐藏正文 + 必填结构化环境清单）→ `VOTING`（锁定稿件 + 三类角色双维度盲评 + 允许选手自评 + 单组 ≥ 5 票截尾平均 + 可选互评门槛）→ `ARCHIVED`（揭榜 + `/verify` 核验 + 一键导出 `hexcasting.cn` 标准 Markdown 包）。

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

如需重新生成 256 基础图案词表（开赛后请锁定 `src/shared/vocab256.json` 顺序与版本号 `v1`）：

```bash
pnpm vocab:export
```

## 生产部署（Cloudflare Pages，免绑卡）

1. 在 Cloudflare 控制台创建 D1 数据库 `hexathon-db`，将生成的 `database_id` 填入 `wrangler.toml`，执行建表：
   ```bash
   pnpm db:init:remote
   ```
2. 在 Cloudflare Pages 创建项目并连接本仓库：
   - **Build command**: `pnpm build`
   - **Build output directory**: `dist`
   - 在 **Settings → Functions → D1 database bindings** 中绑定变量名 `DB` 到 `hexathon-db`
   - 在 **Settings → Environment variables** 中配置：
     - `CONTEST_SALT`（必填，赛前固定随机盐）
     - `BOT_SHARED_SECRET`（必填，与 QQ 机器人 `HEXATHON_BOT_SECRET` 一致）
     - `ADMIN_SECRET`（必填，访问 `/admin` 管理面板的密钥）
     - `TURNSTILE_SECRET_KEY` 与 `VITE_TURNSTILE_SITE_KEY`（Cloudflare Turnstile 免费密钥）
     - `ALLOWED_GROUP_OPENIDS`（可选，主群 `group_openid` 逗号分隔白名单，与机器人双重校验）
     - `PRESET_JUDGE_OPENIDS`（可选，预设特邀评委 `open_id` 列表）
3. 自定义域名配置：
   - 在 Cloudflare Pages 项目 **Custom domains** 中添加 `contest.hexcasting.cn`
   - 在 `hexcasting.cn` 的 DNS 中添加一条 **DNS-only（灰云）CNAME** 指向 `<project>.pages.dev`
4. QQ 机器人（`qqbot-xiaoyang`）环境变量配置：
   - `HEXATHON_API_BASE=https://contest.hexcasting.cn`
   - `HEXATHON_BOT_SECRET=<与 BOT_SHARED_SECRET 一致>`
   - `HEXATHON_GROUP_OPENIDS=<咒法学主群 group_openid>`
