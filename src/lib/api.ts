import type {
  ContestConfigResponse,
  ContestPhase,
  ContestRules,
  EnvManifest,
  PublicEntryDetail,
  PublicEntrySummary,
  PublicIdentity,
  ReviewStatus,
  UserRole,
  VerifyResponse,
} from '../shared/types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg =
      typeof (data as { error?: string }).error === 'string'
        ? (data as { error: string }).error
        : `请求失败 (${resp.status})`;
    throw new ApiError(msg, resp.status);
  }
  return data as T;
}

export function fetchConfig(): Promise<ContestConfigResponse> {
  return requestJson<ContestConfigResponse>('/api/config');
}

export function requestBindCode(payload: {
  secret: string;
  turnstile_token?: string;
}): Promise<
  | {
      already_bound: true;
      identity: PublicIdentity;
      public_sigil_32: string;
      session_token?: string;
      reviews_given?: number;
      entry?: MyEntryPayload | null;
    }
  | {
      already_bound: false;
      code: string;
      poll_token: string;
      expires_at: string;
      public_sigil_32: string;
      bind_command: string;
    }
> {
  return requestJson('/api/auth/bind-code', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function pollBindStatus(
  code: string,
  pollToken?: string,
): Promise<{
  status: 'pending' | 'completed' | 'expired';
  expires_at?: string;
  public_sigil_32?: string;
  identity?: PublicIdentity | null;
  session_token?: string;
  reviews_given?: number;
  entry?: MyEntryPayload | null;
}> {
  return requestJson(`/api/auth/bind-status?code=${encodeURIComponent(code)}`, {
    headers: pollToken ? { 'X-Hex-Bind-Poll': pollToken } : undefined,
  });
}

export interface MyEntryPayload {
  id: number;
  title: string;
  summary: string;
  doc_markdown: string;
  spell_code: string;
  spell_filename: string;
  env_manifest: EnvManifest;
  review_status: ReviewStatus;
  review_note: string;
  created_at: string;
  updated_at: string;
}

export function fetchSession(sessionToken: string): Promise<{
  identity: PublicIdentity;
  reviews_given: number;
  entry: MyEntryPayload | null;
}> {
  return requestJson('/api/auth/session', {
    headers: { 'X-Hex-Session': sessionToken },
  });
}

export function previewPatternSecret(
  secret: string,
  turnstileToken?: string,
): Promise<
  | { exists: false; public_sigil_32: string; vocab_version: string }
  | {
      exists: true;
      public_sigil_32: string;
      vocab_version: string;
      identity: PublicIdentity;
      session_token?: string;
      reviews_given: number;
      entry: MyEntryPayload | null;
    }
> {
  return requestJson('/api/auth/preview', {
    method: 'POST',
    body: JSON.stringify({ secret, turnstile_token: turnstileToken || undefined }),
  });
}

export function unlockWithSecret(
  secret: string,
  turnstileToken?: string,
): Promise<{
  identity: PublicIdentity;
  session_token?: string;
  reviews_given: number;
  entry: MyEntryPayload | null;
}> {
  return requestJson('/api/auth/unlock', {
    method: 'POST',
    body: JSON.stringify({ secret, turnstile_token: turnstileToken || undefined }),
  });
}

export function saveMyEntry(payload: {
  secret: string;
  nickname?: string;
  title: string;
  summary: string;
  doc_markdown: string;
  spell_code?: string;
  spell_filename?: string;
  env_manifest?: EnvManifest;
  turnstile_token?: string;
}): Promise<{
  ok: true;
  role: UserRole;
  identity: PublicIdentity;
  session_token?: string;
  entry: MyEntryPayload;
}> {
  return requestJson('/api/entries/mine', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

function buildAuthHeaders(auth?: string | { secret?: string; sessionToken?: string }) {
  if (!auth) return undefined;
  if (typeof auth === 'string') return { 'X-Hex-Secret': auth };
  const headers: Record<string, string> = {};
  if (auth.sessionToken) headers['X-Hex-Session'] = auth.sessionToken;
  else if (auth.secret) headers['X-Hex-Secret'] = auth.secret;
  return Object.keys(headers).length > 0 ? headers : undefined;
}

export function fetchEntries(
  params: { filter?: string; q?: string },
  auth?: string | { secret?: string; sessionToken?: string },
): Promise<{ phase: ContestPhase; entries: PublicEntrySummary[] }> {
  const sp = new URLSearchParams();
  if (params.filter && params.filter !== 'all') sp.set('filter', params.filter);
  if (params.q) sp.set('q', params.q);
  const qs = sp.toString();
  return requestJson(`/api/entries${qs ? `?${qs}` : ''}`, {
    headers: buildAuthHeaders(auth),
  });
}

export function fetchEntryDetail(
  id: number,
  auth?: string | { secret?: string; sessionToken?: string },
): Promise<{ phase: ContestPhase; entry: PublicEntryDetail }> {
  return requestJson(`/api/entries/${id}`, {
    headers: buildAuthHeaders(auth),
  });
}

export function submitEntryScore(
  entryId: number,
  payload: {
    secret: string;
    design_score: number;
    doc_score: number;
    comment: string;
    turnstile_token?: string;
  },
): Promise<{
  ok: true;
  review_count: number;
  my_reviews_given: number;
  my_score: {
    design_score: number;
    doc_score: number;
    comment: string;
    updated_at: string;
  };
}> {
  return requestJson(`/api/entries/${entryId}/score`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function verifyCredential(payload: {
  secret: string;
  turnstile_token?: string;
}): Promise<VerifyResponse> {
  return requestJson('/api/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// ============================================================================
// 管理后台 API
// ============================================================================

export interface AdminOverviewResponse {
  phase: ContestPhase;
  rules: ContestRules;
  identities: Array<PublicIdentity & { reviews_given: number }>;
  entries: Array<PublicEntrySummary & { identity_id: number }>;
}

export function fetchAdminOverview(adminSecret: string): Promise<AdminOverviewResponse> {
  return requestJson('/api/admin/overview', {
    headers: { 'X-Admin-Secret': adminSecret },
  });
}

export function updateAdminConfig(
  adminSecret: string,
  payload: { phase?: ContestPhase; rules?: Partial<ContestRules> },
): Promise<{ ok: true; phase: ContestPhase; rules: ContestRules }> {
  return requestJson('/api/admin/config', {
    method: 'PATCH',
    headers: { 'X-Admin-Secret': adminSecret },
    body: JSON.stringify(payload),
  });
}

export function updateEntryReview(
  adminSecret: string,
  entryId: number,
  payload: { review_status: ReviewStatus; review_note: string },
): Promise<{ ok: true }> {
  return requestJson(`/api/admin/entries/${entryId}/review`, {
    method: 'PATCH',
    headers: { 'X-Admin-Secret': adminSecret },
    body: JSON.stringify(payload),
  });
}

export function updateIdentityRole(
  adminSecret: string,
  identityId: number,
  role: UserRole,
): Promise<{ ok: true }> {
  return requestJson(`/api/admin/identities/${identityId}/role`, {
    method: 'PATCH',
    headers: { 'X-Admin-Secret': adminSecret },
    body: JSON.stringify({ role }),
  });
}

export interface ExportedEntryFile {
  id: number;
  slug: string;
  filename: string;
  title: string;
  author: string;
  rank: number;
  content: string;
}

export function exportApprovedMarkdown(adminSecret: string): Promise<{
  edition: string;
  exported_at: string;
  count: number;
  files: ExportedEntryFile[];
}> {
  return requestJson('/api/admin/export', {
    headers: { 'X-Admin-Secret': adminSecret },
  });
}
