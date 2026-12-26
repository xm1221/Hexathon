import { z } from 'zod';

export type ContestPhase = 'PREP' | 'SUBMISSION' | 'VOTING' | 'ARCHIVED';
export type UserRole = 'member' | 'contestant' | 'judge';
export type ReviewStatus = 'pending' | 'approved' | 'rejected_addon_timeout';

export const CONTEST_PHASES: readonly ContestPhase[] = [
  'PREP',
  'SUBMISSION',
  'VOTING',
  'ARCHIVED',
] as const;

export const PHASE_LABELS: Record<ContestPhase, string> = {
  PREP: '筹备期',
  SUBMISSION: '投稿期',
  VOTING: '评议期',
  ARCHIVED: '归档期',
};

export const ROLE_LABELS: Record<UserRole, string> = {
  member: '社区群友',
  contestant: '参赛选手',
  judge: '特邀评委',
};

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  pending: '待核验',
  approved: '已通过',
  rejected_addon_timeout: '附属超时退回',
};

const httpUrlSchema = (message: string, maxLen = 300) =>
  z
    .string()
    .trim()
    .url(message)
    .max(maxLen)
    .refine((u) => /^https?:\/\//i.test(u), '仅支持 http:// 或 https:// 链接');

export const AddonItemSchema = z.object({
  name: z.string().trim().min(1, '请填写附属名称').max(80),
  version: z.string().trim().min(1, '请填写附属版本').max(40),
  release_url: httpUrlSchema('请填写有效的发布链接（Modrinth / CurseForge / GitHub 等）'),
  release_date: z.string().trim().max(32).optional().default(''),
});

export const EnvManifestSchema = z
  .object({
    is_vanilla: z.boolean(),
    mc_version: z.string().trim().min(1, '请填写 MC 版本').max(32),
    loader: z.enum(['Fabric', 'Forge', 'Quilt', 'NeoForge', 'Both', 'Other']),
    hex_version: z.string().trim().max(32).optional().default('0.11.4'),
    addons: z.array(AddonItemSchema).max(20).default([]),
    notes: z.string().trim().max(400).optional().default(''),
  })
  .refine((data) => data.is_vanilla || data.addons.length > 0, {
    message: '未勾选“纯原版”时，请至少填写 1 个附属模组信息',
    path: ['addons'],
  });

export type AddonItem = z.infer<typeof AddonItemSchema>;
export type EnvManifest = z.infer<typeof EnvManifestSchema>;

export const DEFAULT_HOME_MARKDOWN = `# Hex Casting 社区法术与文档大赛

> 首期主题：**anything cool**

用一段酷炫的咒法设计与一篇清晰易懂的讲解文档参赛。入选作品将直接收录进 [hexcasting.cn](https://hexcasting.cn/)，群头衔等奖励凭凭证卡自助核验领取。

## 参赛方式

1. 前往 [投稿页](/submit) 手绘或随机生成 **8 个及以上图案** 作为图案密钥，下载凭证卡 PNG 妥善保存。
2. 上传作品名称、Markdown 讲解文档与法术文件（\`.txt\` / \`.hexparse\`），截稿前可随时重新上传修改。
3. 评议期在作品页绑定 QQ 号（在主群发送 \`@小羊毛团 /绑定 <绑定码>\`）即可参与打分。

## 评议与计分

- **角色权重**：特邀评委 50% · 参赛选手 30% · 社区群友 20%
- **双维度打分**：法术设计 60% + 文档可读性 40%（1–10 分，允许自评）
- **防偏置**：同组满 5 票自动去掉一个最高分和最低分，评议期隐藏实时分数
`;

export const ContestRulesSchema = z.object({
  edition: z.string().default('Hexathon #1'),
  title: z.string().default('Hex Casting 社区法术与文档大赛'),
  theme: z.string().default('anything cool'),
  submission_start: z.string().default('2027-01-01T00:00:00+08:00'),
  submission_end: z.string().default('2027-01-21T23:59:59+08:00'),
  voting_end: z.string().default('2027-01-31T23:59:59+08:00'),
  addon_cutoff_date: z.string().default('2026-12-31'),
  allow_rebind_before_deadline: z.boolean().default(false),
  min_contestant_reviews: z.number().int().min(0).max(50).default(0),
  role_weights: z
    .object({
      judge: z.number().min(0).max(1).default(0.5),
      contestant: z.number().min(0).max(1).default(0.3),
      member: z.number().min(0).max(1).default(0.2),
    })
    .default({ judge: 0.5, contestant: 0.3, member: 0.2 }),
  dimension_weights: z
    .object({
      design: z.number().min(0).max(1).default(0.6),
      doc: z.number().min(0).max(1).default(0.4),
    })
    .default({ design: 0.6, doc: 0.4 }),
  bot_mention_hint: z.string().default('@小羊毛团 /绑定'),
  editor_url: httpUrlSchema('请填写有效的编辑器链接').default('https://hexcasting.cn/editor/'),
  site_url: httpUrlSchema('请填写有效的站点链接').default('https://contest.hexcasting.cn'),
  rules_markdown: z.string().max(100_000).default(DEFAULT_HOME_MARKDOWN),
});

export type ContestRules = z.infer<typeof ContestRulesSchema>;

export interface ContestConfigResponse {
  phase: ContestPhase;
  rules: ContestRules;
  turnstile_site_key: string;
  vocab_version: string;
  stats: {
    identities: number;
    entries: number;
    approved_entries: number;
    scores: number;
  };
}

export interface PublicIdentity {
  id: number;
  nickname: string;
  role: UserRole;
  qq_bound: boolean;
  public_sigil_32: string;
  sigil_vocab_ver: string;
  created_at: string;
}

export interface GroupScoreSummary {
  count: number;
  trimmed: boolean;
  design_avg: number | null;
  doc_avg: number | null;
  combined_avg: number | null;
}

export interface EntryScoreBreakdown {
  rank: number;
  final_score: number | null;
  design_weighted: number | null;
  doc_weighted: number | null;
  raw_review_count: number;
  valid_review_count: number;
  groups: Record<UserRole, GroupScoreSummary>;
}

export interface PublicEntrySummary {
  id: number;
  title: string;
  summary: string;
  author_nickname: string;
  author_role: UserRole;
  public_sigil_32: string;
  env_manifest: EnvManifest;
  review_status: ReviewStatus;
  review_note: string;
  review_count: number;
  created_at: string;
  updated_at: string;
  score_breakdown?: EntryScoreBreakdown | null;
}

export interface PublicScoreItem {
  id: number;
  voter_nickname: string;
  voter_role: UserRole;
  voter_sigil_32: string;
  design_score: number;
  doc_score: number;
  comment: string;
  updated_at: string;
}

export interface PublicEntryDetail extends PublicEntrySummary {
  doc_markdown: string | null;
  spell_code: string | null;
  spell_filename: string;
  body_hidden: boolean;
  is_author?: boolean;
  my_score?: {
    design_score: number;
    doc_score: number;
    comment: string;
    updated_at: string;
  } | null;
  scores?: PublicScoreItem[];
}

export interface VerifyResponse {
  verified: boolean;
  phase: ContestPhase;
  identity: PublicIdentity;
  entry: PublicEntrySummary | null;
  rank: number | null;
  total_ranked: number;
  score_breakdown: EntryScoreBreakdown | null;
  reviews_given: number;
  eligible_contestant_voter: boolean;
}
