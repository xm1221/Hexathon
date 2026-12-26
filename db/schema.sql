-- Hexathon (Hex Casting 社区法术与文档大赛) D1 数据库结构
-- 4 张核心业务表 + 1 张全局赛事配置表（无 ORM，原生 SQL）

-- 1. 临时短码表（QQ 群 Bot 反向绑定，5 分钟有效）
CREATE TABLE IF NOT EXISTS bind_codes (
  code TEXT PRIMARY KEY,
  auth_hash TEXT NOT NULL,
  public_sigil_32 TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_bind_codes_auth_hash ON bind_codes(auth_hash);
CREATE INDEX IF NOT EXISTS idx_bind_codes_expires_at ON bind_codes(expires_at);

-- 2. 身份凭证表（投稿免绑群 openid_hash 可为空；评分需通过 QQ 群 Bot 绑定唯一 openid_hash）
CREATE TABLE IF NOT EXISTS identities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  openid_hash TEXT UNIQUE,
  auth_hash TEXT NOT NULL UNIQUE,
  public_sigil_32 TEXT NOT NULL,
  sigil_vocab_ver TEXT NOT NULL DEFAULT 'v1',
  nickname TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'contestant', 'judge')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 3. 参赛作品表（每位绑定身份对应一篇可更新的参赛作品）
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  identity_id INTEGER NOT NULL UNIQUE REFERENCES identities(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  doc_markdown TEXT NOT NULL,
  spell_code TEXT NOT NULL DEFAULT '',
  spell_filename TEXT NOT NULL DEFAULT '',
  env_manifest TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'approved', 'rejected_addon_timeout')),
  review_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_entries_review_status ON entries(review_status);

-- 4. 评议打分表（双维度评分 + 选填短评，截评前可覆盖修改）
CREATE TABLE IF NOT EXISTS scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  identity_id INTEGER NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  design_score INTEGER NOT NULL CHECK (design_score BETWEEN 1 AND 10),
  doc_score INTEGER NOT NULL CHECK (doc_score BETWEEN 1 AND 10),
  comment TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(entry_id, identity_id)
);

CREATE INDEX IF NOT EXISTS idx_scores_entry_id ON scores(entry_id);
CREATE INDEX IF NOT EXISTS idx_scores_identity_id ON scores(identity_id);

-- 5. 全局赛事阶段与规则配置（单行状态位，供后台动态切换阶段与权重）
CREATE TABLE IF NOT EXISTS contest_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  phase TEXT NOT NULL DEFAULT 'PREP' CHECK (phase IN ('PREP', 'SUBMISSION', 'VOTING', 'ARCHIVED')),
  rules_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
