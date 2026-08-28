import type { User } from 'firebase/auth';

import { env } from './env';

export interface MeResponse {
  uid: string;
  email?: string;
  emailVerified: boolean;
  signInProvider?: string;
  tenantId?: string;
  roles: string[];
  groups: string[];
  /** bearer: ID トークン / iap: IAP の署名付きヘッダー (gcip クレーム) */
  authSource: 'bearer' | 'iap';
  issuedAt: string;
  expiresAt: string;
  iap: {
    subject: string;
    email: string | null;
    audience: string;
    expiresAt: string;
  } | null;
}

export interface BootstrapResponse {
  uid: string;
  assigned: boolean;
  roles: string[];
  groups: string[];
  refreshRequired: boolean;
}

export interface UserSummary {
  uid: string;
  email?: string;
  displayName?: string;
  disabled: boolean;
  providers: string[];
  roles: string[];
  groups: string[];
  rolesUpdatedAt?: string;
  lastSignInAt?: string;
}

export interface AdminUsersResponse {
  users: UserSummary[];
  nextPageToken?: string;
}

export interface RoleCatalog {
  roles: string[];
  groups: Array<{ name: string; roles: string[] }>;
}

export interface AssignResponse {
  user: UserSummary;
  refreshRequired: boolean;
  revoked: boolean;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * バックエンド呼び出し。
 *
 * - Bearer モード: Identity Platform の ID トークンを Authorization ヘッダーに載せる
 * - IAP モード (user = null): 何も載せない。IAP がリクエストを検証し、
 *   x-goog-iap-jwt-assertion を付けてバックエンドへ転送する
 */
async function request<T>(
  user: User | null,
  path: string,
  init: RequestInit = {},
  forceRefresh = false,
): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...(init.headers as Record<string, string> | undefined),
  };

  if (user) {
    // Identity Platform の ID トークン。既定で 1 時間有効で、SDK が自動更新する。
    headers.Authorization = `Bearer ${await user.getIdToken(forceRefresh)}`;
  }

  const response = await fetch(`${env.apiBaseUrl}${path}`, {
    // IAP のセッション Cookie を送るため (同一オリジンなら既定でも送られる)
    credentials: 'include',
    ...init,
    headers,
  });

  const text = await response.text();
  const payload = text ? (JSON.parse(text) as unknown) : null;

  if (!response.ok) {
    const message =
      (payload as { error?: { message?: string } } | null)?.error?.message ??
      `${response.status} ${response.statusText}`;
    throw new ApiError(response.status, message);
  }

  return payload as T;
}

/** user が null のときは IAP のセッションで認証される (IAP モード)。 */
export const api = {
  me: (user: User | null, forceRefresh = false) =>
    request<MeResponse>(user, '/api/me', {}, forceRefresh),

  bootstrap: (user: User | null) =>
    request<BootstrapResponse>(user, '/api/session/bootstrap', { method: 'POST' }),

  roleCatalog: (user: User | null) => request<RoleCatalog>(user, '/api/roles'),

  adminUsers: (user: User | null) => request<AdminUsersResponse>(user, '/api/admin/users'),

  assignRoles: (user: User | null, uid: string, roles: string[], groups: string[]) =>
    request<AssignResponse>(user, `/api/admin/users/${encodeURIComponent(uid)}/roles`, {
      method: 'PUT',
      body: JSON.stringify({ roles, groups }),
    }),
};
